// Anzeige im Spiel. Liest nur den Zustand; Meldungen kommen über Ereignisse.
import { AIR, EMOTES, PLAYER, RARITY, WEAPONS } from '../config.js';
import { clamp, DEG } from '../core/math.js';
import { keyName, settings } from '../core/settings.js';
import { currentSpread } from '../sim/combat.js';
import { GUN_SLOTS, gunStats, itemInfo, itemRarity, SLOT } from '../sim/inventory.js';
import { clock, el, setStyle, setText, toggle } from './dom.js';
import { Minimap, TEAM_COLORS } from './minimap.js';

const CAUSE = { zone: 'Zone', fall: 'Sturz', vehicle: 'Überfahren', crash: 'Unfall', frag: 'Granate', fists: 'Fäuste', wreck: 'Explosion' };
const DIRS = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];
const PING_NAME = { move: 'Ziel', enemy: 'Gegner', loot: 'Beute' };

const MARKUP = `
<div class="scope" id="scope" hidden><svg viewBox="-100 -100 200 200" aria-hidden="true"><g fill="none" stroke="#0b0d0e" stroke-width=".55"><path d="M-100 0H-9M9 0H100M0-100V-9M0 9V100"/><path stroke-width="2.4" d="M-100 0H-42M42 0H100M0 42V100"/><path d="M-4 16H4M-3 24H3M-4 32H4M-32-2V2M-24-1.5V1.5M-16-2V2M16-2V2M24-1.5V1.5M32-2V2"/></g><circle r=".9" fill="#ff3b1f"/></svg></div>
<div class="top-left"><div class="feed" id="feed" aria-live="polite"></div></div>
<div class="compass"><canvas id="compass" width="640" height="56"></canvas><b id="heading"></b></div>
<div class="top-right">
  <div class="mini"><canvas id="minimap" width="400" height="400"></canvas><span id="place"></span></div>
  <div class="zone-line"><i></i><span id="zone-text"></span><b id="zone-time"></b></div>
  <div class="counts"><span><b id="alive">0</b> am Leben</span><span><b id="kills">0</b> eliminiert</span></div>
</div>
<div class="team" id="team"></div>
<div class="vitals">
  <div class="gear" id="gear"></div>
  <div class="bar shield"><i></i><span id="shield-n"></span></div>
  <div class="bar health"><i></i><span id="health-n"></span></div>
</div>
<div class="arsenal">
  <div class="ammo"><b id="mag"></b><span id="reserve"></span><small id="gun-name"></small></div>
  <div class="slots" id="slots"></div>
</div>
<div class="vehicle" id="vehicle" hidden><b id="speed">0</b><small>km/h</small><div class="bar"><i></i></div><p id="vehicle-hint"></p></div>
<div class="air" id="air" hidden><b id="altitude"></b><small>m über Grund</small></div>
<div class="cross" id="cross"><i></i><i></i><i></i><i></i><u></u></div>
<div class="hitmark" id="hitmark"><i></i><i></i><i></i><i></i></div>
<div class="damage" id="damage"></div>
<div class="numbers" id="numbers"></div>
<div class="tags" id="tags"></div>
<div class="prompt" id="prompt" hidden></div>
<div class="use" id="use" hidden><svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="19"/><circle id="use-ring" cx="22" cy="22" r="19" pathLength="1"/></svg><span id="use-text"></span></div>
<div class="banner" id="banner" role="status"></div>
<div class="notice" id="notice" role="status"></div>
<div class="wheel" id="wheel" hidden></div>
<div class="spectate" id="spectate" hidden></div>
<div class="fps" id="fps" hidden></div>`;

