// Fahrzeuge: Einspurmodell mit Reifenhaftung, vier Radaufstandspunkten, Kollision und Sitzplätzen.
import { VEHICLES } from '../config.js';
import { clamp, damp, wrapAngle } from '../core/math.js';

export class Vehicles {
  constructor(match) {
    this.match = match;
    this.list = [];
  }

  populate() {
    const { rng, world } = this.match;
    const spots = world.vehicleSpots.slice();
    for (let i = 0; i < 16 && spots.length; i++) {
      const s = spots.splice(rng.int(0, spots.length - 1), 1)[0];
      this.spawn(rng.chance(0.5) ? 'buggy' : 'suv', s.x, s.z, s.yaw);
    }
  }

  spawn(type, x, z, yaw) {
    const def = VEHICLES[type];
    const y = this.match.world.groundY(x, z);
    const colors = type === 'buggy' ? [0xc2632a, 0xb9a35a, 0x4f6b4a] : [0x5a6a4a, 0x39434c, 0x8f2f2a, 0xb8b2a2];
    const v = {
      id: this.list.length, type, def, x, y, z, yaw, pitch: 0, roll: 0,
      px: x, py: y, pz: z, pyaw: yaw, ppitch: 0, proll: 0,
      vx: 0, vy: 0, vz: 0, speed: 0, steer: 0, spin: 0, slip: 0,
      hp: def.hp, alive: true, seats: new Array(def.seats).fill(null), driver: null, lastHurtBy: null,
      claim: null, grounded: true, wheelY: [0, 0, 0, 0], color: this.match.rng.pick(colors), throttle: 0, hitT: 0,
    };
    this.list.push(v);
    return v;
  }

  /** Weltposition eines lokalen Punkts (Fahrzeugachsen: -z vorne). */
  toWorld(v, lx, ly, lz, out) {
    const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    out.x = v.x + lx * c + lz * s;
    out.y = v.y + ly - lz * Math.sin(v.pitch) + lx * Math.sin(v.roll);
    out.z = v.z - lx * s + lz * c;
    return out;
  }

  /** Freier Platz für diese Figur? Bei fremden Teams steigt niemand ein. */
  freeFor(actor, v) {
    return v.alive && v.seats.includes(null) && v.seats.every((s) => !s || s.team === actor.team);
  }

  enter(actor, v) {
    if (actor.mode !== 'ground' || !this.freeFor(actor, v)) return false;
    const seat = v.seats.indexOf(null);
    if (seat < 0) return false;
    v.seats[seat] = actor;
    actor.mode = 'vehicle';
    actor.vehicle = v;
    actor.seat = seat;
    actor.stance = 0;
    actor.use = null;
    actor.emote = null;
    this.seat(actor);
    this.match.events.emit('vehicleEnter', { actor, vehicle: v });
    return true;
  }

  changeSeat(actor, seat) {
    const v = actor.vehicle;
    if (!v || seat < 0 || seat >= v.seats.length || seat === actor.seat) return false;
    const other = v.seats[seat];
    if (other && !other.isBot) return false;
    // Bots tauschen bereitwillig den Platz
    v.seats[actor.seat] = other;
    if (other) other.seat = actor.seat;
    v.seats[seat] = actor;
    actor.seat = seat;
    this.match.events.emit('seat', { actor, seat });
    return true;
  }

