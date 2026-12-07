import { Mesh, CylinderGeometry, MeshBasicMaterial } from 'three';
import { mapProgress, persist } from './save.js';

/** Default economy. Each map can override any key via `map.economy`. */
export const DEFAULT_ECONOMY = {
  minDistance: 120,       // job length at level 1 ...
  distancePerLevel: 45,   // ... grows by this per level ...
  maxDistance: 520,       // ... up to this
  payPerMetre: 0.5,
  levelPayGrowth: 0.15,   // +15% pay per level above 1
  bonusBase: 100,         // on-time / relaxed haul bonus = bonusBase + bonusPerLevel * level
  bonusPerLevel: 25,
  speedBase: 7,           // time limit assumes this average speed (m/s) ...
  speedPerLevel: 0.7,     // ... +0.7 per level
  timeSlack: 40,          // seconds of grace
  pickupRadius: 16,
};

/**
 * Delivery jobs: pick up at A, deliver to B.
 * In Relax mode (`save.relax.enabled`), deliveries have no countdown timer or late penalty—take any scenic detour you like.
 */
export class JobSystem {
  constructor({ scene, hud, save, audio }) {
    this.hud = hud;
    this.save = save;
    this.audio = audio;
    this.map = null;
    this.job = null;
    this.beacon = new Mesh(
      new CylinderGeometry(3, 3, 120, 16, 1, true),
      new MeshBasicMaterial({ color: 0xffc233, transparent: true, opacity: 0.28, depthWrite: false, fog: false }),
    );
    this.beacon.visible = false;
    scene.add(this.beacon);
  }

  get isRelax() {
    return !!this.save.relax?.enabled;
  }

  setMap(map) {
    this.map = map;
    this.eco = { ...DEFAULT_ECONOMY, ...map.economy };
    this.cancel(true);
  }

  get level() { return mapProgress(this.save, this.map.id).level; }

  start(player) {
    const locs = this.map.locations, eco = this.eco;
    const far = locs.filter((l) => Math.hypot(l.x - player.x, l.z - player.z) > 100);
    const pool = far.length ? far : locs;
    const minDist = Math.min(eco.maxDistance, eco.minDistance + this.level * eco.distancePerLevel);
    let a, b, tries = 0;
    do {
      a = pool[(Math.random() * pool.length) | 0];
      b = locs[(Math.random() * locs.length) | 0];
      tries++;
    } while ((a === b || Math.hypot(a.x - b.x, a.z - b.z) < minDist) && tries < 60);
    if (a === b) b = locs[(locs.indexOf(a) + 1) % locs.length];
    this.job = { a, b, picked: 0, t: 0, relax: this.isRelax };
    const prefix = this.job.relax ? 'Open Haul' : 'Level ' + this.level;
    this.hud.toast(prefix + ': pick up parcels at ' + a.name);
  }

  cancel(silent = false) {
    if (!this.job) return;
    this.job = null;
    this.beacon.visible = false;
    this.hud.hideJob();
    if (!silent) this.hud.toast('Run cleared — free roam');
  }

  toggle(player) {
    if (this.job) this.cancel();
    else this.start(player);
  }

  update(dt, player, heightAt) {
    const job = this.job;
    if (!job) return;
    const relaxActive = job.relax || this.isRelax;
    const target = job.picked ? job.b : job.a;
    const dx = target.x - player.x, dz = target.z - player.z;
    const dist = Math.hypot(dx, dz);
    this.beacon.visible = true;
    this.beacon.position.set(target.x, heightAt(target.x, target.z) + 60, target.z);
    if (job.picked && !relaxActive) job.t -= dt;

    const timerText = job.picked
      ? (relaxActive ? ' · Unhurried' : '  ' + Math.max(0, Math.ceil(job.t)) + 's')
      : '';
    this.hud.showJob(
      (job.picked ? 'Deliver to ' : 'Pick up at ') + target.name + ' ' + Math.round(dist) + ' m' + timerText,
      -(Math.atan2(dx, dz) - player.h) * 57.3,
    );
    if (dist < this.eco.pickupRadius) {
      if (job.picked) this.complete();
      else {
        job.picked = 1;
        job.t = Math.hypot(job.a.x - job.b.x, job.a.z - job.b.z) / (this.eco.speedBase + this.level * this.eco.speedPerLevel) + this.eco.timeSlack;
        this.audio?.chime([440, 554.37]);
        this.hud.toast(relaxActive ? 'Loaded. Cruise to ' + job.b.name + ' at your own pace' : 'Loaded. Deliver to ' + job.b.name);
      }
    }
  }

  complete() {
    const { job, eco } = this;
    const relaxActive = job.relax || this.isRelax;
    const prog = mapProgress(this.save, this.map.id);
    const dist = Math.hypot(job.a.x - job.b.x, job.a.z - job.b.z);
    const onTime = relaxActive || job.t > 0;
    const pay = Math.round(dist * eco.payPerMetre * (1 + eco.levelPayGrowth * (prog.level - 1)));
    const bonus = onTime ? eco.bonusBase + eco.bonusPerLevel * prog.level : 0;
    const total = pay + bonus;

    this.save.cash += total;
    prog.earned += total;
    this.job = null;
    this.beacon.visible = false;
    this.hud.hideJob();
    const finished = prog.level;
    prog.level++;
    persist(this.save);
    this.audio?.chime([523.25, 659.25, 783.99, 1046.5]);
    this.hud.setStats(prog.level, this.save.cash);
    const bonusLine = relaxActive
      ? 'Scenic haul bonus +' + bonus + ' cr'
      : (onTime ? 'On-time bonus +' + bonus + ' cr' : 'Late: no bonus');
    this.hud.showLevelComplete(
      (relaxActive ? 'Open Haul ' : 'Level ') + finished + ' complete',
      'Delivery +' + pay + ' cr<br>' + bonusLine +
        '<br><b>+' + total + ' cr</b> · total ' + this.save.cash + ' cr',
      relaxActive ? 'Next open haul' : 'Start level ' + prog.level,
    );
  }
}
