import { CANNON } from './physics.js';
import { resolveColliders } from './colliders.js';
import { deriveSuspension, tyreGripFactor } from './suspensionTuning.js';
import { FIXED_STEP } from './physics.js';
import {
  DRIVE_TUNING, shouldUseDriftBrake, steeringRatioForSpeed,
  steeringResponseForSpeed, wheelBrakeFraction, engineAccel,
} from './driveTuning.js';

const G = 9.81;

// Sign conventions carried over from the original tuning.
const ENGINE_SIGN = -1;
const STEER_SIGN = 1;
const AXLE_SIGN = 1;

const _fwd = new CANNON.Vec3();
const _up = new CANNON.Vec3();
const _axisZ = new CANNON.Vec3(0, 0, 1);
const _axisY = new CANNON.Vec3(0, 1, 0);

/**
 * Raycast-vehicle physics for the player's car.
 * Owns the chassis body, the wheels and the per-frame driving model (engine, brakes, steering,
 * surface grip, collisions, flip recovery) and writes results into the shared `state` object.
 */
const UP_AXIS = new CANNON.Vec3(0, 1, 0);
const FORWARD_AXIS = new CANNON.Vec3(0, 0, 1);

export class VehiclePhysics {
  constructor(physics) {
    this.physics = physics;
    this.vehicle = null;
    this.chassis = null;
    this.steer = 0;
    this.flippedTime = 0;
    this.wasAir = false;
    this.lastVy = 0;
    this.lowRange = false;
    this.baseGrip = 2.2;
    this.susp = null;
    this.preStepHook = null;
    this.driftAssist = false;
    this.offroad = false;
  }

