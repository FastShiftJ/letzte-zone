// Prozedurale Animation: Zustände schreiben eine Pose (Ziele für Hüfte, Rumpf, Hände, Füße),
// eine Zwei-Knochen-IK leitet daraus Gelenke und Knochenrotationen ab. Zustandswechsel werden überblendet.
import * as THREE from 'three';
import { clamp, damp, lerp, smoothstep } from '../core/math.js';
import { SLOT } from '../sim/inventory.js';
import { BONE as B, LEN } from './characterModel.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const E = new THREE.Euler(0, 0, 0, 'YXZ');
const euler = (q, x, y, z) => q.setFromEuler(E.set(x, y, z, 'YXZ'));
const t0 = V(), t1 = V(), t2 = V(), t3 = V();
const m4 = new THREE.Matrix4();
const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion();
const GRIP_R = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2 - 0.18, 0, 0));
const GRIP_L = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(0, 1, 0), V(-0.55, 0, 0.835), V(0.835, 0, 0.55)));

class Pose {
  constructor() {
    this.v = {};
    this.q = {};
    for (const k of ['hips', 'gun', 'handR', 'handL', 'footR', 'footL', 'kneeR', 'kneeL', 'elbowR', 'elbowL']) this.v[k] = V();
    for (const k of ['hips', 'chest', 'head', 'gun', 'handR', 'handL', 'footR', 'footL']) this.q[k] = new THREE.Quaternion();
  }

  copy(p) {
    for (const k in this.v) this.v[k].copy(p.v[k]);
    for (const k in this.q) this.q[k].copy(p.q[k]);
  }

  blend(p, t) {
    for (const k in this.v) this.v[k].lerp(p.v[k], t);
    for (const k in this.q) this.q[k].slerp(p.q[k], t);
  }
}

/** Mittelgelenk einer Zwei-Knochen-Kette; end wird bei Überlänge herangezogen. */
function solve(a, end, l1, l2, pole, out) {
  t0.copy(end).sub(a);
  let d = t0.length();
  const max = (l1 + l2) * 0.999;
  if (d > max) {
    end.copy(a).addScaledVector(t0, max / d);
    d = max;
  } else if (d < 0.05) d = 0.05;
  t0.normalize();
  const c = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  t1.copy(pole).addScaledVector(t0, -pole.dot(t0)).normalize();
  return out.copy(a).addScaledVector(t0, l1 * c).addScaledVector(t1, l1 * Math.sqrt(1 - c * c));
}

/** Knochenrotation: Knochen zeigt von a nach b (Ruhelage -y), back gibt die +z-Seite vor. */
function orient(a, b, back, out) {
  t0.copy(a).sub(b).normalize();
  t1.copy(back).addScaledVector(t0, -back.dot(t0)).normalize();
  t2.copy(t0).cross(t1);
  return out.setFromRotationMatrix(m4.makeBasis(t2, t0, t1));
}

export class Animator {
  constructor() {
    this.pose = new Pose();
    this.next = new Pose();
    this.from = new Pose();
    this.state = '';
    this.fade = 1;
    this.fadeTime = 0.2;
    this.phase = 0;
    this.crouch = 0;
    this.aim = 0;
    this.speed = 0;
    this.dir = V(0, 0, -1);
    this.t = Math.random() * 10;
    this.kick = 0;
    this.punch = 0;
    this.punchSide = 1;
    this.flinch = 0;
    this.lean = 0;
    this.fall = V(0, 0, 1);
    this.J = Object.fromEntries(['spine', 'chest', 'neck', 'shR', 'shL', 'elR', 'elL', 'wrR', 'wrL', 'hpR', 'hpL', 'knR', 'knL', 'anR', 'anL'].map((k) => [k, V()]));
    this.qS = new THREE.Quaternion();
  }

