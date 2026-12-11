import { Vector3 } from 'three';

/**
 * Pure helpers for Phase 9 lighting. They have no renderer or DOM dependency, so they are unit-tested
 * (tests/lighting.test.mjs) and shared by Atmosphere.
 */

const UP = new Vector3(0, 1, 0);
const _x = new Vector3(), _y = new Vector3(), _z = new Vector3();
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const mix = (a, b, t) => a + (b - a) * t;

/**
 * Snap `focus` to the sun shadow map's texel grid. Without this the shadow box slides continuously with the
 * player, so every shadow edge shimmers as it crosses texels. The basis matches Matrix4.lookAt(sun, target, up),
 * which is how three.js orients the directional light's shadow camera.
 * @param focus world position the shadow box is centred on
 * @param dir unit vector from the target toward the sun
 * @param texel world size of one shadow-map texel
 */
export function snapToTexelGrid(focus, dir, texel, out = new Vector3()) {
  _z.copy(dir);
  _x.crossVectors(UP, _z);
  if (_x.lengthSq() === 0) { // sun exactly overhead: three.js nudges z the same way
    _z.z += 0.0001;
    _x.crossVectors(UP, _z);
  }
  _x.normalize();
  _y.crossVectors(_z, _x);
  const px = focus.dot(_x);
  const py = focus.dot(_y);
  const dx = Math.round(px / texel) * texel - px;
  const dy = Math.round(py / texel) * texel - py;
  return out.copy(focus).addScaledVector(_x, dx).addScaledVector(_y, dy);
}

/**
 * Tone-mapping exposure for the time of day. Gently brighter at dusk and night, where the lights are dim.
 * This is a time-based curve, not true eye adaptation (which would need a luminance read-back).
 * @param night 0 (day) .. 1 (night)
 * @param dusk 0..1 (peaks at sunrise/sunset)
 */
export function exposureFor(night, dusk) {
  return 1.25 + 0.3 * night + 0.08 * dusk;
}

/** Equirectangular texture coordinates three.js uses for a direction: u wraps 0..1, v = 1 at the zenith. */
export function equirectUV(dir) {
  const u = Math.atan2(dir.z, dir.x) / (Math.PI * 2) + 0.5;
  const v = Math.asin(Math.min(1, Math.max(-1, dir.y))) / Math.PI + 0.5;
  return { u, v };
}

const css = (c, k = 1) => `rgb(${c.map((v) => Math.round(clamp01(v * k) * 255)).join(',')})`;
const blend = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

/**
 * Paint the sky environment (equirectangular, zenith at the top) from the current sky colours, so reflections
 * on paint and glass follow the time of day. Colours are the same sRGB numbers the sky dome uses.
 * @param sunDir unit vector toward the sun
 */
export function paintSkyEnvironment(ctx, w, h, { zenith, horizon, day, dusk, sunDir }) {
  const earthDay = [0.5, 0.4, 0.31];
  const earthNight = [0.04, 0.045, 0.06];
  const earth = blend(earthNight, earthDay, day);
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, css(zenith));
  sky.addColorStop(0.3, css(blend(zenith, horizon, 0.55)));
  sky.addColorStop(0.49, css(horizon));
  sky.addColorStop(0.52, css(blend(horizon, earth, 0.55)));
  sky.addColorStop(1, css(earth, 0.55));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // Broad, soft sun glow (not a hard disc), fading out as the sun sets.
  const visible = clamp01((sunDir.y + 0.05) / 0.25);
  if (visible <= 0) return;
  const { u, v } = equirectUV(sunDir);
  const cx = u * w, cy = (1 - v) * h, r = w * 0.15;
  const warm = [1, mix(0.62, 0.94, clamp01(day - dusk * 0.6)), mix(0.4, 0.8, clamp01(day - dusk * 0.6))];
  const rgb = (a) => `rgba(${warm.map((c) => Math.round(c * 255)).join(',')},${a})`;
  for (const ox of [-w, 0, w]) { // draw wrapped copies so a glow near the seam is continuous
    const glow = ctx.createRadialGradient(cx + ox, cy, 2, cx + ox, cy, r);
    glow.addColorStop(0, rgb(0.85 * visible));
    glow.addColorStop(0.3, rgb(0.28 * visible));
    glow.addColorStop(1, rgb(0));
    ctx.fillStyle = glow;
    ctx.fillRect(cx + ox - r, cy - r, r * 2, r * 2);
  }
}
