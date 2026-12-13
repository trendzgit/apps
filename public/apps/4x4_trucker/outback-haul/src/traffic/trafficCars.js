import { InstancedMesh, MeshLambertMaterial, MeshBasicMaterial, Object3D, Color } from 'three';
import { lerp } from '../util/math.js';
import { GeoBuilder } from '../util/geoBuilder.js';

// Vertex colours multiply with the per-car paint colour, so "paint" parts are white and the rest are dark.
const PAINT = [1, 1, 1], TYRE = [0.07, 0.07, 0.08], GLASS = [0.1, 0.14, 0.18];
const HEADLIGHT = [1, 0.95, 0.78], TAILLIGHT = [1, 0.12, 0.08];
// Fixed-colour trim (chrome, grille, bumpers, emblem) lives in its own untinted mesh so it keeps its colour on every paint job.
const DARK = [0.04, 0.045, 0.05], CHROME = [0.62, 0.65, 0.68], EMBLEM = [0.94, 0.42, 0.1], EMBLEM_HI = [1, 0.84, 0.5];

function wheels(b, t, L, W, r, zFrac) {
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    b.box(0.28, r * 2, r * 2, sx * (W / 2 - 0.1), r, sz * L * zFrac, TYRE);
    t.box(0.05, r * 1.1, r * 1.1, sx * (W / 2 + 0.05), r, sz * L * zFrac, CHROME); // hub cap
  }
}
function lamps(l, L, W, y, tailY = y) {
  for (const s of [-1, 1]) {
    l.box(0.34, 0.13, 0.07, s * (W / 2 - 0.32), y, L / 2 + 0.01, HEADLIGHT);
    l.box(0.36, 0.12, 0.07, s * (W / 2 - 0.3), tailY, -L / 2 - 0.01, TAILLIGHT);
  }
}
/** Bumpers, a grille / plate panel, the emblem at both ends and a pair of door mirrors. */
function fascia(t, W, zF, zR, o) {
  for (const [z, s] of [[zF, 1], [zR, -1]]) {
    t.box(W * 0.98, 0.15, 0.12, 0, o.bumper, z + s * 0.02, DARK);
    t.box(W * 0.5, o.gh, 0.05, 0, o.gy, z + s * 0.015, DARK);
    t.box(0.13, 0.13, 0.02, 0, o.gy, z + s * 0.05, EMBLEM);
    t.box(0.055, 0.055, 0.022, 0, o.gy, z + s * 0.052, EMBLEM_HI);
  }
  for (const s of [-1, 1]) t.box(0.14, 0.09, 0.18, s * o.mx, o.my, o.mz, DARK);
}

function car(L, W, cabinLen, cabinShift) {
  const body = new GeoBuilder(), lights = new GeoBuilder(), trim = new GeoBuilder();
  wheels(body, trim, L, W, 0.31, 0.32);
  body.box(W, 0.6, L, 0, 0.58, 0, PAINT);
  body.box(W * 0.88, 0.52, L * cabinLen, 0, 1.14, L * cabinShift, PAINT);
  body.box(W * 0.88 + 0.04, 0.3, L * cabinLen + 0.04, 0, 1.16, L * cabinShift, GLASS);
  lamps(lights, L, W, 0.66, 0.7);
  fascia(trim, W, L / 2, -L / 2, { bumper: 0.36, gh: 0.2, gy: 0.52, mx: W * 0.44 + 0.1, my: 1.0, mz: L * (cabinShift + cabinLen * 0.38) });
  return { body, lights, trim };
}

function van(L, W) {
  const body = new GeoBuilder(), lights = new GeoBuilder(), trim = new GeoBuilder();
  wheels(body, trim, L, W, 0.34, 0.3);
  body.box(W, 0.65, L, 0, 0.65, 0, PAINT);
  body.box(W * 0.96, 0.95, L * 0.78, 0, 1.4, -L * 0.08, PAINT);
  body.box(W * 0.88, 0.5, 0.08, 0, 1.5, L * 0.31 + 0.02, GLASS);
  body.box(W * 0.96 + 0.04, 0.3, L * 0.3, 0, 1.55, L * 0.12, GLASS);
  lamps(lights, L, W, 0.75, 0.85);
  fascia(trim, W, L / 2, -L / 2, { bumper: 0.4, gh: 0.28, gy: 0.62, mx: W * 0.5 + 0.1, my: 1.4, mz: L * 0.27 });
  return { body, lights, trim };
}

function boxTruck(L, W) {
  const body = new GeoBuilder(), lights = new GeoBuilder(), trim = new GeoBuilder();
  wheels(body, trim, L, W, 0.45, 0.3);
  body.box(W * 0.9, 0.35, L, 0, 0.55, 0, TYRE);
  body.box(W * 0.96, 1.2, 2.0, 0, 1.2, L / 2 - 1.2, PAINT);
  body.box(W * 0.84, 0.5, 0.08, 0, 1.45, L / 2 - 0.18, GLASS);
  body.box(W, 2.1, L - 2.5, 0, 1.6, -L / 2 + (L - 2.5) / 2, [0.92, 0.92, 0.92]);
  lamps(lights, L, W, 0.8, 0.9);
  fascia(trim, W, L / 2, -L / 2, { bumper: 0.45, gh: 0.2, gy: 0.82, mx: W * 0.48 + 0.1, my: 1.5, mz: L / 2 - 0.5 });
  return { body, lights, trim };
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
    this.trimMat = new MeshLambertMaterial({ vertexColors: true });
    this.types = CAR_TYPES.map((t) => {
      const { body, lights, trim } = t.build();
      const bodyMesh = new InstancedMesh(body.geometry(), this.bodyMat, Math.max(1, capacity));
      const lightMesh = new InstancedMesh(lights.geometry(), this.lightMat, Math.max(1, capacity));
      const trimMesh = new InstancedMesh(trim.geometry(), this.trimMat, Math.max(1, capacity));
      bodyMesh.setColorAt(0, new Color(1, 1, 1)); // allocates instanceColor before the first compile
      for (const m of [bodyMesh, lightMesh, trimMesh]) { m.frustumCulled = false; m.count = 0; group.add(m); }
      bodyMesh.castShadow = true;
      return { bodyMesh, lightMesh, trimMesh };
    });
    this.setNight(0);
  }

  render(cars) {
    this.types.forEach(({ bodyMesh, lightMesh, trimMesh }, ti) => {
      let k = 0;
      for (const c of cars) {
        if (c.type !== ti || !c.seg) continue;
        dummy.position.set(c.x, 0, c.z);
        dummy.rotation.set(0, c.h, 0);
        dummy.updateMatrix();
        bodyMesh.setMatrixAt(k, dummy.matrix);
        lightMesh.setMatrixAt(k, dummy.matrix);
        trimMesh.setMatrixAt(k, dummy.matrix);
        bodyMesh.setColorAt(k, c.color);
        k++;
      }
      bodyMesh.count = lightMesh.count = trimMesh.count = k;
      bodyMesh.instanceMatrix.needsUpdate = lightMesh.instanceMatrix.needsUpdate = trimMesh.instanceMatrix.needsUpdate = true;
      bodyMesh.instanceColor.needsUpdate = true;
    });
  }

  /** lamps look dim in daylight and bright at night */
  setNight(n) {
    this.lightMat.color.setScalar(lerp(0.5, 1, n));
  }
}