export class Hud {
  constructor(root, icons, mapImage, world) {
    this.root = root;
    this.icons = icons;
    this.world = world;
    root.innerHTML = MARKUP;
    this.n = {};
    for (const e of root.querySelectorAll('[id]')) this.n[e.id] = e;
    this.minimap = new Minimap(this.n.minimap, mapImage);
    this.compass = this.n.compass.getContext('2d');
    this.shieldFill = root.querySelector('.shield i');
    this.healthFill = root.querySelector('.health i');
    this.zoneIcon = root.querySelector('.zone-line i');
    this.vehicleFill = root.querySelector('.vehicle .bar i');
    this.slots = Array.from({ length: SLOT.FISTS + 1 }, () => {
      const s = { key: el('kbd'), img: el('img', { alt: '' }), count: el('span') };
      s.img.hidden = true;
      s.root = el('div', { class: 'slot' }, s.img, s.key, s.count);
      this.n.slots.append(s.root);
      return s;
    });
    this.gear = ['helmet', 'vest', 'backpack'].map((k) => {
      const g = { kind: k, img: el('img', { alt: '' }), fill: el('i') };
      g.root = el('div', { class: 'gear-item' }, g.img, el('u', {}, g.fill));
      this.n.gear.append(g.root);
      return g;
    });
    this.arcs = Array.from({ length: 6 }, () => { const e = el('i'); this.n.damage.append(e); return { e, t: 9, x: 0, z: 0 }; });
    this.tags = [];
    this.wheel = { open: false, x: 0, y: 0, pick: 0 };
    this.wheelItems = EMOTES.map((e, i) => { const n = el('span', { text: e.name, class: `w${i}` }); this.n.wheel.append(n); return n; });
    // Bei Touchbedienung sind Plätze, Minimap, Hinweis und Emotes zugleich Schaltflächen
    const tap = (node, fn) => node.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') { e.preventDefault(); fn(); } });
    this.slots.forEach((s, i) => tap(s.root, () => this.onTap(`slot${i + 1}`)));
    tap(this.n.minimap, () => this.onTap('map'));
    tap(this.n.prompt, () => { if (this.promptAction) this.onTap(this.promptAction); });
    this.wheelItems.forEach((n, i) => tap(n, () => this.onEmote(i)));
    this.hitT = 9;
    this.banT = 0;
    this.noteT = 0;
    this.v = { x: 0, y: 0, z: 0 };
  }

  bind(match, player) {
    this.match = match;
    this.player = player;
    this.n.feed.replaceChildren();
    this.n.numbers.replaceChildren();
    this.n.team.replaceChildren();
    this.members = [];
    const { members } = match.teams[player.team];
    if (members.length > 1) {
      members.forEach((a, i) => {
        const m = { a, hp: el('i'), sh: el('i', { class: 's' }), state: el('small'), name: el('span', { text: a.name }) };
        m.root = el('div', { class: 'mate' }, el('b', { style: `background:${TEAM_COLORS[i % 4]}`, text: i + 1 }), m.name, m.state, el('u', {}, m.hp, m.sh));
        this.n.team.append(m.root);
        this.members.push(m);
      });
    }
    for (const t of this.tags) t.root.remove();
    this.tags = members.filter((a) => a !== player).map((a) => this._tag(a, TEAM_COLORS[members.indexOf(a) % 4]));
    this.pingTag = this._tag(null, '#fff');
    this.tags.push(this.pingTag);
    for (const a of this.arcs) a.t = 9;
    this.banner('');
    const ev = match.events;
    ev.on('kill', (e) => this._kill(e));
    ev.on('down', (e) => this._down(e));
    ev.on('revived', (e) => {
      if (e.target === this.player) this.banner('Wieder auf den Beinen', `${e.actor.name} hat dir geholfen`);
      else if (e.target.team === this.player.team) this.banner(`${e.target.name} steht wieder`, '');
    });
    ev.on('roster', (e) => this._roster(e));
    ev.on('hit', (e) => this._hit(e));
    ev.on('zone', (e) => {
      if (e.kind === 'shrink') this.banner('Die Zone schrumpft', `Schaden außerhalb: ${match.zone.dps} pro Sekunde`, 'warn');
      else if (e.phase === 0) this.banner('Sichere Zone festgelegt', `Erste Verkleinerung in ${clock(e.time)}`);
      else this.banner(`Zone ${e.phase + 1}`, `Nächste Verkleinerung in ${clock(e.time)}`);
    });
    ev.on('full', (e) => { if (e.actor === this.player) this.notice('Rucksack voll'); });
    ev.on('useDenied', (e) => {
      if (e.actor !== this.player) return;
      const it = itemInfo(e.kind);
      this.notice(e.why === 'boost' ? `${it.name} wirkt noch` : e.why === 'shield' ? (it.shieldMax < PLAYER.maxShield ? `${it.name} wirkt nur bis ${it.shieldMax} Schild` : 'Schild ist schon voll')
        : it.hpMax < 100 ? `${it.name} wirkt nur bis ${it.hpMax} Leben` : 'Leben ist schon voll');
    });
    ev.on('armorBreak', (e) => { if (e.actor === this.player) this.notice(e.part === 'head' ? 'Helm zerstört' : 'Weste zerstört'); });
    ev.on('pickup', (e) => { if (e.actor === this.player) this.notice(`${itemInfo(e.item.kind).name}${e.item.count > 1 ? ` ×${e.item.count}` : ''}`, itemRarity(e.item)); });
  }