  /**
   * a = Akteur, yaw/pitch interpoliert, gun = Waffenmodell oder null, foot(x,z) = Bodenversatz unter einem Fuß.
   */
  update(dt, a, yaw, pitch, gun, foot) {
    this.t += dt;
    let state = 'move';
    if (!a.alive) state = 'dead';
    else if (a.mode === 'fall') state = 'fall';
    else if (a.mode === 'chute') state = 'chute';
    else if (a.mode === 'vehicle') state = 'seat';
    else if (a.swimming) state = 'swim';
    else if (a.downed) state = 'downed';
    else if (a.stance === 2) state = 'prone';
    else if (a.emote) state = 'emote';
    if (state !== this.state) {
      this.from.copy(this.pose);
      this.fade = this.state === '' ? 1 : 0;
      this.fadeTime = { dead: 0.16, prone: 0.38, downed: 0.45, fall: 0.5, chute: 0.4 }[state] || (this.state === 'prone' ? 0.38 : 0.2);
      this.state = state;
      this.stateT = 0;
    }
    this.stateT += dt;
    this.kick = damp(this.kick, 0, 14, dt);
    this.punch = Math.max(0, this.punch - dt * 3.4);
    this.flinch = damp(this.flinch, 0, 9, dt);

    // Geschwindigkeit in Blickkoordinaten
    const s = Math.sin(yaw), c = Math.cos(yaw);
    const lx = a.vx * c - a.vz * s, lz = a.vx * s + a.vz * c;
    const v = Math.hypot(lx, lz);
    this.speed = damp(this.speed, v, 12, dt);
    if (v > 0.3) {
      t0.set(lx / v, 0, lz / v);
      this.dir.lerp(t0, 1 - Math.exp(-10 * dt));
      if (this.dir.lengthSq() < 0.01) this.dir.copy(t0);
      this.dir.normalize();
    }
    this.crouch = damp(this.crouch, a.stance === 1 ? 1 : 0, 11, dt);
    const armed = !!gun;
    const ready = a.ads > 0.1 || a.sinceShot < 1.6 || !!a.brain?.target?.visible;
    this.aim = damp(this.aim, armed ? (ready ? 1 : a.sprinting ? 0 : 0.45) : 0, 12, dt);

    const p = this.next;
    this[`_${state}`](p, a, pitch, gun, foot, dt);
    this.fade = Math.min(1, this.fade + dt / this.fadeTime);
    if (this.fade < 1) {
      this.pose.copy(this.from);
      this.pose.blend(p, smoothstep(0, 1, this.fade));
    } else this.pose.copy(p);
    this._solve();
  }

  /** Waffenhaltung im Figurenraum, abhängig von Zielen/Sprint/Nachladen. */
  _hold(p, a, pitch, gun, eye, low = 0) {
    const kick = this.kick;
    const aim = this.aim;
    // Angelegt: Visierlinie vor dem Auge. Abgesenkt: schräg vor der Brust.
    euler(p.q.gun, pitch + kick * 0.05, 0, 0);
    t3.set(lerp(0.075, 0.035, a.ads), -gun.sight - lerp(0.075, 0.02, a.ads), -0.29 + kick * 0.045).applyQuaternion(p.q.gun).add(eye);
    const sprint = clamp(1 - aim * 2.2, 0, 1);
    euler(q0, lerp(-0.42, -0.55, sprint) + pitch * 0.4, lerp(0.42, 1.0, sprint), lerp(0.1, 0.25, sprint));
    t2.set(lerp(0.11, 0.13, sprint), eye.y - lerp(0.44, 0.5, sprint) + Math.sin(this.phase * 2) * 0.012 * Math.min(1, this.speed / 4), eye.z - lerp(0.2, 0.16, sprint));
    const k = smoothstep(0.35, 0.95, aim);
    p.q.gun.slerp(q0, 1 - k);
    p.v.gun.copy(t2).lerp(t3, k);
    if (low) p.v.gun.y -= low;

    let handL = gun.left;
    const place = (out, x, y, z) => out.set(x, y, z).applyQuaternion(p.q.gun).add(p.v.gun);
    if (a.reloadT > 0) {
      // Nachladen: Waffe kippen, linke Hand zum Magazin und zur Tasche
      const r = 1 - a.reloadT / a.reloadTotal;
      const tilt = smoothstep(0, 0.15, r) * (1 - smoothstep(0.85, 1, r));
      euler(q0, 0.35 * tilt, 0, 0.45 * tilt);
      p.q.gun.multiply(q0);
      const down = smoothstep(0.18, 0.4, r) * (1 - smoothstep(0.45, 0.68, r));
      place(p.v.handL, 0, -0.1 * tilt, -0.1);
      t2.set(-0.16, eye.y - 0.68, eye.z - 0.1);
      p.v.handL.lerp(t2, down);
    } else place(p.v.handL, handL[0] - 0.02, handL[1] - 0.045, handL[2] + 0.07);
    place(p.v.handR, 0.012, -0.045, 0.085);
    p.q.handR.copy(p.q.gun).multiply(GRIP_R);
    p.q.handL.copy(p.q.gun).multiply(GRIP_L);
    p.v.elbowR.set(0.65, -1, 0.35);
    p.v.elbowL.set(-0.55, -1, 0.1);
  }

