import { REVISION } from 'three';

/**
 * Lightweight on-device performance HUD.
 * Enable with ?bench=1 (full benchmark instructions) or ?stats=1 (metrics only).
 */
function estimateTextureMemoryMB(scene) {
  const seen = new Set();
  let bytes = 0;
  const add = (texture) => {
    if (!texture?.isTexture || seen.has(texture)) return;
    seen.add(texture);
    const image = texture.image || texture.source?.data;
    const width = image?.width || image?.videoWidth || 0;
    const height = image?.height || image?.videoHeight || 0;
    if (width && height) bytes += width * height * 4 * (texture.generateMipmaps ? 4 / 3 : 1);
    else if (Array.isArray(texture.mipmaps)) {
      for (const mip of texture.mipmaps) bytes += (mip?.width || 0) * (mip?.height || 0) * 4;
    }
  };
  scene.traverse((object) => {
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!material) continue;
      for (const value of Object.values(material)) add(value);
      if (material.uniforms) {
        for (const uniform of Object.values(material.uniforms)) add(uniform?.value);
      }
    }
  });
  return Number((bytes / (1024 * 1024)).toFixed(1));
}

export function createPerformanceHud(renderer, { benchmark = false, scene = null } = {}) {
  if (!benchmark && !new URLSearchParams(location.search).has('stats')) return null;

  const panel = document.createElement('section');
  panel.id = 'perfHud';
  panel.innerHTML = `
    <div class="perf-title">PERFORMANCE <span id="perf-rev"></span></div>
    <div class="perf-grid">
      <span>FPS</span><strong id="perf-fps">—</strong>
      <span>5s avg / low</span><strong id="perf-avg">—</strong>
      <span>Draw calls</span><strong id="perf-calls">—</strong>
      <span>Triangles</span><strong id="perf-tris">—</strong>
      <span>Geometries / textures</span><strong id="perf-memory">—</strong>
      <span>Texture estimate</span><strong id="perf-texture-mb">—</strong>
    </div>
    ${benchmark ? `
      <div class="perf-route">
        <b>FIXED BENCHMARK · OUTBACK</b>
        <span>Map: Outback · Start: Dusty Creek (0, −12)</span>
        <span>Drive the main road to Red Rock (260, 180), turn around, and return to Dusty Creek.</span>
        <span>Keep the camera in the default chase view. Do not change quality or camera during a run.</span>
        <span>Run once to warm up, then repeat for 60–90 seconds. Compare the same phone and browser.</span>
      </div>
      <button type="button" id="perf-copy">Copy benchmark results</button>
    ` : ''}
  `;
  document.body.append(panel);

  const $ = (id) => panel.querySelector(`#${id}`);
  const revision = `WebGL · r${REVISION}`;
  $('perf-rev').textContent = revision;

  let last = performance.now();
  let bucketStart = last;
  let frames = 0;
  let sumFps = 0;
  let minFps = Infinity;
  let currentFps = 0;
  let latest = {};
  const samples = [];
  let textureMB = null;
  let lastTextureScan = 0;

  function update(now) {
    const elapsed = Math.max(1, now - last);
    last = now;
    currentFps = 1000 / elapsed;
    frames++;
    sumFps += currentFps;
    minFps = Math.min(minFps, currentFps);

    if (now - bucketStart >= 1000) {
      const avg = sumFps / Math.max(1, frames);
      samples.push({ avg, low: minFps });
      if (samples.length > 5) samples.shift();
      const fiveAvg = samples.reduce((n, s) => n + s.avg, 0) / samples.length;
      const fiveLow = Math.min(...samples.map((s) => s.low));
      const info = renderer.info;
      if (scene && (textureMB === null || now - lastTextureScan >= 5000)) {
        textureMB = estimateTextureMemoryMB(scene);
        lastTextureScan = now;
      }
      latest = {
        timestamp: new Date().toISOString(),
        fps: Number(currentFps.toFixed(1)),
        averageFps5s: Number(fiveAvg.toFixed(1)),
        lowestSampleFps5s: Number(fiveLow.toFixed(1)),
        drawCalls: info.render.calls,
        triangles: info.render.triangles,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        estimatedTextureMB: textureMB,
        renderer: 'WebGLRenderer',
        threeRevision: REVISION,
        viewport: `${innerWidth}x${innerHeight}`,
        devicePixelRatio: devicePixelRatio,
        userAgent: navigator.userAgent,
      };
      $('perf-fps').textContent = currentFps.toFixed(0);
      $('perf-avg').textContent = `${fiveAvg.toFixed(0)} / ${fiveLow.toFixed(0)}`;
      $('perf-calls').textContent = info.render.calls.toLocaleString();
      $('perf-tris').textContent = info.render.triangles.toLocaleString();
      $('perf-memory').textContent = `${info.memory.geometries} / ${info.memory.textures}`;
      $('perf-texture-mb').textContent = textureMB === null ? '—' : `~${textureMB} MB`;
      frames = 0;
      sumFps = 0;
      minFps = Infinity;
      bucketStart = now;
    }
  }

  $('perf-copy')?.addEventListener('click', async () => {
    const payload = {
      benchmark: 'Outback fixed road: Dusty Creek ↔ Red Rock',
      capturedAt: new Date().toISOString(),
      ...latest,
      note: 'Run once to warm up, then capture after 60–90 seconds on the same route.',
    };
    const button = $('perf-copy');
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      button.textContent = 'Copied';
      setTimeout(() => { button.textContent = 'Copy benchmark results'; }, 1400);
    } catch {
      button.textContent = 'Clipboard unavailable';
    }
  });

  return { update, element: panel };
}
