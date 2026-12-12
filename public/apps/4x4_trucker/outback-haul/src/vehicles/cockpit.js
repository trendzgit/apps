import {
  Group, Mesh, BoxGeometry, PlaneGeometry, CylinderGeometry, TorusGeometry, CapsuleGeometry, CircleGeometry, SphereGeometry,
  ExtrudeGeometry, Shape, TubeGeometry, CatmullRomCurve3,
  MeshBasicMaterial, MeshStandardMaterial, CanvasTexture, DoubleSide, SRGBColorSpace, RepeatWrapping, Vector3,
} from 'three';
import { phong } from '../util/materials.js';

const DEG = Math.PI / 180;
// Keep the windshield clear. Raise this above 0 only when a visible tint is explicitly wanted.
const WINDSHIELD_TINT_OPACITY = 0.0;
const TAU = Math.PI * 2;
const AXIS_X = new Vector3(1, 0, 0), AXIS_Y = new Vector3(0, 1, 0), AXIS_Z = new Vector3(0, 0, 1);

/** Instrument cluster canvas: two round dials with a drive-info column between them (aspect 2.5). */
const GW = 800, GH = 320;
/** Infotainment canvas (aspect 2:1): status bar, live map and an app grid. */
const IW = 1024, IH = 512;

/**
 * Three.js layer the interior lives on. CameraRig draws the world first, clears depth, then draws this layer
 * with its own near/far range, so nothing in the world can poke through the dash and the interior keeps
 * good depth precision.
 */
export const COCKPIT_LAYER = 1;

/**
 * Layout. The interior follows a modern compact-SUV cabin: a deep soft-touch dash, one curved panoramic display
 * (digital cluster + infotainment under a single black glass hood), a flat-bottom leather wheel, a thin centre
 * vent strip with the hazard button, a climate / media panel, round side vents, grey fabric pillars and door cards.
 * DASH_DROP is the one number to change if you want more road (bigger) or more dashboard (smaller).
 */
const DASH_DROP = 0.32; // top of the dash below the driver's eye (m)
const BONNET_FALL = 17 * DEG;
/** How far behind the design eye point the camera sits (m), so the wheel is not pushed to the edge of the frame. */
const VIEW_BACK = 0.24;
const VIEW_UP = 0.07;

/**
 * Where the first-person camera sits in vehicle space: on the centre line of the car, like a photo taken from the
 * middle of the cabin (the wheel, cluster and driver's hands stay on the driver's side). The quad is ridden from its centre.
 * Shared by CameraRig and the coverage tests so they always agree.
 */
export const cockpitEye = (def) => [0, def.eye[0] + (def.quad ? 0 : VIEW_UP), def.eye[1] + (def.quad ? 0 : -VIEW_BACK)];

/** Show the driver's gloved hands and forearms on the wheel (off: an empty wheel, as in the reference photo). */
const SHOW_HANDS = false;

const CLUSTER_W = 0.29, CLUSTER_H = 0.116; // aspect 2.5, matches the 800 x 320 canvas
const INFO_W = 0.36, INFO_H = 0.18; // aspect 2, matches the 1024 x 512 canvas
const MAP_PX = 400;

const roundRect = (c, x, y, w, h, r) => {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
};

/** A canvas painted once and wrapped as an sRGB texture. */
const paintedTexture = (w, h, paint) => {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  paint(canvas.getContext('2d'), w, h);
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
};

/** Perforated speaker-grille pattern. */
const grilleTexture = (rx, ry) => {
  const t = paintedTexture(64, 64, (c, w, h) => {
    c.fillStyle = '#1b1c1f'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#060607';
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { c.beginPath(); c.arc(8 + x * 16 + (y % 2) * 8, 8 + y * 16, 3.4, 0, TAU); c.fill(); }
  });
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.set(rx, ry);
  return t;
};

/** Steering-wheel hub badge: a generic wordmark, so no real brand is used. */
const badgeTexture = () => paintedTexture(256, 256, (c, w, h) => {
  c.fillStyle = '#0d0e10'; c.fillRect(0, 0, w, h);
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillStyle = '#eef1f4'; c.font = 'italic 900 46px sans-serif';
  c.fillText('OUTBACK', w / 2, h / 2 - 14);
  c.strokeStyle = '#eef1f4'; c.lineWidth = 5; c.lineCap = 'round';
  c.beginPath(); c.moveTo(52, h / 2 + 12); c.lineTo(w - 52, h / 2 + 12); c.stroke();
  c.fillStyle = '#6b707a'; c.font = '600 20px sans-serif';
  c.fillText('AIRBAG', w / 2, h - 50);
});

/** Climate / media panel: temperature read-out, hard keys and the two knob positions. */
const climateTexture = () => paintedTexture(600, 200, (c, w, h) => {
  c.fillStyle = '#0c0d0f'; c.fillRect(0, 0, w, h);
  const key = (x, y, kw, kh, label) => {
    roundRect(c, x, y, kw, kh, 6); c.fillStyle = '#17191c'; c.fill();
    c.strokeStyle = '#2d3036'; c.lineWidth = 2; c.stroke();
    c.fillStyle = '#c9ccd2'; c.font = 'bold 17px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(label, x + kw / 2, y + kh / 2 + 1);
  };
  ['', 'AUTO', 'A/C', 'OFF'].forEach((l, i) => i && key(14 + (i - 1) * 62, 14, 56, 46, l));
  // teal temperature display
  roundRect(c, 214, 14, 172, 62, 8); c.fillStyle = '#04100f'; c.fill(); c.strokeStyle = '#223a38'; c.lineWidth = 2; c.stroke();
  c.fillStyle = '#58e6d6'; c.font = 'bold 44px monospace'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('21.0', 300, 46);
  c.font = 'bold 16px sans-serif'; c.fillText('AUTO', 360, 26);
  ['F', 'R', 'S'].forEach((l, i) => key(410 + i * 62, 14, 56, 46, l === 'F' ? 'DEF' : l === 'R' ? 'REAR' : 'SYNC'));
  // media row
  ['MAP', 'NAV', '★', '‹ SEEK', 'TRACK ›', 'RADIO', 'MEDIA', 'SETUP'].forEach((l, i) => key(76 + i * 56, 132, 52, 48, l));
});

