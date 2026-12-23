// Zentrale Spielwerte (Balancing). Alles, was man zum Feintuning braucht, steht hier.

export const WORLD_SEED = 20417;
export const TICK = 1 / 60;              // feste Simulationsschrittweite in Sekunden
export const WORLD_SIZE = 1024;          // Kantenlänge der Karte in Metern
export const HALF = WORLD_SIZE / 2;
export const SEA_LEVEL = 0;

/** Texturebenen des gemeinsamen Textur-Arrays (Darstellung) und Oberflächenart (Physik/Audio). */
export const LAYER = {
  PLASTER: 0, BRICK: 1, CONCRETE: 2, PLANKS: 3, ROOF: 4, CORRUGATED: 5, PARQUET: 6, PAVING: 7,
  FABRIC: 8, ASPHALT: 9, GRASS: 10, DIRT: 11, ROCK: 12, SAND: 13, METAL: 14, BARK: 15,
};
export const LAYER_COUNT = 16;
export const SURFACE_OF_LAYER = [
  'stein', 'stein', 'stein', 'holz', 'stein', 'metall', 'holz', 'stein',
  'stoff', 'stein', 'gras', 'erde', 'stein', 'sand', 'metall', 'holz',
];

/** Widerstand pro Meter Material: So viel Durchschlagskraft kostet das Durchdringen. */
export const PENETRATION_COST = {
  holz: 1.6, stoff: 0.8, metall: 7, stein: 5, glas: 0.4, gras: 99, erde: 99, sand: 99,
};

export const RARITY = [
  { name: 'Gewöhnlich', color: '#a9b0b7', hex: 0xa9b0b7 },
  { name: 'Ungewöhnlich', color: '#5fc264', hex: 0x5fc264 },
  { name: 'Selten', color: '#4b9bea', hex: 0x4b9bea },
  { name: 'Episch', color: '#b06bea', hex: 0xb06bea },
  { name: 'Legendär', color: '#f0b23c', hex: 0xf0b23c },
];

export const PLAYER = {
  radius: 0.35,
  height: [1.8, 1.25, 0.55],             // Stehen, Ducken, Liegen
  eye: [1.64, 1.1, 0.36],
  speed: { walk: 4.3, sprint: 6.7, crouch: 2.3, prone: 1.0, swim: 2.4 },
  // Am Boden: Kriechtempo, Sekunden bis zum Ausscheiden (jedes Mal kürzer), Dauer und Reichweite des Aufhelfens
  downed: { speed: 0.95, bleed: [60, 40, 25], revive: 5, reach: 2.4, hp: 30 },
  accelGround: 12,
  accelAir: 2.2,
  gravity: 16,
  jump: 5.7,
  step: 0.48,
  maxHp: 100,
  maxShield: 100,
  safeFall: 11.5,                        // m/s Aufprall ohne Schaden
  fallDamage: 9.5,                       // Schaden je m/s darüber
  reach: 2.6,
};

export const AIR = {
  busAltitude: 270,
  busSpeed: 46,
  unlockDelay: 6,                        // Countdown bis zum Absprung
  fallSpeed: 34,
  diveSpeed: 56,
  fallGlide: 21,
  chuteAuto: 70,                         // automatische Öffnung über Grund
  chuteMin: 14,                          // darunter öffnet sich der Schirm nicht mehr rechtzeitig
  chuteSink: 6.6,
  chuteDive: 13.5,
  chuteGlide: 14.5,
};

export const AMMO = {
  light: { name: 'Leichte Munition', stack: 90, pack: 30, color: '#e8c55a' },
  medium: { name: 'Mittlere Munition', stack: 60, pack: 30, color: '#7fb069' },
  heavy: { name: 'Schwere Munition', stack: 40, pack: 20, color: '#c97b4a' },
  shells: { name: 'Schrotpatronen', stack: 24, pack: 8, color: '#d1495b' },
  precision: { name: 'Präzisionsmunition', stack: 20, pack: 6, color: '#6aa9c9' },
};

/** Baut ein festes, erlernbares Rückstoßmuster: [seitlich, hoch] in Grad je Schuss. */
function recoilPattern(n, up, side, freq, phase) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const ramp = Math.min(1, 0.35 + i * 0.16);
    const settle = i > 9 ? 0.55 : 1;
    out.push([Math.sin(i * freq + phase) * side * ramp, up * ramp * settle]);
  }
  return out;
}

