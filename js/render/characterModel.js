// Geometrie der Figuren: ein zusammenhängend geskinntes Mesh aus Schläuchen und Kleinteilen.
// Ruhepose: aufrecht, Arme hängend, Blick nach -z. Alle Knochen liegen flach im Figurenraum.
import { LAYER as L } from '../config.js';
import { MeshBuilder } from './meshBuilder.js';

export const BONE = {
  HIPS: 0, SPINE: 1, CHEST: 2, HEAD: 3, UARM_R: 4, LARM_R: 5, HAND_R: 6, UARM_L: 7, LARM_L: 8, HAND_L: 9,
  THIGH_R: 10, SHIN_R: 11, FOOT_R: 12, THIGH_L: 13, SHIN_L: 14, FOOT_L: 15,
};
export const BIND = [
  [0, 0.95, 0], [0, 1.08, 0], [0, 1.28, 0], [0, 1.52, 0],
  [0.19, 1.42, 0], [0.19, 1.14, 0], [0.19, 0.88, 0], [-0.19, 1.42, 0], [-0.19, 1.14, 0], [-0.19, 0.88, 0],
  [0.1, 0.92, 0], [0.1, 0.5, 0], [0.1, 0.09, 0], [-0.1, 0.92, 0], [-0.1, 0.5, 0], [-0.1, 0.09, 0],
];
export const LEN = { uarm: 0.28, larm: 0.26, thigh: 0.42, shin: 0.41 };

const B = BONE;
const mixW = (a, b, t) => (t <= 0 ? [[a, 1]] : t >= 1 ? [[b, 1]] : [[a, 1 - t], [b, t]]);

const SKIN = [0xc99a78, 0xe0b394, 0x8a5a3c, 0xb57f5a];
const HAIR = [0x2a1d14, 0x6b4a2c, 0x15110f, 0x3a2a1e];

/** Hand mit gekrümmten Fingern; Ursprung = Handgelenk, Finger zeigen nach -y, Handfläche nach -side·x. */
export function buildHand(b, side, glove = 0x2b2c2e, curl = 1) {
  const p = -side;                                  // Richtung der Handfläche
  b.style({ color: glove, layer: L.FABRIC, tile: 0.12, rough: 0.85 });
  b.loft([
    { x: 0, y: 0.03, z: 0, rx: 0.026, rz: 0.031, w: b.bone, e: 2.4 },
    { x: 0, y: -0.01, z: 0, rx: 0.023, rz: 0.034, w: b.bone, e: 2.6 },
    { x: p * 0.003, y: -0.05, z: 0, rx: 0.02, rz: 0.042, w: b.bone, e: 3 },
    { x: p * 0.006, y: -0.088, z: 0, rx: 0.017, rz: 0.041, w: b.bone, e: 3 },
  ], 12);
  // Vier Finger aus je drei Gliedern
  for (let f = 0; f < 4; f++) {
    const z = -0.031 + f * 0.0205;
    const s = [0.95, 1, 0.96, 0.82][f];
    const r = 0.0098 * (0.92 + s * 0.08);
    let x = p * 0.004, y = -0.084, a = 0.35 * curl;
    for (const [len, bend] of [[0.034 * s, 0.95 * curl], [0.026 * s, 0.95 * curl], [0.02 * s, 0]]) {
      const nx = x + p * Math.sin(a) * len, ny = y - Math.cos(a) * len;
      b.tube([x, y, z], [nx, ny, z], r, r * 0.95, 7);
      b.ball(nx, ny, z, r, r, r, 7, 5);
      x = nx;
      y = ny;
      a += bend;
    }
  }
  // Daumen liegt vorne an
  b.tube([p * 0.004, -0.03, -0.03], [p * 0.024, -0.062, -0.05], 0.0125, 0.0112, 8);
  b.tube([p * 0.024, -0.062, -0.05], [p * 0.045, -0.088, -0.046], 0.0112, 0.0098, 8);
  b.ball(p * 0.045, -0.088, -0.046, 0.0098, 0.0098, 0.0098, 7, 5);
  // Knöchelschutz
  b.style({ color: 0x1a1b1c, layer: L.METAL, rough: 1.4, tile: 0.3 });
  for (let f = 0; f < 4; f++) b.box(side * 0.016, -0.078, -0.031 + f * 0.0205, 0.01, 0.02, 0.016, 0.004);
}

