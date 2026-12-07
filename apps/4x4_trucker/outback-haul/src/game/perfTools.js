import { REVISION, Vector2 } from 'three';
import { QUALITY, COLOR_MODE } from '../config.js';

/**
 * Phase 0 tooling: a live performance overlay and an automated benchmark.
 *
 *   ?perf                 live overlay (F3 toggles it)
 *   ?bench                benchmark the map in ?map= (default outback)
 *   ?bench=all            benchmark Outback, Metro City and Green Valley one after another
 *   &dur=30  &warmup=8    seconds recorded per map / warm-up seconds before recording (scenery models stream in during warm-up)
 *
 * A benchmark flies the camera along a fixed route (down the spawn road and back, with a gentle sway) at a fixed time of day, so the
 * numbers are comparable between phones and between code versions. The report is JSON you can copy and send.
 */
export const PERF_ENABLED = new URLSearchParams(location.search).has('perf') || new URLSearchParams(location.search).has('bench');

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0);
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

export class PerfTools {
  /**
   * @param renderer   THREE.WebGLRenderer
   * @param hooks      { getMap(): map|null, isLoading(): bool, loadMapById(id), mapIds: string[], atmosphere }
   */
  constructor(renderer, hooks) {
    this.renderer = renderer;
    this.hooks = hooks;
    this.params = new URLSearchParams(location.search);

    // rolling window for the overlay
    this.win = { frame: [], cpu: [], max: 240 };
    this.lastText = 0;
    this.heapOk = !!(performance && performance.memory);

    this.el = document.createElement('pre');
    this.el.className = 'perf';
    this.el.style.display = this.params.has('perf') || this.params.has('bench') ? 'block' : 'none';
    document.body.appendChild(this.el);
    addEventListener('keydown', (e) => { if (e.key === 'F3') { e.preventDefault(); this.el.style.display = this.el.style.display === 'none' ? 'block' : 'none'; } });

    // benchmark state
    this.bench = null;
    if (this.params.has('bench')) this._startBench();
  }

  // ---------------------------------------------------------------- per frame

  /** Call at the top of every animation frame with the raw time since the previous frame (ms). */
  tick(frameMs) {
    this.frameMs = frameMs;
    if (this.bench) this._benchState();
  }

  /** Call right after rendering. */
  endFrame(updateMs, renderMs) {
    const info = this.renderer.info;
    const calls = info.render.calls, tris = info.render.triangles;
    const w = this.win;
    w.frame.push(this.frameMs); w.cpu.push(updateMs + renderMs);
    if (w.frame.length > w.max) { w.frame.shift(); w.cpu.shift(); }

    const b = this.bench;
    if (b && b.phase === 'record') {
      const r = b.cur;
      r.frame.push(this.frameMs); r.update.push(updateMs); r.render.push(renderMs); r.calls.push(calls); r.tris.push(tris);
    }

    const now = performance.now();
    if (now - this.lastText > 500 && this.el.style.display !== 'none') {
      this.lastText = now;
      this._drawOverlay(info, calls, tris);
    }
  }

  _drawOverlay(info, calls, tris) {
    const w = this.win;
    const sorted = [...w.frame].sort((a, b) => a - b);
    const mean = avg(w.frame);
    const lines = [
      `FPS ${r1(1000 / Math.max(mean, 0.1))}   frame ${r1(mean)} ms  (p95 ${r1(pct(sorted, 95))}, worst ${r1(sorted[sorted.length - 1] || 0)})`,
      `CPU ${r1(avg(w.cpu))} ms per frame (update + render call)`,
      `draw calls ${calls}   triangles ${tris.toLocaleString()}`,
      `geometries ${info.memory.geometries}   textures ${info.memory.textures}${this.heapOk ? `   heap ${Math.round(performance.memory.usedJSHeapSize / 1048576)} MB` : ''}`,
      `three r${REVISION}  ${this.hooks.getMap()?.id ?? '-'}  q=${QUALITY}  cm=${COLOR_MODE}`,
    ];
    if (this.bench) lines.push('', this._benchStatus());
    this.el.textContent = lines.join('\n');
  }

  // ---------------------------------------------------------------- benchmark

  _startBench() {
    const v = this.params.get('bench');
    const mapIds = v === 'all' ? this.hooks.mapIds : [this.params.get('map') || this.hooks.mapIds[0]];
    this.bench = {
      queue: [...mapIds], done: {}, phase: 'switch', target: null, phaseStart: 0, cur: null,
      warmup: Number(this.params.get('warmup')) || 8, duration: Number(this.params.get('dur')) || 30, panel: null,
    };
  }

  _benchStatus() {
    const b = this.bench, t = (performance.now() - b.phaseStart) / 1000;
    if (b.phase === 'finished') return 'BENCHMARK FINISHED';
    if (b.phase === 'switch') return `BENCH ${b.target ?? b.queue[0]}: loading map…`;
    if (b.phase === 'warmup') return `BENCH ${b.target}: warm-up ${Math.ceil(b.warmup - t)} s`;
    return `BENCH ${b.target}: recording ${Math.floor(t)} / ${b.duration} s`;
  }

  _benchState() {
    const b = this.bench;
    const now = performance.now();
    if (b.phase === 'finished') return;
    if (b.phase === 'switch') {
      const next = b.target ?? b.queue[0];
      if (!b.target) { b.target = next; if (this.hooks.getMap()?.id !== next) this.hooks.loadMapById(next); }
      if (!this.hooks.isLoading() && this.hooks.getMap()?.id === next) {
        b.phase = 'warmup'; b.phaseStart = now;
      }
    } else if (b.phase === 'warmup' && now - b.phaseStart > b.warmup * 1000) {
      b.phase = 'record'; b.phaseStart = now;
      b.cur = { frame: [], update: [], render: [], calls: [], tris: [] };
    } else if (b.phase === 'record' && now - b.phaseStart > b.duration * 1000) {
      b.done[b.target] = this._summarise(b.cur);
      b.queue.shift(); b.target = null; b.cur = null;
      if (b.queue.length) b.phase = 'switch';
      else { b.phase = 'finished'; this._showReport(); }
    }
  }

