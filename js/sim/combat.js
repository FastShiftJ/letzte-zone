// Waffenhandhabung und Ballistik: Feuerfolge, Rückstoß, Streuung, Nachladen, Projektile,
// Durchschlag, Granaten, Rauch und Heilgegenstände.
import { ITEMS, PENETRATION_COST, PLAYER } from '../config.js';
import { clamp, DEG } from '../core/math.js';
import { hitActor } from './actor.js';
import { GUN_SLOTS, gunStats, SLOT } from './inventory.js';
import { makeHit } from './world/colliders.js';

const HIT = makeHit();
const LOS = makeHit();
const MAX_BULLETS = 320;

/** Wechselt die aktive Auswahl; erneutes Wählen von Wurf/Heilung blättert durch die Arten. */
export function selectSlot(match, a, slot) {
  const inv = a.inv;
  if (slot === SLOT.THROW || slot === SLOT.HEAL) {
    const type = slot === SLOT.THROW ? 'throw' : 'heal';
    const key = slot === SLOT.THROW ? 'throwKind' : 'healKind';
    const owned = inv.ownedOf(type);
    if (!owned.length) return;
    const i = owned.indexOf(inv[key]);
    if (inv.active === slot || i < 0) inv[key] = owned[(i + 1) % owned.length];
    if (slot === SLOT.HEAL && inv.active !== slot) chooseHeal(a);
  } else if (slot < GUN_SLOTS && !inv.weapons[slot]) return;
  if (inv.active === slot && slot !== SLOT.THROW && slot !== SLOT.HEAL) return;
  inv.active = slot;
  a.reloadT = 0;
  a.use = null;
  a.shotIndex = 0;
  a.throwT = 0;
  a.useSoon = false;
  a.switchT = slot < GUN_SLOTS ? gunStats(inv.weapons[slot]).switchTime : 0.3;
  match.events.emit('switch', { actor: a, slot });
}

export function startReload(match, a) {
  const gun = a.inv.activeGun();
  if (!gun || a.reloadT > 0 || a.switchT > 0) return false;
  const s = gunStats(gun);
  if (gun.mag >= s.mag || a.inv.count(s.ammo) === 0) return false;
  a.reloadT = a.reloadTotal = s.reload;
  a.use = null;
  match.events.emit('reload', { actor: a, kind: gun.kind, time: s.reload });
  match.noise(a.x, a.y, a.z, 14, a, 'reload');
  return true;
}

/** Warum ein Heilgegenstand gerade nichts bringt: 'hp', 'shield' oder 'boost'; null, wenn er wirkt. */
export function healBlock(a, kind) {
  const it = ITEMS[kind];
  if (it.hp && a.hp >= it.hpMax) return 'hp';
  if (it.shield && a.shield >= it.shieldMax) return 'shield';
  if (it.boost && a.boost > it.boost * 0.8) return 'boost';
  return null;
}

/** Hält die Heilauswahl auf etwas, das vorhanden ist und möglichst auch wirkt. */
function chooseHeal(a) {
  const { inv } = a;
  const owned = inv.ownedOf('heal');
  if (!owned.length || (owned.includes(inv.healKind) && !healBlock(a, inv.healKind))) return;
  const useful = owned.find((k) => !healBlock(a, k));
  if (useful) inv.healKind = useful;
  else if (!owned.includes(inv.healKind)) inv.healKind = owned[0];
}

/** Beginnt die Anwendung eines Heilgegenstands, wenn sie sinnvoll ist. */
export function startUse(match, a, kind) {
  const it = ITEMS[kind];
  if (!it || it.type !== 'heal' || a.use || a.inv.count(kind) === 0 || a.mode !== 'ground' && a.mode !== 'vehicle') return false;
  const why = healBlock(a, kind);
  if (why) {
    match.events.emit('useDenied', { actor: a, kind, why });
    return false;
  }
  a.reloadT = 0;
  a.use = { kind, t: 0, total: it.time };
  match.events.emit('useStart', { actor: a, kind });
  return true;
}

