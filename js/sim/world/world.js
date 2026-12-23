// Die Spielwelt als reine Daten: Gelände, Bebauung, Bewuchs, Fundorte, Kollision und Wegfindung.
// Wird einmal pro Sitzung erzeugt; je Runde werden nur zerbrochene Scheiben zurückgesetzt.
import { HALF, LAYER as L, WORLD_SEED, WORLD_SIZE } from '../../config.js';
import { Noise2D, clamp, createRng, lerp, smoothstep } from '../../core/math.js';
import { Navigation } from '../ai/navigation.js';
import { buildBuilding, Site } from './buildings.js';
import { ColliderGrid } from './colliders.js';
import { averageHeight, CELL, distToPolyline, flattenRect, generateBase, Heightfield, N } from './heightfield.js';
import { BRIDGES, FOOTPRINT, planLayout, RIVER, sampleRoad, TOWNS } from './layout.js';

export const MASK = WORLD_SIZE;             // Auflösung der Bodenmasken: 1 m je Texel

export class World {
  /** progress(anteil, text) ist optional; await zwischen den Schritten hält die Oberfläche reaktionsfähig. */
  static async create(progress = async () => {}) {
    const w = new World();
    await progress(0.05, 'Insel wird geformt');
    w._terrain();
    await progress(0.3, 'Straßen werden gezogen');
    w._roads();
    await progress(0.5, 'Orte werden gebaut');
    w._build();
    await progress(0.7, 'Wälder wachsen');
    w._vegetation();
    w._masks();
    await progress(0.85, 'Wege werden berechnet');
    w.nav = new Navigation(w);
    return w;
  }

  constructor() {
    this.seed = WORLD_SEED;
    this.field = new Heightfield();
    this.grid = new ColliderGrid(this.field);
    this.towns = TOWNS.map((t) => ({ ...t }));
    this.solids = [];
    this.cylinders = [];
    this.pyramids = [];
    this.glass = [];
    this.lootSpots = [];
    this.chestSpots = [];
    this.vehicleSpots = [];
    this.lamps = [];
    this.trees = [];
    this.bushes = [];
    this.rocks = [];
    this.wrecks = [];
    this._g = { y: 0, collider: null };
  }

  _terrain() {
    generateBase(this.field, RIVER, this.seed);
    for (const t of this.towns) {
      const avg = averageHeight(this.field, t.x, t.z, 24);
      // Vorgegebene Höhe, leicht zum natürlichen Gelände hin verschoben
      t.y = t.id === 'funkstation' ? clamp(avg, 48, 78) : lerp(t.h, clamp(avg, t.h - 2, t.h + 4), 0.5);
      flattenRect(this.field, t.x, t.z, t.hx, t.hz, t.y, t.id === 'funkstation' ? 34 : 46);
    }
    this.layout = planLayout(this.seed + 3, this.towns);
    for (const b of this.layout.buildings) {
      const town = this.towns.find((t) => t.id === b.town);
      if (town) {
        b.y = town.y;
        continue;
      }
      const [w, d] = FOOTPRINT[b.type];
      b.y = Math.max(2.4, averageHeight(this.field, b.x, b.z, 8));
      flattenRect(this.field, b.x, b.z, (b.rot % 2 ? d : w) / 2 + 3, (b.rot % 2 ? w : d) / 2 + 3, b.y, 16);
    }
  }

