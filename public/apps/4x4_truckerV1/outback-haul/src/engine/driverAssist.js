import {
  COMFORT, comfortSteerLimit, shapeSteering, shapePedal, engineAccel, wheelbaseOf, shouldUseDriftBrake,
  steeringRatioForSpeed,
} from './driveTuning.js';

const G = 9.81;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const KMH = 3.6;

/** Cruise-control tuning. Accelerations in m/s^2, jerk in m/s^3. */
export const CRUISE = Object.freeze({
  minSpeed: 20 / KMH, maxSpeed: 120 / KMH, defaultSpeed: 50 / KMH, step: 5 / KMH,
  accel: 1.5, decel: 2.2, jerkUp: 1.2, jerkDown: 2.0,
  speedGain: 0.5, integralGain: 0.3,
  headway: 1.8, standstillGap: 6,
});

/** Lane keeping tuning. */
export const LANE_KEEP = Object.freeze({
  minSpeed: 2.5, lookaheadBase: 6, lookaheadPerMs: 1.1, lookaheadMin: 9, lookaheadMax: 38,
  resumeDelay: 0.8, blendIn: 1.0, driverOverride: 0.08, smoothing: 0.18,
});

/**
 * "Calm drive": steering and pedal shaping, adaptive cruise control with curve-speed and obstacle awareness, and
 * lane centring. Pure logic: feed it the driver's keys each frame, get back the input for VehiclePhysics.step.
 *
 *   const drive = assist.update(dt, { input, state, def, surface, lowRange, guide, hazard });
 */
export class DriverAssist {
  constructor({ onEvent = () => {}, comfort = true } = {}) {
    this.onEvent = onEvent;
    this.comfort = comfort;
    this.reset();
  }

  reset() {
    this.cruiseOn = false;
    this.setSpeed = CRUISE.defaultSpeed;
    this.lkaOn = false;
    this.lkaStatus = 'off';
    this.steerIn = 0; this.thrIn = 0; this.brkIn = 0;
    this.aCmd = 0; this.integral = 0; this.speedTarget = 0;
    this.lkaSteer = 0; this.blend = 0; this.sinceDriver = 99;
    this.curv = 0; this.prevH = null;
    this.hazardAhead = false; this.limitedBy = '';
    this.overridden = false;
  }

  // ---- driver commands ------------------------------------------------------------------------------------------
  toggleCruise(speed) {
    if (this.cruiseOn) { this.cancelCruise('Cruise control off'); return false; }
    const v = Math.abs(speed);
    this.setSpeed = clamp(v >= CRUISE.minSpeed ? v : this.setSpeed, CRUISE.minSpeed, CRUISE.maxSpeed);
    this.cruiseOn = true; this.integral = 0; this.aCmd = 0;
    this.onEvent(`Cruise control set to ${Math.round(this.setSpeed * KMH)} km/h`);
    return true;
  }

  adjustCruise(deltaKmh) {
    if (!this.cruiseOn) { this.onEvent('Press V to switch cruise control on'); return; }
    const kmh = clamp(Math.round(this.setSpeed * KMH / 5) * 5 + deltaKmh, CRUISE.minSpeed * KMH, CRUISE.maxSpeed * KMH);
    this.setSpeed = kmh / KMH;
    this.onEvent(`Cruise ${Math.round(kmh)} km/h`);
  }

  cancelCruise(message) {
    this.cruiseOn = false; this.aCmd = 0; this.integral = 0;
    if (message) this.onEvent(message);
  }

  toggleLane(guide) {
    if (!this.lkaOn && !guide) { this.onEvent('Lane assist has no road data on this map'); return false; }
    this.lkaOn = !this.lkaOn;
    this.blend = 0;
    if (!this.lkaOn) this.lkaStatus = 'off';
    this.onEvent(this.lkaOn ? 'Lane assist on: it centres the car in its lane. Steer to take over' : 'Lane assist off');
    return this.lkaOn;
  }

  /** What the HUD and the instrument cluster show. */
  get info() {
    return {
      cruiseOn: this.cruiseOn, cruiseKmh: this.cruiseOn ? this.setSpeed * KMH : 0,
      cruiseActive: this.cruiseOn && !this.overridden, lkaOn: this.lkaOn, lka: this.lkaStatus,
      limitedBy: this.limitedBy, hazard: this.hazardAhead,
    };
  }

