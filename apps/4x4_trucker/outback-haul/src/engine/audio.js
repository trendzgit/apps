/** Procedural engine + tyre noise + soothing wind/nature ambience + gentle chimes (Web Audio, no asset files). */
export class EngineAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.mix = { engine: 0.45, ambience: 0.65 };
    this._smooth = { speed: 0, throttle: 0 };
    const unlock = () => this.init();
    for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, unlock, { once: true });
  }

  _filter(type, freq, q = 1) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  setMix({ engine, ambience } = {}) {
    if (typeof engine === 'number') this.mix.engine = Math.max(0, Math.min(1, engine));
    if (typeof ambience === 'number') this.mix.ambience = Math.max(0, Math.min(1, ambience));
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.engineBus.gain.setTargetAtTime(this.mix.engine, t, 0.14);
    this.ambienceBus.gain.setTargetAtTime(this.mix.ambience, t, 0.18);
  }

  init() {
    if (this.ctx) return;
    const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
    ctx.resume();
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.62;
    this.master.connect(ctx.destination);

    // Separate mix buses so engine hum, nature/wind ambience, and chimes can breathe independently.
    this.engineBus = ctx.createGain();
    this.engineBus.gain.value = this.mix.engine;
    this.engineBus.connect(this.master);

    this.ambienceBus = ctx.createGain();
    this.ambienceBus.gain.value = this.mix.ambience;
    this.ambienceBus.connect(this.master);

    this.uiBus = ctx.createGain();
    this.uiBus.gain.value = 0.55;
    this.uiBus.connect(this.master);

    // engine: saw + square an octave down through a warm low-pass
    this.saw = ctx.createOscillator(); this.saw.type = 'sawtooth';
    this.square = ctx.createOscillator(); this.square.type = 'square';
    this.engineFilter = this._filter('lowpass', 360);
    this.engineGain = ctx.createGain(); this.engineGain.gain.value = 0;
    this.saw.connect(this.engineFilter); this.square.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain); this.engineGain.connect(this.engineBus);
    this.saw.start(); this.square.start();

    // Shared 2-second white-noise buffer for tyres, breeze, and thuds
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    // tyre/road noise: looping white noise through a band-pass
    const src = ctx.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    this.roadFilter = this._filter('bandpass', 760);
    this.roadGain = ctx.createGain(); this.roadGain.gain.value = 0;
    src.connect(this.roadFilter); this.roadFilter.connect(this.roadGain); this.roadGain.connect(this.engineBus);
    src.start();

    // Ambient breeze & nature bed: softly filtered noise + slow LFO swell
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = this.noise; windSrc.loop = true;
    this.windFilter = this._filter('bandpass', 310, 0.7);
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.055;
    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.ambienceBus);
    windSrc.start();

    this.breezeLfo = ctx.createOscillator();
    this.breezeLfo.type = 'sine';
    this.breezeLfo.frequency.value = 0.11; // ~9s gentle swell
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 110;
    this.breezeLfo.connect(lfoGain);
    lfoGain.connect(this.windFilter.frequency);
    this.breezeLfo.start();
  }

  /** Per-frame: smoothed pitch & warm cruise roll-off, road texture, and wind rush. */
  update(def, state, throttle, surface, dt = 0.016) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const rawSpeed = Math.min(1, Math.abs(state.v) / def.topSpeed);
    const k = 1 - Math.exp(-6 * Math.min(0.05, dt));
    this._smooth.speed += (rawSpeed - this._smooth.speed) * k;
    this._smooth.throttle += ((throttle ? 1 : 0) - this._smooth.throttle) * k;

    const speedFrac = this._smooth.speed;
    const th = this._smooth.throttle;
    const gear = Math.min(4, (speedFrac * 5) | 0);
    let rpm = 0.12 + 0.88 * (speedFrac * 5 - gear);
    if (th > 0.2 && speedFrac < 0.05) rpm = 0.46;
    if (state.air) rpm = th > 0.2 ? 0.8 : 0.2;

    const freq = (36 + rpm * 88) * (1.4 - def.length * 0.1);
    this.saw.frequency.setTargetAtTime(freq, t, 0.07);
    this.square.frequency.setTargetAtTime(freq * 0.5, t, 0.07);
    // Keep engine tone mellow when cruising steadily without heavy throttle
    this.engineFilter.frequency.setTargetAtTime(220 + rpm * 720 + th * 420, t, 0.11);
    this.engineGain.gain.setTargetAtTime(0.085 + th * 0.065 + 0.065 * rpm, t, 0.09);

    this.roadFilter.frequency.setTargetAtTime(surface.tireFreq * (0.6 + 0.75 * speedFrac), t, 0.12);
    this.roadGain.gain.setTargetAtTime(state.air ? 0 : (0.03 + 0.34 * speedFrac) * surface.tireGain, t, 0.1);

    // Subtle wind rise with speed + gentle outdoor air at rest
    this.windFilter.frequency.setTargetAtTime(260 + speedFrac * 340, t, 0.25);
    this.windGain.gain.setTargetAtTime(0.045 + speedFrac * 0.065, t, 0.25);
  }

  /** Soft harmonic chime for scenic viewpoints & relaxed milestones. */
  chime(notes = [523.25, 659.25, 783.99]) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    notes.forEach((freq, i) => {
      const start = t + i * 0.11;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.11, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.85);
      osc.connect(gain);
      gain.connect(this.uiBus);
      osc.start(start);
      osc.stop(start + 0.9);
    });
  }

  thud(intensity) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    const filter = this._filter('lowpass', 180 + intensity * 25);
    src.buffer = this.noise;
    gain.gain.setValueAtTime(Math.min(1, intensity / 12), t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    src.connect(filter); filter.connect(gain); gain.connect(this.engineBus);
    src.start(t, Math.random(), 0.45);
  }

  /** Settle into a calm outdoor ambience while the player is walking. */
  park() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(0, t, 0.16);
    this.roadGain.gain.setTargetAtTime(0, t, 0.16);
    this.windGain.gain.setTargetAtTime(0.065, t, 0.25);
  }

  /** Two-tone car horn; quieter the further away the car is. */
  honk(distance = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const gain = this.ctx.createGain();
    const filter = this._filter('lowpass', 1800);
    const peak = 0.14 / (1 + distance / 25);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.02);
    gain.gain.setValueAtTime(peak, t + 0.28);
    gain.gain.linearRampToValueAtTime(0, t + 0.34);
    filter.connect(gain);
    gain.connect(this.master);
    for (const f of [415, 523]) {
      const o = this.ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      o.connect(filter);
      o.start(t);
      o.stop(t + 0.36);
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.62, this.ctx.currentTime, 0.08);
    return this.muted;
  }
}
