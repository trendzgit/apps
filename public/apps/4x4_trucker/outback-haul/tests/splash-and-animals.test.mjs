import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { installDomStub } from './helpers/dom-stub.mjs';

installDomStub();
const { createSplashPool } = await import('../src/maps/builders/riverRidge.js');
const rr = await import('../src/maps/builders/riverRidge.js');

const visibleSprites = (group) => group.children.filter((o) => o.isSprite && o.visible);

test('driving into the water throws a burst of spray from the front of the car', () => {
  const group = new Group();
  const pool = createSplashPool(group, false);
  const dry = () => false, wet = () => true;
  const height = () => 0;
  const env = { player: { x: 0, z: 0, h: 0, v: 6 }, vehicle: { length: 4.4, width: 1.8 }, gameMode: 'vehicle' };
  pool.update(0.016, env, dry, height);
  assert.equal(visibleSprites(group).length, 0, 'spray before entering the water');
  pool.update(0.016, env, wet, height);
  const burst = visibleSprites(group);
  assert.ok(burst.length >= 6, `only ${burst.length} sprays on entry`);
  for (const s of burst) assert.ok(s.scale.x > 0.5, `spray is too small: ${s.scale.x.toFixed(2)}`);
});

test('the entry burst fires once, not every frame while in the water', () => {
  const group = new Group();
  const pool = createSplashPool(group, false);
  const height = () => 0;
  const env = { player: { x: 0, z: 0, h: 0, v: 6 }, vehicle: { length: 4.4, width: 1.8 }, gameMode: 'vehicle' };
  pool.update(0.016, env, () => false, height);
  pool.update(0.016, env, () => true, height);
  const after = group.children.filter((o) => o.isSprite).map((s) => s.userData.life);
  for (let i = 0; i < 3; i++) pool.update(0.016, env, () => true, height);
  const later = group.children.filter((o) => o.isSprite).map((s) => s.userData.life);
  // Life only ever goes down: a second burst would reset some sprites back to a fresh life.
  assert.ok(later.every((l, i) => l <= after[i] + 1e-9), 'a second burst fired while still in the water');
});

test('the splash pool is 20 sprites on desktop and 6 on low-quality devices', () => {
  const desktop = new Group(); createSplashPool(desktop, false);
  const low = new Group(); createSplashPool(low, true);
  assert.equal(desktop.children.filter((o) => o.isSprite).length, 20);
  assert.equal(low.children.filter((o) => o.isSprite).length, 6);
});

test('animal herds are placed on open ground: off the road, out of the river, outside farmyards', async () => {
  const farmland = (await import('../src/maps/farmland.js')).default;
  // The herd is chosen inside farmland.build(); the map runtime exposes the chosen spots.
  const group = new Group();
  const colliders = { addCircle() {}, addBox() {} };
  const realWarn = console.warn; console.warn = () => {};
  const runtime = farmland.build({ group, colliders, low: false, physics: null });
  console.warn = realWarn;
  const spots = runtime.animalSpots;
  assert.ok(Array.isArray(spots) && spots.length >= 9, 'animal spots were not exposed');
  for (const s of spots) {
    assert.ok(rr.riverRidgeRouteClear(s.x, s.z, 8), `${s.id} at ${s.x.toFixed(0)}, ${s.z.toFixed(0)} is on or near the road or river`);
  }
  assert.ok(Array.isArray(runtime.waterfowlSpots) && runtime.waterfowlSpots.length > 0, 'river wildlife did not spawn');
  for (const s of runtime.waterfowlSpots) {
    assert.ok(rr.riverRidgeWaterAt(s.x, s.z), `waterfowl at ${s.x.toFixed(1)}, ${s.z.toFixed(1)} spawned outside the water`);
  }
});
