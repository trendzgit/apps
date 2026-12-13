import {
  BufferAttribute, BufferGeometry, CanvasTexture, CatmullRomCurve3, Color, ConeGeometry,
  CylinderGeometry, DodecahedronGeometry, DoubleSide, IcosahedronGeometry, InstancedMesh, Mesh,
  MeshBasicMaterial, MeshLambertMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Object3D, PlaneGeometry,
  RepeatWrapping, RingGeometry, SphereGeometry, Sprite, SpriteMaterial, Vector3,
} from 'three';
import { clamp, smoothstep, makeRng } from '../../util/math.js';
import { CANNON } from '../../engine/physics.js';

export const RIVER_RIDGE_ROUTE = {
  id: 'river-ridge',
  name: 'River & Ridge',
  tagline: 'Cross the long shallow ford, follow the rocky stream and climb the tree-lined ridge trail.',
  spawn: { x: -440, z: -350, h: Math.PI / 2, name: 'River & Ridge Trailhead' },
};

// River layout constants are exported so the map's terrain colour and surface code use the same values.
export const FORD_Z = -350;
// The longer channel gives the ford a more natural stream/pond environment around the route.
export const RIVER_Z_MIN = -508;
export const RIVER_Z_MAX = -192;
export const RIVER_HALF_WIDTH = 6.8;
export const TRAIL_POINTS = [
  // Straight, readable approach through the shallow ford.
  [-440, -350], [-416, -350], [-392, -349], [-368, -350], [-344, -350],
  [-320, -350], [-300, -347],
  // Narrow hillside road arranged as three clear traverses with two hairpin turns.
  // This produces a readable switchback instead of tight circular loops.
  [-300, -350], [-284, -350], [-264, -350], [-244, -350], [-224, -350], [-207, -350],
  [-195, -346], [-188, -338], [-190, -330], [-200, -324], [-214, -320],
  [-234, -320], [-254, -320], [-274, -320], [-290, -320],
  [-302, -325], [-310, -335], [-312, -347], [-309, -360], [-300, -372], [-286, -382], [-270, -388],
  [-250, -390], [-230, -390], [-210, -390], [-190, -390], [-178, -386],
  // Far-side switchbacks: the road drops down the east flank of the ridge in three hairpins.
  // The wider route remains clear of farmyards and keeps generous spacing between road sections.
  [-164, -390], [-150, -390], [-138, -388], [-130, -378], [-130, -368], [-146, -366], [-160, -364],
  [-168, -356], [-160, -346], [-140, -344], [-120, -342], [-112, -334], [-124, -322], [-144, -322],
  // Longer outer ridge traverse. It sweeps around the northern shoulder and back across
  // the rolling hillside instead of stacking more tight hairpins on the existing route.
  [-164, -318], [-188, -306], [-214, -286], [-232, -258], [-238, -224], [-226, -188],
  [-202, -160], [-168, -144], [-128, -138], [-88, -146], [-54, -168], [-32, -200], [-24, -236],
];

// Meandering centreline; the two sine waves make a broad bend and a smaller counter-bend.
const riverCenterX = (z) => -330
  + Math.sin((z - FORD_Z) * 0.018) * 17
  + Math.sin((z - FORD_Z) * 0.046) * 4.5;
export const riverRidgeCenterX = riverCenterX;
const fordDepthFactor = (z) => 0.42 + 0.58 * smoothstep(6, 21, Math.abs(z - FORD_Z));
const riverDistance = (x, z) => Math.abs(x - riverCenterX(z));
const riverCut = (x, z) => 0.78 * fordDepthFactor(z) * (1 - smoothstep(2.1, 13.2, riverDistance(x, z)));
// A visible 1.8% downstream grade. It is strongest in the channel and feathers
// smoothly into both banks so the river sits in the terrain instead of floating.
const riverGradeAt = (x, z) => {
  const bankFade = 1 - smoothstep(RIVER_HALF_WIDTH + 3, RIVER_HALF_WIDTH + 34, riverDistance(x, z));
  const endFade = smoothstep(RIVER_Z_MIN - 36, RIVER_Z_MIN + 4, z)
    * (1 - smoothstep(RIVER_Z_MAX - 4, RIVER_Z_MAX + 36, z));
  return -(z - FORD_Z) * 0.018 * bankFade * endFade;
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
  // A more defined ridge gives the switchbacks a real climb, rather than a nearly flat loop.
  // A broader, slightly lower dome keeps the climb scenic but less abrupt.
  const dx = (hillX + 215) / 210;
  const dz = (z + 350) / 185;
  const r2 = dx * dx + dz * dz;
  return 21 * Math.pow(Math.max(0, 1 - r2), 1.45);
};

