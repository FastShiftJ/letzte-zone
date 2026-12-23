// Vermittler für den Mehrspieler: Pro Raumcode reicht ein Durable Object Nachrichten zwischen Gastgeber und
// Mitspielern weiter. Es kennt keine Spielregeln. WebSocket- und HTTP-Teilnehmer sind frei mischbar.
import { DurableObject } from 'cloudflare:workers';

interface Env {
  ROOMS: DurableObjectNamespace<Room>;
}

type Role = 'host' | 'client';
type JoinError = 'taken' | 'nohost' | 'full';

interface Attachment {
  role: Role | 'gone';
  id: number;
}

/** Teilnehmer ohne WebSocket; lebt nur im Speicher. */
interface HttpMember {
  role: Role;
  id: number;
  queue: string[];
  size: number;
  wake: (() => void) | null;
  seen: number;
  /** Letzte ausgelieferte Sendung; sie wird wiederholt, falls die Antwort unterwegs verloren ging. */
  last: { n: number; m: string[] } | null;
  /** Nummer der letzten angenommenen Sendung; Wiederholungen zählen nicht doppelt. */
  got: number;
  /** Wird nach dem Ausliefern der Warteschlange entfernt. */
  closing: boolean;
  /** Laufende Nummer der Abfrage; eine neuere löst eine hängengebliebene ab. */
  turn: number;
}

/** Gemeinsamer Zugriff auf beide Arten von Teilnehmern. */
interface Member {
  role: Role;
  id: number;
  send(text: string): void;
  close(): void;
}

const MAX_CLIENTS = 3;
const POLL_MS = 8_000;
const SWEEP_MS = 10_000;
const EXPIRE_MS = 60_000;
const MAX_QUEUE_CHARS = 8_000_000;
const MAX_BODY = 4_000_000;

const json = (data: unknown) => Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
const notFound = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

export class Room extends DurableObject<Env> {
  private http = new Map<string, HttpMember>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Lebenszeichen beantwortet die Laufzeit selbst, ohne das Objekt zu wecken
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const action = url.pathname.split('/')[5];
    const role: Role = url.searchParams.get('role') === 'host' ? 'host' : 'client';
    if (!action) return this.upgrade(role);
    if (action === 'join') return this.join(role);

