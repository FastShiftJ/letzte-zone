// Waffenmodell der Ich-Perspektive: eigene Szene mit eigenem Sichtfeld, gezeichnet über der Welt.
// Bewegungen entstehen aus gedämpften Federn (Rückstoß, Trägheit, Landung) und kurzen Zeitleisten.
import * as THREE from 'three';
import { clamp, damp, lerp, smoothstep } from '../core/math.js';
import { WEAPONS } from '../config.js';
import { SLOT } from '../sim/inventory.js';
import { buildForearm, buildHand } from './characterModel.js';
import { itemGeometries } from './itemModels.js';
import { MeshBuilder } from './meshBuilder.js';
import { dotMaterial, weaponModels } from './weaponModels.js';
import { LAYER as L } from '../config.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const E = new THREE.Euler(0, 0, 0, 'YXZ');
const GRIP_R = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2 - 0.22, 0, 0));
const GRIP_L = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(0, 1, 0), V(-0.55, 0, 0.835), V(0.835, 0, 0.55)));
const PISTOL_L = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(0.94, 0.34, 0), V(-0.1, 0.28, 0.955).normalize(), V(0.325, -0.9, 0.29).normalize()));
const t0 = V(), t1 = V(), t2 = V();
const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion();
const m4 = new THREE.Matrix4();

/** Kritisch gedämpfte bis leicht schwingende Feder. */
class Spring {
  constructor(k, d) {
    this.k = k;
    this.d = d;
    this.x = 0;
    this.v = 0;
  }

