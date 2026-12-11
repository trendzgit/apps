import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as CANNON from 'cannon-es';

const { PhysicsWorld } = await import('../src/engine/physics.js');
const { VehiclePhysics } = await import('../src/engine/vehiclePhysics.js');
const { ColliderGrid } = await import('../src/engine/colliders.js');
const { deriveSuspension, tyreGripFactor } = await import('../src/engine/suspensionTuning.js');

// A mid-size 4x4 definition with the fields the game passes.
const DEF = {
  length: 4.4, width: 1.8, wheelRadius: 0.35, wheelFactor: 0.32, power: 14, topSpeed: 38,
  steering: 0.6, suspensionHz: 1.5, rollInfluence: 0.6, angularDamping: 0.38,
};
const SURFACE = (grip = 1) => ({ grip, drag: 1, offroad: true, shake: 0, dust: null, tireFreq: 300, tireGain: 0.8 });

// Headless harness: the same physics calls the game makes, without rendering.
function makeCar({ heightAt = () => 0, y = 1, x = 0, z = 0, heading = 0 } = {}) {
  const physics = new PhysicsWorld();
  physics.setTerrain(heightAt, 100, 100);
  const vp = new VehiclePhysics(physics);
  vp.spawn(DEF, x, y, z, heading);
  // Minimal stand-in for three.js objects: the vehicle code only sets and reads these fields.
  const vec = () => ({ x: 0, y: 0, z: 0, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } });
  const node = () => ({ position: vec(), rotation: vec(), scale: vec(), visible: true, userData: {} });
  const visual = {
    wheels: [0, 1, 2, 3].map(node),
    group: { ...node(), quaternion: { set() {} } },
    cockpit: null,
  };
  const state = { x, y, z, h: heading, v: 0, ss: 0, hit: 0, land: 0, air: false };
  const map = { bound: 480, heightAt };
  const grid = new ColliderGrid();
  const tick = (input = { th: 0, br: 0, st: 0 }, surface = SURFACE()) =>
    vp.step(DEF, visual, state, input, surface, 1 / 60, grid, map, []);
  const run = (seconds, input, surface) => { for (let i = 0; i < Math.round(seconds * 60); i++) tick(input, surface); };
  return { vp, state, tick, run };
}

const rollAngle = (chassis) => {
  const up = chassis.vectorToWorldFrame(new CANNON.Vec3(0, 1, 0));
  return Math.asin(Math.max(-1, Math.min(1, up.x)));
};

test('derived suspension gives the same bounce frequency on both axles and the chosen damping ratio', () => {
  const s = deriveSuspension({ suspensionHz: 1.5 });
  const w = 2 * Math.PI * 1.5;
  assert.ok(Math.abs(Math.sqrt((2 * s.front.stiffness) / 0.55) - w) < 1e-9, 'front frequency');
  assert.ok(Math.abs(Math.sqrt((2 * s.rear.stiffness) / 0.45) - w) < 1e-9, 'rear frequency');
  assert.ok(Math.abs(s.front.compression / (0.55 * w) - 0.3) < 1e-9, 'compression damping ratio');
  assert.ok(s.arbFront > 0 && s.arbRear > 0, 'anti-roll bars are present');
});

test('the body bounces at a realistic frequency and is not overdamped', () => {
  // Settle, lift the body 18 cm, release, and measure the free oscillation from the raw signal.
  const car = makeCar({ y: 1.0 });
  car.run(3);
  const rest = car.vp.chassis.position.y;
  car.vp.chassis.position.y += 0.18;
  const dev = [];
  for (let i = 0; i < 300; i++) { car.tick(); dev.push(car.vp.chassis.position.y - rest); }
  // Frequency from zero crossings, which is immune to noise. Damping from the amplitude of successive troughs.
  const crossings = [];
  for (let i = 1; i < dev.length; i++) if (Math.sign(dev[i]) !== Math.sign(dev[i - 1]) && dev[i - 1] !== 0) crossings.push(i / 60);
  const half = (crossings[crossings.length - 1] - crossings[0]) / (crossings.length - 1);
  const hz = 1 / (2 * half);
  // Successive alternating extremes are half a cycle apart, so the log decrement per cycle is twice the
  // log of their ratio. Skip the impact in the first 0.15 s.
  const extremes = [];
  for (let i = 1; i < dev.length - 1; i++) {
    const a = Math.abs(dev[i]);
    const isMax = dev[i] > 0 && dev[i] >= dev[i - 1] && dev[i] >= dev[i + 1];
    const isMin = dev[i] < 0 && dev[i] <= dev[i - 1] && dev[i] <= dev[i + 1];
    if ((isMax || isMin) && a > 0.002 && i / 60 > 0.15) extremes.push(a);
  }
  assert.ok(extremes.length >= 3, 'not enough oscillation to measure');
  const halfDecay = Math.log(extremes[0] / extremes[1]);
  const delta = 2 * halfDecay;
  const zeta = delta / Math.sqrt(4 * Math.PI ** 2 + delta ** 2);
  console.log(`  bounce ${hz.toFixed(2)} Hz (target 1.5 Hz), damping ratio ${zeta.toFixed(2)} (target 0.3 to 0.4)`);
  assert.ok(hz > 1.2 && hz < 2.2, `bounce frequency ${hz.toFixed(2)} Hz is outside 1.2 to 2.2 Hz`);
  assert.ok(zeta > 0.1 && zeta < 0.5, `damping ratio ${zeta.toFixed(2)} is outside 0.1 to 0.5`);
});

