// Prozedurale Waffenmodelle. Ursprung = Griffhand, Lauf zeigt nach -z, Maße in Metern.
// Jede Waffe liefert getrennte Teile (Gehäuse, Magazin, Verschluss) und Ankerpunkte für die Animation.
import * as THREE from 'three';
import { LAYER as L } from '../config.js';
import { MeshBuilder } from './meshBuilder.js';

const STEEL = { color: 0x4d5054, layer: L.METAL, metal: 0.85, rough: 0.82, tile: 0.35 };
const DARK = { color: 0x2b2d30, layer: L.METAL, metal: 0.7, rough: 1.0, tile: 0.35 };
const POLY = { color: 0x26282a, layer: L.METAL, metal: 0, rough: 1.45, tile: 0.35 };
const TAN = { color: 0x8a7a5e, layer: L.METAL, metal: 0, rough: 1.4, tile: 0.35 };
const GREEN = { color: 0x4c5340, layer: L.METAL, metal: 0, rough: 1.4, tile: 0.35 };
const WOOD = { color: 0xa8623a, layer: L.PLANKS, rough: 0.72, tile: 0.22 };
const RUBBER = { color: 0x141516, layer: L.METAL, metal: 0, rough: 1.8, tile: 0.35 };
const LENS = { color: 0x1a2f42, layer: L.METAL, metal: 0.4, rough: 0.12, tile: 1 };
const BRASS = { color: 0xc79a45, layer: L.METAL, metal: 0.9, rough: 0.55, tile: 0.35 };

/** Picatinny-Schiene zwischen z0 und z1. */
function rail(b, y, z0, z1, w = 0.021) {
  b.span(-w / 2, y, z0, w / 2, y + 0.005, z1);
  const n = Math.floor((z1 - z0) / 0.012);
  for (let i = 0; i < n; i++) b.span(-w / 2 - 0.001, y + 0.005, z0 + i * 0.012, w / 2 + 0.001, y + 0.0092, z0 + i * 0.012 + 0.0065);
}

function trigger(b, z, y) {
  b.style(DARK);
  b.tube([0, y, z - 0.035], [0, y - 0.03, z - 0.03], 0.0028, 0.0028, 6);
  b.tube([0, y - 0.03, z - 0.03], [0, y - 0.031, z + 0.012], 0.0028, 0.0028, 6);
  b.tube([0, y - 0.031, z + 0.012], [0, y - 0.012, z + 0.02], 0.0028, 0.0028, 6);
  b.tube([0, y + 0.002, z - 0.008], [0, y - 0.021, z - 0.013], 0.0032, 0.0022, 6);
}

function pistolGrip(b, style, z = 0, y = 0.012) {
  b.style(style);
  b.profile([[z - 0.018, y], [z + 0.03, y], [z + 0.036, y - 0.02], [z + 0.058, y - 0.098], [z + 0.018, y - 0.108], [z - 0.004, y - 0.05], [z - 0.016, y - 0.02]], 0.031, 0.006);
  for (let i = 0; i < 6; i++) b.push(() => { b.translate(0, y - 0.03 - i * 0.011, z + 0.02 + i * 0.0035); b.box(0, 0, 0, 0.0325, 0.004, 0.022, 0.001); });
}

/** Reflexvisier auf Höhe der Visierlinie y. */
function redDot(b, y, z) {
  b.style(DARK);
  b.span(-0.015, y - 0.032, z - 0.03, 0.015, y - 0.018, z + 0.03, 0.003);
  b.lathe('z', 0, y, z, [[-0.032, 0.0225], [-0.026, 0.0235], [0.026, 0.0235], [0.032, 0.0225]], 20, false);
  b.lathe('z', 0, y, z, [[0.032, 0.0225], [0.032, 0.0185], [-0.032, 0.0185], [-0.032, 0.0225]], 20, false);
  b.lathe('x', 0, y - 0.004, z + 0.006, [[0.022, 0.007], [0.031, 0.007]], 10);
  b.lathe('y', 0, y, z + 0.004, [[0.022, 0.007], [0.03, 0.007]], 10);
}

