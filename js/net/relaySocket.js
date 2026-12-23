// Verbindung zum Vermittler mit der Schnittstelle eines WebSockets. Zuerst wird ein echter WebSocket versucht;
// ist er gesperrt, übernehmen normale HTTP-Anfragen mit denselben Nachrichten: Empfangen wird über eine offene
// Dauerverbindung, gesendet in Bündeln. Hält das Netz auch die Dauerverbindung zurück, wird stattdessen abgefragt.
const HELLO_MS = 4500;          // so lange darf die erste Nachricht des WebSockets auf sich warten lassen
const FLUSH_MS = 40;            // Bündelung ausgehender Nachrichten bei HTTP
const FETCH_MS = 30000;         // der Browser kann beim Laden des Spiels lange blockieren
const MAX_FAILS = 5;
const PING_MS = 20000;
const WATCH_MS = 3000;          // Prüftakt der Dauerverbindung; zwei stille Takte in Folge gelten als Abriss
const STREAM_FAILS = 2;         // so viele kurzlebige Versuche, dann wird abgefragt
const STREAM_GOOD_MS = 15000;   // wer so lange hält, gilt als brauchbar
const IDLE_MS = 15000;          // spätestens dann ein Lebenszeichen, auch wenn nichts zu senden ist

let streamBlocked = false;      // gilt bis zum Neuladen, damit der nächste Beitritt nicht wieder wartet

export class RelaySocket {
  /** role: 'host' | 'client'. base ist die Adresse der Seite. */
  constructor(code, role, base = location.origin) {
    this.url = `${base}/api/room/${code}`;
    this.role = role;
    this.readyState = 0;                      // 0 verbindet, 1 offen, 3 geschlossen
    this.mode = 'ws';
    this.onmessage = this.onerror = this.onclose = null;
    this.out = [];
    this.fails = 0;
    this._openWs();
  }

  send(text) {
    if (this.readyState !== 1) return;
    if (this.mode === 'ws') this.ws.send(text);
    else {
      this.out.push(text);
      this._schedule();
    }
  }

  close() {
    if (this.readyState === 3) return;
    const { sid } = this;
    this._finish('closed');
    // keepalive: die Abmeldung geht auch dann noch hinaus, wenn die Seite gerade geschlossen wird
    if (sid) fetch(`${this.url}/h/leave?sid=${sid}`, { method: 'POST', keepalive: true }).catch(() => {});
  }

  // ---------------------------------------------------------------- gemeinsam

  _deliver(data) {
    // Ein Fehler im Spiel darf die Verbindung nicht beenden
    try {
      this.onmessage?.({ data });
    } catch (err) {
      console.error(err);
    }
  }

