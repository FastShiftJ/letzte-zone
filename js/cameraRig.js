// Kameraführung: Ich-Perspektive, Schulterkamera, Fahrzeug, Bus, Fall, Tod, Zuschauer und Menü.
import { GUN_SLOTS, gunStats } from './sim/inventory.js';
import { makeHit } from './sim/world/colliders.js';
import { clamp, damp, DEG, lerp, lerpAngle } from './core/math.js';
import { settings } from './core/settings.js';

const HIT = makeHit();
/** Horizontales Sichtfeld (16:9) in das vertikale der Kamera umrechnen. */
export const verticalFov = (h) => (2 * Math.atan(Math.tan((h * DEG) / 2) * (9 / 16))) / DEG;

export class CameraRig {
  constructor(world) {
    this.world = world;
    this.cam = { x: 0, y: 40, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 58, firstPerson: false, subject: null, scoped: false, team: 0, look: { x: 0, y: 0 } };
    this.reset();
  }

  reset() {
    this.dist = 5;
    this.eye = 1.64;
    this.stepY = null;
    this.dip = 0;
    this.dipV = 0;
    this.shake = 0;
    this.zoom = 1;
    this.fovKick = 0;
    this.bob = 0;
    this.specYaw = null;
  }

  land(speed) {
    this.dipV -= clamp(speed * 0.16, 0.2, 1.8);
  }

  addShake(k) {
    this.shake = Math.min(1.4, this.shake + k);
  }

  /** Kamera an einem Ausleger, der an Wänden und am Boden verkürzt wird. */
  _boom(x, y, z, yaw, pitch, side, dist, dt) {
    const { cam, world } = this;
    const cp = Math.cos(pitch);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    let s = side;
    if (side) {
      world.grid.raycast(x, y, z, rx * Math.sign(side), 0, rz * Math.sign(side), Math.abs(side) + 0.25, HIT);
      s = Math.sign(side) * Math.min(Math.abs(side), Math.max(0, HIT.t - 0.25));
    }
    const ox = x + rx * s, oz = z + rz * s;
    const dx = Math.sin(yaw) * cp, dy = -Math.sin(pitch), dz = Math.cos(yaw) * cp;
    world.grid.raycast(ox, y, oz, dx, dy, dz, dist + 0.3, HIT);
    const free = Math.max(0.35, Math.min(dist, HIT.t - 0.3));
    // Rasch heran, langsam zurück: kein Durchblick durch Wände
    this.dist = free < this.dist ? free : damp(this.dist, free, 7, dt);
    cam.x = ox + dx * this.dist;
    cam.y = y + dy * this.dist;
    cam.z = oz + dz * this.dist;
    const g = world.field.height(clamp(cam.x, -511, 511), clamp(cam.z, -511, 511)) + 0.25;
    if (cam.y < g) cam.y = g;
    cam.yaw = yaw;
    cam.pitch = pitch;
  }

