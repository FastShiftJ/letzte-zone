// Höhenfeld der Insel: Erzeugung (Küste, Hügel, Gebirge, Fluss, Plateaus, Straßen) und Abfragen.
import { HALF, WORLD_SIZE } from '../../config.js';
import { Noise2D, clamp, lerp, smoothstep } from '../../core/math.js';

export const CELL = 2;
export const N = WORLD_SIZE / CELL + 1;   // 513 x 513 Stützpunkte

export class Heightfield {
  constructor() {
    this.data = new Float32Array(N * N);
    this._n = { x: 0, y: 1, z: 0 };
  }

  /** Höhe an (x, z); interpoliert exakt so, wie das Gelände-Mesh trianguliert ist. */
  height(x, z) {
    const gx = (x + HALF) / CELL;
    const gz = (z + HALF) / CELL;
    if (gx < 0 || gz < 0 || gx >= N - 1 || gz >= N - 1) return -14;
    const i = Math.floor(gx);
    const j = Math.floor(gz);
    const fx = gx - i;
    const fz = gz - j;
    const k = j * N + i;
    const d = this.data;
    const b = d[k + 1];
    const c = d[k + N];
    if (fx + fz <= 1) return d[k] + (b - d[k]) * fx + (c - d[k]) * fz;
    const e = d[k + N + 1];
    return e + (c - e) * (1 - fx) + (b - e) * (1 - fz);
  }

  /** Geglättete Normale (gemeinsames Objekt, nicht aufbewahren). */
  normal(x, z) {
    const e = 1.2;
    const nx = this.height(x - e, z) - this.height(x + e, z);
    const nz = this.height(x, z - e) - this.height(x, z + e);
    const l = Math.hypot(nx, 2 * e, nz);
    this._n.x = nx / l;
    this._n.y = (2 * e) / l;
    this._n.z = nz / l;
    return this._n;
  }

  /** Strahl gegen das Gelände: adaptives Schreiten mit anschließender Bisektion. */
  raycast(ox, oy, oz, dx, dy, dz, maxT) {
    if (dy >= 0 && oy > 110) return Infinity;
    let t = 0;
    let gap = oy - this.height(ox, oz);
    if (gap < 0) return Infinity;            // Start unter dem Gelände (z. B. Kellerfundament)
    while (t < maxT) {
      const step = clamp(gap * 0.45, 0.6, 14);
      const nt = Math.min(maxT, t + step);
      const g = oy + dy * nt - this.height(ox + dx * nt, oz + dz * nt);
      if (g < 0) {
        let a = t, b = nt;
        for (let i = 0; i < 9; i++) {
          const m = (a + b) / 2;
          if (oy + dy * m - this.height(ox + dx * m, oz + dz * m) < 0) b = m; else a = m;
        }
        return b;
      }
      t = nt;
      gap = g;
      if (t >= maxT) break;
    }
    return Infinity;
  }
}

/** Kürzester Abstand eines Punktes zu einem Linienzug. */
export function distToPolyline(pts, x, z) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const vx = bx - ax, vz = bz - az;
    const t = clamp(((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz || 1), 0, 1);
    const d = Math.hypot(x - ax - vx * t, z - az - vz * t);
    if (d < best) best = d;
  }
  return best;
}

/** Erzeugt das Grundrelief ohne Bebauung. */
export function generateBase(field, river, seed) {
  const n = new Noise2D(seed);
  const n2 = new Noise2D(seed + 7);
  for (let j = 0; j < N; j++) {
    const z = j * CELL - HALF;
    for (let i = 0; i < N; i++) {
      const x = i * CELL - HALF;
      const a = Math.atan2(z, x);
      const coast = 440 + n.noise(Math.cos(a) * 1.7 + 5, Math.sin(a) * 1.7) * 46
        + n.noise(Math.cos(a) * 5, Math.sin(a) * 5 + 9) * 20;
      const inland = coast - Math.hypot(x, z);
      const land = smoothstep(-60, 95, inland);
      let hills = 13 + n.fbm(x / 210, z / 210, 5) * 17;
      hills += n2.fbm(x / 42, z / 42, 3) * 1.6;
      // Gebirge im Nordwesten, sanfter Höhenzug im Osten
      const m = Math.exp(-(((x + 190) / 135) ** 2 + ((z + 285) / 105) ** 2));
      hills += m * (32 + n2.ridged(x / 130, z / 130, 5) * 62);
      const e = Math.exp(-(((x - 330) / 80) ** 2 + ((z + 60) / 120) ** 2));
      hills += e * (12 + n2.ridged(x / 90, z / 90 + 4, 4) * 26);
      let h = lerp(-15, Math.max(hills, 4.5), land);
      // Flusstal
      const rd = distToPolyline(river, x, z) + n.noise(x / 26, z / 26) * 2.2;
      const bank = rd < 8 ? -2.6 : -2.6 + ((rd - 8) / 34) ** 1.5 * 24;
      if (bank < h) h = lerp(h, bank, smoothstep(-6, 3, h - bank + 3));
      field.data[j * N + i] = h;
    }
  }
}

/** Mittlere Höhe in einem Umkreis. */
export function averageHeight(field, x, z, r) {
  let sum = 0, cnt = 0;
  for (let dz = -r; dz <= r; dz += 6) {
    for (let dx = -r; dx <= r; dx += 6) {
      sum += field.height(x + dx, z + dz);
      cnt++;
    }
  }
  return sum / cnt;
}

/** Ebnet ein Rechteck auf Höhe h ein; blend = Breite des Übergangs. */
export function flattenRect(field, cx, cz, hx, hz, h, blend) {
  const i0 = clamp(Math.floor((cx - hx - blend + HALF) / CELL), 0, N - 1);
  const i1 = clamp(Math.ceil((cx + hx + blend + HALF) / CELL), 0, N - 1);
  const j0 = clamp(Math.floor((cz - hz - blend + HALF) / CELL), 0, N - 1);
  const j1 = clamp(Math.ceil((cz + hz + blend + HALF) / CELL), 0, N - 1);
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const x = i * CELL - HALF, z = j * CELL - HALF;
      const d = Math.hypot(Math.max(0, Math.abs(x - cx) - hx), Math.max(0, Math.abs(z - cz) - hz));
      const w = 1 - smoothstep(0, blend, d);
      if (w > 0) field.data[j * N + i] = lerp(field.data[j * N + i], h, w);
    }
  }
}
