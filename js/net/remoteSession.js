// Sitzung eines Mitspielers: Die eigene Figur läuft, schießt und fährt sofort auf diesem Rechner. Alles andere
// – Bots, Mitspieler, Beute, Schaden, Zone – kommt vom Gastgeber und wird leicht verzögert flüssig nachgeführt.
import { TICK, WEAPONS, ZONE_PHASES } from '../config.js';
import { DEG, dist2, lerp } from '../core/math.js';
import { Actor } from '../sim/actor.js';
import { Match } from '../sim/match.js';
import { Vehicles } from '../sim/vehicles.js';
import {
  applyInventory, applyLook, EVENTS, OWN_EVENTS, pack, packActor, packInventory, packVehicle, unpack, unpackActor, unpackLoot, unpackVehicle,
} from './codec.js';
import { actorTrack, NetClock, poseActor, poseVehicle, stepPuppet, vehicleTrack } from './puppet.js';
import { LocalSession } from './session.js';

const SEND = 0.1;
const URGENT = 0.045;
const RETRY = 1.5;               // Sekunden, nach denen eine unbeantwortete Aufnahme erneut angefragt werden darf

/** Fahrzeuge beim Mitspieler: Nur das selbst gesteuerte wird gerechnet, die übrigen werden nachgeführt. */
class RemoteVehicles extends Vehicles {
  step(dt) {
    const { match } = this;
    const me = match.player;
    for (const v of this.list) {
      this.remember(v);
      if (v.alive && v.seats[0] === me) {
        match.driving = true;
        this._drive(v, dt);
        match.driving = false;
      } else {
        const s = v.track.at(match.time);
        if (s) poseVehicle(v, s.v, dt);
        if (v.seats[0]) { v.driver = v.seats[0]; v.driver.cmd.fwd = v.throttle; }
      }
      for (const a of v.seats) if (a) this.seat(a);
    }
    // Zusammenstöße schieben das eigene Auto; den Schaden berechnet der Gastgeber
    if (me.vehicle) {
      this.quiet = true;
      this._separate();
      this.quiet = false;
    }
  }

  damage(v, amount, source) {
    const me = this.match.player;
    if (this.quiet || !v.alive || amount <= 0 || (source !== me && v.seats[0] !== me)) return;
    this.match.claimVehicle(v, amount, source === me);
  }
}

class RemoteMatch extends Match {
  constructor(world, snap) {
    super(world, { ...snap.options, seed: snap.seed, snap });
    this.outEvents = [];
    this.outActs = [];
    this.pending = new Map();
    this.claims = new Map();
    this.driving = false;
    this.urgent = false;

    Object.assign(this.bus, snap.bus);
    this.bus._place();
    this.bus.px = this.bus.x;
    this.bus.pz = this.bus.z;
    this.phase = snap.phase;
    this.time = snap.t;
    this.setZone(snap.zone);
    for (const p of snap.loot) { const e = unpackLoot(p); this.loot.items.set(e.id, e); }
    this.loot.chests = snap.chests.map(([id, x, y, z, rot, open]) => ({ id, x, y, z, rot, open }));
    this.loot.version++;
    this.loot.scatter = (items, x, y, z, radius = 0.9, noAuto = false) => this.ask('scatter', { items, x, y, z, radius, noAuto });
    for (const id of snap.glass) world.breakGlass(id);
    for (const [x, y, z, t] of snap.smokes) this.combat.addSmoke(x, y, z, t);
    this._ride();

    for (const type of OWN_EVENTS) {
      this.events.on(type, (e) => {
        if (e.actor !== this.player || this.applying) return;
        // Die eigene Granate fliegt hier nur zum Ansehen, die Explosion löst der Gastgeber aus
        if (type === 'throw') e.grenade.ghost = true;
        this.outEvents.push([type, pack(e, EVENTS[type])]);
        this.urgent = true;
      });
    }
  }

