import {
  Group, Mesh, Shape, ExtrudeGeometry, BoxGeometry, TorusGeometry, CylinderGeometry, Box3, Vector3,
  MeshPhysicalMaterial, MeshStandardMaterial, MeshBasicMaterial, CanvasTexture, PlaneGeometry, DoubleSide,
} from 'three';
import { createModelLoader, getOptimizedAssetUrl, loadGltfWithFallback } from '../util/modelAssetLoader.js';
import { findWheelNodes, orderWheelsByCorner } from './wheelOrder.js';
import { lambert } from '../util/materials.js';

/** @returns {{group: Group, wheels: Mesh[], cockpit: Group|null, lamp: any, extOn: boolean|undefined}} */
export function createVehicleVisual(def) {
  const visual = def.detailed ? buildDetailedCar(def) : buildBoxVehicle(def);
  visual.doorRig = buildDoorRig(visual.group, def);
  addVehicleBranding(visual.group, def, visual.doorRig);
  visual.group.rotation.order = 'YXZ';
  return visual;
}

/** Procedural hinged doors keep the feature available even when an optional GLB fails. */
function buildDoorRig(parent, def) {
  if (def.quad) return {};
  const W = def.width, L = def.length;
  const cabinLength = def.cabin ? def.cabin.length * L : L * 0.68;
  const cabinZ = def.cabin ? (def.cabin.z || 0) * L : 0;
  const doorLength = Math.max(0.72, Math.min(1.04, cabinLength * 0.38));
  const doorY = def.cabin?.height ? Math.max(0.95, Math.min(1.28, 0.68 + def.cabin.height * 0.25)) : 1.04;
  const paint = new MeshPhysicalMaterial({ color: def.color, roughness: 0.34, metalness: 0.16, clearcoat: 0.38, clearcoatRoughness: 0.24 });
  const glass = new MeshPhysicalMaterial({ color: 0x263b49, roughness: 0.2, metalness: 0.08, clearcoat: 0.65, clearcoatRoughness: 0.12 });
  const trim = new MeshStandardMaterial({ color: 0x171a1d, roughness: 0.82, metalness: 0.02 });
  const chrome = new MeshStandardMaterial({ color: 0xbcc3c8, roughness: 0.24, metalness: 0.78 });
  const doors = {};
  const addDoor = (id, side, hingeZ, length) => {
    const hinge = new Group();
    hinge.name = 'animated-door-' + id;
    hinge.position.set(side * (W / 2 + 0.025), doorY, hingeZ);
    hinge.userData.openAngle = side < 0 ? 1.03 : -1.03;

    // Painted lower skin and tinted upper window, each slightly proud of the body.
    const lower = new Mesh(new BoxGeometry(0.075, 0.42, length), paint);
    lower.position.set(side * 0.035, -0.23, -length / 2);
    lower.castShadow = true;
    lower.userData.keepWhenModelLoaded = true;
    hinge.add(lower);
    const window = new Mesh(new BoxGeometry(0.055, 0.28, length * 0.9), glass);
    window.position.set(side * 0.035, 0.13, -length / 2);
    window.castShadow = true;
    window.userData.keepWhenModelLoaded = true;
    hinge.add(window);
    const belt = new Mesh(new BoxGeometry(0.09, 0.045, length * 0.96), trim);
    belt.position.set(side * 0.045, -0.015, -length / 2);
    belt.userData.keepWhenModelLoaded = true;
    hinge.add(belt);
    const handle = new Mesh(new BoxGeometry(0.035, 0.045, 0.15), chrome);
    handle.position.set(side * 0.08, -0.19, -length * 0.68);
    handle.userData.keepWhenModelLoaded = true;
    hinge.add(handle);
    parent.add(hinge);
    doors[id] = hinge;
  };

  const frontHingeZ = cabinZ + cabinLength * 0.18 + doorLength * 0.38;
  for (const side of [-1, 1]) {
    addDoor(side < 0 ? 'driver' : 'passenger', side, frontHingeZ, doorLength);
  }
  // Rear doors are useful for sedans, hatchbacks and vans; short cabs stay two-seater.
  if (cabinLength > 2.0) {
    const rearHingeZ = cabinZ - cabinLength * 0.12 + doorLength * 0.38;
    for (const side of [-1, 1]) {
      addDoor(side < 0 ? 'rearDriver' : 'rearPassenger', side, rearHingeZ, doorLength * 0.9);
    }
  }
  return doors;
}