function stepUse(match, a, dt) {
  const u = a.use;
  u.t += dt;
  if (u.t < u.total) return;
  a.use = null;
  if (a.inv.take(u.kind, 1) === 0) return;
  match.heal(a, u.kind);
  if (u.kind === a.inv.healKind) chooseHeal(a);
  match.events.emit('useEnd', { actor: a, kind: u.kind });
}

/** Aktuelle Streuung in Grad (halber Öffnungswinkel). */
export function currentSpread(a, s) {
  const base = s.hip + (s.ads - s.hip) * a.ads;
  const v = Math.min(1.4, a.speedH() / PLAYER.speed.walk);
  const stance = a.stance === 2 ? 0.55 : a.stance === 1 ? 0.75 : 1;
  const air = a.grounded || a.mode === 'vehicle' ? 0 : 3.5;
  return base * stance + s.move * v * (1 - a.ads * 0.55) + a.bloom * (1 - a.ads * 0.35) + air;
}

export class Combat {
  constructor(match) {
    this.match = match;
    this.bullets = [];
    for (let i = 0; i < MAX_BULLETS; i++) this.bullets.push({ active: false });
    this.next = 0;
    this.serial = 0;
    this.grenades = [];
    this.smokes = [];
  }

  /** Waffenlogik eines Akteurs für einen Simulationsschritt. */
  stepActor(a, cmd, dt) {
    const { match } = this;
    const inv = a.inv;
    a.fireT = Math.max(0, a.fireT - dt);
    a.switchT = Math.max(0, a.switchT - dt);
    a.sinceShot += dt;
    if (a.sinceShot > 0.1) {
      const k = Math.exp(-7.5 * dt);
      a.recoilX *= k;
      a.recoilY *= k;
      a.bloom = Math.max(0, a.bloom - 6 * dt);
    }
    if (a.sinceShot > 0.32) a.shotIndex = 0;

    if (cmd.slot >= 0) selectSlot(match, a, cmd.slot);
    if (inv.active < GUN_SLOTS && !inv.weapons[inv.active]) inv.active = inv.firstGun();
    // Ist die gewählte Art verbraucht, rückt die nächste nach; ohne Vorrat kommt wieder die Waffe in die Hand
    if (inv.active === SLOT.THROW && !inv.count(inv.throwKind)) {
      const [next] = inv.ownedOf('throw');
      if (next) inv.throwKind = next; else inv.active = inv.firstGun();
    }
    if (inv.active === SLOT.HEAL && !a.use && !inv.count(inv.healKind)) {
      if (inv.ownedOf('heal').length) chooseHeal(a); else inv.active = inv.firstGun();
    }

    const gun = inv.activeGun();
    const s = gunStats(gun);
    const driver = a.mode === 'vehicle' && a.seat === 0;
    const pressed = cmd.fire && !a.fireHeld;
    a.fireHeld = cmd.fire;

    const wantAds = cmd.ads && gun && !a.reloadT && !a.use && !driver && a.switchT <= 0 && !a.sprinting;
    a.ads = clamp(a.ads + (wantAds ? dt : -dt * 1.3) / s.adsTime, 0, 1);

    if (a.use) {
      if (cmd.fire && inv.active !== SLOT.HEAL && pressed) {
        a.use = null;
        match.events.emit('useCancel', { actor: a });
      } else stepUse(match, a, dt);
      return;
    }

    if (a.reloadT > 0) {
      a.reloadT -= dt;
      if (a.reloadT <= 0 && gun) {
        const n = s.shellReload ? 1 : s.mag - gun.mag;
        gun.mag += inv.take(s.ammo, n);
        a.reloadT = 0;
        // Schrotflinte lädt Patrone für Patrone, bis sie voll ist oder geschossen wird
        if (s.shellReload && gun.mag < s.mag && !cmd.fire) startReload(match, a);
        else match.events.emit('reloadEnd', { actor: a });
      } else if (s.shellReload && pressed && gun.mag > 0) a.reloadT = 0;
      else return;
    }
    if (cmd.reload) startReload(match, a);
    // Wer direkt nach dem Wechsel drückt, soll nicht noch einmal drücken müssen
    if (pressed && inv.active === SLOT.HEAL) a.useSoon = true;
    if (a.switchT > 0 || driver) return;

    if (inv.active === SLOT.HEAL) {
      if (!a.useSoon) return;
      a.useSoon = false;
      // Wirkt das Gewählte nicht, liegt danach etwas Passendes bereit
      if (!startUse(match, a, inv.healKind)) chooseHeal(a);
      return;
    }
    if (inv.active === SLOT.THROW) {
      if (a.throwT > 0) {
        a.throwT -= dt;
        if (a.throwT <= 0) this.throwGrenade(a, inv.throwKind);
      } else if (pressed && a.fireT <= 0) {
        a.throwT = 0.22;
        a.fireT = 0.9;
        match.events.emit('throwStart', { actor: a });
      }
      return;
    }
    if (!gun) {
      if (pressed && a.fireT <= 0) this.melee(a, s);
      return;
    }
    if (cmd.fire && a.fireT <= 0 && (s.auto || pressed) && !a.sprinting) {
      if (gun.mag > 0) this.fire(a, gun, s);
      else if (pressed) {
        match.events.emit('dry', { actor: a });
        startReload(match, a);
      }
    }
  }

