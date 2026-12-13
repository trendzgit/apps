import { InstancedMesh, MeshLambertMaterial, MeshBasicMaterial, Object3D, Color } from 'three';
import { lerp } from '../util/math.js';
import { GeoBuilder } from '../util/geoBuilder.js';

// Vertex colours multiply with the per-car paint colour, so "paint" parts are white and the rest are dark.
const PAINT = [1, 1, 1], TYRE = [0.07, 0.07, 0.08], GLASS = [0.1, 0.14, 0.18];
const HEADLIGHT = [1, 0.95, 0.78], TAILLIGHT = [1, 0.12, 0.08];

function wheels(b, L, W, r, zFrac) {
  const alloy = [0.72, 0.75, 0.78];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (W / 2 - 0.1), z = sz * L * zFrac;
    b.box(0.28, r * 2, r * 2, x, r, z, TYRE);
    b.box(0.035, r * 1.05, r * 1.05, sx * (W / 2 + 0.045), r, z, alloy);
  }
}
function lamps(l, L, W, y, tailY = y) {
  for (const s of [-1, 1]) {
    l.box(0.34, 0.13, 0.07, s * (W / 2 - 0.32), y, L / 2 + 0.01, HEADLIGHT);
    l.box(0.36, 0.12, 0.07, s * (W / 2 - 0.3), tailY, -L / 2 - 0.01, TAILLIGHT);
    l.box(0.1, 0.12, 0.06, s * (W / 2 - 0.13), y - 0.13, L / 2 + 0.015, [1, 0.55, 0.1]);
  }
}
function mirrors(b, W, y, z) {
  for (const s of [-1, 1]) {
    b.box(0.1, 0.07, 0.22, s * (W / 2 + 0.07), y, z, [0.06, 0.08, 0.09]);
    b.box(0.06, 0.08, 0.12, s * (W / 2 + 0.12), y + 0.03, z, GLASS);
  }
}

function car(L, W, cabinLen, cabinShift) {
  const body = new GeoBuilder(), lights = new GeoBuilder();
  const cabinZ = L * cabinShift;
  const cabinL = L * cabinLen;
  wheels(body, L, W, 0.31, 0.32);
  body.box(W, 0.58, L, 0, 0.58, 0, PAINT);
  body.box(W * 0.9, 0.44, cabinL, 0, 1.02, cabinZ, PAINT);
  body.box(W * 0.84, 0.08, cabinL * 0.94, 0, 1.28, cabinZ, PAINT);
  // Windscreen, rear screen and two separate side windows per side.
  body.box(W * 0.76, 0.29, 0.045, 0, 1.12, cabinZ + cabinL * 0.5 + 0.025, GLASS);
  body.box(W * 0.7, 0.25, 0.04, 0, 1.1, cabinZ - cabinL * 0.5 - 0.025, GLASS);
  for (const side of [-1, 1]) {
    for (const offset of [-0.24, 0.24]) body.box(0.035, 0.27, cabinL * 0.34, side * W * 0.455, 1.12, cabinZ + cabinL * offset, GLASS);
    body.box(0.045, 0.04, cabinL * 0.9, side * W * 0.46, 0.78, cabinZ, [0.08, 0.09, 0.1]);
  }
  mirrors(body, W, 1.18, cabinZ + cabinL * 0.28);
  body.box(W * 0.92, 0.1, 0.1, 0, 0.36, L / 2 + 0.035, [0.07, 0.08, 0.09]);
  body.box(W * 0.92, 0.1, 0.1, 0, 0.36, -L / 2 - 0.035, [0.07, 0.08, 0.09]);
  body.box(W * 0.42, 0.2, 0.035, 0, 0.55, L / 2 + 0.045, [0.06, 0.07, 0.08]);
  body.box(W * 0.32, 0.025, 0.03, 0, 0.5, L / 2 + 0.065, [0.68, 0.7, 0.72]);
  lamps(lights, L, W, 0.66, 0.7);
  return { body, lights };
}

function van(L, W) {
  const body = new GeoBuilder(), lights = new GeoBuilder();
  wheels(body, L, W, 0.34, 0.3);
  body.box(W, 0.65, L, 0, 0.65, 0, PAINT);
  // Nose and cabin remain visually separate from the tall cargo body.
  body.box(W * 0.94, 0.88, L * 0.34, 0, 1.25, L * 0.24, PAINT);
  body.box(W * 0.84, 0.48, L * 0.3, 0, 1.57, L * 0.24, GLASS);
  body.box(W * 0.96, 1.02, L * 0.55, 0, 1.42, -L * 0.19, PAINT);
  for (const side of [-1, 1]) {
    body.box(0.04, 0.4, L * 0.36, side * W * 0.49, 1.46, -L * 0.18, GLASS);
    body.box(0.04, 0.07, L * 0.52, side * W * 0.49, 0.94, -L * 0.18, [0.07, 0.08, 0.09]);
    body.box(0.08, 0.08, 0.22, side * (W / 2 + 0.06), 1.35, L * 0.29, GLASS);
  }
  body.box(W * 0.7, 0.34, 0.045, 0, 1.4, L * 0.42, GLASS);
  body.box(W * 0.96, 0.1, 0.1, 0, 0.38, L / 2 + 0.06, [0.07, 0.08, 0.09]);
  body.box(W * 0.96, 0.1, 0.1, 0, 0.38, -L / 2 - 0.06, [0.07, 0.08, 0.09]);
  lamps(lights, L, W, 0.75, 0.85);
  return { body, lights };
}

