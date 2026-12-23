// Modelle für Bodenloot und Kisten.
import { AMMO, ITEMS, LAYER as L } from '../config.js';
import { MeshBuilder } from './meshBuilder.js';
import { weaponModels } from './weaponModels.js';

const hex = (s) => parseInt(s.slice(1), 16);

function ammo(kind) {
  const b = new MeshBuilder();
  const c = hex(AMMO[kind].color);
  b.style({ color: 0x4d5540, layer: L.METAL, metal: 0.3, rough: 1.2, tile: 0.5 }).box(0, 0.075, 0, 0.2, 0.15, 0.11, 0.008);
  b.style({ color: 0x3c4332, layer: L.METAL, metal: 0.3, rough: 1.2, tile: 0.5 }).box(0, 0.152, 0, 0.21, 0.02, 0.118, 0.005);
  b.style({ color: c, layer: L.METAL, rough: 1.1 }).box(0, 0.08, 0, 0.13, 0.07, 0.1125, 0.002);
  b.style({ color: 0x2b2d30, layer: L.METAL, metal: 0.6 }).tube([-0.05, 0.172, 0], [0.05, 0.172, 0], 0.006, 0.006, 8);
  b.style({ color: 0xc79a45, layer: L.METAL, metal: 0.9, rough: 0.6 });
  for (let i = 0; i < 3; i++) b.push(() => { b.translate(0.13 + i * 0.022, 0.009, 0.03 - i * 0.03).rotate(0, i * 0.7, 0); b.lathe('z', 0, 0, 0, [[-0.03, 0.002], [-0.018, 0.007], [0.03, 0.0085]], 10); });
  return b;
}

const MODELS = {
  bandage(b) {
    b.style({ color: 0xe9e5da, layer: L.FABRIC, tile: 0.15 }).lathe('y', 0, 0, 0, [[0, 0.052], [0.075, 0.052]], 18);
    b.lathe('y', 0.075, 0, 0.04, [[0, 0.036], [0.06, 0.036]], 16);
    b.style({ color: 0xc3342f, layer: L.FABRIC, tile: 0.2 }).box(0, 0.077, 0, 0.05, 0.003, 0.014).box(0, 0.077, 0, 0.014, 0.0032, 0.05);
  },
  medkit(b) {
    b.style({ color: 0xc23b36, layer: L.METAL, rough: 1.1, tile: 0.6 }).box(0, 0.11, 0, 0.36, 0.22, 0.16, 0.03);
    b.style({ color: 0x8f2522, layer: L.METAL, rough: 1.1 }).box(0, 0.11, 0, 0.364, 0.012, 0.164, 0.004);
    b.style({ color: 0xf2efe8, layer: L.METAL, rough: 1.2 }).box(0, 0.11, 0.081, 0.11, 0.034, 0.004).box(0, 0.11, 0.081, 0.034, 0.11, 0.0044).box(0, 0.11, -0.081, 0.11, 0.034, 0.004).box(0, 0.11, -0.081, 0.034, 0.11, 0.0044);
    b.style({ color: 0x2b2d30, layer: L.METAL, rough: 1.3 }).tube([-0.06, 0.22, 0], [-0.05, 0.25, 0], 0.009).tube([-0.05, 0.25, 0], [0.05, 0.25, 0], 0.009).tube([0.05, 0.25, 0], [0.06, 0.22, 0], 0.009);
  },
  energy(b) {
    b.style({ color: 0x35b5b2, layer: L.METAL, metal: 0.75, rough: 0.6 }).lathe('y', 0, 0, 0, [[0, 0.026], [0.008, 0.033], [0.14, 0.033], [0.152, 0.027]], 20);
    b.style({ color: 0xf2c43c, layer: L.METAL, metal: 0.6, rough: 0.6 }).lathe('y', 0, 0, 0, [[0.05, 0.0334], [0.1, 0.0334]], 20, false);
    b.style({ color: 0xb9bdc0, layer: L.METAL, metal: 0.9, rough: 0.6 }).lathe('y', 0, 0, 0, [[0.15, 0.029], [0.157, 0.029]], 20);
  },
  shieldS(b) {
    b.style({ color: 0x2f7fd6, layer: L.METAL, metal: 0.2, rough: 0.35 }).lathe('y', 0, 0, 0, [[0, 0.03], [0.006, 0.036], [0.075, 0.036], [0.1, 0.016], [0.115, 0.016]], 18);
    b.style({ color: 0xe5e8ea, layer: L.METAL, rough: 1 }).lathe('y', 0, 0, 0, [[0.112, 0.02], [0.132, 0.02]], 16);
    b.style({ color: 0xbfe0ff, layer: L.METAL, rough: 0.8 }).lathe('y', 0, 0, 0, [[0.025, 0.0364], [0.05, 0.0364]], 18, false);
  },
  shieldL(b) {
    b.style({ color: 0x2456cf, layer: L.METAL, metal: 0.25, rough: 0.3 }).lathe('y', 0, 0, 0, [[0, 0.055], [0.01, 0.064], [0.15, 0.064], [0.19, 0.03], [0.21, 0.03]], 22);
    b.style({ color: 0xd8dde2, layer: L.METAL, metal: 0.8, rough: 0.7 }).lathe('y', 0, 0, 0, [[0.205, 0.036], [0.24, 0.036]], 18).lathe('y', 0, 0, 0, [[0.02, 0.0655], [0.032, 0.0655]], 22, false).lathe('y', 0, 0, 0, [[0.125, 0.0655], [0.137, 0.0655]], 22, false);
    b.style({ color: 0x9cc8ff, layer: L.METAL, rough: 0.8 }).lathe('y', 0, 0, 0, [[0.05, 0.0645], [0.11, 0.0645]], 22, false);
  },
};

