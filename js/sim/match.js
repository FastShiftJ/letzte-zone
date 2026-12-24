// Match: maßgebliche Spiellogik mit fester Schrittweite. Nimmt Befehle und Aktionen entgegen und
// verschickt Ereignisse. Für den Mehrspieler zapft js/net/hostSession.js diese Ereignisse an.
import { BOT_NAMES, DIFFICULTY, EMOTES, ITEMS, OUTFIT_COLORS, PLAYER, TEAM_MODES, WEAPONS } from '../config.js';
import { Emitter } from '../core/emitter.js';
import { createRng, dist2 } from '../core/math.js';
import { Actor, emptyCommand, resetActorIds } from './actor.js';
import { Bot, STATE } from './ai/bot.js';
import { Bus } from './bus.js';
import { Combat, startUse } from './combat.js';
import { isAmmo, itemInfo, SLOT } from './inventory.js';
import { Loot } from './loot.js';
import { stepAir, stepGround } from './movement.js';
import { Vehicles } from './vehicles.js';
import { makeHit } from './world/colliders.js';
import { Zone } from './zone.js';

const PING_HIT = makeHit();

export class Match {
  /**
   * options: { mode, difficulty, players, playerName, color, seed, humans, people }
   * humans = 0 erlaubt reine Bot-Partien (Tests, Vorführmodus). Im Mehrspieler nennt people alle Menschen
   * als [{ name, color }]; Person k steuert actors[k], Teams füllen sich also der Reihe nach.
   */
  constructor(world, options) {
    this.world = world;
    this.options = options;
    this.events = new Emitter();
    this.seed = options.seed ?? Math.floor(Math.random() * 2 ** 31);
    this.rng = createRng(this.seed);
    this.time = 0;
    this.phase = 'bus';                    // bus | play | end
    this.nightFactor = 1;                  // 1 = Tag, 0 = Nacht; setzt die Darstellung
    this.pathBudget = 2;
    this.dropPoints = [];
    this.pings = new Map();
    this.noises = [];
    this.winner = null;
    resetActorIds();
    world.resetDynamic();
    world.nav.job = null;

    this.combat = new Combat(this);
    this.bus = new Bus(this.rng);
    this.zone = new Zone(this);
    this.loot = new Loot(this);
    this.vehicles = new Vehicles(this);
    // Mitspieler im Mehrspieler übernehmen Beute und Fahrzeuge vom Gastgeber
    if (!options.snap) {
      this.loot.populate();
      this.vehicles.populate();
    }
    this._populate();
  }

  _populate() {
    const { mode, players, difficulty, playerName, color, humans = 1 } = this.options;
    const people = this.options.people || Array.from({ length: humans }, () => ({ name: playerName, color }));
    const size = TEAM_MODES[mode].size;
    const teamCount = Math.ceil(players / size);
    const names = BOT_NAMES.slice().sort(() => this.rng() - 0.5);
    this.actors = [];
    this.teams = [];
    for (let t = 0; t < teamCount; t++) {
      const team = { id: t, members: [], placement: 0 };
      this.teams.push(team);
      for (let i = 0; i < size && this.actors.length < players; i++) {
        const human = people[this.actors.length];
        const a = new Actor({
          name: human ? human.name : names[this.actors.length % names.length],
          team: t,
          isBot: !human,
          // Bots im Team eines Menschen tragen dessen Farbe
          color: (human || people[t * size])?.color ?? this.rng.pick(OUTFIT_COLORS).hex,
        });
        a.yaw = a.pyaw = this.bus.yaw;
        this.actors.push(a);
        team.members.push(a);
      }
    }
    this.humans = this.actors.filter((a) => !a.isBot);
    this.player = this.humans[0] || null;
    for (const a of this.actors) if (a.isBot) a.brain = new Bot(this, a, difficulty);
    this._ride();
  }

  // ---------------------------------------------------------------- Abfragen

  get aliveCount() {
    let n = 0;
    for (const a of this.actors) if (a.alive) n++;
    return n;
  }

