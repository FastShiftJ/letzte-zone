// Figuren aller Akteure: geskinnte Körper mit zwei Detailstufen, Ausrüstung, Waffe in der Hand, Fallschirm.
import * as THREE from 'three';
import { clamp, lerp, lerpAngle } from '../core/math.js';
import { BIND, BONE, buildBody } from './characterModel.js';
import { helmetParts, packParts, vestParts } from './itemModels.js';
import { MeshBuilder } from './meshBuilder.js';
import { Animator } from './pose.js';
import { weaponModels } from './weaponModels.js';
import { LAYER as L } from '../config.js';
import { SLOT } from '../sim/inventory.js';

const INVERSES = BIND.map(([x, y, z]) => new THREE.Matrix4().makeTranslation(-x, -y, -z));
const GEAR_COLORS = { vest: [0x6d7560, 0x4b5a4a, 0x3c4149], helmet: [0x7a8069, 0x55604d, 0x3a3f46], pack: [0x7a6a4c, 0x4e6172, 0x4b4f45] };

/** Gleitschirm: gewölbte Kappe aus Zellen, Fangleinen als dünne Rohre. */
function chuteGeometry() {
  const b = new MeshBuilder();
  const span = 6.4, chord = 2.5, cells = 11;
  const point = (u, v, thick) => {
    const a = (u - 0.5) * 1.9;
    const r = span / 1.9;
    const prof = Math.sin(Math.min(1, v * 1.6 + 0.12) * Math.PI * 0.62) * 0.36 * (1 - v * 0.75);
    return new THREE.Vector3(Math.sin(a) * (r + prof * thick), Math.cos(a) * (r + prof * thick) - r + 5.6, (v - 0.42) * chord);
  };
  for (let i = 0; i < cells; i++) {
    b.style({ color: i % 2 ? 0xffffff : 0xb9b9b9, layer: L.FABRIC, paint: i % 4 === 1 ? 0 : 1, tile: 0.8 });
    const u0 = i / cells, u1 = (i + 1) / cells;
    for (let j = 0; j < 7; j++) {
      const v0 = j / 7, v1 = (j + 1) / 7;
      b.quad(point(u0, v1, 1), point(u1, v1, 1), point(u1, v0, 1), point(u0, v0, 1));
      b.quad(point(u0, v0, 0), point(u1, v0, 0), point(u1, v1, 0), point(u0, v1, 0));
    }
    b.quad(point(u0, 1, 0), point(u1, 1, 0), point(u1, 1, 1), point(u0, 1, 1));
    b.style({ color: 0x1b1c1e, layer: L.FABRIC });
    b.quad(point(u1, 0, 0), point(u0, 0, 0), point(u0, 0, 1), point(u1, 0, 1));
  }
  b.style({ color: 0x2a2a2a, layer: L.FABRIC });
  for (let i = 0; i <= cells; i += 1) {
    const s = i < cells / 2 ? -1 : 1;
    for (const v of [0.12, 0.7]) {
      const p = point(i / cells, v, 0);
      b.tube([s * 0.25, 1.95, 0], [p.x, p.y, p.z], 0.004, 0.004, 3);
    }
  }
  return b.build();
}

class ActorView {
  constructor(owner, actor, variant) {
    this.actor = actor;
    this.anim = new Animator();
    this.group = new THREE.Group();
    this.group.visible = false;
    this.bones = BIND.map(() => new THREE.Bone());
    const skeleton = new THREE.Skeleton(this.bones, INVERSES);
    this.material = owner.paint(actor.color);
    this.lods = [owner.bodies[variant], owner.lowBodies[variant]].map((g) => {
      const m = new THREE.SkinnedMesh(g, this.material);
      m.frustumCulled = false;
      m.castShadow = m.receiveShadow = true;
      return m;
    });
    this.lods[0].add(...this.bones);
    for (const m of this.lods) {
      m.bind(skeleton, new THREE.Matrix4());
      this.group.add(m);
    }
    this.gear = {};
    for (const [k, bone, p] of [['helmet', BONE.HEAD, [0, 0.172, 0.002]], ['vest', BONE.CHEST, [0, -0.235, 0]], ['backpack', BONE.CHEST, [0, -0.2, 0.165]]]) {
      const m = new THREE.Mesh(owner.empty, owner.materials.surface);
      m.castShadow = m.receiveShadow = true;
      m.position.set(...p);
      m.visible = false;
      this.bones[bone].add(m);
      this.gear[k] = { mesh: m, kind: null };
    }
    this.gun = new THREE.Mesh(owner.empty, owner.materials.surface);
    this.gun.castShadow = true;
    this.gun.visible = false;
    this.group.add(this.gun);
    this.flash = 0;
    this.scale = 1;
    owner.scene.add(this.group);
  }
}

