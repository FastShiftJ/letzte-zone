// Bildnachbearbeitung über EffectComposer:
// Welt (HDR + Tiefe) → Umgebungsverdeckung → Nebel/Lichtstrahlen → Waffe → Bloom → Farbkorrektur → Kantenglättung.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }';

const DEPTH_GLSL = /* glsl */`
uniform sampler2D tDepth;
uniform vec2 uNearFar;
uniform vec2 uTan;      // Tangens der halben Öffnungswinkel
float linearDepth( float d ) { return uNearFar.x * uNearFar.y / ( uNearFar.y - d * ( uNearFar.y - uNearFar.x ) ); }
vec3 viewPos( vec2 uv, float z ) { return vec3( ( uv * 2.0 - 1.0 ) * uTan * z, - z ); }
`;

const quadMaterial = (uniforms, fragmentShader, defines = {}) => new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader, defines, depthTest: false, depthWrite: false });

/** Umgebungsverdeckung nur aus der Tiefe, halbe Auflösung (Horizontabtastung auf einer Spirale). */
function aoMaterial(samples, shared) {
  return quadMaterial({ tDepth: shared.tDepth, uNearFar: shared.uNearFar, uTan: shared.uTan, uSize: { value: new THREE.Vector2() } }, /* glsl */`
varying vec2 vUv;
uniform vec2 uSize;
${DEPTH_GLSL}
void main() {
	float raw = texture2D( tDepth, vUv ).r;
	float z = linearDepth( raw );
	if ( raw >= 1.0 || z > 140.0 ) { gl_FragColor = vec4( 1.0, min( z, 6000.0 ), 0.0, 1.0 ); return; }
	vec2 px = 1.0 / uSize;
	vec3 p = viewPos( vUv, z );
	float zl = linearDepth( texture2D( tDepth, vUv - vec2( px.x, 0.0 ) ).r ), zr = linearDepth( texture2D( tDepth, vUv + vec2( px.x, 0.0 ) ).r );
	float zd = linearDepth( texture2D( tDepth, vUv - vec2( 0.0, px.y ) ).r ), zu = linearDepth( texture2D( tDepth, vUv + vec2( 0.0, px.y ) ).r );
	vec3 dx = abs( zl - z ) < abs( zr - z ) ? p - viewPos( vUv - vec2( px.x, 0.0 ), zl ) : viewPos( vUv + vec2( px.x, 0.0 ), zr ) - p;
	vec3 dy = abs( zd - z ) < abs( zu - z ) ? p - viewPos( vUv - vec2( 0.0, px.y ), zd ) : viewPos( vUv + vec2( 0.0, px.y ), zu ) - p;
	vec3 n = normalize( cross( dx, dy ) );
	float radius = 1.15;
	vec2 span = clamp( radius / ( uTan * z ) * 0.5, px * 2.0, vec2( 0.12 ) );
	float noise = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
	float sum = 0.0;
	for ( int i = 0; i < SAMPLES; i ++ ) {
		float t = ( float( i ) + 0.5 ) / float( SAMPLES );
		float a = ( float( i ) * 2.399963 ) + noise * 6.2831853;
		vec2 uv = vUv + vec2( cos( a ), sin( a ) ) * span * t;
		vec3 d = viewPos( uv, linearDepth( texture2D( tDepth, uv ).r ) ) - p;
		float l2 = dot( d, d );
		float f = max( 0.0, 1.0 - l2 / ( radius * radius ) );
		sum += f * max( 0.0, dot( n, d ) / sqrt( l2 + 1e-4 ) - 0.12 - z * 0.0012 );
	}
	float ao = clamp( 1.0 - sum * 2.6 / float( SAMPLES ), 0.0, 1.0 );
	ao = mix( ao, 1.0, smoothstep( 80.0, 140.0, z ) );
	gl_FragColor = vec4( ao, min( z, 6000.0 ), 0.0, 1.0 );
}`, { SAMPLES: samples });
}

const blurMaterial = () => quadMaterial({ tAo: { value: null }, uDir: { value: new THREE.Vector2() } }, /* glsl */`
varying vec2 vUv;
uniform sampler2D tAo;
uniform vec2 uDir;
void main() {
	vec2 c = texture2D( tAo, vUv ).rg;
	float s = c.r, w = 1.0;
	for ( int i = 1; i <= 3; i ++ ) {
		for ( int k = -1; k <= 1; k += 2 ) {
			vec2 t = texture2D( tAo, vUv + uDir * float( i * k ) ).rg;
			float q = exp( - float( i * i ) * 0.12 ) * max( 0.0, 1.0 - abs( t.g - c.g ) / ( 0.06 * c.g + 0.05 ) );
			s += t.r * q;
			w += q;
		}
	}
	gl_FragColor = vec4( s / w, c.g, 0.0, 1.0 );
}`);

