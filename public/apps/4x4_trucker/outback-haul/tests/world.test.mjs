import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDomStub } from './helpers/dom-stub.mjs';
import { Group, Vector3 } from 'three';

installDomStub();
const world = await import('../src/maps/world.js');
const { edgeCrossed, arrivalPoint, drivableArrival, gateStart, EDGE_MARGIN, ARRIVAL_INSET } = await import('../src/maps/edges.js');
const { MAPS } = await import('../src/maps/index.js');
const { ColliderGrid } = await import('../src/engine/colliders.js');
const { WORLD_LINKS, WORLD_MAPS, MAP_LINKS, OPPOSITE, GANTRY_INSET, gatewaysFor, gatewayPoint, outward, routeBetween, validateLinks } = world;

const byId = Object.fromEntries(MAPS.map((m) => [m.id, m]));
const isWater = (m, x, z) => /water/i.test(m.surfaces[m.surfaceAt(x, z)]?.name || '');

// ---- the graph itself ----------------------------------------------------------------------------------------------

test('the link table is valid, and a malformed table is rejected loudly', () => {
  assert.doesNotThrow(() => validateLinks(WORLD_LINKS));
  const link = (over) => ({ id: 'x', a: { map: 'a', side: 'east', along: 0 }, b: { map: 'b', side: 'west', along: 0 }, ...over });
  assert.throws(() => validateLinks([link({ b: { map: 'b', side: 'north', along: 0 } })]), /opposite/);
  assert.throws(() => validateLinks([link({ b: { map: 'b', side: 'west', along: 40 } })]), /along/);
  assert.throws(() => validateLinks([link({ b: { map: 'a', side: 'west', along: 0 } })]), /itself/);
  assert.throws(() => validateLinks([link({ id: '1' }), link({ id: '2', b: { map: 'c', side: 'west', along: 0 } })]), /already linked/);
});

test('every registered map is in the world, with the same display name', () => {
  for (const m of MAPS) {
    assert.ok(WORLD_MAPS[m.id], `${m.id} is missing from WORLD_MAPS`);
    assert.equal(WORLD_MAPS[m.id].name, m.name, `${m.id}: WORLD_MAPS name drifted from the map's own name`);
    assert.ok(MAP_LINKS[m.id], `${m.id} has no gateway at all`);
  }
});

test('every map can be reached from every other map, and in this world each is a single gateway away', () => {
  for (const a of MAPS) {
    for (const b of MAPS) {
      if (a === b) continue;
      const route = routeBetween(a.id, b.id);
      assert.ok(route, `${a.id} cannot reach ${b.id}`);
      assert.equal(route.length, 1, `${a.id} -> ${b.id} takes ${route.length} gateways`);
      assert.equal(route[0].to, b.id);
    }
  }
  assert.deepEqual(routeBetween('city', 'city'), []);
});

// ---- the roads -----------------------------------------------------------------------------------------------------

test('both ends of every link have a road, and the roads cross the border at the same place', () => {
  for (const link of WORLD_LINKS) {
    const crossings = [link.a, link.b].map((end) => {
      const map = byId[end.map];
      const gate = gatewaysFor(end.map).find((g) => g.linkId === link.id);
      const start = gateStart(map, gate, EDGE_MARGIN);
      return { map, gate, along: outward(end.side).x ? start.z : start.x };
    });
    for (const c of crossings) {
      assert.ok(Math.abs(c.along - c.gate.along) < 1.5, `${c.map.id} ${c.gate.side}: road crosses at ${c.along.toFixed(2)}, expected ${c.gate.along}`);
    }
    assert.ok(Math.abs(crossings[0].along - crossings[1].along) < 3, `${link.id}: roads do not line up across the border`);
  }
});

test('the ?gate= test start puts the car on the gateway road, facing the border', () => {
  for (const m of MAPS) {
    for (const gate of gatewaysFor(m.id)) {
      const start = gateStart(m, gate, 120);
      const out = outward(gate.side);
      assert.ok(Math.abs(Math.sin(start.h) - out.x) < 1e-9 && Math.abs(Math.cos(start.h) - out.z) < 1e-9, 'heads out through the gate');
      assert.ok(Math.abs(out.x ? start.x : start.z) === m.bound - 120);
      assert.ok(!isWater(m, start.x, start.z));
      assert.equal(edgeCrossed(m.id, m.bound, start.x, start.z), null, 'it starts inside the map, not already crossing');
    }
  }
});