  get aliveTeams() {
    let n = 0;
    for (const t of this.teams) if (t.members.some((m) => m.alive)) n++;
    return n;
  }

  /** Anführer eines Teams: bevorzugt ein Mensch, sonst das erste lebende Mitglied. */
  leaderOf(a) {
    const m = this.teams[a.team].members;
    if (m.length < 2) return null;
    return m.find((o) => !o.isBot && o.alive) || m.find((o) => o.alive) || null;
  }

  teamPing(team) {
    return this.pings.get(team) || null;
  }

  dropHeat(x, z) {
    let n = 0;
    for (const p of this.dropPoints) if (dist2(p.x, p.z, x, z) < 60) n++;
    return n;
  }

  /** Definition der gehaltenen Waffe (Fäuste, wenn keine Schusswaffe aktiv ist). */
  currentGun(a) {
    const g = a.inv.activeGun();
    return WEAPONS[g ? g.kind : 'fists'];
  }

  pushFromVehicles(a) {
    this.vehicles.push(a);
  }

  /** Mitspieler am Boden in Griffweite. */
  _patientNear(a) {
    let best = null, d = PLAYER.downed.reach;
    for (const m of this.teams[a.team].members) {
      if (!m.alive || !m.downed || m.helper || Math.abs(m.y - a.y) > 1.6) continue;
      const q = dist2(m.x, m.z, a.x, a.z);
      if (q < d) { d = q; best = m; }
    }
    return best;
  }

  /** Bestes Interaktionsziel in Reichweite und Blickrichtung. */
  findInteraction(a) {
    if (a.mode !== 'ground' || a.downed || a.reviving) return null;
    const hurt = this._patientNear(a);
    if (hurt) return { type: 'revive', id: hurt.id, actor: hurt, x: hurt.x, y: hurt.y, z: hurt.z };
    const fx = -Math.sin(a.yaw) * Math.cos(a.pitch), fy = Math.sin(a.pitch), fz = -Math.cos(a.yaw) * Math.cos(a.pitch);
    const ey = a.eyeY();
    let best = null, score = Infinity;
    const test = (x, y, z, reach, make) => {
      const dx = x - a.x, dy = y - ey, dz = z - a.z;
      const flat = Math.hypot(dx, dz);
      if (flat > reach || y > a.y + 1.9 || y < a.y - 1.2) return;
      const d = Math.hypot(dx, dy, dz) || 1e-3;
      const cos = (dx * fx + dy * fy + dz * fz) / d;
      if (cos < 0.35 && flat > 0.9) return;
      const s = flat * 0.5 + (1 - cos) * 5;
      if (s < score) { score = s; best = make(); }
    };
    this.loot.near(a.x, a.y, a.z, 2.6, (e) => test(e.x, e.y + 0.1, e.z, 2.6, () => ({ type: 'loot', id: e.id, entry: e, x: e.x, y: e.y, z: e.z })));
    for (const c of this.loot.chests) {
      if (!c.open && Math.abs(c.x - a.x) < 3 && Math.abs(c.z - a.z) < 3) test(c.x, c.y + 0.3, c.z, 2.6, () => ({ type: 'chest', id: c.id, x: c.x, y: c.y, z: c.z }));
    }
    for (const v of this.vehicles.list) {
      if (this.vehicles.freeFor(a, v) && Math.abs(v.x - a.x) < 4 && Math.abs(v.z - a.z) < 4) test(v.x, v.y + 0.9, v.z, 3.6, () => ({ type: 'vehicle', id: v.id, vehicle: v, x: v.x, y: v.y + 1, z: v.z }));
    }
    return best;
  }

  // ---------------------------------------------------------------- Aktionen (diskrete Befehle)

