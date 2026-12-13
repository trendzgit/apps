import {
  Mesh, BoxGeometry, CylinderGeometry, PlaneGeometry, CanvasTexture, SRGBColorSpace,
  MeshStandardMaterial, MeshBasicMaterial,
} from 'three';

const TAU = Math.PI * 2;

/** The game's own emblem (no real brand): chrome ring, setting sun, ridge line and a road running to the horizon. */
export function drawLogo(c, cx, cy, r) {
  const ring = c.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  ring.addColorStop(0, '#f6f8fa'); ring.addColorStop(0.5, '#8d949b'); ring.addColorStop(1, '#e9ecef');
  c.fillStyle = ring; c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.fill();
  c.save();
  c.beginPath(); c.arc(cx, cy, r * 0.84, 0, TAU); c.clip();
  c.fillStyle = '#16110f'; c.fillRect(cx - r, cy - r, r * 2, r * 2);
  const sun = c.createRadialGradient(cx, cy - r * 0.2, 0, cx, cy - r * 0.2, r * 0.45);
  sun.addColorStop(0, '#ffd98a'); sun.addColorStop(1, '#f0661c');
  c.fillStyle = sun; c.beginPath(); c.arc(cx, cy - r * 0.2, r * 0.42, 0, TAU); c.fill();
  c.fillStyle = '#8a3414'; c.beginPath();
  [[-1, 0.32], [-0.5, -0.02], [-0.12, 0.2], [0.42, -0.1], [1, 0.32], [1, 1], [-1, 1]]
    .forEach(([x, y], i) => (i ? c.lineTo(cx + x * r, cy + y * r) : c.moveTo(cx + x * r, cy + y * r)));
  c.fill();
  c.fillStyle = '#2a2522'; c.fillRect(cx - r, cy + r * 0.3, r * 2, r);
  c.fillStyle = '#ece4d2'; c.beginPath();
  c.moveTo(cx - r * 0.05, cy + r * 0.3); c.lineTo(cx + r * 0.05, cy + r * 0.3); c.lineTo(cx + r * 0.4, cy + r); c.lineTo(cx - r * 0.4, cy + r);
  c.fill();
  c.restore();
}

/** One texture per plate: disposeTree() frees map textures, so they cannot be shared between vehicles. */
function logoTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  drawLogo(canvas.getContext('2d'), 64, 64, 62);
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * Front and rear emblem plates. They survive a GLB swap (keepWhenModelLoaded) and tryLoadGlb re-seats them on the
 * model's nose and tail using userData.glb.
 */
export function addLogos(group, def, y, zFront, zRear) {
  const size = Math.min(0.26, Math.max(0.12, def.width * 0.1));
  return [1, -1].map((s) => {
    const plate = new Mesh(
      new PlaneGeometry(size, size),
      new MeshStandardMaterial({ map: logoTexture(), roughness: 0.35, metalness: 0.45, transparent: true, alphaTest: 0.2 }),
    );
    plate.position.set(0, y, s > 0 ? zFront : zRear);
    plate.rotation.y = s > 0 ? 0 : Math.PI;
    plate.userData.keepWhenModelLoaded = true;
    plate.userData.glb = { y: def.wheelRadius + 0.3, z: s * (def.length / 2 + 0.012) };
    group.add(plate);
    return plate;
  });
}

/**
 * Brings a box-built vehicle (Ute, Road Truck, Quad and the taken-over street cars) up to the detailed SUV's look:
 * grille, headlamps, tail lamps, bumpers, mirrors, wheel-arch brows, chrome hub caps and the emblem plates.
 * @returns the two emblem meshes
 */
export function addVehicleDetail(group, def, wheels) {
  const W = def.width, L = def.length, r = def.wheelRadius, c = def.cabin;
  const base = r + 0.25, front = L / 2, rear = -L / 2, fy = base + 0.38;
  const trim = new MeshStandardMaterial({ color: 0x15171a, roughness: 0.78, metalness: 0.03 });
  const chrome = new MeshStandardMaterial({ color: 0xb9bdc2, roughness: 0.22, metalness: 0.82 });
  const head = new MeshBasicMaterial({ color: 0xfff4d6, toneMapped: false });
  const tail = new MeshBasicMaterial({ color: 0xff2a1a, toneMapped: false });
  const box = (w, h, d, m, x, y, z) => {
    const part = new Mesh(new BoxGeometry(w, h, d), m);
    part.position.set(x, y, z);
    group.add(part);
  };

  box(W * 0.56, 0.26, 0.06, trim, 0, fy, front + 0.03); // grille
  box(W * 0.5, 0.05, 0.07, chrome, 0, fy - 0.17, front + 0.035);
  box(W, 0.16, 0.12, trim, 0, base + 0.08, front + 0.05); // bumpers
  box(W, 0.16, 0.12, trim, 0, base + 0.08, rear - 0.05);
  for (const s of [-1, 1]) {
    box(W * 0.2, 0.11, 0.06, head, s * W * 0.36, fy + 0.1, front + 0.03);
    box(W * 0.16, 0.13, 0.05, tail, s * W * 0.38, fy + 0.1, rear - 0.025);
    if (!def.quad) box(0.14, 0.1, 0.2, trim, s * (W * 0.46 + 0.1), base + 0.7 + c.height * 0.45, L * (c.z + c.length * 0.4)); // mirrors
  }
  for (const w of wheels) {
    const sx = Math.sign(w.position.x);
    const hub = new Mesh(new CylinderGeometry(r * 0.55, r * 0.55, 0.03, 10).rotateZ(Math.PI / 2), chrome);
    hub.position.x = sx * (W * 0.2 + 0.15) / 2; // sits on the tyre's outer face and spins with it
    w.add(hub);
    box(0.16, 0.07, r * 2.5, trim, sx * (W / 2 + 0.03), r * 2 + 0.1, w.position.z); // wheel-arch brow
  }
  return addLogos(group, def, fy, front + 0.065, rear - 0.012);
}
