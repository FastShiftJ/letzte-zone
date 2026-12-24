// Menüs: Lobby, Einstellungen, Anleitung, Pause und Ergebnis.
import { DIFFICULTY, OUTFIT_COLORS, TEAM_MODES } from '../config.js';
import { DEFAULT_KEYS, KEY_LABELS, keyName, settings } from '../core/settings.js';
import { QUALITY } from '../render/quality.js';
import { describe } from '../net/party.js';
import { cleanCode } from '../net/room.js';
import { clock, el, setText } from './dom.js';

const DAYTIME = { zyklus: 'Zyklus', morgen: 'Morgen', mittag: 'Mittag', abend: 'Abend', nacht: 'Nacht' };
const MODE_HINT = { solo: 'Jeder gegen jeden', duo: 'Zu zweit, ein Bot an deiner Seite', squad: 'Zu viert, drei Bots an deiner Seite' };
const PARTY_HINT = { solo: 'Jeder gegen jeden, auch ihr gegeneinander', duo: 'Zweierteams: die ersten beiden zusammen, die nächsten beiden zusammen', squad: 'Ihr spielt alle in einem Team, Bots füllen es auf' };
const CAUSE = { zone: 'der Zone', fall: 'einem Sturz', crash: 'einem Unfall', vehicle: 'einem Fahrzeug', frag: 'einer Granate', wreck: 'einer Explosion' };

/** Auswahlgruppe als Radioknöpfe. */
function choice(id, label, options, value, onpick) {
  return el('fieldset', { class: 'choice' }, el('legend', { text: label }), el('div', {}, Object.entries(options).map(([k, text]) => el('label', {},
    el('input', { type: 'radio', name: id, id: `${id}-${k}`, value: k, checked: k === String(value), onchange: () => onpick(k) }), el('span', { text })))));
}

function range(id, label, name, min, max, step, format) {
  const out = el('output', { for: id, text: format(settings.get(name)) });
  const input = el('input', { type: 'range', id, min, max, step, value: settings.get(name) });
  input.addEventListener('input', () => { settings.set(name, +input.value); out.textContent = format(+input.value); });
  return el('label', { class: 'range', for: id }, el('span', { text: label }), input, out);
}

function check(id, label, name) {
  return el('label', { class: 'check', for: id }, el('input', { type: 'checkbox', id, checked: settings.get(name), onchange: (e) => settings.set(name, e.target.checked) }), el('span', { text: label }));
}

export class Menu {
  /**
   * hooks: { start, resume, quit, spectate, again, nameChanged, colorChanged, captureKey, click, host, join, leave, enter }
   * party: Zustand der Gruppe (nur lesend)
   */
  constructor(root, party, hooks) {
    this.root = root;
    this.party = party;
    this.hooks = hooks;
    this.view = null;
    root.addEventListener('click', (e) => { if (e.target.closest('button, input')) hooks.click(); });
    settings.on('change', ({ name }) => { if (name === 'keys') this.refresh(); });
  }

  /** Zeichnet Einstellungen und Anleitung neu, etwa nach dem Wechsel zwischen Maus und Touch. */
  refresh() {
    if (this.view === 'settings' || this.view === 'help') this._sheet(this.view, this.back);
  }

  hide() {
    this.view = null;
    this.root.hidden = true;
    this.root.replaceChildren();
  }

  _show(view, ...nodes) {
    this.view = view;
    this.root.hidden = false;
    this.root.className = `menu ${view}`;
    this.root.replaceChildren(...nodes);
  }

  // ---------------------------------------------------------------- Lobby

