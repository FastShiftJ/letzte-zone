// Bot-Gehirn: Wahrnehmung (Sicht, Gehör), Zustandsmaschine und Steuerung.
// Ein Bot erzeugt ausschließlich Eingabebefehle – er spielt nach denselben Regeln wie ein Mensch.
import { AIR, DIFFICULTY, ITEMS, WEAPONS } from '../../config.js';
import { angleDelta, clamp, DEG, dist2, dist3, wrapAngle } from '../../core/math.js';
import { gunStats, isAmmo, isGun, itemInfo, itemRarity, SLOT } from '../inventory.js';

export const STATE = {
  DROP: 'Absprung', PATROL: 'Patrouille', LOOT: 'Plündern', SEARCH: 'Suchen', ATTACK: 'Angriff',
  FLEE: 'Flucht', HEAL: 'Heilen', ZONE: 'Zone', FOLLOW: 'Folgen', DRIVE: 'Fahren',
};

const SIGHT = 118;
const FOV = 64 * DEG;
const gunValue = (g) => ({ pistol: 2, smg: 5, ar: 7, ak: 6.6, shotgun: 4.6, dmr: 6.2, sniper: 5.6 })[g.kind] + g.rarity * 1.1;

export class Bot {
  constructor(match, actor, difficulty) {
    this.match = match;
    this.a = actor;
    this.d = DIFFICULTY[difficulty];
    this.rng = match.rng;
    this.skill = this.d.aimError * match.rng.range(0.75, 1.3);
    this.state = STATE.DROP;
    this.stateT = 0;
    this.senseT = match.rng() * 0.2;
    this.thinkT = match.rng() * 0.4;
    this.aware = new Map();
    this.truce = 65 + match.rng() * 210;     // Schonfrist gegenüber anderen Bots in Sekunden
    this.target = null;            // { actor, x, y, z, seen, visible, since }
    this.sound = null;
    this.path = null;
    this.pathI = 0;
    this.route = [];
    this.goal = null;
    this.repathT = 0;
    this.stuckT = 0;
    this.stuckN = 0;
    this.lastX = 0;
    this.lastZ = 0;
    this.blocked = new Map();
    this.lootGoal = null;
    this.errX = 0;
    this.errY = 0;
    this.errT = 0;
    this.burst = 0;
    this.pause = 0;
    this.strafe = 1;
    this.strafeT = 0;
    this.lookYaw = 0;
    this.lookT = 0;
    this.holdT = 0;
    this.crouch = 0;
    this.sideT = 0;
    this.drop = this._chooseDrop();
  }

  // ---------------------------------------------------------------- Absprung

  _chooseDrop() {
    const { match, rng } = this;
    const lead = match.leaderOf(this.a);
    if (lead && lead !== this.a && lead.brain) {
      const p = lead.brain.drop;
      return { x: p.x + rng.range(-14, 14), z: p.z + rng.range(-14, 14), t: p.t + rng.range(0.2, 0.9) };
    }
    const { bus, world } = match;
    let best = null, score = -Infinity;
    for (let i = 0; i < 16; i++) {
      const b = rng.pick(world.layout.buildings);
      const t = bus.closestTime(b.x, b.z);
      const px = bus.sx + bus.dx * t * AIR.busSpeed, pz = bus.sz + bus.dz * t * AIR.busSpeed;
      const reach = dist2(px, pz, b.x, b.z);
      const s = rng.range(0, 120) - Math.max(0, reach - 210) * 2 - match.dropHeat(b.x, b.z) * 60;
      if (s > score) { score = s; best = { b, t }; }
    }
    match.dropPoints.push({ x: best.b.x, z: best.b.z });
    const id = world.nav.nearest(best.b.x + rng.range(-9, 9), best.b.z + rng.range(-9, 9), 12);
    const x = id >= 0 ? (id % 1024) + 0.5 - 512 : best.b.x, z = id >= 0 ? Math.floor(id / 1024) + 0.5 - 512 : best.b.z;
    return { x, z, t: Math.max(AIR.unlockDelay + rng.range(0.2, 2), best.t - 2 + rng.range(-1, 1)) };
  }

  _air(cmd) {
    const { a, match } = this;
    if (a.mode === 'bus') {
      const lead = match.leaderOf(a);
      if (lead && !lead.isBot) {
        // Teammitglieder springen gemeinsam mit dem menschlichen Spieler ab.
        if (lead.mode !== 'bus') { this.leadJumpT = (this.leadJumpT || 0) + 1 / 60; }
        cmd.jump = (this.leadJumpT || 0) > 0.35 + a.id * 0.12 || match.bus.mustJump;
      } else cmd.jump = match.bus.canJump && match.bus.t >= this.drop.t || match.bus.mustJump;
      return;
    }
    const lead = match.leaderOf(a);
    let tx = this.drop.x, tz = this.drop.z;
    if (lead && !lead.isBot && lead.alive) {
      tx = lead.x + ((a.id % 3) - 1) * 6;
      tz = lead.z + 5;
    }
    const d = dist2(a.x, a.z, tx, tz);
    const want = Math.atan2(-(tx - a.x), -(tz - a.z));
    cmd.yaw = wrapAngle(a.yaw + clamp(angleDelta(a.yaw, want), -0.06, 0.06));
    cmd.fwd = d > 3 ? 1 : 0;
    const agl = a.y - match.world.field.height(a.x, a.z);
    const need = d / (a.mode === 'fall' ? 0.6 : 2);
    // Steil sinken, solange Reserve da ist; kurz vor dem Boden abfangen
    cmd.pitch = a.mode === 'fall' ? (need < agl * 0.6 ? -1.2 : -0.2) : (need < agl * 0.4 && a.y - match.world.groundY(a.x, a.z) > 22 ? -1.1 : -0.1);
  }

