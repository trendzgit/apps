// Animal behaviour as pure functions: no rendering, so it can be unit-tested.
// animals.js turns the state into models and animation clips.
//
// Headings follow the game's convention: forward = (sin h, cos h) on the ground plane.

// Models are Kenney "Cube Pets" (CC0). `length` is the target body length in metres, used to scale
// each model; `facing` is a yaw offset in case a model's front is not +z.
export const SPECIES = {
  cow:  { file: 'animal-cow.glb',  length: 2.0, walk: 0.9, run: 3.2, fleeRadius: 9,  facing: 0 },
  pig:  { file: 'animal-pig.glb',  length: 1.2, walk: 0.9, run: 3.0, fleeRadius: 8,  facing: 0 },
  deer: { file: 'animal-deer.glb', length: 1.8, walk: 1.3, run: 6.0, fleeRadius: 13, facing: 0 },
  fox:  { file: 'animal-fox.glb',  length: 0.9, walk: 1.2, run: 5.0, fleeRadius: 11, facing: 0 },
};

const FLEE_TIME = 4;      // seconds an animal keeps running after the car was close
const WANDER_RANGE = 7;   // metres an animal walks to when it picks a new spot
const HOME_RADIUS = 14;   // animals stay within this distance of where their herd was placed
const TURN_RATE = 3.2;    // radians per second

export function createAnimal(species, x, z, rnd) {
  return {
    species, x, z,
    home: { x, z },
    heading: rnd() * Math.PI * 2,
    state: 'graze',          // 'graze' | 'walk' | 'flee'
    timer: 2 + rnd() * 4,    // grazing time left
    flee: 0,                 // flee time left
    tx: x, tz: z,            // walk target
  };
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const turnToward = (current, target, maxStep) => {
  const d = wrap(target - current);
  return current + Math.max(-maxStep, Math.min(maxStep, d));
};

/** Try to take one step along the current heading; turn away from anything blocked. */
function step(a, dt, speed, placeOk, rnd) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const nx = a.x + Math.sin(a.heading) * speed * dt;
    const nz = a.z + Math.cos(a.heading) * speed * dt;
    const inHome = Math.hypot(nx - a.home.x, nz - a.home.z) <= HOME_RADIUS;
    if (inHome && placeOk(nx, nz)) { a.x = nx; a.z = nz; return true; }
    a.heading += (rnd() < 0.5 ? 1 : -1) * (Math.PI / 3 + rnd() * 0.4);
  }
  return false;
}

/**
 * Advance one animal by dt seconds.
 * car: { x, z } the player's position. placeOk(x, z) says whether an animal may stand there.
 */
export function stepAnimal(a, dt, car, placeOk, rnd) {
  const sp = a.species;
  const dCar = Math.hypot(a.x - car.x, a.z - car.z);

  // Anything that comes within the flee radius sends the animal running directly away.
  if (dCar < sp.fleeRadius) {
    if (a.state !== 'flee') a.heading = Math.atan2(a.x - car.x, a.z - car.z) + (rnd() - 0.5) * 0.4;
    a.state = 'flee';
    a.flee = FLEE_TIME;
  }

  if (a.state === 'flee') {
    a.flee -= dt;
    if (a.flee <= 0) { a.state = 'graze'; a.timer = 3 + rnd() * 4; }
  } else if (a.state === 'graze') {
    a.timer -= dt;
    if (a.timer <= 0) {
      const angle = rnd() * Math.PI * 2;
      const r = 2 + rnd() * (WANDER_RANGE - 2);
      a.tx = a.x + Math.cos(angle) * r;
      a.tz = a.z + Math.sin(angle) * r;
      a.state = 'walk';
    }
  }

  if (a.state === 'walk') {
    const dx = a.tx - a.x, dz = a.tz - a.z;
    if (Math.hypot(dx, dz) < 0.4) { a.state = 'graze'; a.timer = 3 + rnd() * 5; return a; }
    a.heading = turnToward(a.heading, Math.atan2(dx, dz), TURN_RATE * dt);
  }

  if (a.state === 'flee' || a.state === 'walk') {
    const speed = a.state === 'flee' ? sp.run : sp.walk;
    if (!step(a, dt, speed, placeOk, rnd)) {
      // Boxed in: stop and graze rather than walk into the road or the river.
      a.state = 'graze';
      a.timer = 1 + rnd() * 2;
    }
  }
  return a;
}