  // ---- per-frame --------------------------------------------------------------------------------------------------
  update(dt, { input, state, def, surface = {}, lowRange = false, guide = null, hazard = null }) {
    const v = state.v;
    const speed = Math.abs(v);

    // yaw rate -> current path curvature (low-passed), used to aim the obstacle probe
    if (this.prevH !== null && dt > 0 && speed > 1) {
      const dh = Math.atan2(Math.sin(state.h - this.prevH), Math.cos(state.h - this.prevH));
      this.curv += (clamp(dh / dt / v, -0.1, 0.1) - this.curv) * Math.min(1, 4 * dt);
    }
    this.prevH = state.h;

    const driverSteering = Math.abs(input.st) > 0.01;
    this.sinceDriver = driverSteering ? 0 : this.sinceDriver + dt;

    // ---- steering -----------------------------------------------------------------------------------------------
    const drifting = shouldUseDriftBrake(input, v);
    this.steerIn = this.comfort && !drifting ? shapeSteering(this.steerIn, input.st, speed, dt) : input.st;
    let st = this.steerIn;
    if (this.comfort && !drifting) st = clamp(st, -1, 1) * comfortSteerLimit(def, speed);

    let probe = null;
    if (this.lkaOn || this.cruiseOn) probe = guide ? guide.probe(state.x, state.z, state.h, this.lookahead(speed)) : null;
    const onRoad = probe && Math.abs(probe.offset) < probe.halfWidth + 2.5 && Math.abs(probe.headingError) < 1.1;

    if (this.lkaOn) {
      if (!onRoad) this.lkaStatus = 'unavailable';
      else if (speed < LANE_KEEP.minSpeed || v < 0) this.lkaStatus = 'standby';
      else if (driverSteering && Math.abs(input.st) > LANE_KEEP.driverOverride) this.lkaStatus = 'override';
      else if (this.sinceDriver < LANE_KEEP.resumeDelay) this.lkaStatus = 'override';
      else this.lkaStatus = 'active';
      const engaged = this.lkaStatus === 'active';
      if (engaged) this.blend = Math.min(1, this.blend + dt / LANE_KEEP.blendIn);
      else this.blend = 0;
      if (onRoad && speed >= LANE_KEEP.minSpeed && v > 0) {
        const want = this.pursuit(state, probe, def, speed);
        this.lkaSteer += (want - this.lkaSteer) * Math.min(1, dt / LANE_KEEP.smoothing);
      } else this.lkaSteer = 0;
      if (engaged) st = this.lkaSteer * this.blend + st * (1 - this.blend);
      if (this.lkaStatus === 'unavailable' && !this.warned) { this.warned = true; this.onEvent('Lane assist: no road ahead, you have the wheel'); }
      if (this.lkaStatus !== 'unavailable') this.warned = false;
    }

    // ---- pedals ---------------------------------------------------------------------------------------------------
    let thr, brk;
    this.limitedBy = '';
    this.hazardAhead = false;
    if (this.cruiseOn) {
      if (input.br) { this.cancelCruise('Cruise control off (brake)'); }
      else if (v < -0.5) this.cancelCruise('Cruise control off');
    }
    if (this.cruiseOn) {
      this.overridden = !!input.th;
      const out = this.cruise(dt, { v, def, surface, lowRange, probe: onRoad ? probe : null, state, hazard, input });
      if (!this.cruiseOn) { // an emergency just cancelled it: the brake is applied this frame
        thr = 0; brk = out.brk;
      } else if (this.overridden) { // the accelerator wins while it is held; cruise resumes when released
        this.thrIn = this.comfort ? shapePedal(this.thrIn, 1, dt, COMFORT.throttleUp, COMFORT.throttleDown) : 1;
        thr = this.thrIn; brk = 0; this.aCmd = 0;
      } else { thr = out.thr; brk = out.brk; this.thrIn = thr; }
      this.brkIn = brk;
    } else {
      this.overridden = false;
      if (this.comfort) {
        this.thrIn = shapePedal(this.thrIn, input.th ? 1 : 0, dt, COMFORT.throttleUp, COMFORT.throttleDown);
        this.brkIn = shapePedal(this.brkIn, input.br ? 1 : 0, dt, COMFORT.brakeUp, COMFORT.brakeDown);
        thr = this.thrIn; brk = this.brkIn;
      }
    }

    const drive = { th: input.th, br: input.br, st };
    if (thr !== undefined) { drive.thr = thr; drive.brk = brk; drive.th = thr > 0.02 ? 1 : 0; drive.br = input.br; }
    return drive;
  }