  _tag(a, color) {
    const root = el('div', { class: 'tag', style: `--c:${color}` }, el('i'), el('span'));
    this.n.tags.append(root);
    return { a, root, label: root.lastChild };
  }

  banner(title, sub = '', kind = '') {
    this.n.banner.replaceChildren(...(title ? [el('b', { text: title }), el('span', { text: sub })] : []));
    this.n.banner.className = `banner ${kind} ${title ? 'on' : ''}`;
    this.banT = title ? 4.2 : 0;
  }

  notice(text, rarity) {
    setText(this.n.notice, text);
    setStyle(this.n.notice, 'color', rarity === undefined ? '#f6f3ea' : RARITY[rarity].color);
    toggle(this.n.notice, 'on', true);
    this.noteT = 1.9;
  }

  _name(a) {
    const mine = a.team === this.player.team;
    return el('span', { class: a === this.player ? 'me' : mine ? 'ally' : '', text: a.name });
  }

  _kill({ target, killer, info }) {
    const gun = WEAPONS[info.kind] && info.kind !== 'fists';
    const how = gun ? el('img', { src: this.icons[info.kind], alt: WEAPONS[info.kind].name }) : el('em', { text: CAUSE[info.kind] || 'Ausgeschieden' });
    const row = el('p', {}, killer && this._name(killer), how, info.part === 'head' && el('em', { class: 'head', text: 'Kopf' }), this._name(target));
    this.n.feed.append(row);
    while (this.n.feed.children.length > 6) this.n.feed.firstChild.remove();
    setTimeout(() => row.classList.add('out'), 6500);
    setTimeout(() => row.remove(), 7000);
    if (killer === this.player && target !== this.player) {
      this.banner(`${target.name} eliminiert`, `${this.player.stats.kills}. Eliminierung${info.dist > 1 ? ` · ${Math.round(info.dist)} m` : ''}${info.part === 'head' ? ' · Kopftreffer' : ''}`, 'kill');
    } else if (target !== this.player && target.team === this.player.team) this.banner(`${target.name} ist ausgeschieden`, killer ? `durch ${killer.name}` : CAUSE[info.kind] || '', 'warn');
  }

  _down({ target, killer, info }) {
    const me = this.player;
    if (target === me) this.banner('Du bist am Boden', 'Kriech zu deinem Team, es kann dir aufhelfen', 'warn');
    else if (target.team === me.team) this.banner(`${target.name} ist am Boden`, 'Lauf hin und hilf auf', 'warn');
    else if (killer === me) this.banner(`${target.name} zu Boden gebracht`, info.dist > 1 ? `${Math.round(info.dist)} m` : '', 'kill');
  }

  /** Jemand übernimmt eine Figur oder gibt sie an einen Bot ab. */
  _roster({ actor, name, isBot }) {
    const m = this.members.find((q) => q.a === actor);
    if (m) m.name.textContent = name;
    if (actor !== this.player) this.notice(isBot ? `${name} ist gegangen, ein Bot spielt weiter` : `${name} spielt jetzt mit`);
  }