test('anti-roll bars reduce body roll in a steady corner', () => {
  // Static roll on a bump is set by the ground geometry, so the bars are checked in cornering, where load transfer
  // makes the two sides' compression differ.
  const cornerRoll = (factor) => {
    const car = makeCar({ y: 1.0 });
    const roadSurface = { ...SURFACE(1), offroad: false };
    car.vp.susp.arbFront *= factor;
    car.vp.susp.arbRear *= factor;
    for (let i = 0; i < 90; i++) car.tick({ th: 0, br: 0, st: 0 }, roadSurface);
    car.vp.chassis.velocity.set(0, 0, 12);
    let roll = 0;
    for (let i = 0; i < 60; i++) {
      car.tick({ th: 0, br: 0, st: 0.25 }, roadSurface);
      roll = Math.max(roll, Math.abs(rollAngle(car.vp.chassis)));
    }
    return roll;
  };
  const without = cornerRoll(0);
  const withBars = cornerRoll(1);
  console.log(`  corner roll ${(without * 57.3).toFixed(2)} deg without bars, ${(withBars * 57.3).toFixed(2)} deg with bars`);
  assert.ok(withBars < without * 0.75, `roll with bars ${withBars.toFixed(4)} is not clearly below ${without.toFixed(4)}`);
  assert.ok(without * 57.3 > 1, 'the body should roll a realistic amount in a corner');
});

test('tyre grip is full below the peak slip angle and falls away once the wheel slides', () => {
  assert.equal(tyreGripFactor(0), 1);
  assert.equal(tyreGripFactor(0.05), 1);
  assert.ok(Math.abs(tyreGripFactor(Math.PI / 2) - 0.82) < 0.01, 'sliding grip should settle near 82% of peak');
  let prev = 1;
  for (let a = 0; a <= 1.5; a += 0.01) {
    const f = tyreGripFactor(a);
    assert.ok(f <= prev + 1e-12, `grip rose at slip ${a}`);
    prev = f;
  }
});

test('lateral grip is realistic on gravel and lower on mud', () => {
  const peakLateral = (grip) => {
    const car = makeCar({ y: 1.0 });
    car.run(1.5, undefined, SURFACE(grip));
    car.vp.chassis.velocity.set(0, 0, 16); // heading 0 is forward along +z
    let peak = 0;
    for (let i = 0; i < 90; i++) {
      car.tick({ th: 0, br: 0, st: 1 }, SURFACE(grip));
      const c = car.vp.chassis;
      peak = Math.max(peak, Math.abs(c.angularVelocity.y) * Math.hypot(c.velocity.x, c.velocity.z));
    }
    return peak / 9.81;
  };
  const gravel = peakLateral(1.0);
  const mud = peakLateral(0.6);
  console.log(`  peak lateral ${gravel.toFixed(2)} g on gravel, ${mud.toFixed(2)} g on mud`);
  assert.ok(gravel < 1.2, `gravel grip of ${gravel.toFixed(2)} g is above a realistic 4x4 limit`);
  assert.ok(gravel > 0.4, `gravel grip of ${gravel.toFixed(2)} g is unrealistically low`);
  assert.ok(mud < gravel * 0.85, `mud ${mud.toFixed(2)} g is not clearly below gravel ${gravel.toFixed(2)} g`);
});
