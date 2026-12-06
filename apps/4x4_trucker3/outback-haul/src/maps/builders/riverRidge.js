import {
  BufferAttribute, BufferGeometry, CanvasTexture, CatmullRomCurve3, DodecahedronGeometry,
  DoubleSide, InstancedMesh, Mesh, MeshPhysicalMaterial, MeshStandardMaterial,
  Object3D, RepeatWrapping, Sprite, SpriteMaterial, Vector3,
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
  [-440, -350], [-415, -350], [-390, -348], [-365, -350], [-344, -350],
  [-319, -350], [-292, -350], [-270, -340], [-252, -322],
  [-232, -308], [-214, -310], [-198, -326], [-187, -347],
  [-179, -368], [-190, -386], [-211, -397],
];

const riverCenterX = (z) => -330 + Math.sin((z - FORD_Z) * 0.025) * 3.5;
const fordDepthFactor = (z) => 0.42 + 0.58 * smoothstep(6, 21, Math.abs(z - FORD_Z));
const riverDistance = (x, z) => Math.abs(x - riverCenterX(z));
const riverCut = (x, z) => 0.78 * fordDepthFactor(z) * (1 - smoothstep(2.1, 13.2, riverDistance(x, z)));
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
const trailSamples = curve.getPoints(72);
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
export function riverRidgeHeight(baseHeightAt, x, z) {
  return baseHeightAt(x, z) + ridgeLift(x, z) - riverCut(x, z);
}
export function riverRidgeWaterHeight(baseHeightAt, x, z) {
  const cx = riverCenterX(z);
  return baseHeightAt(x, z) + ridgeLift(cx, z) - 0.40 * fordDepthFactor(z);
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
  for (let i = 0; i < 34; i++) {
    const y = (i * 47) % 256;
    ctx.strokeStyle = `rgba(221,250,250,${0.12 + (i % 4) * 0.055})`;
    ctx.lineWidth = 1 + (i % 3) * 0.45;
    ctx.beginPath();
    ctx.moveTo((i * 29) % 256, y);
    ctx.bezierCurveTo((i * 29 + 24) % 256, y - 5, (i * 29 + 52) % 256, y + 6, (i * 29 + 88) % 256, y + 1);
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

function buildRibbon(heightAt, baseHeightAt) {
  const segments = 150;
  const halfWidth = 3.2;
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

function addRiverRocks(group, heightAt) {
  const rng = makeRng(934);
  const count = 42;
  const mesh = new InstancedMesh(
    new DodecahedronGeometry(1, 0),
    new MeshStandardMaterial({ color: 0x879295, roughness: 0.95, metalness: 0.02 }),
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
    mesh.setMatrixAt(used++, dummy.matrix);
  }
  mesh.count = used;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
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

function createSplashPool(group) {
  const texture = makeSplashTexture();
  const pool = [];
  for (let i = 0; i < 10; i++) {
    const sprite = new Sprite(new SpriteMaterial({ map: texture, transparent: true, depthWrite: false, opacity: 0, color: 0xe1f8fb }));
    sprite.visible = false;
    sprite.userData = { life: 0, vy: 0, vx: 0, vz: 0, size: 0 };
    group.add(sprite);
    pool.push(sprite);
  }
  let next = 0;
  let cooldown = 0;
  const spawn = (x, z, y, speed) => {
    const p = pool[next++ % pool.length];
    const u = p.userData;
    u.life = 0.42 + Math.random() * 0.16;
    u.vy = 1.1 + Math.random() * 1.35 + Math.min(1.2, Math.abs(speed) * 0.035);
    u.vx = (Math.random() - 0.5) * 1.6;
    u.vz = (Math.random() - 0.5) * 1.6;
    u.size = 0.45 + Math.random() * 0.45;
    p.position.set(x, y + 0.08, z);
    p.scale.set(u.size, u.size * 1.15, 1);
    p.material.opacity = 0.58;
    p.visible = true;
  };
  return {
    update(dt, env, isWater, waterHeight) {
      cooldown -= dt;
      const player = env.player;
      const vehicle = env.vehicle;
      if (player && env.gameMode === 'vehicle' && Math.abs(player.v || 0) > 1.4 && cooldown <= 0) {
        const h = player.h || 0;
        const forwardX = Math.sin(h), forwardZ = Math.cos(h);
        const rightX = Math.cos(h), rightZ = -Math.sin(h);
        const halfWidth = (vehicle?.width || 1.8) * 0.34;
        const rearFront = (vehicle?.length || 4.4) * (vehicle?.wheelFactor || 0.32);
        const wheel = [
          [-1, -1], [1, -1], [-1, 1], [1, 1],
        ];
        let emitted = false;
        for (const [side, end] of wheel) {
          const x = player.x + rightX * halfWidth * side + forwardX * rearFront * end;
          const z = player.z + rightZ * halfWidth * side + forwardZ * rearFront * end;
          if (!isWater(x, z)) continue;
          spawn(x, z, waterHeight(x, z), player.v);
          emitted = true;
          break;
        }
        if (emitted) cooldown = Math.max(0.045, 0.115 - Math.min(0.05, Math.abs(player.v) * 0.0015));
      }
      for (const p of pool) {
        const u = p.userData;
        if (u.life <= 0) continue;
        u.life -= dt;
        p.position.x += u.vx * dt;
        p.position.y += u.vy * dt;
        p.position.z += u.vz * dt;
        u.vy -= 4.2 * dt;
        const fade = clamp(u.life / 0.58);
        p.material.opacity = fade * 0.58;
        const grow = 1 + (1 - fade) * 0.8;
        p.scale.set(u.size * grow, u.size * grow * 1.15, 1);
        if (u.life <= 0) p.visible = false;
      }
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

  addRiverRocks(group, heightAt);
  addFordRockObstacles(group, baseHeightAt, physics);
  const splashes = low ? null : createSplashPool(group);
  let flow = 0;
  return {
    update(dt, env) {
      flow = (flow + dt * 0.035) % 1;
      flowTexture.offset.y = flow;
      splashes?.update(dt, env, riverRidgeWaterAt, (x, z) => riverRidgeWaterHeight(baseHeightAt, x, z));
    },
  };
}