  lobby() {
    const name = el('input', { id: 'player-name', type: 'text', maxlength: '16', autocomplete: 'off', spellcheck: 'false', value: settings.get('name') });
    name.addEventListener('input', () => { settings.set('name', name.value.trim() || 'Spieler'); this.hooks.nameChanged(); });
    const colors = el('fieldset', { class: 'colors' }, el('legend', { text: 'Kleidung' }), el('div', {}, OUTFIT_COLORS.map((c) => el('label', { title: c.name },
      el('input', { type: 'radio', name: 'color', id: `color-${c.name}`, 'aria-label': c.name, checked: c.hex === settings.get('color'), onchange: () => { settings.set('color', c.hex); this.hooks.colorChanged(c.hex); } }), el('span', { style: `background:${c.hex}` })))));
    // Kein Formularversand: eingebettete Rahmen dürfen ihn sperren
    name.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (this.party.active || this.party.busy) name.blur(); else this.hooks.start();
    });
    this.parts = { room: el('section', { class: 'room', 'aria-live': 'polite' }), options: el('div', { class: 'options' }), go: el('div', { class: 'go' }) };
    this.shown = {};
    const form = el('div', { class: 'form' },
      el('h1', { text: 'Letzte Zone' }),
      el('p', { class: 'lead', text: 'Abspringen, Ausrüstung finden, in der Zone bleiben. Wer als Letzter steht, gewinnt.' }),
      el('label', { class: 'field', for: 'player-name' }, el('span', { text: 'Dein Name' }), name),
      colors, this.parts.room, this.parts.options,
      el('div', { class: 'links' }, el('button', { type: 'button', id: 'open-help', text: 'Anleitung', onclick: () => this._sheet('help', () => this.lobby()) }), el('button', { type: 'button', id: 'open-settings', text: 'Einstellungen', onclick: () => this._sheet('settings', () => this.lobby()) })),
      this.parts.go);
    this._show('lobby', form);
    this.partyChanged();
  }

  /** Zeichnet die Teile der Lobby neu, die von der Gruppe abhängen. Unverändertes bleibt stehen, damit der Fokus hält. */
  partyChanged() {
    const { party: p } = this;
    if (this.view !== 'lobby') return;
    this.root.classList.toggle('party', p.active);
    const part = (name, state, build) => {
      const key = JSON.stringify(state);
      if (this.shown[name] === key) return;
      this.shown[name] = key;
      this.parts[name].replaceChildren(...[build()].flat(2).filter(Boolean));
    };
    const { role, busy, code, error, players, options, running, fallen } = p;
    part('room', [role, busy, code, error, !role && p.lastCode], () => (role ? this._room() : this._invite()));
    if (role) this.list.replaceChildren(...players.map((q) => el('li', {}, el('i', { style: `background:${q.color}` }), el('b', { text: q.name }), el('small', { text: q.id === 0 ? 'Gastgeber' : q.id === p.id ? 'du' : '' }))));
    if (role) setText(this.count, `${players.length} von 4`);
    part('options', role === 'client' ? [role, options, running] : [role], () => (role === 'client' ? this._summary() : this._options()));
    const out = fallen.includes(p.id);
    part('go', [role, busy, role === 'client' && [running, out, players.length > 0]], () => {
      if (role === 'client') {
        if (running && !out) return el('button', { type: 'button', class: 'primary', id: 'enter', text: 'In die Partie einsteigen', onclick: () => this.hooks.enter() });
        return el('p', { class: 'wait', text: !players.length ? 'Lobby wird geladen …' : out ? 'Ausgeschieden. Bei der nächsten Partie bist du wieder dabei.' : 'Warte, bis der Gastgeber startet.' });
      }
      return el('button', { type: 'button', class: 'primary', id: 'start', disabled: !!busy, text: role ? 'Für alle starten' : 'Partie starten', onclick: () => this.hooks.start() });
    });
  }

  /** Raum erstellen oder mit Code beitreten. */
  _invite() {
    const { busy, error, lastCode } = this.party;
    if (busy) {
      return [el('h2', { text: 'Mit Freunden spielen' }), el('div', { class: 'row' }, el('p', { class: 'status', text: busy === 'host' ? 'Raum wird erstellt …' : 'Verbindung zum Raum …' }),
        el('button', { type: 'button', id: 'cancel-room', text: 'Abbrechen', onclick: () => this.hooks.leave() }))];
    }
    const code = el('input', { id: 'room-code', type: 'text', maxlength: '4', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'Code', 'aria-label': 'Raumcode', value: lastCode });
    const go = () => {
      const c = cleanCode(code.value);
      if (c.length === 4) this.hooks.join(c); else code.focus();
    };
    code.addEventListener('input', () => { code.value = cleanCode(code.value); });
    code.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    return [el('h2', { text: 'Mit Freunden spielen' }), error && el('p', { class: 'alert', role: 'alert', id: 'room-error', text: error }),
      el('div', { class: 'row' }, el('button', { type: 'button', id: 'create-room', text: 'Raum erstellen', onclick: () => this.hooks.host() }), code, el('button', { type: 'button', id: 'join-room', text: 'Beitreten', onclick: go }))];
  }

  /** Raum mit Einladung (Gastgeber) und Teilnehmerliste. */
  _room() {
    const { party: p } = this;
    const host = p.role === 'host';
    this.list = el('ul', { class: 'people', id: 'people' });
    this.count = el('small', {});
    const leave = el('button', { type: 'button', id: 'leave-room', text: host ? 'Raum schließen' : 'Raum verlassen', onclick: () => this.hooks.leave() });
    const head = el('div', { class: 'row head' }, el('h2', {}, host ? 'Dein Raum ' : `Raum ${p.code} `, this.count), leave);
    if (!host) return [head, this.list];
    const link = el('input', { id: 'room-link', type: 'text', readonly: true, 'aria-label': 'Einladungslink', value: p.link, onfocus: () => link.select(), onclick: () => link.select() });
    const copy = async (b) => {
      const text = b.textContent;
      try {
        await navigator.clipboard.writeText(p.link);
        b.textContent = 'Kopiert';
      } catch {
        // Ohne Zugriff auf die Zwischenablage: markieren und über den älteren Weg versuchen
        link.focus();
        link.select();
        b.textContent = document.execCommand('copy') ? 'Kopiert' : 'Link ist markiert';
      }
      setTimeout(() => { b.textContent = text; }, 1800);
    };
    const share = async (e) => {
      const b = e.currentTarget;
      if (!navigator.share) { copy(b); return; }
      try {
        await navigator.share({ title: 'Letzte Zone', text: 'Spiel mit mir Letzte Zone', url: p.link });
      } catch (err) {
        if (err.name !== 'AbortError') copy(b);
      }
    };
    return [head, link, el('div', { class: 'row' }, el('button', { type: 'button', id: 'share-link', text: 'Link teilen', onclick: share }), el('button', { type: 'button', id: 'copy-link', text: 'Link kopieren', onclick: (e) => copy(e.currentTarget) })),
      el('p', { class: 'code' }, 'Raumcode ', el('b', { id: 'room-code-text', text: p.code })), this.list];
  }

  /** Vorgaben der Partie. Im Raum gelten sie für alle und werden nicht gespeichert. */
  _options() {
    const { party: p } = this;
    const room = p.role === 'host';
    const get = (k) => (room ? p.options[k] : settings.get(k));
    const set = (k, v) => { if (room) p.setOption(k, v); else settings.set(k, v); };
    const hints = room ? PARTY_HINT : MODE_HINT;
    const hint = el('p', { class: 'hint', text: hints[get('mode')] });
    return [choice('mode', 'Modus', Object.fromEntries(Object.entries(TEAM_MODES).map(([k, v]) => [k, v.name])), get('mode'), (k) => { set('mode', k); hint.textContent = hints[k]; }), hint,
      choice('difficulty', 'Gegner', Object.fromEntries(Object.entries(DIFFICULTY).map(([k, v]) => [k, v.name])), get('difficulty'), (k) => set('difficulty', k)),
      choice('players', 'Teilnehmer', { 20: '20', 30: '30', 40: '40', 60: '60' }, get('players'), (k) => set('players', +k)),
      choice('daytime', 'Tageszeit', DAYTIME, get('daytime'), (k) => set('daytime', k))];
  }

  _summary() {
    const { options, running } = this.party;
    if (!options) return null;
    return [el('p', { class: 'terms' }, el('b', { text: describe(options) })), el('p', { class: 'hint', text: running ? 'Die Partie läuft gerade.' : PARTY_HINT[options.mode] })];
  }

  // ---------------------------------------------------------------- Einstellungen und Anleitung

  _sheet(kind, back) {
    this.back = back;
    const scroll = this.view === kind ? this.root.querySelector('.sheet-body')?.scrollTop : 0;
    const body = kind === 'settings' ? this._settings() : this._help();
    this._show(kind, el('div', { class: 'sheet' }, el('header', {}, el('h2', { text: kind === 'settings' ? 'Einstellungen' : 'Anleitung' }), el('button', { type: 'button', class: 'primary', id: 'sheet-back', text: 'Zurück', onclick: () => back() })), body));
    if (scroll) body.scrollTop = scroll;
  }

  _settings() {
    const keys = settings.get('keys');
    return el('div', { class: 'sheet-body two' },
      el('section', {}, el('h3', { text: 'Grafik' }),
        choice('quality', 'Grafikstufe', Object.fromEntries(Object.entries(QUALITY).map(([k, q]) => [k, q.name])), settings.get('quality'), (k) => settings.set('quality', k)),
        check('auto-res', 'Auflösung automatisch an die Bildrate anpassen', 'autoResolution'),
        check('show-fps', 'Bildrate anzeigen', 'showFps'),
        range('fov', 'Sichtfeld', 'fov', 70, 110, 1, (v) => `${v}°`),
        navigator.maxTouchPoints > 0 && [el('h3', { text: 'Touch' }),
          range('touch-sens', 'Empfindlichkeit', 'touchSensitivity', 0.3, 3, 0.05, (v) => v.toFixed(2).replace('.', ',')),
          range('touch-size', 'Größe der Tasten', 'touchSize', 0.8, 1.4, 0.05, (v) => `${Math.round(v * 100)} %`),
          check('aim-assist', 'Zielhilfe bei Touchbedienung', 'aimAssist')],
        el('h3', { text: 'Maus' }),
        range('sens', 'Empfindlichkeit', 'sensitivity', 0.1, 4, 0.05, (v) => v.toFixed(2).replace('.', ',')),
        range('ads-sens', 'Empfindlichkeit beim Zielen', 'adsSensitivity', 0.1, 2, 0.05, (v) => v.toFixed(2).replace('.', ',')),
        check('invert', 'Vertikale Achse umkehren', 'invertY'),
        check('crouch-toggle', 'Ducken umschalten statt halten', 'crouchToggle'),
        el('h3', { text: 'Ton' }),
        range('volume', 'Gesamtlautstärke', 'volume', 0, 1, 0.01, (v) => `${Math.round(v * 100)} %`),
        range('ambience', 'Umgebungsgeräusche', 'ambience', 0, 1, 0.01, (v) => `${Math.round(v * 100)} %`)),
      el('section', {}, el('h3', { text: 'Tastenbelegung' }),
        el('div', { class: 'keys' }, Object.keys(DEFAULT_KEYS).map((a) => {
          const b = el('button', { type: 'button', id: `key-${a}`, text: keyName(keys[a]) });
          b.addEventListener('click', () => {
            b.textContent = 'Taste drücken …';
            b.classList.add('wait');
            this.hooks.captureKey((code) => { if (code) settings.bind(a, code); else this._sheet('settings', this.back); });
          });
          return el('p', {}, el('span', { text: KEY_LABELS[a] }), b);
        })),
        el('button', { type: 'button', id: 'reset-keys', text: 'Standardbelegung wiederherstellen', onclick: () => settings.resetKeys() })));
  }

  _help() {
    const touch = document.body.classList.contains('touch');
    const k = settings.get('keys');
    const touchRows = [
      ['Bewegen, fahren und lenken', 'Linker Daumen'], ['Sprinten', 'Stick weit nach vorn über den Rand ziehen'], ['Umsehen', 'Rechts wischen, auch vom Feuerknopf aus'],
      ['Feuern, werfen, heilen', 'Großer Knopf rechts'], ['Zielen', 'Visierknopf an- und ausschalten'], ['Springen, Fallschirm, Aufheben, Einsteigen, Aufhelfen', 'Hinweis in der Bildmitte antippen'],
      ['Waffe, Granate, Heilung wählen', 'Platz unten antippen'], ['Karte', 'Minimap antippen'], ['Inventar', 'Rucksack oben links'], ['Pause', 'Oben links'],
    ];
    const rows = [
      [['forward', 'left', 'back', 'right'], 'Bewegen, im Fahrzeug lenken und Gas geben'], [['jump'], 'Springen, aus dem Bus abspringen, Fallschirm öffnen, Handbremse'],
      [['sprint'], 'Sprinten'], [['crouch', 'prone'], 'Ducken und hinlegen'], [['reload'], 'Nachladen'], [['interact'], 'Aufheben, Kisten öffnen, aufhelfen'],
      [['vehicle'], 'Fahrzeug ein- und aussteigen'], [['seat'], 'Sitzplatz wechseln'], [['slot1', 'slot2', 'slot3'], 'Waffen'], [['slot4', 'slot5', 'slot6'], 'Wurf, Heilung, Fäuste'],
      [['inventory'], 'Inventar'], [['map'], 'Karte, Klick setzt eine Markierung'], [['ping'], 'Blickziel markieren'], [['emote'], 'Halten und mit der Maus ein Emote wählen'], [['view'], 'Ego- oder Schulterkamera'], [['drop'], 'Gehaltene Waffe ablegen'],
    ];
    return el('div', { class: 'sheet-body two' },
      el('section', {}, el('h3', { text: 'So läuft eine Partie' }),
        el('ol', {},
          el('li', { text: `Der Bus überfliegt die Insel. Nach dem Countdown springst du ab und steuerst ${touch ? 'mit beiden Daumen' : 'mit Maus und Tasten'}, wo du landest.` }),
          el('li', { text: 'Der Fallschirm öffnet sich von selbst. Nase nach unten bedeutet Tempo; zu hart gelandet kostet Leben.' }),
          el('li', { text: 'Waffen, Munition und Westen liegen in Gebäuden und Kisten. Die Farbe zeigt die Seltenheit: Grau, Grün, Blau, Violett, Gold.' }),
          el('li', { text: 'Der weiße Kreis auf der Karte ist die nächste sichere Zone. Außerhalb verlierst du Leben, mit jeder Phase schneller.' }),
          el('li', { text: 'Schüsse und Schritte sind weit zu hören, auch für die anderen.' }),
          el('li', { text: 'Im Team gehst du erst zu Boden: Auf dem Rücken kriechst du zu deinen Leuten, und wer steht, kann dir aufhelfen. Liegt das ganze Team, ist es vorbei.' })),
        el('h3', { text: 'Im Gefecht' }),
        el('ul', {},
          el('li', { text: 'Zielen, Stehenbleiben und Ducken machen Schüsse genauer. Nach dem Loslassen beruhigt sich der Rückstoß.' }),
          el('li', { text: 'Holz, Glas und dünnes Blech lassen sich durchschießen, Beton nicht.' }),
          el('li', { text: 'Kugeln fallen auf Entfernung ab. Auf weite Ziele musst du höher zielen und vorhalten.' }))),
      el('section', {}, el('h3', { text: 'Steuerung' }),
        touch ? el('div', { class: 'keys' }, touchRows.map(([a, b]) => el('p', {}, el('span', { text: a }), el('b', { text: b })))) : el('div', { class: 'keys' }, el('p', {}, el('span', { text: 'Umsehen' }), el('kbd', { text: 'Maus' })), el('p', {}, el('span', { text: 'Feuern, werfen, heilen' }), el('kbd', { text: 'Linke Maustaste' })), el('p', {}, el('span', { text: 'Zielen' }), el('kbd', { text: 'Rechte Maustaste' })),
          rows.map(([a, t]) => el('p', {}, el('span', { text: t }), el('span', { class: 'caps' }, a.map((x) => el('kbd', { text: keyName(k[x]) }))))), el('p', {}, el('span', { text: 'Pause' }), el('kbd', { text: 'Esc' })))));
  }

  // ---------------------------------------------------------------- Pause und Ergebnis

  /** Einstieg in eine Partie, die der Gastgeber gestartet hat: Der Mausfang braucht einen Klick. */
  enter() {
    this._show('enter', el('div', { class: 'sheet small' }, el('header', {}, el('h2', { text: 'Es geht los' })), el('div', { class: 'stack' },
      el('p', { text: 'Die Partie läuft schon. Mit einem Klick übernimmst du deine Figur.' }),
      el('button', { type: 'button', class: 'primary', id: 'resume', text: 'Mitspielen', onclick: () => this.hooks.resume() }))));
  }

  pause(spectating) {
    const { role } = this.party;
    const again = () => this.pause(spectating);
    this._show('pause', el('div', { class: 'sheet small' }, el('header', {}, el('h2', { text: role ? 'Menü' : 'Pause' })),
      el('div', { class: 'stack' },
        role && el('p', { text: 'Die gemeinsame Partie läuft weiter.' }),
        el('button', { type: 'button', class: 'primary', id: 'resume', text: spectating ? 'Weiter zuschauen' : 'Weiterspielen', onclick: () => this.hooks.resume() }),
        el('button', { type: 'button', id: 'pause-settings', text: 'Einstellungen', onclick: () => this._sheet('settings', again) }),
        el('button', { type: 'button', id: 'pause-help', text: 'Anleitung', onclick: () => this._sheet('help', again) }),
        el('button', { type: 'button', id: 'quit', text: role === 'host' ? 'Partie für alle beenden' : 'Partie verlassen', onclick: () => this.hooks.quit() }))));
  }

  /** r = { won, place, of, player, match, canSpectate } */
  result(r) {
    const { stats, killedBy, killInfo } = r.player;
    const team = TEAM_MODES[r.match.options.mode].size > 1;
    let line = r.won ? (team ? 'Dein Team steht als letztes.' : 'Du stehst als Letzter.') : '';
    if (!r.won && killInfo) line = killedBy ? `Ausgeschieden durch ${killedBy.name}${killInfo.dist > 1 ? ` aus ${Math.round(killInfo.dist)} m` : ''}.` : `Ausgeschieden an ${CAUSE[killInfo.kind] || 'einer Verletzung'}.`;
    if (!r.won && r.match.winner) line += ` Gewonnen hat ${r.match.winner.members.map((m) => m.name).join(', ')}.`;
    const acc = stats.shots ? Math.round((Math.min(stats.hits, stats.shots) / stats.shots) * 100) : 0;
    const { role } = this.party;
    const big = [['Eliminierungen', stats.kills], ['Überlebenszeit', clock(stats.time)], ['Schaden verursacht', Math.round(stats.damage)]];
    const rest = [['Trefferquote', `${acc} %`], ['Kopftreffer', stats.headshots], ['Weiteste Eliminierung', `${Math.round(stats.longest)} m`], ['Schaden erlitten', Math.round(stats.taken)], ['Geheilt', Math.round(stats.healed)], ['Strecke', `${(stats.distance / 1000).toFixed(1).replace('.', ',')} km`]];
    this._show(r.won ? 'result won' : 'result', el('div', { class: 'score' },
      el('h1', { text: r.won ? 'Sieg' : `Platz ${r.place}` }),
      el('p', { class: 'lead', text: `Platz ${r.place} von ${r.of}. ${line}` }),
      el('dl', { class: 'big' }, big.map(([t, v]) => el('div', {}, el('dd', { text: v }), el('dt', { text: t })))),
      el('dl', { class: 'rest' }, rest.map(([t, v]) => el('div', {}, el('dt', { text: t }), el('dd', { text: v })))),
      el('div', { class: 'go' },
        role !== 'client' && el('button', { type: 'button', class: 'primary', id: 'again', text: role ? 'Neue Partie für alle' : 'Neue Partie', onclick: () => this.hooks.again() }),
        r.canSpectate && el('button', { type: 'button', id: 'watch', text: 'Zuschauen', onclick: () => this.hooks.spectate() }),
        el('button', { type: 'button', id: 'to-lobby', text: 'Zur Lobby', onclick: () => this.hooks.quit() })),
      role === 'client' && el('p', { class: 'later', text: 'Startet der Gastgeber die nächste Partie, bist du automatisch dabei.' })));
  }
}
