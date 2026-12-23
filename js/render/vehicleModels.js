// Fahrzeugmodelle: Buggy, Geländewagen, Autowrack, Räder und der Transportflieger ("Bus").
// Vorne = -z, Ursprung = Boden unter der Fahrzeugmitte.
import { LAYER as L, VEHICLES } from '../config.js';
import { MeshBuilder } from './meshBuilder.js';

const PAINT = { color: 0xffffff, layer: L.METAL, paint: 1, metal: 0.25, rough: 0.72, tile: 1.6 };
const BLACK = { color: 0x1c1d1f, layer: L.METAL, rough: 1.5, tile: 0.8 };
const STEEL = { color: 0x5b5f63, layer: L.METAL, metal: 0.85, rough: 0.9, tile: 0.8 };
const CHROME = { color: 0xb9bdc0, layer: L.METAL, metal: 1, rough: 0.35, tile: 0.8 };
const GLASS = { color: 0x141c22, layer: L.METAL, metal: 0.6, rough: 0.12, tile: 2 };
const SEAT = { color: 0x33302c, layer: L.FABRIC, rough: 0.9, tile: 0.3 };
const HEAD = { color: 0xfff4dc, layer: L.METAL, rough: 0.3 };
const TAIL = { color: 0xb01a14, layer: L.METAL, rough: 0.4 };

function seat(b, x, y, z) {
  b.style(SEAT);
  b.box(x, y + 0.02, z + 0.02, 0.46, 0.14, 0.48, 0.05);
  b.push(() => { b.translate(x, y + 0.34, z + 0.3).rotate(0.16, 0, 0); b.box(0, 0, 0, 0.46, 0.62, 0.13, 0.05); b.box(0, 0.38, 0, 0.26, 0.16, 0.1, 0.04); });
}

function steeringWheel(b, x, y, z) {
  b.push(() => {
    b.translate(x, y, z).rotate(-1.1, 0, 0);
    b.style(BLACK);
    const n = 18, r = 0.175;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283, c = ((i + 1) / n) * 6.283;
      b.tube([Math.cos(a) * r, 0, Math.sin(a) * r], [Math.cos(c) * r, 0, Math.sin(c) * r], 0.014, 0.014, 6);
    }
    b.box(0, 0, 0, 0.3, 0.02, 0.05, 0.008).box(0, 0, 0.08, 0.04, 0.02, 0.15, 0.008).lathe('y', 0, 0, 0, [[-0.18, 0.02], [0.02, 0.04]], 12);
  });
}

export function wheelGeometry(radius, width) {
  const b = new MeshBuilder();
  const w = width / 2;
  b.style({ color: 0x1b1b1c, layer: L.METAL, rough: 1.9, tile: 0.5 });
  b.lathe('x', 0, 0, 0, [[-w, radius * 0.66], [-w, radius * 0.86], [-w * 0.82, radius * 0.955], [w * 0.82, radius * 0.955], [w, radius * 0.86], [w, radius * 0.66]], 26, false);
  for (let i = 0; i < 22; i++) {
    b.push(() => {
      b.rotate((i / 22) * Math.PI * 2, 0, 0);
      b.box(-w * 0.44, radius * 0.965, 0, w * 0.78, radius * 0.07, radius * 0.13, 0.006);
      b.box(w * 0.44, radius * 0.965, radius * 0.13, w * 0.78, radius * 0.07, radius * 0.13, 0.006);
    });
  }
  b.style(CHROME).lathe('x', 0, 0, 0, [[-w * 0.92, radius * 0.68], [-w * 0.8, radius * 0.6], [w * 0.8, radius * 0.6], [w * 0.92, radius * 0.68]], 24, false);
  b.style(STEEL);
  for (const s of [-1, 1]) {
    b.lathe('x', 0, 0, 0, [[s * w * 0.5 - 0.012, radius * 0.6], [s * w * 0.5 + 0.012, radius * 0.6]], 24);
    b.style(CHROME).lathe('x', 0, 0, 0, [[Math.min(s * w * 0.5, s * w * 0.86), radius * 0.17], [Math.max(s * w * 0.5, s * w * 0.86), radius * 0.17]], 12);
    b.style(BLACK);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * 6.283;
      b.box(s * w * 0.53, Math.cos(a) * radius * 0.4, Math.sin(a) * radius * 0.4, 0.02, radius * 0.15, radius * 0.15, 0.01);
    }
    b.style(STEEL);
  }
  return b.build();
}

