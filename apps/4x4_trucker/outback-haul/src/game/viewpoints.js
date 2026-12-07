import { Mesh, CylinderGeometry, RingGeometry, MeshBasicMaterial, Group, DoubleSide } from 'three';
import { mapProgress, persist } from './save.js';

/** Curated scenic overlooks per map. Pull in and linger briefly to collect a postcard memory—zero fail state. */
export const MAP_VIEWPOINTS = {
  outback: [
    { id: 'ob-red-ridge', name: 'Red Rock Overlook', note: 'Wide ochre mesas stretching toward the horizon.', x: 245, z: 162, radius: 18 },
    { id: 'ob-coober-basin', name: 'Coober Salt Flats', note: 'Quiet desert expanse under open skies.', x: -222, z: 244, radius: 18 },
    { id: 'ob-mulga-lookout', name: 'Mulga Ridge', note: 'Scrubland ridge catching the warm desert breeze.', x: 136, z: -262, radius: 18 },
    { id: 'ob-wilga-well', name: 'Wilga Outcrop', note: 'Isolated red-earth rise past the old well.', x: -282, z: -202, radius: 18 },
  ],
  city: [
    { id: 'ct-harbor-promenade', name: 'Harbor Waterfront', note: 'Calm container piers and salt air along the bay.', x: 270, z: -315, radius: 18 },
    { id: 'ct-central-plaza', name: 'Central Clocktower Plaza', note: 'Heart of the downtown avenues.', x: 24, z: 24, radius: 18 },
    { id: 'ct-tech-skyline', name: 'Tech Park Skyline', note: 'Glass towers reflecting the changing sky.', x: 188, z: 272, radius: 18 },
    { id: 'ct-riverside-walk', name: 'Riverside Terrace', note: 'Quiet corner by the northern boulevard.', x: -64, z: -396, radius: 18 },
  ],
  farmland: [
    { id: 'fv-river-ford', name: 'Shallow River Ford', note: 'Clear water rippling over smooth river stones.', x: -348, z: -350, radius: 16 },
    { id: 'fv-ridge-crest', name: 'High Ridge Crest', note: 'Sweeping valley view above the winding trail.', x: -195, z: -378, radius: 17 },
    { id: 'fv-hillcrest-view', name: 'Hillcrest Meadow', note: 'Patchwork wheat and pasture rolling into the distance.', x: -214, z: 224, radius: 18 },
    { id: 'fv-orchard-bend', name: 'Orchard Gate Bend', note: 'Wildflower verges beside the country lane.', x: 156, z: -242, radius: 18 },
  ],
};

const DWELL_SECONDS = 2.0;
const VIEWPOINT_REWARD = 75;

export class ViewpointSystem {
  constructor({ scene, hud, save, audio }) {
    this.scene = scene;
    this.hud = hud;
    this.save = save;
    this.audio = audio;
    this.map = null;
    this.points = [];
    this.markers = new Group();
    this.scene.add(this.markers);
    this.activePoint = null;
    this.dwell = 0;
    this._t = 0;
  }

  clearMarkers() {
    while (this.markers.children.length) {
      const m = this.markers.children.pop();
      m.geometry?.dispose?.();
      m.material?.dispose?.();
    }
  }

  setMap(map) {
    this.map = map;
    this.activePoint = null;
    this.dwell = 0;
    this.clearMarkers();
    const prog = mapProgress(this.save, map.id);
    const defs = MAP_VIEWPOINTS[map.id] || [];
    this.points = defs.map((vp) => {
      const visited = prog.viewpoints.includes(vp.id);
      const y = map.heightAt(vp.x, vp.z);

      // Soft ground ring + gentle light pillar so overlooks are easy to spot without visual noise
      const ring = new Mesh(
        new RingGeometry(vp.radius * 0.42, vp.radius * 0.5, 32).rotateX(-Math.PI / 2),
        new MeshBasicMaterial({
          color: visited ? 0x6fd69c : 0x6ec6ff,
          transparent: true,
          opacity: visited ? 0.22 : 0.42,
          side: DoubleSide,
          depthWrite: false,
        }),
      );
      ring.position.set(vp.x, y + 0.18, vp.z);

      const beacon = new Mesh(
        new CylinderGeometry(1.1, 1.8, 34, 16, 1, true),
        new MeshBasicMaterial({
          color: visited ? 0x6fd69c : 0x7dd3fc,
          transparent: true,
          opacity: visited ? 0.06 : 0.16,
          depthWrite: false,
          fog: false,
        }),
      );
      beacon.position.set(vp.x, y + 17, vp.z);

      this.markers.add(ring, beacon);
      return { ...vp, visited, ring, beacon };
    });
  }

  get stats() {
    const done = this.points.filter((p) => p.visited).length;
    return { done, total: this.points.length };
  }

  update(dt, player) {
    if (!this.map || !this.points.length) return;
    this._t += dt;
    let inside = null;

    for (const vp of this.points) {
      const pulse = 1 + 0.04 * Math.sin(this._t * 2.2);
      vp.ring.scale.set(pulse, 1, pulse);
      const d = Math.hypot(player.x - vp.x, player.z - vp.z);
      if (d <= vp.radius) inside = vp;
    }

    if (!inside) {
      if (this.activePoint) {
        this.activePoint = null;
        this.dwell = 0;
        this.hud.hideViewpoint();
      }
      return;
    }

    if (this.activePoint !== inside) {
      this.activePoint = inside;
      this.dwell = 0;
    }

    if (inside.visited) {
      this.hud.showViewpoint(`📷 ${inside.name} · ${inside.note}`);
      return;
    }

    this.dwell += dt;
    const pct = Math.min(100, Math.round((this.dwell / DWELL_SECONDS) * 100));
    this.hud.showViewpoint(`📷 Scenic Stop: ${inside.name} (${pct}%) — pause to take in the view`);

    if (this.dwell >= DWELL_SECONDS) {
      inside.visited = true;
      inside.ring.material.color.setHex(0x6fd69c);
      inside.ring.material.opacity = 0.22;
      inside.beacon.material.color.setHex(0x6fd69c);
      inside.beacon.material.opacity = 0.06;

      const prog = mapProgress(this.save, this.map.id);
      if (!prog.viewpoints.includes(inside.id)) prog.viewpoints.push(inside.id);
      this.save.cash += VIEWPOINT_REWARD;
      prog.earned += VIEWPOINT_REWARD;
      persist(this.save);

      this.audio?.chime();
      this.hud.setStats(prog.level, this.save.cash);
      const { done, total } = this.stats;
      this.hud.toast(`Viewpoint discovered: ${inside.name} (+${VIEWPOINT_REWARD} cr · ${done}/${total})`);
      this.hud.showViewpoint(`📷 ${inside.name} · ${inside.note}`);
    }
  }
}