export class Characters {
  constructor(scene, world, materials, setPaint) {
    this.scene = scene;
    this.world = world;
    this.materials = materials;
    this.paints = new Map();
    this.setPaint = setPaint;
    this.bodies = [0, 1, 2, 3].map((v) => buildBody(v));
    this.lowBodies = [0, 1, 2, 3].map((v) => buildBody(v, true));
    this.empty = new THREE.BufferGeometry();
    this.empty.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    this.guns = weaponModels();
    const part = (fn, color, level) => { const b = new MeshBuilder(); fn(b, color, level); return b.build(); };
    this.gearGeo = {};
    for (let l = 1; l <= 3; l++) {
      this.gearGeo[`vest${l}`] = part((b, c, n) => { b.scale(1.13, 1, 1.12); vestParts(b, c, n); }, GEAR_COLORS.vest[l - 1], l);
      this.gearGeo[`helmet${l}`] = part((b, c, n) => { b.scale(0.86); helmetParts(b, c, n); }, GEAR_COLORS.helmet[l - 1], l);
      this.gearGeo[`pack${l}`] = part(packParts, GEAR_COLORS.pack[l - 1], l);
    }
    this.chuteGeo = chuteGeometry();
    // Nur Schattenwurf: der eigene Körper in der Ich-Perspektive
    this.ghost = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    this.views = new Map();
    this.chutes = new Map();
    this.frame = 0;
  }

  paint(color) {
    if (!this.paints.has(color)) this.paints.set(color, this.materials.createSurface({ paint: color }));
    return this.paints.get(color);
  }

  reset(match) {
    for (const v of this.views.values()) {
      this.scene.remove(v.group);
      v.lods[0].skeleton.dispose();
    }
    for (const c of this.chutes.values()) this.scene.remove(c);
    this.views.clear();
    this.chutes.clear();
    this.match = match;
    match.actors.forEach((a, i) => this.views.set(a.id, new ActorView(this, a, a.isBot ? i % 4 : 0)));
  }

  /** Weltposition der Mündung für Effekte (dritte Person). */
  muzzle(actor, out) {
    const v = this.views.get(actor.id);
    const g = v?.gunModel;
    if (!g || !v.group.visible) return false;
    out.set(...g.muzzle).applyQuaternion(v.anim.pose.q.gun).add(v.anim.pose.v.gun);
    v.group.localToWorld(out);
    return true;
  }

  onEvent(type, e) {
    const v = this.views.get((e.actor || e.target)?.id);
    if (!v) return;
    if (type === 'shot') v.anim.kick = Math.min(1.6, v.anim.kick + 1);
    else if (type === 'punch') {
      v.anim.punch = 1;
      v.anim.punchSide = -v.anim.punchSide;
    } else if (type === 'hit') v.anim.flinch = Math.min(1.2, v.anim.flinch + 0.5);
    else if (type === 'kill') {
      const { dx = 0, dz = 0 } = e.info;
      const s = Math.sin(v.actor.yaw), c = Math.cos(v.actor.yaw);
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      v.anim.fall.set(lx, 0, Math.abs(lz) < 0.05 ? 1 : lz);
    }
  }