function buggy() {
  const b = new MeshBuilder();
  const d = VEHICLES.buggy;
  // Wanne, Haube und Seitenteile
  b.style(PAINT);
  b.profile([[-1.62, 0.46], [-1.66, 0.62], [-1.2, 0.84], [-0.62, 0.92], [-0.56, 0.5], [-0.6, 0.38], [-1.4, 0.38]], 0.92, 0.05);
  b.profile([[0.62, 0.42], [0.6, 0.78], [0.9, 0.86], [1.52, 0.78], [1.6, 0.6], [1.5, 0.42]], 1.02, 0.05);
  for (const s of [-1, 1]) {
    b.push(() => { b.translate(s * 0.7, 0, 0); b.profile([[-0.62, 0.34], [-0.62, 0.58], [-0.2, 0.62], [0.5, 0.62], [0.66, 0.74], [0.66, 0.34]], 0.09, 0.03); });
    // Kotflügel
    for (const [z, l] of [[-1.15, 0.86], [1.15, 0.92]]) b.push(() => { b.translate(s * 0.78, 0, z); b.profile([[-l / 2, 0.76], [-l / 2 + 0.06, 0.86], [-0.16, 0.96], [0.16, 0.96], [l / 2 - 0.06, 0.86], [l / 2, 0.76], [l / 2 - 0.05, 0.75], [0.14, 0.92], [-0.14, 0.92], [-l / 2 + 0.05, 0.75]], 0.28, 0.008); });
  }
  b.style(BLACK).box(0, 0.34, 0, 1.42, 0.06, 2.9, 0.02);
  b.style(STEEL).box(0, 0.42, -0.02, 1.34, 0.1, 1.24, 0.02);
  // Überrollkäfig
  b.style(BLACK);
  const R = 0.028;
  const T = (a, c) => b.tube(a, c, R, R, 10);
  for (const s of [-1, 1]) {
    T([s * 0.72, 0.6, -0.6], [s * 0.6, 1.62, -0.18]);
    T([s * 0.6, 1.62, -0.18], [s * 0.6, 1.66, 0.52]);
    T([s * 0.6, 1.66, 0.52], [s * 0.7, 0.6, 0.66]);
    T([s * 0.6, 1.66, 0.52], [s * 0.46, 0.82, 1.4]);
    T([s * 0.72, 0.92, -0.48], [s * 0.68, 0.95, 0.6]);
    b.ball(s * 0.6, 1.62, -0.18, R, R, R, 8, 6).ball(s * 0.6, 1.66, 0.52, R, R, R, 8, 6);
    T([s * 0.4, 0.44, -1.55], [s * 0.4, 0.8, -1.78]);
  }
  T([-0.6, 1.62, -0.18], [0.6, 1.62, -0.18]);
  T([-0.6, 1.66, 0.52], [0.6, 1.66, 0.52]);
  T([-0.6, 1.64, 0.17], [0.6, 1.64, 0.17]);
  T([-0.62, 1.3, 0.58], [0.62, 1.3, 0.58]);
  T([-0.4, 0.8, -1.78], [0.4, 0.8, -1.78]);
  T([-0.46, 0.82, 1.4], [0.46, 0.82, 1.4]);
  b.style(PAINT).box(0, 1.68, 0.17, 1.1, 0.025, 0.62, 0.008);
  for (const s of d.seatPos) seat(b, s[0], s[1] + 0.02, s[2]);
  steeringWheel(b, d.seatPos[0][0], 1.06, -0.24);
  b.style(BLACK).box(0, 0.93, -0.56, 1.1, 0.2, 0.12, 0.03);
  // Motor, Auspuff, Reserverad, Kanister
  b.style(STEEL).box(0, 0.94, 1.12, 0.5, 0.22, 0.46, 0.03);
  for (let i = 0; i < 5; i++) b.box(0, 1.06, 0.95 + i * 0.085, 0.46, 0.05, 0.02);
  for (const s of [-1, 1]) b.style(CHROME).tube([s * 0.3, 0.72, 1.2], [s * 0.36, 0.7, 1.74], 0.045, 0.05, 12);
  b.style({ color: 0x6b2c23, layer: L.METAL, rough: 1.2 }).box(-0.86, 0.72, 0.36, 0.12, 0.34, 0.26, 0.03);
  // Scheinwerfer
  for (const s of [-1, 1]) {
    b.style(BLACK).lathe('z', s * 0.3, 0.78, -1.62, [[-0.03, 0.1], [0.14, 0.07]], 16);
    b.style(HEAD).lathe('z', s * 0.3, 0.78, -1.62, [[-0.036, 0.085], [-0.03, 0.09]], 16);
    b.style(BLACK).lathe('z', s * 0.32, 1.74, -0.2, [[-0.04, 0.075], [0.05, 0.05]], 14);
    b.style(HEAD).lathe('z', s * 0.32, 1.74, -0.2, [[-0.046, 0.064], [-0.04, 0.068]], 14);
    b.style(TAIL).box(s * 0.4, 0.7, 1.6, 0.14, 0.07, 0.03, 0.01);
  }
  return b.build();
}

