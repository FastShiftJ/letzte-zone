// Raum: Verbindungsaufbau von Gastgeber und Mitspieler, Zerlegung großer Nachrichten und verständliche Fehler.
// Darüber laufen Spielnachrichten als JSON-Listen, darunter das Protokoll des Vermittlers.
import { Emitter } from '../core/emitter.js';
import { RelaySocket } from './relaySocket.js';

const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const TOTAL_MS = 16000;
const TRIES = 6;
const FRAME = 60000;
const PIECE = 28000;

export class NetError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function randomCode() {
  let code;
  do {
    // Verwerfen statt Teilen mit Rest, damit alle Zeichen gleich häufig sind
    code = '';
    while (code.length < 4) {
      const [v] = crypto.getRandomValues(new Uint8Array(1));
      if (v < 252) code += CHARS[v % 36];
    }
  } while (code === 'PING');
  return code;
}

export const cleanCode = (text) => String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);

/** Läuft unter dieser Adresse der Vermittler? Er antwortet auf den Prüfaufruf mit 404 und dem Text „Not found“. */
export async function relayRunning(base = location.origin) {
  try {
    const res = await fetch(`${base}/api/room/PING`, { cache: 'no-store' });
    return res.status === 404 && (await res.text()).trim() === 'Not found';
  } catch {
    return false;
  }
}

async function explain(reason) {
  if (reason === 'nohost') return new NetError('nohost', 'Raum nicht gefunden. Der Gastgeber hat ihn geschlossen oder der Code stimmt nicht.');
  if (reason === 'full') return new NetError('full', 'Raum ist voll. Es können höchstens vier Personen mitspielen.');
  if (reason === 'taken') return new NetError('taken', 'Gerade ist kein freier Raumcode zu bekommen. Versuche es noch einmal.');
  if (await relayRunning()) return new NetError('blocked', 'Der Vermittler läuft, aber die Verbindung kam nicht zustande. Versuche es noch einmal.');
  if (navigator.onLine === false) return new NetError('offline', 'Keine Internetverbindung.');
  return new NetError('norelay', 'Vermittler nicht erreichbar. Mehrspieler gibt es nur auf der Adresse, auf der auch der Cloudflare-Worker läuft.');
}

/** Zerlegt einen Text, sodass jede Vermittlernachricht unter der Größengrenze bleibt. */
export function* frames(text, wrap, id) {
  const whole = wrap(text);
  if (whole.length <= FRAME) {
    yield whole;
    return;
  }
  const pieces = [];
  let size = PIECE;
  for (let i = 0; i < text.length;) {
    let part = text.slice(i, i + size);
    // Anführungszeichen verlängern sich beim Verpacken; dann kleinere Stücke nehmen
    while (JSON.stringify(part).length > FRAME - 200) {
      size = Math.floor(size / 2);
      part = text.slice(i, i + size);
    }
    pieces.push(part);
    i += part.length;
  }
  for (let i = 0; i < pieces.length; i++) yield wrap(`#${id}/${i}/${pieces.length}|${pieces[i]}`);
}

/** Setzt zerlegte Nachrichten eines Absenders wieder zusammen. */
export class Assembler {
  constructor() {
    this.parts = [];
    this.id = '';
  }

  /** Liefert den vollständigen Text oder null, solange noch Teile fehlen. */
  push(text) {
    if (text[0] !== '#') return text;
    const bar = text.indexOf('|');
    const [id, index, total] = text.slice(1, bar).split('/');
    if (id !== this.id) { this.id = id; this.parts = []; }
    this.parts[+index] = text.slice(bar + 1);
    if (this.parts.length < +total || this.parts.includes(undefined)) return null;
    const out = this.parts.join('');
    this.parts = [];
    this.id = '';
    return out;
  }
}

