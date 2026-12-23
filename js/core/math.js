// Mathe-Helfer, Zufallsgenerator und Rauschen. Bewusst ohne Three.js, damit die
// Simulation auch headless (Node, späterer Server) läuft.

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Bildratenunabhängige Annäherung von a an b. */
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const wrapAngle = (a) => {
  a = (a + Math.PI) % TAU;
  return a < 0 ? a + Math.PI : a - Math.PI;
};
/** Kürzeste Winkeldifferenz von a nach b. */
export const angleDelta = (a, b) => wrapAngle(b - a);
export const lerpAngle = (a, b, t) => a + angleDelta(a, b) * t;
export const dist2 = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);
export const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Deterministischer Zufallsgenerator (Mulberry32) mit Komfortmethoden. */
export function createRng(seed) {
  let s = seed >>> 0;
  const rng = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  rng.range = (a, b) => a + (b - a) * rng();
  rng.int = (a, b) => Math.floor(rng.range(a, b + 1));
  rng.pick = (list) => list[Math.floor(rng() * list.length)];
  rng.chance = (p) => rng() < p;
  rng.gauss = () => {
    // Box-Muller; das Maximum verhindert log(0).
    const u = Math.max(1e-9, rng());
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * rng());
  };
  /** Gewichtete Auswahl aus [[wert, gewicht], ...]. */
  rng.weighted = (pairs) => {
    let sum = 0;
    for (const p of pairs) sum += p[1];
    let r = rng() * sum;
    for (const p of pairs) if ((r -= p[1]) <= 0) return p[0];
    return pairs[pairs.length - 1][0];
  };
  return rng;
}

/** Gradientenrauschen in 2D, wahlweise kachelbar. Wertebereich etwa [-1, 1]. */
export class Noise2D {
  constructor(seed) {
    const rng = createRng(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = p[i];
      p[i] = p[j];
      p[j] = t;
    }
    this.perm = new Uint8Array(512);
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
    this.gx = new Float32Array(256);
    this.gy = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      this.gx[i] = Math.cos((i / 256) * TAU);
      this.gy[i] = Math.sin((i / 256) * TAU);
    }
  }

  /** period > 0 macht das Rauschen mit dieser Gitterperiode kachelbar. */
  noise(x, y, period = 0) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    let x0 = xi, x1 = xi + 1, y0 = yi, y1 = yi + 1;
    if (period > 0) {
      x0 = ((x0 % period) + period) % period;
      x1 = ((x1 % period) + period) % period;
      y0 = ((y0 % period) + period) % period;
      y1 = ((y1 % period) + period) % period;
    }
    const P = this.perm;
    const a = P[P[x0 & 255] + (y0 & 255)];
    const b = P[P[x1 & 255] + (y0 & 255)];
    const c = P[P[x0 & 255] + (y1 & 255)];
    const d = P[P[x1 & 255] + (y1 & 255)];
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const { gx, gy } = this;
    const na = gx[a] * fx + gy[a] * fy;
    const nb = gx[b] * (fx - 1) + gy[b] * fy;
    const nc = gx[c] * fx + gy[c] * (fy - 1);
    const nd = gx[d] * (fx - 1) + gy[d] * (fy - 1);
    return (na + (nb - na) * u + (nc - na) * v + (na - nb - nc + nd) * u * v) * 1.5;
  }

  fbm(x, y, octaves = 4, period = 0) {
    let sum = 0, amp = 0.5, norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * this.noise(x, y, period);
      norm += amp;
      amp *= 0.5;
      x *= 2;
      y *= 2;
      period *= 2;
    }
    return sum / norm;
  }

  /** Grat-Rauschen für Gebirge, Wertebereich [0, 1]. */
  ridged(x, y, octaves = 4) {
    let sum = 0, amp = 0.5, norm = 0;
    for (let i = 0; i < octaves; i++) {
      const n = 1 - Math.abs(this.noise(x, y));
      sum += amp * n * n;
      norm += amp;
      amp *= 0.5;
      x *= 2.03;
      y *= 2.03;
    }
    return sum / norm;
  }
}