test('the City gateways are its own streets, in asphalt, running to the border', () => {
  const city = byId.city;
  for (const gate of gatewaysFor('city')) {
    const out = outward(gate.side);
    const across = (d) => (out.z ? { x: gate.along + d, z: 0 } : { x: 0, z: gate.along + d });
    for (const dist of [440, 470]) { // inside the turf margin, beyond the grid's last cross street (z = 420)
      for (const d of [-5.5, 0, 5.5]) {
        const p = across(d);
        const x = out.x ? out.x * dist : p.x, z = out.z ? out.z * dist : p.z;
        assert.equal(city.surfaces[city.surfaceAt(x, z)].name, 'Asphalt', `${gate.side} gateway is not asphalt at (${x}, ${z})`);
      }
      const verge = across(9);
      assert.equal(city.surfaceAt(out.x ? out.x * dist : verge.x, out.z ? out.z * dist : verge.z), 2, 'the verge beside the road stays grass');
    }
  }
});

test('gateway ground is level on both sides of every border, so the road does not jump when you cross', () => {
  for (const m of MAPS) {
    for (const gate of gatewaysFor(m.id)) {
      const p = gatewayPoint(gate, m.bound);
      const out = outward(gate.side);
      for (let d = 0; d <= 50; d += 5) {
        const x = p.x - out.x * d, z = p.z - out.z * d;
        assert.ok(Math.abs(m.heightAt(x, z)) < 0.02, `${m.id} ${gate.side} gateway: ground is ${m.heightAt(x, z).toFixed(2)} m, ${d} m inside the border`);
      }
    }
  }
});

test('a car on the road crossing a border arrives on the road of the next map', () => {
  for (const link of WORLD_LINKS) {
    for (const [from, to] of [[link.a, link.b], [link.b, link.a]]) {
      const A = byId[from.map], B = byId[to.map];
      const gateA = gatewaysFor(A.id).find((g) => g.linkId === link.id);
      const gateB = gatewaysFor(B.id).find((g) => g.linkId === link.id);
      const car = gateStart(A, gateA, EDGE_MARGIN - 0.5); // on the road, half a metre past the trigger line

      assert.equal(edgeCrossed(A.id, A.bound, car.x, car.z), from.side, `${A.id}: driving along the ${from.side} gateway road must trigger the crossing`);
      const landing = drivableArrival(B, arrivalPoint(from.side, B.bound, car.x, car.z), from.side);
      assert.ok(!isWater(B, landing.x, landing.z));

      const road = gateStart(B, gateB, ARRIVAL_INSET); // the road in B, where the car lands
      const outB = outward(to.side);
      assert.ok(Math.hypot(landing.x - road.x, landing.z - road.z) < 2, `${A.id} -> ${B.id}: lands at (${landing.x.toFixed(1)}, ${landing.z.toFixed(1)}) but the road is at (${road.x.toFixed(1)}, ${road.z.toFixed(1)})`);
      assert.ok(Math.abs((outB.x ? landing.x : landing.z) - (outB.x ? road.x : road.z)) < 0.01, 'arrival stays on the border line of the next map (it only slides along the edge)');
    }
  }
});

test('gateway roads join the hub roads, so lane assist can follow them into town', () => {
  const hubs = { outback: [{ x: 0, z: 0 }, { x: 0, z: -44 }], farmland: [{ x: 0, z: 0 }] };
  for (const id of ['outback', 'farmland']) {
    const m = byId[id];
    const gateRoutes = m.laneGuide.routes.slice(-gatewaysFor(id).length);
    for (const { pts } of gateRoutes) {
      const ends = [pts[0], pts[pts.length - 1]];
      const atBorder = ends.find((e) => Math.max(Math.abs(e.x), Math.abs(e.z)) >= world.ROAD_END - 1);
      assert.ok(atBorder, `${id}: a gateway road does not run out to the edge of the world`);
      const inner = ends.find((e) => e !== atBorder);
      assert.ok(hubs[id].some((h) => Math.hypot(h.x - inner.x, h.z - inner.z) < 9), `${id}: a gateway road ends at (${inner.x.toFixed(0)}, ${inner.z.toFixed(0)}), not at a hub`);
    }
  }
});

