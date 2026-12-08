import {
  Group, Mesh, BoxGeometry, PlaneGeometry, CylinderGeometry, TorusGeometry, CapsuleGeometry,
  MeshBasicMaterial, MeshStandardMaterial, CanvasTexture, DoubleSide, SRGBColorSpace, Vector3,
} from 'three';
import { phong } from '../util/materials.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const AXIS_X = new Vector3(1, 0, 0), AXIS_Y = new Vector3(0, 1, 0), AXIS_Z = new Vector3(0, 0, 1);

/** Gauge cluster canvas size: two round dials side by side (aspect 2.5, matching the 0.5 x 0.2 m screen). */
const GW = 800, GH = 320;

/**
 * Three.js layer the interior lives on. CameraRig draws the world first, clears depth, then draws this layer
 * with its own near/far range, so nothing in the world can poke through the dash and the interior keeps
 * good depth precision.
 */
export const COCKPIT_LAYER = 1;

/** Bonnet slope (rad). A bonnet that falls away from the cowl keeps the road visible; a flat slab did not. */
const BONNET_FALL = 19 * DEG;

/** The dash top slopes down 7 cm over its 65 cm depth, so its far edge (which sets the visible silhouette) is low. */
const DASH_SLOPE = Math.atan2(0.07, 0.65);

/**
 * First-person interior: dashboard, pillars, seats, a large steering wheel with gloved hands, a working
 * classic gauge cluster (round speedometer + tachometer drawn to a canvas, visible through the wheel), a nav
 * screen showing the minimap and (optionally) a rear-view mirror.
 *
 * @param def            vehicle definition
 * @param minimapCanvas  the HUD minimap canvas (shown on the nav screen)
 * @param mirrorTexture  render-target texture for the rear-view mirror, or null (low quality)
 * @returns Group with userData.update(state, throttle, dt) and userData.wheelRoot
 */