  /** o = { dt, alpha, match, actor, yaw, pitch, own, shoulder, mouse } */
  update(o) {
    const { cam } = this;
    const { dt, alpha, match, actor: a, own } = o;
    let { yaw, pitch } = o;
    const x = lerp(a.px, a.x, alpha), z = lerp(a.pz, a.z, alpha);
    let y = lerp(a.py, a.y, alpha);
    // Im Hochformat wäre das Bild sonst nur ein schmaler Schlitz
    const upright = (2 * Math.atan(Math.tan(29 * DEG) * (innerHeight / innerWidth))) / DEG;
    const base = Math.max(verticalFov(settings.get('fov')), Math.min(80, upright));
    cam.subject = a;
    cam.team = a.team;
    cam.roll = 0;
    cam.scoped = false;
    cam.firstPerson = false;
    cam.look = o.mouse;
    this.shake = Math.max(0, this.shake - dt * 1.8);
    this.dipV += (-this.dip * 130 - this.dipV * 15) * dt;
    this.dip += this.dipV * dt;

    if (!own && a.alive) {
      // Zuschauer folgen der Blickrichtung der Figur weich
      if (this.specYaw === null) { this.specYaw = a.yaw; this.specPitch = a.pitch; }
      this.specYaw = lerpAngle(this.specYaw, a.yaw, 1 - Math.exp(-9 * dt));
      this.specPitch = damp(this.specPitch, a.pitch, 9, dt);
      yaw = this.specYaw;
      pitch = clamp(this.specPitch, -1.1, 0.7) - 0.06;
    }
    let fov = base;

    if (a.mode === 'bus') {
      const { bus } = match;
      this._boom(lerp(bus.px, bus.x, alpha), bus.y + 1, lerp(bus.pz, bus.z, alpha), yaw, pitch, 0, 24, dt);
    } else if (a.mode === 'fall' || a.mode === 'chute') {
      this.fovKick = damp(this.fovKick, a.mode === 'fall' ? clamp((-a.vy - 25) / 30, 0, 1) * 13 : 0, 3, dt);
      fov += this.fovKick;
      this._boom(x, y + (a.mode === 'chute' ? 2.4 : 1.2), z, yaw, pitch, 0, a.mode === 'chute' ? 9.5 : 6, dt);
      if (a.mode === 'fall') this.shake = Math.max(this.shake, this.fovKick * 0.006);
    } else if (a.mode === 'vehicle') {
      const v = a.vehicle;
      const vx = lerp(v.px, v.x, alpha), vy = lerp(v.py, v.y, alpha), vz = lerp(v.pz, v.z, alpha);
      fov += clamp(Math.abs(v.speed) / 30, 0, 1) * 7;
      if (own && !o.shoulder) {
        const vyaw = lerpAngle(v.pyaw, v.yaw, alpha), s = Math.sin(vyaw), c = Math.cos(vyaw);
        const [sx, sy, sz] = v.def.seatPos[a.seat];
        const lz = sz + 0.02;
        cam.x = vx + sx * c + lz * s;
        cam.y = vy + sy + 0.86;
        cam.z = vz - sx * s + lz * c;
        cam.yaw = yaw;
        cam.pitch = pitch + lerp(v.ppitch, v.pitch, alpha) * 0.6;
        cam.roll = -lerp(v.proll, v.roll, alpha) * 0.6;
        cam.firstPerson = true;
      } else this._boom(vx, vy + 1.7, vz, yaw, pitch, 0, v.def.length * 1.65, dt);
    } else if (a.downed) {
      this._boom(x, y + 0.85, z, yaw, Math.min(pitch, 0.1), 0, 3.3, dt);
    } else if (a.mode === 'dead') {
      this._boom(x, y + 0.7, z, yaw + match.time * 0.12, Math.min(pitch, -0.35), 0, 4.6, dt);
    } else {
      const gun = a.inv.activeGun();
      const st = gunStats(gun);
      const scope = !!st.scope;
      // Treppenstufen glätten
      if (this.stepY === null || Math.abs(this.stepY - y) > 1.2 || !a.grounded) this.stepY = y;
      this.stepY = damp(this.stepY, y, 18, dt);
      y = this.stepY;
      const ads = a.ads * a.ads * (3 - 2 * a.ads);
      cam.scoped = own && !o.shoulder && scope && a.ads > 0.92;
      const zoom = scope ? (cam.scoped || (o.shoulder && a.ads > 0.92) ? st.zoom : lerp(1, 1.35, ads)) : lerp(1, st.zoom, ads);
      this.zoom = cam.scoped !== this.wasScoped ? zoom : damp(this.zoom, zoom, 26, dt);
      this.wasScoped = cam.scoped;
      this.fovKick = damp(this.fovKick, a.sprinting ? 4.5 : 0, 7, dt);
      fov = (2 * Math.atan(Math.tan(((base + this.fovKick) * DEG) / 2) / this.zoom)) / DEG;
      yaw -= a.recoilX * DEG;
      pitch = clamp(pitch + a.recoilY * DEG, -1.55, 1.55);
      if (own && !o.shoulder) {
        const v = a.grounded ? Math.hypot(a.vx, a.vz) : 0;
        this.bob += v * dt * (a.sprinting ? 1.35 : 1.62);
        const k = clamp(v / 6, 0, 1) * (1 - ads * 0.85);
        cam.x = x + Math.cos(yaw) * Math.sin(this.bob) * 0.018 * k;
        cam.y = y + a.eyeH + Math.abs(Math.cos(this.bob)) * -0.03 * k + this.dip * 0.35;
        cam.z = z - Math.sin(yaw) * Math.sin(this.bob) * 0.018 * k;
        // Ruhiges Atmen im Zielfernrohr
        if (cam.scoped) {
          const s = a.stance === 2 ? 0.25 : a.stance === 1 ? 0.55 : 1;
          yaw += Math.sin(match.time * 0.9) * 0.0011 * s;
          pitch += Math.sin(match.time * 1.3) * 0.0009 * s;
        }
        cam.yaw = yaw;
        cam.pitch = pitch;
        cam.roll = Math.sin(this.bob) * 0.0025 * k;
        cam.firstPerson = true;
      } else {
        const side = own || a.inv.active < GUN_SLOTS ? lerp(0.55, 0.62, ads) : 0.35;
        this._boom(x, y + a.eyeH + 0.12, z, yaw, pitch, side, lerp(own ? 2.9 : 3.4, 1.5, ads), dt);
      }
    }
    if (this.shake > 0.001) {
      const t = match.time * 38, s = this.shake * this.shake;
      cam.yaw += Math.sin(t * 1.1) * 0.02 * s;
      cam.pitch += Math.sin(t * 1.37 + 2) * 0.02 * s;
      cam.roll += Math.sin(t * 0.93 + 1) * 0.02 * s;
    }
    cam.fov = fov;
    return cam;
  }

