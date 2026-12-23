// Bebauung: fasst alle Quader, Keile und Zylinder je 64-m-Zelle zu wenigen Meshes zusammen.
// Kleinteile (Rahmen, Geländer, Möbel) liegen in eigenen Meshes und werden mit der Entfernung ausgeblendet.
import * as THREE from 'three';
import { HALF, LAYER as L } from '../config.js';
import { TILE } from './meshBuilder.js';

const CELL = 64;
const INDOOR_SHADE = 0.4;

/** Wachsender Vertexpuffer im Format des Oberflächenmaterials. */
class Buffer {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.tint = [];
    this.surf = [];
    this.idx = [];
  }

  /** Viereck gegen den Uhrzeigersinn; p = [x,y,z]*4, uv = [u,v]*4, shade je Ecke. */
  quad(p, n, uv, layer, color, shades, metal = 0) {
    const b = this.pos.length / 3;
    for (let i = 0; i < 12; i++) this.pos.push(p[i]);
    const r = (color >> 16) & 255, g = (color >> 8) & 255, bl = color & 255;
    for (let i = 0; i < 4; i++) {
      this.nor.push(n[0] * 127, n[1] * 127, n[2] * 127, 0);
      this.uv.push(uv[i * 2], uv[i * 2 + 1]);
      this.tint.push(r, g, bl, 0);
      this.surf.push(layer, 128, metal * 255, shades[i] * 255);
    }
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(this.nor), 4, true));
    g.setAttribute('suv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('tint', new THREE.BufferAttribute(new Uint8Array(this.tint), 4, true));
    g.setAttribute('surf', new THREE.BufferAttribute(new Uint8Array(this.surf), 4, false));
    g.setIndex(this.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** UVs einer Fläche: Dielen laufen entlang der langen Seite, alles andere weltmaßstäblich. */
function mapUv(layer, a, b, la, lb) {
  const k = 1 / TILE[layer];
  const along = layer === L.PLANKS || layer === L.BARK ? la > lb : layer === L.PARQUET ? lb > la : false;
  return along ? [b * k, a * k] : [a * k, b * k];
}

function addBox(buf, s) {
  const { x0, y0, z0, x1, y1, z1 } = s;
  const lx = x1 - x0, ly = y1 - y0, lz = z1 - z0;
  const base = s.indoor ? INDOOR_SHADE : 1;
  const tall = ly > 1.5 && !s.indoor;
  // Kleinteile erhalten versetzte UVs, damit sich Maserungen nicht wiederholen
  const ox = s.detail || Math.max(lx, ly, lz) < 1.5 ? ((x0 * 7.31 + z0 * 3.17 + y0) % 1) * 3 : 0;
  const face = (axis, sign) => {
    let layer = s.layer, color = s.color, sh = base;
    if (s.inner && ((axis === 0 && s.inner.nx === sign) || (axis === 2 && s.inner.nz === sign))) {
      layer = s.inner.layer;
      color = s.inner.color;
      sh = INDOOR_SHADE;
    }
    const low = sh * (tall && axis !== 1 ? 0.78 : 1);
    if (axis === 0) {
      const x = sign > 0 ? x1 : x0;
      const uv = (z, y) => mapUv(layer, z + ox, y, lz, ly);
      if (sign > 0) buf.quad([x, y0, z1, x, y0, z0, x, y1, z0, x, y1, z1], [1, 0, 0], [...uv(z1, y0), ...uv(z0, y0), ...uv(z0, y1), ...uv(z1, y1)], layer, color, [low, low, sh, sh]);
      else buf.quad([x, y0, z0, x, y0, z1, x, y1, z1, x, y1, z0], [-1, 0, 0], [...uv(z0, y0), ...uv(z1, y0), ...uv(z1, y1), ...uv(z0, y1)], layer, color, [low, low, sh, sh]);
    } else if (axis === 2) {
      const z = sign > 0 ? z1 : z0;
      const uv = (x, y) => mapUv(layer, x + ox, y, lx, ly);
      if (sign > 0) buf.quad([x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z], [0, 0, 1], [...uv(x0, y0), ...uv(x1, y0), ...uv(x1, y1), ...uv(x0, y1)], layer, color, [low, low, sh, sh]);
      else buf.quad([x1, y0, z, x0, y0, z, x0, y1, z, x1, y1, z], [0, 0, -1], [...uv(x1, y0), ...uv(x0, y0), ...uv(x0, y1), ...uv(x1, y1)], layer, color, [low, low, sh, sh]);
    } else {
      const y = sign > 0 ? y1 : y0;
      const uv = (x, z) => mapUv(layer, x + ox, z, lx, lz);
      const q = sign > 0 ? sh : sh * 0.7;
      if (sign > 0) buf.quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], [0, 1, 0], [...uv(x0, z1), ...uv(x1, z1), ...uv(x1, z0), ...uv(x0, z0)], layer, color, [q, q, q, q]);
      else buf.quad([x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1], [0, -1, 0], [...uv(x0, z0), ...uv(x1, z0), ...uv(x1, z1), ...uv(x0, z1)], layer, color, [q, q, q, q]);
    }
  };
  for (const a of [0, 1, 2]) { face(a, 1); face(a, -1); }
}