  /** Unbewaffnete Armhaltung mit Gegenschwung. */
  _freeArms(p, a, amount, shoulderY, pitch) {
    const sw = Math.sin(this.phase) * amount;
    const bend = clamp(this.speed / 6.5, 0, 1);
    for (const [s, k, h, q] of [[1, 'handR', 'elbowR', 'handR'], [-1, 'handL', 'elbowL', 'handL']]) {
      const f = sw * s;
      p.v[k].set(s * lerp(0.25, 0.21, bend), shoulderY - lerp(0.5, 0.3, bend) + Math.max(0, f) * 0.18, -0.04 - f * 0.42 - bend * 0.12);
      p.v[h].set(s * 0.4, -0.35, 1);
      euler(p.q[q], 0.25 + bend * 1.0 + f * 0.5, 0, s * 0.08);
    }
    // Wurf: ausholen und schleudern
    const inv = a.inv;
    if (inv.active === SLOT.THROW && a.alive) {
      const c = a.throwT > 0 ? 1 : 0;
      this.arm = damp(this.arm || 0, c, 16, 1 / 60);
      const rel = a.throwT > 0 ? 1 - a.throwT / 0.22 : 0;
      p.v.handR.lerp(t2.set(0.3, shoulderY + 0.28 - rel * 0.1, 0.16 - rel * 0.6), Math.max(this.arm, rel));
      p.v.handL.lerp(t2.set(-0.16, shoulderY - 0.02, -0.38), Math.max(this.arm, rel) * 0.8);
      p.v.elbowR.set(0.8, -0.4, 0.5);
    } else if (this.punch > 0) {
      const e = Math.sin(this.punch * Math.PI) ** 0.7;
      const k = this.punchSide > 0 ? 'handR' : 'handL';
      p.v[k].lerp(t2.set(this.punchSide * 0.04, shoulderY + 0.04 + Math.sin(pitch) * 0.4, -0.56), e);
      euler(q0, 1.5, 0, 0);
      p.q[k].slerp(q0, e);
      const g = this.punchSide > 0 ? 'handL' : 'handR';
      p.v[g].lerp(t2.set(-this.punchSide * 0.13, shoulderY - 0.05, -0.27), 0.8 * Math.min(1, this.punch * 4));
    }
  }

  _useArms(p, a, eye) {
    const u = a.use;
    if (!u) return;
    const k = smoothstep(0, 0.12, u.t / u.total) * (1 - smoothstep(0.9, 1, u.t / u.total));
    const drink = u.kind === 'energy' || u.kind.startsWith('shield');
    const w = Math.sin(this.t * 7) * 0.03;
    if (drink) {
      p.v.handR.lerp(t2.set(0.06, eye.y - 0.07, eye.z - 0.13), k);
      euler(q0, 2.2, 0.5, 0);
      p.q.handR.slerp(q0, k);
    } else {
      p.v.handR.lerp(t2.set(0.07 + w, eye.y - 0.45, eye.z - 0.3 - w), k);
      p.v.handL.lerp(t2.set(-0.09, eye.y - 0.47, eye.z - 0.3), k);
    }
    p.v.gun.y -= 0.25 * k;
  }