  _hit(e) {
    if (e.source === this.player && e.target !== this.player) {
      this.hitT = 0;
      this.n.hitmark.className = `hitmark${e.fatal ? ' fatal' : e.info.part === 'head' ? ' head' : e.shield ? ' shield' : ''}`;
      if (e.info.x !== undefined) {
        const s = el('span', { class: e.info.part === 'head' ? 'head' : e.shield ? 'shield' : '', text: Math.round(e.amount) });
        s.style.left = `${50 + (Math.random() - 0.5) * 5}%`;
        this.n.numbers.append(s);
        while (this.n.numbers.children.length > 8) this.n.numbers.firstChild.remove();
        setTimeout(() => s.remove(), 800);
      }
    }
    if (e.target === this.player && this.using && e.info.kind !== 'zone') {
      this.notice(`Getroffen: ${itemInfo(this.using).name} unterbrochen`);
      this.using = null;
    }
    if (e.target === this.player && (e.source || e.info.dx !== undefined) && e.info.kind !== 'zone') {
      const a = this.arcs.reduce((o, q) => (q.t > o.t ? q : o));
      a.t = 0;
      const src = e.source || { x: e.target.x - e.info.dx * 10, z: e.target.z - e.info.dz * 10 };
      a.x = src.x;
      a.z = src.z;
      a.power = clamp(e.amount / 30, 0.45, 1);
    }
  }

  // ---------------------------------------------------------------- Emote-Rad

  openWheel(on) {
    this.wheel.open = on;
    this.wheel.x = this.wheel.y = 0;
    this.n.wheel.hidden = !on;
  }

  /** Mausbewegung wählt das Emote; liefert den Index der Auswahl. */
  steerWheel(dx, dy) {
    const w = this.wheel;
    w.x = clamp(w.x + dx, -90, 90);
    w.y = clamp(w.y + dy, -90, 90);
    if (Math.hypot(w.x, w.y) > 18) w.pick = Math.abs(w.x) > Math.abs(w.y) ? (w.x > 0 ? 1 : 3) : (w.y > 0 ? 2 : 0);
    this.wheelItems.forEach((n, i) => toggle(n, 'on', i === w.pick));
    return w.pick;
  }

  // ---------------------------------------------------------------- Bildweise Aktualisierung

