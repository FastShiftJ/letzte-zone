// Gebäudegenerator. Erzeugt reine Daten (Quader, Keile, Zylinder, Glasscheiben, Fundorte),
// aus denen Physik UND Darstellung aufgebaut werden. Lokale Koordinaten: Tür zeigt nach +z.
import { LAYER as L, SURFACE_OF_LAYER } from '../../config.js';
import { createRng } from '../../core/math.js';

const H = 3;             // Geschosshöhe
const SLAB = 0.2;        // Deckenstärke
const T = 0.25;          // Außenwandstärke
const RUN = 4.4;         // Treppenlauflänge
const LANE = 1.25;       // Treppenbreite

/** Lokales Koordinatensystem eines Gebäudes mit 90°-Drehung; schreibt in world. */
export class Site {
  constructor(world, x, y, z, rot) {
    this.world = world;
    this.x = x;
    this.y = y;
    this.z = z;
    this.rot = rot;
  }

  pt(lx, lz) {
    switch (this.rot) {
      case 0: return [this.x + lx, this.z + lz];
      case 1: return [this.x + lz, this.z - lx];
      case 2: return [this.x - lx, this.z - lz];
      default: return [this.x - lz, this.z + lx];
    }
  }

  dir(nx, nz) {
    switch (this.rot) {
      case 0: return [nx, nz];
      case 1: return [nz, -nx];
      case 2: return [-nx, -nz];
      default: return [-nz, nx];
    }
  }

  _rect(x0, z0, x1, z1) {
    const [ax, az] = this.pt(x0, z0);
    const [bx, bz] = this.pt(x1, z1);
    return [Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz)];
  }

  /**
   * Quader. Optionen: solid (Kollision, Standard true), detail (nur aus der Nähe sichtbar),
   * indoor (abgedunkeltes Umgebungslicht), inner {nx,nz,layer,color}: abweichende Innenseite,
   * floor (begehbarer Boden für die Wegfindung), hidden (nur Kollision).
   */
  box(x0, y0, z0, x1, y1, z1, layer, color, o = {}) {
    const [a, b, c, d] = this._rect(x0, z0, x1, z1);
    const s = { shape: 0, x0: a, y0: this.y + y0, z0: b, x1: c, y1: this.y + y1, z1: d, layer, color, detail: !!o.detail, indoor: !!o.indoor };
    if (o.inner) {
      const [nx, nz] = this.dir(o.inner.nx, o.inner.nz);
      s.inner = { nx, nz, layer: o.inner.layer, color: o.inner.color };
    }
    if (!o.hidden) this.world.solids.push(s);
    if (o.solid !== false) {
      this.world.grid.addBox(a, s.y0, b, c, s.y1, d, o.mat || SURFACE_OF_LAYER[layer], { floor: !!o.floor });
    }
  }

  /** Keil: Oberseite steigt in lokaler Richtung (ux, uz) von ylow auf y1. */
  wedge(x0, y0, z0, x1, y1, z1, ux, uz, ylow, layer, color, o = {}) {
    const [a, b, c, d] = this._rect(x0, z0, x1, z1);
    const [wx, wz] = this.dir(ux, uz);
    const axis = Math.abs(wx) > 0.5 ? 0 : 1;
    const dir = axis === 0 ? Math.sign(wx) : Math.sign(wz);
    if (!o.hidden) {
      this.world.solids.push({
        shape: 1, x0: a, y0: this.y + y0, z0: b, x1: c, y1: this.y + y1, z1: d, axis, dir, ylow: this.y + ylow,
        layer, color, side: o.side, detail: !!o.detail, indoor: !!o.indoor,
      });
    }
    if (o.solid !== false) {
      this.world.grid.addWedge(a, this.y + y0, b, c, this.y + y1, d, axis, dir, this.y + ylow, o.mat || SURFACE_OF_LAYER[layer]);
    }
  }

  cyl(lx, lz, r, y0, y1, layer, color, o = {}) {
    const [x, z] = this.pt(lx, lz);
    this.world.cylinders.push({ x, z, r0: r, r1: o.r1 ?? r, y0: this.y + y0, y1: this.y + y1, layer, color, detail: !!o.detail, metal: o.metal || 0 });
    if (o.solid !== false) this.world.grid.addCylinder(x, z, r, this.y + y0, this.y + y1, o.mat || SURFACE_OF_LAYER[layer]);
  }

  glass(x0, y0, z0, x1, y1, z1) {
    const [a, b, c, d] = this._rect(x0, z0, x1, z1);
    this.world.addGlass(a, this.y + y0, b, c, this.y + y1, d);
  }

  loot(lx, y, lz) {
    const [x, z] = this.pt(lx, lz);
    this.world.lootSpots.push({ x, y: this.y + y, z });
  }

  chest(lx, y, lz, face = 0) {
    const [x, z] = this.pt(lx, lz);
    this.world.chestSpots.push({ x, y: this.y + y, z, rot: (face + this.rot) % 4 });
  }

  lamp(lx, y, lz, indoor = true) {
    const [x, z] = this.pt(lx, lz);
    this.world.lamps.push({ x, y: this.y + y, z, indoor });
  }

  /**
   * Außen- oder Innenwand mit Öffnungen. along: 'x' | 'z'; at: Lage der Außenfläche; out: Richtung der Außennormale.
   * open: [{a, b, lo, hi, kind: 'door' | 'window' | 'gap'}] sortiert nach a.
   */
  wall({ along, at, out, a, b, y0, y1, open = [], ext, int, t = T, trim = 0xe9e4da, detail = true }) {
    const inner = int ? (along === 'x' ? { nx: 0, nz: -out, layer: int[0], color: int[1] } : { nx: -out, nz: 0, layer: int[0], color: int[1] }) : null;
    const c0 = Math.min(at, at - out * t);
    const c1 = Math.max(at, at - out * t);
    const put = (p0, p1, lo, hi) => {
      if (p1 - p0 < 0.01 || hi - lo < 0.01) return;
      const o = { inner, indoor: !int };
      if (along === 'x') this.box(p0, lo, c0, p1, hi, c1, ext[0], ext[1], o);
      else this.box(c0, lo, p0, c1, hi, p1, ext[0], ext[1], o);
    };
    let cur = a;
    for (const w of open) {
      put(cur, w.a, y0, y1);
      if (w.lo > 0.01) put(w.a, w.b, y0, y0 + w.lo);
      put(w.a, w.b, y0 + w.hi, y1);
      cur = w.b;
      if (detail && w.kind !== 'gap') this._frame(along, at, out, t, w, y0, trim);
    }
    put(cur, b, y0, y1);
  }

  /** Rahmen, Sprossen, Fensterbank und Scheibe einer Öffnung. */
  _frame(along, at, out, t, w, y0, trim) {
    const f = 0.07;
    const mid = at - out * t * 0.5;
    const d0 = mid - 0.05, d1 = mid + 0.05;
    const lo = y0 + w.lo, hi = y0 + w.hi;
    const o = { detail: true, solid: false };
    const bar = (p0, p1, q0, q1, e0 = d0, e1 = d1, opt = o) => {
      if (along === 'x') this.box(p0, q0, e0, p1, q1, e1, L.PLANKS, trim, opt);
      else this.box(e0, q0, p0, e1, q1, p1, L.PLANKS, trim, opt);
    };
    bar(w.a, w.a + f, lo, hi);
    bar(w.b - f, w.b, lo, hi);
    bar(w.a, w.b, hi - f, hi);
    if (w.kind === 'window') {
      bar(w.a, w.b, lo, lo + f);
      const m = (w.a + w.b) / 2;
      if (w.b - w.a > 1.1) bar(m - 0.03, m + 0.03, lo, hi);
      if (hi - lo > 1.1) bar(w.a, w.b, lo + (hi - lo) * 0.66, lo + (hi - lo) * 0.66 + 0.05);
      const s0 = Math.min(at, at + out * 0.12), s1 = Math.max(at, at + out * 0.12);
      bar(w.a - 0.08, w.b + 0.08, lo - 0.07, lo, s0, s1);
      if (along === 'x') this.glass(w.a + f, lo + f, mid - 0.015, w.b - f, hi - f, mid + 0.015);
      else this.glass(mid - 0.015, lo + f, w.a + f, mid + 0.015, hi - f, w.b - f);
    }
  }

  /** Geschossdecke mit optionalem Treppenloch {x0,z0,x1,z1}. */
  slab(x0, z0, x1, z1, top, hole, floorLayer, floorColor, ceil = 0xe6e2d8) {
    const parts = [];
    if (!hole) parts.push([x0, z0, x1, z1]);
    else {
      parts.push([x0, z0, x1, hole.z0], [x0, hole.z1, x1, z1], [x0, hole.z0, hole.x0, hole.z1], [hole.x1, hole.z0, x1, hole.z1]);
    }
    for (const [a, b, c, d] of parts) {
      if (c - a < 0.01 || d - b < 0.01) continue;
      this.box(a, top - SLAB, b, c, top - 0.02, d, L.PLASTER, ceil, { indoor: true, solid: false });
      this.box(a, top - 0.02, b, c, top, d, floorLayer, floorColor, { indoor: true, solid: false });
      this.box(a, top - SLAB, b, c, top, d, floorLayer, floorColor, { hidden: true });
    }
  }

  /** Treppenlauf aus sichtbaren Stufen über einem glatten Keilkollider. */
  stairs(x0, z0, dirX, y, rise, color = 0x8d7760, layer = L.PLANKS) {
    const steps = Math.round(rise / 0.2);
    const run = RUN / steps;
    const h = rise / steps;
    for (let i = 0; i < steps; i++) {
      const a = dirX > 0 ? x0 + i * run : x0 + RUN - (i + 1) * run;
      const top = y + (i + 1) * h;
      this.box(a, Math.max(y, top - 0.45), z0, a + run + (dirX > 0 ? 0.02 : 0), top, z0 + LANE, layer, color, { indoor: true, solid: false });
    }
    this.wedge(x0, y, z0, x0 + RUN, y + rise, z0 + LANE, dirX, 0, y + 0.05, layer, color, { hidden: true });
  }

  /** Geländer um ein Treppenloch. */
  railing(hole, y, openSide, color = 0x4a4038) {
    const o = { detail: true, indoor: true, solid: false };
    const rail = (x0, z0, x1, z1) => {
      this.box(x0, y + 0.95, z0, x1, y + 1.02, z1, L.PLANKS, color, o);
      this.box(x0, y + 0.5, z0, x1, y + 0.55, z1, L.PLANKS, color, o);
      const len = Math.max(x1 - x0, z1 - z0);
      const n = Math.max(1, Math.round(len / 0.9));
      for (let i = 0; i <= n; i++) {
        const px = x1 - x0 > z1 - z0 ? x0 + (len - 0.06) * (i / n) : x0;
        const pz = x1 - x0 > z1 - z0 ? z0 : z0 + (len - 0.06) * (i / n);
        this.box(px, y, pz, px + 0.06, y + 0.95, pz + 0.06, L.PLANKS, color, o);
      }
      this.box(x0, y, z0, x1, y + 1.0, z1, L.PLANKS, color, { hidden: true, mat: 'stoff' });
    };
    rail(hole.x0, hole.z1, hole.x1, hole.z1 + 0.06);
    if (openSide > 0) rail(hole.x0 - 0.06, hole.z0, hole.x0, hole.z1);
    else rail(hole.x1, hole.z0, hole.x1 + 0.06, hole.z1);
  }
}