export function createCockpit(def, minimapCanvas, mirrorTexture) {
  const group = new Group();
  const [eyeY, eyeZ] = def.eye;
  const isQuad = !!def.quad;
  const seatX = isQuad ? 0 : -0.36; // driver's lateral offset
  const dark = phong(0x24262a, 25), slate = phong(0x363a40, 25), light = phong(0x8d8b85, 5);
  const seat = phong(0x23252a, 5), black = phong(0x0d0d0f, 70), paint = phong(def.color, 80);
  const chrome = phong(0xd0d4d8, 120, { metalness: 0.95, roughness: 0.2 }); // picks up the scene's environment map
  const wood = new MeshStandardMaterial({ color: 0x6a4426, roughness: 0.42, metalness: 0.0 });
  // Phase 7: the dash line sits 8 cm lower than before (same effect as a higher seat), so more road is visible.
  const baseY = eyeY - 0.40; // top of the dash
  const halfW = def.width / 2 - 0.12;

  const box = (w, h, d, mat, x, y, z, rotX = 0) => {
    const m = new Mesh(new BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.x = rotX;
    group.add(m);
    return m;
  };

  // gauge cluster canvas (speedometer + tachometer). The static dial faces are painted once onto faceCanvas;
  // each update copies them over and draws only needles and digits.
  const gaugeCanvas = document.createElement('canvas');
  gaugeCanvas.width = GW;
  gaugeCanvas.height = GH;
  const g = gaugeCanvas.getContext('2d');
  const faceCanvas = document.createElement('canvas');
  faceCanvas.width = GW;
  faceCanvas.height = GH;
  const gaugeTex = new CanvasTexture(gaugeCanvas);
  const navTex = minimapCanvas ? new CanvasTexture(minimapCanvas) : null;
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
    const topY = eyeY + 0.36; // top of windscreen: the chrome header frames the view, like looking out of a real car
    const topZ = eyeZ + 1.25;
    const baseZ = eyeZ + 0.9; // bottom of windscreen
    const midZ = (topZ + baseZ) / 2;
    const slope = Math.atan2(topY - baseY, topZ - baseZ);
    const glassLen = Math.hypot(topY - baseY, topZ - baseZ);

    box(2 * halfW - 0.05, 0.14, 0.65, dark, 0, baseY - 0.105, eyeZ + 0.925, DASH_SLOPE); // dash top (thin, sloped shell)
    box(2 * halfW - 0.3, 0.012, 0.03, paint, 0, baseY - 0.012, eyeZ + 0.72); // body-colour trim strip
    // Instrument binnacle: two round dials sit set back behind the wheel, seen through its upper opening with a gap
    // under the top rim (as in a classic sports car). The pod's top stays just below the rim line.
    box(0.5, 0.353, 0.14, dark, seatX, baseY + 0.1765, eyeZ + 0.77); // front face leaves room for the tilted gauge plane
    screen(seatX, eyeY - 0.153, eyeZ + 0.65, 0.43, 0.172, gaugeTex);
    // Centre screen: a small slanted tablet on the dash rather than a tower rising above it.
    box(0.26, 0.1, 0.05, dark, 0.12, baseY + 0.02, eyeZ + 0.86);
    screen(0.12, baseY + 0.03, eyeZ + 0.832, 0.22, 0.085, navTex, 0.3);
    box(0.03, 0.17, 0.03, dark, 0, topY - 0.115, baseZ + 0.01); // mirror stalk
    box(0.27, 0.105, 0.03, dark, 0, topY - 0.22, baseZ + 0.01); // mirror housing
    if (mirrorTexture) {
      // 0.24 x 0.09 matches the 256 x 96 render target, so the reflection is not stretched
      const mirror = screen(0, topY - 0.22, baseZ - 0.02, 0.24, 0.09, mirrorTexture);
      mirror.scale.x = -1;
      mirror.material.side = DoubleSide;
      mirror.material.toneMapped = false;
    }
    for (const s of [-1, 1]) {
      const near = s === Math.sign(seatX); // the A pillar next to the driver is the thick one
      box(near ? 0.075 : 0.05, near ? 0.06 : 0.05, glassLen, dark, s * (halfW - 0.02), (baseY + topY) / 2, midZ, slope); // A pillar
      box(0.07, 0.5, 0.09, dark, s * halfW, baseY + 0.27, eyeZ - 0.3); // B pillar
      box(0.06, 0.62, 1.7, slate, s * halfW, baseY - 0.3, eyeZ + 0.05); // door panel
      box(0.1, 0.04, 1.7, dark, s * halfW, baseY + 0.01, eyeZ + 0.05); // armrest
      box(0.06, 0.08, 1.8, light, s * halfW, topY + 0.04, eyeZ - 0.6); // roof rail (kept out of the front view)
      box(0.14, 0.1, 0.22, dark, s * (halfW + 0.2), baseY + 0.06, eyeZ + 0.75); // wing mirror
    }
    box(2 * halfW, 0.03, 0.05, chrome, 0, topY, baseZ); // windscreen header (slim chrome frame)
    // bonnet: falls away from the cowl instead of a flat slab
    const bonnetRun = def.length / 2 - 0.1 - topZ;
    if (bonnetRun > 0.05) {
      box(
        def.width - 0.25, 0.08, bonnetRun / Math.cos(BONNET_FALL), paint,
        0, baseY - 0.1 - (Math.tan(BONNET_FALL) * bonnetRun) / 2, topZ + bonnetRun / 2, BONNET_FALL,
      );
    }
    box(2 * halfW - 0.05, 0.45, 0.05, dark, 0, baseY - 0.38, topZ); // cowl
    box(2 * halfW, 0.03, 2.4, dark, 0, baseY - 0.6, eyeZ); // floor
    box(0.26, 0.25, 0.9, slate, 0, baseY - 0.45, eyeZ + 0.1); // centre tunnel
    box(0.5, 0.12, 0.5, seat, -seatX, baseY - 0.42, eyeZ - 0.15); // passenger seat
    box(0.5, 0.62, 0.12, seat, -seatX, baseY - 0.1, eyeZ - 0.42);
    box(0.26, 0.16, 0.1, seat, -seatX, baseY + 0.3, eyeZ - 0.42);

    // barely-there windscreen tint + dark band at the top edge
    const pane = new Mesh(
      new PlaneGeometry(2 * halfW - 0.14, glassLen),
      new MeshBasicMaterial({ color: 0x9fd0ff, transparent: true, opacity: 0.06, depthWrite: false, side: DoubleSide }),
    );
    pane.position.set(0, (baseY + topY) / 2, midZ);
    pane.rotation.set(-(Math.PI / 2 - slope), Math.PI, 0);
    group.add(pane);
    const band = new Mesh(
      new PlaneGeometry(2 * halfW - 0.14, 0.1),
      new MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.3, depthWrite: false, side: DoubleSide }),
    );
    band.position.y = glassLen / 2 - 0.05;
    pane.add(band);

    // Steering wheel and driver's hands: big and visible in the default view, with the dials showing through its
    // upper opening. wheelRoot is hidden as a whole in the dashboard camera.
    const big = def.length > 6; // trucks get a larger, more upright wheel
    const R = big ? 0.22 : 0.19; // rim radius
    const tilt = big ? 0.2 : 0.3; // top of the wheel leans away from the driver
    const hub = new Vector3(seatX, eyeY - (big ? 0.25 : 0.2), eyeZ + 0.42);
    const wheelRoot = new Group();
    group.add(wheelRoot);
    const column = new Group();
    column.position.copy(hub);
    column.rotation.x = tilt;
    wheelRoot.add(column);
    wheelSpin = new Group();
    column.add(wheelSpin);
    wheelSpin.add(new Mesh(new TorusGeometry(R, 0.019, 12, 40), wood));
    const hubCap = new Mesh(new CylinderGeometry(0.05, 0.05, 0.03, 20).rotateX(Math.PI / 2), chrome);
    hubCap.position.z = 0.03; // dished away from the driver
    wheelSpin.add(hubCap);
    const horn = new Mesh(new CylinderGeometry(0.034, 0.034, 0.012, 20).rotateX(Math.PI / 2), paint);
    horn.position.z = 0.012;
    wheelSpin.add(horn);
    for (const s of [-1, 1]) { // two side spokes rising slightly to the rim
      const len = R - 0.05;
      const arm = new Mesh(new BoxGeometry(len, 0.032, 0.014), chrome);
      arm.position.set(s * (0.05 + len / 2) * Math.cos(12 * DEG), (0.05 + len / 2) * Math.sin(12 * DEG), 0.016);
      arm.rotation.z = s * 12 * DEG;
      wheelSpin.add(arm);
    }
    const down = new Mesh(new BoxGeometry(0.034, R - 0.05, 0.014), chrome);
    down.position.set(0, -(0.05 + (R - 0.05) / 2), 0.016);
    wheelSpin.add(down);

    // gloved hands at roughly 9 and 3 o'clock, slid along the rim as the wheel turns, plus forearms to the elbows
    const glove = phong(0x1b1c1f, 22), sleeve = phong(0x2b2f36, 12), stitch = phong(0xd6b13a, 30);
    const WRIST = new Vector3(0.075, 0, -0.016); // wrist point in a hand's local frame (+x = radially outward)
    const arms = [-1, 1].map((s) => {
      const holder = new Group(); // sits on the rim; local +x points radially outward
      column.add(holder);
      const back = new Mesh(new BoxGeometry(0.06, 0.092, 0.03), glove);
      back.position.set(0.045, 0, -0.016);
      holder.add(back);
      const knuckles = new Mesh(new BoxGeometry(0.012, 0.09, 0.006), stitch);
      knuckles.position.set(0.016, 0, -0.033);
      holder.add(knuckles);
      for (const y of [-0.033, -0.011, 0.011, 0.033]) { // fingers curl over the rim toward the hub
        const f = new Mesh(new CapsuleGeometry(0.0105, 0.05, 4, 8).rotateZ(Math.PI / 2), glove);
        f.position.set(0.0, y, -0.012);
        holder.add(f);
      }
      const thumb = new Mesh(new CapsuleGeometry(0.012, 0.04, 4, 8), glove);
      thumb.position.set(0.005, 0.062 * s, -0.03);
      holder.add(thumb);
      const forearm = new Mesh(new CylinderGeometry(0.036, 0.046, 1, 10), sleeve);
      wheelRoot.add(forearm);
      return { s, holder, forearm, elbow: new Vector3(seatX + s * 0.3, eyeY - 0.52, eyeZ - 0.02) };
    });
    const wrist = new Vector3(), dir = new Vector3();
    placeHands = (wheelAngle) => {
      for (const a of arms) {
        const phi = (a.s > 0 ? 0 : Math.PI) + wheelAngle * 0.35;
        a.holder.position.set(Math.cos(phi) * R, Math.sin(phi) * R, 0);
        a.holder.rotation.z = phi;
        // wrist in vehicle space (column-local -> tilt -> hub), then a cylinder from there to the elbow
        wrist.copy(WRIST).applyAxisAngle(AXIS_Z, phi).add(a.holder.position).applyAxisAngle(AXIS_X, tilt).add(hub);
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

  // --- gauges -------------------------------------------------------------------------------
  const maxKmh = Math.ceil((def.topSpeed * 3.6 * 1.15) / 20) * 20;
  const DIALS = [{ cx: 200, cy: 160 }, { cx: 600, cy: 160 }];
  const ang = (f) => (-225 + 270 * f) * DEG; // 0 = bottom-left, sweeping clockwise over the top to bottom-right
  const DIAL_R = 152;

  // static dial faces: chrome bezel, dark face, numerals, ticks, red zone, labels, empty digital windows
  const paintDial = (ctx, { cx, cy }, { max, step, minor, red, label }) => {
    const bez = ctx.createLinearGradient(cx - DIAL_R, cy - DIAL_R, cx + DIAL_R, cy + DIAL_R);
    bez.addColorStop(0, '#f1f3f5'); bez.addColorStop(0.5, '#868d94'); bez.addColorStop(1, '#d8dce0');
    ctx.fillStyle = bez;
    ctx.beginPath(); ctx.arc(cx, cy, DIAL_R, 0, TAU); ctx.fill();
    ctx.fillStyle = '#17181a';
    ctx.beginPath(); ctx.arc(cx, cy, DIAL_R - 10, 0, TAU); ctx.fill();
    const face = ctx.createRadialGradient(cx, cy - 24, 10, cx, cy, DIAL_R - 12);
    face.addColorStop(0, '#26272b'); face.addColorStop(1, '#0a0a0b');
    ctx.fillStyle = face;
    ctx.beginPath(); ctx.arc(cx, cy, DIAL_R - 14, 0, TAU); ctx.fill();
    if (red !== undefined) {
      ctx.strokeStyle = '#c4261d'; ctx.lineWidth = 9;
      ctx.beginPath(); ctx.arc(cx, cy, DIAL_R - 24, ang(red / max), ang(1)); ctx.stroke();
    }
    ctx.strokeStyle = ctx.fillStyle = '#efe6d2';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = 'bold 28px Georgia, serif';
    const n = Math.round(max / minor);
    for (let i = 0; i <= n; i++) {
      const v = i * minor, a = ang(v / max), cos = Math.cos(a), sin = Math.sin(a);
      const major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
      ctx.lineWidth = major ? 4 : 2;
      const r0 = major ? DIAL_R - 44 : DIAL_R - 36, r1 = DIAL_R - 26;
      ctx.beginPath(); ctx.moveTo(cx + cos * r0, cy + sin * r0); ctx.lineTo(cx + cos * r1, cy + sin * r1); ctx.stroke();
      if (major) ctx.fillText(String(v), cx + cos * (DIAL_R - 70), cy + sin * (DIAL_R - 70));
    }
    ctx.font = '600 15px sans-serif'; ctx.fillStyle = '#9a9384';
    ctx.fillText('O U T B A C K', cx, cy - 50);
    ctx.font = '20px sans-serif'; ctx.fillStyle = '#c9c1ae';
    ctx.fillText(label, cx, cy + 56);
    ctx.fillStyle = '#050506'; ctx.strokeStyle = '#4a4d52'; ctx.lineWidth = 2; // digital window
    ctx.fillRect(cx - 50, cy + 72, 100, 42); ctx.strokeRect(cx - 50, cy + 72, 100, 42);
  };
  {
    const f = faceCanvas.getContext('2d');
    f.fillStyle = '#050506';
    f.fillRect(0, 0, GW, GH);
    paintDial(f, DIALS[0], { max: maxKmh, step: 20, minor: 10, label: 'km/h' });
    paintDial(f, DIALS[1], { max: 8, step: 1, minor: 0.5, red: 6.5, label: 'rpm x 1000' });
  }

  const needle = ({ cx, cy }, fraction) => {
    g.save();
    g.translate(cx, cy);
    g.rotate(ang(Math.min(Math.max(fraction, 0), 1.02)));
    g.fillStyle = '#ff5a1f';
    g.beginPath();
    g.moveTo(-34, 0); g.lineTo(0, -5); g.lineTo(DIAL_R - 32, -1.5); g.lineTo(DIAL_R - 32, 1.5); g.lineTo(0, 5);
    g.closePath(); g.fill();
    g.restore();
    g.fillStyle = '#2a2b2e'; g.strokeStyle = '#9aa1a8'; g.lineWidth = 3;
    g.beginPath(); g.arc(cx, cy, 13, 0, TAU); g.fill(); g.stroke();
  };

  let sinceDraw = 1, shownKmh = 0, shownRpm = 0.12;
  group.userData.update = (state, throttle, dt) => {
    if (isQuad) wheelSpin.rotation.y = state.ss;
    else {
      wheelSpin.rotation.z = -state.ss * 3.2;
      placeHands(wheelSpin.rotation.z);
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
    g.drawImage(faceCanvas, 0, 0);
    needle(DIALS[0], shownKmh / maxKmh);
    needle(DIALS[1], shownRpm * 0.9);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#efe6d2';
    g.font = 'bold 34px monospace';
    g.fillText(Math.round(shownKmh), DIALS[0].cx, DIALS[0].cy + 94);
    g.fillStyle = '#ffcf5a';
    g.font = 'bold 30px monospace';
    g.fillText(state.v < -0.5 ? 'R' : Math.abs(state.v) < 0.5 ? 'N' : 'D' + (gear + 1), DIALS[1].cx, DIALS[1].cy + 94);
    gaugeTex.needsUpdate = true;
    if (navTex) navTex.needsUpdate = true;
  };

  // everything in the interior is drawn by CameraRig's second (cockpit) pass
  group.traverse((o) => o.layers.set(COCKPIT_LAYER));

  return group;
}