  _populate() {
    const { snap } = this.options;
    this.vehicles = new RemoteVehicles(this);
    for (const [type, color, p, hp] of snap.vehicles) {
      const v = this.vehicles.spawn(type, 0, 0, 0);
      v.color = color;
      v.track = vehicleTrack();
      poseVehicle(v, unpackVehicle(p), 0);
      this.vehicles.remember(v);
      v.hp = hp;
      v.alive = hp > 0;
    }
    this.teams = [];
    this.actors = snap.actors.map(([name, team, isBot, color, p, look, hp, shield, kills, placement, deathT, emote, downed]) => {
      const a = new Actor({ name, team, isBot, color });
      const s = unpackActor(p);
      a.mode = s.mode;
      a.track = actorTrack();
      a.alive = s.mode !== 'dead';
      poseActor(a, s);
      if (s.mode === 'vehicle' || s.mode === 'dead') [a.x, a.y, a.z] = s.v;
      if (a.mode === 'bus') a.yaw = snap.bus.yaw;
      a.px = a.x; a.py = a.y; a.pz = a.z; a.pyaw = a.yaw;
      applyLook(a, look);
      Object.assign(a, { hp, shield, placement, deathT, emote, emoteT: 6, downed });
      a.stats.kills = kills;
      (this.teams[team] ||= { id: team, members: [], placement: 0 }).members.push(a);
      return a;
    });
    snap.vehicles.forEach(([, , , , seats, driver], i) => {
      this.setSeats(this.vehicles.list[i], seats);
      this.vehicles.list[i].driver = this.actors[driver - 1] || null;
    });
    this.player = this.actors[snap.you - 1];
    this.humans = [this.player];
    applyInventory(this.player.inv, snap.inventory);
    this.player.cmd.yaw = this.player.yaw;
  }

  // ---------------------------------------------------------------- Meldungen an den Gastgeber

  ask(type, data) {
    this.outActs.push([type, pack(data)]);
    this.urgent = true;
    return true;
  }

  claimVehicle(v, amount, own) {
    const c = this.claims.get(v) || { amount: 0, own };
    c.amount += amount;
    c.own ||= own;
    this.claims.set(v, c);
  }

  act(a, action) {
    if (!a.alive || (a.downed && action.type !== 'ping')) return false;
    switch (action.type) {
      case 'pickup': {
        const e = this.loot.items.get(action.id);
        if (!e || a.mode !== 'ground' || dist2(a.x, a.z, e.x, e.z) > 3.4 || Math.abs(a.y - e.y) > 2.2) return false;
        if (!a.inv.hasRoom(e.item)) {
          this.events.emit('full', { actor: a });
          return false;
        }
        if (this.pending.get(e.id) > this.time) return false;
        this.pending.set(e.id, this.time + RETRY);
        return this.ask('pickup', { id: e.id });
      }
      case 'open':
        return this.ask('open', { id: action.id });
      case 'vehicle': {
        const v = this.vehicles.list[action.id];
        return !!v && a.mode === 'ground' && dist2(a.x, a.z, v.x, v.z) < 4.4 && this.vehicles.freeFor(a, v) && this.ask('enter', { vehicle: v });
      }
      case 'seat': {
        const other = a.vehicle?.seats[action.seat];
        return !!a.vehicle && action.seat !== a.seat && (!other || other.isBot) && this.ask('sit', { seat: action.seat });
      }
      case 'exit':
        if (a.mode !== 'vehicle') return false;
        this.vehicles.exit(a);
        return this.ask('exit', { x: a.x, y: a.y, z: a.z });
      default:
        return super.act(a, action);
    }
  }

  _ping(a, x, y, z, kind) {
    this.ask('ping', { x, y, z, kind });
  }

  heal(a, kind) {
    this.ask('heal', { kind });
  }

  revive(a, target) {
    this.ask('revive', { target });
  }

  noise() {}

  breakGlass(id, dx, dz) {
    if (!this.world.breakGlass(id)) return;
    const pane = this.world.glass[id];
    this.events.emit('glass', { pane, dx, dz });
    this.ask('glass', { pane, dx, dz });
  }

