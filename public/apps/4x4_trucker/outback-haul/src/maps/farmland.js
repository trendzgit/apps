import {
  Mesh, MeshStandardMaterial, MeshLambertMaterial, InstancedMesh, BoxGeometry, CylinderGeometry,
  IcosahedronGeometry, DodecahedronGeometry, CatmullRomCurve3, Vector3,
} from 'three';
import { clamp, smoothstep, makeRng } from '../util/math.js';
import { createTerrainGeometry, createGroundTexture } from './builders/terrain.js';
import { placeInstance } from './builders/instancing.js';
import { addInstancedLibrarySet } from './builders/libraryAssets.js';
import { createAnimalHerd } from './builders/animals.js';
import { PolylineRoadGuide } from '../engine/laneGuide.js';
import { createRiverWildlife } from './builders/riverWildlife.js';
import { addDirectionSignpost } from './builders/directionSigns.js';
import { addMapGateways } from './builders/gateways.js';
import { gatewaysFor, gateFlatten, ROAD_END } from './world.js';
import {
  RIVER_RIDGE_ROUTE, FORD_Z, RIVER_Z_MIN, RIVER_Z_MAX, RIVER_HALF_WIDTH,
  buildRiverRidge, riverRidgeHeight, riverRidgeMinimapColor,
  riverRidgeTrailDistance, riverRidgeWaterAt, riverRidgeRiverDistance, riverRidgeRouteClear,
  riverRidgeCenterX, riverRidgeWaterHeight,
} from './builders/riverRidge.js';

/**
 * MAP 3 - Green Valley. Rolling farmland, five farms and an optional River & Ridge off-road route.
 */

const SIZE = 1000;
const FARMS = [
  { name: 'Maple Farm', x: 0, z: 0 },
  { name: 'Brook Mill', x: 240, z: 200 },
  { name: 'Hillcrest Barn', x: -230, z: 240 },
  { name: 'Orchard Gate', x: 170, z: -260 },
  { name: 'Stone Bridge', x: -280, z: -210 },
];
// road links (indices into FARMS). Each gets a gentle S-bend.
const ROADS = [[0, 1], [0, 2], [0, 3], [0, 4], [1, 3], [2, 4]];
const ROAD_HALF_WIDTH = 3.4;
const BOUND = 480;

// Gateway roads (see world.js): straight to the map border at the shared coordinate so the road lines up with the one on the
// other side, easing across country to Maple Farm. They join the valley's road network: painted into the terrain, followed by
// lane assist, drawn on the minimap, and kept clear of scenery. A gateway with no route here throws at start-up.
const GATE_ROUTES = {
  // leaves Maple Farm south of the silo and barn (the farmyard sits right on the direct line), then runs straight out
  east: (a) => [[0, 0], [20, -10], [44, -16], [90, -12], [170, a - 2], [260, a + 8], [360, a], [420, a], [ROAD_END, a]],
  // straight up between the farmhouse and the barn
  north: (a) => [[0, 0], [0, 40], [a - 8, 140], [a + 8, 250], [a, 360], [a, 420], [a, ROAD_END]],
};
const GATE_SAMPLES = gatewaysFor('farmland').map((gate) => {
  const make = GATE_ROUTES[gate.side];
  if (!make) throw new Error(`farmland has no road for its ${gate.side} gateway (to ${gate.to})`);
  const points = make(gate.along).map(([x, z]) => new Vector3(x, 0, z));
  return new CatmullRomCurve3(points, false, 'centripetal').getPoints(points.length * 22).map((p) => ({ x: p.x, z: p.z }));
});
// segments with a padded bounding box per route, so far-away terrain vertices skip a route with one comparison
const GATE_BOXES = GATE_SAMPLES.map((pts) => {
  const pad = ROAD_HALF_WIDTH + 40;
  const xs = pts.map((p) => p.x), zs = pts.map((p) => p.z);
  return { pts, x0: Math.min(...xs) - pad, x1: Math.max(...xs) + pad, z0: Math.min(...zs) - pad, z1: Math.max(...zs) + pad };
});

