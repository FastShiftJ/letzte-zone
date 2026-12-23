// Handgeplante Kartenstruktur: Orte, Straßen, Fluss, Brücken und die Verteilung der Gebäude.
import { createRng } from '../../core/math.js';

export const RIVER = [
  [-92, -232], [-60, -190], [-52, -130], [-30, -80], [2, -40], [10, 0], [10, 45], [10, 90],
  [24, 140], [48, 200], [52, 265], [52, 320], [66, 390], [86, 470], [90, 520],
];

/** Brücken verlaufen in Ost-West-Richtung über senkrechte Flussabschnitte. */
export const BRIDGES = [
  { x0: -16, x1: 36, z: 45, deck: 4.4, width: 9 },
  { x0: 24, x1: 80, z: 265, deck: 4.4, width: 9 },
];

export const TOWNS = [
  { id: 'altenburg', name: 'Altenburg', x: -140, z: 60, hx: 78, hz: 66, h: 9 },
  { id: 'birkenfeld', name: 'Birkenfeld', x: 220, z: 45, hx: 56, hz: 44, h: 10 },
  { id: 'neuhafen', name: 'Neuhafen', x: 250, z: 265, hx: 70, hz: 52, h: 3.4 },
  { id: 'industrie', name: 'Industriepark', x: 190, z: -190, hx: 62, hz: 52, h: 12 },
  { id: 'suedstrand', name: 'Südstrand', x: -150, z: 290, hx: 60, hz: 36, h: 5 },
  { id: 'fichtenhof', name: 'Fichtenhof', x: -330, z: -20, hx: 40, hz: 34, h: 13 },
  { id: 'funkstation', name: 'Funkstation', x: -196, z: -262, hx: 30, hz: 26, h: 66 },
];

/** Hauptstraßen als Stützpunkte (Catmull-Rom). type: 0 = Landstraße, 1 = Stadtstraße, 2 = Feldweg. */
export const MAIN_ROADS = [
  { type: 0, pts: [[-96, 45], [-60, 45], [-16, 45], [36, 45], [90, 45], [140, 45], [164, 45]] },
  { type: 0, pts: [[220, 1], [220, -40], [205, -90], [190, -120], [190, -138]] },
  { type: 0, pts: [[220, 89], [222, 130], [240, 170], [250, 200], [250, 213]] },
  { type: 0, pts: [[180, 265], [140, 262], [100, 265], [80, 265], [24, 265], [-10, 266], [-50, 278], [-90, 290]] },
  { type: 0, pts: [[-150, 254], [-152, 215], [-142, 170], [-140, 126]] },
  { type: 0, pts: [[-218, 60], [-250, 48], [-275, 20], [-295, -20]] },
  { type: 2, pts: [[-330, -54], [-336, -100], [-318, -150], [-276, -180], [-236, -196], [-206, -214], [-196, -236]] },
  { type: 2, pts: [[128, -190], [90, -180], [50, -140], [60, -80], [84, -30], [92, 45]] },
  { type: 2, pts: [[-140, -6], [-130, -50], [-108, -92], [-116, -130]] },
  { type: 2, pts: [[-210, 290], [-262, 268], [-300, 210], [-306, 140], [-296, 70], [-275, 20]] },
];

/** Einzelgehöfte und Sonderbauten an den Straßen. */
export const LONE_SITES = [
  { type: 'house2', x: 92, z: 66, rot: 2, h: null },
  { type: 'gas', x: 118, z: 26, rot: 0, h: null },
  { type: 'barn', x: 64, z: 78, rot: 1, h: null },
  { type: 'house', x: -44, z: 296, rot: 2, h: null },
  { type: 'barn', x: -70, z: 256, rot: 0, h: null },
  { type: 'house2', x: -318, z: 172, rot: 1, h: null },
  { type: 'house', x: -122, z: -146, rot: 0, h: null },
  { type: 'bunker', x: 60, z: -160, rot: 0, h: null },
  { type: 'house', x: 262, z: 152, rot: 3, h: null },
  { type: 'bunker', x: -296, z: -196, rot: 1, h: null },
  { type: 'tower', x: 326, z: -40, rot: 0, h: null },
  { type: 'tower', x: -250, z: 300, rot: 0, h: null },
  { type: 'house', x: 232, z: -76, rot: 3, h: null },
  { type: 'barn', x: 40, z: -110, rot: 1, h: null },
];