    const sid = url.searchParams.get('sid') || '';
    const member = this.http.get(sid);
    if (action === 'leave') {
      if (member) this.dropHttp(sid);
      return json({});
    }
    if (!member) return json({ err: 'gone' });
    member.seen = Date.now();
    if (action === 'poll') return this.poll(sid, member, Number(url.searchParams.get('a') || 0));
    return this.receive(member, request, Number(url.searchParams.get('n') || 0));
  }

  // ---------------------------------------------------------------- WebSocket

  private upgrade(role: Role): Response {
    const { 0: client, 1: server } = new WebSocketPair();
    const err = this.refuse(role);
    if (err) {
      server.accept();
      server.send(JSON.stringify({ err }));
      server.close(1000, err);
    } else {
      const id = this.nextId(role);
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ role, id } satisfies Attachment);
      server.send(JSON.stringify({ ev: 'hello', id }));
      this.announce(role, id);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const at = ws.deserializeAttachment() as Attachment | null;
    if (!at || at.role === 'gone' || typeof message !== 'string') return;
    this.route(at.role, at.id, message);
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.dropSocket(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.dropSocket(ws);
  }

  private dropSocket(ws: WebSocket, reason = ''): void {
    const at = ws.deserializeAttachment() as Attachment | null;
    ws.serializeAttachment({ role: 'gone', id: -1 } satisfies Attachment);
    try {
      ws.close(1000, reason);
    } catch {
      // Verbindung ist bereits abgebaut
    }
    if (at && at.role !== 'gone') this.departed(at.role, at.id);
  }

  // ---------------------------------------------------------------- HTTP

  private async join(role: Role): Promise<Response> {
    const err = this.refuse(role);
    if (err) return json({ err });
    const sid = crypto.randomUUID();
    const id = this.nextId(role);
    this.http.set(sid, { role, id, queue: [], size: 0, wake: null, seen: Date.now(), last: null, got: 0, closing: false, turn: 0 });
    this.announce(role, id);
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + SWEEP_MS);
    return json({ sid, id });
  }

  private async poll(sid: string, member: HttpMember, ack: number): Promise<Response> {
    const turn = ++member.turn;
    member.wake?.();
    if (member.last && member.last.n !== ack) return json(member.last);
    member.last = null;
    if (!member.queue.length && !member.closing) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          if (member.wake === done) member.wake = null;
          resolve();
        };
        const timer = setTimeout(done, POLL_MS);
        member.wake = done;
      });
    }
    if (member.turn !== turn) return json({ m: [] });
    member.seen = Date.now();
    const m = member.queue;
    if (!m.length) {
      if (member.closing) this.http.delete(sid);
      return json(this.http.has(sid) ? { m: [] } : { err: 'gone' });
    }
    member.queue = [];
    member.size = 0;
    member.last = { n: ack + 1, m };
    return json(member.last);
  }

  private async receive(member: HttpMember, request: Request, n: number): Promise<Response> {
    const text = await request.text();
    if (text.length > MAX_BODY) return new Response('Too large', { status: 413 });
    let list: unknown;
    try {
      list = (JSON.parse(text) as { m?: unknown }).m;
    } catch {
      return new Response('Bad request', { status: 400 });
    }
    if (!Array.isArray(list)) return new Response('Bad request', { status: 400 });
    if (n && n <= member.got) return json({});
    if (n) member.got = n;
    for (const entry of list) if (typeof entry === 'string') this.route(member.role, member.id, entry);
    return json({});
  }

  /** Entfernt Teilnehmer, von denen lange nichts kam. */
  async alarm(): Promise<void> {
    const now = Date.now();
    for (const [sid, member] of [...this.http]) if (now - member.seen > EXPIRE_MS) this.dropHttp(sid);
    if (this.http.size) await this.ctx.storage.setAlarm(now + SWEEP_MS);
  }

  private dropHttp(sid: string): void {
    const member = this.http.get(sid);
    if (!member) return;
    this.http.delete(sid);
    member.wake?.();
    if (!member.closing) this.departed(member.role, member.id);
  }

  // ---------------------------------------------------------------- Vermittlung

  private members(): Member[] {
    const list: Member[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      const at = ws.deserializeAttachment() as Attachment | null;
      if (!at || at.role === 'gone') continue;
      list.push({
        role: at.role,
        id: at.id,
        send: (text) => {
          try {
            ws.send(text);
          } catch {
            // Das Ende der Verbindung meldet webSocketClose
          }
        },
        close: () => {
          ws.serializeAttachment({ role: 'gone', id: -1 } satisfies Attachment);
          ws.close(1000);
        },
      });
    }
    for (const [sid, member] of this.http) {
      if (member.closing) continue;
      list.push({
        role: member.role,
        id: member.id,
        send: (text) => {
          member.queue.push(text);
          member.size += text.length;
          // Wer nicht mehr abholt, darf den Speicher nicht füllen
          if (member.size > MAX_QUEUE_CHARS) this.dropHttp(sid);
          else member.wake?.();
        },
        close: () => {
          member.closing = true;
          member.wake?.();
        },
      });
    }
    return list;
  }

  private refuse(role: Role): JoinError | null {
    const members = this.members();
    const host = members.some((m) => m.role === 'host');
    if (role === 'host') return host ? 'taken' : null;
    if (!host) return 'nohost';
    return members.length > MAX_CLIENTS ? 'full' : null;
  }

  /** Kleinste freie Nummer; der Gastgeber hat immer die 0. */
  private nextId(role: Role): number {
    if (role === 'host') return 0;
    const used = new Set(this.members().map((m) => m.id));
    let id = 1;
    while (used.has(id)) id++;
    return id;
  }

  private announce(role: Role, id: number): void {
    if (role === 'client') this.members().find((m) => m.role === 'host')?.send(JSON.stringify({ ev: 'open', id }));
  }

  private departed(role: Role, id: number): void {
    if (role === 'client') {
      this.members().find((m) => m.role === 'host')?.send(JSON.stringify({ ev: 'close', id }));
      return;
    }
    for (const m of this.members()) {
      m.send(JSON.stringify({ ev: 'hostleft' }));
      m.close();
    }
  }

  private route(role: Role, id: number, text: string): void {
    let msg: { to?: unknown; d?: unknown; kick?: unknown };
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    const members = this.members();
    if (role === 'client') {
      if (typeof msg.d !== 'string') return;
      const host = members.find((m) => m.role === 'host');
      if (host) host.send(JSON.stringify({ from: id, d: msg.d }));
      else {
        const self = members.find((m) => m.id === id);
        self?.send(JSON.stringify({ ev: 'hostleft' }));
        self?.close();
      }
      return;
    }
    if (typeof msg.kick === 'number') {
      const target = members.find((m) => m.role === 'client' && m.id === msg.kick);
      if (target) {
        target.close();
        this.departed('client', target.id);
      }
    } else if (typeof msg.d === 'string') {
      members.find((m) => m.role === 'client' && m.id === msg.to)?.send(JSON.stringify({ d: msg.d }));
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    const match = /^\/api\/room\/([A-Z0-9]{4})(?:\/h\/(join|send|poll|leave))?$/.exec(pathname);
    if (!match) return notFound();
    const [, code, action] = match;
    if (action) {
      if (request.method !== (action === 'poll' ? 'GET' : 'POST')) return notFound();
    } else if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return notFound();
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
  },
} satisfies ExportedHandler<Env>;