  /** Schaden entscheidet der Gastgeber; gemeldet wird nur, was diese Figur auslöst oder ihr selbst zustößt. */
  damage(a, amount, info) {
    if (!a.alive || amount <= 0) return;
    if (info.source === this.player || info.kind === 'crash' || (a === this.player && (info.kind === 'fall' || info.kind === 'vehicle'))) this.ask('hit', { target: a, amount, info });
  }

  // ---------------------------------------------------------------- Zustand vom Gastgeber

  setSeats(v, seats) {
    for (const a of v.seats) if (a) { a.vehicle = null; a.seat = -1; if (a.mode === 'vehicle') a.mode = 'ground'; }
    v.seats = seats.map((id) => this.actors[id - 1] || null);
    v.seats.forEach((a, i) => { if (a) { a.vehicle = v; a.seat = i; a.mode = 'vehicle'; a.stance = 0; } });
  }

  setZone([active, phase, shrinking, done, t, dps, x, z, r, fx, fz, fr, nx, nz, nr]) {
    Object.assign(this.zone, { active, phase, shrinking, done, t, dps, x, z, r, from: { x: fx, z: fz, r: fr }, next: { x: nx, z: nz, r: nr } });
    if (active && this.phase === 'bus') this.phase = 'play';
  }

  /** Zwischen zwei Meldungen läuft die Zone hier weiter; Phasenwechsel kommen vom Gastgeber. */
  _zone(dt) {
    const { zone: z } = this;
    if (!z.active || z.done) return;
    const p = ZONE_PHASES[z.phase];
    z.t = Math.min(z.t + dt, z.shrinking ? p.shrink : p.wait);
    if (!z.shrinking) return;
    const k = z.t / p.shrink;
    z.x = lerp(z.from.x, z.next.x, k);
    z.z = lerp(z.from.z, z.next.z, k);
    z.r = lerp(z.from.r, z.next.r, k);
  }

  /** Ein Schritt; time ist die nachgeführte Zeit des Gastgebers. */
  step(dt) {
    this.time = this.nextTime;
    for (const a of this.actors) { a.px = a.x; a.py = a.y; a.pz = a.z; a.pyaw = a.yaw; }
    if (this.bus.active) this.bus.step(dt);
    this._ride();
    for (const a of this.actors) {
      if (a === this.player) {
        if (a.alive) this._stepActor(a, dt);
        continue;
      }
      const s = a.track.at(this.time);
      if (s && a.mode !== 'vehicle' && a.alive && s.mode !== 'vehicle' && s.mode !== 'dead') a.mode = s.mode;
      if (s && a.mode !== 'bus' && (a.mode === 'vehicle' || s.mode !== 'vehicle')) poseActor(a, s);
      if (a.alive && a.mode !== 'bus') stepPuppet(this, a, dt);
    }
    this.vehicles.step(dt);
    this.combat.step(dt);
    this._zone(dt);
  }