  /** Lobbybild: Figur im Vordergrund, dahinter die Insel; langsames Schwenken. */
  menu(t, hero, group = null) {
    const { cam } = this;
    if (group) hero = { ...group, yaw: hero.yaw };
    const a = hero.yaw + Math.PI + (group ? 0.18 : 0.42) + Math.sin(t * 0.11) * 0.08;
    // Schmal heißt: neben dem Menü ist kein Platz (gleiche Grenze wie in style.css)
    const narrow = innerWidth <= 640 || (innerWidth <= 900 && innerHeight > innerWidth);
    const free = narrow ? innerWidth / (innerHeight * 0.38) : (innerWidth - 500) / innerHeight;
    const d = group ? (3.5 + group.count * 0.75) * clamp(1.4 / free, 1.1, 1.75) * (narrow ? 1.9 : 1) : 3.5;
    cam.x = hero.x + Math.sin(a) * d;
    cam.z = hero.z + Math.cos(a) * d;
    cam.y = hero.y + 1.42 + Math.sin(t * 0.17) * 0.04;
    // Figur in die Mitte der Fläche rücken, die das 500 Pixel breite Menü frei lässt
    cam.fov = innerWidth > 900 ? 44 : innerWidth > 640 ? 50 : 60;
    const shift = innerWidth > 640 && !(group && narrow) ? Math.atan(Math.tan((cam.fov * DEG) / 2) * (500 / innerHeight)) : 0;
    cam.yaw = a + shift;
    // Auf schmalen Bildschirmen steht die Gruppe im oberen Teil über dem Menü
    cam.pitch = -0.045 - (group && narrow ? Math.atan(Math.tan((cam.fov * DEG) / 2) * 0.6) : 0);
    cam.roll = 0;
    cam.firstPerson = false;
    cam.scoped = false;
    cam.subject = null;
    cam.team = 0;
    return cam;
  }
}