  // ---------------------------------------------------------------- Wahrnehmung

  /** Geräusch in Hörweite: merkt sich eine ungefähre Position. */
  hear(x, y, z, kind, dist, source) {
    if (this.target && this.target.visible) return;
    if (source?.isBot && this.match.time < 240 && this.rng.chance(0.75)) return;
    const blur = 2 + dist * (kind === 'shot' ? 0.09 : 0.16);
    const prio = kind === 'shot' ? 2 : kind === 'explosion' ? 1.5 : 1;
    if (this.sound && this.sound.prio > prio && this.match.time - this.sound.t < 3) return;
    this.sound = { x: x + this.rng.range(-blur, blur), y, z: z + this.rng.range(-blur, blur), t: this.match.time, prio, dist, kind, source };
  }

  hurt(source, x, z) {
    if (!source || source.team === this.a.team) return;
    this.aware.set(source.id, 0.75);
    if (this.target && this.target.visible) return;
    this.target = { actor: source, x: source.x, y: source.y, z: source.z, seen: this.match.time, visible: false, since: 0 };
    this.lookYaw = Math.atan2(-(x - this.a.x), -(z - this.a.z));
    this.lookT = 1.2;
  }

  _sense(dt) {
    const { a, match } = this;
    const eye = a.eyeY();
    let best = null, bestScore = Infinity;
    for (const o of match.actors) {
      if (!o.alive || o.team === a.team || o.mode === 'bus') continue;
      const d = dist3(a, o);
      let range = SIGHT * this.d.sight * (o.stance === 2 ? 0.45 : o.stance === 1 ? 0.75 : 1) * (match.nightFactor < 0.35 ? 0.7 : 1);
      if (o.sinceShot < 1.2) range += 90;
      const w = a.inv.activeGun();
      if (w && WEAPONS[w.kind].scope) range += 90;
      if (d > range) { this.aware.delete(o.id); continue; }
      const dir = Math.atan2(-(o.x - a.x), -(o.z - a.z));
      const off = Math.abs(angleDelta(a.yaw, dir));
      const known = this.target && this.target.actor === o;
      if (off > FOV && d > 4 && !known) continue;
      const oh = o.eyeY();
      let vis = match.world.grid.lineOfSight(a.x, eye, a.z, o.x, oh, o.z)
        || match.world.grid.lineOfSight(a.x, eye, a.z, o.x, o.y + o.height * 0.45, o.z);
      if (vis && match.combat.smokeBlocks(a.x, eye, a.z, o.x, oh - 0.3, o.z)) vis = false;
      const cur = this.aware.get(o.id) || 0;
      if (!vis) {
        this.aware.set(o.id, Math.max(0, cur - dt * 0.35));
        continue;
      }
      const speed = 1 / (this.d.react * (0.35 + d / 80) * (off > 0.6 ? 1.6 : 1) * (o.mode === 'fall' || o.mode === 'chute' ? 2.5 : 1));
      const lvl = Math.min(1.2, cur + dt * speed);
      this.aware.set(o.id, lvl);
      if (lvl < 1) continue;
      const score = d * (known ? 0.7 : 1) * (a.lastHurtBy === o && match.time - a.lastHurtT < 4 ? 0.5 : 1) * (o.isBot ? 1 : 1.05);
      // In der Anfangsphase zählt Ausrüstung mehr als ein ferner Gegner
      if (d > 45 && match.time < 75 && a.lastHurtBy !== o) continue;
      // Bots lassen einander zunächst in Ruhe, jeder unterschiedlich lange; Menschen gegenüber gilt das nicht
      if (o.isBot && d > (match.time < this.truce ? 0 : 8 + (match.time - this.truce) * 0.3) && !(a.lastHurtBy === o && match.time - a.lastHurtT < 8)) continue;
      if (score < bestScore) { bestScore = score; best = o; }
    }
    if (best) {
      if (!this.target || this.target.actor !== best || !this.target.visible) {
        this.errX = this.rng.range(-1, 1);
        this.errY = this.rng.range(-0.5, 0.9);
        this.focus = 0;
      }
      const since = this.target && this.target.actor === best ? this.target.since : match.time;
      this.target = { actor: best, x: best.x, y: best.y, z: best.z, seen: match.time, visible: true, since };
    } else if (this.target) {
      this.target.visible = false;
      if (!this.target.actor.alive || match.time - this.target.seen > 14) this.target = null;
    }
    if (this.sound && match.time - this.sound.t > 9) this.sound = null;
  }