  _move(p, a, pitch, gun, foot, dt) {
    const sp = this.speed, cr = this.crouch;
    const run = smoothstep(4.6, 6.4, sp), mv = smoothstep(0.15, 1.4, sp);
    // Schrittphase aus der zurückgelegten Strecke, damit Füße nicht rutschen
    const amp = Math.min(0.46, 0.1 + sp * 0.062) * lerp(1, 0.8, cr) * mv;
    this.phase += dt * (sp / Math.max(0.35, amp * 4 * lerp(1.0, 1.35, run))) * Math.PI * 2 * 0.9;
    const ph = this.phase;
    const air = !a.grounded && a.mode === 'ground' && !a.swimming ? clamp(this.airT = (this.airT || 0) + dt * 6, 0, 1) : (this.airT = 0);

    const bob = Math.abs(Math.sin(ph)) * lerp(0.03, 0.055, run) * mv;
    const breathe = Math.sin(this.t * 1.7) * 0.004;
    const hipY = lerp(0.935, 0.56, cr) - lerp(0.02, 0.06, mv) + bob * 0.8 + breathe;
    const blade = gun ? lerp(0.12, 0.5, this.aim) * (1 - run) : 0;
    const lean = lerp(lerp(0.03, 0.08, mv), 0.3, run) + cr * 0.36 + air * 0.1;
    const fwd = -this.dir.z;
    const hipTurn = Math.atan2(-this.dir.x, Math.abs(this.dir.z) + 0.25) * 0.5 * mv * (fwd < -0.2 ? -1 : 1);
    p.v.hips.set(Math.sin(ph) * 0.018 * mv, hipY, lerp(0, 0.1, cr) + run * 0.03);
    euler(p.q.hips, -lean * 0.35, hipTurn - blade * 0.5 + Math.sin(ph) * 0.09 * mv, -Math.sin(ph) * 0.03 * mv);
    euler(p.q.chest, -lean + pitch * lerp(0.25, 0.5, this.aim) + this.flinch * 0.25, -blade - Math.sin(ph) * lerp(0.05, 0.16, run) * mv * (1 - this.aim), Math.sin(ph) * 0.02 * mv);
    euler(p.q.head, pitch * 0.75 + this.flinch * 0.2, 0, gun ? -0.1 * this.aim * a.ads : 0);

    for (const [s, f, k, off] of [[1, 'footR', 'kneeR', 0], [-1, 'footL', 'kneeL', Math.PI]]) {
      let u = ((ph + off) / (Math.PI * 2)) % 1;
      if (u < 0) u += 1;
      // u < 0.5: Standphase (Fuß wandert nach hinten), sonst Schwungphase
      let along, lift, tip;
      if (u < 0.5) {
        const q = u / 0.5;
        along = lerp(amp, -amp, q);
        lift = 0;
        tip = q < 0.2 ? 0.35 * (1 - q / 0.2) : -0.75 * smoothstep(0.6, 1, q);
        if (q > 0.6) lift = 0.05 * smoothstep(0.6, 1, q);
      } else {
        const q = (u - 0.5) / 0.5;
        along = lerp(-amp, amp, smoothstep(0, 1, q));
        lift = Math.sin(q * Math.PI) * lerp(0.1, 0.27, run) + 0.05 * (1 - q);
        tip = lerp(-0.85, 0.35, smoothstep(0.1, 0.9, q));
      }
      const stand = 1 - mv;
      const rest = gun ? (s > 0 ? 0.13 : -0.16) : 0;
      const sx = s * lerp(lerp(0.12, 0.09, mv), 0.16, cr) + this.dir.x * along;
      const sz = this.dir.z * along + rest * stand * lerp(1, 1.7, cr) + (cr * (s > 0 ? 0.12 : -0.14)) * stand;
      const g = foot ? foot(sx, sz) : 0;
      p.v[f].set(sx, 0.09 + lift * mv + g + (cr && s > 0 ? 0.03 * cr * stand : 0), sz);
      if (air) p.v[f].lerp(t2.set(s * 0.11, hipY - (s > 0 ? 0.52 : 0.68), s > 0 ? -0.18 : 0.2), air);
      const kneel = s > 0 ? cr * stand * 0.5 : 0;
      euler(p.q[f], tip * mv * (fwd < -0.2 ? -0.4 : 1) * lerp(0.6, 1, run) - air * 0.4 - kneel, hipTurn * 0.8 + (s > 0 ? -0.22 : 0.05) * stand, 0);
      p.v[k].set(s * lerp(0.14, 0.34, cr) + this.dir.x * 0.2, 0.1, -1);
    }
    const eye = this._eye(p);
    if (gun) this._hold(p, a, pitch, gun, eye);
    else this._freeArms(p, a, lerp(0.35, 1, run) * mv, eye.y - 0.2, pitch);
    this._useArms(p, a, eye);
    if (a.reviving) {
      // Aufhelfen: beide Hände arbeiten vor den Knien
      const w = Math.sin(this.t * 5) * 0.05;
      p.v.handR.set(0.13, 0.42 + w, -0.42);
      p.v.handL.set(-0.13, 0.42 - w, -0.4);
      p.v.elbowR.set(1, 0.1, 0.4);
      p.v.elbowL.set(-1, 0.1, 0.4);
      euler(p.q.handR, 1.0, 0, 0);
      euler(p.q.handL, 1.0, 0, 0);
    }
  }

  /** Augenposition aus Hüfte und Rumpfneigung. */
  _eye(p) {
    t0.set(0, 0.57, 0).applyQuaternion(q1.copy(p.q.hips).slerp(p.q.chest, 0.75)).add(p.v.hips);
    return t0.add(t1.set(0, 0.11, -0.07)).clone();
  }