  /** Führt eine Aktion aus und liefert true bei Erfolg. Alle Regeln werden hier geprüft. */
  act(a, action) {
    if (!a.alive || (a.downed && action.type !== 'ping')) return false;
    const inv = a.inv;
    switch (action.type) {
      case 'interact': {
        const t = this.findInteraction(a);
        if (!t) return false;
        if (t.type === 'loot') return this.act(a, { type: 'pickup', id: t.id });
        if (t.type === 'chest') return this.act(a, { type: 'open', id: t.id });
        if (t.type === 'revive') return this.act(a, { type: 'revive', id: t.id });
        return this.act(a, { type: 'vehicle', id: t.id });
      }
      case 'pickup': {
        const e = this.loot.items.get(action.id);
        if (!e || a.mode !== 'ground' || dist2(a.x, a.z, e.x, e.z) > 3.4 || Math.abs(a.y - e.y) > 2.2) return false;
        if (!this.stow(a, e.item, e.x, e.y, e.z)) return false;
        this.loot.remove(e.id);
        return true;
      }
      case 'open': {
        const c = this.loot.chests.find((q) => q.id === action.id);
        if (!c || c.open || dist2(a.x, a.z, c.x, c.z) > 3.2 || Math.abs(a.y - c.y) > 2.2) return false;
        this.loot.openChest(c);
        this.events.emit('chest', { actor: a, chest: c });
        this.noise(c.x, c.y, c.z, 22, a, 'chest');
        return true;
      }
      case 'revive': {
        const m = this.actors[action.id - 1];
        if (!m?.alive || !m.downed || m.helper || m.team !== a.team || a.mode !== 'ground' || a.reviving) return false;
        if (dist2(a.x, a.z, m.x, m.z) > PLAYER.downed.reach + 0.4 || Math.abs(a.y - m.y) > 1.8) return false;
        a.reviving = { target: m, t: 0 };
        a.use = null;
        a.reloadT = 0;
        a.emote = null;
        m.helper = a;
        this.events.emit('reviveStart', { actor: a, target: m });
        return true;
      }
      case 'drop': {
        if (a.mode === 'vehicle') return false;
        const out = inv.remove(action.ref, action.count);
        if (!out.length) return false;
        if (action.ref[0] === 'w') { a.reloadT = 0; a.ads = 0; }
        const x = a.x - Math.sin(a.yaw) * 1.1, z = a.z - Math.cos(a.yaw) * 1.1;
        // Bewusst Abgelegtes wird nicht im Vorbeigehen wieder eingesammelt
        this.loot.scatter(out, x, a.y, z, 0.35, true);
        this.events.emit('drop', { actor: a, items: out });
        return true;
      }
      case 'move': {
        const ok = inv.move(action.from, action.to);
        if (ok) { a.reloadT = 0; a.switchT = Math.max(a.switchT, 0.35); this.events.emit('inventory', { actor: a }); }
        return ok;
      }
      case 'select':
        // Bevorzugte Granate für den Wurfplatz
        if (ITEMS[action.kind]?.type !== 'throw' || !inv.count(action.kind)) return false;
        inv.throwKind = action.kind;
        return true;
      case 'use':
        return startUse(this, a, action.kind);
      case 'cancelUse':
        if (!a.use) return false;
        a.use = null;
        this.events.emit('useCancel', { actor: a });
        return true;
      case 'vehicle': {
        const v = this.vehicles.list[action.id];
        return !!v && dist2(a.x, a.z, v.x, v.z) < 4.4 && this.vehicles.enter(a, v);
      }
      case 'exit':
        if (a.mode !== 'vehicle') return false;
        this.vehicles.exit(a);
        return true;
      case 'seat':
        return this.vehicles.changeSeat(a, action.seat);
      case 'emote': {
        const e = EMOTES[action.index];
        if (!e || a.mode !== 'ground' || !a.grounded || a.speedH() > 0.5) return false;
        a.emote = e.id;
        a.emoteT = e.time;
        a.use = null;
        a.reloadT = 0;
        this.events.emit('emote', { actor: a, emote: e.id });
        return true;
      }
      case 'ping': {
        const d = this.combat.aimDir(a, { x: 0, y: 0, z: 0 });
        if (action.x !== undefined) {
          this._ping(a, action.x, this.world.groundY(action.x, action.z), action.z, 'move');
          return true;
        }
        const oy = a.mode === 'vehicle' ? a.y + 1.4 : a.eyeY();
        this.world.grid.raycast(a.x, oy, a.z, d.x, d.y, d.z, 500, PING_HIT);
        if (PING_HIT.t >= 500) return false;
        const x = a.x + d.x * PING_HIT.t, y = oy + d.y * PING_HIT.t, z = a.z + d.z * PING_HIT.t;
        // Gegner nahe der Blickachse werden als Feindmarkierung gemeldet
        let kind = 'move';
        for (const o of this.actors) {
          if (!o.alive || o.team === a.team || o.mode === 'bus') continue;
          const ex = o.x - a.x, ey = o.y + 1 - oy, ez = o.z - a.z;
          const t = ex * d.x + ey * d.y + ez * d.z;
          if (t > 0 && t < PING_HIT.t + 2 && Math.hypot(ex - d.x * t, ey - d.y * t, ez - d.z * t) < 1 + t * 0.02) {
            this._ping(a, o.x, o.y + 1, o.z, 'enemy');
            return true;
          }
        }
        this.loot.near(x, y, z, 1.4, () => { kind = 'loot'; });
        this._ping(a, x, y, z, kind);
        return true;
      }
      default:
        return false;
    }
  }

