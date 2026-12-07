import {
  BufferAttribute, BufferGeometry, CanvasTexture, CatmullRomCurve3, Color, ConeGeometry,
  DodecahedronGeometry, DoubleSide, IcosahedronGeometry, InstancedMesh, Mesh,
  MeshBasicMaterial, MeshLambertMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Object3D, PlaneGeometry,
  RepeatWrapping, Sprite, SpriteMaterial, Vector3,
} from 'three';
import { clamp, smoothstep, makeRng } from '../../util/math.js';
import { CANNON } from '../../engine/physics.js';

export const RIVER_RIDGE_ROUTE = {
  id: 'river-ridge',
  name: 'River & Ridge',
  tagline: 'Cross the shallow ford, then climb the winding hillside trail.',
  spawn: { x: -440, z: -350, h: Math.PI / 2, name: 'River & Ridge Trailhead' },
};

const FORD_Z = -350;
const RIVER_Z_MIN = -455;
const RIVER_Z_MAX = -245;
const RIVER_HALF_WIDTH = 6.4;
const TRAIL_POINTS = [
  // Approach and shallow ford: keep the crossing straight and easy to read.
  [-440, -350], [-416, -350], [-392, -349], [-368, -350], [-344, -350],
  [-320, -350], [-300, -347],
  // Narrow hillside road: an S-bend followed by two visible switchbacks.
  [-282, -337], [-265, -322], [-253, -304], [-252, -285],
  [-266, -270], [-286, -269], [-302, -280], [-307, -297],
  [-298, -314], [-280, -327], [-260, -340], [-243, -356],
  [-235, -374], [-244, -391], [-263, -400], [-283, -394],
  [-294, -378], [-289, -360], [-272, -347], [-251, -342],
];

// Meandering centreline; the two sine waves make a broad bend and a smaller counter-bend.
const riverCenterX = (z) => -330
  + Math.sin((z - FORD_Z) * 0.018) * 12.5
  + Math.sin((z - FORD_Z) * 0.046) * 2.4;
const fordDepthFactor = (z) => 0.42 + 0.58 * smoothstep(6, 21, Math.abs(z - FORD_Z));
const riverDistance = (x, z) => Math.abs(x - riverCenterX(z));
const riverCut = (x, z) => 0.78 * fordDepthFactor(z) * (1 - smoothstep(2.1, 13.2, riverDistance(x, z)));
// A gentle 1.2% downhill grade from the upstream end to the downstream bend.
// The grade feathers into the banks so the water does not appear to float above flat ground.
const riverGradeAt = (x, z) => {
  const bankFade = 1 - smoothstep(RIVER_HALF_WIDTH + 3, RIVER_HALF_WIDTH + 34, riverDistance(x, z));
  const endFade = smoothstep(RIVER_Z_MIN - 36, RIVER_Z_MIN + 4, z)
    * (1 - smoothstep(RIVER_Z_MAX - 4, RIVER_Z_MAX + 36, z));
  return -(z - FORD_Z) * 0.012 * bankFade * endFade;
};
const ridgeLift = (x, z) => {
  // Keep both banks at a similar elevation across the river, then let the ridge rise eastward.
  const cx = riverCenterX(z);
  const offset = x - cx;
  const distance = Math.abs(offset);
  let softened = 0;
  if (distance >= 15) softened = distance - 7;
  else if (distance > 7) softened = (distance - 7) * smoothstep(7, 15, distance);
  const hillX = cx + Math.sign(offset) * softened;
  const dx = (hillX + 215) / 235;
  const dz = (z + 350) / 200;
  const r2 = dx * dx + dz * dz;
  return 14 * Math.pow(Math.max(0, 1 - r2), 1.4);
};