  _prone(p, a, pitch, gun, foot, dt) {
    this.phase += dt * this.speed * 4;
    const mv = clamp(this.speed, 0, 1), w = Math.sin(this.phase) * 0.12 * mv;
    p.v.hips.set(w * 0.2, 0.135, 0.28);
    euler(p.q.hips, -1.5, w * 0.8, 0);
    euler(p.q.chest, -1.24 + pitch * 0.2, -w, 0);
    euler(p.q.head, pitch * 0.7, 0, 0);
    for (const [s, f, k] of [[1, 'footR', 'kneeR'], [-1, 'footL', 'kneeL']]) {
      const c = Math.max(0, s * Math.sin(this.phase)) * mv;
      p.v[f].set(s * (0.17 + c * 0.14), 0.07, 1.08 - c * 0.32);
      euler(p.q[f], -1.45, -s * 0.5, 0);
      p.v[k].set(s * 1, 0.05, -0.2);
    }
    const eye = V(0, 0.36, -0.36);
    if (gun) {
      euler(p.q.gun, pitch + this.kick * 0.05, 0, 0);
      p.v.gun.set(0.05, -gun.sight - 0.03, -0.24 + this.kick * 0.04).applyQuaternion(p.q.gun).add(eye);
      p.v.gun.y = Math.max(p.v.gun.y, 0.12);
      t3.set(gun.left[0] - 0.02, gun.left[1] - 0.05, gun.left[2] + 0.08).applyQuaternion(p.q.gun).add(p.v.gun);
      p.v.handL.copy(t3);
      if (a.reloadT > 0) p.v.handL.lerp(t2.set(-0.22, 0.1, -0.3), Math.sin((1 - a.reloadT / a.reloadTotal) * Math.PI));
      p.v.handR.set(0.012, -0.045, 0.085).applyQuaternion(p.q.gun).add(p.v.gun);
      p.q.handR.copy(p.q.gun).multiply(GRIP_R);
      p.q.handL.copy(p.q.gun).multiply(GRIP_L);
    } else {
      p.v.handR.set(0.2, 0.05, -0.5 + w);
      p.v.handL.set(-0.2, 0.05, -0.5 - w);
      euler(p.q.handR, 1.5, 0, 0);
      euler(p.q.handL, 1.5, 0, 0);
    }
    p.v.elbowR.set(1, -0.5, 0.1);
    p.v.elbowL.set(-1, -0.5, 0.1);
  }

  /** Am Boden: auf dem Rücken, auf die Ellbogen gestützt, mit den Fersen schiebend. */
  _downed(p, a, pitch, gun, foot, dt) {
    const back = this.dir.z > 0 ? -1 : 1;
    this.phase += dt * this.speed * 5 * back;
    const mv = clamp(this.speed / 0.7, 0, 1), sw = Math.sin(this.phase);
    const breath = Math.sin(this.t * 2.6) * 0.008;
    p.v.hips.set(sw * 0.03 * mv, 0.125 + Math.abs(sw) * 0.025 * mv, 0.02);
    euler(p.q.hips, 1.22, sw * 0.1 * mv, 0);
    euler(p.q.chest, 0.92 + breath * 2, -sw * 0.14 * mv, sw * 0.05 * mv);
    euler(p.q.head, 0.2 + clamp(pitch, -0.6, 0.6) * 0.4, -sw * 0.08 * mv, 0);
    for (const [s, f, k, h, e] of [[1, 'footR', 'kneeR', 'handR', 'elbowR'], [-1, 'footL', 'kneeL', 'handL', 'elbowL']]) {
      const c = (0.5 + 0.5 * s * sw) * mv;
      const rest = s > 0 ? 0.3 : 0.06;                       // ein Bein angewinkelt, eines lang
      const bend = lerp(rest, c * 0.42, mv);
      const lift = Math.max(0, s * Math.cos(this.phase)) * 0.05 * mv;
      p.v[f].set(s * 0.15, 0.09 + lift, -0.78 + bend);
      euler(p.q[f], lerp(0.95, 0.2, bend / 0.42), -s * 0.15, 0);
      p.v[k].set(s * 0.25, 1, -0.1);
      // Unterarme liegen neben dem Körper und ziehen im Wechsel mit
      p.v[h].set(s * 0.36, 0.06 + lift, 0.3 - s * sw * 0.11 * mv);
      euler(p.q[h], 1.45, s * -0.25, 0);
      p.v[e].set(s * 0.5, -0.5, 1);
    }
  }

