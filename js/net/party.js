// Gruppe: verbindet den Raum im Netz mit Lobby und Partie. Der Gastgeber verwaltet Teilnehmer, Vorgaben und Start,
// Mitspieler folgen ihm. Die Vorgaben eines Raums gelten nur für diesen und werden nicht gespeichert.
//   Mitspieler → Gastgeber: hi {v,name,color} · me {name,color} · in · out · c … (Lage)
//   Gastgeber → Mitspieler: lobby {players,options,running,fallen} · start Zustand · stop · no Text · u … (Lage)
import { DIFFICULTY, OUTFIT_COLORS, TEAM_MODES } from '../config.js';
import { Emitter } from '../core/emitter.js';
import { settings } from '../core/settings.js';
import { worldMark } from './codec.js';
import { HostSession } from './hostSession.js';
import { RemoteSession } from './remoteSession.js';
import { ClientRoom, HostRoom } from './room.js';

const SILENT_PEER = 25;          // Sekunden ohne Lebenszeichen, nach denen ein Mitspieler als gegangen gilt
const SILENT_HOST = 20;
const VERSION_TEXT = 'Eure Spielversionen unterscheiden sich. Ladet beide die Seite neu und versucht es noch einmal.';

const cleanName = (n) => String(n ?? '').replace(/[\p{C}]/gu, '').trim().slice(0, 16) || 'Spieler';
const cleanColor = (c) => (OUTFIT_COLORS.some((o) => o.hex === c) ? c : OUTFIT_COLORS[0].hex);

/** Ereignisse: change · start {snapshot} · stop · notice {text} · lost {text} */
export class Party extends Emitter {
  constructor(world) {
    super();
    this.world = world;
    this._reset();
    this.error = '';
    this.lastCode = '';
  }

  _reset() {
    this.role = null;            // null | 'host' | 'client'
    this.busy = null;            // 'host' | 'join' während des Verbindungsaufbaus
    this.room = null;
    this.players = [];           // [{ id, name, color }], Gastgeber zuerst
    this.options = null;
    this.running = false;
    this.session = null;
    this.fallen = [];            // wer in der laufenden Partie schon ausgeschieden ist
  }

  get active() { return !!this.role; }
  get code() { return this.room?.code || ''; }
  get id() { return this.room?.id ?? 0; }
  get link() { return `${location.origin}${location.pathname}?room=${this.code}`; }
  get others() { return this.players.filter((p) => p.id !== this.id); }

  // ---------------------------------------------------------------- Verbindung

  async host(code = null) {
    const room = await this._connect('host', () => HostRoom.create(code));
    if (!room) return;
    const { difficulty, players, daytime, mode } = settings.values;
    this.options = { mode: mode === 'solo' ? 'squad' : mode, difficulty, players, daytime };
    this.players = [{ id: 0, name: cleanName(settings.get('name')), color: cleanColor(settings.get('color')) }];
    room.on('close', ({ id }) => this._gone(id));
    room.on('message', ({ id, msg }) => this._fromClient(id, msg));
    this.emit('change');
  }

  async join(code) {
    const room = await this._connect('join', () => ClientRoom.join(code));
    if (!room) return;
    room.on('message', ({ msg }) => this._fromHost(msg));
    room.send(['hi', { v: worldMark(this.world), name: settings.get('name'), color: settings.get('color') }]);
    this.emit('change');
  }

  async _connect(kind, open) {
    this.leave();
    this.error = '';
    this.busy = kind;
    const ticket = this.ticket = {};
    this.emit('change');
    let room = null, error = '';
    try {
      room = await open();
    } catch (err) {
      error = err.message;
    }
    // Zwischendurch abgebrochen: die späte Verbindung gleich wieder schließen
    if (this.ticket !== ticket) { room?.destroy(); return null; }
    this.busy = null;
    if (!room) {
      this.error = error;
      this.emit('change');
      return null;
    }
    this.role = kind === 'host' ? 'host' : 'client';
    this.room = room;
    this.lastCode = room.code;
    room.on('lost', ({ reason }) => this._lost(reason));
    return room;
  }

  /** Raum verlassen oder schließen; bricht auch einen laufenden Verbindungsaufbau ab. */
  leave() {
    this.ticket = null;
    clearTimeout(this.meTimer);
    this.room?.destroy();
    this._reset();
  }

  _lost(reason) {
    const host = this.role === 'host';
    const text = reason === 'hostleft' ? 'Der Gastgeber hat den Raum verlassen.'
      : host ? 'Die Verbindung zum Vermittler ist abgerissen, der Raum ist geschlossen.' : 'Die Verbindung zum Gastgeber ist abgerissen.';
    // Der Gastgeber spielt eine laufende Partie allein weiter, für die anderen übernehmen Bots
    if (host && this.session) for (const id of [...this.session.peers.keys()]) this.session.remove(id);
    this.leave();
    this.error = text;
    this.emit('lost', { text, host });
  }

  // ---------------------------------------------------------------- Eigene Angaben

  /** Name oder Farbe geändert; kurz warten, damit nicht jeder Buchstabe verschickt wird. */
  updateMe() {
    if (!this.active) return;
    clearTimeout(this.meTimer);
    this.meTimer = setTimeout(() => {
      if (!this.active) return;
      const me = { name: settings.get('name'), color: settings.get('color') };
      if (this.role === 'client') this.room.send(['me', me]);
      else this._person(0, me);
    }, 250);
  }

