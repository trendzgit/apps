import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CatmullRomCurve3, Vector3 } from 'three';
import { installDomStub } from './helpers/dom-stub.mjs';

installDomStub();
const rr = await import('../src/maps/builders/riverRidge.js');

// Reference implementation: the original full scan over every trail segment.
const samples = new CatmullRomCurve3(rr.TRAIL_POINTS.map(([x, z]) => new Vector3(x, 0, z)), false, 'centripetal').getPoints(360);
function bruteDistance(x, z) {
  let best = Infinity;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    const dx = b.x - a.x, dz = b.z - a.z;
    const len2 = dx * dx + dz * dz;
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / len2)) : 0;
    best = Math.min(best, Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t)));
  }
  return best;
}

// Deterministic points: the river, the ford, the hillside and well beyond them.
let seed = 12345;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const points = Array.from({ length: 4000 }, () => [-520 + rand() * 420, -500 + rand() * 330]);

test('bounds-pruned trail distance gives the same answer as a full scan', () => {
  let worst = 0;
  for (const [x, z] of points) worst = Math.max(worst, Math.abs(rr.riverRidgeTrailDistance(x, z) - bruteDistance(x, z)));
  assert.ok(worst < 1e-9, `largest difference from the reference was ${worst}`);
});

test('cutoff form is exact within the cutoff and Infinity beyond it', () => {
  for (const cutoff of [3.2, 4.4, 7, 13, 40]) {
    for (const [x, z] of points) {
      const exact = bruteDistance(x, z);
      const expected = exact <= cutoff ? exact : Infinity;
      const got = rr.riverRidgeTrailDistance(x, z, cutoff);
      if (expected === Infinity) assert.equal(got, Infinity, `cutoff ${cutoff} at ${x.toFixed(2)}, ${z.toFixed(2)}`);
      else assert.ok(Math.abs(got - expected) < 1e-9, `cutoff ${cutoff}: got ${got}, expected ${expected}`);
    }
  }
});

test('route-clear helper agrees with its definition', () => {
  for (const [x, z] of points.slice(0, 500)) {
    const expected = !rr.riverRidgeWaterAt(x, z) && bruteDistance(x, z) >= 7;
    assert.equal(rr.riverRidgeRouteClear(x, z, 7), expected);
  }
});

test('report: trail distance speed (informational)', (t) => {
  const N = 40000;
  let s = 0, t0 = performance.now();
  for (let i = 0; i < N; i++) s += bruteDistance(points[i % points.length][0], points[i % points.length][1]);
  const brute = performance.now() - t0;
  t0 = performance.now();
  for (let i = 0; i < N; i++) s += rr.riverRidgeTrailDistance(points[i % points.length][0], points[i % points.length][1]);
  const fast = performance.now() - t0;
  t.diagnostic(`full scan ${(brute * 1000 / N).toFixed(2)} us/call, pruned ${(fast * 1000 / N).toFixed(2)} us/call, ${(brute / fast).toFixed(1)}x (checksum ${s.toFixed(0)})`);
  assert.ok(Number.isFinite(s));
});