  // ---------------------------------------------------------------- Entscheidungen

  _set(state) {
    if (this.state === state) return;
    this.state = state;
    this.stateT = 0;
    this.holdT = 0;
    this.goal = null;
    this.path = null;
    this.route = [];
  }

  _bestHeal() {
    const { a } = this;
    const inv = a.inv;
    if (a.hp < 45 && inv.count('medkit')) return 'medkit';
    if (a.hp < 70 && inv.count('bandage')) return 'bandage';
    if (a.shield < 50 && inv.count('shieldS')) return 'shieldS';
    if (a.shield < 70 && inv.count('shieldL')) return 'shieldL';
    if (a.hp < 80 && inv.count('medkit')) return 'medkit';
    if (a.hp < 90 && a.boost <= 0 && inv.count('energy')) return 'energy';
    return null;
  }

  _usableGuns() {
    const { inv } = this.a;
    return [0, 1].filter((i) => inv.weapons[i] && (inv.weapons[i].mag > 0 || inv.count(WEAPONS[inv.weapons[i].kind].ammo) > 0));
  }

  _decide() {
    const { a, match, rng } = this;
    const { zone } = match;
    const guns = this._usableGuns();
    const t = this.target;
    const now = match.time;

    if (a.mode === 'vehicle') { this._set(STATE.DRIVE); return; }

    // Gefährdung durch die Zone: rechtzeitig loslaufen
    const dNext = dist2(a.x, a.z, zone.next.x, zone.next.z) - zone.next.r * 0.85;
    const travel = dNext / 5.2;
    const margin = zone.shrinking ? 0 : zone.remaining;
    const outside = zone.outside(a.x, a.z);
    const mustMove = outside || (zone.active && dNext > 0 && travel > margin - 14);

    if (t && t.visible) {
      const d = dist3(a, t.actor);
      const weak = a.hp < 32 && a.shield < 10;
      if (weak && d > 12 && this._bestHeal() && this.state !== STATE.FLEE && rng.chance(0.55)) this._set(STATE.FLEE);
      else if (!guns.length && d > 7) {
        // Unbewaffnet: lieber zur nächsten Waffe als blind davonlaufen
        const l = this._findLoot(30, null);
        this._set(l && dist2(l.x, l.z, t.actor.x, t.actor.z) > 5 ? STATE.LOOT : STATE.FLEE);
      }
      else if (this.state !== STATE.FLEE || this.stateT > 4) this._set(outside && zone.dps > 3 ? STATE.ZONE : STATE.ATTACK);
      return;
    }
    if (this.state === STATE.FLEE && this.stateT < 5 && t) return;
    if (a.use) return;
    if (mustMove && !(a.hp < 40 && !outside && this._bestHeal())) { this._set(STATE.ZONE); return; }

    const calm = !t || now - t.seen > 2.2;
    if (calm && a.hp + a.shield < 150 && this._bestHeal() && now - a.lastHurtT > 2) { this._set(STATE.HEAL); return; }
    if (t && guns.length) { this._set(STATE.SEARCH); return; }

    const lead = match.leaderOf(a);
    const follows = lead && lead !== a && lead.alive;
    if (this.sound && guns.length && this.sound.dist < (follows ? 40 : 80)) {
      const s = this.sound;
      if (!s.judged) {
        s.judged = true;
        s.go = s.dist < 28 || rng.chance(s.kind === 'shot' ? 0.24 : 0.15);
      }
      if (s.go) { this._set(STATE.SEARCH); return; }
    }
    if (follows) {
      const d = dist2(a.x, a.z, lead.x, lead.z);
      const ping = match.teamPing(a.team);
      if (d > 24 || lead.mode === 'vehicle' || (ping && now - ping.t < 25)) { this._set(STATE.FOLLOW); return; }
    }
    if (this._findLoot(guns.length ? 38 : 75, follows ? lead : null)) { this._set(STATE.LOOT); return; }
    this._set(follows ? STATE.FOLLOW : STATE.PATROL);
  }

  /** Bewertet einen Bodenfund nach aktuellem Bedarf (0 = uninteressant). */
  _worth(item) {
    const { inv } = this.a;
    const info = itemInfo(item.kind);
    if (isGun(item)) {
      const own = inv.weapons.filter(Boolean);
      if (own.length < 2) return 14 + gunValue(item);
      if (own.some((g) => g.kind === item.kind && g.rarity >= item.rarity)) return 0;
      return Math.max(0, gunValue(item) - Math.min(...own.map(gunValue)) - 0.8) * 2.5;
    }
    if (isAmmo(item.kind)) {
      if (!inv.hasRoom(item)) return 0;
      const need = inv.weapons.some((g) => g && WEAPONS[g.kind].ammo === item.kind);
      const have = inv.count(item.kind);
      return need ? (have < info.stack ? 9 : have < info.stack * 2 ? 3 : 0) : 0;
    }
    if (info.type === 'vest' || info.type === 'helmet' || info.type === 'backpack') {
      const cur = inv[info.type];
      return !cur || ITEMS[cur.kind].level < info.level ? 7 + info.level * 2 : 0;
    }
    if (!inv.hasRoom(item)) return 0;
    if (info.type === 'heal') return inv.count(item.kind) < info.stack ? 5 + itemRarity(item) : 0;
    return inv.count(item.kind) < 2 ? 3 : 0;
  }