/** Grundflächen (Breite entlang der Straße, Tiefe) je Gebäudetyp. */
export const FOOTPRINT = {
  house: [10, 8], house2: [10, 10], apartment: [14, 12], shop: [12, 10], warehouse: [16, 26],
  barn: [10, 14], bunker: [12, 8], tower: [8, 6], church: [12, 28], gas: [18, 26],
};

const STYLES = {
  altenburg: [['apartment', 5], ['shop', 3], ['house2', 2]],
  birkenfeld: [['house2', 4], ['house', 4], ['shop', 1]],
  neuhafen: [['shop', 2], ['house2', 2], ['apartment', 1]],
  suedstrand: [['house', 4], ['house2', 3], ['shop', 1]],
  fichtenhof: [['house', 3], ['house2', 3], ['barn', 2]],
};

/** Straßenraster je Ort (Abstände relativ zum Zentrum). */
const STREETS = {
  altenburg: { xs: [-44, 0, 44], zs: [-38, 0, 38], ex: 76, ez: 64 },
  birkenfeld: { xs: [0], zs: [0, 26], ex: 56, ez: 44 },
  neuhafen: { xs: [0], zs: [0], ex: 70, ez: 52 },
  suedstrand: { xs: [0], zs: [0], ex: 60, ez: 36 },
  fichtenhof: { xs: [0], zs: [0], ex: 38, ez: 32 },
  industrie: { xs: [0], zs: [0], ex: 62, ez: 52 },
};

const HALF_STREET = 5.5;   // Fahrbahn + Gehweg

function streetsOf(town) {
  const s = STREETS[town.id];
  if (!s) return [];
  const out = [];
  const xMin = Math.min(...s.xs), xMax = Math.max(...s.xs);
  const zMin = Math.min(...s.zs), zMax = Math.max(...s.zs);
  // Äußere Querstraßen reichen bis zum Ortsrand, damit die Landstraßen anschließen.
  for (const z of s.zs) out.push({ type: 1, pts: [[town.x - s.ex, town.z + z], [town.x + s.ex, town.z + z]] });
  for (const x of s.xs) out.push({ type: 1, pts: [[town.x + x, town.z - s.ez], [town.x + x, town.z + s.ez]] });
  out.bounds = { xMin, xMax, zMin, zMax };
  return out;
}

