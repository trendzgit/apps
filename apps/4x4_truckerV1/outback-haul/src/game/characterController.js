import { Group, MathUtils } from 'three';
import { resolveColliders } from '../engine/colliders.js';
import { buildCharacterRig, animateRig } from './characterRig.js';

const RADIUS = 0.34;
const WALK_SPEED = 3.0;
const RUN_SPEED = 7.0;
const BACK_SPEED = 2.0;

/**
 * Asset-free third-person character (see characterRig.js for the model and the gait). The body turns smoothly toward
 * where it is going, and the stride rate follows ground speed so the feet do not skate.
 */
export class CharacterController {
  constructor(scene, appearance = {}) {
    this.state = { x: 0, z: 0, h: 0, v: 0, y: 0, hit: 0 };
    this.velocity = { x: 0, z: 0 };
    this.phase = 0;
    this.clock = Math.random() * 20; // desynchronises idle motion between characters
    this.facing = 0; // smoothed body yaw (state.h is the movement heading)
    this.yawRate = 0;
    this.action = null;
    this.appearance = appearance;
    this.root = new Group();
    this.root.visible = false;
    scene.add(this.root);
    this.rig = this._buildRig(appearance);
    this.root.add(this.rig.group);
  }

  _buildRig(appearance = {}) {
    return buildCharacterRig(appearance);
  }

  teleport(x, z, heading, map) {
    Object.assign(this.state, { x, z, h: heading, v: 0, y: map.heightAt(x, z) });
    this.velocity.x = 0;
    this.velocity.z = 0;
    this.root.position.set(x, this.state.y, z);
    this.root.rotation.y = heading;
    this.facing = heading;
    this.yawRate = 0;
  }

  setVisible(visible) { this.root.visible = visible; }

  startAction(kind, options = {}) {
    this.action = {
      kind,
      time: 0,
      duration: options.duration ?? 0.72,
      x: this.state.x,
      z: this.state.z,
      moveX: options.moveX ?? 0,
      moveZ: options.moveZ ?? 0,
    };
    // Keep the pedestrian visible during both transitions. Previously the rig was
    // hidden in the car, so the enter animation was never rendered.
    this.root.visible = true;
  }

  /** Returns true once the enter/exit animation is complete. */
  updateAction(dt, map) {
    if (!this.action) return true;
    const a = this.action;
    a.time = Math.min(a.duration, a.time + dt);
    const p = a.time / a.duration;
    const eased = p * p * (3 - 2 * p);
    if (a.kind === 'exit' || a.kind === 'enter') {
      this.state.x = a.x + a.moveX * eased;
      this.state.z = a.z + a.moveZ * eased;
      this.state.y = map.heightAt(this.state.x, this.state.z);
      this.root.position.set(this.state.x, this.state.y, this.state.z);
      if (a.kind === 'exit') this.root.scale.setScalar(Math.max(0.05, Math.min(1, p * 5)));
    }
    this._animate(dt, a.kind === 'enter' ? 0.75 : 0.55, false, a.kind, p);
    if (p >= 1) {
      if (a.kind === 'enter') this.root.visible = false;
      this.root.scale.setScalar(1);
      this.action = null;
      return true;
    }
    return false;
  }