  /** s = { subject, camera, yaw, alpha, scoped, firstPerson, spectating, interaction, fps } */
  update(dt, s) {
    const { match, n } = this;
    const a = s.subject;
    const { inv } = a;
    const own = a === this.player;
    const grounded = a.mode === 'ground' || a.mode === 'vehicle';

    this._compass(s.yaw, a);
    this.minimap.update(dt, match, a.team, a, s.alpha, a.vehicle ? a.vehicle.speed : 0);
    const town = this.world.townAt(a.x, a.z);
    setText(n.place, town ? town.name : a.y < 0.2 && a.swimming ? 'Wasser' : 'Wildnis');
    setText(n.alive, match.aliveCount);
    setText(n.kills, this.player.stats.kills);
    this._zone(match, a);

    // Lebensenergie, Schild und Ausrüstung
    setStyle(this.healthFill, 'width', `${clamp(a.hp, 0, 100).toFixed(1)}%`);
    toggle(this.healthFill, 'low', a.hp < 30 || a.downed);
    setText(n['health-n'], Math.ceil(a.hp));
    setStyle(this.shieldFill, 'width', `${clamp(a.shield, 0, 100).toFixed(1)}%`);
    setText(n['shield-n'], a.shield > 0 ? Math.ceil(a.shield) : '');
    for (const g of this.gear) {
      const it = inv[g.kind];
      toggle(g.root, 'has', it);
      if (!it) continue;
      if (g.src !== it.kind) { g.src = it.kind; g.img.src = this.icons[it.kind]; setStyle(g.root, '--r', RARITY[itemRarity(it)].color); }
      const max = itemInfo(it.kind).durability;
      setStyle(g.fill, 'width', max ? `${clamp((it.durability / max) * 100, 0, 100).toFixed(0)}%` : '100%');
    }
    this._slots(a);
    this._team(a);

    // Fahrzeug und Luft
    n.vehicle.hidden = !a.vehicle;
    if (a.vehicle) {
      const v = a.vehicle;
      setText(n.speed, Math.round(Math.abs(v.speed) * 3.6));
      setStyle(this.vehicleFill, 'width', `${clamp((v.hp / v.def.hp) * 100, 0, 100).toFixed(0)}%`);
      const k = settings.get('keys');
      setText(n['vehicle-hint'], `${v.def.name} · ${a.seat === 0 ? 'Fahrer' : `Platz ${a.seat + 1}`} · [${keyName(k.vehicle)}] aussteigen · [${keyName(k.seat)}] Platz wechseln`);
    }
    const air = a.mode === 'fall' || a.mode === 'chute';
    n.air.hidden = !air;
    if (air) setText(n.altitude, Math.max(0, Math.round(a.y - Math.max(0, this.world.field.height(clamp(a.x, -511, 511), clamp(a.z, -511, 511))))));

    // Fadenkreuz weitet sich mit der tatsächlichen Streuung
    const gun = inv.activeGun();
    const st = gunStats(gun);
    const show = own && a.alive && !a.downed && !a.reviving && grounded && !s.scoped && !a.sprinting && !(a.vehicle && a.seat === 0) && !(s.firstPerson && a.ads > 0.6 && gun);
    toggle(n.cross, 'on', show);
    if (show) {
      const spread = gun ? currentSpread(a, st) : 0.9;
      const px = (Math.tan(spread * DEG) / Math.tan((s.camera.fov * DEG) / 2)) * (innerHeight / 2);
      setStyle(n.cross, '--gap', `${(4 + px).toFixed(1)}px`);
      toggle(n.cross, 'dot', !gun);
    }
    n.scope.hidden = !s.scoped;
    this.hitT += dt;
    toggle(n.hitmark, 'on', this.hitT < 0.22);

    for (const d of this.arcs) {
      d.t += dt;
      const k = clamp(1.7 - d.t, 0, 1) * (d.power || 0);
      setStyle(d.e, 'opacity', k.toFixed(2));
      if (k > 0) setStyle(d.e, 'transform', `rotate(${((s.yaw - Math.atan2(-(d.x - a.x), -(d.z - a.z))) / DEG).toFixed(1)}deg)`);
    }

    this._prompt(s, a, own);
    this.using = own && a.use ? a.use.kind : null;
    const help = a.reviving || a.helper?.reviving;
    const busy = help || a.use || (a.reloadT > 0 && gun ? { reload: true } : null);
    n.use.hidden = !busy;
    if (busy) {
      const k = help ? help.t / PLAYER.downed.revive : a.use ? a.use.t / a.use.total : 1 - a.reloadT / (a.reloadTotal || 1);
      setStyle(n['use-ring'], 'stroke-dashoffset', (1 - clamp(k, 0, 1)).toFixed(3));
      setText(n['use-text'], help ? (a.reviving ? `Du hilfst ${help.target.name} auf` : `${a.helper.name} hilft dir auf`) : a.use ? itemInfo(a.use.kind).name : 'Nachladen');
    }
    this._tags(s, a);

    if (this.banT > 0 && (this.banT -= dt) <= 0) toggleBanner(n.banner);
    if (this.noteT > 0 && (this.noteT -= dt) <= 0) toggle(n.notice, 'on', false);
    n.spectate.hidden = !s.spectating;
    if (s.spectating) setText(n.spectate, document.body.classList.contains('touch') ? `Du siehst ${a.name} zu · Tippen wechselt` : `Du siehst ${a.name} zu · Klick wechselt die Person · Esc öffnet das Menü`);
    n.fps.hidden = !settings.get('showFps');
    if (!n.fps.hidden) setText(n.fps, s.fps);
  }

  _zone(match, a) {
    const { zone, bus } = match;
    const { n } = this;
    if (!zone.active) {
      setText(n['zone-text'], bus.countdown > 0 ? 'Absprung in' : 'Bus unterwegs');
      setText(n['zone-time'], bus.countdown > 0 ? clock(Math.ceil(bus.countdown)) : '');
      toggle(this.zoneIcon.parentNode, 'warn', false);
      return;
    }
    const out = zone.outside(a.x, a.z);
    toggle(this.zoneIcon.parentNode, 'warn', out || zone.shrinking);
    setText(n['zone-text'], out ? 'Außerhalb der Zone!' : zone.shrinking ? 'Zone schrumpft' : zone.done ? 'Letzte Zone' : 'Zone schrumpft in');
    setText(n['zone-time'], zone.done ? '' : clock(Math.ceil(zone.remaining)));
  }

