// Prozedurale PBR-Texturen. Alle Oberflächen liegen in zwei Textur-Arrays:
//   albedo:  rgb = Farbe (sRGB), a = Rauheit
//   normal:  rg = Tangentennormale, b = Kleinteilverdeckung, a = Metallanteil
// So teilen sich Gelände, Häuser, Fahrzeuge und Figuren ein einziges Material.
import * as THREE from 'three';
import { LAYER, LAYER_COUNT } from '../config.js';
import { clamp, createRng, lerp, Noise2D, smoothstep } from '../core/math.js';

const S = 512;
const PIX = S * S;

/** Vorberechnete, kachelbare Rauschfelder, aus denen alle Ebenen gemischt werden. */
function noiseFields() {
  const n = new Noise2D(911), m = new Noise2D(77);
  const make = (fn) => {
    const f = new Float32Array(PIX);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) f[y * S + x] = fn(x / S, y / S);
    return f;
  };
  const rng = createRng(5);
  const white = new Float32Array(PIX);
  for (let i = 0; i < PIX; i++) white[i] = rng() * 2 - 1;
  // Feinkorn: weichgezeichnetes Weißrauschen, damit kein Gitter des Rauschverfahrens sichtbar wird
  const fine = white.slice(), tmp = new Float32Array(PIX), kernel = [0.12, 0.23, 0.3, 0.23, 0.12];
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        let v = 0;
        for (let k = -2; k <= 2; k++) v += kernel[k + 2] * fine[((y + dy * k + S) % S) * S + ((x + dx * k + S) % S)];
        tmp[y * S + x] = v;
      }
    }
    fine.set(tmp);
  }
  for (let i = 0; i < PIX; i++) fine[i] *= 2.1;
  return {
    low: make((x, y) => n.fbm(x * 4, y * 4, 4, 4)),
    mid: make((x, y) => m.fbm(x * 12, y * 12, 3, 12)),
    high: make((x, y) => n.fbm(x * 40, y * 40, 2, 40)),
    fine,
    streakX: make((x, y) => n.fbm(x * 4, y * 64, 3, 4) * 0.6 + m.noise(x * 8, y * 128, 8) * 0.4),
    streakY: make((x, y) => m.fbm(x * 64, y * 4, 3, 64) * 0.6 + n.noise(x * 128, y * 8, 128) * 0.4),
    white,
  };
}

/** Kachelbares Zellmuster (Voronoi): liefert Abstand zur Kante und Zellnummer. */
function cells(count, seed, stretch = 1) {
  const rng = createRng(seed);
  const px = [], py = [];
  for (let i = 0; i < count * count; i++) {
    px.push(((i % count) + rng.range(0.1, 0.9)) / count);
    py.push((Math.floor(i / count) + rng.range(0.1, 0.9)) / count);
  }
  const edge = new Float32Array(PIX), id = new Uint16Array(PIX);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      const ci = Math.floor(u * count), cj = Math.floor(v * count);
      let a = 9, b = 9, best = 0;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const k = ((cj + j + count) % count) * count + ((ci + i + count) % count);
          let dx = Math.abs(px[k] - u), dy = Math.abs(py[k] - v);
          if (dx > 0.5) dx = 1 - dx;
          if (dy > 0.5) dy = 1 - dy;
          const d = Math.hypot(dx, dy * stretch) * count;
          if (d < a) { b = a; a = d; best = k; } else if (d < b) b = d;
        }
      }
      edge[y * S + x] = b - a;
      id[y * S + x] = best;
    }
  }
  return { edge, id };
}

