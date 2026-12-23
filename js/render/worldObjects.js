// Bewegliche und interaktive Weltobjekte: Fahrzeuge, Transportflieger, Bodenloot, Kisten, Zonenwand, Pings.
import * as THREE from 'three';
import { AMMO, RARITY } from '../config.js';
import { clamp, damp, lerp, lerpAngle } from '../core/math.js';
import { itemRarity } from '../sim/inventory.js';
import { chestGeometries, itemGeometries } from './itemModels.js';
import { busGeometry, rotorGeometry, vehicleGeometries } from './vehicleModels.js';

export class VehiclesView {
  constructor(scene, world, materials) {
    this.scene = scene;
    this.materials = materials;
    this.geo = vehicleGeometries();
    this.paints = new Map();
    this.list = [];
    // Ausgebrannte Wracks gehören zur festen Welt
    for (const w of world.wrecks) {
      const m = new THREE.Mesh(this.geo.wreck, this._paint(w.color, true));
      m.position.set(w.x, w.y - 0.28, w.z);
      m.rotation.set(0.01, w.yaw, 0.03);
      m.castShadow = m.receiveShadow = true;
      m.updateMatrix();
      m.matrixAutoUpdate = false;
      scene.add(m);
      this.wrecks = this.wrecks || [];
      this.wrecks.push(m);
    }
  }

  _paint(color, rusty = false) {
    const key = `${color}${rusty}`;
    if (!this.paints.has(key)) {
      const m = this.materials.createSurface({ paint: rusty ? new THREE.Color(color).lerp(new THREE.Color(0x4a2c1c), 0.55).getHex() : color });
      this.paints.set(key, m);
    }
    return this.paints.get(key);
  }

  reset(match) {
    for (const v of this.list) this.scene.remove(v.group);
    this.list = match.vehicles.list.map((v) => {
      const g = this.geo[v.type];
      const group = new THREE.Group();
      const body = new THREE.Mesh(g.body, this._paint(v.color));
      group.add(body);
      if (g.glass) {
        const glass = new THREE.Mesh(g.glass, this.materials.glass);
        glass.renderOrder = 3;
        group.add(glass);
      }
      const wheels = [];
      const { wheelbase, track, wheelRadius } = v.def;
      for (const [sz, sx] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
        const w = new THREE.Mesh(g.wheel, this.materials.surface);
        w.position.set((sx * track) / 2, wheelRadius, (sz * wheelbase) / 2);
        w.rotation.order = 'YXZ';
        group.add(w);
        wheels.push(w);
      }
      group.traverse((o) => { o.castShadow = o.receiveShadow = true; });
      group.rotation.order = 'YXZ';
      this.scene.add(group);
      return { v, group, body, wheels, spin: 0 };
    });
  }

  update(alpha, camera, q, frustum) {
    const s = new THREE.Sphere(new THREE.Vector3(), 3);
    for (const o of this.list) {
      const { v, group } = o;
      const x = lerp(v.px, v.x, alpha), y = lerp(v.py, v.y, alpha), z = lerp(v.pz, v.z, alpha);
      s.center.set(x, y + 1, z);
      const d = s.center.distanceTo(camera.position);
      group.visible = d < q.actorFar * 1.3 && (d < 30 || frustum.intersectsSphere(s));
      if (!group.visible) continue;
      group.position.set(x, y, z);
      group.rotation.set(lerp(v.ppitch, v.pitch, alpha), lerpAngle(v.pyaw, v.yaw, alpha), lerp(v.proll, v.roll, alpha));
      if (!v.alive && !o.burnt) {
        o.burnt = true;
        o.body.material = this._paint(0x1a1512, true);
      }
      o.wheels.forEach((w, i) => {
        w.visible = v.alive || i !== 1;
        w.rotation.set(-v.spin, i < 2 ? v.steer : 0, 0);
        w.position.y = v.def.wheelRadius + clamp(v.wheelY[i] || 0, -0.14, 0.14);
      });
    }
    for (const w of this.wrecks || []) w.visible = Math.hypot(w.position.x - camera.position.x, w.position.z - camera.position.z) < 300;
  }
}