  _fall(p, a, pitch) {
    const dive = clamp((-pitch - 0.35) / 0.9, 0, 1);
    const w = Math.sin(this.t * 9) * 0.02, w2 = Math.cos(this.t * 7.3) * 0.03;
    const tilt = lerp(-1.38, -2.1, dive);
    p.v.hips.set(0, 0.95 + w, 0.1);
    euler(p.q.hips, tilt, 0, w2);
    euler(p.q.chest, tilt + 0.3 * (1 - dive), 0, w2);
    euler(p.q.head, lerp(-0.45, -1.5, dive), 0, 0);
    const R = (x, y, z, out) => out.set(x, y, z).applyQuaternion(euler(q1, tilt + Math.PI / 2, 0, 0)).add(t3.set(0, 0.95, 0.1));
    R(lerp(0.52, 0.24, dive), lerp(0.2, 0.02, dive) + w, lerp(-0.58, 0.12, dive), p.v.handR);
    R(-lerp(0.52, 0.24, dive), lerp(0.2, 0.02, dive) - w, lerp(-0.58, 0.12, dive), p.v.handL);
    euler(p.q.handR, tilt + 1.2, -0.6, 0.9);
    euler(p.q.handL, tilt + 1.2, 0.6, -0.9);
    R(lerp(0.27, 0.1, dive), lerp(0.24, 0.02, dive) + w2, 0.74, p.v.footR);
    R(-lerp(0.27, 0.1, dive), lerp(0.24, 0.02, dive) - w2, 0.74, p.v.footL);
    euler(p.q.footR, tilt - 0.7, 0, 0);
    euler(p.q.footL, tilt - 0.7, 0, 0);
    p.v.kneeR.set(0.35, -1, -0.1);
    p.v.kneeL.set(-0.35, -1, -0.1);
    p.v.elbowR.set(0.7, 0.1, 0.9);
    p.v.elbowL.set(-0.7, 0.1, 0.9);
  }

  _chute(p) {
    const w = Math.sin(this.t * 1.4) * 0.05, l = clamp(this.speed / 14, 0, 1);
    p.v.hips.set(w * 0.4, 0.92, 0.05 + l * 0.06);
    euler(p.q.hips, -0.12 - l * 0.12, 0, w);
    euler(p.q.chest, -0.04, 0, w * 0.6);
    euler(p.q.head, -0.32, 0, 0);
    p.v.handR.set(0.27, 1.86 + w * 0.4, -0.06);
    p.v.handL.set(-0.27, 1.86 - w * 0.4, -0.06);
    euler(p.q.handR, Math.PI, 0, 0.15);
    euler(p.q.handL, Math.PI, 0, -0.15);
    p.v.footR.set(0.12 + w * 0.6, 0.17, 0.14 + l * 0.18);
    p.v.footL.set(-0.12 + w * 0.6, 0.12, 0.05 + l * 0.18);
    euler(p.q.footR, -0.6, 0, 0);
    euler(p.q.footL, -0.5, 0, 0);
    p.v.kneeR.set(0.2, 0, -1);
    p.v.kneeL.set(-0.2, 0, -1);
    p.v.elbowR.set(1, -0.2, 0.2);
    p.v.elbowL.set(-1, -0.2, 0.2);
  }

  _seat(p, a, pitch, gun) {
    const drive = a.seat === 0;
    const v = a.vehicle;
    p.v.hips.set(0, 0.2, 0.08);
    euler(p.q.hips, 0.18, 0, 0);
    euler(p.q.chest, 0.08, 0, -(v?.roll || 0) * 0.3);
    euler(p.q.head, clamp(pitch, -0.6, 0.6) * 0.6, 0, 0);
    for (const [s, f, k] of [[1, 'footR', 'kneeR'], [-1, 'footL', 'kneeL']]) {
      p.v[f].set(s * 0.12, -0.02, -0.56);
      euler(p.q[f], 0.35, 0, 0);
      p.v[k].set(s * 0.22, 1, -0.3);
    }
    if (drive) {
      const t = v ? v.steer * 1.6 : 0;
      p.v.handR.set(Math.cos(t) * 0.17, 0.62 + Math.sin(t) * 0.17, -0.36);
      p.v.handL.set(-Math.cos(t) * 0.17, 0.62 - Math.sin(t) * 0.17, -0.36);
      euler(p.q.handR, 1.3, 0.4, 0);
      euler(p.q.handL, 1.3, -0.4, 0);
      p.v.elbowR.set(0.6, -1, 0.2);
      p.v.elbowL.set(-0.6, -1, 0.2);
    } else if (gun) this._hold(p, a, pitch, gun, V(0, 1.02, -0.05));
    else {
      p.v.handR.set(0.14, 0.38, -0.32);
      p.v.handL.set(-0.14, 0.38, -0.32);
      euler(p.q.handR, 1.2, 0, 0);
      euler(p.q.handL, 1.2, 0, 0);
      p.v.elbowR.set(0.8, -0.5, 0.6);
      p.v.elbowL.set(-0.8, -0.5, 0.6);
    }
  }

