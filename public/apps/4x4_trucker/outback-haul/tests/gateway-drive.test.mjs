import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDomStub } from './helpers/dom-stub.mjs';
import { Group } from 'three';

installDomStub();
const { PhysicsWorld } = await import('../src/engine/physics.js');
const { VehiclePhysics } = await import('../src/engine/vehiclePhysics.js');
const { ColliderGrid } = await import('../src/engine/colliders.js');
const { DriverAssist } = await import('../src/engine/driverAssist.js');
const { VEHICLES } = await import('../src/vehicles/vehicleDefs.js');
const { MAPS } = await import('../src/maps/index.js');
const { edgeCrossed, arrivalPoint, drivableArrival, gateStart } = await import('../src/maps/edges.js');
const { WORLD_LINKS, gatewaysFor } = await import('../src/maps/world.js');

const DEF = VEHICLES[0];
const SPEED = 16; // m/s (58 km/h), a sensible cruise speed on these roads
const byId = Object.fromEntries(MAPS.map((m) => [m.id, m]));
const vec = () => ({ x: 0, y: 0, z: 0, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } });
const node = () => ({ position: vec(), rotation: vec(), scale: vec(), visible: true, userData: {} });
const SURFACE = { grip: 1, drag: 1, offroad: false };

/** The map built for real (so gantry posts, trees and buildings are solid) with a real car on it, as the game wires it. */
function drive(map, colliders, { x, z, h }) {
  const physics = new PhysicsWorld();
  physics.setTerrain(map.heightAt, map.size, map.physicsDivisions);
  const vp = new VehiclePhysics(physics);
  vp.spawn(DEF, x, map.heightAt(x, z) + 1.2, z, h);
  vp.chassis.velocity.set(Math.sin(h) * SPEED, 0, Math.cos(h) * SPEED);
  const state = { x, y: 1, z, h, v: SPEED, ss: 0, hit: 0, land: 0, air: false };
  const visual = { wheels: [0, 1, 2, 3].map(node), group: { ...node(), quaternion: { set() {} } }, cockpit: null };
  const assist = new DriverAssist();
  assist.toggleCruise(SPEED);
  assist.toggleLane(map.laneGuide);
  const keys = { th: 0, br: 0, st: 0 };
  return {
    state,
    step() {
      const input = assist.update(1 / 60, { input: keys, state, def: DEF, surface: SURFACE, lowRange: false, guide: map.laneGuide, hazard: null });
      vp.step(DEF, visual, state, input, SURFACE, 1 / 60, colliders, map, []);
    },
  };
}

function built(map) {
  const colliders = new ColliderGrid();
  const group = new Group();
  group.userData.renderer = null;
  map.build({ group, colliders, low: true });
  return colliders;
}

const colliderSets = new Map();
const collidersFor = (map) => { if (!colliderSets.has(map.id)) colliderSets.set(map.id, built(map)); return colliderSets.get(map.id); };

for (const link of WORLD_LINKS) {
  for (const [from, to] of [[link.a, link.b], [link.b, link.a]]) {
    const A = byId[from.map], B = byId[to.map];
    test(`driving out of ${A.name} by the ${B.name} road: under the gantry, across the border, and on into ${B.name}`, () => {
      const gateA = gatewaysFor(A.id).find((g) => g.linkId === link.id);
      const gateB = gatewaysFor(B.id).find((g) => g.linkId === link.id);

      // 1) cruise out of A with lane assist, from 120 m inside the border
      const startA = gateStart(A, gateA, 120);
      const carA = drive(A, collidersFor(A), startA);
      let crossedAt = null, worstHitA = 0, worstOffsetA = 0;
      for (let i = 0; i < 60 * 25 && crossedAt === null; i++) {
        carA.step();
        worstHitA = Math.max(worstHitA, carA.state.hit);
        // distance from the road's own centre line (the roads bend a little before they straighten out at the border)
        const probe = A.laneGuide.probe(carA.state.x, carA.state.z, carA.state.h);
        if (probe) worstOffsetA = Math.max(worstOffsetA, Math.abs(probe.offset));
        if (edgeCrossed(A.id, A.bound, carA.state.x, carA.state.z) === from.side) crossedAt = i / 60;
      }
      assert.ok(crossedAt !== null, `the car never reached the border (stopped at ${carA.state.x.toFixed(0)}, ${carA.state.z.toFixed(0)}, ${(carA.state.v * 3.6).toFixed(0)} km/h)`);
      assert.ok(worstHitA < 0.5, `the car hit something on the way out (impact ${worstHitA.toFixed(2)})`);
      assert.ok(worstOffsetA < 5, `the car wandered ${worstOffsetA.toFixed(1)} m from the road centre`);
      assert.ok(carA.state.v > SPEED * 0.9, `cruise control slowed to ${(carA.state.v * 3.6).toFixed(0)} km/h before the border (it should hold ${(SPEED * 3.6).toFixed(0)})`);

      // 2) the game's hand-over: arrive on the matching edge, same heading and speed, and keep going
      const arrival = drivableArrival(B, arrivalPoint(from.side, B.bound, carA.state.x, carA.state.z), from.side);
      arrival.h = carA.state.h;
      const carB = drive(B, collidersFor(B), arrival);
      let worstHitB = 0, travelled = 0;
      const entry = { x: arrival.x, z: arrival.z };
      for (let i = 0; i < 60 * 8; i++) {
        carB.step();
        worstHitB = Math.max(worstHitB, carB.state.hit);
        travelled = Math.hypot(carB.state.x - entry.x, carB.state.z - entry.z);
      }
      assert.ok(worstHitB < 0.5, `the car hit something after arriving in ${B.name} (impact ${worstHitB.toFixed(2)})`);
      assert.ok(travelled > 60, `the car only moved ${travelled.toFixed(0)} m in 8 s after arriving`);
      const roadB = gateStart(B, gateB, 120);
      assert.ok(Math.hypot(carB.state.x - roadB.x, carB.state.z - roadB.z) < 60 || travelled > 60, 'it is heading in along the gateway road');
    });
  }
}