export class BusView {
  constructor(scene, materials) {
    this.group = new THREE.Group();
    const body = new THREE.Mesh(busGeometry(), materials.surface);
    this.group.add(body);
    const rotor = rotorGeometry();
    this.rotors = [-1, 1].map((s) => {
      const r = new THREE.Mesh(rotor, materials.surface);
      r.position.set(s * 7.2, 3.62, 0);
      this.group.add(r);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(4.6, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x20242a, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }));
      disc.position.copy(r.position);
      this.group.add(disc);
      return r;
    });
    this.group.traverse((o) => { o.castShadow = true; });
    this.group.visible = false;
    scene.add(this.group);
    this.t = 0;
  }

  update(dt, alpha, bus) {
    this.t += dt;
    this.group.visible = bus.active && bus.progress < 1.1;
    this.group.position.set(lerp(bus.px, bus.x, alpha), bus.y + Math.sin(this.t * 0.8) * 0.4, lerp(bus.pz, bus.z, alpha));
    this.group.rotation.set(-0.05, bus.yaw, Math.sin(this.t * 0.5) * 0.03, 'YXZ');
    this.rotors[0].rotation.y = this.t * 26;
    this.rotors[1].rotation.y = -this.t * 26;
  }
}

const GLOW_VERT = /* glsl */`
attribute vec4 glow;       // Position + Seltenheitsstärke
attribute vec3 glowColor;
varying vec2 vP; varying vec3 vC; varying float vK;
void main() {
	vP = position.xy; vC = glowColor; vK = glow.w;
	vec3 toCam = cameraPosition - glow.xyz; toCam.y = 0.0; toCam = normalize( toCam );
	vec3 right = vec3( toCam.z, 0.0, - toCam.x );
	vec3 p = glow.xyz + right * position.x * 0.16 + vec3( 0.0, position.y * ( 0.35 + glow.w * 0.75 ), 0.0 );
	gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
	vK *= 1.0 - smoothstep( 40.0, 70.0, distance( cameraPosition, glow.xyz ) );
}`;
const GLOW_FRAG = /* glsl */`
uniform float gain; varying vec2 vP; varying vec3 vC; varying float vK;
void main() {
	float a = pow( 1.0 - abs( vP.x ), 2.5 ) * pow( 1.0 - vP.y, 1.6 );
	gl_FragColor = vec4( vC * a * ( 0.2 + vK * 0.55 ) * gain, 1.0 );
}`;