  _slots(a) {
    const { inv } = a;
    const { n } = this;
    const keys = settings.get('keys');
    const items = [...inv.weapons];
    for (const [i, type, sel] of [[SLOT.THROW, 'throw', inv.throwKind], [SLOT.HEAL, 'heal', inv.healKind]]) {
      const owned = inv.ownedOf(type);
      const kind = owned.includes(sel) ? sel : owned[0];
      if (kind) items[i] = { kind, count: inv.count(kind) };
    }
    this.slots.forEach((s, i) => {
      const it = items[i];
      setText(s.key, keyName(keys[`slot${i + 1}`]));
      toggle(s.root, 'on', inv.active === i);
      toggle(s.root, 'empty', !it && i !== SLOT.FISTS);
      toggle(s.root, 'wide', i < GUN_SLOTS);
      if (s.src !== it?.kind) {
        s.src = it?.kind;
        s.img.hidden = !it;
        if (it) s.img.src = this.icons[it.kind];
      }
      setStyle(s.root, '--r', it ? RARITY[itemRarity(it)].color : 'transparent');
      setText(s.count, i < GUN_SLOTS ? (it ? it.mag : '') : i === SLOT.FISTS ? 'Faust' : it ? it.count : '');
    });
    const gun = inv.activeGun();
    toggle(n.mag.parentNode, 'none', !gun);
    if (gun) {
      const w = WEAPONS[gun.kind];
      setText(n.mag, gun.mag);
      toggle(n.mag, 'low', gun.mag <= w.mag * 0.2);
      setText(n.reserve, `/ ${inv.count(w.ammo)}`);
      setText(n['gun-name'], w.name);
    }
  }

  _team(subject) {
    for (const m of this.members) {
      setStyle(m.hp, 'width', `${m.a.alive ? clamp(m.a.hp, 0, 100) : 0}%`);
      setStyle(m.sh, 'width', `${m.a.alive ? clamp(m.a.shield, 0, 100) : 0}%`);
      toggle(m.root, 'dead', !m.a.alive);
      toggle(m.root, 'self', m.a === subject);
      toggle(m.root, 'down', m.a.downed);
      setText(m.state, !m.a.alive ? 'ausgeschieden' : m.a.downed ? (m.a.helper ? 'wird versorgt' : 'am Boden') : m.a.mode === 'vehicle' ? 'im Fahrzeug' : m.a.mode === 'chute' ? 'am Schirm' : m.a.use ? 'heilt' : '');
    }
  }

  _compass(yaw, a) {
    const g = this.compass;
    const { width: W, height: H } = g.canvas;
    const deg = ((((-yaw / DEG) % 360) + 360) % 360);
    setText(this.n.heading, Math.round(deg) % 360);
    if (this.lastDeg !== undefined && Math.abs(this.lastDeg - deg) < 0.05 && !this.match.zone.active) return;
    this.lastDeg = deg;
    g.clearRect(0, 0, W, H);
    g.textAlign = 'center';
    const px = W / 130;
    const first = Math.ceil((deg - 65) / 5) * 5;
    for (let d = first; d <= deg + 65; d += 5) {
      const x = W / 2 + (d - deg) * px;
      const fade = 1 - (Math.abs(d - deg) / 65) ** 3;
      const m = ((d % 360) + 360) % 360;
      g.globalAlpha = fade;
      g.fillStyle = '#f6f3ea';
      if (m % 45 === 0) {
        g.font = `700 ${m % 90 === 0 ? 27 : 20}px "Barlow Condensed", "Arial Narrow", sans-serif`;
        g.fillText(DIRS[m / 45], x, 30);
      } else if (m % 15 === 0) {
        g.font = '500 16px "Barlow Condensed", "Arial Narrow", sans-serif';
        g.fillText(m, x, 28);
      }
      g.fillRect(x - 1, 38, 2, m % 15 === 0 ? 10 : 6);
    }
    g.globalAlpha = 1;
    const mark = (x, z, color) => {
      const b = -Math.atan2(-(x - a.x), -(z - a.z)) / DEG;
      const d = clamp(((b - deg + 540) % 360) - 180, -63, 63);
      g.fillStyle = color;
      g.beginPath();
      g.moveTo(W / 2 + d * px, 38);
      g.lineTo(W / 2 + d * px - 7, 52);
      g.lineTo(W / 2 + d * px + 7, 52);
      g.fill();
    };
    const { zone } = this.match;
    if (zone.active && zone.next) mark(zone.next.x, zone.next.z, '#7ad7ff');
    const p = this.match.teamPing(a.team);
    if (p && this.match.time - p.t < 14) mark(p.x, p.z, '#ffd257');
  }

