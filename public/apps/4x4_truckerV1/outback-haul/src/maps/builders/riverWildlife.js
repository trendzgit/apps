import {
  ConeGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry,
} from 'three';
import { makeRng } from '../../util/math.js';
import { RIVER_Z_MIN, RIVER_Z_MAX } from './riverRidge.js';

/** A small, procedural waterfowl group. No external model request and no physics bodies. */
export function createRiverWildlife({ group, low = false, waterAt, waterHeightAt, centerXAt, seed = 4817 }) {
  const rnd = makeRng(seed);
  const count = low ? 2 : 5;
  const bodyGeometry = new SphereGeometry(1, 12, 9);
  const headGeometry = new SphereGeometry(1, 10, 8);
  const wingGeometry = new SphereGeometry(1, 9, 7);
  const eyeGeometry = new SphereGeometry(1, 6, 5);
  const beakGeometry = new ConeGeometry(0.075, 0.18, 6).rotateX(Math.PI / 2);
  const bodyMaterial = new MeshStandardMaterial({ color: 0x514638, roughness: 0.9 });
  const breastMaterial = new MeshStandardMaterial({ color: 0x9b8765, roughness: 0.92 });
  const headMaterial = new MeshStandardMaterial({ color: 0x34443b, roughness: 0.8 });
  const wingMaterial = new MeshStandardMaterial({ color: 0x6b5844, roughness: 0.92 });
  const beakMaterial = new MeshStandardMaterial({ color: 0xd19b42, roughness: 0.82 });
  const eyeMaterial = new MeshStandardMaterial({ color: 0x171816, roughness: 0.55 });
  const ducks = [];

  const makeDuck = (index) => {
    const holder = new Group();
    const body = new Mesh(bodyGeometry, bodyMaterial);
    body.scale.set(0.29, 0.16, 0.47);
    holder.add(body);

    const breast = new Mesh(bodyGeometry, breastMaterial);
    breast.position.set(0, -0.025, 0.13);
    breast.scale.set(0.235, 0.13, 0.26);
    holder.add(breast);

    const head = new Mesh(headGeometry, headMaterial);
    head.position.set(0, 0.12, 0.37);
    head.scale.setScalar(0.145);
    holder.add(head);

    const beak = new Mesh(beakGeometry, beakMaterial);
    beak.position.set(0, 0.095, 0.52);
    holder.add(beak);

    for (const side of [-1, 1]) {
      const wing = new Mesh(wingGeometry, wingMaterial);
      wing.position.set(side * 0.205, 0.015, -0.015);
      wing.scale.set(0.12, 0.065, 0.28);
      wing.rotation.z = side * -0.13;
      holder.add(wing);

      const eye = new Mesh(eyeGeometry, eyeMaterial);
      eye.position.set(side * 0.126, 0.16, 0.405);
      eye.scale.setScalar(0.022);
      holder.add(eye);
    }

    holder.userData.phase = rnd() * Math.PI * 2;
    holder.userData.baseYaw = rnd() * Math.PI * 2;
    holder.userData.index = index;
    group.add(holder);
    return holder;
  };

  for (let i = 0; i < count; i++) {
    let x = 0, z = 0, placed = false;
    for (let tries = 0; tries < 300; tries++) {
      z = RIVER_Z_MIN + 18 + rnd() * (RIVER_Z_MAX - RIVER_Z_MIN - 36);
      const offset = (rnd() - 0.5) * 5.6;
      x = centerXAt(z) + offset;
      if (waterAt(x, z) && ducks.every((d) => Math.hypot(d.x - x, d.z - z) > 9)) {
        placed = true;
        break;
      }
    }
    if (!placed) continue;
    ducks.push({
      x, z, offset: x - centerXAt(z), heading: 0,
      escapeX: 0, escapeZ: 0, flee: 0,
      holder: makeDuck(i),
    });
  }

  const spots = ducks.map(({ x, z }) => ({ x, z }));
  let clock = 0;
  return {
    spots,
    update(dt, env) {
      clock += dt;
      const player = env?.gameMode === 'vehicle' ? env.player : null;
      for (const duck of ducks) {
        const dx = duck.x - (player?.x ?? 1e6);
        const dz = duck.z - (player?.z ?? 1e6);
        const distance = Math.hypot(dx, dz);
        if (distance < 12 && distance > 0.01) {
          duck.flee = 2.8;
          duck.escapeX = dx / distance;
          duck.escapeZ = dz / distance;
        }

        let nextX, nextZ;
        if (duck.flee > 0) {
          duck.flee = Math.max(0, duck.flee - dt);
          nextX = duck.x + duck.escapeX * 2.7 * dt;
          nextZ = duck.z + duck.escapeZ * 2.7 * dt;
        } else {
          nextZ = duck.z + 0.035 * dt; // slow drift with the downstream current
          nextX = centerXAt(nextZ) + duck.offset + Math.sin(clock * 0.42 + duck.holder.userData.phase) * 0.1;
        }

        nextZ = Math.max(RIVER_Z_MIN + 5, Math.min(RIVER_Z_MAX - 5, nextZ));
        if (!waterAt(nextX, nextZ)) {
          nextX = centerXAt(nextZ) + duck.offset * 0.35;
          if (!waterAt(nextX, nextZ)) nextX = centerXAt(nextZ);
        }
        duck.x = nextX;
        duck.z = nextZ;
        duck.heading = duck.flee > 0
          ? Math.atan2(duck.escapeX, duck.escapeZ)
          : Math.atan2(Math.sin(clock * 0.17 + duck.holder.userData.phase) * 0.12, 1);

        const bob = Math.sin(clock * 2.1 + duck.holder.userData.phase) * 0.025;
        duck.holder.position.set(duck.x, waterHeightAt(duck.x, duck.z) + 0.045 + bob, duck.z);
        duck.holder.rotation.y = duck.heading + duck.holder.userData.baseYaw * 0.12;
      }
    },
  };
}
