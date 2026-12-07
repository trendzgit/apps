// Shared asynchronous GLB/glTF loader queue. Keeping a small global cap avoids
// spikes when a map requests several scenery categories at the same time.
const MAX_PARALLEL_MODEL_LOADS = 3;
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
