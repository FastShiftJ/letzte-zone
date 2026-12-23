// Wegfindung für Bots: feines 1-m-Gitter (A*) für Nahziele und Gebäudeeingänge,
// darüber ein grobes 16-m-Gitter für lange Strecken über die Insel.
import { HALF, PLAYER, WORLD_SIZE } from '../../config.js';
import { WEDGE } from '../world/colliders.js';

const S = WORLD_SIZE;
const C = 16;
const M = S / C;
const CLEAR = 0.29;
const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];

/** Binärer Heap über Knotennummern mit externer Prioritätstabelle. */
class Heap {
  constructor(prio) {
    this.prio = prio;
    this.a = [];
  }

  push(v) {
    const { a, prio } = this;
    let i = a.push(v) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (prio[a[p]] <= prio[v]) break;
      a[i] = a[p];
      i = p;
    }
    a[i] = v;
  }

  pop() {
    const { a, prio } = this;
    const top = a[0];
    const v = a.pop();
    const n = a.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && prio[a[c + 1]] < prio[a[c]]) c++;
        if (prio[a[c]] >= prio[v]) break;
        a[i] = a[c];
        i = c;
      }
      a[i] = v;
    }
    return top;
  }
}

export class Navigation {
  constructor(world) {
    this.world = world;
    this.cost = new Uint8Array(S * S);         // 0 = blockiert
    this.y = new Float32Array(S * S);
    this.g = new Float32Array(S * S);
    this.f = new Float32Array(S * S);
    this.parent = new Int32Array(S * S);
    this.stamp = new Uint32Array(S * S);
    this.closed = new Uint32Array(S * S);
    this.run = 0;
    this._build();
    this._buildCoarse();
  }