function addBox(parent, w, h, d, material, x, y, z) {
  const m = new Mesh(new BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.castShadow = true;
  parent.add(m);
  return m;
}

/** Shared materials and small details bring every procedural vehicle into the same visual family. */
function vehicleMaterials(def) {
  return {
    paint: new MeshPhysicalMaterial({ color: def.color, roughness: 0.34, metalness: 0.14, clearcoat: 0.5, clearcoatRoughness: 0.2 }),
    trim: new MeshStandardMaterial({ color: 0x15191d, roughness: 0.76, metalness: 0.08 }),
    glass: new MeshPhysicalMaterial({ color: 0x19303b, roughness: 0.18, metalness: 0.08, clearcoat: 0.7, clearcoatRoughness: 0.12 }),
    chrome: new MeshStandardMaterial({ color: 0xb9c2c8, roughness: 0.25, metalness: 0.78 }),
    rubber: new MeshStandardMaterial({ color: 0x101112, roughness: 0.94, metalness: 0.02 }),
    head: new MeshBasicMaterial({ color: 0xfff2d3, toneMapped: false }),
    tail: new MeshBasicMaterial({ color: 0xff281e, toneMapped: false }),
    amber: new MeshBasicMaterial({ color: 0xffa52c, toneMapped: false }),
  };
}

function buildQuadVehicle(def) {
  const group = new Group();
  const wheels = [];
  const m = vehicleMaterials(def);
  const W = def.width, L = def.length, r = def.wheelRadius;
  const base = r + 0.05;
  addBox(group, W * 0.78, 0.2, L * 0.72, m.trim, 0, base + 0.16, 0);
  addBox(group, W * 0.9, 0.28, L * 0.5, m.paint, 0, base + 0.34, 0.08);
  addBox(group, W * 0.72, 0.18, L * 0.26, m.paint, 0, base + 0.48, L * 0.29);
  addBox(group, W * 0.58, 0.12, L * 0.28, m.trim, 0, base + 0.56, -L * 0.28); // seat
  addBox(group, W * 0.82, 0.1, L * 0.18, m.chrome, 0, base + 0.61, -L * 0.43); // rear rack
  addBox(group, W * 0.66, 0.08, L * 0.2, m.trim, 0, base + 0.63, L * 0.4); // handlebar support
  for (const side of [-1, 1]) {
    addBox(group, 0.055, 0.05, 0.48, m.rubber, side * (W * 0.43), base + 0.68, L * 0.38);
    addBox(group, 0.07, 0.16, 0.07, m.head, side * (W * 0.28), base + 0.56, L * 0.49);
    addBox(group, 0.08, 0.13, 0.08, m.tail, side * (W * 0.3), base + 0.4, -L * 0.49);
    addBox(group, 0.08, 0.18, 0.48, m.trim, side * (W * 0.48), base + 0.24, -L * 0.02); // nerf bars
  }
  const tyreGeo = new CylinderGeometry(r, r, W * 0.22, 16).rotateZ(Math.PI / 2);
  const hubGeo = new CylinderGeometry(r * 0.48, r * 0.48, 0.035, 12).rotateZ(Math.PI / 2);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const wheel = new Group();
    wheel.add(new Mesh(tyreGeo, m.rubber));
    const hub = new Mesh(hubGeo, m.chrome);
    hub.position.x = sx * (W * 0.12 + 0.012);
    wheel.add(hub);
    wheel.position.set(sx * (W / 2 + 0.02), r, sz * L * def.wheelFactor);
    wheel.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    group.add(wheel);
    wheels.push(wheel);
  }
  return { group, wheels, cockpit: null, lamp: null, extOn: undefined };
}

