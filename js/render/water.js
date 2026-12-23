// Meer und Fluss: eine große Fläche auf Meereshöhe mit animierten Wellennormalen, Fresnel-Reflexion,
// tiefenabhängiger Farbe und Uferschaum.
import * as THREE from 'three';
import { GROUND_GLSL } from './terrain.js';

export class Water {
  constructor(scene, maps, waves) {
    const g = new THREE.PlaneGeometry(9000, 9000, 24, 24).rotateX(-Math.PI / 2);
    this.uTime = { value: 0 };
    const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.07, metalness: 0, ior: 1.333, transparent: true, side: THREE.DoubleSide });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uField: { value: maps.field }, uMask: { value: maps.mask }, uWaves: { value: waves }, uTime: this.uTime });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWorld;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorld = ( modelMatrix * vec4( position, 1.0 ) ).xyz;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\n${GROUND_GLSL}\nuniform sampler2D uWaves;\nuniform float uTime;\nvarying vec3 vWorld;`)
        .replace('#include <map_fragment>', /* glsl */`
	vec2 P = vWorld.xz;
	float inside = step( max( abs( P.x ), abs( P.y ) ), 511.0 );
	float ground = mix( -14.0, fieldAt( clamp( P, -511.0, 511.0 ) ).z, inside );
	float depth = max( 0.0, - ground );
	float zd = length( vViewPosition );
	vec4 w0 = texture2D( uWaves, P / 7.0 + vec2( 0.021, 0.013 ) * uTime );
	vec4 w1 = texture2D( uWaves, mat2( 0.8, 0.6, -0.6, 0.8 ) * P / 17.0 - vec2( 0.012, 0.017 ) * uTime );
	vec4 w2 = texture2D( uWaves, P / 71.0 + vec2( -0.003, 0.004 ) * uTime );
	float open = smoothstep( 0.2, 5.0, depth );
	vec2 slope = ( ( w0.xy - 0.5 ) * 0.30 * exp( - zd * 0.010 ) + ( w1.xy - 0.5 ) * 0.30 * exp( - zd * 0.0045 ) + ( w2.xy - 0.5 ) * 0.22 ) * mix( 0.35, 1.0, open );
	vec3 shallow = vec3( 0.085, 0.145, 0.105 ), deep = vec3( 0.008, 0.032, 0.036 );
	diffuseColor.rgb = mix( shallow, deep, 1.0 - exp( - depth * 0.42 ) );
	float edge = depth - ( w1.a - 0.4 ) * 0.22 - sin( uTime * 0.7 + P.x * 0.11 + P.y * 0.07 ) * 0.06;
	float foam = ( 1.0 - smoothstep( 0.0, 0.34, edge ) ) * smoothstep( 0.15, 0.65, w0.a + 0.25 );
	float crest = smoothstep( 0.72, 0.95, w1.a * 0.6 + w0.a * 0.5 ) * open * 0.25;
	foam = clamp( foam * 0.85 + crest, 0.0, 1.0 );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.78 ), foam );
	diffuseColor.a = max( smoothstep( 0.0, 0.12, depth ) * ( 0.42 + 0.56 * ( 1.0 - exp( - depth * 0.55 ) ) ), foam * 0.8 );`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix( 0.10 + smoothstep( 30.0, 700.0, zd ) * 0.2, 0.8, foam );')
        .replace('#include <normal_fragment_maps>', /* glsl */`
	vec3 wn = normalize( vec3( slope.x, 1.0, slope.y ) );
	normal = normalize( ( viewMatrix * vec4( wn, 0.0 ) ).xyz ) * ( gl_FrontFacing ? 1.0 : -1.0 );
	// Unter flachem Winkel dürfen Wellen nicht vom Betrachter wegkippen
	float nv = dot( normal, normalize( vViewPosition ) );
	if ( nv < 0.02 ) normal = normalize( normal + normalize( vViewPosition ) * ( 0.02 - nv ) );
	nonPerturbedNormal = normal;`);
    };
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 1;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  update(dt, camera) {
    this.uTime.value += dt;
    this.mesh.position.set(Math.round(camera.position.x / 50) * 50, 0, Math.round(camera.position.z / 50) * 50);
  }
}
