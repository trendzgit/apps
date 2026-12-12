import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDomStub } from './helpers/dom-stub.mjs';

installDomStub();
const { PhysicsWorld } = await import('../src/engine/physics.js');
const { VehiclePhysics } = await import('../src/engine/vehiclePhysics.js');
const { ColliderGrid } = await import('../src/engine/colliders.js');
const { DriverAssist } = await import('../src/engine/driverAssist.js');
const { createHazardProbe } = await import('../src/engine/hazards.js');
const { VEHICLES } = await import('../src/vehicles/vehicleDefs.js');
const { comfortSteerLimit, shapeSteering } = await import('../src/engine/driveTuning.js');
const outback = (await import('../src/maps/outback.js')).default;
const city = (await import('../src/maps/city.js')).default;

const DEF = VEHICLES[0];
const vec = () => ({ x: 0, y: 0, z: 0, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } });
const node = () => ({ position: vec(), rotation: vec(), scale: vec(), visible: true, userData: {} });
const SURFACE = { grip: 1, drag: 1, offroad: false };

/** A real VehiclePhysics car on a given terrain, driven through the DriverAssist like the game does. */
function rig({ heightAt = () => 0, x = 0, z = 0, h = 0, guide = null, colliders = new ColliderGrid(), hazard = null, def = DEF } = {}) {
  const physics = new PhysicsWorld();
  physics.setTerrain(heightAt, 1000, 200);
  const vp = new VehiclePhysics(physics);
  vp.spawn(def, x, heightAt(x, z) + 1.2, z, h);
  const state = { x, y: 1, z, h, v: 0, ss: 0, hit: 0, land: 0, air: false };
  const visual = { wheels: [0, 1, 2, 3].map(node), group: { ...node(), quaternion: { set() {} } }, cockpit: null };
  const map = { bound: 480, heightAt };
  const events = [];
  const assist = new DriverAssist({ onEvent: (m) => events.push(m) });
  const keys = { th: 0, br: 0, st: 0 };
  const tick = () => {
    const drive = assist.update(1 / 60, { input: keys, state, def, surface: SURFACE, lowRange: false, guide, hazard });
    vp.step(def, visual, state, drive, SURFACE, 1 / 60, colliders, map, []);
    return drive;
  };
  return { vp, state, assist, keys, tick, events, colliders, run: (s, fn) => { for (let i = 0; i < s * 60; i++) { fn?.(i / 60); tick(); } } };
}

test('steering is capped by lateral acceleration and key presses ramp in smoothly', () => {
  assert.equal(comfortSteerLimit(DEF, 1), 1, 'parking speeds keep full lock');
  assert.ok(comfortSteerLimit(DEF, 30) < 0.1, 'highway speed allows only a few percent of lock');
  let prev = 1;
  for (let v = 3; v <= 38; v += 1) { const l = comfortSteerLimit(DEF, v); assert.ok(l <= prev + 1e-9); prev = l; }
  let s = 0;
  const trace = [];
  for (let i = 0; i < 60; i++) { s = shapeSteering(s, 1, 20, 1 / 60); trace.push(s); }
  assert.ok(trace[9] < 0.35, 'a key press does not snap to full lock');
  assert.ok(trace[59] > 0.9, 'but it gets there within a second or two');
});

test('cruise control holds the set speed on flat road and does not lurch', () => {
  const c = rig({ z: -450 });
  c.run(4);
  c.keys.th = 0;
  c.state.v = 0;
  c.vp.chassis.velocity.set(0, 0, 16);
  c.run(1);
  c.assist.toggleCruise(c.state.v);
  c.assist.setSpeed = 80 / 3.6;
  let maxAccel = 0, last = c.state.v; c.run(0.1); last = c.state.v;
  c.run(20, () => { maxAccel = Math.max(maxAccel, Math.abs(c.state.v - last) * 60); last = c.state.v; });
  console.log(`  cruise: ${(c.state.v * 3.6).toFixed(1)} km/h after 20 s (set 80), peak accel ${maxAccel.toFixed(2)} m/s^2`);
  assert.ok(Math.abs(c.state.v * 3.6 - 80) < 2, 'settles within 2 km/h of the set speed');
  assert.ok(maxAccel < 2.6, `accelerations stay gentle (${maxAccel.toFixed(2)} m/s^2)`);
  assert.ok(c.assist.cruiseOn);
});

