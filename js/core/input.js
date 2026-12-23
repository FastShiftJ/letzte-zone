// Eingabe: Tastatur, Maus und Pointer Lock, dazu die Werte der Touchsteuerung (ui/touch.js). Übersetzt Tastencodes anhand der Belegung in Aktionen.
import { Emitter } from './emitter.js';
import { learnKey, settings } from './settings.js';

export class Input extends Emitter {
  constructor(canvas) {
    super();
    this.canvas = canvas;
    this.down = new Set();
    this.dx = 0;
    this.dy = 0;
    this.fire = false;
    this.aim = false;
    this.tapFire = false;                   // Klick, der zwischen zwei Bildern begann und endete
    this.stick = { x: 0, y: 0 };            // Bewegungsstick, -1 bis 1, y nach vorn
    this.touch = matchMedia('(hover: none) and (pointer: coarse)').matches;
    this.locked = false;
    this.everLocked = false;
    this.promised = false;
    this.capture = null;                    // wartet auf eine neue Tastenbelegung
    this.enabled = false;                   // nur während einer Partie werden Spieltasten abgefangen
    this.fallback = false;                  // Ziehen mit der Maus, wenn Pointer Lock nicht erlaubt ist

    // Geräte mit Touch und Maus wechseln die Bedienung mit der ersten Berührung oder dem ersten Klick
    document.body.classList.toggle('touch', this.touch);
    addEventListener('pointerdown', (e) => {
      const touch = e.pointerType !== 'mouse';
      if (touch === this.touch) return;
      this.touch = touch;
      document.body.classList.toggle('touch', touch);
      this.release();
      this.emit('mode', touch);
    }, true);
    addEventListener('keydown', (e) => this._key(e, true));
    addEventListener('keyup', (e) => this._key(e, false));
    addEventListener('blur', () => this.release());
    canvas.addEventListener('mousedown', (e) => this._button(e, true));
    addEventListener('mouseup', (e) => this._button(e, false));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('mousemove', (e) => {
      if (this.touch) return;
      if (!this.locked && !(this.fallback && this.enabled)) return;
      // Manche Browser melden beim Einrasten einzelne Ausreißer
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    addEventListener('wheel', (e) => {
      if (this.locked || this.fallback) this.emit('wheel', Math.sign(e.deltaY));
    }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (this.locked) { this.fallback = false; this.everLocked = true; } else this.release();
      this.emit('lock', this.locked);
    });
    // Neuere Browser melden Fehler über das Versprechen von requestPointerLock, ältere nur über dieses Ereignis
    document.addEventListener('pointerlockerror', () => { if (!this.promised) this._denied(); });
  }

  _denied() {
    this.fallback = true;
    this.emit('denied');
  }

  /** Muss aus einem Klick heraus aufgerufen werden. */
  lock() {
    this.fallback = false;
    if (this.touch || document.pointerLockElement === this.canvas) return;
    if (!this.canvas.requestPointerLock) { this._denied(); return; }
    // Kurz nach Esc sperrt der Browser den Mausfang; das ist nur vorübergehend. Wurde er auf dieser Seite
    // noch nie gewährt (etwa in einem eingebetteten Rahmen), bleibt es beim Blick per Mauszeiger.
    const failed = (err) => {
      if (this.locked) return;
      if (this.everLocked && (err.name === 'SecurityError' || err.name === 'AbortError')) this.emit('retry');
      else this._denied();
    };
    try {
      const p = this.canvas.requestPointerLock({ unadjustedMovement: true });
      this.promised = !!p?.catch;
      // Ohne Rohdaten-Unterstützung normal anfordern
      p?.catch?.((err) => { if (err.name === 'NotSupportedError') this.canvas.requestPointerLock()?.catch?.(failed); else failed(err); });
    } catch {
      this._denied();
    }
  }

  unlock() {
    if (document.pointerLockElement) document.exitPointerLock();
    this.fallback = false;
    this.release();
  }

  release() {
    this.down.clear();
    this.fire = false;
    this.aim = false;
    this.tapFire = false;
    this.dx = this.dy = 0;
    this.emit('release');
  }

  _action(code) {
    const { keys } = settings.values;
    for (const a in keys) if (keys[a] === code) return a;
    return null;
  }

  _key(e, on) {
    if (on) learnKey(e);
    if (this.capture) {
      if (!on) return;
      e.preventDefault();
      e.stopPropagation();
      const fn = this.capture;
      this.capture = null;
      fn(e.code === 'Escape' ? null : e.code);
      return;
    }
    if (!this.enabled) return;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName || '') && e.target.type !== 'range') return;
    const a = this._action(e.code);
    if (e.code === 'Escape' && on) this.emit('escape');
    if (!a) return;
    // Browserkürzel (Strg+S, Tab, Leertaste) dürfen das Spiel nicht unterbrechen
    e.preventDefault();
    if (on) {
      if (!e.repeat) {
        this.down.add(a);
        this.emit('press', a);
      }
    } else {
      this.down.delete(a);
      this.emit('up', a);
    }
  }

  _button(e, on) {
    if (this.touch) return;
    if (on && !this.locked && !this.fallback) { this.emit('click'); return; }
    if (e.button === 0) { this.fire = on; if (on) this.tapFire = true; }
    else if (e.button === 2) this.aim = on;
    else if (e.button === 1 && on) this.emit('press', 'ping');
  }

  held(action) {
    return this.down.has(action);
  }

  /** Feuertaste gehalten oder seit dem letzten Aufruf angetippt. */
  firing() {
    const f = this.fire || this.tapFire;
    this.tapFire = false;
    return f;
  }

  /** Mausbewegung seit dem letzten Aufruf. */
  consume() {
    const r = { x: this.dx, y: this.dy };
    this.dx = this.dy = 0;
    return r;
  }
}