  step(dt) {
    const n = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (-this.k * this.x - this.d * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

export class ViewModel {
  constructor(materials) {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.01, 10);
    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.fill = new THREE.PointLight(0xffb060, 0, 3, 1.6);
    this.scene.add(this.sun, this.sun.target, this.fill);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.materials = materials;
    this.models = weaponModels();
    this.items = itemGeometries();

    this.weapon = new THREE.Group();
    this.root.add(this.weapon);
    const mesh = () => new THREE.Mesh(new THREE.BufferGeometry(), materials.surface);
    this.parts = { body: mesh(), bolt: mesh(), mag: mesh() };
    this.weapon.add(this.parts.body, this.parts.bolt, this.parts.mag);
    this.dot = new THREE.Mesh(new THREE.PlaneGeometry(0.036, 0.036), dotMaterial());
    this.dot.renderOrder = 5;
    this.weapon.add(this.dot);
    this.item = mesh();
    this.root.add(this.item);

    // Arme: Ärmel und Hände als starre Teile, per IK verbunden
    this.sleeve = materials.createSurface({ paint: 0x59643d });
    const hand = (s) => { const b = new MeshBuilder(); buildHand(b, s, 0x2f3133); return b.build(); };
    const fore = new MeshBuilder();
    buildForearm(fore, 18);
    const upper = new MeshBuilder();
    upper.style({ color: 0xffffff, layer: L.FABRIC, paint: 1, tile: 0.3 }).lathe('y', 0, 0, 0, [[-0.31, 0.052], [-0.15, 0.06], [0, 0.066]], 16);
    const foreG = fore.build(), upG = upper.build();
    this.arms = [1, -1].map((s) => {
      const a = { s, hand: new THREE.Mesh(hand(s), materials.surface), fore: new THREE.Mesh(foreG, this.sleeve), up: new THREE.Mesh(upG, this.sleeve), pos: V(), rot: new THREE.Quaternion() };
      this.root.add(a.hand, a.fore, a.up);
      return a;
    });
    this.root.traverse((o) => { o.frustumCulled = false; });

    this.kickZ = new Spring(260, 24);
    this.kickR = new Spring(210, 19);
    this.kickY = new Spring(180, 17);
    this.dip = new Spring(120, 15);
    this.lagX = 0;
    this.lagY = 0;
    this.kind = null;
    this.draw = 0;
    this.sprint = 0;
    this.phase = 0;
    this.t = 0;
    this.boltT = 9;
    this.throwK = 0;
    this.punch = 0;
    this.side = 1;
    this.light = 1;
    this.shade = 1;
  }

  setColor(hex) {
    this.sleeve.userData.paint.value.set(hex);
  }

  onEvent(type, e) {
    if (type === 'shot') {
      const w = WEAPONS[e.kind];
      const heavy = { pistol: 0.8, smg: 0.45, ar: 0.62, ak: 0.85, shotgun: 1.7, dmr: 1.25, sniper: 1.9 }[e.kind];
      this.kickZ.v += 1.25 * heavy;
      this.kickR.v += 2.2 * heavy;
      this.kickY.v += (Math.random() - 0.5) * 1.6 * heavy;
      this.boltT = 0;
      this.boltDur = w.bolt ? 1.05 : w.pump ? 0.62 : Math.min(0.11, 60 / w.rpm);
    } else if (type === 'land') this.dip.v -= Math.min(1.6, e.speed * 0.1);
    else if (type === 'jump') this.dip.v -= 0.35;
    else if (type === 'punch') { this.punch = 1; this.side = -this.side; } else if (type === 'throw') this.throwK = 1;
    else if (type === 'hit') this.kickY.v += (Math.random() - 0.5) * 1.2;
  }

  /** Mündungsposition in der Welt (für Leuchtspur und Mündungsfeuer). */
  muzzle(out) {
    if (!this.model || !this.weapon.visible) return false;
    out.set(...this.model.muzzle);
    this.weapon.localToWorld(out);
    return true;
  }

  /** Für das Vorwärmen: ein beliebiges Modell in jede Hand, damit alle Programme entstehen. */
  prepare(environment) {
    this.scene.environment = environment;
    this._swap('ar');
    this.item.geometry = Object.values(this.items)[0].geometry;
  }

  _swap(kind) {
    this.kind = kind;
    const m = this.model = kind ? this.models[kind] : null;
    this.weapon.visible = !!m;
    if (!m) return;
    this.parts.body.geometry = m.body;
    this.parts.bolt.geometry = m.bolt;
    this.parts.mag.visible = !!m.mag && !m.shellMag;
    if (m.mag) this.parts.mag.geometry = m.mag;
    this.dot.visible = !!m.dot;
    if (m.dot) this.dot.position.set(...m.dot);
    this.draw = 0;
    this.boltT = 9;
  }

  update(dt, a, camera, look, atmosphere, sunlit, indoor, scene) {
    this.t += dt;
    const inv = a.inv;
    const gun = inv.activeGun();
    const using = a.use;
    const throwing = inv.active === SLOT.THROW;
    const kind = gun ? gun.kind : throwing && (this.throwK <= 0.35) ? inv.throwKind : null;
    if (kind !== this.kind) this._swap(kind);
    const m = this.model;
    const w = WEAPONS[gun ? gun.kind : 'fists'];

    // Kamera und Licht der Waffenszene folgen der Weltkamera
    this.camera.position.copy(camera.position);
    this.camera.quaternion.copy(camera.quaternion);
    const ads = smoothstep(0, 1, a.ads);
    this.camera.fov = lerp(58, w.scope ? 40 : 46, ads);
    this.camera.aspect = camera.aspect;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.root.position.copy(camera.position);
    this.root.quaternion.copy(camera.quaternion);
    this.light = damp(this.light, sunlit ? 1 : 0, 9, dt);
    this.shade = damp(this.shade, indoor ? 0.42 : 1, 5, dt);
    this.sun.position.copy(camera.position).add(atmosphere.lightDir);
    this.sun.target.position.copy(camera.position);
    this.sun.color.copy(atmosphere.sunColor);
    this.sun.intensity = atmosphere.sunPower * this.light;
    this.scene.environment = scene.environment;
    this.scene.environmentIntensity = this.shade;
    this.fill.position.copy(camera.position);
    this.fill.intensity = damp(this.fill.intensity, 0, 30, dt);

    // Trägheit gegenüber der Blickbewegung
    this.lagX = damp(this.lagX + look.x * 0.35, 0, 9, dt);
    this.lagY = damp(this.lagY + look.y * 0.35, 0, 9, dt);
    this.lagX = clamp(this.lagX, -0.13, 0.13);
    this.lagY = clamp(this.lagY, -0.1, 0.1);

    const speed = a.grounded ? a.speedH() : 0;
    this.phase += dt * lerp(5.2, 9.6, clamp(speed / 6.7, 0, 1)) * (speed > 0.3 ? 1 : 0);
    this.sprint = damp(this.sprint, a.sprinting ? 1 : 0, 9, dt);
    const move = clamp(speed / 4.3, 0, 1.3) * (1 - ads * 0.88);
    const calm = 1 - ads * 0.85;
    const bobX = Math.sin(this.phase) * 0.011 * move * (1 + this.sprint), bobY = -Math.abs(Math.cos(this.phase)) * 0.012 * move * (1 + this.sprint);
    const idleX = Math.sin(this.t * 0.9) * 0.0022 * calm, idleY = Math.sin(this.t * 1.7) * 0.003 * calm;

    const kz = this.kickZ.step(dt), kr = this.kickR.step(dt), ky = this.kickY.step(dt), dip = this.dip.step(dt);
    this.draw = Math.min(1, this.draw + dt / Math.max(0.25, (w.switchTime || 0.3) * 0.95));
    this.useK = damp(this.useK || 0, using ? 1 : 0, 11, dt);
    this.throwK = Math.max(0, this.throwK - dt * 1.9);
    this.punch = Math.max(0, this.punch - dt * 3.2);
    this.boltT += dt;

    const [ax, ay, az] = m ? m.hip : [0.16, -0.2, -0.4];
    const down = Math.max(1 - smoothstep(0, 1, this.draw), this.useK);
    const pos = V(lerp(ax, 0, ads), lerp(ay, m ? -m.sight : -0.2, ads), lerp(az, m ? m.adsZ : -0.4, ads));
    pos.x += bobX + idleX - this.lagX * 0.35 * calm;
    pos.y += bobY + idleY + dip * 0.05 + this.lagY * 0.25 * calm - down * 0.32;
    pos.z += kz * lerp(1, 0.55, ads) * 0.9;
    const rx = kr * lerp(0.35, 0.1, ads) + this.lagY * 0.9 * calm - down * 0.75 + bobY * 1.2 + dip * 0.08;
    const ry = -this.lagX * 1.1 * calm + ky * 0.12 * calm + bobX * 1.4;
    const rz = -this.lagX * 1.3 * calm + ky * 0.15 * calm;
    this.weapon.rotation.set(rx, ry, rz, 'YXZ');
    this.weapon.position.copy(pos);

    // Sprinthaltung: Waffe quer vor den Körper
    const sp = this.sprint * (1 - ads);
    if (sp > 0.01 && m) {
      const pistol = m.two;
      q0.setFromEuler(E.set(pistol ? 0.5 : -0.28, pistol ? 0.12 : 0.85, pistol ? 0 : 0.18, 'YXZ'));
      this.weapon.quaternion.multiply(q1.identity().slerp(q0, sp));
      this.weapon.position.add(t0.set(pistol ? 0 : -0.045, pistol ? -0.06 : -0.045, 0.06).multiplyScalar(sp));
    }

    const [R, Lh] = this.arms;
    let showL = true;
    if (m && gun) {
      this._mechanics(a, gun, w, m, R, Lh);
    } else if (m) {
      this._grenade(a, m, R, Lh);
      showL = a.throwT > 0;
    } else this._fists(R, Lh, bobX, bobY + dip * 0.05 - (1 - smoothstep(0, 1, this.draw)) * 0.2);

    this._useItem(a, using, R, Lh);
    this._arm(R, V(0.21, -0.27, 0.12), V(0.75, -0.9, 0.35));
    this._arm(Lh, V(-0.2, -0.28, 0.1), V(-0.6, -1, 0.15));
    for (const o of [Lh.hand, Lh.fore, Lh.up]) o.visible = showL || this.useK > 0.1;
    this.dot.material.uniforms.gain.value = 1 / atmosphere.exposure * 0.5;
  }

  /** Verschluss, Magazin, Nachladen und Handpositionen einer Schusswaffe. */
  _mechanics(a, gun, w, m, R, Lh) {
    const { bolt, mag } = this.parts;
    bolt.position.set(0, 0, 0);
    bolt.rotation.set(0, 0, 0);
    mag.position.set(0, 0, 0);
    mag.rotation.set(0, 0, 0);
    mag.visible = !!m.mag && !m.shellMag;
    const q = this.weapon.quaternion, p = this.weapon.position;
    const tilt = (x, y, z, k) => q.multiply(q1.identity().slerp(q0.setFromEuler(E.set(x, y, z, 'YXZ')), k));

    let leftPos = t0.set(...m.left).clone(), leftRot = m.two ? PISTOL_L : GRIP_L, rightPos = null;
    let leftFree = 0;

    // Verschluss nach dem Schuss; Repetierer und Vorderschaft werden von Hand bewegt
    if (this.boltT < this.boltDur) {
      const t = this.boltT / this.boltDur;
      if (w.bolt) {
        const open = smoothstep(0.26, 0.4, t) * (1 - smoothstep(0.76, 0.9, t));
        const back = smoothstep(0.38, 0.54, t) * (1 - smoothstep(0.6, 0.76, t));
        bolt.rotation.z = open * 0.95;
        bolt.position.set(Math.sin(open * 0.95) * 0.088, (1 - Math.cos(open * 0.95)) * 0.088, back * m.boltTravel);
        const reach = smoothstep(0.1, 0.26, t) * (1 - smoothstep(0.9, 1, t));
        rightPos = { p: V(0.062, 0.062 + open * 0.03, 0.1 + back * m.boltTravel), k: reach };
        tilt(0.05, 0.05, -0.12, reach);
      } else if (w.pump) {
        const back = smoothstep(0.22, 0.42, t) * (1 - smoothstep(0.52, 0.78, t));
        bolt.position.z = back * m.boltTravel;
        tilt(0.06, 0, -0.05, back);
      } else bolt.position.z = Math.sin(Math.min(1, t) * Math.PI) * m.boltTravel;
    }
    if (m.leftOnBolt) leftPos.z += bolt.position.z;

    if (a.reloadT > 0) {
      const r = clamp(1 - a.reloadT / a.reloadTotal, 0, 1);
      if (m.shellMag) {
        const k = Math.sin(r * Math.PI);
        tilt(0.22, 0.14, 0.32, Math.min(1, (this.shellK = damp(this.shellK || 0, 1, 12, 1 / 60))));
        mag.visible = r < 0.62;
        const s = smoothstep(0.05, 0.6, r);
        mag.position.set(lerp(-0.05, 0, s), lerp(-0.2, 0.012, s), lerp(0.08, -0.02, s));
        leftPos = V(mag.position.x - 0.005, mag.position.y - 0.03, mag.position.z - 0.02);
        p.y -= k * 0.006;
      } else {
        const enter = smoothstep(0, 0.14, r) * (1 - smoothstep(0.86, 1, r));
        tilt(0.3, 0.12, m.two ? 0.35 : 0.42, enter);
        p.add(t2.set(-0.03, 0.02, 0.03).multiplyScalar(enter));
        const out = smoothstep(0.17, 0.34, r), back = smoothstep(0.42, 0.64, r);
        const far = out * (1 - back);
        mag.position.set(m.magOut[0] - far * 0.05, m.magOut[1] * far * 1.3, m.magOut[2] * far);
        mag.rotation.x = far * 0.5;
        mag.visible = far < 0.96;
        // Kleiner Schlag, wenn das Magazin einrastet
        const click = Math.max(0, 1 - Math.abs(r - 0.65) / 0.035);
        p.y += click * 0.008;
        const c = m.mag.boundingBox;
        const hold = V(mag.position.x, (c.min.y * 0.6 + c.max.y * 0.4) + mag.position.y - 0.02, (c.min.z + c.max.z) / 2 + mag.position.z + 0.05);
        const grab = smoothstep(0.05, 0.17, r) * (1 - smoothstep(0.68, 0.78, r));
        leftPos.lerp(hold, grab);
        leftFree = grab;
        // Durchladen bei leerer Waffe
        const rack = smoothstep(0.74, 0.8, r) * (1 - smoothstep(0.85, 0.9, r));
        if (gun.mag === 0 && !w.bolt) {
          bolt.position.z = rack * m.boltTravel;
          leftPos.lerp(V(-0.03, m.eject[1], m.eject[2] + bolt.position.z), smoothstep(0.7, 0.76, r) * (1 - smoothstep(0.88, 0.95, r)));
        }
      }
    } else this.shellK = 0;

    this.weapon.updateMatrix();
    const place = (arm, v, rot) => {
      arm.pos.copy(v).applyMatrix4(this.weapon.matrix);
      arm.rot.copy(q).multiply(rot);
    };
    // Handgelenk hinter dem Griffpunkt, damit die Finger den Griff umschließen
    const grip = V(0.012, -0.03, 0.092);
    if (rightPos) grip.lerp(rightPos.p.add(t2.set(0.02, -0.02, 0.06)), rightPos.k);
    place(R, grip, GRIP_R);
    if (m.two) leftPos.add(t2.set(-0.03, -0.03, 0.075));
    else leftPos.add(t2.set(-0.045, -0.047, 0.066));
    place(Lh, leftPos, leftRot);
    if (leftFree > 0) Lh.rot.multiply(q1.identity().slerp(q0.setFromEuler(E.set(0.3, 0, 0.5)), leftFree));
  }

  _grenade(a, m, R, Lh) {
    const c = this.chargeK = damp(this.chargeK || 0, a.throwT > 0 ? 1 : 0, 12, 1 / 60);
    const rel = a.throwT > 0 ? 1 - a.throwT / 0.22 : 0;
    const p = this.weapon.position;
    p.add(t0.set(0.05 * c, 0.1 * c + rel * 0.08, 0.16 * c - rel * 0.42));
    this.weapon.rotation.x += 0.6 * c - rel * 1.4;
    R.pos.copy(p).add(t0.set(0.035, -0.05, 0.075));
    R.rot.copy(this.weapon.quaternion).multiply(q0.setFromEuler(E.set(1.25, 0, 0)));
    Lh.pos.set(-0.13 + 0.05 * c, -0.17 + 0.03 * c, -0.38);
    Lh.rot.setFromEuler(E.set(1.5, -0.5, 0.3));
  }

  _fists(R, Lh, bx, by) {
    const throwing = this.throwK;
    for (const [arm, s] of [[R, 1], [Lh, -1]]) {
      const e = this.punch > 0 && this.side === s ? Math.sin(Math.min(1, (1 - this.punch) * 1.5) * Math.PI) : 0;
      arm.pos.set(s * lerp(0.17, 0.03, e) + bx * s, lerp(-0.2, -0.08, e) + by - this.sprint * 0.1, lerp(-0.34, -0.62, e) + this.sprint * Math.sin(this.phase * 0.5 + (s > 0 ? 0 : 3.14)) * 0.1);
      arm.rot.setFromEuler(E.set(1.45, s * lerp(0.35, 0.1, e), s * lerp(0.5, 1.45, e), 'YXZ'));
    }
    if (throwing > 0) {
      const t = 1 - throwing;
      R.pos.lerp(t0.set(0.06, -0.2 - t * 0.3, -0.6), Math.max(0, 1 - t * 1.6));
    }
  }

  /** Heilgegenstände in der Hand anwenden. */
  _useItem(a, using, R, Lh) {
    const k = this.useK;
    this.item.visible = k > 0.15 && !!(using || this.lastUse);
    if (using) this.lastUse = { kind: using.kind, r: using.t / using.total };
    if (k <= 0.02 || !this.lastUse) return;
    const { kind, r } = this.lastUse;
    const g = this.items[kind].geometry;
    if (this.item.geometry !== g) this.item.geometry = g;
    const drink = kind === 'energy' || kind.startsWith('shield');
    const w = Math.sin(this.t * 8);
    const lift = drink ? smoothstep(0.2, 0.42, r) * (1 - smoothstep(0.82, 0.95, r)) : 0;
    const off = (1 - k) * -0.35;
    const box = g.boundingBox, h = box.max.y, p = this.item.position;
    if (drink) {
      // Der Mund liegt unter dem Bildrand: Die Flasche kippt dorthin, ohne die Sicht zu verdecken
      p.set(lerp(0.12, 0.05, lift), lerp(-0.2, -0.11, lift) - h * 0.5 + off, lerp(-0.46, -0.42, lift));
      this.item.rotation.set(lift * 0.95, 0.3, 0);
      // Griff wie an einer Waffe: Handgelenk hinter der Flasche, Finger um sie herum
      q1.setFromEuler(this.item.rotation);
      R.pos.lerp(t0.set(box.max.x * 0.55, h * 0.42 - 0.03, 0.075 + box.max.z * 0.6).applyQuaternion(q1).add(p), k);
      R.rot.slerp(q0.copy(q1).multiply(GRIP_R), k);
    } else {
      p.set(w * 0.012 - 0.02, -0.2 - h * 0.5 + off, -0.42);
      this.item.rotation.set(0.5, 0.35 + w * 0.12, 0);
      R.pos.lerp(t0.set(p.x + 0.075, p.y + h * 0.4 - 0.01 + w * 0.02, p.z + 0.075), k);
      R.rot.slerp(q0.setFromEuler(E.set(1.35, 0.5, 0)), k);
    }
    Lh.pos.lerp(t0.set(drink ? -0.24 : p.x - 0.12, (drink ? -0.4 : p.y + h * 0.35) + off, -0.36), k);
    Lh.rot.slerp(q0.setFromEuler(E.set(1.3, -0.5, 0)), k);
  }

  _arm(arm, shoulder, pole) {
    const l1 = 0.3, l2 = 0.262;
    const end = arm.pos;
    t0.copy(end).sub(shoulder);
    let d = t0.length();
    t0.normalize();
    // Schulter nachführen, statt die Hand von der Waffe zu lösen
    if (d > (l1 + l2) * 0.985) {
      shoulder.addScaledVector(t0, d - (l1 + l2) * 0.985);
      d = (l1 + l2) * 0.985;
    }
    const c = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
    t1.copy(pole).addScaledVector(t0, -pole.dot(t0)).normalize();
    const el = shoulder.clone().addScaledVector(t0, l1 * c).addScaledVector(t1, l1 * Math.sqrt(1 - c * c));
    const place = (mesh, a, b) => {
      t0.copy(a).sub(b).normalize();
      t1.copy(pole).addScaledVector(t0, -pole.dot(t0)).normalize();
      t2.copy(t0).cross(t1);
      mesh.position.copy(a);
      mesh.quaternion.setFromRotationMatrix(m4.makeBasis(t2, t0, t1));
    };
    place(arm.up, shoulder, el);
    place(arm.fore, el, end);
    arm.hand.position.copy(end);
    arm.hand.quaternion.copy(arm.rot);
  }
}
