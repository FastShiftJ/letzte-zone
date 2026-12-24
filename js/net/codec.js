// Übertragungsformat: Lage von Figuren und Fahrzeugen als Zahlenlisten, Ereignisse mit Verweisen statt Objekten.
import { AMMO, ITEMS, WEAPONS } from '../config.js';
import { GUN_SLOTS, SLOT } from '../sim/inventory.js';

/** Muss bei Gastgeber und Mitspielern gleich sein. Bei jeder Änderung am Protokoll erhöhen. */
export const PROTOCOL = 2;

const MODES = ['bus', 'fall', 'chute', 'ground', 'vehicle', 'dead'];
const BIT = { grounded: 32, swimming: 64, sprinting: 128, ads: 256, use: 512 };
const SCALE = [100, 100, 100, 20, 20, 20, 1000, 1000];

const int = (v, k) => Math.round(v * k);

/** Kurzfassung der Inselversion: Unterschiedliche Stände würden Glas, Kisten und Wände vertauschen. */
export const worldMark = (w) => [PROTOCOL, w.trees.length, w.glass.length, w.lootSpots.length, w.chestSpots.length, w.vehicleSpots.length].join('.');

// ---------------------------------------------------------------- Lage

export function packActor(a) {
  if (a.mode === 'bus') return [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const bits = MODES.indexOf(a.mode) | (a.stance << 3) | (a.grounded ? BIT.grounded : 0) | (a.swimming ? BIT.swimming : 0)
    | (a.sprinting ? BIT.sprinting : 0) | (a.ads > 0.5 ? BIT.ads : 0) | (a.use ? BIT.use : 0);
  return [a.x, a.y, a.z, a.vx, a.vy, a.vz, a.yaw, a.pitch].map((v, i) => int(v, SCALE[i])).concat(bits);
}

/** Liefert { v: [x, y, z, vx, vy, vz, yaw, pitch], mode, stance, flags } oder null bei unbrauchbaren Werten. */
export function unpackActor(p) {
  if (!Array.isArray(p) || p.length < 9 || !p.every(Number.isFinite)) return null;
  const bits = p[8];
  const s = { v: p.slice(0, 8).map((v, i) => v / SCALE[i]), mode: MODES[bits & 7], stance: Math.min(2, (bits >> 3) & 3) };
  for (const k in BIT) s[k] = !!(bits & BIT[k]);
  return s.mode && Math.abs(s.v[0]) < 700 && Math.abs(s.v[2]) < 700 ? s : null;
}

const VSCALE = [100, 100, 100, 1000, 1000, 1000, 20, 20, 1000, 20, 10];

export const packVehicle = (v) => [v.x, v.y, v.z, v.yaw, v.pitch, v.roll, v.vx, v.vz, v.steer, v.speed, v.throttle].map((n, i) => int(n, VSCALE[i]));

export function unpackVehicle(p) {
  if (!Array.isArray(p) || p.length < 11 || !p.every(Number.isFinite)) return null;
  const v = p.slice(0, 11).map((n, i) => n / VSCALE[i]);
  return Math.abs(v[0]) < 700 && Math.abs(v[2]) < 700 ? v : null;
}

// ---------------------------------------------------------------- Ausrüstung

/** Von außen sichtbare Ausrüstung einer Figur. */
export function packLook({ inv }) {
  const gun = inv.activeGun();
  return [inv.active, gun?.kind || 0, gun?.rarity || 0, inv.vest?.kind || 0, inv.helmet?.kind || 0, inv.backpack?.kind || 0, inv.throwKind, inv.healKind];
}

export function applyLook({ inv }, [active, gun, rarity, vest, helmet, pack, throwKind, healKind]) {
  inv.active = active < GUN_SLOTS ? 0 : active;
  inv.weapons.fill(null);
  if (gun) inv.weapons[0] = { kind: gun, count: 1, rarity, mag: WEAPONS[gun].mag };
  const worn = (cur, kind) => (!kind ? null : cur?.kind === kind ? cur : { kind, count: 1, durability: ITEMS[kind].durability });
  inv.vest = worn(inv.vest, vest);
  inv.helmet = worn(inv.helmet, helmet);
  inv.backpack = worn(inv.backpack, pack);
  inv.throwKind = throwKind;
  inv.healKind = healKind;
}

export const packInventory = (i) => ({ w: i.weapons, s: i.slots, v: i.vest, h: i.helmet, b: i.backpack, a: i.active, t: i.throwKind, k: i.healKind });

const known = (kind) => Object.hasOwn(WEAPONS, kind) || Object.hasOwn(AMMO, kind) || Object.hasOwn(ITEMS, kind);

/** Prüft einen Gegenstand aus dem Netz und übernimmt nur bekannte Felder. */
export function cleanItem(it) {
  if (!it || !known(it.kind)) return null;
  const out = { kind: it.kind, count: Math.max(1, Math.min(999, Math.floor(it.count) || 1)) };
  if (WEAPONS[it.kind]) {
    out.rarity = Math.max(0, Math.min(4, Math.floor(it.rarity) || 0));
    out.mag = Math.max(0, Math.min(WEAPONS[it.kind].mag || 0, Math.floor(it.mag) || 0));
  }
  if (Number.isFinite(it.durability)) out.durability = it.durability;
  if (Number.isFinite(it.uid)) out.uid = it.uid;
  return out;
}

export function applyInventory(inv, p) {
  inv.weapons = inv.weapons.map((_, i) => cleanItem(p.w?.[i]));
  inv.slots = (p.s || []).slice(0, 40).map(cleanItem).filter(Boolean);
  for (const [key, field] of [['vest', 'v'], ['helmet', 'h'], ['backpack', 'b']]) {
    const next = cleanItem(p[field]), cur = inv[key];
    // Über die Haltbarkeit desselben Stücks entscheidet, wer den niedrigeren Wert kennt
    if (next && cur && next.uid === cur.uid && Number.isFinite(cur.durability)) next.durability = Math.min(next.durability, cur.durability);
    inv[key] = next;
  }
  inv.active = Math.max(0, Math.min(SLOT.FISTS, p.a | 0));
  inv.throwKind = ITEMS[p.t]?.type === 'throw' ? p.t : 'frag';
  inv.healKind = ITEMS[p.k]?.type === 'heal' ? p.k : 'bandage';
}

// ---------------------------------------------------------------- Ereignisse

/** Übertragene Ereignisse mit ihren Feldern. */
export const EVENTS = {
  shot: ['actor', 'kind', 'x', 'y', 'z', 'dir'], punch: ['actor'], reload: ['actor', 'kind', 'time'], reloadEnd: ['actor'],
  hit: ['target', 'source', 'amount', 'info', 'shield', 'shieldBroken', 'armor', 'fatal'], armorBreak: ['actor', 'part'],
  kill: ['target', 'killer', 'info'], glass: ['pane', 'dx', 'dz'], explosion: ['x', 'y', 'z', 'radius', 'kind'], smoke: ['x', 'y', 'z', 'life'],
  throwStart: ['actor'], throw: ['actor', 'kind', 'grenade'], crash: ['x', 'y', 'z', 'power'],
  chute: ['actor', 'open'], jumpBus: ['actor'], jump: ['actor'], land: ['actor', 'speed', 'surface'], emote: ['actor', 'emote'],
  useStart: ['actor', 'kind'], useEnd: ['actor', 'kind'], useCancel: ['actor'], chest: ['actor', 'chest'],
  vehicleEnter: ['actor', 'vehicle'], vehicleExit: ['actor', 'vehicle'], seat: ['actor', 'seat'],
  down: ['target', 'killer', 'info'], revived: ['actor', 'target'], reviveStart: ['actor', 'target'], reviveStop: ['actor', 'target'],
  ping: ['actor', 'ping'], zone: ['kind', 'phase', 'time'], end: ['team'], roster: ['actor', 'name', 'color', 'isBot'],
};

/** Davon meldet ein Mitspieler dem Gastgeber, was seine eigene Figur tut. */
export const OWN_EVENTS = ['shot', 'punch', 'reload', 'reloadEnd', 'throwStart', 'throw', 'chute', 'jumpBus', 'jump', 'land', 'emote', 'useStart', 'useEnd', 'useCancel', 'reviveStart', 'reviveStop'];

const ACTORS = new Set(['actor', 'target', 'source', 'killer', 'owner', 'by']);
const BY_ID = new Set(['vehicle', 'pane', 'chest', 'team']);

function enc(key, v) {
  if (ACTORS.has(key) || BY_ID.has(key)) return v ? v.id : null;
  if (typeof v === 'number') return Math.round(v * 1000) / 1000;
  if (Array.isArray(v)) return v.map((x) => enc('', x));
  if (v && typeof v === 'object') return pack(v);
  return v;
}

function dec(key, v, match) {
  if (ACTORS.has(key)) return (v && match.actors[v - 1]) || null;
  if (key === 'vehicle') return match.vehicles.list[v] || null;
  if (key === 'pane') return match.world.glass[v] || null;
  if (key === 'chest') return match.loot.chests.find((c) => c.id === v) || null;
  if (key === 'team') return match.teams[v] || null;
  if (Array.isArray(v)) return v.map((x) => dec('', x, match));
  if (v && typeof v === 'object') return unpack(v, match);
  return v;
}

/** Ersetzt Verweise auf Spielobjekte durch Nummern. */
export function pack(o, fields = Object.keys(o)) {
  const out = {};
  for (const k of fields) if (o[k] !== undefined) out[k] = enc(k, o[k]);
  return out;
}

export function unpack(o, match) {
  const out = {};
  for (const k of Object.keys(o)) out[k] = dec(k, o[k], match);
  return out;
}

export const packLoot = (e) => [e.id, int(e.x, 100), int(e.y, 100), int(e.z, 100), int(e.rot, 100), e.noAuto ? 1 : 0, e.item];
export const unpackLoot = ([id, x, y, z, rot, noAuto, item]) => ({ id, item, x: x / 100, y: y / 100, z: z / 100, rot: rot / 100, noAuto: !!noAuto });
