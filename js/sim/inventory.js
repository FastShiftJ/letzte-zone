// Inventar: drei Waffenplätze, Wurf- und Heilauswahl, Rucksackfächer und Ausrüstung.
import { AMMO, BASE_SLOTS, ITEMS, WEAPONS } from '../config.js';

/** Zahl der Waffenplätze; sie belegen die ersten Plätze der Auswahl. */
export const GUN_SLOTS = 3;
/** Aktive Auswahl: 0 bis 2 Waffen, dann Wurf, Heilung und Fäuste. */
export const SLOT = { THROW: GUN_SLOTS, HEAL: GUN_SLOTS + 1, FISTS: GUN_SLOTS + 2 };
const noGuns = () => Array(GUN_SLOTS).fill(null);

export const isGun = (item) => !!item && !!WEAPONS[item.kind] && item.kind !== 'fists';
export const isAmmo = (kind) => !!AMMO[kind];
export const itemInfo = (kind) => {
  if (WEAPONS[kind]) return { name: WEAPONS[kind].name, type: 'weapon', stack: 1 };
  if (AMMO[kind]) return { name: AMMO[kind].name, type: 'ammo', stack: AMMO[kind].stack, color: AMMO[kind].color, icon: '⦀' };
  return ITEMS[kind];
};
export const itemRarity = (item) => item.rarity ?? ITEMS[item.kind]?.rarity ?? 0;

/** Werte einer Waffe unter Berücksichtigung der Seltenheitsstufe. */
export function gunStats(item) {
  const w = WEAPONS[item ? item.kind : 'fists'];
  const r = item ? item.rarity || 0 : 0;
  return {
    ...w,
    damage: w.damage * (1 + r * 0.045),
    reload: w.reload ? w.reload * (1 - r * 0.05) : 0,
    hip: (w.hip || 0) * (1 - r * 0.05),
    ads: (w.ads || 0) * (1 - r * 0.06),
    kick: 1 - r * 0.05,
  };
}

export class Inventory {
  constructor() {
    this.weapons = noGuns();
    this.slots = [];
    this.vest = null;
    this.helmet = null;
    this.backpack = null;
    this.active = SLOT.FISTS;
    this.throwKind = 'frag';
    this.healKind = 'bandage';
  }

  get capacity() {
    return BASE_SLOTS + (this.backpack ? ITEMS[this.backpack.kind].slots : 0);
  }

  count(kind) {
    let n = 0;
    for (const s of this.slots) if (s.kind === kind) n += s.count;
    return n;
  }

  /** Legt Stapelware ab und liefert die Menge, die keinen Platz fand. */
  addStack(kind, count, rarity) {
    const max = itemInfo(kind).stack;
    for (const s of this.slots) {
      if (s.kind !== kind || s.count >= max) continue;
      const n = Math.min(max - s.count, count);
      s.count += n;
      count -= n;
      if (!count) return 0;
    }
    while (count > 0 && this.slots.length < this.capacity) {
      const n = Math.min(max, count);
      this.slots.push(rarity === undefined ? { kind, count: n } : { kind, count: n, rarity });
      count -= n;
    }
    return count;
  }

  /** Passt mindestens ein Teil des Gegenstands ins Inventar? */
  hasRoom(item) {
    if (isGun(item)) return true;
    const info = itemInfo(item.kind);
    if (['vest', 'helmet', 'backpack'].includes(info.type)) return true;
    return this.slots.length < this.capacity || this.slots.some((s) => s.kind === item.kind && s.count < info.stack);
  }

  /** Entnimmt bis zu count Stück und liefert die tatsächliche Menge. */
  take(kind, count) {
    let got = 0;
    for (let i = this.slots.length - 1; i >= 0 && got < count; i--) {
      const s = this.slots[i];
      if (s.kind !== kind) continue;
      const n = Math.min(s.count, count - got);
      s.count -= n;
      got += n;
      if (s.count <= 0) this.slots.splice(i, 1);
    }
    return got;
  }

  activeGun() {
    return this.active < GUN_SLOTS ? this.weapons[this.active] : null;
  }

  /** Erste vorhandene Waffe, sonst die Fäuste. */
  firstGun() {
    const i = this.weapons.findIndex(Boolean);
    return i < 0 ? SLOT.FISTS : i;
  }

  ownedOf(type) {
    const out = [];
    for (const s of this.slots) if (ITEMS[s.kind]?.type === type && !out.includes(s.kind)) out.push(s.kind);
    return out;
  }