function cabin(b, wreck) {
  // Dach und Säulen; Scheiben als dunkle, spiegelnde Flächen, die man von innen durch Lücken sieht
  const roofY = 1.78;
  b.style(PAINT);
  b.profile([[-0.42, roofY - 0.05], [-0.36, roofY], [0.4, roofY + 0.05], [1.66, roofY], [1.74, roofY - 0.05]], 1.52, 0.03);
  for (const s of [-1, 1]) {
    const P = (a, c, r = 0.035) => b.tube([s * a[0], a[1], a[2]], [s * c[0], c[1], c[2]], r, r, 8);
    P([0.88, 1.05, -0.92], [0.72, roofY - 0.03, -0.36]);
    P([0.9, 1.05, 0.36], [0.74, roofY - 0.02, 0.42], 0.045);
    P([0.9, 1.05, 1.34], [0.74, roofY - 0.02, 1.3], 0.04);
    P([0.9, 1.05, 2.05], [0.74, roofY - 0.03, 1.7], 0.05);
    if (!wreck) {
      b.style(GLASS);
      b.push(() => { b.translate(s * 0.82, 1.4, 1.62).rotate(0, 0, s * 0.22); b.box(0, 0, 0, 0.012, 0.6, 0.5); });
      b.style(PAINT);
    }
  }
}

