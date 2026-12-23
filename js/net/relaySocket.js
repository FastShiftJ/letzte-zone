// Verbindung zum Vermittler mit der Schnittstelle eines WebSockets. Zuerst wird ein echter WebSocket versucht;
// ist er gesperrt, übernehmen normale HTTP-Anfragen (Long-Polling) mit denselben Nachrichten.
const HELLO_MS = 4500;          // so lange darf die erste Nachricht des WebSockets auf sich warten lassen
const FLUSH_MS = 40;            // Bündelung ausgehender Nachrichten bei HTTP
const FETCH_MS = 30000;         // der Browser kann beim Laden des Spiels lange blockieren
const MAX_FAILS = 5;
const PING_MS = 20000;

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
    this._deliver(JSON.stringify({ ev: 'hello', id: joined.id }));
    this._poll();
  }

  async _poll() {
    let ack = 0;
    while (this.readyState === 1) {
      try {
        const res = await this._fetch(`poll?sid=${this.sid}&a=${ack}`);
        if (this.readyState !== 1) return;
        if (res.err) { this._gone(); return; }
        this.fails = 0;
        if (res.n) ack = res.n;
        for (const data of res.m) if (this.readyState === 1) this._deliver(data);
      } catch {
        if (!(await this._retry())) return;
      }
    }
  }

  _schedule() {
    if (this.flushT || this.sending) return;
    this.flushT = setTimeout(() => { this.flushT = 0; this._flush(); }, FLUSH_MS);
  }

  async _flush() {
    if (this.sending || !this.out.length || this.readyState !== 1) return;
    this.sending = true;
    const body = JSON.stringify({ m: this.out.splice(0) });
    const n = ++this.sent;
    while (this.readyState === 1) {
      try {
        const res = await this._fetch(`send?sid=${this.sid}&n=${n}`, { method: 'POST', body });
        if (res.err) { this._gone(); return; }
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