  _roads() {
    const f = this.field;
    const best = new Float32Array(N * N).fill(Infinity);
    const level = new Float32Array(N * N);
    // Bodenmasken für Darstellung und Logik
    this.roadSide = new Float32Array(MASK * MASK).fill(99);   // vorzeichenbehafteter Abstand zur Fahrbahnmitte
    this.roadAlong = new Float32Array(MASK * MASK);
    this.roadType = new Uint8Array(MASK * MASK);
    this.roadSecond = new Float32Array(MASK * MASK).fill(99); // Abstand zur zweitnächsten Straße (Kreuzungen)
    this.roadIndex = new Int16Array(MASK * MASK).fill(-1);
    this.roads = this.layout.roads.map((r) => ({ type: r.type, half: r.type === 2 ? 2.1 : 3.4, samples: sampleRoad(r.pts) }));

    this.roads.forEach((road, ri) => {
      const s = road.samples;
      const pin = s.map((p) => {
        const br = BRIDGES.find((b) => Math.abs(p.z - b.z) < 3 && p.x > b.x0 - 5 && p.x < b.x1 + 5);
        return br ? br.deck : null;
      });
      let h = s.map((p, i) => pin[i] ?? Math.max(1.8, f.height(p.x, p.z)));
      for (let pass = 0; pass < 14; pass++) {
        const q = h.slice();
        for (let i = 1; i < h.length - 1; i++) q[i] = pin[i] ?? (h[i - 1] + 2 * h[i] + h[i + 1]) / 4;
        h = q;
      }
      s.forEach((p, i) => { p.y = h[i]; p.bridge = pin[i] !== null; });
      for (let i = 0; i < s.length - 1; i++) {
        const a = s[i], b = s[i + 1];
        const dx = b.x - a.x, dz = b.z - a.z;
        const len = Math.hypot(dx, dz) || 1e-6;
        const inBridge = BRIDGES.some((br) => Math.abs(a.z - br.z) < 3 && a.x > br.x0 - 1 && a.x < br.x1 + 1);
        if (!inBridge) {
          const R = 13;
          const i0 = clamp(Math.floor((Math.min(a.x, b.x) - R + HALF) / CELL), 0, N - 1), i1 = clamp(Math.ceil((Math.max(a.x, b.x) + R + HALF) / CELL), 0, N - 1);
          const j0 = clamp(Math.floor((Math.min(a.z, b.z) - R + HALF) / CELL), 0, N - 1), j1 = clamp(Math.ceil((Math.max(a.z, b.z) + R + HALF) / CELL), 0, N - 1);
          for (let j = j0; j <= j1; j++) {
            for (let k = i0; k <= i1; k++) {
              const x = k * CELL - HALF, z = j * CELL - HALF;
              const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (len * len), 0, 1);
              const d = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
              const id = j * N + k;
              if (d < best[id]) { best[id] = d; level[id] = lerp(a.y, b.y, t) - (road.type === 2 ? 0 : 0.02); }
            }
          }
        }
        const R = 14;
        const i0 = clamp(Math.floor(Math.min(a.x, b.x) - R + HALF), 0, MASK - 1), i1 = clamp(Math.ceil(Math.max(a.x, b.x) + R + HALF), 0, MASK - 1);
        const j0 = clamp(Math.floor(Math.min(a.z, b.z) - R + HALF), 0, MASK - 1), j1 = clamp(Math.ceil(Math.max(a.z, b.z) + R + HALF), 0, MASK - 1);
        for (let j = j0; j <= j1; j++) {
          for (let k = i0; k <= i1; k++) {
            const x = k + 0.5 - HALF, z = j + 0.5 - HALF;
            const tr = ((x - a.x) * dx + (z - a.z) * dz) / (len * len);
            const t = clamp(tr, 0, 1);
            const ex = x - a.x - dx * t, ez = z - a.z - dz * t;
            let d = Math.hypot(ex, ez);
            const id = j * MASK + k;
            const side = (dx * (z - a.z) - dz * (x - a.x)) >= 0 ? 1 : -1;
            const cur = Math.abs(this.roadSide[id]);
            // Feldwege treten gegenüber befestigten Straßen zurück
            const bias = road.type === 2 ? 1.5 : 0;
            const curBias = this.roadType[id] === 2 && this.roadIndex[id] >= 0 ? 1.5 : 0;
            if (d + bias < cur + curBias) {
              if (this.roadIndex[id] !== ri && this.roadIndex[id] >= 0) this.roadSecond[id] = Math.min(this.roadSecond[id], cur);
              this.roadSide[id] = d * side;
              this.roadAlong[id] = a.along + t * len;
              this.roadType[id] = road.type;
              this.roadIndex[id] = ri;
            } else if (this.roadIndex[id] !== ri && d < this.roadSecond[id]) this.roadSecond[id] = d;
          }
        }
      }
    });
    for (let id = 0; id < N * N; id++) {
      const w = 1 - smoothstep(4.6, 12, best[id]);
      if (w > 0) f.data[id] = lerp(f.data[id], level[id], w);
    }
  }

  _build() {
    this.layout.buildings.forEach((b, i) => buildBuilding(this, b, this.seed + i * 131));
    for (const b of BRIDGES) this._bridge(b);
    this._props();
  }

  _bridge(b) {
    const s = new Site(this, 0, 0, 0, 0);
    const z0 = b.z - b.width / 2, z1 = b.z + b.width / 2;
    s.box(b.x0 - 1, b.deck - 0.7, z0, b.x1 + 1, b.deck, z1, L.CONCRETE, 0xa8a49a, { floor: true });
    s.box(b.x0 - 1, b.deck, b.z - 3.4, b.x1 + 1, b.deck + 0.02, b.z + 3.4, L.ASPHALT, 0xffffff, { solid: false });
    for (const z of [z0, z1 - 0.3]) {
      s.box(b.x0 - 1, b.deck, z, b.x1 + 1, b.deck + 0.95, z + 0.3, L.CONCRETE, 0xb9b4a8);
      s.box(b.x0 - 1.1, b.deck + 0.95, z - 0.06, b.x1 + 1.1, b.deck + 1.05, z + 0.36, L.CONCRETE, 0x8f8b82, { solid: false });
    }
    for (let x = b.x0 + 8; x < b.x1 - 4; x += 12) {
      s.box(x - 0.8, -8, z0 + 0.6, x + 0.8, b.deck - 0.7, z1 - 0.6, L.CONCRETE, 0x9a968c);
    }
  }

  /** Straßenmöbel, Container, Zäune, Funkmast, Kran und Fahrzeugplätze. */
  _props() {
    const rng = createRng(this.seed + 99);
    const flat = (x, y, z) => new Site(this, x, y, z, 0);
    const clear = (x, z, r) => {
      let ok = true;
      this.grid.forNear(x, z, r, (c) => { if (this.grid._overlaps(c, x, z, r) && c.y1 > this.field.height(x, z) + 0.3) ok = false; });
      return ok;
    };
    this.clearAt = clear;

    // Laternen, Bänke und Mülltonnen an Ortsstraßen
    for (const road of this.roads.filter((r) => r.type === 1)) {
      const s = road.samples;
      for (let i = 5; i < s.length - 5; i += 11) {
        const a = s[i], b = s[i + 1];
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        const nx = -(b.z - a.z) / len, nz = (b.x - a.x) / len;
        const side = (i / 11) % 2 < 1 ? 1 : -1;
        const x = a.x + nx * side * 4.7, z = a.z + nz * side * 4.7;
        if (this.roadSecond[this.maskIndex(x, z)] < 6 || !clear(x, z, 0.6)) continue;
        const y = this.field.height(x, z);
        const q = flat(x, y, z);
        q.cyl(0, 0, 0.09, 0, 5.2, L.METAL, 0x3d4246, { r1: 0.06, metal: 0.8 });
        const ax = -nx * side, az = -nz * side;
        q.box(Math.min(0, ax * 1.3) - 0.05, 5.15, Math.min(0, az * 1.3) - 0.05, Math.max(0, ax * 1.3) + 0.05, 5.25, Math.max(0, az * 1.3) + 0.05, L.METAL, 0x3d4246, { solid: false });
        q.box(ax * 1.2 - 0.22, 5.02, az * 1.2 - 0.22, ax * 1.2 + 0.22, 5.16, az * 1.2 + 0.22, L.PLASTER, 0xfff1cf, { solid: false });
        this.lamps.push({ x: x + ax * 1.2, y: y + 4.9, z: z + az * 1.2, indoor: false });
        if (rng.chance(0.4)) {
          const bx = x + (b.x - a.x) / len * 2.4, bz = z + (b.z - a.z) / len * 2.4;
          if (clear(bx, bz, 0.7)) flat(bx, this.field.height(bx, bz), bz).cyl(0, 0, 0.3, 0, 0.95, L.METAL, rng.pick([0x3f5a45, 0x55585b]), { metal: 0.3 });
        }
      }
    }

    // Marktplatz mit Brunnen
    const alt = this.towns.find((t) => t.id === 'altenburg');
    if (alt.plaza) {
      const q = flat(alt.plaza.x, alt.y, alt.plaza.z);
      q.cyl(0, 0, 3.4, -0.4, 0.55, L.PAVING, 0xb8b2a4);
      q.cyl(0, 0, 3.0, 0.55, 0.57, L.METAL, 0x3a5d68, { solid: false });
      q.cyl(0, 0, 0.55, 0.5, 2.6, L.CONCRETE, 0xb8b2a4, { r1: 0.35 });
      q.cyl(0, 0, 1.2, 2.6, 2.8, L.CONCRETE, 0xb8b2a4);
      for (const [x, z] of [[-7, 0], [7, 0], [0, -7], [0, 7]]) {
        const wide = z !== 0;
        q.box(x - (wide ? 1 : 0.25), 0.4, z - (wide ? 0.25 : 1), x + (wide ? 1 : 0.25), 0.48, z + (wide ? 0.25 : 1), L.PLANKS, 0x8a6a48);
        q.box(x - (wide ? 0.9 : 0.2), 0, z - (wide ? 0.2 : 0.9), x + (wide ? 0.9 : 0.2), 0.4, z + (wide ? 0.2 : 0.9), L.CONCRETE, 0x7f7b73);
      }
      this.lootSpots.push({ x: alt.plaza.x + 4.6, y: alt.y, z: alt.plaza.z + 4 });
      this.chestSpots.push({ x: alt.plaza.x - 5, y: alt.y, z: alt.plaza.z - 5, rot: 0 });
    }

    // Containerstapel in Hafen und Industriepark
    const cols = [0xa2402f, 0x2f5f86, 0x3d7a55, 0xc08a2c, 0x7d8286, 0x6b4a7a];
    for (const t of this.towns.filter((q) => q.yard)) {
      const [x0, z0, x1, z1] = t.yard;
      for (let z = z0 + 2; z < z1 - 3; z += 6.5) {
        for (let x = x0 + 3.5; x < x1 - 3; x += 8.5) {
          if (rng.chance(0.24) || !clear(x, z, 4)) continue;
          const levels = rng.weighted([[1, 5], [2, 4], [3, 1.4]]);
          for (let k = 0; k < levels; k++) this._container(x + (k ? rng.range(-0.3, 0.3) : 0), t.y + k * 2.6, z, rng.pick(cols), k === 0 && rng.chance(0.35), rng);
          if (rng.chance(0.5)) this.lootSpots.push({ x: x + 0.5, y: this.field.height(x + 0.5, z + 2.6), z: z + 2.6 });
        }
      }
      this.chestSpots.push({ x: x1 - 1.4, y: t.y, z: z1 - 1.4, rot: 2 });
    }

    // Portalkran am Hafen
    const hafen = this.towns.find((t) => t.id === 'neuhafen');
    {
      const q = flat(hafen.x + 39, hafen.y, hafen.z + 28);
      const c = 0xd09a2a;
      for (const [x, z] of [[-13, -18], [13, -18], [-13, 18], [13, 18]]) {
        q.box(x - 0.5, -1, z - 0.5, x + 0.5, 17, z + 0.5, L.METAL, c);
      }
      for (const z of [-18, 18]) q.box(-13.5, 16, z - 0.6, 13.5, 17.4, z + 0.6, L.METAL, c);
      for (const x of [-4, 4]) q.box(x - 0.5, 17.4, -24, x + 0.5, 18.8, 34, L.METAL, c);
      q.box(-3.5, 15.2, 4, 3.5, 17.4, 9, L.METAL, 0xdadfe2);
      q.box(-0.06, 9, 6, 0.06, 15.2, 6.12, L.METAL, 0x333333, { solid: false });
    }

    // Funkmast: Gittermast aus vier Stielen und Streben
    const funk = this.towns.find((t) => t.id === 'funkstation');
    {
      const q = flat(funk.mast.x, funk.y, funk.mast.z);
      q.box(-3, -2, -3, 3, 0.4, 3, L.CONCRETE, 0x9c988e);
      const top = 46;
      for (let k = 0; k < 16; k++) {
        const y0 = 0.4 + (top * k) / 16, y1 = 0.4 + (top * (k + 1)) / 16;
        const r = lerp(2.2, 0.5, k / 16);
        const c = k % 2 ? 0xe6e3dc : 0xb8322a;
        for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) q.cyl(sx * r, sz * r, 0.09, y0, y1, L.METAL, c, { solid: k < 2, metal: 0.5 });
        for (const sg of [-1, 1]) {
          q.box(-r, y0, sg * r - 0.05, r, y0 + 0.08, sg * r + 0.05, L.METAL, c, { solid: false });
          q.box(sg * r - 0.05, y0, -r, sg * r + 0.05, y0 + 0.08, r, L.METAL, c, { solid: false });
        }
      }
      q.cyl(0, 0, 0.06, top, top + 8, L.METAL, 0xb8322a, { solid: false, metal: 0.5 });
      this.lamps.push({ x: funk.mast.x, y: funk.y + top + 7, z: funk.mast.z, indoor: false, beacon: true });
      this.chestSpots.push({ x: funk.x, y: funk.y, z: funk.z + 2, rot: 0 });
    }

    // Holzzäune um Dorfhäuser
    for (const b of this.layout.buildings) {
      if (!['house', 'house2', 'barn'].includes(b.type) || b.town === 'altenburg' || !rng.chance(0.7)) continue;
      const [w, d] = FOOTPRINT[b.type];
      const s = new Site(this, b.x, b.y, b.z, b.rot);
      const back = -d / 2 - 5, hw = w / 2 + 1.5;
      const seg = (x0, z0, x1, z1) => {
        const n = Math.max(1, Math.round(Math.max(x1 - x0, z1 - z0) / 2));
        for (let k = 0; k < n; k++) {
          const ax = lerp(x0, x1, k / n), az = lerp(z0, z1, k / n), bx = lerp(x0, x1, (k + 1) / n), bz = lerp(z0, z1, (k + 1) / n);
          const [mx, mz] = s.pt((ax + bx) / 2, (az + bz) / 2);
          if (Math.abs(this.roadSide[this.maskIndex(mx, mz)]) < 6 || !clear(mx, mz, 0.9)) continue;
          const y = this.field.height(mx, mz) - b.y;
          for (const yy of [0.45, 0.85]) s.box(ax - 0.03, y + yy, az - 0.03, bx + 0.03, y + yy + 0.1, bz + 0.03, L.PLANKS, 0x86705a, { solid: false });
          s.box(ax - 0.06, y - 0.4, az - 0.06, ax + 0.06, y + 1.05, az + 0.06, L.PLANKS, 0x86705a, { solid: false });
          s.box(ax - 0.05, y - 0.4, az - 0.05, bx + 0.05, y + 1.0, bz + 0.05, L.PLANKS, 0, { hidden: true, mat: 'stoff' });
        }
      };
      seg(-hw, back, hw, back);
      seg(-hw, back, -hw, d / 2 - 1);
      seg(hw, back, hw, d / 2 - 3);
      if (rng.chance(0.5)) {
        const [lx, lz] = s.pt(rng.range(-3, 3), back + 2);
        this.lootSpots.push({ x: lx, y: this.field.height(lx, lz), z: lz });
      }
    }

    // Sandsackstellungen an Bunkern und Brücken
    const bags = (x, z, alongX) => {
      const y = this.field.height(x, z);
      const q = flat(x, y, z);
      for (let r = 0; r < 3; r++) {
        for (let k = 0; k < 5 - (r % 2); k++) {
          const p = -1.5 + k * 0.75 + (r % 2) * 0.37 - 0.36, a = 0.37, dd = 0.24;
          q.box(alongX ? p : -dd, r * 0.3, alongX ? -dd : p, alongX ? p + 2 * a - 0.03 : dd, r * 0.3 + 0.29, alongX ? dd : p + 2 * a - 0.03, L.FABRIC, 0xa8966f, { solid: false });
        }
      }
      q.box(alongX ? -1.9 : -0.3, -0.5, alongX ? -0.3 : -1.9, alongX ? 1.9 : 0.3, 0.92, alongX ? 0.3 : 1.9, L.SAND, 0, { hidden: true });
    };
    for (const b of this.layout.buildings.filter((q) => q.type === 'bunker')) {
      const s = new Site(this, b.x, b.y, b.z, b.rot);
      for (const [lx, lz] of [[-3.5, 8], [5, 7.5]]) {
        const [x, z] = s.pt(lx, lz);
        if (clear(x, z, 2)) bags(x, z, b.rot % 2 === 0);
      }
    }
    for (const b of BRIDGES) for (const x of [b.x0 - 7, b.x1 + 7]) bags(x, b.z + (x < 0 ? 5.6 : -5.6), false);

    // Autowracks als Deckung und Fahrzeugplätze entlang der Straßen
    for (const road of this.roads) {
      const s = road.samples;
      for (let i = 12; i < s.length - 12; i += rng.int(26, 46)) {
        const a = s[i], b = s[i + 1];
        if (a.bridge) continue;
        const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        const side = rng.chance(0.5) ? 1 : -1;
        const x = a.x - ((b.z - a.z) / len) * side * 2.3, z = a.z + ((b.x - a.x) / len) * side * 2.3;
        if (!clear(x, z, 3) || this.roadSecond[this.maskIndex(x, z)] < 7) continue;
        const alongX = Math.abs(b.x - a.x) > Math.abs(b.z - a.z);
        if (rng.chance(0.5)) this.vehicleSpots.push({ x, z, yaw: Math.atan2(-(b.x - a.x), -(b.z - a.z)) });
        else {
          const y = this.field.height(x, z);
          this.wrecks.push({ x, y, z, yaw: alongX ? Math.PI / 2 : 0, color: rng.pick([0x7d4a35, 0x5a5d60, 0x3f4f5e, 0x8a8578]) });
          const hx = alongX ? 2.2 : 0.95, hz = alongX ? 0.95 : 2.2;
          this.grid.addBox(x - hx, y, z - hz, x + hx, y + 0.95, z + hz, 'metall');
          this.grid.addBox(x - hx * 0.55, y + 0.95, z - hz * 0.62, x + hx * 0.55, y + 1.5, z + hz * 0.62, 'metall');
        }
      }
    }
  }

  _container(x, y, z, color, open, rng) {
    const s = new Site(this, x, y, z, 0);
    const a = 3, b = 1.22, h = 2.6;
    const o = {};
    if (!open) s.box(-a, 0, -b, a, h, b, L.CORRUGATED, color, o);
    else {
      s.box(-a, 0, -b, a, 0.12, b, L.PLANKS, 0x7f7466, { floor: true });
      s.box(-a, h - 0.08, -b, a, h, b, L.CORRUGATED, color);
      s.box(-a, 0.12, -b, a, h - 0.08, -b + 0.06, L.CORRUGATED, color);
      s.box(-a, 0.12, b - 0.06, a, h - 0.08, b, L.CORRUGATED, color);
      s.box(-a, 0.12, -b + 0.06, -a + 0.06, h - 0.08, b - 0.06, L.CORRUGATED, color);
      this.lootSpots.push({ x: x - 1.2, y: y + 0.12, z });
      if (rng.chance(0.4)) this.chestSpots.push({ x: x - 2.3, y: y + 0.12, z, rot: 1 });
    }
    // Rahmenprofile
    const f = { solid: false, detail: true };
    for (const [px, pz] of [[-a, -b], [a - 0.14, -b], [-a, b - 0.14], [a - 0.14, b - 0.14]]) {
      s.box(px - 0.02, 0, pz - 0.02, px + 0.16, h + 0.02, pz + 0.16, L.METAL, color, f);
    }
  }

  _vegetation() {
    const rng = createRng(this.seed + 5);
    const n = new Noise2D(this.seed + 21);
    const f = this.field;
    const inTown = (x, z, pad) => this.towns.some((t) => Math.abs(x - t.x) < t.hx + pad && Math.abs(z - t.z) < t.hz + pad);
    const roadGap = (x, z) => Math.abs(this.roadSide[this.maskIndex(x, z)]);
    const step = 6.4;
    for (let gz = -HALF + 20; gz < HALF - 20; gz += step) {
      for (let gx = -HALF + 20; gx < HALF - 20; gx += step) {
        const x = gx + rng.range(-2.7, 2.7), z = gz + rng.range(-2.7, 2.7);
        const r = rng();
        const y = f.height(x, z);
        if (y < 2.6) continue;
        const town = inTown(x, z, 2);
        const forest = smoothstep(-0.02, 0.26, n.fbm(x / 120, z / 120, 3) + (x < -210 ? 0.16 : 0) + (z < -90 ? 0.08 : 0));
        const density = town ? 0.07 : 0.05 + forest * 0.78;
        if (r > density) continue;
        const slope = f.normal(x, z).y;
        if (slope < 0.74 || roadGap(x, z) < (town ? 5.6 : 6.5)) continue;
        if (y > 74 && r > density * 0.3) continue;
        if (!this.clearAt(x, z, town ? 2.6 : 2.2)) continue;
        const north = smoothstep(60, -160, z) + smoothstep(18, 45, y);
        let type;                                             // 0 Fichte, 1 Laubbaum, 2 Birke
        const q = n.noise(x / 60 + 9, z / 60) * 0.5 + 0.5;
        if (town) type = rng.chance(0.6) ? 1 : 2;
        else if (rng() < north * 0.75) type = 0;
        else type = q > 0.62 ? 2 : rng.chance(0.82) ? 1 : 0;
        const s = type === 0 ? rng.range(0.75, 1.35) : rng.range(0.8, 1.25);
        this.trees.push({ x, y, z, type, s, rot: rng() * Math.PI * 2, tint: rng() });
        this.grid.addCylinder(x, z, (type === 0 ? 0.26 : type === 1 ? 0.33 : 0.17) * s, y - 1, y + 6 * s, 'holz', { tree: true });
      }
    }
    // Büsche
    for (let i = 0; i < 5200 && this.bushes.length < 1500; i++) {
      const x = rng.range(-HALF + 30, HALF - 30), z = rng.range(-HALF + 30, HALF - 30);
      const y = f.height(x, z);
      if (y < 2.2 || y > 82 || roadGap(x, z) < 5.4 || f.normal(x, z).y < 0.78 || !this.clearAt(x, z, 1.1)) continue;
      if (n.fbm(x / 50, z / 50, 2) < -0.12) continue;
      this.bushes.push({ x, y, z, s: rng.range(0.6, 1.35), rot: rng() * 6.28, tint: rng() });
    }
    // Felsen: am Hang und verstreut
    for (let i = 0; i < 6000 && this.rocks.length < 520; i++) {
      const x = rng.range(-HALF + 20, HALF - 20), z = rng.range(-HALF + 20, HALF - 20);
      const y = f.height(x, z);
      const steep = 1 - f.normal(x, z).y;
      if (y < -1.5 || inTown(x, z, 4) || roadGap(x, z) < 7 || !this.clearAt(x, z, 2)) continue;
      if (rng() > 0.05 + steep * 1.5 + (y < 1.6 ? 0.12 : 0) + (y > 55 ? 0.25 : 0)) continue;
      const s = rng.range(0.4, 1) ** 1.6 * 2.3 + 0.25;
      this.rocks.push({ x, y: y - s * 0.18, z, s, rot: rng() * 6.28, type: rng.int(0, 2), tint: rng() });
      if (s > 0.5) this.grid.addCylinder(x, z, s * 0.82, y - 1, y + s * 0.68, 'stein');
    }
    // Bodenloot im Gelände
    for (let i = 0; i < 260; i++) {
      const x = rng.range(-400, 400), z = rng.range(-400, 400);
      const y = f.height(x, z);
      if (y > 1.4 && y < 70 && f.normal(x, z).y > 0.85 && this.clearAt(x, z, 0.8)) this.lootSpots.push({ x, y, z, wild: true });
    }
  }

  /** Bodenmasken: r = Waldboden/Erde, g = Sand, b = Umgebungsverdeckung (Bäume/Häuser), a = Grasdichte. */
  _masks() {
    const n = new Noise2D(this.seed + 40);
    const m = new Uint8Array(MASK * MASK * 4);
    const ao = new Float32Array(MASK * MASK).fill(1);
    const splat = (x, z, r, k) => {
      const i0 = Math.max(0, Math.floor(x - r + HALF)), i1 = Math.min(MASK - 1, Math.ceil(x + r + HALF));
      const j0 = Math.max(0, Math.floor(z - r + HALF)), j1 = Math.min(MASK - 1, Math.ceil(z + r + HALF));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const d = Math.hypot(i + 0.5 - HALF - x, j + 0.5 - HALF - z) / r;
          if (d < 1) ao[j * MASK + i] *= 1 - k * (1 - d * d) ** 2;
        }
      }
    };
    for (const t of this.trees) splat(t.x, t.z, (t.type === 0 ? 3.4 : 4.6) * t.s, 0.42);
    for (const b of this.bushes) splat(b.x, b.z, 1.6 * b.s, 0.35);
    for (const r of this.rocks) splat(r.x, r.z, 1.9 * r.s, 0.4);
    const inside = new Uint8Array(MASK * MASK);
    for (const b of this.layout.buildings) {
      const [w, d] = FOOTPRINT[b.type];
      const hw = (b.rot % 2 ? d : w) / 2, hd = (b.rot % 2 ? w : d) / 2;
      const R = 5;
      for (let z = Math.floor(b.z - hd - R); z <= b.z + hd + R; z++) {
        for (let x = Math.floor(b.x - hw - R); x <= b.x + hw + R; x++) {
          const id = this.maskIndex(x + 0.5, z + 0.5);
          const dd = Math.hypot(Math.max(0, Math.abs(x + 0.5 - b.x) - hw), Math.max(0, Math.abs(z + 0.5 - b.z) - hd));
          if (dd === 0) inside[id] = 1;
          ao[id] *= 1 - 0.38 * (1 - smoothstep(0, R, dd));
        }
      }
    }
    for (let j = 0; j < MASK; j++) {
      for (let i = 0; i < MASK; i++) {
        const id = j * MASK + i;
        const x = i + 0.5 - HALF, z = j + 0.5 - HALF;
        const h = this.field.height(x, z);
        const a = ao[id];
        const v = n.fbm(x / 17, z / 17, 3);
        const d = Math.abs(this.roadSide[id]);
        const half = this.roadType[id] === 2 ? 2.1 : 3.4;
        let dirt = smoothstep(0.86, 0.6, a) * 0.85 + smoothstep(0.18, 0.5, v) * 0.55;
        dirt = Math.max(dirt, 1 - smoothstep(half - 0.2, half + 2.0 + v * 1.4, d));
        const sand = 1 - smoothstep(1.5, 2.7, h + v * 1.1);
        const steep = 1 - this.field.normal(x, z).y;
        let grass = (1 - dirt * 0.75) * (1 - sand) * (1 - smoothstep(0.16, 0.3, steep));
        grass *= smoothstep(half + 0.5, half + (this.roadType[id] === 1 ? 4 : 1.8), d) * (1 - smoothstep(66, 84, h));
        if (inside[id]) grass = 0;
        m[id * 4] = clamp(dirt, 0, 1) * 255;
        m[id * 4 + 1] = sand * 255;
        m[id * 4 + 2] = a * 255;
        m[id * 4 + 3] = clamp(grass, 0, 1) * 255;
      }
    }
    this.groundMask = m;
    this.insideMask = inside;
    this.riverDist = (x, z) => distToPolyline(RIVER, x, z);
  }

  maskIndex(x, z) {
    return clamp(Math.floor(z + HALF), 0, MASK - 1) * MASK + clamp(Math.floor(x + HALF), 0, MASK - 1);
  }

  addGlass(x0, y0, z0, x1, y1, z1) {
    const g = { id: this.glass.length, x0, y0, z0, x1, y1, z1, broken: false };
    g.collider = this.grid.addBox(x0, y0, z0, x1, y1, z1, 'glas', { glass: g.id });
    this.glass.push(g);
  }

  breakGlass(id) {
    const g = this.glass[id];
    if (g.broken) return false;
    g.broken = true;
    g.collider.active = false;
    return true;
  }

  /** Setzt rundenabhängige Zustände zurück. */
  resetDynamic() {
    for (const g of this.glass) {
      g.broken = false;
      g.collider.active = true;
    }
  }

  /** Oberfläche für Schritte, Einschläge und Fahrphysik. */
  surfaceAt(x, y, z, collider = null) {
    if (collider) return collider.mat;
    const h = this.field.height(x, z);
    if (h < -0.1 && y < 0.3) return 'wasser';
    const id = this.maskIndex(x, z);
    const d = Math.abs(this.roadSide[id]);
    if (this.roadType[id] !== 2 && d < 3.4) return 'stein';
    if (this.roadType[id] === 1 && d < 5.4) return 'stein';
    if (this.groundMask[id * 4 + 1] > 140) return 'sand';
    if (this.field.normal(x, z).y < 0.76) return 'stein';
    if (this.groundMask[id * 4] > 130) return 'erde';
    return 'gras';
  }

  /** Bodenhöhe inklusive begehbarer Kollider. */
  groundY(x, z, maxTop = Infinity, r = 0.3) {
    return this.grid.ground(x, z, r, maxTop, this._g).y;
  }

  /** Befindet sich der Punkt unter einem Dach? */
  isIndoors(x, y, z) {
    return this.insideMask[this.maskIndex(x, z)] === 1 && this.grid.ceiling(x, z, 0.1, y + 0.2) < y + 9;
  }

  /** Grundrisse aller Gebäude für die Kartendarstellung. */
  footprints() {
    const colors = { church: '#b86a52', warehouse: '#8f979b', gas: '#a8a39a', bunker: '#77786f', barn: '#9c5a3f', apartment: '#c9b79a', shop: '#cdbfa6' };
    return this.layout.buildings.map((b) => {
      const [w, d] = FOOTPRINT[b.type];
      const hw = (b.rot % 2 ? d : w) / 2, hd = (b.rot % 2 ? w : d) / 2;
      return { x0: b.x - hw, z0: b.z - hd, x1: b.x + hw, z1: b.z + hd, color: colors[b.type] || '#bd7257' };
    });
  }

  townAt(x, z) {
    return this.towns.find((t) => Math.abs(x - t.x) < t.hx + 6 && Math.abs(z - t.z) < t.hz + 6) || null;
  }
}

