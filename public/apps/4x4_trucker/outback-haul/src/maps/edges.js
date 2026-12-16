// Map-to-map connections. Driving off one side of a map carries the car onto the matching side of the next.
// Only the car transitions; on foot the boundary still stops you.
//
// The link table itself lives in world.js (the world graph); this file turns it into crossings and arrival points.
// Sides: east = +x, west = -x, north = +z, south = -z. Every link is reciprocal by construction (world.js checks):
// if Green Valley's east side leads to Outback, Outback's west side leads back to Green Valley.
import { MAP_LINKS, outward } from './world.js';

export { MAP_LINKS };

export const EDGE_MARGIN = 6;     // metres inside the boundary at which the crossing triggers (the wall is at bound)
export const ARRIVAL_INSET = 10;  // metres inside the new map where the car appears

/** The side the position has reached on a linked edge, or null. Unlinked sides keep the normal boundary. */
export function edgeCrossed(mapId, bound, x, z) {
  const links = MAP_LINKS[mapId];
  if (!links) return null;
  const limit = bound - EDGE_MARGIN;
  if (x > limit && links.east) return 'east';
  if (x < -limit && links.west) return 'west';
  if (z > limit && links.north) return 'north';
  if (z < -limit && links.south) return 'south';
  return null;
}

/**
 * Where the car appears in the next map: on the opposite edge, keeping its position along that edge
 * (clamped so it does not start inside the next map's own boundary).
 */
export function arrivalPoint(side, nextBound, x, z) {
  const edge = nextBound - ARRIVAL_INSET;
  const along = (v) => Math.max(-edge, Math.min(edge, v));
  switch (side) {
    case 'east': return { x: -edge, z: along(z) };   // left east, so arrive at the west edge
    case 'west': return { x: edge, z: along(z) };
    case 'north': return { x: along(x), z: -edge };
    case 'south': return { x: along(x), z: edge };
    default: throw new Error(`unknown side ${side}`);
  }
}

const isWater = (surface) => /water/i.test(surface?.name || '');

/** Drivable: not water, and not on a bank steeper than about 20%. */
function isDrivable(map, x, z) {
  const surface = map.surfaces?.[map.surfaceAt(x, z)];
  if (!surface || isWater(surface)) return false;
  const h = map.heightAt;
  const slope = Math.max(Math.abs(h(x + 2, z) - h(x - 2, z)), Math.abs(h(x, z + 2) - h(x, z - 2))) / 4;
  return slope < 0.2;
}

/**
 * Slide the arrival along its edge to the nearest drivable, gently sloping ground in the next map.
 * Returns the original point if nothing nearby qualifies, so the car still arrives rather than failing.
 */
export function drivableArrival(map, arrival, side) {
  const along = side === 'east' || side === 'west' ? 'z' : 'x';
  const edge = map.bound - ARRIVAL_INSET;
  for (const d of [0, 4, -4, 8, -8, 14, -14, 22, -22, 32, -32, 45, -45, 60, -60]) {
    const p = { x: arrival.x, z: arrival.z };
    p[along] = Math.max(-edge, Math.min(edge, arrival[along] + d));
    if (isDrivable(map, p.x, p.z)) return { ...arrival, ...p };
  }
  return arrival;
}

/**
 * Where a gateway road lies `depth` metres inside the border, facing out through the gate: { x, z, h }.
 * Maps with winding roads (lane-guide routes) are read off the road itself, since the roads bend a little further in;
 * the City's gateway is its own street, so it is simply the gateway's `along`. Used by the `?gate=` test start and the tests.
 */
export function gateStart(map, gate, depth = 120) {
  const out = outward(gate.side);
  const alongX = out.z !== 0; // a north/south gateway: the road runs along z, and `along` is an x position
  const line = (out.x + out.z) * (map.bound - depth);
  const hits = [];
  for (const { pts } of map.laneGuide?.routes || []) {
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1];
      const a0 = alongX ? a.z : a.x, b0 = alongX ? b.z : b.x;
      if (a0 === b0 || (a0 - line) * (b0 - line) > 0) continue;
      const t = (line - a0) / (b0 - a0);
      hits.push(alongX ? a.x + (b.x - a.x) * t : a.z + (b.z - a.z) * t);
    }
  }
  const along = hits.length ? hits.reduce((best, v) => (Math.abs(v - gate.along) < Math.abs(best - gate.along) ? v : best)) : gate.along;
  const h = Math.atan2(out.x, out.z);
  return alongX ? { x: along, z: line, h } : { x: line, z: along, h };
}