export const WEAPONS = {
  pistol: {
    name: 'P-19 Kurz', class: 'Pistole', ammo: 'light', auto: false, rpm: 380, mag: 15, reload: 1.45,
    damage: 25, head: 1.8, pellets: 1, velocity: 370, falloff: [22, 70, 0.55], pen: 0.25,
    hip: 1.5, ads: 0.35, move: 1.4, bloom: 0.55, recoil: recoilPattern(15, 1.15, 0.35, 1.9, 0.4),
    zoom: 1.25, adsTime: 0.16, range: 45, loudness: 95, switchTime: 0.35, weight: 1.0,
  },
  smg: {
    name: 'MK-9 Wespe', class: 'Maschinenpistole', ammo: 'light', auto: true, rpm: 850, mag: 32, reload: 2.0,
    damage: 18, head: 1.6, pellets: 1, velocity: 400, falloff: [24, 75, 0.5], pen: 0.25,
    hip: 1.7, ads: 0.6, move: 0.9, bloom: 0.2, recoil: recoilPattern(32, 0.52, 0.42, 0.75, 0.2),
    zoom: 1.25, adsTime: 0.18, range: 40, loudness: 105, switchTime: 0.4, weight: 0.97,
  },
  ar: {
    name: 'AR-4 Falke', class: 'Sturmgewehr', ammo: 'medium', auto: true, rpm: 680, mag: 30, reload: 2.3,
    damage: 28, head: 1.75, pellets: 1, velocity: 780, falloff: [60, 220, 0.62], pen: 0.55,
    hip: 2.3, ads: 0.18, move: 1.8, bloom: 0.22, recoil: recoilPattern(30, 0.72, 0.38, 0.55, 0.9),
    zoom: 1.45, adsTime: 0.24, range: 130, loudness: 170, switchTime: 0.55, weight: 0.93,
  },
  ak: {
    name: 'RK-7 Bär', class: 'Sturmgewehr', ammo: 'heavy', auto: true, rpm: 570, mag: 30, reload: 2.6,
    damage: 35, head: 1.75, pellets: 1, velocity: 700, falloff: [55, 200, 0.6], pen: 0.8,
    hip: 2.7, ads: 0.24, move: 2.0, bloom: 0.3, recoil: recoilPattern(30, 1.0, 0.62, 0.48, 2.2),
    zoom: 1.4, adsTime: 0.27, range: 110, loudness: 185, switchTime: 0.6, weight: 0.91,
  },
  shotgun: {
    name: 'SG-12 Donner', class: 'Schrotflinte', ammo: 'shells', auto: false, rpm: 72, mag: 6, reload: 0.58,
    shellReload: true, damage: 12, head: 1.3, pellets: 9, velocity: 360, falloff: [9, 32, 0.25], pen: 0.1,
    hip: 3.2, ads: 2.4, move: 0.6, bloom: 0, recoil: recoilPattern(6, 4.2, 0.9, 2.1, 0),
    zoom: 1.2, adsTime: 0.22, range: 14, loudness: 170, switchTime: 0.55, weight: 0.94, pump: true,
  },
  dmr: {
    name: 'DM-20 Luchs', class: 'Präzisionsgewehr', ammo: 'heavy', auto: false, rpm: 230, mag: 12, reload: 2.7,
    damage: 48, head: 2.0, pellets: 1, velocity: 820, falloff: [120, 350, 0.7], pen: 0.9,
    hip: 3.4, ads: 0.06, move: 2.4, bloom: 0.5, recoil: recoilPattern(12, 1.9, 0.5, 1.7, 1),
    zoom: 3.2, adsTime: 0.32, range: 200, loudness: 200, switchTime: 0.65, weight: 0.88, scope: true,
  },
  sniper: {
    name: 'SR-98 Adler', class: 'Scharfschützengewehr', ammo: 'precision', auto: false, rpm: 44, mag: 5, reload: 3.3,
    damage: 98, head: 2.4, pellets: 1, velocity: 880, falloff: [250, 600, 0.8], pen: 1.4,
    hip: 5.5, ads: 0.015, move: 3.4, bloom: 0, recoil: recoilPattern(5, 5.2, 0.8, 1.3, 0),
    zoom: 6, adsTime: 0.38, range: 330, loudness: 260, switchTime: 0.75, weight: 0.86, scope: true, bolt: true,
  },
  fists: {
    name: 'Fäuste', class: 'Nahkampf', melee: true, auto: false, rpm: 110, damage: 18, head: 1.4,
    range: 2.0, loudness: 8, switchTime: 0.25, weight: 1.04, zoom: 1, adsTime: 0.2,
  },
};
export const GUN_KINDS = ['pistol', 'smg', 'ar', 'ak', 'shotgun', 'dmr', 'sniper'];

