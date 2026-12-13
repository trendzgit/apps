import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group, Object3D } from 'three';
import { findWheelNodes, orderWheelsByCorner } from '../src/vehicles/wheelOrder.js';

test('corners are indexed the way VehiclePhysics numbers its wheels', () => {
  const entries = [
    { node: 'rear-right', x: -0.8, z: -1.3 }, // index 0
    { node: 'front-right', x: -0.8, z: 1.3 }, // index 1
    { node: 'rear-left', x: 0.8, z: -1.3 }, // index 2
    { node: 'front-left', x: 0.8, z: 1.3 }, // index 3
  ];
  assert.deepEqual(orderWheelsByCorner(entries), ['rear-right', 'front-right', 'rear-left', 'front-left']);
  // Input order must not matter.
  assert.deepEqual(orderWheelsByCorner([...entries].reverse()), ['rear-right', 'front-right', 'rear-left', 'front-left']);
});

test('wheels are bound by position even when their names are wrong', () => {
  // Deliberately mis-named: the node called "wheel_fl" actually sits at the rear-left corner.
  const entries = [
    { node: 'wheel_fl', x: 0.8, z: -1.3 },
    { node: 'wheel_rr', x: -0.8, z: 1.3 },
    { node: 'wheel_fr', x: -0.8, z: -1.3 },
    { node: 'wheel_rl', x: 0.8, z: 1.3 },
  ];
  assert.deepEqual(orderWheelsByCorner(entries), ['wheel_fr', 'wheel_rr', 'wheel_fl', 'wheel_rl']);
});

test('returns null rather than guessing when the wheels do not form one set of four', () => {
  const corner = (name, x, z) => ({ node: name, x, z });
  assert.equal(orderWheelsByCorner([corner('a', -1, -1), corner('b', -1, -1), corner('c', 1, 1), corner('d', 1, -1)]), null, 'two wheels in one corner');
  assert.equal(orderWheelsByCorner([corner('a', -1, -1), corner('b', -1, 1), corner('c', 1, -1)]), null, 'three wheels');
  assert.equal(orderWheelsByCorner([corner('a', 0, -1), corner('b', -1, 1), corner('c', 1, -1), corner('d', 1, 1)]), null, 'wheel centred on the car axis');
  assert.equal(orderWheelsByCorner([corner('a', NaN, -1), corner('b', -1, 1), corner('c', 1, -1), corner('d', 1, 1)]), null, 'empty node (NaN centre)');
});

test('findWheelNodes returns the outer wheel of each wheel group, not the tyre inside it', () => {
  const root = new Group();
  for (const name of ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']) {
    const wheel = new Group();
    wheel.name = name;
    const tyre = new Object3D();
    tyre.name = name + '-tyre';
    wheel.add(tyre);
    root.add(wheel);
  }
  const body = new Object3D();
  body.name = 'body';
  root.add(body);
  const found = findWheelNodes(root).map((n) => n.name).sort();
  assert.deepEqual(found, ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']);
});
