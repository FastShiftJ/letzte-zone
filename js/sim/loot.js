// Beute: Bodenloot, Kisten und Hinterlassenschaften mit Seltenheitsstufen.
import { AMMO, WEAPONS } from '../config.js';

const GROUND_RARITY = [[0, 44], [1, 30], [2, 17], [3, 7], [4, 2]];
const CHEST_RARITY = [[0, 8], [1, 28], [2, 33], [3, 21], [4, 10]];
const GUN_WEIGHTS = [['pistol', 15], ['smg', 20], ['ar', 20], ['ak', 15], ['shotgun', 15], ['dmr', 8], ['sniper', 7]];
const HEAL_WEIGHTS = [['bandage', 34], ['medkit', 9], ['energy', 18], ['shieldS', 26], ['shieldL', 13]];
const GEAR_WEIGHTS = [['vest1', 20], ['vest2', 11], ['vest3', 3], ['helmet1', 20], ['helmet2', 11], ['helmet3', 3], ['pack1', 18], ['pack2', 10], ['pack3', 4]];
const GEAR_CHEST = [['vest2', 16], ['vest3', 7], ['helmet2', 16], ['helmet3', 7], ['pack2', 12], ['pack3', 6], ['vest1', 6]];

export class Loot {
  constructor(match) {
    this.match = match;
    this.items = new Map();
    this.chests = [];
    this.nextId = 1;
    this.version = 0;                      // erhöht sich bei jeder Änderung (Darstellung)
    this.log = null;                       // Liste aller Änderungen für den Mehrspieler: ['+', Eintrag] | ['-', id]
  }

  populate() {
    const { rng, world } = this.match;
    for (const s of world.lootSpots) if (rng.chance(s.wild ? 0.45 : 0.86)) this._cluster(s.x, s.y, s.z);
    world.chestSpots.forEach((c, i) => {
      if (rng.chance(0.78)) this.chests.push({ id: i, x: c.x, y: c.y, z: c.z, rot: c.rot, open: false });
    });
  }

  makeGun(kind, rarity) {
    return { kind, count: 1, rarity, mag: WEAPONS[kind].mag };
  }

  spawn(item, x, y, z) {
    const id = this.nextId++;
    const e = { id, item, x, y, z, rot: this.match.rng() * Math.PI * 2 };
    this.items.set(id, e);
    this.version++;
    this.log?.push(['+', e]);
    return e;
  }

  remove(id) {
    if (!this.items.delete(id)) return;
    this.version++;
    this.log?.push(['-', id]);
  }

  _cluster(x, y, z) {
    const { rng } = this.match;
    const at = (item, k) => {
      const a = rng() * 6.28 + k * 2.1;
      const r = k ? 0.42 : 0;
      this.spawn(item, x + Math.cos(a) * r, y, z + Math.sin(a) * r);
    };
    const roll = rng();
    if (roll < 0.46) {
      const kind = rng.weighted(GUN_WEIGHTS);
      at(this.makeGun(kind, rng.weighted(GROUND_RARITY)), 0);
      const ammo = WEAPONS[kind].ammo;
      at({ kind: ammo, count: AMMO[ammo].pack }, 1);
      if (rng.chance(0.45)) at({ kind: ammo, count: AMMO[ammo].pack }, 2);
    } else if (roll < 0.66) {
      const kind = rng.weighted(HEAL_WEIGHTS);
      at({ kind, count: kind === 'bandage' ? rng.int(1, 3) : 1 }, 0);
    } else if (roll < 0.78) {
      const ammo = rng.pick(Object.keys(AMMO));
      at({ kind: ammo, count: AMMO[ammo].pack }, 0);
    } else if (roll < 0.92) at({ kind: rng.weighted(GEAR_WEIGHTS), count: 1 }, 0);
    else at({ kind: rng.chance(0.6) ? 'frag' : 'smoke', count: rng.int(1, 2) }, 0);
  }

  openChest(chest) {
    if (chest.open) return false;
    const { rng } = this.match;
    chest.open = true;
    this.version++;
    const kind = rng.weighted(GUN_WEIGHTS.filter((g) => g[0] !== 'pistol'));
    const ammo = WEAPONS[kind].ammo;
    const drop = [
      this.makeGun(kind, rng.weighted(CHEST_RARITY)),
      { kind: ammo, count: AMMO[ammo].pack }, { kind: ammo, count: AMMO[ammo].pack },
      { kind: rng.weighted([['shieldS', 4], ['shieldL', 3], ['medkit', 2], ['energy', 2]]), count: 1 },
    ];
    if (rng.chance(0.6)) drop.push({ kind: rng.weighted(GEAR_CHEST), count: 1 });
    if (rng.chance(0.35)) drop.push({ kind: 'frag', count: 2 });
    // Beute fällt vor die Kiste
    const dir = [[0, 1], [1, 0], [0, -1], [-1, 0]][chest.rot];
    this.scatter(drop, chest.x + dir[0] * 0.95, chest.y, chest.z + dir[1] * 0.95, 0.55);
    return true;
  }

  /** Verteilt mehrere Gegenstände kreisförmig auf erreichbarem Boden. */
  scatter(items, x, y, z, radius = 0.9, noAuto = false) {
    const { rng, world } = this.match;
    items.forEach((item, i) => {
      const a = (i / items.length) * Math.PI * 2 + rng() * 0.6;
      const r = items.length === 1 ? 0 : radius * (0.55 + rng() * 0.6);
      const p = { x: x + Math.cos(a) * r, z: z + Math.sin(a) * r };
      world.grid.resolve(p, 0.2, y, y + 1, 0.4);
      this.spawn(item, p.x, Math.max(world.groundY(p.x, p.z, y + 0.7, 0.05), -0.05), p.z).noAuto = noAuto;
    });
  }

  near(x, y, z, r, fn) {
    for (const e of this.items.values()) {
      if (Math.abs(e.x - x) < r && Math.abs(e.z - z) < r && Math.abs(e.y - y) < 2.2) fn(e);
    }
  }
}

