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
