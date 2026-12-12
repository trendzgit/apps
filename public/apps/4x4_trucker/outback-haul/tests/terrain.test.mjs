import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDomStub } from './helpers/dom-stub.mjs';

installDomStub();
const { PhysicsWorld } = await import('../src/engine/physics.js');
const { createTerrainGeometry } = await import('../src/maps/builders/terrain.js');
const { default: farmland } = await import('../src/maps/farmland.js');

const SIZE = 1000, SEG = 240, STEP = SIZE / SEG;

test('terrain normals point up (triangle winding is correct after re-indexing)', () => {
  const geo = createTerrainGeometry({ size: SIZE, segments: SEG, heightAt: () => 0, colorAt: () => [1, 1, 1] });
  const n = geo.attributes.normal.array;
  for (let i = 1; i < n.length; i += 3 * 97) assert.ok(n[i] > 0.999, `normal y=${n[i]} at vertex ${i / 3}`);
});

test('drawn terrain matches the physics surface everywhere the car can drive', () => {
  const physics = new PhysicsWorld();
  physics.setTerrain(farmland.heightAt, SIZE, SEG);
  const geo = createTerrainGeometry({ size: SIZE, segments: SEG, heightAt: farmland.heightAt, colorAt: () => [1, 1, 1] });
  const pos = geo.attributes.position.array, idx = geo.index.array;

  // Vertex (ix, iy) of the grid sits at world x = -500 + ix*STEP, z = -500 + iy*STEP.
  const v0 = 3 * (5 + (SEG + 1) * 7);
  assert.ok(Math.abs(pos[v0] - (-SIZE / 2 + 5 * STEP)) < 1e-3 && Math.abs(pos[v0 + 2] - (-SIZE / 2 + 7 * STEP)) < 1e-3, 'grid layout changed');

  // Render height at (x, z): find the cell, then interpolate on the triangle of that cell that contains the point.
  const renderAt = (x, z) => {
    const ix = Math.min(SEG - 1, Math.floor((x + SIZE / 2) / STEP));
    const iy = Math.min(SEG - 1, Math.floor((z + SIZE / 2) / STEP));
    const cell = iy * SEG + ix;
    for (let t = 0; t < 2; t++) {
      const k = cell * 6 + t * 3;
      const v = [idx[k], idx[k + 1], idx[k + 2]].map((i) => ({ x: pos[3 * i], y: pos[3 * i + 1], z: pos[3 * i + 2] }));
      const d = (v[1].z - v[2].z) * (v[0].x - v[2].x) + (v[2].x - v[1].x) * (v[0].z - v[2].z);
      const l0 = ((v[1].z - v[2].z) * (x - v[2].x) + (v[2].x - v[1].x) * (z - v[2].z)) / d;
      const l1 = ((v[2].z - v[0].z) * (x - v[2].x) + (v[0].x - v[2].x) * (z - v[2].z)) / d;
      const l2 = 1 - l0 - l1;
      const eps = -1e-9;
      if (l0 >= eps && l1 >= eps && l2 >= eps) return l0 * v[0].y + l1 * v[1].y + l2 * v[2].y;
    }
    return NaN;
  };

  let seed = 777, worst = 0, checked = 0;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 20000; k++) {
    const x = -470 + rand() * 940, z = -470 + rand() * 940;
    const r = renderAt(x, z);
    if (!Number.isFinite(r)) continue;
    checked++;
    worst = Math.max(worst, Math.abs(r - physics.surfaceHeight(x, z)));
  }
  assert.ok(checked > 19000, `only ${checked} points landed inside triangles`);
  assert.ok(worst < 1e-3, `render and physics disagree by up to ${(worst * 100).toFixed(2)} cm`);
});

test('physics surface stays close to the analytic terrain (sampling error only)', () => {
  const physics = new PhysicsWorld();
  physics.setTerrain(farmland.heightAt, SIZE, SEG);
  let worst = 0;
  for (let x = -460; x <= -180; x += 3) for (let z = -460; z <= -230; z += 3) {
    worst = Math.max(worst, Math.abs(physics.surfaceHeight(x, z) - farmland.heightAt(x, z)));
  }
  assert.ok(worst < 0.25, `physics differs from the analytic terrain by ${(worst * 100).toFixed(1)} cm`);
});

test('road ribbons sit just above the physics surface, not 8.5 cm above it', async () => {
  const physics = new PhysicsWorld();
  physics.setTerrain(farmland.heightAt, SIZE, SEG);
  const { Group } = await import('three');
  const group = new Group();
  const rr = await import('../src/maps/builders/riverRidge.js');
  rr.buildRiverRidge({ group, baseHeightAt: () => 0, heightAt: farmland.heightAt, low: false, physics });
  // The trail ribbon is the mesh with the trail colour (0xb99a70).
  const trail = group.children.find((o) => o.isMesh && o.material?.color?.getHex() === 0xb99a70);
  assert.ok(trail, 'trail mesh not found');
  const p = trail.geometry.attributes.position.array;
  let dry = 0, worst = 0;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    if (rr.riverRidgeWaterAt(x, z)) continue;
    dry++;
    worst = Math.max(worst, Math.abs(y - (physics.surfaceHeight(x, z) + 0.03)));
  }
  assert.ok(dry > 100);
  assert.ok(worst < 1e-3, `dry trail vertices are off the physics surface + 3 cm by up to ${(worst * 100).toFixed(2)} cm`);
  const roundedRockBodies = physics.mapBodies.filter((body) => body.shapes.some((shape) => Number.isFinite(shape.radius)));
  assert.ok(roundedRockBodies.length >= 25, `expected 3D river/ford rock bodies, found ${roundedRockBodies.length}`);
});