/** Bodenloot: je Gegenstandsart ein InstancedMesh, dazu Lichtsäulen in Seltenheitsfarbe. */
export class LootView {
  constructor(scene, materials) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.geo = itemGeometries();
    this.meshes = {};
    for (const [k, g] of Object.entries(this.geo)) {
      const max = AMMO[k] ? 260 : 90;
      const m = new THREE.InstancedMesh(g.geometry, materials.surface, max);
      m.count = 0;
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      this.meshes[k] = m;
      this.group.add(m);
    }
    const quad = new THREE.InstancedBufferGeometry();
    quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    this.max = 500;
    this.glow = new THREE.InstancedBufferAttribute(new Float32Array(this.max * 4), 4);
    this.glowColor = new THREE.InstancedBufferAttribute(new Float32Array(this.max * 3), 3);
    quad.setAttribute('glow', this.glow);
    quad.setAttribute('glowColor', this.glowColor);
    this.glowMat = new THREE.ShaderMaterial({ vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, uniforms: { gain: { value: 1 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    this.glowMesh = new THREE.Mesh(quad, this.glowMat);
    this.glowMesh.frustumCulled = false;
    this.glowMesh.renderOrder = 4;
    this.group.add(this.glowMesh);
    this.colors = RARITY.map((r) => new THREE.Color(r.hex));

    const c = chestGeometries();
    this.hinge = c.hinge;
    this.base = new THREE.InstancedMesh(c.base, materials.surface, 140);
    this.lid = new THREE.InstancedMesh(c.lid, materials.surface, 140);
    this.shine = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.0, 0.55).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff }), 140);
    for (const m of [this.base, this.lid, this.shine]) {
      m.frustumCulled = false;
      m.castShadow = m !== this.shine;
      m.receiveShadow = true;
      this.group.add(m);
    }
    this.version = -1;
    this.last = new THREE.Vector3(1e9, 0, 0);
  }

  reset(match) {
    this.match = match;
    this.version = -1;
    this.angles = new Map();
  }

  update(dt, camera, detail, exposure) {
    const { loot } = this.match;
    this.glowMat.uniforms.gain.value = 0.5 / exposure;
    this.shine.material.color.setRGB(1.3, 0.85, 0.3).multiplyScalar(0.5 / exposure);
    this._chests(dt, loot, camera);
    if (loot.version === this.version && this.last.distanceToSquared(camera.position) < 9) return;
    this.version = loot.version;
    this.last.copy(camera.position);
    const count = {};
    let g = 0;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), big = new THREE.Vector3(1.25, 1.25, 1.25);
    for (const it of loot.items.values()) {
      const d = Math.hypot(it.x - camera.position.x, it.z - camera.position.z, it.y - camera.position.y);
      if (d > detail) continue;
      const k = it.item.kind;
      const mesh = this.meshes[k];
      const n = count[k] || 0;
      if (n >= mesh.instanceMatrix.count) continue;
      const lie = this.geo[k].lie;
      // Waffen liegen flach auf der Seite
      if (lie) q.setFromEuler(e.set(0, it.rot, Math.PI / 2, 'YXZ'));
      else q.setFromEuler(e.set(0, it.rot, 0, 'YXZ'));
      const low = lie ? 0.045 : -this.geo[k].geometry.boundingBox.min.y * (k === 'frag' || k === 'smoke' ? 1.25 : 1);
      p.set(it.x, it.y + low, it.z);
      mesh.setMatrixAt(n, m.compose(p, q, k === 'frag' || k === 'smoke' || lie ? big : one));
      count[k] = n + 1;
      const r = AMMO[k] ? -1 : itemRarity(it.item);
      if (r >= 0 && g < this.max && d < 72) {
        this.glow.setXYZW(g, it.x, it.y + 0.03, it.z, 0.12 + r * 0.22);
        this.glowColor.setXYZ(g, this.colors[r].r, this.colors[r].g, this.colors[r].b);
        g++;
      }
    }
    for (const [k, mesh] of Object.entries(this.meshes)) {
      mesh.count = count[k] || 0;
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
    this.glowMesh.geometry.instanceCount = g;
    this.glowMesh.visible = g > 0;
    this.glow.needsUpdate = this.glowColor.needsUpdate = true;
  }

  _chests(dt, loot, camera) {
    let n = 0, s = 0;
    const m = new THREE.Matrix4(), h = new THREE.Matrix4(), r = new THREE.Matrix4();
    for (const c of loot.chests) {
      if (Math.hypot(c.x - camera.position.x, c.z - camera.position.z) > 130 || n >= 140) continue;
      const a = damp(this.angles.get(c.id) || 0, c.open ? 1.85 : 0, 6, dt);
      this.angles.set(c.id, a);
      m.makeRotationY((c.rot * Math.PI) / 2 + Math.PI).setPosition(c.x, c.y, c.z);
      this.base.setMatrixAt(n, m);
      h.makeTranslation(...this.hinge).multiply(r.makeRotationX(a)).premultiply(m);
      this.lid.setMatrixAt(n, h);
      n++;
      if (!c.open || a < 1.6) {
        this.shine.setMatrixAt(s++, h.makeTranslation(0, 0.385, 0).premultiply(m));
      }
    }
    for (const x of [this.base, this.lid]) {
      x.count = n;
      x.instanceMatrix.needsUpdate = true;
    }
    this.shine.count = s;
    this.shine.instanceMatrix.needsUpdate = true;
  }
}