function suv(wreck = false) {
  const b = new MeshBuilder();
  const d = VEHICLES.suv;
  b.style(PAINT);
  // Haube mit Kühler, Heck, Seiten mit Radausschnitten
  b.profile([[-2.16, 0.56], [-2.2, 0.96], [-2.05, 1.07], [-0.95, 1.13], [-0.82, 1.08], [-0.82, 0.56]], 1.42, 0.06);
  b.profile([[1.42, 0.5], [1.42, 1.02], [2.12, 1.06], [2.2, 0.98], [2.2, 0.52]], 1.7, 0.05);
  for (const s of [-1, 1]) {
    b.push(() => {
      b.translate(s * 0.86, 0, 0);
      b.profile([[-0.9, 0.42], [-0.9, 1.06], [2.16, 1.08], [2.18, 0.62], [1.94, 0.62], [1.86, 0.86], [1.62, 0.98], [1.14, 0.98], [0.9, 0.86], [0.82, 0.42]], 0.12, 0.025);
      b.profile([[-2.16, 0.62], [-2.18, 1.0], [-0.86, 1.08], [-0.86, 0.62], [-0.92, 0.62], [-0.98, 0.86], [-1.2, 0.98], [-1.62, 0.98], [-1.84, 0.86], [-1.9, 0.62]], 0.12, 0.025);
    });
    // Radlaufverbreiterungen, Trittbrett, Türfugen und Griffe
    b.style(BLACK);
    for (const z of [-1.375, 1.375]) b.push(() => { b.translate(s * 0.94, 0, z); b.profile([[-0.56, 0.58], [-0.5, 0.84], [-0.28, 1.02], [0.28, 1.02], [0.5, 0.84], [0.56, 0.58], [0.48, 0.58], [0.42, 0.8], [0.23, 0.95], [-0.23, 0.95], [-0.42, 0.8], [-0.48, 0.58]], 0.09, 0.01); });
    b.box(s * 0.95, 0.4, -0.02, 0.16, 0.05, 1.6, 0.02);
    for (const z of [-0.84, 0.36]) b.box(s * 0.922, 0.78, z, 0.006, 0.6, 0.012);
    for (const z of [0.16, 0.78]) b.box(s * 0.93, 0.96, z, 0.025, 0.03, 0.15, 0.008);
    b.push(() => { b.translate(s * 1.02, 1.18, -0.72); b.box(0, 0, 0, 0.16, 0.13, 0.08, 0.02); });
    b.style(PAINT);
  }
  b.style(BLACK).box(0, 0.42, 0.1, 1.66, 0.12, 3.9, 0.02);
  b.style({ color: 0x3a3630, layer: L.FABRIC, tile: 0.5 }).box(0, 0.5, 0.35, 1.6, 0.05, 2.3);
  b.style(BLACK).box(0, 1.03, -0.74, 1.56, 0.2, 0.24, 0.04);
  cabin(b, wreck);
  // Front: Kühlergrill, Rammbügel, Leuchten
  b.style(BLACK).box(0, 0.86, -2.19, 0.86, 0.24, 0.04, 0.01);
  b.style(STEEL);
  for (let i = 0; i < 7; i++) b.box(-0.36 + i * 0.12, 0.86, -2.215, 0.03, 0.22, 0.02, 0.005);
  b.style(BLACK).box(0, 0.58, -2.26, 1.86, 0.2, 0.16, 0.05).box(0, 0.58, 2.24, 1.86, 0.2, 0.14, 0.05);
  for (const s of [-1, 1]) {
    b.style(BLACK).tube([s * 0.4, 0.6, -2.34], [s * 0.36, 1.0, -2.32], 0.026, 0.026, 8);
    b.style(CHROME).lathe('z', s * 0.6, 0.88, -2.17, [[-0.045, 0.125], [0.02, 0.125]], 18);
    b.style(HEAD).lathe('z', s * 0.6, 0.88, -2.17, [[-0.052, 0.108], [-0.045, 0.112]], 18);
    b.style(TAIL).box(s * 0.78, 0.92, 2.2, 0.12, 0.24, 0.04, 0.015);
  }
  b.style(BLACK).tube([-0.36, 1.0, -2.32], [0.36, 1.0, -2.32], 0.026, 0.026, 8);
  if (!wreck) {
    for (const s of d.seatPos) seat(b, s[0], s[1] + 0.02, s[2]);
    steeringWheel(b, d.seatPos[0][0], 1.12, -0.5);
    // Dachträger mit Ladung
    b.style(BLACK);
    for (const z of [0.0, 0.5, 1.0, 1.5]) b.box(0, 1.86, z, 1.42, 0.03, 0.04);
    for (const s of [-1, 1]) b.box(s * 0.7, 1.88, 0.75, 0.04, 0.05, 1.7);
    b.style({ color: 0x59603f, layer: L.FABRIC, tile: 0.4 }).box(-0.25, 1.98, 1.1, 0.72, 0.2, 0.62, 0.07);
    b.style({ color: 0x6e5a3c, layer: L.PLANKS, tile: 0.6 }).box(0.38, 1.96, 0.42, 0.42, 0.18, 0.6, 0.01);
  }
  // Reserverad am Heck
  b.style({ color: 0x1b1b1c, layer: L.METAL, rough: 1.9, tile: 0.5 }).lathe('z', 0.1, 1.05, 2.3, [[-0.1, 0.3], [-0.08, 0.38], [0.08, 0.38], [0.1, 0.3]], 24);
  b.style(STEEL).lathe('z', 0.1, 1.05, 2.3, [[0.1, 0.22], [0.112, 0.2]], 18);
  return b.build();
}

/** Windschutzscheibe des Geländewagens (transparentes Material). */
export function windshield() {
  const b = new MeshBuilder();
  b.push(() => { b.translate(0, 1.42, -0.64).rotate(0.64, 0, 0); b.box(0, 0, 0, 1.5, 0.78, 0.012); });
  return b.build();
}