// ---- scenery -------------------------------------------------------------------------------------------------------

function build(map) {
  const group = new Group();
  group.userData.renderer = null;
  map.build({ group, colliders: new ColliderGrid(), low: false });
  return group;
}

function instancePositions(group, match) {
  const out = [];
  group.traverse((c) => {
    if (!c.isInstancedMesh || !match(c.geometry.parameters || {})) return;
    const v = new Vector3();
    for (let i = 0; i < c.count; i++) {
      c.getMatrixAt(i, c.matrix);
      v.setFromMatrixPosition(c.matrix).applyMatrix4(c.matrixWorld);
      out.push({ x: v.x, z: v.z });
    }
  });
  return out;
}

function distanceToRoads(map, x, z) {
  let best = Infinity;
  for (const { pts } of map.laneGuide.routes) {
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1], dx = b.x - a.x, dz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      best = Math.min(best, Math.hypot(x - a.x - dx * t, z - a.z - dz * t));
    }
  }
  return best;
}

test('no Green Valley tree stands on a road, gateway roads included', () => {
  const group = build(byId.farmland);
  const trunks = instancePositions(group, (p) => p.radiusBottom === 0.45);
  assert.ok(trunks.length > 300);
  const worst = Math.min(...trunks.map((t) => distanceToRoads(byId.farmland, t.x, t.z)));
  assert.ok(worst > 5.5, `a tree is only ${worst.toFixed(1)} m from a road`);
});

test('no Metro City edge tree stands on a gateway road', () => {
  const group = build(byId.city);
  const trunks = instancePositions(group, (p) => p.radiusTop === 0.18 && p.height === 3.2);
  assert.ok(trunks.length > 100);
  for (const gate of gatewaysFor('city')) {
    const out = outward(gate.side);
    const near = trunks.filter((t) => {
      const along = out.x ? t.z : t.x, depth = out.x ? t.x * out.x : t.z * out.z;
      return depth > 426 && Math.abs(along - gate.along) < 8;
    });
    assert.equal(near.length, 0, `${near.length} tree(s) stand on the ${gate.side} gateway road`);
  }
});

// ---- gantries ------------------------------------------------------------------------------------------------------

test('every gateway has a gantry across the road, inside the border and facing the right way', () => {
  for (const m of MAPS) {
    const group = build(m);
    const gantries = [];
    group.traverse((c) => { if (c.name === 'gateway-gantry') gantries.push(c); });
    const gates = gatewaysFor(m.id);
    assert.equal(gantries.length, gates.length, `${m.id}: expected one gantry per gateway`);
    for (const gate of gates) {
      const g = gantries.find((c) => c.userData.gate.linkId === gate.linkId);
      assert.ok(g, `${m.id}: no gantry for ${gate.linkId}`);
      const p = gatewayPoint(gate, m.bound), out = outward(gate.side);
      assert.ok(Math.hypot(g.position.x - (p.x - out.x * GANTRY_INSET), g.position.z - (p.z - out.z * GANTRY_INSET)) < 0.01, `${m.id}: gantry is not ${GANTRY_INSET} m inside the border`);
      assert.ok(GANTRY_INSET > EDGE_MARGIN + 10, 'cars must pass under the gantry well before the crossing triggers');
      const facing = new Vector3(0, 0, 1).applyAxisAngle(new Vector3(0, 1, 0), g.rotation.y);
      assert.ok(Math.hypot(facing.x - out.x, facing.z - out.z) < 1e-6, `${m.id}: the gantry's welcome face must point out of the map`);
    }
  }
});

test('OPPOSITE is consistent with the world graph helpers', () => {
  for (const [side, opposite] of Object.entries(OPPOSITE)) {
    assert.equal(OPPOSITE[opposite], side);
    const a = outward(side), b = outward(opposite);
    assert.equal(a.x + b.x, 0);
    assert.equal(a.z + b.z, 0);
  }
});
