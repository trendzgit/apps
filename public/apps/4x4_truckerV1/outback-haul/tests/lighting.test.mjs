import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3, Matrix4 } from 'three';
import { snapToTexelGrid, exposureFor, equirectUV, paintSkyEnvironment } from '../src/engine/lighting.js';

const rand = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// The basis three.js gives the shadow camera: Matrix4.lookAt(eye = sun, target, up).
function lightBasis(dir) {
  const m = new Matrix4().lookAt(dir.clone().multiplyScalar(120), new Vector3(), new Vector3(0, 1, 0));
  const e = m.elements;
  return { x: new Vector3(e[0], e[1], e[2]), y: new Vector3(e[4], e[5], e[6]), z: new Vector3(e[8], e[9], e[10]) };
}

test('snapToTexelGrid puts the focus on whole texels in light space and moves it by under one texel', () => {
  const r = rand(7);
  const texel = 60 / 2048;
  const dirs = [new Vector3(0.5, 0.7, 0.4), new Vector3(-0.8, 0.2, 0.3), new Vector3(0, 1, 0), new Vector3(0.001, 0.9999, 0)];
  for (const raw of dirs) {
    const dir = raw.clone().normalize();
    const basis = lightBasis(dir);
    for (let i = 0; i < 50; i++) {
      const focus = new Vector3((r() - 0.5) * 2000, r() * 50, (r() - 0.5) * 2000);
      const out = snapToTexelGrid(focus, dir, texel);
      const gx = out.dot(basis.x) / texel, gy = out.dot(basis.y) / texel;
      assert.ok(Math.abs(gx - Math.round(gx)) < 1e-3, `x not on grid: ${gx}`);
      assert.ok(Math.abs(gy - Math.round(gy)) < 1e-3, `y not on grid: ${gy}`);
      assert.ok(out.distanceTo(focus) <= texel * Math.SQRT1_2 + 1e-6, 'moved by more than half a texel diagonal');
      assert.ok(Math.abs(out.clone().sub(focus).dot(basis.z)) < 1e-6, 'moved along the light direction');
    }
  }
});

test('snapToTexelGrid is stable: tiny movements inside one texel keep the same snapped texel', () => {
  const dir = new Vector3(0.4, 0.8, 0.3).normalize();
  const basis = lightBasis(dir);
  const texel = 0.05;
  const a = snapToTexelGrid(new Vector3(100.0, 3, 50.0), dir, texel);
  const b = snapToTexelGrid(a.clone().addScaledVector(new Vector3(1, 0, 0), 0.004), dir, texel);
  // only the two axes across the shadow map are snapped; depth along the light is left alone on purpose
  assert.ok(Math.abs(a.dot(basis.x) - b.dot(basis.x)) < 1e-9);
  assert.ok(Math.abs(a.dot(basis.y) - b.dot(basis.y)) < 1e-9);
});

test('exposure rises toward night and never goes below the day value', () => {
  assert.equal(exposureFor(0, 0), 1.25);
  assert.ok(exposureFor(1, 0) > exposureFor(0, 0));
  assert.ok(exposureFor(0.5, 0.8) > exposureFor(0.5, 0));
});

test('equirectUV matches the three.js mapping', () => {
  assert.ok(Math.abs(equirectUV(new Vector3(0, 1, 0)).v - 1) < 1e-9);
  assert.ok(Math.abs(equirectUV(new Vector3(0, -1, 0)).v) < 1e-9);
  const east = equirectUV(new Vector3(1, 0, 0));
  assert.ok(Math.abs(east.u - 0.5) < 1e-9 && Math.abs(east.v - 0.5) < 1e-9);
});

function recorder() {
  const calls = { stops: [], fills: 0, glows: 0 };
  const grad = () => ({ addColorStop: (o, c) => calls.stops.push(c) });
  return {
    calls,
    ctx: { createLinearGradient: grad, createRadialGradient: () => { calls.glows++; return grad(); }, fillRect: () => { calls.fills++; }, set fillStyle(v) {} },
  };
}

test('paintSkyEnvironment draws wrapped sun glows by day and none at night, with valid colours', () => {
  const sky = { zenith: [0.18, 0.43, 0.78], horizon: [0.886, 0.824, 0.706], day: 1, dusk: 0, sunDir: new Vector3(0.3, 0.8, 0.5).normalize() };
  const dayRec = recorder();
  paintSkyEnvironment(dayRec.ctx, 512, 256, sky);
  assert.equal(dayRec.calls.glows, 3, 'three wrapped copies of the glow');
  for (const c of dayRec.calls.stops) assert.doesNotMatch(c, /NaN|undefined|Infinity/, c);

  const nightRec = recorder();
  paintSkyEnvironment(nightRec.ctx, 512, 256, { ...sky, day: 0, sunDir: new Vector3(0.3, -0.8, 0.5).normalize() });
  assert.equal(nightRec.calls.glows, 0, 'no glow with the sun well below the horizon');
  for (const c of nightRec.calls.stops) assert.doesNotMatch(c, /NaN|undefined|Infinity/, c);
});