  /**
   * Move relative to the orbit camera. Static map colliders, moving obstacles (traffic cars, pedestrians)
   * and the player's standing vehicles all block the character.
   *
   * @param dynamics one object or an array with resolve(pos, vel, radius, heading, halfLength, onFoot)
   */
  update(dt, movement, cameraYaw, map, colliders, dynamics, vehicleObstacle, sprint = false) {
    const right = movement.x || 0;
    const forward = movement.y || 0;
    const inputLen = Math.hypot(right, forward);
    let targetX = 0, targetZ = 0;
    if (inputLen > 0.001) {
      const nx = right / Math.max(1, inputLen), nz = forward / Math.max(1, inputLen);
      const speed = forward < -0.1 && Math.abs(right) < 0.1 ? BACK_SPEED : (sprint ? RUN_SPEED : WALK_SPEED);
      targetX = (nx * Math.cos(cameraYaw) + nz * Math.sin(cameraYaw)) * speed;
      targetZ = (-nx * Math.sin(cameraYaw) + nz * Math.cos(cameraYaw)) * speed;
    }

    const response = inputLen > 0.001 ? 13 : 9;
    const blend = Math.min(1, response * dt);
    this.velocity.x += (targetX - this.velocity.x) * blend;
    this.velocity.z += (targetZ - this.velocity.z) * blend;

    const pos = { x: this.state.x + this.velocity.x * dt, z: this.state.z + this.velocity.z * dt };
    const vel = { x: this.velocity.x, z: this.velocity.z };
    const heading = Math.atan2(vel.x, vel.z);
    resolveColliders(colliders, pos, vel, RADIUS, heading, 0);
    for (const d of Array.isArray(dynamics) ? dynamics : dynamics ? [dynamics] : []) d.resolve(pos, vel, RADIUS, heading, 0, true);
    if (vehicleObstacle) {
      const obstacles = Array.isArray(vehicleObstacle) ? vehicleObstacle : [vehicleObstacle];
      for (const obstacle of obstacles) if (obstacle) this._resolveVehicle(pos, vel, RADIUS, obstacle);
    }

    const bound = map.bound - RADIUS;
    pos.x = MathUtils.clamp(pos.x, -bound, bound);
    pos.z = MathUtils.clamp(pos.z, -bound, bound);
    this.velocity.x = vel.x;
    this.velocity.z = vel.z;
    this.state.x = pos.x;
    this.state.z = pos.z;
    this.state.v = Math.hypot(vel.x, vel.z);
    if (this.state.v > 0.12) this.state.h = Math.atan2(vel.x, vel.z);
    this.state.y = map.heightAt(pos.x, pos.z);
    this.root.position.set(pos.x, this.state.y, pos.z);
    this._face(dt, this.state.h, this.state.v > 0.12 ? 14 : 6);

    this._animate(dt, this.state.v, sprint && inputLen > 0.01, null, 0);
  }

  _resolveVehicle(pos, vel, radius, car) {
    const dx = pos.x - car.x, dz = pos.z - car.z;
    const c = Math.cos(car.h), s = Math.sin(car.h);
    let lx = c * dx - s * dz;
    let lz = s * dx + c * dz;
    const hw = car.width * 0.48, hl = car.length * 0.48;
    const cx = Math.max(-hw, Math.min(hw, lx));
    const cz = Math.max(-hl, Math.min(hl, lz));
    let nx = lx - cx, nz = lz - cz;
    const d2 = nx * nx + nz * nz;
    if (d2 >= radius * radius) return;
    if (d2 > 1e-8) {
      const d = Math.sqrt(d2);
      nx /= d; nz /= d;
      lx = cx + nx * radius;
      lz = cz + nz * radius;
    } else {
      const px = hw - Math.abs(lx), pz = hl - Math.abs(lz);
      if (px < pz) { nx = lx >= 0 ? 1 : -1; nz = 0; lx = nx * (hw + radius); }
      else { nz = lz >= 0 ? 1 : -1; nx = 0; lz = nz * (hl + radius); }
    }
    pos.x = car.x + c * lx + s * lz;
    pos.z = car.z - s * lx + c * lz;
    const wx = c * nx + s * nz, wz = -s * nx + c * nz;
    const vn = vel.x * wx + vel.z * wz;
    if (vn < 0) { vel.x -= vn * wx; vel.z -= vn * wz; }
  }

  /** Turn the body toward `heading` with an exponential ease (the old code snapped it in one frame). */
  _face(dt, heading, rate) {
    const diff = Math.atan2(Math.sin(heading - this.facing), Math.cos(heading - this.facing));
    const step = diff * Math.min(1, rate * dt);
    this.facing += step;
    this.yawRate = dt > 0 ? step / dt : 0;
    this.root.rotation.y = this.facing;
  }

  _animate(dt, speed, sprint, action, progress) {
    this.clock += dt;
    // stride length grows with speed, so the cycle rate follows ground speed instead of a fixed number
    const cycle = 0.9 + 0.55 * Math.max(speed, 1.2);
    if (speed > 0.15) this.phase += dt * (Math.PI * 2 * speed) / cycle;
    const crouch = action === 'enter' ? Math.sin(progress * Math.PI) * 0.7 : action === 'exit' ? (1 - progress) * 0.35 : 0;
    animateRig(this.rig, { t: this.clock, phase: this.phase, speed: speed > 0.15 ? speed : 0, yawRate: this.yawRate, crouch });
  }
}