/** Ärmel des Unterarms, Ursprung = Ellbogen, nach unten. */
export function buildForearm(b, seg = 14) {
  b.style({ color: 0xffffff, layer: L.FABRIC, paint: 1, tile: 0.3 });
  const w = b.bone;
  b.loft([
    { x: 0, y: 0.03, z: 0, rx: 0.05, rz: 0.052, w }, { x: 0, y: -0.03, z: 0, rx: 0.052, rz: 0.054, w }, { x: 0, y: -0.05, z: 0, rx: 0.048, rz: 0.05, w },
    { x: 0, y: -0.09, z: 0, rx: 0.05, rz: 0.051, w }, { x: 0, y: -0.15, z: 0, rx: 0.043, rz: 0.044, w }, { x: 0, y: -0.2, z: 0, rx: 0.041, rz: 0.042, w }, { x: 0, y: -0.225, z: 0, rx: 0.036, rz: 0.038, w },
  ], seg);
  b.style({ color: 0x2b2c2e, layer: L.FABRIC, tile: 0.12, rough: 0.9 });
  b.lathe('y', 0, -0.225, 0, [[-0.03, 0.03], [-0.026, 0.035], [0.012, 0.036], [0.016, 0.032]], seg, false);
}

/** Vollständige Figur. variant steuert Hautton, Haare und Kopfbedeckung; low = vereinfachte Fernstufe. */
export function buildBody(variant, low = false) {
  const b = new MeshBuilder({ skinned: true });
  const seg = low ? 7 : 16;
  const fabric = { layer: L.FABRIC, tile: 0.35 };
  const pants = [0x4a4d42, 0x55503f, 0x3a3f45, 0x5c5546][variant % 4];

  // Jacke
  b.style({ ...fabric, color: 0xffffff, paint: 1 });
  const torso = [
    [0.86, 0.158, 0.118, mixW(B.HIPS, B.SPINE, 0)], [0.93, 0.158, 0.115, mixW(B.HIPS, B.SPINE, 0.15)], [1.0, 0.15, 0.107, mixW(B.HIPS, B.SPINE, 0.55)], [1.07, 0.147, 0.103, mixW(B.SPINE, B.SPINE, 0)],
    [1.15, 0.157, 0.108, mixW(B.SPINE, B.CHEST, 0.4)], [1.24, 0.174, 0.117, mixW(B.SPINE, B.CHEST, 0.8)], [1.33, 0.186, 0.122, [[B.CHEST, 1]]], [1.4, 0.18, 0.113, [[B.CHEST, 1]]],
    [1.445, 0.146, 0.098, [[B.CHEST, 1]]], [1.475, 0.092, 0.078, [[B.CHEST, 1]]], [1.5, 0.066, 0.068, mixW(B.CHEST, B.HEAD, 0.3)], [1.535, 0.064, 0.068, mixW(B.CHEST, B.HEAD, 0.6)],
  ];
  b.loft(torso.filter((_, i) => !low || i % 2 === 0 || i === torso.length - 1).map(([y, rx, rz, w]) => ({ x: 0, y, z: y > 1.42 ? 0.012 : 0, rx, rz, w, e: 2.35 })), low ? 9 : 22);
  if (!low) {
    // Reißverschluss, Taschen, Saum
    b.bone = [[B.CHEST, 1]];
    b.style({ ...fabric, color: 0xb8b8b8, paint: 1 });
    for (const s of [-1, 1]) {
      b.box(s * 0.085, 1.31, -0.117, 0.075, 0.075, 0.016, 0.006);
      b.box(s * 0.085, 1.35, -0.121, 0.08, 0.022, 0.016, 0.004);
    }
    b.style({ color: 0x222325, layer: L.METAL, metal: 0.5 });
    b.box(0, 1.33, -0.1235, 0.007, 0.19, 0.004);
    b.bone = [[B.SPINE, 1]];
    b.box(0, 1.11, -0.1075, 0.007, 0.16, 0.004);
  }

  // Kragen verdeckt den Halsansatz
  b.style({ ...fabric, color: 0xd6d6d6, paint: 1 });
  b.loft([[1.452, 0.108, 0.092, 0.2], [1.5, 0.082, 0.086, 0.4], [1.548, 0.074, 0.082, 0.65], [1.552, 0.066, 0.074, 0.65]].map(([y, rx, rz, t]) => ({ x: 0, y, z: 0.012, rx, rz, w: mixW(B.CHEST, B.HEAD, t) })), low ? 7 : 18, false, false);

  // Gürtel und Hose
  b.bone = [[B.HIPS, 1]];
  b.style({ color: 0x2a2621, layer: L.FABRIC, tile: 0.2 });
  b.loft([{ x: 0, y: 0.925, z: 0, rx: 0.162, rz: 0.119, w: b.bone, e: 2.35 }, { x: 0, y: 0.965, z: 0, rx: 0.16, rz: 0.117, w: b.bone, e: 2.35 }], low ? 9 : 22, false, false);
  if (!low) {
    b.style({ color: 0x9a9da0, layer: L.METAL, metal: 0.9, rough: 0.7 }).box(0, 0.945, -0.121, 0.045, 0.034, 0.01, 0.003);
    b.style({ color: 0x3a352b, layer: L.FABRIC, tile: 0.2 }).box(-0.15, 0.93, 0.03, 0.045, 0.1, 0.08, 0.012).box(0.1, 0.94, 0.115, 0.08, 0.08, 0.04, 0.012);
  }
  for (const s of [1, -1]) {
    const T = s > 0 ? B.THIGH_R : B.THIGH_L, S = s > 0 ? B.SHIN_R : B.SHIN_L, F = s > 0 ? B.FOOT_R : B.FOOT_L;
    b.style({ ...fabric, color: pants });
    const leg = [
      [0.93, 0.082, 0.107, mixW(B.HIPS, T, 0.35)], [0.86, 0.088, 0.104, mixW(B.HIPS, T, 0.75)], [0.76, 0.083, 0.094, [[T, 1]]], [0.64, 0.073, 0.081, [[T, 1]]], [0.545, 0.064, 0.07, mixW(T, S, 0.25)],
      [0.5, 0.062, 0.067, mixW(T, S, 0.5)], [0.455, 0.06, 0.066, mixW(T, S, 0.8)], [0.36, 0.063, 0.071, [[S, 1]]], [0.27, 0.058, 0.063, [[S, 1]]], [0.21, 0.061, 0.063, [[S, 1]]],
    ];
    b.loft(leg.filter((_, i) => !low || [0, 2, 5, 7, 9].includes(i)).map(([y, rx, rz, w], i) => ({ x: s * (0.1 - (i < 2 && !low ? 0.012 : 0)), y, z: y < 0.4 ? 0.008 : 0, rx, rz, w })), low ? 6 : 14);
    if (!low) {
      b.bone = [[T, 1]];
      b.box(s * 0.183, 0.7, 0, 0.028, 0.14, 0.1, 0.01);
      b.bone = mixW(T, S, 0.55);
      b.style({ color: 0x26282a, layer: L.METAL, rough: 1.5, tile: 0.4 }).ball(s * 0.1, 0.5, -0.03, 0.052, 0.066, 0.052, 12, 9);
    }
    // Stiefel
    b.style({ color: 0x3b3027, layer: L.FABRIC, tile: 0.14, rough: 0.75 });
    const st = [[0.25, 0.057, 0.061, [[S, 1]]], [0.17, 0.052, 0.058, [[S, 1]]], [0.11, 0.049, 0.06, mixW(S, F, 0.55)], [0.075, 0.049, 0.065, [[F, 1]]]];
    b.loft(st.map(([y, rx, rz, w]) => ({ x: s * 0.1, y, z: 0.008, rx, rz, w })), low ? 6 : 14, false, false);
    b.bone = [[F, 1]];
    b.push(() => {
      b.translate(s * 0.1, 0, 0);
      b.profile([[0.074, 0.022], [0.078, 0.08], [0.05, 0.115], [-0.04, 0.112], [-0.1, 0.078], [-0.165, 0.062], [-0.186, 0.045], [-0.186, 0.022]], 0.094, low ? 0 : 0.022);
      b.style({ color: 0x17181a, layer: L.METAL, rough: 1.8, tile: 0.3 });
      b.profile([[0.082, 0], [0.082, 0.026], [-0.192, 0.028], [-0.196, 0.012], [-0.18, 0]], 0.1, low ? 0 : 0.006);
    });
    // Ärmel
    const U = s > 0 ? B.UARM_R : B.UARM_L, A = s > 0 ? B.LARM_R : B.LARM_L, H = s > 0 ? B.HAND_R : B.HAND_L;
    b.style({ ...fabric, color: 0xffffff, paint: 1 });
    const arm = [
      [1.468, 0.03, 0.045, mixW(B.CHEST, U, 0.4), -0.055], [1.462, 0.056, 0.066, mixW(B.CHEST, U, 0.5), -0.022], [1.425, 0.068, 0.074, mixW(B.CHEST, U, 0.7), -0.004], [1.36, 0.062, 0.067, [[U, 1]], 0], [1.27, 0.057, 0.06, [[U, 1]], 0],
      [1.19, 0.052, 0.055, mixW(U, A, 0.15), 0], [1.14, 0.051, 0.053, mixW(U, A, 0.5), 0], [1.09, 0.051, 0.053, mixW(U, A, 0.85), 0], [1.02, 0.049, 0.05, [[A, 1]], 0], [0.95, 0.042, 0.043, [[A, 1]], 0], [0.915, 0.037, 0.039, [[A, 1]], 0],
    ];
    b.loft(arm.filter((_, i) => !low || [0, 2, 4, 6, 10].includes(i)).map(([y, rx, rz, w, dx]) => ({ x: s * (0.19 + dx), y, z: 0, rx, rz, w })), low ? 6 : 14);
    b.bone = [[H, 1]];
    b.push(() => {
      b.translate(s * 0.19, 0.88, 0);
      if (low) b.style({ color: 0x2b2c2e, layer: L.FABRIC, tile: 0.12 }).box(0, -0.05, 0, 0.045, 0.13, 0.075);
      else buildHand(b, s);
    });
  }

  // Kopf
  b.bone = [[B.HEAD, 1]];
  const skin = SKIN[variant % 4];
  b.style({ color: skin, layer: L.METAL, rough: 1.15, tile: 1.4 });
  const w = b.bone;
  const face = [
    [1.505, 0.05, 0.052, 0.012], [1.555, 0.053, 0.056, 0.006], [1.572, 0.056, 0.078, -0.014], [1.592, 0.064, 0.09, -0.012], [1.62, 0.071, 0.096, -0.006], [1.655, 0.075, 0.099, -0.003],
    [1.69, 0.077, 0.1, 0], [1.725, 0.073, 0.094, 0.002], [1.755, 0.058, 0.077, 0.004], [1.775, 0.034, 0.047, 0.006], [1.782, 0.006, 0.01, 0.006],
  ];
  b.loft(face.filter((_, i) => !low || i % 2 === 0).map(([y, rx, rz, z]) => ({ x: 0, y, z, rx, rz, w, e: 2.15 })), low ? 8 : 20, false, false);
  if (!low) {
    b.profile([[-0.095, 1.668], [-0.121, 1.633], [-0.117, 1.622], [-0.09, 1.622]], 0.024, 0.007);
    for (const s of [-1, 1]) b.ball(s * 0.077, 1.655, 0.006, 0.01, 0.03, 0.019, 8, 7);
    // Mund und Bart- bzw. Schattenlinie
    b.style({ color: 0x8b4f42, layer: L.METAL, rough: 1.2 }).box(0, 1.598, -0.1005, 0.036, 0.007, 0.006, 0.002);
    // Sonnenbrille
    b.style({ color: 0x101316, layer: L.METAL, metal: 0.4, rough: 0.2 });
    for (const s of [-1, 1]) {
      b.push(() => { b.translate(s * 0.034, 1.663, -0.097).rotate(0, -s * 0.24, 0); b.box(0, 0, 0, 0.054, 0.034, 0.008, 0.004); });
      b.tube([s * 0.058, 1.668, -0.088], [s * 0.08, 1.665, 0.008], 0.003, 0.003, 6);
    }
    b.box(0, 1.668, -0.105, 0.02, 0.006, 0.006, 0.002);
  }
  // Kopfbedeckung bzw. Haare
  const head = variant % 4;
  const cap = (y0, grow) => b.loft([[y0, 0.079, 0.102, 0.003], [1.7, 0.081, 0.104, 0.003], [1.735, 0.077, 0.098, 0.004], [1.765, 0.062, 0.08, 0.006], [1.786, 0.036, 0.05, 0.008], [1.792, 0.006, 0.01, 0.008]].map(([y, rx, rz, z]) => ({ x: 0, y: y + grow * 0.4, z, rx: rx + grow, rz: rz + grow, w })), low ? 8 : 20, false, false);
  if (head === 0 || head === 2) {
    b.style({ color: head === 0 ? 0xdddddd : 0x33373b, layer: L.FABRIC, tile: 0.16, paint: head === 0 ? 1 : 0 });
    cap(1.68, 0.006);
    if (!low) b.push(() => { b.translate(0, 1.692, -0.1).rotate(0.16, 0, 0); b.profile([[0.02, -0.004], [0.02, 0.006], [-0.05, 0.008], [-0.07, 0.002], [-0.05, -0.002]], 0.125, 0.005); });
  } else if (head === 1) {
    b.style({ color: HAIR[variant % 4], layer: L.FABRIC, tile: 0.08, rough: 0.7 });
    cap(1.668, 0.007);
  } else {
    b.style({ color: 0x5a5f55, layer: L.FABRIC, tile: 0.1 });
    cap(1.665, 0.011);
    if (!low) b.lathe('y', 0, 1.672, 0.003, [[0, 0.108], [0.03, 0.109]], 20, false);
  }
  return b.build();
}