/** Transportflieger mit zwei Kipprotoren und offener Heckrampe. */
export function busGeometry() {
  const b = new MeshBuilder();
  const hull = { color: 0x5d6b5a, layer: L.METAL, metal: 0.35, rough: 1.0, tile: 2.6 };
  const dark = { color: 0x24272a, layer: L.METAL, metal: 0.4, rough: 1.1, tile: 1.6 };
  b.style(hull);
  b.push(() => {
    b.rotate(Math.PI / 2, 0, 0);
    // Rumpf entlang z (nach der Drehung zeigt +y des Schlauchs nach +z)
    b.loft([
      { x: 0, y: -8.4, z: 0.35, rx: 0.3, rz: 0.25 }, { x: 0, y: -8.0, z: 0.25, rx: 0.95, rz: 0.75 }, { x: 0, y: -7.0, z: 0.05, rx: 1.45, rz: 1.25 }, { x: 0, y: -5.4, z: -0.1, rx: 1.7, rz: 1.6 },
      { x: 0, y: 3.2, z: -0.1, rx: 1.7, rz: 1.6 }, { x: 0, y: 5.4, z: -0.45, rx: 1.45, rz: 1.15 }, { x: 0, y: 8.2, z: -1.0, rx: 0.65, rz: 0.5 }, { x: 0, y: 8.6, z: -1.1, rx: 0.4, rz: 0.3 },
    ].map((r) => ({ ...r, e: 3 })), 28);
  });
  // Cockpitverglasung
  b.style({ color: 0x10181f, layer: L.METAL, metal: 0.7, rough: 0.1, tile: 2 });
  b.push(() => { b.translate(0, 0.72, -7.0).rotate(0.62, 0, 0); b.box(0, 0, 0, 2.0, 0.9, 0.12, 0.05); });
  for (const s of [-1, 1]) {
    b.push(() => { b.translate(s * 1.38, 0.45, -6.55).rotate(0, s * -0.32, 0); b.box(0, 0, 0, 0.12, 0.7, 1.3, 0.05); });
    for (let i = 0; i < 5; i++) b.lathe('x', s * 1.68, 0.55, -3.8 + i * 1.6, [[-0.05, 0.28], [0.05, 0.28]], 18);
  }
  // Tragfläche, Gondeln, Leitwerk
  b.style(hull);
  b.push(() => { b.translate(0, 1.75, 0); b.profile([[-1.15, 0.05], [-1.0, 0.24], [-0.2, 0.34], [1.1, 0.08], [1.12, 0], [-0.9, -0.08]], 14.4, 0.04); });
  b.push(() => { b.translate(0, 1.0, 8.1); b.profile([[-0.7, 0], [-0.5, 0.12], [0.75, 0.04], [0.75, -0.02]], 6.4, 0.02); });
  for (const s of [-1, 1]) {
    b.push(() => { b.translate(s * 3.15, 1.6, 8.2); b.profile([[-0.7, -0.9], [-0.1, 1.5], [0.7, 1.5], [0.85, -0.7]], 0.14, 0.03); });
    b.lathe('y', s * 7.2, 0.6, 0, [[-0.5, 0.45], [-0.2, 0.72], [1.7, 0.72], [2.5, 0.42], [2.8, 0.2]], 20);
    b.style(dark).lathe('y', s * 7.2, 0.6, 0, [[-0.62, 0.36], [-0.5, 0.45]], 18);
    b.lathe('y', s * 7.2, 3.35, 0, [[0, 0.2], [0.25, 0.32], [0.42, 0.16]], 16);
    b.style({ color: 0xd9a23a, layer: L.METAL, rough: 1 }).box(s * 1.66, -0.35, 0.4, 0.12, 0.16, 7.6, 0.02);
    b.style(hull);
  }
  b.style(dark).box(0, -1.2, 5.3, 2.2, 0.12, 3.0, 0.03);
  return b.build();
}

export function rotorGeometry() {
  const b = new MeshBuilder();
  b.style({ color: 0x2b2e31, layer: L.METAL, metal: 0.3, rough: 1.1, tile: 1 });
  for (let i = 0; i < 3; i++) b.push(() => { b.rotate(0, (i / 3) * Math.PI * 2, 0); b.push(() => { b.translate(0, 0, -2.4).rotate(0, 0, 0.14); b.box(0, 0, 0, 0.42, 0.05, 4.4, 0.02); }); });
  return b.build();
}

export const vehicleGeometries = () => ({
  buggy: { body: buggy(), wheel: wheelGeometry(VEHICLES.buggy.wheelRadius, 0.32) },
  suv: { body: suv(), wheel: wheelGeometry(VEHICLES.suv.wheelRadius, 0.27), glass: windshield() },
  wreck: suv(true),
});
