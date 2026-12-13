import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

// Shared asynchronous GLB/glTF loader queue. Keeping a small global cap avoids
// spikes when a map requests several scenery categories at the same time.
const MAX_PARALLEL_MODEL_LOADS = 3;
const ktx2ByRenderer = new WeakMap();

/**
 * The one GLTF loader setup used by vehicles, scenery and street cars: Meshopt geometry, plus KTX2
 * textures when a renderer is supplied (one transcoder per renderer, shared).
 */
export function createModelLoader(renderer = null) {
  const loader = new GLTFLoader();
  loader.setCrossOrigin('anonymous');
  loader.setMeshoptDecoder(MeshoptDecoder);
  if (renderer) {
    let ktx2 = ktx2ByRenderer.get(renderer);
    if (!ktx2) {
      ktx2 = new KTX2Loader();
      ktx2.setTranscoderPath(new URL('basis/', document.baseURI).href);
      ktx2.detectSupport(renderer);
      ktx2ByRenderer.set(renderer, ktx2);
    }
    loader.setKTX2Loader(ktx2);
  }
  return loader;
}
let activeLoads = 0;
const loadQueue = [];
let manifestPromise = null;

export function withModelLoadSlot(task) {
  return new Promise((resolve, reject) => {
    const run = () => {
      activeLoads++;
      Promise.resolve()
        .then(task)
        .then(resolve, reject)
        .finally(() => {
          activeLoads--;
          loadQueue.shift()?.();
        });
    };
    if (activeLoads < MAX_PARALLEL_MODEL_LOADS) run();
    else loadQueue.push(run);
  });
}

async function getAssetManifest() {
  if (!manifestPromise) {
    manifestPromise = fetch(new URL('models/asset-manifest.json', document.baseURI).href, { cache: 'no-cache' })
      .then((response) => response.ok ? response.json() : {})
      .catch(() => ({}));
  }
  return manifestPromise;
}

/** Returns a URL relative to document.baseURI for a successfully mirrored optimized model. */
export async function getOptimizedAssetUrl(key) {
  if (!key) return null;
  const manifest = await getAssetManifest();
  const relative = manifest?.optimized?.[key];
  if (typeof relative !== 'string' || !relative) return null;
  return new URL(relative, document.baseURI).href;
}

/** Tries each URL in order, sharing the same concurrency limit across all asset categories. */
export function loadGltfWithFallback(loader, urls) {
  const candidates = [...new Set((urls || []).filter((url) => typeof url === 'string' && url.length))];
  return withModelLoadSlot(async () => {
    const failures = [];
    for (const url of candidates) {
      try { return await loader.loadAsync(url); }
      catch (error) { failures.push(`${url}: ${error?.message || error}`); }
    }
    throw new Error(failures.join(' | ') || 'No model source URL was provided');
  });
}
