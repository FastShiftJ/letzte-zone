// Anwendung: verbindet Welt, Sitzung, Darstellung, Oberfläche, Ton und Eingabe in einer Hauptschleife.
import { AIR } from './config.js';
import { clamp, damp, wrapAngle } from './core/math.js';
import { Input } from './core/input.js';
import { settings } from './core/settings.js';
import { AudioEngine } from './audio/audio.js';
import { Soundscape } from './audio/soundscape.js';
import { CameraRig } from './cameraRig.js';
import { Party } from './net/party.js';
import { cleanCode } from './net/room.js';
import { LocalSession } from './net/session.js';
import { renderIcons } from './render/icons.js';
import { View } from './render/renderer.js';
import { Actor } from './sim/actor.js';
import { GUN_SLOTS } from './sim/inventory.js';
import { Match } from './sim/match.js';
import { World } from './sim/world/world.js';
import { makeHit } from './sim/world/colliders.js';
import { Hud } from './ui/hud.js';
import { InventoryPanel } from './ui/inventoryPanel.js';
import { Menu } from './ui/menu.js';
import { BigMap } from './ui/minimap.js';
import { NameTags } from './ui/nameTags.js';
import { TouchControls } from './ui/touch.js';
import { bakeWorldMap } from './ui/worldMap.js';

const HIT = makeHit();
const $ = (id) => document.getElementById(id);

export class App {
  constructor(canvas) {
    this.canvas = canvas;
    this.view = new View(canvas);
    this.state = 'laden';                      // laden | lobby | spiel | ergebnis
    this.paused = false;
    this.time = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.stance = 0;
    this.shoulder = false;
    this.vehicleShoulder = true;
    this.frames = 0;
    this.fpsT = 0;
    this.fps = '';
  }

