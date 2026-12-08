import { $ } from '../util/dom.js';

/** All DOM access for the in-game HUD lives here. */
export class Hud {
  constructor() {
    this.el = {
      speed: $('sp'), vehicle: $('vn'), clock: $('clk'), level: $('lv'), cash: $('cash'), mapName: $('mapname'),
      msg: $('msg'), jobBox: $('jb'), arrow: $('ar'), jobText: $('jt'),
      dialog: $('lvl'), dialogTitle: $('lt'), dialogBody: $('lb'), next: $('nx'), free: $('fr'),
      home: $('home'), mode: $('modeTag'), interact: $('interact'), lowRange: $('low-range'),
    };
    this._toast = 0;
  }

  // Speed and clock are set every frame; only touch the DOM when the displayed value changes.
  setSpeed(v) { if (v !== this._speed) { this._speed = v; this.el.speed.textContent = v; } }
  setClock(t) { if (t !== this._clock) { this._clock = t; this.el.clock.textContent = t; } }
  setVehicle(name) { this.el.vehicle.textContent = name; }
  setMapName(name) { this.el.mapName.textContent = name; }
  setStats(level, cash) { this.el.level.textContent = level; this.el.cash.textContent = cash; }
  setHomeLabel(name) { this.el.home.setAttribute('aria-label', 'Back to ' + name); }
  setLowRange(enabled) {
    const button = this.el.lowRange;
    if (!button) return;
    button.textContent = enabled ? '4L' : '4H';
    button.classList.toggle('on', !!enabled);
    button.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    button.title = enabled ? 'Low range engaged: high torque, reduced speed' : 'High range: normal driving';
  }
  setMode(mode) {
    const onFoot = mode === 'foot';
    this.el.mode.textContent = onFoot ? 'ON FOOT' : 'DRIVING';
    document.body.classList.toggle('on-foot', onFoot);
  }
  setInteract(label, visible) {
    this.el.interact.textContent = label;
    this.el.interact.classList.toggle('visible', !!visible);
  }

  toast(text) {
    const m = this.el.msg;
    m.textContent = text;
    m.style.opacity = 1;
    clearTimeout(this._toast);
    this._toast = setTimeout(() => (m.style.opacity = 0), 2600);
  }

  showJob(text, arrowDeg) {
    this.el.jobBox.style.display = 'block';
    this.el.jobText.textContent = text;
    this.el.arrow.style.transform = 'rotate(' + arrowDeg + 'deg)';
  }
  hideJob() { this.el.jobBox.style.display = 'none'; }

  showLevelComplete(title, html, nextLabel) {
    this.el.dialogTitle.textContent = title;
    this.el.dialogBody.innerHTML = html;
    this.el.next.textContent = nextLabel;
    this.el.dialog.style.display = 'block';
  }
  hideLevelComplete() { this.el.dialog.style.display = 'none'; }
}