/** Detailed fallback for the Ute, Road Truck and street vehicles when their optional GLB is unavailable. */
function buildBoxVehicle(def) {
  if (def.quad) return buildQuadVehicle(def);
  const group = new Group();
  const wheels = [];
  const W = def.width, L = def.length, r = def.wheelRadius;
  const c = def.cabin || { length: 0.55, z: 0, height: 0.8 };
  const load = def.load;
  const m = vehicleMaterials(def);
  const base = r + 0.25;
  const bodyY = base + 0.35;
  const bodyTop = bodyY + 0.35;
  const cabinZ = (c.z || 0) * L;
  const cabinLen = c.length * L;
  const cabinY = bodyTop + c.height * 0.48;
  const cabinRoofY = bodyTop + c.height;

  // Lower shell, sculpted hood and a raised cabin with proper glazing.
  addBox(group, W, 0.7, L, m.paint, 0, bodyY, 0);
  addBox(group, W * 0.91, 0.12, L * 0.26, m.paint, 0, bodyTop + 0.035, L * 0.35);
  addBox(group, W * 0.94, c.height, cabinLen, m.paint, 0, cabinY, cabinZ);
  addBox(group, W * 0.96, 0.09, cabinLen * 1.02, m.paint, 0, cabinRoofY + 0.04, cabinZ);

  const glassY = bodyTop + c.height * 0.58;
  const glassH = Math.max(0.24, c.height * 0.42);
  const sideGlassLen = cabinLen * 0.34;
  for (const side of [-1, 1]) {
    for (const offset of [-0.25, 0.25]) {
      addBox(group, 0.035, glassH, sideGlassLen, m.glass, side * (W * 0.475), glassY, cabinZ + cabinLen * offset);
    }
    addBox(group, 0.045, 0.045, cabinLen * 0.88, m.trim, side * (W * 0.485), bodyTop + 0.12, cabinZ);
    addBox(group, 0.09, 0.17, 0.22, m.trim, side * (W / 2 + 0.025), cabinRoofY - 0.15, cabinZ + cabinLen * 0.24); // mirror stalk
    addBox(group, 0.12, 0.16, 0.25, m.glass, side * (W / 2 + 0.07), cabinRoofY - 0.12, cabinZ + cabinLen * 0.24);
  }
  // Windscreen and rear glass. The slight lean makes the cabin read less like a stack of boxes.
  addBox(group, W * 0.73, glassH, 0.045, m.glass, 0, glassY, cabinZ + cabinLen * 0.5 + 0.025);
  addBox(group, W * 0.68, glassH * 0.82, 0.04, m.glass, 0, glassY, cabinZ - cabinLen * 0.5 - 0.025);
  addBox(group, W * 0.92, 0.06, L * 0.075, m.trim, 0, bodyY + 0.06, L * 0.47); // front bumper/grille surround
  addBox(group, W * 0.48, 0.25, 0.045, m.trim, 0, bodyY + 0.03, L * 0.5 + 0.035);
  for (let i = -1; i <= 1; i++) addBox(group, W * 0.43, 0.025, 0.025, m.chrome, 0, bodyY - 0.045 + i * 0.07, L * 0.5 + 0.06);
  for (const side of [-1, 1]) {
    addBox(group, W * 0.18, 0.13, 0.055, m.head, side * W * 0.37, bodyY + 0.05, L * 0.5 + 0.045);
    addBox(group, W * 0.08, 0.12, 0.055, m.amber, side * W * 0.43, bodyY - 0.13, L * 0.5 + 0.045);
    addBox(group, W * 0.14, 0.16, 0.055, m.tail, side * W * 0.37, bodyY + 0.18, -L * 0.5 - 0.025);
    addBox(group, 0.08, 0.07, L * 0.7, m.trim, side * (W * 0.5 + 0.025), base + 0.09, 0); // side step
  }
  addBox(group, W * 0.94, 0.12, 0.09, m.trim, 0, bodyY - 0.18, L * 0.5 + 0.06);
  addBox(group, W * 0.94, 0.12, 0.09, m.trim, 0, bodyY - 0.18, -L * 0.5 - 0.06);

  if (load) {
    const loadLen = Math.max(0.7, L * load.length);
    const loadZ = (load.z || 0) * L;
    if (def.model === 'road-truck' || def.name?.toLowerCase().includes('truck')) {
      const freight = new MeshPhysicalMaterial({ color: load.color ?? 0x777b7d, roughness: 0.58, metalness: 0.12, clearcoat: 0.2 });
      addBox(group, W * 0.94, load.height, loadLen, freight, 0, bodyTop + load.height * 0.48, loadZ);
      for (const side of [-1, 1]) {
        addBox(group, 0.035, 0.045, loadLen * 0.92, m.chrome, side * (W * 0.475), bodyTop + 0.18, loadZ);
        addBox(group, 0.035, 0.045, loadLen * 0.92, m.trim, side * (W * 0.475), bodyTop + load.height - 0.13, loadZ);
        for (let z = -1; z <= 1; z++) addBox(group, 0.045, load.height * 0.76, 0.045, m.chrome, side * (W * 0.48), bodyTop + load.height * 0.5, loadZ + z * loadLen * 0.32);
      }
      addBox(group, W * 0.9, load.height * 0.8, 0.04, m.trim, 0, bodyTop + load.height * 0.48, loadZ - loadLen * 0.5 - 0.025);
    } else {
      // Open tray with rails reads as a utility pickup rather than a solid cargo cube.
      const deckY = bodyTop + 0.14;
      addBox(group, W * 0.88, 0.11, loadLen, m.trim, 0, deckY, loadZ);
      for (const side of [-1, 1]) {
        addBox(group, 0.075, Math.max(0.25, load.height * 0.72), loadLen, m.paint, side * (W * 0.43), deckY + load.height * 0.36, loadZ);
        addBox(group, 0.08, 0.08, loadLen, m.chrome, side * (W * 0.43), deckY + load.height * 0.76, loadZ);
      }
      addBox(group, W * 0.88, Math.max(0.22, load.height * 0.7), 0.08, m.paint, 0, deckY + load.height * 0.35, loadZ - loadLen * 0.5);
      addBox(group, W * 0.88, 0.1, 0.08, m.chrome, 0, deckY + load.height * 0.72, loadZ - loadLen * 0.5);
    }
  }

  const tyreGeo = new CylinderGeometry(r, r, W * 0.19 + 0.07, 18).rotateZ(Math.PI / 2);
  const hubGeo = new CylinderGeometry(r * 0.53, r * 0.53, 0.035, 12).rotateZ(Math.PI / 2);
  const archGeo = new TorusGeometry(r * 1.08, 0.055, 6, 16, Math.PI).rotateY(Math.PI / 2);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const wheel = new Group();
    const tyre = new Mesh(tyreGeo, m.rubber);
    tyre.castShadow = true;
    const hub = new Mesh(hubGeo, m.chrome);
    hub.position.x = sx * (W * 0.1 + 0.045);
    wheel.add(tyre, hub);
    wheel.position.set(sx * (W / 2 + 0.02), r, sz * L * def.wheelFactor);
    group.add(wheel);
    wheels.push(wheel);
    const arch = new Mesh(archGeo, m.trim);
    arch.position.set(sx * (W / 2 + 0.025), r + 0.02, sz * L * def.wheelFactor);
    group.add(arch);
  }
  return { group, wheels, cockpit: null, lamp: null, extOn: undefined };
}