/** Plant alle Gebäudestandorte und Ortsstraßen. */
export function planLayout(seed, towns) {
  const rng = createRng(seed);
  const buildings = [];
  const roads = [...MAIN_ROADS];
  const rects = [];

  const free = (x0, z0, x1, z1, gap = 1.4) =>
    rects.every((r) => x1 + gap <= r[0] || x0 - gap >= r[2] || z1 + gap <= r[1] || z0 - gap >= r[3]);
  const place = (town, type, x, z, rot, extra = {}) => {
    const [w, d] = FOOTPRINT[type];
    const hw = (rot % 2 ? d : w) / 2;
    const hd = (rot % 2 ? w : d) / 2;
    x = Math.round(x);
    z = Math.round(z);
    if (!free(x - hw, z - hd, x + hw, z + hd)) return false;
    if (town && (Math.abs(x - town.x) + hw > town.hx + 4 || Math.abs(z - town.z) + hd > town.hz + 4)) return false;
    rects.push([x - hw, z - hd, x + hw, z + hd]);
    buildings.push({ type, x, z, rot, town: town ? town.id : null, ...extra });
    return true;
  };

  for (const town of towns) {
    const streets = streetsOf(town);
    roads.push(...streets);
    for (const s of streets) {
      const [[ax, az], [bx, bz]] = s.pts;
      const r = HALF_STREET;
      rects.push([Math.min(ax, bx) - r, Math.min(az, bz) - r, Math.max(ax, bx) + r, Math.max(az, bz) + r]);
    }

    // Sonderbauten zuerst, damit sie sicher Platz haben
    if (town.id === 'altenburg') {
      place(town, 'church', town.x + 22, town.z - 19, 1);
      rects.push([town.x - 38, town.z + 6, town.x - 14, town.z + 32]);      // Marktplatz
      town.plaza = { x: town.x - 26, z: town.z + 19 };
    } else if (town.id === 'neuhafen') {
      place(town, 'warehouse', town.x - 48, town.z + 26, 0, { variant: 1 });
      place(town, 'warehouse', town.x - 24, town.z + 26, 0, { variant: 0 });
      place(town, 'warehouse', town.x + 46, town.z - 26, 2, { variant: 2 });
      rects.push([town.x + 8, town.z + 8, town.x + 68, town.z + 50]);       // Containerhafen
      town.yard = [town.x + 10, town.z + 9, town.x + 66, town.z + 48];
    } else if (town.id === 'industrie') {
      place(town, 'warehouse', town.x - 20, town.z + 24, 0, { variant: 0 });
      place(town, 'warehouse', town.x + 22, town.z + 24, 0, { variant: 2 });
      place(town, 'warehouse', town.x - 42, town.z - 26, 2, { variant: 1 });
      place(town, 'warehouse', town.x + 46, town.z - 26, 2, { variant: 1 });
      place(town, 'bunker', town.x + 50, town.z + 18, 3);
      place(town, 'apartment', town.x - 14, town.z - 16, 0, { floors: 3 });
      rects.push([town.x + 8, town.z - 48, town.x + 34, town.z - 10]);
      town.yard = [town.x + 9, town.z - 46, town.x + 33, town.z - 10];
    } else if (town.id === 'funkstation') {
      place(town, 'bunker', town.x - 14, town.z - 12, 0);
      place(town, 'bunker', town.x + 14, town.z + 12, 2);
      town.mast = { x: town.x + 14, z: town.z - 12 };
      rects.push([town.x + 8, town.z - 18, town.x + 20, town.z - 6]);
    }

    // Häuserzeilen entlang aller Straßen, Türen zur Straße
    const style = STYLES[town.id];
    if (!style) continue;
    for (const s of streets) {
      const [[ax, az], [bx, bz]] = s.pts;
      const alongX = az === bz;
      const from = alongX ? ax : az;
      const to = alongX ? bx : bz;
      for (const side of [-1, 1]) {
        let c = from + 3;
        while (c < to - 6) {
          let type = rng.weighted(style);
          let ok = false;
          for (let tries = 0; tries < 3 && !ok; tries++) {
            const [w, d] = FOOTPRINT[type];
            const off = side * (HALF_STREET + 2 + d / 2);
            const mid = c + w / 2;
            // Tür zeigt zur Straße: rot 0 = +z, 1 = +x, 2 = -z, 3 = -x
            const rot = alongX ? (side < 0 ? 0 : 2) : (side < 0 ? 1 : 3);
            ok = alongX
              ? place(town, type, mid, az + off, rot, { floors: type === 'apartment' ? rng.int(3, 4) : undefined })
              : place(town, type, ax + off, mid, rot, { floors: type === 'apartment' ? rng.int(3, 4) : undefined });
            if (ok) c += w + rng.int(2, 6);
            else type = 'house';
          }
          if (!ok) c += 3;
        }
      }
    }
  }

  for (const s of LONE_SITES) {
    const [w, d] = FOOTPRINT[s.type];
    const hw = (s.rot % 2 ? d : w) / 2;
    const hd = (s.rot % 2 ? w : d) / 2;
    rects.push([s.x - hw, s.z - hd, s.x + hw, s.z + hd]);
    buildings.push({ ...s, town: null });
  }
  return { buildings, roads, rects };
}

/** Tastet einen Catmull-Rom-Linienzug in festen Abständen ab. */
export function sampleRoad(pts, step = 2) {
  const out = [];
  let along = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const n = Math.max(1, Math.round(len / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (a) => 0.5 * (2 * p1[a] + (p2[a] - p0[a]) * t + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t2
        + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * t3);
      out.push({ x: f(0), z: f(1), along: 0 });
    }
  }
  const last = pts[pts.length - 1];
  out.push({ x: last[0], z: last[1], along: 0 });
  for (let i = 1; i < out.length; i++) {
    along += Math.hypot(out[i].x - out[i - 1].x, out[i].z - out[i - 1].z);
    out[i].along = along;
  }
  return out;
}