  _swim(p, a, pitch) {
    const mv = clamp(this.speed / 2, 0, 1), t = this.t * lerp(2, 5, mv);
    const tilt = lerp(-0.25, -1.05, mv);
    p.v.hips.set(0, lerp(0.92, 1.05, mv) + Math.sin(t) * 0.03, lerp(0.05, 0.35, mv));
    euler(p.q.hips, tilt, 0, Math.sin(t) * 0.12 * mv);
    euler(p.q.chest, tilt * 0.9, Math.sin(t) * 0.25 * mv, 0);
    euler(p.q.head, pitch * 0.5, 0, 0);
    for (const [s, h, f, e, k, o] of [[1, 'handR', 'footR', 'elbowR', 'kneeR', 0], [-1, 'handL', 'footL', 'elbowL', 'kneeL', Math.PI]]) {
      const w = t + o;
      p.v[h].set(s * lerp(0.4, 0.24, mv) + Math.cos(w) * 0.08, 1.32 + Math.sin(w) * 0.16 * mv, lerp(-0.22, -0.32, mv) - Math.cos(w) * 0.36 * mv);
      euler(p.q[h], 1.2, 0, s * 0.4);
      p.v[e].set(s, 0.2, 0.4);
      p.v[f].set(s * 0.12, lerp(0.16, 0.62, mv) + Math.sin(w * 1.3) * 0.12, lerp(0.1, 0.95, mv) + Math.cos(w * 1.3) * 0.12 * (1 - mv));
      euler(p.q[f], tilt - 0.6, 0, 0);
      p.v[k].set(s * 0.2, -0.3, -1);
    }
  }

  _emote(p, a, pitch, gun, foot, dt) {
    this.speed = 0;
    this._move(p, a, 0, null, foot, dt);
    const t = this.stateT;
    const id = a.emote.id ?? a.emote;
    const hand = (k, x, y, z, qx, qy, qz) => {
      p.v[k].set(x, y, z);
      euler(p.q[k], qx, qy, qz);
    };
    if (id === 'wave') {
      hand('handR', 0.38 + Math.sin(t * 9) * 0.12, 1.78, -0.12, Math.PI, 0, -Math.sin(t * 9) * 0.5);
      p.v.elbowR.set(1, -0.6, 0.2);
      euler(p.q.head, 0.05, 0, -0.08);
    } else if (id === 'salute') {
      const k = smoothstep(0, 0.25, t) * (1 - smoothstep(2.0, 2.4, t));
      p.v.handR.lerp(t2.set(0.13, 1.7, -0.12), k);
      euler(q0, 2.3, 0.2, -0.9);
      p.q.handR.slerp(q0, k);
      p.v.elbowR.set(1, -0.25, -0.1);
      p.v.footR.set(0.07, 0.09, 0);
      p.v.footL.set(-0.07, 0.09, 0);
    } else if (id === 'cheer') {
      const j = Math.abs(Math.sin(t * 6));
      hand('handR', 0.3, 1.92 + j * 0.12, -0.1, Math.PI, 0, 0.2);
      hand('handL', -0.3, 1.92 + j * 0.12, -0.1, Math.PI, 0, -0.2);
      p.v.hips.y += j * 0.12 - 0.04;
      p.v.footR.y += Math.max(0, j - 0.45) * 0.25;
      p.v.footL.y += Math.max(0, j - 0.45) * 0.25;
      p.v.elbowR.set(1, 0, 0.2);
      p.v.elbowL.set(-1, 0, 0.2);
    } else {
      // Tanz: Hüftschwung, wechselnde Arme, Seitschritte
      const b = t * 7.4, sw = Math.sin(b), hv = Math.abs(Math.cos(b));
      p.v.hips.set(sw * 0.1, 0.86 - hv * 0.05, 0);
      euler(p.q.hips, 0, sw * 0.35, sw * 0.14);
      euler(p.q.chest, 0.05, -sw * 0.45, -sw * 0.12);
      euler(p.q.head, Math.cos(b * 2) * 0.12, sw * 0.2, 0);
      hand('handR', 0.32, 1.32 + sw * 0.34, -0.26, 1.6 + sw * 0.6, 0, 0.2);
      hand('handL', -0.32, 1.32 - sw * 0.34, -0.26, 1.6 - sw * 0.6, 0, -0.2);
      p.v.elbowR.set(1, -0.3, 0.3);
      p.v.elbowL.set(-1, -0.3, 0.3);
      p.v.footR.set(0.17, 0.09 + Math.max(0, -sw) * 0.11, 0.03);
      p.v.footL.set(-0.17, 0.09 + Math.max(0, sw) * 0.11, -0.03);
    }
  }

