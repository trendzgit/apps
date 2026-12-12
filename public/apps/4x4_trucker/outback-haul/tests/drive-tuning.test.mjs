import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DRIVE_TUNING, shouldUseDriftBrake, steeringRatioForSpeed,
  steeringResponseForSpeed, wheelBrakeFraction,
} from '../src/engine/driveTuning.js';
import { baseTyreGrip } from '../src/engine/suspensionTuning.js';

test('steering retains useful angle at speed and stays progressive', () => {
  assert.equal(steeringRatioForSpeed(0), 1);
  assert.ok(steeringRatioForSpeed(24) > 0.55, 'high-speed steering was reduced too far');
  let previous = 1;
  for (let speed = 0; speed <= 30; speed += 0.25) {
    const ratio = steeringRatioForSpeed(speed);
    assert.ok(ratio <= previous + 1e-12, `steering ratio rose at ${speed} m/s`);
    previous = ratio;
  }
  assert.ok(steeringResponseForSpeed(0) > steeringResponseForSpeed(28));
});

test('brake and steering together trigger rear-axle drift assistance only at speed', () => {
  assert.equal(shouldUseDriftBrake({ br: 1, st: 0.7 }, DRIVE_TUNING.driftMinSpeed + 1), true);
  assert.equal(shouldUseDriftBrake({ br: 1, st: 0.05 }, 12), false);
  assert.equal(shouldUseDriftBrake({ br: 0, st: 0.7 }, 12), false);
  assert.equal(shouldUseDriftBrake({ br: 1, st: 0.7 }, 2), false);
});

test('drift keeps front brake authority while biasing braking to the rear axle', () => {
  const normal = [0, 1, 2, 3].map((index) => wheelBrakeFraction(index, false));
  const drift = [0, 1, 2, 3].map((index) => wheelBrakeFraction(index, true));
  assert.ok(Math.abs(normal.reduce((a, b) => a + b, 0) - 1) < 1e-12);
  assert.ok(Math.abs(drift.reduce((a, b) => a + b, 0) - 1) < 1e-12);
  assert.ok(drift[0] > drift[1] && drift[2] > drift[3]);
  assert.ok(drift[1] > 0 && drift[3] > 0, 'front braking must remain available');
});


test('baseline tyre grip is a little firmer on road and gravel while loose surfaces stay distinct', () => {
  assert.equal(baseTyreGrip({ grip: 1, offroad: false }), 1.02);
  assert.equal(baseTyreGrip({ grip: 1, offroad: true }), 1.08);
  assert.ok(baseTyreGrip({ grip: 0.5, offroad: true }) < baseTyreGrip({ grip: 1, offroad: true }) * 0.51,
    'mud must remain materially lower-grip than packed gravel');
  assert.ok(Math.abs(baseTyreGrip({ grip: 1, offroad: true }, true) - 1.1448) < 1e-10,
    'low range keeps its existing small grip multiplier');
});
