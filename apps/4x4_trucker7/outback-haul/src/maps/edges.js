// Map-to-map connections. Driving off one side of a map carries the car onto the matching side of the next.
// Only the car transitions; on foot the boundary still stops you.
//
// Sides: east = +x, west = -x, north = +z, south = -z. Every link must be reciprocal (tests check this):
// if Green Valley's east side leads to Outback, Outback's west side leads back to Green Valley.
export const MAP_LINKS = {
  farmland: { east: 'outback', north: 'city' },
  outback: { west: 'farmland' },
  city: { south: 'farmland' },
};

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