/** A compact Outback Haul emblem is applied to both doors and stays visible on GLB replacements. */
function makeBrandTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 144;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(19, 25, 29, 0.94)';
    ctx.strokeStyle = '#e5a13a';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(18, 14); ctx.lineTo(494, 14); ctx.lineTo(494, 130); ctx.lineTo(18, 130); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#e5a13a';
    ctx.beginPath(); ctx.moveTo(38, 99); ctx.lineTo(78, 42); ctx.lineTo(113, 86); ctx.lineTo(143, 58); ctx.lineTo(174, 99); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fff5e6';
    ctx.font = '900 42px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText('OUTBACK', 194, 56);
    ctx.fillStyle = '#e5a13a';
    ctx.font = '800 23px system-ui, sans-serif';
    ctx.fillText('HAUL  ·  4X4', 197, 101);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = 'srgb';
  texture.anisotropy = 4;
  return texture;
}

function addVehicleBranding(group, def, doors) {
  const sides = [-1, 1];
  for (const side of sides) {
    const door = doors?.[side < 0 ? 'driver' : 'passenger'];
    const texture = makeBrandTexture();
    const width = door ? Math.min(0.8, Math.max(0.52, def.length * 0.18)) : Math.min(0.95, def.width * 0.66);
    const height = width * 0.27;
    const material = new MeshBasicMaterial({ map: texture, transparent: true, side: DoubleSide, toneMapped: false, depthWrite: false });
    const decal = new Mesh(new PlaneGeometry(width, height), material);
    decal.name = 'outback-haul-brand-decal';
    decal.userData.keepWhenModelLoaded = true;
    decal.renderOrder = 3;
    if (door) {
      decal.rotation.y = side * Math.PI / 2;
      decal.position.set(side * 0.078, -0.23, -Math.min(0.55, def.length * 0.12));
      door.add(decal);
    } else {
      decal.rotation.y = side * Math.PI / 2;
      const panelEdge = def.quad ? def.width * 0.42 + 0.025 : def.width / 2 + 0.035;
      const panelHeight = def.quad ? def.wheelRadius + 0.39 : def.wheelRadius + 0.95;
      decal.position.set(side * panelEdge, panelHeight, def.quad ? 0.04 : 0);
      group.add(decal);
    }
  }
}