const EXT_PLASTER = [0xe8dcc3, 0xd9c9a8, 0xe3d2c4, 0xc9d1cf, 0xd8b99a, 0xe9e6dd, 0xc7b8a2, 0xb9c4b0];
const EXT_BRICK = [0xffffff, 0xf0ded2, 0xe2c8ba];
const ROOF_COL = [0xffffff, 0xd6b9ad, 0x9a9aa2, 0xc7a79a];
const WALLPAPER = [0xe8e2d2, 0xd3dcd2, 0xdcd2c2, 0xd2d8e0, 0xe6d6cc];
const WOOD = [0xb08a5e, 0x8c6a48, 0xc4a478, 0x6f5540];
const CLOTH = [0x7a3b3b, 0x3f5872, 0x5a6b4a, 0x8a7a5c, 0x544a66];

/** Verteilt Fenster gleichmäßig über eine Wandlänge und lässt Türen frei. */
function windows(a, b, count, width, lo, hi, doors = []) {
  const out = [...doors];
  const seg = (b - a) / count;
  for (let i = 0; i < count; i++) {
    const c = a + seg * (i + 0.5);
    const w = { a: c - width / 2, b: c + width / 2, lo, hi, kind: 'window' };
    if (doors.every((d) => w.b + 0.25 < d.a || w.a - 0.25 > d.b)) out.push(w);
  }
  return out.sort((p, q) => p.a - q.a);
}

