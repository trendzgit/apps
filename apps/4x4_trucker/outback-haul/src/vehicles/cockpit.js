import {
  Group, Mesh, BoxGeometry, PlaneGeometry, CylinderGeometry, TorusGeometry, CapsuleGeometry, SphereGeometry,
  MeshBasicMaterial, CanvasTexture, DoubleSide, SRGBColorSpace, Vector3,
} from 'three';
import { phong } from '../util/materials.js';

const DEG = Math.PI / 180;
const AXIS_X = new Vector3(1, 0, 0), AXIS_Y = new Vector3(0, 1, 0), AXIS_Z = new Vector3(0, 0, 1);

/** Wide digital instrument panel, matching a modern SUV's landscape cluster. */
const GW = 960, GH = 320;

/**
 * Three.js layer the interior lives on. CameraRig draws the world first, clears depth, then draws this layer
 * with its own near/far range, so nothing in the world can poke through the dash and the interior keeps
 * good depth precision.
 */
export const COCKPIT_LAYER = 1;

/**
 * Modern two-tone SUV interior, with the dash kept low enough to retain a clear trail view. The cockpit is modelled
 * as a second camera layer so the dashboard stays crisp while the terrain remains visible through the windscreen.
 */
const DASH_DROP = 0.53;
/** Bonnet slope (rad). A bonnet that falls away from the cowl keeps the road visible; a flat slab did not. */
const BONNET_FALL = 17 * DEG;
/** Gentle downward rake across the dash top. */
const DASH_SLOPE = Math.atan2(0.05, 0.5);

/** Main centre display and the wide digital gauge cluster. */
const NAV_W = 1280, NAV_H = 384;
const INTERIOR_STRETCH = 1.02;
const NAV_MAP_SIZE = 320;
const CLUSTER_W = 0.43, CLUSTER_H = 0.145;

/**
 * First-person SUV cabin: two-tone layered dashboard, wide digital instrument and infotainment displays, padded doors,
 * centre vents and climate controls, steering wheel with animated hands, wing mirrors, and a live rear-view mirror.
 *
 * @param def            vehicle definition
 * @param navDraw  (ctx, size) => void that paints the map for the dashboard screen, or null
 * @param mirrorTexture  render-target texture for the rear-view mirror, or null (low quality)
 * @returns Group with userData.update(state, throttle, dt, assist) and userData.wheelRoot
 */