  /**
   * Nimmt einen Gegenstand auf. Liefert { taken, dropped: [...] }:
   * dropped enthält verdrängte oder überzählige Gegenstände, die auf den Boden fallen.
   */
  pickup(item) {
    const info = itemInfo(item.kind);
    const dropped = [];
    if (info.type === 'weapon') {
      const free = this.weapons.indexOf(null);
      const slot = free >= 0 ? free : this.active < GUN_SLOTS ? this.active : 0;
      if (this.weapons[slot]) dropped.push(this.weapons[slot]);
      this.weapons[slot] = { ...item };
      return { taken: true, dropped, slot };
    }
    if (info.type === 'vest' || info.type === 'helmet' || info.type === 'backpack') {
      const cur = this[info.type];
      if (cur) dropped.push(cur);
      // uid unterscheidet gleichartige Stücke, wenn im Mehrspieler zwei Rechner darüber Buch führen
      this[info.type] = { kind: item.kind, count: 1, durability: item.durability ?? info.durability, uid: Math.random() };
      while (this.slots.length > this.capacity) dropped.push(this.slots.pop());
      return { taken: true, dropped };
    }
    const rest = this.addStack(item.kind, item.count, item.rarity);
    if (rest === item.count) return { taken: false, dropped };
    if (rest > 0) dropped.push({ ...item, count: rest });
    return { taken: true, dropped };
  }

  /** Verschiebt Gegenstände zwischen Bereichen: 'w<Platz>' | 's<index>'. */
  move(from, to) {
    const parse = (ref) => (ref[0] === 'w' ? { area: 'w', i: +ref[1] } : { area: 's', i: +ref.slice(1) });
    const a = parse(from), b = parse(to);
    if (a.area === 'w' && b.area === 'w') {
      [this.weapons[a.i], this.weapons[b.i]] = [this.weapons[b.i], this.weapons[a.i]];
      return true;
    }
    if (a.area === 's' && b.area === 's') {
      if (a.i >= this.slots.length || a.i === b.i) return false;
      const target = this.slots[b.i];
      const src = this.slots[a.i];
      if (target && target.kind === src.kind && !isGun(src)) {
        const n = Math.min(itemInfo(src.kind).stack - target.count, src.count);
        target.count += n;
        src.count -= n;
        if (src.count <= 0) this.slots.splice(a.i, 1);
      } else if (target) {
        this.slots[b.i] = src;
        this.slots[a.i] = target;
      } else {
        this.slots.splice(a.i, 1);
        this.slots.push(src);
      }
      return true;
    }
    // Waffe zwischen Waffenplatz und Rucksack
    const w = a.area === 'w' ? a : b, s = a.area === 's' ? a : b;
    const inBag = this.slots[s.i];
    const gun = this.weapons[w.i];
    if (inBag && !isGun(inBag)) {
      if (a.area === 's' || !gun || this.slots.length >= this.capacity) return false;
      this.slots.push(gun);
      this.weapons[w.i] = null;
      return true;
    }
    if (inBag) {
      this.weapons[w.i] = inBag;
      if (gun) this.slots[s.i] = gun; else this.slots.splice(s.i, 1);
      return true;
    }
    if (!gun || this.slots.length >= this.capacity) return false;
    this.slots.push(gun);
    this.weapons[w.i] = null;
    return true;
  }

  /** Entfernt einen Gegenstand zum Ablegen. ref: 'w0' bis 'w2','s3','vest','helmet','backpack'. */
  remove(ref, count = Infinity) {
    if (ref === 'vest' || ref === 'helmet') {
      const it = this[ref];
      this[ref] = null;
      return it ? [it] : [];
    }
    if (ref === 'backpack') {
      if (!this.backpack) return [];
      const out = [this.backpack];
      this.backpack = null;
      while (this.slots.length > this.capacity) out.push(this.slots.pop());
      return out;
    }
    if (ref[0] === 'w') {
      const i = +ref[1];
      const it = this.weapons[i];
      this.weapons[i] = null;
      return it ? [it] : [];
    }
    const i = +ref.slice(1);
    const s = this.slots[i];
    if (!s) return [];
    if (s.count > count) {
      s.count -= count;
      return [{ ...s, count }];
    }
    this.slots.splice(i, 1);
    return [s];
  }

  /** Alles für die Hinterlassenschaft beim Ausscheiden. */
  drainAll() {
    const out = [...this.weapons.filter(Boolean), ...this.slots];
    for (const k of ['vest', 'helmet', 'backpack']) if (this[k]) out.push(this[k]);
    this.weapons = noGuns();
    this.slots = [];
    this.vest = this.helmet = this.backpack = null;
    return out;
  }
}