const curve = new CatmullRomCurve3(TRAIL_POINTS.map(([x, z]) => new Vector3(x, 0, z)), false, 'centripetal');
const trailSamples = curve.getPoints(360);
function segmentDistance(x, z, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? clamp(((x - a.x) * dx + (z - a.z) * dz) / len2) : 0;
  return Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
}
// Every trail segment with its axis-aligned bounds, built once. A segment's bounds are never nearer to
// a point than the segment itself, so skipping any segment whose bounds are already farther than the
// best hit gives exactly the same answer as scanning them all, at a fraction of the cost.
const trailSegments = [];
for (let i = 1; i < trailSamples.length; i++) {
  const a = trailSamples[i - 1], b = trailSamples[i];
  trailSegments.push({
    a, b,
    minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x),
    minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z),
  });
}

// Bounds of the whole trail: a point this far from them is far from every segment.
const trailBounds = trailSegments.reduce(
  (b, s) => ({ minX: Math.min(b.minX, s.minX), maxX: Math.max(b.maxX, s.maxX), minZ: Math.min(b.minZ, s.minZ), maxZ: Math.max(b.maxZ, s.maxZ) }),
  { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity },
);

/**
 * Distance from (x, z) to the drivable trail centreline.
 * With a `cutoff`, the exact distance is returned when it is <= cutoff, and Infinity otherwise. Every caller
 * only compares against a threshold, so this gives the same answers while skipping almost all the work for
 * points far from the trail (most of the valley).
 */
export function riverRidgeTrailDistance(x, z, cutoff = Infinity) {
  const bx = Math.max(trailBounds.minX - x, 0, x - trailBounds.maxX);
  const bz = Math.max(trailBounds.minZ - z, 0, z - trailBounds.maxZ);
  if (Math.hypot(bx, bz) > cutoff) return Infinity;
  let best = Infinity;
  const limit2 = cutoff * cutoff;
  for (const s of trailSegments) {
    const ex = Math.max(s.minX - x, 0, x - s.maxX);
    const ez = Math.max(s.minZ - z, 0, z - s.maxZ);
    const lb2 = ex * ex + ez * ez;
    if (lb2 > limit2 || lb2 >= best * best) continue; // cannot be within the cutoff, or cannot beat the best
    best = Math.min(best, segmentDistance(x, z, s.a, s.b));
  }
  return best > cutoff ? Infinity : best;
}

