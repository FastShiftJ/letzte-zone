// Kollisionsgeometrie: Quader, Keile (Treppen, Dächer) und Zylinder in einem 4-m-Gitter.
// Liefert Bodenhöhe, Kapsel-Auflösung, Raycasts und Sichtlinienprüfungen.
import { HALF, WORLD_SIZE } from '../../config.js';
import { clamp } from '../../core/math.js';

const CELL = 4;
const N = WORLD_SIZE / CELL;
export const BOX = 0;
export const WEDGE = 1;
export const CYLINDER = 2;

/** Wiederverwendbares Trefferobjekt. */
export const makeHit = () => ({ t: Infinity, exit: Infinity, nx: 0, ny: 1, nz: 0, collider: null, terrain: false });

export class ColliderGrid {
  constructor(field) {
    this.field = field;
    this.list = [];
    this.cells = new Array(N * N).fill(null);
    this.stamp = 0;
    this._local = { t0: 0, t1: 0, nx: 0, ny: 0, nz: 0 };
  }

  _insert(c) {
    c.id = this.list.length;
    c.mark = 0;
    c.active = true;
    this.list.push(c);
    const i0 = clamp(Math.floor((c.x0 + HALF) / CELL), 0, N - 1);
    const i1 = clamp(Math.floor((c.x1 + HALF) / CELL), 0, N - 1);
    const j0 = clamp(Math.floor((c.z0 + HALF) / CELL), 0, N - 1);
    const j1 = clamp(Math.floor((c.z1 + HALF) / CELL), 0, N - 1);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) (this.cells[j * N + i] ||= []).push(c);
    }
    return c;
  }

  addBox(x0, y0, z0, x1, y1, z1, mat, extra = {}) {
    return this._insert({ type: BOX, x0, y0, z0, x1, y1, z1, mat, ...extra });
  }

  /** Keil: Oberseite steigt entlang axis (0 = x, 1 = z) von ylow auf y1; dir = +1 bedeutet hoch bei Maximum. */
  addWedge(x0, y0, z0, x1, y1, z1, axis, dir, ylow, mat, extra = {}) {
    return this._insert({ type: WEDGE, x0, y0, z0, x1, y1, z1, axis, dir, ylow, mat, ...extra });
  }

  addCylinder(cx, cz, r, y0, y1, mat, extra = {}) {
    return this._insert({ type: CYLINDER, cx, cz, r, x0: cx - r, x1: cx + r, z0: cz - r, z1: cz + r, y0, y1, mat, ...extra });
  }

  /** Oberkante eines Kolliders an der Stelle (x, z). */
  topAt(c, x, z) {
    if (c.type !== WEDGE) return c.y1;
    let t = c.axis === 0 ? (x - c.x0) / (c.x1 - c.x0) : (z - c.z0) / (c.z1 - c.z0);
    if (c.dir < 0) t = 1 - t;
    return c.ylow + (c.y1 - c.ylow) * clamp(t, 0, 1);
  }

  /** Ruft fn für jeden aktiven Kollider auf, dessen Zelle den Bereich berührt (ohne Duplikate). */
  forNear(x, z, r, fn) {
    const stamp = ++this.stamp;
    const i0 = clamp(Math.floor((x - r + HALF) / CELL), 0, N - 1);
    const i1 = clamp(Math.floor((x + r + HALF) / CELL), 0, N - 1);
    const j0 = clamp(Math.floor((z - r + HALF) / CELL), 0, N - 1);
    const j1 = clamp(Math.floor((z + r + HALF) / CELL), 0, N - 1);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const cell = this.cells[j * N + i];
        if (!cell) continue;
        for (let k = 0; k < cell.length; k++) {
          const c = cell[k];
          if (c.mark === stamp) continue;
          c.mark = stamp;
          if (c.active) fn(c);
        }
      }
    }
  }

  _overlaps(c, x, z, r) {
    if (c.type === CYLINDER) {
      const d = c.r + r;
      return (x - c.cx) ** 2 + (z - c.cz) ** 2 < d * d;
    }
    const dx = x - clamp(x, c.x0, c.x1);
    const dz = z - clamp(z, c.z0, c.z1);
    return dx * dx + dz * dz < r * r;
  }

  /** Höchste tragende Fläche unterhalb von maxTop. Ergebnis: { y, collider }. */
  ground(x, z, r, maxTop, out) {
    let y = this.field.height(x, z);
    let best = null;
    this.forNear(x, z, r, (c) => {
      if (c.y0 > maxTop || !this._overlaps(c, x, z, r)) return;
      const top = this.topAt(c, x, z);
      if (top <= maxTop && top > y) {
        y = top;
        best = c;
      }
    });
    out.y = y;
    out.collider = best;
    return out;
  }

  /** Niedrigste Unterkante über einer Mindesthöhe (Decke). */
  ceiling(x, z, r, minY) {
    let y = Infinity;
    this.forNear(x, z, r, (c) => {
      if (c.y0 >= minY && c.y0 < y && this._overlaps(c, x, z, r)) y = c.y0;
    });
    return y;
  }

  /** Schiebt einen senkrechten Zylinder (Kapselnäherung) aus Hindernissen. Liefert true bei Kontakt. */
  resolve(p, r, feet, head, step) {
    let touched = false;
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      this.forNear(p.x, p.z, r, (c) => {
        if (c.y0 >= head || c.y1 <= feet + step) return;
        if (c.type === CYLINDER) {
          const dx = p.x - c.cx;
          const dz = p.z - c.cz;
          const min = c.r + r;
          const d2 = dx * dx + dz * dz;
          if (d2 >= min * min) return;
          const d = Math.sqrt(d2) || 1e-4;
          p.x = c.cx + (dx / d) * min;
          p.z = c.cz + (dz / d) * min;
          moved = true;
          return;
        }
        const nx = clamp(p.x, c.x0, c.x1);
        const nz = clamp(p.z, c.z0, c.z1);
        if (c.type === WEDGE && this.topAt(c, nx, nz) <= feet + step) return;
        const dx = p.x - nx;
        const dz = p.z - nz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) return;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          p.x = nx + (dx / d) * r;
          p.z = nz + (dz / d) * r;
        } else {
          // Mittelpunkt steckt im Quader: kürzesten Ausweg nehmen.
          const l = p.x - c.x0, ri = c.x1 - p.x, f = p.z - c.z0, b = c.z1 - p.z;
          const m = Math.min(l, ri, f, b);
          if (m === l) p.x = c.x0 - r;
          else if (m === ri) p.x = c.x1 + r;
          else if (m === f) p.z = c.z0 - r;
          else p.z = c.z1 + r;
        }
        moved = true;
      });
      if (!moved) break;
      touched = true;
    }
    return touched;
  }

  /** Strahl gegen einen Kollider; schreibt Ein-/Austritt und Normale in this._local. */
  _rayCollider(c, ox, oy, oz, dx, dy, dz, maxT) {
    const L = this._local;
    let t0 = 0, t1 = maxT, nx = 0, ny = 0, nz = 0;
    if (c.type === CYLINDER) {
      const fx = ox - c.cx, fz = oz - c.cz;
      const a = dx * dx + dz * dz;
      const b = fx * dx + fz * dz;
      const q = fx * fx + fz * fz - c.r * c.r;
      if (a < 1e-9) {
        if (q > 0) return false;
      } else {
        const disc = b * b - a * q;
        if (disc < 0) return false;
        const s = Math.sqrt(disc);
        const ta = (-b - s) / a;
        const tb = (-b + s) / a;
        if (ta > t0) {
          t0 = ta;
          nx = (fx + dx * ta) / c.r;
          nz = (fz + dz * ta) / c.r;
        }
        if (tb < t1) t1 = tb;
        if (t0 > t1) return false;
      }
    } else {
      // Platten-Test auf x und z
      if (Math.abs(dx) < 1e-9) {
        if (ox < c.x0 || ox > c.x1) return false;
      } else {
        const inv = 1 / dx;
        let a = (c.x0 - ox) * inv, b = (c.x1 - ox) * inv, n = -1;
        if (a > b) { const s = a; a = b; b = s; n = 1; }
        if (a > t0) { t0 = a; nx = n; ny = 0; nz = 0; }
        if (b < t1) t1 = b;
        if (t0 > t1) return false;
      }
      if (Math.abs(dz) < 1e-9) {
        if (oz < c.z0 || oz > c.z1) return false;
      } else {
        const inv = 1 / dz;
        let a = (c.z0 - oz) * inv, b = (c.z1 - oz) * inv, n = -1;
        if (a > b) { const s = a; a = b; b = s; n = 1; }
        if (a > t0) { t0 = a; nx = 0; ny = 0; nz = n; }
        if (b < t1) t1 = b;
        if (t0 > t1) return false;
      }
    }
    // Höhe (für alle Typen)
    if (Math.abs(dy) < 1e-9) {
      if (oy < c.y0 || oy > c.y1) return false;
    } else {
      const inv = 1 / dy;
      let a = (c.y0 - oy) * inv, b = (c.y1 - oy) * inv, n = -1;
      if (a > b) { const s = a; a = b; b = s; n = 1; }
      if (a > t0) { t0 = a; nx = 0; ny = n; nz = 0; }
      if (b < t1) t1 = b;
      if (t0 > t1) return false;
    }
    if (c.type === WEDGE) {
      // Halbraum unterhalb der geneigten Oberseite: y - k * s <= d
      const len = c.axis === 0 ? c.x1 - c.x0 : c.z1 - c.z0;
      const k = ((c.y1 - c.ylow) / len) * c.dir;
      const s0 = c.axis === 0 ? (c.dir > 0 ? c.x0 : c.x1) : (c.dir > 0 ? c.z0 : c.z1);
      const os = c.axis === 0 ? ox : oz;
      const ds = c.axis === 0 ? dx : dz;
      const f0 = oy - c.ylow - k * (os - s0);
      const f1 = dy - k * ds;
      if (Math.abs(f1) < 1e-9) {
        if (f0 > 0) return false;
      } else {
        const t = -f0 / f1;
        if (f1 < 0) {
          if (t > t0) {
            const inv = 1 / Math.sqrt(1 + k * k);
            t0 = t;
            nx = c.axis === 0 ? -k * inv : 0;
            ny = inv;
            nz = c.axis === 1 ? -k * inv : 0;
          }
        } else if (t < t1) t1 = t;
        if (t0 > t1) return false;
      }
    }
    L.t0 = t0; L.t1 = t1; L.nx = nx; L.ny = ny; L.nz = nz;
    return true;
  }

  /**
   * Strahltest gegen Kollider und Gelände (Richtung normiert).
   * skip(c) = true ignoriert einen Kollider (z. B. Glas bei Sichtlinien).
   */
  raycast(ox, oy, oz, dx, dy, dz, maxT, out, skip = null, anyHit = false) {
    out.t = maxT;
    out.exit = maxT;
    out.collider = null;
    out.terrain = false;
    let hit = false;
    const stamp = ++this.stamp;
    // Gitterdurchlauf (DDA) in der Ebene
    let i = Math.floor((ox + HALF) / CELL);
    let j = Math.floor((oz + HALF) / CELL);
    const si = dx > 0 ? 1 : -1;
    const sj = dz > 0 ? 1 : -1;
    const ddx = Math.abs(dx) < 1e-9 ? Infinity : CELL / Math.abs(dx);
    const ddz = Math.abs(dz) < 1e-9 ? Infinity : CELL / Math.abs(dz);
    let tx = ddx === Infinity ? Infinity : ((dx > 0 ? (i + 1) * CELL - HALF : i * CELL - HALF) - ox) / dx;
    let tz = ddz === Infinity ? Infinity : ((dz > 0 ? (j + 1) * CELL - HALF : j * CELL - HALF) - oz) / dz;
    let tCell = 0;
    while (tCell <= out.t) {
      if (i >= 0 && i < N && j >= 0 && j < N) {
        const cell = this.cells[j * N + i];
        if (cell) {
          for (let k = 0; k < cell.length; k++) {
            const c = cell[k];
            if (c.mark === stamp || !c.active) continue;
            c.mark = stamp;
            if (skip && skip(c)) continue;
            if (this._rayCollider(c, ox, oy, oz, dx, dy, dz, out.t)) {
              const L = this._local;
              if (L.t0 < out.t && L.t1 > 0) {
                out.t = L.t0; out.exit = L.t1; out.nx = L.nx; out.ny = L.ny; out.nz = L.nz;
                out.collider = c;
                hit = true;
                if (anyHit) return true;
              }
            }
          }
        }
      } else if ((i < 0 && si < 0) || (i >= N && si > 0) || (j < 0 && sj < 0) || (j >= N && sj > 0)) break;
      if (tx < tz) { tCell = tx; tx += ddx; i += si; } else { tCell = tz; tz += ddz; j += sj; }
    }
    const tt = this.field.raycast(ox, oy, oz, dx, dy, dz, out.t);
    if (tt < out.t) {
      out.t = tt;
      out.exit = Infinity;
      out.collider = null;
      out.terrain = true;
      const n = this.field.normal(ox + dx * tt, oz + dz * tt);
      out.nx = n.x; out.ny = n.y; out.nz = n.z;
      hit = true;
    }
    return hit;
  }

  /** Freie Sichtlinie zwischen zwei Punkten? Glas blockiert die Sicht nicht. */
  lineOfSight(ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.01) return true;
    return !this.raycast(ax, ay, az, dx / len, dy / len, dz / len, len - 0.05, LOS_HIT, SKIP_GLASS, true);
  }
}

const LOS_HIT = makeHit();
const SKIP_GLASS = (c) => c.mat === 'glas';