/** Möbliert einen Raum entlang der Wände und verteilt Fundorte. */
function furnish(s, rng, room, y, kind, blocked) {
  const { x0, x1, z0, z1 } = room;
  const used = [...blocked];
  const fits = (a, b, c, d) => a >= x0 && c <= x1 && b >= z0 && d <= z1
    && used.every((u) => c <= u[0] || a >= u[2] || d <= u[1] || b >= u[3]);
  const o = { detail: true, indoor: true };
  const deco = { detail: true, indoor: true, solid: false };
  const wood = rng.pick(WOOD);
  const cloth = rng.pick(CLOTH);
  // Sucht einen Wandplatz: side 0 = z0, 1 = z1, 2 = x0, 3 = x1
  const along = (len, dep, build) => {
    for (let i = 0; i < 10; i++) {
      const side = rng.int(0, 3);
      const horizontal = side < 2;
      const min = horizontal ? x0 : z0;
      const max = (horizontal ? x1 : z1) - len;
      if (max < min) continue;
      const p = rng.range(min, max);
      const r = horizontal
        ? [p, side === 0 ? z0 : z1 - dep, p + len, side === 0 ? z0 + dep : z1]
        : [side === 2 ? x0 : x1 - dep, p, side === 2 ? x0 + dep : x1, p + len];
      if (!fits(...r)) continue;
      used.push([r[0] - 0.05, r[1] - 0.05, r[2] + 0.05, r[3] + 0.05]);
      build(r, side);
      return r;
    }
    return null;
  };
  const table = (r, h, col) => {
    s.box(r[0], y + h - 0.06, r[1], r[2], y + h, r[3], L.PLANKS, col, deco);
    for (const [px, pz] of [[r[0] + 0.05, r[1] + 0.05], [r[2] - 0.12, r[1] + 0.05], [r[0] + 0.05, r[3] - 0.12], [r[2] - 0.12, r[3] - 0.12]]) {
      s.box(px, y, pz, px + 0.07, y + h - 0.06, pz + 0.07, L.PLANKS, col, deco);
    }
    s.box(r[0], y, r[1], r[2], y + h, r[3], L.PLANKS, col, { hidden: true });
  };
  const shelf = (r, side, h, col) => {
    s.box(r[0], y, r[1], r[2], y + h, r[3], L.PLANKS, col, { hidden: true });
    const back = 0.04;
    const b = [...r];
    if (side === 0) b[3] = b[1] + back; else if (side === 1) b[1] = b[3] - back;
    else if (side === 2) b[2] = b[0] + back; else b[0] = b[2] - back;
    s.box(b[0], y, b[1], b[2], y + h, b[3], L.PLANKS, col, deco);
    for (let k = 0; k <= 4; k++) s.box(r[0], y + (h - 0.05) * (k / 4), r[1], r[2], y + (h - 0.05) * (k / 4) + 0.05, r[3], L.PLANKS, col, deco);
    if (side < 2) {
      s.box(r[0], y, r[1], r[0] + 0.05, y + h, r[3], L.PLANKS, col, deco);
      s.box(r[2] - 0.05, y, r[1], r[2], y + h, r[3], L.PLANKS, col, deco);
    } else {
      s.box(r[0], y, r[1], r[2], y + h, r[1] + 0.05, L.PLANKS, col, deco);
      s.box(r[0], y, r[3] - 0.05, r[2], y + h, r[3], L.PLANKS, col, deco);
    }
    for (let k = 0; k < 3; k++) {
      const yy = y + (h - 0.05) * (k / 4) + 0.05;
      const t = rng.range(0.15, 0.6);
      const cx = r[0] + (r[2] - r[0]) * t, cz = r[1] + (r[3] - r[1]) * t;
      s.box(cx - 0.1, yy, cz - 0.1, cx + 0.12, yy + 0.24, cz + 0.12, L.FABRIC, rng.pick(CLOTH), deco);
    }
  };

  if (kind === 'living') {
    along(2.0, 0.85, (r, side) => {
      s.box(r[0], y, r[1], r[2], y + 0.44, r[3], L.FABRIC, cloth, o);
      const b = [...r];
      if (side === 0) b[3] = b[1] + 0.24; else if (side === 1) b[1] = b[3] - 0.24;
      else if (side === 2) b[2] = b[0] + 0.24; else b[0] = b[2] - 0.24;
      s.box(b[0], y + 0.44, b[1], b[2], y + 0.86, b[3], L.FABRIC, cloth, o);
    });
    along(1.3, 0.38, (r, side) => shelf(r, side, 1.9, wood));
    along(1.5, 0.45, (r) => {
      s.box(r[0], y, r[1], r[2], y + 0.5, r[3], L.PLANKS, wood, o);
      const cx = (r[0] + r[2]) / 2, cz = (r[1] + r[3]) / 2;
      const wide = r[2] - r[0] > r[3] - r[1];
      s.box(cx - (wide ? 0.5 : 0.04), y + 0.55, cz - (wide ? 0.04 : 0.5), cx + (wide ? 0.5 : 0.04), y + 1.15, cz + (wide ? 0.04 : 0.5), L.METAL, 0x15171a, deco);
    });
  } else if (kind === 'kitchen') {
    along(2.4, 0.62, (r) => {
      s.box(r[0], y, r[1], r[2], y + 0.86, r[3], L.PLANKS, 0xd8d3c6, o);
      s.box(r[0] - 0.02, y + 0.86, r[1] - 0.02, r[2] + 0.02, y + 0.91, r[3] + 0.02, L.CONCRETE, 0x9a948a, deco);
    });
    along(0.7, 0.7, (r) => s.box(r[0], y, r[1], r[2], y + 1.8, r[3], L.METAL, 0xdfe3e6, o));
    along(1.4, 0.9, (r) => table(r, 0.76, wood));
  } else if (kind === 'bedroom') {
    along(2.05, 1.5, (r) => {
      s.box(r[0], y, r[1], r[2], y + 0.3, r[3], L.PLANKS, wood, o);
      s.box(r[0] + 0.05, y + 0.3, r[1] + 0.05, r[2] - 0.05, y + 0.52, r[3] - 0.05, L.FABRIC, 0xe5e0d6, deco);
      s.box(r[0] + 0.05, y + 0.52, r[1] + 0.05, r[2] - 0.55, y + 0.56, r[3] - 0.05, L.FABRIC, cloth, deco);
    });
    along(1.6, 0.6, (r) => s.box(r[0], y, r[1], r[2], y + 2.0, r[3], L.PLANKS, wood, o));
    along(0.5, 0.45, (r) => s.box(r[0], y, r[1], r[2], y + 0.5, r[3], L.PLANKS, wood, o));
  } else if (kind === 'office' || kind === 'shop') {
    along(1.6, 0.8, (r) => table(r, 0.74, wood));
    along(1.4, 0.42, (r, side) => shelf(r, side, 1.9, 0xb9bcc0));
    if (kind === 'shop') {
      along(2.0, 0.42, (r, side) => shelf(r, side, 1.8, 0xc9c2b2));
      along(2.2, 0.7, (r) => s.box(r[0], y, r[1], r[2], y + 1.0, r[3], L.PLANKS, wood, o));
    }
  }

  // Fundorte auf freier Bodenfläche
  const spots = (x1 - x0) * (z1 - z0) > 14 ? 2 : 1;
  for (let k = 0; k < spots; k++) {
    for (let i = 0; i < 12; i++) {
      const px = rng.range(x0 + 0.5, x1 - 0.5), pz = rng.range(z0 + 0.5, z1 - 0.5);
      if (!fits(px - 0.35, pz - 0.35, px + 0.35, pz + 0.35)) continue;
      used.push([px - 0.4, pz - 0.4, px + 0.4, pz + 0.4]);
      s.loot(px, y, pz);
      break;
    }
  }
  if (rng.chance(0.2)) {
    along(1.0, 0.65, (r, side) => s.chest((r[0] + r[2]) / 2, y, (r[1] + r[3]) / 2, [0, 2, 1, 3][side]));
  }
}

