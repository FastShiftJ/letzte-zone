// Sitzung des Gastgebers: rechnet die maßgebliche Partie, führt die Figuren der Mitspieler nach und verteilt
// Lagemeldungen (etwa 10 je Sekunde) und Ereignisse. Mitspieler melden Bewegung, Schüsse und Treffer ihrer
// eigenen Figur; über Beute, Schaden, Zone, Bots und Fahrzeugplätze entscheidet allein dieser Rechner.
import { ITEMS, WEAPONS } from '../config.js';
import { DEG, dist2 } from '../core/math.js';
import { gunStats } from '../sim/inventory.js';
import {
  applyInventory, cleanItem, EVENTS, OWN_EVENTS, pack, packActor, packInventory, packLook, packLoot, packVehicle, unpack, unpackActor, unpackVehicle,
} from './codec.js';
import { actorTrack, NetClock, poseActor, poseVehicle, stepPuppet, vehicleTrack } from './puppet.js';
import { LocalSession } from './session.js';

const SEND = 0.1;                // Sekunden zwischen zwei Lagemeldungen
const URGENT = 0.045;            // schneller, wenn etwas passiert ist
const NEAR = 260;                // weiter entfernte Figuren werden nur in jeder dritten Meldung geschickt
const ON_FOOT = ['bus', 'fall', 'chute', 'ground'];

/** Ein Mitspieler aus Sicht des Gastgebers; bewegt dessen Figur in der Partie. */
class Peer {
  constructor(session, id, actor) {
    this.session = session;
    this.id = id;
    this.actor = actor;
    this.clock = new NetClock();
    this.track = actorTrack();
    this.vehicleTrack = vehicleTrack();
    this.queue = [];
    this.gifts = [];
    this.me = '';
    this.seen = performance.now();
    actor.remote = this;
  }

  receive([, t, state, vehicle, events, acts, inventory]) {
    this.seen = performance.now();
    const { actor: a, session } = this;
    if (!Number.isFinite(t) || !a.alive) return;
    this.clock.receive(t);
    const s = unpackActor(state);
    if (s) {
      this.latest = s;
      this.track.push(t, s);
    }
    const v = vehicle && a.mode === 'vehicle' && a.seat === 0 && vehicle[0] === a.vehicle.id && unpackVehicle(vehicle.slice(1));
    if (v) this.vehicleTrack.push(t, { v });
    if (inventory) applyInventory(a.inv, inventory);
    for (const [type, data] of events || []) this.queue.push({ t, type, data });
    for (const [type, data] of acts || []) session.request(this, type, unpack(data, session.match));
  }

  /** Ein Simulationsschritt der nachgeführten Figur. */
  drive(a, dt) {
    const { match } = this.session;
    const now = this.clock.t ?? 0;
    const s = this.track.at(now);
    if (s) {
      if (a.mode !== 'vehicle' && ON_FOOT.includes(s.mode)) a.mode = s.mode;
      if (a.mode !== 'bus') poseActor(a, s);
    }
    while (this.queue.length && this.queue[0].t <= now) this._replay(this.queue.shift());
    stepPuppet(match, a, dt);
  }

  driveVehicle(v, dt) {
    const s = this.vehicleTrack.at(this.clock.t ?? 0);
    if (s) poseVehicle(v, s.v, dt);
    else v.vx = v.vz = v.speed = 0;
  }