  exit(actor) {
    const v = actor.vehicle;
    if (!v) return;
    v.seats[actor.seat] = null;
    const side = v.def.seatPos[actor.seat][0] < 0 ? -1 : 1;
    const p = {};
    let ok = false;
    for (const s of [side, -side]) {
      this.toWorld(v, s * (v.def.width / 2 + 0.55), 0, 0, p);
      const q = { x: p.x, z: p.z };
      this.match.world.grid.resolve(q, 0.35, v.y + 0.3, v.y + 1.8, 0.3);
      if (Math.hypot(q.x - p.x, q.z - p.z) < 0.4) {
        actor.x = q.x;
        actor.z = q.z;
        ok = true;
        break;
      }
    }
    if (!ok) {
      actor.x = v.x;
      actor.z = v.z;
    }
    actor.y = Math.max(this.match.world.groundY(actor.x, actor.z, v.y + 1.2), v.y - 0.4) + (ok ? 0.05 : 1.6);
    actor.mode = 'ground';
    actor.vehicle = null;
    actor.seat = -1;
    actor.vx = v.vx * 0.6;
    actor.vz = v.vz * 0.6;
    actor.vy = 0;
    actor.grounded = false;
    const speed = Math.hypot(v.vx, v.vz);
    if (speed > 9 && v.alive) this.match.damage(actor, (speed - 9) * 3.4, { kind: 'fall', source: null, part: 'legs', pierce: true });
    this.match.events.emit('vehicleExit', { actor, vehicle: v });
  }

  /** Setzt eine Figur auf ihren Platz im Fahrzeug. */
  seat(a) {
    const v = a.vehicle;
    const s = v.def.seatPos[a.seat];
    this.toWorld(v, s[0], s[1], s[2], a);
    a.vx = v.vx;
    a.vz = v.vz;
    a.vy = 0;
    a.grounded = true;
    a.eyeH = 1.05;
  }

  /** Lage des vorigen Schritts merken (für Interpolation). */
  remember(v) {
    v.px = v.x; v.py = v.y; v.pz = v.z;
    v.pyaw = v.yaw; v.ppitch = v.pitch; v.proll = v.roll;
  }

  step(dt) {
    for (const v of this.list) {
      this.remember(v);
      // Am Steuer sitzt ein entfernter Spieler: Sein Rechner fährt, hier wird nur nachgeführt
      const remote = v.alive && v.seats[0]?.remote;
      if (remote) {
        v.driver = v.seats[0];
        v.settled = false;
        remote.driveVehicle(v, dt);
        if (Math.abs(v.speed) > 1) this.match.noise(v.x, v.y, v.z, 60 + Math.abs(v.speed), v.driver, 'engine');
        for (const a of v.seats) if (a) this.seat(a);
        continue;
      }
      const idle = !v.seats.some(Boolean) && Math.abs(v.speed) < 0.05 && v.grounded && v.settled;
      if (idle) continue;
      this._drive(v, dt);
      for (const a of v.seats) if (a) this.seat(a);
    }
    this._separate();
  }

