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

/**
 * Wide-view layout. The interior is deliberately compact so that at least ~80 % of the frame is the outside world
 * (tests/cockpit-view.test.mjs measures it): the dash line sits 50 cm below the eye, the bonnet falls away steeply
 * from it, the roof and windscreen header are out of frame and the pillars are slim tubes.
 */
const DASH_DROP = 0.53;
/** Bonnet slope (rad). A bonnet that falls away from the cowl keeps the road visible; a flat slab did not. */
const BONNET_FALL = 17 * DEG;
/** The dash top slopes down 5 cm over its 50 cm depth, so its far edge (which sets the visible silhouette) is low. */
const DASH_SLOPE = Math.atan2(0.05, 0.5);

/** Dashboard screen size (m, square) and how much taller the whole interior is stretched about the driver's eye line. */
const NAV_SIZE = 0.22;
const INTERIOR_STRETCH = 1.16;
const NAV_PX = 512;

/** Compact instrument cluster plane (aspect 2.5 matches the gauge canvas). */
const CLUSTER_W = 0.32, CLUSTER_H = 0.128;

/**
 * First-person interior: a low, compact dashboard, slim pillars, a small steering wheel with gloved hands, a working
 * gauge cluster (round speedometer + tachometer drawn to a canvas, seen through the wheel, with cruise-control and
 * lane-assist indicators), a nav screen showing the minimap and (optionally) a rear-view mirror.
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
  const dark = phong(0x24262a, 25), slate = phong(0x363a40, 25), light = phong(0x8d8b85, 5);
  const seat = phong(0x23252a, 5), black = phong(0x0d0d0f, 70), paint = phong(def.color, 80);
  const chrome = phong(0xd0d4d8, 120, { metalness: 0.95, roughness: 0.2 }); // picks up the scene's environment map
  const wood = new MeshStandardMaterial({ color: 0x6a4426, roughness: 0.42, metalness: 0.0 });
  const baseY = eyeY - DASH_DROP; // top of the dash
  const halfW = def.width / 2 - 0.06;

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
  // Dashboard screen (CarPlay / Android Auto style): a square display with its own readable map
  const navCanvas = document.createElement('canvas');
  navCanvas.width = navCanvas.height = NAV_PX;
  const mapCanvas = document.createElement('canvas');
  mapCanvas.width = mapCanvas.height = NAV_PX - 28;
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
    const baseZ = eyeZ + 0.95; // base of the windscreen
    const topZ = eyeZ + 1.0; // the windscreen's upper rim, in view like a real car's
    const topY = eyeY + 0.4;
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

    box(2 * halfW - 0.05, 0.1, 0.5, dark, 0, baseY - 0.05, eyeZ + 0.78, DASH_SLOPE); // dash top: a thin, low, sloped shell
    box(2 * halfW - 0.3, 0.01, 0.025, paint, 0, baseY - 0.004, eyeZ + 0.58); // body-colour trim strip
    // Instrument cluster: a small hooded display right behind the wheel, seen through its upper opening.
    const clusterY = eyeY - 0.385, clusterZ = eyeZ + 0.74;
    box(CLUSTER_W + 0.03, CLUSTER_H + 0.03, 0.05, dark, seatX, clusterY, clusterZ + 0.04); // housing
    box(CLUSTER_W + 0.03, 0.012, 0.09, dark, seatX, clusterY + CLUSTER_H / 2 + 0.018, clusterZ + 0.0, -0.25); // brow
    screen(seatX, clusterY, clusterZ, CLUSTER_W, CLUSTER_H, gaugeTex);
    // Dashboard screen: a square CarPlay / Android Auto style display at the centre of the dash, on a short stand.
    {
      const sz = NAV_SIZE, nx = 0, nz = eyeZ + 0.88, ny = baseY + sz / 2 + 0.012;
      const pitch = Math.atan2(eyeY - ny, nz - eyeZ);
      box(0.07, 0.06, 0.05, dark, nx, baseY + 0.005, nz + 0.03); // stand
      const YAW = Math.atan2(0.36, 0.88); // turned to face the driver (who sits 0.36 m off the centre line)
      box(sz + 0.022, sz + 0.022, 0.03, dark, nx, ny, nz + 0.025, pitch).rotation.y = YAW; // bezel
      screen(nx, ny, nz, sz, sz, navTex, YAW);
    }
    // Rear-view mirror: original size, hung from the rim on a short stalk
    const mirrorY = eyeY + 0.27, mirrorZ = eyeZ + 0.8;
    bar(0.03, new Vector3(0, mirrorY, mirrorZ + 0.01), new Vector3(0, topY, topZ), dark); // stalk
    box(0.27, 0.105, 0.03, dark, 0, mirrorY, mirrorZ + 0.01); // mirror housing
    if (mirrorTexture) {
      const mirror = screen(0, mirrorY, mirrorZ - 0.005, 0.24, 0.09, mirrorTexture);
      mirror.scale.x = -1;
      mirror.material.side = DoubleSide;
      mirror.material.toneMapped = false;
    }
    // the upper rim across the top of the windscreen
    box(2 * (halfW + 0.2), 0.034, 0.05, light, 0, topY, topZ);
    for (const s of [-1, 1]) {
      const near = s === Math.sign(seatX); // the A pillar next to the driver is the slightly thicker one
      const t = near ? 0.036 : 0.028;
      // A pillar: a slim tube that leans slightly outward as it rises to the rim, then a roof rail running back
      // above the side window: the side view past the windscreen is a small window rather than open sky
      const foot = new Vector3(s * (halfW - 0.01), pillarY0, baseZ), crown = new Vector3(s * (halfW + 0.2), topY, topZ);
      bar(t, foot, crown, dark);
      bar(0.04, crown, new Vector3(s * (halfW + 0.26), topY - 0.04, eyeZ + 0.1), dark);
      box(0.06, 0.4, 0.08, dark, s * halfW, baseY + 0.2, eyeZ - 0.3); // B pillar (behind the driver)
      box(0.06, 0.62, 1.7, slate, s * halfW, baseY - 0.33, eyeZ + 0.05); // door panel
      box(0.1, 0.035, 1.7, dark, s * halfW, baseY - 0.045, eyeZ + 0.05); // armrest
      box(0.07, 0.05, 0.11, dark, s * (halfW + 0.1), baseY + 0.02, eyeZ + 0.66); // wing mirror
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

    // Steering wheel and the driver's hands: smaller, thin-rimmed and set low so the road stays visible; the dials
    // show through its upper opening. wheelRoot is hidden as a whole in the dashboard camera.
    const big = def.length > 6; // trucks get a slightly larger, more upright wheel
    const R = big ? 0.15 : 0.135; // rim radius
    const tilt = big ? 0.3 : 0.42; // top of the wheel leans away from the driver
    const hub = new Vector3(seatX, eyeY - (big ? 0.32 : 0.29), eyeZ + 0.45);
    const wheelRoot = new Group();
    group.add(wheelRoot);
    const column = new Group();
    column.position.copy(hub);
    column.rotation.x = tilt;
    wheelRoot.add(column);
    wheelSpin = new Group();
    column.add(wheelSpin);
    wheelSpin.add(new Mesh(new TorusGeometry(R, 0.012, 8, 36), wood));
    const hubCap = new Mesh(new CylinderGeometry(0.04, 0.04, 0.025, 16).rotateX(Math.PI / 2), chrome);
    hubCap.position.z = 0.025; // dished away from the driver
    wheelSpin.add(hubCap);
    const horn = new Mesh(new CylinderGeometry(0.027, 0.027, 0.01, 16).rotateX(Math.PI / 2), paint);
    horn.position.z = 0.01;
    wheelSpin.add(horn);
    for (const s of [-1, 1]) { // two slim side spokes rising slightly to the rim
      const len = R - 0.04;
      const arm = new Mesh(new BoxGeometry(len, 0.022, 0.01), chrome);
      arm.position.set(s * (0.04 + len / 2) * Math.cos(12 * DEG), (0.04 + len / 2) * Math.sin(12 * DEG), 0.014);
      arm.rotation.z = s * 12 * DEG;
      wheelSpin.add(arm);
    }
    const down = new Mesh(new BoxGeometry(0.024, R - 0.04, 0.01), chrome);
    down.position.set(0, -(0.04 + (R - 0.04) / 2), 0.014);
    wheelSpin.add(down);

    // Gloved hands, relaxed just below 9 and 3 o'clock, slid along the rim as the wheel turns; the forearms drop away
    // below the frame. Smaller than before, so they read as a hint of the driver rather than a block of the view.
    const glove = phong(0x1b1c1f, 22), sleeve = phong(0x2b2f36, 12), stitch = phong(0xd6b13a, 30);
    const HAND = 0.78; // hand scale
    const WRIST = new Vector3(0.075 * HAND, 0, -0.016 * HAND); // wrist point in a hand's local frame (+x = radially outward)
    const GRIP = -6 * DEG; // hands sit just below the horizontal diameter
    const arms = [-1, 1].map((s) => {
      const holder = new Group(); // sits on the rim; local +x points radially outward
      holder.scale.setScalar(HAND);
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
      const forearm = new Mesh(new CylinderGeometry(0.03, 0.04, 1, 10), sleeve);
      wheelRoot.add(forearm);
      return { s, holder, forearm, elbow: new Vector3(seatX + s * 0.3, eyeY - 0.56, eyeZ - 0.02) };
    });
    const wrist = new Vector3(), dir = new Vector3();
    placeHands = (wheelAngle) => {
      for (const a of arms) {
        const phi = (a.s > 0 ? GRIP : Math.PI - GRIP) + wheelAngle * 0.35;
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
    // stretch the whole interior a little taller about the driver's eye line (the world is not affected)
    group.scale.y = INTERIOR_STRETCH;
    group.position.y = eyeY * (1 - INTERIOR_STRETCH);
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

  // Driver-assist telltales painted over the dials: a green marker on the speedometer at the cruise set speed, the set
  // speed in the brand label slot, and a lane icon between the dials (green = steering, amber = needs you).
  const LANE_COLOUR = { active: '#4ce07a', assist: '#4ce07a', override: '#ffbf3a', unavailable: '#ffbf3a', standby: '#7d8590' };
  const drawAssist = ({ cruiseKmh = 0, cruiseActive = false, lka = 'off' }) => {
    const { cx, cy } = DIALS[0];
    if (cruiseKmh > 0) {
      const colour = cruiseActive ? '#4ce07a' : '#7d8590';
      g.fillStyle = '#0c0c0e';
      g.fillRect(cx - 62, cy - 62, 124, 24);
      g.fillStyle = colour;
      g.font = 'bold 20px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('CRUISE ' + Math.round(cruiseKmh), cx, cy - 50);
      const a = ang(Math.min(1, cruiseKmh / maxKmh)), cos = Math.cos(a), sin = Math.sin(a);
      g.save();
      g.translate(cx + cos * (DIAL_R - 20), cy + sin * (DIAL_R - 20));
      g.rotate(a);
      g.beginPath(); g.moveTo(10, 0); g.lineTo(-8, -9); g.lineTo(-8, 9); g.closePath();
      g.fillStyle = colour; g.fill();
      g.restore();
    }
    if (lka !== 'off') {
      const colour = LANE_COLOUR[lka] || LANE_COLOUR.standby, x = GW / 2, y = GH - 40;
      g.strokeStyle = colour; g.fillStyle = colour; g.lineWidth = 6; g.lineCap = 'round';
      g.beginPath(); g.moveTo(x - 30, y + 26); g.lineTo(x - 11, y - 34); g.moveTo(x + 30, y + 26); g.lineTo(x + 11, y - 34); g.stroke();
      g.lineWidth = 4; g.setLineDash([9, 9]);
      g.beginPath(); g.moveTo(x, y + 26); g.lineTo(x, y - 30); g.stroke();
      g.setLineDash([]);
      g.lineCap = 'butt';
    }
  };

  // The dashboard screen: dark rounded display, header with speed, a big square map, cruise / lane chips.
  let navClock = 1;
  const nctx = navCanvas.getContext('2d');
  const roundRect = (c, x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
  const paintNav = (state, assist) => {
    const W = NAV_PX, m = 14, top = 60;
    nctx.clearRect(0, 0, W, W);
    roundRect(nctx, 0, 0, W, W, 36); nctx.fillStyle = '#0b0e13'; nctx.fill();
    // header
    nctx.fillStyle = '#7f8a99'; nctx.font = 'bold 26px sans-serif'; nctx.textBaseline = 'middle'; nctx.textAlign = 'left';
    nctx.fillText('NAVIGATION', 30, 31);
    nctx.fillStyle = '#ffffff'; nctx.textAlign = 'right'; nctx.font = 'bold 34px sans-serif';
    nctx.fillText(Math.round(Math.abs(state.v) * 3.6) + ' km/h', W - 30, 31);
    // map
    navDraw(mapCanvas.getContext('2d'), mapCanvas.width);
    nctx.save();
    roundRect(nctx, m, top, W - 2 * m, W - top - m, 24); nctx.clip();
    nctx.fillStyle = '#16120d'; nctx.fillRect(m, top, W - 2 * m, W - top - m);
    nctx.drawImage(mapCanvas, m, top + (W - top - m - mapCanvas.height) / 2);
    nctx.restore();
    roundRect(nctx, m, top, W - 2 * m, W - top - m, 24); nctx.lineWidth = 3; nctx.strokeStyle = '#2b323d'; nctx.stroke();
    // assist chips along the bottom of the map
    const chips = [];
    if (assist?.cruiseKmh > 0) chips.push([`CRUISE ${Math.round(assist.cruiseKmh)}`, assist.cruiseActive ? '#2fbf64' : '#69727e']);
    if (assist && assist.lka !== 'off') chips.push(['LANE', assist.lka === 'active' ? '#2fbf64' : assist.lka === 'standby' ? '#69727e' : '#e0a21f']);
    let x = m + 14;
    nctx.font = 'bold 26px sans-serif'; nctx.textAlign = 'left';
    for (const [label, colour] of chips) {
      const w = nctx.measureText(label).width + 26;
      roundRect(nctx, x, W - m - 54, w, 40, 20); nctx.fillStyle = colour; nctx.fill();
      nctx.fillStyle = '#04120a'; nctx.fillText(label, x + 13, W - m - 33);
      x += w + 10;
    }
  };

  let sinceDraw = 1, shownKmh = 0, shownRpm = 0.12;
  group.userData.update = (state, throttle, dt, assist = null) => {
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
    if (assist) drawAssist(assist);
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