  _findLoot(radius, anchor) {
    const { a, match } = this;
    const nav = match.world.nav;
    let best = null, score = 0;
    const consider = (kind, e, worth) => {
      const d = dist2(a.x, a.z, e.x, e.z);
      if (d > radius || (this.blocked.get(kind + e.id) || 0) > match.time) return;
      if (Math.abs(e.y - nav.groundLevel(e.x, e.z)) > 0.7) return;
      if (match.zone.outside(e.x, e.z) || (anchor && dist2(anchor.x, anchor.z, e.x, e.z) > 28)) return;
      const s = worth / (7 + d);
      if (s > score) { score = s; best = { kind, id: e.id, x: e.x, y: e.y, z: e.z }; }
    };
    for (const e of match.loot.items.values()) {
      if (Math.abs(e.x - a.x) > radius || Math.abs(e.z - a.z) > radius) continue;
      const w = this._worth(e.item);
      if (w > 0) consider('loot', e, w);
    }
    for (const c of match.loot.chests) if (!c.open) consider('chest', c, 16);
    if (this.lootGoal && best && this.lootGoal.id !== best.id) this.goal = null;
    this.lootGoal = best;
    return best;
  }

  // ---------------------------------------------------------------- Fortbewegung

  _goTo(x, z, tolerance = 1.2) {
    if (this.goal && dist2(this.goal.x, this.goal.z, x, z) < 2.5) {
      this.goal.tolerance = tolerance;
      return;
    }
    this.goal = { x, z, tolerance };
    this.path = null;
    this.route = [];
    this.repathT = 0;
  }

  _plan() {
    const { a, match } = this;
    if (match.pathBudget <= 0) return;
    const nav = match.world.nav;
    const g = this.goal;
    const d = dist2(a.x, a.z, g.x, g.z);
    if (d > 70 && !this.route.length) {
      this.route = nav.global(a.x, a.z, g.x, g.z);
      this.route.push({ x: g.x, z: g.z });
    }
    while (this.route.length > 1 && dist2(a.x, a.z, this.route[0].x, this.route[0].z) < 24) this.route.shift();
    // Teilziel höchstens etwa drei Grobzellen voraus
    let sub = this.route[0] || g;
    for (const p of this.route) if (dist2(a.x, a.z, p.x, p.z) < 46) sub = p; else break;
    match.pathBudget--;
    this.path = nav.local(a.x, a.z, sub.x, sub.z);
    this.pathI = 0;
    this.repathT = this.path ? 4 + this.rng() * 2 : 1.2;
    if (!this.path) {
      this.stuckN++;
      if (this.stuckN > 3) this._giveUp();
    }
  }

  _giveUp() {
    if (this.lootGoal && this.state === STATE.LOOT) this.blocked.set(this.lootGoal.kind + this.lootGoal.id, this.match.time + 45);
    this.lootGoal = null;
    this.goal = null;
    this.path = null;
    this.route = [];
    this.stuckN = 0;
    this.holdT = 0;
  }

  /** Folgt dem Pfad; liefert die Laufrichtung in Weltkoordinaten oder null am Ziel. */
  _steer(dt, cmd) {
    const { a, match } = this;
    const g = this.goal;
    if (!g) return null;
    if (dist2(a.x, a.z, g.x, g.z) < g.tolerance) return null;
    this.repathT -= dt;
    if (!this.path || this.repathT <= 0) this._plan();
    let tx = g.x, tz = g.z;
    if (this.path) {
      while (this.pathI < this.path.length && dist2(a.x, a.z, this.path[this.pathI].x, this.path[this.pathI].z) < 0.45) this.pathI++;
      if (this.pathI < this.path.length) {
        tx = this.path[this.pathI].x;
        tz = this.path[this.pathI].z;
      } else if (dist2(a.x, a.z, g.x, g.z) > 3) this.repathT = 0;
    }
    // Festhänger erkennen und lösen
    this.stuckT += dt;
    if (this.stuckT > 0.9) {
      const moved = dist2(a.x, a.z, this.lastX, this.lastZ);
      this.lastX = a.x;
      this.lastZ = a.z;
      this.stuckT = 0;
      if (moved < 0.5) {
        this.stuckN++;
        cmd.jump = true;
        this.repathT = 0;
        this.sideT = 0.45;
        this.sideDir = this.rng.chance(0.5) ? 1 : -1;
        if (this.stuckN > 5) this._giveUp();
      } else if (moved > 2) this.stuckN = 0;
    }
    let dx = tx - a.x, dz = tz - a.z;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    if (this.sideT > 0) {
      this.sideT -= dt;
      const s = this.sideDir;
      [dx, dz] = [dx * 0.4 - dz * s, dz * 0.4 + dx * s];
    }
    return { x: dx, z: dz };
  }