  async load(progress) {
    this.world = await World.create((k, text) => progress(k * 0.3, text));
    await this.view.build(this.world, (k, text) => progress(0.3 + k * 0.55, text));
    const icons = renderIcons(this.view.renderer, this.view.materials);
    await progress(0.88, 'Karte wird gezeichnet');
    const map = bakeWorldMap(this.world);
    this.rig = new CameraRig(this.world);
    this.input = new Input(this.canvas);
    this.audio = new AudioEngine();
    this.sound = new Soundscape(this.audio, this.world);
    this.hud = new Hud($('hud'), icons, map, this.world);
    this.touch = new TouchControls($('touch'), this.canvas, this.input, () => this.pause());
    this.hud.onTap = (a) => this._press(a);
    this.hud.onEmote = (i) => this._emote(i);
    const close = () => { if (this.inventory.open || this.map.open) this._togglePanel(); };
    this.inventory = new InventoryPanel($('inventory'), icons, (a) => this.session?.act(a), close);
    this.map = new BigMap($('map'), map, this.world, (x, z) => this.session?.act({ type: 'ping', x, z }), close);
    this.party = new Party(this.world);
    this.names = new NameTags($('names'));
    this.menu = new Menu($('menu'), this.party, {
      start: () => this.start(),
      again: () => this.start(),
      resume: () => this.resume(),
      quit: () => { this.party.quit(); this.lobby(); },
      spectate: () => this.spectate(),
      nameChanged: () => { this.names.rename(this.hero, settings.get('name')); this.party.updateMe(); },
      colorChanged: (c) => { this._heroColor(c); this.party.updateMe(); },
      host: () => this.party.host(),
      join: (code) => this.party.join(code),
      leave: () => { this.party.leave(); this._address(); this._partyChanged(); },
      enter: () => { this.audio.start(); this.party.enter(); },
      captureKey: (fn) => { this.input.capture = fn; },
      click: () => { this.audio.start(); this.audio.ui(); },
    });
    this._bindInput();
    this._bindParty();
    settings.on('change', ({ name }) => {
      if (name === 'quality') { this.view.applyQuality(); if (this.match) this.view.viewmodel.setColor(settings.get('color')); }
      if (name === 'autoResolution') { this.view.scale = 1; this.view.resize(); }
      if (name === 'daytime' && this.state === 'lobby') this.view.atmosphere.setMode(settings.get('daytime'));
    });
    addEventListener('resize', () => this.view.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'spiel') {
        // Ein Tab im Hintergrund rechnet nicht weiter: gemeinsame Partien lieber sauber verlassen als alle warten lassen
        if (this.party.active) this._abandon();
        else this.pause();
      }
      this.audio.suspend(document.hidden);
    });
    this._backdrop();
    await progress(0.94, 'Shader werden übersetzt');
    await this.view.warmup();
    await progress(1, 'Bereit');
    this.lobby();
    // Einladungslink: gleich verbinden
    const code = cleanCode(new URLSearchParams(location.search).get('room'));
    if (code.length === 4) this.party.join(code);
    this.last = performance.now();
    requestAnimationFrame((t) => this._frame(t));
  }

  // ---------------------------------------------------------------- Zustände

  /** Standbild für die Lobby: eine Partie, die nicht läuft, mit ausgerüsteter Hauptfigur. */
  _backdrop() {
    const m = new Match(this.world, { mode: 'solo', difficulty: 'normal', players: 1, playerName: '', color: settings.get('color'), seed: 11 });
    const a = m.player;
    const { x, z, yaw } = this._heroSpot();
    a.mode = 'ground';
    a.grounded = true;
    a.x = a.px = x;
    a.z = a.pz = z;
    a.y = a.py = this.world.groundY(x, z);
    a.yaw = a.pyaw = yaw;
    a.inv.weapons[0] = { kind: 'ar', count: 1, rarity: 3, mag: 30 };
    a.inv.active = 0;
    a.inv.vest = { kind: 'vest2', count: 1, durability: 160 };
    a.inv.helmet = { kind: 'helmet1', count: 1, durability: 80 };
    a.inv.backpack = { kind: 'pack2', count: 1 };
    m.bus.active = false;
    this.hero = a;
    this.match = null;
    this.lineup = null;
    this.view.startMatch(m);
    this.view.atmosphere.setMode(settings.get('daytime'));
    this.heroMatch = m;
  }

  // ---------------------------------------------------------------- Mehrspieler

  _bindParty() {
    const { party } = this;
    party.on('change', () => this._partyChanged());
    party.on('start', ({ session, scene }) => {
      this._begin(session, scene);
      // Mausfang und Ton erlaubt der Browser nur nach einer Eingabe
      if (this.input.touch) return;
      if (navigator.userActivation?.isActive) { this.input.lock(); return; }
      this.paused = true;
      this.input.enabled = false;
      this.menu.enter();
    });
    party.on('stop', () => { if (this.state === 'spiel') this.lobby(); });
    party.on('notice', ({ text }) => { if (this.state === 'spiel') this.hud.notice(text); });
    party.on('lost', ({ text, host }) => {
      this._address();
      if (this.state !== 'spiel') { this._partyChanged(); return; }
      // Der Gastgeber behält seine Partie, für alle anderen ist sie zu Ende
      if (host) this.hud.notice(text);
      else this.lobby();
    });
    addEventListener('pagehide', () => party.leave());
    // Zurück aus dem Zwischenspeicher des Browsers: Die Verbindung ist dann bereits beendet
    addEventListener('pageshow', (e) => { if (e.persisted && this.state === 'lobby') this._partyChanged(); });
  }

  _abandon() {
    const host = this.party.role === 'host';
    this.party.leave();
    this.party.error = host ? 'Du hast den Tab gewechselt. Damit ist der Raum geschlossen und die Partie beendet.' : 'Du hast den Tab gewechselt und damit den Raum verlassen. Mit „Beitreten“ kommst du zurück.';
    this._address();
    this.lobby();
  }

  /** Mitspieler behalten den Code in der Adresse, damit Neuladen wieder in den Raum führt. */
  _address() {
    const { role, code } = this.party;
    try {
      history.replaceState(null, '', role === 'client' ? `?room=${code}` : location.pathname);
    } catch {
      // Eingebettete Rahmen verbieten das teilweise; das Spiel braucht es nicht
    }
  }

  _partyChanged() {
    if (this.party.role === 'client' && !location.search.includes(this.party.code)) this._address();
    if (this.state !== 'lobby') return;
    this._lineup();
    this.menu.partyChanged();
  }

  /** Stellt alle aus dem Raum neben die eigene Figur. */
  _lineup() {
    const { party, hero, heroMatch: m } = this;
    const others = party.others;
    const key = JSON.stringify(others);
    if (this.lineup !== key) {
      this.lineup = key;
      m.actors.length = 1;
      const rx = Math.cos(hero.yaw), rz = -Math.sin(hero.yaw);
      others.forEach((p, i) => {
        const a = new Actor({ name: p.name, team: 0, isBot: false, color: p.color });
        const side = [1.3, -1.3, 2.55][i], back = [0.25, 0.3, 0.55][i];
        const x = hero.x + rx * side + Math.sin(hero.yaw) * back, z = hero.z + rz * side + Math.cos(hero.yaw) * back;
        Object.assign(a, { mode: 'ground', grounded: true, x, z, px: x, pz: z });
        a.y = a.py = this.world.groundY(x, z);
        a.yaw = a.pyaw = hero.yaw - side * 0.12;
        a.sinceShot = 9;
        a.inv.weapons[0] = { kind: ['smg', 'shotgun', 'dmr'][i], count: 1, rarity: 2, mag: 1 };
        a.inv.active = 0;
        a.inv.vest = { kind: ['vest1', 'vest3', 'vest2'][i], count: 1, durability: 100 };
        a.inv.backpack = { kind: ['pack1', 'pack2', 'pack1'][i], count: 1 };
        m.actors.push(a);
      });
      this.view.characters.reset(m);
      const mid = others.length === 3 ? 0.65 : others.length === 1 ? 0.65 : 0;
      this.group = others.length ? { count: others.length, x: hero.x + rx * mid, y: hero.y, z: hero.z + rz * mid } : null;
    }
    const me = party.players.find((p) => p.id === party.id);
    const note = (p) => (p.id === 0 ? 'Gastgeber' : '');
    this.names.set(!party.active ? [] : [{ actor: hero, name: me?.name || settings.get('name'), note: me && note(me) }, ...others.map((p, i) => ({ actor: m.actors[i + 1], name: p.name, note: note(p) }))]);
  }

  /** Freier Platz am Hang mit Blick auf Altenburg. */
  _heroSpot() {
    const { world } = this;
    const town = world.towns.find((t) => t.id === 'altenburg');
    let best = { x: town.x, z: town.z + 40, yaw: 0 }, score = -Infinity;
    for (let i = 0; i < 300; i++) {
      // Südlich der Stadt: Kamera blickt nach Norden, die Sonne steht hinter ihr
      const a = Math.PI / 2 + (((i % 25) / 24) - 0.5) * 1.5, d = 84 + Math.floor(i / 25) * 6;
      const x = town.x + Math.cos(a) * d, z = town.z + Math.sin(a) * d;
      const h = world.field.height(x, z);
      if (h < town.y + 1 || h > town.y + 26 || Math.abs(world.roadSide[world.maskIndex(x, z)]) < 5) continue;
      const ux = (town.x - x) / d, uz = (town.z - z) / d;
      let trees = 0;
      for (const t of world.trees) {
        const tx = t.x - x, tz = t.z - z, along = tx * ux + tz * uz, side = Math.abs(tx * uz - tz * ux);
        if (along > -9 && along < 62 && side < 5 + Math.max(0, along) * 0.45) trees += along < 16 ? 4 : 1;
      }
      // Sichtlinie von der Figur zur Stadtmitte
      const dx = town.x - x, dy = town.y + 9 - h - 1.6, dz = town.z - z, l = Math.hypot(dx, dy, dz);
      world.grid.raycast(x, h + 1.6, z, dx / l, dy / l, dz / l, l, HIT);
      const s = Math.min(HIT.t, 60) + (h - town.y) * 2.2 - trees * 7;
      if (s > score) { score = s; best = { x, z, yaw: Math.atan2(dx, dz) }; }
    }
    return best;
  }

  _heroColor(hex) {
    this.hero.color = hex;
    this.view.characters.reset(this.heroMatch);
  }

  lobby() {
    this.input.unlock();
    this.input.enabled = false;
    this.paused = false;
    this._panels(false);
    this.session?.close();
    this.session = null;
    this._backdrop();
    this.state = 'lobby';
    $('hud').hidden = true;
    this._lineup();
    this.menu.lobby();
  }

  /** Startet eine neue Partie; Aufruf aus einem Klick, damit Maus und Ton freigegeben sind. */
  start() {
    if (this.party.busy) return;
    this._fullscreen();
    this.audio.start();
    this.audio.ui('go');
    this.input.lock();
    const { party, view } = this;
    if (party.active) {
      const session = party.launch(() => ({ hour: view.atmosphere.hour, running: view.atmosphere.running }));
      this._begin(session, party.options.daytime);
      party.announce();
      return;
    }
    const s = settings.values;
    this._begin(new LocalSession(this.world, { mode: s.mode, difficulty: s.difficulty, players: s.players, playerName: s.name, color: s.color }), s.daytime);
  }

  /** Bindet Darstellung, Anzeige und Ton an eine neue Sitzung. scene = Tageszeit-Vorgabe oder { hour, running } vom Gastgeber. */
  _begin(session, scene) {
    this.session?.close();
    this._panels(false);
    this.names.set([]);
    this.session = session;
    this.match = this.session.match;
    this.player = this.session.player;
    this.subject = this.player;
    this.view.startMatch(this.match);
    this.view.atmosphere.setMode(typeof scene === 'string' ? scene : 'zyklus');
    if (scene.hour !== undefined) Object.assign(this.view.atmosphere, { hour: scene.hour, running: scene.running });
    this.view.viewmodel.setColor(this.player.color);
    this.hud.bind(this.match, this.player);
    this.sound.bind(this.match, this.player);
    this._bindMatch();
    this.rig.reset();
    // Wer später dazukommt, übernimmt die Blickrichtung der Figur
    const inBus = this.player.mode === 'bus';
    this.yaw = inBus ? this.match.bus.yaw : this.player.yaw;
    this.pitch = inBus ? -0.3 : 0;
    this.stance = 0;
    this.resultT = 0;
    this.spectating = false;
    this.resultShown = false;
    this.paused = false;
    this.state = 'spiel';
    this.input.enabled = true;
    Object.assign(this.view.tint, { hurt: 0, low: 0, zone: 0, fade: 1, flash: 0 });
    $('hud').hidden = false;
    this.menu.hide();
    if (!inBus) this.hud.banner('Du bist dabei', 'Du übernimmst die Figur eines Bots');
    else this.hud.banner('Bereit machen', `${this.match.teams.length > 1 ? `${this.match.actors.length} Teilnehmer` : ''} · Absprung in ${AIR.unlockDelay} Sekunden`);
    if (this.input.touch && innerHeight > innerWidth) this.hud.notice('Quer gehalten siehst du mehr');
    this.canvas.focus?.();
  }

  /** Auf Android füllt das Spiel den Bildschirm quer; Safari kennt beides nicht und bleibt im Fenster. */
  _fullscreen() {
    const root = document.documentElement;
    if (!this.input.touch || document.fullscreenElement || !root.requestFullscreen || !screen.orientation?.lock) return;
    // Eingebettete Browser lehnen Vollbild teils ab oder liefern kein Promise; das darf den Start nicht verhindern
    (async () => {
      await root.requestFullscreen({ navigationUI: 'hide' });
      await screen.orientation.lock('landscape');
    })().catch(() => {});
  }

  _emote(index) {
    this.hud.openWheel(false);
    this.session?.act({ type: 'emote', index });
  }

  _bindMatch() {
    const ev = this.match.events;
    const { view, rig } = this;
    ev.on('land', (e) => { if (e.actor === this.subject) rig.land(e.speed); });
    ev.on('hit', (e) => {
      if (e.target !== this.player) return;
      view.tint.hurt = Math.min(1, view.tint.hurt + clamp(e.amount / 45, 0.12, 0.7) * (e.shield ? 0.5 : 1));
      if (e.info.kind !== 'zone') rig.addShake(clamp(e.amount / 70, 0.1, 0.5));
    });
    ev.on('explosion', (e) => {
      const d = Math.hypot(e.x - rig.cam.x, e.y - rig.cam.y, e.z - rig.cam.z);
      rig.addShake(clamp(1.25 - d / 34, 0, 1.1));
      view.tint.flash = Math.max(view.tint.flash, clamp(0.7 - d / 16, 0, 0.7));
    });
    ev.on('down', (e) => {
      if (e.target !== this.player) return;
      this.stance = 0;
      this.input.aim = false;
      if (this.inventory.open) this._togglePanel();
      rig.addShake(0.6);
    });
    ev.on('shot', (e) => { if (e.actor === this.subject) rig.addShake(e.kind === 'sniper' || e.kind === 'shotgun' ? 0.24 : 0.07); });
    ev.on('vehicleEnter', (e) => { if (e.actor === this.player) { this.yaw = e.vehicle.yaw; this.pitch = -0.12; this.lookIdle = 9; } });
    ev.on('vehicleExit', (e) => { if (e.actor === this.player) this.stance = 0; });
    ev.on('kill', (e) => {
      if (e.target === this.player) {
        this._panels(false);
        this.resultT = 3.2;
      } else if (e.target === this.subject && this.spectating) this.nextT = 2.2;
    });
    ev.on('end', () => { if (this.player.alive || this.player.placement === 1) { this.resultT = 3.6; this.hud.banner('Sieg', 'Letzte Zone überstanden', 'win'); this.audio.fanfare(true); } else if (this.spectating) this.resultT = 3; });
  }

  pause() {
    if (this.state !== 'spiel' || this.paused || this.resultShown) return;
    this.paused = true;
    this._panels(false);
    this.input.unlock();
    this.input.enabled = false;
    this.menu.pause(this.spectating);
    // Neutrale Eingabe: Die gemeinsame Partie läuft hinter dem Menü weiter
    this.slot = -1;
  }

  resume() {
    this.paused = false;
    this.menu.hide();
    this.input.enabled = true;
    this.audio.start();
    this.input.lock();
  }

  _result() {
    this.resultShown = true;
    const { player, match } = this;
    const won = player.placement === 1;
    const place = player.placement || match.aliveTeams + (match.teams[player.team].members.some((m) => m.alive) ? 0 : 1);
    this.input.unlock();
    this.input.enabled = false;
    this._panels(false);
    if (!won) this.audio.fanfare(false);
    $('hud').hidden = true;
    this.menu.result({ won, place, of: match.teams.length, player, match, canSpectate: !won && match.phase !== 'end' });
  }

  spectate() {
    this.resultShown = false;
    this.paused = false;
    this.spectating = true;
    this.menu.hide();
    $('hud').hidden = false;
    this.input.enabled = true;
    this.input.lock();
    this._nextSubject(1);
  }

  /** Nächste lebende Figur; Mitspieler haben Vorrang. */
  _nextSubject(dir) {
    const alive = this.match.actors.filter((a) => a.alive && a.mode !== 'bus');
    if (!alive.length) return;
    const mates = alive.filter((a) => a.team === this.player.team);
    const list = mates.length ? mates : alive;
    const killer = this.player.killedBy;
    const i = list.indexOf(this.subject);
    this.subject = i < 0 && killer && list.includes(killer) ? killer : list[(i + dir + list.length) % list.length];
    this.rig.specYaw = null;
  }

  // ---------------------------------------------------------------- Eingabe

  _panels(kind) {
    const inv = kind === 'inventory', map = kind === 'map';
    if (this.inventory.open !== inv) this.inventory.toggle(inv, this.match, this.player);
    if (this.map.open !== map) this.map.toggle(map);
    this.hud.openWheel(false);
  }

  _togglePanel(kind) {
    const open = this.inventory.open || this.map.open;
    if (open) {
      this._panels(false);
      this.input.lock();
    } else {
      this.expectUnlock = true;
      this._panels(kind);
      this.input.unlock();
    }
  }

  _bindInput() {
    const { input } = this;
    input.on('lock', (on) => {
      if (on) { this.expectUnlock = false; return; }
      if (this.expectUnlock) { this.expectUnlock = false; return; }
      if (this.state === 'spiel' && !this.inventory.open && !this.map.open && !this.resultShown) this.pause();
    });
    input.on('mode', (touch) => {
      if (touch && input.locked) { this.expectUnlock = true; document.exitPointerLock(); }
      if (this.menu.view) this.menu.refresh();
    });
    input.on('denied', () => { if (this.state === 'spiel') this.hud.notice('Mausfang nicht erlaubt: Blick folgt dem Mauszeiger'); });
    input.on('retry', () => { if (this.state === 'spiel' && !this.paused) this.hud.notice('Ins Bild klicken, um weiterzuspielen'); });
    input.on('click', () => { if (this.state === 'spiel' && !this.paused && !this.inventory.open && !this.map.open) input.lock(); });
    input.on('escape', () => {
      if (this.inventory.open || this.map.open) this._togglePanel();
      else if (input.fallback) this.pause();
    });
    input.on('wheel', (d) => {
      if (this.state !== 'spiel' || this.paused || this.spectating) return;
      const { inv } = this.player;
      const ok = [...inv.weapons.map(Boolean), inv.ownedOf('throw').length > 0, inv.ownedOf('heal').length > 0, true];
      let i = inv.active;
      do i = (i + d + ok.length) % ok.length; while (!ok[i]);
      this.slot = i;
    });
    input.on('up', (a) => {
      if (a === 'emote' && this.hud.wheel.open) {
        this._emote(this.hud.wheel.pick);
      }
    });
    input.on('press', (a) => this._press(a));
  }

  _press(a) {
    if (this.state !== 'spiel' || this.paused) return;
    if (this.spectating) {
      if (a === 'map') this._togglePanel('map');
      return;
    }
    const p = this.player, s = this.session;
    if (!p.alive) return;
    if (a === 'map' || (a === 'inventory' && !p.downed)) { this._togglePanel(a); return; }
    if (this.inventory.open || this.map.open) return;
    if (p.downed) {
      if (a === 'ping') s.act({ type: 'ping' });
      return;
    }
    if (a.startsWith('slot')) this.slot = +a[4] - 1;
    else if (a === 'interact') {
      const t = this.match.findInteraction(p);
      if (t && t.type !== 'vehicle') s.act({ type: 'interact' });
      else if (t) s.act({ type: 'vehicle', id: t.id });
    } else if (a === 'vehicle') {
      if (p.mode === 'vehicle') s.act({ type: 'exit' });
      else {
        const v = this._nearVehicle();
        if (v) s.act({ type: 'vehicle', id: v.id });
      }
    } else if (a === 'seat' && p.vehicle) {
      const n = p.vehicle.seats.length;
      for (let i = 1; i < n; i++) if (s.act({ type: 'seat', seat: (p.seat + i) % n })) break;
    } else if (a === 'crouch' && (settings.get('crouchToggle') || this.input.touch)) this.stance = this.stance === 1 ? 0 : 1;
    else if (a === 'prone') this.stance = this.stance === 2 ? 0 : 2;
    else if (a === 'jump') { if (this.stance > 0 && p.mode === 'ground') this.stance = 0; else this.tapJump = true; } else if (a === 'reload') this.tapReload = true;
    else if (a === 'view') {
      if (p.mode === 'vehicle') this.vehicleShoulder = !this.vehicleShoulder; else this.shoulder = !this.shoulder;
    } else if (a === 'ping') s.act({ type: 'ping' });
    else if (a === 'emote') { if (p.mode === 'ground') this.hud.openWheel(!this.hud.wheel.open); } else if (a === 'drop' && p.inv.active < GUN_SLOTS) s.act({ type: 'drop', ref: `w${p.inv.active}` });
  }

  _nearVehicle() {
    const p = this.player;
    let best = null, d = 4.3;
    if (p.mode !== 'ground' || p.downed) return null;
    for (const v of this.match.vehicles.list) {
      const q = Math.hypot(v.x - p.x, v.z - p.z);
      if (this.match.vehicles.freeFor(p, v) && q < d && Math.abs(v.y - p.y) < 3) { d = q; best = v; }
    }
    return best;
  }

  /** Blick und Bewegung in einen Befehl übersetzen. */
  _control(dt) {
    const { input, player: p } = this;
    const m = input.consume(), fire = input.firing();
    const busy = this.inventory.open || this.map.open || this.paused;
    this.mouse = { x: 0, y: 0 };
    if (this.spectating) {
      if (this.paused) return;
      if (fire && !this.wasFire) this._nextSubject(1);
      else if (input.aim && !this.wasAim) this._nextSubject(-1);
      this.wasFire = fire;
      this.wasAim = input.aim;
      return;
    }
    const ads = p.ads > 0.5 ? settings.get('adsSensitivity') * (this.rig.cam.fov / 58) : 1;
    const k = input.touch ? 0.0056 * settings.get('touchSensitivity') * ads * this._assist(p, dt, m) : 0.0021 * settings.get('sensitivity') * ads;
    if (this.hud.wheel.open && !input.touch) this.hud.steerWheel(m.x, m.y);
    else if (!busy) {
      const dx = m.x * k, dy = m.y * k * (settings.get('invertY') ? -1 : 1);
      this.yaw = wrapAngle(this.yaw - dx);
      this.pitch = clamp(this.pitch - dy, -1.52, 1.52);
      this.mouse = { x: dx, y: dy };
    }
    this.lookIdle = Math.abs(m.x) + Math.abs(m.y) > 1 ? 0 : (this.lookIdle || 0) + dt;
    // Im Fahrzeug kehrt der Blick hinter die Karosserie zurück
    if (p.vehicle && this.lookIdle > 1.1 && Math.abs(p.vehicle.speed) > 3) {
      const back = p.vehicle.speed < -2 && this.vehicleShoulder ? 0 : wrapAngle(p.vehicle.yaw - this.yaw);
      this.yaw = wrapAngle(this.yaw + back * (1 - Math.exp(-3 * dt)));
      this.pitch = damp(this.pitch, -0.12, 2, dt);
    }
    const h = (a) => !busy && input.held(a);
    const stick = busy ? { x: 0, y: 0 } : input.stick;
    const fwd = clamp((h('forward') ? 1 : 0) - (h('back') ? 1 : 0) + stick.y, -1, 1), right = clamp((h('right') ? 1 : 0) - (h('left') ? 1 : 0) + stick.x, -1, 1);
    const sprint = h('sprint');
    if (!settings.get('crouchToggle') && !input.touch && this.stance < 2) this.stance = h('crouch') ? 1 : 0;
    if (sprint && fwd > 0 && this.stance > 0) this.stance = 0;
    // Kurzes Antippen zählt auch dann, wenn die Taste vor dem nächsten Bild schon wieder losgelassen ist
    const jump = (h('jump') || this.tapJump) && !(this.stance > 0 && p.mode === 'ground');
    const reload = h('reload') || this.tapReload;
    this.tapJump = this.tapReload = false;
    let { yaw, pitch } = this;
    if (this._third(p) && (p.mode === 'ground' || p.mode === 'vehicle')) [yaw, pitch] = this._converge(p);
    this.session.command({
      fwd, right, yaw, pitch, sprint, jump, stance: this.stance,
      fire: !busy && !this.hud.wheel.open && fire, ads: !busy && input.aim, reload, slot: this.slot ?? -1,
    });
    this.slot = -1;
  }

  /**
   * Zielhilfe für Touch: Nahe an einer sichtbaren Figur dreht sich der Blick langsamer und folgt ihr leicht,
   * solange ein Daumen arbeitet. Liefert den Faktor für die Drehgeschwindigkeit. Geschossen wird nie von selbst.
   */
  _assist(p, dt, m) {
    if (!settings.get('aimAssist') || !p.alive || !p.inv.activeGun() || (p.mode === 'vehicle' ? p.seat === 0 : p.mode !== 'ground')) { this.assist = null; return 1; }
    const { cam } = this.rig;
    const look = (o) => {
      const dx = o.x - cam.x, dz = o.z - cam.z, flat = Math.hypot(dx, dz);
      const at = (h) => Math.atan2(o.y + o.height * h - cam.y, flat);
      return { flat, yaw: wrapAngle(Math.atan2(-dx, -dz) - this.yaw), pitch: clamp(this.pitch, at(0.35), at(0.92)) - this.pitch };
    };
    this.assistT = (this.assistT || 0) - dt;
    if (this.assistT <= 0) {
      this.assistT = 0.12;
      this.assist = null;
      let best = 0.1;
      for (const o of this.match.actors) {
        if (!o.alive || o.team === p.team || o.mode !== 'ground') continue;
        const l = look(o), off = Math.hypot(l.yaw, l.pitch);
        if (l.flat > 130 || off > best) continue;
        const y = o.y + o.height * 0.7;
        if (!this.world.grid.lineOfSight(cam.x, cam.y, cam.z, o.x, y, o.z) || this.match.combat.smokeBlocks(cam.x, cam.y, cam.z, o.x, y, o.z)) continue;
        best = off;
        this.assist = o;
      }
    }
    if (!this.assist?.alive) return 1;
    const l = look(this.assist);
    if (Math.hypot(l.yaw, l.pitch) > 0.12) return 1;
    const { input } = this;
    if (m.x || m.y || input.fire || input.stick.x || input.stick.y) {
      const f = 1 - Math.exp(-(p.ads > 0.5 ? 3 : 1.8) * dt);
      this.yaw = wrapAngle(this.yaw + l.yaw * f);
      this.pitch += l.pitch * f;
    }
    return Math.hypot(l.yaw, l.pitch) < Math.max(0.045, 0.7 / l.flat) ? 0.55 : 0.8;
  }

  _third(p) {
    return p.mode === 'vehicle' ? this.vehicleShoulder : this.shoulder;
  }

  /** Schulterkamera: Schüsse der Figur sollen den Punkt unter dem Fadenkreuz treffen. */
  _converge(p) {
    const { cam } = this.rig;
    const cp = Math.cos(cam.pitch);
    const dx = -Math.sin(cam.yaw) * cp, dy = Math.sin(cam.pitch), dz = -Math.cos(cam.yaw) * cp;
    const near = this.rig.dist + 0.6;
    const ox = cam.x + dx * near, oy = cam.y + dy * near, oz = cam.z + dz * near;
    this.world.grid.raycast(ox, oy, oz, dx, dy, dz, 260, HIT);
    let t = Math.min(HIT.t, 260);
    for (const o of this.match.actors) {
      if (!o.alive || o === p || o.mode !== 'ground') continue;
      const ex = o.x - ox, ey = o.y + o.height * 0.55 - oy, ez = o.z - oz;
      const q = ex * dx + ey * dy + ez * dz;
      if (q > 1 && q < t && Math.hypot(ex - dx * q, ez - dz * q) < 0.45 && Math.abs(ey - dy * q) < o.height * 0.6) t = q;
    }
    const y = p.mode === 'vehicle' ? p.y + 1.05 : p.eyeY();
    const tx = ox + dx * t - p.x, ty = oy + dy * t - y, tz = oz + dz * t - p.z;
    if (Math.hypot(tx, tz) < 0.6) return [this.yaw, this.pitch];
    // Der Rückstoß steckt bereits in der Kamera und darf nicht doppelt zählen
    const rad = Math.PI / 180;
    return [wrapAngle(Math.atan2(-tx, -tz) + p.recoilX * rad), clamp(Math.atan2(ty, Math.hypot(tx, tz)) - p.recoilY * rad, -1.55, 1.55)];
  }

  // ---------------------------------------------------------------- Hauptschleife

  _frame(now) {
    requestAnimationFrame((t) => this._frame(t));
    const ms = now - this.last;
    this.last = now;
    const dt = clamp(ms / 1000, 0.0001, 0.1);
    this.time += dt;
    this.frames++;
    this.fpsT += ms;
    if (this.fpsT > 500) {
      const { calls, triangles } = this.view.stats;
      this.fps = `${Math.round((this.frames * 1000) / this.fpsT)} B/s · ${calls} Aufrufe · ${(triangles / 1e6).toFixed(1)} Mio. Dreiecke · Auflösung ${Math.round(this.view.scale * 100)} %`;
      this.frames = 0;
      this.fpsT = 0;
    }
    this.tick(dt);
    if (this.state === 'spiel' && !this.paused) this.view.adapt(ms, dt);
  }

  /** Ein Bild rechnen und zeichnen; getrennt von der Schleife, damit Tests es direkt aufrufen können. */
  tick(dt, draw = true) {
    const { view, rig } = this;
    let cam;
    if (this.state === 'lobby') {
      this.hero.sinceShot = 9;
      cam = rig.menu(this.time, this.hero, this.party.active ? this.group : null);
      view.update(dt, 1, cam);
      this.names.update(view.camera);
      this.sound.match = null;
      this.sound.update(dt, cam, null, view.atmosphere.day);
    } else if (this.state === 'spiel') {
      // Eine gemeinsame Partie hält für niemanden an
      cam = this._play(this.paused && !this.party.active ? 0 : dt, dt);
      this.party.watch();
      if (this.state !== 'spiel') return;
    } else return;
    if (draw) view.render(dt);
  }

  _play(dt, real) {
    const { match, view, rig, player } = this;
    if (dt > 0) this._control(dt);
    const alpha = dt > 0 ? this.session.advance(dt) : this.session.acc * 60;
    if (this.spectating && (!this.subject.alive || this.subject === player)) {
      this.nextT = (this.nextT ?? 0) - dt;
      if (this.nextT <= 0) this._nextSubject(1);
    }
    const a = this.subject;
    const own = a === player;
    const cam = rig.update({ dt, alpha, match, actor: a, yaw: this.yaw, pitch: this.pitch, own, shoulder: this._third(a), mouse: this.mouse || { x: 0, y: 0 } });
    const { tint } = view;
    tint.hurt = Math.max(0, tint.hurt - dt * 1.4);
    tint.flash = Math.max(0, tint.flash - dt * 1.6);
    tint.fade = Math.max(0, tint.fade - dt * 1.1);
    tint.low = damp(tint.low, a.downed ? 0.55 : a.alive && a.hp < 30 ? 1 - a.hp / 30 : 0, 3, dt);
    tint.zone = damp(tint.zone, a.alive && a.mode !== 'bus' && match.zone.active && match.zone.outside(a.x, a.z) ? 1 : 0, 2.5, dt);
    view.update(dt, alpha, cam);
    this.sound.update(real, cam, a, view.atmosphere.day);
    if (!$('hud').hidden) {
      this.hud.update(dt, { subject: a, camera: view.camera, yaw: cam.yaw, alpha, scoped: cam.scoped, firstPerson: cam.firstPerson, spectating: this.spectating, interaction: own && a.alive && !this.inventory.open ? match.findInteraction(a) : null, fps: this.fps });
      if (this.input.touch) {
        const near = own && this._nearVehicle();
        this.touch.update({ player, spectating: this.spectating, nearVehicle: near, stance: this.stance });
      }
      if (this.map.open) this.map.draw(match, a.team, a, alpha);
      this.inventory.refresh();
    }
    if (this.resultT > 0 && (this.resultT -= dt) <= 0) this._result();
    return cam;
  }
}