  update(dt, alpha, camera, q, frustum, ownId, firstPerson) {
    this.frame++;
    const sphere = new THREE.Sphere(new THREE.Vector3(), 1.6);
    const p = camera.position;
    for (const v of this.views.values()) {
      const a = v.actor;
      const g = v.group;
      const x = lerp(a.px, a.x, alpha), y = lerp(a.py, a.y, alpha), z = lerp(a.pz, a.z, alpha);
      const d = Math.hypot(x - p.x, y - p.y, z - p.z);
      const own = a.id === ownId;
      const gone = !a.alive && this.match.time - a.deathT > 14;
      sphere.center.set(x, y + 0.9, z);
      const seen = a.mode !== 'bus' && !gone && d < q.actorFar && (d < 22 || own || frustum.intersectsSphere(sphere));
      g.visible = seen;
      this._chute(v, seen, x, y, z);
      if (!seen) continue;

      const veh = a.vehicle;
      const yaw = lerpAngle(a.pyaw, a.yaw, alpha);
      const facing = veh && (a.seat === 0 || a.sinceShot > 2) ? lerpAngle(veh.pyaw, veh.yaw, alpha) : yaw;
      g.position.set(x, y, z);
      g.rotation.set(veh ? lerp(veh.ppitch, veh.pitch, alpha) : 0, facing, veh ? lerp(veh.proll, veh.roll, alpha) : 0, 'YXZ');
      if (!a.alive) {
        // Langsam im Boden verschwinden
        const t = this.match.time - a.deathT;
        g.position.y -= clamp((t - 11.5) / 2.5, 0, 1) * 0.5;
      }

      // Ferne Figuren seltener animieren
      v.acc = (v.acc || 0) + dt;
      const every = d < 45 ? 1 : d < 130 ? 2 : 4;
      const gunItem = a.alive ? a.inv.activeGun() : null;
      const active = a.inv.active;
      const thrown = a.alive && !a.downed && active === SLOT.THROW ? a.inv.throwKind : null;
      const model = gunItem ? this.guns[gunItem.kind] : null;
      const hold = a.mode === 'fall' || a.mode === 'chute' || a.swimming || a.emote || a.downed || a.reviving || (veh && a.seat === 0) ? null : model;
      if ((this.frame + a.id) % every === 0 || !v.anim.state) {
        const natural = d < 32 && a.mode === 'ground' && ['gras', 'erde', 'sand'].includes(a.surface);
        const s = Math.sin(facing), c = Math.cos(facing);
        const foot = natural ? (fx, fz) => clamp(this.world.field.height(x + fx * c + fz * s, z - fx * s + fz * c) - y, -0.22, 0.25) : null;
        v.anim.update(v.acc, a, facing, a.pitch, hold, foot);
        v.anim.apply(v.bones);
        v.acc = 0;
      }

      const low = d > q.lod0 * 1.1 ? 1 : 0;
      const ghost = own && firstPerson;
      v.lods.forEach((m, i) => {
        m.visible = i === low || i === 0;                   // Stufe 0 trägt die Knochen
        m.material = ghost || (i === 0 && low === 1) ? this.ghost : v.material;
        m.castShadow = i === low && d < 160;
      });
      this._gear(v, a, ghost, d);

      // Waffe bzw. Wurfgegenstand
      v.gunModel = hold;
      const geo = hold ? hold.full : thrown ? this.guns[thrown].full : null;
      v.gun.visible = !!geo && d < 190;
      if (geo) {
        if (v.gun.geometry !== geo) v.gun.geometry = geo;
        v.gun.material = ghost ? this.ghost : this.materials.surface;
        if (hold) {
          v.gun.position.copy(v.anim.pose.v.gun);
          v.gun.quaternion.copy(v.anim.pose.q.gun);
        } else {
          v.gun.position.set(-0.03, -0.07, 0).applyQuaternion(v.anim.pose.q.handR).add(v.anim.J.wrR);
          v.gun.quaternion.copy(v.anim.pose.q.handR);
        }
      }
    }
  }

  _gear(v, a, ghost, d) {
    for (const [k, g] of Object.entries(v.gear)) {
      const it = a.inv[k];
      if (it && g.kind !== it.kind) {
        g.kind = it.kind;
        g.mesh.geometry = this.gearGeo[it.kind];
      }
      g.mesh.visible = !!g.kind && (!!it || !a.alive) && d < 160;
      g.mesh.material = ghost ? this.ghost : this.materials.surface;
    }
  }

  _chute(v, seen, x, y, z) {
    const a = v.actor;
    let c = this.chutes.get(a.id);
    const open = a.mode === 'chute' && seen;
    if (!open) {
      if (c) c.visible = false;
      v.chuteT = 0;
      return;
    }
    if (!c) {
      c = new THREE.Mesh(this.chuteGeo, this.paintDouble(a.color));
      c.castShadow = true;
      this.scene.add(c);
      this.chutes.set(a.id, c);
    }
    v.chuteT = Math.min(1, (v.chuteT || 0) + 0.035);
    const t = v.chuteT;
    c.visible = true;
    c.position.set(x, y, z);
    c.rotation.set(-0.1, v.group.rotation.y, Math.sin(v.anim.t * 1.4) * 0.05, 'YXZ');
    const k = 1 - (1 - t) ** 3;
    c.scale.set(0.15 + 0.85 * k, 0.6 + 0.4 * k, 0.4 + 0.6 * k);
  }

  paintDouble(color) {
    const key = `${color}#2`;
    if (!this.paints.has(key)) this.paints.set(key, this.materials.createSurface({ paint: color, side: THREE.DoubleSide }));
    return this.paints.get(key);
  }
}