  _apply(cmd, dir, sprint) {
    const { a } = this;
    if (!dir) { cmd.fwd = 0; cmd.right = 0; return; }
    const s = Math.sin(a.yaw), c = Math.cos(a.yaw);
    cmd.fwd = -dir.x * s - dir.z * c;
    cmd.right = dir.x * c - dir.z * s;
    cmd.sprint = sprint && cmd.fwd > 0.6;
  }

  _turn(cmd, yaw, pitch, rate, dt) {
    const { a } = this;
    const dy = angleDelta(a.yaw, yaw), dp = pitch - a.pitch;
    const k = 1 - Math.exp(-rate * 1.8 * dt);
    const max = rate * 1.15 * dt;
    cmd.yaw = wrapAngle(a.yaw + clamp(dy * k, -max, max));
    cmd.pitch = clamp(a.pitch + clamp(dp * k, -max, max), -1.5, 1.5);
    return Math.hypot(dy, dp);
  }

  // ---------------------------------------------------------------- Kampf

  _selectGun(cmd, dist) {
    const { a } = this;
    const guns = this._usableGuns();
    if (!guns.length) {
      if (a.inv.active !== SLOT.FISTS) cmd.slot = SLOT.FISTS;
      return null;
    }
    const fit = (i) => {
      const w = WEAPONS[a.inv.weapons[i].kind];
      const r = w.range;
      let s = dist > r ? r / dist : 0.75 + 0.25 * Math.min(1, dist / (r * 0.3));
      if (w.scope && dist < 18) s *= 0.55;
      if (a.inv.weapons[i].mag === 0) s *= 0.4;
      if (i === a.inv.active) s *= 1.18;
      return s;
    };
    guns.sort((p, q) => fit(q) - fit(p));
    if (a.inv.active !== guns[0] && a.switchT <= 0) cmd.slot = guns[0];
    return a.inv.weapons[guns[0]];
  }

  _aimAndFire(cmd, dt, allowFire) {
    const { a, match, rng } = this;
    const t = this.target.actor;
    const dist = dist3(a, t);
    const gun = this._selectGun(cmd, dist);
    const s = gunStats(gun);
    this.focus = Math.min(1, (this.focus || 0) + dt * 0.55);

    // Vorhalt und Geschossabfall
    const time = gun ? dist / s.velocity : 0;
    const part = this.d.aimError < 0.7 && dist < 40 ? 0.2 : 0.42;
    const ax = t.x + t.vx * time, az = t.z + t.vz * time;
    const ay = t.eyeY() - part + 4.9 * time * time + (t.mode === 'ground' ? 0 : t.vy * time);
    const dx = ax - a.x, dy = ay - a.eyeY(), dz = az - a.z;
    const flat = Math.hypot(dx, dz);

    // Zielfehler: groß beim ersten Anvisieren, kleiner mit der Zeit
    this.errT -= dt;
    if (this.errT <= 0) {
      this.errT = rng.range(0.25, 0.7);
      this.errGX = rng.gauss();
      this.errGY = rng.gauss() * 0.6;
    }
    this.errX += (this.errGX - this.errX) * Math.min(1, 3.2 * dt);
    this.errY += (this.errGY - this.errY) * Math.min(1, 3.2 * dt);
    const move = Math.min(1.5, t.speedH() / 5) * 0.8 + Math.min(1, a.speedH() / 5) * 0.4;
    const amp = this.skill * (2.1 - this.focus * 1.35 + move) * DEG * (0.75 + 9 / (dist + 9));
    const yaw = Math.atan2(-dx, -dz) + this.errX * amp;
    const pitch = Math.atan2(dy, flat) + this.errY * amp - a.recoilY * DEG * 0.75;
    const off = this._turn(cmd, yaw, pitch, this.d.turn * (dist < 8 ? 1.4 : 1), dt);
    cmd.ads = !!gun && dist > 9;
    if (!allowFire) return;

    if (!gun) {
      cmd.fire = dist < 2 && off < 0.4 && !a.fireHeld;
      return;
    }
    if (dist > s.range * 1.7 && !s.scope) return;
    this.pause -= dt;
    const tol = Math.atan2(0.55, dist) + amp * 0.9 + (s.pellets > 1 ? 0.03 : 0);
    if (off > tol || this.pause > 0 || a.reloadT > 0) { return; }
    if (s.scope && a.ads < 0.9 && dist > 15) return;
    if (this._friendInLine(dist)) return;
    if (s.auto) {
      cmd.fire = true;
      this.burst += dt;
      const max = dist < 12 ? 1.6 : dist < 35 ? 0.55 : 0.28;
      if (this.burst > max * rng.range(0.7, 1.3)) {
        this.burst = 0;
        this.pause = dist < 12 ? 0.12 : rng.range(0.25, 0.6);
      }
    } else {
      cmd.fire = !a.fireHeld;
      if (cmd.fire) this.pause = Math.max(60 / s.rpm, 0.12) + rng.range(0.02, 0.22) * (dist > 20 ? 1.6 : 0.8);
    }
  }