test('braking cancels cruise control, the accelerator overrides it temporarily', () => {
  const c = rig({ z: -300 });
  c.vp.chassis.velocity.set(0, 0, 14);
  c.run(1);
  c.assist.toggleCruise(c.state.v);
  c.run(3);
  c.keys.th = 1;
  c.run(3);
  assert.ok(c.assist.cruiseOn && c.assist.info.cruiseActive === false, 'cruise stays armed while the pedal is held');
  c.keys.th = 0;
  c.run(1);
  assert.ok(c.assist.info.cruiseActive);
  c.keys.br = 1;
  c.run(0.3);
  assert.equal(c.assist.cruiseOn, false);
});

test('lane assist drives the Outback road from the start, staying near the centre', () => {
  const route0 = outback.laneGuide.routes[0];
  const start = route0.pts[10];
  const next = route0.pts[11];
  const h = Math.atan2(next.x - start.x, next.z - start.z);
  const c = rig({ heightAt: outback.heightAt, x: start.x, z: start.z + 0, h, guide: outback.laneGuide });
  c.vp.chassis.velocity.set(Math.sin(h) * 14, 0, Math.cos(h) * 14);
  c.run(2);
  c.assist.toggleLane(outback.laneGuide);
  c.assist.toggleCruise(c.state.v);
  c.assist.setSpeed = 60 / 3.6;
  let maxOff = 0, travelled = 0, lastX = c.state.x, lastZ = c.state.z, maxLat = 0, lastH = c.state.h;
  c.run(27, () => { // the road to Red Rock ends about 28 s into the run
    const p = outback.laneGuide.probe(c.state.x, c.state.z, c.state.h, 10);
    if (p) maxOff = Math.max(maxOff, Math.abs(p.offset));
    travelled += Math.hypot(c.state.x - lastX, c.state.z - lastZ);
    lastX = c.state.x; lastZ = c.state.z;
    maxLat = Math.max(maxLat, Math.abs(c.state.v * Math.atan2(Math.sin(c.state.h - lastH), Math.cos(c.state.h - lastH)) * 60));
    lastH = c.state.h;
  });
  console.log(`  lane assist: ${travelled.toFixed(0)} m driven, max offset ${maxOff.toFixed(2)} m, peak lateral ${maxLat.toFixed(2)} m/s^2, status ${c.assist.lkaStatus}, ${(c.state.v * 3.6).toFixed(0)} km/h`);
  assert.ok(travelled > 280, `covered ${travelled.toFixed(0)} m`);
  assert.ok(maxOff < 1.2, `strayed ${maxOff.toFixed(2)} m from the centre line`);
  assert.ok(maxLat < 3.6, `cornered at ${maxLat.toFixed(2)} m/s^2`);
});

test('cruise control slows for a stationary obstacle and stops short of it', () => {
  const colliders = new ColliderGrid();
  colliders.addCircle(0, 150, 1.5);
  const hazard = createHazardProbe({ colliders });
  const c = rig({ colliders, hazard, z: -100 });
  c.vp.chassis.velocity.set(0, 0, 22);
  c.run(1);
  c.assist.toggleCruise(c.state.v);
  c.assist.setSpeed = 90 / 3.6;
  c.run(25);
  const gap = 150 - 1.5 - c.state.z - DEF.length / 2;
  console.log(`  obstacle: stopped ${gap.toFixed(1)} m short, ${(c.state.v * 3.6).toFixed(1)} km/h`);
  assert.ok(gap > 1, 'no contact');
  assert.ok(c.state.v < 1.5, 'came to a stop');
});

test('the City lane guide keeps the right-hand lane through a junction', () => {
  const g = city.laneGuide;
  const onLane = g.probe(-3, -60, 0, 20); // heading +z, right lane is x = -3
  assert.ok(onLane && Math.abs(onLane.offset) < 0.01);
  const drifting = g.probe(-1.5, -60, 0, 20);
  assert.ok(drifting.offset > 1.4 && drifting.target.x === -3, 'aims back at the lane centre');
  assert.equal(g.probe(0, 0, Math.PI / 4, 20), null, 'diagonal across a junction: no guidance');
});
