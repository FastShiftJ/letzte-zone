// Ton: vollständig prozedural mit der Web Audio API. Schallquellen sind im Raum platziert,
// entfernungsabhängig gedämpft und um die Schalllaufzeit verzögert.
import { clamp } from '../core/math.js';
import { settings } from '../core/settings.js';

const SPEED_OF_SOUND = 343;

const GUN = {
  pistol: { crack: 1900, body: 190, len: 0.16, gain: 0.7, tail: 0.5 },
  smg: { crack: 2300, body: 210, len: 0.12, gain: 0.6, tail: 0.4 },
  ar: { crack: 2100, body: 150, len: 0.19, gain: 0.95, tail: 0.8 },
  ak: { crack: 1500, body: 115, len: 0.23, gain: 1.05, tail: 0.95 },
  shotgun: { crack: 1100, body: 82, len: 0.32, gain: 1.25, tail: 1.0 },
  dmr: { crack: 1750, body: 105, len: 0.28, gain: 1.15, tail: 1.2 },
  sniper: { crack: 1350, body: 70, len: 0.42, gain: 1.45, tail: 1.6 },
};
const STEP = {
  gras: { f: 900, q: 0.7, len: 0.12, g: 0.34, low: 90 }, erde: { f: 620, q: 0.7, len: 0.1, g: 0.42, low: 85 }, sand: { f: 1300, q: 0.6, len: 0.15, g: 0.32, low: 70 },
  stein: { f: 2100, q: 1.1, len: 0.06, g: 0.42, low: 140 }, holz: { f: 760, q: 1.8, len: 0.09, g: 0.62, low: 165 }, metall: { f: 2700, q: 3.5, len: 0.14, g: 0.5, low: 240 },
  stoff: { f: 500, q: 0.7, len: 0.1, g: 0.22, low: 80 }, wasser: { f: 1100, q: 0.5, len: 0.24, g: 0.55, low: 60 }, glas: { f: 3600, q: 2, len: 0.08, g: 0.5, low: 200 },
};

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.voices = 0;
    this.listener = { x: 0, y: 0, z: 0 };
    settings.on('change', ({ name }) => { if (name === 'volume' || name === 'ambience') this._levels(); });
  }

  /** Startet den Audiokontext; nur aus einer Nutzeraktion heraus erlaubt. */
  start() {
    if (this.ctx) {
      this.ctx.resume?.().catch(() => {});
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      this.ctx = new Ctx({ latencyHint: 'interactive' });
    } catch {
      this.ctx = null;                       // kein Audiogerät: Spiel läuft stumm weiter
      return;
    }
    const c = this.ctx;
    this.master = c.createGain();
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 5;
    comp.attack.value = 0.002;
    comp.release.value = 0.16;
    this.master.connect(comp).connect(c.destination);
    this.sfx = c.createGain();
    this.sfx.connect(this.master);
    this.amb = c.createGain();
    this.amb.connect(this.master);
    this.noise = this._noise(2.5);
    this.brown = this._noise(4, true);
    this.reverb = c.createConvolver();
    this.reverb.buffer = this._impulse(1.9);
    this.wet = c.createGain();
    this.wet.gain.value = 0.32;
    this.reverb.connect(this.wet).connect(this.sfx);
    this._levels();
    this._ambience();
  }

  suspend(on) {
    if (!this.ctx) return;
    if (on) this.ctx.suspend().catch(() => {}); else this.ctx.resume().catch(() => {});
  }

  _levels() {
    if (!this.ctx) return;
    this.master.gain.value = settings.get('volume') ** 1.6;
    this.amb.gain.value = settings.get('ambience') * 0.6;
  }

  _noise(sec, brown = false) {
    const c = this.ctx, n = Math.floor(c.sampleRate * sec);
    const b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
    let l = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) { l = (l + 0.02 * w) / 1.02; d[i] = l * 3.4; } else d[i] = w;
    }
    if (brown) {
      // Nahtlose Schleife durch Überblenden der Enden
      const f = Math.floor(c.sampleRate * 0.3);
      for (let i = 0; i < f; i++) d[i] = d[i] * (i / f) + d[n - f + i] * (1 - i / f);
    }
    return b;
  }

  _impulse(sec) {
    const c = this.ctx, n = Math.floor(c.sampleRate * sec);
    const b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let l = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        l += ((Math.random() * 2 - 1) - l) * (0.75 - t * 0.6);
        d[i] = l * (1 - t) ** 3.4 * (i < c.sampleRate * 0.012 ? 0.2 : 1);
      }
    }
    return b;
  }

  setListener(x, y, z, yaw, pitch) {
    this.listener.x = x;
    this.listener.y = y;
    this.listener.z = z;
    if (!this.ctx) return;
    const l = this.ctx.listener;
    const f = [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
    const u = [Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), Math.cos(yaw) * Math.sin(pitch)];
    if (l.positionX) {
      const t = this.ctx.currentTime;
      const set = (p, v) => p.setTargetAtTime(v, t, 0.012);
      set(l.positionX, x); set(l.positionY, y); set(l.positionZ, z);
      set(l.forwardX, f[0]); set(l.forwardY, f[1]); set(l.forwardZ, f[2]);
      set(l.upX, u[0]); set(l.upY, u[1]); set(l.upZ, u[2]);
    } else {
      l.setPosition(x, y, z);
      l.setOrientation(...f, ...u);
    }
  }

  /**
   * Räumlicher Ausgang für einen Klang: Panner + Luftdämpfung (Tiefpass) + Hallanteil.
   * pos = null spielt direkt am Ohr. Liefert { node, t } oder null, wenn der Klang unhörbar ist.
   */
  _out(pos, { ref = 4, max = 150, gain = 1, reverb = 0.2, roll = 1.3 } = {}) {
    const c = this.ctx;
    if (!c || c.state !== 'running' || this.voices > 46) return null;
    const g = c.createGain();
    g.gain.value = gain;
    let t = c.currentTime + 0.001;
    if (!pos) {
      g.connect(this.sfx);
      if (reverb) { const s = c.createGain(); s.gain.value = reverb; g.connect(s).connect(this.reverb); }
      return { node: g, t, d: 0 };
    }
    const d = Math.hypot(pos.x - this.listener.x, pos.y - this.listener.y, pos.z - this.listener.z);
    if (d > max) return null;
    t += Math.min(1.2, d / SPEED_OF_SOUND);
    const p = c.createPanner();
    p.panningModel = d < 60 && settings.get('quality') !== 'low' ? 'HRTF' : 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = ref;
    p.rolloffFactor = roll;
    if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; } else p.setPosition(pos.x, pos.y, pos.z);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = clamp(19000 * Math.exp(-d / 75), 380, 19000);
    const fade = c.createGain();
    fade.gain.value = clamp((max - d) / (max * 0.2), 0, 1);
    g.connect(lp).connect(fade).connect(p).connect(this.sfx);
    if (reverb) {
      const s = c.createGain();
      s.gain.value = reverb * clamp(0.35 + d / 60, 0.35, 1.6) * (ref / (ref + d * 0.45));
      fade.connect(s).connect(this.reverb);
    }
    return { node: g, t, d };
  }

  _burst(out, { type = 'bandpass', f = 1000, f1 = f, q = 1, a = 0.001, len = 0.1, g = 1, at = 0, buffer = this.noise, rate = 1 }) {
    const c = this.ctx, t = out.t + at;
    const s = c.createBufferSource();
    s.buffer = buffer;
    s.playbackRate.value = rate;
    const fl = c.createBiquadFilter();
    fl.type = type;
    fl.Q.value = q;
    fl.frequency.setValueAtTime(f, t);
    if (f1 !== f) fl.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + len);
    const e = c.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(g, t + a);
    e.gain.exponentialRampToValueAtTime(0.0001, t + a + len);
    s.connect(fl).connect(e).connect(out.node);
    s.start(t, Math.random() * (buffer.duration - len - 0.2 > 0 ? buffer.duration - len - 0.2 : 0), len + a + 0.05);
    this._track(s);
  }

  _tone(out, { type = 'sine', f = 200, f1 = f, a = 0.001, len = 0.1, g = 1, at = 0 }) {
    const c = this.ctx, t = out.t + at;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (f1 !== f) o.frequency.exponentialRampToValueAtTime(Math.max(12, f1), t + len);
    const e = c.createGain();
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(g, t + a);
    e.gain.exponentialRampToValueAtTime(0.0001, t + a + len);
    o.connect(e).connect(out.node);
    o.start(t);
    o.stop(t + a + len + 0.02);
    this._track(o);
  }

  _track(n) {
    this.voices++;
    n.onended = () => { this.voices--; n.disconnect(); };
  }

  // ---------------------------------------------------------------- Waffen

  shot(kind, pos, own) {
    const g = GUN[kind];
    if (!g) return;
    const o = this._out(own ? null : pos, { ref: 13, max: 520, gain: g.gain * (own ? 0.72 : 1.15), reverb: own ? 0.42 : 0.6, roll: 1.05 });
    if (!o) return;
    const v = 0.94 + Math.random() * 0.12;
    const far = clamp(o.d / 160, 0, 1);
    this._burst(o, { type: 'highpass', f: g.crack * v, q: 0.6, len: 0.035, g: 0.9 * (1 - far * 0.7) });
    this._burst(o, { type: 'lowpass', f: 5200 * v, f1: 260, q: 0.7, len: g.len, g: 1.25 });
    this._tone(o, { f: g.body * 2.4 * v, f1: g.body * 0.45, len: g.len * 1.1, g: 1.1 });
    this._burst(o, { type: 'lowpass', f: 900, f1: 120, q: 0.4, a: 0.02, len: 0.35 + g.tail * 0.55, g: 0.24 + far * 0.3, at: 0.02 });
    if (own) {
      this._burst(o, { type: 'bandpass', f: 3400, q: 4, len: 0.03, g: 0.16, at: 0.045 });
      if (kind === 'shotgun') { this._click(o, 0.2, 900); this._click(o, 0.38, 1300); }
      if (kind === 'sniper') { this._click(o, 0.42, 1500); this._click(o, 0.58, 900); this._click(o, 0.78, 1400); }
    }
  }

  _click(o, at, f = 2000, g = 0.3) {
    this._burst(o, { f, q: 5, len: 0.045, g, at });
    this._burst(o, { f: f * 2.3, q: 7, len: 0.02, g: g * 0.6, at: at + 0.008 });
  }

  whiz(pos) {
    const o = this._out(pos, { ref: 2, max: 30, gain: 0.7, reverb: 0 });
    if (!o) return;
    this._burst(o, { f: 4800, f1: 1400, q: 5, a: 0.012, len: 0.12, g: 0.9 });
    this._burst(o, { type: 'highpass', f: 5000, len: 0.018, g: 0.7 });
  }

  reload(kind, time, pos, own) {
    const o = this._out(own ? null : pos, { ref: 1.6, max: 26, gain: own ? 0.6 : 0.8, reverb: 0.08 });
    if (!o) return;
    if (kind === 'shotgun') { this._click(o, time * 0.62, 1100, 0.45); return; }
    this._click(o, time * 0.17, 1500, 0.4);
    this._burst(o, { f: 700, q: 1, len: 0.12, g: 0.18, at: time * 0.24 });
    this._click(o, time * 0.63, 1000, 0.6);
    this._click(o, time * 0.8, 2100, 0.42);
    this._click(o, time * 0.87, 1500, 0.5);
  }

  dry() {
    const o = this._out(null, { gain: 0.5, reverb: 0 });
    if (o) this._click(o, 0, 2600, 0.5);
  }

  equip() {
    const o = this._out(null, { gain: 0.4, reverb: 0.05 });
    if (!o) return;
    this._burst(o, { f: 520, q: 0.8, a: 0.03, len: 0.15, g: 0.35 });
    this._click(o, 0.14, 1700, 0.25);
  }

  // ---------------------------------------------------------------- Körper und Umwelt

  step(surface, loud, pos, own) {
    const s = STEP[surface] || STEP.erde;
    const o = this._out(own ? null : pos, { ref: 2.2, max: 14 + loud * 34, gain: (own ? 0.3 : 0.95) * (0.35 + loud * 0.65), reverb: 0.06, roll: 1.5 });
    if (!o) return;
    const v = 0.88 + Math.random() * 0.24;
    this._burst(o, { f: s.f * v, q: s.q, a: 0.004, len: s.len, g: s.g });
    this._tone(o, { f: s.low * v, f1: s.low * 0.5, len: 0.07, g: 0.35 });
    this._burst(o, { f: s.f * 1.5 * v, q: s.q, a: 0.004, len: s.len * 0.6, g: s.g * 0.4, at: 0.055 });
  }

  land(surface, speed, pos, own) {
    const s = STEP[surface] || STEP.erde;
    const o = this._out(own ? null : pos, { ref: 3, max: 45, gain: clamp(speed / 11, 0.2, 1.2) * 0.8, reverb: 0.1 });
    if (!o) return;
    this._burst(o, { f: s.f * 0.7, q: 0.6, a: 0.003, len: 0.18, g: 0.7 });
    this._tone(o, { f: 105, f1: 42, len: 0.17, g: 0.9 });
  }

  impact(surface, pos) {
    const o = this._out(pos, { ref: 3, max: 60, gain: 0.6, reverb: 0.1 });
    if (!o) return;
    const v = 0.85 + Math.random() * 0.3;
    if (surface === 'metall') {
      for (const f of [1900, 2870, 4310]) this._tone(o, { f: f * v, len: 0.16, g: 0.2 });
      this._burst(o, { f: 4200, q: 1.5, len: 0.05, g: 0.6 });
    } else if (surface === 'glas') this.glass(pos, 0.5);
    else if (surface === 'wasser') this._burst(o, { f: 900, f1: 2400, q: 0.8, a: 0.01, len: 0.2, g: 0.7 });
    else if (surface === 'holz') { this._burst(o, { f: 900 * v, q: 2.2, len: 0.07, g: 1 }); this._tone(o, { f: 230 * v, f1: 150, len: 0.06, g: 0.5 }); } else {
      this._burst(o, { f: surface === 'stein' ? 2600 * v : 700 * v, q: 0.8, len: 0.09, g: 0.85 });
      if (surface === 'stein' && Math.random() < 0.3) this._tone(o, { f: 3400 * v, f1: 1300, a: 0.01, len: 0.3, g: 0.08 });
    }
  }

  glass(pos, k = 1) {
    const o = this._out(pos, { ref: 5, max: 90, gain: 0.8 * k, reverb: 0.2 });
    if (!o) return;
    this._burst(o, { type: 'highpass', f: 2600, len: 0.16, g: 0.9 });
    for (let i = 0; i < 9; i++) this._tone(o, { f: 2400 + Math.random() * 5200, len: 0.05 + Math.random() * 0.16, g: 0.11, at: 0.03 + Math.random() * 0.36 });
  }

  explosion(pos, big = 1) {
    const o = this._out(pos, { ref: 26, max: 700, gain: 1.7 * big, reverb: 0.7, roll: 1 });
    if (!o) return;
    this._burst(o, { type: 'lowpass', f: 3200, f1: 70, q: 0.5, a: 0.002, len: 1.3, g: 1.6 });
    this._tone(o, { f: 95, f1: 22, len: 0.9, g: 1.7 });
    this._burst(o, { type: 'lowpass', f: 420, f1: 50, q: 0.4, a: 0.06, len: 2.2, g: 0.7, at: 0.08, buffer: this.brown });
    for (let i = 0; i < 6; i++) this._burst(o, { f: 900 + Math.random() * 2400, q: 1.4, len: 0.05, g: 0.16, at: 0.35 + Math.random() * 0.8 });
  }

  bounce(pos) {
    const o = this._out(pos, { ref: 2, max: 40, gain: 0.5, reverb: 0.1 });
    if (o) { this._tone(o, { f: 1500, len: 0.05, g: 0.4 }); this._burst(o, { f: 2400, q: 3, len: 0.04, g: 0.5 }); }
  }

  hiss(pos) {
    const o = this._out(pos, { ref: 5, max: 70, gain: 0.6, reverb: 0.1 });
    if (o) this._burst(o, { type: 'highpass', f: 2600, f1: 1500, a: 0.05, len: 2.4, g: 0.45 });
  }

  crash(pos, power) {
    const o = this._out(pos, { ref: 6, max: 160, gain: clamp(power / 14, 0.25, 1.3), reverb: 0.25 });
    if (!o) return;
    this._burst(o, { type: 'lowpass', f: 3000, f1: 300, len: 0.32, g: 1.2 });
    for (const f of [310, 520, 870]) this._tone(o, { type: 'triangle', f: f * (0.9 + Math.random() * 0.2), f1: f * 0.7, len: 0.24, g: 0.25 });
  }

  melee(hit) {
    const o = this._out(null, { gain: 0.6, reverb: 0.05 });
    if (!o) return;
    this._burst(o, { f: 700, f1: 1700, q: 1, a: 0.04, len: 0.09, g: 0.4 });
    if (hit) { this._tone(o, { f: 150, f1: 55, len: 0.1, g: 1, at: 0.05 }); this._burst(o, { f: 900, q: 0.8, len: 0.06, g: 0.7, at: 0.05 }); }
  }

  chute(open, pos, own) {
    const o = this._out(own ? null : pos, { ref: 6, max: 110, gain: 0.8, reverb: 0.1 });
    if (!o) return;
    this._burst(o, { type: 'lowpass', f: open ? 500 : 1200, f1: open ? 2300 : 300, q: 0.6, a: 0.09, len: 0.4, g: 1 });
    if (open) this._tone(o, { f: 120, f1: 50, len: 0.2, g: 0.9, at: 0.24 });
  }

  // ---------------------------------------------------------------- Rückmeldungen ohne Raumposition

  hitmarker(head, fatal, shield) {
    const o = this._out(null, { gain: 0.42, reverb: 0 });
    if (!o) return;
    this._tone(o, { type: 'triangle', f: shield ? 1500 : 900, f1: shield ? 1100 : 600, len: 0.05, g: 0.6 });
    this._burst(o, { f: 3200, q: 2, len: 0.025, g: 0.5 });
    if (head) this._tone(o, { f: 2350, len: 0.16, g: 0.45, at: 0.01 });
    if (fatal) { this._tone(o, { type: 'triangle', f: 520, f1: 760, len: 0.13, g: 0.5, at: 0.05 }); this._tone(o, { f: 1040, len: 0.22, g: 0.3, at: 0.13 }); }
  }

  hurt(amount, shield) {
    const o = this._out(null, { gain: clamp(0.4 + amount / 60, 0.4, 1), reverb: 0 });
    if (!o) return;
    this._tone(o, { f: shield ? 420 : 170, f1: shield ? 160 : 60, len: 0.14, g: 0.9 });
    this._burst(o, { f: shield ? 2600 : 480, q: 0.8, len: 0.11, g: 0.7 });
  }

  shieldBreak(pos) {
    const o = this._out(pos, { ref: 5, max: 60, gain: 0.7, reverb: 0.2 });
    if (!o) return;
    for (let i = 0; i < 6; i++) this._tone(o, { f: 1400 + i * 620 + Math.random() * 200, f1: 700, len: 0.22, g: 0.16, at: i * 0.014 });
    this._burst(o, { type: 'highpass', f: 3200, len: 0.2, g: 0.5 });
  }

  pickup(rare = 0) {
    const o = this._out(null, { gain: 0.3, reverb: 0.05 });
    if (!o) return;
    this._burst(o, { f: 900, q: 0.8, a: 0.01, len: 0.08, g: 0.6 });
    this._tone(o, { type: 'triangle', f: 560 + rare * 90, len: 0.07, g: 0.5, at: 0.02 });
    this._tone(o, { type: 'triangle', f: 840 + rare * 135, len: 0.12, g: 0.4, at: 0.08 });
  }

  chest(pos) {
    const o = this._out(pos, { ref: 4, max: 50, gain: 0.8, reverb: 0.2 });
    if (!o) return;
    this._click(o, 0, 700, 0.8);
    this._burst(o, { f: 420, f1: 900, q: 3, a: 0.05, len: 0.35, g: 0.35, at: 0.06 });
    [523, 659, 784, 1047].forEach((f, i) => this._tone(o, { type: 'triangle', f, len: 0.35, g: 0.18, at: 0.16 + i * 0.07 }));
  }

  heal(done) {
    const o = this._out(null, { gain: 0.35, reverb: 0.1 });
    if (!o) return;
    if (done) [660, 880, 1320].forEach((f, i) => this._tone(o, { f, len: 0.25, g: 0.4, at: i * 0.07 }));
    else for (let i = 0; i < 3; i++) this._burst(o, { f: 1500 + i * 300, q: 0.8, a: 0.03, len: 0.12, g: 0.3, at: i * 0.19 });
  }

  ui(kind = 'tap') {
    const o = this._out(null, { gain: 0.22, reverb: 0 });
    if (!o) return;
    this._tone(o, { type: 'triangle', f: kind === 'go' ? 440 : 720, f1: kind === 'go' ? 880 : 640, len: kind === 'go' ? 0.2 : 0.05, g: 0.6 });
  }

  countdown(last) {
    const o = this._out(null, { gain: 0.4, reverb: 0.1 });
    if (o) this._tone(o, { type: 'square', f: last ? 1180 : 780, len: last ? 0.4 : 0.09, g: 0.25 });
  }

  ping(kind) {
    const o = this._out(null, { gain: 0.36, reverb: 0.15 });
    if (!o) return;
    const f = kind === 'enemy' ? [990, 990] : kind === 'loot' ? [784, 1175] : [659, 988];
    f.forEach((v, i) => this._tone(o, { f: v, len: 0.16, g: 0.6, at: i * 0.11 }));
  }

  /** Zonenalarm: zweistimmige Sirene. */
  siren(urgent) {
    const o = this._out(null, { gain: urgent ? 0.36 : 0.24, reverb: 0.7 });
    if (!o) return;
    for (let i = 0; i < (urgent ? 3 : 2); i++) {
      this._tone(o, { type: 'sawtooth', f: 330, f1: 520, a: 0.1, len: 0.75, g: 0.22, at: i * 0.95 });
      this._tone(o, { type: 'triangle', f: 247, f1: 392, a: 0.1, len: 0.75, g: 0.4, at: i * 0.95 });
    }
  }

  fanfare(win) {
    const o = this._out(null, { gain: 0.42, reverb: 0.5 });
    if (!o) return;
    const notes = win ? [[392, 0], [523, 0.16], [659, 0.32], [784, 0.48], [659, 0.7], [1047, 0.86]] : [[392, 0], [349, 0.28], [294, 0.56], [262, 0.9]];
    for (const [f, at] of notes) {
      const len = win && at > 0.8 ? 1.5 : 0.5;
      this._tone(o, { type: 'sawtooth', f, a: 0.02, len, g: 0.13, at });
      this._tone(o, { type: 'triangle', f: f / 2, a: 0.02, len, g: 0.4, at });
      this._tone(o, { type: 'triangle', f: f * 1.5, a: 0.03, len, g: 0.12, at });
    }
  }

  // ---------------------------------------------------------------- Dauerklänge

  _loop(buffer, type, f, q, dest) {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = buffer;
    s.loop = true;
    const fl = c.createBiquadFilter();
    fl.type = type;
    fl.frequency.value = f;
    fl.Q.value = q;
    const g = c.createGain();
    g.gain.value = 0;
    s.connect(fl).connect(g).connect(dest);
    s.start(0, Math.random() * 2);
    return { filter: fl, gain: g, source: s };
  }

  _ambience() {
    const c = this.ctx;
    this.loops = {
      wind: this._loop(this.brown, 'lowpass', 500, 0.4, this.amb),
      leaves: this._loop(this.noise, 'bandpass', 3400, 0.5, this.amb),
      water: this._loop(this.brown, 'bandpass', 640, 0.6, this.amb),
      rush: this._loop(this.noise, 'bandpass', 700, 0.5, this.sfx),
      zone: this._loop(this.brown, 'bandpass', 160, 2.5, this.sfx),
      rotor: this._loop(this.brown, 'lowpass', 190, 1, this.sfx),
      road: this._loop(this.noise, 'lowpass', 420, 0.5, this.sfx),
    };
    // Motor: zwei verstimmte Sägezähne durch einen Tiefpass, drehzahlabhängig
    const o1 = c.createOscillator(), o2 = c.createOscillator();
    o1.type = 'sawtooth';
    o2.type = 'square';
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 400;
    const g = c.createGain();
    g.gain.value = 0;
    const p = c.createPanner();
    p.panningModel = 'equalpower';
    p.refDistance = 5;
    p.rolloffFactor = 1.3;
    const mix = c.createGain();
    mix.gain.value = 0.4;
    o1.connect(f);
    o2.connect(mix).connect(f);
    f.connect(g).connect(p).connect(this.sfx);
    o1.start();
    o2.start();
    this.engine = { o1, o2, f, g, p };
    this.birdT = 2;
    this.beat = 0;
  }

  /** Umgebung pro Bild nachführen. env: { alt, forest, water, indoor, day, airspeed, zoneEdge, outside, bus, vehicle, lowHp } */
  update(dt, env) {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const t = c.currentTime;
    const to = (p, v, k = 0.25) => p.setTargetAtTime(v, t, k);
    const L = this.loops;
    const gust = 0.75 + Math.sin(t * 0.31) * 0.2 + Math.sin(t * 0.83 + 1) * 0.12;
    const muffle = env.indoor ? 0.3 : 1;
    to(L.wind.gain.gain, (0.22 + clamp(env.alt / 70, 0, 1) * 0.5) * gust * muffle);
    to(L.wind.filter.frequency, env.indoor ? 220 : 420 + gust * 240);
    to(L.leaves.gain.gain, env.forest * 0.05 * gust * muffle);
    to(L.water.gain.gain, env.water * 0.55 * muffle);
    const air = clamp(env.airspeed / 45, 0, 1);
    to(L.rush.gain.gain, air ** 1.6 * 0.5, 0.12);
    to(L.rush.filter.frequency, 380 + air * 1500, 0.12);
    to(L.zone.gain.gain, env.outside ? 0.75 : env.zoneEdge * 0.5);
    to(L.rotor.gain.gain, env.bus * (0.7 + Math.sin(t * 62) * 0.25), 0.02);
    const e = this.engine, v = env.vehicle;
    if (v) {
      const rpm = 42 + (Math.abs(v.speed) % 9.5) * 7.5 + Math.abs(v.speed) * 1.7 + Math.abs(v.throttle || 0) * 14;
      to(e.o1.frequency, rpm, 0.06);
      to(e.o2.frequency, rpm * 0.503, 0.06);
      to(e.f.frequency, 260 + rpm * 6 + Math.abs(v.throttle || 0) * 500, 0.08);
      to(e.g.gain, v.gain * (0.16 + Math.abs(v.throttle || 0) * 0.14), 0.1);
      if (e.p.positionX) { to(e.p.positionX, v.x, 0.03); to(e.p.positionY, v.y, 0.03); to(e.p.positionZ, v.z, 0.03); } else e.p.setPosition(v.x, v.y, v.z);
      to(L.road.gain.gain, v.own ? clamp(Math.abs(v.speed) / 30, 0, 1) * 0.2 : 0);
    } else {
      to(e.g.gain, 0);
      to(L.road.gain.gain, 0);
    }
    // Einzelne Vogelrufe am Tag, Grillen in der Nacht
    this.birdT -= dt;
    if (this.birdT <= 0 && !env.indoor && env.alt < 80) {
      const l = this.listener, a = Math.random() * 6.28, d = 12 + Math.random() * 25;
      const o = this._out({ x: l.x + Math.cos(a) * d, y: l.y + 6, z: l.z + Math.sin(a) * d }, { ref: 8, max: 70, gain: settings.get('ambience') * 0.22, reverb: 0.25 });
      if (o && env.day > 0.4) {
        const f = 2300 + Math.random() * 2100, n = 2 + Math.floor(Math.random() * 5);
        for (let i = 0; i < n; i++) this._tone(o, { f: f * (1 + (i % 2) * 0.16), f1: f * (0.86 + Math.random() * 0.3), a: 0.012, len: 0.07 + Math.random() * 0.07, g: 0.4, at: i * 0.13 });
        this.birdT = 2 + Math.random() * 6 * (1.4 - env.forest);
      } else {
        if (o) for (let i = 0; i < 7; i++) this._tone(o, { f: 4300, len: 0.022, g: 0.13, at: i * 0.045 });
        this.birdT = 0.9 + Math.random() * 1.4;
      }
    }
    // Herzschlag bei wenig Leben
    if (env.lowHp > 0) {
      this.beat -= dt;
      if (this.beat <= 0) {
        this.beat = 1.05 - env.lowHp * 0.4;
        const o = this._out(null, { gain: 0.5 + env.lowHp * 0.4, reverb: 0 });
        if (o) { this._tone(o, { f: 68, f1: 38, len: 0.1, g: 1 }); this._tone(o, { f: 60, f1: 34, len: 0.12, g: 0.7, at: 0.17 }); }
      }
    }
  }
}