/** Nicht-Waffen-Gegenstände. */
export const ITEMS = {
  bandage: { name: 'Verbandskasten', short: 'Verband', type: 'heal', stack: 5, time: 2.6, hp: 25, hpMax: 75, rarity: 0, icon: '✚', color: '#e4e0d4' },
  medkit: { name: 'Medkit', short: 'Medkit', type: 'heal', stack: 2, time: 6.0, hp: 100, hpMax: 100, rarity: 2, icon: '⛨', color: '#d64545' },
  energy: { name: 'Energy-Drink', short: 'Energy', type: 'heal', stack: 3, time: 1.8, boost: 30, rarity: 1, icon: '⚡', color: '#46c7c7' },
  shieldS: { name: 'Kleiner Schild', short: 'Schild S', type: 'heal', stack: 4, time: 2.0, shield: 25, shieldMax: 50, rarity: 1, icon: '◆', color: '#5aa7e8' },
  shieldL: { name: 'Großer Schild', short: 'Schild L', type: 'heal', stack: 2, time: 4.2, shield: 50, shieldMax: 100, rarity: 3, icon: '⬢', color: '#3f79e0' },
  frag: { name: 'Splittergranate', short: 'Granate', type: 'throw', stack: 4, rarity: 1, icon: '●', color: '#5e6f4a' },
  smoke: { name: 'Rauchgranate', short: 'Rauch', type: 'throw', stack: 3, rarity: 0, icon: '○', color: '#9aa4ac' },
  vest1: { name: 'Leichte Weste', type: 'vest', level: 1, reduction: 0.15, durability: 110, rarity: 0, icon: '▣', color: '#7d8791' },
  vest2: { name: 'Taktische Weste', type: 'vest', level: 2, reduction: 0.27, durability: 160, rarity: 2, icon: '▣', color: '#4b9bea' },
  vest3: { name: 'Plattenträger', type: 'vest', level: 3, reduction: 0.38, durability: 220, rarity: 4, icon: '▣', color: '#f0b23c' },
  helmet1: { name: 'Leichter Helm', type: 'helmet', level: 1, reduction: 0.2, durability: 80, rarity: 0, icon: '◓', color: '#7d8791' },
  helmet2: { name: 'Gefechtshelm', type: 'helmet', level: 2, reduction: 0.35, durability: 130, rarity: 2, icon: '◓', color: '#4b9bea' },
  helmet3: { name: 'Schwerer Helm', type: 'helmet', level: 3, reduction: 0.5, durability: 190, rarity: 4, icon: '◓', color: '#f0b23c' },
  pack1: { name: 'Kleiner Rucksack', type: 'backpack', level: 1, slots: 4, rarity: 0, icon: '▤', color: '#7d8791' },
  pack2: { name: 'Trekkingrucksack', type: 'backpack', level: 2, slots: 8, rarity: 2, icon: '▤', color: '#4b9bea' },
  pack3: { name: 'Einsatzrucksack', type: 'backpack', level: 3, slots: 12, rarity: 4, icon: '▤', color: '#f0b23c' },
};
export const BASE_SLOTS = 6;

/** Zonenphasen: Wartezeit, Schrumpfzeit (s), Zielradius (m), Schaden pro Sekunde außerhalb. */
export const ZONE_START_RADIUS = 640;
export const ZONE_PHASES = [
  { wait: 95, shrink: 65, radius: 300, dps: 1 },
  { wait: 60, shrink: 50, radius: 165, dps: 2 },
  { wait: 45, shrink: 42, radius: 88, dps: 4 },
  { wait: 35, shrink: 32, radius: 42, dps: 7 },
  { wait: 25, shrink: 26, radius: 16, dps: 10 },
  { wait: 15, shrink: 30, radius: 0, dps: 15 },
];