/** Weste als Gegenstand: Vorder- und Rückenplatte mit Taschen. */
export function vestParts(b, color, level) {
  b.style({ color, layer: L.FABRIC, tile: 0.3 });
  b.box(0, 0.17, 0.11, 0.33, 0.34, 0.05, 0.02).box(0, 0.17, -0.11, 0.33, 0.34, 0.05, 0.02);
  for (const s of [-1, 1]) b.box(s * 0.17, 0.12, 0, 0.03, 0.15, 0.2, 0.01).box(s * 0.11, 0.36, 0, 0.06, 0.03, 0.22, 0.01);
  b.style({ color: 0x2f3236, layer: L.FABRIC, tile: 0.3 });
  for (let i = 0; i < 3; i++) b.box(-0.1 + i * 0.1, 0.09, -0.15, 0.075, 0.13, 0.045, 0.01);
  if (level > 1) b.box(0.09, 0.26, -0.143, 0.1, 0.07, 0.03, 0.01);
  if (level > 2) for (const s of [-1, 1]) b.box(s * 0.2, 0.33, 0, 0.07, 0.05, 0.16, 0.02);
}

export function helmetParts(b, color, level) {
  b.style({ color, layer: L.METAL, rough: 1.4, tile: 0.4 });
  b.ball(0, 0.0, 0.01, 0.133, 0.14, 0.15, 22, 9, 0.44, 1);
  b.style({ color: 0x26282b, layer: L.METAL, rough: 1.5, tile: 0.4 });
  b.lathe('y', 0, -0.03, 0.01, [[0, 0.128], [0.012, 0.128]], 22, false);
  for (const s of [-1, 1]) b.box(s * 0.133, 0.02, 0.02, 0.02, 0.04, 0.09, 0.006);
  b.box(0, 0.07, -0.13, 0.05, 0.045, 0.025, 0.006);
  if (level > 1) for (const s of [-1, 1]) b.lathe('x', 0, -0.045, 0.015, [[s * 0.11, 0.04], [s * 0.15, 0.036]].sort((p, q) => p[0] - q[0]), 14);
  if (level > 2) {
    b.style({ color: 0x1b2430, layer: L.METAL, metal: 0.5, rough: 0.2 });
    b.ball(0, -0.03, 0.0, 0.142, 0.13, 0.165, 18, 5, 0.42, 0.62);
  }
}

