// Gelände: Kacheln mit drei Detailstufen, Bodenmaterial mit Schichtmischung, Straßen und Markierungen.
import * as THREE from 'three';
import { CELL, N } from '../sim/world/heightfield.js';
import { HALF, LAYER as L } from '../config.js';
import { MASK } from '../sim/world/world.js';

const CHUNK = 32;                    // Zellen je Kachel (64 m)
const CHUNKS = (N - 1) / CHUNK;
const STEPS = [1, 2, 4];

/** Gemeinsame GLSL-Funktionen, damit Gras und Boden dieselbe Grundfarbe haben. */
export const GROUND_GLSL = /* glsl */`
uniform sampler2D uField;            // Normale xz, Höhe
uniform sampler2D uMask;             // Erde, Sand, Verschattung, Grasdichte
vec4 fieldAt( vec2 p ) { return texture2D( uField, ( ( p + ${HALF}.0 ) / ${CELL}.0 + 0.5 ) / ${N}.0 ); }
vec4 maskAt( vec2 p ) { return texture2D( uMask, ( p + ${HALF}.0 ) / ${MASK}.0 ); }
float hash12( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
float vnoise( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( hash12( i ), hash12( i + vec2( 1, 0 ) ), f.x ), mix( hash12( i + vec2( 0, 1 ) ), hash12( i + vec2( 1, 1 ) ), f.x ), f.y ); }
vec3 grassTone( vec2 p ) {
	float a = vnoise( p * 0.021 ) * 0.6 + vnoise( p * 0.083 ) * 0.4;
	float b = vnoise( p * 0.011 + 40.0 );
	return mix( mix( vec3( 0.86, 0.93, 0.68 ), vec3( 1.24, 1.10, 0.74 ), smoothstep( 0.3, 0.75, a ) ), vec3( 0.80, 0.96, 0.74 ), smoothstep( 0.55, 0.9, b ) * 0.6 );
}
`;

const half = THREE.DataUtils.toHalfFloat;

function floatTexture(data, size, wrap = THREE.ClampToEdgeWrapping) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.HalfFloatType);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = wrap;
  t.needsUpdate = true;
  return t;
}

function byteTexture(data, size) {
  const t = new THREE.DataTexture(data, size, size);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Karten der Welt als GPU-Texturen (Höhe/Normalen, Masken, Straßenabstände). */
export function createWorldMaps(world) {
  const f = world.field;
  const field = new Uint16Array(N * N * 4);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const at = (a, b) => f.data[Math.min(N - 1, Math.max(0, b)) * N + Math.min(N - 1, Math.max(0, a))];
      const nx = (at(i - 1, j) - at(i + 1, j)) / (2 * CELL), nz = (at(i, j - 1) - at(i, j + 1)) / (2 * CELL);
      const k = 1 / Math.sqrt(nx * nx + nz * nz + 1);
      const o = (j * N + i) * 4;
      field[o] = half(nx * k);
      field[o + 1] = half(nz * k);
      field[o + 2] = half(at(i, j));
      field[o + 3] = half(k);
    }
  }
  const n = MASK * MASK;
  const road = new Uint16Array(n * 4), kind = new Uint8Array(n * 4);
  const lut = new Map();
  const h = (v) => {                   // Halbgenauigkeit mit kleinem Zwischenspeicher
    const q = Math.round(v * 256) / 256;
    let r = lut.get(q);
    if (r === undefined) lut.set(q, r = half(q));
    return r;
  };
  for (let i = 0; i < n; i++) {
    const d = Math.max(-30, Math.min(30, world.roadSide[i]));
    const ph = (world.roadAlong[i] / 8) * Math.PI * 2;
    road[i * 4] = h(d);
    road[i * 4 + 1] = h(Math.abs(d));
    road[i * 4 + 2] = h(Math.cos(ph));
    road[i * 4 + 3] = h(Math.sin(ph));
    const type = Math.abs(d) < 20 ? world.roadType[i] : 0;
    kind[i * 4] = type === 1 ? 255 : 0;
    kind[i * 4 + 1] = type === 2 ? 255 : 0;
    kind[i * 4 + 2] = Math.min(255, world.roadSecond[i] * 10);
    kind[i * 4 + 3] = 255;
  }
  return { field: floatTexture(field, N), mask: byteTexture(world.groundMask, MASK), road: floatTexture(road, MASK), kind: byteTexture(kind, MASK) };
}