/** The extruded-profile SUV (first vehicle). */
function buildDetailedCar(def) {
  const group = new Group();
  const wheels = [];
  const paintMat = (c) => new MeshPhysicalMaterial({ color: c, roughness: 0.32, metalness: 0.16, clearcoat: 0.42, clearcoatRoughness: 0.22 });
  const body = paintMat(def.color);
  const trim = new MeshStandardMaterial({ color: 0x15171a, roughness: 0.78, metalness: 0.03 });
  const chrome = new MeshStandardMaterial({ color: 0xb9bdc2, roughness: 0.22, metalness: 0.82 });
  const rubber = new MeshStandardMaterial({ color: 0x101010, roughness: 0.96, metalness: 0 });
  const glass = new MeshPhysicalMaterial({ color: 0x16222c, roughness: 0.18, metalness: 0.06, clearcoat: 0.72, clearcoatRoughness: 0.1 });
  const headLight = new MeshBasicMaterial({ color: 0xfff4d6, toneMapped: false });
  const tailLight = new MeshBasicMaterial({ color: 0xff2a1a, toneMapped: false });
  const box = (w, h, d, m, x, y, z) => addBox(group, w, h, d, m, x, y, z);

  const extrude = (profile, depth, material) => {
    const shape = new Shape();
    profile.forEach((p, i) => (i ? shape.lineTo(p[0], p[1]) : shape.moveTo(p[0], p[1])));
    const geo = new ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.09, bevelSegments: 3 });
    geo.rotateY(-Math.PI / 2);
    geo.translate(depth / 2, 0, 0);
    const mesh = new Mesh(geo, material);
    mesh.castShadow = true;
    group.add(mesh);
  };

  // lower body and glasshouse side profiles (z along the car, y up)
  extrude([[-2.1, 0.42], [-2.15, 0.78], [-2.05, 1.08], [-0.2, 1.1], [1.05, 1.1], [1.75, 1], [2.08, 0.9], [2.12, 0.62], [2.05, 0.42]], 1.58, body);
  extrude([[-1.95, 1.06], [-1.55, 1.52], [-1.3, 1.6], [0.45, 1.6], [1, 1.12]], 1.4, glass);
  box(1.5, 0.05, 1.8, trim, 0, 1.71, -0.42); // roof panel
  box(1.86, 0.14, 2, trim, 0, 0.46, 0); // sills
  box(0.95, 0.28, 0.06, trim, 0, 0.74, 2.22); // grille
  box(0.9, 0.07, 0.07, chrome, 0, 0.47, 2.2);
  box(1.5, 0.12, 0.1, trim, 0, 0.5, -2.16); // rear bumper
  box(1.3, 0.08, 0.05, tailLight, 0, 1, -2.2); // tail light bar
  for (const s of [-1, 1]) {
    box(0.5, 0.07, 0.06, headLight, s * 0.62, 0.88, 2.2);
    box(0.12, 0.12, 0.06, headLight, s * 0.72, 0.52, 2.18);
    box(0.35, 0.22, 0.05, tailLight, s * 0.66, 0.95, -2.2);
    box(0.14, 0.1, 0.22, trim, s * 0.98, 1.12, 0.75); // mirrors
    box(0.05, 0.05, 1.6, chrome, s * 0.7, 1.76, -0.5); // roof rails
  }

  const arch = new TorusGeometry(0.46, 0.06, 6, 14, Math.PI).rotateY(Math.PI / 2);
  const tyreGeo = new CylinderGeometry(0.35, 0.35, 0.23, 18).rotateZ(Math.PI / 2);
  const hubGeo = new CylinderGeometry(0.24, 0.24, 0.24, 5).rotateZ(Math.PI / 2);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const wheel = new Group();
      const tyre = new Mesh(tyreGeo, rubber);
      const wheelArch = new Mesh(arch, trim);
      tyre.castShadow = true;
      wheel.add(tyre, new Mesh(hubGeo, chrome));
      wheel.position.set(sx * 0.8, 0.35, sz * 1.31);
      wheelArch.position.set(sx * 0.9, 0.35, sz * 1.31);
      group.add(wheel, wheelArch);
      wheels.push(wheel);
    }
  }
  return { group, wheels, cockpit: null, lamp: null, extOn: undefined };
}

