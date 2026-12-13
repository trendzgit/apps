import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Group } from 'three';
import { installDomStub } from './helpers/dom-stub.mjs';

installDomStub();
const { buildCharacterRig, animateRig } = await import('../src/game/characterRig.js');
const { CharacterController } = await import('../src/game/characterController.js');

test('the character has human proportions and clothing layers', () => {
  const rig = buildCharacterRig({});
  rig.group.updateMatrixWorld(true);
  const size = new Box3().setFromObject(rig.group).getSize(new (rig.group.position.constructor)());
  assert.ok(size.y > 1.7 && size.y < 1.9, `height ${size.y.toFixed(2)} m`);
  assert.ok(size.x > 0.4 && size.x < 0.8, `shoulder-to-hand width ${size.x.toFixed(2)} m`);
  let meshes = 0;
  rig.group.traverse((o) => { if (o.isMesh) meshes++; });
  assert.ok(meshes >= 55, `${meshes} parts: more than a box mannequin`);
  for (const key of ['hips', 'spine', 'chest', 'neck', 'head']) assert.ok(rig[key], key);
  assert.equal(rig.legs.length, 2); assert.equal(rig.shins.length, 2); assert.equal(rig.arms.length, 2); assert.equal(rig.forearms.length, 2);
});

test('every look builds, and a tall character scales uniformly', () => {
  for (const look of [{}, { jacket: null, cap: 0xff0000 }, { hairStyle: 'long', bag: 0x553322 }, { hairStyle: 'buzz', beard: true, shades: true }, { hairStyle: 'beanie' }, { height: 1.08 }]) {
    const rig = buildCharacterRig(look);
    animateRig(rig, { t: 1, phase: 1, speed: 3 });
    assert.ok(rig.group);
  }
  assert.ok(buildCharacterRig({ height: 1.1 }).group.scale.y === 1.1);
});

test('the gait stays within human joint limits at every speed', () => {
  const rig = buildCharacterRig({});
  for (const speed of [0, 0.5, 1.5, 3, 5, 7, 8]) {
    for (let phase = 0; phase < Math.PI * 2; phase += 0.2) {
      animateRig(rig, { t: phase, phase, speed, yawRate: 1.5 });
      for (const knee of rig.shins) assert.ok(knee.rotation.x >= -0.01 && knee.rotation.x < 2.2, `knee ${knee.rotation.x}`);
      for (const elbow of rig.forearms) assert.ok(elbow.rotation.x <= 0.01 && elbow.rotation.x > -1.9, `elbow ${elbow.rotation.x}`);
      for (const thigh of rig.legs) assert.ok(Math.abs(thigh.rotation.x) < 1.3, `thigh ${thigh.rotation.x}`);
      assert.ok(Math.abs(rig.spine.rotation.x) < 0.5 && Math.abs(rig.spine.rotation.y) < 0.4);
      assert.ok(rig.hips.position.y > 0.85 && rig.hips.position.y < 0.99, `hips ${rig.hips.position.y}`);
      for (const o of [rig.hips, rig.spine, rig.head, ...rig.legs, ...rig.arms]) assert.ok(Number.isFinite(o.rotation.x + o.rotation.y + o.rotation.z));
    }
  }
});

test('legs swing opposite each other, arms opposite their legs, and running swings further', () => {
  const rig = buildCharacterRig({});
  animateRig(rig, { phase: 1.2, speed: 2 });
  assert.ok(rig.legs[0].rotation.x * rig.legs[1].rotation.x < 0, 'legs alternate');
  assert.ok(rig.arms[0].rotation.x * rig.legs[0].rotation.x < 0, 'arm swings against the same-side leg');
  const walk = Math.abs(rig.legs[0].rotation.x);
  animateRig(rig, { phase: 1.2, speed: 7 });
  assert.ok(Math.abs(rig.legs[0].rotation.x) > walk, 'running strides wider');
  assert.ok(rig.spine.rotation.x > 0.12, 'and leans forward');
});

test('the body turns smoothly instead of snapping to the heading', () => {
  const c = new CharacterController(new Group(), {});
  c.facing = 0;
  const trace = [];
  for (let i = 0; i < 60; i++) { c._face(1 / 60, Math.PI * 0.95, 14); trace.push(c.facing); }
  assert.ok(trace[0] < 0.8, `first frame turned ${trace[0].toFixed(2)} rad of ${Math.PI * 0.95}`);
  assert.ok(Math.abs(trace[59] - Math.PI * 0.95) < 0.05, 'but arrives');
  for (let i = 1; i < trace.length; i++) assert.ok(trace[i] >= trace[i - 1], 'monotonic');
});