const FRAG_PARS = /* glsl */`
#include <common>
${GROUND_GLSL}
uniform highp sampler2DArray uAlbedo;
uniform highp sampler2DArray uNormal;
uniform sampler2D uRoad, uKind;
varying vec3 vWorld;
vec3 gCol; float gRough; vec2 gNor; float gCav;
void addLayer( float layer, vec2 uv, vec2 dx, vec2 dy, float w, vec3 tint ) {
	vec4 a = textureGrad( uAlbedo, vec3( uv, layer ), dx, dy );
	vec4 n = textureGrad( uNormal, vec3( uv, layer ), dx, dy );
	gCol += a.rgb * tint * w;
	gRough += a.a * w;
	gNor += ( n.xy * 2.0 - 1.0 ) * w;
	gCav += n.b * w;
}
`;

const FRAG_MAP = /* glsl */`
	vec2 P = vWorld.xz;
	vec2 dPx = dFdx( P ), dPy = dFdy( P );
	vec4 F = fieldAt( P );
	vec4 M = maskAt( P );
	vec3 WN = normalize( vec3( F.x, max( F.w, 0.05 ), F.y ) );
	float n1 = vnoise( P * 0.37 ), n2 = vnoise( P * 1.7 );
	float rough01 = n1 * 0.65 + n2 * 0.35;

	vec4 R = texture2D( uRoad, ( P + ${HALF}.0 ) / ${MASK}.0 );
	vec4 K = texture2D( uKind, ( P + ${HALF}.0 ) / ${MASK}.0 );
	float d = R.y, town = K.r, path = K.g, cross2 = K.b * 25.5;

	float wRoad = ( 1.0 - path ) * ( 1.0 - smoothstep( 3.32 + ( rough01 - 0.5 ) * 0.35 * ( 1.0 - town ), 3.42 + ( rough01 - 0.5 ) * 0.5 * ( 1.0 - town ), d ) );
	float wWalk = town * ( 1.0 - path ) * ( 1.0 - smoothstep( 5.36, 5.42, d ) ) * ( 1.0 - wRoad );
	float wRock = smoothstep( 0.80, 0.70, WN.y + ( rough01 - 0.5 ) * 0.12 );
	wRock = max( wRock, smoothstep( 62.0, 80.0, vWorld.y + rough01 * 14.0 ) * 0.85 );
	float wSand = smoothstep( 0.35, 0.65, M.g + ( rough01 - 0.5 ) * 0.35 );
	float wDirt = smoothstep( 0.32, 0.68, M.r + ( rough01 - 0.5 ) * 0.5 );
	wDirt = max( wDirt, path * ( 1.0 - smoothstep( 0.32, 0.62, abs( d - 0.85 ) + ( rough01 - 0.5 ) * 0.4 ) ) );
	wDirt = max( wDirt, path * ( 1.0 - smoothstep( 1.7, 2.3, d ) ) * 0.45 );
	float left = 1.0;
	float a0 = wRoad; left -= a0;
	float a1 = wWalk * left; left -= a1;
	float a2 = wRock * left; left -= a2;
	float a3 = wSand * left; left -= a3;
	float a4 = wDirt * left; left -= a4;
	float a5 = max( left, 0.0 );

	gCol = vec3( 0.0 ); gRough = 0.0; gNor = vec2( 0.0 ); gCav = 0.0;
	float zd = length( vViewPosition );
	float farMix = smoothstep( 14.0, 60.0, zd );
	if ( a5 > 0.004 ) {
		vec3 tone = grassTone( P );
		vec2 u = P / 3.0, v = mat2( 0.8, -0.6, 0.6, 0.8 ) * P / 11.0;
		addLayer( ${L.GRASS}.0, u, dPx / 3.0, dPy / 3.0, a5 * ( 1.0 - farMix * 0.55 ), tone );
		addLayer( ${L.GRASS}.0, v, mat2( 0.8, -0.6, 0.6, 0.8 ) * dPx / 11.0, mat2( 0.8, -0.6, 0.6, 0.8 ) * dPy / 11.0, a5 * farMix * 0.55, tone );
	}
	if ( a4 > 0.004 ) addLayer( ${L.DIRT}.0, P / 3.0, dPx / 3.0, dPy / 3.0, a4, vec3( 0.92 + n1 * 0.2 ) );
	if ( a3 > 0.004 ) {
		float wet = smoothstep( 0.75, 0.05, vWorld.y + n1 * 0.12 );
		addLayer( ${L.SAND}.0, P / 3.4, dPx / 3.4, dPy / 3.4, a3, vec3( mix( 1.0, 0.55, wet ) ) );
		gRough -= a3 * wet * 0.45;
	}
	if ( a2 > 0.004 ) {
		vec2 sx = vec2( vWorld.z, vWorld.y ) / 5.0, sz = vec2( vWorld.x, vWorld.y ) / 5.0;
		vec3 b = pow( abs( WN ), vec3( 3.0 ) ); b /= b.x + b.y + b.z;
		vec3 q0 = dFdx( vWorld ) / 5.0, q1 = dFdy( vWorld ) / 5.0;
		vec3 rt = vec3( 0.88 + n1 * 0.28 );
		if ( b.x > 0.05 ) addLayer( ${L.ROCK}.0, sx, q0.zy, q1.zy, a2 * b.x, rt );
		if ( b.y > 0.05 ) addLayer( ${L.ROCK}.0, P / 5.0, q0.xz, q1.xz, a2 * b.y, rt );
		if ( b.z > 0.05 ) addLayer( ${L.ROCK}.0, sz, q0.xy, q1.xy, a2 * b.z, rt );
	}
	if ( a0 > 0.004 ) {
		float patchy = vnoise( P * 0.16 + 9.0 );
		addLayer( ${L.ASPHALT}.0, P / 3.0, dPx / 3.0, dPy / 3.0, a0, vec3( 0.82 + patchy * 0.36 ) );
		// Ausgefahrene Spuren, Mittellinie und Randlinien
		float aa = fwidth( R.x ) + 0.012;
		float track = 1.0 - 0.13 * ( 1.0 - smoothstep( 0.2, 0.55, abs( d - 1.65 ) ) );
		gCol *= mix( 1.0, track, a0 );
		float clearX = smoothstep( 5.2, 6.4, cross2 );
		float dash = smoothstep( -0.05, 0.1, R.z );
		float mid = ( 1.0 - smoothstep( 0.06, 0.06 + aa, abs( R.x ) ) ) * dash * step( d, 1.6 );
		float rim = ( 1.0 - smoothstep( 0.05, 0.05 + aa, abs( d - 3.05 ) ) ) * ( 1.0 - town );
		float paint = max( mid, rim ) * clearX * a0 * smoothstep( 0.18, 0.5, n2 * 0.6 + n1 * 0.5 ) * 0.85;
		gCol = mix( gCol, vec3( 0.62, 0.61, 0.57 ), paint );
		gRough = mix( gRough, 0.55, paint );
	}
	if ( a1 > 0.004 ) {
		addLayer( ${L.PAVING}.0, P / 2.2, dPx / 2.2, dPy / 2.2, a1, vec3( 1.0 ) );
		float curb = 1.0 - smoothstep( 0.12, 0.15, abs( d - 3.55 ) );
		gCol = mix( gCol, vec3( 0.36, 0.35, 0.33 ), curb * a1 * 0.8 );
		gCol *= 1.0 - 0.45 * a1 * ( 1.0 - smoothstep( 0.0, 0.05, abs( d - 3.41 ) ) );
	}
	// Bodenverdeckung unter Bäumen und an Wänden sowie großflächige Helligkeitswechsel
	float macro = 0.88 + 0.24 * vnoise( P * 0.031 + 7.0 );
	gCol *= macro * mix( 1.0, M.b, 0.35 );
	gCol *= mix( vec3( 1.0 ), vec3( 0.42, 0.55, 0.5 ), smoothstep( 0.0, -3.0, vWorld.y ) );
	diffuseColor.rgb = gCol;
`;