/** True when (x, z) is outside the river channel and at least `margin` metres from the drivable trail. */
export function riverRidgeRouteClear(x, z, margin = 0) {
  return !riverRidgeWaterAt(x, z) && riverRidgeTrailDistance(x, z, margin) >= margin;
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
  if (riverRidgeTrailDistance(x, z, 4.4) < 4.4) return [135 / 255, 103 / 255, 72 / 255];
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
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Long, broken highlights run with the river current. Transparent gaps leave
  // the blue water body visible beneath this separate flow layer.
  for (let i = 0; i < 72; i++) {
    const x = (i * 71) % 256;
    const y = (i * 97) % 512;
    const length = 24 + (i % 7) * 13;
    const bend = ((i % 5) - 2) * 5;
    const alpha = 0.18 + (i % 4) * 0.075;
    ctx.strokeStyle = `rgba(226,250,250,${alpha})`;
    ctx.lineWidth = 1 + (i % 4) * 0.55;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + bend, y + length * 0.28, x - bend * 0.65, y + length * 0.68, x + bend * 0.35, y + length);
    ctx.stroke();
  }

  // Short foam streaks cluster at irregular intervals, suggesting shallow riffles.
  for (let i = 0; i < 28; i++) {
    const x = (i * 113 + 23) % 256;
    const y = (i * 67 + 31) % 512;
    ctx.strokeStyle = `rgba(244,255,255,${0.16 + (i % 3) * 0.07})`;
    ctx.lineWidth = 1.4 + (i % 2) * 0.8;
    ctx.beginPath();
    ctx.moveTo(x - 5, y);
    ctx.quadraticCurveTo(x + 2, y + 3, x + 8, y + 1);
    ctx.stroke();
  }

  const tex = new CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.repeat.set(1.4, 1);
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
  // A short, broken wake that trails behind one tyre. It is not a complete ring.
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 128, 256);

  const plume = ctx.createLinearGradient(0, 0, 0, 256);
  plume.addColorStop(0, 'rgba(214,248,249,0.36)');
  plume.addColorStop(0.22, 'rgba(192,235,239,0.24)');
  plume.addColorStop(0.68, 'rgba(172,221,228,0.10)');
  plume.addColorStop(1, 'rgba(170,218,224,0)');
  ctx.fillStyle = plume;
  ctx.beginPath();
  ctx.moveTo(59, 3);
  ctx.bezierCurveTo(48, 55, 28, 142, 13, 252);
  ctx.lineTo(112, 252);
  ctx.bezierCurveTo(99, 146, 79, 54, 69, 3);
  ctx.closePath();
  ctx.fill();

  // Broken side wavelets, staggered so adjacent tyres don't create matching rings.
  for (let i = 0; i < 7; i++) {
    const y = 24 + i * 31;
    const spread = 10 + i * 5.4;
    const alpha = 0.48 - i * 0.045;
    ctx.lineWidth = i < 2 ? 2.8 : 1.8;
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(241,255,255,${alpha})`;
    ctx.beginPath();
    ctx.moveTo(64 - spread, y + 4);
    ctx.quadraticCurveTo(64 - spread * 0.22, y - 4 + (i % 2) * 5, 64 + spread, y + 2);
    ctx.stroke();
    ctx.strokeStyle = `rgba(190,236,239,${alpha * 0.72})`;
    ctx.beginPath();
    ctx.moveTo(64 - spread * 1.45, y + 12);
    ctx.lineTo(64 - spread * 0.62, y + 10);
    ctx.moveTo(64 + spread * 0.55, y + 13);
    ctx.lineTo(64 + spread * 1.5, y + 9);
    ctx.stroke();
  }

  for (let i = 0; i < 10; i++) {
    const x = 24 + ((i * 19) % 80);
    const y = 70 + ((i * 23) % 150);
    ctx.strokeStyle = `rgba(230,250,251,${0.20 + (i % 3) * 0.045})`;
    ctx.lineWidth = 1.2 + (i % 2) * 0.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + (i % 2 ? 5 : -5), y + 15, x + (i % 3 - 1) * 3, y + 34);
    ctx.stroke();
  }

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = 'srgb';
  return texture;
}

function buildRibbon(heightAt, baseHeightAt, halfWidth = 2.35, dryLift = 0.075) {
  const segments = 220;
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
      // Both shoulder and driving surface dip below the water at the ford.
      positions[k + 1] = riverRidgeWaterAt(x, z)
        ? riverRidgeWaterHeight(baseHeightAt, x, z) - 0.055
        : heightAt(x, z) + dryLift;
      positions[k + 2] = z;
      const uv = (i * 2 + side) * 2;
      uvs[uv] = side;
      uvs[uv + 1] = t * 24;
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
  const segments = 180;
  const across = 10;
  const row = across + 1;
  const positions = new Float32Array((segments + 1) * row * 3);
  const baseY = new Float32Array((segments + 1) * row);
  const uvs = new Float32Array((segments + 1) * row * 2);
  const indices = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const z = RIVER_Z_MIN + (RIVER_Z_MAX - RIVER_Z_MIN) * t;
    const cx = riverCenterX(z);
    for (let j = 0; j <= across; j++) {
      const u = j / across;
      const x = cx + (u * 2 - 1) * (RIVER_HALF_WIDTH + 0.35);
      const y = riverRidgeWaterHeight(baseHeightAt, x, z) + 0.025;
      const index = i * row + j;
      const k = index * 3;
      positions[k] = x;
      positions[k + 1] = y;
      positions[k + 2] = z;
      baseY[index] = y;
      const uv = index * 2;
      uvs[uv] = u;
      uvs[uv + 1] = t * 18;
      if (i < segments && j < across) {
        const a = index;
        const b = a + 1;
        const c = a + row;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.userData.baseY = baseY;
  geo.userData.flowSegments = segments;
  geo.userData.flowAcross = across;
  geo.computeVertexNormals();
  return geo;
}

function animateWaterSurface(geometry, flow) {
  const position = geometry.attributes.position;
  const baseY = geometry.userData.baseY;
  const segments = geometry.userData.flowSegments;
  const across = geometry.userData.flowAcross;
  const row = across + 1;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    for (let j = 0; j <= across; j++) {
      const u = j / across;
      const index = i * row + j;
      const waveA = Math.sin(t * 48 - flow * 8 + u * 4.2) * 0.018;
      const waveB = Math.sin(t * 83 - flow * 12 - u * 6.5) * 0.008;
      position.setY(index, baseY[index] + waveA + waveB);
    }
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
}

function addRiverRocks(group, heightAt, low, physics) {
  const rng = makeRng(934);
  const bedHeightAt = physics?.surfaceHeight
    ? (x, z) => physics.surfaceHeight(x, z)
    : heightAt;
  const count = low ? 40 : 80;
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
    if (riverRidgeTrailDistance(x, z, 4) < 4) continue;
    const bedY = bedHeightAt(x, z);
    dummy.position.set(x, bedY + s * (inStream ? 0.1 : 0.27), z);
    dummy.rotation.set(rng() * 0.4, rng() * 6.28, rng() * 0.4);
    dummy.scale.set(s * 1.15, s * (inStream ? 0.45 : 0.7), s);
    dummy.updateMatrix();
    mesh.setMatrixAt(used, dummy.matrix);
    const tint = [0x6f7777, 0x879295, 0x9a9b91, 0x777e80][(rng() * 4) | 0];
    mesh.setColorAt(used, new Color(tint));
    // Stream rocks are rounded 3D bodies, not top-down car blockers. The sphere
    // sits partly into the riverbed and rises far enough for an individual tyre
    // ray to meet its curved face and climb over it. Bank rocks stay decorative.
    if (inStream) {
      const radius = s * 0.45;
      const body = new CANNON.Body({ mass: 0, shape: new CANNON.Sphere(radius) });
      body.position.set(x, bedY + s * 0.1, z);
      body.type = CANNON.Body.STATIC;
      body.updateMassProperties();
      physics?.addMapBody?.(body);
    }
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

/**
 * Solid boulders along the hillside road. Each sits at least 5.6 m from every part of the road, so a car
 * on the road (2.35 m half width, 3.05 m with the shoulder) can never touch one; they only stop a car that
 * leaves the road on the slope.
 */
function addTrailBoulders(group, heightAt, colliders, low) {
  const rng = makeRng(4417);
  const count = low ? 14 : 26;
  const mesh = new InstancedMesh(
    new DodecahedronGeometry(1, 0),
    new MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0.01 }),
    count,
  );
  const palette = [0x7b7f78, 0x8d9087, 0x6c716f, 0x9b9a8e];
  const dummy = new Object3D();
  let used = 0;
  for (let tries = 0; used < count && tries < count * 60; tries++) {
    const t = rng();
    const p = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();
    const side = rng() < 0.5 ? -1 : 1;
    const offset = 5.6 + rng() * 2.6;
    const x = p.x + tangent.z * offset * side;
    const z = p.z - tangent.x * offset * side;
    if (riverRidgeTrailDistance(x, z, 5.6) < 5.6) continue;
    if (riverRidgeWaterAt(x, z) || riverRidgeRiverDistance(x, z) < RIVER_HALF_WIDTH + 4) continue;
    const s = 0.5 + rng() * 0.55;
    dummy.position.set(x, heightAt(x, z) + s * 0.3, z);
    dummy.rotation.set(rng() * 0.3, rng() * Math.PI * 2, rng() * 0.3);
    dummy.scale.set(s * (1.1 + rng() * 0.4), s * 0.7, s * (0.95 + rng() * 0.2));
    dummy.updateMatrix();
    mesh.setMatrixAt(used, dummy.matrix);
    mesh.setColorAt(used, new Color(palette[(rng() * palette.length) | 0]));
    colliders?.addCircle(x, z, s * 0.95);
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
    if (riverRidgeTrailDistance(x, z, 8.2) < 8.2) continue;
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
    if (riverRidgeWaterAt(x, z) || riverRidgeTrailDistance(x, z, 3.7) < 3.7) continue;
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
    if (riverRidgeTrailDistance(x, z, 5.8) < 5.8) continue;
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

function addTrailCanopy(group, heightAt, low, cameraObstacles) {
  // A short tree tunnel on the ridge: trunks stay outside the shoulder while crowns
  // overlap above the drivable corridor. Instancing keeps the draw-call cost constant.
  const pairs = low ? 6 : 13;
  const capacity = pairs * 2;
  const rng = makeRng(9057);
  const trunk = new InstancedMesh(
    new CylinderGeometry(0.32, 0.46, 6.6, 7),
    new MeshStandardMaterial({ color: 0x72513a, roughness: 1 }),
    capacity,
  );
  const crown = new InstancedMesh(
    new IcosahedronGeometry(4.5, 1),
    new MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 }),
    capacity,
  );
  const crown2 = new InstancedMesh(
    new IcosahedronGeometry(2.8, 1),
    new MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 }),
    capacity,
  );
  const dummy = new Object3D();
  const greens = [0x315b34, 0x416d3d, 0x527b43, 0x385f38, 0x617d48];
  let used = 0;

  for (let i = 0; i < pairs; i++) {
    const t = 0.315 + (pairs <= 1 ? 0 : i / (pairs - 1)) * 0.15;
    const p = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();
    for (const side of [-1, 1]) {
      const offset = 6.8 + rng() * 0.65;
      const stagger = (rng() - 0.5) * 1.4;
      const x = p.x + tangent.z * offset * side + tangent.x * stagger;
      const z = p.z - tangent.x * offset * side + tangent.z * stagger;
      if (riverRidgeTrailDistance(x, z, 5.8) < 5.8 || riverRidgeWaterAt(x, z)) continue;

      const groundY = heightAt(x, z);
      const scale = 0.9 + rng() * 0.2;
      dummy.position.set(x, groundY + 3.3 * scale, z);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();
      trunk.setMatrixAt(used, dummy.matrix);

      const tint = new Color(greens[(rng() * greens.length) | 0]);
      crown.setColorAt(used, tint);
      crown2.setColorAt(used, tint.clone().multiplyScalar(0.88));
      dummy.position.set(x, groundY + 7.5 * scale, z);
      dummy.rotation.set((rng() - 0.5) * 0.12, rng() * Math.PI * 2, (rng() - 0.5) * 0.12);
      dummy.scale.set(1.18 * scale, 0.82 * scale, 1.08 * scale);
      dummy.updateMatrix();
      crown.setMatrixAt(used, dummy.matrix);

      // A second, smaller foliage cluster fills gaps and creates broken/dappled shade.
      const inwardX = x - tangent.z * side * 1.6;
      const inwardZ = z + tangent.x * side * 1.6;
      dummy.position.set(inwardX, groundY + 8.2 * scale, inwardZ);
      dummy.rotation.set((rng() - 0.5) * 0.18, rng() * Math.PI * 2, (rng() - 0.5) * 0.18);
      dummy.scale.set(1.2 * scale, 0.95 * scale, 1.1 * scale);
      dummy.updateMatrix();
      crown2.setMatrixAt(used, dummy.matrix);

      // Camera-only blockers keep the shoulder camera outside the new instanced trunks
      // without adding these visual trees to the vehicle collision/test scatter grid.
      cameraObstacles.push({ x, z, r: 0.58 });
      used++;
    }
  }

  for (const mesh of [trunk, crown, crown2]) {
    mesh.count = used;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = !low;
    mesh.receiveShadow = !low;
    group.add(mesh);
  }
}

function makeFishTailGeometry() {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([
    0, 0, 0,
    -0.23, 0, -0.32,
    0.23, 0, -0.32,
  ]), 3));
  geometry.setIndex([0, 1, 2]);
  geometry.computeVertexNormals();
  return geometry;
}

function addRiverFish(group, waterHeightAt, centerXAt, low) {
  const midZ = (RIVER_Z_MIN + RIVER_Z_MAX) * 0.5;
  const halfLength = (RIVER_Z_MAX - RIVER_Z_MIN) * 0.42;
  const bodyGeometry = new SphereGeometry(1, 12, 8);
  const tailGeometry = makeFishTailGeometry();
  const patchGeometry = new SphereGeometry(1, 9, 6);
  const tailShape = (material, count) => {
    const mesh = new InstancedMesh(tailGeometry, material, count);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    group.add(mesh);
    return mesh;
  };
  const bodyShape = (material, count) => {
    const mesh = new InstancedMesh(bodyGeometry, material, count);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    group.add(mesh);
    return mesh;
  };
  const fishSpecs = [
    { name: 'koi', count: low ? 3 : 6, body: 0xf1e6d0, tail: 0xe8d3b4, size: 1, depth: 0.24, speed: 0.00165 },
    { name: 'silver', count: low ? 2 : 3, body: 0x9eafb0, tail: 0x82999d, size: 0.76, depth: 0.34, speed: 0.00225 },
    { name: 'bluegill', count: low ? 2 : 3, body: 0x66848a, tail: 0xc18b4c, size: 0.7, depth: 0.2, speed: 0.00265 },
  ];
  const schools = [];

  const makeLoop = (lane) => {
    const points = [];
    for (let i = 0; i < 12; i++) {
      const angle = i / 12 * Math.PI * 2;
      const z = midZ + Math.cos(angle) * halfLength;
      const offset = lane + Math.sin(angle) * 1.45;
      points.push(new Vector3(centerXAt(z) + offset, 0, z));
    }
    return new CatmullRomCurve3(points, true, 'centripetal');
  };

  for (let s = 0; s < fishSpecs.length; s++) {
    const spec = fishSpecs[s];
    const body = bodyShape(new MeshStandardMaterial({
      color: spec.body, roughness: 0.62, metalness: 0.02,
      transparent: true, opacity: 0.9, depthWrite: false,
    }), spec.count);
    const tail = tailShape(new MeshStandardMaterial({
      color: spec.tail, roughness: 0.72,
      transparent: true, opacity: 0.88, depthWrite: false, side: DoubleSide,
    }), spec.count);
    const fish = [];
    for (let i = 0; i < spec.count; i++) {
      const lane = ((i + s) % 3 - 1) * 1.45;
      fish.push({
        path: makeLoop(lane),
        phase: (i / Math.max(1, spec.count) + s * 0.19) % 1,
        depth: spec.depth + (i % 3) * 0.045,
        speed: spec.speed * (0.86 + (i % 4) * 0.1),
        size: spec.size * (0.9 + (i % 3) * 0.1),
        index: i,
      });
    }
    const school = { spec, fish, body, tail, orange: null, black: null };

    if (spec.name === 'koi') {
      school.orange = new InstancedMesh(patchGeometry, new MeshStandardMaterial({
        color: 0xe97832, roughness: 0.68, transparent: true, opacity: 0.94, depthWrite: false,
      }), spec.count);
      school.black = new InstancedMesh(patchGeometry, new MeshStandardMaterial({
        color: 0x303330, roughness: 0.75, transparent: true, opacity: 0.92, depthWrite: false,
      }), spec.count);
      for (const mesh of [school.orange, school.black]) {
        mesh.frustumCulled = false;
        mesh.renderOrder = 1;
        group.add(mesh);
      }
    }
    schools.push(school);
  }

  const rippleCount = low ? 3 : 5;
  const ripples = new InstancedMesh(
    new RingGeometry(0.16, 0.23, 16),
    new MeshBasicMaterial({ color: 0xd7f1e9, transparent: true, opacity: 0.24, depthWrite: false, side: DoubleSide }),
    rippleCount,
  );
  ripples.renderOrder = 4;
  ripples.frustumCulled = false;
  group.add(ripples);

  const bodyDummy = new Object3D();
  const tailDummy = new Object3D();
  const patchDummy = new Object3D();
  const rippleDummy = new Object3D();
  let clock = 0;
  return {
    update(dt) {
      clock += dt;
      const activeFish = [];
      for (const school of schools) {
        const { spec, fish, body, tail } = school;
        for (let i = 0; i < fish.length; i++) {
          const f = fish[i];
          const u = (f.phase + clock * f.speed) % 1;
          const p = f.path.getPointAt(u);
          const tangent = f.path.getTangentAt(u).normalize();
          const yaw = Math.atan2(tangent.x, tangent.z);
          const bob = Math.sin(clock * 2.8 + f.phase * Math.PI * 2) * 0.018;
          const y = waterHeightAt(p.x, p.z) - f.depth + bob;
          const bodyLength = 0.48 * f.size;

          bodyDummy.position.set(p.x, y, p.z);
          bodyDummy.rotation.set(0, yaw, 0);
          bodyDummy.scale.set(0.22 * f.size, 0.15 * f.size, bodyLength);
          bodyDummy.updateMatrix();
          body.setMatrixAt(i, bodyDummy.matrix);

          const wag = Math.sin(clock * 10.5 + f.phase * Math.PI * 2) * 0.34;
          tailDummy.position.set(p.x - tangent.x * bodyLength * 0.82, y, p.z - tangent.z * bodyLength * 0.82);
          tailDummy.rotation.set(0, yaw + wag, 0);
          tailDummy.scale.set(f.size, f.size, f.size);
          tailDummy.updateMatrix();
          tail.setMatrixAt(i, tailDummy.matrix);

          if (spec.name === 'koi') {
            patchDummy.position.set(p.x + tangent.x * 0.12, y + 0.105 * f.size, p.z + tangent.z * 0.12);
            patchDummy.rotation.set(0, yaw, 0);
            patchDummy.scale.set(0.12 * f.size, 0.052 * f.size, 0.17 * f.size);
            patchDummy.updateMatrix();
            school.orange.setMatrixAt(i, patchDummy.matrix);
            if (i % 2 === 0) {
              patchDummy.position.set(p.x - tangent.x * 0.14, y + 0.107 * f.size, p.z - tangent.z * 0.14);
              patchDummy.scale.set(0.075 * f.size, 0.04 * f.size, 0.11 * f.size);
              patchDummy.updateMatrix();
              school.black.setMatrixAt(i, patchDummy.matrix);
            } else {
              patchDummy.position.set(p.x, y - 10, p.z);
              patchDummy.scale.set(0.001, 0.001, 0.001);
              patchDummy.updateMatrix();
              school.black.setMatrixAt(i, patchDummy.matrix);
            }
          }
          if ((i + school.spec.name.length) % 2 === 0) activeFish.push({ p, f, phase: f.phase });
        }
        body.instanceMatrix.needsUpdate = true;
        tail.instanceMatrix.needsUpdate = true;
        if (school.orange) {
          school.orange.instanceMatrix.needsUpdate = true;
          school.black.instanceMatrix.needsUpdate = true;
        }
      }

      for (let i = 0; i < rippleCount; i++) {
        const source = activeFish[i % Math.max(1, activeFish.length)];
        if (!source) continue;
        const surfaceY = waterHeightAt(source.p.x, source.p.z) + 0.035;
        const pulse = 0.75 + 0.3 * Math.sin(clock * 2.1 + source.phase * 7);
        rippleDummy.position.set(source.p.x, surfaceY, source.p.z);
        rippleDummy.rotation.set(-Math.PI / 2, 0, 0);
        rippleDummy.scale.set(pulse, pulse, pulse);
        rippleDummy.updateMatrix();
        ripples.setMatrixAt(i, rippleDummy.matrix);
      }
      ripples.instanceMatrix.needsUpdate = true;
    },
  };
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

export function createSplashPool(group, low = false) {
  const texture = makeSplashTexture();
  const pool = [];
  // Keep a tiny splash pool on low-quality phones; only reduce particle count.
  const splashCount = low ? 6 : 20;
  for (let i = 0; i < splashCount; i++) {
    const sprite = new Sprite(new SpriteMaterial({ map: texture, transparent: true, depthWrite: false, opacity: 0, color: 0xe1f8fb }));
    sprite.visible = false;
    sprite.renderOrder = 5;
    sprite.userData = { life: 0, vy: 0, vx: 0, vz: 0, size: 0 };
    group.add(sprite);
    pool.push(sprite);
  }

  // Wheel wakes use one instanced draw call. The broken texture is elongated
  // behind the tyre, which looks like displaced shallow water rather than rings.
  const wakeTexture = makeWheelWakeTexture();
  // Keep a small wake batch active in low-quality mode; the splash pool is also reduced, not removed.
  const rippleCount = low ? 4 : 8;
  const rippleMesh = new InstancedMesh(
    new PlaneGeometry(1, 1),
    new MeshBasicMaterial({
      map: wakeTexture,
      color: 0xd7f1ee,
      transparent: true,
      opacity: 0.88,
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
  rippleMesh.renderOrder = 4;
  rippleMesh.castShadow = false;
  rippleMesh.receiveShadow = false;
  const dummy = new Object3D();
  dummy.rotation.order = 'YXZ';
  const rippleTint = new Color();
  const ripples = Array.from({ length: rippleCount }, () => ({
    life: 0, duration: 0.82, width: 1.5, length: 3.2,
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
  let wasWet = false;
  // power > 1 is used for the ford-entry burst: taller, wider, longer-lived spray.
  const spawn = (x, z, y, speed, side, forwardX, forwardZ, rightX, rightZ, power = 1) => {
    if (pool.length) {
      const p = pool[next++ % pool.length];
      const u = p.userData;
      const direction = Math.sign(speed) || 1;
      const outward = side * (0.7 + Math.random() * 0.5) * power;
      u.maxLife = (0.7 + Math.random() * 0.2) * Math.sqrt(power);
      u.life = u.maxLife;
      u.vy = (1.6 + Math.random() * 1.6 + Math.min(1.4, Math.abs(speed) * 0.035)) * power;
      u.vx = rightX * outward - forwardX * direction * (0.55 + Math.random() * 0.5);
      u.vz = rightZ * outward - forwardZ * direction * (0.55 + Math.random() * 0.5);
      u.size = (0.5 + Math.random() * 0.5) * (0.85 + 0.15 * power);
      // Keep spray above both the water body and the animated flow overlay.
      p.position.set(x, y + 0.17, z);
      p.scale.set(u.size, u.size * 1.25, 1);
      p.material.opacity = 0.62;
      p.visible = true;
    }

    const ripple = ripples[rippleNext++ % rippleCount];
    ripple.life = ripple.duration;
    ripple.heading = Math.atan2(forwardX, forwardZ);
    ripple.width = 1.25 + Math.random() * 0.5;
    ripple.length = 2.6 + Math.min(1.3, Math.abs(speed) * 0.075) + Math.random() * 0.55;
    // Centre the plane slightly ahead of the tyre so its far end trails behind it.
    ripple.x = x + forwardX * ripple.length * 0.46;
    ripple.z = z + forwardZ * ripple.length * 0.46;
    // Sit safely above the animated water surface to avoid depth/ z-fighting.
    ripple.y = y + 0.145;
  };

  return {
    update(dt, env, isWater, waterHeight) {
      cooldown -= dt;
      const player = env.player;
      const vehicle = env.vehicle;
      // player.v is m/s. A low threshold keeps splashes and wakes visible during slow 4L crawling.
      const speed = Math.abs(player?.v || 0);
      // Driving into the water throws a burst from the front of the car, not just a trickle from the wheels.
      const wet = !!(player && env.gameMode === 'vehicle' && isWater(player.x, player.z));
      if (wet && !wasWet && speed > 1.5) {
        const h = player.h || 0;
        const forwardX = Math.sin(h), forwardZ = Math.cos(h);
        const rightX = Math.cos(h), rightZ = -Math.sin(h);
        const reach = (vehicle?.length || 4.4) * 0.45;
        for (let k = 0; k < 6; k++) {
          const side = k % 2 ? 1 : -1;
          const along = reach * (0.4 + (k >> 1) * 0.3);
          const x = player.x + forwardX * along + rightX * side * 0.9;
          const z = player.z + forwardZ * along + rightZ * side * 0.9;
          spawn(x, z, waterHeight(x, z), player.v, side, forwardX, forwardZ, rightX, rightZ, 1.8);
        }
        cooldown = 0.2;
      }
      wasWet = wet;
      if (player && env.gameMode === 'vehicle' && speed > 0.07 && cooldown <= 0) {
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
        if (emitted) cooldown = Math.max(0.12, 0.18 - Math.min(0.045, speed * 0.0015));
      }

      for (const p of pool) {
        const u = p.userData;
        if (u.life <= 0) continue;
        u.life -= dt;
        p.position.x += u.vx * dt;
        p.position.y += u.vy * dt;
        p.position.z += u.vz * dt;
        u.vy -= 4.0 * dt;
        const fade = clamp(u.life / u.maxLife);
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

export function buildRiverRidge({ group, baseHeightAt, heightAt, low, physics, colliders }) {
  const trailTexture = makeTrailTexture();
  // The car drives on the physics heightfield, so the dry road ribbons are drawn from that same surface.
  // They used the analytic height before, which left the tyres about 8.5 cm inside the trail. The lift
  // above the surface is now small (3 cm) and only exists to avoid z-fighting.
  const drivenHeightAt = physics?.surfaceHeight ? (x, z) => physics.surfaceHeight(x, z) : heightAt;

  // A compact gravel shoulder makes the narrow hillside road read clearly against the slope.
  const shoulder = new Mesh(buildRibbon(drivenHeightAt, baseHeightAt, 3.05, 0.02), new MeshStandardMaterial({
    color: 0x81745f, map: trailTexture, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1,
  }));
  shoulder.receiveShadow = true;
  shoulder.castShadow = false;
  group.add(shoulder);

  const trail = new Mesh(buildRibbon(drivenHeightAt, baseHeightAt, 2.35, 0.03), new MeshStandardMaterial({
    color: 0xb99a70, map: trailTexture, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2,
  }));
  trail.receiveShadow = true;
  trail.castShadow = false;
  group.add(trail);

  const waterGeometry = buildWaterGeometry(baseHeightAt);
  // The water body has its own visible blue material. The animated flow texture is
  // a separate transparent overlay; a transparent texture must never be the water base.
  const water = new Mesh(waterGeometry, new MeshPhysicalMaterial({
    color: 0x64afbd,
    transparent: true,
    opacity: 0.76,
    roughness: 0.24,
    metalness: 0.015,
    clearcoat: 0.48,
    clearcoatRoughness: 0.2,
    side: DoubleSide,
    depthWrite: false,
  }));
  water.renderOrder = 2;
  water.castShadow = false;
  water.receiveShadow = false;
  group.add(water);

  const flowTexture = makeFlowTexture();
  const flowOverlay = new Mesh(waterGeometry, new MeshBasicMaterial({
    map: flowTexture,
    color: 0xe3fbff,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    side: DoubleSide,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  }));
  flowOverlay.position.y = 0.045;
  flowOverlay.renderOrder = 3;
  flowOverlay.frustumCulled = false;
  group.add(flowOverlay);

  addRiverRocks(group, heightAt, low, physics);
  addTrailBoulders(group, heightAt, colliders, low);
  addRiverbankDetails(group, heightAt, low);
  addRidgeOutcrops(group, heightAt, low);
  addFordRockObstacles(group, baseHeightAt, physics);

  // The additional canopy trees are camera occluders only; leaving the vehicle collider
  // grid untouched preserves the established route-clearance and driving behaviour.
  const cameraObstacles = group.userData.cameraObstacles || (group.userData.cameraObstacles = []);
  addTrailCanopy(group, heightAt, low, cameraObstacles);
  const fish = addRiverFish(group, (x, z) => riverRidgeWaterHeight(baseHeightAt, x, z), riverCenterX, low);
  const splashes = createSplashPool(group, low);
  let flow = 0;
  return {
    update(dt, env) {
      // UV scroll and subtle vertex movement follow the same downstream direction.
      flow = (flow - dt * 0.18 + 1) % 1;
      flowTexture.offset.y = flow;
      animateWaterSurface(waterGeometry, flow);
      fish.update(dt, env);
      splashes?.update(dt, env, riverRidgeWaterAt, (x, z) => riverRidgeWaterHeight(baseHeightAt, x, z));
    },
  };
}
