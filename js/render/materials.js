// Gemeinsame Materialien. Das Oberflächenmaterial erweitert MeshStandardMaterial um
// Textur-Arrays und Vertexdaten, sodass ganze Straßenzüge in einem Zeichenaufruf liegen.
import * as THREE from 'three';

/**
 * Kaskadierte Schatten: Alle gerichteten Lichter stellen dieselbe Sonne dar, jedes trägt nur
 * eine Kaskade. Der Austausch im Shader-Baustein gilt global für alle beleuchteten Materialien.
 */
export function installCascadedShadows() {
  const src = THREE.ShaderChunk.lights_fragment_begin;
  const a = src.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
  const b = src.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
  if (a < 0 || b < 0) throw new Error('Unerwarteter Three.js-Shaderbaustein: lights_fragment_begin');
  const sample = (i) => `getShadow( directionalShadowMap[ ${i} ], directionalLightShadows[ ${i} ].shadowMapSize, directionalLightShadows[ ${i} ].shadowIntensity, directionalLightShadows[ ${i} ].shadowBias, directionalLightShadows[ ${i} ].shadowRadius, vDirectionalShadowCoord[ ${i} ] )`;
  const edge = (i) => `max( abs( vDirectionalShadowCoord[ ${i} ].x - 0.5 ), abs( vDirectionalShadowCoord[ ${i} ].y - 0.5 ) ) * 2.0`;
  THREE.ShaderChunk.lights_fragment_begin = src.slice(0, a) + /* glsl */`
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
	getDirectionalLightInfo( directionalLights[ 0 ], directLight );
	#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
	if ( receiveShadow ) {
		float sunShadow = 1.0;
		float e0 = ${edge(0)};
		if ( e0 < 1.0 ) sunShadow = ${sample(0)};
		#if NUM_DIR_LIGHT_SHADOWS > 1
		if ( e0 > 0.86 ) {
			float s1 = 1.0;
			float e1 = ${edge(1)};
			if ( e1 < 1.0 ) s1 = ${sample(1)};
			#if NUM_DIR_LIGHT_SHADOWS > 2
			if ( e1 > 0.86 ) {
				float e2 = ${edge(2)};
				float s2 = e2 < 1.0 ? ${sample(2)} : 1.0;
				s2 = mix( s2, 1.0, smoothstep( 0.8, 1.0, e2 ) );
				s1 = mix( s1, s2, smoothstep( 0.86, 1.0, e1 ) );
			}
			#else
			s1 = mix( s1, 1.0, smoothstep( 0.8, 1.0, e1 ) );
			#endif
			sunShadow = mix( sunShadow, s1, smoothstep( 0.86, 1.0, e0 ) );
		}
		#else
		sunShadow = mix( sunShadow, 1.0, smoothstep( 0.8, 1.0, e0 ) );
		#endif
		directLight.color *= sunShadow;
	}
	#endif
	RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#endif

` + src.slice(b);

  // Himmelslicht leicht entsättigen: Streulicht vom Boden und von Wänden fehlt der Umgebungskarte
  const maps = THREE.ShaderChunk.lights_fragment_maps;
  const at = 'iblIrradiance += getIBLIrradiance( geometryNormal );';
  if (!maps.includes(at)) throw new Error('Unerwarteter Three.js-Shaderbaustein: lights_fragment_maps');
  const spec = 'radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );';
  THREE.ShaderChunk.lights_fragment_maps = maps.replace(spec, `${spec}
		radiance = mix( vec3( dot( radiance, vec3( 0.32, 0.5, 0.18 ) ) ) * vec3( 1.03, 1.0, 0.95 ), radiance, 0.62 );`).replace(at, `${at}
			iblIrradiance = mix( vec3( dot( iblIrradiance, vec3( 0.32, 0.5, 0.18 ) ) ) * vec3( 1.05, 1.0, 0.93 ), iblIrradiance, 0.42 );`);
}