export const DIFFICULTY = {
  leicht: { name: 'Leicht', react: 0.75, aimError: 1.9, turn: 3.0, damage: 0.6, sight: 0.75 },
  normal: { name: 'Normal', react: 0.42, aimError: 1.0, turn: 5.0, damage: 0.8, sight: 1.0 },
  schwer: { name: 'Schwer', react: 0.24, aimError: 0.55, turn: 7.5, damage: 1.0, sight: 1.2 },
};

export const TEAM_MODES = {
  solo: { name: 'Solo', size: 1 },
  duo: { name: 'Duo', size: 2 },
  squad: { name: 'Squad', size: 4 },
};

export const VEHICLES = {
  buggy: {
    name: 'Wüstenbuggy', seats: 2, hp: 700, length: 3.4, width: 1.8, height: 1.7, wheelbase: 2.3, track: 1.55,
    wheelRadius: 0.42, maxSpeed: 27, accel: 11, grip: 7, steer: 0.62,
    seatPos: [[-0.38, 0.45, 0.15], [0.38, 0.45, 0.15]],
  },
  suv: {
    name: 'Geländewagen', seats: 4, hp: 1100, length: 4.5, width: 2.0, height: 1.85, wheelbase: 2.75, track: 1.65,
    wheelRadius: 0.4, maxSpeed: 31, accel: 8.5, grip: 8, steer: 0.52,
    seatPos: [[-0.42, 0.5, -0.1], [0.42, 0.5, -0.1], [-0.42, 0.55, 0.95], [0.42, 0.55, 0.95]],
  },
};

export const EMOTES = [
  { id: 'wave', name: 'Winken', time: 2.6 },
  { id: 'dance', name: 'Tanzen', time: 6 },
  { id: 'salute', name: 'Salutieren', time: 2.4 },
  { id: 'cheer', name: 'Jubeln', time: 3 },
];

export const BOT_NAMES = [
  'Falkenauge', 'Nordwind', 'Eisbär_77', 'Kiesel', 'Grauwolf', 'LeiseSohle', 'Donnerkeil', 'Moosbart', 'Rabenruf',
  'Schattenluchs', 'Funkenflug', 'Bergziege', 'Kupferkopf', 'Sturmmöwe', 'Zinnsoldat', 'Nebelkrähe', 'Wildkatze',
  'Harzer_Rolf', 'Dünengras', 'Hafenmeister', 'Blitzableiter', 'Waldkauz', 'Kaltstart', 'Zaunkönig', 'Rostlaube',
  'Kompassnadel', 'Morgenrot', 'Steinbeißer', 'Querfeldein', 'Pulverdampf', 'Tannenzapfen', 'Fährtenleser',
  'Regenmacher', 'Polarfuchs', 'Klabauter', 'Distelfink', 'Kettensprenger', 'Hinterhalt', 'Landstreicher', 'Seebär',
  'Glutnest', 'Findling', 'Marder_12', 'Wetterhahn', 'Brennnessel', 'Mauersegler', 'Schiefertafel', 'Uferläufer',
  'Kranich', 'Gipfelstürmer', 'Drahtseil', 'Lagerfeuer', 'Holzfäller', 'Treibsand', 'Feldhase', 'Eulenblick',
  'Sonnenstich', 'Kiefernharz', 'Nachtfalter', 'Bärentöter',
];

export const OUTFIT_COLORS = [
  { name: 'Oliv', hex: '#59643d' },
  { name: 'Wüste', hex: '#a58a5f' },
  { name: 'Marine', hex: '#2f4a66' },
  { name: 'Weinrot', hex: '#7a2e35' },
  { name: 'Orange', hex: '#c2632a' },
  { name: 'Graphit', hex: '#3c4147' },
  { name: 'Petrol', hex: '#1f6b6b' },
  { name: 'Schnee', hex: '#c9cdd0' },
];

// Waffen, Munition und Gegenstände teilen sich einen Namensraum – Kollisionen fallen sofort auf.
for (const k of Object.keys(AMMO)) {
  if (WEAPONS[k] || ITEMS[k]) throw new Error(`Doppelter Gegenstandsname: ${k}`);
}
