// Nachgeführte Figuren und Fahrzeuge: Netzuhr mit anpassungsfähigem Puffer, Zwischenwerte und Begleitzustände.
import { PLAYER } from '../config.js';
import { clamp, damp, wrapAngle } from '../core/math.js';
import { footsteps } from '../sim/movement.js';

const G = { y: 0, collider: null };

/**
 * Schätzt die Zeit der Gegenstelle und läuft ihr mit einem kleinen Rückstand hinterher, damit immer zwei
 * Lagemeldungen zum Überblenden vorliegen. Unregelmäßige Leitungen (HTTP) vergrößern den Rückstand von selbst.
 */
export class NetClock {
  constructor() {
    this.t = null;
    this.latest = 0;
    this.since = 0;
    this.gap = 0.1;
    this.delay = 0.2;
  }

  receive(t) {
    if (this.t === null) this.t = t - this.delay;
    else if (this.since > 0) this.gap = Math.max(Math.min(this.since, 1.2), this.gap * 0.985);
    this.latest = Math.max(this.latest, t);
    this.since = 0;
  }

  advance(dt) {
    if (this.t === null) return 0;
    this.since += dt;
    this.delay = damp(this.delay, clamp(this.gap * 1.2 + 0.04, 0.14, 0.9), 1.5, dt);
    const err = this.latest + Math.min(this.since, this.gap) - this.delay - this.t;
    this.t = Math.abs(err) > 1.5 ? this.t + err : this.t + dt * (1 + clamp(err * 2, -0.7, 0.7));
    return this.t;
  }
}

/** Zeitreihe von Lagemeldungen. angles nennt die Stellen, die als Winkel überblendet werden. */
export class Track {
  constructor(angles) {
    this.angles = angles;
    this.list = [];
  }

  /** s = { v: Zahlen, … }; weitere Felder gelten ab dem Zeitpunkt der Meldung. */
  push(t, s) {
    const last = this.list[this.list.length - 1];
    if (last && t <= last.t) return;
    // Nach einer Pause stand die Figur still: Bewegung erst kurz vor der neuen Meldung beginnen
    if (last && t - last.t > 0.45) this.list.push({ ...last, t: t - 0.1 });
    this.list.push({ ...s, t });
    if (this.list.length > 40) this.list.shift();
  }

  clear() {
    this.list.length = 0;
  }

  /** Zustand zum Zeitpunkt t mit überblendeten Zahlen oder null ohne Meldung. */
  at(t) {
    const { list } = this;
    if (!list.length) return null;
    while (list.length > 2 && list[1].t <= t) list.shift();
    const a = list[0], b = list[1];
    if (!b || t <= a.t) return a;
    const span = b.t - a.t;
    // Kleine Lücken überbrückt die Fortschreibung, danach bleibt die Figur stehen
    const k = Math.min((t - a.t) / span, 1 + 0.12 / span);
    if (Math.hypot(b.v[0] - a.v[0], b.v[2] - a.v[2]) > 8 + span * 70) return k < 1 ? a : b;
    const v = a.v.map((n, i) => (this.angles.includes(i) ? wrapAngle(n + wrapAngle(b.v[i] - n) * k) : n + (b.v[i] - n) * k));
    return { ...(k < 1 ? a : b), v };
  }
}

export const actorTrack = () => new Track([6, 7]);
export const vehicleTrack = () => new Track([3]);

/** Überträgt eine Lagemeldung auf eine Figur. Im Fahrzeug bestimmt der Sitz die Position. */
export function poseActor(a, s) {
  const [x, y, z, vx, vy, vz, yaw, pitch] = s.v;
  a.yaw = yaw;
  a.pitch = pitch;
  a.aiming = s.ads;
  a.using = s.use;
  if (a.mode === 'vehicle') { a.sprinting = false; return; }
  a.x = x; a.y = y; a.z = z;
  a.vx = vx; a.vy = vy; a.vz = vz;
  a.stance = s.stance;
  a.grounded = s.grounded;
  a.swimming = s.swimming;
  a.sprinting = s.sprinting;
}

/** Zeitabhängige Begleitzustände: Nachladen, Zielen, Wurf, Emote, Schritte. */
export function stepPuppet(match, a, dt) {
  a.sinceShot += dt;
  a.reloadT = Math.max(0, a.reloadT - dt);
  a.throwT = Math.max(0, (a.throwT || 0) - dt);
  a.ads = clamp(a.ads + (a.aiming ? dt : -dt) / 0.25, 0, 1);
  if (!a.using) a.use = null;
  else if (!a.use) a.use = { kind: a.inv.healKind, t: 0, total: 3 };
  if (a.emote && ((a.emoteT -= dt) <= 0 || a.speedH() > 0.8 || a.sinceShot < 0.1)) a.emote = null;
  if (a.reviving) a.reviving.t += dt;
  if (a.mode === 'vehicle') return;
  if (a.downed) a.stance = 2;
  a.eyeH = damp(a.eyeH, PLAYER.eye[a.stance], 11, dt);
  if (a.mode !== 'ground') return;
  a.surfaceT = (a.surfaceT || 0) - dt;
  if (a.surfaceT <= 0) {
    a.surfaceT = 0.25;
    match.world.grid.ground(a.x, a.z, PLAYER.radius * 0.8, a.y + 0.4, G);
    a.surface = a.swimming ? 'wasser' : match.world.surfaceAt(a.x, a.y, a.z, G.collider);
  }
  footsteps(match, a, dt);
}

export function poseVehicle(v, [x, y, z, yaw, pitch, roll, vx, vz, steer, speed, throttle], dt) {
  Object.assign(v, { x, y, z, yaw, pitch, roll, vx, vz, steer, speed, throttle, vy: 0, grounded: true });
  v.spin += (speed / v.def.wheelRadius) * dt;
}