const hash = (i) => {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** Rezepte je Ebene: schreiben Farbe (0..1), Rauheit, Höhe (für Normalen), Metall. */
function recipes(F) {
  const mix3 = (o, a, b, t) => { o.r = lerp(a[0], b[0], t); o.g = lerp(a[1], b[1], t); o.b = lerp(a[2], b[2], t); };
  const out = [];
  const stones = cells(9, 3);
  const pebbles = cells(26, 8);
  const cracks = cells(4, 15);

  out[LAYER.PLASTER] = { bump: 1.1, fn(i, x, y, o) {
    const stain = smoothstep(0.1, 0.7, F.low[i] + F.streakY[i] * 0.4);
    const v = 0.76 + F.high[i] * 0.05 + F.fine[i] * 0.03 - stain * 0.14;
    o.r = v; o.g = v * 0.985; o.b = v * 0.955; o.rough = 0.93; o.h = F.high[i] * 0.5 + F.fine[i] * 0.5;
  } };
  out[LAYER.BRICK] = { bump: 4.5, fn(i, x, y, o) {
    const rows = 26, cols = 8;
    const ry = (y / S) * rows, r = Math.floor(ry);
    const rx = (x / S) * cols + (r % 2) * 0.5, c = Math.floor(rx);
    const fx = rx - c, fy = ry - r;
    const e = Math.min(Math.min(fx, 1 - fx) * 3.2, Math.min(fy, 1 - fy)) + F.high[i] * 0.05;
    const m = smoothstep(0.07, 0.16, e);
    const t = hash((r * 31 + ((c + cols) % cols) * 7) % 997);
    const k = 0.75 + t * 0.35 + F.mid[i] * 0.16 + F.fine[i] * 0.06;
    mix3(o, [0.66, 0.63, 0.58], [0.60 * k, 0.29 * k + t * 0.04, 0.22 * k], m);
    o.rough = lerp(0.97, 0.86, m); o.h = m * 1.0 + F.high[i] * 0.22 + F.fine[i] * 0.1;
  } };
  out[LAYER.CONCRETE] = { bump: 2, fn(i, x, y, o) {
    const seam = Math.min(Math.abs((x / S) % 0.5 - 0.25) , 0.25) * 2;
    const pore = smoothstep(0.35, 0.6, F.fine[i]) * 0.12;
    const crack = smoothstep(0.03, 0.0, cracks.edge[i] + F.high[i] * 0.05) * smoothstep(0.05, 0.4, F.low[i]);
    const v = 0.72 + F.low[i] * 0.13 + F.mid[i] * 0.07 + F.fine[i] * 0.03 - pore - crack * 0.3;
    o.r = v; o.g = v * 0.99; o.b = v * 0.96; o.rough = 0.88 - F.low[i] * 0.08;
    o.h = F.high[i] * 0.25 - pore * 3 - crack * 1.2 + seam * 0;
  } };
  out[LAYER.PLANKS] = { bump: 3, fn(i, x, y, o) {
    const n = 8, p = (x / S) * n, k = Math.floor(p), f = p - k;
    const gap = smoothstep(0.0, 0.035, Math.min(f, 1 - f));
    const t = hash(k * 13 + 3);
    const cut = Math.abs(((y / S + t) % 1) - 0.5) < 0.004 ? 0.4 : 1;
    const grain = F.streakY[(i + k * 5123) % PIX];
    const v = (0.78 + t * 0.2 + grain * 0.24 + F.low[i] * 0.1) * (0.35 + 0.65 * gap) * cut;
    o.r = v * 0.96; o.g = v * 0.92; o.b = v * 0.86; o.rough = 0.82 + grain * 0.12; o.h = gap * 1.2 * cut + grain * 0.4;
  } };
  out[LAYER.ROOF] = { bump: 6, fn(i, x, y, o) {
    const rows = 9, cols = 10;
    const ry = (y / S) * rows, r = Math.floor(ry), fy = ry - r;
    const rx = (x / S) * cols + (r % 2) * 0.5, c = Math.floor(rx), fx = rx - c;
    const curve = Math.sin(fx * Math.PI);
    const lip = smoothstep(0, 0.14, fy) ;
    const t = hash(r * 17 + ((c + cols) % cols) * 5);
    const k = (0.72 + t * 0.34 + F.mid[i] * 0.2) * (0.45 + 0.55 * lip) * (0.7 + 0.3 * curve);
    const moss = smoothstep(0.25, 0.6, F.low[i]) * 0.4;
    mix3(o, [0.62 * k, 0.32 * k, 0.24 * k], [0.36 * k, 0.38 * k, 0.24 * k], moss);
    o.rough = 0.86; o.h = curve * 0.8 + (1 - fy) * 0.9 + F.high[i] * 0.1;
  } };
  out[LAYER.CORRUGATED] = { bump: 5, fn(i, x, y, o) {
    const w = Math.sin((x / S) * Math.PI * 2 * 13);
    const rust = smoothstep(0.22, 0.55, F.low[i] + F.streakY[i] * 0.35 + F.high[i] * 0.12);
    const v = 0.82 + F.mid[i] * 0.06 + w * 0.05;
    mix3(o, [v, v, v], [0.44 + F.high[i] * 0.12, 0.27 + F.high[i] * 0.06, 0.17], rust * 0.85);
    o.rough = lerp(0.42, 0.92, rust); o.metal = lerp(0.55, 0.05, rust); o.h = w * 0.9 + rust * F.high[i] * 0.3;
  } };
  out[LAYER.PARQUET] = { bump: 1.6, fn(i, x, y, o) {
    const n = 10, p = (y / S) * n, k = Math.floor(p), f = p - k;
    const q = (x / S) * 2 + hash(k) * 2, c = Math.floor(q), g = q - c;
    const gap = smoothstep(0, 0.03, Math.min(f, 1 - f)) * smoothstep(0, 0.006, Math.min(g, 1 - g));
    const t = hash(k * 7 + (c % 2) * 3);
    const grain = F.streakX[(i + k * 3111) % PIX];
    const v = (0.72 + t * 0.26 + grain * 0.2) * (0.4 + 0.6 * gap);
    o.r = v * 0.80; o.g = v * 0.60; o.b = v * 0.42; o.rough = 0.52 + grain * 0.16 + (1 - gap) * 0.3; o.h = gap + grain * 0.12;
  } };
  out[LAYER.PAVING] = { bump: 4, fn(i, x, y, o) {
    const n = 6, r = Math.floor((y / S) * n), fy = (y / S) * n - r;
    const q = (x / S) * n + (r % 2) * 0.5, c = Math.floor(q), fx = q - c;
    const e = Math.min(fx, 1 - fx, fy, 1 - fy) + F.high[i] * 0.02;
    const m = smoothstep(0.02, 0.07, e);
    const t = hash(r * 11 + ((c + n) % n) * 3);
    const v = (0.6 + t * 0.16 + F.mid[i] * 0.12 + F.fine[i] * 0.05) * (0.5 + 0.5 * m);
    o.r = v; o.g = v * 0.98; o.b = v * 0.94; o.rough = 0.86; o.h = m + F.high[i] * 0.15 + t * 0.2;
  } };
  out[LAYER.FABRIC] = { bump: 1.5, fn(i, x, y, o) {
    const a = Math.sin((x / S) * Math.PI * 2 * 128), b = Math.sin((y / S) * Math.PI * 2 * 128);
    const w = ((x >> 1) + (y >> 1)) % 2 ? a : b;
    const v = 0.86 + w * 0.06 + F.mid[i] * 0.09 + F.low[i] * 0.05;
    o.r = o.g = o.b = v; o.rough = 0.96; o.h = w * 0.45 + F.mid[i] * 0.4;
  } };
  out[LAYER.ASPHALT] = { bump: 0.55, fn(i, x, y, o) {
    const s = pebbles.edge[i], t = hash(pebbles.id[i]);
    const crack = smoothstep(0.035, 0.0, cracks.edge[i] + F.high[i] * 0.04) * smoothstep(-0.1, 0.35, F.low[i]);
    const v = 0.34 + (t - 0.5) * 0.1 * smoothstep(0, 0.4, s) + F.low[i] * 0.05 + F.fine[i] * 0.07 - crack * 0.12;
    o.r = v; o.g = v * 0.985; o.b = v * 0.965; o.rough = 0.92 - F.low[i] * 0.12; o.h = smoothstep(0, 0.35, s) * 0.5 + F.fine[i] * 0.2 - crack * 1.3;
  } };
  out[LAYER.GRASS] = { bump: 3, fn(i, x, y, o) {
    const blade = F.streakY[(i * 7 + 991) % PIX] * 0.5 + F.fine[i] * 0.5;
    const t = clamp(0.5 + F.mid[i] * 0.6 + blade * 0.3, 0, 1);
    mix3(o, [0.19, 0.235, 0.105], [0.43, 0.455, 0.235], t);
    const dry = smoothstep(0.15, 0.6, F.low[i]) * 0.35;
    mix3(o, [o.r, o.g, o.b], [0.52, 0.47, 0.27], dry);
    o.rough = 0.94; o.h = blade * 0.8 + F.high[i] * 0.5;
  } };
  out[LAYER.DIRT] = { bump: 3.5, fn(i, x, y, o) {
    const p = smoothstep(0.1, 0.5, pebbles.edge[i]) * (hash(pebbles.id[i]) > 0.72 ? 1 : 0);
    const t = clamp(0.5 + F.mid[i] * 0.6 + F.fine[i] * 0.18, 0, 1);
    mix3(o, [0.29, 0.22, 0.15], [0.48, 0.38, 0.27], t);
    if (p) mix3(o, [o.r, o.g, o.b], [0.55, 0.51, 0.45], p * 0.6);
    o.rough = 0.96; o.h = F.high[i] * 0.6 + F.mid[i] * 0.5 + p * 0.7;
  } };
  out[LAYER.ROCK] = { bump: 7, fn(i, x, y, o) {
    // Verwitterung aus gefalteten Rauschkämmen: keine Vorzugsrichtung, damit sich die drei Projektionen nicht kreuzen
    const ridge = 1 - Math.min(1, Math.abs(F.mid[i] + F.low[i] * 0.5) * 2.6), chip = 1 - Math.min(1, Math.abs(F.high[i]) * 2.4);
    const c = smoothstep(0.0, 0.1, stones.edge[i] + F.high[i] * 0.14 + F.mid[i] * 0.1);
    const v = 0.5 + F.low[i] * 0.2 + F.mid[i] * 0.12 + F.high[i] * 0.1 + F.white[i] * 0.02 - ridge * ridge * 0.1 - (1 - c) * 0.1;
    o.r = v * 1.0; o.g = v * 0.965; o.b = v * 0.91;
    const lichen = smoothstep(0.3, 0.6, F.mid[i] + F.high[i] * 0.4) * 0.35;
    mix3(o, [o.r, o.g, o.b], [0.5, 0.52, 0.36], lichen);
    o.rough = 0.9; o.h = F.low[i] * 1.5 + F.mid[i] * 0.8 - ridge * ridge * 0.35 + F.high[i] * 0.28 - chip * chip * 0.06 + c * 0.22;
  } };
  out[LAYER.SAND] = { bump: 2, fn(i, x, y, o) {
    const rip = Math.sin((y / S + F.low[i] * 0.05) * Math.PI * 2 * 14 + F.mid[i] * 2.5);
    const v = 0.9 + F.mid[i] * 0.07 + F.fine[i] * 0.05 + rip * 0.025;
    o.r = v * 0.80; o.g = v * 0.70; o.b = v * 0.52; o.rough = 0.95; o.h = rip * 0.45 + F.fine[i] * 0.2 + F.mid[i] * 0.3;
  } };
  out[LAYER.METAL] = { bump: 0.8, fn(i, x, y, o) {
    const scratch = smoothstep(0.55, 0.75, F.streakX[(i * 3 + 77) % PIX]) * 0.1;
    const wear = smoothstep(0.35, 0.6, F.low[i] + F.high[i] * 0.3);
    const v = 0.9 + F.mid[i] * 0.05 + scratch - wear * 0.1;
    o.r = o.g = o.b = v; o.rough = clamp(0.46 + F.mid[i] * 0.12 + wear * 0.2 - scratch, 0.2, 1); o.metal = 0; o.h = F.fine[i] * 0.07 + F.high[i] * 0.1 - scratch * 0.6;
  } };
  out[LAYER.BARK] = { bump: 7, fn(i, x, y, o) {
    const r = F.streakY[i] + F.mid[i] * 0.4;
    const t = smoothstep(-0.35, 0.4, r);
    mix3(o, [0.24, 0.19, 0.15], [0.55, 0.47, 0.39], t);
    o.rough = 0.95; o.h = r * 1.6 + F.high[i] * 0.3;
  } };
  return out;
}

/** Erzeugt beide Textur-Arrays; progress wird je Ebene aufgerufen. */
export async function createSurfaceArrays(anisotropy, progress) {
  const F = noiseFields();
  const list = recipes(F);
  const albedo = new Uint8Array(PIX * 4 * LAYER_COUNT);
  const normal = new Uint8Array(PIX * 4 * LAYER_COUNT);
  const H = new Float32Array(PIX);
  const o = { r: 0, g: 0, b: 0, rough: 1, h: 0, metal: 0 };
  for (let l = 0; l < LAYER_COUNT; l++) {
    const { fn, bump } = list[l];
    const base = l * PIX * 4;
    for (let y = 0, i = 0; y < S; y++) {
      for (let x = 0; x < S; x++, i++) {
        o.metal = 0;
        fn(i, x, y, o);
        const k = base + i * 4;
        albedo[k] = clamp(o.r, 0, 1) * 255;
        albedo[k + 1] = clamp(o.g, 0, 1) * 255;
        albedo[k + 2] = clamp(o.b, 0, 1) * 255;
        albedo[k + 3] = clamp(o.rough, 0.04, 1) * 255;
        normal[k + 3] = clamp(o.metal, 0, 1) * 255;
        H[i] = o.h;
      }
    }
    for (let y = 0, i = 0; y < S; y++) {
      const yu = ((y + S - 1) % S) * S, yd = ((y + 1) % S) * S;
      for (let x = 0; x < S; x++, i++) {
        const xl = (x + S - 1) % S, xr = (x + 1) % S;
        const dx = (H[y * S + xl] - H[y * S + xr]) * bump * 0.5;
        const dy = (H[yu + x] - H[yd + x]) * bump * 0.5;
        const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
        const cavity = (H[y * S + xl] + H[y * S + xr] + H[yu + x] + H[yd + x]) * 0.25 - H[i];
        const k = base + i * 4;
        normal[k] = (dx * inv * 0.5 + 0.5) * 255;
        normal[k + 1] = (dy * inv * 0.5 + 0.5) * 255;
        normal[k + 2] = clamp(1 - cavity * bump * 0.35, 0.35, 1) * 255;
      }
    }
    await progress(l / LAYER_COUNT);
  }
  const make = (data, srgb) => {
    const t = new THREE.DataArrayTexture(data, S, S, LAYER_COUNT);
    t.format = THREE.RGBAFormat;
    t.type = THREE.UnsignedByteType;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = anisotropy;
    t.needsUpdate = true;
    return t;
  };
  return { albedo: make(albedo, true), normal: make(normal, false) };
}

/** Kachelbare Wellennormalen für Wasser (rgb) mit Schaummuster im Alphakanal. */
export function createWaterTexture() {
  const N = 256;
  const n = new Noise2D(41);
  const h = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N;
      h[y * N + x] = (1 - Math.abs(n.fbm(u * 6, v * 6, 4, 6))) * 0.7 + n.fbm(u * 16, v * 16, 3, 16) * 0.35;
    }
  }
  const d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const at = (i, j) => h[((j + N) % N) * N + ((i + N) % N)];
      const dx = (at(x - 1, y) - at(x + 1, y)) * 6, dy = (at(x, y - 1) - at(x, y + 1)) * 6;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const k = (y * N + x) * 4;
      d[k] = (dx * inv * 0.5 + 0.5) * 255;
      d[k + 1] = (dy * inv * 0.5 + 0.5) * 255;
      d[k + 2] = (inv * 0.5 + 0.5) * 255;
      d[k + 3] = clamp((at(x, y) - 0.45) * 2.6, 0, 1) * 255;
    }
  }
  const t = new THREE.DataTexture(d, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

const canvas = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
};

