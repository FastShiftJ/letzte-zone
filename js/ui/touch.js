// Touchsteuerung: linker Daumen bewegt, rechter schaut und schießt. Die Bedienfläche erzeugt dieselben
// Eingaben wie Tastatur und Maus und schreibt sie in das Input-Objekt; das Spiel selbst kennt keinen Unterschied.
import { settings } from '../core/settings.js';
import { clamp } from '../core/math.js';
import { SLOT } from '../sim/inventory.js';
import { el, setStyle, toggle } from './dom.js';

const RADIUS = 54;                          // Stickweg in CSS-Pixeln bei Größe 100 %
const SPRINT = 1.4;                         // so weit über den Rand gezogen wird gesprintet
const STICK_SIDE = 0.42;                    // linker Anteil des Bildes, in dem der Stick entsteht

const ICON = {
  fire: '<path d="M12 2.5c2.4 2.3 3.3 5 3.3 8.2V17H8.7v-6.3c0-3.2.9-5.9 3.3-8.2z"/><path d="M8.7 19h6.6v2.5H8.7z"/>',
  heal: '<path d="M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z"/>',
  throw: '<circle cx="11.5" cy="14.5" r="7"/><path d="M9.5 3h6l4 4.5-1.6 1.4L14.8 5.7V8H9.5z"/>',
  fist: '<path d="M4 9.5 6 7h3v1.2L9.8 6h3v1.5L13.6 6h2.9v2l.7-1H20v8.5c0 3-2 5-5 5h-4.5C6 20.5 4 17.5 4 14z"/>',
  aim: '<g class="line"><circle cx="12" cy="12" r="7"/><path d="M12 1.5V8M12 16v6.5M1.5 12H8M16 12h6.5"/></g>',
  jump: '<path d="M12 3l8 8.5h-4.8V21H8.8v-9.5H4z"/>',
  crouch: '<path d="M12 20l8-8.5h-4.8V4H8.8v7.5H4z"/>',
  prone: '<path d="M12 16.5l7-7.5h-4.2V3H9.2v6H5zM4 18.5h16v3H4z"/>',
  reload: '<g class="line"><path d="M19.5 12a7.5 7.5 0 1 1-2.3-5.4"/></g><path d="M20.5 2v7h-7z"/>',
  ping: '<path d="M12 22s7-7.2 7-12.5a7 7 0 1 0-14 0C5 14.8 12 22 12 22zm0-9.7a2.8 2.8 0 1 1 0-5.6 2.8 2.8 0 0 1 0 5.6z" fill-rule="evenodd"/>',
  vehicle: '<path d="M5.5 6.5h13L21 12v6.5h-3V17H6v1.5H3V12zM7 8.5 5.7 11.5h12.6L17 8.5z" fill-rule="evenodd"/>',
  exit: '<path d="M4 3h9v4h-2.5V5.5h-4v13h4V17H13v4H4z"/><path d="M15 7l6 5-6 5v-3.5H9v-3h6z"/>',
  seat: '<path d="M7 3l5 4.5-5 4.5V9H3V6h4z"/><path d="M17 12l-5 4.5 5 4.5v-3h4v-3h-4z"/>',
  brake: '<g class="line"><circle cx="12" cy="12" r="6.5"/><path d="M3.6 5.5a10.6 10.6 0 0 0 0 13M20.4 5.5a10.6 10.6 0 0 1 0 13"/></g><path d="M10.8 8h2.4v5h-2.4zM10.8 14.2h2.4v2.2h-2.4z"/>',
  pause: '<path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z"/>',
  inventory: '<path d="M8.5 6V4.5a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2V6A4 4 0 0 1 19 10v11.5H5V10a4 4 0 0 1 3.5-4zM10.5 5.8h3V4.5h-3zM8 13v2h8v-2z" fill-rule="evenodd"/>',
  view: '<path d="M3 7h12v10H3zM16.5 10.5 21.5 7v10l-5-3.5z"/>',
  emote: '<path d="M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19zM8.5 8a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm7 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM7 13.5h10a5 5 0 0 1-10 0z" fill-rule="evenodd"/>',
};
const svg = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;

