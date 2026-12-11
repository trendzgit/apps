import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDomStub } from './helpers/dom-stub.mjs';

installDomStub();
const farmland = (await import('../src/maps/farmland.js')).default;

test('the Green Valley lane guide follows the roads the map actually draws', () => {
  const g = farmland.laneGuide;
  let checked = 0, onRoad = 0;
  for (const { pts } of g.routes) {
    for (let i = 6; i < pts.length - 6; i += 3) {
      checked++;
      if (farmland.surfaceAt(pts[i].x, pts[i].z) === 0) onRoad++; // 0 = gravel road, 1 and 2 = fields
    }
  }
  console.log(`  ${onRoad}/${checked} guide points lie on a non-field surface`);
  assert.ok(onRoad / checked > 0.9);
  const a = g.routes[0].pts[20], b = g.routes[0].pts[21];
  const p = g.probe(a.x, a.z, Math.atan2(b.x - a.x, b.z - a.z), 15);
  assert.ok(p && Math.abs(p.offset) < 0.1);
});