  /** Legt einen Fund ins Inventar; Verdrängtes fällt an der Fundstelle zu Boden. */
  stow(a, item, x, y, z) {
    const { inv } = a;
    const res = inv.pickup(item);
    if (!res.taken) {
      this.events.emit('full', { actor: a });
      return false;
    }
    if (res.dropped.length) this.loot.scatter(res.dropped, x, y, z, 0.4);
    if (res.slot !== undefined && inv.active === SLOT.FISTS) { inv.active = res.slot; a.switchT = 0.4; }
    if (res.slot !== undefined && res.slot === inv.active) { a.reloadT = 0; a.shotIndex = 0; }
    this.events.emit('pickup', { actor: a, item });
    return true;
  }

  _ping(a, x, y, z, kind) {
    const p = { x, y, z, kind, t: this.time, by: a };
    this.pings.set(a.team, p);
    this.events.emit('ping', { actor: a, ping: p });
    if (kind === 'enemy') {
      for (const m of this.teams[a.team].members) if (m.brain && m.alive) m.brain.hear(x, y, z, 'shot', 30, null);
    }
  }

  // ---------------------------------------------------------------- Schaden

  /** Geräusch registrieren; Bots in Reichweite werden am Ende des Schritts informiert. */
  noise(x, y, z, radius, source, kind) {
    this.noises.push({ x, y, z, radius, source, kind });
  }

  damage(a, amount, info) {
    if (!a.alive || amount <= 0 || this.phase === 'end') return;
    const src = info.source;
    if (src && src !== a && src.team === a.team) return;
    // Kurzer Schutz, damit dieselbe Salve nicht gleich das Ende bedeutet
    if (a.downed && this.time - a.downT < 1 && info.kind !== 'zone') return;
    // Bots untereinander kämpfen zäher, damit das Feld nicht schon in der ersten Minute zerfällt
    if (src && src.isBot && src !== a) amount *= a.isBot ? 0.36 : DIFFICULTY[this.options.difficulty].damage;
    let armor = false;
    if (!info.pierce) {
      const gear = info.part === 'head' ? a.inv.helmet : info.part === 'torso' ? a.inv.vest : null;
      if (gear) {
        const cut = amount * ITEMS[gear.kind].reduction;
        amount -= cut;
        gear.durability -= cut * 1.6 + 2;
        armor = true;
        if (gear.durability <= 0) {
          a.inv[info.part === 'head' ? 'helmet' : 'vest'] = null;
          this.events.emit('armorBreak', { actor: a, part: info.part });
        }
      }
    }
    amount = Math.max(0.5, amount);
    const total = Math.min(amount, a.hp + (info.pierce ? 0 : a.shield));
    let rest = amount;
    const hadShield = a.shield > 0 && !info.pierce;
    if (hadShield) {
      const s = Math.min(a.shield, rest);
      a.shield -= s;
      rest -= s;
    }
    a.hp -= rest;
    a.stats.taken += total;
    if (info.kind !== 'zone') {
      a.lastHurtT = this.time;
      if (a.use) { a.use = null; this.events.emit('useCancel', { actor: a }); }
    }
    a.emote = null;
    if (src && src !== a) {
      a.lastHurtBy = src;
      src.stats.damage += total;
      if (!['frag', 'vehicle', 'wreck'].includes(info.kind)) {
        src.stats.hits++;
        if (info.part === 'head') src.stats.headshots++;
      }
      if (a.brain) a.brain.hurt(src, src.x, src.z);
    }
    this.events.emit('hit', { target: a, source: src, amount: total, info, shield: hadShield, shieldBroken: hadShield && a.shield <= 0, armor, fatal: a.hp <= 0 });
    if (a.hp > 0) return;
    if (this._savable(a)) this._knock(a, info);
    else this._eliminate(a, info);
  }

