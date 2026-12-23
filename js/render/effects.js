// Effekte zu Spielereignissen: Mündungsfeuer, Leuchtspuren, Einschläge, Hülsen, Explosionen, Glasbruch,
// Rauchwolken, Staub sowie ein kleiner Pool dynamischer Lichter.
import * as THREE from 'three';
import { clamp } from '../core/math.js';
import { Particles } from './particles.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const rnd = (a, b) => a + Math.random() * (b - a);
const DUST = {
  stein: [0.56, 0.54, 0.5], holz: [0.5, 0.38, 0.25], metall: [0.4, 0.4, 0.4], stoff: [0.45, 0.43, 0.4], gras: [0.26, 0.24, 0.14], erde: [0.36, 0.28, 0.19], sand: [0.68, 0.58, 0.42], wasser: [0.75, 0.82, 0.86], glas: [0.75, 0.8, 0.82],
};
const HOLES = 220, CASINGS = 48, TRACERS = 64;

export class Effects {
  constructor(scene, world, atlas, holeTexture) {
    this.scene = scene;
    this.world = world;
    this.p = new Particles(scene, atlas);

    const holeMat = new THREE.MeshStandardMaterial({ map: holeTexture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, roughness: 1 });
    this.holes = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), holeMat, HOLES);
    this.holes.frustumCulled = false;
    this.holes.count = 0;
    this.holes.receiveShadow = true;
    this.holes.renderOrder = 2;
    this.hole = 0;

    const casing = new THREE.CylinderGeometry(0.0055, 0.0055, 0.034, 8);
    this.casings = new THREE.InstancedMesh(casing, new THREE.MeshStandardMaterial({ color: 0xc49a48, metalness: 0.95, roughness: 0.3 }), CASINGS);
    this.casings.frustumCulled = false;
    this.shells = Array.from({ length: CASINGS }, () => ({ t: 9, p: V(), v: V(), r: V(), w: V(), s: 1, floor: 0 }));
    this.casing = 0;

    // Leuchtspuren als kamerazugewandte Bänder
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.tA = new THREE.InstancedBufferAttribute(new Float32Array(TRACERS * 3), 3);
    this.tB = new THREE.InstancedBufferAttribute(new Float32Array(TRACERS * 3), 3);
    g.setAttribute('a', this.tA);
    g.setAttribute('b', this.tB);
    this.tracerMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { gain: { value: 1 } },
      vertexShader: `attribute vec3 a; attribute vec3 b; varying vec2 v; void main(){ v=position.xy; vec3 p=mix(a,b,position.y); vec3 d=normalize(b-a); vec3 c=cameraPosition-p; float l=length(c);
        vec3 s=normalize(cross(d,c)); gl_Position=projectionMatrix*viewMatrix*vec4(p+s*position.x*(0.008+l*0.0009),1.0); }`,
      fragmentShader: 'uniform float gain; varying vec2 v; void main(){ float k=(1.0-abs(v.x))*v.y*v.y; gl_FragColor=vec4(vec3(1.0,0.72,0.34)*k*5.0*gain,1.0); }',
    });
    this.tracers = new THREE.Mesh(g, this.tracerMat);
    this.tracers.frustumCulled = false;
    this.tracers.renderOrder = 7;
    scene.add(this.holes, this.casings, this.tracers);
    this.offsets = new Map();
    this.lights = [];
    this.flashLight = 0;
    this.shake = 0;
    this.dust = 0;
    this.puffT = 0;
  }

  configure(q) {
    this.p.scale = q.particles;
    for (const l of this.lights) this.scene.remove(l);
    this.lights = Array.from({ length: q.points }, () => {
      const l = new THREE.PointLight(0xffffff, 0, 12, 1.7);
      this.scene.add(l);
      return l;
    });
  }

  reset() {
    this.holes.count = 0;
    this.hole = 0;
    this.offsets.clear();
    for (const s of this.shells) s.t = 9;
  }

  /** Mündungsfeuer; at ist die sichtbare Mündung, dir die Schussrichtung. */
  muzzleFlash(at, dir, kind, own) {
    const { p } = this;
    const big = { pistol: 0.7, smg: 0.65, ar: 0.85, ak: 1, shotgun: 1.35, dmr: 1.1, sniper: 1.45 }[kind] || 1;
    if (!own) p.glow(at, { size: 0.42 * big, power: 9, life: 0.05 });
    p.glow(at.clone().addScaledVector(dir, 0.18 * big), { size: 0.26 * big, power: 6, life: 0.045, tile: [0, 0], color: [1, 0.55, 0.2] });
    for (let i = 0; i < p.n(3); i++) p.spark(at, dir.clone().multiplyScalar(rnd(6, 16)).add(V(rnd(-2, 2), rnd(-1, 2), rnd(-2, 2))), { life: 0.12, power: 4 });
    for (let i = 0; i < p.n(2); i++) p.puff(at, dir.clone().multiplyScalar(rnd(1, 3)).add(V(rnd(-0.2, 0.2), 0.3, rnd(-0.2, 0.2))), { life: rnd(0.5, 1), size: 0.07 * big, grow: 6, alpha: own ? 0.09 : 0.18, color: [0.6, 0.6, 0.6], drag: 3 });
    this._light(at, 0xffa653, 26 * big, 0.055, 13);
  }

  eject(at, right, up, kind) {
    const s = this.shells[this.casing];
    this.casing = (this.casing + 1) % CASINGS;
    s.t = 0;
    s.p.copy(at);
    s.v.copy(right).multiplyScalar(rnd(1.8, 2.8)).addScaledVector(up, rnd(1.4, 2.3)).add(V(rnd(-0.4, 0.4), 0, rnd(-0.4, 0.4)));
    s.w.set(rnd(-20, 20), rnd(-20, 20), rnd(-20, 20));
    s.s = { pistol: 0.75, smg: 0.75, shotgun: 1.7, sniper: 1.7, dmr: 1.35 }[kind] || 1.1;
    s.floor = this.world.groundY(at.x, at.z, at.y, 0.05) + 0.006;
  }

  _light(at, color, power, time, range) {
    const l = this.lights[0];
    if (!l) return;
    l.position.copy(at);
    l.color.set(color);
    l.distance = range;
    this.flash = { t: 0, time, power };
  }

  impact(e) {
    const { p } = this;
    const at = V(e.x, e.y, e.z), n = V(e.nx, e.ny, e.nz);
    const c = DUST[e.surface] || DUST.stein;
    const o = at.clone().addScaledVector(n, 0.02);
    const spread = (k) => V(rnd(-1, 1), rnd(-0.6, 1.2), rnd(-1, 1)).multiplyScalar(k);
    if (e.surface === 'wasser') {
      for (let i = 0; i < p.n(8); i++) p.puff(o, V(rnd(-0.5, 0.5), rnd(2, 4.5), rnd(-0.5, 0.5)), { life: rnd(0.4, 0.7), size: 0.07, grow: 3, gravity: 11, color: c, alpha: 0.55, drag: 0.6 });
      return;
    }
    if (e.surface === 'metall') {
      for (let i = 0; i < p.n(9); i++) p.spark(o, n.clone().multiplyScalar(rnd(2, 6)).add(spread(3)), { life: rnd(0.15, 0.45), power: 9 });
      p.glow(o, { size: 0.16, power: 8, life: 0.05 });
    } else {
      for (let i = 0; i < p.n(e.surface === 'holz' ? 7 : 5); i++) p.chip(o, n.clone().multiplyScalar(rnd(1.2, 3.6)).add(spread(1.4)), { size: rnd(0.012, 0.035), color: c.map((v) => v * rnd(0.6, 1)), life: rnd(0.5, 0.9) });
    }
    for (let i = 0; i < p.n(3); i++) p.puff(o, n.clone().multiplyScalar(rnd(0.5, 1.9)).add(spread(0.35)), { life: rnd(0.5, 1.2), size: 0.08, grow: 5.5, color: c, alpha: 0.42, drag: 3.2 });
    if (!e.dynamic && !['gras', 'erde', 'sand', 'glas'].includes(e.surface)) this._hole(at, n, e.kind === 'shotgun' ? 0.045 : e.surface === 'holz' ? 0.055 : 0.08);
  }

  _hole(at, n, size) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), n);
    q.multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), Math.random() * 6.28));
    m.compose(at.clone().addScaledVector(n, 0.006), q, V(size, size, size));
    this.holes.setMatrixAt(this.hole, m);
    this.hole = (this.hole + 1) % HOLES;
    this.holes.count = Math.max(this.holes.count, this.hole || HOLES);
    this.holes.instanceMatrix.needsUpdate = true;
  }

  bodyHit(e) {
    const { info } = e;
    if (info.x === undefined) return;
    const at = V(info.x, info.y, info.z);
    if (e.shield) {
      for (let i = 0; i < this.p.n(8); i++) this.p.spark(at, V(rnd(-3, 3), rnd(-1, 4), rnd(-3, 3)), { color: [0.3, 0.7, 1], power: 7, life: rnd(0.2, 0.45) });
      this.p.glow(at, { size: e.shieldBroken ? 1.1 : 0.35, power: 5, color: [0.25, 0.6, 1], life: 0.12, tile: [0, 0] });
    } else {
      for (let i = 0; i < this.p.n(4); i++) this.p.puff(at, V(-info.dx * 0.8 + rnd(-0.6, 0.6), rnd(0, 0.9), -info.dz * 0.8 + rnd(-0.6, 0.6)), { life: 0.5, size: 0.06, grow: 4, color: [0.42, 0.1, 0.08], alpha: 0.5, gravity: 2 });
    }
  }

  explosion(e) {
    const { p } = this;
    const at = V(e.x, e.y + 0.25, e.z);
    const big = e.kind === 'wreck' ? 1.7 : 1;
    p.glow(at, { size: 3.4 * big, grow: 1.9, power: 10, life: 0.13 });
    for (let i = 0; i < p.n(16); i++) p.glow(at.clone().add(V(rnd(-0.6, 0.6), rnd(0, 0.9), rnd(-0.6, 0.6))), { size: rnd(0.8, 1.6) * big, grow: 2.2, power: rnd(2, 4), life: rnd(0.2, 0.5), tile: [0, 0], color: [1, rnd(0.32, 0.55), 0.12], vel: V(rnd(-4, 4), rnd(1, 5), rnd(-4, 4)) });
    for (let i = 0; i < p.n(26); i++) p.spark(at, V(rnd(-1, 1), rnd(0.1, 1.2), rnd(-1, 1)).normalize().multiplyScalar(rnd(7, 22)), { life: rnd(0.4, 1.1), size: 0.03, power: 8, stretch: 0.03 });
    for (let i = 0; i < p.n(22); i++) p.puff(at, V(rnd(-3.4, 3.4), rnd(0.6, 4.4), rnd(-3.4, 3.4)), { life: rnd(1.6, 3.8), size: rnd(0.6, 1.1) * big, grow: 4.2, color: [0.2, 0.19, 0.18], alpha: 0.62, drag: 2.1, gravity: -0.5 });
    for (let i = 0; i < p.n(18); i++) p.chip(at, V(rnd(-7, 7), rnd(3, 11), rnd(-7, 7)), { size: rnd(0.04, 0.11), color: [0.22, 0.18, 0.14], life: rnd(1, 1.8) });
    for (let i = 0; i < p.n(12); i++) {
      const a = (i / 12) * 6.28;
      p.puff(V(at.x, at.y - 0.1, at.z), V(Math.cos(a) * 9, 0.4, Math.sin(a) * 9), { life: 1.3, size: 0.6, grow: 3.4, color: DUST.erde, alpha: 0.4, drag: 3.4 });
    }
    this._light(at, 0xff8a3c, 260 * big, 0.35, 34);
  }

  glass(e) {
    const g = e.pane;
    for (let i = 0; i < this.p.n(26); i++) {
      this.p.chip(V(rnd(g.x0, g.x1), rnd(g.y0, g.y1), rnd(g.z0, g.z1)), V(e.dx * rnd(0.5, 3) + rnd(-0.8, 0.8), rnd(-0.5, 1.2), e.dz * rnd(0.5, 3) + rnd(-0.8, 0.8)), { size: rnd(0.02, 0.07), color: [0.75, 0.86, 0.88], life: rnd(0.7, 1.2) });
    }
  }

  landing(e) {
    const a = e.actor;
    const c = DUST[e.surface] || DUST.erde;
    const k = clamp(e.speed / 12, 0.2, 1);
    for (let i = 0; i < this.p.n(9 * k); i++) {
      const t = Math.random() * 6.28;
      this.p.puff(V(a.x, a.y + 0.08, a.z), V(Math.cos(t) * rnd(0.6, 2), rnd(0.1, 0.5), Math.sin(t) * rnd(0.6, 2)), { life: rnd(0.6, 1.1), size: 0.16, grow: 4, color: c, alpha: 0.28 * k, drag: 3 });
    }
  }

  /** Merkt sich den Abstand zwischen echter Schussbahn und sichtbarer Mündung. */
  shotOffset(match, actor, muzzle) {
    for (const b of match.combat.bullets) {
      if (b.active && b.owner === actor && !this.offsets.has(b.serial)) this.offsets.set(b.serial, V(muzzle.x - b.sx, muzzle.y - b.sy, muzzle.z - b.sz));
    }
  }

  _tracers(match) {
    let n = 0;
    for (const b of match.combat.bullets) {
      if (!b.active || n >= TRACERS) continue;
      const gone = Math.hypot(b.x - b.sx, b.y - b.sy, b.z - b.sz);
      if (gone < 3) continue;
      const v = Math.hypot(b.vx, b.vy, b.vz) || 1;
      const len = Math.min(gone - 1, 13);
      const o = this.offsets.get(b.serial);
      const at = (d) => {
        const p = V(b.x - (b.vx / v) * d, b.y - (b.vy / v) * d, b.z - (b.vz / v) * d);
        if (o) p.addScaledVector(o, Math.max(0, 1 - (gone - d) / 40));
        return p;
      };
      const tail = at(len), head = at(0);
      this.tA.setXYZ(n, tail.x, tail.y, tail.z);
      this.tB.setXYZ(n, head.x, head.y, head.z);
      n++;
    }
    if (!n) this.offsets.clear();
    this.tracers.geometry.instanceCount = n;
    this.tracers.visible = n > 0;
    this.tA.needsUpdate = this.tB.needsUpdate = true;
  }

  _shells(dt) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    let any = false;
    this.shells.forEach((s, i) => {
      s.t += dt;
      if (s.t < 6) {
        any = true;
        if (s.p.y > s.floor || s.v.y > 0) {
          s.v.y -= 9.8 * dt;
          s.p.addScaledVector(s.v, dt);
          s.r.addScaledVector(s.w, dt);
          if (s.p.y <= s.floor) {
            s.p.y = s.floor;
            s.v.multiplyScalar(0.42);
            s.v.y = Math.abs(s.v.y) * 0.55;
            s.w.multiplyScalar(0.4);
            if (s.v.y < 0.35) { s.v.set(0, 0, 0); s.r.set(Math.PI / 2, s.r.y, 0); }
          }
        }
        m.compose(s.p, q.setFromEuler(e.set(s.r.x, s.r.y, s.r.z)), V(s.s, s.s, s.s));
      } else m.makeScale(0, 0, 0);
      this.casings.setMatrixAt(i, m);
    });
    this.casings.visible = any;
    this.casings.instanceMatrix.needsUpdate = true;
  }

  /** Lampen in Kameranähe erhalten die übrigen Lichter des Pools. */
  _lamps(dt, camera, night, exposure) {
    this.lampT = (this.lampT || 0) - dt;
    const c = camera.position;
    if (this.lampT <= 0) {
      this.lampT = 0.35;
      this.near = this.world.lamps
        .filter((l) => !l.beacon && (l.indoor || night > 0.3) && Math.abs(l.x - c.x) < 32 && Math.abs(l.z - c.z) < 32 && Math.abs(l.y - c.y) < 12)
        .map((l) => ({ l, d: Math.hypot(l.x - c.x, (l.y - c.y) * 1.6, l.z - c.z) })).sort((a, b) => a.d - b.d);
    }
    const busy = this.flash ? 1 : 0;
    for (let i = busy; i < this.lights.length; i++) {
      const light = this.lights[i];
      const e = this.near[i - busy];
      if (!e) { light.intensity = 0; continue; }
      light.position.set(e.l.x, e.l.y - 0.15, e.l.z);
      light.color.set(e.l.indoor ? 0xffd9a3 : 0xffc27a);
      light.distance = e.l.indoor ? 9 : 17;
      light.intensity = (e.l.indoor ? 7 : 90) * (0.5 / exposure) * clamp((32 - e.d) / 8, 0, 1) * (e.l.indoor ? 1 : night);
    }
  }

  update(dt, match, camera, atmosphere) {
    const { p } = this;
    const night = 1 - atmosphere.day;
    if (this.flash) {
      const f = this.flash;
      f.t += dt;
      const k = Math.max(0, 1 - f.t / f.time);
      if (this.lights[0]) this.lights[0].intensity = f.power * k * k * (0.6 / atmosphere.exposure);
      if (k <= 0) this.flash = null;
    }
    this._lamps(dt, camera, night, atmosphere.exposure);
    this._tracers(match);
    this._shells(dt);

    // Rauchgranaten, brennende Wracks und Staub hinter Fahrzeugen
    this.puffT += dt;
    if (this.puffT > 0.07) {
      this.puffT = 0;
      for (const s of match.combat.smokes) {
        if (Math.hypot(s.x - camera.position.x, s.z - camera.position.z) > 260) continue;
        const r = s.r ?? s.radius ?? 5;
        for (let i = 0; i < p.n(3); i++) {
          const a = Math.random() * 6.28, d = Math.sqrt(Math.random()) * r * 0.75;
          p.puff(V(s.x + Math.cos(a) * d, s.y + rnd(-0.9, 1.1), s.z + Math.sin(a) * d), V(rnd(-0.3, 0.3), rnd(0, 0.35), rnd(-0.3, 0.3)), { life: rnd(2.6, 4), size: 2.0, grow: 1.9, color: [0.74, 0.75, 0.76], alpha: 0.85, drag: 0.8, gravity: -0.02 });
        }
      }
      for (const v of match.vehicles.list) {
        const d = Math.hypot(v.x - camera.position.x, v.z - camera.position.z);
        if (d > 200) continue;
        if (!v.alive) {
          p.puff(V(v.x + rnd(-0.6, 0.6), v.y + 1.1, v.z + rnd(-0.6, 0.6)), V(rnd(-0.2, 0.5), rnd(1.4, 2.4), rnd(-0.2, 0.2)), { life: 3.6, size: 0.6, grow: 5, color: [0.07, 0.07, 0.07], alpha: 0.5, drag: 0.4, gravity: -0.6 });
          if (Math.random() < 0.6) p.glow(V(v.x + rnd(-0.7, 0.7), v.y + rnd(0.6, 1.2), v.z + rnd(-0.9, 0.9)), { size: 0.5, power: 2, life: 0.4, tile: [0, 0], color: [1, 0.42, 0.1], vel: V(0, 1.4, 0) });
        } else if (Math.abs(v.speed) > 6 && v.grounded) {
          const c = DUST[match.world.surfaceAt(v.x, v.y, v.z)] || DUST.erde;
          const back = V(Math.sin(v.yaw), 0, Math.cos(v.yaw)).multiplyScalar(v.def.wheelbase / 2);
          p.puff(V(v.x, v.y + 0.15, v.z).add(back).add(V(rnd(-0.7, 0.7), 0, rnd(-0.7, 0.7))), V(rnd(-0.6, 0.6), rnd(0.3, 0.9), rnd(-0.6, 0.6)), { life: rnd(0.9, 1.7), size: 0.4, grow: 4.5, color: c, alpha: Math.min(0.3, Math.abs(v.speed) * 0.014), drag: 1.6 });
        } else if (v.hp < v.def.hp * 0.35) p.puff(V(v.x - Math.sin(v.yaw) * 1.5, v.y + 1.1, v.z - Math.cos(v.yaw) * 1.5), V(0, 1.2, 0), { life: 1.8, size: 0.3, grow: 4, color: [0.25, 0.25, 0.25], alpha: 0.3 });
      }
      // Schwebeteilchen im Tageslicht
      if (camera.position.y < 80 && atmosphere.day > 0.4) {
        const c = camera.position;
        p.puff(V(c.x + rnd(-7, 7), c.y + rnd(-1.5, 2.5), c.z + rnd(-7, 7)), V(rnd(-0.2, 0.3), rnd(-0.05, 0.1), rnd(-0.2, 0.2)), { life: 5, size: 0.011, grow: 1, color: [1, 0.96, 0.85], alpha: 0.55, drag: 0.1, gravity: 0 });
      }
    }
    // Partikel erhalten eine vereinfachte Beleuchtung aus Sonne und Himmel
    const light = atmosphere.sunColor.clone().multiplyScalar(atmosphere.sunPower * 0.2).add(new THREE.Color(0.32, 0.38, 0.46).multiplyScalar(atmosphere.day * 0.9 + 0.03));
    this.p.update(dt, light, atmosphere.exposure);
    this.tracerMat.uniforms.gain.value = 0.5 / atmosphere.exposure;
  }
}