/** Blattatlas 2×2: Laub, Nadelzweig, Birkenlaub, Gebüsch. */
export function createLeafAtlas() {
  const T = 512;
  const [c, g] = canvas(T * 2, T * 2);
  const rng = createRng(12);
  const leaf = (x, y, len, wid, ang, col) => {
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    const gr = g.createLinearGradient(-wid, 0, wid, 0);
    gr.addColorStop(0, col[0]);
    gr.addColorStop(0.5, col[1]);
    gr.addColorStop(1, col[0]);
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(wid, -len * 0.45, 0, -len);
    g.quadraticCurveTo(-wid, -len * 0.45, 0, 0);
    g.fill();
    g.strokeStyle = col[2];
    g.lineWidth = Math.max(1, wid * 0.08);
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, -len * 0.9);
    g.stroke();
    g.restore();
  };
  const shade = (h, s, l) => [`hsl(${h} ${s}% ${l * 0.78}%)`, `hsl(${h} ${s}% ${l}%)`, `hsl(${h} ${s * 0.8}% ${l * 1.25}%)`];
  const cluster = (ox, oy, count, len, wid, hue, sat, light) => {
    g.save();
    g.beginPath();
    g.rect(ox + 2, oy + 2, T - 4, T - 4);
    g.clip();
    g.strokeStyle = '#4b3a28';
    g.lineCap = 'round';
    const tips = [];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * 6.28 + rng.range(-0.3, 0.3), r = rng.range(0.24, 0.4) * T;
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(ox + T / 2, oy + T / 2);
      const x = ox + T / 2 + Math.cos(a) * r, y = oy + T / 2 + Math.sin(a) * r;
      g.quadraticCurveTo(ox + T / 2 + Math.cos(a + 0.3) * r * 0.5, oy + T / 2 + Math.sin(a + 0.3) * r * 0.5, x, y);
      g.stroke();
      tips.push([x, y, a]);
    }
    for (let i = 0; i < count; i++) {
      const [x, y, a] = tips[i % tips.length];
      const t = rng.range(0.15, 1.05);
      const px = lerp(ox + T / 2, x, t) + rng.range(-34, 34), py = lerp(oy + T / 2, y, t) + rng.range(-34, 34);
      const depth = i / count;
      leaf(px, py, len * rng.range(0.7, 1.15), wid * rng.range(0.8, 1.2), a + Math.PI / 2 + rng.range(-1.1, 1.1), shade(hue + rng.range(-9, 9), sat, light * (0.62 + depth * 0.5)));
    }
    g.restore();
  };
  cluster(0, 0, 250, 50, 18, 84, 32, 32);
  // Nadelzweig: Mittelast mit dichten Nadeln
  {
    const ox = T, oy = 0;
    g.lineCap = 'round';
    const twig = (x0, y0, ang, len, w) => {
      const x1 = x0 + Math.cos(ang) * len, y1 = y0 + Math.sin(ang) * len;
      g.strokeStyle = '#46341f';
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
      const n = Math.floor(len / 2.6);
      for (let i = 0; i < n; i++) {
        const t = i / n;
        for (const s of [-1, 1]) {
          const a = ang + s * rng.range(0.55, 1.15);
          const l = rng.range(15, 26) * (1 - t * 0.35);
          const li = rng.range(17, 30);
          g.strokeStyle = `hsl(${rng.range(82, 116)} ${rng.range(18, 30)}% ${li}%)`;
          g.lineWidth = rng.range(1.8, 3);
          const px = lerp(x0, x1, t), py = lerp(y0, y1, t);
          g.beginPath();
          g.moveTo(px, py);
          g.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l);
          g.stroke();
        }
      }
    };
    g.save();
    g.beginPath();
    g.rect(ox + 2, oy + 2, T - 4, T - 4);
    g.clip();
    for (let i = 0; i < 13; i++) {
      const t = 0.04 + (i / 13) * 0.86;
      const x = ox + T / 2, y = oy + T - 8 - t * (T - 40);
      const l = (1 - t * 0.72) * T * 0.46;
      twig(x, y, -Math.PI / 2 + 0.95, l, 3.5);
      twig(x, y, -Math.PI / 2 - 0.95, l, 3.5);
    }
    twig(ox + T / 2, oy + T - 4, -Math.PI / 2, T - 26, 7);
    g.restore();
  }
  cluster(0, T, 200, 40, 17, 72, 36, 39);
  cluster(T, T, 280, 42, 15, 88, 26, 28);
  return bledTexture(c);
}