  _drive(v, dt) {
    const { world, events } = this.match;
    const d = v.def;
    const driver = v.alive ? v.seats[0] : null;
    if (driver) v.driver = driver;
    const cmd = driver ? driver.cmd : null;
    const throttle = cmd ? clamp(cmd.fwd, -1, 1) : 0;
    const steerIn = cmd ? clamp(cmd.right, -1, 1) : 0;
    const hand = cmd ? cmd.jump : !driver;
    v.throttle = throttle;
    v.hitT = Math.max(0, v.hitT - dt);

    let fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
    let rx = Math.cos(v.yaw), rz = -Math.sin(v.yaw);
    let vl = v.vx * fx + v.vz * fz;
    let vs = v.vx * rx + v.vz * rz;

    const h = world.field.height(v.x, v.z);
    const surface = world.surfaceAt(v.x, v.y, v.z);
    const deep = h < -0.7 && v.y < -0.2;
    const drag = surface === 'stein' ? 1 : surface === 'sand' ? 0.68 : surface === 'wasser' ? 0.35 : 0.84;
    const max = d.maxSpeed * drag;

    if (v.grounded) {
      if (throttle !== 0 && !deep) {
        if (Math.sign(throttle) !== Math.sign(vl) && Math.abs(vl) > 1) vl += throttle * 17 * dt;           // Bremsen
        else if (throttle > 0) vl += d.accel * throttle * Math.max(0, 1 - vl / max) * dt;
        else vl += d.accel * 0.7 * throttle * Math.max(0, 1 + vl / 8) * dt;
      }
      vl -= vl * (throttle === 0 ? 0.55 : 0.08) * dt;
      if (Math.abs(vl) > max) vl = damp(vl, Math.sign(vl) * max, 1.5, dt);
      if (hand) vl = Math.abs(vl) < 9 * dt ? 0 : vl - Math.sign(vl) * 9 * dt;
      if (deep) vl = damp(vl, 0, 2.5, dt);
      // Hangabtrieb
      if (!hand || Math.abs(vl) > 0.5) vl += Math.sin(v.pitch) * -9.81 * 0.75 * dt;
      const grip = d.grip * (hand ? 0.28 : 1) * (surface === 'stein' ? 1 : 0.72);
      vs *= Math.exp(-grip * dt);
      v.steer = damp(v.steer, steerIn * d.steer / (1 + Math.abs(vl) * 0.055), 7, dt);
      let rate = (-vl / d.wheelbase) * Math.tan(v.steer);
      const limit = (hand ? 15 : 10) / Math.max(4, Math.abs(vl));
      rate = clamp(rate, -limit, limit);
      v.yaw = wrapAngle(v.yaw + rate * dt);
    }
    v.slip = Math.abs(vs);
    fx = -Math.sin(v.yaw); fz = -Math.cos(v.yaw);
    rx = Math.cos(v.yaw); rz = -Math.sin(v.yaw);
    v.vx = fx * vl + rx * vs;
    v.vz = fz * vl + rz * vs;
    v.x = clamp(v.x + v.vx * dt, -506, 506);
    v.z = clamp(v.z + v.vz * dt, -506, 506);
    v.speed = vl;
    v.spin += (vl / d.wheelRadius) * dt;

    // Hindernisse: drei Kreise entlang der Längsachse
    const r = d.width / 2 - 0.05;
    for (const o of [-d.length / 2 + r, 0, d.length / 2 - r]) {
      const p = { x: v.x - fx * o, z: v.z - fz * o };
      const qx = p.x, qz = p.z;
      if (!world.grid.resolve(p, r, v.y + 0.42, v.y + d.height * 0.85, 0)) continue;
      const nx = p.x - qx, nz = p.z - qz;
      const nl = Math.hypot(nx, nz);
      if (nl < 1e-5) continue;
      v.x += nx;
      v.z += nz;
      const ux = nx / nl, uz = nz / nl;
      const into = v.vx * ux + v.vz * uz;
      if (into < 0) {
        v.vx -= ux * into * 1.25;
        v.vz -= uz * into * 1.25;
        v.yaw = wrapAngle(v.yaw + (fx * uz - fz * ux) * Math.sign(o) * into * 0.012);
        if (into < -5 && v.hitT <= 0) {
          v.hitT = 0.3;
          this.damage(v, (-into - 4) * 16, v.driver);
          events.emit('crash', { x: v.x + fx * -o, y: v.y + 0.6, z: v.z + fz * -o, power: -into });
          for (const a of v.seats) if (a && into < -12) this.match.damage(a, (-into - 12) * 3.2, { kind: 'crash', source: null, part: 'torso', pierce: true });
        }
      }
    }

    // Radaufstand: Höhe, Nicken und Wanken
    const hw = d.track / 2, hb = d.wheelbase / 2;
    const g = [];
    for (const [lx, lz] of [[-hw, -hb], [hw, -hb], [-hw, hb], [hw, hb]]) {
      const wx = v.x + lx * Math.cos(v.yaw) + lz * Math.sin(v.yaw);
      const wz = v.z - lx * Math.sin(v.yaw) + lz * Math.cos(v.yaw);
      g.push(world.groundY(wx, wz, v.y + 0.75, 0.25));
    }
    const target = (g[0] + g[1] + g[2] + g[3]) / 4;
    v.vy -= 13 * dt;
    v.y += v.vy * dt;
    if (v.y <= target + 0.02) {
      if (v.vy < -9) {
        events.emit('crash', { x: v.x, y: v.y, z: v.z, power: -v.vy });
        this.damage(v, (-v.vy - 8) * 20, v.driver);
      }
      // Federung: Auffedern statt hartem Aufsetzen
      v.y = target - v.y > 0.6 ? target : damp(v.y, target, 24, dt);
      v.vy = Math.max(v.vy, 0);
      v.grounded = true;
    } else v.grounded = v.y - target < 0.3;
    if (v.grounded) {
      const pitch = Math.atan2((g[0] + g[1] - g[2] - g[3]) / 2, d.wheelbase);
      const roll = Math.atan2((g[1] + g[3] - g[0] - g[2]) / 2, d.track);
      v.pitch = damp(v.pitch, clamp(pitch, -0.7, 0.7), 10, dt);
      v.roll = damp(v.roll, clamp(roll, -0.6, 0.6), 10, dt);
      for (let i = 0; i < 4; i++) v.wheelY[i] = damp(v.wheelY[i], clamp(g[i] - target, -0.16, 0.16), 14, dt);
    }
    v.settled = v.grounded && Math.abs(v.vy) < 0.05 && Math.abs(v.pitch - v.ppitch) < 1e-4;
    if (driver && Math.abs(vl) > 1) this.match.noise(v.x, v.y, v.z, 60 + Math.abs(vl), driver, 'engine');

    if (v.alive && v.hp < d.hp * 0.25) {
      // Brennendes Fahrzeug verliert weiter Substanz
      this.damage(v, 22 * dt, v.lastHurtBy);
    }
    if (deep && h < -2) this.damage(v, 60 * dt, null);
  }