  lookahead(speed) {
    return clamp(LANE_KEEP.lookaheadBase + LANE_KEEP.lookaheadPerMs * speed, LANE_KEEP.lookaheadMin, LANE_KEEP.lookaheadMax);
  }

  /** Pure pursuit: steering input (-1..1, + = left) that curves the vehicle onto the aim point. */
  pursuit(state, probe, def, speed) {
    const dx = probe.target.x - state.x, dz = probe.target.z - state.z;
    const lx = dx * Math.cos(state.h) - dz * Math.sin(state.h);
    const lz = dx * Math.sin(state.h) + dz * Math.cos(state.h);
    const dist = Math.max(4, Math.hypot(lx, lz));
    const alpha = Math.atan2(lx, Math.max(0.5, lz));
    const delta = Math.atan((2 * wheelbaseOf(def) * Math.sin(alpha)) / dist);
    const lock = def.steering * steeringRatioForSpeed(speed);
    const limit = comfortSteerLimit(def, speed, COMFORT.lateralAccel);
    return clamp(delta / lock, -limit, limit);
  }

  cruise(dt, { v, def, surface, lowRange, probe, state, hazard }) {
    // 1. the speed we want: the set speed, limited by the 4L range, upcoming bends and what is ahead
    let target = Math.min(this.setSpeed, def.topSpeed * (lowRange ? 0.38 : 1) * 0.96);
    if (probe && probe.curvature > 1e-4) {
      const bend = Math.sqrt(COMFORT.assistLateralAccel / probe.curvature);
      if (bend < target) { target = Math.max(bend, 6); this.limitedBy = 'bend'; }
    }
    if (probe && probe.endsIn < 60) { target = Math.min(target, Math.max(4, probe.endsIn * 0.35)); this.limitedBy = 'road end'; }

    let emergency = false, needed = 0;
    if (hazard) {
      // look as far as the comfortable stopping distance, plus a time gap
      const reach = 30 + v * 3.5 + (v * v) / (2 * CRUISE.decel);
      const h = hazard({ x: state.x, z: state.z, h: state.h, curvature: this.curv, speed: v, halfWidth: def.width / 2 + 0.35, halfLength: def.length / 2 }, reach);
      if (h) {
        this.hazardAhead = true;
        const closing = Math.max(0, v - h.speed);
        const room = Math.max(0.5, h.gap - 4);
        needed = (closing * closing) / (2 * room); // deceleration needed to stop 4 m short
        if (needed > 7 && closing > 2) emergency = true;
        const desired = CRUISE.standstillGap + CRUISE.headway * v;
        if (h.gap < desired * 1.8) {
          const follow = Math.max(0, h.speed + (h.gap - desired) * 0.25);
          if (follow < target) { target = follow; this.limitedBy = h.kind === 'vehicle' ? 'traffic' : 'obstacle'; }
        }
      }
    }
    if (emergency) {
      this.cancelCruise('Obstacle ahead: braking!');
      return { thr: 0, brk: 1 };
    }
    this.speedTarget = target;

    // 2. wanted acceleration with comfort and jerk limits
    const err = target - v;
    const aDes = clamp(CRUISE.speedGain * err, -CRUISE.decel, CRUISE.accel);
    this.aCmd += clamp(aDes - this.aCmd, -CRUISE.jerkDown * dt, CRUISE.jerkUp * dt);
    if (needed > CRUISE.decel * 0.9) this.aCmd = Math.min(this.aCmd, -Math.min(needed * 1.1, 6)); // physics wins over comfort
    if (Math.abs(err) < 1.2 && Math.abs(this.aCmd) < 0.8 && target > 1) this.integral = clamp(this.integral + CRUISE.integralGain * err * dt, -1.5, 2.5);
    const a = this.aCmd + this.integral;

    // a stop target (queue, obstacle): hold the car still
    if (target < 0.5 && v < 2) return { thr: 0, brk: 0.4 };

    // 3. invert the drivetrain: throttle for +a, brake for strong -a, coast in between
    if (a >= -0.3) {
      const avail = Math.max(1.2, engineAccel(def, v, surface, lowRange));
      return { thr: clamp(a / avail, 0, 1), brk: 0 };
    }
    return { thr: 0, brk: clamp((-a - 0.2) / (0.9 * G), 0, 1) };
  }
}
