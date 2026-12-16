/**
 * THE WORLD GRAPH
 * ===============
 * One place that says how the maps join up. Everything else is derived from it: the edge crossings (edges.js),
 * the gateway roads and gantries each map builds, the map-select "roads lead to" chips, and (Phase 2) the
 * next-map signposts and the navigation arrow.
 *
 * A link joins one side of map A to the OPPOSITE side of map B (drive off A's east edge, arrive on B's west edge).
 * `along` is the shared coordinate of the road where it crosses the border: z for an east/west edge, x for a
 * north/south edge. Both maps build their gateway road at that same coordinate, so the road lines up across the
 * border and a car that stays on it arrives on the matching road in the next map.
 *
 * Sides: east = +x, west = -x, north = +z, south = -z (same as edges.js).
 *
 * Current layout - a triangle, so every map is one gateway away from every other map:
 *   Green Valley  --east-->  Outback       (arrive on Outback's west edge)
 *   Green Valley  --north--> Metro City    (arrive on the City's south edge)
 *   Metro City    --north--> Outback       (arrive on Outback's south edge)
 * All three roads cross at coordinate 0, so each is the straight continuation of a main street / hub road.
 *
 * To add a map: register it in maps/index.js, add its links here, and give the new map a road from its hub to
 * each gateway (see GATE_ROUTES in outback.js). Border crossings, gantries, signs and navigation then follow.
 * This file must stay free of imports from the map modules (they import it).
 */
import { smoothstep } from '../util/math.js';

export const OPPOSITE = { east: 'west', west: 'east', north: 'south', south: 'north' };
export const SIDES = Object.keys(OPPOSITE);

/** Terrain ends at +-500 m on every map; gateway roads are built out to here so they visibly run off the world. */
export const ROAD_END = 500;

/** How far inside the border the gantry stands (m). It must stay beyond edges.js EDGE_MARGIN so you pass under it first. */
export const GANTRY_INSET = 40;

/**
 * Names used on gantries and signs. world.js cannot import the map modules (they import it), so the display names live
 * here; tests/world.test.mjs fails if one drifts from the map's own `name`.
 */
export const WORLD_MAPS = {
  outback: { name: 'Outback', welcome: 'Red-dirt roads and five outback towns' },
  city: { name: 'Metro City', welcome: 'Tarmac grid, towers and a night skyline' },
  farmland: { name: 'Green Valley', welcome: 'Fields, gravel lanes and the river trail' },
};

export const WORLD_LINKS = [
  { id: 'valley-outback', a: { map: 'farmland', side: 'east', along: 0 }, b: { map: 'outback', side: 'west', along: 0 } },
  { id: 'valley-city', a: { map: 'farmland', side: 'north', along: 0 }, b: { map: 'city', side: 'south', along: 0 } },
  { id: 'city-outback', a: { map: 'city', side: 'north', along: 0 }, b: { map: 'outback', side: 'south', along: 0 } },
];

/** Throws on a malformed link table, so a typo fails loudly at start-up instead of trapping the car at a border. */
export function validateLinks(links) {
  const used = new Set();
  const ids = new Set();
  for (const link of links) {
    if (!link.id || ids.has(link.id)) throw new Error(`world link id missing or duplicated: ${link.id}`);
    ids.add(link.id);
    const { a, b } = link;
    if (!SIDES.includes(a.side) || !SIDES.includes(b.side)) throw new Error(`${link.id}: unknown side`);
    if (OPPOSITE[a.side] !== b.side) throw new Error(`${link.id}: ${a.side} must join the opposite side, not ${b.side}`);
    if (a.map === b.map) throw new Error(`${link.id}: a map cannot link to itself`);
    if (a.along !== b.along) throw new Error(`${link.id}: both ends must share one 'along' so the road lines up`);
    for (const end of [a, b]) {
      const key = `${end.map}.${end.side}`;
      if (used.has(key)) throw new Error(`${link.id}: ${key} is already linked`);
      used.add(key);
    }
  }
  return links;
}

validateLinks(WORLD_LINKS);

function derive(links) {
  const mapLinks = {};
  const gateways = {};
  for (const link of links) {
    for (const [from, to] of [[link.a, link.b], [link.b, link.a]]) {
      (mapLinks[from.map] ||= {})[from.side] = to.map;
      (gateways[from.map] ||= []).push({ linkId: link.id, side: from.side, along: from.along, to: to.map, toSide: to.side });
    }
  }
  return { mapLinks, gateways };
}

const DERIVED = derive(WORLD_LINKS);

/** { mapId: { east?: mapId, west?: mapId, north?: mapId, south?: mapId } } - what edges.js uses for crossings. */
export const MAP_LINKS = DERIVED.mapLinks;
export const GATEWAYS = DERIVED.gateways;

/** The gateways of one map: [{ linkId, side, along, to, toSide }]. */
export const gatewaysFor = (mapId) => GATEWAYS[mapId] || [];

/** World position where the gateway road crosses the border (x,z on the boundary line). */
export function gatewayPoint(gate, bound) {
  switch (gate.side) {
    case 'east': return { x: bound, z: gate.along };
    case 'west': return { x: -bound, z: gate.along };
    case 'north': return { x: gate.along, z: bound };
    case 'south': return { x: gate.along, z: -bound };
    default: throw new Error(`unknown side ${gate.side}`);
  }
}

/** Unit vector pointing out of the map through this side. */
export const outward = (side) => ({
  east: { x: 1, z: 0 }, west: { x: -1, z: 0 }, north: { x: 0, z: 1 }, south: { x: 0, z: -1 },
})[side];

/**
 * Terrain flattener for gateways: 0 right at a gateway, rising smoothly to 1 further in. Multiply a map's
 * heightAt by it and the ground at the border is level (height 0) on BOTH sides, so the road does not jump when the
 * car crosses, and the gantry and signs stand on flat ground.
 */
export function gateFlatten(mapId, bound, inner = 55, outer = 135) {
  const points = gatewaysFor(mapId).map((g) => gatewayPoint(g, bound));
  if (!points.length) return () => 1;
  return (x, z) => {
    let t = 1;
    for (const p of points) t = Math.min(t, smoothstep(inner, outer, Math.hypot(x - p.x, z - p.z)));
    return t;
  };
}

/**
 * Shortest chain of gateways from one map to another (breadth first), or null if they are not connected.
 * Each hop is { map, side, to }: "in `map`, leave through `side` to reach `to`". Empty for from === to.
 */
export function routeBetween(from, to, mapLinks = MAP_LINKS) {
  if (from === to) return [];
  const seen = new Set([from]);
  const queue = [{ map: from, path: [] }];
  while (queue.length) {
    const { map, path } = queue.shift();
    for (const [side, next] of Object.entries(mapLinks[map] || {})) {
      if (seen.has(next)) continue;
      const hop = [...path, { map, side, to: next }];
      if (next === to) return hop;
      seen.add(next);
      queue.push({ map: next, path: hop });
    }
  }
  return null;
}
