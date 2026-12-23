// Himmel, Sonnenstand, Tageszeit und daraus abgeleitete Beleuchtung samt Umgebungs-Map.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { clamp, createRng, lerp, smoothstep } from '../core/math.js';

const MAX_ELEVATION = 56 * (Math.PI / 180);
const HOURS_PER_SECOND = 1 / 55;            // eine Spielstunde dauert 55 Sekunden
const START = { zyklus: null, morgen: 7.1, mittag: 12.6, abend: 17.1, nacht: 22.5 };

export class Atmosphere {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.hour = 9;
    this.running = true;
    this.sunDir = new THREE.Vector3(0, 1, 0);
    this.lightDir = new THREE.Vector3(0, 1, 0);
    this.sunColor = new THREE.Color();
    this.exposure = 0.5;
    this.day = 1;
    this.lights = [];

    this.sky = new Sky();
    this.sky.scale.setScalar(3000);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    scene.add(this.sky);

    this.dome = this._dome();
    scene.add(this.dome);
    this.stars = this._stars();
    scene.add(this.stars);
    this.moon = this._moon();
    scene.add(this.moon);

    // Eigene kleine Szene für Umgebungsreflexion und Nebelfarbe
    this.envScene = new THREE.Scene();
    this.envSky = new Sky();
    this.envSky.scale.setScalar(100);
    this.envSky.material.uniforms.showSunDisc.value = 0;
    this.envSky.material.uniforms.cloudCoverage.value = 0;
    this.envScene.add(this.envSky);
    this.envGround = new THREE.Mesh(new THREE.SphereGeometry(40, 24, 12, 0, Math.PI * 2, Math.PI * 0.51, Math.PI * 0.49), new THREE.MeshBasicMaterial({ side: THREE.BackSide }));
    this.envScene.add(this.envGround);
    this.envNight = new THREE.Mesh(new THREE.SphereGeometry(45, 16, 12), new THREE.MeshBasicMaterial({ side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.envScene.add(this.envNight);
    this.cube = new THREE.WebGLCubeRenderTarget(64, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.cubeCam = new THREE.CubeCamera(0.1, 200, this.cube);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envTarget = null;
    this.envHour = -99;
    this.envAge = 0;
  }

  /** Nächtliches Himmelsblau mit hellerem Horizont, das der Sky-Shader nicht kennt. */
  _dome() {
    const m = new THREE.ShaderMaterial({
      side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { night: { value: 0 } },
      vertexShader: 'varying float y; void main(){ y=position.y; vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position*2000.0,1.0); gl_Position=p.xyww; }',
      fragmentShader: 'uniform float night; varying float y; void main(){ gl_FragColor=vec4(mix(vec3(0.022,0.034,0.062),vec3(0.004,0.008,0.021),smoothstep(-0.02,0.5,y))*night,1.0); }',
    });
    const o = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), m);
    o.frustumCulled = false;
    o.renderOrder = -9.5;
    return o;
  }

  _stars() {
    const rng = createRng(4);
    const n = 1400;
    const p = new Float32Array(n * 3), s = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const y = rng() ** 0.7, a = rng() * 6.283, r = Math.sqrt(1 - y * y);
      p.set([Math.cos(a) * r * 2500, y * 2500, Math.sin(a) * r * 2500], i * 3);
      s[i] = 1 + rng() ** 6 * 3;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('size', new THREE.BufferAttribute(s, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { night: { value: 0 } },
      vertexShader: 'attribute float size; varying float s; void main(){ s=size; vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.0); gl_Position=p.xyww; gl_PointSize=size*1.4; }',
      fragmentShader: 'uniform float night; varying float s; void main(){ float d=length(gl_PointCoord-0.5)*2.0; gl_FragColor=vec4(vec3(0.8,0.88,1.0)*(0.12+s*0.05)*night*max(0.0,1.0-d),1.0); }',
    });
    const o = new THREE.Points(g, m);
    o.frustumCulled = false;
    o.renderOrder = -9;
    return o;
  }

  _moon() {
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { dir: { value: new THREE.Vector3() }, night: { value: 0 } },
      vertexShader: `uniform vec3 dir; varying vec2 v; void main(){ v=position.xy; vec3 x=normalize(cross(vec3(0.0,1.0,0.0),dir)); vec3 y=cross(dir,x);
        vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*(dir*2000.0+(x*position.x+y*position.y)*130.0),1.0); gl_Position=p.xyww; }`,
      fragmentShader: `uniform float night; varying vec2 v; void main(){ float r=length(v)*2.0; float disc=smoothstep(0.34,0.32,r); float n=sin(v.x*31.0)*sin(v.y*27.0+v.x*9.0)*0.12;
        gl_FragColor=vec4(vec3(0.75,0.82,0.95)*(disc*(0.5+n)+0.05*pow(max(0.0,1.0-r),3.0))*night,1.0); }`,
    });
    const o = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m);
    o.frustumCulled = false;
    o.renderOrder = -8;
    return o;
  }

  /** Legt die Schattenkaskaden an: [[Halbausdehnung in m, Auflösung], ...]. */
  setCascades(list) {
    for (const l of this.lights) {
      this.scene.remove(l, l.target);
      l.dispose();
    }
    this.lights = list.map(([ext, res], i) => {
      const l = new THREE.DirectionalLight(0xffffff, 1);
      l.castShadow = true;
      l.shadow.mapSize.set(res, res);
      const c = l.shadow.camera;
      c.left = c.bottom = -ext;
      c.right = c.top = ext;
      c.near = 1;
      c.far = 420 + ext;
      const texel = (2 * ext) / res;
      l.shadow.bias = -0.00012 - texel * 0.0008;
      l.shadow.normalBias = 0.02 + texel * 1.6;
      l.shadow.radius = i === 0 ? 2.2 : 1.6;
      l.shadow.autoUpdate = false;
      l.userData = { ext, texel, age: 99, x: 1e9, z: 1e9, dir: new THREE.Vector3() };
      this.scene.add(l, l.target);
      return l;
    });
    this.frame = 0;
  }

  setMode(mode) {
    const h = START[mode];
    this.running = h === null || h === undefined;
    this.hour = this.running ? [7.4, 10.5, 14.5, 16.8][Math.floor(Math.random() * 4)] : h;
    this.envHour = -99;
  }

  update(dt, camera) {
    // Nachts läuft die Uhr schneller, damit Partien überwiegend bei Licht stattfinden
    if (this.running) this.hour = (this.hour + dt * HOURS_PER_SECOND * (this.hour > 20 || this.hour < 5 ? 2.4 : 1)) % 24;
    const a = ((this.hour - 6) / 12) * Math.PI;
    const s = Math.sin(a), c = Math.cos(a);
    this.sunDir.set(c * 0.92, s * Math.sin(MAX_ELEVATION), 0.38 + s * 0.25).normalize();
    const el = this.sunDir.y;
    this.day = smoothstep(-0.1, 0.14, el);

    const night = this.day < 0.35;
    if (night) this.lightDir.set(-this.sunDir.x, Math.max(0.35, -this.sunDir.y), -this.sunDir.z).normalize();
    else this.lightDir.copy(this.sunDir).setY(Math.max(this.sunDir.y, 0.035)).normalize();

    // Sonnenfarbe über die optische Weglänge der Atmosphäre
    const mass = 1 / (Math.max(el, 0.0) + 0.15 * Math.pow(93.885 - Math.acos(clamp(el, 0, 1)) * 57.296, -1.253));
    const air = Math.min(mass, 30);
    this.sunColor.setRGB(Math.exp(-0.028 * air), Math.exp(-0.062 * air), Math.exp(-0.135 * air));
    let power = 6.9 * smoothstep(-0.03, 0.13, el);
    if (night) {
      this.sunColor.setRGB(0.62, 0.76, 1);
      power = 0.62 * smoothstep(0.35, 0.1, this.day);
    }
    this.exposure = lerp(2.5, 0.5, smoothstep(-0.12, 0.3, el));
    this.sunPower = power;

    for (const mat of [this.sky.material, this.envSky.material]) {
      const u = mat.uniforms;
      u.sunPosition.value.copy(this.sunDir).multiplyScalar(450000);
      u.turbidity.value = lerp(5.5, 2.6, smoothstep(0, 0.5, el));
      u.rayleigh.value = lerp(2.4, 1.15, smoothstep(0, 0.45, el));
      u.mieCoefficient.value = 0.004;
      u.mieDirectionalG.value = 0.8;
    }
    const u = this.sky.material.uniforms;
    u.time.value += dt;
    u.cloudCoverage.value = 0.37;
    u.cloudDensity.value = 0.38;
    u.cloudSpeed.value = 0.000012;
    u.cloudScale.value = 0.00034;
    u.cloudElevation.value = 0.55;
    this.sky.position.copy(camera.position);
    this.dome.material.uniforms.night.value = 1 - this.day;
    this.stars.material.uniforms.night.value = 1 - this.day;
    this.moon.material.uniforms.night.value = 1 - this.day;
    this.moon.material.uniforms.dir.value.set(-this.sunDir.x, Math.max(0.35, -this.sunDir.y), -this.sunDir.z).normalize();

    this._shadows(dt, camera);
    this.envAge += dt;
    const dh = Math.abs(this.hour - this.envHour);
    if (dh > 0.6 || (dh > 0.045 && this.envAge > 3)) this._environment();
  }

  /** Kaskaden an Texeln einrasten; entfernte Kaskaden nur gelegentlich neu zeichnen. */
  _shadows(dt, camera) {
    this.frame++;
    const f = new THREE.Vector3();
    camera.getWorldDirection(f);
    f.y = 0;
    f.normalize();
    this.lights.forEach((l, i) => {
      const d = l.userData;
      l.color.copy(this.sunColor);
      l.intensity = this.sunPower;
      l.castShadow = this.sunPower > 0.02;
      d.age += dt;
      const cx = camera.position.x + f.x * d.ext * 0.55, cz = camera.position.z + f.z * d.ext * 0.55;
      const moved = Math.hypot(cx - d.x, cz - d.z);
      const due = i === 0 || (i === 1 ? this.frame % 2 === 0 : false) || d.age > (i === 1 ? 0.2 : 2.5) || moved > d.ext * 0.12;
      if (!due) return;
      if (i > 0) {
        d.age = 0;
      }
      d.x = cx;
      d.z = cz;
      const y = Math.min(camera.position.y, 60);
      // Rasterung in Lichtkoordinaten verhindert flimmernde Schattenkanten
      const right = new THREE.Vector3(0, 1, 0).cross(this.lightDir).normalize();
      const up = this.lightDir.clone().cross(right);
      const p = new THREE.Vector3(cx, y, cz);
      const pr = Math.round(p.dot(right) / d.texel) * d.texel, pu = Math.round(p.dot(up) / d.texel) * d.texel, pl = p.dot(this.lightDir);
      p.copy(right).multiplyScalar(pr).addScaledVector(up, pu).addScaledVector(this.lightDir, pl);
      l.target.position.copy(p);
      l.position.copy(p).addScaledVector(this.lightDir, 210 + d.ext * 0.4);
      l.updateMatrixWorld();
      l.target.updateMatrixWorld();
      l.shadow.needsUpdate = true;
    });
  }

  _environment() {
    this.envHour = this.hour;
    this.envAge = 0;
    const g = this.sunPower * 0.035 + 0.012;
    this.envGround.material.color.setRGB(0.36 * g * (0.5 + this.sunColor.r), 0.36 * g * (0.5 + this.sunColor.g), 0.26 * g * (0.5 + this.sunColor.b)).multiplyScalar(this.day > 0.35 ? 3.2 : 1);
    const n = 1 - this.day;
    // Tags hellen Wolken und Dunst das reine Himmelsblau auf, nachts bleibt ein schwaches Himmelsleuchten
    const w = this.day * (0.05 + 0.017 * this.sunPower);
    this.envNight.material.color.setRGB(0.028 * n + w * 1.2, 0.036 * n + w * 0.98, 0.056 * n + w * 0.6);
    const { renderer } = this;
    const auto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = true;
    this.cubeCam.update(renderer, this.envScene);
    renderer.autoClear = false;
    this.envTarget = this.pmrem.fromCubemap(this.cube.texture, this.envTarget);
    renderer.shadowMap.autoUpdate = auto;
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 1;
  }
}