/** Lichtstrahlen: Himmelsmaske radial zur Sonne hin verwischen (Viertelauflösung). */
const raysMaterial = (shared) => quadMaterial({ tDepth: shared.tDepth, uSunUv: { value: new THREE.Vector2() }, uAspect: { value: 1 } }, /* glsl */`
varying vec2 vUv;
uniform sampler2D tDepth;
uniform vec2 uSunUv;
uniform float uAspect;
void main() {
	vec2 d = ( uSunUv - vUv ) / 22.0;
	float noise = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
	vec2 uv = vUv + d * noise;
	float s = 0.0, w = 1.0, t = 0.0;
	for ( int i = 0; i < 22; i ++ ) {
		vec2 q = clamp( uv, 0.001, 0.999 );
		vec2 g = ( q - uSunUv ) * vec2( uAspect, 1.0 );
		s += step( 0.99999, texture2D( tDepth, q ).r ) * exp( - dot( g, g ) * 9.0 ) * w;
		t += w;
		w *= 0.955;
		uv += d;
	}
	gl_FragColor = vec4( s / t );
}`);

const compositeMaterial = (shared) => quadMaterial({
  tColor: { value: null }, tDepth: shared.tDepth, uNearFar: shared.uNearFar, uTan: shared.uTan,
  tAo: { value: null }, uAo: { value: 0 }, tRays: { value: null }, uRays: { value: new THREE.Color(0, 0, 0) },
  tSky: { value: null }, uView: { value: new THREE.Matrix3() }, uEye: { value: new THREE.Vector3() },
  uSun: { value: new THREE.Vector3() }, uSunColor: { value: new THREE.Color() }, uFog: { value: new THREE.Vector3(0.0009, 0.03, 0) }, uTime: { value: 0 }, uUnder: { value: 0 }, uDay: { value: 1 },
}, /* glsl */`
varying vec2 vUv;
uniform sampler2D tColor, tAo, tRays;
uniform samplerCube tSky;
uniform float uAo, uTime, uUnder, uDay;
uniform vec3 uRays, uEye, uSun, uSunColor, uFog;
uniform mat3 uView;
${DEPTH_GLSL}
/** Staucht extreme Himmelshelligkeit rund um die Sonne, damit Gegenlicht nicht das ganze Bild überstrahlt. */
vec3 soften( vec3 c, float knee, float room ) {
	float m = max( c.r, max( c.g, c.b ) );
	return m <= knee ? c : c * ( knee + ( m - knee ) / ( 1.0 + ( m - knee ) / room ) ) / m;
}
void main() {
	vec3 col = texture2D( tColor, vUv ).rgb;
	float raw = texture2D( tDepth, vUv ).r;
	if ( raw >= 1.0 ) col = soften( col, 1.0, 5.0 );
	float z = linearDepth( raw );
	vec3 vp = viewPos( vUv, z );
	float dist = length( vp );
	vec3 dir = uView * ( vp / dist );
	if ( uAo > 0.0 && raw < 1.0 ) {
		float ao = mix( 1.0, texture2D( tAo, vUv ).r, uAo );
		// Mehrfachstreuung: helle Flächen verlieren weniger Licht als dunkle
		vec3 albedo = clamp( col * 0.6, 0.0, 0.7 );
		col *= mix( vec3( ao ), vec3( 1.0 ), albedo * ( 1.0 - ao ) );
	}
	if ( uUnder > 0.5 ) {
		float f = 1.0 - exp( - min( dist, 300.0 ) * 0.11 );
		col = mix( col * vec3( 0.45, 0.8, 0.85 ), vec3( 0.02, 0.11, 0.13 ) * ( 0.06 + uDay * 1.6 ), f );
	} else {
		// Exponentieller Höhennebel, analytisch entlang des Sehstrahls integriert
		float far = raw >= 1.0 ? 2600.0 : dist;
		float k = dir.y * far * uFog.y;
		float h = exp( - max( uEye.y, 0.0 ) * uFog.y ) * ( abs( k ) > 1e-3 ? ( 1.0 - exp( - k ) ) / k : 1.0 );
		float f = 1.0 - exp( - uFog.x * far * h );
		if ( raw >= 1.0 ) f *= 0.55;
		vec3 sky = textureLod( tSky, vec3( dir.x, max( dir.y, 0.03 ) + 0.02, dir.z ), 2.5 ).rgb;
		sky = soften( sky, 0.7, 0.7 );
		float glow = pow( max( dot( dir, uSun ), 0.0 ), 8.0 );
		sky = mix( sky, vec3( dot( sky, vec3( 0.3, 0.5, 0.2 ) ) ) * vec3( 1.04, 1.0, 0.95 ), 0.35 );
		col = mix( col, sky * 0.86 + uSunColor * glow * 0.018, clamp( f, 0.0, 1.0 ) );
	}
	col += uRays * texture2D( tRays, vUv ).r;
	gl_FragColor = vec4( min( col, vec3( 40.0 ) ), 1.0 );
}`);

