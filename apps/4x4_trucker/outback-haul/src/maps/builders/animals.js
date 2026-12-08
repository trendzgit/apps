// Animal herds. Models are Kenney "Cube Pets" (CC0), loaded from the same pinned
// asset repository as the rest of the scenery, with idle, walk and run clips.
//
// Animals are scenery: they have no physics body and do not block the car. Their behaviour (fleeing from the
// car, grazing, staying in their home area, keeping off the road and the river) is in animalBehaviour.js.

import { AnimationMixer, Box3, Group, LoopRepeat, Vector3 } from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { createModelLoader, loadGltfWithFallback } from '../../util/modelAssetLoader.js';
import { makeRng } from '../../util/math.js';
import { KENNEY_LIBRARY_BASE } from './assetSources.js';
import { SPECIES, createAnimal, stepAnimal } from './animalBehaviour.js';

const HERD_PLAN_NORMAL = [['cow', 3], ['deer', 2], ['pig', 2], ['fox', 2]];
const HERD_PLAN_LOW = [['cow', 2], ['deer', 1], ['pig', 1]];
const VALLEY_HALF = 380;          // herds are placed inside the valley
const HERD_SPACING = 60;          // metres between herd centres
const FADE = 0.25;                // seconds to cross-fade between animation clips
const CLIP_FOR_STATE = { graze: 'eat', walk: 'walk', flee: 'run' };
const animalLoader = createModelLoader(null);
const animalModelCache = new Map();

function loadAnimalModel(id) {
  if (!animalModelCache.has(id)) {
    const request = loadGltfWithFallback(animalLoader, [`${KENNEY_LIBRARY_BASE}packs/cube-pets/${SPECIES[id].file}`])
      .catch((error) => {
        animalModelCache.delete(id); // a transient CDN failure should not poison later retries
        throw error;
      });
    animalModelCache.set(id, request);
  }
  return animalModelCache.get(id);
}

/**
 * @param {object} o
 * @param {Group} o.group          map group; herds are added to it once their models have loaded
 * @param {function} o.heightAt    terrain height (x, z) for placing each animal on the ground
 * @param {function} o.placeOk     (x, z) => boolean; where animals may stand (fields, clear of road and river)
 * @param {boolean} [o.low]        fewer animals on low-quality devices
 * @returns {{ update(dt: number, env: object): void }}
 */
export function createAnimalHerd({
  group, heightAt, placeOk, low = false, seed = 2026,
  speciesPlan = HERD_PLAN_NORMAL, lowSpeciesPlan = HERD_PLAN_LOW,
  bounds = { minX: -VALLEY_HALF, maxX: VALLEY_HALF, minZ: -VALLEY_HALF, maxZ: VALLEY_HALF },
  herdSpacing = HERD_SPACING,
}) {
  const rnd = makeRng(seed);
  const plan = low ? lowSpeciesPlan : speciesPlan;
  const animals = [];     // { behaviour, holder, mixer, actions, clip, species }
  const herdCentres = [];

  // Choose herd centres: inside the valley, on open ground, and well apart from each other.
  for (const [id, count] of plan) {
    for (let t = 0; t < 4000; t++) {
      const x = bounds.minX + rnd() * (bounds.maxX - bounds.minX);
      const z = bounds.minZ + rnd() * (bounds.maxZ - bounds.minZ);
      if (!placeOk(x, z)) continue;
      if (herdCentres.some((c) => Math.hypot(c.x - x, c.z - z) < herdSpacing)) continue;
      herdCentres.push({ x, z });
      for (let k = 0; k < count; k++) {
        const ax = x + (rnd() * 2 - 1) * 4, az = z + (rnd() * 2 - 1) * 4;
        if (!placeOk(ax, az)) continue;
        animals.push({ id, behaviour: createAnimal(SPECIES[id], ax, az, rnd) });
      }
      break;
    }
  }
  // The chosen spots are exposed so tests can check placement without loading any models.
  const spots = animals.map((a) => ({ id: a.id, x: a.behaviour.x, z: a.behaviour.z }));
  if (!animals.length) return { update() {}, spots };

  // Load each species once; every animal of that species gets its own skinned copy.
  const species = [...new Set(animals.map((a) => a.id))];
  const models = new Map();
  Promise.all(species.map((id) =>
    loadAnimalModel(id).then((gltf) => models.set(id, gltf)),
  ))
    .then(() => {
      // If the map was unloaded while the models were loading, do not mount into a dead group.
      if (!group.parent) return;
      for (const a of animals) mount(a, models.get(a.id));
    })
    .catch((error) => console.info(`[animals] models unavailable, herds skipped: ${error?.message || error}`));

  const mounted = [];
  function mount(a, gltf) {
    if (!gltf) return;
    const root = cloneSkinned(gltf.scene);
    // Scale each model so its body length matches the species, whatever units the file uses.
    const size = new Box3().setFromObject(root).getSize(new Vector3());
    const scale = SPECIES[a.id].length / Math.max(size.x, size.z, 1e-6);
    root.scale.setScalar(scale);
    const box = new Box3().setFromObject(root);
    const centre = box.getCenter(new Vector3());
    root.position.set(-centre.x, -box.min.y, -centre.z); // stand on the ground, centred on the holder
    const holder = new Group();
    holder.add(root);
    group.add(holder);

    const mixer = new AnimationMixer(root);
    const actions = {};
    for (const clip of gltf.animations) {
      const action = mixer.clipAction(clip);
      action.setLoop(LoopRepeat, Infinity);
      actions[clip.name] = action;
    }
    const first = actions.idle || Object.values(actions)[0];
    first?.play();
    mounted.push({ ...a, holder, mixer, actions, clip: 'idle' });
  }

  return {
    spots,
    update(dt, env) {
      if (!mounted.length) return;
      const player = env?.player;
      const car = player ? { x: player.x, z: player.z } : { x: 1e9, z: 1e9 };
      for (const m of mounted) {
        stepAnimal(m.behaviour, dt, car, placeOk, rnd);
        const b = m.behaviour;
        m.holder.position.set(b.x, heightAt(b.x, b.z), b.z);
        m.holder.rotation.y = b.heading + SPECIES[m.id].facing;

        const wanted = CLIP_FOR_STATE[b.state] || 'idle';
        if (wanted !== m.clip) {
          const from = m.actions[m.clip] || m.actions.idle;
          const to = m.actions[wanted] || m.actions.idle;
          if (to && to !== from) { from?.fadeOut(FADE); to.reset().fadeIn(FADE).play(); }
          m.clip = wanted;
        }
        m.mixer.update(dt);
      }
    },
  };
}
