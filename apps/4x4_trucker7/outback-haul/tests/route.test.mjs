import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { installDomStub } from './helpers/dom-stub.mjs';

installDomStub();
const { default: farmland } = await import('../src/maps/farmland.js');
const rr = await import('../src/maps/builders/riverRidge.js');

// Build Green Valley once and record every collider it registers. Each is tagged by the function that
// created it (read from the call stack), so the tests check the right objects. Within farmland's own
// scatter the order is: visible trees, then 90 rocks, then 70 bales, then one silo per farm.
const circles = [];
const record = (x, z, r) => {
  const stack = new Error().stack || '';
  const source = stack.includes('addTrailBoulders') ? 'boulder' : stack.includes('addRiverRocks') ? 'streamRock' : 'scatter';
  circles.push({ x, z, r, source });
};
const realWarn = console.warn;
console.warn = () => {}; // the Kenney library fails offline by design in tests
farmland.build({
  group: new Group(),
  colliders: { addCircle: record, addBox: () => {} },
  low: false,
  physics: null,
});
console.warn = realWarn;

const ROCKS = 90, BALES = 70, SILOS = farmland.locations.length;
const scatter = circles.filter((c) => c.source === 'scatter');
const tail = scatter.slice(scatter.length - (ROCKS + BALES + SILOS));
const trees = scatter.slice(0, scatter.length - (ROCKS + BALES + SILOS));
const rocks = tail.slice(0, ROCKS);
const bales = tail.slice(ROCKS, ROCKS + BALES);
const boulders = circles.filter((c) => c.source === 'boulder');
const streamRocks = circles.filter((c) => c.source === 'streamRock');

test('the expected number of procedural objects is placed', () => {
  assert.equal(rocks.length, ROCKS);
  assert.equal(bales.length, BALES);
  assert.ok(trees.length > 300, `only ${trees.length} trees placed`);
  assert.ok(boulders.length >= 15, `only ${boulders.length} trail boulders placed`);
  assert.ok(streamRocks.length >= 20, `only ${streamRocks.length} solid stream rocks placed`);
});

test('trail boulders keep 5.6 m from every part of the road, and stay out of the river', () => {
  for (const c of boulders) {
    assert.ok(rr.riverRidgeTrailDistance(c.x, c.z) >= 5.6, `boulder ${c.x.toFixed(1)}, ${c.z.toFixed(1)} is within 5.6 m of the road`);
    assert.equal(rr.riverRidgeWaterAt(c.x, c.z), false, `boulder in the river at ${c.x.toFixed(1)}, ${c.z.toFixed(1)}`);
  }
});

test('solid stream rocks keep clear of the road and the ford crossing', () => {
  for (const c of streamRocks) {
    assert.ok(rr.riverRidgeTrailDistance(c.x, c.z) >= 4, `stream rock ${c.x.toFixed(1)}, ${c.z.toFixed(1)} is within 4 m of the road`);
    assert.ok(Math.abs(c.z - rr.FORD_Z) >= 13, `stream rock sits on the ford crossing at z=${c.z.toFixed(1)}`);
  }
});

test('no rock sits in the river channel or on the trail', () => {
  for (const c of rocks) {
    assert.equal(rr.riverRidgeWaterAt(c.x, c.z), false, `rock in river at ${c.x.toFixed(1)}, ${c.z.toFixed(1)}`);
    assert.ok(rr.riverRidgeTrailDistance(c.x, c.z) >= 7, `rock ${c.x.toFixed(1)}, ${c.z.toFixed(1)} is within 7 m of the trail`);
  }
});

test('no hay bale sits on the hillside road', () => {
  for (const c of bales) {
    assert.equal(rr.riverRidgeWaterAt(c.x, c.z), false);
    assert.ok(rr.riverRidgeTrailDistance(c.x, c.z) >= 7, `bale ${c.x.toFixed(1)}, ${c.z.toFixed(1)} is within 7 m of the trail`);
  }
});

test('trees keep their existing 13 m route clearance', () => {
  for (const c of trees) assert.ok(rr.riverRidgeRouteClear(c.x, c.z, 13), `tree ${c.x.toFixed(1)}, ${c.z.toFixed(1)} is inside the route corridor`);
});

test('the road keeps 10 m+ between its own parts (except the known ford-approach crossing)', async () => {
  const { CatmullRomCurve3, Vector3 } = await import('three');
  const S = new CatmullRomCurve3(rr.TRAIL_POINTS.map(([x, z]) => new Vector3(x, 0, z)), false, 'centripetal').getPoints(900);
  const arc = [0];
  for (let i = 1; i < S.length; i++) arc.push(arc[i - 1] + Math.hypot(S[i].x - S[i - 1].x, S[i].z - S[i - 1].z));
  // The hillside loop crosses the ford approach near (-312, -349). That crossing is an existing junction, not a
  // new problem, so points close to it are excluded here.
  const nearCrossing = (p) => Math.hypot(p.x + 312, p.z + 349) < 15;
  let worst = Infinity, where = null;
  for (let i = 0; i < S.length; i += 2) {
    if (nearCrossing(S[i])) continue;
    for (let j = i + 1; j < S.length; j += 2) {
      if (arc[j] - arc[i] < 60 || nearCrossing(S[j])) continue;
      const d = Math.hypot(S[i].x - S[j].x, S[i].z - S[j].z);
      if (d < worst) { worst = d; where = [S[i], S[j]]; }
    }
  }
  assert.ok(worst >= 10, `road parts ${worst.toFixed(1)} m apart near (${where[0].x.toFixed(0)}, ${where[0].z.toFixed(0)})`);
});

test('the far-side switchbacks climb no steeper than 25%', async () => {
  const { default: farmlandMod } = await import('../src/maps/farmland.js');
  const { CatmullRomCurve3, Vector3 } = await import('three');
  const S = new CatmullRomCurve3(rr.TRAIL_POINTS.map(([x, z]) => new Vector3(x, 0, z)), false, 'centripetal').getPoints(900);
  const join = S.reduce((best, p, i) => {
    const d = Math.hypot(p.x + 178, p.z + 386);
    return d < best.d ? { d, i } : best;
  }, { d: Infinity, i: 0 }).i;
  let worst = 0;
  for (let i = join + 1; i < S.length; i++) {
    const a = S[i - 1], b = S[i];
    const run = Math.hypot(b.x - a.x, b.z - a.z);
    worst = Math.max(worst, Math.abs(farmlandMod.heightAt(b.x, b.z) - farmlandMod.heightAt(a.x, a.z)) / Math.max(run, 1e-6));
  }
  assert.ok(worst <= 0.25, `new switchbacks reach ${(worst * 100).toFixed(1)}% grade`);
});