  /** Fahrzeuge schieben sich gegenseitig auseinander. */
  _separate() {
    for (let i = 0; i < this.list.length; i++) {
      for (let j = i + 1; j < this.list.length; j++) {
        const a = this.list[i], b = this.list[j];
        const dx = b.x - a.x, dz = b.z - a.z;
        const min = (a.def.length + b.def.length) * 0.36;
        const d = Math.hypot(dx, dz);
        if (d >= min || d < 1e-3 || Math.abs(a.y - b.y) > 2) continue;
        const k = (min - d) / d / 2;
        a.x -= dx * k; a.z -= dz * k;
        b.x += dx * k; b.z += dz * k;
        const rel = ((a.vx - b.vx) * dx + (a.vz - b.vz) * dz) / d;
        if (rel > 0) {
          const ix = (dx / d) * rel * 0.6, iz = (dz / d) * rel * 0.6;
          a.vx -= ix; a.vz -= iz;
          b.vx += ix; b.vz += iz;
          b.settled = false;
          if (rel > 5 && a.hitT <= 0) {
            a.hitT = 0.3;
            this.damage(a, rel * 10, b.driver);
            this.damage(b, rel * 10, a.driver);
            this.match.events.emit('crash', { x: a.x + dx / 2, y: a.y + 0.6, z: a.z + dz / 2, power: rel });
          }
        }
      }
    }
  }

