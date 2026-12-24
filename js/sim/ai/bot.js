// Bot-Gehirn: Wahrnehmung (Sicht, Gehör), Zustandsmaschine und Steuerung.
// Ein Bot erzeugt ausschließlich Eingabebefehle – er spielt nach denselben Regeln wie ein Mensch.
import { AIR, DIFFICULTY, ITEMS, WEAPONS } from '../../config.js';
import { angleDelta, clamp, DEG, dist2, dist3, wrapAngle } from '../../core/math.js';
import { gunStats, isAmmo, isGun, itemInfo, itemRarity, SLOT } from '../inventory.js';

export const STATE = {
  DROP: 'Absprung', PATROL: 'Patrouille', LOOT: 'Plündern', SEARCH: 'Suchen', ATTACK: 'Angriff',
  FLEE: 'Flucht', HEAL: 'Heilen', ZONE: 'Zone', FOLLOW: 'Folgen', RIDE: 'Zum Auto', DRIVE: 'Fahren', RESCUE: 'Aufhelfen',
};

const SIGHT = 118;
const FAIR = 150;                // so nah an einem Menschen gelten für alle Gegner dieselben Regeln
const RUN = 5.2;                 // mittleres Lauftempo über längere Strecken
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
    this.car = null;               // Auto, das dieser Bot ansteuert oder fährt
    this.carGoal = null;
    this.trip = null;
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
    this.patient = null;           // Mitspieler am Boden, um den sich dieser Bot kümmert
    this.ruthless = match.rng.chance(0.3); // schießt auch auf Gegner, die schon am Boden liegen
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
    if (source?.isBot && this.match.time < 240 && !this._humanNear() && this.rng.chance(0.75)) return;
    // Motoren melden sich in jedem Schritt: dieselbe Quelle nur nachführen, nicht jedes Mal neu bewerten
    const same = this.sound;
    if (kind === 'engine' && same && same.kind === kind && same.source === source) {
      if (this.match.time - same.t > 1) { same.x = x; same.y = y; same.z = z; same.dist = dist; same.t = this.match.time; }
      return;
    }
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

  /** Ist ein Mensch in der Gegend? Dort gibt es keine Schonfrist, sonst wirken Bots wie Verbündete gegen ihn. */
  _humanNear() {
    const { a, match } = this;
    return match.humans.some((h) => h !== a && h.alive && h.mode !== 'bus' && dist2(h.x, h.z, a.x, a.z) < FAIR);
  }

  /** Wie viele Bots aus anderen Teams haben diese Figur schon im Visier? */
  _hunters(o) {
    let n = 0;
    for (const b of this.match.actors) if (b.brain && b.alive && b.team !== this.a.team && b.team !== o.team && b.brain.target?.visible && b.brain.target.actor === o) n++;
    return n;
  }

  _sense(dt) {
    const { a, match } = this;
    const fair = this._humanNear();
    const eye = a.eyeY();
    let best = null, bestScore = Infinity;
    for (const o of match.actors) {
      if (!o.alive || o.team === a.team || o.mode === 'bus' || (o.downed && !this.ruthless)) continue;
      const d = dist3(a, o);
      if (o.downed && d > 25) continue;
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
      let score = d * (known ? 0.7 : 1) * (a.lastHurtBy === o && match.time - a.lastHurtT < 4 ? 0.5 : 1) * (o.downed ? 4 : 1);
      // In der Anfangsphase zählt Ausrüstung mehr als ein ferner Gegner
      if (d > 45 && match.time < 75 && a.lastHurtBy !== o) continue;
      // Unter sich lassen Bots einander zunächst in Ruhe, jeder unterschiedlich lange
      if (o.isBot && !fair && d > (match.time < this.truce ? 0 : 8 + (match.time - this.truce) * 0.3) && !(a.lastHurtBy === o && match.time - a.lastHurtT < 8)) continue;
      // Wer schon von anderen Teams gejagt wird, ist weniger verlockend: kein gemeinsames Losgehen auf einen
      score *= 1 + 0.6 * this._hunters(o);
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
      if (!this.target.actor.alive || this.target.actor.downed || match.time - this.target.seen > 14) this.target = null;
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
    return [...inv.weapons.keys()].filter((i) => inv.weapons[i] && (inv.weapons[i].mag > 0 || inv.count(WEAPONS[inv.weapons[i].kind].ammo) > 0));
  }

  _decide() {
    const { a, match, rng } = this;
    const { zone } = match;
    const guns = this._usableGuns();
    const t = this.target;
    const now = match.time;

    if (a.mode === 'vehicle') {
      if (a.vehicle.seats.every((s) => !s || s.isBot) && this._findPatient(70)) this._leaveCar(20);
      else this._set(STATE.DRIVE);
      return;
    }

    // Gefährdung durch die Zone: rechtzeitig loslaufen
    const dNext = dist2(a.x, a.z, zone.next.x, zone.next.z) - zone.next.r * 0.85;
    const travel = dNext / RUN;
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
    // Wem aus dem Team es schlecht geht, der hat Vorrang vor allem außer einem sichtbaren Gegner
    this.patient = this._findPatient(160);
    if (this.patient) { this._set(STATE.RESCUE); return; }
    if (a.use) return;

    const lead = match.leaderOf(a);
    const follows = lead && lead !== a && lead.alive;
    const hurtNow = now - a.lastHurtT < 4;
    // Steigt die Führung in ein Auto oder läuft darauf zu, fährt das Team mit
    if (follows) {
      const v = lead.mode === 'vehicle' ? lead.vehicle : lead.brain && lead.brain.state === STATE.RIDE ? lead.brain.car : null;
      if (v && match.vehicles.freeFor(a, v) && dist2(a.x, a.z, v.x, v.z) < 60 && Math.hypot(v.vx, v.vz) < 4 && (this.blocked.get('car' + v.id) || 0) < now) { this._takeCar(v); return; }
    }
    // Weit bis zur nächsten Zone: lieber fahren als laufen
    const alone = !follows || dist2(a.x, a.z, lead.x, lead.z) > 80;
    if (alone && !hurtNow && zone.active && (mustMove ? dNext > 55 : dNext > 110 && guns.length)) {
      if (this.state === STATE.RIDE && this.car) return;
      const v = this._findCar(dNext);
      if (v) { this._takeCar(v); return; }
    }
    if (this.state === STATE.RIDE && this.car && this.carGoal && !hurtNow) return;
    if (mustMove && !(a.hp < 40 && !outside && this._bestHeal())) { this._set(STATE.ZONE); return; }

    const calm = !t || now - t.seen > 2.2;
    if (calm && a.hp + a.shield < 150 && this._bestHeal() && now - a.lastHurtT > 2) { this._set(STATE.HEAL); return; }
    if (t && guns.length) { this._set(STATE.SEARCH); return; }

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

  /** Mitspieler am Boden, für den dieser Bot der nächste freie Helfer ist. */
  _findPatient(radius) {
    const { a, match } = this;
    const { members } = match.teams[a.team];
    let best = null, d = radius;
    for (const m of members) {
      if (m === a || !m.alive || !m.downed || (m.helper && m.helper !== a) || (this.blocked.get('mate' + m.id) || 0) > match.time) continue;
      const q = dist2(m.x, m.z, a.x, a.z);
      const nearer = members.some((o) => o !== a && o.brain && o.alive && !o.downed && o.brain.patient === m && dist2(o.x, o.z, m.x, m.z) < q);
      if (q < d && !nearer) { d = q; best = m; }
    }
    return best;
  }

  /** Am Boden: zum nächsten stehenden Mitspieler kriechen. */
  _crawl(cmd, dt) {
    const { a, match } = this;
    let to = null, d = 60;
    for (const m of match.teams[a.team].members) {
      const q = dist2(m.x, m.z, a.x, a.z);
      if (m !== a && m.alive && !m.downed && q < d) { d = q; to = m; }
    }
    cmd.stance = 2;
    if (!to || d < 1.6 || a.helper) return;
    this._turn(cmd, Math.atan2(-(to.x - a.x), -(to.z - a.z)), 0, 3, dt);
    cmd.fwd = 1;
  }

  /** Bewertet einen Bodenfund nach aktuellem Bedarf (0 = uninteressant). */
  _worth(item) {
    const { inv } = this.a;
    const info = itemInfo(item.kind);
    if (isGun(item)) {
      const own = inv.weapons.filter(Boolean);
      if (own.length < 2) return 14 + gunValue(item);
      if (own.some((g) => g.kind === item.kind && g.rarity >= item.rarity)) return 0;
      if (own.length < inv.weapons.length) return 4 + gunValue(item);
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

    if (a.downed) { this._crawl(cmd, dt); return; }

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
            if (e && isGun(e.item) && weapons.every(Boolean)) a.inv.active = weapons.reduce((low, w, i) => (gunValue(w) < gunValue(weapons[low]) ? i : low), 0);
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
      case STATE.RESCUE: {
        const m = this.patient;
        if (!m || !m.alive || !m.downed) { this.patient = null; this._set(STATE.PATROL); this.thinkT = 0; break; }
        const d = dist2(a.x, a.z, m.x, m.z);
        look = Math.atan2(-(m.x - a.x), -(m.z - a.z));
        if (a.reviving) { this._turn(cmd, look, -0.6, 6, dt); return; }
        if (d < 1.9 && match.act(a, { type: 'revive', id: m.id })) return;
        if (this.stateT > 40) { this.blocked.set('mate' + m.id, now + 20); this.patient = null; this._set(STATE.PATROL); break; }
        this._goTo(m.x, m.z, 1.5);
        dir = this._steer(dt, cmd);
        sprint = d > 6;
        if (sprint) look = null;
        break;
      }
      case STATE.RIDE: {
        const v = this.car;
        if (!v || !match.vehicles.freeFor(a, v) || Math.hypot(v.vx, v.vz) > 6 || this.stateT > 45) {
          this._dropCar(this.stateT > 45 ? 90 : 10);
          this._set(STATE.PATROL);
          this.thinkT = 0;
          break;
        }
        v.claim = { team: a.team, t: now };
        if (dist2(a.x, a.z, v.x, v.z) < 3.8 && match.act(a, { type: 'vehicle', id: v.id })) {
          this.trip = null;
          this.withHuman = false;
          this._set(STATE.DRIVE);
          return;
        }
        this._goTo(v.x, v.z, 2.9);
        dir = this._steer(dt, cmd);
        sprint = true;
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
    // Steht ein Auto in der Nähe, geht es manchmal gleich in einen entfernten Ort
    if (match.time > (this.nextTour || 0) && rng.chance(0.3) && this._usableGuns().length && match.zone.phase < 3) {
      const s = rng.pick(spots);
      const far = dist2(s.x, s.z, a.x, a.z);
      const v = far > 140 && dist2(s.x, s.z, z.x, z.z) < z.r * 0.8 ? this._findCar(far, 50) : null;
      if (v) { this._takeCar(v); this.carGoal = { x: s.x, z: s.z }; return; }
    }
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

  // ---------------------------------------------------------------- Fahrzeuge

  /**
   * Sucht ein Auto, mit dem eine Strecke von dist Metern samt Fußweg dorthin deutlich schneller geht als zu Fuß.
   * Autos, die ein anderes Team gerade ansteuert, bleiben außen vor.
   */
  _findCar(dist, maxWalk = 130) {
    const { a, match } = this;
    const { nav } = match.world;
    const onFoot = (dist * 1.2) / RUN;
    let best = null, time = onFoot * 0.75;
    for (const v of match.vehicles.list) {
      const d = dist2(a.x, a.z, v.x, v.z);
      if (d > maxWalk || v.hp < v.def.hp * 0.4 || Math.hypot(v.vx, v.vz) > 3 || !match.vehicles.freeFor(a, v)) continue;
      if ((this.blocked.get('car' + v.id) || 0) > match.time) continue;
      if (v.claim && v.claim.team !== a.team && match.time - v.claim.t < 3) continue;
      const t = (d * 1.25) / RUN + 3 + (dist * 1.35) / 13;
      if (t >= time) continue;
      const spot = nav.driveSpot(v.x, v.z);
      if (!spot || nav.regionSize[spot.region] < 4000) continue;
      time = t;
      best = v;
    }
    return best;
  }

  _takeCar(v) {
    if (this.car !== v) this._set(STATE.PATROL);
    this.car = v;
    this._set(STATE.RIDE);
  }

  /** Verlässt oder verwirft das Auto. block: dieser Bot rührt es so viele Sekunden nicht mehr an. */
  _dropCar(block = 0) {
    const v = this.car || this.a.vehicle;
    if (v && block) this.blocked.set('car' + v.id, this.match.time + block);
    if (v && v.claim && v.claim.team === this.a.team) v.claim = null;
    this.nextTour = this.match.time + 80;
    this.car = null;
    this.carGoal = null;
    this.trip = null;
  }

  /** Ziel in der nächsten Zone, das vom Auto aus auf Rädern erreichbar ist; bevorzugt an einer Straße. */
  _tripGoal(v) {
    const { match, rng } = this;
    const { nav } = match.world;
    const z = match.zone.next;
    const from = nav.driveSpot(v.x, v.z);
    if (!from) return null;
    if (this.carGoal && dist2(this.carGoal.x, this.carGoal.z, z.x, z.z) < z.r * 0.85) {
      const s = nav.driveSpot(this.carGoal.x, this.carGoal.z, from.region, 12);
      if (s) return s;
    }
    let best = null, score = Infinity;
    for (let i = 0; i < 14; i++) {
      const ang = rng() * Math.PI * 2, r = Math.sqrt(rng()) * z.r * 0.65;
      const s = nav.driveSpot(z.x + Math.cos(ang) * r, z.z + Math.sin(ang) * r, from.region, 4);
      if (!s) continue;
      const k = dist2(v.x, v.z, s.x, s.z) * 0.5 + (nav.drive[s.id] < 1.5 ? 0 : 45) + rng.range(0, 90);
      if (k < score) { score = k; best = s; }
    }
    return best || nav.driveSpot(z.x, z.z, from.region, 30);
  }

  /** Verhalten im Fahrzeug: als Fahrer zum Ziel steuern, sonst mitfahren und mitkämpfen. */
  _ride(cmd, dt) {
    const { a, match } = this;
    const v = a.vehicle;
    const lead = match.leaderOf(a);
    const speed = Math.hypot(v.vx, v.vz);
    const human = v.seats.some((s) => s && !s.isBot);
    const driver = a.seat === 0;
    this.noDriverT = v.seats[0] ? 0 : (this.noDriverT || 0) + dt;
    if (driver) cmd.yaw = v.yaw;

    // Aussteigen: Mensch im Team ist ausgestiegen, niemand fährt mehr oder das Auto brennt
    const burning = v.hp < v.def.hp * 0.28;
    const left = this.withHuman && !human;
    if (human) this.withHuman = true;
    if (left || burning || (!driver && !human && this.noDriverT > 0.8)) {
      if (driver) { cmd.jump = true; cmd.fwd = speed > 2 && v.speed > 0 ? -1 : 0; }
      if (speed < (burning ? 8 : 6)) this._leaveCar(burning ? 120 : 0);
      return;
    }
    if (!driver) {
      if (this.target && this.target.visible) this._aimAndFire(cmd, dt, true);
      else this._turn(cmd, v.yaw, 0, 3, dt);
      return;
    }

    // Ziel: mit Menschen an Bord die Markierung des Teams oder die nächste Zone, sonst das eigene
    const ping = human && match.teamPing(a.team);
    const mark = ping && match.time - ping.t < 90 ? ping : null;
    const z = match.zone.next;
    if (!this.trip || this.trip.mark !== mark || (!mark && this.trip.zone !== z && dist2(this.trip.x, this.trip.z, z.x, z.z) > z.r * 0.85)) {
      const g = mark || this._tripGoal(v);
      if (!g) { if (human) cmd.jump = true; else this._leaveCar(90); return; }
      this.trip = { x: g.x, z: g.z, mark, zone: z, path: null, i: 0, jams: 0, wait: 0 };
    }
    const trip = this.trip;
    if (trip.arrived) {
      cmd.jump = true;
      if (!human && speed < 3) this._leaveCar(20);
      return;
    }
    // Auf Teammitglieder warten, die gerade zum Auto laufen
    if (!trip.path && !human && trip.wait < 14 && !(this.target && this.target.visible) && v.seats.includes(null)
      && match.teams[a.team].members.some((m) => m.alive && m.mode === 'ground' && m.brain && m.brain.state === STATE.RIDE && m.brain.car === v)) {
      trip.wait += dt;
      cmd.jump = true;
      return;
    }
    if (!trip.path) {
      cmd.jump = true;
      const path = match.world.nav.drivePath(this, v.x, v.z, trip.x, trip.z);
      if (path === undefined) return;
      trip.path = path;
      trip.i = 0;
      if (!path) {
        if (human) trip.arrived = true; else this._leaveCar(90);
        return;
      }
    }
    this._drive(cmd, dt, v, trip, human);
  }

  _leaveCar(block) {
    this.withHuman = false;
    this._dropCar(block);
    this.match.act(this.a, { type: 'exit' });
    this.thinkT = 0;
  }

  /** Folgt dem Fahrweg: vorausschauend lenken, vor Kurven bremsen, Hindernissen ausweichen, sich freifahren. */
  _drive(cmd, dt, v, trip, human) {
    const { a, match } = this;
    const { path } = trip;
    const speed = Math.abs(v.speed);
    const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);

    let near = Infinity;
    for (let i = trip.i, end = Math.min(path.length, trip.i + 14); i < end; i++) {
      const d = dist2(v.x, v.z, path[i].x, path[i].z);
      if (d < near) { near = d; trip.i = i; }
    }
    if (near > 11) { trip.path = null; return; }
    const rest = (path.length - 1 - trip.i) * 2;
    if (rest < 5) { trip.arrived = true; cmd.jump = true; return; }

    const ahead = clamp(speed * 0.55, 5, 13);
    const p = path[Math.min(path.length - 1, trip.i + Math.round(ahead / 2))];
    let tx = p.x, tz = p.z;
    let limit = Math.sqrt(12 * rest) + 1;
    for (let i = trip.i, s = 0; i < path.length && s < 50; i++, s += 2) limit = Math.min(limit, Math.sqrt(path[i].v ** 2 + 14 * s));

    // Andere Autos umfahren, für eigene Leute im Weg bremsen
    for (const o of match.vehicles.list) {
      if (o === v) continue;
      const dx = o.x - v.x, dz = o.z - v.z;
      const along = dx * fx + dz * fz, side = dx * -fz + dz * fx;
      if (along < 0 || along > 8 + speed * 0.9 || Math.abs(side) > 2.6) continue;
      const s = side > 0 ? -1 : 1;
      tx += -fz * s * 3.2;
      tz += fx * s * 3.2;
      limit = Math.min(limit, 5 + along * 0.3);
    }
    for (const m of match.teams[a.team].members) {
      if (!m.alive || m.mode !== 'ground') continue;
      const dx = m.x - v.x, dz = m.z - v.z;
      const along = dx * fx + dz * fz;
      if (along > 0 && along < 4 + speed && Math.abs(dx * -fz + dz * fx) < 1.8) limit = Math.min(limit, 4);
    }

    const err = angleDelta(v.yaw, Math.atan2(-(tx - v.x), -(tz - v.z)));
    const reach = Math.max(3, dist2(v.x, v.z, tx, tz));
    const wheel = Math.abs(err) > 1.4 ? Math.sign(err) * 1.2 : Math.atan((2 * v.def.wheelbase * Math.sin(err)) / reach);
    cmd.right = clamp((-wheel * (1 + speed * 0.055)) / v.def.steer, -1, 1);
    if (Math.abs(err) > 0.9) limit = Math.min(limit, 5);
    cmd.fwd = v.speed > limit + 1.5 ? -0.8 : v.speed > limit ? 0 : clamp((limit - v.speed) * 0.5, 0.25, 1);

    // Freifahren: kurz zurück, danach neuen Weg suchen; nach mehreren Versuchen zu Fuß weiter
    if (this.backT > 0) {
      this.backT -= dt;
      cmd.fwd = -1;
      cmd.right = err > 0 ? 1 : -1;
      if (this.backT <= 0) { this.backT = 0; this.jamT = 0; trip.path = null; }
      return;
    }
    this.jamT = speed < 0.8 ? (this.jamT || 0) + dt : 0;
    if (this.jamT > 1.2) {
      this.jamT = 0;
      this.backT = 1.1 + this.rng() * 0.8;
      if (++trip.jams > 4 && !human) { this.backT = 0; this._leaveCar(90); }
    }
  }
}