export function packParts(b, color, level) {
  const s = [0.8, 0.95, 1.12][level - 1];
  b.style({ color, layer: L.FABRIC, tile: 0.35 });
  b.box(0, 0.22 * s, 0, 0.3 * s, 0.42 * s, 0.17 * s, 0.05);
  b.box(0, 0.45 * s, 0, 0.27 * s, 0.09 * s, 0.17 * s, 0.03);
  b.box(0, 0.16 * s, 0.11 * s, 0.22 * s, 0.22 * s, 0.07 * s, 0.025);
  b.style({ color: 0x2c2e31, layer: L.FABRIC, tile: 0.2 });
  for (const x of [-0.08, 0.08]) b.box(x * s, 0.26 * s, 0.005, 0.02, 0.46 * s, 0.176 * s, 0.004);
  if (level > 1) for (const x of [-1, 1]) b.box(x * 0.17 * s, 0.15 * s, 0, 0.06 * s, 0.2 * s, 0.12 * s, 0.02);
  if (level > 2) b.style({ color: 0x5d6b4b, layer: L.FABRIC, tile: 0.2 }).lathe('x', 0, 0.53 * s, 0, [[-0.18, 0.05], [0.18, 0.05]], 14);
}

/** Geometrien aller Gegenstände inklusive Waffen, auf dem Boden liegend. */
export function itemGeometries() {
  const out = {};
  const guns = weaponModels();
  for (const [k, g] of Object.entries(guns)) out[k] = { geometry: g.full, lie: k !== 'frag' && k !== 'smoke' };
  for (const k of Object.keys(AMMO)) out[k] = { geometry: ammo(k).build() };
  for (const [k, def] of Object.entries(ITEMS)) {
    if (out[k]) continue;
    const b = new MeshBuilder();
    const c = hex(def.color);
    if (MODELS[k]) MODELS[k](b);
    else if (def.type === 'vest') vestParts(b, [0x6d7560, 0x4b5a4a, 0x3c4149][def.level - 1], def.level);
    else if (def.type === 'helmet') b.push(() => { b.translate(0, 0.05, 0); helmetParts(b, [0x7a8069, 0x55604d, 0x3a3f46][def.level - 1], def.level); });
    else if (def.type === 'backpack') packParts(b, [0x7a6a4c, 0x4e6172, 0x4b4f45][def.level - 1], def.level);
    else b.style({ color: c }).box(0, 0.08, 0, 0.16, 0.16, 0.16, 0.02);
    out[k] = { geometry: b.build() };
  }
  return out;
}

/** Kiste mit getrenntem Deckel (Scharnier hinten oben). */
export function chestGeometries() {
  const base = new MeshBuilder(), lid = new MeshBuilder();
  const body = { color: 0x4f5b43, layer: L.METAL, metal: 0.15, rough: 1.3, tile: 0.9 };
  const trim = { color: 0xcf9f3a, layer: L.METAL, metal: 0.8, rough: 0.8 };
  const dark = { color: 0x24272a, layer: L.METAL, metal: 0.5, rough: 1.1 };
  base.style(body).span(-0.55, 0.04, -0.32, 0.55, 0.4, -0.29, 0.008).span(-0.55, 0.04, 0.29, 0.55, 0.4, 0.32, 0.008).span(-0.55, 0.04, -0.3, -0.52, 0.4, 0.3, 0.004).span(0.52, 0.04, -0.3, 0.55, 0.4, 0.3, 0.004);
  base.style(dark).span(-0.53, 0.04, -0.3, 0.53, 0.07, 0.3).span(-0.57, 0, -0.34, 0.57, 0.045, 0.34, 0.008);
  base.style(trim);
  for (const x of [-0.4, 0.4]) base.span(x - 0.035, 0.03, -0.33, x + 0.035, 0.4, 0.33, 0.006);
  base.style(dark).span(-0.07, 0.3, -0.35, 0.07, 0.4, -0.315, 0.008);
  for (const s of [-1, 1]) base.style(dark).tube([s * 0.565, 0.26, -0.09], [s * 0.565, 0.26, 0.09], 0.014, 0.014, 8);
  // Deckel relativ zum Scharnier (0, 0.4, 0.32)
  lid.style(body).profile([[-0.64, 0], [-0.64, 0.07], [-0.55, 0.15], [-0.09, 0.15], [0, 0.07], [0, 0]], 1.1, 0.012);
  lid.style(trim);
  for (const x of [-0.4, 0.4]) lid.push(() => { lid.translate(x, 0, 0); lid.profile([[-0.65, 0], [-0.65, 0.075], [-0.555, 0.16], [-0.085, 0.16], [0.01, 0.075], [0.01, 0]], 0.07, 0.006); });
  lid.style(dark).span(-0.05, -0.02, -0.665, 0.05, 0.05, -0.635, 0.006);
  return { base: base.build(), lid: lid.build(), hinge: [0, 0.4, 0.32] };
}
