// Einstellungen mit dauerhafter Speicherung (localStorage, sofern verfügbar) und Tastenbelegung.
import { Emitter } from './emitter.js';

const KEY = 'letzte-zone-einstellungen';

export const DEFAULT_KEYS = {
  forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD',
  jump: 'Space', crouch: 'ControlLeft', prone: 'KeyZ', sprint: 'ShiftLeft',
  reload: 'KeyR', interact: 'KeyE', vehicle: 'KeyF', inventory: 'Tab', map: 'KeyM',
  slot1: 'Digit1', slot2: 'Digit2', slot3: 'Digit3', slot4: 'Digit4', slot5: 'Digit5', slot6: 'Digit6',
  emote: 'KeyB', ping: 'KeyQ', view: 'KeyV', seat: 'KeyC', drop: 'KeyG',
};

export const KEY_LABELS = {
  forward: 'Vorwärts', back: 'Rückwärts', left: 'Links', right: 'Rechts',
  jump: 'Springen / Absprung / Fallschirm', crouch: 'Ducken', prone: 'Hinlegen', sprint: 'Sprinten',
  reload: 'Nachladen', interact: 'Aufheben / Interaktion', vehicle: 'Fahrzeug ein-/aussteigen', inventory: 'Inventar', map: 'Karte',
  slot1: 'Waffe 1', slot2: 'Waffe 2', slot3: 'Waffe 3', slot4: 'Wurfgegenstand', slot5: 'Heilgegenstand', slot6: 'Fäuste',
  emote: 'Emote-Auswahl', ping: 'Markieren (Ping)', view: 'Ego-/Schulterkamera', seat: 'Sitzplatz wechseln', drop: 'Waffe ablegen',
};

const DEFAULTS = {
  name: 'Spieler', color: '#59643d', mode: 'solo', difficulty: 'normal', players: 40, daytime: 'zyklus',
  sensitivity: 1, adsSensitivity: 0.75, invertY: false, fov: 90, quality: 'high', autoResolution: true,
  volume: 0.7, ambience: 0.6, crouchToggle: true, showFps: false,
  touchSensitivity: 1, touchSize: 1, aimAssist: true,
  keys: { ...DEFAULT_KEYS },
};

/** Vor dem dritten Waffenplatz lagen Wurf, Heilung und Fäuste auf slot3 bis slot5: eigene Belegungen rücken mit. */
function widen(keys) {
  if (!keys || keys.slot6) return keys;
  const { slot3, slot4, slot5, ...out } = keys;
  const used = new Set(Object.values(out));
  [slot3, slot4, slot5].forEach((code, i) => { if (code && !/^Digit[345]$/.test(code)) { out[`slot${i + 4}`] = code; used.add(code); } });
  // Neue Plätze nehmen ihre Zifferntaste, sonst die erste freie
  for (let n = 3; n <= 6; n++) {
    if (out[`slot${n}`]) continue;
    out[`slot${n}`] = [n, 7, 8, 9, 0, 3, 4, 5, 6].map((d) => `Digit${d}`).find((c) => !used.has(c));
    used.add(out[`slot${n}`]);
  }
  return out;
}

class Settings extends Emitter {
  constructor() {
    super();
    this.values = structuredClone(DEFAULTS);
    // Handys und Tablets beginnen auf der sparsamsten Stufe
    if (touchFirst()) this.values.quality = 'low';
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (saved) Object.assign(this.values, saved, { keys: { ...DEFAULT_KEYS, ...widen(saved.keys) } });
    } catch {
      // Privater Modus oder gesperrter Speicher: Standardwerte genügen.
    }
  }

  get(name) {
    return this.values[name];
  }

  set(name, value) {
    this.values[name] = value;
    this._save();
    this.emit('change', { name, value });
  }

  /** Belegt eine Taste neu; eine bereits belegte Taste tauscht ihren Platz. */
  bind(action, code) {
    const { keys } = this.values;
    const other = Object.keys(keys).find((k) => keys[k] === code && k !== action);
    if (other) keys[other] = keys[action];
    keys[action] = code;
    this._save();
    this.emit('change', { name: 'keys', value: keys });
  }

  resetKeys() {
    this.values.keys = { ...DEFAULT_KEYS };
    this._save();
    this.emit('change', { name: 'keys', value: this.values.keys });
  }

  _save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.values));
    } catch {
      // Ohne Speicher gelten die Einstellungen nur für diese Sitzung.
    }
  }
}

/**
 * Ist der Finger die Hauptbedienung? Manche Handys melden fälschlich eine Maus, und iPads geben sich als Mac aus;
 * deshalb zählt neben der Medienabfrage auch die Browserkennung.
 */
export function touchFirst() {
  if (!globalThis.matchMedia || !globalThis.navigator) return false;
  const { userAgent = '', maxTouchPoints = 0 } = navigator;
  return matchMedia('(hover: none) and (pointer: coarse)').matches
    || (maxTouchPoints > 0 && /Android|iPhone|iPad|iPod/.test(userAgent)) || (maxTouchPoints > 1 && /Macintosh/.test(userAgent));
}

export const settings = new Settings();

// Beschriftung der Tastatur. Belegt werden Tastenpositionen; auf QWERTZ steht an der Stelle von „Z“ ein „Y“.
// Chrome verrät das Layout, sonst gilt die Browsersprache als Vermutung, und jeder Tastendruck berichtigt sie.
const layout = new Map(/^(de|cs|hu|sk|sl|hr)/.test(globalThis.navigator?.language || '') ? [['KeyY', 'z'], ['KeyZ', 'y']] : []);
globalThis.navigator?.keyboard?.getLayoutMap?.().then((m) => { for (const [code, char] of m) layout.set(code, char); settings.emit('change', { name: 'keys' }); }).catch(() => {});

/** Merkt sich, welches Zeichen eine Taste tatsächlich liefert. */
export function learnKey(e) {
  if (!/^Key/.test(e.code) || !/^\p{L}$/u.test(e.key) || e.ctrlKey || e.altKey || e.metaKey) return;
  layout.set(e.code, e.key);
}

/** Lesbarer Name einer Taste. */
export function keyName(code) {
  const map = {
    Space: 'Leertaste', ControlLeft: 'Strg', ControlRight: 'Strg rechts', ShiftLeft: 'Umschalt', ShiftRight: 'Umschalt rechts',
    AltLeft: 'Alt', Tab: 'Tab', Escape: 'Esc', Enter: 'Eingabe', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backquote: '^',
  };
  if (map[code]) return map[code];
  if (layout.get(code)) return layout.get(code).toUpperCase();
  return code.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ');
}
