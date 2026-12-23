// Bäume, Büsche und Felsen: Instancing mit drei Detailstufen. Die fernste Stufe sind Billboards,
// die beim Start aus den echten Modellen gebacken werden (Farbe + Normalen).
import * as THREE from 'three';
import { createRng, lerp, Noise2D } from '../core/math.js';
import { LAYER as L } from '../config.js';
import { MeshBuilder } from './meshBuilder.js';

const HEIGHT = [13.5, 9.6, 10.6];      // sichtbare Höhe je Baumart (Fichte, Laubbaum, Birke) in m
const RADIUS = [2.9, 4.3, 2.7];

/** Sammelt Blattkarten mit nach außen gerichteten Normalen. */
class Leaves {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.data = [];                      // Verdeckung, Windstärke
    this.idx = [];
  }

  /** Rechteck: Mitte/Fußpunkt o, Achsen u (Breite) und v (Höhe), Atlasfeld (tx, ty), Normalenmitte c. */
  card(o, u, v, tx, ty, c, ao, sway, foot = false) {
    const b = this.pos.length / 3;
    const corners = foot ? [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]] : [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    corners.forEach(([a, d], i) => {
      const p = o.clone().addScaledVector(u, a).addScaledVector(v, d);
      const n = p.clone().sub(c);
      n.y = n.y * 0.9 + 0.35;
      n.normalize();
      this.pos.push(p.x, p.y, p.z);
      this.nor.push(n.x, n.y, n.z);
      this.uv.push((tx + (i === 1 || i === 2 ? 0.995 : 0.005)) / 2, (ty + (i < 2 ? 0.995 : 0.005)) / 2);
      this.data.push(ao, sway);
    });
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('leaf', new THREE.Float32BufferAttribute(this.data, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

const V = (x, y, z) => new THREE.Vector3(x, y, z);

function spruce(lod) {
  const rng = createRng(31);
  const wood = new MeshBuilder(), leaves = new Leaves();
  wood.style({ color: 0x8a7a68, layer: L.BARK, shade: 0.8 });
  wood.lathe('y', 0, 0, 0, [[-0.6, 0.34], [0.2, 0.27], [2, 0.21], [12.6, 0.03]], lod ? 6 : 10, false);
  const rows = lod ? 13 : 25;
  for (let i = 0; i < rows; i++) {
    const t = i / (rows - 1);
    const y = lerp(1.5, 12.8, t ** 0.93);
    const r = lerp(2.95, 0.42, t ** 0.85) * rng.range(0.9, 1.1);
    const n = Math.max(3, Math.round(lerp(lod ? 7 : 9, 3, t)));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 6.283 + i * 1.13 + rng.range(-0.22, 0.22);
      const droop = lerp(-0.42, 0.45, t) + rng.range(-0.12, 0.12);
      const dir = V(Math.cos(a) * Math.cos(droop), Math.sin(droop), Math.sin(a) * Math.cos(droop));
      const side = V(-Math.sin(a), rng.range(-0.25, 0.25), Math.cos(a)).normalize();
      const len = r * rng.range(0.9, 1.1);
      const c = V(0, y - 1.2, 0), ao = lerp(0.5, 1, t);
      if (lod) {
        leaves.card(V(0, y, 0).addScaledVector(dir, 0.05), side.multiplyScalar(len * 1.1), dir.multiplyScalar(len), 1, 0, c, ao, 0.4 + t * 0.6, true);
        continue;
      }
      // Nah: jeder Ast besteht aus versetzten Zweigen, nach außen heller
      const parts = Math.max(1, Math.round(len / 0.72));
      for (let j = 0; j < parts; j++) {
        const f = j / parts, l = Math.min(len * (1 - f) + 0.12, 1.15), sg = j % 2 ? 1 : -1;
        const d = dir.clone().addScaledVector(side, sg * (j ? 0.42 : 0.05));
        d.y -= f * 0.14;
        d.normalize();
        const u = side.clone().addScaledVector(dir, -sg * 0.3).normalize();
        leaves.card(V(0, y - f * f * 0.12, 0).addScaledVector(dir, len * f * 0.96), u.multiplyScalar(l * 0.86), d.multiplyScalar(l), 1, 0, c, ao * lerp(0.62, 1, f), 0.4 + t * 0.6, true);
      }
    }
  }
  leaves.card(V(0, 12.2, 0), V(0.8, 0, 0), V(0, 1.4, 0), 1, 0, V(0, 11, 0), 1, 1, true);
  leaves.card(V(0, 12.2, 0), V(0, 0, 0.8), V(0, 1.4, 0), 1, 0, V(0, 11, 0), 1, 1, true);
  return { wood: wood.build(), leaves: leaves.build() };
}

function broadleaf(lod, birch) {
  const rng = createRng(birch ? 91 : 57);
  const wood = new MeshBuilder(), leaves = new Leaves();
  wood.style({ color: birch ? 0xf1ece2 : 0x8d7b69, layer: birch ? L.PLASTER : L.BARK, shade: 0.8, tile: birch ? 0.8 : 1 });
  const top = birch ? 7.4 : 4.6;
  const r0 = birch ? 0.17 : 0.34;
  wood.lathe('y', 0, 0, 0, [[-0.6, r0 * 1.45], [0.25, r0], [top * 0.6, r0 * 0.72], [top, r0 * 0.4]], lod ? 6 : 11, false);
  if (birch && !lod) {
    wood.style({ color: 0x2b2723, layer: L.BARK, shade: 0.8 });
    for (let i = 0; i < 22; i++) {
      const y = rng.range(0.3, 6.5), a = rng() * 6.28, r = lerp(r0, r0 * 0.5, y / top) + 0.004;
      wood.push((b) => { b.rotate(0, a, 0); b.box(0, y, r, rng.range(0.05, 0.16), rng.range(0.012, 0.035), 0.015); });
    }
  }
  wood.style({ color: birch ? 0xd8d2c6 : 0x86745f, layer: birch ? L.PLASTER : L.BARK, shade: 0.7 });
  const center = birch ? V(0, 6.7, 0) : V(0, 6.2, 0);
  const rad = birch ? V(1.9, 3.6, 1.9) : V(3.4, 2.7, 3.4);
  const blobs = [];
  const n = birch ? 15 : 19;
  for (let i = 0; i < n; i++) {
    const f = (i + 0.5) / n;
    const y = 1 - 2 * f, a = i * 2.39996, q = Math.sqrt(1 - y * y);
    const k = rng.range(0.5, 0.92);
    blobs.push(V(center.x + Math.cos(a) * q * rad.x * k, center.y + y * rad.y * k + 0.2, center.z + Math.sin(a) * q * rad.z * k));
  }
  for (const [i, b] of blobs.entries()) {
    if (lod && i % 2) continue;
    const s = V(0, lerp(top * 0.42, top * 0.96, i / n > 0.5 ? rng.range(0, 0.4) : rng.range(0.5, 1)), 0);
    wood.tube([s.x, s.y, s.z], [b.x, b.y, b.z], r0 * 0.34, 0.03, lod ? 4 : 5);
  }
  const per = lod ? 6 : 15, size = (birch ? 1.55 : 2.0) * (lod ? 1.5 : 1);
  for (const b of blobs) {
    for (let k = 0; k < per; k++) {
      const d = V(rng.gauss(), rng.gauss() * 0.8, rng.gauss()).normalize();
      const p = b.clone().addScaledVector(d, rng.range(0.25, birch ? 0.75 : 1.05));
      const u = V(rng.gauss(), rng.gauss() * 0.5, rng.gauss()).normalize();
      const v = u.clone().cross(d.lengthSq() ? d : V(0, 1, 0)).normalize();
      if (birch) v.y -= 0.4;
      const s = size * rng.range(0.75, 1.2);
      const rel = p.clone().sub(center).divide(rad).length();
      leaves.card(p, u.multiplyScalar(s), v.multiplyScalar(s), 0, birch ? 1 : 0, center, lerp(0.38, 1, Math.min(1, rel)) * lerp(0.75, 1, Math.min(1, Math.max(0, (p.y - center.y) / rad.y * 0.5 + 0.5))), 0.7);
    }
  }
  return { wood: wood.build(), leaves: leaves.build() };
}

function bushModel(lod) {
  const rng = createRng(8);
  const leaves = new Leaves();
  const n = lod ? 9 : 26;
  for (let i = 0; i < n; i++) {
    const a = rng() * 6.28, r = Math.sqrt(rng()) * 0.62, y = rng.range(0.22, 0.95);
    const d = V(Math.cos(a), rng.range(-0.1, 0.8), Math.sin(a)).normalize();
    const u = V(-Math.sin(a), rng.range(-0.3, 0.3), Math.cos(a)).normalize();
    const v = u.clone().cross(d).normalize();
    const s = rng.range(0.7, 1.05) * (lod ? 1.5 : 1);
    leaves.card(V(Math.cos(a) * r, y, Math.sin(a) * r), u.multiplyScalar(s), v.multiplyScalar(s), 1, 1, V(0, 0.2, 0), lerp(0.45, 1, y), 0.5);
  }
  return leaves.build();
}

/** Felsbrocken: verformte Kugel mit gebrochenen Flächen. */
function rockModel(seed, detail) {
  const n = new Noise2D(seed + 3);
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  const v = V(0, 0, 0);
  const cuts = [];
  const rng = createRng(seed * 17 + 5);
  for (let i = 0; i < 9; i++) cuts.push([V(rng.gauss(), rng.gauss() * 0.7, rng.gauss()).normalize(), rng.range(0.62, 0.9)]);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let r = 1;
    for (const [d, k] of cuts) {
      const t = v.dot(d);
      if (t > 0.05) r = Math.min(r, k / t);
    }
    r *= 1 + n.fbm(v.x * 2.1 + v.y, v.z * 2.1 - v.y * 0.7, 3) * 0.16;
    p.setXYZ(i, v.x * r, v.y * r * 0.82, v.z * r);
  }
  // Ecken verschmelzen und mit weicher Normalen neu aufbauen
  const map = new Map(), pos = [], idx = [];
  for (let i = 0; i < p.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map((q) => Math.round(q * 1e4)).join();
    if (!map.has(key)) { map.set(key, pos.length / 3); pos.push(p.getX(i), p.getY(i), p.getZ(i)); }
    idx.push(map.get(key));
  }
  const s = new THREE.BufferGeometry();
  s.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  s.setIndex(idx);
  s.computeVertexNormals();
  const count = pos.length / 3, nor = s.attributes.normal;
  const uv = new Float32Array(count * 2), tint = new Uint8Array(count * 4), surf = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    const nx = Math.abs(nor.getX(i)), nz = Math.abs(nor.getZ(i));
    uv[i * 2] = (nx > nz ? pos[i * 3 + 2] : pos[i * 3]) * 0.36;
    uv[i * 2 + 1] = (pos[i * 3 + 1] + (nx > nz ? pos[i * 3] : pos[i * 3 + 2]) * 0.4) * 0.36;
    tint.set([214, 212, 204, 0], i * 4);
    surf.set([L.ROCK, 124, 0, Math.min(255, 150 + (pos[i * 3 + 1] + 0.8) * 80)], i * 4);
  }
  s.setAttribute('suv', new THREE.BufferAttribute(uv, 2));
  s.setAttribute('tint', new THREE.BufferAttribute(tint, 4, true));
  s.setAttribute('surf', new THREE.BufferAttribute(surf, 4, false));
  return s;
}