const curve = new CatmullRomCurve3(TRAIL_POINTS.map(([x, z]) => new Vector3(x, 0, z)), false, 'centripetal');
const trailSamples = curve.getPoints(120);
function segmentDistance(x, z, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? clamp(((x - a.x) * dx + (z - a.z) * dz) / len2) : 0;
  return Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
}
export function riverRidgeTrailDistance(x, z) {
  let best = Infinity;
  for (let i = 1; i < trailSamples.length; i++) best = Math.min(best, segmentDistance(x, z, trailSamples[i - 1], trailSamples[i]));
  return best;
}
export function riverRidgeWaterAt(x, z) {
  return z >= RIVER_Z_MIN && z <= RIVER_Z_MAX && riverDistance(x, z) <= RIVER_HALF_WIDTH;
}
export function riverRidgeRiverDistance(x, z) {
  return riverDistance(x, z);
}
export function riverRidgeHeight(baseHeightAt, x, z) {
  return baseHeightAt(x, z) + ridgeLift(x, z) + riverGradeAt(x, z) - riverCut(x, z);
}
export function riverRidgeWaterHeight(baseHeightAt, x, z) {
  const cx = riverCenterX(z);
  return baseHeightAt(x, z) + ridgeLift(cx, z) + riverGradeAt(cx, z) - 0.40 * fordDepthFactor(z);
}
export function riverRidgeMinimapColor(baseColor, x, z) {
  if (riverRidgeWaterAt(x, z)) return [78 / 255, 151 / 255, 166 / 255];
  if (riverRidgeTrailDistance(x, z) < 4.4) return [135 / 255, 103 / 255, 72 / 255];
  if (riverDistance(x, z) < 15 && z >= RIVER_Z_MIN && z <= RIVER_Z_MAX) return [104 / 255, 112 / 255, 91 / 255];
  return baseColor;
}

function makeTrailTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#927858';
  ctx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 720; i++) {
    const x = (i * 73) % 128;
    const y = (i * 47) % 128;
    const r = 0.35 + ((i * 17) % 11) * 0.075;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(230,211,174,.24)' : 'rgba(45,34,24,.10)';
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.8, r, (i % 9) * 0.2, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = 'srgb';
  return tex;
}

function makeFlowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);
  for (let i = 0; i < 42; i++) {
    const y = (i * 41) % 256;
    const x = (i * 29) % 256;
    const alpha = 0.15 + (i % 4) * 0.045;
    ctx.strokeStyle = `rgba(221,250,250,${alpha})`;
    ctx.lineWidth = 1 + (i % 3) * 0.55;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + 8, y - 9, x - 7, y + 9, x + 4, y + 28 + (i % 5) * 4);
    ctx.stroke();
  }
  const tex = new CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.repeat.set(1, 1);
  tex.colorSpace = 'srgb';
  return tex;
}

function makeSplashTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(235,255,255,.9)');
  grad.addColorStop(0.35, 'rgba(165,225,235,.48)');
  grad.addColorStop(1, 'rgba(110,190,205,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new CanvasTexture(canvas);
}