/** Weight-balanced extruded side profile (z, y pairs) running the full width of the dash. */
const extrudeProfile = (pts, depth, material) => {
  const shape = new Shape();
  pts.forEach(([z, y], i) => (i ? shape.lineTo(z, y) : shape.moveTo(z, y)));
  shape.closePath();
  const geo = new ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  geo.rotateY(-Math.PI / 2); // shape x -> vehicle z, extrusion -> vehicle x
  geo.translate(depth / 2, 0, 0);
  return new Mesh(geo, material);
};

/** Solid curved band (plan-view arc about centre (cx, cz)) extruded upward: the panoramic display hood. */
const arcBand = (cx, cz, rIn, rOut, a0, a1, height, material) => {
  const shape = new Shape();
  const steps = 28;
  const pt = (r, a) => [cx + r * Math.sin(a), -(cz + r * Math.cos(a))];
  for (let i = 0; i <= steps; i++) { const [x, y] = pt(rIn, a0 + ((a1 - a0) * i) / steps); if (i) shape.lineTo(x, y); else shape.moveTo(x, y); }
  for (let i = steps; i >= 0; i--) { const [x, y] = pt(rOut, a0 + ((a1 - a0) * i) / steps); shape.lineTo(x, y); }
  shape.closePath();
  const geo = new ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2); // shape y -> -z, extrusion -> up
  return new Mesh(geo, material);
};