// Knopf-ID, Beschriftung, Symbol; die Lage steht im Stylesheet
const BUTTONS = [
  ['pause', 'Pause', 'pause'], ['inventory', 'Inventar', 'inventory'], ['view', 'Kamera wechseln', 'view'], ['emote', 'Emotes', 'emote'],
  ['fire', 'Feuern', 'fire'], ['aim', 'Zielen', 'aim'], ['jump', 'Springen', 'jump'], ['crouch', 'Ducken', 'crouch'], ['prone', 'Hinlegen', 'prone'],
  ['reload', 'Nachladen', 'reload'], ['ping', 'Markieren', 'ping'], ['vehicle', 'Fahrzeug', 'vehicle'], ['seat', 'Sitzplatz wechseln', 'seat'],
];

export class TouchControls {
  constructor(root, canvas, input, onPause) {
    this.root = root;
    this.input = input;
    this.fingers = new Map();               // pointerId → { role, x, y }
    this.b = {};
    this.k = 1;
    this.base = el('div', { class: 'stick' }, el('i', { class: 'edge' }), this.knob = el('i', { class: 'knob' }));
    root.append(this.base);
    for (const [id, label, icon] of BUTTONS) {
      const n = el('button', { type: 'button', class: 'pad', id: `t-${id}`, 'aria-label': label, tabindex: '-1' });
      n.innerHTML = svg(icon);
      this.b[id] = n;
      root.append(n);
      n.addEventListener('pointerdown', (e) => {
        if (!input.enabled) return;
        e.preventDefault();
        if (id === 'pause') { onPause(); return; }
        this._grab(n, e, { role: id });
        toggle(n, 'down', true);
        if (id === 'fire') { input.fire = true; input.tapFire = true; } else if (id === 'aim') input.aim = !input.aim;
        else { input.down.add(id); input.emit('press', id); }
      });
      this._track(n);
    }

    canvas.addEventListener('pointerdown', (e) => {
      if (!input.touch || !input.enabled || e.pointerType === 'mouse') return;
      e.preventDefault();
      const left = e.clientX < innerWidth * STICK_SIDE && ![...this.fingers.values()].some((f) => f.role === 'stick');
      const role = this.watching ? 'tap' : left ? 'stick' : 'look';
      this._grab(canvas, e, { role });
      if (role === 'tap') input.tapFire = true;
      if (role === 'stick') this._place(e.clientX, e.clientY);
    });
    this._track(canvas);
    // Verhindert Lupe, Doppeltipp-Zoom und nachgereichte Mausereignisse
    for (const n of [canvas, root]) n.addEventListener('touchstart', (e) => { if (input.enabled && e.cancelable) e.preventDefault(); }, { passive: false });
    input.on('release', () => this.release());
  }

  _grab(target, e, f) {
    f.x = e.clientX;
    f.y = e.clientY;
    this.fingers.set(e.pointerId, f);
    try { target.setPointerCapture(e.pointerId); } catch { /* Finger schon wieder weg */ }
  }

  _track(n) {
    const { input } = this;
    n.addEventListener('pointermove', (e) => {
      const f = this.fingers.get(e.pointerId);
      if (!f) return;
      if (f.role === 'stick') this._steer(e.clientX, e.clientY);
      else if (f.role === 'look' || f.role === 'fire' || f.role === 'aim') {
        // Auch vom Feuerknopf aus lässt sich weiterzielen
        input.dx += e.clientX - f.x;
        input.dy += e.clientY - f.y;
      }
      f.x = e.clientX;
      f.y = e.clientY;
    });
    const end = (e) => {
      const f = this.fingers.get(e.pointerId);
      if (!f) return;
      this.fingers.delete(e.pointerId);
      this._lift(f.role);
    };
    n.addEventListener('pointerup', end);
    n.addEventListener('pointercancel', end);
    n.addEventListener('lostpointercapture', end);
  }