/** Zeichnet die Welt samt Tiefe und setzt Verdeckung, Nebel und das Waffenmodell zusammen. */
class WorldPass extends Pass {
  constructor(view) {
    super();
    this.view = view;
    this.shared = { tDepth: { value: null }, uNearFar: { value: new THREE.Vector2() }, uTan: { value: new THREE.Vector2() } };
    this.quad = new FullScreenQuad();
    this.blur = blurMaterial();
    this.rays = raysMaterial(this.shared);
    this.composite = compositeMaterial(this.shared);
    this.targets = [];
  }

  configure(q) {
    this.q = q;
    this.ao?.dispose();
    this.ao = q.ao ? aoMaterial(q.ao, this.shared) : null;
    if (this.width) this.setSize(this.width, this.height);
  }

  setSize(w, h) {
    this.width = w;
    this.height = h;
    for (const t of this.targets) t.dispose();
    const depth = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthTexture: depth });
    const half = { type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false };
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1);
    this.aoA = new THREE.WebGLRenderTarget(hw, hh, half);
    this.aoB = new THREE.WebGLRenderTarget(hw, hh, half);
    this.raysRt = new THREE.WebGLRenderTarget(Math.max(1, w >> 2), Math.max(1, h >> 2), { depthBuffer: false });
    this.targets = [this.rt, this.aoA, this.aoB, this.raysRt];
    this.shared.tDepth.value = depth;
  }

  _quad(renderer, material, target) {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
  }

  render(renderer, writeBuffer) {
    const { scene, camera, viewScene, atmosphere } = this.view;
    const { shared, composite } = this;
    renderer.setRenderTarget(this.rt);
    renderer.clear(true, true, true);
    renderer.render(scene, camera);

    const t = Math.tan((camera.fov * Math.PI) / 360);
    shared.uTan.value.set(t * camera.aspect, t);
    shared.uNearFar.value.set(camera.near, camera.far);
    const cu = composite.uniforms;
    if (this.ao) {
      this.ao.uniforms.uSize.value.set(this.aoA.width, this.aoA.height);
      this._quad(renderer, this.ao, this.aoA);
      this.blur.uniforms.tAo.value = this.aoA.texture;
      this.blur.uniforms.uDir.value.set(1 / this.aoA.width, 0);
      this._quad(renderer, this.blur, this.aoB);
      this.blur.uniforms.tAo.value = this.aoB.texture;
      this.blur.uniforms.uDir.value.set(0, 1 / this.aoA.height);
      this._quad(renderer, this.blur, this.aoA);
    }
    cu.tAo.value = this.aoA.texture;
    cu.uAo.value = this.ao ? 1 : 0;

    // Sonnenposition auf dem Bildschirm
    const s = atmosphere.lightDir.clone().multiplyScalar(1000).add(camera.position).project(camera);
    const front = atmosphere.lightDir.dot(camera.getWorldDirection(new THREE.Vector3()));
    const strength = this.q.rays && front > 0.1 && atmosphere.day > 0.3 ? Math.min(1, (front - 0.1) * 2) * Math.max(0, 1.5 - Math.max(Math.abs(s.x), Math.abs(s.y))) : 0;
    if (strength > 0.01) {
      this.rays.uniforms.uSunUv.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5);
      this.rays.uniforms.uAspect.value = camera.aspect;
      this._quad(renderer, this.rays, this.raysRt);
    }
    cu.tRays.value = this.raysRt.texture;
    cu.uRays.value.copy(atmosphere.sunColor).multiplyScalar(strength * atmosphere.sunPower * 0.03);
    cu.tColor.value = this.rt.texture;
    cu.tSky.value = atmosphere.cube.texture;
    cu.uView.value.setFromMatrix4(camera.matrixWorld);
    cu.uEye.value.copy(camera.position);
    cu.uSun.value.copy(atmosphere.lightDir);
    cu.uSunColor.value.copy(atmosphere.sunColor).multiplyScalar(atmosphere.sunPower);
    cu.uDay.value = atmosphere.day;
    cu.uUnder.value = this.view.underwater ? 1 : 0;
    cu.uFog.value.set(this.view.fogDensity, 0.021, 0);
    this._quad(renderer, composite, writeBuffer);

    if (this.view.showViewmodel) {
      renderer.clearDepth();
      const auto = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false;
      renderer.render(viewScene, this.view.viewCamera);
      renderer.shadowMap.autoUpdate = auto;
    }
    this.needsSwap = true;
  }
}