function scope(b, y, z, len, r = 0.0165) {
  b.style(DARK);
  b.lathe('z', 0, y, z, [[-len / 2, r * 1.62], [-len / 2 + 0.055, r * 1.62], [-len / 2 + 0.08, r], [len / 2 - 0.075, r], [len / 2 - 0.05, r * 1.35], [len / 2, r * 1.35]], 20, false);
  b.lathe('z', 0, y, z, [[len / 2, r * 1.35], [len / 2, r * 1.1], [len / 2 - 0.012, r * 1.08]], 20, false);
  b.lathe('z', 0, y, z, [[-len / 2 + 0.012, r * 1.4], [-len / 2, r * 1.42], [-len / 2, r * 1.62]], 20, false);
  b.lathe('y', 0, y, z + 0.005, [[r * 0.8, 0.0125], [r + 0.016, 0.0125], [r + 0.018, 0.011]], 14);
  b.lathe('x', 0, y, z + 0.005, [[r * 0.8, 0.0125], [r + 0.016, 0.0125]], 14);
  b.lathe('z', 0, y, z, [[len / 2 - 0.05, r * 1.46], [len / 2 - 0.022, r * 1.46]], 20);
  for (const s of [-0.055, 0.055]) {
    b.span(-0.012, y - r - 0.022, z + s - 0.011, 0.012, y - r + 0.004, z + s + 0.011, 0.002);
    b.lathe('z', 0, y, z + s, [[-0.01, r * 1.14], [0.01, r * 1.14]], 18);
  }
  b.style(LENS);
  b.lathe('z', 0, y, z, [[-len / 2 + 0.01, r * 1.41], [-len / 2 + 0.011, r * 1.41]], 20);
  b.lathe('z', 0, y, z, [[len / 2 - 0.013, r * 1.1], [len / 2 - 0.012, r * 1.1]], 20);
}

function muzzleBrake(b, y, z0, z1, r) {
  b.style(DARK);
  b.lathe('z', 0, y, 0, [[z0, r], [z0 + 0.005, r * 1.15], [z1, r * 1.15]], 12);
  const n = 3;
  b.style(RUBBER);
  for (let i = 0; i < n; i++) b.box(0, y, z0 + 0.012 + i * ((z1 - z0 - 0.02) / n), r * 2.42, r * 0.7, 0.006);
}