/** Sichtbarer Zonenrand: Zylinder mit wanderndem Wabenmuster, das an Boden und Nähe aufleuchtet. */
export class ZoneView {
  constructor(scene) {
    this.material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { time: { value: 0 }, gain: { value: 1 }, hot: { value: 0 } },
      vertexShader: 'varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }',
      fragmentShader: /* glsl */`
uniform float time, gain, hot;
varying vec3 vW;
vec2 hex( vec2 p ) { vec2 r = vec2( 1.0, 1.7320508 ), h = r * 0.5; vec2 a = mod( p, r ) - h, b = mod( p - h, r ) - h; return dot( a, a ) < dot( b, b ) ? a : b; }
float hexDist( vec2 p ) { p = abs( p ); return max( dot( p, vec2( 0.5, 0.8660254 ) ), p.x ); }
float hash( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
float noise( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( hash( i ), hash( i + vec2( 1, 0 ) ), f.x ), mix( hash( i + vec2( 0, 1 ) ), hash( i + vec2( 1, 1 ) ), f.x ), f.y ); }
void main() {
	float dist = distance( cameraPosition, vW );
	vec2 p = vec2( vW.x + vW.z, vW.y ) / 2.4;
	float e = hexDist( hex( p ) );
	float line = smoothstep( 0.44, 0.495, e );
	float flow = noise( vec2( ( vW.x - vW.z ) * 0.035, vW.y * 0.05 - time * 0.35 ) ) * noise( vec2( ( vW.x + vW.z ) * 0.09, vW.y * 0.13 + time * 0.22 ) );
	float scan = pow( fract( vW.y * 0.03 - time * 0.12 ), 12.0 );
	float near = 1.0 - smoothstep( 6.0, 120.0, dist );
	float fall = exp( - max( vW.y, 0.0 ) * 0.011 );
	vec3 base = mix( vec3( 0.16, 0.45, 1.0 ), vec3( 0.75, 0.28, 0.95 ), hot );
	float a = ( 0.035 + flow * 0.42 + scan * 0.16 + line * ( 0.05 + near * 0.4 ) ) * fall;
	a *= 0.35 + 0.65 * smoothstep( 0.6, 5.0, dist );
	gl_FragColor = vec4( base * a * gain, 1.0 );
}`,
    });
    this.mesh = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 160, 1, true), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    scene.add(this.mesh);
  }

  update(dt, zone, exposure) {
    const u = this.material.uniforms;
    u.time.value += dt;
    this.mesh.visible = zone.active && zone.r > 0.05;
    this.mesh.position.set(zone.x, 140, zone.z);
    this.mesh.scale.set(zone.r, 340, zone.r);
    u.gain.value = 0.6 / exposure;
    u.hot.value = damp(u.hot.value, zone.shrinking ? 1 : 0, 2, dt);
  }
}

/** Ping-Markierungen als Lichtstrahl in der Welt (Symbol und Entfernung zeichnet das HUD). */
export class PingView {
  constructor(scene) {
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { color: { value: new THREE.Color() }, k: { value: 1 } },
      vertexShader: 'varying float y; void main(){ y=uv.y; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 color; uniform float k; varying float y; void main(){ gl_FragColor=vec4(color*pow(1.0-y,2.0)*k,1.0); }',
    });
    this.mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 22, 10, 1, true).translate(0, 11, 0), this.mat);
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  update(match, team, exposure) {
    const p = match.teamPing(team);
    const age = p ? match.time - p.t : 99;
    this.mesh.visible = age < 14;
    if (!this.mesh.visible) return;
    this.mesh.position.set(p.x, p.y, p.z);
    this.mat.uniforms.color.value.set({ enemy: 0xff4530, loot: 0xffc648, move: 0x4fc3ff }[p.kind]);
    this.mat.uniforms.k.value = (1.4 / exposure) * clamp((14 - age) / 2, 0, 1);
  }
}