/** Mehrgeschossiges Wohn- oder Geschäftshaus; gemeinsamer Kern der meisten Gebäudetypen. */
function block(s, rng, opt) {
  const { w, d, floors, ext, roof } = opt;
  const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
  const ix0 = x0 + T, ix1 = x1 - T, iz0 = z0 + T, iz1 = z1 - T;
  const paper = rng.pick(WALLPAPER);
  const int = [L.PLASTER, paper];
  const floorCol = rng.pick([0xffffff, 0xd9c2a4, 0xb89a7a]);
  const trim = rng.pick([0xf0ece2, 0x5b4634, 0x3d4a44, 0xe9e4da]);
  const doorX = opt.doorX ?? 0.5;
  // Fundament und Erdgeschossboden
  s.box(x0 - 0.12, -3, z0 - 0.12, x1 + 0.12, -0.02, z1 + 0.12, L.CONCRETE, 0xa9a59c);
  s.box(ix0, -0.02, iz0, ix1, 0, iz1, L.PARQUET, floorCol, { indoor: true, floor: true });
  s.box(doorX - 1.1, -0.6, z1, doorX + 1.1, -0.06, z1 + 1.0, L.CONCRETE, 0xb5b0a6);

  const stair = floors > 1 || opt.roofAccess;
  const sx = ix0 + (ix1 - ix0 - RUN) / 2;      // Treppenlauf mittig an der Rückwand
  const laneZ = (k) => (k % 2 === 0 ? iz0 : iz0 + LANE + 0.06);
  const holeFor = (k) => {
    // Loch in der Decke ÜBER Geschoss k; Lauf k steigt abwechselnd nach +x und -x.
    const up = k % 2 === 0 ? 1 : -1;
    const hx0 = up > 0 ? sx + 1.0 : sx;
    return { x0: hx0, x1: hx0 + RUN - 1.0, z0: laneZ(k), z1: laneZ(k) + LANE, up };
  };
  const flights = opt.roofAccess ? floors : floors - 1;
  const coreZ = iz0 + (stair ? 2 * (LANE + 0.06) + 0.25 : 0);

  for (let f = 0; f < floors; f++) {
    const y = f * H;
    const top = y + H - SLAB;
    const nW = Math.max(2, Math.round(w / 3.4)), nD = Math.max(1, Math.round(d / 4));
    const front = [];
    if (f === 0) {
      front.push({ a: doorX - 0.75, b: doorX + 0.75, lo: 0, hi: 2.2, kind: 'door' });
      if (opt.shopFront) {
        front.push({ a: x0 + 0.8, b: doorX - 1.4, lo: 0.55, hi: 2.5, kind: 'window' });
        front.push({ a: doorX + 1.4, b: x1 - 0.8, lo: 0.55, hi: 2.5, kind: 'window' });
      }
    } else if (opt.balcony) {
      front.push({ a: doorX - 0.7, b: doorX + 0.7, lo: 0, hi: 2.2, kind: 'door' });
    }
    const wf = { ext, int, trim };
    const wLo = 0.95, wHi = 2.25;
    s.wall({ along: 'x', at: z1, out: 1, a: x0, b: x1, y0: y, y1: y + H, ...wf,
      open: opt.shopFront && f === 0 ? front.sort((p, q) => p.a - q.a) : windows(x0 + 0.4, x1 - 0.4, nW, 1.2, wLo, wHi, front) });
    const back = [];
    if (f === 0 && opt.backDoor) back.push({ a: x1 - 1.9 - 0.35, b: x1 - 0.4 - 0.35, lo: 0, hi: 2.2, kind: 'door' });
    s.wall({ along: 'x', at: z0, out: -1, a: x0, b: x1, y0: y, y1: y + H, ...wf,
      open: stair ? back : windows(x0 + 0.4, x1 - 0.4, nW, 1.1, wLo + 0.1, wHi, back) });
    s.wall({ along: 'z', at: x0, out: -1, a: iz0, b: iz1, y0: y, y1: y + H, ...wf, open: windows(coreZ, iz1, nD, 1.1, wLo, wHi) });
    s.wall({ along: 'z', at: x1, out: 1, a: iz0, b: iz1, y0: y, y1: y + H, ...wf, open: windows(coreZ, iz1, nD, 1.1, wLo, wHi) });

    // Decke / nächster Boden
    const hole = f < flights ? holeFor(f) : null;
    const topMost = f === floors - 1;
    if (!topMost || roof === 'flat') {
      s.slab(ix0, iz0, ix1, iz1, y + H, hole, topMost ? L.CONCRETE : L.PARQUET, topMost ? 0x8f8d88 : floorCol);
    } else {
      s.box(ix0, top, iz0, ix1, y + H, iz1, L.PLASTER, 0xe6e2d8, { indoor: true });
    }
    if (hole) {
      s.stairs(sx, laneZ(f), hole.up, y, H);
      s.railing(hole, y + H, hole.up, 0x4a4038);
    }

    // Innenwände: Trennung Treppenhaus/Wohnbereich und Raumteiler
    const rooms = [];
    // Lage so gewählt, dass weder Tür noch Fenster getroffen werden; im EG ganzzahlig für das Wegfindungsgitter.
    const split = { 10: [-2, 1.75], 12: [-2, 2.8], 14: [-3, 3] }[w][f % 2];
    if (!(opt.shopFront && f === 0)) {
      const gz = coreZ + 0.9;
      const dz = Math.floor(gz) + 0.5 > gz - 0.2 ? Math.floor(gz) + 0.5 : Math.floor(gz) + 1.5;
      s.wall({ along: 'z', at: split + 0.07, out: 1, t: 0.14, a: coreZ, b: iz1, y0: y, y1: top, ext: int, int: null, detail: false,
        open: [{ a: dz - 0.7, b: dz + 0.7, lo: 0, hi: 2.15, kind: 'gap' }] });
      const doorZone = [split - 0.9, dz - 0.9, split + 1.0, dz + 0.9];
      rooms.push([{ x0: ix0 + 0.05, x1: split - 0.1, z0: coreZ, z1: iz1 - 0.05 }, doorZone]);
      rooms.push([{ x0: split + 0.12, x1: ix1 - 0.05, z0: coreZ, z1: iz1 - 0.05 }, doorZone]);
    } else {
      rooms.push([{ x0: ix0 + 0.05, x1: ix1 - 0.05, z0: coreZ, z1: iz1 - 0.05 }, null]);
    }
    const entry = [doorX - 1.0, iz1 - 1.7, doorX + 1.0, iz1 + 0.1];
    const corridor = [ix0, coreZ - 0.1, ix1, coreZ + 0.75];
    const backZone = [x1 - 2.5, iz0, x1, iz0 + 1.6];
    rooms.forEach(([room, dz], i) => {
      const blocked = [entry, backZone];
      if (stair) blocked.push(corridor);
      if (dz) blocked.push(dz);
      const kind = opt.shopFront && f === 0 ? 'shop' : opt.kinds ? opt.kinds[(f * 2 + i) % opt.kinds.length] : 'office';
      furnish(s, rng, room, y, kind, blocked);
      if (rng.chance(0.85)) {
        const lx = (room.x0 + room.x1) / 2, lz = (room.z0 + room.z1) / 2;
        s.box(lx - 0.2, top - 0.08, lz - 0.2, lx + 0.2, top - 0.02, lz + 0.2, L.PLASTER, 0xfff6e0, { detail: true, indoor: true, solid: false });
        s.lamp(lx, top - 0.35, lz);
      }
    });

    if (f > 0 && opt.balcony) {
      const b0 = doorX - 1.6, b1 = doorX + 1.6;
      s.box(b0, y - 0.18, z1, b1, y, z1 + 1.3, L.CONCRETE, 0xb9b4aa);
      const g = { mat: 'metall' };
      s.box(b0, y, z1 + 1.24, b1, y + 0.12, z1 + 1.3, L.METAL, 0x3a3d40, g);
      s.box(b0, y + 0.95, z1 + 1.22, b1, y + 1.02, z1 + 1.3, L.METAL, 0x3a3d40, g);
      for (let k = 0; k <= 12; k++) {
        const bx = b0 + (b1 - b0 - 0.04) * (k / 12);
        s.box(bx, y + 0.12, z1 + 1.25, bx + 0.04, y + 0.95, z1 + 1.28, L.METAL, 0x3a3d40, { detail: true, solid: false });
      }
      s.box(b0, y, z1 + 1.24, b1, y + 1.0, z1 + 1.3, L.METAL, 0, { hidden: true, mat: 'stoff' });
      for (const bx of [b0, b1 - 0.06]) {
        s.box(bx, y, z1, bx + 0.06, y + 1.02, z1 + 1.3, L.METAL, 0x3a3d40, { ...g });
      }
    }
  }

  const topY = floors * H;
  // Eckquader und Gesims für ein plastisches Äußeres
  if (opt.cornice) {
    for (let f = 1; f <= floors; f++) {
      const yy = f * H - 0.12, e = f === floors ? 0.22 : 0.08, hh = f === floors ? 0.3 : 0.14;
      const o = { solid: false };
      s.box(x0 - e, yy, z1, x1 + e, yy + hh, z1 + e, L.PLASTER, trim, o);
      s.box(x0 - e, yy, z0 - e, x1 + e, yy + hh, z0, L.PLASTER, trim, o);
      s.box(x0 - e, yy, z0, x0, yy + hh, z1, L.PLASTER, trim, o);
      s.box(x1, yy, z0, x1 + e, yy + hh, z1, L.PLASTER, trim, o);
    }
  }

  if (roof === 'flat') {
    // Attika
    const p = 0.95, c = ext;
    s.box(x0, topY, z1 - T, x1, topY + p, z1, c[0], c[1]);
    s.box(x0, topY, z0, x1, topY + p, z0 + T, c[0], c[1]);
    s.box(x0, topY, iz0, x0 + T, topY + p, iz1, c[0], c[1]);
    s.box(x1 - T, topY, iz0, x1, topY + p, iz1, c[0], c[1]);
    for (const [a, b, c2, d2] of [[x0 - 0.06, z1 - T - 0.06, x1 + 0.06, z1 + 0.06], [x0 - 0.06, z0 - 0.06, x1 + 0.06, z0 + T + 0.06],
      [x0 - 0.06, iz0, x0 + T + 0.06, iz1], [x1 - T - 0.06, iz0, x1 + 0.06, iz1]]) {
      s.box(a, topY + p, b, c2, topY + p + 0.08, d2, L.CONCRETE, 0x9d9a93, { solid: false });
    }
    // Technik auf dem Dach
    const ax = ix1 - 2.2, az = iz1 - 2.4;
    s.box(ax, topY, az, ax + 1.4, topY + 1.0, az + 1.1, L.CORRUGATED, 0xc5c9cc);
    s.cyl(ax + 0.7, az - 1.2, 0.16, topY, topY + 1.5, L.METAL, 0x8c9196, { detail: true });
    if (opt.roofAccess) {
      // Treppenhauskopf
      const h = holeFor(floors - 1);
      const hz0 = iz0, hz1 = laneZ(1) + LANE + 0.2;
      const hx0 = h.x0 - 0.35, hx1 = h.x1 + (h.up > 0 ? 1.4 : 0.35);
      const ex0 = h.up > 0 ? hx0 : hx0 - 1.05;
      const ew = [L.PLASTER, 0xcfc9bd];
      s.wall({ along: 'x', at: hz1 + T, out: 1, a: ex0, b: hx1, y0: topY, y1: topY + 2.6, ext: ew, int, detail: false });
      s.wall({ along: 'z', at: h.up > 0 ? ex0 - T : hx1 + T, out: h.up > 0 ? -1 : 1, a: hz0, b: hz1 + T, y0: topY, y1: topY + 2.6, ext: ew, int, detail: false });
      s.wall({ along: 'x', at: z0, out: -1, a: ex0, b: hx1, y0: topY + 0.95, y1: topY + 2.6, ext: ew, int, detail: false });
      s.box(ex0 - T - 0.15, topY + 2.6, hz0 - T, hx1 + T + 0.15, topY + 2.8, hz1 + T + 0.15, L.CONCRETE, 0x8f8d88);
      s.chest(ix0 + 1.0, topY, iz1 - 1.4, 0);
    }
    s.loot(ix0 + 2.5, topY, iz1 - 2.5);
  } else if (roof === 'gable') {
    gable(s, rng, x0, x1, z0, z1, topY, ext, rng.pick(ROOF_COL), L.ROOF, opt.pitch || 0.62);
    s.box(x1 - 2.6, topY + 0.4, z0 + 1.6, x1 - 1.9, topY + d * 0.31 + 1.3, z0 + 2.3, L.BRICK, 0xd8b8a8);
  }
}