export class Terrain {
  constructor(scene, world, maps, arrays) {
    this.group = new THREE.Group();
    scene.add(this.group);
    this.material = new THREE.MeshStandardMaterial();
    this.material.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, {
        uField: { value: maps.field }, uMask: { value: maps.mask }, uRoad: { value: maps.road }, uKind: { value: maps.kind }, uAlbedo: { value: arrays.albedo }, uNormal: { value: arrays.normal },
      });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWorld;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorld = position;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', FRAG_PARS)
        .replace('#include <map_fragment>', FRAG_MAP)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp( gRough, 0.2, 1.0 );')
        .replace('#include <normal_fragment_maps>', /* glsl */`
	float flatten2 = 1.0 - smoothstep( 40.0, 160.0, zd ) * 0.7;
	vec3 wn = normalize( WN + vec3( gNor.x, 0.0, gNor.y ) * flatten2 );
	normal = normalize( ( viewMatrix * vec4( wn, 0.0 ) ).xyz );`)
        .replace('#include <aomap_fragment>', /* glsl */`
	float occ = M.b * gCav;
	reflectedLight.indirectDiffuse *= occ;
	reflectedLight.indirectSpecular *= occ * occ;`);
    };
    this.index = STEPS.map((s) => this._indices(CHUNK / s));
    this.chunks = [];
    for (let cj = 0; cj < CHUNKS; cj++) for (let ci = 0; ci < CHUNKS; ci++) this._chunk(world.field, ci, cj);
    this.lod = [130, 300];
  }

  _indices(n) {
    const idx = [];
    const w = n + 1;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const a = j * w + i;
        idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
      }
    }
    // Schürzen verdecken Spalten zwischen verschiedenen Detailstufen
    const base = w * w;
    const rim = [];
    for (let i = 0; i <= n; i++) rim.push(i);
    for (let j = 1; j <= n; j++) rim.push(j * w + n);
    for (let i = n - 1; i >= 0; i--) rim.push(n * w + i);
    for (let j = n - 1; j >= 1; j--) rim.push(j * w);
    for (let k = 0; k < rim.length; k++) {
      const m = (k + 1) % rim.length;
      idx.push(rim[k], rim[m], base + k, rim[m], base + m, base + k);
    }
    return { attr: new THREE.BufferAttribute(new Uint16Array(idx), 1), rim };
  }

  _chunk(field, ci, cj) {
    const levels = STEPS.map((step, l) => {
      const n = CHUNK / step;
      const { attr, rim } = this.index[l];
      const count = (n + 1) * (n + 1) + rim.length;
      const pos = new Float32Array(count * 3), nor = new Int8Array(count * 4);
      let o = 0;
      const put = (i, j, drop) => {
        const x = (ci * CHUNK + i * step) * CELL - HALF, z = (cj * CHUNK + j * step) * CELL - HALF;
        const nn = field.normal(x, z);
        pos.set([x, field.height(x, z) - drop, z], o * 3);
        nor.set([nn.x * 127, nn.y * 127, nn.z * 127, 0], o * 4);
        o++;
      };
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) put(i, j, 0);
      for (const r of rim) put(r % (n + 1), Math.floor(r / (n + 1)), step * 0.9);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
      g.setIndex(attr);
      g.computeBoundingSphere();
      return g;
    });
    const mesh = new THREE.Mesh(levels[0], this.material);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.userData = { levels, x: (ci + 0.5) * CHUNK * CELL - HALF, z: (cj + 0.5) * CHUNK * CELL - HALF };
    this.group.add(mesh);
    this.chunks.push(mesh);
  }

  update(camera) {
    const { x, y, z } = camera.position;
    const lift = Math.max(0, y - 60) * 0.6;
    for (const m of this.chunks) {
      const d = Math.hypot(m.userData.x - x, m.userData.z - z) + lift;
      const g = m.userData.levels[d < this.lod[0] ? 0 : d < this.lod[1] ? 1 : 2];
      if (m.geometry !== g) m.geometry = g;
    }
  }
}
