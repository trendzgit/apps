import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPECIES, createAnimal, stepAnimal } from '../src/maps/builders/animalBehaviour.js';
import { makeRng } from '../src/util/math.js';

const everywhere = () => true;

test('an animal runs away from the car when it comes close', () => {
  const rnd = makeRng(5);
  const a = createAnimal(SPECIES.cow, 0, 0, rnd);
  const car = { x: 0, z: 4 }; // 4 m away, inside the cow's flee radius
  stepAnimal(a, 0.1, car, everywhere, rnd);
  assert.equal(a.state, 'flee');
  const before = Math.hypot(a.x - car.x, a.z - car.z);
  for (let i = 0; i < 20; i++) stepAnimal(a, 0.1, car, everywhere, rnd);
  assert.ok(Math.hypot(a.x - car.x, a.z - car.z) > before + 2, 'the animal did not move away from the car');
});

test('an animal far from the car keeps grazing or wandering', () => {
  const rnd = makeRng(9);
  const a = createAnimal(SPECIES.deer, 0, 0, rnd);
  const car = { x: 200, z: 200 };
  for (let i = 0; i < 300; i++) stepAnimal(a, 0.1, car, everywhere, rnd);
  assert.notEqual(a.state, 'flee');
});

test('animals stay within their home area over a long time', () => {
  const rnd = makeRng(21);
  const herd = ['cow', 'deer', 'fox', 'pig'].map((k) => createAnimal(SPECIES[k], 50, -20, rnd));
  const car = { x: -500, z: -500 };
  let worst = 0;
  for (let i = 0; i < 6000; i++) {
    for (const a of herd) {
      stepAnimal(a, 0.1, car, everywhere, rnd);
      worst = Math.max(worst, Math.hypot(a.x - a.home.x, a.z - a.home.z));
    }
  }
  assert.ok(worst <= 15, `an animal wandered ${worst.toFixed(1)} m from home`);
});

test('animals never step onto blocked ground (the road, the river)', () => {
  const rnd = makeRng(33);
  const blocked = (x) => x < 0; // a wall at x = 0: everything west of it is off limits
  const a = createAnimal(SPECIES.pig, 2, 0, rnd);
  a.home = { x: 2, z: 0 };
  const car = { x: 100, z: 100 };
  for (let i = 0; i < 4000; i++) {
    stepAnimal(a, 0.1, car, (x, z) => !blocked(x), rnd);
    assert.ok(a.x >= 0, `animal stepped onto blocked ground at x=${a.x.toFixed(2)}`);
    assert.ok(Number.isFinite(a.x) && Number.isFinite(a.z) && Number.isFinite(a.heading));
  }
});

test('behaviour is deterministic for a given seed', () => {
  const run = () => {
    const rnd = makeRng(77);
    const a = createAnimal(SPECIES.fox, 10, 10, rnd);
    for (let i = 0; i < 500; i++) stepAnimal(a, 0.1, { x: 14, z: 10 }, everywhere, rnd);
    return [a.x, a.z, a.state];
  };
  assert.deepEqual(run(), run());
});