  setOption(name, value) {
    this.options[name] = value;
    this._share();
  }

  // ---------------------------------------------------------------- Gastgeber

  _person(id, { name, color }) {
    const p = this.players.find((q) => q.id === id);
    let wish = cleanName(name);
    // Gleiche Namen unterscheidbar machen
    for (let n = 2; this.players.some((q) => q !== p && q.name === wish); n++) wish = `${cleanName(name).slice(0, 14)} ${n}`;
    if (p) Object.assign(p, { name: wish, color: cleanColor(color) });
    else this.players.push({ id, name: wish, color: cleanColor(color) });
    this._share();
  }

  _share() {
    this.room.broadcast(['lobby', { players: this.players, options: this.options, running: this.running, fallen: this.fallen }]);
    this.emit('change');
  }

  _fromClient(id, msg) {
    if (!Array.isArray(msg)) return;
    const [type, data] = msg;
    const known = this.players.some((p) => p.id === id);
    if (type === 'c') this.session?.peers.get(id)?.receive(msg);
    else if (type === 'hi' && !known) {
      if (data?.v !== worldMark(this.world)) {
        this.room.send(id, ['no', VERSION_TEXT]);
        setTimeout(() => this.room?.kick(id), 600);
        return;
      }
      this._person(id, data);
      this._admit(id);
    } else if (!known) return;
    else if (type === 'me' && data) this._person(id, data);
    else if (type === 'in') this._admit(id);
    else if (type === 'out') this._retire(id);
  }

  _gone(id) {
    if (!this.players.some((p) => p.id === id)) return;
    this._retire(id);
    this.fallen = this.fallen.filter((f) => f !== id);
    this.players = this.players.filter((p) => p.id !== id);
    this._share();
  }

  /** Nimmt jemanden in die laufende Partie auf, sofern noch ein Bot Platz machen kann. */
  _admit(id) {
    const s = this.session;
    if (!s || s.peers.has(id) || this.fallen.includes(id)) return;
    const { name, color } = this.players.find((p) => p.id === id);
    if (s.add(id, name, color)) this._sendStart(id);
  }

  /** Jemand verlässt die Partie, bleibt aber vielleicht im Raum. */
  _retire(id) {
    const peer = this.session?.peers.get(id);
    if (!peer) return;
    if (!peer.actor.alive) this.fallen.push(id);
    this.session.remove(id);
    this._share();
  }

  _sendStart(id) {
    this.room.send(id, ['start', this.session.snapshot(id, { scene: this.scene() })]);
  }

  /** Startet eine Partie für alle im Raum. scene() liefert die Tageszeit für den Beitritt. */
  launch(scene) {
    const ids = this.others.map((p) => p.id);
    const { mode, difficulty, players } = this.options;
    const people = this.players.map(({ name, color }) => ({ name, color }));
    const { room } = this;
    this.scene = scene;
    this.fallen = [];
    this.running = true;
    this.session = new HostSession(this.world, { mode, difficulty, players, people }, ids, (id, text) => room.sendText(id, text));
    return this.session;
  }

  /** Verschickt den Startzustand, nachdem die Darstellung die Tageszeit festgelegt hat. */
  announce() {
    for (const id of this.session.peers.keys()) this._sendStart(id);
    this._share();
  }

  // ---------------------------------------------------------------- Mitspieler

  _fromHost(msg) {
    if (!Array.isArray(msg)) return;
    const [type, data] = msg;
    if (type === 'u') this.session?.receive(msg);
    else if (type === 'lobby') {
      Object.assign(this, { players: data.players, options: data.options, running: data.running, fallen: data.fallen });
      this.emit('change');
    } else if (type === 'start') {
      const { room } = this;
      this.session = new RemoteSession(this.world, data, (m) => room.send(m));
      this.running = true;
      this.emit('start', { session: this.session, scene: data.scene });
    } else if (type === 'stop') {
      this.running = false;
      this.session = null;
      this.emit('stop');
    } else if (type === 'no') {
      this.leave();
      this.error = String(data);
      this.emit('lost', { text: this.error });
    }
  }

  /** In die laufende Partie einsteigen. */
  enter() {
    this.room.send(['in']);
  }

  // ---------------------------------------------------------------- Partie

  /** Partie beenden: Beim Gastgeber ist sie für alle vorbei, Mitspieler verlassen nur sie, nicht den Raum. */
  quit() {
    if (!this.session) return;
    this.session = null;
    if (this.role === 'client') { this.room.send(['out']); return; }
    this.running = false;
    this.fallen = [];
    this.room.broadcast(['stop']);
    this._share();
  }

  /** Überwacht während der Partie, ob alle noch antworten. */
  watch() {
    const s = this.session;
    if (!s) return;
    if (this.role === 'client') {
      if (s.silence > SILENT_HOST) this._lost('silent');
      else if (s.silence > 2) this.emit('notice', { text: 'Verbindung zum Gastgeber stockt' });
      return;
    }
    for (const [id, p] of s.peers) {
      if (performance.now() - p.seen < SILENT_PEER * 1000) continue;
      this.room.kick(id);
      this._gone(id);
    }
  }
}

/** Lesbare Zusammenfassung der Vorgaben für Mitspieler. */
export const describe = (o) => `${TEAM_MODES[o.mode].name} · ${o.players} Teilnehmer · Gegner ${DIFFICULTY[o.difficulty].name}`;