/**
 * Optional: replace the procedural body with a locally optimized, locally mirrored,
 * or upstream GLB. The procedural body remains visible until the replacement parses.
 */
export function tryLoadGlb(def, visual, renderer = null) {
  // Keep procedural geometry visible until a complete local/remote GLB has
  // parsed successfully. This makes vehicle upgrades progressive and resilient.
  const localUrl = new URL(`models/${def.model}.glb`, document.baseURI).href;

  const apply = (gltf) => {
    const model = gltf.scene;
    const box = new Box3().setFromObject(model);
    const size = box.getSize(new Vector3());
    const scaleX = def.width / Math.max(size.x, 0.001);
    const scaleZ = def.length / Math.max(size.z, 0.001);
    const scaleY = Math.min(scaleX, scaleZ);
    // Bind the model's wheels to the physics corners by where they sit, not by their names. If the
    // four wheels cannot be identified cleanly, the procedural wheels stay visible instead.
    model.updateMatrixWorld(true);
    const centre = box.getCenter(new Vector3());
    const corners = orderWheelsByCorner(findWheelNodes(model).map((node) => {
      const c = new Box3().setFromObject(node).getCenter(new Vector3());
      return { node, x: c.x - centre.x, z: c.z - centre.z };
    }));

    const keep = new Set();
    visual.cockpit?.traverse((o) => keep.add(o));
    const keepProceduralWheels = new Set();
    if (!corners) visual.wheels.forEach((w) => w.traverse((o) => keepProceduralWheels.add(o)));
    visual.group.traverse((o) => {
      if (o.isMesh && !keep.has(o) && !keepProceduralWheels.has(o) && !o.userData.keepWhenModelLoaded) {
        o.visible = false; o.userData.hidden = true;
      }
    });

    model.scale.set(scaleX, scaleY, scaleZ);
    model.position.set(-((box.min.x + box.max.x) / 2) * scaleX, -box.min.y * scaleY, -((box.min.z + box.max.z) / 2) * scaleZ);
    model.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    visual.group.add(model);

    if (corners) {
      // The model is scaled by scaleY vertically, so a travel of d metres is d / scaleY in model space.
      // (Dividing by max(scaleX, scaleZ) instead under-travelled the wheels whenever those axes differ.)
      corners.forEach((w) => { w.userData.baseY = w.position.y; w.userData.unit = 1 / scaleY; });
      visual.wheels = corners;
    } else {
      console.info(`[vehicles] ${def.model}: could not identify four wheels in the GLB; keeping procedural wheels.`);
    }
  };

  const load = async () => {
    const loader = createModelLoader(renderer);

    const optimized = await getOptimizedAssetUrl(`vehicles/${def.model}.glb`);
    const sources = [optimized, localUrl, def.modelUrl].filter(Boolean);
    try {
      const gltf = await loadGltfWithFallback(loader, sources);
      if (visual.group.parent) apply(gltf);
    } catch {
      // Optional vehicle models never block the game; procedural mesh remains active.
    }
  };
  void load();
}

