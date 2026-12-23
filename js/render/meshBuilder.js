// Geometrie-Baukasten: sammelt Quader, Rohre, Profile und Rotationskörper in einer einzigen
// Geometrie mit den Vertexdaten des Oberflächenmaterials (suv, tint, surf) und optionalem Skinning.
import * as THREE from 'three';
import { LAYER } from '../config.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** Kachelgröße der Texturebenen in Metern (für weltmaßstäbliche UVs). */
export const TILE = [2.6, 2.0, 3.2, 1.6, 2.4, 2.6, 2.0, 2.2, 0.5, 3.0, 3.0, 3.0, 5.0, 3.4, 1.2, 1.0];

export class MeshBuilder {
  constructor({ skinned = false } = {}) {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.tint = [];
    this.surf = [];
    this.idx = [];
    this.skinned = skinned;
    this.skinI = [];
    this.skinW = [];
    this.m = new THREE.Matrix4();
    this.nm = new THREE.Matrix3();
    this.stack = [];
    this.style({});
  }

  get count() {
    return this.pos.length / 3;
  }

  /** Aktueller Stil für nachfolgende Teile. paint = 1 übernimmt die Lack-/Outfitfarbe. */
  style({ color = 0xffffff, layer = LAYER.METAL, rough = 1, metal = 0, shade = 1, paint = 0, tile = null }) {
    this.c = [(color >> 16) & 255, (color >> 8) & 255, color & 255, paint * 255];
    this.s = [layer, Math.min(255, rough * 128), metal * 255, shade * 255];
    this.tile = 1 / (tile || TILE[layer]);
    return this;
  }

  push(fn) {
    this.stack.push(this.m.clone());
    fn(this);
    this.m.copy(this.stack.pop());
    this.nm.getNormalMatrix(this.m);
    return this;
  }

  translate(x, y, z) {
    this.m.multiply(new THREE.Matrix4().makeTranslation(x, y, z));
    this.nm.getNormalMatrix(this.m);
    return this;
  }