/** Keil (shape 1) oder Dachplatte (shape 2): Oberseite steigt entlang axis/dir von ylow nach y1. */
function addSlope(buf, s) {
  const { x0, x1, z0, z1 } = s;
  const top = (x, z) => {
    const t = s.axis === 0 ? (x - x0) / (x1 - x0) : (z - z0) / (z1 - z0);
    const k = s.dir > 0 ? t : 1 - t;
    return s.ylow + (s.y1 - s.ylow) * k;
  };
  const bot = s.shape === 2 ? (x, z) => top(x, z) - s.thick : () => s.y0;
  const run = s.axis === 0 ? x1 - x0 : z1 - z0;
  const rise = s.y1 - s.ylow;
  const len = Math.hypot(run, rise);
  const ny = run / len, nh = (-rise / len) * s.dir;
  const n = s.axis === 0 ? [nh, ny, 0] : [0, ny, nh];
  const sh = s.indoor ? INDOOR_SHADE : 1;
  const k = 1 / TILE[s.layer];
  // Dachziegel: v läuft von der Traufe zum First
  const uvTop = (x, z) => {
    const along = s.axis === 0 ? x : z, side = s.axis === 0 ? z : x;
    return [side * k, (along * s.dir * (len / run)) * k * -1];
  };
  const P = (x, z, f) => [x, f(x, z), z];
  const q = (pts, nn, uv, layer, color, shade) => buf.quad(pts.flat(), nn, uv.flat(), layer, color, [shade, shade, shade, shade]);
  const T4 = [[x0, z1], [x1, z1], [x1, z0], [x0, z0]];
  q(T4.map(([x, z]) => P(x, z, top)), n, T4.map(([x, z]) => uvTop(x, z)), s.layer, s.color, sh);
  const B4 = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  if (s.shape === 2) q(B4.map(([x, z]) => P(x, z, bot)), n.map((v) => -v), B4.map(([x, z]) => mapUv(L.PLANKS, x, z, 1, 0).map((v) => v)), L.PLANKS, 0xa08868, 0.45);
  const sl = s.shape === 2 ? L.PLANKS : s.side ? s.side[0] : s.layer, sc = s.shape === 2 ? 0x8f7a60 : s.side ? s.side[1] : s.color;
  const ks = 1 / TILE[sl];
  const side = (ax, az, bx, bz, nn) => {
    const pts = [P(ax, az, bot), P(bx, bz, bot), P(bx, bz, top), P(ax, az, top)];
    q(pts, nn, pts.map((p) => [(nn[0] ? p[2] : p[0]) * ks, p[1] * ks]), sl, sc, sh);
  };
  side(x0, z1, x1, z1, [0, 0, 1]);
  side(x1, z0, x0, z0, [0, 0, -1]);
  side(x1, z1, x1, z0, [1, 0, 0]);
  side(x0, z0, x0, z1, [-1, 0, 0]);
}

function addCylinder(buf, c) {
  const seg = c.r0 > 1 ? 28 : c.r0 > 0.2 ? 16 : 8;
  const k = 1 / TILE[c.layer];
  const base = buf.pos.length / 3;
  const col = [(c.color >> 16) & 255, (c.color >> 8) & 255, c.color & 255, 0];
  const v = (x, y, z, nx, ny, nz, u, w, sh = 1) => {
    buf.pos.push(x, y, z);
    buf.nor.push(nx * 127, ny * 127, nz * 127, 0);
    buf.uv.push(u * k, w * k);
    buf.tint.push(...col);
    buf.surf.push(c.layer, 128, c.metal * 255, sh * 255);
  };
  const slope = (c.r0 - c.r1) / (c.y1 - c.y0), inv = 1 / Math.hypot(1, slope);
  const turns = Math.max(1, Math.round((2 * Math.PI * c.r0) * k)) / k;
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2, x = Math.cos(a), z = Math.sin(a);
    v(c.x + x * c.r0, c.y0, c.z + z * c.r0, x * inv, slope * inv, z * inv, (i / seg) * turns, c.y0, 0.8);
    v(c.x + x * c.r1, c.y1, c.z + z * c.r1, x * inv, slope * inv, z * inv, (i / seg) * turns, c.y1);
  }
  for (let i = 0; i < seg; i++) {
    const b = base + i * 2;
    buf.idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
  }
  const cap = buf.pos.length / 3;
  v(c.x, c.y1, c.z, 0, 1, 0, c.x, c.z);
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2, x = Math.cos(a) * c.r1, z = Math.sin(a) * c.r1;
    v(c.x + x, c.y1, c.z + z, 0, 1, 0, c.x + x, c.z + z);
  }
  for (let i = 1; i <= seg; i++) buf.idx.push(cap, cap + i + 1, cap + i);
}

