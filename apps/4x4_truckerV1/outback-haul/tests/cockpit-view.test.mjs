import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDomStub } from './helpers/dom-stub.mjs';

installDomStub();
const { createCockpit } = await import('../src/vehicles/cockpit.js');
const { VEHICLES } = await import('../src/vehicles/vehicleDefs.js');
const { COCKPIT_FOV } = await import('../src/game/cameraRig.js');
const { measureCockpit, dummyTexture } = await import('./helpers/cockpit-coverage.mjs');

const cars = VEHICLES.filter((v) => !v.quad);

// The interior is modelled on a modern compact SUV (deep dash, panoramic display, flat-bottom wheel, grey pillars), which
// takes more of the frame than the old low, minimal dash did: the outside view is now ~60 % of a 16:9 frame (was ~80 %).
// The camera sits on the car's centre line (see cockpitEye), so both doors and the full dash width are in view.
// DASH_DROP in src/vehicles/cockpit.js trades dashboard against road; these limits keep it from creeping further.
test('the cockpit leaves about 60 % of a 16:9 frame to the outside world (rim, rails and a little bonnet included)', () => {
  for (const def of cars) {
    const m = measureCockpit(createCockpit(def, null, dummyTexture()), { def, vfov: COCKPIT_FOV, aspect: 16 / 9 });
    console.log(`  ${def.name}: ${((1 - m.covered) * 100).toFixed(1)} % outside view (16:9)`);
    assert.ok(1 - m.covered >= 0.58, `${def.name}: only ${((1 - m.covered) * 100).toFixed(1)} % of the frame is outside view`);
  }
});

test('phones in landscape (20:9) and 4:3 tablets keep a clear view too', () => {
  for (const def of cars) {
    for (const [aspect, minimum] of [[20 / 9, 0.6], [4 / 3, 0.56]]) {
      const m = measureCockpit(createCockpit(def, null, dummyTexture()), { def, vfov: COCKPIT_FOV, aspect });
      assert.ok(1 - m.covered >= minimum, `${def.name} @${aspect.toFixed(2)}: ${((1 - m.covered) * 100).toFixed(1)} % outside, wanted ${minimum * 100} %`);
    }
  }
});

test('the road straight ahead is not hidden: the central strip stays mostly open', () => {
  for (const def of cars) {
    const m = measureCockpit(createCockpit(def, null, dummyTexture()), { def, vfov: COCKPIT_FOV, aspect: 16 / 9 });
    assert.ok(m.centre <= 0.45, `${def.name}: ${(m.centre * 100).toFixed(0)} % of the centre strip is covered`);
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
    assert.ok(m.covered < 0.08, `${def.name}: wheel + hands cover ${(m.covered * 100).toFixed(1)} % of the frame`);
    assert.ok(m.top > 0.6, `${def.name}: the wheel reaches up to ${(m.top * 100).toFixed(0)} % from the top of the frame`);
  }
});