  _finish(reason, failed = false) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    clearTimeout(this.helloT);
    clearTimeout(this.flushT);
    clearInterval(this.pingT);
    this.streamAbort?.abort();
    this.out.length = 0;
    this._dropWs();
    if (failed) this.onerror?.({ reason });
    this.onclose?.({ reason });
  }

  // ---------------------------------------------------------------- WebSocket

  _openWs() {
    let ws;
    try {
      ws = new WebSocket(`${this.url.replace(/^http/, 'ws')}?role=${this.role}`);
    } catch {
      this._openHttp();
      return;
    }
    this.ws = ws;
    this.helloT = setTimeout(() => this._openHttp(), HELLO_MS);
    ws.onmessage = ({ data }) => {
      if (this.ws !== ws || data === 'pong') return;
      if (this.readyState === 0) {
        clearTimeout(this.helloT);
        this.readyState = 1;
        this.pingT = setInterval(() => { if (ws.readyState === 1) ws.send('ping'); }, PING_MS);
      }
      this._deliver(data);
    };
    ws.onerror = ws.onclose = () => {
      if (this.ws !== ws) return;
      if (this.readyState === 0) this._openHttp();
      else this._finish('lost', true);
    };
  }

  _dropWs() {
    const { ws } = this;
    this.ws = null;
    if (!ws) return;
    ws.onmessage = ws.onerror = ws.onclose = null;
    try {
      ws.close();
    } catch {
      // war noch nicht verbunden
    }
  }

  // ---------------------------------------------------------------- HTTP

  async _fetch(path, options = {}) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), FETCH_MS);
    try {
      const res = await fetch(`${this.url}/h/${path}`, { cache: 'no-store', ...options, signal: abort.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async _openHttp() {
    if (this.mode === 'http' || this.readyState === 3) return;
    clearTimeout(this.helloT);
    this._dropWs();
    this.mode = 'http';
    let joined;
    try {
      joined = await this._fetch(`join?role=${this.role}`, { method: 'POST' });
    } catch {
      this._finish('unreachable', true);
      return;
    }
    if (this.readyState === 3) {
      // Während des Beitritts abgebrochen: Platz gleich wieder freigeben
      if (joined.sid) fetch(`${this.url}/h/leave?sid=${joined.sid}`, { method: 'POST', keepalive: true }).catch(() => {});
      return;
    }
    this.readyState = 1;
    if (joined.err) {
      this._deliver(JSON.stringify({ err: joined.err }));
      this._finish(joined.err);
      return;
    }
    this.sid = joined.sid;
    this.sent = 0;
    this.sentAt = performance.now();
    this.ack = 0;                             // letzte empfangene Sendung
    this.acked = 0;                           // letzte dem Vermittler bestätigte Sendung
    this.streaming = !streamBlocked && typeof TextDecoder === 'function' && typeof ReadableStream === 'function';
    this.streamFails = 0;
    this._deliver(JSON.stringify({ ev: 'hello', id: joined.id }));
    this._receive();
  }

  /** Art des Empfangs, für Anzeige und Tests: 'ws', 'stream' oder 'poll'. */
  get receiving() {
    return this.mode === 'ws' ? 'ws' : this.streaming ? 'stream' : 'poll';
  }

  async _receive() {
    while (this.readyState === 1) {
      try {
        if (this.streaming) await this._stream();
        else await this._poll();
      } catch {
        if (this.streaming && ++this.streamFails >= STREAM_FAILS) this.streaming = !(streamBlocked = true);
        if (!(await this._retry())) return;
      }
    }
  }

  async _poll() {
    const res = await this._fetch(`poll?sid=${this.sid}&a=${this.ack}`);
    if (this.readyState !== 1) return;
    this.fails = 0;
    this._accept(res);
  }

  /** Liest eine Dauerverbindung, bis sie endet. Wirft, wenn sie nichts taugt oder abreißt. */
  async _stream() {
    const abort = this.streamAbort = new AbortController();
    const start = performance.now();
    let fresh = false, quiet = 0, got = false;
    // Ein beim Laden blockierter Browser holt Takte und Daten nacheinander nach; erst der zweite stille Takt zählt
    const watch = setInterval(() => {
      quiet = fresh ? 0 : quiet + 1;
      fresh = false;
      if (quiet >= 2) abort.abort();
      this._keepAlive();
    }, WATCH_MS);
    try {
      const res = await fetch(`${this.url}/h/stream?sid=${this.sid}&a=${this.ack}`, { cache: 'no-store', signal: abort.signal });
      const type = res.headers.get('Content-Type') || '';
      if (res.ok && type.includes('json')) { this._accept(await res.json()); return; }
      if (!res.ok || !res.body || !type.includes('event-stream')) {
        this.streamFails = STREAM_FAILS;
        throw new Error('keine Dauerverbindung');
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let rest = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done || this.readyState !== 1) break;
        fresh = got = true;
        this.fails = 0;
        const parts = (rest + decoder.decode(value, { stream: true })).split('\n\n');
        rest = parts.pop();
        for (const part of parts) if (part.startsWith('data: ')) this._accept(JSON.parse(part.slice(6)));
      }
    } finally {
      clearInterval(watch);
      if (performance.now() - start > STREAM_GOOD_MS) this.streamFails = 0;
      // Kam gar nichts an, hält das Netz die Antwort zurück: gleich abfragen statt es noch einmal zu versuchen
      if (!got && quiet >= 2) this.streamFails = STREAM_FAILS;
      abort.abort();
    }
    // Kurz nach dem Öffnen schon wieder zu: nicht pausenlos neu verbinden
    if (this.readyState === 1 && performance.now() - start < 1000) throw new Error('zu früh beendet');
  }

  /** Nimmt eine Sendung an; nach einem Abriss wiederholte werden übergangen. */
  _accept({ err, n, m = [] }) {
    if (this.readyState !== 1) return;
    if (err) { this._gone(); return; }
    if (n) {
      if (n <= this.ack) return;
      this.ack = n;
    }
    for (const data of m) if (this.readyState === 1) this._deliver(data);
  }

  /** Während der Dauerverbindung bestätigt sonst nur das Senden; in ruhigen Zeiten braucht es dafür eine eigene Anfrage. */
  _keepAlive() {
    if (this.readyState !== 1 || this.sending || this.out.length) return;
    const idle = performance.now() - this.sentAt;
    if (idle > IDLE_MS || (this.ack > this.acked && idle > WATCH_MS)) this._flush(true);
  }

  _schedule() {
    if (this.flushT || this.sending) return;
    this.flushT = setTimeout(() => { this.flushT = 0; this._flush(); }, FLUSH_MS);
  }

  async _flush(empty = false) {
    if (this.sending || (!this.out.length && !empty) || this.readyState !== 1) return;
    this.sending = true;
    const body = JSON.stringify({ m: this.out.splice(0) });
    const n = ++this.sent;
    while (this.readyState === 1) {
      try {
        const { ack } = this;
        const res = await this._fetch(`send?sid=${this.sid}&n=${n}&a=${ack}`, { method: 'POST', body });
        if (res.err) { this._gone(); return; }
        this.acked = ack;
        this.sentAt = performance.now();
        this.fails = 0;
        break;
      } catch {
        if (!(await this._retry())) return;
      }
    }
    this.sending = false;
    if (this.out.length) this._schedule();
  }

  _gone() {
    this.sid = null;
    this._finish('gone', true);
  }

  /** Kurze Pause vor dem nächsten Versuch; false, wenn die Verbindung aufgegeben wurde. */
  async _retry() {
    if (this.readyState !== 1) return false;
    if (++this.fails > MAX_FAILS) {
      this._finish('lost', true);
      return false;
    }
    await new Promise((r) => { setTimeout(r, 250 * this.fails); });
    return this.readyState === 1;
  }
}
