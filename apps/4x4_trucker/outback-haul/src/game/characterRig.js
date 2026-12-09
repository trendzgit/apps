import {
  Group, Mesh, SphereGeometry, CylinderGeometry, CapsuleGeometry, BoxGeometry, LatheGeometry, TorusGeometry,
  MeshStandardMaterial, Vector2, DoubleSide, MathUtils,
} from 'three';

/**
 * A third-person "street protagonist": realistic proportions (about 1.78 m, 7.5 heads tall), a tapered torso with
 * shoulders, a hooded jacket over a tee, jeans, sneakers, a head with jaw, nose, ears and hair, jointed knees, elbows
 * and ankles, and a gait driven by speed (see animateRig). It is built from smooth primitives so it needs no asset
 * files; the joint names below are the same ones a skinned GLB would expose, so a Mixamo / Quaternius character can
 * replace the meshes later without touching the controller.
 *
 * appearance: skin, shirt, jacket (omit for short sleeves), trousers, shoes, sole, hair, hairStyle
 * ('short' | 'buzz' | 'long' | 'beanie'), cap, bag, shades, beard, detail, height (scale)
 */

const smooth = (a, b, x) => { const t = MathUtils.clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = MathUtils.lerp;

export function buildCharacterRig(appearance = {}) {
  const a = {
    skin: 0xc98f68, shirt: 0xd8d4cb, jacket: 0x566b82, trousers: 0x3d4c63, shoes: 0x2b2b2e, sole: 0xe9e6df,
    hair: 0x2a2320, hairStyle: 'short', detail: 0xd0b47c, ...appearance,
  };
  const mat = (color, roughness = 0.9, extra = {}) => new MeshStandardMaterial({ color, roughness, metalness: 0, ...extra });
  const skin = mat(a.skin, 0.62), shirt = mat(a.shirt, 0.88), jeans = mat(a.trousers, 0.95), shoe = mat(a.shoes, 0.8);
  const sole = mat(a.sole, 0.7), hair = mat(a.hair, 0.78), dark = mat(0x16181a, 0.6);
  const jacket = a.jacket !== undefined && a.jacket !== null ? mat(a.jacket, 0.86, { side: DoubleSide }) : null;
  const sleeveMat = jacket || shirt;
  const trim = mat(a.detail, 0.8);

  const root = new Group();
  const put = (geometry, material, parent, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) => {
    const m = new Mesh(geometry, material);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const joint = (parent, x, y, z = 0) => { const g = new Group(); g.position.set(x, y, z); parent.add(g); return g; };
  /** a vertical capsule hanging from a pivot: `length` of straight section plus the two caps */
  const segment = (parent, material, radius, length, y0, sx = 1, sz = 1, taper = 1) => {
    const m = put(new CapsuleGeometry(radius, length, 6, 14), material, parent, 0, y0 - (length + 2 * radius) / 2 + radius, 0, sx, 1, sz);
    if (taper !== 1) m.scale.x = sx * taper;
    return m;
  };

  // ---- pelvis, spine ---------------------------------------------------------------------------------------------
  const HIP_Y = 0.93;
  const hips = joint(root, 0, HIP_Y);
  put(new SphereGeometry(0.16, 18, 12), jeans, hips, 0, 0.02, 0, 1.05, 0.78, 0.74);
  const belt = put(new TorusGeometry(0.158, 0.012, 6, 28), dark, hips, 0, 0.11, 0, 1.06, 1, 0.74);
  belt.rotation.x = Math.PI / 2;
  put(new BoxGeometry(0.03, 0.026, 0.01), trim, hips, 0, 0.11, 0.122);
  for (const s of [-1, 1]) put(new BoxGeometry(0.075, 0.085, 0.012), mat(a.trousers, 0.9), hips, s * 0.075, -0.03, -0.118);

  const spine = joint(hips, 0, 0.1);
  const chest = joint(spine, 0, 0.3);
  // torso: a lathe surface for a smooth waist -> ribcage -> shoulder line, flattened front to back
  const torsoProfile = [[0.0, 0.0], [0.152, 0.0], [0.158, 0.1], [0.172, 0.24], [0.19, 0.36], [0.19, 0.44], [0.15, 0.5], [0.07, 0.535], [0.0, 0.54]]
    .map(([r, y]) => new Vector2(r, y));
  put(new LatheGeometry(torsoProfile, 24), shirt, spine, 0, 0, 0, 1.12, 1, 0.68);
  if (jacket) {
    // open jacket shell with a gap at the front, hem below the belt, hood bunched behind the neck
    const shell = [[0.17, -0.14], [0.168, -0.08], [0.172, 0.0], [0.178, 0.1], [0.19, 0.24], [0.207, 0.36], [0.207, 0.44], [0.162, 0.505], [0.09, 0.53]]
      .map(([r, y]) => new Vector2(r, y));
    put(new LatheGeometry(shell, 28, 0.5, Math.PI * 2 - 1.0), jacket, spine, 0, 0, 0, 1.13, 1, 0.7);
    put(new TorusGeometry(0.168, 0.016, 6, 28), jacket, spine, 0, -0.135, 0, 1.13, 1, 0.7).rotation.x = Math.PI / 2; // hem
    const hood = put(new SphereGeometry(0.105, 16, 10), jacket, chest, 0, 0.17, -0.09, 1.25, 0.85, 0.75);
    hood.rotation.x = -0.35;
    put(new TorusGeometry(0.075, 0.017, 6, 18, Math.PI * 1.45), jacket, chest, 0, 0.2, 0.0, 1.1, 1, 0.9).rotation.x = Math.PI / 2 - 0.3; // collar
    put(new BoxGeometry(0.018, 0.5, 0.01), trim, spine, 0, 0.26, 0.134); // zip tape line (visible through the gap)
  }
  if (a.bag) {
    const bag = mat(a.bag, 0.9);
    put(new CapsuleGeometry(0.1, 0.2, 5, 12), bag, chest, 0, 0.07, -0.19, 1.2, 1, 0.7);
    for (const s of [-1, 1]) put(new BoxGeometry(0.04, 0.36, 0.02), bag, chest, s * 0.14, 0.11, -0.08).rotation.z = s * 0.1;
  }

  // ---- neck, head --------------------------------------------------------------------------------------------------
  const neck = joint(chest, 0, 0.225);
  put(new CylinderGeometry(0.046, 0.052, 0.1, 14), skin, neck, 0, 0.03, 0);
  const head = joint(neck, 0, 0.09);
  put(new SphereGeometry(0.098, 24, 18), skin, head, 0, 0.075, 0.005, 0.93, 1.14, 1.04); // cranium
  put(new SphereGeometry(0.075, 18, 12), skin, head, 0, 0.0, 0.02, 1.0, 0.82, 0.98); // jaw
  put(new SphereGeometry(0.019, 10, 8), skin, head, 0, 0.045, 0.108, 0.9, 1.1, 1.15); // nose
  put(new BoxGeometry(0.15, 0.014, 0.03), mat(a.skin, 0.7), head, 0, 0.098, 0.078); // brow ridge
  for (const s of [-1, 1]) {
    put(new SphereGeometry(0.022, 10, 8), skin, head, s * 0.093, 0.06, -0.005, 0.5, 1.2, 0.9); // ears
    if (!a.shades) put(new SphereGeometry(0.0125, 8, 6), dark, head, s * 0.037, 0.075, 0.087, 1, 0.8, 0.6); // eyes
  }
  if (a.shades) {
    for (const s of [-1, 1]) put(new BoxGeometry(0.056, 0.032, 0.012), dark, head, s * 0.038, 0.075, 0.1);
    put(new BoxGeometry(0.03, 0.007, 0.01), dark, head, 0, 0.082, 0.1);
    put(new BoxGeometry(0.17, 0.006, 0.01), dark, head, 0, 0.082, 0.04);
  }
  if (a.beard) {
    put(new SphereGeometry(0.079, 18, 12, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.45), mat(a.hair, 0.95), head, 0, 0.003, 0.026, 1.0, 0.85, 1.0);
  }
  const style = a.cap ? 'cap' : a.hairStyle;
  if (style === 'short' || style === 'buzz' || style === 'long') {
    const r = style === 'buzz' ? 0.102 : 0.108;
    put(new SphereGeometry(r, 24, 16, 0, Math.PI * 2, 0, style === 'buzz' ? 1.62 : 1.78), hair, head, 0, 0.082, -0.004, 0.95, 1.12, 1.07);
    if (style !== 'buzz') put(new SphereGeometry(0.095, 14, 10), hair, head, 0, 0.1, -0.05, 1.0, 0.8, 0.8); // volume at the back
    if (style === 'long') put(new CapsuleGeometry(0.08, 0.18, 4, 10), hair, head, 0, -0.07, -0.075, 1.15, 1, 0.55);
  } else if (style === 'beanie') {
    put(new SphereGeometry(0.112, 20, 12, 0, Math.PI * 2, 0, 1.6), mat(a.beanie ?? 0x3a3f4a, 0.95), head, 0, 0.098, -0.005, 0.97, 1.05, 1.08);
    put(new TorusGeometry(0.1, 0.019, 8, 24), mat(a.beanie ?? 0x3a3f4a, 0.95), head, 0, 0.11, -0.003, 0.98, 1, 1.05).rotation.x = Math.PI / 2;
  } else if (style === 'cap') {
    const capMat = mat(a.cap, 0.9);
    put(new SphereGeometry(0.112, 20, 12, 0, Math.PI * 2, 0, 1.55), capMat, head, 0, 0.105, -0.004, 0.97, 1.0, 1.08);
    const bill = put(new BoxGeometry(0.15, 0.012, 0.09), capMat, head, 0, 0.115, 0.115);
    bill.rotation.x = 0.12;
    put(new SphereGeometry(0.09, 12, 8), hair, head, 0, 0.07, -0.07, 1, 0.55, 0.7);
  }

  // ---- arms ----------------------------------------------------------------------------------------------------------
  const arms = [], forearms = [], hands = [];
  for (const s of [-1, 1]) {
    const shoulder = joint(chest, s * 0.21, 0.185);
    put(new SphereGeometry(0.056, 14, 10), sleeveMat, shoulder, 0, -0.005, 0);
    const upper = joint(shoulder, 0, 0);
    segment(upper, sleeveMat, 0.052, 0.19, 0.01, 1, 1.0);
    const fore = joint(upper, 0, -0.295);
    put(new SphereGeometry(0.046, 12, 8), sleeveMat, fore, 0, 0, 0);
    segment(fore, jacket ? sleeveMat : skin, 0.042, 0.17, 0, 1, 1.0);
    if (jacket) put(new TorusGeometry(0.043, 0.01, 6, 14), trim, fore, 0, -0.21, 0).rotation.x = Math.PI / 2; // cuff
    const hand = joint(fore, 0, -0.275);
    put(new BoxGeometry(0.07, 0.085, 0.03), skin, hand, 0, -0.04, 0, 1, 1, 1);
    for (const f of [-0.024, -0.008, 0.008, 0.024]) {
      const finger = put(new CapsuleGeometry(0.0085, 0.05, 3, 6), skin, hand, f, -0.1, 0.008);
      finger.rotation.x = -0.22;
    }
    const thumb = put(new CapsuleGeometry(0.01, 0.04, 3, 6), skin, hand, s * -0.04, -0.05, 0.016);
    thumb.rotation.set(-0.3, 0, s * 0.5);
    arms.push(upper); forearms.push(fore); hands.push(hand);
  }

  // ---- legs --------------------------------------------------------------------------------------------------------------
  const legs = [], shins = [], feet = [];
  for (const s of [-1, 1]) {
    const hip = joint(hips, s * 0.094, -0.02);
    put(new SphereGeometry(0.087, 14, 10), jeans, hip, 0, 0, 0);
    const thigh = joint(hip, 0, 0);
    put(new CylinderGeometry(0.088, 0.064, 0.44, 14), jeans, thigh, 0, -0.22, 0);
    const knee = joint(thigh, 0, -0.44);
    put(new SphereGeometry(0.064, 12, 8), jeans, knee, 0, 0, 0);
    put(new CylinderGeometry(0.063, 0.047, 0.42, 14), jeans, knee, 0, -0.21, 0);
    put(new CylinderGeometry(0.052, 0.058, 0.05, 12), jeans, knee, 0, -0.43, 0).scale.z = 1.05; // turn-up
    const foot = joint(knee, 0, -0.43);
    put(new CapsuleGeometry(0.047, 0.15, 5, 12).rotateX(Math.PI / 2), shoe, foot, 0, -0.012, 0.055, 1.05, 0.86, 1);
    put(new CapsuleGeometry(0.052, 0.17, 5, 12).rotateX(Math.PI / 2), sole, foot, 0, -0.048, 0.057, 1.08, 0.36, 1.02);
    put(new BoxGeometry(0.09, 0.008, 0.03), sole, foot, 0, 0.012, 0.103); // toe-cap stripe
    legs.push(thigh); shins.push(knee); feet.push(foot);
  }

  root.scale.setScalar(a.height ?? 1);
  return { group: root, hips, spine, chest, neck, head, arms, forearms, hands, legs, shins, feet, torso: spine, height: 1.78 * (a.height ?? 1) };
}

/** Pose reset targets so animateRig can write absolute angles every frame. */
const REST_HIP_Y = 0.93;

/**
 * Pose the rig for this frame.
 *   t        clock in seconds (idle motion)
 *   phase    gait phase (radians, advanced by the caller in proportion to ground speed)
 *   speed    ground speed m/s
 *   yawRate  rad/s the character is turning (banks into the turn)
 *   crouch   0..1 for the enter / exit car moves
 */
export function animateRig(rig, { t = 0, phase = 0, speed = 0, yawRate = 0, crouch = 0 }) {
  const move = smooth(0.15, 1.4, speed); // idle -> walking
  const run = smooth(3.4, 6.4, speed); // walking -> running
  const amp = move * lerp(0.36, 0.86, run) * Math.min(1, 0.55 + speed / 3);
  const armAmp = move * lerp(0.3, 0.95, run);
  const lean = move * lerp(0.035, 0.2, run) + crouch * 0.45;
  const breathe = Math.sin(t * 1.7);
  const idle = 1 - move;

  // pelvis: bob twice per cycle, sway sideways once, and rotate against the shoulders
  const bob = move * lerp(0.016, 0.05, run) * Math.cos(phase * 2);
  rig.hips.position.set(
    Math.sin(phase) * 0.018 * move + Math.sin(t * 0.55) * 0.012 * idle,
    REST_HIP_Y + bob - crouch * 0.2 - idle * 0.004 * breathe,
    0,
  );
  rig.hips.rotation.set(0, -Math.sin(phase) * lerp(0.1, 0.16, run) * move, Math.sin(phase) * 0.035 * move);
  rig.spine.rotation.set(lean + idle * 0.012 * breathe, Math.sin(phase) * lerp(0.16, 0.26, run) * move, -Math.sin(phase) * 0.025 * move);
  rig.chest.rotation.set(0.02 * breathe * idle, Math.sin(phase) * 0.04 * move, 0);
  rig.neck.rotation.set(-lean * 0.55, MathUtils.clamp(-yawRate * 0.09, -0.35, 0.35) + Math.sin(t * 0.37) * 0.06 * idle, 0);
  rig.head.rotation.set(-lean * 0.4 + Math.sin(phase * 2) * 0.015 * move, Math.sin(t * 0.61) * 0.1 * idle, 0);

  for (let i = 0; i < 2; i++) {
    const psi = phase + (i === 0 ? 0 : Math.PI); // leg i's own phase
    const side = i === 0 ? -1 : 1; // x side of this limb (the build loops run -1 then +1)
    // thigh: forward swing is negative rotation.x. Knee flexes through the swing, plus a little loading flex.
    const swing = Math.sin(psi);
    const thigh = -swing * amp - crouch * 0.95;
    const swingFlex = Math.max(0, Math.cos(psi + 0.5)) ** 1.3;
    const knee = move * (0.1 + swingFlex * lerp(0.75, 1.5, run) * Math.min(1, amp * 2)) + crouch * 1.35;
    rig.legs[i].rotation.set(thigh, 0, side * 0.012);
    rig.shins[i].rotation.set(knee, 0, 0);
    // ankle: keep the sole level, push off the toe as the leg trails behind
    rig.feet[i].rotation.set(-(thigh + knee) * 0.9 + Math.max(0, -swing) * 0.35 * move, 0, 0);

    // arms swing against the legs; the elbows bend more the faster we go
    const armSwing = Math.sin(psi + Math.PI);
    const forward = Math.max(0, armSwing);
    rig.arms[i].rotation.set(-armSwing * armAmp - crouch * 0.5, 0, side * (0.07 + run * 0.04));
    rig.forearms[i].rotation.set(-(0.14 + run * 0.95 + forward * 0.3 * move + idle * 0.05), 0, 0);
    rig.hands[i].rotation.set(0, 0, 0);
  }
  rig.group.rotation.z = MathUtils.clamp(-yawRate * 0.018 * Math.min(1, speed / 3), -0.14, 0.14);
}