  _friendInLine(dist) {
    const { a, match } = this;
    const fx = -Math.sin(a.yaw), fz = -Math.cos(a.yaw);
    for (const o of match.teams[a.team].members) {
      if (o === a || !o.alive) continue;
      const dx = o.x - a.x, dz = o.z - a.z;
      const along = dx * fx + dz * fz;
      if (along > 0 && along < dist && Math.abs(dx * fz - dz * fx) < 0.9) return true;
    }
    return false;
  }

  _attack(cmd, dt) {
    const { a, match, rng } = this;
    const t = this.target;
    const dist = dist3(a, t.actor);
    const gun = a.inv.activeGun();
    const ideal = gun ? WEAPONS[gun.kind].range * 0.4 : 1.2;
    this.strafeT -= dt;
    if (this.strafeT <= 0) {
      this.strafeT = rng.range(0.6, 1.9);
      this.strafe = rng.chance(0.2) ? 0 : rng.chance(0.5) ? 1 : -1;
      this.crouch = dist > 14 && rng.chance(0.34) ? 1 : 0;
      if (dist < 16 && rng.chance(0.12)) cmd.jump = true;
    }
    let dir = null;
    const dx = (t.actor.x - a.x) / (dist || 1), dz = (t.actor.z - a.z) / (dist || 1);
    if (dist > ideal * 1.7 || !gun) {
      this._goTo(t.actor.x, t.actor.z, 1);
      dir = this._steer(dt, cmd);
    } else {
      let mx = -dz * this.strafe, mz = dx * this.strafe;
      if (dist < ideal * 0.4 && gun) { mx -= dx * 0.8; mz -= dz * 0.8; }
      const nav = match.world.nav;
      const off = Math.abs(a.y - nav.groundLevel(a.x, a.z)) > 1.5;
      if ((mx || mz) && (off || nav.walkable(a.x + mx * 1.1, a.z + mz * 1.1))) dir = { x: mx, z: mz };
      else this.strafe *= -1;
    }
    cmd.stance = this.crouch && !dir ? 1 : this.crouch && dist > 25 ? 1 : 0;
    this._aimAndFire(cmd, dt, t.visible);
    this._apply(cmd, dir, false);
    if (gun && gun.mag === 0) cmd.reload = true;
  }

  // ---------------------------------------------------------------- Hauptschritt

