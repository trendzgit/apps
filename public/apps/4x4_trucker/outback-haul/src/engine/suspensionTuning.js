// Suspension and tyre tuning, derived from physical targets rather than typed-in numbers.
//
// cannon's RaycastVehicle applies, per wheel, a force of  chassisMass * (stiffness * compression - damping * velocity).
// The chassis mass is in every term, so for an axle with weight share s (two wheels):
//     natural frequency  ω² = 2k / s        damping ratio  ζ = c / (s · ω)
// which gives  k = s·ω²/2  and  c = ζ·s·ω  for the chosen bounce frequency and damping ratio.
//
// Defaults are a realistic off-road setup: body bounce about 1.5 Hz and damping ratio 0.3 in compression and
// 0.4 in rebound. The previous numbers worked out to ratios of 0.5 to 0.8, which is overdamped and makes the
// car feel heavy and stiff rather than like a loaded 4x4.

export const FRONT_WEIGHT = 0.55;
export const DEFAULT_BOUNCE_HZ = 1.5;
export const DEFAULT_ZETA_COMPRESSION = 0.3;
export const DEFAULT_ZETA_REBOUND = 0.4;
export const DEFAULT_ARB_FRONT = 0.6; // anti-roll bar stiffness as a fraction of the front spring stiffness
export const DEFAULT_ARB_REAR = 0.4;

/** Per-axle suspension values for a vehicle definition. Optional def fields override the defaults. */
export function deriveSuspension(def = {}) {
  const omega = 2 * Math.PI * (def.suspensionHz ?? DEFAULT_BOUNCE_HZ);
  const frontShare = def.frontWeight ?? FRONT_WEIGHT;
  const zetaC = def.dampingRatioCompression ?? DEFAULT_ZETA_COMPRESSION;
  const zetaR = def.dampingRatioRebound ?? DEFAULT_ZETA_REBOUND;
  // Both axles get the same bounce frequency because each stiffness is scaled by that axle's share of the weight.
  const axle = (share) => ({
    stiffness: (share * omega * omega) / 2,
    compression: zetaC * share * omega,
    rebound: zetaR * share * omega,
  });
  const front = axle(frontShare);
  const rear = axle(1 - frontShare);
  return {
    front,
    rear,
    arbFront: (def.arbFront ?? DEFAULT_ARB_FRONT) * front.stiffness,
    arbRear: (def.arbRear ?? DEFAULT_ARB_REAR) * rear.stiffness,
  };
}

// Tyre grip against slip angle. Full grip up to about 6 degrees; beyond that the tyre slides and its grip
// falls over about 5 degrees to TYRE_SLIDE_RATIO of peak. The solver's friction limit is scaled by this.
export const TYRE_PEAK_SLIP = 0.1;   // rad, about 5.7 degrees
export const TYRE_FALLOFF = 0.09;    // rad over which grip falls away once sliding
export const TYRE_SLIDE_RATIO = 0.82;

/**
 * Baseline tyre grip by surface. The old 0.9 road / 1.0 off-road scale made even dry gravel and asphalt
 * feel needlessly loose. This small increase firms up ordinary steering without changing the slip-angle falloff,
 * rear-axle brake-drift assist, or the relative penalties for sand, mud and water.
 */
export function baseTyreGrip(surface = {}, lowRange = false) {
  const surfaceGrip = Number.isFinite(surface.grip) ? surface.grip : 1;
  const baseScale = surface.offroad ? 1.08 : 1.02;
  return baseScale * surfaceGrip * (lowRange ? 1.06 : 1);
}

export function tyreGripFactor(slipAngle, slideRatio = TYRE_SLIDE_RATIO) {
  const a = Math.abs(slipAngle);
  if (a <= TYRE_PEAK_SLIP) return 1;
  return 1 - (1 - slideRatio) * (1 - Math.exp(-(a - TYRE_PEAK_SLIP) / TYRE_FALLOFF));
}