/** Belichtung, ACES-Tonwertkurve, Farbkorrektur, Vignette, Schadens- und Zonentönung, Korn. */
class GradePass extends Pass {
  constructor() {
    super();
    this.material = quadMaterial({
      tDiffuse: { value: null }, uExposure: { value: 1 }, uTime: { value: 0 }, uHurt: { value: 0 }, uLow: { value: 0 }, uZone: { value: 0 }, uFade: { value: 0 }, uScope: { value: 0 }, uAspect: { value: 1 }, uFlash: { value: 0 },
    }, /* glsl */`
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform float uExposure, uTime, uHurt, uLow, uZone, uFade, uAspect, uFlash;
// Angepasste ACES-Kurve (RRT + ODT) nach Stephen Hill
vec3 aces( vec3 c ) {
	c = mat3( 0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777 ) * c;
	c = ( c * ( c + 0.0245786 ) - 0.000090537 ) / ( c * ( 0.983729 * c + 0.4329510 ) + 0.238081 );
	return clamp( mat3( 1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602 ) * c, 0.0, 1.0 );
}
float hash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
void main() {
	vec2 c = vUv - 0.5;
	float r2 = dot( c, c );
	vec3 col = texture2D( tDiffuse, vUv ).rgb;
	if ( uHurt > 0.02 ) {
		vec2 o = c * r2 * uHurt * 0.05;
		col.r = texture2D( tDiffuse, vUv - o ).r;
		col.b = texture2D( tDiffuse, vUv + o ).b;
	}
	col = aces( col * uExposure / 0.6 + uFlash );
	col = pow( col, vec3( 1.0 / 2.2 ) );
	// Farbkorrektur: leichter Kontrast, kühle Schatten, warme Lichter
	float l = dot( col, vec3( 0.2126, 0.7152, 0.0722 ) );
	col = mix( vec3( l ), col, 0.9 );
	col = mix( col, col * col * ( 3.0 - 2.0 * col ), 0.22 );
	col += vec3( -0.004, 0.0, 0.006 ) * ( 1.0 - l ) * ( 1.0 - l ) + vec3( 0.016, 0.006, -0.014 ) * l * l;
	col *= 1.0 - smoothstep( 0.16, 0.75, r2 * ( 1.0 + uHurt * 0.6 ) ) * 0.42;
	float edge = smoothstep( 0.06, 0.5, r2 );
	col = mix( col, vec3( l ) * vec3( 0.95, 0.86, 0.86 ), uLow * 0.65 );
	col = mix( col, vec3( 0.42, 0.02, 0.02 ), edge * uHurt * 0.75 );
	col = mix( col, vec3( 0.20, 0.34, 0.62 ) * ( 0.35 + l ), uZone * ( 0.22 + edge * 0.4 ) );
	col += ( hash( gl_FragCoord.xy + fract( uTime ) * 311.0 ) - 0.5 ) * 0.018;
	gl_FragColor = vec4( mix( col, vec3( 0.0 ), uFade ), 1.0 );
}`);
    this.quad = new FullScreenQuad(this.material);
  }

  render(renderer, writeBuffer, readBuffer) {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }
}

export class PostProcessing {
  constructor(view) {
    this.view = view;
    this.renderer = view.renderer;
    this.world = new WorldPass(view);
    this.grade = new GradePass();
  }

  configure(q) {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.composer?.dispose();
    for (const p of [this.bloom, this.aa]) p?.dispose();
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.setPixelRatio(1);
    this.world.configure(q);
    this.composer.addPass(this.world);
    this.bloom = null;
    if (q.bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.16, 0.55, 2.4);
      this.composer.addPass(this.bloom);
    }
    this.composer.addPass(this.grade);
    this.aa = q.aa === 'smaa' ? new SMAAPass() : new FXAAPass();
    this.composer.addPass(this.aa);
    this.setSize();
  }

  setSize() {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.composer.setSize(size.x, size.y);
  }

  render(dt) {
    const u = this.grade.material.uniforms;
    const { atmosphere, tint } = this.view;
    u.uExposure.value = atmosphere.exposure;
    u.uTime.value += dt;
    u.uHurt.value = tint.hurt;
    u.uLow.value = tint.low;
    u.uZone.value = tint.zone;
    u.uFade.value = tint.fade;
    u.uFlash.value = tint.flash;
    if (this.bloom) this.bloom.threshold = 1.15 / atmosphere.exposure;
    this.composer.render(dt);
  }
}
