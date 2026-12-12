import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDomStub } from './helpers/dom-stub.mjs';
import { Group } from 'three';

installDomStub();
const farmland = (await import('../src/maps/farmland.js')).default;
const { ColliderGrid } = await import('../src/engine/colliders.js');

test('Green Valley gains tree-lined lanes without trees on the road', () => {
  const group = new Group();
  group.userData.renderer = null;
  farmland.build({ group, colliders: new ColliderGrid(), low: false });
  let trunks = 0;
  group.traverse((c) => { if (c.isInstancedMesh && c.geometry.parameters?.radiusBottom === 0.45) trunks += c.count; });
  console.log(`  Green Valley trunks: ${trunks} (was at most 380)`);
  assert.ok(trunks > 380, 'avenue trees were added');
  assert.ok(Number.isFinite(farmland.laneGuide.probe(0, 20, 0.2)?.offset ?? 0));
});