  /** Effektive Blickrichtung einschließlich Rückstoß. */
  aimDir(a, out) {
    const yaw = a.yaw - a.recoilX * DEG;
    const pitch = clamp(a.pitch + a.recoilY * DEG, -1.55, 1.55);
    const c = Math.cos(pitch);
    out.x = -Math.sin(yaw) * c;
    out.y = Math.sin(pitch);
    out.z = -Math.cos(yaw) * c;
    return out;
  }

  fire(a, gun, s) {
    const { match } = this;
    gun.mag--;
    a.fireT = 60 / s.rpm;
    a.stats.shots++;
    a.sinceShot = 0;
    a.emote = null;
    const d = this.aimDir(a, { x: 0, y: 0, z: 0 });
    const spread = currentSpread(a, s) * DEG;
    const oy = a.mode === 'vehicle' ? a.y + 1.05 : a.eyeY();
    this.pellets(a, gun.kind, s, a.x, oy, a.z, d, spread);
    const rec = s.recoil[Math.min(a.shotIndex, s.recoil.length - 1)];
    const ctrl = s.kick * (a.stance === 2 ? 0.6 : a.stance === 1 ? 0.8 : 1);
    a.recoilX += (rec[0] + (match.rng() - 0.5) * 0.12) * ctrl;
    a.recoilY += rec[1] * ctrl;
    a.bloom = Math.min(2.2, a.bloom + s.bloom);
    a.shotIndex++;
    match.events.emit('shot', { actor: a, kind: gun.kind, x: a.x, y: oy, z: a.z, dir: d });
    match.noise(a.x, oy, a.z, s.loudness, a, 'shot');
    if (gun.mag === 0 && a.isBot) startReload(match, a);
  }

  /** Alle Kugeln eines Schusses mit zufälliger Streuung um die Richtung d. */
  pellets(owner, kind, s, x, y, z, d, spread, ghost = false) {
    // Orthonormalbasis quer zur Schussrichtung
    const h = Math.hypot(d.x, d.z) || 1e-6;
    const rx = -d.z / h, rz = d.x / h;
    const ux = -rz * d.y, uy = h, uz = rx * d.y;
    for (let p = 0; p < s.pellets; p++) {
      const ang = this.match.rng() * Math.PI * 2;
      const r = Math.sqrt(this.match.rng()) * spread;
      const cx = Math.cos(ang) * r, cy = Math.sin(ang) * r;
      const vx = d.x + rx * cx + ux * cy, vy = d.y + uy * cy, vz = d.z + rz * cx + uz * cy;
      const l = Math.hypot(vx, vy, vz);
      this.spawnBullet(owner, kind, s, x, y, z, vx / l, vy / l, vz / l).ghost = ghost;
    }
  }