  /** Wendet ein Ereignis des Gastgebers an und gibt es an Darstellung, Ton und Anzeige weiter. */
  apply(type, data) {
    const e = unpack(data, this);
    const a = e.actor;
    const me = this.player;
    switch (type) {
      case 'shot':
        a.sinceShot = 0;
        this.combat.pellets(a, e.kind, WEAPONS[e.kind], e.x, e.y, e.z, e.dir, 0.5 * DEG, true);
        break;
      case 'reload': if (a !== me) a.reloadT = a.reloadTotal = e.time; break;
      case 'reloadEnd': if (a !== me) a.reloadT = 0; break;
      case 'throwStart': a.throwT = 0.22; break;
      case 'throw':
        this.combat.grenades.push({ ...e.grenade, kind: e.kind, owner: a, ghost: true, px: e.grenade.x, py: e.grenade.y, pz: e.grenade.z });
        break;
      case 'smoke': this.combat.addSmoke(e.x, e.y, e.z); break;
      case 'emote': a.emote = e.emote; a.emoteT = 6; break;
      case 'useCancel': a.use = null; break;
      case 'glass': if (!e.pane || !this.world.breakGlass(e.pane.id)) return; break;
      case 'chest': if (!e.chest) return; e.chest.open = true; this.loot.version++; break;
      case 'hit':
        if (!e.target) return;
        if (e.target === me && e.info.kind !== 'zone') { me.use = null; me.emote = null; }
        break;
      case 'armorBreak': if (a === me) me.inv[e.part === 'head' ? 'helmet' : 'vest'] = null; break;
      case 'down': {
        const t = e.target;
        this._release(t);
        Object.assign(t, { downed: true, downT: this.time, helper: null, shield: 0, stance: 2, use: null, emote: null, reloadT: 0, throwT: 0, ads: 0, sprinting: false });
        break;
      }
      case 'revived':
        this._release(a);
        Object.assign(e.target, { downed: false, helper: null, stance: 1 });
        break;
      case 'reviveStart': a.reviving = { target: e.target, t: 0 }; e.target.helper = a; break;
      case 'reviveStop': this._release(a); break;
      case 'kill': this._fallen(e, data); break;
      case 'vehicleEnter': case 'vehicleExit': case 'seat': {
        const was = me.vehicle, seat = me.seat;
        this.setSeats(e.vehicle, data.seats);
        if (type === 'vehicleExit') {
          if (a === me && !was) return;                         // selbst ausgestiegen, längst erledigt
          Object.assign(a, { x: e.x, y: e.y, z: e.z, px: e.x, py: e.y, pz: e.z, vx: 0, vy: 0, vz: 0, grounded: false });
          a.track?.clear();
        }
        if (me.vehicle === e.vehicle && (was !== me.vehicle || seat !== me.seat)) { me.use = null; me.emote = null; me.reloadT = 0; }
        if (e.vehicle.seats[0] !== me) e.vehicle.track.clear();
        break;
      }
      case 'ping': this.pings.set(a.team, { ...e.ping, t: this.time }); break;
      case 'roster': Object.assign(a, { name: e.name, color: e.color, isBot: e.isBot }); break;
      case 'end': {
        this.phase = 'end';
        this.winner = e.team;
        if (e.team) {
          e.team.placement = 1;
          for (const m of e.team.members) { m.placement = 1; if (m.alive) m.stats.time = this.time; }
        }
        break;
      }
      default:
    }
    this.applying = true;
    this.events.emit(type, type === 'ping' ? { actor: a, ping: this.pings.get(a.team) } : e);
    this.applying = false;
  }

  /** Beendet das Aufhelfen, ohne es zu melden. */
  _release(a) {
    if (a.reviving?.target.helper === a) a.reviving.target.helper = null;
    a.reviving = null;
  }

  _fallen(e, data) {
    const { target: a, killer, info } = e;
    this._release(a);
    a.alive = false;
    a.downed = false;
    a.hp = 0;
    a.deathT = this.time;
    a.stats.time = this.time;
    a.killedBy = killer;
    a.killInfo = info;
    a.mode = 'dead';
    a.use = null;
    if (killer) killer.stats.kills = data.kills;
    if (a === this.player) a.inv.drainAll();
    else if (a.track) { a.track.clear(); Object.assign(a, { x: data.x, y: data.y, z: data.z }); }
    const team = this.teams[a.team];
    if (!team.members.some((m) => m.alive)) {
      team.placement = this.aliveTeams + 1;
      for (const m of team.members) m.placement = team.placement;
    }
    e.alive = this.aliveCount;
  }
}

export class RemoteSession extends LocalSession {
  /** send(msg) verschickt eine Nachricht an den Gastgeber. */
  constructor(world, snap, send) {
    super(world, null, new RemoteMatch(world, snap));
    this.send = send;
    this.clock = new NetClock();
    this.clock.receive(snap.t);
    this.match.nextTime = snap.t;
    this.queue = [];
    this.time = 0;
    this.sinceSend = 0;
    this.heard = performance.now();
    this.inventory = '';
    this._setMe(snap.me);
  }

