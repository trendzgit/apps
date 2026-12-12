import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDomStub } from './helpers/dom-stub.mjs';

installDomStub();
const { PhysicsWorld } = await import('../src/engine/physics.js');
const { VehiclePhysics } = await import('../src/engine/vehiclePhysics.js');
const { ColliderGrid } = await import('../src/engine/colliders.js');

const DEF = {
  length: 4.4, width: 1.8, wheelRadius: 0.35, wheelFactor: 0.32, power: 14, topSpeed: 38,
  steering: 0.6, suspensionHz: 1.5, rollInfluence: 0.6, angularDamping: 0.38,
};
const vec = () => ({ x: 0, y: 0, z: 0, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } });
const node = () => ({ position: vec(), rotation: vec(), scale: vec(), visible: true, userData: {} });

function makeCar() {
  const physics = new PhysicsWorld();
  physics.setTerrain(() => 0, 100, 100);
  const vp = new VehiclePhysics(physics);
  vp.spawn(DEF, 0, 1, 0, 0);
  const state = { x: 0, y: 1, z: 0, h: 0, v: 0, ss: 0, hit: 0, land: 0, air: false };
  const visual = { wheels: [0, 1, 2, 3].map(node), group: { ...node(), quaternion: { set() {} } }, cockpit: null };
  const map = { bound: 480, heightAt: () => 0 };
  const surface = { grip: 1, drag: 1, offroad: false };
  const grid = new ColliderGrid();
  const step = (input) => vp.step(DEF, visual, state, input, surface, 1 / 60, grid, map, []);
  const speed = () => Math.hypot(vp.chassis.velocity.x, vp.chassis.velocity.z);
  // Signed nose angle: positive is nose up (forward is +z, so a nose-up tilt leans the up vector toward -z).
  const noseUp = () => -Math.asin(Math.max(-1, Math.min(1, vp.chassis.vectorToWorldFrame({ x: 0, y: 1, z: 0 }).z)));
  return { vp, step, speed, noseUp };
}

test('coasting slows the car only gently, about 0.02 to 0.06 g', () => {
  const c = makeCar();
  for (let i = 0; i < 90; i++) c.step({ th: 0, br: 0, st: 0 });
  c.vp.chassis.velocity.set(0, 0, 12);
  const v0 = c.speed();
  for (let i = 0; i < 120; i++) c.step({ th: 0, br: 0, st: 0 });
  const g = (v0 - c.speed()) / 2 / 9.81;
  console.log(`  coasting deceleration ${g.toFixed(3)} g`);
  assert.ok(g > 0.02 && g < 0.06, `coasting deceleration ${g.toFixed(3)} g is outside 0.02 to 0.06 g`);
});

test('braking from 20 m/s stops in a realistic distance, about 0.9 g', () => {
  const c = makeCar();
  for (let i = 0; i < 90; i++) c.step({ th: 0, br: 0, st: 0 });
  c.vp.chassis.velocity.set(0, 0, 20);
  const start = c.vp.chassis.position.z;
  let t = 0;
  while (c.speed() > 0.3 && t < 20) { c.step({ th: 0, br: 1, st: 0 }); t += 1 / 60; }
  const distance = c.vp.chassis.position.z - start;
  console.log(`  braking 20 m/s to rest: ${distance.toFixed(1)} m`);
  assert.ok(distance > 18 && distance < 28, `braking distance ${distance.toFixed(1)} m is outside 18 to 28 m`);
});

test('the body pitches nose-up under acceleration and nose-down under braking', () => {
  const c = makeCar();
  for (let i = 0; i < 90; i++) c.step({ th: 0, br: 0, st: 0 });
  let up = 0;
  for (let i = 0; i < 90; i++) { c.step({ th: 1, br: 0, st: 0 }); up = Math.max(up, c.noseUp()); }
  c.vp.chassis.velocity.set(0, 0, 14);
  let down = 0;
  for (let i = 0; i < 60; i++) { c.step({ th: 0, br: 1, st: 0 }); down = Math.max(down, -c.noseUp()); }
  console.log(`  pitch ${(up * 57.3).toFixed(1)} deg nose-up on acceleration, ${(down * 57.3).toFixed(1)} deg nose-down on braking`);
  assert.ok(up * 57.3 > 1 && up * 57.3 < 6, `acceleration pitch ${(up * 57.3).toFixed(1)} deg is outside 1 to 6 deg`);
  assert.ok(down * 57.3 > 1 && down * 57.3 < 6, `braking pitch ${(down * 57.3).toFixed(1)} deg is outside 1 to 6 deg`);
});