  spawnBullet(owner, kind, s, x, y, z, dx, dy, dz) {
    const b = this.bullets[this.next];
    this.next = (this.next + 1) % MAX_BULLETS;
    b.active = true;
    b.serial = ++this.serial;
    b.owner = owner;
    b.kind = kind;
    b.stats = s;
    b.x = b.px = b.sx = x;
    b.y = b.py = b.sy = y;
    b.z = b.pz = b.sz = z;
    b.vx = dx * s.velocity;
    b.vy = dy * s.velocity;
    b.vz = dz * s.velocity;
    b.dist = 0;
    b.pen = s.pen;
    b.power = 1;
    b.t = 0;
    b.whiz = null;
    b.ghost = false;                       // nur sichtbar: Treffer meldet der Rechner des Schützen
    return b;
  }

  step(dt) {
    for (const b of this.bullets) if (b.active) this._stepBullet(b, dt);
    this._stepGrenades(dt);
    for (let i = this.smokes.length - 1; i >= 0; i--) {
      const m = this.smokes[i];
      m.t += dt;
      m.r = Math.min(6.5, 1 + m.t * 2.6) * (m.t > m.life - 4 ? Math.max(0, (m.life - m.t) / 4) : 1);
      if (m.t > m.life) this.smokes.splice(i, 1);
    }
  }

  _stepBullet(b, dt) {
    const { match } = this;
    b.t += dt;
    b.px = b.x; b.py = b.y; b.pz = b.z;
    b.vy -= 9.81 * dt;
    const speed = Math.hypot(b.vx, b.vy, b.vz);
    const dx = b.vx / speed, dy = b.vy / speed, dz = b.vz / speed;
    let remain = speed * dt;
    for (let seg = 0; seg < 5 && remain > 0.001; seg++) {
      match.world.grid.raycast(b.x, b.y, b.z, dx, dy, dz, remain, HIT);
      let bestT = HIT.t, victim = null, part = null, vehicle = null;
      for (const a of match.actors) {
        if (!a.alive || a.mode === 'bus' || a === b.owner) continue;
        const h = hitActor(a, b.x, b.y, b.z, dx, dy, dz, bestT);
        if (h) { bestT = h.t; victim = a; part = h.part; }
      }
      const vh = match.vehicles.raycast(b.x, b.y, b.z, dx, dy, dz, bestT, b.owner.vehicle);
      if (vh) { bestT = vh.t; victim = null; vehicle = vh.vehicle; }

      this._whiz(b, dx, dy, dz, bestT);
      const x = b.x + dx * bestT, y = b.y + dy * bestT, z = b.z + dz * bestT;
      b.dist += bestT;
      if (victim && b.ghost) {
        b.active = false;
        b.x = x; b.y = y; b.z = z;
        return;
      }
      if (victim) {
        const s = b.stats;
        const mult = part === 'head' ? s.head : part === 'legs' ? 0.8 : 1;
        const dmg = s.damage * mult * this._falloff(s, b.dist) * b.power;
        match.damage(victim, dmg, { kind: b.kind, source: b.owner, part, dist: b.dist, x, y, z, dx, dy, dz });
        b.active = false;
        b.x = x; b.y = y; b.z = z;
        return;
      }
      if (vehicle) {
        if (!b.ghost) match.vehicles.damage(vehicle, b.stats.damage * b.power * 0.9, b.owner);
        match.events.emit('impact', { x, y, z, nx: vh.nx, ny: vh.ny, nz: vh.nz, surface: 'metall', kind: b.kind, dynamic: true });
        b.active = false;
        b.x = x; b.y = y; b.z = z;
        return;
      }
      if (HIT.t >= remain) {
        b.x += dx * remain; b.y += dy * remain; b.z += dz * remain;
        break;
      }
      // Weltgeometrie getroffen
      const c = HIT.collider;
      const surface = match.world.surfaceAt(x, y, z, c);
      if (c && c.glass !== undefined) {
        if (!b.ghost) match.breakGlass(c.glass, dx, dz);
        b.x = x + dx * 0.05; b.y = y + dy * 0.05; b.z = z + dz * 0.05;
        remain -= HIT.t + 0.05;
        continue;
      }
      match.events.emit('impact', { x, y, z, nx: HIT.nx, ny: HIT.ny, nz: HIT.nz, surface, kind: b.kind });
      const thick = c ? HIT.exit - HIT.t : Infinity;
      const cost = thick * (PENETRATION_COST[c ? c.mat : surface] ?? 99);
      if (!c || cost >= b.pen) {
        b.active = false;
        b.x = x; b.y = y; b.z = z;
        return;
      }
      // Durchschlag: Energieverlust proportional zur Materialstärke
      b.power *= clamp(1 - (cost / b.stats.pen) * 0.7, 0.2, 1);
      b.pen -= cost;
      const skip = HIT.exit + 0.02;
      b.x += dx * skip; b.y += dy * skip; b.z += dz * skip;
      b.dist += thick;
      remain -= skip;
      match.events.emit('impact', { x: b.x, y: b.y, z: b.z, nx: dx, ny: dy, nz: dz, surface, kind: b.kind, exit: true });
    }
    if (b.t > 2.2 || b.y < -20 || Math.abs(b.x) > 700 || Math.abs(b.z) > 700) b.active = false;
  }