/** Distance from (x,z) to the nearest gateway road centreline. */
function gateRoadDistance(x, z) {
  let best = 1e9;
  for (const { pts, x0, x1, z0, z1 } of GATE_BOXES) {
    if (x < x0 || x > x1 || z < z0 || z > z1) continue;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1], dx = b.x - a.x, dz = b.z - a.z;
      const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1));
      best = Math.min(best, Math.hypot(x - a.x - dx * t, z - a.z - dz * t));
    }
  }
  return best;
}

const farmBlend = (x, z) => {
  let t = 1;
  for (const f of FARMS) t = Math.min(t, smoothstep(22, 62, Math.hypot(x - f.x, z - f.z)));
  return t; // 0 in the farmyard, 1 out in the fields
};

/** Distance from (x,z) to the nearest wiggly road centreline. */
function roadDistance(x, z) {
  let best = 1e9;
  for (let i = 0; i < ROADS.length; i++) {
    const a = FARMS[ROADS[i][0]], b = FARMS[ROADS[i][1]];
    const dx = b.x - a.x, dz = b.z - a.z, len2 = dx * dx + dz * dz, len = Math.sqrt(len2);
    const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / len2);
    const bend = Math.sin(t * len * 0.026 + i * 1.7) * 14 * Math.sin(Math.PI * t);
    const px = a.x + dx * t + (-dz / len) * bend;
    const pz = a.z + dz * t + (dx / len) * bend;
    best = Math.min(best, Math.hypot(x - px, z - pz));
  }
  return Math.min(best, gateRoadDistance(x, z));
}

/** The same wiggly centrelines roadDistance() measures, sampled into polylines for lane keeping. */
const LANE_GUIDE = new PolylineRoadGuide(ROADS.map(([ai, bi], i) => {
  const a = FARMS[ai], b = FARMS[bi];
  const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz), pts = [];
  for (let n = 0; n <= 48; n++) {
    const t = n / 48, bend = Math.sin(t * len * 0.026 + i * 1.7) * 14 * Math.sin(Math.PI * t);
    pts.push({ x: a.x + dx * t + (-dz / len) * bend, z: a.z + dz * t + (dx / len) * bend });
  }
  return pts;
}).concat(GATE_SAMPLES), { halfWidth: ROAD_HALF_WIDTH, openEdge: ROAD_END - 1 }); // gateway roads run on into the next map

const hash = (a, b) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** Field type: 0 crops, 1 wheat, 2 ploughed, 3 pasture. Fields are 90 x 70 m cells. */
const fieldAt = (x, z) => {
  const h = hash(Math.floor(x / 90), Math.floor(z / 70));
  return h < 0.3 ? 0 : h < 0.55 ? 1 : h < 0.72 ? 2 : 3;
};

/** 0 at a gateway, 1 further in: level ground at the border on both sides, so the road does not jump when you cross. */
const gateBlend = gateFlatten('farmland', BOUND);

const baseHeightAt = (x, z) =>
  (5 * Math.sin(x * 0.008) * Math.cos(z * 0.009) + 2.5 * Math.sin(x * 0.021 + z * 0.017) + 1.2 * Math.sin(z * 0.05) * Math.sin(x * 0.043)) *
  farmBlend(x, z) * gateBlend(x, z);

// Green Valley's optional River & Ridge area adds a shallow cut channel and a local ridgeline.
const heightAt = (x, z) => riverRidgeHeight(baseHeightAt, x, z);

/** 0 gravel (roads + farmyards), 1 grass/crops, 2 ploughed mud */
function surfaceAt(x, z) {
  // The ford remains shallow and more predictable than the deeper water either side.
  if (riverRidgeWaterAt(x, z)) return Math.abs(z - FORD_Z) < 6 ? 4 : 3;
  if (riverRidgeTrailDistance(x, z, 3.2) < 3.2) return 5;
  if (farmBlend(x, z) < 0.5 || roadDistance(x, z) < ROAD_HALF_WIDTH) return 0;
  return fieldAt(x, z) === 2 ? 2 : 1;
}

const FIELD_COLOR = [[0.3, 0.52, 0.2], [0.82, 0.72, 0.32], [0.36, 0.26, 0.17], [0.27, 0.45, 0.19]];
const ROAD_COLOR = [0.56, 0.47, 0.35];
const YARD_COLOR = [0.6, 0.53, 0.42];