  rotate(x, y, z) {
    this.m.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x, y, z)));
    this.nm.getNormalMatrix(this.m);
    return this;
  }

  scale(x, y = x, z = x) {
    this.m.multiply(new THREE.Matrix4().makeScale(x, y, z));
    this.nm.getNormalMatrix(this.m);
    return this;
  }

  vert(p, n, u, v, weights = null) {
    const i = this.count;
    const q = p.clone().applyMatrix4(this.m);
    const k = n.clone().applyMatrix3(this.nm).normalize();
    this.pos.push(q.x, q.y, q.z);
    this.nor.push(k.x, k.y, k.z);
    this.uv.push(u * this.tile, v * this.tile);
    this.tint.push(...this.c);
    this.surf.push(...this.s);
    if (this.skinned) {
      const w = weights || this.bone || [[0, 1]];
      for (let j = 0; j < 4; j++) {
        this.skinI.push(w[j] ? w[j][0] : 0);
        this.skinW.push(w[j] ? w[j][1] : 0);
      }
    }
    return i;
  }

  tri(a, b, c) {
    this.idx.push(a, b, c);
  }

  /** Viereck aus vier Punkten (gegen den Uhrzeigersinn) mit planaren UVs. */
  quad(a, b, c, d) {
    const n = b.clone().sub(a).cross(d.clone().sub(a)).normalize();
    const w = a.distanceTo(b), h = a.distanceTo(d);
    const i = this.vert(a, n, 0, 0);
    this.vert(b, n, w, 0);
    this.vert(c, n, w, h);
    this.vert(d, n, 0, h);
    this.tri(i, i + 1, i + 2);
    this.tri(i, i + 2, i + 3);
  }

  /** Quader um den Mittelpunkt mit angefasten Kanten (fangen Glanzlichter ein). */
  box(cx, cy, cz, sx, sy, sz, bevel = 0) {
    const h = [sx / 2, sy / 2, sz / 2];
    const b = Math.min(bevel, h[0] * 0.9, h[1] * 0.9, h[2] * 0.9);
    const o = V(cx, cy, cz);
    const at = (x, y, z) => V(x, y, z).add(o);
    for (let ax = 0; ax < 3; ax++) {
      const u = (ax + 1) % 3, w = (ax + 2) % 3;
      for (const s of [-1, 1]) {
        const p = (a, c) => { const r = [0, 0, 0]; r[ax] = s * h[ax]; r[u] = a * (h[u] - b); r[w] = c * (h[w] - b); return at(...r); };
        const q = [p(-1, -1), p(1, -1), p(1, 1), p(-1, 1)];
        if (s > 0) this.quad(q[0], q[1], q[2], q[3]); else this.quad(q[0], q[3], q[2], q[1]);
      }
      if (b <= 0) continue;
      // Fasen entlang dieser Achse
      for (const su of [-1, 1]) {
        for (const sw of [-1, 1]) {
          const p = (e, f) => {
            const r = [0, 0, 0];
            r[ax] = e * (h[ax] - b);
            r[u] = su * (f ? h[u] : h[u] - b);
            r[w] = sw * (f ? h[w] - b : h[w]);
            return at(...r);
          };
          const q = [p(-1, 1), p(1, 1), p(1, 0), p(-1, 0)];
          if (su * sw < 0) this.quad(q[0], q[1], q[2], q[3]); else this.quad(q[0], q[3], q[2], q[1]);
        }
      }
    }
    if (b > 0) {
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
        const p0 = at(x * h[0], y * (h[1] - b), z * (h[2] - b)), p1 = at(x * (h[0] - b), y * h[1], z * (h[2] - b)), p2 = at(x * (h[0] - b), y * (h[1] - b), z * h[2]);
        const n = V(x, y, z).normalize();
        const i = this.vert(p0, n, 0, 0);
        this.vert(p1, n, b, 0);
        this.vert(p2, n, 0, b);
        if (x * y * z > 0) this.tri(i, i + 1, i + 2); else this.tri(i, i + 2, i + 1);
      }
    }
    return this;
  }

  /** Quader über Eckpunkte. */
  span(x0, y0, z0, x1, y1, z1, bevel = 0) {
    return this.box((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0), bevel);
  }

  /**
   * Rotationskörper entlang einer Achse: rings = [[position, radius], ...].
   * Eine doppelte Position mit anderem Radius erzeugt eine harte Kante.
   */
  lathe(axis, cx, cy, cz, rings, seg = 14, caps = true) {
    const A = axis === 'x' ? V(1, 0, 0) : axis === 'y' ? V(0, 1, 0) : V(0, 0, 1);
    const U = axis === 'y' ? V(1, 0, 0) : V(0, 1, 0);
    const W = A.clone().cross(U);
    const o = V(cx, cy, cz);
    const dir = (t) => U.clone().multiplyScalar(Math.cos(t)).add(W.clone().multiplyScalar(Math.sin(t)));
    for (let r = 0; r < rings.length - 1; r++) {
      const [p0, r0] = rings[r], [p1, r1] = rings[r + 1];
      if (Math.abs(p1 - p0) < 1e-6 && Math.abs(r1 - r0) < 1e-6) continue;
      const slope = V(p1 - p0, r1 - r0, 0).normalize();
      const base = this.count;
      for (let i = 0; i <= seg; i++) {
        const t = (i / seg) * Math.PI * 2;
        const d = dir(t);
        const n = d.clone().multiplyScalar(slope.x).addScaledVector(A, -slope.y);
        const mid = Math.max(r0, r1);
        this.vert(o.clone().addScaledVector(A, p0).addScaledVector(d, r0), n, t * mid, p0);
        this.vert(o.clone().addScaledVector(A, p1).addScaledVector(d, r1), n, t * mid, p1);
      }
      for (let i = 0; i < seg; i++) {
        const k = base + i * 2;
        this.tri(k, k + 2, k + 1);
        this.tri(k + 1, k + 2, k + 3);
      }
    }
    if (caps) {
      for (const [e, s] of [[rings[0], -1], [rings[rings.length - 1], 1]]) {
        if (e[1] < 1e-4) continue;
        const n = A.clone().multiplyScalar(s);
        const c = this.vert(o.clone().addScaledVector(A, e[0]), n, 0, 0);
        for (let i = 0; i <= seg; i++) {
          const t = (i / seg) * Math.PI * 2;
          const d = dir(t);
          this.vert(o.clone().addScaledVector(A, e[0]).addScaledVector(d, e[1]), n, Math.cos(t) * e[1], Math.sin(t) * e[1]);
        }
        for (let i = 1; i <= seg; i++) if (s > 0) this.tri(c, c + i, c + i + 1); else this.tri(c, c + i + 1, c + i);
      }
    }
    return this;
  }

  /** Rohr zwischen zwei Punkten mit optional verschiedenen Radien. */
  tube(a, b, r0, r1 = r0, seg = 8) {
    const p = V(...a), q = V(...b);
    const len = p.distanceTo(q);
    const quat = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), q.clone().sub(p).divideScalar(len || 1));
    return this.push(() => {
      this.m.multiply(new THREE.Matrix4().compose(p, quat, V(1, 1, 1)));
      this.nm.getNormalMatrix(this.m);
      this.lathe('y', 0, 0, 0, [[0, r0], [len, r1]], seg);
    });
  }

  /** Ellipsoid (optional nur ein Höhenausschnitt v0..v1, 0 = unten, 1 = oben). */
  ball(cx, cy, cz, rx, ry, rz, seg = 14, rows = 10, v0 = 0, v1 = 1) {
    const base = this.count;
    for (let j = 0; j <= rows; j++) {
      const f = (v0 + (v1 - v0) * (j / rows)) * Math.PI;
      for (let i = 0; i <= seg; i++) {
        const t = (i / seg) * Math.PI * 2;
        const x = Math.sin(f) * Math.cos(t), y = -Math.cos(f), z = Math.sin(f) * Math.sin(t);
        this.vert(V(cx + x * rx, cy + y * ry, cz + z * rz), V(x / rx, y / ry, z / rz), t * rx, f * ry);
      }
    }
    const w = seg + 1;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < seg; i++) {
        const a = base + j * w + i;
        this.tri(a, a + w, a + 1);
        this.tri(a + 1, a + w, a + w + 1);
      }
    }
    return this;
  }

  /**
   * Extrudiert ein Profil in der (z, y)-Ebene entlang x von -w/2 bis w/2, mit angefasten Kanten.
   * points: [[z, y], ...] gegen den Uhrzeigersinn, von rechts (+x) betrachtet mit -z nach vorne.
   */
  profile(points, width, bevel = 0, cx = 0) {
    const pts = points.map(([z, y]) => new THREE.Vector2(z, y));
    if (THREE.ShapeUtils.area(pts) < 0) pts.reverse();
    const n = pts.length;
    // Nach innen versetzter Umriss für die Deckflächen
    const inner = pts.map((p, i) => {
      const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
      const d0 = p.clone().sub(a).normalize(), d1 = b.clone().sub(p).normalize();
      const n0 = new THREE.Vector2(-d0.y, d0.x), n1 = new THREE.Vector2(-d1.y, d1.x);
      const m = n0.add(n1).normalize();
      const k = Math.min(1.8, 1 / Math.max(0.3, m.dot(n1)));
      return p.clone().addScaledVector(m, bevel * k);
    });
    const tris = THREE.ShapeUtils.triangulateShape(inner, []);
    const hw = width / 2;
    for (const s of [-1, 1]) {
      const base = this.count;
      for (const p of inner) this.vert(V(cx + s * hw, p.y, p.x), V(s, 0, 0), p.x, p.y);
      // Umlauf: (z, y) positiv orientiert ergibt bei Blick entlang +x eine -x-Normale
      for (const [a, b, c] of tris) if (s < 0) this.tri(base + a, base + b, base + c); else this.tri(base + a, base + c, base + b);
      if (bevel > 0) {
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const a = V(cx + s * (hw - bevel), pts[i].y, pts[i].x), b = V(cx + s * (hw - bevel), pts[j].y, pts[j].x);
          const c = V(cx + s * hw, inner[j].y, inner[j].x), d = V(cx + s * hw, inner[i].y, inner[i].x);
          if (s > 0) this.quad(a, d, c, b); else this.quad(a, b, c, d);
        }
      }
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const e = hw - bevel;
      this.quad(V(cx - e, pts[i].y, pts[i].x), V(cx + e, pts[i].y, pts[i].x), V(cx + e, pts[j].y, pts[j].x), V(cx - e, pts[j].y, pts[j].x));
    }
    return this;
  }

  /**
   * Schlauch aus Querschnitten für organische Formen. rings: [{ x, y, z, rx, rz, w, e }]
   * w = Knochengewichte, e = Superellipsen-Exponent (2 = Ellipse, größer = kantiger).
   */
  loft(rings, seg = 12, capStart = true, capEnd = true) {
    const base = this.count;
    const P = rings.map((r) => {
      const row = [];
      const e = 2 / (r.e || 2);
      for (let i = 0; i <= seg; i++) {
        const t = (i / seg) * Math.PI * 2;
        const c = Math.cos(t), s = Math.sin(t);
        row.push(V(r.x + Math.sign(c) * Math.abs(c) ** e * r.rx, r.y, r.z + Math.sign(s) * Math.abs(s) ** e * r.rz));
      }
      return row;
    });
    let len = 0;
    for (let j = 0; j < rings.length; j++) {
      if (j) len += Math.hypot(rings[j].x - rings[j - 1].x, rings[j].y - rings[j - 1].y, rings[j].z - rings[j - 1].z);
      const a = P[Math.max(0, j - 1)], b = P[Math.min(rings.length - 1, j + 1)];
      for (let i = 0; i <= seg; i++) {
        const along = b[i].clone().sub(a[i]);
        const around = P[j][(i + 1) % seg].clone().sub(P[j][(i + seg - 1) % seg]);
        const n = along.cross(around);
        if (n.lengthSq() < 1e-12) n.set(0, j ? 1 : -1, 0);
        this.vert(P[j][i], n, (i / seg) * 6.28 * Math.max(rings[j].rx, 0.05), len, rings[j].w);
      }
    }
    const w = seg + 1;
    const up = rings[rings.length - 1].y > rings[0].y;
    for (let j = 0; j < rings.length - 1; j++) {
      for (let i = 0; i < seg; i++) {
        const a = base + j * w + i;
        if (up) { this.tri(a, a + w, a + 1); this.tri(a + 1, a + w, a + w + 1); } else { this.tri(a, a + 1, a + w); this.tri(a + 1, a + w + 1, a + w); }
      }
    }
    if (!up) for (let k = base * 3; k < (base + rings.length * w) * 3; k++) this.nor[k] *= -1;
    const cap = (j, s) => {
      const r = rings[j];
      const nn = V(0, s, 0);
      const c = this.vert(V(r.x, r.y, r.z), nn, 0, 0, r.w);
      for (let i = 0; i <= seg; i++) this.vert(P[j][i], nn, P[j][i].x, P[j][i].z, r.w);
      for (let i = 1; i <= seg; i++) if (s > 0) this.tri(c, c + i + 1, c + i); else this.tri(c, c + i, c + i + 1);
    };
    if (capStart) cap(0, up ? -1 : 1);
    if (capEnd) cap(rings.length - 1, up ? 1 : -1);
    return this;
  }

  build() {
    const g = new THREE.BufferGeometry();
    const n8 = new Int8Array(this.nor.length / 3 * 4);
    for (let i = 0, j = 0; i < this.nor.length; i += 3, j += 4) {
      n8[j] = this.nor[i] * 127;
      n8[j + 1] = this.nor[i + 1] * 127;
      n8[j + 2] = this.nor[i + 2] * 127;
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(n8, 4, true));
    g.setAttribute('suv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('tint', new THREE.BufferAttribute(new Uint8Array(this.tint), 4, true));
    g.setAttribute('surf', new THREE.BufferAttribute(new Uint8Array(this.surf), 4, false));
    if (this.skinned) {
      g.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(this.skinI, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.skinW, 4));
    }
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