/** Small round glyphs for the app grid on the infotainment screen. */
const glyph = (c, kind, x, y, r) => {
  c.strokeStyle = '#c3a5ff'; c.fillStyle = '#c3a5ff'; c.lineWidth = 4; c.lineJoin = 'round'; c.lineCap = 'round';
  c.beginPath();
  if (kind === 'map') {
    c.moveTo(x, y - r); c.lineTo(x + r * 0.8, y + r * 0.8); c.lineTo(x, y + r * 0.35); c.lineTo(x - r * 0.8, y + r * 0.8); c.closePath();
  } else if (kind === 'nav') {
    c.arc(x, y, r, 0, TAU); c.moveTo(x + r * 0.45, y - r * 0.45); c.lineTo(x + r * 0.12, y + r * 0.12); c.lineTo(x - r * 0.45, y + r * 0.45); c.lineTo(x - r * 0.12, y - r * 0.12); c.closePath();
  } else if (kind === 'phone') {
    roundRect(c, x - r * 0.55, y - r, r * 1.1, r * 2, 8); c.moveTo(x - r * 0.15, y + r * 0.72); c.lineTo(x + r * 0.15, y + r * 0.72);
  } else if (kind === 'radio') {
    c.arc(x, y, r * 0.3, 0, TAU); c.moveTo(x + r * 0.68, y); c.arc(x, y, r * 0.68, 0, TAU);
    c.moveTo(x + r, y); c.arc(x, y, r, -0.5, 0.5); c.moveTo(x - r * Math.cos(0.5), y - r * Math.sin(0.5)); c.arc(x, y, r, Math.PI - 0.5, Math.PI + 0.5);
  } else if (kind === 'climate') {
    c.arc(x, y, r * 0.16, 0, TAU);
    for (let i = 0; i < 3; i++) { const a = (i * 120 - 90) * DEG; c.moveTo(x + Math.cos(a) * r * 0.16, y + Math.sin(a) * r * 0.16); c.arc(x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5, r * 0.34, a + Math.PI, a + Math.PI + TAU * 0.8); }
  } else { // setup: cog
    c.arc(x, y, r * 0.48, 0, TAU);
    for (let i = 0; i < 8; i++) { const a = i * 45 * DEG; c.moveTo(x + Math.cos(a) * r * 0.62, y + Math.sin(a) * r * 0.62); c.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
  }
  c.stroke();
};

/**
 * First-person interior: a deep soft-touch dashboard under a curved panoramic display (digital instrument cluster +
 * infotainment with the live minimap), a flat-bottom leather steering wheel with button pods and gloved hands, centre
 * vents with a hazard button, climate / media controls, side vents, grey pillars, door cards, black oval wing mirrors and a
 * rectangular rear-view mirror.
 *
 * @param def            vehicle definition
 * @param navDraw  (ctx, size) => void that paints the map for the infotainment screen, or null
 * @param mirrorTextures render-target textures for rear, left and right mirrors
 * @returns Group with userData.update(state, throttle, dt, assist, clock) and userData.wheelRoot
 */
export function createCockpit(def, navDraw, mirrorTextures) {
  // Accept the old single-texture form for compatibility with callers outside this project.
  const mirrors = mirrorTextures?.isTexture ? { rear: mirrorTextures } : (mirrorTextures || {});
  const rearMirrorTexture = mirrors.rear || null;
  const group = new Group();
  const [eyeY, eyeZ] = def.eye;
  const [camX, camY, camZ] = cockpitEye(def); // camera position; eyeY/eyeZ remain the interior layout origin
  const isQuad = !!def.quad;
  const seatX = isQuad ? 0 : 0.36; // left-hand-drive driver position (+X is the vehicle's left side)
  const dark = phong(0x2a2c31, 25), slate = phong(0x40444b, 25), fabric = phong(0x9b9a94, 4);
  const seat = phong(0x23252a, 5), black = phong(0x0d0d0f, 70), paint = phong(def.color, 80);
  const soft = (c) => new MeshStandardMaterial({ color: c, roughness: 0.88, metalness: 0.0 });
  const pad = soft(0x30343a), fascia = soft(0x3b3f45), greyTrim = soft(0x73777d);
  const gloss = phong(0x0b0d11, 220, { metalness: 0.35 });
  const chrome = phong(0xd0d4d8, 120, { metalness: 0.95, roughness: 0.2 }); // picks up the scene's environment map
  const leather = phong(0x131416, 30);
  const baseY = eyeY - DASH_DROP; // top of the dash at its far edge
  const halfW = def.width / 2 - 0.06;

  const box = (w, h, d, mat, x, y, z, rotX = 0) => {
    const m = new Mesh(new BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.x = rotX;
    group.add(m);
    return m;
  };

  // canvases ------------------------------------------------------------------------------------
  const gaugeCanvas = document.createElement('canvas');
  gaugeCanvas.width = GW;
  gaugeCanvas.height = GH;
  const g = gaugeCanvas.getContext('2d');
  const faceCanvas = document.createElement('canvas');
  faceCanvas.width = GW;
  faceCanvas.height = GH;
  const gaugeTex = new CanvasTexture(gaugeCanvas);
  const infoCanvas = document.createElement('canvas');
  infoCanvas.width = IW;
  infoCanvas.height = IH;
  const infoStatic = document.createElement('canvas');
  infoStatic.width = IW;
  infoStatic.height = IH;
  const mapCanvas = document.createElement('canvas');
  mapCanvas.width = mapCanvas.height = MAP_PX;
  const infoTex = new CanvasTexture(infoCanvas);
  for (const t of [gaugeTex, infoTex]) { t.colorSpace = SRGBColorSpace; t.anisotropy = 4; }

  // a flat screen angled toward the driver's eye. Not tone-mapped: displays should stay crisp, not be dulled by ACES.
  const screen = (x, y, z, w, h, tex, extraYaw = 0) => {
    const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ map: tex, toneMapped: false }));
    m.position.set(x, y, z);
    m.rotation.set(Math.atan2(camY - y, z - camZ), Math.PI + extraYaw, 0);
    group.add(m);
    return m;
  };

  let wheelSpin; // the part of the steering wheel/handlebar that rotates
  let placeHands = () => {}; // positions the driver's hands and forearms (cars only)
  if (isQuad) {
    wheelSpin = new Group();
    wheelSpin.position.set(0, eyeY - 0.2, eyeZ + 0.42);
    group.add(wheelSpin);
    wheelSpin.add(new Mesh(new CylinderGeometry(0.014, 0.014, 0.74, 8).rotateZ(Math.PI / 2), dark));
    for (const s of [-1, 1]) {
      const grip = new Mesh(new CylinderGeometry(0.02, 0.02, 0.11, 8).rotateZ(Math.PI / 2), black);
      grip.position.x = s * 0.36;
      wheelSpin.add(grip);
    }
    screen(0, eyeY - 0.12, eyeZ + 0.5, 0.275, 0.11, gaugeTex);
  } else {
    const baseZ = eyeZ + 1.0; // windscreen base at the cowl
    const topZ = eyeZ + 0.74; // increased SUV-style rake: upper edge sits farther back into the cabin
    const topY = eyeY + 0.66; // raise the upper rim slightly without crowding the road view
    const midZ = (topZ + baseZ) / 2;
    const pillarY0 = baseY - 0.14; // pillars start inside the cowl, so they never float above the dash line
    const windshieldLean = Math.atan2(baseZ - topZ, topY - pillarY0);
    const glassLen = Math.hypot(topY - pillarY0, topZ - baseZ);
    /** a slim square bar from a to b */
    const bar = (t, a, b, material) => {
      const m = new Mesh(new BoxGeometry(t, t, a.distanceTo(b)), material);
      m.position.copy(a).add(b).multiplyScalar(0.5);
      group.add(m);
      m.lookAt(b);
      return m;
    };
    const eye = new Vector3(camX, camY, camZ);
    /** parts built with local +z toward the driver (vents, buttons) */
    const facing = (x, y, z) => { const o = new Group(); o.position.set(x, y, z); group.add(o); o.lookAt(eye); return o; };

    // --- dashboard body: deep soft-touch dash whose top rises gently toward the driver ----------------------------
    const dashDepth = 2 * halfW - 0.05;
    const dash = extrudeProfile([
      [1.08, 0.0], [0.95, 0.012], [0.8, 0.03], [0.76, 0.02], [0.74, -0.1], [0.72, -0.3], [0.78, -0.55], [1.0, -0.6], [1.08, -0.6],
    ], dashDepth, pad);
    dash.position.set(0, baseY, eyeZ);
    group.add(dash);
    const padSlope = Math.atan2(0.03, 0.28);
    // speaker grille set into the top of the dash
    const grille = new Mesh(new PlaneGeometry(0.5, 0.07), new MeshBasicMaterial({ map: grilleTexture(8, 1), toneMapped: false, color: 0x8a8a8a }));
    grille.position.set(0, baseY + 0.0185, eyeZ + 0.94);
    grille.rotation.x = -Math.PI / 2 + padSlope;
    group.add(grille);
    box(2 * halfW - 0.3, 0.008, 0.02, paint, 0, baseY + 0.001, eyeZ + 1.02); // body-colour trim at the windscreen base
    // soft-grey trim band across the passenger side of the dash with a chrome line under it, as on the reference
    box(0.7, 0.05, 0.03, greyTrim, -0.4, baseY - 0.105, eyeZ + 0.74);
    box(0.7, 0.003, 0.034, soft(0x8c9298), -0.4, baseY - 0.133, eyeZ + 0.74);
    box(0.62, 0.004, 0.03, pad, -0.38, baseY - 0.2, eyeZ + 0.73); // glovebox seam
    // lower dash fascia in a slightly lighter charcoal
    box(2 * halfW - 0.05, 0.22, 0.012, fascia, 0, baseY - 0.4, eyeZ + 0.735);

    // --- panoramic display: one curved black glass hood with the cluster and the infotainment screen in it -----------
    const ARC_R = 2.4, ARC_CZ = eyeZ - 1.7, ARC_CX = camX; // the arc is centred behind the camera, so it faces the viewer
    const onArc = (x) => { const phi = Math.asin((x - ARC_CX) / ARC_R); return { x, z: ARC_CZ + ARC_R * Math.cos(phi), phi }; };
    const screenY = baseY + 0.005;
    const bandH = INFO_H + 0.03;
    // The cluster sits right in front of the driver; the infotainment screen is centred on the car's centre line.
    const CLUSTER_X = seatX - 0.05, INFO_X = -0.04;
    const minScreenX = Math.min(CLUSTER_X - CLUSTER_W / 2, INFO_X - INFO_W / 2) - 0.05;
    const maxScreenX = Math.max(CLUSTER_X + CLUSTER_W / 2, INFO_X + INFO_W / 2) + 0.05;
    const phiMin = Math.asin((minScreenX - ARC_CX) / ARC_R), phiMax = Math.asin((maxScreenX - ARC_CX) / ARC_R);
    // The hood is tilted back like the screens (which face the driver's eye), so the glass is never buried in it.
    const tiltZ = eyeZ + 0.67;
    const hoodPivot = new Group();
    hoodPivot.position.set(0, screenY, tiltZ);
    hoodPivot.rotation.x = Math.atan2(camY - screenY, tiltZ - camZ);
    group.add(hoodPivot);
    const hood = arcBand(ARC_CX, ARC_CZ, ARC_R + 0.02, ARC_R + 0.14, phiMin, phiMax, bandH, gloss); // glass face sits just behind the screens
    hood.position.set(0, -bandH / 2 - 0.005, -tiltZ);
    hoodPivot.add(hood);
    {
      const c = onArc(CLUSTER_X);
      screen(c.x, screenY, c.z - 0.004, CLUSTER_W, CLUSTER_H, gaugeTex, c.phi);
      const i = onArc(INFO_X);
      screen(i.x, screenY, i.z - 0.004, INFO_W, INFO_H, infoTex, i.phi);
    }

    // --- centre stack: thin vent strip with the hazard button, climate / media panel, start button -----------------
    {
      const vz = eyeZ + 0.72;
      box(0.34, 0.045, 0.03, black, 0, baseY - 0.185, vz + 0.005);
      for (const dy of [-0.008, 0.008]) box(0.14, 0.005, 0.012, chrome, 0.09, baseY - 0.185 + dy, vz - 0.012);
      for (const dy of [-0.008, 0.008]) box(0.14, 0.005, 0.012, chrome, -0.09, baseY - 0.185 + dy, vz - 0.012);
      box(0.05, 0.05, 0.02, dark, 0, baseY - 0.185, vz - 0.008);
      const hazard = new Mesh(new CircleGeometry(0.013, 3), new MeshBasicMaterial({ color: 0xff2b1f, toneMapped: false, side: DoubleSide }));
      const hz = facing(0, baseY - 0.185, vz - 0.02);
      hazard.rotation.z = Math.PI / 2;
      hz.add(hazard);
      // climate + media panel, and two rotary knobs on its lower corners
      const py = baseY - 0.3, pz = eyeZ + 0.725;
      screen(0, py, pz, 0.3, 0.1, climateTexture());
      for (const kx of [-0.158, 0.158]) {
        const k = facing(kx, baseY - 0.345, pz - 0.004);
        const knob = new Mesh(new CylinderGeometry(0.019, 0.021, 0.02, 20).rotateX(Math.PI / 2), chrome);
        knob.position.z = 0.0;
        k.add(knob);
      }
      // engine start / stop, between the driver and the centre stack
      const st = facing(seatX - 0.16, baseY - 0.265, pz - 0.006);
      st.add(new Mesh(new CylinderGeometry(0.022, 0.022, 0.014, 20).rotateX(Math.PI / 2), phong(0x3a3d42, 40)));
      const ring = new Mesh(new TorusGeometry(0.016, 0.0022, 6, 20), new MeshBasicMaterial({ color: 0xff3b2f, toneMapped: false }));
      ring.position.z = -0.009;
      st.add(ring);
      // gear selector on the tunnel
      box(0.2, 0.08, 0.2, black, 0, baseY - 0.4, eyeZ + 0.5);
      const knob = new Mesh(new SphereGeometry(0.028, 14, 10), leather);
      knob.position.set(0, baseY - 0.34, eyeZ + 0.5);
      knob.scale.y = 1.3;
      group.add(knob);
    }

    // --- round side vents with chrome rims at both ends of the dash -----------------------------------------------
    for (const s of [-1, 1]) {
      const v = facing(s * (halfW - 0.11), baseY - 0.07, eyeZ + 0.755);
      const rim = new Mesh(new TorusGeometry(0.052, 0.006, 8, 28), chrome);
      v.add(rim);
      const disc = new Mesh(new CircleGeometry(0.05, 24), black);
      disc.position.z = -0.002;
      v.add(disc);
      for (const dy of [-0.024, -0.008, 0.008, 0.024]) {
        const louvre = new Mesh(new BoxGeometry(0.09 * Math.sqrt(1 - (dy / 0.05) ** 2), 0.005, 0.006), phong(0x30343a, 40));
        louvre.position.set(0, dy, 0.0);
        v.add(louvre);
      }
    }

    // --- column shroud ------------------------------------------------------------------------------
    box(0.24, 0.1, 0.13, dark, seatX, eyeY - 0.38, eyeZ + 0.56); // steering column shroud

    // --- rear-view mirror with its sensor pod, hung from the rim --------------------------------------------------
    // Tuck the rear-view mirror just below the upper windshield rim, clear of the road's centre view.
    const mirrorY = topY - 0.145, mirrorZ = topZ + 0.035;
    box(0.2, 0.07, 0.1, black, 0, topY - 0.045, topZ - 0.05); // overhead sensor pod
    box(0.05, 0.03, 0.005, gloss, 0, topY - 0.05, topZ - 0.103); // lens window
    bar(0.025, new Vector3(0, mirrorY + 0.045, mirrorZ + 0.015), new Vector3(0, topY - 0.035, topZ + 0.015), dark); // short upper stalk
    // Rounded-rectangle rear-view mirror housing and glass (the render target shows what is behind).
    // The shape is extruded toward the driver so its edge reads as a slim black bezel rather than a flat card.
    const roundedRect = (w, h, r, depth) => {
      const shape = new Shape();
      const x = -w / 2, y = -h / 2;
      shape.moveTo(x + r, y);
      shape.lineTo(x + w - r, y); shape.quadraticCurveTo(x + w, y, x + w, y + r);
      shape.lineTo(x + w, y + h - r); shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      shape.lineTo(x + r, y + h); shape.quadraticCurveTo(x, y + h, x, y + h - r);
      shape.lineTo(x, y + r); shape.quadraticCurveTo(x, y, x + r, y);
      return new ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 8 });
    };
    const mirrorRotation = [Math.atan2(camY - mirrorY, mirrorZ - camZ), Math.PI, 0];
    const housing = new Mesh(roundedRect(0.32, 0.115, 0.022, 0.035), dark);
    housing.position.set(0, mirrorY, mirrorZ + 0.01);
    housing.rotation.set(...mirrorRotation);
    group.add(housing);
    const mirror = new Mesh(
      roundedRect(0.292, 0.087, 0.017, 0.002),
      new MeshBasicMaterial(rearMirrorTexture ? { map: rearMirrorTexture, toneMapped: false, side: DoubleSide } : { color: 0x1c2630, toneMapped: false, side: DoubleSide }),
    );
    mirror.scale.x = -1; // flipped so the picture reads like a real mirror
    mirror.position.set(0, mirrorY, mirrorZ - 0.026); // slightly ahead of the housing's front lip
    mirror.rotation.set(...mirrorRotation);
    group.add(mirror);
    // Body-colour roof cap and short roof section. It begins just behind the windshield header so
    // only a narrow band (about 5% at the top of the view) enters the driver's sightline.
    const roofWidth = 2 * (halfW + 0.2);
    box(roofWidth, 0.08, 0.39, paint, 0, topY + 0.10, topZ - 0.22); // exterior roof skin
    box(roofWidth - 0.08, 0.018, 0.34, phong(0x24272c, 12), 0, topY + 0.05, topZ - 0.23); // cabin headliner
    box(roofWidth, 0.046, 0.052, phong(0x2b2d31, 8), 0, topY - 0.002, topZ + 0.004); // inner windshield header
    box(roofWidth - 0.03, 0.05, 0.065, paint, 0, topY + 0.04, topZ - 0.005); // painted roof leading lip
    for (const s of [-1, 1]) {
      const near = s === Math.sign(seatX); // the A pillar next to the driver is the thicker one
      const t = near ? 0.075 : 0.06;
      // A pillar: a grey-trimmed leaning post up to the headliner, then a roof rail running back above the side window
      const foot = new Vector3(s * (halfW - 0.01), pillarY0, baseZ), crown = new Vector3(s * (halfW + 0.2), topY, topZ);
      bar(t, foot, crown, fabric);
      bar(0.05, crown, new Vector3(s * (halfW + 0.26), topY - 0.04, eyeZ + 0.1), phong(0x2b2d31, 6));
      box(0.06, 0.4, 0.08, dark, s * halfW, baseY + 0.2, eyeZ - 0.3); // B pillar (behind the driver)
      // door card: dark upper shoulder with a chrome line, grey lower card, armrest, speaker grille, switch pack
      box(0.06, 0.62, 1.7, slate, s * halfW, baseY - 0.33, eyeZ + 0.05);
      box(0.075, 0.028, 1.7, black, s * halfW, baseY - 0.034, eyeZ + 0.05);
      box(0.078, 0.004, 1.7, soft(0x8c9298), s * halfW, baseY - 0.018, eyeZ + 0.05);
      box(0.1, 0.035, 1.2, dark, s * halfW, baseY - 0.11, eyeZ - 0.05); // armrest
      const spk = new Mesh(new PlaneGeometry(0.17, 0.12), new MeshBasicMaterial({ map: grilleTexture(3, 2), toneMapped: false, color: 0x8a8a8a }));
      spk.position.set(s * (halfW - 0.032), baseY - 0.2, eyeZ + 0.5);
      spk.rotation.y = -s * Math.PI / 2;
      group.add(spk);
      box(0.04, 0.025, 0.18, black, s * (halfW - 0.04), baseY - 0.085, eyeZ + 0.05); // window switches
      for (let i = 0; i < 4; i++) box(0.012, 0.008, 0.025, chrome, s * (halfW - 0.058), baseY - 0.085, eyeZ - 0.02 + i * 0.045);
      // wing mirror: black oval shell with a reflective face toward the driver, on the door's front corner
      const wm = new Group();
      wm.position.set(s * (halfW + 0.15), baseY + 0.02, baseZ - 0.28);
      wm.rotation.y = s * 8 * DEG;
      wm.rotation.z = s * 4 * DEG; // a slight hand-set tilt, like the older oval mirror reference
      group.add(wm);
      const shell = new Mesh(new CylinderGeometry(1, 1, 0.06, 40).rotateX(Math.PI / 2), black); // broad horizontal black oval shell
      shell.scale.set(0.088, 0.047, 1);
      wm.add(shell);
      const sideTexture = s > 0 ? mirrors.left : mirrors.right;
      const glass = new Mesh(
        new CircleGeometry(1, 48),
        new MeshBasicMaterial(sideTexture
          ? { map: sideTexture, toneMapped: false, side: DoubleSide }
          : { color: 0x8fa6bd, toneMapped: false, side: DoubleSide }),
      );
      // Reverse the horizontal image as a real reflective mirror does.
      glass.scale.set(-0.078, 0.0385, 1);
      glass.position.z = -0.0305;
      glass.rotation.y = Math.PI; // faces the driver
      wm.add(glass);
      const arm = new Mesh(new BoxGeometry(0.1, 0.02, 0.05), black);
      arm.position.set(-s * 0.075, -0.045, 0.02);
      wm.add(arm);
    }
    // bonnet: starts just ahead of the dash and falls away steeply, so the road shows right up to the nose
    const bonnetStart = baseZ + 0.1;
    const bonnetRun = def.length / 2 - 0.1 - bonnetStart;
    if (bonnetRun > 0.05) {
      box(
        def.width - 0.25, 0.08, bonnetRun / Math.cos(BONNET_FALL), paint,
        0, baseY - 0.035 - (Math.tan(BONNET_FALL) * bonnetRun) / 2, bonnetStart + bonnetRun / 2, BONNET_FALL,
      );
    }
    box(2 * halfW, 0.03, 2.4, dark, 0, baseY - 0.6, eyeZ); // floor
    box(0.26, 0.25, 0.9, slate, 0, baseY - 0.45, eyeZ + 0.1); // centre tunnel
    box(0.5, 0.12, 0.5, seat, -seatX, baseY - 0.42, eyeZ - 0.15); // passenger seat
    box(0.5, 0.62, 0.12, seat, -seatX, baseY - 0.1, eyeZ - 0.42);
    box(0.26, 0.16, 0.1, seat, -seatX, baseY + 0.3, eyeZ - 0.42);

    // Light neutral-white windscreen tint: visible against the sky, but still transparent for road visibility.
    const glassPane = new Mesh(
      new PlaneGeometry(2 * halfW - 0.1, glassLen),
      new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: WINDSHIELD_TINT_OPACITY, depthWrite: false, side: DoubleSide }),
    );
    glassPane.name = 'cockpit-windshield-clear-pane';
    glassPane.visible = WINDSHIELD_TINT_OPACITY > 0; // zero opacity means no windshield overlay is drawn
    glassPane.position.set(0, (pillarY0 + topY) / 2, midZ);
    // Match the glass to the A-pillars: its upper edge leans rearward into the cabin.
    glassPane.rotation.set(windshieldLean, Math.PI, 0);
    group.add(glassPane);

    // --- steering wheel: flat-bottom leather rim, three spokes with button pods, badge hub -------------------------
    // wheelRoot is hidden as a whole in the dashboard camera.
    const big = def.length > 6; // trucks get a slightly larger, more upright wheel
    const R = big ? 0.195 : 0.185; // rim radius
    const tilt = big ? 0.3 : 0.42; // top of the wheel leans away from the driver
    const yaw = 12 * DEG; // left-hand-drive wheel angles slightly inward toward the centred camera
    const hub = new Vector3(seatX, eyeY - (big ? 0.37 : 0.335), eyeZ + 0.45);
    const wheelRoot = new Group();
    group.add(wheelRoot);
    const column = new Group();
    column.position.copy(hub);
    column.rotation.order = 'YXZ';
    column.rotation.set(tilt, yaw, 0);
    wheelRoot.add(column);
    wheelSpin = new Group();
    column.add(wheelSpin);
    const rimPts = [];
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * TAU;
      rimPts.push(new Vector3(Math.cos(a) * R, Math.max(Math.sin(a) * R, -R * 0.8), 0)); // flat bottom
    }
    wheelSpin.add(new Mesh(new TubeGeometry(new CatmullRomCurve3(rimPts, true, 'centripetal'), 144, 0.0175, 10, true), leather));
    const hubBody = new Mesh(new CylinderGeometry(0.05, 0.058, 0.03, 28).rotateX(Math.PI / 2), black);
    hubBody.position.z = 0.012;
    wheelSpin.add(hubBody);
    const badge = new Mesh(new PlaneGeometry(0.084, 0.084), new MeshStandardMaterial({ map: badgeTexture(), roughness: 0.5, metalness: 0.2 }));
    badge.position.z = -0.0035;
    badge.rotation.y = Math.PI;
    wheelSpin.add(badge);
    const podMat = phong(0x2e3136, 20);
    for (const s of [-1, 1]) { // side spokes drooping slightly to the rim, each with a chrome edge and a pod of buttons
      const len = R - 0.045, d = 0.045 + len / 2;
      const arm = new Mesh(new BoxGeometry(len, 0.052, 0.014), black);
      arm.position.set(s * d * Math.cos(8 * DEG), -d * Math.sin(8 * DEG), 0.012);
      arm.rotation.z = -s * 8 * DEG;
      wheelSpin.add(arm);
      const edge = new Mesh(new BoxGeometry(len, 0.005, 0.004), chrome);
      edge.position.set(0, 0.0275, -0.003);
      arm.add(edge);
      for (const [bx, by, bw, bh] of [[-0.3, 0.01, 0.2, 0.018], [-0.3, -0.012, 0.2, 0.018], [0.08, 0.01, 0.14, 0.018], [0.08, -0.012, 0.14, 0.018]]) {
        const b = new Mesh(new BoxGeometry(len * bw, bh, 0.003), podMat);
        b.position.set(-len * bx, by, -0.0045);
        arm.add(b);
      }
    }
    const down = new Mesh(new BoxGeometry(0.064, R * 0.8 - 0.045, 0.014), black);
    down.position.set(0, -(0.045 + (R * 0.8 - 0.045) / 2), 0.012);
    wheelSpin.add(down);

    // Gloved hands, relaxed just below 9 and 3 o'clock, slid along the rim as the wheel turns; the forearms drop away
    // below the frame.
    const glove = phong(0x1b1c1f, 22), sleeve = phong(0x2b2f36, 12);
    const HAND = 0.8; // hand scale
    const WRIST = new Vector3(0.075 * HAND, 0, -0.016 * HAND); // wrist point in a hand's local frame (+x = radially outward)
    const GRIP = -6 * DEG; // hands sit just below the horizontal diameter
    const arms = SHOW_HANDS ? [-1, 1].map((s) => {
      const holder = new Group(); // sits on the rim; local +x points radially outward
      holder.scale.setScalar(HAND);
      column.add(holder);
      const back = new Mesh(new BoxGeometry(0.06, 0.092, 0.03), glove);
      back.position.set(0.045, 0, -0.016);
      holder.add(back);
      for (const y of [-0.033, -0.011, 0.011, 0.033]) { // fingers curl over the rim toward the hub
        const f = new Mesh(new CapsuleGeometry(0.0105, 0.05, 4, 8).rotateZ(Math.PI / 2), glove);
        f.position.set(0.0, y, -0.012);
        holder.add(f);
      }
      const thumb = new Mesh(new CapsuleGeometry(0.012, 0.04, 4, 8), glove);
      thumb.position.set(0.005, 0.062 * s, -0.03);
      holder.add(thumb);
      const forearm = new Mesh(new CylinderGeometry(0.03, 0.04, 1, 10), sleeve);
      wheelRoot.add(forearm);
      return { s, holder, forearm, elbow: new Vector3(seatX + s * 0.3, eyeY - 0.56, eyeZ - 0.02) };
    }) : [];
    const wrist = new Vector3(), dir = new Vector3();
    placeHands = (wheelAngle) => {
      for (const a of arms) {
        const phi = (a.s > 0 ? GRIP : Math.PI - GRIP) + wheelAngle * 0.35;
        a.holder.position.set(Math.cos(phi) * R, Math.sin(phi) * R, 0);
        a.holder.rotation.z = phi;
        // wrist in vehicle space (column-local -> tilt -> hub), then a cylinder from there to the elbow
        wrist.copy(WRIST).applyAxisAngle(AXIS_Z, phi).add(a.holder.position).applyAxisAngle(AXIS_X, tilt).applyAxisAngle(AXIS_Y, yaw).add(hub);
        dir.copy(a.elbow).sub(wrist);
        const len = dir.length();
        a.forearm.position.copy(wrist).addScaledVector(dir, 0.5);
        a.forearm.quaternion.setFromUnitVectors(AXIS_Y, dir.divideScalar(len));
        a.forearm.scale.y = len;
      }
    };
    placeHands(0);
    group.userData.wheelRoot = wheelRoot;
  }

  // --- instrument cluster -----------------------------------------------------------------------
  const maxKmh = Math.ceil((def.topSpeed * 3.6 * 1.15) / 20) * 20;
  const DIAL_R = 128;
  const DIALS = [{ cx: 150, cy: 160 }, { cx: 650, cy: 160 }];
  const ang = (f) => (-225 + 270 * f) * DEG; // 0 = bottom-left, sweeping clockwise over the top to bottom-right

  // static faces: dark glass, thin bezels, numerals, ticks, red zone, labels and the drive-info column
  const paintDial = (ctx, { cx, cy }, { max, step, minor, red, label }) => {
    const bez = ctx.createLinearGradient(cx - DIAL_R, cy - DIAL_R, cx + DIAL_R, cy + DIAL_R);
    bez.addColorStop(0, '#c9d2dc'); bez.addColorStop(0.5, '#4a525b'); bez.addColorStop(1, '#aab4be');
    ctx.fillStyle = bez;
    ctx.beginPath(); ctx.arc(cx, cy, DIAL_R, 0, TAU); ctx.fill();
    const face = ctx.createRadialGradient(cx, cy - 20, 10, cx, cy, DIAL_R - 5);
    face.addColorStop(0, '#12181f'); face.addColorStop(1, '#040608');
    ctx.fillStyle = face;
    ctx.beginPath(); ctx.arc(cx, cy, DIAL_R - 5, 0, TAU); ctx.fill();
    if (red !== undefined) {
      ctx.strokeStyle = '#d02a22'; ctx.lineWidth = 8;
      ctx.beginPath(); ctx.arc(cx, cy, DIAL_R - 18, ang(red / max), ang(1)); ctx.stroke();
    }
    ctx.strokeStyle = ctx.fillStyle = '#e8edf2';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = 'bold 21px sans-serif';
    const n = Math.round(max / minor);
    for (let i = 0; i <= n; i++) {
      const v = i * minor, a = ang(v / max), cos = Math.cos(a), sin = Math.sin(a);
      const major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
      ctx.lineWidth = major ? 3.5 : 1.6;
      const r0 = major ? DIAL_R - 38 : DIAL_R - 30, r1 = DIAL_R - 24;
      ctx.beginPath(); ctx.moveTo(cx + cos * r0, cy + sin * r0); ctx.lineTo(cx + cos * r1, cy + sin * r1); ctx.stroke();
      if (major) ctx.fillText(String(v), cx + cos * (DIAL_R - 58), cy + sin * (DIAL_R - 58));
    }
    ctx.font = '600 17px sans-serif'; ctx.fillStyle = '#8fb8d8';
    ctx.fillText(label, cx, cy + 52);
  };
  {
    const f = faceCanvas.getContext('2d');
    f.fillStyle = '#030405';
    f.fillRect(0, 0, GW, GH);
    paintDial(f, DIALS[0], { max: maxKmh, step: 20, minor: 10, label: 'km/h' });
    paintDial(f, DIALS[1], { max: 8, step: 1, minor: 0.5, red: 6.5, label: 'rpm x1000' });
    f.strokeStyle = '#2a3340'; f.lineWidth = 2;
    f.beginPath(); f.moveTo(310, 86); f.lineTo(490, 86); f.stroke();
    f.fillStyle = '#7f8da0'; f.font = '600 19px sans-serif'; f.textAlign = 'center'; f.textBaseline = 'middle';
    f.fillText('Drive Info', 400, 108);
    f.textAlign = 'left'; f.fillStyle = '#9aa7b8'; f.font = '18px sans-serif';
    f.fillText('Trip', 322, 142); f.fillText('Timer', 322, 172); f.fillText('Avg.', 322, 202);
  }

  const needle = ({ cx, cy }, fraction) => {
    g.save();
    g.translate(cx, cy);
    g.rotate(ang(Math.min(Math.max(fraction, 0), 1.02)));
    g.fillStyle = '#ff5a1f';
    g.beginPath();
    g.moveTo(58, -3.5); g.lineTo(DIAL_R - 24, -1); g.lineTo(DIAL_R - 24, 1); g.lineTo(58, 3.5);
    g.closePath(); g.fill();
    g.restore();
  };
  const arcProgress = ({ cx, cy }, fraction, colour) => {
    g.strokeStyle = colour; g.lineWidth = 5; g.lineCap = 'round';
    g.beginPath(); g.arc(cx, cy, DIAL_R - 9, ang(0), ang(Math.min(Math.max(fraction, 0.004), 1))); g.stroke();
    g.lineCap = 'butt';
  };

  // Driver-assist telltales painted over the dials: a green marker on the speedometer at the cruise set speed, the set
  // speed in the open wedge below the digits, and a lane icon below the drive info (green = steering, amber = needs you).
  const LANE_COLOUR = { active: '#4ce07a', assist: '#4ce07a', override: '#ffbf3a', unavailable: '#ffbf3a', standby: '#7d8590' };
  const drawAssist = ({ cruiseKmh = 0, cruiseActive = false, lka = 'off' }) => {
    const { cx, cy } = DIALS[0];
    if (cruiseKmh > 0) {
      const colour = cruiseActive ? '#4ce07a' : '#7d8590';
      g.fillStyle = colour;
      g.font = 'bold 19px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('CRUISE ' + Math.round(cruiseKmh), cx, cy + 88);
      const a = ang(Math.min(1, cruiseKmh / maxKmh)), cos = Math.cos(a), sin = Math.sin(a);
      g.save();
      g.translate(cx + cos * (DIAL_R - 19), cy + sin * (DIAL_R - 19));
      g.rotate(a);
      g.beginPath(); g.moveTo(10, 0); g.lineTo(-8, -9); g.lineTo(-8, 9); g.closePath();
      g.fillStyle = colour; g.fill();
      g.restore();
    }
    if (lka !== 'off') {
      const colour = LANE_COLOUR[lka] || LANE_COLOUR.standby, x = GW / 2, y = GH - 52;
      g.strokeStyle = colour; g.fillStyle = colour; g.lineWidth = 5; g.lineCap = 'round';
      g.beginPath(); g.moveTo(x - 24, y + 22); g.lineTo(x - 9, y - 28); g.moveTo(x + 24, y + 22); g.lineTo(x + 9, y - 28); g.stroke();
      g.lineWidth = 3; g.setLineDash([7, 7]);
      g.beginPath(); g.moveTo(x, y + 22); g.lineTo(x, y - 24); g.stroke();
      g.setLineDash([]);
      g.lineCap = 'butt';
    }
  };

  // --- infotainment screen: status bar with clock, live map, app grid ----------------------------
  const MAP_BOX = { x: 22, y: 70, w: 470, h: 420 };
  const APPS = [['map', 'Map'], ['nav', 'Navigation'], ['phone', 'Phone'], ['radio', 'Radio'], ['climate', 'Climate'], ['setup', 'Setup']];
  {
    const c = infoStatic.getContext('2d');
    roundRect(c, 0, 0, IW, IH, 30); c.fillStyle = '#05070a'; c.fill();
    c.strokeStyle = '#8b94a3'; c.lineWidth = 3; c.lineCap = 'round'; c.lineJoin = 'round';
    c.beginPath(); c.arc(44, 32, 12, 0, TAU); c.stroke();
    c.beginPath(); c.moveTo(86, 34); c.lineTo(96, 24); c.lineTo(106, 34); c.moveTo(89, 33); c.lineTo(89, 44); c.lineTo(103, 44); c.lineTo(103, 33); c.stroke();
    for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(138, 24 + i * 9); c.lineTo(158, 24 + i * 9); c.stroke(); }
    c.fillStyle = '#ff7a2f'; c.beginPath(); c.arc(IW - 40, 32, 7, 0, TAU); c.fill();
    APPS.forEach(([kind, label], i) => {
      const col = i % 2, row = (i / 2) | 0;
      const cx = 616 + col * 232, cy = 140 + row * 138;
      glyph(c, kind, cx, cy - 12, 28);
      c.fillStyle = '#e9edf3'; c.font = '600 24px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(label, cx, cy + 42);
    });
    roundRect(c, MAP_BOX.x, MAP_BOX.y, MAP_BOX.w, MAP_BOX.h, 22); c.fillStyle = '#16120d'; c.fill();
  }
  const ictx = infoCanvas.getContext('2d');
  const clockLabel = (clock) => {
    const m = /^(\d+):(\d+)/.exec(clock || '');
    if (!m) return '--:--';
    const h = +m[1];
    return ((h % 12) || 12) + ':' + m[2] + (h < 12 ? ' AM' : ' PM');
  };
  const paintInfo = (state, assist, clock) => {
    ictx.drawImage(infoStatic, 0, 0);
    ictx.fillStyle = '#ffffff'; ictx.font = 'bold 32px sans-serif'; ictx.textBaseline = 'middle'; ictx.textAlign = 'center';
    ictx.fillText(clockLabel(clock), IW / 2, 32);
    // map, cropped to the panel
    const { x, y, w, h } = MAP_BOX;
    if (navDraw) navDraw(mapCanvas.getContext('2d'), MAP_PX);
    ictx.save();
    roundRect(ictx, x, y, w, h, 22); ictx.clip();
    const sh = Math.min(MAP_PX, (MAP_PX * h) / w);
    ictx.drawImage(mapCanvas, 0, (MAP_PX - sh) / 2, MAP_PX, sh, x, y, w, h);
    ictx.restore();
    roundRect(ictx, x, y, w, h, 22); ictx.lineWidth = 3; ictx.strokeStyle = '#2b323d'; ictx.stroke();
    // speed chip and assist chips along the bottom of the map
    const chips = [[Math.round(Math.abs(state.v) * 3.6) + ' km/h', '#1d2530', '#ffffff']];
    if (assist?.cruiseKmh > 0) chips.push([`CRUISE ${Math.round(assist.cruiseKmh)}`, assist.cruiseActive ? '#2fbf64' : '#69727e', '#04120a']);
    if (assist && assist.lka !== 'off') chips.push(['LANE', assist.lka === 'active' ? '#2fbf64' : assist.lka === 'standby' ? '#69727e' : '#e0a21f', '#04120a']);
    let cx = x + 14;
    ictx.font = 'bold 26px sans-serif'; ictx.textAlign = 'left';
    for (const [label, bg, fg] of chips) {
      const cw = ictx.measureText(label).width + 26;
      roundRect(ictx, cx, y + h - 54, cw, 40, 20); ictx.fillStyle = bg; ictx.fill();
      ictx.fillStyle = fg; ictx.fillText(label, cx + 13, y + h - 33);
      cx += cw + 10;
    }
  };

  // --- per-frame update ---------------------------------------------------------------------------
  let sinceDraw = 1, shownKmh = 0, shownRpm = 0.12, infoClock = 1, tripM = 0, timerS = 0;
  const GEARS = ['P', 'R', 'N', 'D'];
  group.userData.update = (state, throttle, dt, assist = null, clock = '') => {
    if (isQuad) wheelSpin.rotation.y = state.ss;
    else {
      wheelSpin.rotation.z = -state.ss * 3.2;
      placeHands(wheelSpin.rotation.z);
    }
    tripM += Math.abs(state.v) * dt;
    timerS += dt;
    sinceDraw += dt;
    if (sinceDraw < 0.033) return; // redraw the gauges at ~30 fps
    sinceDraw = 0;

    const kmh = Math.abs(state.v) * 3.6;
    const speedFrac = Math.min(1, Math.abs(state.v) / def.topSpeed);
    const gear = Math.min(4, (speedFrac * 5) | 0);
    let rpm = 0.12 + 0.88 * (speedFrac * 5 - gear);
    if (throttle && speedFrac < 0.05) rpm = 0.5;
    if (state.air) rpm = throttle ? 0.85 : 0.2;

    shownKmh += (kmh - shownKmh) * 0.3;
    shownRpm += (rpm - shownRpm) * 0.3;
    g.drawImage(faceCanvas, 0, 0);
    arcProgress(DIALS[0], shownKmh / maxKmh, '#4fc3ff');
    arcProgress(DIALS[1], shownRpm * 0.9, shownRpm * 0.9 > 6.5 / 8 ? '#ff5148' : '#4fc3ff');
    needle(DIALS[0], shownKmh / maxKmh);
    needle(DIALS[1], shownRpm * 0.9);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#ffffff';
    g.font = 'bold 50px sans-serif';
    g.fillText(Math.round(shownKmh), DIALS[0].cx, DIALS[0].cy + 12);
    g.fillStyle = '#ffcf5a';
    g.font = 'bold 36px sans-serif';
    const driveGear = state.v < -0.5 ? 'R' : Math.abs(state.v) < 0.5 && !throttle ? 'P' : Math.abs(state.v) < 0.5 ? 'N' : 'D';
    g.fillText(driveGear === 'D' ? String(gear + 1) : driveGear, DIALS[1].cx, DIALS[1].cy + 12);
    // gear row and drive info between the dials
    g.font = 'bold 26px sans-serif';
    GEARS.forEach((l, i) => {
      g.fillStyle = l === driveGear ? '#ffffff' : '#46505c';
      g.fillText(l, 340 + i * 40, 50);
    });
    g.font = 'bold 20px sans-serif'; g.textAlign = 'right'; g.fillStyle = '#e8edf2';
    g.fillText((tripM / 1000).toFixed(1) + ' km', 480, 142);
    g.fillText(((timerS / 60) | 0) + ':' + String(timerS % 60 | 0).padStart(2, '0'), 480, 172);
    g.fillText((timerS > 1 ? (tripM / timerS) * 3.6 : 0).toFixed(0) + ' km/h', 480, 202);
    if (assist) drawAssist(assist);
    gaugeTex.needsUpdate = true;
    infoClock += dt;
    if (infoClock > 0.1) { infoClock = 0; paintInfo(state, assist, clock); infoTex.needsUpdate = true; }
  };

  // everything in the interior is drawn by CameraRig's second (cockpit) pass
  group.traverse((o) => o.layers.set(COCKPIT_LAYER));

  return group;
}
