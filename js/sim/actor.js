// Akteur: gemeinsamer Zustand für Spieler und Bots plus Trefferzonen.
import { PLAYER } from '../config.js';
import { Inventory } from './inventory.js';

/**
 * Eingabebefehl eines Akteurs pro Simulationsschritt. Spieler, Bots und (später)
 * entfernte Clients liefern exakt dieses Format – die Simulation kennt keinen Unterschied.
 */
export const emptyCommand = () => ({
  fwd: 0, right: 0, yaw: 0, pitch: 0,
  sprint: false, jump: false, stance: 0,
  fire: false, ads: false, reload: false,
  slot: -1,
  throttle: 0, steer: 0, brake: false,
});

let nextId = 1;
export const resetActorIds = () => { nextId = 1; };

export class Actor {
  constructor({ name, team, isBot, color }) {
    this.id = nextId++;
    this.name = name;
    this.team = team;
    this.isBot = isBot;
    this.color = color;
    this.x = this.y = this.z = 0;
    this.px = this.py = this.pz = 0;       // Lage im vorherigen Schritt (für Interpolation)
    this.vx = this.vy = this.vz = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.pyaw = 0;
    this.recoilX = 0;                       // Rückstoßversatz in Grad (seitlich, hoch)
    this.recoilY = 0;
    this.mode = 'bus';                      // bus | fall | chute | ground | vehicle | dead
    this.stance = 0;
    this.eyeH = PLAYER.eye[0];
    this.grounded = false;
    this.swimming = false;
    this.surface = 'gras';
    this.stepDist = 0;
    this.hp = PLAYER.maxHp;
    this.shield = 0;
    this.boost = 0;                         // Restdauer des Energy-Effekts
    this.inv = new Inventory();
    this.fireT = 0;
    this.switchT = 0;
    this.reloadT = 0;
    this.reloadTotal = 0;
    this.shotIndex = 0;
    this.sinceShot = 9;
    this.bloom = 0;
    this.ads = 0;
    this.fireHeld = false;
    this.use = null;                        // laufende Anwendung { kind, t, total }
    this.vehicle = null;
    this.seat = -1;
    this.emote = null;
    this.emoteT = 0;
    this.downed = false;                    // liegt am Boden und wartet auf Hilfe
    this.downs = 0;
    this.downT = 0;
    this.downBy = null;
    this.downInfo = null;
    this.helper = null;                     // wer dieser Figur gerade aufhilft
    this.reviving = null;                   // { target, t }: wem diese Figur gerade aufhilft
    this.lastHurtT = -99;
    this.lastHurtBy = null;
    this.alive = true;
    this.placement = 0;
    this.killedBy = null;
    this.deathT = 0;
    this.cmd = emptyCommand();
    this.stats = { kills: 0, damage: 0, taken: 0, shots: 0, hits: 0, headshots: 0, distance: 0, longest: 0, time: 0, healed: 0 };
  }

  get height() {
    return PLAYER.height[this.stance];
  }

  eyeY() {
    return this.y + this.eyeH;
  }

  speedH() {
    return Math.hypot(this.vx, this.vz);
  }
}

/** Kleinster Strahlparameter gegen eine Kugel oder -1. */
function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
  const fx = ox - cx, fy = oy - cy, fz = oz - cz;
  const b = fx * dx + fy * dy + fz * dz;
  const c = fx * fx + fy * fy + fz * fz - r * r;
  const d = b * b - c;
  if (d < 0) return -1;
  const t = -b - Math.sqrt(d);
  return t >= 0 ? t : c < 0 ? 0 : -1;
}

/** Strahl gegen eine Kapsel (Segment a-b mit Radius r); liefert t oder -1. */
function rayCapsule(ox, oy, oz, dx, dy, dz, ax, ay, az, bx, by, bz, r) {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const wx = ox - ax, wy = oy - ay, wz = oz - az;
  const uu = ux * ux + uy * uy + uz * uz;
  const ud = ux * dx + uy * dy + uz * dz;
  const uw = ux * wx + uy * wy + uz * wz;
  const dw = dx * wx + dy * wy + dz * wz;
  const ww = wx * wx + wy * wy + wz * wz;
  const a = uu - ud * ud;
  const b = uu * dw - uw * ud;
  const c = uu * ww - uw * uw - r * r * uu;
  const h = b * b - a * c;
  if (h >= 0 && a > 1e-9) {
    const t = (-b - Math.sqrt(h)) / a;
    const y = uw + t * ud;
    if (t >= 0 && y > 0 && y < uu) return t;
  }
  const t1 = raySphere(ox, oy, oz, dx, dy, dz, ax, ay, az, r);
  const t2 = raySphere(ox, oy, oz, dx, dy, dz, bx, by, bz, r);
  if (t1 < 0) return t2;
  return t2 < 0 ? t1 : Math.min(t1, t2);
}

/** Treffertest gegen Kopf, Rumpf und Beine. Liefert { t, part } oder null. */
export function hitActor(a, ox, oy, oz, dx, dy, dz, maxT) {
  const cx = a.x - ox, cy = a.y + 0.9 - oy, cz = a.z - oz;
  const along = cx * dx + cy * dy + cz * dz;
  if (along < -2 || along > maxT + 2) return null;
  const off2 = cx * cx + cy * cy + cz * cz - along * along;
  if (off2 > 4) return null;
  // Wer am Boden liegt, hat die Füße vorn und den Kopf hinten
  const way = a.downed ? 1 : -1;
  const fx = way * Math.sin(a.yaw), fz = way * Math.cos(a.yaw);
  let head, torso, legs;
  if (a.mode === 'vehicle') {
    head = [a.x, a.y + 1.05, a.z];
    torso = [a.x, a.y + 0.35, a.z, a.x, a.y + 0.8, a.z, 0.24];
    legs = null;
  } else if (a.stance === 2) {
    head = [a.x + fx * 0.55, a.y + 0.3, a.z + fz * 0.55];
    torso = [a.x + fx * 0.35, a.y + 0.22, a.z + fz * 0.35, a.x - fx * 0.2, a.y + 0.2, a.z - fz * 0.2, 0.22];
    legs = [a.x - fx * 0.3, a.y + 0.14, a.z - fz * 0.3, a.x - fx * 1.0, a.y + 0.12, a.z - fz * 1.0, 0.15];
  } else {
    const e = a.eyeH;
    const lean = a.stance === 1 ? 0.12 : 0.03;
    head = [a.x + fx * lean, a.y + e + 0.04, a.z + fz * lean];
    torso = [a.x + fx * lean * 0.7, a.y + e - 0.28, a.z + fz * lean * 0.7, a.x, a.y + e * 0.58, a.z, 0.24];
    legs = [a.x, a.y + e * 0.52, a.z, a.x, a.y + 0.14, a.z, 0.17];
  }
  let best = maxT, part = null;
  const th = raySphere(ox, oy, oz, dx, dy, dz, head[0], head[1], head[2], 0.155);
  if (th >= 0 && th < best) { best = th; part = 'head'; }
  const tt = rayCapsule(ox, oy, oz, dx, dy, dz, ...torso);
  if (tt >= 0 && tt < best) { best = tt; part = 'torso'; }
  if (legs) {
    const tl = rayCapsule(ox, oy, oz, dx, dy, dz, ...legs);
    if (tl >= 0 && tl < best) { best = tl; part = 'legs'; }
  }
  return part ? { t: best, part } : null;
}
