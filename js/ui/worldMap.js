// Kartenbild der Insel, einmalig aus den Weltdaten gezeichnet: Relief, Gewässer, Wald, Straßen, Gebäude.
import { clamp, smoothstep } from '../core/math.js';

export const MAP_SIZE = 1024;                  // ein Pixel entspricht einem Meter
export const toMap = (v) => v + 512;

export function bakeWorldMap(world) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = MAP_SIZE;
  const g = canvas.getContext('2d');
  const img = g.createImageData(MAP_SIZE, MAP_SIZE);
  const { field, groundMask: mask, roadSide, roadType } = world;
  const N = MAP_SIZE;
  const H = new Float32Array((N + 1) * (N + 1));
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) H[j * (N + 1) + i] = field.height(i - 512, j - 512);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const k = j * N + i, o = k * 4, h = H[j * (N + 1) + i];
      let r, gr, b;
      if (h < 0) {
        const d = clamp(-h / 9, 0, 1), foam = smoothstep(-0.7, 0, h);
        r = 88 - d * 46 + foam * 60; gr = 142 - d * 56 + foam * 50; b = 158 - d * 48 + foam * 40;
      } else {
        const dirt = mask[o] / 255, sand = mask[o + 1] / 255;
        const gx = H[j * (N + 1) + i + 1] - h, gz = H[(j + 1) * (N + 1) + i] - h;
        const rock = Math.max(smoothstep(0.62, 1.0, Math.hypot(gx, gz)), smoothstep(66, 84, h));
        r = 134; gr = 150; b = 98;
        const mix = (R, G, B, t) => { r += (R - r) * t; gr += (G - gr) * t; b += (B - b) * t; };
        mix(150, 128, 96, dirt * 0.7);
        mix(220, 204, 160, sand);
        mix(166, 162, 152, rock);
        const slope = (H[j * (N + 1) + i] - H[(j + 1) * (N + 1) + i + 1]);
        const shade = clamp(1 - slope * 0.42, 0.6, 1.3);
        r *= shade; gr *= shade; b *= shade;
        // Höhenlinien alle 10 m
        if (h > 6 && Math.floor(h / 10) !== Math.floor(H[j * (N + 1) + i + 1] / 10)) mix(104, 86, 58, 0.45);
      }
      const d = Math.abs(roadSide[k]), type = roadType[k], half = type === 2 ? 2.1 : 3.6;
      if (d < half + 1.4) {
        const edge = d > half;
        const c = type === 2 ? [178, 148, 104] : edge ? [86, 84, 78] : [238, 232, 214];
        const t = type === 2 ? (edge ? 0.3 : 0.9) : 1;
        r += (c[0] - r) * t; gr += (c[1] - gr) * t; b += (c[2] - b) * t;
      }
      img.data[o] = r; img.data[o + 1] = gr; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  for (const t of world.trees) {
    g.fillStyle = 'rgba(48,78,44,.5)';
    g.beginPath();
    g.arc(toMap(t.x), toMap(t.z), 2.3, 0, 7);
    g.fill();
  }
  // Grundrisse aus den Außenbauteilen der Häuser
  for (const b of world.footprints()) {
    g.fillStyle = 'rgba(40,34,28,.35)';
    g.fillRect(toMap(b.x0) + 1, toMap(b.z0) + 1, b.x1 - b.x0, b.z1 - b.z0);
    g.fillStyle = b.color;
    g.fillRect(toMap(b.x0), toMap(b.z0), b.x1 - b.x0, b.z1 - b.z0);
    g.strokeStyle = 'rgba(50,38,30,.8)';
    g.lineWidth = 0.8;
    g.strokeRect(toMap(b.x0), toMap(b.z0), b.x1 - b.x0, b.z1 - b.z0);
  }
  return canvas;
}