  _prompt(s, a, own) {
    const { n } = this;
    const k = settings.get('keys');
    let key = null, text = '', rarity;
    const { bus } = this.match;
    if (own && a.downed) text = a.helper ? 'Bleib liegen' : `Am Boden: noch ${Math.max(1, Math.ceil(a.hp))} % Kraft`;
    else if (own && a.alive) {
      if (a.mode === 'bus') {
        key = bus.canJump ? k.jump : null;
        text = bus.canJump ? 'Abspringen' : `Absprung in ${Math.ceil(bus.countdown)}`;
      } else if (a.mode === 'fall') {
        key = k.jump;
        text = `Fallschirm öffnen (automatisch bei ${AIR.chuteAuto} m)`;
      } else if (s.interaction) {
        const t = s.interaction;
        key = t.type === 'vehicle' ? k.vehicle : k.interact;
        if (t.type === 'chest') text = 'Kiste öffnen';
        else if (t.type === 'revive') text = `${t.actor.name} aufhelfen`;
        else if (t.type === 'vehicle') text = `${t.vehicle.def.name} ${t.vehicle.seats[0] ? 'mitfahren' : 'fahren'}`;
        else {
          const { item } = t.entry;
          rarity = itemRarity(item);
          const swap = WEAPONS[item.kind] && !a.inv.weapons.includes(null);
          text = `${itemInfo(item.kind).name}${item.count > 1 ? ` ×${item.count}` : ''}${swap ? ' · tauscht aktive Waffe' : ''}`;
        }
      }
    }
    const id = `${key}|${text}|${rarity}`;
    if (this.promptId === id) return;
    this.promptId = id;
    this.promptAction = key && Object.keys(k).find((x) => k[x] === key);
    n.prompt.hidden = !text;
    n.prompt.className = `prompt${key ? '' : own && a.downed ? ' fallen' : ' count'}`;
    n.prompt.replaceChildren(...(text ? [key && el('kbd', { text: keyName(key) }), el('span', { text, style: rarity === undefined ? null : `color:${RARITY[rarity].color}` })].filter(Boolean) : []));
  }

  /** Namensschilder der Mitspieler und Markierung in Bildschirmkoordinaten. */
  _tags(s, a) {
    const { camera } = s;
    const e = camera.matrixWorldInverse.elements, p = camera.projectionMatrix.elements;
    const place = (t, x, y, z, text) => {
      const vx = e[0] * x + e[4] * y + e[8] * z + e[12], vy = e[1] * x + e[5] * y + e[9] * z + e[13], vz = e[2] * x + e[6] * y + e[10] * z + e[14];
      if (vz > -0.5) { toggle(t.root, 'on', false); return; }
      const sx = ((p[0] * vx) / -vz) * 0.5 + 0.5, sy = 0.5 - ((p[5] * vy) / -vz) * 0.5;
      const on = sx > 0.02 && sx < 0.98 && sy > 0.03 && sy < 0.97;
      toggle(t.root, 'on', on);
      if (!on) return;
      t.root.style.transform = `translate(${(sx * innerWidth).toFixed(1)}px, ${(sy * innerHeight).toFixed(1)}px) translate(-50%, -100%)`;
      setText(t.label, text);
    };
    for (const t of this.tags) {
      if (!t.a) continue;
      const m = t.a;
      if (!m.alive || m === a || m.mode === 'bus') { toggle(t.root, 'on', false); continue; }
      toggle(t.root, 'down', m.downed);
      const d = Math.hypot(m.x - a.x, m.z - a.z);
      place(t, m.px + (m.x - m.px) * s.alpha, m.py + (m.y - m.py) * s.alpha + (m.mode === 'vehicle' ? 2.1 : m.height + 0.25), m.pz + (m.z - m.pz) * s.alpha, `${m.name}  ${m.downed ? 'am Boden · ' : ''}${Math.round(d)} m`);
    }
    const ping = this.match.teamPing(a.team);
    if (ping && this.match.time - ping.t < 14) place(this.pingTag, ping.x, ping.y + 0.4, ping.z, `${PING_NAME[ping.kind]}  ${Math.round(Math.hypot(ping.x - a.x, ping.z - a.z))} m`);
    else toggle(this.pingTag.root, 'on', false);
  }
}

const toggleBanner = (n) => n.classList.remove('on');