function makeWheelWakeTexture() {
  // A visible but restrained wake: narrow turbulent streaks and broken wavelets.
  // It is deliberately asymmetric and tapered, never a concentric ring.
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const plume = ctx.createLinearGradient(0, 0, 0, 256);
  plume.addColorStop(0, 'rgba(202,241,242,0.24)');
  plume.addColorStop(0.24, 'rgba(186,228,232,0.17)');
  plume.addColorStop(0.7, 'rgba(170,218,224,0.08)');
  plume.addColorStop(1, 'rgba(170,218,224,0)');
  ctx.fillStyle = plume;
  ctx.beginPath();
  ctx.moveTo(57, 4);
  ctx.bezierCurveTo(51, 48, 24, 126, 9, 250);
  ctx.lineTo(116, 250);
  ctx.bezierCurveTo(100, 142, 76, 55, 70, 4);
  ctx.closePath();
  ctx.fill();

  // Broken, irregular side waves. Vary the offsets to avoid a repeated target pattern.
  for (let i = 0; i < 6; i++) {
    const y = 29 + i * 36;
    const spread = 11 + i * 6;
    const alpha = 0.34 - i * 0.035;
    ctx.lineWidth = i < 2 ? 2.4 : 1.65;
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(232,250,249,${alpha})`;
    ctx.beginPath();
    ctx.moveTo(64 - spread, y + 4);
    ctx.quadraticCurveTo(64 - spread * 0.28, y - 5 + (i % 2) * 4, 64 + spread, y + 1);
    ctx.stroke();

    ctx.strokeStyle = `rgba(191,231,234,${alpha * 0.76})`;
    ctx.beginPath();
    ctx.moveTo(64 - spread * 1.55, y + 12);
    ctx.quadraticCurveTo(64 - spread * 0.92, y + 6, 64 - spread * 0.5, y + 10);
    ctx.moveTo(64 + spread * 0.42, y + 12);
    ctx.quadraticCurveTo(64 + spread * 1.02, y + 6, 64 + spread * 1.55, y + 10);
    ctx.stroke();
  }

  // Fine trailing streaks sit behind the main disturbance and fade quickly.
  for (let i = 0; i < 9; i++) {
    const x = 28 + ((i * 17) % 72);
    const y = 66 + ((i * 27) % 150);
    ctx.strokeStyle = `rgba(224,247,247,${0.15 + (i % 3) * 0.035})`;
    ctx.lineWidth = 1 + (i % 2) * 0.45;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x - 4, y + 10, x + 5, y + 21, x + ((i % 2) ? 3 : -3), y + 34);
    ctx.stroke();
  }

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = 'srgb';
  return texture;
}

function buildRibbon(heightAt, baseHeightAt) {
  const segments = 150;
  // A narrower 4.8 m dirt track makes the hillside switchbacks feel like a trail,
  // while retaining enough room for the current 4x4 vehicle.
  const halfWidth = 2.4;
  const positions = new Float32Array((segments + 1) * 2 * 3);
  const uvs = new Float32Array((segments + 1) * 2 * 2);
  const indices = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const p = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();
    const nx = tangent.z, nz = -tangent.x;
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? -1 : 1;
      const x = p.x + nx * halfWidth * sign;
      const z = p.z + nz * halfWidth * sign;
      const k = (i * 2 + side) * 3;
      positions[k] = x;
      // Keep the ford visibly submerged: the trail bed sits just below the water surface,
      // while the dry hillside section stays slightly proud of the terrain.
      positions[k + 1] = riverRidgeWaterAt(x, z)
        ? riverRidgeWaterHeight(baseHeightAt, x, z) - 0.04
        : heightAt(x, z) + 0.08;
      positions[k + 2] = z;
      const uv = (i * 2 + side) * 2;
      uvs[uv] = side;
      uvs[uv + 1] = t * 22;
    }
    if (i < segments) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildWaterGeometry(baseHeightAt) {
  const segments = 150;
  const across = 8;
  const positions = new Float32Array((segments + 1) * (across + 1) * 3);
  const uvs = new Float32Array((segments + 1) * (across + 1) * 2);
  const indices = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const z = RIVER_Z_MIN + (RIVER_Z_MAX - RIVER_Z_MIN) * t;
    const cx = riverCenterX(z);
    for (let j = 0; j <= across; j++) {
      const u = j / across;
      const x = cx + (u * 2 - 1) * (RIVER_HALF_WIDTH + 0.5);
      const y = riverRidgeWaterHeight(baseHeightAt, x, z) + 0.025;
      const k = (i * (across + 1) + j) * 3;
      positions[k] = x;
      positions[k + 1] = y + Math.sin(t * 44 + u * 13) * 0.012;
      positions[k + 2] = z;
      const uv = (i * (across + 1) + j) * 2;
      uvs[uv] = u;
      uvs[uv + 1] = t * 18;
      if (i < segments && j < across) {
        const a = i * (across + 1) + j;
        const b = a + 1;
        const c = a + across + 1;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function addRiverRocks(group, heightAt, low) {
  const rng = makeRng(934);
  const count = low ? 30 : 54;
  const mesh = new InstancedMesh(
    new DodecahedronGeometry(1, 0),
    new MeshStandardMaterial({ color: 0xffffff, roughness: 0.97, metalness: 0.01 }),
    count,
  );
  const dummy = new Object3D();
  let used = 0;
  for (let i = 0; i < count * 3 && used < count; i++) {
    const z = RIVER_Z_MIN + 10 + rng() * (RIVER_Z_MAX - RIVER_Z_MIN - 20);
    if (Math.abs(z - FORD_Z) < 13) continue;
    const side = rng() < 0.5 ? -1 : 1;
    const inStream = i % 2 === 1;
    const x = riverCenterX(z) + side * (inStream ? 1.2 + rng() * 2.7 : 7.2 + rng() * 3.8);
    const s = inStream ? 0.3 + rng() * 0.35 : 0.45 + rng() * 0.8;
    dummy.position.set(x, heightAt(x, z) + s * (inStream ? 0.1 : 0.27), z);
    dummy.rotation.set(rng() * 0.4, rng() * 6.28, rng() * 0.4);
    dummy.scale.set(s * 1.15, s * (inStream ? 0.45 : 0.7), s);
    dummy.updateMatrix();
    mesh.setMatrixAt(used, dummy.matrix);
    const tint = [0x6f7777, 0x879295, 0x9a9b91, 0x777e80][(rng() * 4) | 0];
    mesh.setColorAt(used, new Color(tint));
    used++;
  }
  mesh.count = used;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.castShadow = !low;
  mesh.receiveShadow = !low;
  group.add(mesh);
}

/** Small, deterministic scenery clusters enrich the riverbanks and ridge shoulders.
 * All detail is instanced in a few batches, has no gameplay collider, and is reduced
 * in low-quality mode to protect mobile fill-rate and draw-call budgets. */
function addRiverbankDetails(group, heightAt, low) {
  const rng = makeRng(2471);
  const shrubCount = low ? 46 : 112;
  const grassCount = low ? 86 : 220;
  const pebbleCount = low ? 38 : 82;
  const dummy = new Object3D();
  const makeTint = (palette) => new Color(palette[(rng() * palette.length) | 0]);

  const shrubs = new InstancedMesh(
    new IcosahedronGeometry(1, 0),
    new MeshLambertMaterial({ color: 0xffffff }),
    shrubCount,
  );
  const shrubPalette = [0x315f32, 0x3e7137, 0x527f3d, 0x668b45, 0x456b37];
  let shrubsUsed = 0;
  for (let tries = 0; shrubsUsed < shrubCount && tries < shrubCount * 12; tries++) {
    const z = RIVER_Z_MIN + 9 + rng() * (RIVER_Z_MAX - RIVER_Z_MIN - 18);
    const side = rng() < 0.5 ? -1 : 1;
    const x = riverCenterX(z) + side * (8.0 + rng() * 7.5);
    if (riverRidgeTrailDistance(x, z) < 8.2) continue;
    const scale = 0.48 + rng() * 0.75;
    dummy.position.set(x, heightAt(x, z) + scale * 0.46, z);
    dummy.rotation.set((rng() - 0.5) * 0.16, rng() * Math.PI * 2, (rng() - 0.5) * 0.16);
    dummy.scale.set(scale * (1.05 + rng() * 0.35), scale * 0.72, scale);
    dummy.updateMatrix();
    shrubs.setMatrixAt(shrubsUsed, dummy.matrix);
    shrubs.setColorAt(shrubsUsed, makeTint(shrubPalette));
    shrubsUsed++;
  }
  shrubs.count = shrubsUsed;
  shrubs.instanceMatrix.needsUpdate = true;
  if (shrubs.instanceColor) shrubs.instanceColor.needsUpdate = true;
  shrubs.computeBoundingSphere();
  shrubs.castShadow = false;
  shrubs.receiveShadow = false;
  group.add(shrubs);

  // Fine grass and reeds: some follow the damp banks, others trace the trail shoulders.
  const grass = new InstancedMesh(
    new ConeGeometry(0.16, 0.92, 5),
    new MeshLambertMaterial({ color: 0xffffff }),
    grassCount,
  );
  const grassPalette = [0x718d43, 0x81984b, 0x9aa65a, 0x5c7b3d, 0x9a9b59];
  let grassUsed = 0;
  for (let tries = 0; grassUsed < grassCount && tries < grassCount * 16; tries++) {
    let x, z;
    if (tries % 3 === 0) {
      z = RIVER_Z_MIN + 5 + rng() * (RIVER_Z_MAX - RIVER_Z_MIN - 10);
      x = riverCenterX(z) + (rng() < 0.5 ? -1 : 1) * (6.7 + rng() * 4.8);
    } else {
      const t = 0.06 + rng() * 0.9;
      const p = curve.getPointAt(t);
      const tangent = curve.getTangentAt(t).normalize();
      const sign = rng() < 0.5 ? -1 : 1;
      const offset = 4.0 + rng() * 4.1;
      x = p.x + tangent.z * offset * sign;
      z = p.z - tangent.x * offset * sign;
    }
    if (riverRidgeWaterAt(x, z) || riverRidgeTrailDistance(x, z) < 3.7) continue;
    const h = 0.52 + rng() * 0.82;
    dummy.position.set(x, heightAt(x, z) + h * 0.46, z);
    dummy.rotation.set((rng() - 0.5) * 0.16, rng() * Math.PI * 2, (rng() - 0.5) * 0.16);
    dummy.scale.set(0.62 + rng() * 0.45, h, 0.62 + rng() * 0.45);
    dummy.updateMatrix();
    grass.setMatrixAt(grassUsed, dummy.matrix);
    grass.setColorAt(grassUsed, makeTint(grassPalette));
    grassUsed++;
  }
  grass.count = grassUsed;
  grass.instanceMatrix.needsUpdate = true;
  if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
  grass.computeBoundingSphere();
  grass.castShadow = false;
  grass.receiveShadow = false;
  group.add(grass);

  // Small muted stones sit below the shallow water surface and around the ford edges.
  const pebbles = new InstancedMesh(
    new DodecahedronGeometry(1, 0),
    new MeshLambertMaterial({ color: 0xffffff }),
    pebbleCount,
  );
  const stonePalette = [0x777e7e, 0x8d918b, 0xa19e91, 0x666f72];
  let pebbleUsed = 0;
  for (let tries = 0; pebbleUsed < pebbleCount && tries < pebbleCount * 18; tries++) {
    const z = RIVER_Z_MIN + 8 + rng() * (RIVER_Z_MAX - RIVER_Z_MIN - 16);
    const x = riverCenterX(z) + (rng() < 0.5 ? -1 : 1) * (rng() * 5.4);
    if (Math.abs(z - FORD_Z) < 3.8 && Math.abs(x - riverCenterX(z)) < 1.5) continue;
    const scale = 0.12 + rng() * 0.27;
    dummy.position.set(x, heightAt(x, z) + scale * 0.22, z);
    dummy.rotation.set(rng() * 0.25, rng() * Math.PI * 2, rng() * 0.25);
    dummy.scale.set(scale * (1.1 + rng() * 0.9), scale * 0.52, scale);
    dummy.updateMatrix();
    pebbles.setMatrixAt(pebbleUsed, dummy.matrix);
    pebbles.setColorAt(pebbleUsed, makeTint(stonePalette));
    pebbleUsed++;
  }
  pebbles.count = pebbleUsed;
  pebbles.instanceMatrix.needsUpdate = true;
  if (pebbles.instanceColor) pebbles.instanceColor.needsUpdate = true;
  pebbles.computeBoundingSphere();
  pebbles.castShadow = false;
  pebbles.receiveShadow = false;
  group.add(pebbles);
}

/** Low outcrops frame the upper trail without narrowing its drivable surface.
 * They are visual landscape dressing only; the ford's four tuned collision rocks
 * remain the route's only new rock obstacles in this release. */
function addRidgeOutcrops(group, heightAt, low) {
  const rng = makeRng(6128);
  const count = low ? 10 : 22;
  const mesh = new InstancedMesh(
    new DodecahedronGeometry(1, 0),
    new MeshStandardMaterial({ color: 0xffffff, roughness: 0.98, metalness: 0 }),
    count,
  );
  const palette = [0x777d79, 0x8b8d84, 0x9a9588, 0x666d6d];
  const dummy = new Object3D();
  let used = 0;
  for (let tries = 0; used < count && tries < count * 10; tries++) {
    const t = 0.54 + rng() * 0.42;
    const p = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();
    const side = rng() < 0.5 ? -1 : 1;
    const offset = 6.8 + rng() * 4.2;
    const x = p.x + tangent.z * offset * side;
    const z = p.z - tangent.x * offset * side;
    if (riverRidgeTrailDistance(x, z) < 5.8) continue;
    const scale = 0.42 + rng() * 0.82;
    dummy.position.set(x, heightAt(x, z) + scale * 0.28, z);
    dummy.rotation.set(rng() * 0.28, rng() * Math.PI * 2, rng() * 0.28);
    dummy.scale.set(scale * (1.1 + rng() * 0.35), scale * 0.62, scale * (0.9 + rng() * 0.2));
    dummy.updateMatrix();
    mesh.setMatrixAt(used, dummy.matrix);
    mesh.setColorAt(used, new Color(palette[(rng() * palette.length) | 0]));
    used++;
  }
  mesh.count = used;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.castShadow = !low;
  mesh.receiveShadow = !low;
  group.add(mesh);
}

function addFordRockObstacles(group, baseHeightAt, physics) {
  // These are deliberately spaced in a staggered pattern: each front wheel encounters
  // a small obstacle, but there is still a clear line through the ford at walking speed.
  const rocks = [
    { x: -334.8, z: -351.35, r: 0.46, yaw: 0.35 },
    { x: -331.3, z: -348.70, r: 0.52, yaw: 1.15 },
    { x: -327.9, z: -351.25, r: 0.43, yaw: 2.05 },
    { x: -324.9, z: -348.85, r: 0.48, yaw: 2.75 },
  ];
  const mesh = new InstancedMesh(
    new DodecahedronGeometry(1, 0),
    new MeshStandardMaterial({ color: 0x828b8d, roughness: 0.96, metalness: 0.01 }),
    rocks.length,
  );
  const dummy = new Object3D();
  rocks.forEach((rock, index) => {
    const waterY = riverRidgeWaterHeight(baseHeightAt, rock.x, rock.z);
    const radius = rock.r;
    // The top of each stone just breaks the water; most of its collision shape remains
    // submerged, creating a small but meaningful lift for a wheel crossing it.
    const body = new CANNON.Body({ mass: 0, shape: new CANNON.Sphere(radius) });
    body.position.set(rock.x, waterY + 0.04 - radius, rock.z);
    body.type = CANNON.Body.STATIC;
    body.updateMassProperties();
    physics?.addMapBody?.(body);

    const visualY = waterY + 0.015 - radius * 0.55;
    dummy.position.set(rock.x, visualY, rock.z);
    dummy.rotation.set(0.08, rock.yaw, 0.06);
    dummy.scale.set(radius * 1.12, radius * 0.62, radius * 0.96);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  group.add(mesh);
}

function createSplashPool(group, low = false) {
  const texture = low ? null : makeSplashTexture();
  const pool = [];
  const splashCount = low ? 0 : 12;
  for (let i = 0; i < splashCount; i++) {
    const sprite = new Sprite(new SpriteMaterial({ map: texture, transparent: true, depthWrite: false, opacity: 0, color: 0xe1f8fb }));
    sprite.visible = false;
    sprite.renderOrder = 4;
    sprite.userData = { life: 0, vy: 0, vx: 0, vz: 0, size: 0 };
    group.add(sprite);
    pool.push(sprite);
  }

  // Wheel wakes use one instanced draw call. The broken texture is elongated
  // behind the tyre, which looks like displaced shallow water rather than rings.
  const wakeTexture = makeWheelWakeTexture();
  // Keep a small wake batch active even in low-quality mode; sprites are omitted there.
  const rippleCount = low ? 4 : 8;
  const rippleMesh = new InstancedMesh(
    new PlaneGeometry(1, 1),
    new MeshBasicMaterial({
      map: wakeTexture,
      color: 0xd7f1ee,
      transparent: true,
      opacity: 0.78,
      alphaTest: 0.006,
      depthWrite: false,
      side: DoubleSide,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    }),
    rippleCount,
  );
  rippleMesh.frustumCulled = false;
  rippleMesh.renderOrder = 3;
  rippleMesh.castShadow = false;
  rippleMesh.receiveShadow = false;
  const dummy = new Object3D();
  dummy.rotation.order = 'YXZ';
  const rippleTint = new Color();
  const ripples = Array.from({ length: rippleCount }, () => ({
    life: 0, duration: 0.78, width: 1.45, length: 3.1,
    x: 0, z: 0, y: 0, heading: 0,
  }));
  for (let i = 0; i < rippleCount; i++) {
    dummy.position.set(0, -1000, 0);
    dummy.rotation.set(-Math.PI / 2, 0, 0);
    dummy.scale.setScalar(0);
    dummy.updateMatrix();
    rippleMesh.setMatrixAt(i, dummy.matrix);
    rippleMesh.setColorAt(i, rippleTint.setRGB(0, 0, 0));
  }
  rippleMesh.instanceMatrix.needsUpdate = true;
  if (rippleMesh.instanceColor) rippleMesh.instanceColor.needsUpdate = true;
  group.add(rippleMesh);

  let next = 0;
  let rippleNext = 0;
  let cooldown = 0;
  const spawn = (x, z, y, speed, side, forwardX, forwardZ, rightX, rightZ) => {
    if (pool.length) {
      const p = pool[next++ % pool.length];
      const u = p.userData;
      const direction = Math.sign(speed) || 1;
      const outward = side * (0.42 + Math.random() * 0.28);
      u.life = 0.46 + Math.random() * 0.16;
      u.vy = 1.0 + Math.random() * 1.25 + Math.min(1.0, Math.abs(speed) * 0.025);
      u.vx = rightX * outward - forwardX * direction * (0.32 + Math.random() * 0.3);
      u.vz = rightZ * outward - forwardZ * direction * (0.32 + Math.random() * 0.3);
      u.size = 0.3 + Math.random() * 0.32;
      p.position.set(x, y + 0.07, z);
      p.scale.set(u.size, u.size * 1.25, 1);
      p.material.opacity = 0.62;
      p.visible = true;
    }

    const ripple = ripples[rippleNext++ % rippleCount];
    ripple.life = ripple.duration;
    ripple.heading = Math.atan2(forwardX, forwardZ);
    ripple.width = 1.45 + Math.random() * 0.48;
    ripple.length = 2.8 + Math.min(1.25, Math.abs(speed) * 0.07) + Math.random() * 0.45;
    // Centre the plane slightly ahead of the tyre so its far end trails behind it.
    ripple.x = x + forwardX * ripple.length * 0.46;
    ripple.z = z + forwardZ * ripple.length * 0.46;
    // Sit safely above the animated water surface to avoid depth/ z-fighting.
    ripple.y = y + 0.065;
  };

  return {
    update(dt, env, isWater, waterHeight) {
      cooldown -= dt;
      const player = env.player;
      const vehicle = env.vehicle;
      // player.v is m/s; the previous 1.0 m/s threshold suppressed wakes at
      // walking/crawling speeds (for example, 2 km/h). Keep wakes visible at slow 4L speed.
      const speed = Math.abs(player?.v || 0);
      if (player && env.gameMode === 'vehicle' && speed > 0.12 && cooldown <= 0) {
        const h = player.h || 0;
        const forwardX = Math.sin(h), forwardZ = Math.cos(h);
        const rightX = Math.cos(h), rightZ = -Math.sin(h);
        const halfWidth = (vehicle?.width || 1.8) * 0.38;
        const axle = (vehicle?.length || 4.4) * (vehicle?.wheelFactor || 0.32);
        const wheels = [
          { side: -1, end: -1 }, { side: 1, end: -1 },
          { side: -1, end: 1 }, { side: 1, end: 1 },
        ];
        let emitted = 0;
        for (const wheel of wheels) {
          const x = player.x + rightX * halfWidth * wheel.side + forwardX * axle * wheel.end;
          const z = player.z + rightZ * halfWidth * wheel.side + forwardZ * axle * wheel.end;
          if (!isWater(x, z)) continue;
          spawn(x, z, waterHeight(x, z), player.v, wheel.side, forwardX, forwardZ, rightX, rightZ);
          emitted++;
          if (emitted >= 2) break; // cap to two wheel sprays per pulse for mobile GPU/CPU headroom
        }
        if (emitted) cooldown = Math.max(0.14, 0.20 - Math.min(0.05, speed * 0.0015));
      }

      for (const p of pool) {
        const u = p.userData;
        if (u.life <= 0) continue;
        u.life -= dt;
        p.position.x += u.vx * dt;
        p.position.y += u.vy * dt;
        p.position.z += u.vz * dt;
        u.vy -= 4.0 * dt;
        const fade = clamp(u.life / 0.62);
        p.material.opacity = fade * 0.62;
        const grow = 1 + (1 - fade) * 0.9;
        p.scale.set(u.size * grow, u.size * grow * 1.25, 1);
        if (u.life <= 0) p.visible = false;
      }

      for (let i = 0; i < ripples.length; i++) {
        const ripple = ripples[i];
        if (ripple.life > 0) ripple.life = Math.max(0, ripple.life - dt);
        const fade = ripple.life / ripple.duration;
        const age = 1 - fade;
        // The wake stretches only along the direction of travel; it never blooms
        // outward into a large, uniform circle.
        const width = ripple.width * (0.84 + age * 0.16);
        const length = ripple.length * (0.72 + age * 0.34);
        dummy.position.set(ripple.x, ripple.y, ripple.z);
        dummy.rotation.set(-Math.PI / 2, ripple.heading, 0);
        dummy.scale.set(fade > 0 ? width : 0, fade > 0 ? length : 0, 1);
        dummy.updateMatrix();
        rippleMesh.setMatrixAt(i, dummy.matrix);
        // Instance colour dims the transparent texture over its lifetime.
        const alpha = fade * (0.72 + 0.18 * Math.sin(age * Math.PI));
        rippleMesh.setColorAt(i, rippleTint.setRGB(alpha * 0.91, alpha, alpha * 1.02));
      }
      rippleMesh.instanceMatrix.needsUpdate = true;
      if (rippleMesh.instanceColor) rippleMesh.instanceColor.needsUpdate = true;
    },
  };
}

export function buildRiverRidge({ group, baseHeightAt, heightAt, low, physics }) {
  const trailTexture = makeTrailTexture();
  const trail = new Mesh(buildRibbon(heightAt, baseHeightAt), new MeshStandardMaterial({
    color: 0xc3ad8a, map: trailTexture, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1,
  }));
  trail.receiveShadow = true;
  trail.castShadow = false;
  group.add(trail);

  const flowTexture = makeFlowTexture();
  const water = new Mesh(buildWaterGeometry(baseHeightAt), new MeshPhysicalMaterial({
    color: 0x8bc5cc,
    map: flowTexture,
    transparent: true,
    opacity: 0.50,
    roughness: 0.34,
    metalness: 0.01,
    clearcoat: 0.30,
    clearcoatRoughness: 0.32,
    side: DoubleSide,
    depthWrite: false,
  }));
  water.renderOrder = 2;
  water.castShadow = false;
  water.receiveShadow = true;
  group.add(water);

  addRiverRocks(group, heightAt, low);
  addRiverbankDetails(group, heightAt, low);
  addRidgeOutcrops(group, heightAt, low);
  addFordRockObstacles(group, baseHeightAt, physics);
  const splashes = createSplashPool(group, low);
  let flow = 0;
  return {
    update(dt, env) {
      // Texture coordinates run along the river's upstream-to-downstream axis.
      flow = (flow - dt * 0.085 + 1) % 1;
      flowTexture.offset.y = flow;
      splashes?.update(dt, env, riverRidgeWaterAt, (x, z) => riverRidgeWaterHeight(baseHeightAt, x, z));
    },
  };
}