/** Tangentenbasis aus Bildschirmableitungen – spart Tangentenattribute. */
export const TBN_GLSL = /* glsl */`
mat3 surfaceTBN( vec3 p, vec3 N, vec2 uv ) {
	vec3 q0 = dFdx( p ), q1 = dFdy( p );
	vec2 s0 = dFdx( uv ), s1 = dFdy( uv );
	vec3 a = cross( q1, N ), b = cross( N, q0 );
	vec3 T = a * s0.x + b * s1.x, B = a * s0.y + b * s1.y;
	float d = max( dot( T, T ), dot( B, B ) );
	float k = d == 0.0 ? 0.0 : inversesqrt( d );
	return mat3( T * k, B * k, N );
}`;

const VERT_PARS = /* glsl */`
#include <common>
attribute vec2 suv;
attribute vec4 tint;   // sRGB-Farbe, a = Anteil der Lackfarbe
attribute vec4 surf;   // Ebene, Rauheit, Metall, Verschattung
uniform vec3 uPaint;
varying vec2 vSuv;
varying vec3 vTint;
varying vec3 vSurf;
flat varying float vLayer;
`;

const VERT_MAIN = /* glsl */`
#include <begin_vertex>
vSuv = suv;
vTint = pow( tint.rgb, vec3( 2.2 ) ) * mix( vec3( 1.0 ), uPaint, tint.a );
vLayer = surf.x;
vSurf = vec3( surf.y / 128.0, surf.z / 255.0, surf.w / 255.0 );
`;

const FRAG_PARS = /* glsl */`
#include <common>
uniform highp sampler2DArray uAlbedo;
uniform highp sampler2DArray uNormal;
varying vec2 vSuv;
varying vec3 vTint;
varying vec3 vSurf;
flat varying float vLayer;
${TBN_GLSL}
`;

export class Materials {
  constructor(arrays) {
    this.arrays = arrays;
    this.surface = this.createSurface();
    this.glass = new THREE.MeshStandardMaterial({
      color: 0x9fb4b8, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.32, envMapIntensity: 1.6, depthWrite: false,
    });
  }

  /** Neue Variante des Oberflächenmaterials (gleiches Programm, eigene Lackfarbe). */
  createSurface({ paint = 0xffffff, side = THREE.FrontSide } = {}) {
    const m = new THREE.MeshStandardMaterial({ side });
    m.userData.paint = { value: new THREE.Color(paint) };
    const { albedo, normal } = this.arrays;
    m.onBeforeCompile = (s) => {
      s.uniforms.uAlbedo = { value: albedo };
      s.uniforms.uNormal = { value: normal };
      s.uniforms.uPaint = m.userData.paint;
      s.vertexShader = s.vertexShader.replace('#include <common>', VERT_PARS).replace('#include <begin_vertex>', VERT_MAIN);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', FRAG_PARS)
        .replace('#include <map_fragment>', /* glsl */`
	vec4 texA = texture( uAlbedo, vec3( vSuv, vLayer ) );
	vec4 texN = texture( uNormal, vec3( vSuv, vLayer ) );
	diffuseColor.rgb *= texA.rgb * vTint;`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp( texA.a * vSurf.x, 0.05, 1.0 );')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = clamp( texN.a + vSurf.y, 0.0, 1.0 );')
        .replace('#include <normal_fragment_maps>', /* glsl */`
	vec3 mapN = vec3( texN.xy * 2.0 - 1.0, 0.0 );
	mapN.z = sqrt( max( 0.0, 1.0 - dot( mapN.xy, mapN.xy ) ) );
	normal = normalize( surfaceTBN( - vViewPosition, normal, vSuv ) * mapN );`)
        .replace('#include <aomap_fragment>', /* glsl */`
	float occ = vSurf.z * texN.b;
	reflectedLight.indirectDiffuse *= occ;
	reflectedLight.indirectSpecular *= occ * occ;`);
    };
    m.customProgramCacheKey = () => 'surface';
    return m;
  }
}