  /** Spielt ein gemeldetes Ereignis der eigenen Figur in der Partie nach. */
  _replay({ type, data }) {
    const { session, actor: a } = this;
    const { match } = session;
    if (!OWN_EVENTS.includes(type)) return;
    const e = { ...unpack(data, match), actor: a };
    if (type === 'shot') {
      if (!WEAPONS[e.kind]?.pellets || !e.dir) return;
      a.sinceShot = 0;
      match.combat.pellets(a, e.kind, WEAPONS[e.kind], e.x, e.y, e.z, e.dir, 0.5 * DEG, true);
      match.noise(e.x, e.y, e.z, WEAPONS[e.kind].loudness, a, 'shot');
    } else if (type === 'reload') {
      a.reloadT = a.reloadTotal = Math.min(8, e.time);
      match.noise(a.x, a.y, a.z, 14, a, 'reload');
    } else if (type === 'reviveStart') {
      if (a.downed || !e.target?.downed || e.target.helper || e.target.team !== a.team) return;
      a.reviving = { target: e.target, t: 0 };
      e.target.helper = a;
    } else if (type === 'reviveStop') {
      if (a.reviving?.target.helper === a) a.reviving.target.helper = null;
      a.reviving = null;
    } else if (type === 'reloadEnd') a.reloadT = 0;
    else if (type === 'throwStart') a.throwT = 0.22;
    else if (type === 'emote') {
      a.emote = e.emote;
      a.emoteT = 6;
    } else if (type === 'throw') {
      const g = e.grenade;
      if (!['frag', 'smoke'].includes(e.kind) || !g || !Number.isFinite(g.x + g.y + g.z + g.vx + g.vy + g.vz + g.fuse) || dist2(g.x, g.z, a.x, a.z) > 12) return;
      e.grenade = { ...g, kind: e.kind, owner: a, ghost: false, fuse: Math.min(4, g.fuse), id: ++match.combat.serial, px: g.x, py: g.y, pz: g.z };
      match.combat.grenades.push(e.grenade);
    }
    session.origin = this;
    match.events.emit(type, e);
    session.origin = null;
  }
}

export class HostSession extends LocalSession {
  /** options.people nennt alle Menschen (Gastgeber zuerst), ids die zugehörigen Nummern im Raum. send(id, text) verschickt. */
  constructor(world, options, ids, send) {
    super(world, options);
    this.sendText = send;
    this.peers = new Map();
    this.events = [];
    this.origin = null;
    this.match.loot.log = [];
    this.sentActors = new Map();
    this.sentVehicles = new Map();
    this.sentLooks = new Map();
    this.sinceSend = 0;
    this.round = 0;
    this.zoneT = 0;
    for (const [type, fields] of Object.entries(EVENTS)) this.match.events.on(type, (e) => this._tap(type, e, fields));
    ids.forEach((id, i) => this.peers.set(id, new Peer(this, id, this.match.actors[i + 1])));
  }

  // ---------------------------------------------------------------- Teilnehmer

  /** Nimmt jemanden in die laufende Partie auf; dafür macht ein Bot Platz. Liefert false, wenn keiner frei ist. */
  add(id, name, color) {
    const { match } = this;
    if (match.phase === 'end') return false;
    const bots = match.actors.filter((a) => a.alive && a.isBot && !a.downed);
    const actor = bots.find((a) => a.team === this.player.team) || bots.find((a) => match.teams[a.team].members.some((m) => !m.isBot && m.alive)) || bots[0];
    if (!actor) return false;
    match.adopt(actor, name, color);
    if (actor.vehicle?.claim === actor) actor.vehicle.claim = null;
    this.peers.set(id, new Peer(this, id, actor));
    return true;
  }