  _build() {
    const { field, grid } = this.world;
    for (let j = 0; j < S; j++) {
      for (let i = 0; i < S; i++) {
        const x = i + 0.5 - HALF, z = j + 0.5 - HALF;
        const h = field.height(x, z);
        const id = j * S + i;
        this.y[id] = h;
        let c = 2;
        if (h < -1.1) c = 14;                    // Schwimmen ist möglich, aber unbeliebt
        else if (h < 0) c = 6;
        else {
          const ny = field.normal(x, z).y;
          if (ny < 0.66) c = 0;
          else if (ny < 0.8) c = 5;
          else if (ny < 0.9) c = 3;
        }
        if (h < -11) c = 0;
        this.cost[id] = c;
      }
    }
    // Erst begehbare Böden, dann Hindernisse eintragen
    const each = (c, pad, fn) => {
      const i0 = Math.max(0, Math.ceil(c.x0 - pad + HALF - 0.5)), i1 = Math.min(S - 1, Math.floor(c.x1 + pad + HALF - 0.5));
      const j0 = Math.max(0, Math.ceil(c.z0 - pad + HALF - 0.5)), j1 = Math.min(S - 1, Math.floor(c.z1 + pad + HALF - 0.5));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * S + i, i + 0.5 - HALF, j + 0.5 - HALF);
    };
    for (const c of grid.list) {
      if (!c.floor) continue;
      each(c, 0.1, (id) => {
        const deck = c.y1 - this.y[id];
        if (deck < -0.4) return;
        this.y[id] = c.y1;
        this.cost[id] = 2;
      });
    }
    for (const c of grid.list) {
      if (c.floor) continue;
      each(c, CLEAR, (id, x, z) => {
        const y = this.y[id];
        if (c.y0 > y + 1.75 || c.y1 < y + PLAYER.step) return;
        if (c.type === WEDGE && grid.topAt(c, x, z) < y + PLAYER.step) return;
        if (!grid._overlaps(c, x, z, CLEAR)) return;
        this.cost[id] = 0;
      });
    }
    // Zellen direkt neben Hindernissen verteuern, damit Wege nicht an Wänden kleben
    const src = this.cost.slice();
    for (let j = 1; j < S - 1; j++) {
      for (let i = 1; i < S - 1; i++) {
        const id = j * S + i;
        if (src[id] && (!src[id - 1] || !src[id + 1] || !src[id - S] || !src[id + S])) this.cost[id] = src[id] + 2;
      }
    }
  }

  _buildCoarse() {
    this.coarse = new Float32Array(M * M);
    for (let j = 0; j < M; j++) {
      for (let i = 0; i < M; i++) {
        let sum = 0, open = 0;
        for (let b = 0; b < C; b += 2) {
          for (let a = 0; a < C; a += 2) {
            const c = this.cost[(j * C + b) * S + i * C + a];
            if (c) { sum += c; open++; }
          }
        }
        this.coarse[j * M + i] = open > 18 ? sum / open + (64 - open) * 0.04 : 0;
      }
    }
    this.cg = new Float32Array(M * M);
    this.cf = new Float32Array(M * M);
    this.cp = new Int32Array(M * M);
  }

  cell(x, z) {
    const i = Math.floor(x + HALF), j = Math.floor(z + HALF);
    return i < 0 || j < 0 || i >= S || j >= S ? -1 : j * S + i;
  }

  walkable(x, z) {
    const id = this.cell(x, z);
    return id >= 0 && this.cost[id] > 0;
  }

  groundLevel(x, z) {
    const id = this.cell(x, z);
    return id < 0 ? -14 : this.y[id];
  }

  /** Nächste begehbare Zelle in Spiralsuche. */
  nearest(x, z, maxR = 7) {
    const ci = Math.floor(x + HALF), cj = Math.floor(z + HALF);
    for (let r = 0; r <= maxR; r++) {
      let best = -1, bd = Infinity;
      for (let j = cj - r; j <= cj + r; j++) {
        for (let i = ci - r; i <= ci + r; i++) {
          if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r || i < 0 || j < 0 || i >= S || j >= S) continue;
          const id = j * S + i;
          if (!this.cost[id]) continue;
          const d = (i - ci) ** 2 + (j - cj) ** 2;
          if (d < bd) { bd = d; best = id; }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /** Gerade begehbar? Rasterisierte Prüfung mit etwas Seitenabstand. */
  straight(ax, az, bx, bz) {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.ceil(len / 0.45);
    const px = len ? (-(bz - az) / len) * 0.22 : 0, pz = len ? ((bx - ax) / len) * 0.22 : 0;
    let base = -1;
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      const a = this.cell(x + px, z + pz), b = this.cell(x - px, z - pz);
      if (a < 0 || b < 0 || !this.cost[a] || !this.cost[b]) return false;
      if (base < 0) base = this.cost[a];
      if (this.cost[a] > base + 4) return false;
    }
    return true;
  }

  /** A* auf dem feinen Gitter. Liefert [{x,z}, ...] oder null. */
  local(ax, az, bx, bz, budget = 9000) {
    const start = this.nearest(ax, az), goal = this.nearest(bx, bz);
    if (start < 0 || goal < 0) return null;
    const run = ++this.run;
    const { g, f, parent, stamp, closed, cost } = this;
    const gi = goal % S, gj = (goal / S) | 0;
    const heap = new Heap(f);
    g[start] = 0;
    f[start] = 0;
    parent[start] = -1;
    stamp[start] = run;
    heap.push(start);
    let bestId = start, bestH = Infinity, n = 0;
    while (heap.a.length && n++ < budget) {
      const cur = heap.pop();
      if (cur === goal) { bestId = goal; bestH = 0; break; }
      if (closed[cur] === run) continue;
      closed[cur] = run;
      const ci = cur % S, cj = (cur / S) | 0;
      for (let d = 0; d < 8; d++) {
        const [di, dj, w] = DIRS[d];
        const i = ci + di, j = cj + dj;
        if (i < 0 || j < 0 || i >= S || j >= S) continue;
        const id = j * S + i;
        const c = cost[id];
        if (!c || closed[id] === run) continue;
        if (d > 3 && (!cost[cj * S + i] || !cost[j * S + ci])) continue;
        if (Math.abs(this.y[id] - this.y[cur]) > 1.3) continue;
        const ng = g[cur] + c * w;
        if (stamp[id] === run && ng >= g[id]) continue;
        stamp[id] = run;
        g[id] = ng;
        const h = Math.hypot(i - gi, j - gj);
        f[id] = ng + h * 2.4;
        parent[id] = cur;
        if (h < bestH) { bestH = h; bestId = id; }
        heap.push(id);
      }
    }
    if (bestId === start) return start === goal ? [{ x: bx, z: bz }] : null;
    const raw = [];
    for (let id = bestId; id !== -1; id = parent[id]) raw.push({ x: (id % S) + 0.5 - HALF, z: ((id / S) | 0) + 0.5 - HALF });
    raw.reverse();
    // Glätten: überflüssige Zwischenpunkte entfernen
    const out = [];
    let i = 0;
    while (i < raw.length - 1) {
      let k = Math.min(raw.length - 1, i + 24);
      while (k > i + 1 && !this.straight(raw[i].x, raw[i].z, raw[k].x, raw[k].z)) k--;
      out.push(raw[k]);
      i = k;
    }
    out.complete = bestId === goal;
    return out;
  }

  /** Grober Weg über die Insel als Liste von Zwischenzielen. */
  global(ax, az, bx, bz) {
    const clampCell = (v) => Math.max(0, Math.min(M - 1, Math.floor((v + HALF) / C)));
    const start = clampCell(az) * M + clampCell(ax), goal = clampCell(bz) * M + clampCell(bx);
    if (start === goal) return [];
    const { cg, cf, cp, coarse } = this;
    cg.fill(Infinity);
    const done = new Uint8Array(M * M);
    const heap = new Heap(cf);
    const gi = goal % M, gj = (goal / M) | 0;
    cg[start] = 0;
    cf[start] = 0;
    cp[start] = -1;
    heap.push(start);
    let found = false;
    while (heap.a.length) {
      const cur = heap.pop();
      if (cur === goal) { found = true; break; }
      if (done[cur]) continue;
      done[cur] = 1;
      const ci = cur % M, cj = (cur / M) | 0;
      for (const [di, dj, w] of DIRS) {
        const i = ci + di, j = cj + dj;
        if (i < 0 || j < 0 || i >= M || j >= M) continue;
        const id = j * M + i;
        if (done[id] || (!coarse[id] && id !== goal)) continue;
        const ng = cg[cur] + (coarse[id] || 6) * w;
        if (ng >= cg[id]) continue;
        cg[id] = ng;
        cf[id] = ng + Math.hypot(i - gi, j - gj) * 2;
        cp[id] = cur;
        heap.push(id);
      }
    }
    if (!found) return [];
    const path = [];
    for (let id = cp[goal]; id !== -1 && id !== start; id = cp[id]) {
      const x = (id % M) * C + C / 2 - HALF, z = ((id / M) | 0) * C + C / 2 - HALF;
      const near = this.nearest(x, z, 7);
      if (near >= 0) path.push({ x: (near % S) + 0.5 - HALF, z: ((near / S) | 0) + 0.5 - HALF });
    }
    return path.reverse();
  }
}
