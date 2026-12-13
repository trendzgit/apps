/** Shared, testable driving response curves and brake distribution. */
export const DRIVE_TUNING = Object.freeze({
  steerFadeStart: 3.5,
  steerFadeEnd: 24,
  highSpeedSteerFloor: 0.58,
  steerResponseLow: 9.5,
  steerResponseHigh: 7.5,
  driftMinSpeed: 3.6,
  driftSteerThreshold: 0.18,
  driftRearGrip: 0.72,
  offroadAntiRollScale: 0.55,
});

const clamp01 = (value) => Math.max(0, Math.min(1, value));

/** Preserve useful steering angle at speed without making high-speed corrections twitchy. */
export function steeringRatioForSpeed(speed) {
  const t = clamp01((Math.abs(speed) - DRIVE_TUNING.steerFadeStart)
    / (DRIVE_TUNING.steerFadeEnd - DRIVE_TUNING.steerFadeStart));
  const eased = t * t * (3 - 2 * t);
  return 1 - (1 - DRIVE_TUNING.highSpeedSteerFloor) * eased;
}

export function steeringResponseForSpeed(speed) {
  const t = clamp01((Math.abs(speed) - DRIVE_TUNING.steerFadeStart)
    / (DRIVE_TUNING.steerFadeEnd - DRIVE_TUNING.steerFadeStart));
  const eased = t * t * (3 - 2 * t);
  return DRIVE_TUNING.steerResponseLow
    + (DRIVE_TUNING.steerResponseHigh - DRIVE_TUNING.steerResponseLow) * eased;
}

/** Brake + meaningful steering at road speed becomes a controllable rear-axle slide. */
export function shouldUseDriftBrake(input, forwardSpeed) {
  return !!input?.br
    && forwardSpeed > DRIVE_TUNING.driftMinSpeed
    && Math.abs(input?.st || 0) >= DRIVE_TUNING.driftSteerThreshold;
}

/** Wheel order is rear-left, front-left, rear-right, front-right. Fractions sum to 1. */
export function wheelBrakeFraction(index, driftAssist) {
  if (!driftAssist) return 0.25;
  return index % 2 === 0 ? 0.38 : 0.12;
}

// ---------------------------------------------------------------------------------------------------------------
// Comfort driving: input shaping and lateral-acceleration limits (used by driverAssist.js)
// ---------------------------------------------------------------------------------------------------------------

/**
 * Probing the raycast-vehicle model shows the tyres saturate at about 8.3 m/s^2 of lateral acceleration, and that a
 * digital key press (full lock) reaches that at ~10 % of lock at 108 km/h. These numbers keep manual driving
 * progressive, and let the assists corner the way a passenger would call smooth.
 */
export const COMFORT = Object.freeze({
  /** Manual steering is limited so it can't ask for more lateral acceleration than this (m/s^2). */
  lateralAccel: 5.5,
  /** Lane keeping and the cruise curve-speed limiter aim for this (m/s^2). */
  assistLateralAccel: 3.0,
  /** Key steering ramps (units of full lock per second): [at standstill, at 30 m/s]. */
  turnInRate: [3.2, 1.1],
  /** Self-centring when the key is released: [at standstill, at 30 m/s]. */
  centreRate: [5.5, 2.6],
  throttleUp: 2.6, throttleDown: 5,
  brakeUp: 4.5, brakeDown: 7,
});

const lerp = (a, b, t) => a + (b - a) * t;

/** Wheelbase estimate from the vehicle definition (wheels sit at +-length * wheelFactor). */
export function wheelbaseOf(def) {
  return 2 * def.length * (def.wheelFactor ?? 0.32);
}

/**
 * Largest steering input (0..1 of the speed-scaled lock) that keeps lateral acceleration under `maxLateral`,
 * from the kinematic relation a = v^2 * tan(delta) / wheelbase. Barely restricts parking-lot speeds.
 */
export function comfortSteerLimit(def, speed, maxLateral = COMFORT.lateralAccel) {
  const v = Math.abs(speed);
  if (v < 2.5) return 1;
  const delta = Math.atan((maxLateral * wheelbaseOf(def)) / (v * v));
  const lock = def.steering * steeringRatioForSpeed(v);
  return clamp01(delta / lock);
}

/** Rate-limit a digital steering key (-1, 0, 1) into a smooth analogue input. Turn-in is slower than centring. */
export function shapeSteering(current, target, speed, dt) {
  const k = clamp01(Math.abs(speed) / 30);
  const returning = target * current < 0 || Math.abs(target) < Math.abs(current);
  const rate = returning ? lerp(COMFORT.centreRate[0], COMFORT.centreRate[1], k) : lerp(COMFORT.turnInRate[0], COMFORT.turnInRate[1], k);
  const step = rate * dt;
  return current + Math.max(-step, Math.min(step, target - current));
}

/** Ramp a pedal (0..1) so a tap on the key is a progressive push. */
export function shapePedal(current, target, dt, up, down) {
  const step = (target > current ? up : down) * dt;
  return current + Math.max(-step, Math.min(step, target - current));
}

/**
 * Forward acceleration (m/s^2, per unit of throttle) the drivetrain can deliver, mirroring the engine model used by
 * VehiclePhysics.step. The cruise controller inverts this to turn a wanted acceleration into a throttle position.
 */
export function engineAccel(def, forwardSpeed, surface = {}, lowRange = false) {
  const speedLimit = def.topSpeed * (lowRange ? 0.38 : 1);
  const fraction = Math.max(0, forwardSpeed) / Math.max(1, speedLimit);
  const grip = surface.grip ?? 1;
  const torque = surface.offroad ? 1.16 : 1;
  return Math.max(0, 1 - fraction) * def.power * 0.5 * (0.6 + 0.4 * grip) * torque * (lowRange ? 1.62 : 1);
}
