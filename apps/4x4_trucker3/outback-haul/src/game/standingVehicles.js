import { clamp } from '../util/math.js';

/**
 * Cars the player has left standing: the parked ones and the one just stepped out of.
 * They are solid for the driven car (resolve) and AI cars stop for them (gapAhead).
 *
 * @param getList () => [{x, z, h, length, width}]  evaluated on demand so it's always current
 */
export class StandingVehicles {
  constructor(getList) {
    this.getList = getList;
  }

  /** Capsule-vs-oriented-box push-out, same contract as TrafficSystem.resolve. Returns the impact speed. */
  resolve(pos, vel, radius, heading, halfLength) {
    const list = this.getList();
    if (!list.length) return 0;
    const reach = Math.max(0, halfLength - radius);
    const hs = Math.sin(heading), hc = Math.cos(heading);
    let hit = 0;
    for (const off of reach > 0.2 ? [0, reach, -reach] : [0]) {
      const ox = pos.x + hs * off, oz = pos.z + hc * off;
      let sx = ox, sz = oz;
      for (const v of list) {
        const dx = sx - v.x, dz = sz - v.z;
        const R = v.length / 2 + radius + 0.5;
        if (dx * dx + dz * dz > R * R) continue;
        const fs = Math.sin(v.h), fc = Math.cos(v.h);
        const lx = dx * fc - dz * fs; // vehicle-local: x = its left, z = its forward
        const lz = dx * fs + dz * fc;
        const hw = v.width / 2, hl = v.length / 2;
        const ex = lx - clamp(lx, -hw, hw), ez = lz - clamp(lz, -hl, hl);
        const d2 = ex * ex + ez * ez;
        if (d2 >= radius * radius) continue;
        let nlx, nlz, push;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          nlx = ex / d; nlz = ez / d; push = radius - d;
        } else {
          const px = hw - Math.abs(lx), pz = hl - Math.abs(lz);
          if (px < pz) { nlx = lx >= 0 ? 1 : -1; nlz = 0; push = px + radius; }
          else { nlz = lz >= 0 ? 1 : -1; nlx = 0; push = pz + radius; }
        }
        const nx = nlx * fc + nlz * fs, nz = -nlx * fs + nlz * fc;
        sx += nx * push;
        sz += nz * push;
        const vn = vel.x * nx + vel.z * nz;
        if (vn < 0) {
          vel.x -= 1.4 * vn * nx;
          vel.z -= 1.4 * vn * nz;
          hit = Math.max(hit, -vn);
        }
      }
      pos.x += sx - ox;
      pos.z += sz - oz;
    }
    return hit;
  }

  /** Distance from an AI car's front bumper to the nearest standing vehicle in its path (Infinity if clear). */
  gapAhead(x, z, fs, fc, halfWidth, halfLength, maxAlong) {
    let best = Infinity;
    const heading = Math.atan2(fs, fc);
    for (const v of this.getList()) {
      const dx = v.x - x, dz = v.z - z;
      const reach = maxAlong + v.length + 3;
      if (dx * dx + dz * dz > reach * reach) continue;
      const rel = v.h - heading;
      const c = Math.abs(Math.cos(rel)), s = Math.abs(Math.sin(rel));
      const extAlong = (v.length / 2) * c + (v.width / 2) * s;   // its footprint along our direction of travel
      const extAcross = (v.width / 2) * c + (v.length / 2) * s;
      const along = dx * fs + dz * fc;
      if (along <= 0 || Math.abs(dx * fc - dz * fs) > halfWidth + extAcross + 0.3) continue;
      best = Math.min(best, along - extAlong - halfLength);
    }
    return best;
  }
}
