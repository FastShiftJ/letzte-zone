// Partikel auf der GPU: Ringpuffer mit Startwerten, Flugbahn und Alterung rechnet der Vertexshader.
import * as THREE from 'three';

const VERT = /* glsl */`
attribute vec4 pStart;    // Position, Startzeit
attribute vec4 pVel;      // Geschwindigkeit, Lebensdauer
attribute vec4 pShape;    // Größe Anfang, Größe Ende, Schwerkraft, Luftwiderstand
attribute vec4 pColor;
attribute vec4 pMisc;     // Atlasfeld x, y, Drehung, Streckung entlang der Flugbahn
uniform float time;
varying vec2 vUv; varying vec4 vColor; varying float vAge;
void main() {
	float t = time - pStart.w;
	float age = t / pVel.w;
	if ( age < 0.0 || age >= 1.0 ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); return; }
	float k = pShape.w;
	float s = k > 0.001 ? ( 1.0 - exp( - k * t ) ) / k : t;
	vec3 p = pStart.xyz + pVel.xyz * s + vec3( 0.0, -0.5 * pShape.z * t * t, 0.0 );
	float size = mix( pShape.x, pShape.y, 1.0 - ( 1.0 - age ) * ( 1.0 - age ) );
	vec4 mv = viewMatrix * vec4( p, 1.0 );
	vec2 c = position.xy;
	if ( pMisc.w > 0.0 ) {
		vec3 v = ( viewMatrix * vec4( pVel.xyz * exp( - k * t ) + vec3( 0.0, - pShape.z * t, 0.0 ), 0.0 ) ).xyz;
		vec2 d = normalize( v.xy + 1e-5 );
		vec2 o = d * c.y * ( size + length( v.xy ) * pMisc.w ) + vec2( - d.y, d.x ) * c.x * size;
		mv.xy += o;
	} else {
		float a = pMisc.z * ( 1.0 + age * 0.7 );
		mv.xy += mat2( cos( a ), sin( a ), - sin( a ), cos( a ) ) * c * size;
	}
	gl_Position = projectionMatrix * mv;
	vUv = ( pMisc.xy + clamp( c + 0.5, 0.01, 0.99 ) ) * 0.5;
	vColor = pColor;
	vAge = age;
}`;

const FRAG = (additive) => /* glsl */`
uniform sampler2D atlas; uniform vec3 light; uniform float gain;
varying vec2 vUv; varying vec4 vColor; varying float vAge;
void main() {
	vec4 t = texture2D( atlas, vUv );
	float fade = ${additive ? '( 1.0 - vAge * vAge )' : 'smoothstep( 0.0, 0.08, vAge ) * ( 1.0 - vAge ) * ( 1.0 - vAge * 0.3 )'};
	float a = t.a * vColor.a * fade;
	if ( a < 0.004 ) discard;
	gl_FragColor = ${additive ? 'vec4( vColor.rgb * a * gain, 1.0 )' : 'vec4( vColor.rgb * t.rgb * light, a )'};
}`;

class System {
  constructor(max, additive, atlas, scene) {
    this.max = max;
    this.next = 0;
    this.lo = max;
    this.hi = 0;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.attrs = ['pStart', 'pVel', 'pShape', 'pColor', 'pMisc'].map((n) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(n, a);
      return a;
    });
    this.attrs[0].array.fill(-1000);
    g.instanceCount = max;
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG(additive), transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { time: { value: 0 }, atlas: { value: atlas }, light: { value: new THREE.Color(1, 1, 1) }, gain: { value: 1 } },
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 9 : 8;
    scene.add(this.mesh);
  }

  add(time, p, v, life, s0, s1, gravity, drag, color, alpha, tx, ty, rot, stretch) {
    const i = this.next;
    this.next = (i + 1) % this.max;
    const [a, b, c, d, e] = this.attrs;
    a.setXYZW(i, p.x, p.y, p.z, time);
    b.setXYZW(i, v.x, v.y, v.z, life);
    c.setXYZW(i, s0, s1, gravity, drag);
    d.setXYZW(i, color[0], color[1], color[2], alpha);
    e.setXYZW(i, tx, ty, rot, stretch);
    this.lo = Math.min(this.lo, i);
    this.hi = Math.max(this.hi, i);
  }

  flush(time) {
    this.material.uniforms.time.value = time;
    if (this.hi < this.lo) return;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(this.lo * 4, (this.hi - this.lo + 1) * 4);
      a.needsUpdate = true;
    }
    this.lo = this.max;
    this.hi = -1;
  }
}

export class Particles {
  constructor(scene, atlas) {
    this.time = 0;
    this.smoke = new System(1400, false, atlas, scene);
    this.fire = new System(1000, true, atlas, scene);
    this.scale = 1;
  }

  /** Anzahl nach Grafikstufe. */
  n(count) {
    return Math.max(1, Math.round(count * this.scale));
  }

  puff(p, v, o = {}) {
    const { life = 1, size = 0.2, grow = 3, gravity = -0.1, drag = 1.5, color = [0.6, 0.58, 0.54], alpha = 0.5 } = o;
    this.smoke.add(this.time, p, v, life, size, size * grow, gravity, drag, color, alpha, 0, 0, Math.random() * 6.28, 0);
  }

  chip(p, v, o = {}) {
    const { life = 0.8, size = 0.03, color = [0.5, 0.48, 0.45], gravity = 9.8 } = o;
    this.smoke.add(this.time, p, v, life, size, size, gravity, 0.4, color, 1.6, 1, 1, Math.random() * 6.28, 0);
  }

  spark(p, v, o = {}) {
    const { life = 0.35, size = 0.014, color = [1, 0.62, 0.22], gravity = 9.8, power = 6, stretch = 0.018 } = o;
    this.fire.add(this.time, p, v, life, size, size * 0.4, gravity, 1.4, color, power, 1, 0, 0, stretch);
  }

  glow(p, o = {}) {
    const { life = 0.06, size = 0.5, grow = 1.3, color = [1, 0.66, 0.3], power = 7, tile = [0, 1], vel = { x: 0, y: 0, z: 0 } } = o;
    this.fire.add(this.time, p, vel, life, size, size * grow, 0, 0.6, color, power, tile[0], tile[1], Math.random() * 6.28, 0);
  }

  update(dt, light, exposure) {
    this.time += dt;
    this.smoke.material.uniforms.light.value.copy(light);
    this.fire.material.uniforms.gain.value = 0.5 / exposure;
    this.smoke.flush(this.time);
    this.fire.flush(this.time);
  }
}