  get benchmarking() { return !!this.bench && this.bench.phase !== 'finished'; }

  /** Where the sun's shadow box should follow: the benchmark camera while benchmarking (otherwise the game's own focus). */
  focus(camera, fallback) {
    return this.benchmarking && this.hooks.getMap() ? camera.position : fallback;
  }

  /** Fixed time of day while benchmarking, so lighting cost is comparable. */
  beforeUpdate() {
    if (this.benchmarking) this.hooks.atmosphere.time = 0.42;
  }

  /**
   * Fly the camera along the fixed route (call after the game's own camera update, before rendering).
   * Route: along +z from the spawn point (the spawn road on all three maps) and back again, sweeping the view left and right.
   */
  applyCamera(camera) {
    const b = this.bench, map = this.hooks.getMap();
    if (!b || !map || b.phase === 'switch' || b.phase === 'finished') return;
    const t = (performance.now() - b.phaseStart) / 1000 + (b.phase === 'record' ? b.warmup : 0);
    const L = 150, speed = 12, s = (speed * t) % (2 * L); // stays inside the traffic / pedestrian bubbles around the spawn
    const forward = s <= L, along = forward ? s : 2 * L - s;
    const x = map.spawn.x, z = map.spawn.z + 20 + along;
    const dir = forward ? 1 : -1, sway = Math.sin(t * 0.45) * 0.45;
    const y = map.heightAt(x, z) + 3.4;
    camera.position.set(x, y, z);
    const lx = x + Math.sin(sway) * 40, lz = z + dir * Math.cos(sway) * 40;
    camera.lookAt(lx, map.heightAt(lx, lz) + 1.5, lz);
  }

  _summarise(r) {
    const sorted = [...r.frame].sort((a, b) => a - b);
    const meanMs = avg(r.frame), cpuMs = avg(r.update) + avg(r.render);
    const slow = Math.floor(sorted.length * 0.01) || 1;
    const worst1pct = avg(sorted.slice(-slow));
    return {
      frames: r.frame.length,
      avgFps: r1(1000 / Math.max(meanMs, 0.1)),
      frameMs: { mean: r2(meanMs), p50: r2(pct(sorted, 50)), p95: r2(pct(sorted, 95)), p99: r2(pct(sorted, 99)), worst: r2(sorted[sorted.length - 1] || 0) },
      onePercentLowFps: r1(1000 / Math.max(worst1pct, 0.1)),
      framesOver33ms: r.frame.filter((f) => f > 33.4).length,
      framesOver100ms: r.frame.filter((f) => f > 100).length,
      cpuMs: { update: r2(avg(r.update)), render: r2(avg(r.render)), total: r2(cpuMs) },
      likelyBound: meanMs > Math.max(18, cpuMs * 1.6) ? 'GPU (or vsync)' : 'CPU',
      drawCalls: { avg: Math.round(avg(r.calls)), max: Math.max(...r.calls) },
      triangles: { avg: Math.round(avg(r.tris)), max: Math.max(...r.tris) },
    };
  }

  _device() {
    const gl = this.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const buf = this.renderer.getDrawingBufferSize(new Vector2());
    return {
      userAgent: navigator.userAgent,
      gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      cores: navigator.hardwareConcurrency ?? null,
      deviceMemoryGB: navigator.deviceMemory ?? null,
      screen: `${screen.width}x${screen.height}`,
      devicePixelRatio: window.devicePixelRatio,
      drawingBuffer: `${buf.x}x${buf.y}`,
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      network: navigator.connection?.effectiveType ?? null,
    };
  }

  _showReport() {
    const b = this.bench;
    const report = {
      when: new Date().toISOString(), three: `r${REVISION}`, quality: QUALITY, colorMode: COLOR_MODE,
      settings: { warmupSeconds: b.warmup, recordSeconds: b.duration }, device: this._device(), maps: b.done,
    };
    window.__benchReport = report;
    const json = JSON.stringify(report, null, 2);

    const panel = document.createElement('div');
    panel.className = 'bench-panel';
    const rows = Object.entries(b.done).map(([id, m]) =>
      `${id.padEnd(9)} ${String(m.avgFps).padStart(5)} fps   1% low ${String(m.onePercentLowFps).padStart(5)}   p95 ${String(m.frameMs.p95).padStart(5)} ms   ` +
      `${String(m.drawCalls.avg).padStart(3)} calls   ${Math.round(m.triangles.avg / 1000)}k tris   ${m.likelyBound}`);
    panel.innerHTML = '<b>Benchmark finished</b><pre></pre><textarea readonly></textarea><div><button class="tx" data-act="copy">Copy report</button> <button class="tx" data-act="close">Close</button></div><small>Send me the copied text (or a screenshot of this box).</small>';
    panel.querySelector('pre').textContent = `three r${REVISION}  q=${QUALITY}  cm=${COLOR_MODE}\n` + rows.join('\n');
    const ta = panel.querySelector('textarea');
    ta.value = json;
    panel.addEventListener('click', async (e) => {
      const act = e.target.dataset?.act;
      if (act === 'close') panel.remove();
      if (act === 'copy') {
        try { await navigator.clipboard.writeText(json); e.target.textContent = 'Copied!'; }
        catch { ta.select(); e.target.textContent = 'Select all + copy'; }
      }
    });
    document.body.appendChild(panel);
    this._drawOverlay(this.renderer.info, 0, 0);
  }
}