  /** Ein Bot spielt für jemanden weiter, der gegangen ist. */
  remove(id) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    peer.actor.remote = null;
    if (peer.actor.alive && this.match.phase !== 'end') this.match.release(peer.actor);
  }

  /** Vollständiger Zustand für einen Mitspieler, der gerade beitritt. */
  snapshot(id, extra) {
    const { match } = this;
    const you = this.peers.get(id).actor;
    const { bus, zone, options } = match;
    return {
      ...extra,
      options: { mode: options.mode, difficulty: options.difficulty, players: options.players },
      seed: match.seed,
      you: you.id,
      t: match.time,
      phase: match.phase,
      bus: { dx: bus.dx, dz: bus.dz, yaw: bus.yaw, sx: bus.sx, sz: bus.sz, t: bus.t, active: bus.active },
      zone: packZone(zone),
      actors: match.actors.map((a) => [a.name, a.team, a.isBot, a.color, packActor(a), packLook(a), a.hp, a.shield, a.stats.kills, a.placement, a.deathT, a.emote, a.downed]),
      vehicles: match.vehicles.list.map((v) => [v.type, v.color, packVehicle(v), v.hp, v.seats.map((s) => (s ? s.id : 0)), v.driver ? v.driver.id : 0]),
      loot: [...match.loot.items.values()].map(packLoot),
      chests: match.loot.chests.map((c) => [c.id, c.x, c.y, c.z, c.rot, c.open]),
      glass: match.world.glass.filter((g) => g.broken).map((g) => g.id),
      smokes: match.combat.smokes.map((s) => [s.x, s.y - 1.2, s.z, s.t]),
      inventory: packInventory(you.inv),
      me: this._me(you),
    };
  }

  // ---------------------------------------------------------------- Anfragen der Mitspieler

  /** Prüft und erledigt eine Anfrage. Verweise in q sind bereits aufgelöst. */
  request(peer, type, q) {
    const { match } = this;
    const a = peer.actor;
    if (!a.alive || (a.downed && !['hit', 'vehicleHit', 'glass', 'ping'].includes(type))) return;
    // Für Reichweiten zählt die neueste gemeldete Lage, nicht die geglättete
    if (peer.latest && a.mode === 'ground' && peer.latest.mode === 'ground') [a.x, a.y, a.z] = peer.latest.v;
    switch (type) {
      case 'hit': {
        if (!q.target || !Number.isFinite(q.amount) || !q.info) return;
        const { info } = q;
        if (q.target === a || info.kind === 'crash') {
          // Sturz und Unfall der eigenen Figur oder der Mitfahrer
          if (q.target !== a && q.target.vehicle !== a.vehicle) return;
          match.damage(q.target, q.amount, { ...info, source: info.source === a ? null : info.source });
          return;
        }
        const limit = this._limit(a, info.kind);
        if (limit) match.damage(q.target, Math.min(q.amount, limit), { ...info, source: a });
        return;
      }
      case 'vehicleHit':
        if (q.vehicle && Number.isFinite(q.amount) && q.amount < 2000) match.vehicles.damage(q.vehicle, q.amount, q.own ? a : null);
        return;
      case 'glass':
        if (q.pane) match.breakGlass(q.pane.id, q.dx, q.dz);
        return;
      case 'pickup': {
        const e = match.loot.items.get(q.id);
        if (!e || a.mode !== 'ground' || dist2(a.x, a.z, e.x, e.z) > 5 || Math.abs(a.y - e.y) > 3) return;
        match.loot.remove(e.id);
        peer.gifts.push([e.id, e.item]);
        this.sinceSend = SEND;
        return;
      }
      case 'scatter': {
        const items = (q.items || []).slice(0, 40).map(cleanItem).filter(Boolean);
        if (items.length && dist2(a.x, a.z, q.x, q.z) < 8) match.loot.scatter(items, q.x, q.y, q.z, Math.min(2, q.radius || 0.4), !!q.noAuto);
        return;
      }
      case 'heal':
        if (ITEMS[q.kind]?.type === 'heal') match.heal(a, q.kind);
        return;
      case 'revive':
        a.reviving = null;
        if (q.target?.team === a.team && q.target !== a && dist2(a.x, a.z, q.target.x, q.target.z) < 5) match.revive(a, q.target);
        return;
      case 'open':
        match.act(a, { type: 'open', id: q.id });
        return;
      case 'enter':
        if (q.vehicle && match.act(a, { type: 'vehicle', id: q.vehicle.id })) peer.vehicleTrack.clear();
        return;
      case 'sit':
        if (match.act(a, { type: 'seat', seat: q.seat })) peer.vehicleTrack.clear();
        return;
      case 'exit': {
        const v = a.vehicle;
        if (!v || dist2(q.x, q.z, v.x, v.z) > 25) return;
        v.seats[a.seat] = null;
        Object.assign(a, { mode: 'ground', vehicle: null, seat: -1, x: q.x, y: q.y, z: q.z });
        peer.vehicleTrack.clear();
        peer.track.clear();
        match.events.emit('vehicleExit', { actor: a, vehicle: v });
        return;
      }
      case 'ping':
        if (Number.isFinite(q.x + q.y + q.z)) match._ping(a, q.x, q.y, q.z, ['move', 'enemy', 'loot'].includes(q.kind) ? q.kind : 'move');
        break;
      default:
    }
  }

  /** Höchster Schaden, den eine Waffe aus dem Besitz dieser Figur mit einer Kugel anrichten kann. */
  _limit(a, kind) {
    if (kind === 'fists') return WEAPONS.fists.damage * (WEAPONS.fists.head || 1) * 1.05;
    const own = [...a.inv.weapons, ...a.inv.slots].filter((w) => w?.kind === kind);
    if (!own.length || !WEAPONS[kind]) return 0;
    return Math.max(...own.map((w) => gunStats(w).damage)) * WEAPONS[kind].head * 1.05;
  }

  // ---------------------------------------------------------------- Verteilung

  _tap(type, e, fields) {
    if (!this.peers.size) return;
    const data = pack(e, fields);
    if (type === 'kill') Object.assign(data, { x: e.target.x, y: e.target.y, z: e.target.z, kills: e.killer?.stats.kills });
    if (type.startsWith('vehicle') || type === 'seat') {
      const v = e.vehicle || e.actor.vehicle;
      Object.assign(data, { vehicle: v.id, seats: v.seats.map((s) => (s ? s.id : 0)), x: e.actor.x, y: e.actor.y, z: e.actor.z });
    }
    this.events.push({ skip: this.origin?.id, item: [type, data] });
    // Was ein Mitspieler unmittelbar spürt, geht schneller hinaus
    if ((type === 'hit' && (e.target.remote || e.source?.remote)) || type.startsWith('vehicle') || type === 'seat' || type === 'down' || type === 'revived') this.sinceSend = Math.max(this.sinceSend, SEND - URGENT);
  }

  _me(a) {
    const { inv, stats: s } = a;
    const r = (v) => Math.round(v * 10) / 10;
    return [r(a.hp), r(a.shield), Math.ceil(a.boost), inv.vest?.uid || 0, r(inv.vest?.durability || 0), inv.helmet?.uid || 0, r(inv.helmet?.durability || 0),
      s.kills, r(s.damage), r(s.taken), s.hits, s.headshots, r(s.longest), r(s.healed)];
  }

  advance(dt) {
    for (const p of this.peers.values()) p.clock.advance(dt);
    const alpha = super.advance(dt);
    this.sinceSend += dt;
    this.zoneT -= dt;
    if (this.sinceSend >= SEND) this._distribute();
    return alpha;
  }

  _distribute() {
    this.sinceSend = 0;
    this.round++;
    const { match } = this;
    const loot = match.loot.log.map((l) => (l[0] === '+' ? packLoot(l[1]) : l[1]));
    match.loot.log.length = 0;
    const events = this.events;
    this.events = [];
    if (!this.peers.size) return;

    const changed = (cache, key, value) => {
      const s = JSON.stringify(value);
      if (cache.get(key) === s) return false;
      cache.set(key, s);
      return true;
    };
    const people = match.humans;
    const watching = people.some((h) => !h.alive);
    const actors = [], looks = [];
    for (const a of match.actors) {
      if (!a.alive) continue;
      if ((this.round + a.id) % 3 && !watching && !people.some((h) => dist2(h.x, h.z, a.x, a.z) < NEAR)) continue;
      const p = [a.id, ...packActor(a), Math.ceil(a.hp), Math.ceil(a.shield)];
      if (changed(this.sentActors, a.id, p)) actors.push(p);
      const l = [a.id, ...packLook(a)];
      if (changed(this.sentLooks, a.id, l)) looks.push(l);
    }
    const vehicles = [];
    for (const v of match.vehicles.list) {
      const p = [v.id, ...packVehicle(v), Math.ceil(v.hp)];
      if (changed(this.sentVehicles, v.id, p)) vehicles.push(p);
    }
    let zone = 0;
    const { phase, shrinking, active, done } = match.zone;
    if (this.zoneT <= 0 || changed(this.sentLooks, 'zone', [phase, shrinking, active, done])) {
      this.zoneT = 2;
      zone = packZone(match.zone);
    }
    const shared = JSON.stringify([Math.round(match.time * 1000) / 1000, actors, looks, vehicles, loot, zone]).slice(1, -1);
    for (const p of this.peers.values()) {
      const me = JSON.stringify(this._me(p.actor));
      const own = events.filter((e) => e.skip !== p.id).map((e) => e.item);
      this.sendText(p.id, `["u",${shared},${JSON.stringify(own)},${me === p.me ? 0 : me},${JSON.stringify(p.gifts.splice(0))}]`);
      p.me = me;
    }
  }
}

const packZone = (z) => [z.active, z.phase, z.shrinking, z.done, z.t, z.dps, z.x, z.z, z.r, z.from.x, z.from.z, z.from.r, z.next.x, z.next.z, z.next.r].map((v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v));