/** Baut eine Verbindung auf und liefert { socket, id } nach der Begrüßung. */
function connect(code, role, deadline) {
  return new Promise((resolve, reject) => {
    const socket = new RelaySocket(code, role);
    const end = (fn, value) => {
      clearTimeout(timer);
      socket.onmessage = socket.onerror = socket.onclose = null;
      fn(value);
    };
    const timer = setTimeout(() => { end(reject, 'timeout'); socket.close(); }, Math.max(1, deadline - Date.now()));
    socket.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.err) { end(reject, msg.err); socket.close(); } else if (msg.ev === 'hello') end(resolve, { socket, id: msg.id });
    };
    socket.onclose = ({ reason }) => end(reject, reason);
  });
}

class RoomBase extends Emitter {
  constructor(code, { socket, id }) {
    super();
    this.code = code;
    this.id = id;
    this.serial = 0;
    this.socket = socket;
    socket.onmessage = ({ data }) => this._receive(JSON.parse(data));
    socket.onclose = ({ reason }) => { if (!this.closed) { this.closed = true; this.emit('lost', { reason }); } };
  }

  get transport() {
    return this.socket.mode;
  }

  /** Verbindung sauber beenden; danach kommen keine Ereignisse mehr. */
  destroy() {
    this.closed = true;
    this.clear();
    this.socket.close();
  }
}

/** Raum aus Sicht des Gastgebers. Ereignisse: open {id}, close {id}, message {id, msg}, lost {reason} */
export class HostRoom extends RoomBase {
  static async create(wanted = null) {
    const deadline = Date.now() + TOTAL_MS;
    let reason = 'taken';
    for (let i = 0; i < TRIES && Date.now() < deadline; i++) {
      const code = i < 2 && wanted ? wanted : randomCode();
      try {
        return new HostRoom(code, await connect(code, 'host', deadline));
      } catch (err) {
        reason = err;
        if (reason !== 'taken') break;
        // Beim Wiederöffnen hält der alte Anschluss den Code manchmal noch kurz
        if (code === wanted) await new Promise((r) => { setTimeout(r, 700); });
      }
    }
    throw await explain(reason);
  }

  constructor(code, link) {
    super(code, link);
    this.inbox = new Map();
  }

  _receive(msg) {
    if (msg.ev === 'open') {
      this.inbox.set(msg.id, new Assembler());
      this.emit('open', { id: msg.id });
    } else if (msg.ev === 'close') {
      this.inbox.delete(msg.id);
      this.emit('close', { id: msg.id });
    } else if (msg.d !== undefined) {
      const text = this.inbox.get(msg.from)?.push(msg.d);
      if (text) this.emit('message', { id: msg.from, msg: JSON.parse(text) });
    }
  }

  send(id, msg) {
    this.sendText(id, JSON.stringify(msg));
  }

  sendText(id, text) {
    for (const f of frames(text, (d) => JSON.stringify({ to: id, d }), ++this.serial)) this.socket.send(f);
  }

  broadcast(msg) {
    const text = JSON.stringify(msg);
    for (const id of this.inbox.keys()) this.sendText(id, text);
  }

  kick(id) {
    this.socket.send(JSON.stringify({ kick: id }));
  }
}

/** Raum aus Sicht eines Mitspielers. Ereignisse: message {msg}, lost {reason} */
export class ClientRoom extends RoomBase {
  static async join(code) {
    try {
      return new ClientRoom(code, await connect(code, 'client', Date.now() + TOTAL_MS));
    } catch (reason) {
      throw await explain(reason);
    }
  }

  constructor(code, link) {
    super(code, link);
    this.inbox = new Assembler();
  }

  _receive(msg) {
    if (msg.ev === 'hostleft') {
      this.closed = true;
      this.emit('lost', { reason: 'hostleft' });
      this.socket.close();
    } else if (msg.d !== undefined) {
      const text = this.inbox.push(msg.d);
      if (text) this.emit('message', { msg: JSON.parse(text) });
    }
  }

  send(msg) {
    const text = JSON.stringify(msg);
    for (const f of frames(text, (d) => JSON.stringify({ d }), ++this.serial)) this.socket.send(f);
  }
}