/**
 * Wandelt den Blatt-Canvas in eine Datentextur um und füllt transparente Pixel mit der mittleren
 * Kachelfarbe. Ohne das bekämen die Mipmaps dunkle Säume. Achtung: v = 0 ist die Canvas-Oberkante.
 */
function bledTexture(c) {
  const { data: d } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
  const w = c.width / 2, h = c.height / 2;
  for (let b = 0; b < 2; b++) {
    for (let a = 0; a < 2; a++) {
      const at = (x, y) => ((b * h + y) * c.width + a * w + x) * 4;
      let r = 0, gr = 0, bl = 0, n = 0;
      for (let y = 0; y < h; y += 3) {
        for (let x = 0; x < w; x += 3) {
          const k = at(x, y);
          if (d[k + 3] > 200) { r += d[k]; gr += d[k + 1]; bl += d[k + 2]; n++; }
        }
      }
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const k = at(x, y);
          if (d[k + 3] < 8) { d[k] = r / n; d[k + 1] = gr / n; d[k + 2] = bl / n; }
        }
      }
    }
  }
  const t = new THREE.DataTexture(new Uint8Array(d.buffer), c.width, c.height);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Partikelatlas 2×2: Rauch, Funke, Mündungsfeuer, Splitter. */
export function createParticleAtlas() {
  const N = 256;
  const d = new Uint8Array(N * N * 4);
  const n = new Noise2D(5);
  const half = N / 2;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const cx = x < half ? 0 : 1, cy = y < half ? 0 : 1;
      const u = ((x % half) + 0.5) / half * 2 - 1, v = ((y % half) + 0.5) / half * 2 - 1;
      const r = Math.hypot(u, v);
      let a = 0, l = 1;
      if (cx === 0 && cy === 0) {
        const f = n.fbm(u * 2.4 + 7, v * 2.4, 5) * 0.75;
        a = smoothstep(1, 0.15, r + f * 0.55) * smoothstep(1, 0.75, r);
        l = 0.72 + f * 0.6 - v * 0.14;
      } else if (cx === 1 && cy === 0) {
        a = smoothstep(1, 0, Math.hypot(u * 4.5, v)) ** 1.5;
      } else if (cx === 0) {
        const ang = Math.atan2(v, u);
        const spikes = 0.42 + 0.34 * Math.abs(Math.sin(ang * 2.5 + 0.6)) ** 3 + n.noise(ang * 3 + 4, 2) * 0.2;
        a = smoothstep(spikes + 0.12, spikes * 0.15, r);
      } else {
        const e = Math.max(Math.abs(u * 1.3 + v * 0.35), Math.abs(v * 1.1 - u * 0.25));
        a = e < 0.55 ? 1 : 0;
        l = 0.65 + 0.35 * (u > v ? 1 : 0.4);
      }
      const k = (y * N + x) * 4;
      d[k] = d[k + 1] = d[k + 2] = clamp(l, 0, 1) * 255;
      d[k + 3] = clamp(a, 0, 1) * 255;
    }
  }
  const t = new THREE.DataTexture(d, N, N);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Einschussloch als kleine Decal-Textur. */
export function createHoleTexture() {
  const N = 64;
  const d = new Uint8Array(N * N * 4);
  const n = new Noise2D(9);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = (x + 0.5) / N * 2 - 1, v = (y + 0.5) / N * 2 - 1;
      const r = Math.hypot(u, v) + n.noise(u * 4 + 3, v * 4) * 0.12;
      const core = smoothstep(0.3, 0.2, r), rim = smoothstep(0.95, 0.35, r);
      const k = (y * N + x) * 4;
      const l = core > 0.5 ? 12 : 120 - rim * 60;
      d[k] = d[k + 1] = d[k + 2] = l;
      d[k + 3] = Math.max(core, rim * 0.55) * 255;
    }
  }
  const t = new THREE.DataTexture(d, N, N);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