  /** Vorbeizischende Kugeln für menschliche Spieler hörbar machen. */
  _whiz(b, dx, dy, dz, len) {
    for (const a of this.match.humans) {
      if (!a.alive || a === b.owner || b.whiz === a || b.dist + len < 8) continue;
      const ex = a.x - b.x, ey = a.eyeY() - b.y, ez = a.z - b.z;
      const t = clamp(ex * dx + ey * dy + ez * dz, 0, len);
      const d = Math.hypot(ex - dx * t, ey - dy * t, ez - dz * t);
      if (d < 3.2 && t < len) {
        b.whiz = a;
        this.match.events.emit('whiz', { actor: a, x: b.x + dx * t, y: b.y + dy * t, z: b.z + dz * t });
      }
    }
  }

  _falloff(s, dist) {
    const [a, b, min] = s.falloff;
    return dist <= a ? 1 : dist >= b ? min : 1 - (1 - min) * ((dist - a) / (b - a));
  }

  melee(a, s) {
    const { match } = this;
    a.fireT = 60 / s.rpm;
    a.sinceShot = 0;
    a.shotIndex++;
    const d = this.aimDir(a, { x: 0, y: 0, z: 0 });
    match.events.emit('punch', { actor: a });
    const oy = a.eyeY();
    match.world.grid.raycast(a.x, oy, a.z, d.x, d.y, d.z, s.range, HIT);
    let best = HIT.t, victim = null, part = null;
    for (const o of match.actors) {
      if (!o.alive || o === a || o.mode !== 'ground') continue;
      const h = hitActor(o, a.x, oy, a.z, d.x, d.y, d.z, best);
      if (h) { best = h.t; victim = o; part = h.part; }
    }
    if (victim) {
      match.damage(victim, s.damage * (part === 'head' ? s.head : 1), {
        kind: 'fists', source: a, part, dist: best, x: a.x + d.x * best, y: oy + d.y * best, z: a.z + d.z * best, dx: d.x, dy: d.y, dz: d.z,
      });
    } else if (HIT.collider && HIT.collider.glass !== undefined) match.breakGlass(HIT.collider.glass, d.x, d.z);
    else if (HIT.t < s.range) {
      match.events.emit('impact', { x: a.x + d.x * HIT.t, y: oy + d.y * HIT.t, z: a.z + d.z * HIT.t, nx: HIT.nx, ny: HIT.ny, nz: HIT.nz, surface: match.world.surfaceAt(a.x, a.y, a.z, HIT.collider), kind: 'fists' });
    }
  }

  throwGrenade(a, kind) {
    if (a.inv.take(kind, 1) === 0) return;
    const d = this.aimDir(a, { x: 0, y: 0, z: 0 });
    const v = 19;
    this.grenades.push({
      id: ++this.serial, kind, owner: a, fuse: kind === 'frag' ? 3.1 : 1.7, t: 0,
      x: a.x + d.x * 0.5, y: a.eyeY() + d.y * 0.5 + 0.05, z: a.z + d.z * 0.5,
      px: a.x, py: a.eyeY(), pz: a.z,
      vx: d.x * v + a.vx * 0.6, vy: d.y * v + 3.4, vz: d.z * v + a.vz * 0.6,
    });
    a.throwT = 0;
    this.match.events.emit('throw', { actor: a, kind, grenade: this.grenades[this.grenades.length - 1] });
  }