function addPyramid(buf, p) {
  const h = p.y1 - p.y0, len = Math.hypot(h, p.r);
  const k = 1 / TILE[p.layer];
  const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
  for (let i = 0; i < 4; i++) {
    const [ax, az] = corners[i], [bx, bz] = corners[(i + 1) % 4];
    const nx = (ax + bx) / 2, nz = (az + bz) / 2;
    const n = [nx * (h / len), p.r / len, nz * (h / len)];
    const A = [p.x + ax * p.r, p.y0, p.z + az * p.r], B = [p.x + bx * p.r, p.y0, p.z + bz * p.r], T = [p.x, p.y1, p.z];
    buf.quad([...A, ...B, ...T, ...T], n, [0, 0, 2 * p.r * k, 0, p.r * k, -len * k, p.r * k, -len * k], p.layer, p.color, [1, 1, 1, 1]);
  }
}

export class StaticWorld {
  constructor(scene, world, materials) {
    this.world = world;
    this.group = new THREE.Group();
    scene.add(this.group);
    const cells = new Map();
    const cell = (x, z, detail) => {
      const cx = Math.floor((x + HALF) / CELL), cz = Math.floor((z + HALF) / CELL);
      const key = `${cx},${cz},${detail ? 1 : 0}`;
      if (!cells.has(key)) cells.set(key, { buf: new Buffer(), detail, x: (cx + 0.5) * CELL - HALF, z: (cz + 0.5) * CELL - HALF });
      return cells.get(key).buf;
    };
    for (const s of world.solids) {
      const inside = s.indoor && Math.max(s.x1 - s.x0, s.z1 - s.z0) < 3.2;
      const buf = cell((s.x0 + s.x1) / 2, (s.z0 + s.z1) / 2, s.detail || inside);
      if (s.shape === 0) addBox(buf, s);
      else addSlope(buf, s);
    }
    for (const c of world.cylinders) addCylinder(cell(c.x, c.z, c.detail), c);
    for (const p of world.pyramids) addPyramid(cell(p.x, p.z, false), p);
    this.cells = [];
    for (const c of cells.values()) {
      const m = new THREE.Mesh(c.buf.build(), materials.surface);
      m.castShadow = !c.detail;
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      m.userData = { detail: c.detail, x: c.x, z: c.z };
      this.group.add(m);
      this.cells.push(m);
    }
    this._glass(materials);
    this._lamps(scene);
  }

  _glass(materials) {
    const panes = this.world.glass;
    this.glass = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), materials.glass, panes.length);
    this.glass.frustumCulled = false;
    this.glass.renderOrder = 2;
    this.group.add(this.glass);
    this.resetGlass();
  }

  resetGlass() {
    const m = new THREE.Matrix4();
    this.world.glass.forEach((p, i) => {
      m.makeScale(p.x1 - p.x0, p.y1 - p.y0, p.z1 - p.z0).setPosition((p.x0 + p.x1) / 2, (p.y0 + p.y1) / 2, (p.z0 + p.z1) / 2);
      this.glass.setMatrixAt(i, m);
    });
    this.glass.instanceMatrix.needsUpdate = true;
  }

  breakGlass(id) {
    this.glass.setMatrixAt(id, new THREE.Matrix4().makeScale(0, 0, 0));
    this.glass.instanceMatrix.needsUpdate = true;
  }

  /** Leuchtkörper: instanzierte, selbstleuchtende Flächen. */
  _lamps(scene) {
    const { lamps } = this.world;
    this.lampMat = [new THREE.MeshBasicMaterial({ color: 0xffffff }), new THREE.MeshBasicMaterial({ color: 0xffffff }), new THREE.MeshBasicMaterial({ color: 0xffffff })];
    const kinds = [(l) => l.indoor, (l) => !l.indoor && !l.beacon, (l) => l.beacon];
    kinds.forEach((fn, k) => {
      const list = lamps.filter(fn);
      const geo = k === 0 ? new THREE.CylinderGeometry(0.2, 0.26, 0.09, 12) : k === 1 ? new THREE.BoxGeometry(0.36, 0.05, 0.36) : new THREE.SphereGeometry(0.35, 10, 8);
      const mesh = new THREE.InstancedMesh(geo, this.lampMat[k], Math.max(1, list.length));
      const m = new THREE.Matrix4();
      list.forEach((l, i) => mesh.setMatrixAt(i, m.makeTranslation(l.x, l.y + (k === 1 ? 0.1 : 0), l.z)));
      mesh.count = list.length;
      mesh.frustumCulled = false;
      this.group.add(mesh);
    });
  }

  update(camera, detail, day, time) {
    const { x, z, y } = camera.position;
    for (const m of this.cells) {
      if (!m.userData.detail) continue;
      const d = Math.hypot(Math.max(0, Math.abs(m.userData.x - x) - CELL / 2), Math.max(0, Math.abs(m.userData.z - z) - CELL / 2), Math.max(0, y - 40));
      m.visible = d < detail;
    }
    const night = 1 - day;
    this.lampMat[0].color.setRGB(3.2, 2.6, 1.8);
    this.lampMat[1].color.setRGB(0.6, 0.58, 0.5).lerp(new THREE.Color(5, 3.9, 2.3), night);
    this.lampMat[2].color.setRGB(1, 0.05, 0.03).multiplyScalar((Math.sin(time * 3) > 0.2 ? 6 : 0.3) * (0.3 + night));
  }
}
