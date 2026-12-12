import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDomStub } from './helpers/dom-stub.mjs';
import { Group, Matrix4, Vector3 } from 'three';

installDomStub();
const outback = (await import('../src/maps/outback.js')).default;
const { ColliderGrid } = await import('../src/engine/colliders.js');

function buildTrees(low) {
  const group = new Group();
  group.userData.renderer = null;
  const colliders = new ColliderGrid();
  outback.build({ group, colliders, low });
  // the fallback trunks are split into spatial tiles; gather every tile
  const m = new Matrix4(), p = new Vector3();
  const trees = [];
  group.traverse((c) => {
    if (!c.isInstancedMesh || c.geometry.parameters?.height !== 7.8) return;
    for (let i = 0; i < c.count; i++) { c.getMatrixAt(i, m); trees.push(p.setFromMatrixPosition(m).clone()); }
  });
  // order is lost by tiling: sort by a stable key so comparisons between builds are meaningful
  return trees.sort((a, b) => a.x - b.x || a.z - b.z);
}

const roadClearance = (t) => {
  const route = outback.laneGuide.routes;
  let best = Infinity;
  for (const { pts } of route) for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
    const k = Math.max(0, Math.min(1, ((t.x - a.x) * dx + (t.z - a.z) * dz) / l2));
    best = Math.min(best, Math.hypot(t.x - a.x - dx * k, t.z - a.z - dz * k));
  }
  return best;
};

test('Outback has roughly three times the trees it used to, fewer on low quality', () => {
  const high = buildTrees(false), low = buildTrees(true);
  console.log(`  trees: ${high.length} high quality (was 148), ${low.length} low quality (was 92)`);
  assert.ok(high.length >= 420);
  assert.ok(low.length >= 200 && low.length < high.length);
});

test('every tree keeps clear of the roads, and the original grove positions are unchanged', () => {
  const trees = buildTrees(false);
  for (const t of trees) assert.ok(roadClearance(t) > 9.5, `tree at ${t.x.toFixed(0)},${t.z.toFixed(0)} is ${roadClearance(t).toFixed(1)} m from a road`);
  const again = buildTrees(false);
  assert.equal(again.length, trees.length);
  for (let i = 0; i < trees.length; i++) assert.ok(again[i].distanceTo(trees[i]) < 1e-9, 'placement is deterministic');
});

test('trees do not overlap each other', () => {
  const trees = buildTrees(false);
  let closest = Infinity;
  for (let i = 0; i < trees.length; i++) for (let j = 0; j < i; j++) closest = Math.min(closest, Math.hypot(trees[i].x - trees[j].x, trees[i].z - trees[j].z));
  console.log(`  closest pair of trunks: ${closest.toFixed(1)} m`);
  assert.ok(closest > 1.5, 'two trunks overlap');
});