  // ---------------------------------------------------------------- Am Boden und Wiederbeleben

  /** Steht noch jemand aus dem Team, der helfen könnte? */
  _savable(a) {
    return !a.downed && !a.swimming && (a.mode === 'ground' || a.mode === 'vehicle')
      && this.teams[a.team].members.some((m) => m !== a && m.alive && !m.downed);
  }

  /** Wer hat diese Figur ausgeschaltet? Bei Zone oder Sturz zählt der letzte Angreifer der vergangenen Sekunden. */
  _culprit(a, info) {
    if (info.source && info.source !== a) return info.source;
    return a.lastHurtBy && this.time - a.lastHurtT < 12 ? a.lastHurtBy : null;
  }

  _knock(a, info) {
    this._stopRevive(a);
    Object.assign(a, { downed: true, downs: a.downs + 1, downT: this.time, downBy: this._culprit(a, info), downInfo: info, helper: null });
    Object.assign(a, { hp: 100, shield: 0, boost: 0, stance: 2, use: null, emote: null, reloadT: 0, throwT: 0, ads: 0, sprinting: false });
    if (a.mode === 'vehicle') this.vehicles.exit(a);
    this.events.emit('down', { target: a, killer: a.downBy, info });
  }

  /** Wer am Boden liegt, verliert langsam Leben, solange niemand hilft. */
  _bleed(a, dt) {
    const h = a.helper;
    if (h && h.alive && !h.downed && h.reviving?.target === a && dist2(h.x, h.z, a.x, a.z) < 4.5) return;
    a.helper = null;
    const { bleed } = PLAYER.downed;
    a.hp -= (100 / bleed[Math.min(a.downs, bleed.length) - 1]) * (a.swimming ? 6 : 1) * dt;
    if (a.hp <= 0) this._eliminate(a, a.downInfo);
  }

  /** Fortschritt beim Aufhelfen; Laufen, Schießen oder zu viel Abstand brechen ab. */
  _stepRevive(a, cmd, dt) {
    const r = a.reviving, m = r.target;
    const moved = r.t > 0.3 && Math.hypot(cmd.fwd, cmd.right) > 0.35;
    if (!m.alive || !m.downed || moved || cmd.fire || cmd.jump || a.mode !== 'ground' || dist2(a.x, a.z, m.x, m.z) > 3.2) {
      this._stopRevive(a);
      return;
    }
    r.t += dt;
    if (r.t < PLAYER.downed.revive) return;
    a.reviving = null;
    this.revive(a, m);
  }

  _stopRevive(a) {
    const m = a.reviving?.target;
    if (!m) return;
    a.reviving = null;
    if (m.helper === a) m.helper = null;
    this.events.emit('reviveStop', { actor: a, target: m });
  }

  revive(a, m) {
    if (!m.alive || !m.downed) return;
    Object.assign(m, { downed: false, helper: null, hp: PLAYER.downed.hp, stance: 1 });
    this.events.emit('revived', { actor: a, target: m });
  }

