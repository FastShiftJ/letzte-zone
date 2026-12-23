// Grafikstufen. Alle Darstellungsmodule lesen ihre Grenzwerte ausschließlich hier.
// Kantenglättung per FXAA/SMAA; „Ultra“ rechnet zusätzlich in höherer Auflösung (minPixelRatio), was auch Laub
// und Glanzlichter beruhigt. MSAA entfällt, weil es verdeckte Stirnflächen an Wandfugen durchscheinen lässt.
export const QUALITY = {
  low: {
    name: 'Niedrig', maxPixelRatio: 0.8, cascades: [[45, 1024]], ao: 0, rays: false, bloom: false, aa: 'fxaa',
    grass: 3600, grassRadius: 20, lod0: 24, lod1: 70, treeFar: 520, detail: 60, points: 1, particles: 0.5, anisotropy: 2, actorFar: 260,
  },
  medium: {
    name: 'Mittel', maxPixelRatio: 1, cascades: [[28, 1536], [120, 1536]], ao: 0, rays: false, bloom: true, aa: 'smaa',
    grass: 11000, grassRadius: 28, lod0: 34, lod1: 100, treeFar: 800, detail: 85, points: 2, particles: 0.75, anisotropy: 4, actorFar: 380,
  },
  high: {
    name: 'Hoch', maxPixelRatio: 1.25, cascades: [[22, 2048], [80, 2048], [280, 2048]], ao: 9, rays: true, bloom: true, aa: 'smaa',
    grass: 26000, grassRadius: 36, lod0: 46, lod1: 140, treeFar: 1100, detail: 115, points: 4, particles: 1, anisotropy: 8, actorFar: 520,
  },
  ultra: {
    name: 'Ultra', minPixelRatio: 1.35, maxPixelRatio: 2, cascades: [[22, 3072], [90, 3072], [360, 3072]], ao: 16, rays: true, bloom: true, aa: 'smaa',
    grass: 62000, grassRadius: 50, lod0: 70, lod1: 200, treeFar: 1400, detail: 170, points: 4, particles: 1.4, anisotropy: 16, actorFar: 700,
  },
};