  /** Sekunden seit der letzten Nachricht des Gastgebers. */
  get silence() {
    return (performance.now() - this.heard) / 1000;
  }

  receive([, t, actors, looks, vehicles, loot, zone, events, me, gifts]) {
    const { match } = this;
    this.heard = performance.now();
    this.clock.receive(t);
    for (const p of actors) {
      const a = match.actors[p[0] - 1], s = unpackActor(p.slice(1, 10));
      if (!a || a === this.player || !s) continue;
      a.track.push(t, s);
      if (a.alive) { a.hp = p[10]; a.shield = p[11]; }
    }
    for (const [id, ...look] of looks) if (id !== this.player.id) applyLook(match.actors[id - 1], look);
    for (const p of vehicles) {
      const v = match.vehicles.list[p[0]], s = unpackVehicle(p.slice(1, 12));
      if (!v || !s) continue;
      if (v.seats[0] !== this.player) v.track.push(t, { v: s });
      v.hp = p[12];
      if (v.hp <= 0) v.alive = false;
    }
    for (const l of loot) {
      if (Array.isArray(l)) { const e = unpackLoot(l); match.loot.items.set(e.id, e); } else { match.loot.items.delete(l); match.pending.delete(l); }
    }
    if (loot.length) match.loot.version++;
    if (zone) match.setZone(zone);
    for (const [type, data] of events) this.queue.push({ t, type, data });
    if (me) this._setMe(me);
    // Zugeteilte Beute; passt sie inzwischen nicht mehr hinein, landet sie wieder am Boden
    for (const [, item] of gifts) {
      const p = this.player;
      if (p.alive && !match.stow(p, item, p.x, p.y, p.z)) match.loot.scatter([item], p.x, p.y, p.z, 0.4, true);
    }
  }

  _setMe([hp, shield, boost, vest, vestLeft, helmet, helmetLeft, kills, damage, taken, hits, headshots, longest, healed]) {
    const p = this.player;
    if (p.alive) Object.assign(p, { hp, shield, boost });
    if (p.inv.vest?.uid === vest) p.inv.vest.durability = vestLeft;
    if (p.inv.helmet?.uid === helmet) p.inv.helmet.durability = helmetLeft;
    Object.assign(p.stats, { kills, damage, taken, hits, headshots, longest, healed });
  }

  advance(dt) {
    const { match } = this;
    this.goal = Math.max(match.time, this.clock.advance(dt));
    this.stepsLeft = Math.max(1, Math.floor(Math.min(this.acc + dt, TICK * 5) / TICK));
    const alpha = super.advance(dt);
    while (this.queue.length && this.queue[0].t <= match.time) {
      const { type, data } = this.queue.shift();
      match.apply(type, data);
    }
    this.time += dt;
    this.sinceSend += dt;
    if (this.sinceSend >= SEND || (match.urgent && this.sinceSend >= URGENT)) this._report();
    return alpha;
  }

  /** Verteilt den Fortschritt der Netzuhr gleichmäßig auf die Schritte dieses Bildes. */
  prepare() {
    const { match } = this;
    match.nextTime = lerp(match.time, this.goal, 1 / Math.max(1, this.stepsLeft--));
  }

  /** Lage, Ereignisse und Anfragen der eigenen Figur an den Gastgeber. */
  _report() {
    this.sinceSend = 0;
    const { match, player: p } = this;
    match.urgent = false;
    for (const [v, { amount, own }] of match.claims) match.outActs.push(['vehicleHit', pack({ vehicle: v, amount, own })]);
    match.claims.clear();
    const inv = JSON.stringify(packInventory(p.inv));
    const news = inv !== this.inventory;
    this.inventory = inv;
    const driving = p.vehicle && p.seat === 0 ? [p.vehicle.id, ...packVehicle(p.vehicle)] : 0;
    this.send(['c', Math.round(this.time * 1000) / 1000, packActor(p), driving, match.outEvents.splice(0), match.outActs.splice(0), news ? packInventory(p.inv) : 0]);
  }
}