/** Blattmaterial: Alpha-Test, Wind, durchscheinendes Licht. */
function leafMaterial(atlas, uTime) {
  const m = new THREE.MeshStandardMaterial({ map: atlas, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.78 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = uTime;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 leaf;\nuniform float uTime;\nvarying float vAo;')
      .replace('#include <begin_vertex>', /* glsl */`
	vec3 transformed = position;
	vAo = leaf.x;
	#ifdef USE_INSTANCING
	vec2 ip = instanceMatrix[ 3 ].xz;
	float ph = uTime * 1.1 + ip.x * 0.13 + ip.y * 0.21;
	float sway = leaf.y * position.y * 0.012;
	transformed.x += sin( ph ) * sway + sin( uTime * 3.1 + position.y * 2.0 + position.z * 3.0 ) * 0.025 * leaf.y;
	transformed.z += cos( ph * 0.8 ) * sway + sin( uTime * 2.7 + position.x * 3.0 ) * 0.025 * leaf.y;
	#endif`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAo;')
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;')
      .replace('#include <lights_fragment_end>', /* glsl */`#include <lights_fragment_end>
	#if NUM_DIR_LIGHTS > 0
	// Durchscheinen: Gegenlicht färbt Blätter warmgrün
	float back = max( 0.0, dot( - normal, directLight.direction ) ) * 0.55 + pow( max( 0.0, dot( - geometryViewDir, directLight.direction ) ), 4.0 ) * 0.35;
	reflectedLight.directDiffuse += directLight.color * back * diffuseColor.rgb * vec3( 1.0, 1.12, 0.45 ) * RECIPROCAL_PI * 0.9;
	#endif`)
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= vAo;\nreflectedLight.indirectSpecular *= vAo * 0.4;\nreflectedLight.directDiffuse *= 0.55 + 0.45 * vAo;');
  };
  m.customProgramCacheKey = () => 'leaf';
  return m;
}

/** Instanzliste, die pro Aktualisierung neu gefüllt wird. */
class Batch {
  constructor(geometry, material, max, shadow, colored = true) {
    this.mesh = new THREE.InstancedMesh(geometry, material, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (colored) {
      this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3).fill(1), 3);
      this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = shadow;
    this.mesh.receiveShadow = true;
    this.n = 0;
    this.max = max;
  }

  add(matrix, color) {
    if (this.n >= this.max) return;
    this.mesh.instanceMatrix.array.set(matrix, this.n * 16);
    if (this.mesh.instanceColor) this.mesh.instanceColor.array.set(color, this.n * 3);
    this.n++;
  }

  flush() {
    const m = this.mesh;
    m.count = this.n;
    m.visible = this.n > 0;
    for (const a of [m.instanceMatrix, m.instanceColor]) {
      if (!a) continue;
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * a.itemSize);
      a.needsUpdate = true;
    }
    this.n = 0;
  }
}

export class Vegetation {
  constructor(renderer, scene, world, materials, atlas) {
    this.world = world;
    this.uTime = { value: 0 };
    this.group = new THREE.Group();
    scene.add(this.group);
    const leafMat = leafMaterial(atlas, this.uTime);
    const builders = [spruce, (l) => broadleaf(l, false), (l) => broadleaf(l, true)];
    const models = builders.map((b) => [b(0), b(1)]);
    const counts = [0, 0, 0];
    for (const t of world.trees) counts[t.type]++;
    const add = (b) => { this.group.add(b.mesh); return b; };
    this.near = models.map((m, t) => m.map((g, l) => [
      add(new Batch(g.wood, materials.surface, l ? Math.min(900, counts[t]) : Math.min(160, counts[t]), true, false)),
      add(new Batch(g.leaves, leafMat, l ? Math.min(900, counts[t]) : Math.min(160, counts[t]), true)),
    ]));
    this._bake(renderer, models, leafMat, materials.surface);
    this.far = add(new Batch(this._billboardGeometry(), this._billboardMaterial(), world.trees.length, false));
    this.bush = [0, 1].map((l) => add(new Batch(bushModel(l), leafMat, l ? world.bushes.length : 220, l === 0)));
    this.rock = [0, 1, 2].map((s) => [3, 1].map((d) => add(new Batch(rockModel(s, d), materials.surface, world.rocks.length, d === 3, false))));

    const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), up = V(0, 1, 0);
    const hue = (t, a, b) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
    const place = (o, scale, tilt = 0) => {
      q.setFromAxisAngle(up, o.rot);
      if (tilt) q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt * (o.tint - 0.5), 0, tilt * (0.5 - ((o.rot * 7) % 1)))));
      return new Float32Array(mat.compose(V(o.x, o.y, o.z), q, scale).elements);
    };
    this.trees = world.trees.map((t) => ({
      x: t.x, y: t.y, z: t.z, type: t.type, s: t.s, r: 7 * t.s, m: place(t, V(t.s, t.s, t.s), 0.05),
      c: t.type === 0 ? hue(t.tint, [0.82, 0.92, 0.86], [1.12, 1.1, 0.92]) : t.type === 1 ? hue(t.tint, [0.82, 0.96, 0.78], [1.25, 1.08, 0.72]) : hue(t.tint, [1.0, 1.02, 0.82], [1.32, 1.16, 0.62]),
      f: [t.x, t.y, t.z, t.s, t.type],
    }));
    this.bushes = world.bushes.map((b) => ({ ...b, m: place(b, V(b.s, b.s * 0.9, b.s)), c: hue(b.tint, [0.85, 0.95, 0.8], [1.2, 1.08, 0.75]) }));
    this.rocks = world.rocks.map((r) => ({ ...r, m: place(r, V(r.s, r.s * (0.8 + r.tint * 0.3), r.s), 0.5), c: [1, 1, 1] }));
    this.timer = 0;
    this.last = V(1e9, 0, 0);
    this.lastDir = V(0, 0, 0);
  }

  /** Billboards backen: je Baumart Farbe und Normalen von der Seite in einen Atlas zeichnen. */
  _bake(renderer, models, leafMat, woodMat) {
    const S = 512;
    const opts = { type: THREE.UnsignedByteType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 4 };
    this.bakeColor = new THREE.WebGLRenderTarget(S * 3, S, opts);
    this.bakeNormal = new THREE.WebGLRenderTarget(S * 3, S, opts);
    const scene = new THREE.Scene();
    const common = 'varying vec3 vN; varying float vA; varying vec2 vU;';
    const leaf = (out) => new THREE.ShaderMaterial({
      side: THREE.DoubleSide, uniforms: { map: { value: leafMat.map } },
      vertexShader: `attribute vec2 leaf; ${common} void main(){ vN=normal; vA=leaf.x; vU=uv; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.0); }`,
      fragmentShader: `uniform sampler2D map; ${common} void main(){ vec4 t=texture2D(map,vU); if(t.a<0.42) discard; vec3 n=normalize(vN); gl_FragColor=vec4(${out},1.0); }`,
    });
    const wood = (out) => new THREE.ShaderMaterial({
      vertexShader: 'attribute vec4 tint; varying vec3 vN; varying vec3 vC; void main(){ vN=normal; vC=pow(tint.rgb,vec3(2.2))*0.42; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.0); }',
      fragmentShader: `varying vec3 vN; varying vec3 vC; void main(){ vec3 n=normalize(vN); gl_FragColor=vec4(${out},1.0); }`,
    });
    const col = [wood('sqrt(vC)'), leaf('sqrt(t.rgb*(0.62+0.6*vA))')], nor = [wood('n*0.5+0.5'), leaf('n*0.5+0.5')];
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 60);
    cam.position.set(0, 0, 30);
    const old = renderer.getClearColor(new THREE.Color()), oldA = renderer.getClearAlpha();
    for (const [rt, mats, bg] of [[this.bakeColor, col, 0x3c4a30], [this.bakeNormal, nor, 0x80c0c0]]) {
      renderer.setRenderTarget(rt);
      renderer.setClearColor(bg, 0);
      renderer.clear();
      models.forEach(([m], t) => {
        scene.clear();
        scene.add(new THREE.Mesh(m.wood, mats[0]), new THREE.Mesh(m.leaves, mats[1]));
        const h = HEIGHT[t] * 1.06, r = RADIUS[t] * 1.12;
        Object.assign(cam, { left: -r, right: r, bottom: 0, top: h });
        cam.updateProjectionMatrix();
        rt.viewport.set(t * S, 0, S, S);
        rt.scissor.set(t * S, 0, S, S);
        rt.scissorTest = true;
        renderer.setRenderTarget(rt);
        renderer.render(scene, cam);
      });
      rt.viewport.set(0, 0, S * 3, S);
      rt.scissorTest = false;
    }
    renderer.setRenderTarget(null);
    renderer.setClearColor(old, oldA);
    for (const m of [...col, ...nor]) m.dispose();
  }

  _billboardGeometry() {
    const g = new THREE.PlaneGeometry(1, 1);
    g.translate(0, 0.5, 0);
    return g;
  }

  _billboardMaterial() {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.85, alphaTest: 0.4 });
    const h = HEIGHT.map((v) => (v * 1.06).toFixed(2)), r = RADIUS.map((v) => (v * 2.24).toFixed(2));
    m.onBeforeCompile = (s) => {
      s.uniforms.uColor = { value: this.bakeColor.texture };
      s.uniforms.uNor = { value: this.bakeNormal.texture };
      // Die Instanzmatrix transportiert Position (Spalte 3), Größe und Baumart (Spalte 0)
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vB;\nvarying vec3 vR;\nvarying vec3 vF;')
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3( 0.0, 1.0, 0.0 );')
        .replace('#include <defaultnormal_vertex>', 'vec3 transformedNormal = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );')
        .replace('#include <begin_vertex>', /* glsl */`
	vec3 bp = instanceMatrix[ 3 ].xyz;
	float bs = instanceMatrix[ 0 ].x, bt = instanceMatrix[ 0 ].y;
	vec3 toCam = cameraPosition - bp; toCam.y = 0.0; toCam = normalize( toCam );
	vec3 right = vec3( toCam.z, 0.0, - toCam.x );
	vec2 dim = bt < 0.5 ? vec2( ${r[0]}, ${h[0]} ) : bt < 1.5 ? vec2( ${r[1]}, ${h[1]} ) : vec2( ${r[2]}, ${h[2]} );
	vec3 transformed = bp + right * position.x * dim.x * bs + vec3( 0.0, position.y * dim.y * bs, 0.0 );
	vB = vec2( ( uv.x + bt ) / 3.0, uv.y );
	vR = ( viewMatrix * vec4( right, 0.0 ) ).xyz;
	vF = ( viewMatrix * vec4( toCam, 0.0 ) ).xyz;`)
        .replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix * vec4( transformed, 1.0 );\ngl_Position = projectionMatrix * mvPosition;')
        .replace('#include <worldpos_vertex>', 'vec4 worldPosition = vec4( transformed, 1.0 );');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uColor, uNor;\nvarying vec2 vB;\nvarying vec3 vR;\nvarying vec3 vF;')
        .replace('#include <map_fragment>', 'vec4 bc = texture2D( uColor, vB );\ndiffuseColor.rgb *= bc.rgb * bc.rgb;\ndiffuseColor.a = bc.a * 1.25;')
        .replace('#include <normal_fragment_begin>', /* glsl */`
	vec3 bn = texture2D( uNor, vB ).xyz * 2.0 - 1.0;
	vec3 upV = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
	vec3 normal = normalize( vR * bn.x + upV * bn.y + vF * bn.z );
	vec3 nonPerturbedNormal = normal;`)
        .replace('#include <aomap_fragment>', 'reflectedLight.directDiffuse *= 0.95;\nreflectedLight.indirectSpecular *= 0.3;');
    };
    return m;
  }

  update(dt, camera, q, frustum) {
    this.uTime.value += dt;
    const p = camera.position;
    const dir = camera.getWorldDirection(V(0, 0, 0));
    this.timer += dt;
    // Neu sortieren, sobald sich Blick oder Position spürbar geändert haben
    if (this.last.distanceToSquared(p) < 0.6 && this.lastDir.dot(dir) > 0.9995 && this.timer < 0.5) return;
    this.timer = 0;
    this.last.copy(p);
    this.lastDir.copy(dir);
    const s = new THREE.Sphere();
    const vis = (x, y, z, r) => { s.center.set(x, y, z); s.radius = r; return frustum.intersectsSphere(s); };
    const lift = Math.max(0, p.y - 50) * 0.5;
    const bill = new Float32Array(16);
    for (const t of this.trees) {
      const d = Math.hypot(t.x - p.x, t.z - p.z);
      if (d > q.treeFar + lift * 4) continue;
      if (d > 42 && !vis(t.x, t.y + t.r * 0.8, t.z, t.r)) continue;
      const e = d + lift;
      if (e < q.lod1) {
        const [w, l] = this.near[t.type][e < q.lod0 ? 0 : 1];
        w.add(t.m);
        l.add(t.m, t.c);
      } else {
        bill[0] = t.s;
        bill[1] = t.type;
        bill[12] = t.x;
        bill[13] = t.y;
        bill[14] = t.z;
        bill[15] = 1;
        this.far.add(bill, t.c);
      }
    }
    const bushFar = q.lod1 * 1.6;
    for (const b of this.bushes) {
      const d = Math.hypot(b.x - p.x, b.z - p.z) + lift;
      if (d > bushFar || (d > 12 && !vis(b.x, b.y + 0.5, b.z, 1.4 * b.s))) continue;
      this.bush[d < q.lod0 ? 0 : 1].add(b.m, b.c);
    }
    for (const r of this.rocks) {
      const d = Math.hypot(r.x - p.x, r.z - p.z) + lift;
      if (d > 520 || (d > 20 && !vis(r.x, r.y, r.z, r.s * 1.3))) continue;
      this.rock[r.type][d < 60 ? 0 : 1].add(r.m, r.c);
    }
    for (const t of this.near) for (const l of t) for (const b of l) b.flush();
    this.far.flush();
    for (const b of this.bush) b.flush();
    for (const r of this.rock) for (const b of r) b.flush();
  }
}