  think(dt) {
    const { a, match, rng } = this;
    const cmd = a.cmd;
    cmd.fwd = 0;
    cmd.right = 0;
    cmd.yaw = a.yaw;
    cmd.pitch = a.pitch;
    cmd.sprint = false;
    cmd.jump = false;
    cmd.stance = 0;
    cmd.fire = false;
    cmd.ads = false;
    cmd.reload = false;
    cmd.slot = -1;
    if (a.mode === 'bus' || a.mode === 'fall' || a.mode === 'chute') { this._air(cmd); return; }

    this.stateT += dt;
    this.senseT -= dt;
    if (this.senseT <= 0) { this.senseT = 0.2; this._sense(0.2); }
    this.thinkT -= dt;
    if (this.thinkT <= 0) { this.thinkT = 0.35; this._decide(); }

    if (a.mode === 'vehicle') { this._ride(cmd, dt); return; }
    let dir = null, sprint = false, look = null;
    const gun = a.inv.activeGun();
    const now = match.time;

    switch (this.state) {
      case STATE.ATTACK:
        if (this.target) { this._attack(cmd, dt); return; }
        break;
      case STATE.FLEE: {
        const t = this.target;
        if (t && !this.goal) {
          const base = Math.atan2(a.x - t.x, a.z - t.z);
          for (let i = 0; i < 8; i++) {
            const ang = base + rng.range(-0.9, 0.9), r = rng.range(16, 34);
            const x = a.x + Math.sin(ang) * r, z = a.z + Math.cos(ang) * r;
            if (match.world.nav.walkable(x, z) && !match.world.grid.lineOfSight(t.x, t.y + 1.6, t.z, x, match.world.nav.groundLevel(x, z) + 1.2, z)) { this._goTo(x, z, 1.5); break; }
          }
          if (!this.goal) this._goTo(a.x + Math.sin(base) * 25, a.z + Math.cos(base) * 25, 3);
          if (a.inv.count('smoke') && rng.chance(0.6)) { a.inv.throwKind = 'smoke'; this.smokePlan = 1.2; }
        }
        if (this.smokePlan > 0 && t) {
          // Rauch zwischen sich und den Gegner werfen
          this.smokePlan -= dt;
          if (a.inv.active !== SLOT.THROW) cmd.slot = SLOT.THROW;
          this._turn(cmd, Math.atan2(-(t.x - a.x), -(t.z - a.z)), -0.15, 9, dt);
          cmd.fire = a.switchT <= 0 && this.smokePlan < 0.7 && !a.fireHeld;
          return;
        }
        dir = this._steer(dt, cmd);
        sprint = true;
        if (!dir) this._set(STATE.HEAL);
        break;
      }
      case STATE.HEAL: {
        const kind = this._bestHeal();
        cmd.stance = 1;
        if (!a.use && kind && a.reloadT <= 0) match.act(a, { type: 'use', kind });
        if (!kind && !a.use) this._set(STATE.PATROL);
        break;
      }
      case STATE.SEARCH: {
        const p = this.target || this.sound;
        if (!p) { this._set(STATE.PATROL); break; }
        if (!this.goal && !this.holdT) this._goTo(p.x, p.z, 3);
        dir = this._steer(dt, cmd);
        sprint = dist2(a.x, a.z, p.x, p.z) > 45;
        if (!dir) {
          // Angekommen: absuchen, dann aufgeben
          this.holdT += dt;
          if (this.holdT > 4) { this.sound = null; this.target = null; this._set(STATE.PATROL); }
        } else if (this.target && now - this.target.seen < 4) look = Math.atan2(-(p.x - a.x), -(p.z - a.z));
        // Granate auf vermutete Deckung
        if (this.target && a.inv.count('frag') && now - this.target.seen < 5 && now - this.target.seen > 1.2 && !this.fragT) {
          const d = dist2(a.x, a.z, p.x, p.z);
          if (d > 11 && d < 32 && rng.chance(0.012)) this.fragT = 1.4;
        }
        if (this.fragT > 0) {
          this.fragT -= dt;
          a.inv.throwKind = 'frag';
          if (a.inv.active !== SLOT.THROW) cmd.slot = SLOT.THROW;
          const d = dist2(a.x, a.z, p.x, p.z);
          this._turn(cmd, Math.atan2(-(p.x - a.x), -(p.z - a.z)), clamp((d - 8) / 45, 0, 0.6), 9, dt);
          cmd.fire = a.switchT <= 0 && this.fragT < 0.7 && !a.fireHeld;
          if (this.fragT <= 0) this.fragT = 0;
          return;
        }
        break;
      }
      case STATE.LOOT: {
        const l = this.lootGoal;
        const gone = !l || (l.kind === 'loot' ? !match.loot.items.has(l.id) : match.loot.chests.find((c) => c.id === l.id).open);
        if (gone) { this.lootGoal = null; this.goal = null; this.thinkT = 0; break; }
        this._goTo(l.x, l.z, l.kind === 'chest' ? 1.7 : 1.1);
        dir = this._steer(dt, cmd);
        sprint = dist2(a.x, a.z, l.x, l.z) > 9;
        if (!dir) {
          this.holdT += dt;
          if (this.holdT > 0.35) {
            this.holdT = 0;
            const { weapons } = a.inv;
            const e = l.kind === 'loot' ? match.loot.items.get(l.id) : null;
            // Beim Tausch immer die schwächere Waffe hergeben
            if (e && isGun(e.item) && weapons[0] && weapons[1]) a.inv.active = gunValue(weapons[0]) < gunValue(weapons[1]) ? 0 : 1;
            const ok = match.act(a, l.kind === 'loot' ? { type: 'pickup', id: l.id } : { type: 'open', id: l.id });
            if (!ok) this.blocked.set(l.kind + l.id, now + 40);
            this.lootGoal = null;
            this.goal = null;
            this.thinkT = 0;
          }
        }
        break;
      }
      case STATE.ZONE: {
        const z = match.zone.next;
        if (!this.goal) {
          for (let i = 0; i < 12; i++) {
            const ang = rng() * 6.28, r = Math.sqrt(rng()) * z.r * 0.7;
            const x = z.x + Math.cos(ang) * r, zz = z.z + Math.sin(ang) * r;
            if (match.world.nav.walkable(x, zz)) { this._goTo(x, zz, 3); break; }
          }
          if (!this.goal) this._goTo(z.x, z.z, 3);
        }
        dir = this._steer(dt, cmd);
        sprint = true;
        if (!dir) this._set(STATE.PATROL);
        if (this.target && this.target.visible && dist3(a, this.target.actor) < 40) {
          this._aimAndFire(cmd, dt, true);
          this._apply(cmd, dir, false);
          return;
        }
        break;
      }
      case STATE.FOLLOW: {
        const lead = match.leaderOf(a);
        if (!lead || !lead.alive) { this._set(STATE.PATROL); break; }
        const ping = match.teamPing(a.team);
        if (ping && now - ping.t < 25 && ping.kind !== 'enemy') this._goTo(ping.x + ((a.id % 3) - 1) * 2.5, ping.z + 1.5, 2.5);
        else if (lead.mode === 'vehicle' && lead.vehicle.seats.includes(null) && lead.vehicle.alive) {
          const v = lead.vehicle;
          this._goTo(v.x, v.z, 3.2);
          if (dist2(a.x, a.z, v.x, v.z) < 3.8 && Math.hypot(v.vx, v.vz) < 3) match.act(a, { type: 'vehicle', id: v.id });
        } else {
          const ang = lead.yaw + 2.2 + (a.id % 4) * 0.7;
          const d = dist2(a.x, a.z, lead.x, lead.z);
          if (d > 9 || !this.goal) this._goTo(lead.x + Math.sin(ang) * 4.5, lead.z + Math.cos(ang) * 4.5, 3);
        }
        dir = this._steer(dt, cmd);
        sprint = this.goal && dist2(a.x, a.z, this.goal.x, this.goal.z) > 10;
        break;
      }
      default: {
        // Patrouille: Orte innerhalb der kommenden Zone ablaufen, zwischendurch sichern
        if (this.holdT > 0) {
          this.holdT -= dt;
          cmd.stance = this.crouch;
          if (this.holdT <= 0) this.goal = null;
          break;
        }
        if (!this.goal) this._patrolGoal();
        dir = this._steer(dt, cmd);
        sprint = this.goal && dist2(a.x, a.z, this.goal.x, this.goal.z) > 30;
        if (!dir) {
          this.holdT = rng.range(1.5, 6);
          this.crouch = rng.chance(0.5) ? 1 : 0;
        }
      }
    }

    // Blickrichtung ohne sichtbaren Gegner
    if (this.lookT > 0) { this.lookT -= dt; look = this.lookYaw; }
    if (look === null) {
      if (dir) look = Math.atan2(-dir.x, -dir.z);
      else {
        this.scanT = (this.scanT || 0) - dt;
        if (this.scanT <= 0) { this.scanT = rng.range(0.8, 2.2); this.scanYaw = a.yaw + rng.range(-1.6, 1.6); }
        look = this.scanYaw;
      }
    }
    this._turn(cmd, look, 0, dir ? 6 : 3, dt);
    this._apply(cmd, dir, sprint);

    // Magazin in ruhigen Momenten auffüllen, passende Waffe bereithalten
    if (gun && a.reloadT <= 0 && gun.mag < WEAPONS[gun.kind].mag * 0.6 && (!this.target || now - this.target.seen > 1)) cmd.reload = true;
    if (!gun && this._usableGuns().length && !a.use && a.switchT <= 0 && this.state !== STATE.HEAL) cmd.slot = this._usableGuns()[0];
  }