/** Satteldach mit First entlang x. */
function gable(s, rng, x0, x1, z0, z1, y, ext, color, layer, pitch) {
  const hd = (z1 - z0) / 2;
  const rise = hd * pitch;
  const e = 0.45;
  // Giebeldreiecke in Wandfarbe
  s.wedge(x0, y, z0, x1, y + rise, 0, 0, 1, y, ext[0], ext[1], { solid: false });
  s.wedge(x0, y, 0, x1, y + rise, z1, 0, -1, y, ext[0], ext[1], { solid: false });
  // Dachhaut als dünne, überstehende Platten (sichtbar) und massive Keile (Kollision)
  const lowY = y - e * pitch;
  s.world.solids.push(roofPlate(s, x0 - 0.35, z0 - e, x1 + 0.35, 0, lowY, y + rise, 1, layer, color));
  s.world.solids.push(roofPlate(s, x0 - 0.35, 0, x1 + 0.35, z1 + e, lowY, y + rise, -1, layer, color));
  s.wedge(x0 - 0.35, y - 0.05, z0 - e, x1 + 0.35, y + rise + 0.16, 0, 0, 1, lowY + 0.16, layer, color, { hidden: true });
  s.wedge(x0 - 0.35, y - 0.05, 0, x1 + 0.35, y + rise + 0.16, z1 + e, 0, -1, lowY + 0.16, layer, color, { hidden: true });
}

function roofPlate(s, x0, z0, x1, z1, ylow, yhigh, dirZ, layer, color) {
  const [a, b, c, d] = s._rect(x0, z0, x1, z1);
  const [wx, wz] = s.dir(0, dirZ);
  const axis = Math.abs(wx) > 0.5 ? 0 : 1;
  return {
    shape: 2, x0: a, z0: b, x1: c, z1: d, y0: s.y + ylow, y1: s.y + yhigh + 0.16, ylow: s.y + ylow + 0.16,
    thick: 0.16, axis, dir: axis === 0 ? Math.sign(wx) : Math.sign(wz), layer, color, detail: false, indoor: false,
  };
}