export function createCockpit(def, navDraw, mirrorTexture) {
  const group = new Group();
  const [eyeY, eyeZ] = def.eye;
  const isQuad = !!def.quad;
  const seatX = isQuad ? 0 : -0.36; // driver's lateral offset
  const dark = phong(0x202328, 28), slate = phong(0x34383d, 28), light = phong(0xaaaeb1, 12);
  const seat = phong(0x202226, 8), black = phong(0x0b0d10, 78), paint = phong(def.color, 80);
  const chrome = phong(0xc9cdd1, 120, { metalness: 0.92, roughness: 0.22 });
  const fascia = phong(0x72777b, 24), fasciaDark = phong(0x42474d, 32);
  const gloss = phong(0x101317, 88), vent = phong(0x15191e, 58), red = phong(0xc7272d, 34);
  const leather = phong(0x151619, 38);
  const baseY = eyeY - DASH_DROP; // top of the dash
  const halfW = def.width / 2 - 0.06;

  const box = (w, h, d, mat, x, y, z, rotX = 0) => {
    const m = new Mesh(new BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.x = rotX;
    group.add(m);
    return m;
  };

  // Landscape digital instrument cluster. Its canvas is repainted with speed, gear, RPM and assist state.
  const gaugeCanvas = document.createElement('canvas');
  gaugeCanvas.width = GW;
  gaugeCanvas.height = GH;
  const gaugeTex = new CanvasTexture(gaugeCanvas);
  // Wide integrated infotainment display with a square live map area
  const navCanvas = document.createElement('canvas');
  navCanvas.width = NAV_W; navCanvas.height = NAV_H;
  const mapCanvas = document.createElement('canvas');
  mapCanvas.width = mapCanvas.height = NAV_MAP_SIZE;
  const navTex = navDraw ? new CanvasTexture(navCanvas) : null;
  for (const t of [gaugeTex, navTex]) {
    if (!t) continue;
    t.colorSpace = SRGBColorSpace; // canvases hold sRGB colours
    t.anisotropy = 4;
  }

  // a flat screen angled toward the driver's eye. Not tone-mapped: displays should stay crisp, not be dulled by ACES.
  const screen = (x, y, z, w, h, tex, extraYaw = 0) => {
    const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ map: tex, toneMapped: false }));
    m.position.set(x, y, z);
    m.rotation.set(Math.atan2(eyeY - y, z - eyeZ), Math.PI + extraYaw, 0);
    group.add(m);
    return m;
  };

  let wheelSpin; // the part of the steering wheel/handlebar that rotates
  let placeHands = () => {}; // positions the driver's hands and forearms (cars only)
  const wheelControlIndicators = {};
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
    const baseZ = eyeZ + 0.94; // lower edge of the windscreen
    const topZ = eyeZ + 1.04; // push the header toward the roofline, away from the driver's sightline
    const topY = eyeY + 0.57;
    const midZ = (topZ + baseZ) / 2;
    const pillarY0 = baseY - 0.14; // the pillars start inside the cowl, so they never float above the dash line
    const slope = Math.atan2(topY - pillarY0, topZ - baseZ);
    const glassLen = Math.hypot(topY - pillarY0, topZ - baseZ);
    /** a slim square bar from a to b */
    const bar = (t, a, b, material) => {
      const m = new Mesh(new BoxGeometry(t, t, a.distanceTo(b)), material);
      m.position.copy(a).add(b).multiplyScalar(0.5);
      group.add(m);
      m.lookAt(b);
      return m;
    };

    // --- layered SUV dashboard ----------------------------------------------------------------
    // Broad charcoal dash pad with a soft downward rake. The light passenger fascia and satin trim
    // intentionally echo the two-tone interior in the supplied reference photo.
    box(2 * halfW - 0.045, 0.14, 0.57, dark, 0, baseY - 0.045, eyeZ + 0.77, DASH_SLOPE);
    box(2 * halfW - 0.11, 0.025, 0.035, fasciaDark, 0, baseY - 0.105, eyeZ + 0.57);
    // Passenger-side soft-touch fascia insert, framed by a fine satin strip.
    box(1.04, 0.19, 0.045, fascia, 0.28, baseY - 0.015, eyeZ + 0.99);
    box(1.05, 0.012, 0.052, chrome, 0.28, baseY - 0.117, eyeZ + 0.99);
    box(0.42, 0.16, 0.04, fasciaDark, -0.49, baseY - 0.03, eyeZ + 0.98);
    box(1.62, 0.012, 0.026, gloss, 0, baseY - 0.15, eyeZ + 0.99);

    // Driver information display: landscape digital instrument cluster behind the steering wheel.
    const clusterY = eyeY - 0.385, clusterZ = eyeZ + 0.745;
    box(CLUSTER_W + 0.045, CLUSTER_H + 0.045, 0.055, gloss, seatX, clusterY, clusterZ + 0.035);
    box(CLUSTER_W + 0.06, 0.018, 0.075, dark, seatX, clusterY + CLUSTER_H / 2 + 0.022, clusterZ + 0.015, -0.16);
    screen(seatX, clusterY, clusterZ, CLUSTER_W, CLUSTER_H, gaugeTex);

    // Wide infotainment/navigation display, integrated into a sculpted gloss-black bezel.
    {
      const sw = 0.77, sh = 0.235, nx = 0.19, nz = eyeZ + 0.91, ny = baseY + 0.19;
      const pitch = Math.atan2(eyeY - ny, nz - eyeZ);
      const yaw = Math.atan2(0.55, 0.91); // the driver is offset to the left of the display
      box(sw + 0.075, sh + 0.075, 0.055, gloss, nx, ny, nz + 0.04, pitch).rotation.y = yaw;
      box(sw + 0.025, sh + 0.025, 0.018, fasciaDark, nx, ny, nz + 0.01, pitch).rotation.y = yaw;
      screen(nx, ny, nz - 0.012, sw, sh, navTex, yaw);
      // Short mounting bridge and a fine silver line below the display.
      box(0.22, 0.045, 0.10, dark, nx, baseY + 0.045, nz + 0.045);
      box(0.67, 0.008, 0.025, chrome, nx, ny - sh / 2 - 0.055, nz + 0.015);
    }

    // Full-width center vents, separated by the red hazard switch.
    const ventY = baseY - 0.17, ventZ = eyeZ + 0.965;
    box(0.84, 0.09, 0.045, gloss, 0.15, ventY, ventZ);
    for (let i = 0; i < 7; i++) {
      const x = -0.23 + i * 0.105;
      box(0.008, 0.055, 0.018, vent, x, ventY, ventZ - 0.027);
      box(0.082, 0.006, 0.014, chrome, x + 0.004, ventY + 0.012, ventZ - 0.04);
    }
    box(0.075, 0.075, 0.055, dark, 0.15, ventY, ventZ + 0.035);
    box(0.035, 0.006, 0.005, red, 0.15, ventY + 0.006, ventZ - 0.002, 0.22);
    box(0.006, 0.035, 0.005, red, 0.15, ventY + 0.006, ventZ - 0.002, -0.18);

    // Slim outer vents at each end of the fascia, with bright surrounds and dark horizontal vanes.
    for (const side of [-1, 1]) {
      const vx = side * (halfW - 0.105);
      box(0.14, 0.22, 0.055, chrome, vx, baseY - 0.055, eyeZ + 0.99);
      box(0.115, 0.19, 0.06, gloss, vx, baseY - 0.055, eyeZ + 0.955);
      for (let j = 0; j < 5; j++) box(0.095, 0.008, 0.012, vent, vx, baseY - 0.13 + j * 0.037, eyeZ + 0.91);
    }

    // Climate-control strip: compact screen, tactile buttons and two rotary temperature knobs.
    const climateY = baseY - 0.315, climateZ = eyeZ + 0.91;
    box(0.78, 0.145, 0.085, dark, 0.12, climateY, climateZ);
    box(0.20, 0.055, 0.018, gloss, 0.12, climateY + 0.035, climateZ - 0.05);
    for (let i = 0; i < 6; i++) {
      const bx = -0.18 + i * 0.12;
      box(0.075, 0.036, 0.022, gloss, bx, climateY - 0.025, climateZ - 0.055);
      box(0.025, 0.004, 0.004, i % 2 ? chrome : light, bx, climateY - 0.018, climateZ - 0.069);
    }
    for (const side of [-1, 1]) {
      const knob = new Mesh(new CylinderGeometry(0.035, 0.035, 0.026, 24), chrome);
      knob.rotation.x = Math.PI / 2;
      knob.position.set(0.12 + side * 0.33, climateY - 0.025, climateZ - 0.06);
      group.add(knob);
      const knobFace = new Mesh(new CylinderGeometry(0.025, 0.025, 0.028, 24), gloss);
      knobFace.rotation.x = Math.PI / 2;
      knobFace.position.copy(knob.position);
      knobFace.position.z -= 0.016;
      group.add(knobFace);
    }

    // Lower center console and gear selector, kept low so they do not intrude into the trail view.
    box(0.37, 0.20, 0.58, fasciaDark, 0.10, baseY - 0.49, eyeZ + 0.52);
    box(0.31, 0.045, 0.20, gloss, 0.10, baseY - 0.39, eyeZ + 0.70);
    box(0.10, 0.23, 0.11, black, 0.10, baseY - 0.47, eyeZ + 0.50);
    const shifter = new Mesh(new CapsuleGeometry(0.035, 0.12, 4, 10), leather);
    shifter.position.set(0.10, baseY - 0.38, eyeZ + 0.47);
    group.add(shifter);
    const shifterCap = new Mesh(new SphereGeometry(0.052, 16, 12), chrome);
    shifterCap.position.set(0.10, baseY - 0.30, eyeZ + 0.47);
    group.add(shifterCap);

    // Slim door tops and side mirrors. Keep the side glass open: the door trim should frame the view,
    // not read as tall cage bars in first-person mode.
    const sideMirrors = [];
    for (const side of [-1, 1]) {
      const x = side * (halfW + 0.035);
      box(0.038, 0.56, 1.48, slate, x, baseY - 0.37, eyeZ - 0.01);
      box(0.052, 0.034, 1.36, dark, x, baseY - 0.085, eyeZ + 0.02);
      box(0.055, 0.022, 0.17, chrome, x + side * 0.018, baseY - 0.15, eyeZ + 0.42);
      box(0.018, 0.11, 0.012, gloss, x - side * 0.018, baseY - 0.32, eyeZ + 0.37);
      // Subtle speaker detail low on the door card.
      for (let j = 0; j < 4; j++) box(0.009, 0.006, 0.26, fasciaDark, x - side * 0.024, baseY - 0.50 + j * 0.016, eyeZ - 0.43);

      // A real SUV-style wing mirror: short swept mount, softly rounded housing and a separate glass face.
      // It sits high and far outboard, close to the A-pillar, instead of floating in the middle of the side window.
      const mx = side * (halfW + 0.27);
      // Lower the mirrors toward the middle/lower windshield line, rather than floating near the roof.
      const my = eyeY - 0.14;
      const mz = eyeZ + 0.98;
      const mountStart = new Vector3(side * (halfW + 0.015), my - 0.045, mz - 0.12);
      const mountEnd = new Vector3(mx - side * 0.045, my - 0.005, mz - 0.045);
      const mirrorMount = bar(0.026, mountStart, mountEnd, dark);
      mirrorMount.name = `cockpit-wing-mirror-mount-${side}`;

      const mirrorShell = new Mesh(new SphereGeometry(1, 22, 14), gloss);
      mirrorShell.scale.set(0.135, 0.075, 0.064);
      mirrorShell.position.set(mx, my, mz);
      mirrorShell.name = `cockpit-wing-mirror-housing-${side}`;
      group.add(mirrorShell);
      const mirrorGlass = new Mesh(
        new PlaneGeometry(0.176, 0.092),
        new MeshBasicMaterial({ color: 0x667782, side: DoubleSide, toneMapped: false }),
      );
      mirrorGlass.position.set(mx, my, mz - 0.068);
      mirrorGlass.rotation.y = side * 0.22;
      mirrorGlass.name = `cockpit-wing-mirror-glass-${side}`;
      group.add(mirrorGlass);
      // Fine inner rim catches light and makes the glass read as inset rather than painted on.
      const mirrorRim = new Mesh(new TorusGeometry(0.045, 0.0035, 5, 28), chrome);
      mirrorRim.scale.set(1.95, 1.0, 0.32);
      mirrorRim.position.set(mx, my, mz - 0.071);
      mirrorRim.rotation.y = side * 0.22;
      group.add(mirrorRim);
      sideMirrors.push({ mount: mirrorMount, housing: mirrorShell, glass: mirrorGlass, rim: mirrorRim });
    }
    group.userData.sideMirrors = sideMirrors;

    // Rear-view mirror on a short, dark mount.
    const mirrorY = eyeY + 0.27, mirrorZ = eyeZ + 0.80;
    bar(0.026, new Vector3(0, mirrorY, mirrorZ + 0.01), new Vector3(0, topY, topZ), dark);
    box(0.34, 0.115, 0.045, gloss, 0, mirrorY, mirrorZ + 0.01);
    if (mirrorTexture) {
      const mirror = screen(0, mirrorY, mirrorZ - 0.014, 0.30, 0.085, mirrorTexture);
      mirror.scale.x = -1;
      mirror.material.side = DoubleSide;
      mirror.material.toneMapped = false;
    }

    // Slim, upholstered A-pillars. A narrow black seal on the glass edge gives the realistic layered trim
    // from the reference without the heavy diagonal roof braces that made the earlier cabin feel cage-like.
    for (const side of [-1, 1]) {
      const near = side === Math.sign(seatX);
      const t = near ? 0.052 : 0.043;
      const foot = new Vector3(side * (halfW + 0.005), pillarY0, baseZ);
      const crown = new Vector3(side * (halfW + 0.19), topY, topZ);
      const pillar = bar(t, foot, crown, light);
      pillar.name = `cockpit-a-pillar-${side}`;
      const sealFoot = new Vector3(foot.x - side * 0.027, pillarY0 + 0.012, baseZ - 0.012);
      const sealCrown = new Vector3(crown.x - side * 0.027, topY - 0.008, topZ - 0.012);
      const seal = bar(0.012, sealFoot, sealCrown, gloss);
      seal.name = `cockpit-a-pillar-seal-${side}`;
    }
    // Thin dark roof/header edge; keep it close to the top of the frame instead of a broad crossbar.
    const header = box(2 * (halfW + 0.19), 0.018, 0.035, fasciaDark, 0, topY + 0.006, topZ);
    header.name = 'cockpit-windscreen-header';

    // Steering wheel: larger, leather-wrapped three-spoke design with a satin hub and multifunction buttons.
    const big = def.length > 6;
    const R = big ? 0.225 : 0.205;
    const tilt = big ? 0.28 : 0.34;
    const hub = new Vector3(seatX, eyeY - (big ? 0.40 : 0.39), eyeZ + 0.53);
    const wheelRoot = new Group();
    group.add(wheelRoot);
    const column = new Group();
    column.position.copy(hub);
    column.rotation.x = tilt;
    wheelRoot.add(column);
    wheelSpin = new Group();
    column.add(wheelSpin);
    wheelSpin.add(new Mesh(new TorusGeometry(R, 0.018, 10, 56), leather));
    // Inner silver ring gives the wheel a more finished, production-car appearance.
    wheelSpin.add(new Mesh(new TorusGeometry(0.095, 0.0045, 6, 36), chrome));
    const hubCap = new Mesh(new CylinderGeometry(0.082, 0.082, 0.035, 24).rotateX(Math.PI / 2), gloss);
    hubCap.position.z = 0.025;
    wheelSpin.add(hubCap);
    const hubInset = new Mesh(new CylinderGeometry(0.068, 0.068, 0.038, 24).rotateX(Math.PI / 2), dark);
    hubInset.position.z = 0.045;
    wheelSpin.add(hubInset);
    const emblem = new Mesh(new TorusGeometry(0.034, 0.0035, 6, 24), chrome);
    emblem.position.z = 0.068;
    wheelSpin.add(emblem);
    // Three sculpted spokes and two clearly marked multifunction control pads.
    // The left pad mirrors the cruise-control functions already available in the game;
    // the right pad carries the lane-assist toggle. The small LEDs follow the live assist state.
    const makeWheelControlTexture = (kind) => {
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 384;
      const c = canvas.getContext('2d');
      const rounded = (x, y, w, h, r) => {
        c.beginPath();
        c.moveTo(x + r, y);
        c.arcTo(x + w, y, x + w, y + h, r);
        c.arcTo(x + w, y + h, x, y + h, r);
        c.arcTo(x, y + h, x, y, r);
        c.arcTo(x, y, x + w, y, r);
        c.closePath();
      };
      const bg = c.createLinearGradient(0, 0, 0, 384);
      bg.addColorStop(0, '#303840');
      bg.addColorStop(0.48, '#151a20');
      bg.addColorStop(1, '#090c10');
      c.fillStyle = bg;
      c.fillRect(0, 0, 512, 384);
      c.strokeStyle = '#aab3ba';
      c.lineWidth = 7;
      rounded(8, 8, 496, 368, 30);
      c.stroke();
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#dce5eb';
      c.font = 'bold 43px Arial, sans-serif';
      c.fillText(kind === 'cruise' ? 'CRUISE' : 'LANE ASSIST', 256, 76);
      c.strokeStyle = '#46525c';
      c.lineWidth = 3;
      c.beginPath(); c.moveTo(42, 122); c.lineTo(470, 122); c.stroke();

      if (kind === 'cruise') {
        const cells = [
          { x: 34, w: 130, label: '−', size: 78 },
          { x: 191, w: 130, label: 'SET', size: 43 },
          { x: 348, w: 130, label: '+', size: 78 },
        ];
        for (const cell of cells) {
          rounded(cell.x, 155, cell.w, 185, 22);
          c.fillStyle = '#222a32'; c.fill();
          c.strokeStyle = '#596773'; c.lineWidth = 4; c.stroke();
          c.fillStyle = cell.label === 'SET' ? '#8fd8f4' : '#edf3f7';
          c.font = `bold ${cell.size}px Arial, sans-serif`;
          c.fillText(cell.label, cell.x + cell.w / 2, 245);
        }
      } else {
        // Lane-centering pictogram: a small vehicle between converging lane lines.
        c.strokeStyle = '#8fd8f4';
        c.lineWidth = 15;
        c.lineCap = 'round';
        c.beginPath(); c.moveTo(145, 320); c.lineTo(190, 155); c.stroke();
        c.beginPath(); c.moveTo(367, 320); c.lineTo(322, 155); c.stroke();
        rounded(207, 228, 98, 78, 18);
        c.fillStyle = '#dce5eb'; c.fill();
        c.strokeStyle = '#111820'; c.lineWidth = 6; c.stroke();
        c.fillStyle = '#8fd8f4';
        c.fillRect(224, 243, 64, 14);
        c.fillStyle = '#aab7c0';
        c.font = '600 25px Arial, sans-serif';
        c.fillText('STEERING ASSIST', 256, 350);
      }
      const texture = new CanvasTexture(canvas);
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = 4;
      texture.needsUpdate = true;
      return texture;
    };

    for (const side of [-1, 1]) {
      const arm = new Mesh(new BoxGeometry(R * 0.56, 0.032, 0.025), chrome);
      arm.position.set(side * R * 0.34, 0.045, 0.018);
      arm.rotation.z = side * 13 * DEG;
      wheelSpin.add(arm);

      const kind = side < 0 ? 'cruise' : 'laneAssist';
      const controlPad = new Group();
      controlPad.position.set(side * R * 0.64, 0.045, 0);
      controlPad.rotation.z = side * 13 * DEG;
      controlPad.userData.control = kind;
      wheelSpin.add(controlPad);

      const pad = new Mesh(new BoxGeometry(0.096, 0.074, 0.018), gloss);
      pad.position.z = 0.035;
      pad.userData.control = kind;
      controlPad.add(pad);

      const faceMaterial = new MeshBasicMaterial({
        map: makeWheelControlTexture(kind), toneMapped: false, side: DoubleSide,
      });
      // Keep a textured face on both sides of the pad so the labels remain readable
      // regardless of the vehicle definition's steering-wheel orientation.
      const face = new Mesh(new PlaneGeometry(0.091, 0.069), faceMaterial);
      face.position.z = 0.045;
      face.userData.control = kind;
      controlPad.add(face);
      const nearFace = new Mesh(new PlaneGeometry(0.091, 0.069), faceMaterial);
      nearFace.position.z = 0.025;
      nearFace.userData.control = kind;
      controlPad.add(nearFace);

      const led = new Mesh(
        new SphereGeometry(0.006, 10, 8),
        new MeshBasicMaterial({ color: 0x39434b, toneMapped: false }),
      );
      led.position.set(side * 0.034, 0.028, 0.052);
      controlPad.add(led);
      wheelControlIndicators[kind] = led;
    }
    group.userData.wheelControls = {
      cruise: wheelSpin.children.find((child) => child.userData.control === 'cruise'),
      laneAssist: wheelSpin.children.find((child) => child.userData.control === 'laneAssist'),
    };
    const down = new Mesh(new BoxGeometry(0.045, R * 0.54, 0.025), chrome);
    down.position.set(0, -R * 0.46, 0.018);
    wheelSpin.add(down);

    // A restrained driver grip at 9 and 3; hands move with the steering wheel.
    const glove = phong(0x191b1e, 28), sleeve = phong(0x292d32, 16), stitch = phong(0xc5a35b, 28);
    const HAND = 0.72;
    const WRIST = new Vector3(0.075 * HAND, 0, -0.016 * HAND);
    const GRIP = -8 * DEG;
    const arms = [-1, 1].map((side) => {
      const holder = new Group();
      holder.scale.setScalar(HAND);
      column.add(holder);
      const back = new Mesh(new BoxGeometry(0.064, 0.095, 0.034), glove);
      back.position.set(0.045, 0, -0.016);
      holder.add(back);
      const knuckles = new Mesh(new BoxGeometry(0.012, 0.09, 0.006), stitch);
      knuckles.position.set(0.016, 0, -0.034);
      holder.add(knuckles);
      for (const y of [-0.033, -0.011, 0.011, 0.033]) {
        const finger = new Mesh(new CapsuleGeometry(0.0105, 0.05, 4, 8).rotateZ(Math.PI / 2), glove);
        finger.position.set(0.0, y, -0.012);
        holder.add(finger);
      }
      const thumb = new Mesh(new CapsuleGeometry(0.012, 0.04, 4, 8), glove);
      thumb.position.set(0.005, 0.062 * side, -0.03);
      holder.add(thumb);
      const forearm = new Mesh(new CylinderGeometry(0.03, 0.04, 1, 10), sleeve);
      wheelRoot.add(forearm);
      return { s: side, holder, forearm, elbow: new Vector3(seatX + side * 0.31, eyeY - 0.62, eyeZ - 0.015) };
    });
    const wrist = new Vector3(), dir = new Vector3();
    placeHands = (wheelAngle) => {
      for (const arm of arms) {
        const phi = (arm.s > 0 ? GRIP : Math.PI - GRIP) + wheelAngle * 0.35;
        arm.holder.position.set(Math.cos(phi) * R, Math.sin(phi) * R, 0);
        arm.holder.rotation.z = phi;
        wrist.copy(WRIST).applyAxisAngle(AXIS_Z, phi).add(arm.holder.position).applyAxisAngle(AXIS_X, tilt).add(hub);
        dir.copy(arm.elbow).sub(wrist);
        const len = dir.length();
        arm.forearm.position.copy(wrist).addScaledVector(dir, 0.5);
        arm.forearm.quaternion.setFromUnitVectors(AXIS_Y, dir.divideScalar(len));
        arm.forearm.scale.y = len;
      }
    };
    placeHands(0);
    group.userData.wheelRoot = wheelRoot;
    // Slightly taller upholstery without changing the world camera.
    group.scale.y = INTERIOR_STRETCH;
    group.position.y = eyeY * (1 - INTERIOR_STRETCH);
    // bonnet: starts just ahead of the dash and falls away steeply, so the road shows right up to the nose
    const bonnetStart = baseZ + 0.1;
    const bonnetRun = def.length / 2 - 0.1 - bonnetStart;
    if (bonnetRun > 0.05) {
      box(
        def.width - 0.25, 0.08, bonnetRun / Math.cos(BONNET_FALL), paint,
        0, baseY - 0.035 - (Math.tan(BONNET_FALL) * bonnetRun) / 2, bonnetStart + bonnetRun / 2, BONNET_FALL,
      );
    }
    box(2 * halfW - 0.05, 0.4, 0.05, dark, 0, baseY - 0.3, baseZ + 0.08); // cowl
    box(2 * halfW, 0.03, 2.4, dark, 0, baseY - 0.6, eyeZ); // floor
    box(0.26, 0.25, 0.9, slate, 0, baseY - 0.45, eyeZ + 0.1); // centre tunnel
    box(0.5, 0.12, 0.5, seat, -seatX, baseY - 0.42, eyeZ - 0.15); // passenger seat
    box(0.5, 0.62, 0.12, seat, -seatX, baseY - 0.1, eyeZ - 0.42);
    box(0.26, 0.16, 0.1, seat, -seatX, baseY + 0.3, eyeZ - 0.42);

    // barely-there windscreen tint
    const pane = new Mesh(
      new PlaneGeometry(2 * halfW - 0.1, glassLen),
      new MeshBasicMaterial({ color: 0x9fd0ff, transparent: true, opacity: 0.05, depthWrite: false, side: DoubleSide }),
    );
    pane.position.set(0, (pillarY0 + topY) / 2, midZ);
    pane.rotation.set(-(Math.PI / 2 - slope), Math.PI, 0);
    group.add(pane);


  }

  // --- digital instrument display -------------------------------------------------------------
  const maxKmh = Math.ceil((def.topSpeed * 3.6 * 1.15) / 20) * 20;
  const drawDigitalCluster = (kmh, rpm, gear, assist) => {
    const c = gaugeCanvas.getContext('2d');
    const grad = c.createLinearGradient(0, 0, GW, GH);
    grad.addColorStop(0, '#09131f'); grad.addColorStop(0.55, '#101c2a'); grad.addColorStop(1, '#08111d');
    c.clearRect(0, 0, GW, GH);
    c.fillStyle = grad; c.fillRect(0, 0, GW, GH);
    c.strokeStyle = '#1d3b55'; c.lineWidth = 3;
    c.strokeRect(7, 7, GW - 14, GH - 14);
    // Status row.
    c.fillStyle = '#8fa6b9'; c.font = '600 22px sans-serif'; c.textAlign = 'left'; c.textBaseline = 'middle';
    c.fillText('TRAILBOUND  •  4WD', 34, 34);
    c.textAlign = 'right'; c.fillStyle = '#79c7e8';
    c.fillText(assist?.cruiseKmh > 0 ? `CRUISE ${Math.round(assist.cruiseKmh)} km/h` : 'OFF-ROAD MODE', GW - 34, 34);
    // Large digital speed readout.
    c.fillStyle = '#f4f8fb'; c.font = '300 128px Arial, sans-serif'; c.textAlign = 'left';
    c.fillText(String(Math.round(kmh)), 46, 184);
    c.fillStyle = '#91a7ba'; c.font = '600 27px sans-serif';
    c.fillText('km/h', 52, 229);
    // Gear and drive mode.
    c.fillStyle = '#0d2638'; roundRect(c, 49, 253, 120, 43, 12); c.fill();
    c.strokeStyle = '#2b759e'; c.lineWidth = 2; c.stroke();
    c.fillStyle = '#70d5ff'; c.font = 'bold 26px sans-serif'; c.textAlign = 'center';
    c.fillText(gear, 109, 275);
    c.fillStyle = '#9bb0c1'; c.font = '17px sans-serif'; c.textAlign = 'left';
    c.fillText('TRANSMISSION', 184, 276);
    // Speed strip.
    c.fillStyle = '#23384a'; c.fillRect(50, 309, 420, 5);
    c.fillStyle = '#4eb9ec'; c.fillRect(50, 309, 420 * Math.min(1, kmh / maxKmh), 5);
    // Right-side tachometer arc and readout.
    const cx = 730, cy = 177, r = 112;
    c.beginPath(); c.arc(cx, cy, r, Math.PI * 0.78, Math.PI * 2.22); c.strokeStyle = '#263d51'; c.lineWidth = 17; c.lineCap = 'round'; c.stroke();
    c.beginPath(); c.arc(cx, cy, r, Math.PI * 0.78, Math.PI * (0.78 + 1.44 * Math.min(1, rpm))); c.strokeStyle = rpm > 0.82 ? '#f4aa50' : '#3caddd'; c.lineWidth = 17; c.stroke();
    c.fillStyle = '#dce8f0'; c.font = '600 46px sans-serif'; c.textAlign = 'center';
    c.fillText((rpm * 8.0).toFixed(1), cx, cy + 5);
    c.fillStyle = '#8ba3b5'; c.font = '18px sans-serif'; c.fillText('x1000 rpm', cx, cy + 36);
    c.fillStyle = '#81a7bf'; c.font = '20px sans-serif'; c.textAlign = 'right';
    c.fillText('ENGINE', GW - 36, 280);
    // Assist state strip.
    const lane = assist?.lka && assist.lka !== 'off' ? assist.lka.toUpperCase() : 'LANE ASSIST OFF';
    c.textAlign = 'left'; c.font = '600 18px sans-serif';
    c.fillStyle = assist?.lka === 'active' || assist?.lka === 'assist' ? '#61dc9a' : '#d8b36a';
    c.fillText(lane, 510, 300);
  };

  // Main display is a widescreen navigation interface with trip data and a live map viewport.
  let navClock = 1;
  const nctx = navCanvas.getContext('2d');
  const roundRect = (c, x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
  const paintNav = (state, assist) => {
    const W = NAV_W, H = NAV_H, left = 360, margin = 16;
    nctx.clearRect(0, 0, W, H);
    roundRect(nctx, 0, 0, W, H, 28); nctx.fillStyle = '#0b1119'; nctx.fill();
    // Top bar and app label.
    nctx.fillStyle = '#9cabb9'; nctx.font = '600 22px sans-serif'; nctx.textBaseline = 'middle'; nctx.textAlign = 'left';
    nctx.fillText('OUTBACK HAUL', 28, 29);
    nctx.fillStyle = '#6f8293'; nctx.font = '17px sans-serif';
    nctx.fillText('CONNECTED  •  TRAIL NAVIGATION', 220, 29);
    nctx.textAlign = 'right'; nctx.fillStyle = '#dbe6ed'; nctx.font = '600 23px sans-serif';
    nctx.fillText(`${Math.round(Math.abs(state.v) * 3.6)} km/h`, W - 30, 29);
    // Driver information column.
    roundRect(nctx, margin, 58, left - 24, H - 76, 18); nctx.fillStyle = '#111d29'; nctx.fill();
    nctx.fillStyle = '#7e9bb0'; nctx.font = '600 17px sans-serif'; nctx.textAlign = 'left';
    nctx.fillText('DRIVE STATUS', 38, 88);
    nctx.fillStyle = '#ffffff'; nctx.font = '300 68px Arial, sans-serif';
    nctx.fillText(String(Math.round(Math.abs(state.v) * 3.6)), 38, 170);
    nctx.fillStyle = '#9bb1c2'; nctx.font = '19px sans-serif'; nctx.fillText('km/h', 42, 202);
    const gear = state.v < -0.5 ? 'R' : Math.abs(state.v) < 0.5 ? 'N' : 'D';
    roundRect(nctx, 38, 228, 66, 52, 10); nctx.fillStyle = '#173a50'; nctx.fill();
    nctx.fillStyle = '#75d1fa'; nctx.font = 'bold 30px sans-serif'; nctx.textAlign = 'center'; nctx.fillText(gear, 71, 254);
    nctx.fillStyle = '#9bb1c2'; nctx.font = '17px sans-serif'; nctx.textAlign = 'left';
    nctx.fillText('4WD  •  ALL TERRAIN', 121, 254);
    nctx.fillStyle = '#6e8799'; nctx.font = '16px sans-serif';
    nctx.fillText(assist?.cruiseKmh > 0 ? `CRUISE ${Math.round(assist.cruiseKmh)} km/h` : 'CRUISE STANDBY', 38, 315);
    // Six restrained app tiles in the middle, like a modern infotainment home screen.
    const tileX = left + 18, tileY = 78, tileW = 146, tileH = 112, tileGap = 14;
    const tiles = [['⌖', 'NAVIGATION'], ['4×4', 'DRIVE MODE'], ['◉', 'CAMERAS'], ['♫', 'AUDIO'], ['⚙', 'SETTINGS'], ['i', 'STATUS']];
    tiles.forEach(([symbol, label], i) => {
      const x = tileX + (i % 3) * (tileW + tileGap), y = tileY + Math.floor(i / 3) * (tileH + 14);
      roundRect(nctx, x, y, tileW, tileH, 14); nctx.fillStyle = '#142331'; nctx.fill();
      nctx.strokeStyle = '#263e50'; nctx.lineWidth = 2; nctx.stroke();
      nctx.fillStyle = '#91d8f4'; nctx.font = symbol.length > 1 ? 'bold 27px sans-serif' : '36px sans-serif';
      nctx.textAlign = 'center'; nctx.fillText(symbol, x + tileW / 2, y + 46);
      nctx.fillStyle = '#a7b8c5'; nctx.font = '600 14px sans-serif'; nctx.fillText(label, x + tileW / 2, y + 83);
    });
    // A square live minimap remains legible rather than being stretched across the widescreen panel.
    navDraw(mapCanvas.getContext('2d'), mapCanvas.width);
    const mapX = W - NAV_MAP_SIZE - 22, mapY = 58, mapSize = H - 76;
    roundRect(nctx, mapX, mapY, mapSize, mapSize, 18); nctx.save(); nctx.clip();
    nctx.fillStyle = '#111820'; nctx.fillRect(mapX, mapY, mapSize, mapSize);
    nctx.drawImage(mapCanvas, mapX + 6, mapY + 6, mapSize - 12, mapSize - 12);
    nctx.restore();
    roundRect(nctx, mapX, mapY, mapSize, mapSize, 18); nctx.strokeStyle = '#354858'; nctx.lineWidth = 2; nctx.stroke();
  };

  let sinceDraw = 1, shownKmh = 0, shownRpm = 0.12;
  group.userData.update = (state, throttle, dt, assist = null) => {
    if (isQuad) wheelSpin.rotation.y = state.ss;
    else {
      wheelSpin.rotation.z = -state.ss * 3.2;
      placeHands(wheelSpin.rotation.z);
      if (wheelControlIndicators.cruise) {
        const cruiseColor = assist?.cruiseActive ? 0x55e58d : assist?.cruiseOn ? 0xf0bd58 : 0x39434b;
        wheelControlIndicators.cruise.material.color.setHex(cruiseColor);
      }
      if (wheelControlIndicators.laneAssist) {
        const laneColor = assist?.lka === 'active' ? 0x55e58d
          : assist?.lka === 'override' || assist?.lka === 'unavailable' ? 0xf0bd58
            : assist?.lkaOn ? 0x68bfe8 : 0x39434b;
        wheelControlIndicators.laneAssist.material.color.setHex(laneColor);
      }
    }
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
    drawDigitalCluster(shownKmh, shownRpm, state.v < -0.5 ? 'R' : Math.abs(state.v) < 0.5 ? 'N' : 'D' + (gear + 1), assist);
    gaugeTex.needsUpdate = true;
    if (navTex) {
      navClock += dt;
      if (navClock > 0.1) { navClock = 0; paintNav(state, assist); navTex.needsUpdate = true; }
    }
  };

  // everything in the interior is drawn by CameraRig's second (cockpit) pass
  group.traverse((o) => o.layers.set(COCKPIT_LAYER));

  return group;
}