  _lift(role) {
    const { input } = this;
    if (role === 'stick') this._center();
    if (role === 'fire') input.fire = false;
    if (this.b[role]) { toggle(this.b[role], 'down', false); input.down.delete(role); }
  }

  /** Lässt alle Finger los, etwa bei Pause oder geöffnetem Inventar. */
  release() {
    for (const f of this.fingers.values()) this._lift(f.role);
    this.fingers.clear();
    this._center();
  }

  _place(x, y) {
    // Der Stick entsteht unter dem Finger, bleibt aber ganz im Bild
    const r = RADIUS * this.k;
    this.ox = Math.max(x, r + 8);
    this.oy = Math.min(y, innerHeight - r - 8);
    this.base.style.left = `${this.ox}px`;
    this.base.style.top = `${this.oy}px`;
    this.base.style.bottom = 'auto';
    toggle(this.base, 'on', true);
    this._steer(x, y);
  }

  _steer(x, y) {
    const { stick, down } = this.input;
    const r = RADIUS * this.k;
    const dx = (x - this.ox) / r, dy = (y - this.oy) / r;
    const d = Math.hypot(dx, dy), s = d > 1 ? 1 / d : 1;
    const dead = d < 0.14;
    stick.x = dead ? 0 : dx * s;
    stick.y = dead ? 0 : -dy * s;
    const sprint = d > SPRINT && -dy > Math.abs(dx) * 0.8;
    if (sprint) down.add('sprint'); else down.delete('sprint');
    toggle(this.base, 'sprint', sprint);
    this.knob.style.transform = `translate(${dx * s * r}px, ${dy * s * r}px)`;
  }

  _center() {
    const { stick, down } = this.input;
    stick.x = stick.y = 0;
    down.delete('sprint');
    toggle(this.base, 'on', false);
    toggle(this.base, 'sprint', false);
    this.knob.style.transform = '';
    this.base.style.left = this.base.style.top = this.base.style.bottom = '';
  }

  /** Zeigt nur, was gerade etwas bewirkt. s = { player, spectating, nearVehicle, stance } */
  update(s) {
    const { b, input } = this;
    this.k = settings.get('touchSize') * (Math.min(innerWidth, innerHeight) >= 700 ? 1.25 : 1);
    setStyle(this.root, '--k', this.k.toFixed(3));
    const a = s.player;
    this.watching = s.spectating;
    const live = a.alive && !s.spectating;
    const ground = live && a.mode === 'ground' && !a.downed, ride = live && a.mode === 'vehicle', driver = ride && a.seat === 0;
    const gun = a.inv.activeGun();
    if (input.aim && (!gun || driver || !(ground || ride))) input.aim = false;
    const show = (id, on) => toggle(b[id], 'off', !on);
    toggle(this.base, 'off', !live || a.mode === 'bus' || (ride && !driver));
    toggle(this.root, 'driver', driver);
    toggle(document.body, 'no-arms', driver || !(ground || ride));
    show('pause', true);
    show('inventory', ground || ride);
    show('view', ground || ride);
    show('emote', ground);
    show('fire', ground || (ride && !driver));
    show('aim', gun && (ground || (ride && !driver)));
    show('jump', ground || driver);
    show('crouch', ground);
    show('prone', ground);
    show('reload', gun && (ground || (ride && !driver)));
    show('ping', live && a.mode !== 'bus');
    show('vehicle', ride || (ground && s.nearVehicle));
    show('seat', ride);
    toggle(b.aim, 'set', input.aim);
    toggle(b.crouch, 'set', s.stance === 1);
    toggle(b.prone, 'set', s.stance === 2);
    this._icon('fire', gun ? 'fire' : a.inv.active === SLOT.THROW ? 'throw' : a.inv.active === SLOT.HEAL ? 'heal' : 'fist');
    this._icon('jump', driver ? 'brake' : 'jump');
    this._icon('vehicle', ride ? 'exit' : 'vehicle');
  }

  _icon(id, name) {
    const n = this.b[id];
    if (n.dataset.icon === name) return;
    n.dataset.icon = name;
    n.innerHTML = svg(name);
  }
}
