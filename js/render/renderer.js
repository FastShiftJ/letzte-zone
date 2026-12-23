// Darstellung: verbindet alle Grafikmodule, liest ausschließlich den Spielzustand und reagiert auf Ereignisse.
import * as THREE from 'three';
import { clamp, damp } from '../core/math.js';
import { settings } from '../core/settings.js';
import { makeHit } from '../sim/world/colliders.js';
import { Characters } from './characters.js';
import { Effects } from './effects.js';
import { Grass } from './grass.js';
import { installCascadedShadows, Materials } from './materials.js';
import { PostProcessing } from './postprocessing.js';
import { QUALITY } from './quality.js';
import { Atmosphere } from './sky.js';
import { StaticWorld } from './staticWorld.js';
import { createWorldMaps, Terrain } from './terrain.js';
import { createHoleTexture, createLeafAtlas, createParticleAtlas, createSurfaceArrays, createWaterTexture } from './textures.js';
import { Vegetation } from './vegetation.js';
import { ViewModel } from './viewmodel.js';
import { Water } from './water.js';
import { weaponModels } from './weaponModels.js';
import { BusView, LootView, PingView, VehiclesView, ZoneView } from './worldObjects.js';

const HIT = makeHit();

export class View {
  constructor(canvas) {
    const context = canvas.getContext('webgl2', { antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance' });
    if (!context) throw new Error('WEBGL2');
    this.renderer = new THREE.WebGLRenderer({ canvas, context, antialias: false, powerPreference: 'high-performance' });
    this.renderer.autoClear = false;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    installCascadedShadows();
    this.scene = new THREE.Scene();
    this.scene.matrixWorldAutoUpdate = true;
    this.camera = new THREE.PerspectiveCamera(80, 1, 0.16, 5200);
    this.camera.rotation.order = 'YXZ';
    this.tint = { hurt: 0, low: 0, zone: 0, fade: 0, flash: 0 };
    this.fogDensity = 0.0006;
    this.underwater = false;
    this.showViewmodel = false;
    this.scale = 1;
    this.frustum = new THREE.Frustum();
    this.time = 0;
    this.ema = 16;
    this.hold = 0;
    this.stats = { calls: 0, triangles: 0 };
  }

  /** Baut alle Ressourcen auf; progress(anteil, text) gibt dem Browser Luft zum Zeichnen. */
  async build(world, progress) {
    this.world = world;
    const { renderer, scene } = this;
    const q = QUALITY[settings.get('quality')];
    const aniso = Math.min(q.anisotropy, renderer.capabilities.getMaxAnisotropy());
    const arrays = await createSurfaceArrays(aniso, (k) => progress(k * 0.45, 'Materialien werden erzeugt'));
    this.arrays = arrays;
    this.materials = new Materials(arrays);
    await progress(0.48, 'Himmel und Licht');
    this.atmosphere = new Atmosphere(renderer, scene);
    const maps = this.maps = createWorldMaps(world);
    await progress(0.55, 'Gelände wird vernetzt');
    this.terrain = new Terrain(scene, world, maps, arrays);
    this.water = new Water(scene, maps, createWaterTexture());
    await progress(0.65, 'Gebäude werden zusammengesetzt');
    this.buildings = new StaticWorld(scene, world, this.materials);
    await progress(0.75, 'Bäume werden gepflanzt');
    const atlas = createLeafAtlas();
    this.vegetation = new Vegetation(renderer, scene, world, this.materials, atlas);
    this.grass = new Grass(scene, maps);
    await progress(0.84, 'Ausrüstung wird gefertigt');
    const particles = createParticleAtlas();
    this.characters = new Characters(scene, world, this.materials);
    this.loot = new LootView(scene, this.materials);
    this.vehicles = new VehiclesView(scene, world, this.materials);
    this.bus = new BusView(scene, this.materials);
    this.zone = new ZoneView(scene);
    this.pings = new PingView(scene);
    this.effects = new Effects(scene, world, particles, createHoleTexture());
    this.viewmodel = new ViewModel(this.materials);
    this.viewScene = this.viewmodel.scene;
    this.viewCamera = this.viewmodel.camera;
    const guns = weaponModels();
    this.grenades = Array.from({ length: 10 }, () => {
      const m = new THREE.Mesh(guns.frag.full, this.materials.surface);
      m.visible = false;
      m.castShadow = true;
      scene.add(m);
      return m;
    });
    this.post = new PostProcessing(this);
    await progress(0.94, 'Shader werden übersetzt');
    this.applyQuality();
  }

  applyQuality() {
    const q = this.q = QUALITY[settings.get('quality')];
    this.scale = 1;
    this.atmosphere.setCascades(q.cascades);
    this.grass.configure(q);
    this.effects.configure(q);
    const aniso = Math.min(q.anisotropy, this.renderer.capabilities.getMaxAnisotropy());
    for (const t of [this.arrays.albedo, this.arrays.normal]) {
      if (t.anisotropy !== aniso) { t.anisotropy = aniso; t.needsUpdate = true; }
    }
    this._size();
    this.post.configure(q);
    // Lichterzahl hat sich geändert: Materialien neu übersetzen
    this.scene.traverse((o) => { if (o.material) for (const m of [o.material].flat()) m.needsUpdate = true; });
  }

  _size() {
    const w = window.innerWidth, h = window.innerHeight;
    // Kleine Bildschirme mit hoher Pixeldichte dürfen feiner rechnen, solange das Punktbudget der Stufe reicht
    const small = Math.min(2, Math.sqrt((this.q.maxPixelRatio ** 2 * 900000) / (w * h)));
    const max = Math.max(this.q.maxPixelRatio, small);
    this.renderer.setPixelRatio(Math.min(Math.max(window.devicePixelRatio || 1, this.q.minPixelRatio || 0), max) * this.scale);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
  }

  resize() {
    if (!this.q) return;
    this._size();
    this.post.setSize();
  }

  /** Übersetzt Shader und lädt Texturen vorab, damit das Spiel ohne Ruckler beginnt. */
  async warmup() {
    const hidden = [], culled = [];
    // Ohne Umgebungslicht und Handmodell entstünden andere Programmvarianten als später im Spiel
    this.atmosphere.update(0, this.camera);
    this.viewmodel.prepare(this.scene.environment);
    // Auch Waffen und Heilmittel in der Hand: Sie werden unter eigenem Licht und damit eigenen Programmen gezeichnet
    for (const scene of [this.scene, this.viewScene]) {
      scene.traverse((o) => {
        if (!o.visible) { o.visible = true; hidden.push(o); }
        if (o.isMesh && o.frustumCulled) { o.frustumCulled = false; culled.push(o); }
      });
    }
    // Programme hängen vom Ausgabeformat ab: im HDR-Ziel übersetzen, dann ein vollständiges Probebild
    this.renderer.setRenderTarget(this.post.world.rt);
    await this.renderer.compileAsync(this.scene, this.camera);
    await this.renderer.compileAsync(this.viewScene, this.viewCamera);
    this.renderer.setRenderTarget(null);
    // Winziges Bild: Es geht nur um Programme, Texturen und Puffer, nicht um Bildpunkte
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(96, 54, false);
    this.post.setSize();
    this.showViewmodel = true;
    this.post.render(1 / 60);
    this.showViewmodel = false;
    this.resize();
    for (const o of hidden) o.visible = false;
    for (const o of culled) o.frustumCulled = true;
  }

  startMatch(match) {
    this.match = match;
    this.characters.reset(match);
    this.vehicles.reset(match);
    this.loot.reset(match);
    this.effects.reset();
    this.buildings.resetGlass();
    for (const g of match.world.glass) if (g.broken) this.buildings.breakGlass(g.id);
    this.vegetation.last.set(1e9, 0, 0);
    this._bind(match);
  }

  _bind(match) {
    const { events: ev } = match;
    const { characters: ch, effects: fx, viewmodel: vm } = this;
    const own = (e) => this.firstPerson && (e.actor || e.target) === this.subject;
    const at = new THREE.Vector3(), dir = new THREE.Vector3();
    ev.on('shot', (e) => {
      ch.onEvent('shot', e);
      const mine = own(e);
      if (mine) vm.onEvent('shot', e);
      const d = Math.hypot(e.x - this.camera.position.x, e.z - this.camera.position.z);
      if (d > 420) return;
      dir.set(e.dir.x, e.dir.y, e.dir.z);
      if (mine) this._projectMuzzle(at);
      else if (!ch.muzzle(e.actor, at)) at.set(e.x, e.y - 0.1, e.z).addScaledVector(dir, 0.7);
      fx.muzzleFlash(at, dir, e.kind, mine);
      fx.shotOffset(match, e.actor, at);
      if (d < 26 && e.kind !== 'sniper') {
        const right = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
        fx.eject(at.clone().addScaledVector(dir, mine ? -0.22 : -0.5).addScaledVector(right, 0.03), right, new THREE.Vector3(0, 1, 0), e.kind);
      }
    });
    ev.on('roster', () => ch.reset(match));
    for (const t of ['punch', 'hit', 'kill']) ev.on(t, (e) => ch.onEvent(t, e));
    for (const t of ['punch', 'jump', 'land', 'throw', 'hit']) ev.on(t, (e) => { if (own(e)) vm.onEvent(t, e); });
    ev.on('hit', (e) => fx.bodyHit(e));
    ev.on('impact', (e) => { if (Math.hypot(e.x - this.camera.position.x, e.z - this.camera.position.z) < 240) fx.impact(e); });
    ev.on('explosion', (e) => fx.explosion(e));
    ev.on('land', (e) => fx.landing(e));
    ev.on('glass', (e) => { this.buildings.breakGlass(e.pane.id); fx.glass(e); });
  }

  /** Rechnet die Mündung vom Sichtfeld der Waffenszene in das der Weltkamera um. */
  _projectMuzzle(out) {
    const { viewmodel: vm, camera } = this;
    if (!vm.muzzle(out)) {
      camera.getWorldDirection(out).multiplyScalar(0.8).add(camera.position);
      return;
    }
    const inv = camera.quaternion.clone().invert();
    out.sub(camera.position).applyQuaternion(inv);
    const k = Math.tan((camera.fov * Math.PI) / 360) / Math.tan((vm.camera.fov * Math.PI) / 360);
    out.x *= k;
    out.y *= k;
    out.applyQuaternion(camera.quaternion).add(camera.position);
  }

  /**
   * Ein Bild vorbereiten. cam = { x, y, z, yaw, pitch, roll, fov, firstPerson, subject, look, scoped }
   */
  update(dt, alpha, cam) {
    const { camera, match, q } = this;
    this.time += dt;
    this.firstPerson = cam.firstPerson;
    this.subject = cam.subject;
    camera.position.set(cam.x, cam.y, cam.z);
    camera.rotation.set(cam.pitch, cam.yaw, cam.roll || 0);
    if (camera.fov !== cam.fov || camera.aspect !== this.aspect) {
      camera.fov = cam.fov;
      this.aspect = camera.aspect;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));

    const { atmosphere } = this;
    atmosphere.update(dt, camera);
    const ground = this.world.field.height(clamp(cam.x, -510, 510), clamp(cam.z, -510, 510));
    this.underwater = cam.y < -0.02;
    this.fogDensity = damp(this.fogDensity, 0.00042 + (1 - atmosphere.day) * 0.0005, 1, dt);
    const zoom = cam.fov < 45 ? 80 / cam.fov : 1;
    const lodQ = zoom > 1 ? { ...q, lod0: q.lod0 * Math.min(zoom, 3), lod1: Math.min(q.lod1 * Math.min(zoom, 3), 360), actorFar: q.actorFar * 1.5 } : q;
    this.terrain.update(camera);
    this.water.update(dt, camera);
    this.buildings.update(camera, q.detail * Math.min(zoom, 2.5), atmosphere.day, this.time);
    this.vegetation.update(dt, camera, lodQ, this.frustum);
    this.grass.update(dt, camera, cam.y - ground, cam.subject?.mode === 'ground' ? cam.subject : null);
    if (match) {
      match.nightFactor = atmosphere.day;
      this.characters.update(dt, alpha, camera, lodQ, this.frustum, cam.subject?.id, cam.firstPerson);
      this.vehicles.update(alpha, camera, lodQ, this.frustum);
      this.bus.update(dt, alpha, match.bus);
      this.loot.update(dt, camera, Math.min(q.detail, 95), atmosphere.exposure);
      this.zone.update(dt, match.zone, atmosphere.exposure);
      this.pings.update(match, cam.team ?? 0, atmosphere.exposure);
      this.effects.update(dt, match, camera, atmosphere);
      this._grenades(alpha);
    }
    const a = cam.subject;
    this.showViewmodel = !!(cam.firstPerson && a && a.alive && a.mode === 'ground' && !a.swimming && !a.reviving && !cam.scoped);
    if (this.showViewmodel) {
      this.sunT = (this.sunT || 0) - dt;
      if (this.sunT <= 0) {
        this.sunT = 0.12;
        const d = atmosphere.lightDir;
        this.world.grid.raycast(cam.x, cam.y, cam.z, d.x, d.y, d.z, 90, HIT);
        this.sunlit = HIT.t >= 90;
        this.indoor = this.world.isIndoors(cam.x, cam.y, cam.z);
      }
      this.viewmodel.update(dt, a, camera, cam.look, atmosphere, this.sunlit, this.indoor, this.scene);
    }
  }

  _grenades(alpha) {
    const list = this.match.combat.grenades;
    const guns = weaponModels();
    this.grenades.forEach((m, i) => {
      const g = list[i];
      m.visible = !!g;
      if (!g) return;
      const geo = guns[g.kind].full;
      if (m.geometry !== geo) m.geometry = geo;
      m.position.set(g.x + (g.vx || 0) * alpha / 60, g.y + 0.04, g.z + (g.vz || 0) * alpha / 60);
      m.rotation.set(g.t * 9, g.t * 5, 0);
    });
  }

  render(dt) {
    this.renderer.info.reset();
    this.post.render(dt);
    this.stats.calls = this.renderer.info.render.calls;
    this.stats.triangles = this.renderer.info.render.triangles;
  }

  /** Dynamische Auflösung: hält die Bildrate, ohne sichtbar zu pumpen. */
  adapt(ms, dt) {
    this.ema += (Math.min(ms, 120) - this.ema) * 0.05;
    this.hold += dt;
    if (!settings.get('autoResolution') || this.hold < 2.2) return;
    const old = this.scale;
    if (this.ema > 19.5) this.scale = Math.max(0.55, this.scale * 0.88);
    else if (this.ema < 17.2 && this.scale < 1) this.scale = Math.min(1, this.scale * 1.06);
    if (Math.abs(old - this.scale) > 0.01) {
      this.hold = 0;
      this.resize();
    }
  }
}
