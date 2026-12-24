// Inventarfenster: Ziehen und Ablegen mit Zeigerereignissen, dazu Klick- und Tastenbedienung.
import { AMMO, ITEMS, RARITY, WEAPONS } from '../config.js';
import { dist2 } from '../core/math.js';
import { keyName, settings } from '../core/settings.js';
import { gunStats, isGun, itemInfo, itemRarity } from '../sim/inventory.js';
import { closeButton, el } from './dom.js';

const EMPTY = { vest: 'Weste', helmet: 'Helm', backpack: 'Rucksack', w0: 'Waffe 1', w1: 'Waffe 2', w2: 'Waffe 3' };

export class InventoryPanel {
  constructor(root, icons, act, onClose) {
    this.onClose = onClose;
    this.root = root;
    this.icons = icons;
    this.act = act;
    this.open = false;
    this.drag = null;
    this.over = null;
    root.addEventListener('pointerdown', (e) => this._down(e));
    addEventListener('pointermove', (e) => this._move(e));
    addEventListener('pointerup', (e) => this._up(e));
    addEventListener('pointercancel', () => this._end());
    root.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const c = e.target.closest('[data-ref]');
      if (c?.dataset.kind && !document.body.classList.contains('touch')) this._drop(c.dataset.ref);
    });
    root.addEventListener('pointerover', (e) => this._info(e.target.closest('[data-kind]')));
    root.addEventListener('focusin', (e) => this._info(e.target.closest('[data-kind]')));
    root.addEventListener('keydown', (e) => {
      const c = e.target.closest('[data-ref]');
      if (!c || !c.dataset.kind) return;
      if (e.key === 'Enter') { e.preventDefault(); this._use(c); } else if (e.key === 'Delete') { e.preventDefault(); this._drop(c.dataset.ref); }
    });
  }

  toggle(on, match, player) {
    this.open = on;
    this.root.hidden = !on;
    this._end();
    if (!on) return;
    this.match = match;
    this.player = player;
    this.sig = '';
    this.refresh();
  }

  _near() {
    const a = this.player;
    const out = [];
    if (a.mode === 'ground') this.match.loot.near(a.x, a.y, a.z, 3.2, (e) => { if (Math.abs(e.y - a.y) < 2) out.push(e); });
    return out.sort((p, q) => dist2(p.x, p.z, a.x, a.z) - dist2(q.x, q.z, a.x, a.z)).slice(0, 14);
  }

  _cell(ref, item, extra = '') {
    if (!item) return el('div', { class: `cell void ${extra}`, 'data-ref': ref }, EMPTY[ref] && el('small', { text: EMPTY[ref] }));
    const info = itemInfo(item.kind);
    const max = info.durability;
    return el('button', { type: 'button', class: `cell ${extra}`, 'data-ref': ref, 'data-kind': item.kind, 'data-rarity': itemRarity(item), 'aria-label': info.name, style: `--r:${RARITY[itemRarity(item)].color}` },
      el('img', { src: this.icons[item.kind], alt: '', draggable: 'false' }),
      isGun(item) ? el('span', { text: `${item.mag}` }) : item.count > 1 ? el('span', { text: item.count }) : null,
      max && el('u', {}, el('i', { style: `width:${Math.max(0, Math.round((item.durability / max) * 100))}%` })));
  }

  /** Neu zeichnen, sobald sich Inhalt oder Umgebung ändern. */
  refresh() {
    if (!this.open || this.drag) return;
    const { inv } = this.player;
    const near = this._near();
    const sig = JSON.stringify([inv.weapons, inv.slots, inv.vest, inv.helmet, inv.backpack, near.map((e) => [e.id, e.item.count])]);
    if (sig === this.sig) return;
    this.sig = sig;
    const focus = document.activeElement?.dataset?.ref;
    const k = settings.get('keys');
    const bag = [];
    for (let i = 0; i < inv.capacity; i++) bag.push(this._cell(`s${i}`, inv.slots[i]));
    this.root.replaceChildren(el('div', { class: 'inv-sheet' },
      el('section', { class: 'ground', 'data-zone': 'ground' }, el('h2', { text: 'In der Nähe' }),
        el('div', { class: 'list' }, near.length ? near.map((e) => {
          const c = this._cell(`g${e.id}`, e.item, 'row');
          c.append(el('b', { text: itemInfo(e.item.kind).name }));
          return c;
        }) : el('p', { text: 'Hier liegt nichts. Hierher ziehen, um etwas abzulegen.' }))),
      el('section', { class: 'mine' }, el('h2', { text: 'Waffen' }),
        el('div', { class: 'guns' }, inv.weapons.map((w, i) => {
          const r = `w${i}`;
          return el('div', { class: 'gun' }, this._cell(r, w), el('p', {}, el('b', { text: w ? WEAPONS[w.kind].name : 'Leer' }), w && el('span', { text: `${RARITY[w.rarity || 0].name} · ${AMMO[WEAPONS[w.kind].ammo].name}: ${inv.count(WEAPONS[w.kind].ammo)}` })));
        })),
        el('h2', { text: 'Ausrüstung' }),
        el('div', { class: 'worn' }, ['helmet', 'vest', 'backpack'].map((r) => this._cell(r, inv[r])))),
      el('section', { class: 'bag' }, el('h2', {}, 'Rucksack ', el('small', { text: `${inv.slots.length} von ${inv.capacity} Fächern` })),
        el('div', { class: 'grid' }, bag), el('div', { class: 'info', 'aria-live': 'polite' })),
      el('footer', {}, el('span', { class: 'for-mouse', text: `Ziehen: verschieben oder tauschen · Klick: aufnehmen, benutzen, ausrüsten · Rechtsklick: ablegen · [${keyName(k.inventory)}] schließen` }),
        el('span', { class: 'for-touch', text: 'Tippen: aufnehmen, benutzen, ausrüsten · Ziehen: verschieben, nach „In der Nähe“ ablegen' }),
        closeButton('inventory-close', () => this.onClose()))));
    if (focus) this.root.querySelector(`[data-ref="${focus}"]`)?.focus();
  }

  _info(c) {
    const box = this.root.querySelector('.info');
    if (!box || !c) return;
    const { kind, rarity } = c.dataset;
    const lines = [];
    if (WEAPONS[kind]) {
      const s = gunStats({ kind, rarity: +rarity });
      lines.push(`${RARITY[rarity].name} · ${AMMO[s.ammo].name}`, `Schaden ${Math.round(s.damage)}${s.pellets > 1 ? ` × ${s.pellets}` : ''} · Kopf ×${s.head} · ${s.rpm} Schuss/min · Magazin ${s.mag} · Nachladen ${s.reload.toFixed(1)} s`);
    } else if (ITEMS[kind]) {
      const i = ITEMS[kind];
      if (i.hp) lines.push(`Heilt ${i.hp} Leben bis höchstens ${i.hpMax} in ${i.time} s`);
      if (i.shield) lines.push(`Lädt ${i.shield} Schild bis höchstens ${i.shieldMax} in ${i.time} s`);
      if (i.boost) lines.push(`Regeneriert Leben und beschleunigt ${i.boost} s lang`);
      if (i.reduction) lines.push(`Fängt ${Math.round(i.reduction * 100)} % des Schadens ab, Haltbarkeit ${i.durability}`);
      if (i.slots) lines.push(`${i.slots} zusätzliche Fächer`);
      if (kind === 'frag') lines.push('Explodiert nach drei Sekunden');
      if (kind === 'smoke') lines.push('Nimmt Gegnern 17 s lang die Sicht');
    } else lines.push(`Passt in: ${Object.values(WEAPONS).filter((w) => w.ammo === kind).map((w) => w.name).join(', ')}`);
    box.replaceChildren(el('b', { text: itemInfo(kind).name, style: `color:${RARITY[rarity].color}` }), ...lines.map((t) => el('span', { text: t })));
  }

  // ---------------------------------------------------------------- Bedienung

  _drop(ref) {
    if (ref[0] === 'g') this.act({ type: 'pickup', id: +ref.slice(1) });
    else this.act({ type: 'drop', ref });
    this.refresh();
  }

  _use(c) {
    const { ref, kind } = c.dataset;
    const { inv } = this.player;
    if (ref[0] === 'g') this.act({ type: 'pickup', id: +ref.slice(1) });
    else if (ref[0] === 'w') this.act({ type: 'move', from: ref, to: ref === 'w0' ? 'w1' : 'w0' });     // nach vorn holen
    else if (ref[0] === 's') {
      if (WEAPONS[kind]) this.act({ type: 'move', from: ref, to: `w${Math.max(0, inv.weapons.indexOf(null))}` });
      else if (ITEMS[kind]?.type === 'heal') this.act({ type: 'use', kind });
      else if (ITEMS[kind]?.type === 'throw') this.act({ type: 'select', kind });
    }
    this.refresh();
  }

  _down(e) {
    const c = e.target.closest('[data-kind]');
    if (!c || e.button !== 0) return;
    this.drag = { c, x: e.clientX, y: e.clientY, ghost: null };
  }

  _move(e) {
    const d = this.drag;
    if (!d) return;
    if (!d.ghost) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
      d.ghost = el('img', { class: 'ghost', src: this.icons[d.c.dataset.kind], alt: '' });
      document.body.append(d.ghost);
      d.c.classList.add('lift');
    }
    d.ghost.style.transform = `translate(${e.clientX}px, ${e.clientY}px) translate(-50%, -50%)`;
    const t = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-ref], [data-zone]');
    if (t !== this.over) {
      this.over?.classList.remove('target');
      this.over = t;
      t?.classList.add('target');
    }
  }

  _up(e) {
    const d = this.drag;
    if (!d) return;
    const { ref } = d.c.dataset;
    const moved = !!d.ghost;
    const t = moved ? document.elementFromPoint(e.clientX, e.clientY) : null;
    this._end();
    if (!moved) { this._use(d.c); return; }
    const cell = t?.closest('[data-ref]');
    const to = cell && cell.dataset.ref[0] !== 'g' ? cell.dataset.ref : null;
    if (ref[0] === 'g') {
      if (!t?.closest('.ground')) this.act({ type: 'pickup', id: +ref.slice(1) });
    } else if (!to) {
      if (!t?.closest('.mine, .bag')) this.act({ type: 'drop', ref });
    } else if (to !== ref && /^[ws]\d/.test(ref) && /^[ws]\d/.test(to)) this.act({ type: 'move', from: ref, to });
    this.sig = '';
    this.refresh();
  }

  _end() {
    this.drag?.ghost?.remove();
    this.drag?.c.classList.remove('lift');
    this.over?.classList.remove('target');
    this.drag = null;
    this.over = null;
  }
}
