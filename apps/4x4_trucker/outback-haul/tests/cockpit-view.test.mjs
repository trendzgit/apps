import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDomStub } from './helpers/dom-stub.mjs';

installDomStub();
const { createCockpit } = await import('../src/vehicles/cockpit.js');
const { VEHICLES } = await import('../src/vehicles/vehicleDefs.js');
const { COCKPIT_FOV } = await import('../src/game/cameraRig.js');
const { measureCockpit, dummyTexture } = await import('./helpers/cockpit-coverage.mjs');

const cars = VEHICLES.filter((v) => !v.quad);

test('the fuller SUV cockpit still leaves a clear majority of a 16:9 frame for the trail', () => {
  for (const def of cars) {
    const m = measureCockpit(createCockpit(def, null, dummyTexture()), { def, vfov: COCKPIT_FOV, aspect: 16 / 9 });
    console.log(`  ${def.name}: ${((1 - m.covered) * 100).toFixed(1)} % outside view (16:9)`);
    assert.ok(1 - m.covered >= 0.56, `${def.name}: only ${((1 - m.covered) * 100).toFixed(1)} % of the frame is outside view`);
  }
});

test('phones in landscape (20:9) and 4:3 tablets keep a clear view too', () => {
  for (const def of cars) {
    for (const [aspect, minimum] of [[20 / 9, 0.62], [4 / 3, 0.45]]) {
      const m = measureCockpit(createCockpit(def, null, dummyTexture()), { def, vfov: COCKPIT_FOV, aspect });
      assert.ok(1 - m.covered >= minimum, `${def.name} @${aspect.toFixed(2)}: ${((1 - m.covered) * 100).toFixed(1)} % outside, wanted ${minimum * 100} %`);
    }
  }
});

test('the road straight ahead is not hidden: the central strip stays mostly open', () => {
  for (const def of cars) {
    const m = measureCockpit(createCockpit(def, null, dummyTexture()), { def, vfov: COCKPIT_FOV, aspect: 16 / 9 });
    assert.ok(m.centre <= 0.48, `${def.name}: ${(m.centre * 100).toFixed(0)} % of the centre strip is covered`);
  }
});

test('the steering wheel and hands stay in the lower part of the frame', () => {
  for (const def of cars) {
    const group = createCockpit(def, null, dummyTexture());
    const wheel = group.userData.wheelRoot;
    assert.ok(wheel, 'wheelRoot is exposed');
    const lone = createCockpit(def, null, dummyTexture());
    lone.children.forEach((child) => { if (child !== lone.userData.wheelRoot) child.visible = false; });
    const m = measureCockpit(lone, { def, vfov: COCKPIT_FOV, aspect: 16 / 9 });
    assert.ok(m.covered < 0.12, `${def.name}: wheel + hands cover ${(m.covered * 100).toFixed(1)} % of the frame`);
    assert.ok(m.top > 0.6, `${def.name}: the wheel reaches up to ${(m.top * 100).toFixed(0)} % from the top of the frame`);
  }
});

test('the steering wheel exposes marked cruise-control and lane-assist pads', () => {
  for (const def of cars) {
    const group = createCockpit(def, null, dummyTexture());
    const controls = group.userData.wheelControls;
    assert.ok(controls?.cruise, `${def.name}: cruise-control pad is present`);
    assert.ok(controls?.laneAssist, `${def.name}: lane-assist pad is present`);
    assert.equal(controls.cruise.userData.control, 'cruise');
    assert.equal(controls.laneAssist.userData.control, 'laneAssist');
    assert.ok(controls.cruise.children.some((child) => child.userData.control === 'cruise'));
    assert.ok(controls.laneAssist.children.some((child) => child.userData.control === 'laneAssist'));
  }
});


test('SUV cockpit keeps slim A-pillars and mirrors near the outer windshield corners', () => {
  for (const def of cars) {
    const group = createCockpit(def, null, dummyTexture());
    for (const side of [-1, 1]) {
      const pillar = group.getObjectByName(`cockpit-a-pillar-${side}`);
      assert.ok(pillar, `${def.name}: ${side} A-pillar is present`);
      assert.ok(pillar.geometry.parameters.width <= 0.055, `${def.name}: A-pillar remains visually slim`);
    }
    const mirrors = group.userData.sideMirrors;
    assert.equal(mirrors?.length, 2, `${def.name}: both wing mirrors are present`);
    for (const mirror of mirrors) {
      assert.ok(mirror.housing.position.z > def.eye[1] + 0.8, `${def.name}: mirror sits near the windshield corners`);
      assert.ok(mirror.glass.position.y > def.eye[0] - 0.22, `${def.name}: mirror remains above the door beltline`);
      assert.ok(Math.abs(mirror.glass.position.y - (def.eye[0] - 0.14)) < 1e-6, `${def.name}: mirror is lowered to the revised eye-line`);
    }
    assert.ok(group.getObjectByName('cockpit-windscreen-header'));
  }
});