  _patrolGoal() {
    const { a, match, rng } = this;
    const z = match.zone.next;
    const nav = match.world.nav;
    const spots = match.world.lootSpots;
    for (let i = 0; i < 14; i++) {
      let x, zz;
      if (rng.chance(0.6)) {
        const s = rng.pick(spots);
        if (dist2(s.x, s.z, a.x, a.z) > 170) continue;
        x = s.x;
        zz = s.z;
      } else {
        x = a.x + rng.range(-60, 60);
        zz = a.z + rng.range(-60, 60);
      }
      if (dist2(x, zz, z.x, z.z) > Math.max(6, z.r * 0.85) || !nav.walkable(x, zz)) continue;
      this._goTo(x, zz, 1.8);
      return;
    }
    this._goTo(z.x + rng.range(-4, 4), z.z + rng.range(-4, 4), 3);
  }

  /** Verhalten im Fahrzeug: als Fahrer zum Ziel steuern, sonst mitfahren und mitkämpfen. */
  _ride(cmd, dt) {
    const { a, match } = this;
    const v = a.vehicle;
    const lead = match.leaderOf(a);
    if (!v.alive || !lead || lead.vehicle !== v) {
      if (Math.hypot(v.vx, v.vz) < 6) match.act(a, { type: 'exit' });
      return;
    }
    if (a.seat !== 0) {
      if (this.target && this.target.visible) this._aimAndFire(cmd, dt, true);
      else this._turn(cmd, v.yaw, 0, 3, dt);
      return;
    }
    // Fahrer-Bot: Markierung des Teams, sonst Mitte der nächsten Zone
    const ping = match.teamPing(a.team);
    const g = ping && match.time - ping.t < 90 ? ping : match.zone.next;
    const d = dist2(v.x, v.z, g.x, g.z);
    cmd.yaw = v.yaw;
    if (d < 12) { cmd.jump = true; return; }
    this.driveT = (this.driveT || 0) - dt;
    if (this.driveT <= 0 || !this.drivePath || this.driveGoal !== g) {
      this.driveT = 6;
      this.driveGoal = g;
      this.drivePath = [...match.world.nav.global(v.x, v.z, g.x, g.z), { x: g.x, z: g.z }];
    }
    while (this.drivePath.length > 1 && dist2(v.x, v.z, this.drivePath[0].x, this.drivePath[0].z) < 13) this.drivePath.shift();
    const p = this.drivePath[0];
    const err = angleDelta(v.yaw, Math.atan2(-(p.x - v.x), -(p.z - v.z)));
    cmd.right = clamp(-err * 2, -1, 1);
    const speed = Math.hypot(v.vx, v.vz);
    cmd.fwd = speed > 6 + 12 * Math.max(0, 1 - Math.abs(err) * 1.6) ? -0.2 : 1;
    // Rückwärts freifahren
    if (speed < 0.8) this.jamT = (this.jamT || 0) + dt; else if (!this.backT) this.jamT = 0;
    if (this.jamT > 1.4) { this.backT = 1.3; this.jamT = 0; }
    if (this.backT > 0) {
      this.backT -= dt;
      cmd.fwd = -1;
      cmd.right = err > 0 ? 1 : -1;
      if (this.backT <= 0) this.backT = 0;
    }
  }
}