  _stepGrenades(dt) {
    const { match } = this;
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const g = this.grenades[i];
      g.t += dt;
      g.px = g.x; g.py = g.y; g.pz = g.z;
      g.vy -= 14 * dt;
      const speed = Math.hypot(g.vx, g.vy, g.vz);
      if (speed > 0.05) {
        const dx = g.vx / speed, dy = g.vy / speed, dz = g.vz / speed;
        const len = speed * dt;
        match.world.grid.raycast(g.x, g.y, g.z, dx, dy, dz, len + 0.08, HIT);
        if (HIT.t < len + 0.08) {
          if (HIT.collider && HIT.collider.glass !== undefined) {
            if (!g.ghost) match.breakGlass(HIT.collider.glass, dx, dz);
            g.x += dx * len; g.y += dy * len; g.z += dz * len;
          } else {
            // Abprall mit Dämpfung
            const k = Math.max(0, HIT.t - 0.08);
            g.x += dx * k; g.y += dy * k; g.z += dz * k;
            const vn = g.vx * HIT.nx + g.vy * HIT.ny + g.vz * HIT.nz;
            g.vx = (g.vx - 1.45 * vn * HIT.nx) * 0.72;
            g.vy = (g.vy - 1.45 * vn * HIT.ny) * 0.72;
            g.vz = (g.vz - 1.45 * vn * HIT.nz) * 0.72;
            if (Math.abs(vn) > 1.5) match.events.emit('bounce', { x: g.x, y: g.y, z: g.z });
          }
        } else {
          g.x += dx * len; g.y += dy * len; g.z += dz * len;
        }
      }
      if (g.t >= g.fuse) {
        this.grenades.splice(i, 1);
        if (g.ghost) continue;
        if (g.kind === 'frag') this.explode(g.x, g.y + 0.1, g.z, 8.5, 125, g.owner, 'frag');
        else {
          this.addSmoke(g.x, g.y, g.z);
          match.events.emit('smoke', { x: g.x, y: g.y, z: g.z, life: 17 });
        }
      }
    }
  }

  addSmoke(x, y, z, t = 0) {
    this.smokes.push({ x, y: y + 1.2, z, t, r: 1, life: 17 });
  }

  explode(x, y, z, radius, damage, owner, kind) {
    const { match } = this;
    match.events.emit('explosion', { x, y, z, radius, kind });
    match.noise(x, y, z, 260, owner, 'explosion');
    for (const a of match.actors) {
      if (!a.alive || a.mode === 'bus') continue;
      const cy = a.y + 0.9;
      const d = Math.hypot(a.x - x, cy - y, a.z - z);
      if (d > radius) continue;
      if (d > 0.8) {
        const k = 1 / d;
        match.world.grid.raycast(x, y, z, (a.x - x) * k, (cy - y) * k, (a.z - z) * k, d - 0.3, LOS, (c) => c.mat === 'glas', true);
        if (LOS.collider || LOS.terrain) continue;
      }
      const f = 1 - (d / radius) ** 1.4;
      match.damage(a, damage * f, { kind, source: owner, part: 'torso', dist: d, x: a.x, y: cy, z: a.z, dx: (a.x - x) / (d || 1), dy: 0.3, dz: (a.z - z) / (d || 1) });
    }
    match.vehicles.blast(x, y, z, radius, damage * 3, owner);
    for (const g of match.world.glass) {
      if (!g.broken && Math.hypot(g.x0 - x, g.y0 - y, g.z0 - z) < radius) match.breakGlass(g.id, g.x0 - x, g.z0 - z);
    }
  }

  /** Verdeckt Rauch die Sichtlinie? */
  smokeBlocks(ax, ay, az, bx, by, bz) {
    for (const m of this.smokes) {
      if (m.r < 1.2) continue;
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      const l2 = dx * dx + dy * dy + dz * dz || 1;
      const t = clamp(((m.x - ax) * dx + (m.y - ay) * dy + (m.z - az) * dz) / l2, 0, 1);
      if (Math.hypot(ax + dx * t - m.x, ay + dy * t - m.y, az + dz * t - m.z) < m.r * 0.85) return true;
    }
    return false;
  }
}