function terrainColor(x, z) {
  if (riverRidgeWaterAt(x, z)) {
    // Muted sand-and-stone riverbed visible through the clearer shallow water.
    const patch = 0.035 * Math.sin(x * 0.43 + z * 0.17) * Math.cos(z * 0.31 - x * 0.09);
    return [0.39 + patch, 0.38 + patch * 0.8, 0.33 + patch * 0.55];
  }
  if (riverRidgeTrailDistance(x, z, 3.2) < 3.2) return [0.47, 0.36, 0.25];
  const bankDistance = riverRidgeRiverDistance(x, z);
  if (z >= RIVER_Z_MIN && z <= RIVER_Z_MAX && bankDistance < 17) return [0.44, 0.42, 0.34];
  const shade = 0.88 + 0.12 * Math.sin(x * 0.7) * Math.sin(z * 0.6) + 0.06 * Math.sin(x * 0.11) * Math.cos(z * 0.13);
  const yard = 1 - smoothstep(0.35, 0.75, farmBlend(x, z));
  const road = 1 - smoothstep(ROAD_HALF_WIDTH - 0.8, ROAD_HALF_WIDTH + 0.6, roadDistance(x, z));
  const field = FIELD_COLOR[fieldAt(x, z)];
  return [0, 1, 2].map((k) => {
    let c = field[k] + (YARD_COLOR[k] - field[k]) * yard;
    c = c + (ROAD_COLOR[k] - c) * road;
    return c * shade;
  });
}

function minimapColor(x, z) {
  const c = riverRidgeMinimapColor(terrainColor(x, z), x, z);
  const hill = clamp(1 + (heightAt(x, z) - heightAt(x + 8, z + 8)) * 0.1, 0.65, 1.35);
  return c.map((v) => Math.min(255, v * 255 * hill));
}