  /** Hält Fußgänger außerhalb der Karosserie; schnelle Fahrzeuge verletzen sie. */
  push(a) {
    for (const v of this.list) {
      const dx = a.x - v.x, dz = a.z - v.z;
      if (dx * dx + dz * dz > 12 || a.y > v.y + v.def.height || a.y + a.height < v.y + 0.1) continue;
      const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      const hx = v.def.width / 2 + 0.35, hz = v.def.length / 2 + 0.35;
      if (Math.abs(lx) >= hx || Math.abs(lz) >= hz) continue;
      const speed = Math.hypot(v.vx, v.vz);
      if (speed > 5 && v.alive && (a.ranOverT || 0) <= this.match.time) {
        a.ranOverT = this.match.time + 0.8;
        a.vx = v.vx * 0.9;
        a.vz = v.vz * 0.9;
        a.vy = 3.5;
        a.grounded = false;
        this.match.damage(a, speed * 5, { kind: 'vehicle', source: v.driver && v.driver !== a ? v.driver : null, part: 'legs', dist: 0, x: a.x, y: a.y + 0.8, z: a.z, dx: v.vx / speed, dy: 0, dz: v.vz / speed });
        this.match.events.emit('crash', { x: a.x, y: a.y + 0.8, z: a.z, power: 6 });
      }
      let nx = lx, nz = lz;
      if (hx - Math.abs(lx) < hz - Math.abs(lz)) nx = Math.sign(lx || 1) * hx;
      else nz = Math.sign(lz || 1) * hz;
      a.x = v.x + nx * c + nz * s;
      a.z = v.z - nx * s + nz * c;
    }
  }

  /** Strahl gegen die Fahrzeugkörper (gedrehte Quader: Unterbau und Kabine). */
  raycast(ox, oy, oz, dx, dy, dz, maxT, ignore = null) {
    let best = null;
    for (const v of this.list) {
      if (v === ignore) continue;
      const ex = v.x - ox, ez = v.z - oz;
      const t = ex * dx + ez * dz;
      if (t < -4 || t > maxT + 4) continue;
      const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
      const px = ox - v.x, pz = oz - v.z;
      const lx = px * c - pz * s, lz = px * s + pz * c, ly = oy - v.y;
      const rdx = dx * c - dz * s, rdz = dx * s + dz * c;
      const hw = v.def.width / 2, hl = v.def.length / 2, h = v.def.height;
      for (const [x1, y0, y1, z1] of [[hw, 0.35, h * 0.58, hl], [hw * 0.8, h * 0.58, h, hl * 0.5]]) {
        let a = 0, b = best ? best.t : maxT, n = 0;
        const o = [lx, ly, lz], r = [rdx, dy, rdz], mn = [-x1, y0, -z1], mx = [x1, y1, z1];
        let ok = true;
        for (let k = 0; k < 3 && ok; k++) {
          if (Math.abs(r[k]) < 1e-9) { if (o[k] < mn[k] || o[k] > mx[k]) ok = false; continue; }
          let p = (mn[k] - o[k]) / r[k], q = (mx[k] - o[k]) / r[k];
          if (p > q) { const w = p; p = q; q = w; }
          if (p > a) { a = p; n = k; }
          if (q < b) b = q;
          if (a > b) ok = false;
        }
        if (!ok || a <= 0) continue;
        const sg = -Math.sign(r[n]);
        best = { t: a, vehicle: v, nx: n === 0 ? sg * c : n === 2 ? sg * s : 0, ny: n === 1 ? sg : 0, nz: n === 0 ? -sg * s : n === 2 ? sg * c : 0 };
      }
    }
    return best;
  }

  damage(v, amount, source) {
    if (!v.alive || amount <= 0) return;
    v.hp -= amount;
    if (source) v.lastHurtBy = source;
    if (v.hp <= 0) this._destroy(v);
  }

  blast(x, y, z, radius, damage, owner) {
    for (const v of this.list) {
      const d = Math.hypot(v.x - x, v.y - y, v.z - z);
      if (v.alive && d < radius) this.damage(v, damage * (1 - d / radius), owner);
    }
  }

  _destroy(v) {
    v.alive = false;
    v.hp = 0;
    v.settled = false;
    const crew = v.seats.filter(Boolean);
    for (const a of crew) this.exit(a);
    v.vy = 4;
    v.grounded = false;
    this.match.combat.explode(v.x, v.y + 0.8, v.z, 7.5, 140, v.lastHurtBy, 'wreck');
  }
}