  _eliminate(a, info) {
    let killer = this._culprit(a, info);
    if (a.downed && a.downBy) {
      // Der Abschuss gehört, wer die Figur zu Boden gebracht hat
      killer = a.downBy;
      if (info.source !== killer) info = a.downInfo;
    }
    this._stopRevive(a);
    a.hp = 0;
    a.alive = false;
    a.downed = false;
    a.deathT = this.time;
    a.stats.time = this.time;
    a.killedBy = killer;
    a.killInfo = info;
    if (killer) {
      killer.stats.kills++;
      killer.stats.longest = Math.max(killer.stats.longest, info.dist || 0);
    }
    if (a.mode === 'vehicle') this.vehicles.exit(a);
    a.mode = 'dead';
    a.use = null;
    const items = a.inv.drainAll();
    if (items.length) this.loot.scatter(items, a.x, Math.max(a.y, this.world.field.height(a.x, a.z)), a.z, 1.1);

    const team = this.teams[a.team];
    if (!team.members.some((m) => m.alive)) {
      team.placement = this.aliveTeams + 1;
      for (const m of team.members) m.placement = team.placement;
    }
    this.events.emit('kill', { target: a, killer, info, alive: this.aliveCount });
    // Steht niemand mehr, kann auch niemand mehr helfen
    if (!team.members.some((m) => m.alive && !m.downed)) {
      const last = team.members.find((m) => m.alive);
      if (last) this._eliminate(last, last.downInfo);
    }
    this._checkEnd();
  }

  _checkEnd() {
    if (this.phase === 'end' || this.aliveTeams > 1) return;
    this.phase = 'end';
    const team = this.teams.find((t) => t.members.some((m) => m.alive)) || null;
    if (team) {
      team.placement = 1;
      for (const m of team.members) {
        m.placement = 1;
        if (m.alive) m.stats.time = this.time;
      }
    }
    this.winner = team;
    this.events.emit('end', { team });
  }

  breakGlass(id, dx, dz) {
    if (!this.world.breakGlass(id)) return;
    this.events.emit('glass', { pane: this.world.glass[id], dx, dz });
    const g = this.world.glass[id];
    this.noise(g.x0, g.y0, g.z0, 40, null, 'glass');
  }

  // ---------------------------------------------------------------- Simulationsschritt

  /** Übergibt die Figur eines Bots an einen Menschen. */
  adopt(a, name, color) {
    a.isBot = false;
    a.brain = null;
    a.name = name;
    a.color = color;
    a.cmd = emptyCommand();
    this.humans.push(a);
    this.events.emit('roster', { actor: a, name, color, isBot: false });
  }

  /** Ein Bot übernimmt die Figur eines Menschen, der die Partie verlässt. */
  release(a) {
    this.humans = this.humans.filter((h) => h !== a);
    a.isBot = true;
    a.remote = null;
    a.cmd = emptyCommand();
    a.cmd.yaw = a.yaw;
    a.brain = new Bot(this, a, this.options.difficulty);
    if (a.mode === 'ground' || a.mode === 'vehicle') a.brain.state = STATE.PATROL;
    this.events.emit('roster', { actor: a, name: a.name, color: a.color, isBot: true });
  }

  /** Wirkung eines Heilgegenstands. */
  heal(a, kind) {
    const it = ITEMS[kind];
    const before = a.hp + a.shield;
    if (it.hp) a.hp = Math.max(a.hp, Math.min(it.hpMax, a.hp + it.hp));
    if (it.shield) a.shield = Math.max(a.shield, Math.min(it.shieldMax, a.shield + it.shield));
    if (it.boost) a.boost = it.boost;
    a.stats.healed += a.hp + a.shield - before;
  }

  _ride() {
    for (const a of this.actors) {
      if (a.mode !== 'bus') continue;
      a.x = this.bus.x;
      a.y = this.bus.y;
      a.z = this.bus.z;
    }
  }

