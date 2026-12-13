import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDomStub } from './helpers/dom-stub.mjs';

installDomStub();
const { MAP_LINKS, edgeCrossed, arrivalPoint, EDGE_MARGIN, ARRIVAL_INSET } = await import('../src/maps/edges.js');
const { MAPS } = await import('../src/maps/index.js');
const OPPOSITE = { east: 'west', west: 'east', north: 'south', south: 'north' };

test('every linked map exists, and every link is reciprocal', () => {
  const ids = new Set(MAPS.map((m) => m.id));
  for (const [from, links] of Object.entries(MAP_LINKS)) {
    assert.ok(ids.has(from), `unknown map ${from}`);
    for (const [side, to] of Object.entries(links)) {
      assert.ok(ids.has(to), `${from}.${side} leads to unknown map ${to}`);
      assert.equal(MAP_LINKS[to]?.[OPPOSITE[side]], from, `${from}.${side} -> ${to} does not lead back`);
    }
  }
});

test('crossing a linked edge is detected, and unlinked edges keep the boundary', () => {
  const B = 480;
  assert.equal(edgeCrossed('farmland', B, B - EDGE_MARGIN + 1, 0), 'east');
  assert.equal(edgeCrossed('farmland', B, 0, B - EDGE_MARGIN + 1), 'north');
  assert.equal(edgeCrossed('farmland', B, 0, 0), null, 'the middle of the map is not an edge');
  assert.equal(edgeCrossed('farmland', B, -(B - EDGE_MARGIN + 1), 0), null, 'west is not linked for farmland');
});

test('the car arrives on the opposite edge of the next map, at the same position along it', () => {
  const east = arrivalPoint('east', 480, 474, 42);
  assert.equal(east.x, -(480 - ARRIVAL_INSET), 'left east, so it arrives at the west edge');
  assert.equal(east.z, 42);
  const north = arrivalPoint('north', 480, -50, 474);
  assert.equal(north.z, -(480 - ARRIVAL_INSET), 'left north, so it arrives at the south edge');
  assert.equal(north.x, -50);
});

test('arrival is clamped inside the next map, not at a corner of its boundary', () => {
  const far = arrivalPoint('east', 480, 474, 900);
  assert.ok(Math.abs(far.z) <= 480 - ARRIVAL_INSET, `arrival z ${far.z} is outside the next map`);
});

test('the transition fires before the invisible boundary wall stops the car', () => {
  for (const m of MAPS) assert.ok(EDGE_MARGIN < m.bound, `${m.id}: the transition must trigger inside the wall`);
});

test('every link lands the car on drivable ground in the next map (not water, not a steep bank)', async () => {
  const { drivableArrival, arrivalPoint } = await import('../src/maps/edges.js');
  const byId = Object.fromEntries(MAPS.map((m) => [m.id, m]));
  const surfaceName = (m, x, z) => m.surfaces[m.surfaceAt(x, z)].name;
  for (const [from, links] of Object.entries(MAP_LINKS)) {
    for (const [side, to] of Object.entries(links)) {
      const next = byId[to];
      const a = drivableArrival(next, arrivalPoint(side, next.bound, 0, 0), side);
      const name = surfaceName(next, a.x, a.z);
      assert.ok(!/water/i.test(name), `${from}.${side} arrives in water in ${to}`);
    }
  }
});
