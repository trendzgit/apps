// Measures how much of the screen the first-person interior covers, without a GPU.
// Every visible, opaque triangle of the cockpit is projected through the same camera the game uses and rasterised
// to a coarse grid; transparent glass is ignored. Used by tests/cockpit-view.test.mjs and handy when tuning the dash.
import { PerspectiveCamera, Texture, Vector3, Vector4, Matrix4 } from 'three';
import { cockpitEye } from '../../src/vehicles/cockpit.js';

const NEAR = 0.05;

/** Cut a clip-space polygon against the near plane (w >= NEAR). */
function clipNear(poly) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ain = a.w >= NEAR, bin = b.w >= NEAR;
    if (ain) out.push(a);
    if (ain !== bin) {
      const t = (NEAR - a.w) / (b.w - a.w);
      out.push(new Vector4(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t, NEAR));
    }
  }
  return out;
}

/**
 * @param group  the cockpit Group built by createCockpit
 * @param opts   { def, vfov (deg), aspect, width, height, yaw }
 * @returns { covered, top, centre, mask } fractions of the screen (0..1) covered by interior; `top` is the highest covered row
 */
export function measureCockpit(group, { def, vfov = 74, aspect = 16 / 9, width = 320 } = {}) {
  const height = Math.round(width / aspect);
  const camera = new PerspectiveCamera(vfov, aspect, NEAR, 12);
  const [ex, ey, ez] = cockpitEye(def);
  camera.position.set(ex, ey, ez);
  camera.lookAt(ex, ey, ez + 10); // level, like the game's interior pass
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  group.updateMatrixWorld(true);
  const viewProj = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);

  const mask = new Uint8Array(width * height);
  const world = new Matrix4();
  const tri = [new Vector3(), new Vector3(), new Vector3()];

  group.traverseVisible((node) => {
    if (!node.isMesh) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    if (materials.every((m) => m.transparent && m.opacity < 0.5)) return; // glass
    const pos = node.geometry.attributes.position;
    const index = node.geometry.index;
    const count = index ? index.count : pos.count;
    world.copy(node.matrixWorld);
    for (let i = 0; i < count; i += 3) {
      const poly = [];
      for (let k = 0; k < 3; k++) {
        const vi = index ? index.getX(i + k) : i + k;
        tri[k].fromBufferAttribute(pos, vi).applyMatrix4(world);
        poly.push(new Vector4(tri[k].x, tri[k].y, tri[k].z, 1).applyMatrix4(viewProj));
      }
      const clipped = clipNear(poly);
      if (clipped.length < 3) continue;
      const pts = clipped.map((p) => [((p.x / p.w) * 0.5 + 0.5) * width, (1 - ((p.y / p.w) * 0.5 + 0.5)) * height]);
      for (let k = 1; k + 1 < pts.length; k++) fill(mask, width, height, pts[0], pts[k], pts[k + 1]);
    }
  });

  let covered = 0, centre = 0, top = height, centreTotal = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const on = mask[y * width + x];
      const inCentre = x >= width * 0.3 && x < width * 0.7;
      if (inCentre) centreTotal++;
      if (!on) continue;
      covered++;
      if (inCentre) centre++;
      if (y < top) top = y;
    }
  }
  return { covered: covered / mask.length, centre: centre / centreTotal, top: top / height, mask, width, height };
}

function fill(mask, w, h, a, b, c) {
  const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
  const minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) < 1e-9) return;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
      const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 >= 0 && w1 >= 0 && w2 >= 0) mask[y * w + x] = 1;
    }
  }
}

export const dummyTexture = () => new Texture();