  spawn(def, x, y, z, heading) {
    const { world } = this.physics;
    // Fix: the original called removeFromWorld() without the world, which threw and left the
    // previous vehicle's physics in place after switching/buying a vehicle.
    if (this.preStepHook) world.removeEventListener('preStep', this.preStepHook);
    if (this.vehicle) this.vehicle.removeFromWorld(world);

    this.chassis = new CANNON.Body({
      mass: Math.round(def.length * def.width * 160),
      shape: new CANNON.Box(new CANNON.Vec3(def.width * 0.45, 0.3, def.length * 0.45)),
      angularDamping: def.angularDamping ?? 0.3,
    });
    this.chassis.position.set(x, y, z);
    this.chassis.quaternion.setFromEuler(0, heading, 0);

    this.vehicle = new CANNON.RaycastVehicle({
      chassisBody: this.chassis,
      indexRightAxis: 0,
      indexUpAxis: 1,
      indexForwardAxis: 2,
    });
    const susp = deriveSuspension(def);
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        this.vehicle.addWheel({
          radius: def.wheelRadius,
          directionLocal: new CANNON.Vec3(0, -1, 0),
          axleLocal: new CANNON.Vec3(AXLE_SIGN, 0, 0),
          chassisConnectionPointLocal: new CANNON.Vec3((side * def.width) / 2, 0, end * def.length * def.wheelFactor),
          // Longer travel lets each wheel climb creek stones independently instead of
          // lifting the whole chassis or treating the rock as a wall.
          suspensionStiffness: end > 0 ? susp.front.stiffness : susp.rear.stiffness,
          suspensionRestLength: def.suspensionRestLength ?? 0.64,
          maxSuspensionTravel: def.maxSuspensionTravel ?? 0.68,
          dampingRelaxation: end > 0 ? susp.front.rebound : susp.rear.rebound,
          dampingCompression: end > 0 ? susp.front.compression : susp.rear.compression,
          maxSuspensionForce: def.maxSuspensionForce ?? 1e5,
          frictionSlip: 2.35,
          // How much spring force reaches the body as roll. Cannon's default is far too low for a real body roll.
          rollInfluence: def.rollInfluence ?? 0.6,
        });
      }
    }
    this.vehicle.addToWorld(world);
    this.susp = susp;
    this.preStepHook = () => this._preStep();
    world.addEventListener('preStep', this.preStepHook);
    this.steer = 0;
    this.flippedTime = 0;
    this.lowRange = false;
    this.driftAssist = false;
  }

  /**
   * Runs before every physics substep (cannon's preStep event), so anti-roll forces and tyre grip are applied
   * each time the world integrates, not once per frame.
   */
  _preStep() {
    const { vehicle, chassis, susp } = this;
    if (!vehicle || !chassis || !susp) return;
    const infos = vehicle.wheelInfos;
    const compression = (w) => (w.isInContact ? Math.max(0, w.suspensionRestLength - w.suspensionLength) : 0);

    // Anti-roll bars: a force pair between the two wheels of an axle that resists differences in compression.
    // Wheel index: 0 rear, 1 front, 2 rear, 3 front, paired left-right as [0,2] (rear) and [1,3] (front).
    const antiRollScale = this.offroad ? DRIVE_TUNING.offroadAntiRollScale : 1;
    for (const [a, b, kappa] of [[0, 2, susp.arbRear], [1, 3, susp.arbFront]]) {
      const f = chassis.mass * kappa * antiRollScale * (compression(infos[a]) - compression(infos[b]));
      if (f === 0) continue;
      const up = chassis.vectorToWorldFrame(UP_AXIS);
      // The bar pushes the more-compressed (outer) wheel down and the other up, which opposes roll.
      const pull = [[infos[a], 1], [infos[b], -1]];
      for (const [w, sign] of pull) {
        const point = chassis.pointToWorldFrame(w.chassisConnectionPointLocal);
        chassis.applyForce(up.scale(sign * f), point.vsub(chassis.position));
      }
    }

    // Tyres: a wheel that slides sideways loses grip (see tyreGripFactor). Peak grip is unchanged.
    const fwd = chassis.vectorToWorldFrame(FORWARD_AXIS);
    const up = chassis.vectorToWorldFrame(UP_AXIS);
    for (let i = 0; i < 4; i++) {
      const w = infos[i];
      const contact = w.raycastResult?.hitPointWorld;
      if (!w.isInContact || !contact) { w.frictionSlip = this.baseGrip; continue; }
      const steer = new CANNON.Quaternion().setFromAxisAngle(up, w.steering || 0);
      const wheelFwd = steer.vmult(fwd);
      const wheelLat = up.cross(wheelFwd);
      const v = chassis.getVelocityAtWorldPoint(contact, new CANNON.Vec3());
      const along = Math.abs(v.dot(wheelFwd));
      const across = Math.abs(v.dot(wheelLat));
      // Floor the speed in the slip-angle maths so a stationary wheel does not read as fully sliding.
      const slipAngle = Math.atan2(across, Math.max(along, 1));
      const rearWheel = i === 0 || i === 2;
      const driftGrip = this.driftAssist && rearWheel ? DRIVE_TUNING.driftRearGrip : 1;
      w.frictionSlip = this.baseGrip * driftGrip * tyreGripFactor(slipAngle);
    }
  }

  setLowRange(enabled) {
    this.lowRange = !!enabled;
    return this.lowRange;
  }

  teleport(x, y, z, heading) {
    const c = this.chassis;
    c.position.set(x, y, z);
    c.velocity.setZero();
    c.angularVelocity.setZero();
    c.quaternion.setFromEuler(0, heading, 0);
    this.flippedTime = 0;
    this.driftAssist = false;
  }

  /** Freeze the vehicle cleanly when the player gets out; physics resumes on re-entry. */
  park() {
    if (!this.chassis) return;
    this.chassis.velocity.setZero();
    this.chassis.angularVelocity.setZero();
    this.chassis.force.setZero();
    this.chassis.torque.setZero();
    this.steer = 0;
    this.driftAssist = false;
  }

  /**
   * @param def      vehicle definition
   * @param visual   {group, wheels[]} three.js objects to pose
   * @param state    shared player state (written: x,z,y,h,v,hit,land,air,ss)
   * @param input    {th, br, st}  throttle 0/1, brake 0/1, steer -1..1
   * @param surface  the surface under the car (grip, drag, ...)
   * @param colliders ColliderGrid of the current map
   * @param map      current map ({bound, heightAt})
   * @param dynamics moving obstacles (traffic, pedestrians): objects with resolve(pos, vel, radius, heading, halfLength) -> impact
   */
  step(def, visual, state, input, surface, dt, colliders, map, dynamics = []) {
    const chassis = this.chassis, vehicle = this.vehicle;
    const q = chassis.quaternion;
    const mass = chassis.mass;
    const grip = surface.grip;
    const forwardSpeed = chassis.velocity.dot(q.vmult(_axisZ, _fwd));

    chassis.linearDamping = 0.02 + 0.06 * (surface.drag - 1);

    let engine = 0;
    // Brake and coast forces are in newtons, but cannon's setBrake takes an impulse per physics step, so they are
    // converted with FIXED_STEP below. (Used as impulses directly, coasting dragged the car at 0.26 g.)
    let brake = mass * G * 0.02 * surface.drag; // light engine braking while coasting, about 0.02 g
    const offroad = !!surface.offroad;
    // Pedals are analogue when the driver assists (cruise control, comfort shaping) supply `thr` / `brk` (0..1);
    // otherwise the keys' on/off `th` / `br` behave exactly as before.
    const thr = input.thr ?? (input.th ? 1 : 0);
    const brk = input.brk ?? (input.br ? 1 : 0);
    if (thr > 0) {
      engine = mass * engineAccel(def, forwardSpeed, surface, this.lowRange) * thr;
      brake = 0;
    }
    if (brk > 0) {
      if (!input.br || forwardSpeed > 1.5) brake = mass * G * 0.9 * brk; // about 0.9 g at full pedal, limited by the tyres in practice
      else {
        const surfaceTorque = offroad ? 1.16 : 1;
        engine = -mass * def.power * 0.25 * Math.max(0, 1 + forwardSpeed / 12) * (this.lowRange ? 1.42 : 1) * surfaceTorque;
        brake = 0;
      }
    }

    // Preserve more steering angle than the previous high-speed clamp. This helps
    // the vehicle rotate into a bend while keeping the response progressive.
    const steerTarget = input.st * def.steering * steeringRatioForSpeed(forwardSpeed);
    const steerResponse = steeringResponseForSpeed(forwardSpeed);
    this.steer += (steerTarget - this.steer) * Math.min(1, steerResponse * dt);

    // A brake tap while turning acts on the rear axle more strongly. This deliberately
    // unlocks a recoverable slide instead of braking all four tyres equally and pushing
    // the vehicle straight through the corner.
    this.driftAssist = shouldUseDriftBrake(input, forwardSpeed);
    this.offroad = offroad;
    this.baseGrip = (offroad ? 1.0 : 0.9) * grip * (this.lowRange ? 1.06 : 1);

    for (let i = 0; i < 4; i++) {
      // Every wheel remains driven; low range increases torque, not the top-speed target.
      vehicle.applyEngineForce((ENGINE_SIGN * engine) / 4, i);
      vehicle.setBrake(brake * wheelBrakeFraction(i, this.driftAssist) * FIXED_STEP, i);
      if (i & 1) vehicle.setSteeringValue(STEER_SIGN * this.steer, i);
    }

    this.physics.step(dt);

    const pos = chassis.position;
    const vel = chassis.velocity;

    // obstacles (static colliders + moving traffic) and world bounds
    const heading = Math.atan2(q.vmult(_axisZ, _fwd).x, _fwd.z);
    const radius = def.width / 2 + 0.4;
    state.hit = resolveColliders(colliders, pos, vel, radius, heading, def.length / 2);
    for (const d of dynamics) state.hit = Math.max(state.hit, d.resolve(pos, vel, radius, heading, def.length / 2));
    const b = map.bound;
    if (Math.abs(pos.x) > b) { pos.x = Math.sign(pos.x) * b; vel.x = 0; }
    if (Math.abs(pos.z) > b) { pos.z = Math.sign(pos.z) * b; vel.z = 0; }

    const fwd = q.vmult(_axisZ, _fwd);
    const up = q.vmult(_axisY, _up);

    // flipped for too long -> put it back on its wheels
    if (up.y < 0.2) {
      this.flippedTime += dt;
      if (this.flippedTime > 2.5) this.teleport(pos.x, map.heightAt(pos.x, pos.z) + 1.6, pos.z, Math.atan2(fwd.x, fwd.z));
    } else this.flippedTime = 0;

    state.x = pos.x;
    state.z = pos.z;
    state.h = Math.atan2(fwd.x, fwd.z);
    state.v = vel.dot(fwd);

    const air = !vehicle.wheelInfos.some((w) => w.isInContact);
    state.land = this.wasAir && !air ? Math.max(0, -this.lastVy) : 0;
    this.wasAir = air;
    this.lastVy = vel.y;
    state.air = air;
    state.ss = this.steer;

    // pose the visual vehicle
    let suspension = 0;
    for (const w of vehicle.wheelInfos) suspension += w.suspensionLength / 4;
    const drop = suspension + def.wheelRadius;
    visual.group.position.set(pos.x - up.x * drop, pos.y - up.y * drop, pos.z - up.z * drop);
    visual.group.quaternion.set(q.x, q.y, q.z, q.w);
    state.y = visual.group.position.y;

    for (let i = 0; i < 4; i++) {
      const wheel = visual.wheels[i];
      wheel.position.y = (wheel.userData.baseY ?? def.wheelRadius) + (suspension - vehicle.wheelInfos[i].suspensionLength) * (wheel.userData.unit || 1);
      wheel.rotation.order = 'YXZ';
      wheel.rotation.y = i & 1 ? this.steer * STEER_SIGN : 0;
      wheel.rotation.x += (state.v * dt) / def.wheelRadius;
    }
  }
}