/** Lagerhalle oder Scheune mit Toren, Hochfenstern und optionaler Galerie. */
function hall(s, rng, opt) {
  const { w, d, h, ext, roofLayer, roofColor } = opt;
  const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
  const int = [ext[0], opt.intColor ?? 0xb9b9b4];
  s.box(x0 - 0.1, -3, z0 - 0.1, x1 + 0.1, -0.02, z1 + 0.1, L.CONCRETE, 0x9c9a94);
  s.box(x0 + T, -0.02, z0 + T, x1 - T, 0, z1 - T, L.CONCRETE, 0xa5a29b, { indoor: true, floor: true });
  const gw = opt.gate;
  s.box(-gw / 2 - 0.5, -0.8, z1, gw / 2 + 0.5, -0.07, z1 + 1.6, L.CONCRETE, 0x9c9a94);
  s.box(-gw / 2 - 0.5, -0.8, z0 - 1.6, gw / 2 + 0.5, -0.07, z0, L.CONCRETE, 0x9c9a94);
  const gate = [{ a: -gw / 2, b: gw / 2, lo: 0, hi: opt.gateH, kind: 'door' }];
  s.wall({ along: 'x', at: z1, out: 1, a: x0, b: x1, y0: 0, y1: h, ext, int, open: gate, trim: opt.trim });
  s.wall({ along: 'x', at: z0, out: -1, a: x0, b: x1, y0: 0, y1: h, ext, int, open: gate, trim: opt.trim });
  const n = Math.round(d / 4.2);
  const side = windows(z0 + 1, z1 - 1, n, 1.8, h - 2.0, h - 0.9);
  const sideDoor = { a: 3.5 - 0.75, b: 3.5 + 0.75, lo: 0, hi: 2.2, kind: 'door' };
  // Hochfenster und Seitentür liegen in verschiedenen Höhen: Wand in zwei Zonen teilen.
  const cut = h - 2.3;
  for (const [at, out] of [[x0, -1], [x1, 1]]) {
    s.wall({ along: 'z', at, out, a: z0 + T, b: z1 - T, y0: 0, y1: cut, ext, int, open: out > 0 ? [sideDoor] : [], trim: opt.trim });
    s.wall({ along: 'z', at, out, a: z0 + T, b: z1 - T, y0: cut, y1: h, ext, int, open: side.map((q) => ({ ...q, lo: q.lo - cut, hi: q.hi - cut })), trim: opt.trim });
    // Stützpfeiler außen
    for (let k = 0; k <= n; k++) {
      const pz = z0 + 0.2 + ((d - 0.7) * k) / n;
      s.box(out > 0 ? at : at - 0.14, 0, pz, out > 0 ? at + 0.14 : at, h, pz + 0.3, L.METAL, opt.frame, { solid: false });
    }
  }
  // Satteldach mit First entlang z: über gedrehtes Hilfssystem
  const r = new Site(s.world, s.x, s.y, s.z, (s.rot + 1) % 4);
  gable(r, rng, z0, z1, x0, x1, h, ext, roofColor, roofLayer, opt.pitch);
  s.box(x0 + T, h - 0.12, z0 + T, x1 - T, h, z1 - T, L.PLANKS, 0x8f8a80, { indoor: true });
  // Binder unter dem Dach
  for (let k = 1; k < n; k++) {
    const pz = z0 + (d * k) / n;
    s.box(x0 + T, h - 0.5, pz - 0.09, x1 - T, h - 0.12, pz + 0.09, L.METAL, opt.frame, { indoor: true, solid: false });
  }
  s.lamp(0, h - 0.8, -d / 4);
  s.lamp(0, h - 0.8, d / 4);
}

const crate = (s, x, z, y, size, color) => {
  s.box(x - size / 2, y, z - size / 2, x + size / 2, y + size, z + size / 2, L.PLANKS, color, { indoor: true });
  const e = 0.03, b = size * 0.12, h = size / 2;
  const o = { indoor: true, solid: false, detail: true };
  for (const [a, c] of [[-h, -h], [h - b, -h], [-h, h - b], [h - b, h - b]]) {
    s.box(x + a - e, y, z + c - e, x + a + b + e, y + size + e, z + c + b + e, L.PLANKS, 0x7a6146, o);
  }
};