export default {
  id: 'farmland',
  name: 'Green Valley',
  tagline: 'Patchwork fields, gravel lanes and five farms.',
  routes: [RIVER_RIDGE_ROUTE],
  size: SIZE,
  bound: BOUND,
  physicsDivisions: 240,
  spawn: { x: 0, z: -14, h: 0, name: 'Maple Farm' },
  locations: FARMS,
  economy: { minDistance: 130, distancePerLevel: 45, maxDistance: 520 },
  atmosphere: {
    fogDensity: 0.003,
    dayHorizon: [0.78, 0.86, 0.93],
    dayZenith: [0.2, 0.5, 0.86],
    duskHorizon: [0.96, 0.62, 0.4],
  },
  surfaces: [
    { name: 'Gravel', grip: 1, drag: 1, shake: 0.012, dust: 0xc8b898, tireFreq: 1000, tireGain: 1, offroad: true },
    { name: 'Grass', grip: 0.85, drag: 1.5, shake: 0.02, dust: 0x8a9a5a, tireFreq: 500, tireGain: 0.9, offroad: true },
    { name: 'Ploughed soil', grip: 0.6, drag: 2, shake: 0.03, dust: 0x5a4332, tireFreq: 260, tireGain: 0.8, offroad: true },
    { name: 'Shallow water', grip: 0.48, drag: 3.2, shake: 0.025, dust: null, tireFreq: 125, tireGain: 0.42, offroad: true },
    { name: 'Rocky ford', grip: 0.76, drag: 1.7, shake: 0.032, dust: null, tireFreq: 280, tireGain: 0.65, offroad: true },
    { name: 'Packed hillside trail', grip: 0.82, drag: 1.25, shake: 0.026, dust: 0x80634a, tireFreq: 360, tireGain: 0.85, offroad: true },
  ],
  heightAt,
  surfaceAt,
  minimapColor,
  laneGuide: LANE_GUIDE,

  build({ group, colliders, low, physics }) {
    // Overhead gantries across the border roads (no random numbers are drawn here).
    addMapGateways(group, colliders, heightAt, { mapId: 'farmland', bound: BOUND, roadHalfWidth: ROAD_HALF_WIDTH + 1.5, accent: '#d8c98b' });

    // The central fingerpost ties the three explorable destinations together.
    addDirectionSignpost(group, heightAt, {
      x: -4, z: 25,
      signs: [
        { label: 'METRO CITY', arrow: '↑' },
        { label: 'OUTBACK', arrow: '→' },
        { label: 'RIVER & RIDGE', arrow: '↙' },
      ],
    });

    // A smaller sign marks the River & Ridge trailhead without standing in the ford approach.
    addDirectionSignpost(group, heightAt, {
      x: -432, z: -342, yaw: -Math.PI / 2, scale: 0.86,
      signs: [{ label: 'RIVER & RIDGE', arrow: '→' }],
    });

    // Fingerposts at the other farm-road junctions make the valley network legible from either approach.
    // Each is kept beyond the gravel shoulder and outside the farmyard footprint.
    addDirectionSignpost(group, heightAt, {
      x: 260, z: 215, yaw: -Math.PI / 4, accent: '#d8c98b',
      signs: [
        { label: 'MAPLE FARM', arrow: '↙' },
        { label: 'ORCHARD GATE', arrow: '↓' },
        { label: 'RIVER & RIDGE', arrow: '↙' },
      ],
    });
    addDirectionSignpost(group, heightAt, {
      x: -250, z: 255, yaw: Math.PI / 4, accent: '#d8c98b',
      signs: [
        { label: 'MAPLE FARM', arrow: '↘' },
        { label: 'STONE BRIDGE', arrow: '↓' },
        { label: 'OUTBACK', arrow: '↘' },
      ],
    });
    addDirectionSignpost(group, heightAt, {
      x: 190, z: -245, yaw: Math.PI / 2, accent: '#d8c98b',
      signs: [
        { label: 'MAPLE FARM', arrow: '↖' },
        { label: 'BROOK MILL', arrow: '↗' },
        { label: 'METRO CITY', arrow: '←' },
      ],
    });
    addDirectionSignpost(group, heightAt, {
      x: -300, z: -190, yaw: -Math.PI / 2, accent: '#d8c98b',
      signs: [
        { label: 'MAPLE FARM', arrow: '↗' },
        { label: 'HILLCREST BARN', arrow: '↗' },
        { label: 'RIVER & RIDGE', arrow: '↙' },
      ],
    });

    const rng = makeRng(21);
    const lambert = (c) => new MeshLambertMaterial({ color: c });

    const tex = createGroundTexture(rng);
    const ground = new Mesh(
      createTerrainGeometry({ size: SIZE, segments: 240, heightAt, colorAt: terrainColor }),
      new MeshStandardMaterial({ vertexColors: true, map: tex, bumpMap: low ? null : tex, bumpScale: 0.8, roughness: 1, metalness: 0 }),
    );
    ground.receiveShadow = true;
    group.add(ground);

    const riverRidgeRuntime = buildRiverRidge({ group, baseHeightAt, heightAt, low, physics, colliders });

    // ---- animals: grazing herds in the open fields, away from farmyards, roads and the river ------
    const animalSpot = (x, z) => farmBlend(x, z) >= 1 && roadDistance(x, z) > 6 && riverRidgeRouteClear(x, z, 8);
    const animalRuntime = createAnimalHerd({ group, heightAt, placeOk: animalSpot, low });

    // A small wild herd uses the riverbank and lower ridge, but never spawns in the
    // channel or on the narrow driving line. It reuses the same tested flee/wander AI.
    const riverBankSpot = (x, z) => {
      const bank = riverRidgeRiverDistance(x, z);
      return z >= RIVER_Z_MIN + 5 && z <= RIVER_Z_MAX - 5
        && bank > RIVER_HALF_WIDTH + 3 && bank < 27
        && riverRidgeTrailDistance(x, z, 13) > 13;
    };
    const ridgeAnimalRuntime = createAnimalHerd({
      group, heightAt, placeOk: riverBankSpot, low, seed: 6137,
      speciesPlan: [['deer', 3], ['fox', 2]],
      lowSpeciesPlan: [['deer', 1], ['fox', 1]],
      bounds: { minX: -390, maxX: -270, minZ: RIVER_Z_MIN + 5, maxZ: RIVER_Z_MAX - 5 },
      herdSpacing: 42,
    });

    const waterfowlRuntime = createRiverWildlife({
      group, low, waterAt: riverRidgeWaterAt,
      waterHeightAt: (x, z) => riverRidgeWaterHeight(baseHeightAt, x, z),
      centerXAt: riverRidgeCenterX,
    });

    // ---- scatter: trees, rocks, hay bales -----------------------------------------------------
    const TREES = 380, ROCKS = 90, BALES = 70;
    const AVENUE = low ? 70 : 170; // extra tree-lined lane trees, planted last with their own random stream
    const trunks = new InstancedMesh(new CylinderGeometry(0.3, 0.45, 4, 6), lambert(0x6b4f3a), TREES + AVENUE);
    const crowns = new InstancedMesh(new IcosahedronGeometry(2.8, 1), lambert(0x4e8a3e), TREES + AVENUE);
    const crowns2 = new InstancedMesh(new IcosahedronGeometry(2.2, 1), lambert(0x5f9a48), TREES + AVENUE);
    const rocks = new InstancedMesh(new DodecahedronGeometry(1, 1), lambert(0x8c8c88), ROCKS);
    const bales = new InstancedMesh(new CylinderGeometry(0.95, 0.95, 1.5, 12).rotateZ(Math.PI / 2), lambert(0xd8be5a), BALES);

    const spot = () => [(rng() - 0.5) * 960, (rng() - 0.5) * 960];
    const free = (x, z) => farmBlend(x, z) >= 1 && roadDistance(x, z) > 7;
    const put = (mesh, i, x, z, scale, yOffset, yScale = 1) =>
      placeInstance(mesh, i, { x, z, y: heightAt(x, z), scale, yOffset, yScale, yaw: rng() * 6 });

    const treeSpots = [];
    let visibleTreeCount = 0;
    for (let n = 0; n < TREES; ) {
      const [x, z] = spot();
      if (!free(x, z)) continue;
      const s = 0.8 + rng() * 0.7;
      // Keep the new route readable and drivable. RNG consumption and all other tree placements stay stable.
      const routeKeepout = !riverRidgeRouteClear(x, z, 13);
      if (!routeKeepout) {
        put(trunks, visibleTreeCount, x, z, s, 2, 1);
        put(crowns, visibleTreeCount, x, z, s, 5.6, 0.85);
        put(crowns2, visibleTreeCount, x + 1.4 * s, z - 0.9 * s, s * 0.8, 4.7, 0.85);
        colliders.addCircle(x, z, 0.65 * s);
        treeSpots.push({ x, z, s });
        visibleTreeCount++;
      }
      n++;
    }
    for (const treeMesh of [trunks, crowns, crowns2]) treeMesh.count = visibleTreeCount;

    // Tree-lined lanes: stands of trees along the gravel roads, with gaps, so a drive through the valley has shade and
    // rhythm. They keep 8 m from the road and out of the river trail, and use their own random stream.
    {
      const avenueRng = makeRng(31337);
      let planted = 0;
      LANE_GUIDE.routes.forEach(({ pts }, route) => {
        for (let i = 2; i < pts.length - 2 && planted < AVENUE; i++) {
          const p = pts[i], q = pts[i + 1], len = Math.hypot(q.x - p.x, q.z - p.z) || 1;
          for (const side of [-1, 1]) {
            const stand = 0.5 + 0.5 * Math.sin(i * 0.55 + side * 1.3 + route * 2.1);
            if (avenueRng() > 0.12 + 0.8 * stand) continue;
            const out = 8 + avenueRng() * 6;
            const x = p.x - ((q.z - p.z) / len) * side * out + (avenueRng() - 0.5) * 3;
            const z = p.z + ((q.x - p.x) / len) * side * out + (avenueRng() - 0.5) * 3;
            if (!free(x, z) || roadDistance(x, z) < 7.5 || !riverRidgeRouteClear(x, z, 13)) continue;
            const sc = 0.9 + avenueRng() * 0.5, yaw = avenueRng() * 6;
            const k = visibleTreeCount;
            placeInstance(trunks, k, { x, z, y: heightAt(x, z), scale: sc, yOffset: 2, yScale: 1, yaw });
            placeInstance(crowns, k, { x, z, y: heightAt(x, z), scale: sc, yOffset: 5.6, yScale: 0.85, yaw });
            placeInstance(crowns2, k, { x: x + 1.4 * sc, z: z - 0.9 * sc, y: heightAt(x, z), scale: sc * 0.8, yOffset: 4.7, yScale: 0.85, yaw });
            colliders.addCircle(x, z, 0.65 * sc);
            treeSpots.push({ x, z, s: sc });
            visibleTreeCount++;
            planted++;
          }
        }
      });
      for (const treeMesh of [trunks, crowns, crowns2]) treeMesh.count = visibleTreeCount;
    }
    for (let n = 0; n < ROCKS; ) {
      const [x, z] = spot();
      if (!free(x, z) || !riverRidgeRouteClear(x, z, 7)) continue;
      const s = 0.7 + rng() * 1.6;
      put(rocks, n, x, z, s, 0.2, 0.7);
      colliders.addCircle(x, z, s * 0.9);
      n++;
    }
    for (let n = 0; n < BALES; ) { // only in wheat fields and pasture, clear of the river and trail
      const [x, z] = spot();
      const f = fieldAt(x, z);
      if (!free(x, z) || (f !== 1 && f !== 3) || !riverRidgeRouteClear(x, z, 7)) continue;
      put(bales, n, x, z, 1, 0.95);
      colliders.addCircle(x, z, 1.1);
      n++;
    }
    for (const m of [trunks, crowns, crowns2, rocks, bales]) {
      m.frustumCulled = false;
      m.castShadow = true;
      group.add(m);
    }

    // ---- Kenney CC0 scenery ---------------------------------------------------------------------------------
    // Real tree / bush / flower / corn models replace the placeholder trees (kept as the fallback if they can't load) and add
    // new scenery. Kenney's foliage is minty teal, so each model is recoloured to a natural green; bark gets a darker brown.
    // A separate random stream keeps all of the layout above unchanged.
    const arng = makeRng(77);
    const lib = { group, heightAt, low, label: 'Green Valley' };
    const green = (r, g, b) => ({ leafsGreen: [r, g, b], grass: [r, g, b], woodBark: [0.4, 0.27, 0.18] });
    const nk = (name) => `packs/nature-kit/${name}.glb`;

    const treeSpecs = [
      { id: 'tree-default', file: nk('tree-default'), targetHeight: 7.2, castShadow: true, recolor: green(0.34, 0.64, 0.22), weight: 3 },
      { id: 'tree-oak', file: nk('tree-oak'), targetHeight: 7.6, castShadow: true, recolor: green(0.26, 0.56, 0.2), weight: 3 },
      { id: 'tree-fat', file: nk('tree-fat'), targetHeight: 6.2, castShadow: true, recolor: green(0.4, 0.68, 0.26), weight: 2 },
      { id: 'tree-small', file: nk('tree-small'), targetHeight: 5.6, castShadow: true, recolor: green(0.3, 0.6, 0.24), weight: 2 },
      { id: 'tree-detailed', file: nk('tree-detailed'), targetHeight: 7.4, castShadow: true, recolor: green(0.28, 0.58, 0.26), weight: 1 },
    ];
    const treePool = treeSpecs.flatMap((t) => Array(t.weight).fill(t.id));
    addInstancedLibrarySet({
      ...lib, specs: treeSpecs, fallback: [trunks, crowns, crowns2], category: 'kenney-trees',
      placements: treeSpots.map((t) => ({ x: t.x, z: t.z, yaw: arng() * 6.28, scale: t.s * 0.95, model: treePool[(arng() * treePool.length) | 0] })),
    });

    const scatter = (count, accept, make) => { // random accepted positions -> placements
      const out = [];
      for (let tries = 0; out.length < count && tries < count * 60; tries++) {
        const [x, z] = [(arng() - 0.5) * 960, (arng() - 0.5) * 960];
        if (accept(x, z)) out.push(make(x, z));
      }
      return out;
    };

    const bushSpecs = [
      { id: 'plant-bushlarge', file: nk('plant-bushlarge'), targetHeight: 1.2, castShadow: false, recolor: green(0.3, 0.58, 0.2) },
      { id: 'plant-bushsmall', file: nk('plant-bushsmall'), targetHeight: 0.8, castShadow: false, recolor: green(0.34, 0.6, 0.22) },
      { id: 'plant-flattall', file: nk('plant-flattall'), targetHeight: 0.7, castShadow: false, recolor: green(0.4, 0.64, 0.24) },
    ];
    addInstancedLibrarySet({
      ...lib, specs: bushSpecs, fallback: [], category: 'kenney-bushes',
      placements: scatter(170, (x, z) => free(x, z) && riverRidgeRouteClear(x, z, 4), (x, z) => ({ x, z, yaw: arng() * 6.28, scale: 0.8 + arng() * 0.8, model: bushSpecs[(arng() * 3) | 0].id })),
    });

    // wild flowers in small clusters along the road verges
    const flowerSpecs = ['flower-yellowa', 'flower-purplea', 'flower-reda'].map((id) => (
      { id, file: nk(id), targetHeight: 0.55, castShadow: false, recolor: { grass: [0.3, 0.6, 0.22] } }));
    const flowerPlacements = [];
    for (const c of scatter(42, (x, z) => { const d = roadDistance(x, z); return d > 4.2 && d < 10 && farmBlend(x, z) >= 1 && riverRidgeRouteClear(x, z, 4); }, (x, z) => ({ x, z }))) {
      for (let k = 0; k < 3; k++) {
        flowerPlacements.push({ x: c.x + (arng() - 0.5) * 2.2, z: c.z + (arng() - 0.5) * 2.2, yaw: arng() * 6.28, scale: 0.9 + arng() * 0.6, model: flowerSpecs[(arng() * 3) | 0].id });
      }
    }
    addInstancedLibrarySet({ ...lib, specs: flowerSpecs, fallback: [], category: 'kenney-flowers', placements: flowerPlacements });

    // ---- farms: barn, farmhouse, silo ----------------------------------------------------------
    const roofMat = lambert(0x6e3a2e), barnMat = lambert(0xa5322b), houseMat = lambert(0xeee6d8);
    const siloMat = lambert(0xb9c0c4), houseRoofMat = lambert(0x4a4f57);
    const prismRoof = (width, depth, material) => {
      // a 3-sided cylinder lying along z makes a triangular gable roof
      const r = width / Math.sqrt(3);
      const roof = new Mesh(new CylinderGeometry(r, r, depth, 3).rotateX(-Math.PI / 2), material);
      roof.scale.y = 0.4;
      return { roof, rise: r * 0.5 * 0.4 };
    };
    for (const f of FARMS) {
      const y = heightAt(f.x, f.z);
      const place = (mesh, dx, dy, dz) => {
        mesh.position.set(f.x + dx, y + dy, f.z + dz);
        mesh.castShadow = true;
        group.add(mesh);
      };
      place(new Mesh(new BoxGeometry(16, 8, 12), barnMat), 22, 4, 8);
      const barn = prismRoof(17, 13, roofMat);
      place(barn.roof, 22, 8 + barn.rise, 8);
      colliders.addBox(f.x + 22, f.z + 8, 8, 6);

      place(new Mesh(new BoxGeometry(10, 5, 8), houseMat), -22, 2.5, 10);
      const house = prismRoof(11, 9, houseRoofMat);
      place(house.roof, -22, 5 + house.rise, 10);
      colliders.addBox(f.x - 22, f.z + 10, 5, 4);

      place(new Mesh(new CylinderGeometry(2.6, 2.6, 11, 14), siloMat), 36, 5.5, -6);
      colliders.addCircle(f.x + 36, f.z - 6, 2.8);
    }

    return {
      animalSpots: [...animalRuntime.spots, ...ridgeAnimalRuntime.spots],
      waterfowlSpots: waterfowlRuntime.spots,
      update(dt, env) {
        riverRidgeRuntime.update(dt, env);
        animalRuntime.update(dt, env);
        ridgeAnimalRuntime.update(dt, env);
        waterfowlRuntime.update(dt, env);
      },
    };
  },
};