const GUNS = {
  pistol() {
    const body = new MeshBuilder(), bolt = new MeshBuilder(), mag = new MeshBuilder();
    pistolGrip(body, POLY, 0, 0.02);
    body.style(POLY).profile([[-0.135, 0.022], [-0.135, 0.036], [0.045, 0.036], [0.045, 0.024], [0.03, 0.012], [-0.03, 0.012], [-0.045, 0.02]], 0.028, 0.004);
    trigger(body, -0.022, 0.014);
    body.style(DARK).span(-0.009, 0.013, -0.13, 0.009, 0.022, -0.075, 0.002);
    body.style(STEEL).lathe('z', 0, 0.05, 0, [[-0.146, 0.0068], [-0.1, 0.0068]], 14);
    body.style(RUBBER).lathe('z', 0, 0.05, 0, [[-0.1465, 0.0045], [-0.146, 0.0045]], 12);
    bolt.style(STEEL).profile([[-0.142, 0.037], [-0.142, 0.06], [-0.137, 0.066], [0.046, 0.066], [0.05, 0.062], [0.05, 0.037]], 0.028, 0.004);
    bolt.style(DARK);
    for (let i = 0; i < 6; i++) bolt.box(0, 0.052, 0.018 + i * 0.0048, 0.0288, 0.022, 0.002);
    bolt.span(-0.0022, 0.066, -0.137, 0.0022, 0.074, -0.131);
    for (const s of [-1, 1]) bolt.span(s * 0.0035, 0.066, 0.034, s * 0.011, 0.0745, 0.044, 0.0008);
    bolt.style(DARK).span(0.0085, 0.052, -0.05, 0.0145, 0.0635, -0.012);
    mag.style(DARK).profile([[-0.004, 0.0], [0.028, 0.0], [0.05, -0.094], [0.018, -0.1]], 0.022, 0.003);
    mag.style(POLY).push(() => mag.translate(0, -0.097, 0.036).rotate(0.22, 0, 0).box(0, 0, 0, 0.03, 0.012, 0.048, 0.003));
    return { body, bolt, mag, muzzle: [0, 0.05, -0.15], sight: 0.0755, left: [0.0, -0.02, 0.02], eject: [0.016, 0.058, -0.03], boltTravel: 0.038, magOut: [0, -0.16, 0.03], hip: [0.13, -0.135, -0.42], adsZ: -0.36, two: true };
  },

  smg() {
    const body = new MeshBuilder(), bolt = new MeshBuilder(), mag = new MeshBuilder();
    pistolGrip(body, POLY);
    body.style(POLY).profile([[-0.12, 0.012], [-0.135, 0.02], [-0.135, 0.05], [0.09, 0.05], [0.09, 0.022], [0.05, 0.01]], 0.036, 0.004);
    body.style(DARK).profile([[-0.3, 0.05], [-0.3, 0.092], [0.1, 0.092], [0.106, 0.085], [0.106, 0.05]], 0.042, 0.007);
    body.style(POLY).profile([[-0.292, 0.02], [-0.292, 0.056], [-0.136, 0.056], [-0.136, 0.018], [-0.2, 0.012]], 0.046, 0.008);
    body.style(RUBBER);
    for (let i = 0; i < 4; i++) body.box(0, 0.077, -0.275 + i * 0.03, 0.0428, 0.012, 0.018, 0.002);
    trigger(body, -0.022, 0.012);
    body.style(STEEL).lathe('z', 0, 0.066, 0, [[-0.345, 0.0085], [-0.3, 0.0085]], 12);
    body.style(DARK).lathe('z', 0, 0.066, 0, [[-0.37, 0.012], [-0.335, 0.012]], 12);
    body.style(RUBBER).lathe('z', 0, 0.066, 0, [[-0.3705, 0.006], [-0.37, 0.006]], 10);
    body.style(DARK);
    rail(body, 0.092, -0.2, 0.09);
    for (const s of [-1, 1]) body.tube([s * 0.015, 0.075, 0.1], [s * 0.015, 0.07, 0.27], 0.0045, 0.0045, 8);
    body.style(RUBBER).profile([[0.262, -0.01], [0.262, 0.09], [0.28, 0.092], [0.284, -0.014]], 0.036, 0.004);
    redDot(body, 0.136, -0.02);
    bolt.style(STEEL).span(0.0205, 0.068, -0.035, 0.0225, 0.083, 0.025, 0.0005);
    bolt.style(DARK).lathe('x', 0, 0.082, -0.15, [[-0.036, 0.005], [-0.02, 0.005]], 10);
    mag.style(DARK).profile([[-0.108, 0.02], [-0.072, 0.02], [-0.068, -0.08], [-0.078, -0.158], [-0.112, -0.152], [-0.103, -0.08]], 0.023, 0.003);
    mag.style(POLY).push(() => mag.translate(0, -0.158, -0.095).rotate(-0.17, 0, 0).box(0, 0, 0, 0.029, 0.01, 0.042, 0.002));
    return { body, bolt, mag, muzzle: [0, 0.066, -0.372], sight: 0.136, dot: [0, 0.136, -0.045], left: [0, 0.01, -0.215], eject: [0.024, 0.075, -0.01], boltTravel: 0.04, magOut: [0, -0.24, -0.02], hip: [0.12, -0.155, -0.36], adsZ: -0.26 };
  },

  ar() {
    const body = new MeshBuilder(), bolt = new MeshBuilder(), mag = new MeshBuilder();
    pistolGrip(body, POLY);
    body.style(DARK).profile([[-0.128, 0.008], [-0.14, 0.02], [-0.14, 0.058], [0.108, 0.058], [0.108, 0.04], [0.078, 0.022], [0.045, 0.012], [-0.06, 0.012], [-0.068, 0.004]], 0.03, 0.004);
    body.style(DARK).profile([[-0.165, 0.055], [-0.165, 0.096], [-0.155, 0.101], [0.105, 0.101], [0.112, 0.092], [0.112, 0.058]], 0.036, 0.006);
    body.lathe('x', 0, 0.074, 0.062, [[0.017, 0.009], [0.027, 0.009]], 10);
    trigger(body, -0.022, 0.014);
    body.style(TAN).push(() => body.lathe('z', 0, 0.075, 0, [[-0.45, 0.0285], [-0.445, 0.0305], [-0.17, 0.0305], [-0.165, 0.0285]], 8));
    body.style(RUBBER);
    for (let i = 0; i < 7; i++) for (const s of [-1, 1]) body.box(s * 0.0281, 0.075, -0.422 + i * 0.038, 0.002, 0.009, 0.025, 0.0008);
    for (let i = 0; i < 7; i++) body.box(0, 0.0468, -0.422 + i * 0.038, 0.009, 0.002, 0.025, 0.0008);
    body.style(DARK);
    rail(body, 0.1005, -0.445, 0.1);
    body.style(STEEL).lathe('z', 0, 0.075, 0, [[-0.565, 0.0088], [-0.45, 0.0088]], 14);
    muzzleBrake(body, 0.075, -0.612, -0.56, 0.0115);
    body.style(RUBBER).lathe('z', 0, 0.075, 0, [[-0.6125, 0.0056], [-0.612, 0.0056]], 10);
    body.style(DARK).lathe('z', 0, 0.078, 0, [[0.11, 0.0155], [0.25, 0.0155]], 14);
    body.style(TAN).profile([[0.17, 0.058], [0.17, 0.095], [0.305, 0.1], [0.318, 0.095], [0.318, -0.018], [0.296, -0.022], [0.282, 0.012], [0.21, 0.05]], 0.034, 0.006);
    body.style(RUBBER).profile([[0.318, -0.02], [0.318, 0.097], [0.33, 0.092], [0.33, -0.016]], 0.034, 0.004);
    // Vordergriff und Lichtmodul
    body.style(POLY).profile([[-0.33, 0.045], [-0.29, 0.045], [-0.282, 0.018], [-0.29, -0.03], [-0.318, -0.03], [-0.326, 0.01]], 0.026, 0.006);
    body.style(DARK).push(() => { body.translate(0.036, 0.082, -0.4); body.lathe('z', 0, 0, 0, [[-0.05, 0.0125], [-0.03, 0.0125], [-0.024, 0.0095], [0.03, 0.0095]], 12); });
    redDot(body, 0.142, 0.0);
    bolt.style(STEEL).span(0.0175, 0.07, -0.045, 0.0188, 0.088, 0.018, 0.0004);
    bolt.style(DARK).span(-0.018, 0.092, 0.1, 0.018, 0.099, 0.126, 0.002);
    mag.style(TAN).profile([[-0.128, 0.02], [-0.07, 0.02], [-0.071, -0.06], [-0.084, -0.142], [-0.14, -0.13], [-0.13, -0.06]], 0.025, 0.004);
    mag.style(RUBBER);
    for (let i = 0; i < 3; i++) mag.push(() => { mag.translate(0, -0.05 - i * 0.022, -0.1015 - i * 0.0032).rotate(-0.12, 0, 0); mag.box(0, 0, 0, 0.0262, 0.005, 0.045, 0.001); });
    mag.style(POLY).push(() => mag.translate(0, -0.138, -0.112).rotate(-0.21, 0, 0).box(0, 0, 0, 0.03, 0.012, 0.064, 0.003));
    return { body, bolt, mag, muzzle: [0, 0.075, -0.615], sight: 0.142, dot: [0, 0.142, -0.026], left: [0, 0.028, -0.3], eject: [0.02, 0.08, -0.01], boltTravel: 0.045, magOut: [0, -0.24, -0.04], hip: [0.125, -0.165, -0.36], adsZ: -0.24 };
  },

  ak() {
    const body = new MeshBuilder(), bolt = new MeshBuilder(), mag = new MeshBuilder();
    pistolGrip(body, WOOD);
    body.style(DARK).profile([[-0.16, 0.022], [-0.17, 0.034], [-0.17, 0.076], [0.12, 0.076], [0.12, 0.036], [0.1, 0.02]], 0.034, 0.002);
    body.style(DARK).profile([[-0.13, 0.074], [-0.13, 0.096], [-0.115, 0.104], [0.108, 0.1], [0.12, 0.086], [0.12, 0.074]], 0.031, 0.009);
    for (let i = 0; i < 5; i++) body.box(0, 0.1, -0.09 + i * 0.04, 0.024, 0.008, 0.006, 0.002);
    trigger(body, -0.022, 0.022);
    body.style(DARK).span(0.0165, 0.046, -0.08, 0.0195, 0.056, 0.05, 0.001);
    body.style(WOOD).profile([[-0.36, 0.038], [-0.36, 0.076], [-0.168, 0.076], [-0.168, 0.03], [-0.25, 0.026]], 0.044, 0.009);
    body.style(WOOD).lathe('z', 0, 0.096, 0, [[-0.345, 0.016], [-0.335, 0.0195], [-0.19, 0.0195], [-0.18, 0.017]], 14);
    body.style(STEEL).lathe('z', 0, 0.066, 0, [[-0.61, 0.0085], [-0.36, 0.0092]], 14);
    body.lathe('z', 0, 0.096, 0, [[-0.42, 0.0095], [-0.345, 0.0095]], 12);
    body.style(DARK).span(-0.012, 0.055, -0.43, 0.012, 0.108, -0.405, 0.003);
    body.span(-0.01, 0.054, -0.565, 0.01, 0.084, -0.54, 0.003);
    body.span(-0.003, 0.08, -0.558, 0.003, 0.124, -0.55);
    for (const s of [-1, 1]) body.tube([s * 0.004, 0.09, -0.554], [s * 0.012, 0.128, -0.554], 0.0022, 0.0022, 6);
    body.push(() => { body.translate(0, 0.066, -0.61).rotate(0.0, 0, 0); body.lathe('z', 0, 0, 0, [[-0.035, 0.0105], [0, 0.0125], [0.02, 0.0125]], 12); });
    body.style(RUBBER).lathe('z', 0, 0.066, 0, [[-0.6455, 0.006], [-0.645, 0.006]], 10);
    // Kimmenblatt
    body.style(DARK).span(-0.012, 0.1, -0.185, 0.012, 0.108, -0.115, 0.002);
    for (const s of [-1, 1]) body.span(s * 0.0032, 0.108, -0.122, s * 0.0115, 0.1235, -0.117);
    body.style(WOOD).profile([[0.115, 0.034], [0.115, 0.078], [0.2, 0.076], [0.33, 0.058], [0.334, -0.052], [0.316, -0.056], [0.2, 0.012]], 0.036, 0.009);
    body.style(DARK).profile([[0.33, -0.055], [0.331, 0.058], [0.337, 0.056], [0.339, -0.052]], 0.035, 0.002);
    bolt.style(STEEL).span(0.0135, 0.078, -0.07, 0.0175, 0.092, 0.03, 0.001);
    bolt.tube([0.016, 0.084, -0.062], [0.046, 0.086, -0.066], 0.0048, 0.0042, 8);
    mag.style({ ...DARK, color: 0x35302b }).profile([[-0.15, 0.026], [-0.088, 0.026], [-0.092, -0.03], [-0.112, -0.095], [-0.148, -0.155], [-0.202, -0.128], [-0.172, -0.07], [-0.154, -0.02]], 0.026, 0.004);
    mag.style(STEEL);
    for (let i = 0; i < 3; i++) mag.push(() => { mag.translate(0, -0.03 - i * 0.034, -0.124 - i * 0.012 - i * i * 0.0025).rotate(-0.12 - i * 0.13, 0, 0); mag.box(0, 0, 0, 0.0272, 0.005, 0.05, 0.001); });
    return { body, bolt, mag, muzzle: [0, 0.066, -0.65], sight: 0.1255, left: [0, 0.02, -0.265], eject: [0.02, 0.088, -0.02], boltTravel: 0.055, magOut: [0, -0.24, -0.08], hip: [0.125, -0.165, -0.36], adsZ: -0.24 };
  },

  shotgun() {
    const body = new MeshBuilder(), bolt = new MeshBuilder(), mag = new MeshBuilder();
    pistolGrip(body, POLY);
    body.style(DARK).profile([[-0.15, 0.03], [-0.16, 0.042], [-0.16, 0.088], [-0.14, 0.1], [0.09, 0.1], [0.11, 0.09], [0.11, 0.04], [0.08, 0.02], [-0.06, 0.016]], 0.038, 0.007);
    trigger(body, -0.022, 0.018);
    body.style(STEEL).lathe('z', 0, 0.082, 0, [[-0.63, 0.0125], [-0.15, 0.0125]], 16);
    body.style(DARK).lathe('z', 0, 0.05, 0, [[-0.545, 0.0125], [-0.535, 0.0145], [-0.15, 0.0145]], 16);
    body.style(RUBBER).lathe('z', 0, 0.082, 0, [[-0.6305, 0.01], [-0.63, 0.01]], 14);
    body.style(DARK).span(-0.004, 0.093, -0.625, 0.004, 0.099, -0.15, 0.001);
    for (let i = 0; i < 14; i++) body.span(-0.0055, 0.099, -0.62 + i * 0.034, 0.0055, 0.1025, -0.602 + i * 0.034);
    body.span(-0.017, 0.036, -0.56, 0.017, 0.096, -0.548, 0.003);
    body.style(BRASS).ball(0, 0.107, -0.615, 0.0032, 0.0032, 0.0032, 8, 6);
    body.style(DARK).span(-0.009, 0.1, 0.05, 0.009, 0.104, 0.07);
    for (const s of [-1, 1]) body.span(s * 0.003, 0.103, 0.056, s * 0.009, 0.1115, 0.062);
    body.style(POLY).profile([[0.1, 0.04], [0.1, 0.09], [0.31, 0.074], [0.314, -0.042], [0.292, -0.046], [0.18, 0.016]], 0.036, 0.009);
    body.style(RUBBER).profile([[0.311, -0.046], [0.308, 0.074], [0.33, 0.07], [0.332, -0.04]], 0.036, 0.006);
    // Patronenhalter am Gehäuse
    for (let i = 0; i < 4; i++) {
      body.style({ color: 0xa3262c, layer: L.METAL, rough: 1.1, tile: 0.35 }).lathe('y', -0.029, 0.056, -0.09 + i * 0.024, [[-0.03, 0.0095], [0.018, 0.0095]], 12);
      body.style(BRASS).lathe('y', -0.029, 0.056, -0.09 + i * 0.024, [[-0.042, 0.0101], [-0.03, 0.0101]], 12);
    }
    bolt.style(POLY).lathe('z', 0, 0.05, 0, [[-0.42, 0.021], [-0.41, 0.026], [-0.25, 0.026], [-0.24, 0.021]], 14);
    bolt.style(RUBBER);
    for (let i = 0; i < 7; i++) bolt.lathe('z', 0, 0.05, 0, [[-0.4 + i * 0.021, 0.0274], [-0.39 + i * 0.021, 0.0274]], 14);
    mag.style({ color: 0xa3262c, layer: L.METAL, rough: 1.1, tile: 0.35 }).lathe('z', 0, 0.012, -0.08, [[-0.04, 0.0095], [0.018, 0.0095]], 12);
    mag.style(BRASS).lathe('z', 0, 0.012, -0.08, [[0.018, 0.0101], [0.03, 0.0101]], 12);
    return { body, bolt, mag, muzzle: [0, 0.082, -0.635], sight: 0.1095, left: [0, 0.03, -0.33], leftOnBolt: true, eject: [0.022, 0.075, -0.02], boltTravel: 0.1, magOut: [0, -0.12, 0.02], shellMag: true, hip: [0.125, -0.165, -0.36], adsZ: -0.25 };
  },

  dmr() {
    const body = new MeshBuilder(), bolt = new MeshBuilder(), mag = new MeshBuilder();
    pistolGrip(body, POLY);
    body.style(GREEN).profile([[-0.155, 0.008], [-0.165, 0.02], [-0.165, 0.058], [0.13, 0.058], [0.13, 0.034], [0.05, 0.012]], 0.036, 0.004);
    body.style(DARK).profile([[-0.19, 0.055], [-0.19, 0.1], [-0.18, 0.107], [0.12, 0.107], [0.13, 0.098], [0.13, 0.058]], 0.04, 0.007);
    trigger(body, -0.022, 0.014);
    body.style(GREEN).profile([[-0.52, 0.045], [-0.52, 0.1], [-0.188, 0.1], [-0.188, 0.036]], 0.05, 0.012);
    body.style(RUBBER);
    for (let i = 0; i < 7; i++) for (const s of [-1, 1]) body.box(s * 0.0252, 0.076, -0.49 + i * 0.042, 0.002, 0.014, 0.028, 0.0008);
    body.style(DARK);
    rail(body, 0.106, -0.5, 0.11);
    body.style(STEEL).lathe('z', 0, 0.075, 0, [[-0.72, 0.0095], [-0.52, 0.0105]], 14);
    muzzleBrake(body, 0.075, -0.775, -0.715, 0.0135);
    body.style(RUBBER).lathe('z', 0, 0.075, 0, [[-0.7755, 0.0065], [-0.775, 0.0065]], 10);
    body.style(GREEN).profile([[0.128, 0.036], [0.128, 0.098], [0.36, 0.1], [0.366, -0.026], [0.34, -0.032], [0.3, 0.004], [0.2, 0.022]], 0.036, 0.007);
    body.style(POLY).span(-0.016, 0.098, 0.18, 0.016, 0.116, 0.3, 0.006);
    body.style(RUBBER).profile([[0.365, -0.03], [0.36, 0.1], [0.38, 0.096], [0.384, -0.026]], 0.036, 0.005);
    // Eingeklapptes Zweibein
    body.style(DARK);
    for (const s of [-1, 1]) body.tube([s * 0.016, 0.038, -0.5], [s * 0.016, 0.03, -0.26], 0.0062, 0.005, 8);
    scope(body, 0.156, -0.01, 0.3);
    bolt.style(STEEL).span(0.0195, 0.07, -0.05, 0.0208, 0.09, 0.03, 0.0004);
    bolt.style(DARK).tube([-0.018, 0.092, -0.1], [-0.042, 0.092, -0.104], 0.005, 0.005, 8);
    mag.style(DARK).profile([[-0.15, 0.02], [-0.075, 0.02], [-0.078, -0.09], [-0.158, -0.078]], 0.028, 0.004);
    return { body, bolt, mag, muzzle: [0, 0.075, -0.78], sight: 0.156, left: [0, 0.032, -0.32], eject: [0.024, 0.08, -0.01], boltTravel: 0.05, magOut: [0, -0.2, -0.03], hip: [0.125, -0.17, -0.36], adsZ: -0.24 };
  },

  sniper() {
    const body = new MeshBuilder(), bolt = new MeshBuilder(), mag = new MeshBuilder();
    body.style(TAN).profile([[-0.42, 0.034], [-0.42, 0.074], [0.13, 0.074], [0.17, 0.06], [0.24, 0.098], [0.375, 0.094], [0.385, -0.042], [0.35, -0.046], [0.22, 0.004], [0.13, 0.006], [0.06, -0.006], [0.056, -0.09], [0.018, -0.1], [-0.004, -0.04], [-0.02, 0.012], [-0.17, 0.016], [-0.2, 0.026]], 0.042, 0.01);
    body.style(RUBBER).profile([[0.383, -0.046], [0.374, 0.094], [0.396, 0.09], [0.405, -0.042]], 0.042, 0.006);
    trigger(body, -0.022, 0.014);
    body.style(DARK).lathe('z', 0, 0.088, 0, [[-0.2, 0.0175], [0.105, 0.0175], [0.12, 0.013]], 18);
    body.style(STEEL).lathe('z', 0, 0.088, 0, [[-0.84, 0.0105], [-0.45, 0.0125], [-0.2, 0.0155]], 16);
    muzzleBrake(body, 0.088, -0.9, -0.835, 0.0155);
    body.style(RUBBER).lathe('z', 0, 0.088, 0, [[-0.9005, 0.0065], [-0.9, 0.0065]], 10);
    body.style(DARK);
    rail(body, 0.104, -0.19, 0.09);
    for (const s of [-1, 1]) {
      body.tube([s * 0.014, 0.03, -0.4], [s * 0.022, 0.018, -0.18], 0.007, 0.0055, 8);
      body.lathe('z', s * 0.022, 0.018, -0.175, [[-0.01, 0.009], [0.006, 0.009]], 10);
    }
    scope(body, 0.156, -0.045, 0.36, 0.018);
    bolt.style(STEEL).lathe('z', 0, 0.09, 0, [[0.09, 0.0105], [0.165, 0.0105], [0.17, 0.008]], 14);
    bolt.tube([0.008, 0.088, 0.075], [0.05, 0.055, 0.085], 0.0052, 0.0045, 8);
    bolt.style(DARK).ball(0.056, 0.05, 0.087, 0.0115, 0.0115, 0.0115, 12, 9);
    mag.style(DARK).profile([[-0.15, 0.018], [-0.07, 0.018], [-0.072, -0.03], [-0.148, -0.026]], 0.03, 0.004);
    return { body, bolt, mag, muzzle: [0, 0.088, -0.905], sight: 0.156, left: [0, 0.02, -0.3], eject: [0.024, 0.094, 0.0], boltTravel: 0.085, magOut: [0, -0.18, 0], hip: [0.125, -0.17, -0.34], adsZ: -0.22, boltHandle: [0.056, 0.05, 0.087] };
  },

  frag() {
    const body = new MeshBuilder(), bolt = new MeshBuilder();
    body.style({ color: 0x4f5a3c, layer: L.METAL, rough: 1.3, tile: 0.2 }).ball(0, 0, 0, 0.031, 0.038, 0.031, 18, 14);
    for (let i = 0; i < 5; i++) body.lathe('y', 0, -0.022 + i * 0.011, 0, [[-0.0016, Math.sqrt(1 - ((-0.022 + i * 0.011) / 0.038) ** 2) * 0.031 + 0.0012], [0.0016, Math.sqrt(1 - ((-0.022 + i * 0.011) / 0.038) ** 2) * 0.031 + 0.0012]], 18);
    body.style(STEEL).lathe('y', 0, 0.036, 0, [[0, 0.013], [0.012, 0.013], [0.014, 0.009], [0.024, 0.009]], 12);
    bolt.style(STEEL).push(() => { bolt.translate(0.012, 0.056, 0).rotate(0, 0, -0.35); bolt.span(-0.012, -0.002, -0.006, 0.022, 0.001, 0.006); bolt.span(0.02, -0.055, -0.006, 0.0225, 0.001, 0.006); });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * 6.283, c = ((i + 1) / 12) * 6.283;
      bolt.tube([-0.022 + Math.cos(a) * 0.011, 0.052 + Math.sin(a) * 0.011, 0], [-0.022 + Math.cos(c) * 0.011, 0.052 + Math.sin(c) * 0.011, 0], 0.0012, 0.0012, 5);
    }
    return { body, bolt, mag: null, muzzle: [0, 0, 0], sight: 0, left: [0, 0, 0], hip: [0.14, -0.13, -0.38], adsZ: -0.38 };
  },

  smoke() {
    const body = new MeshBuilder(), bolt = new MeshBuilder();
    body.style({ color: 0x8b9298, layer: L.METAL, metal: 0.3, rough: 1, tile: 0.3 }).lathe('y', 0, 0, 0, [[-0.055, 0.024], [-0.052, 0.027], [0.048, 0.027], [0.052, 0.024]], 20);
    body.style({ color: 0xd9d6cc, layer: L.METAL, rough: 1.2, tile: 0.3 }).lathe('y', 0, 0, 0, [[0.012, 0.0274], [0.03, 0.0274]], 20, false);
    body.style(STEEL).lathe('y', 0, 0.052, 0, [[0, 0.012], [0.02, 0.01]], 12);
    bolt.style(STEEL).push(() => { bolt.translate(0.01, 0.07, 0).rotate(0, 0, -0.25); bolt.span(-0.01, -0.002, -0.006, 0.02, 0.001, 0.006); bolt.span(0.018, -0.06, -0.006, 0.0205, 0.001, 0.006); });
    return { body, bolt, mag: null, muzzle: [0, 0, 0], sight: 0, left: [0, 0, 0], hip: [0.14, -0.13, -0.38], adsZ: -0.38 };
  },
};

let cache = null;

/** Alle Waffen einmalig bauen: { kind: { body, mag, bolt, full, ...Anker } }. */
export function weaponModels() {
  if (cache) return cache;
  cache = {};
  for (const [kind, make] of Object.entries(GUNS)) {
    const m = make();
    const full = new MeshBuilder();
    for (const part of [m.body, m.bolt, m.shellMag ? null : m.mag]) if (part) append(full, part);
    cache[kind] = { ...m, full: full.build(), body: m.body.build(), bolt: m.bolt.build(), mag: m.mag?.build() ?? null };
  }
  return cache;
}

function append(dst, src) {
  const base = dst.count;
  for (const k of ['pos', 'nor', 'uv', 'tint', 'surf']) for (const v of src[k]) dst[k].push(v);
  for (const i of src.idx) dst.idx.push(base + i);
}

/** Leuchtpunkt des Reflexvisiers. */
export function dotMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { gain: { value: 1 } },
    vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: 'uniform float gain; varying vec2 v; void main(){ float r=length(v-0.5)*2.0; gl_FragColor=vec4(vec3(1.0,0.07,0.03)*(smoothstep(0.16,0.08,r)*14.0+smoothstep(0.6,0.0,r)*0.35)*gain,1.0); }',
  });
}