  _dead(p) {
    // Umkippen in Schussrichtung; fall zeigt im Figurenraum vom Schützen weg
    const t = Math.min(1, this.stateT / 0.62);
    const k = t * t * (2.2 - 1.2 * t) + Math.sin(clamp((this.stateT - 0.62) / 0.25, 0, 1) * Math.PI) * -0.03;
    const back = this.fall.z >= 0 ? 1 : -1;
    const side = this.fall.x * 0.35;
    const knee = Math.sin(Math.min(1, t * 1.15) * Math.PI) * 0.18;
    const tilt = back * (Math.PI / 2) * k;
    p.v.hips.set(side * k * 0.7, lerp(0.93, 0.13, k) - knee * 0.3, back * lerp(0, 0.3, k));
    euler(p.q.hips, tilt * 0.97, side * k, side * k * 0.4);
    euler(p.q.chest, tilt * 1.0 - back * 0.04, side * 1.3 * k, 0);
    euler(p.q.head, tilt * 0.94, side * 2 * k + 0.35 * k, 0.2 * k);
    p.v.handR.set(0.25 + 0.36 * k, lerp(0.95, 0.07, k), back * lerp(0, 0.62, k));
    p.v.handL.set(-0.25 - 0.2 * k, lerp(0.95, 0.07, k), back * lerp(0, 0.36, k));
    euler(p.q.handR, tilt, 0, 0.7 * k);
    euler(p.q.handL, tilt, 0, -0.5 * k);
    p.v.footR.set(0.12 + 0.12 * k, 0.09, back * lerp(0, -0.42, k));
    p.v.footL.set(-0.12 - 0.05 * k, 0.09, back * lerp(0, -0.3, k));
    euler(p.q.footR, back * 0.7 * k, -0.7 * k, 0);
    euler(p.q.footL, back * 0.5 * k, 0.6 * k, 0);
    p.v.kneeR.set(0.35, 0.9, -0.6);
    p.v.kneeL.set(-0.5, 0.8, -0.6);
    p.v.elbowR.set(1, 0.1, 0.2);
    p.v.elbowL.set(-1, 0.1, 0.2);
  }

  _solve() {
    const { v, q } = this.pose, { J } = this;
    this.qS.copy(q.hips).slerp(q.chest, 0.5);
    J.spine.set(0, 0.13, 0).applyQuaternion(q.hips).add(v.hips);
    J.chest.set(0, 0.2, 0).applyQuaternion(this.qS).add(J.spine);
    J.neck.set(0, 0.24, 0).applyQuaternion(q.chest).add(J.chest);
    for (const [s, k] of [[1, 'R'], [-1, 'L']]) {
      J[`sh${k}`].set(s * 0.19, 0.14, 0).applyQuaternion(q.chest).add(J.chest);
      J[`hp${k}`].set(s * 0.1, -0.03, 0).applyQuaternion(q.hips).add(v.hips);
      J[`wr${k}`].copy(v[`hand${k}`]);
      J[`an${k}`].copy(v[`foot${k}`]);
      solve(J[`sh${k}`], J[`wr${k}`], LEN.uarm, LEN.larm, v[`elbow${k}`], J[`el${k}`]);
      solve(J[`hp${k}`], J[`an${k}`], LEN.thigh, LEN.shin, v[`knee${k}`], J[`kn${k}`]);
    }
  }

  /** Überträgt die gelöste Pose auf die Knochen. */
  apply(bones) {
    const { J } = this, { v, q } = this.pose;
    const set = (i, p, r) => { bones[i].position.copy(p); bones[i].quaternion.copy(r); };
    set(B.HIPS, v.hips, q.hips);
    set(B.SPINE, J.spine, this.qS);
    set(B.CHEST, J.chest, q.chest);
    set(B.HEAD, J.neck, q.head);
    for (const [k, u] of [['R', B.UARM_R], ['L', B.UARM_L]]) {
      const el = v[`elbow${k}`];
      set(u, J[`sh${k}`], orient(J[`sh${k}`], J[`el${k}`], el, q0));
      set(u + 1, J[`el${k}`], orient(J[`el${k}`], J[`wr${k}`], el, q0));
      set(u + 2, J[`wr${k}`], q[`hand${k}`]);
    }
    for (const [k, u] of [['R', B.THIGH_R], ['L', B.THIGH_L]]) {
      t3.copy(v[`knee${k}`]).negate();
      set(u, J[`hp${k}`], orient(J[`hp${k}`], J[`kn${k}`], t3, q0));
      set(u + 1, J[`kn${k}`], orient(J[`kn${k}`], J[`an${k}`], t3, q0));
      set(u + 2, J[`an${k}`], q[`foot${k}`]);
    }
  }
}