const BUILDERS = {
  house: (s, rng) => block(s, rng, {
    w: 10, d: 8, floors: 1, roof: 'gable', pitch: 0.75, ext: rng.chance(0.4) ? [L.BRICK, rng.pick(EXT_BRICK)] : [L.PLASTER, rng.pick(EXT_PLASTER)],
    kinds: ['living', 'kitchen', 'bedroom'], backDoor: true,
  }),
  house2: (s, rng) => block(s, rng, {
    w: 10, d: 10, floors: 2, roof: 'gable', pitch: 0.7, ext: rng.chance(0.4) ? [L.BRICK, rng.pick(EXT_BRICK)] : [L.PLASTER, rng.pick(EXT_PLASTER)],
    kinds: ['kitchen', 'living', 'bedroom', 'bedroom'], backDoor: true, balcony: rng.chance(0.4),
  }),
  apartment: (s, rng, b) => block(s, rng, {
    w: 14, d: 12, floors: b.floors || 3, roof: 'flat', roofAccess: true, cornice: true,
    ext: rng.chance(0.45) ? [L.BRICK, rng.pick(EXT_BRICK)] : [L.PLASTER, rng.pick(EXT_PLASTER)],
    kinds: ['living', 'kitchen', 'bedroom', 'office'], balcony: rng.chance(0.65), backDoor: true,
  }),
  shop: (s, rng) => {
    const floors = rng.int(1, 2);
    block(s, rng, {
      w: 12, d: 10, floors, roof: 'flat', roofAccess: floors === 2, cornice: true, shopFront: true, partition: true,
      ext: [L.PLASTER, rng.pick(EXT_PLASTER)], kinds: ['office', 'living', 'bedroom'], backDoor: true,
    });
    // Markise
    const col = rng.pick([0xa23a3a, 0x2f6b56, 0x33597f, 0xb98a2e]);
    s.wedge(-5.4, 2.55, 5, 5.4, 3.15, 6.3, 0, -1, 2.62, L.FABRIC, col, { solid: false });
    s.box(-3.6, 3.25, 5, 3.6, 3.95, 5.12, L.METAL, col, { solid: false });
  },
  warehouse: (s, rng, b) => {
    const pal = [[0x8fa3ad, 0x55626a], [0xa8553f, 0x5c3a30], [0xb9b48f, 0x5f5d4a]][b.variant || 0];
    hall(s, rng, { w: 16, d: 26, h: 7, gate: 4.5, gateH: 4.2, ext: [L.CORRUGATED, pal[0]], intColor: 0xa9aeb0, roofLayer: L.CORRUGATED, roofColor: 0x9aa0a4, pitch: 0.22, frame: pal[1], trim: pal[1] });
    // Galerie mit Treppe
    s.box(-7.75, 3.0, -12.75, -4.2, 3.2, 12.75, L.CORRUGATED, 0x8d9296, { indoor: true });
    s.box(-4.26, 3.2, -12.75, -4.2, 4.2, 6.2, L.METAL, 0, { hidden: true, mat: 'stoff' });
    s.box(-4.26, 4.14, -12.75, -4.2, 4.2, 6.2, L.METAL, 0xc7a02f, { indoor: true, solid: false });
    s.box(-4.26, 3.65, -12.75, -4.2, 3.7, 6.2, L.METAL, 0xc7a02f, { indoor: true, solid: false });
    for (let k = 0; k < 10; k++) {
      const pz = -12.7 + k * 2.08;
      s.box(-4.26, 3.2, pz, -4.2, 4.14, pz + 0.06, L.METAL, 0xc7a02f, { indoor: true, solid: false, detail: true });
      if (k % 3 === 0) s.box(-4.4, 0, pz, -4.2, 3.0, pz + 0.2, L.METAL, 0x5a5f63, { indoor: true });
    }
    s.box(-4.2, 3.0, 10.8, -2.75, 3.2, 12.0, L.CORRUGATED, 0x8d9296, { indoor: true });
    // Lauf entlang z über gedrehtes Hilfssystem (dessen +x entspricht hier +z)
    const st = new Site(s.world, ...(() => { const [x, z] = s.pt(-3.4, 8.6); return [x, s.y, z]; })(), (s.rot + 3) % 4);
    st.stairs(-RUN / 2, -LANE / 2, 1, 0, 3.2, 0x7d8286, L.CORRUGATED);
    for (const [x, z, y, sz] of [[4.6, -9, 0, 1.4], [6.1, -9.2, 0, 1.4], [5.3, -9.1, 1.4, 1.2], [5.6, -4, 0, 1.6], [5.4, 8.5, 0, 1.4], [3.6, 9.2, 0, 1.2], [-1.2, -7, 0, 1.5], [1.4, 3.2, 0, 1.3], [-6.2, -4, 0, 1.4]]) {
      crate(s, x, z, y, sz, rng.pick(WOOD));
    }
    for (const [x, z] of [[2.6, -5.4], [-1.5, 1.2], [6.6, 0.8], [2.2, 10.6], [-6.4, 2.2]]) s.loot(x, 0, z);
    for (const z of [-10, -3, 3]) s.loot(-6, 3.2, z);
    s.chest(-6.8, 3.2, -7, 1);
    if (rng.chance(0.6)) s.chest(6.9, 0, 5, 3);
  },
  barn: (s, rng) => {
    hall(s, rng, { w: 10, d: 14, h: 4.6, gate: 3.5, gateH: 3.2, ext: [L.PLANKS, rng.pick([0x9b4a38, 0x7d6a52, 0x8a8576])], intColor: 0xa88b68, roofLayer: L.ROOF, roofColor: 0xb39a8c, pitch: 0.8, frame: 0x6b5a46, trim: 0xe5ddcc });
    for (const [x, z, y] of [[-3.6, -5, 0], [-3.6, -3.4, 0], [-3.6, -4.2, 0.9], [3.7, 5, 0]]) {
      s.box(x - 0.8, y, z - 0.7, x + 0.8, y + 0.9, z + 0.7, L.FABRIC, 0xd2b058, { indoor: true, mat: 'stoff' });
    }
    for (const [x, z] of [[2.6, -4.6], [-2.4, 0.6], [0.4, 4.2]]) s.loot(x, 0, z);
    if (rng.chance(0.5)) s.chest(3.9, 0, -2, 3);
  },
  bunker: (s, rng) => {
    const ext = [L.CONCRETE, 0x8f9084], int = [L.CONCRETE, 0xa6a69a];
    const slit = (a, b) => ({ a, b, lo: 1.3, hi: 1.75, kind: 'gap' });
    s.box(-6.3, -3, -4.3, 6.3, -0.02, 4.3, L.CONCRETE, 0x85867b);
    s.box(-5.5, -0.02, -3.5, 5.5, 0, 3.5, L.CONCRETE, 0x77786e, { indoor: true, floor: true });
    const door = { a: -0.25, b: 1.25, lo: 0, hi: 2.2, kind: 'gap' };
    s.wall({ along: 'x', at: 4, out: 1, a: -6, b: 6, y0: 0, y1: 3, ext, int, t: 0.5, detail: false, open: [slit(-4.6, -2.6), door, slit(2.6, 4.6)] });
    s.wall({ along: 'x', at: -4, out: -1, a: -6, b: 6, y0: 0, y1: 3, ext, int, t: 0.5, detail: false, open: [slit(-4.6, -2.6), slit(2.6, 4.6)] });
    s.wall({ along: 'z', at: -6, out: -1, a: -3.5, b: 3.5, y0: 0, y1: 3, ext, int, t: 0.5, detail: false, open: [slit(-1, 1)] });
    s.wall({ along: 'z', at: 6, out: 1, a: -3.5, b: 3.5, y0: 0, y1: 3, ext, int, t: 0.5, detail: false, open: [slit(-1, 1)] });
    s.box(-6.3, 3, -4.3, 6.3, 3.5, 4.3, L.CONCRETE, 0x85867b);
    for (const [x, z] of [[-3.4, 2], [3.4, 2.1]]) {
      s.box(x - 0.9, 0, z - 0.4, x + 0.9, 0.45, z + 0.4, L.FABRIC, 0x5f6347, { indoor: true });
    }
    crate(s, 4.6, -2.6, 0, 1.1, 0x6d7350);
    s.loot(-4, 0, -1.6);
    s.loot(2.6, 0, -2);
    s.loot(-1.5, 0, -2.4);
    s.chest(-4.9, 0, -2.9, 0);
    s.lamp(0, 2.6, 0);
  },
  tower: (s, rng) => {
    // Hölzerner Wachturm: zwei Treppenläufe zur überdachten Plattform
    const c = 0x8a6f50;
    for (const [x, z] of [[-3.8, -2.8], [3.6, -2.8], [-3.8, 2.6], [3.6, 2.6]]) s.box(x, -2, z, x + 0.22, 8.6, z + 0.22, L.PLANKS, c);
    s.stairs(-RUN / 2, -2.6, 1, 0, H, c);
    s.box(RUN / 2, H - 0.2, -2.8, 3.8, H, 0.2, L.PLANKS, c);
    s.stairs(-RUN / 2, -1.2, -1, H, H, c);
    s.box(-RUN / 2, H - 0.3, -1.2, RUN / 2, H, 0.05, L.PLANKS, c);
    s.box(-3.8, 2 * H - 0.2, -2.8, -RUN / 2, 2 * H, 2.8, L.PLANKS, c);
    s.box(-RUN / 2, 2 * H - 0.2, 0.05, 3.8, 2 * H, 2.8, L.PLANKS, c);
    const o = { mat: 'holz' };
    s.box(-3.8, 6, 2.72, 3.8, 7, 2.8, L.PLANKS, c, o);
    s.box(-3.8, 6, -2.8, -3.72, 7, 2.8, L.PLANKS, c, o);
    s.box(3.72, 6, 0.05, 3.8, 7, 2.8, L.PLANKS, c, o);
    s.box(-1.1, 6, 0.0, 3.8, 7, 0.06, L.PLANKS, c, o);
    s.box(-4.1, 8.6, -3.1, 4.1, 8.75, 3.1, L.CORRUGATED, 0x7c8287);
    s.loot(1.6, 6, 1.5);
    s.chest(3.0, 6, 1.6, 3);
    s.loot(-2.9, 0, 1.4);
  },
  church: (s, rng) => {
    // Kirchenschiff mit Satteldach (First entlang z) und massivem Turm
    const ext = [L.PLASTER, 0xe9e2d0], int = [L.PLASTER, 0xefe9db];
    const w = 12, z0 = -14, z1 = 8, h = 7.5;
    s.box(-w / 2 - 0.2, -3, z0 - 0.2, w / 2 + 0.2, -0.02, 14.2, L.CONCRETE, 0xa09c92);
    s.box(-w / 2 + 0.4, -0.02, z0 + 0.4, w / 2 - 0.4, 0, z1 - 0.4, L.PAVING, 0xcac4b8, { indoor: true, floor: true });
    const gothic = windows(z0 + 1, z1 - 1, 5, 1.2, 1.6, 5.4);
    s.wall({ along: 'z', at: -w / 2, out: -1, t: 0.4, a: z0, b: z1, y0: 0, y1: h, ext, int, open: gothic });
    const right = gothic.slice();
    right[4] = { a: right[4].a - 0.2, b: right[4].b + 0.2, lo: 0, hi: 2.4, kind: 'door' };
    s.wall({ along: 'z', at: w / 2, out: 1, t: 0.4, a: z0, b: z1, y0: 0, y1: h, ext, int, open: right });
    s.wall({ along: 'x', at: z0, out: -1, t: 0.4, a: -w / 2 + 0.4, b: w / 2 - 0.4, y0: 0, y1: h, ext, int, open: windows(-5, 5, 3, 1.1, 2, 5.6) });
    s.wall({ along: 'x', at: z1, out: 1, t: 0.4, a: -w / 2 + 0.4, b: w / 2 - 0.4, y0: 0, y1: h, ext, int, open: [{ a: -0.5, b: 1.5, lo: 0, hi: 2.8, kind: 'door' }] });
    const r = new Site(s.world, s.x, s.y, s.z, (s.rot + 3) % 4);
    gable(r, rng, z0, z1, -w / 2, w / 2, h, ext, 0xb49a90, L.ROOF, 0.95);
    s.box(-w / 2 + 0.4, h - 0.15, z0 + 0.4, w / 2 - 0.4, h, z1 - 0.4, L.PLANKS, 0x7a6248, { indoor: true });
    // Turm über der Vorhalle (Durchgang bleibt frei)
    const tw = 3.2, tz0 = 8, tz1 = 14;
    s.wall({ along: 'z', at: -tw, out: -1, t: 0.6, a: tz0, b: tz1, y0: 0, y1: 5, ext, int });
    s.wall({ along: 'z', at: tw, out: 1, t: 0.6, a: tz0, b: tz1, y0: 0, y1: 5, ext, int });
    s.wall({ along: 'x', at: tz1, out: 1, t: 0.6, a: -tw + 0.6, b: tw - 0.6, y0: 0, y1: 5, ext, int, open: [{ a: -0.5, b: 1.5, lo: 0, hi: 2.8, kind: 'door' }] });
    s.box(-tw + 0.6, -0.02, tz0 - 0.4, tw - 0.6, 0, tz1 - 0.6, L.PAVING, 0xcac4b8, { indoor: true, floor: true });
    s.box(-tw, 5, tz0, tw, 17, tz1, ext[0], ext[1]);
    for (const yy of [5, 11, 16.6]) s.box(-tw - 0.2, yy, tz0 - 0.2, tw + 0.2, yy + 0.35, tz1 + 0.2, L.CONCRETE, 0xb5afa2, { solid: false });
    for (const o of [-1, 1]) {
      s.box(-0.7, 12.4, o > 0 ? tz1 : tz0 - 0.05, 0.7, 15.4, o > 0 ? tz1 + 0.05 : tz0, L.PLANKS, 0x4b4238, { solid: false });
      s.box(o > 0 ? tw : -tw - 0.05, 12.4, 10.3, o > 0 ? tw + 0.05 : -tw, 15.4, 11.7, L.PLANKS, 0x4b4238, { solid: false });
    }
    const [px, pz] = s.pt(0, 11);
    s.world.pyramids.push({ x: px, z: pz, y0: s.y + 17, y1: s.y + 27, r: 4.9, layer: L.ROOF, color: 0x7f8c84 });
    s.world.grid.addCylinder(px, pz, 2.2, s.y + 17, s.y + 21, 'stein');
    for (let k = 0; k < 6; k++) {
      for (const sx of [-1, 1]) {
        const bx0 = sx < 0 ? -4.4 : 1.9, bz = -9 + k * 2;
        s.box(bx0, 0, bz, bx0 + 2.6, 0.45, bz + 0.45, L.PLANKS, 0x6f5339, { indoor: true });
        s.box(bx0, 0.45, bz + 0.4, bx0 + 2.6, 0.95, bz + 0.48, L.PLANKS, 0x6f5339, { indoor: true });
      }
    }
    s.box(-1.4, 0, -12.6, 1.4, 1.0, -11.6, L.CONCRETE, 0xd8d2c4, { indoor: true });
    s.chest(3.6, 0, -12.6, 0);
    s.chest(-3.6, 0, -12.6, 0);
    for (const z of [-10, -4, 2, 5]) s.loot(0.3, 0, z);
    s.lamp(0, 5.5, -6);
    s.lamp(0, 5.5, 2);
  },
  gas: (s, rng) => {
    // Tankstelle: Laden hinten, Zapfsäulen unter dem Dach vorne
    const shop = new Site(s.world, ...(() => { const [x, z] = s.pt(0, -3); return [x, s.y, z]; })(), s.rot);
    block(shop, rng, { w: 12, d: 8, floors: 1, roof: 'flat', shopFront: true, partition: true, ext: [L.PLASTER, 0xe8e6df], kinds: ['office'], backDoor: true });
    s.box(-8, -0.6, 2, 8, -0.06, 12, L.CONCRETE, 0x9a9892);
    s.box(-7.5, 4.6, 2.8, 7.5, 5.3, 11.4, L.METAL, 0xf0eee8);
    s.box(-7.6, 4.75, 2.7, 7.6, 5.1, 11.5, L.METAL, 0xc23a2e, { solid: false });
    for (const x of [-4.5, 4.5]) {
      s.box(x - 0.18, -0.06, 6.9, x + 0.18, 4.6, 7.3, L.METAL, 0xdedbd2);
      s.box(x - 0.9, -0.06, 6.4, x + 0.9, 0.1, 7.8, L.CONCRETE, 0xc9c4b8);
      s.box(x - 0.75, 0.1, 6.75, x - 0.25, 1.7, 7.45, L.METAL, 0xc23a2e);
      s.box(x + 0.25, 0.1, 6.75, x + 0.75, 1.7, 7.45, L.METAL, 0xc23a2e);
      s.lamp(x, 4.3, 7.1, false);
    }
    s.loot(2.2, -0.06, 9.8);
  },
};

/** Baut ein geplantes Gebäude an seiner Position auf. */
export function buildBuilding(world, b, seed) {
  const rng = createRng(seed);
  const site = new Site(world, b.x, b.y + 0.16, b.z, b.rot);
  BUILDERS[b.type](site, rng, b);
}
