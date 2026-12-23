// Gras: instanzierte Büschel, die der Vertexshader endlos um die Kamera herum anordnet.
// Höhe, Dichte und Farbton stammen aus denselben Karten wie der Boden.
import * as THREE from 'three';
import { createRng } from '../core/math.js';
import { GROUND_GLSL } from './terrain.js';

/** Büschel aus gebogenen, spitz zulaufenden Halmen. */
function clump() {
  const rng = createRng(77);
  const pos = [], nor = [], idx = [];
  for (let b = 0; b < 10; b++) {
    const a = rng() * 6.283, r = Math.sqrt(rng()) * 0.3;
    const px = Math.cos(a) * r, pz = Math.sin(a) * r;
    const f = rng() * 6.283, h = rng.range(0.6, 1.1), lean = rng.range(0.08, 0.34), w = rng.range(0.012, 0.02);
    const dx = Math.cos(f), dz = Math.sin(f);
    const base = pos.length / 3;
    for (let s = 0; s < 2; s++) {
      const t = s * 0.52;
      const bx = px + dx * lean * t * t, bz = pz + dz * lean * t * t;
      for (const e of [-1, 1]) {
        pos.push(bx - dz * w * e * (1 - t * 0.55), h * t, bz + dx * w * e * (1 - t * 0.55));
        nor.push(dx * 0.3 - dz * e * 0.35, 0.9, dz * 0.3 + dx * e * 0.35);
      }
    }
    pos.push(px + dx * lean, h, pz + dz * lean);
    nor.push(dx * 0.4, 0.9, dz * 0.4);
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  return { pos, nor, idx };
}

export class Grass {
  constructor(scene, maps) {
    this.scene = scene;
    this.maps = maps;
    this.uniforms = { uField: { value: maps.field }, uMask: { value: maps.mask }, uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uRange: { value: 40 }, uBend: { value: new THREE.Vector4(0, 0, 0, 0) } };
    this.material = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    this.material.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', /* glsl */`#include <common>
${GROUND_GLSL}
attribute vec4 seed;
uniform float uTime, uRange;
uniform vec3 uCam;
uniform vec4 uBend;
varying vec3 vTone;`)
        .replace('#include <begin_vertex>', /* glsl */`
	float size = uRange * 2.0;
	vec2 c = seed.xy * size;
	c += floor( ( uCam.xz - c ) / size + 0.5 ) * size;
	vec4 F = fieldAt( c );
	vec4 M = maskAt( c );
	float dist = distance( c, uCam.xz );
	float keep = step( seed.w, M.a * M.a ) * ( 1.0 - smoothstep( uRange * 0.72, uRange, dist + seed.z * uRange * 0.12 ) );
	float hgt = ( 0.24 + 0.30 * vnoise( c * 0.13 ) + seed.z * 0.14 ) * mix( 0.55, 1.0, M.a ) * keep;
	float ca = cos( seed.z * 43.0 ), sa = sin( seed.z * 43.0 );
	vec3 lp = position;
	lp.xz = mat2( ca, -sa, sa, ca ) * lp.xz * ( 0.8 + seed.w * 0.5 ) * step( 0.001, keep );
	float bendK = lp.y * lp.y;
	vec2 wind = vec2( sin( uTime * 1.6 + c.x * 0.31 + c.y * 0.17 ), cos( uTime * 1.25 + c.y * 0.27 ) ) * 0.10 + vec2( sin( uTime * 5.0 + seed.z * 60.0 ) ) * 0.025;
	lp.xz += wind * bendK;
	// Halme weichen dem Spieler aus
	vec2 away = c - uBend.xy;
	float push2 = uBend.w * ( 1.0 - smoothstep( 0.0, 0.9, length( away ) ) );
	lp.xz += normalize( away + 0.001 ) * push2 * lp.y * 0.6;
	vec3 transformed = vec3( c.x + lp.x, F.z + lp.y * hgt * ( 1.0 - push2 * 0.6 ) - 0.02, c.y + lp.z );
	transformed.y += dot( vec2( -F.x, -F.y ) / max( F.w, 0.3 ), lp.xz );
	vTone = grassTone( c ) * mix( vec3( 0.052, 0.064, 0.022 ), vec3( 0.150, 0.172, 0.062 ), position.y ) * ( 0.85 + seed.z * 0.35 ) * mix( 0.75, 1.0, M.b );`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize( normal );');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTone;')
        .replace('#include <map_fragment>', 'diffuseColor.rgb = vTone;')
        // Beidseitig dieselbe, zum Himmel zeigende Normale
        .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;');
    };
  }

  configure(q) {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
    }
    const c = clump();
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(c.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(c.nor, 3));
    g.setIndex(c.idx);
    const rng = createRng(5);
    const seed = new Float32Array(q.grass * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = rng();
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 4));
    g.instanceCount = q.grass;
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.uniforms.uRange.value = q.grassRadius;
    this.scene.add(this.mesh);
  }

  update(dt, camera, height, actor) {
    const u = this.uniforms;
    u.uTime.value += dt;
    // Schwerpunkt vor die Kamera legen, damit weniger Büschel hinter dem Rücken liegen
    const f = camera.getWorldDirection(new THREE.Vector3());
    u.uCam.value.set(camera.position.x + f.x * u.uRange.value * 0.55, camera.position.y, camera.position.z + f.z * u.uRange.value * 0.55);
    this.mesh.visible = height < 60;
    u.uBend.value.set(actor?.x ?? 0, actor?.z ?? 0, 0, actor ? 1 : 0);
  }
}
