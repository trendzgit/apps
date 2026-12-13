import {
  Group, Mesh, Shape, ExtrudeGeometry, BoxGeometry, TorusGeometry, CylinderGeometry, Box3, Vector3,
  MeshPhysicalMaterial, MeshStandardMaterial, MeshBasicMaterial,
} from 'three';
import { createModelLoader, getOptimizedAssetUrl, loadGltfWithFallback } from '../util/modelAssetLoader.js';
import { findWheelNodes, orderWheelsByCorner } from './wheelOrder.js';
import { lambert } from '../util/materials.js';
import { addVehicleDetail, addLogos } from './vehicleDetail.js';

/** @returns {{group: Group, wheels: Mesh[], cockpit: Group|null, lamp: any, extOn: boolean|undefined}} */
export function createVehicleVisual(def) {
  const visual = def.detailed ? buildDetailedCar(def) : buildBoxVehicle(def);
  visual.doorRig = buildDoorRig(visual.group, def);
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

/** Simple, readable box vehicles (Ute / Truck / Quad). */
function buildBoxVehicle(def) {
  const group = new Group();
  const wheels = [];
  const base = def.wheelRadius + 0.25;
  const W = def.width, L = def.length;
  const c = def.cabin, load = def.load;

  // Same clear-coat paint and tinted glass as the detailed SUV, so every vehicle reads as one family.
  const paint = (col) => new MeshPhysicalMaterial({ color: col, roughness: 0.34, metalness: 0.16, clearcoat: 0.38, clearcoatRoughness: 0.24 });
  const glass = new MeshPhysicalMaterial({ color: 0x1b2a35, roughness: 0.18, metalness: 0.06, clearcoat: 0.7, clearcoatRoughness: 0.1 });
  addBox(group, W, 0.7, L, paint(def.color), 0, base + 0.35, 0);
  addBox(group, W * 0.92, c.height, L * c.length, c.color != null ? lambert(c.color) : glass, 0, base + 0.7 + c.height / 2, L * c.z);
  if (c.height > 0.5) addBox(group, W * 0.94, 0.08, L * c.length, paint(def.color), 0, base + 0.74 + c.height, L * c.z);
  if (load) addBox(group, W * 0.96, load.height, L * load.length, paint(load.color ?? def.color), 0, base + 0.7 + load.height / 2, L * load.z);

  const tyre = lambert(0x1c1c1c);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const wheel = new Mesh(new CylinderGeometry(def.wheelRadius, def.wheelRadius, W * 0.2 + 0.15, 14).rotateZ(Math.PI / 2), tyre);
      wheel.position.set(sx * (W / 2 + 0.02), def.wheelRadius, sz * L * def.wheelFactor);
      wheel.castShadow = true;
      group.add(wheel);
      wheels.push(wheel);
    }
  }
  const logos = addVehicleDetail(group, def, wheels);
  return { group, wheels, cockpit: null, lamp: null, extOn: undefined, logos };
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
  const logos = addLogos(group, def, 0.76, 2.265, -2.255);
  return { group, wheels, cockpit: null, lamp: null, extOn: undefined, logos };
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
    for (const l of visual.logos || []) l.position.set(0, l.userData.glb.y, l.userData.glb.z); // seat the emblems on the model's nose and tail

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

