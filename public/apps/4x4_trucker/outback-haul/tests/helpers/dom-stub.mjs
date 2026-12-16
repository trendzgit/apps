// Just enough of the DOM for the map builders to run under Node: canvas textures are created but
// never drawn, and every network request fails at once, so tests never download models.
// Call installDomStub() BEFORE importing any game module (some read `document` at import time).
const noop = () => {};

function context2d(w, h) {
  const target = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', imageSmoothingEnabled: true,
    createRadialGradient: () => ({ addColorStop: noop }),
    createLinearGradient: () => ({ addColorStop: noop }),
    measureText: (text) => ({ width: String(text).length * 8 }), // signpost boards size their font from this
    createImageData: (cw, ch) => ({ data: new Uint8ClampedArray(cw * ch * 4), width: cw, height: ch }),
    getImageData: (x, y, cw, ch) => ({ data: new Uint8ClampedArray(cw * ch * 4), width: cw, height: ch }),
  };
  return new Proxy(target, {
    get: (t, k) => (k in t ? t[k] : noop),
    set: (t, k, v) => { t[k] = v; return true; },
  });
}

function canvas() {
  const c = { width: 300, height: 150, style: {}, classList: { add: noop, remove: noop, toggle: noop } };
  c.getContext = () => context2d(c.width, c.height);
  return c;
}

export function installDomStub() {
  if (globalThis.document) return;
  globalThis.document = {
    baseURI: 'http://localhost/',
    createElement: (tag) => (tag === 'canvas' ? canvas() : { style: {}, classList: { add: noop, remove: noop, toggle: noop }, setAttribute: noop }),
    getElementById: () => null,
  };
  globalThis.window = globalThis;
  globalThis.location = { href: 'http://localhost/', search: '' };
  globalThis.fetch = async () => { throw new Error('network disabled in tests'); };
}