function boxTruck(L, W) {
  const body = new GeoBuilder(), lights = new GeoBuilder();
  wheels(body, L, W, 0.45, 0.3);
  body.box(W * 0.9, 0.35, L, 0, 0.55, 0, TYRE);
  body.box(W * 0.96, 1.12, 2.0, 0, 1.12, L / 2 - 1.2, PAINT);
  body.box(W * 0.78, 0.47, 0.045, 0, 1.43, L / 2 - 0.17, GLASS);
  body.box(W * 0.72, 0.04, 0.06, 0, 0.82, L / 2 - 0.15, [0.06, 0.07, 0.08]);
  body.box(W, 2.1, L - 2.5, 0, 1.6, -L / 2 + (L - 2.5) / 2, [0.9, 0.9, 0.89]);
  for (const side of [-1, 1]) {
    body.box(0.04, 0.06, L - 2.65, side * W * 0.505, 0.72, -L * 0.12, [0.7, 0.72, 0.72]);
    body.box(0.04, 0.06, L - 2.65, side * W * 0.505, 2.45, -L * 0.12, [0.18, 0.2, 0.22]);
    for (const z of [-0.4, -0.05, 0.3]) body.box(0.05, 1.7, 0.05, side * W * 0.505, 1.6, -L * 0.12 + z * (L - 2.5), [0.7, 0.72, 0.72]);
    body.box(0.09, 0.08, 0.25, side * (W / 2 + 0.06), 1.35, L * 0.22, GLASS);
  }
  body.box(W * 0.86, 1.8, 0.05, 0, 1.6, -L / 2 + 1.2, [0.22, 0.24, 0.25]);
  lamps(lights, L, W, 0.8, 0.9);
  return { body, lights };
}

/** weight = how common. length/width are used for collisions and spacing. */
export const CAR_TYPES = [
  { name: 'sedan', length: 4.5, width: 1.8, weight: 4, speed: 1, build: () => car(4.5, 1.8, 0.5, -0.06) },
  { name: 'hatch', length: 3.8, width: 1.7, weight: 3, speed: 1.05, build: () => car(3.8, 1.7, 0.62, -0.12) },
  { name: 'van', length: 5.2, width: 2.0, weight: 1.5, speed: 0.92, build: () => van(5.2, 2.0) },
  { name: 'truck', length: 7.0, width: 2.3, weight: 0.8, speed: 0.8, build: () => boxTruck(7.0, 2.3) },
];

export const CAR_PAINT = [0xd9d9dc, 0xf2f2f2, 0x1d1f23, 0x8d9299, 0xb3131f, 0x1f4e8c, 0x2f6b3b, 0xd8a31e, 0x7b3f20, 0x5a2a7a, 0xc9c1a8, 0x2e7d8c];

const dummy = new Object3D();

/** One InstancedMesh pair (body + lights) per car type: the whole fleet is ~8 draw calls. */
export class TrafficCarRenderer {
  constructor(group, capacity) {
    this.bodyMat = new MeshLambertMaterial({ vertexColors: true });
    this.lightMat = new MeshBasicMaterial({ vertexColors: true });
    this.types = CAR_TYPES.map((t) => {
      const { body, lights } = t.build();
      const bodyMesh = new InstancedMesh(body.geometry(), this.bodyMat, Math.max(1, capacity));
      const lightMesh = new InstancedMesh(lights.geometry(), this.lightMat, Math.max(1, capacity));
      bodyMesh.setColorAt(0, new Color(1, 1, 1)); // allocates instanceColor before the first compile
      for (const m of [bodyMesh, lightMesh]) { m.frustumCulled = false; m.count = 0; group.add(m); }
      bodyMesh.castShadow = true;
      return { bodyMesh, lightMesh };
    });
    this.setNight(0);
  }

  render(cars) {
    this.types.forEach(({ bodyMesh, lightMesh }, ti) => {
      let k = 0;
      for (const c of cars) {
        if (c.type !== ti || !c.seg) continue;
        dummy.position.set(c.x, 0, c.z);
        dummy.rotation.set(0, c.h, 0);
        dummy.updateMatrix();
        bodyMesh.setMatrixAt(k, dummy.matrix);
        lightMesh.setMatrixAt(k, dummy.matrix);
        bodyMesh.setColorAt(k, c.color);
        k++;
      }
      bodyMesh.count = lightMesh.count = k;
      bodyMesh.instanceMatrix.needsUpdate = lightMesh.instanceMatrix.needsUpdate = true;
      bodyMesh.instanceColor.needsUpdate = true;
    });
  }

  /** lamps look dim in daylight and bright at night */
  setNight(n) {
    this.lightMat.color.setScalar(lerp(0.5, 1, n));
  }
}