  step(dt) {
    this.time += dt;
    this.pathBudget = 2;
    for (const a of this.actors) {
      a.px = a.x; a.py = a.y; a.pz = a.z; a.pyaw = a.yaw;
    }
    if (this.bus.active) this.bus.step(dt);
    this._ride();

    for (const a of this.actors) {
      if (!a.alive) continue;
      if (a.brain) a.brain.think(dt);
      // Figuren entfernter Spieler folgen deren gemeldetem Zustand; Lebensenergie bleibt Sache des Gastgebers
      if (a.remote) {
        a.remote.drive(a, dt);
        this._recover(a, dt);
      } else this._stepActor(a, dt);
      if (a.downed && a.alive) this._bleed(a, dt);
    }
    this.vehicles.step(dt);
    this.combat.step(dt);
    this.zone.step(dt);
    this._zoneDamage(dt);
    this._deliverNoise();
    if (!this.zone.active && this.bus.progress > 0.55) {
      this.zone.start();
      if (this.phase === 'bus') this.phase = 'play';
    }
  }

  _stepActor(a, dt) {
    const cmd = a.cmd;
    a.yaw = cmd.yaw;
    a.pitch = cmd.pitch;
    if (a.mode === 'bus') {
      if ((cmd.jump && this.bus.canJump) || this.bus.mustJump) this._leaveBus(a);
      return;
    }
    if (a.mode === 'fall' || a.mode === 'chute') {
      stepAir(this, a, cmd, dt);
      return;
    }
    if (a.mode === 'vehicle') a.sprinting = false;
    else stepGround(this, a, cmd, dt);
    if (!a.alive || a.downed) { cmd.slot = -1; return; }
    if (a.reviving) {
      this._stepRevive(a, cmd, dt);
      if (a.reviving) { cmd.slot = -1; return; }
    }
    this.combat.stepActor(a, cmd, dt);
    cmd.slot = -1;

    if (a.emote) {
      a.emoteT -= dt;
      if (a.emoteT <= 0 || a.speedH() > 0.8 || cmd.fire) a.emote = null;
    }
    this._recover(a, dt);
    // Munition im Vorbeigehen einsammeln (nur Menschen, Bots planen das bewusst)
    if (!a.isBot && a.mode === 'ground') {
      this.loot.near(a.x, a.y, a.z, 1.1, (e) => {
        if (isAmmo(e.item.kind) && a.inv.weapons.some(Boolean) && a.inv.count(e.item.kind) < itemInfo(e.item.kind).stack * 3 && a.inv.hasRoom(e.item) && !e.noAuto) this.act(a, { type: 'pickup', id: e.id });
      });
    }
  }

  /** Allmähliche Erholung durch den Energy-Drink. */
  _recover(a, dt) {
    if (a.boost <= 0) return;
    a.boost -= dt;
    a.hp = Math.min(100, a.hp + 1.3 * dt);
  }

  _leaveBus(a) {
    a.mode = 'fall';
    a.x = a.px = this.bus.x + (this.rng() - 0.5) * 3;
    a.z = a.pz = this.bus.z + (this.rng() - 0.5) * 3;
    a.y = a.py = this.bus.y - 3;
    a.vx = this.bus.dx * 30;
    a.vz = this.bus.dz * 30;
    a.vy = -6;
    a.jumpHeld = true;
    this.events.emit('jumpBus', { actor: a });
  }

  _zoneDamage(dt) {
    this.zoneTick = (this.zoneTick || 0) + dt;
    if (this.zoneTick < 1) return;
    this.zoneTick -= 1;
    for (const a of this.actors) {
      if (!a.alive || a.mode === 'bus' || a.mode === 'fall' || a.mode === 'chute') continue;
      if (this.zone.outside(a.x, a.z)) this.damage(a, this.zone.dps, { kind: 'zone', source: null, part: 'torso', pierce: true });
    }
  }

  _deliverNoise() {
    for (const n of this.noises) {
      for (const a of this.actors) {
        if (!a.brain || !a.alive || a.mode !== 'ground' || a === n.source) continue;
        if (n.source && n.source.team === a.team) continue;
        const d = Math.hypot(a.x - n.x, a.y - n.y, a.z - n.z);
        if (d < n.radius) a.brain.hear(n.x, n.y, n.z, n.kind, d, n.source);
      }
    }
    this.noises.length = 0;
  }
}
