// Menüs: Lobby, Einstellungen, Anleitung, Pause und Ergebnis.
import { DIFFICULTY, OUTFIT_COLORS, TEAM_MODES } from '../config.js';
import { DEFAULT_KEYS, KEY_LABELS, keyName, settings } from '../core/settings.js';
import { QUALITY } from '../render/quality.js';
import { clock, el } from './dom.js';

const DAYTIME = { zyklus: 'Zyklus', morgen: 'Morgen', mittag: 'Mittag', abend: 'Abend', nacht: 'Nacht' };
const MODE_HINT = { solo: 'Jeder gegen jeden', duo: 'Zu zweit, ein Bot an deiner Seite', squad: 'Zu viert, drei Bots an deiner Seite' };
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
  /** hooks: { start, resume, quit, spectate, again, colorChanged, captureKey, click } */
  constructor(root, hooks) {
    this.root = root;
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
    const mode = settings.get('mode');
    const hint = el('p', { class: 'hint', text: MODE_HINT[mode] });
    const name = el('input', { id: 'player-name', type: 'text', maxlength: '16', autocomplete: 'off', spellcheck: 'false', value: settings.get('name') });
    name.addEventListener('input', () => settings.set('name', name.value.trim() || 'Spieler'));
    const colors = el('fieldset', { class: 'colors' }, el('legend', { text: 'Kleidung' }), el('div', {}, OUTFIT_COLORS.map((c) => el('label', { title: c.name },
      el('input', { type: 'radio', name: 'color', id: `color-${c.name}`, 'aria-label': c.name, checked: c.hex === settings.get('color'), onchange: () => { settings.set('color', c.hex); this.hooks.colorChanged(c.hex); } }), el('span', { style: `background:${c.hex}` })))));
    // Kein Formularversand: eingebettete Rahmen dürfen ihn sperren
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.hooks.start(); } });
    const form = el('div', { class: 'form' },
      el('h1', { text: 'Letzte Zone' }),
      el('p', { class: 'lead', text: 'Abspringen, Ausrüstung finden, in der Zone bleiben. Wer als Letzter steht, gewinnt.' }),
      el('label', { class: 'field', for: 'player-name' }, el('span', { text: 'Dein Name' }), name),
      colors,
      choice('mode', 'Modus', Object.fromEntries(Object.entries(TEAM_MODES).map(([k, v]) => [k, v.name])), mode, (k) => { settings.set('mode', k); hint.textContent = MODE_HINT[k]; }), hint,
      choice('difficulty', 'Gegner', Object.fromEntries(Object.entries(DIFFICULTY).map(([k, v]) => [k, v.name])), settings.get('difficulty'), (k) => settings.set('difficulty', k)),
      choice('players', 'Teilnehmer', { 20: '20', 30: '30', 40: '40', 60: '60' }, settings.get('players'), (k) => settings.set('players', +k)),
      choice('daytime', 'Tageszeit', DAYTIME, settings.get('daytime'), (k) => { settings.set('daytime', k); }),
      el('div', { class: 'links' }, el('button', { type: 'button', id: 'open-help', text: 'Anleitung', onclick: () => this._sheet('help', () => this.lobby()) }), el('button', { type: 'button', id: 'open-settings', text: 'Einstellungen', onclick: () => this._sheet('settings', () => this.lobby()) })),
      el('div', { class: 'go' }, el('button', { type: 'button', class: 'primary', id: 'start', text: 'Partie starten', onclick: () => this.hooks.start() })));
    this._show('lobby', form);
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
      ['Feuern, werfen, heilen', 'Großer Knopf rechts'], ['Zielen', 'Visierknopf an- und ausschalten'], ['Springen, Fallschirm, Aufheben, Einsteigen', 'Hinweis in der Bildmitte antippen'],
      ['Waffe, Granate, Heilung wählen', 'Platz unten antippen'], ['Karte', 'Minimap antippen'], ['Inventar', 'Rucksack oben links'], ['Pause', 'Oben links'],
    ];
    const rows = [
      [['forward', 'left', 'back', 'right'], 'Bewegen, im Fahrzeug lenken und Gas geben'], [['jump'], 'Springen, aus dem Bus abspringen, Fallschirm öffnen, Handbremse'],
      [['sprint'], 'Sprinten'], [['crouch', 'prone'], 'Ducken und hinlegen'], [['reload'], 'Nachladen'], [['interact'], 'Aufheben und Kisten öffnen'],
      [['vehicle'], 'Fahrzeug ein- und aussteigen'], [['seat'], 'Sitzplatz wechseln'], [['slot1', 'slot2', 'slot3', 'slot4', 'slot5'], 'Primär, Sekundär, Wurf, Heilung, Fäuste'],
      [['inventory'], 'Inventar'], [['map'], 'Karte, Klick setzt eine Markierung'], [['ping'], 'Blickziel markieren'], [['emote'], 'Halten und mit der Maus ein Emote wählen'], [['view'], 'Ego- oder Schulterkamera'], [['drop'], 'Gehaltene Waffe ablegen'],
    ];
    return el('div', { class: 'sheet-body two' },
      el('section', {}, el('h3', { text: 'So läuft eine Partie' }),
        el('ol', {},
          el('li', { text: `Der Bus überfliegt die Insel. Nach dem Countdown springst du ab und steuerst ${touch ? 'mit beiden Daumen' : 'mit Maus und Tasten'}, wo du landest.` }),
          el('li', { text: 'Der Fallschirm öffnet sich von selbst. Nase nach unten bedeutet Tempo; zu hart gelandet kostet Leben.' }),
          el('li', { text: 'Waffen, Munition und Westen liegen in Gebäuden und Kisten. Die Farbe zeigt die Seltenheit: Grau, Grün, Blau, Violett, Gold.' }),
          el('li', { text: 'Der weiße Kreis auf der Karte ist die nächste sichere Zone. Außerhalb verlierst du Leben, mit jeder Phase schneller.' }),
          el('li', { text: 'Schüsse und Schritte sind weit zu hören, auch für die anderen.' })),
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

  pause(spectating) {
    const again = () => this.pause(spectating);
    this._show('pause', el('div', { class: 'sheet small' }, el('header', {}, el('h2', { text: 'Pause' })),
      el('div', { class: 'stack' },
        el('button', { type: 'button', class: 'primary', id: 'resume', text: spectating ? 'Weiter zuschauen' : 'Weiterspielen', onclick: () => this.hooks.resume() }),
        el('button', { type: 'button', id: 'pause-settings', text: 'Einstellungen', onclick: () => this._sheet('settings', again) }),
        el('button', { type: 'button', id: 'pause-help', text: 'Anleitung', onclick: () => this._sheet('help', again) }),
        el('button', { type: 'button', id: 'quit', text: 'Partie verlassen', onclick: () => this.hooks.quit() }))));
  }

  /** r = { won, place, of, player, match, canSpectate } */
  result(r) {
    const { stats, killedBy, killInfo } = r.player;
    const team = TEAM_MODES[r.match.options.mode].size > 1;
    let line = r.won ? (team ? 'Dein Team steht als letztes.' : 'Du stehst als Letzter.') : '';
    if (!r.won && killInfo) line = killedBy ? `Ausgeschieden durch ${killedBy.name}${killInfo.dist > 1 ? ` aus ${Math.round(killInfo.dist)} m` : ''}.` : `Ausgeschieden an ${CAUSE[killInfo.kind] || 'einer Verletzung'}.`;
    if (!r.won && r.match.winner) line += ` Gewonnen hat ${r.match.winner.members.map((m) => m.name).join(', ')}.`;
    const acc = stats.shots ? Math.round((Math.min(stats.hits, stats.shots) / stats.shots) * 100) : 0;
    const big = [['Eliminierungen', stats.kills], ['Überlebenszeit', clock(stats.time)], ['Schaden verursacht', Math.round(stats.damage)]];
    const rest = [['Trefferquote', `${acc} %`], ['Kopftreffer', stats.headshots], ['Weiteste Eliminierung', `${Math.round(stats.longest)} m`], ['Schaden erlitten', Math.round(stats.taken)], ['Geheilt', Math.round(stats.healed)], ['Strecke', `${(stats.distance / 1000).toFixed(1).replace('.', ',')} km`]];
    this._show(r.won ? 'result won' : 'result', el('div', { class: 'score' },
      el('h1', { text: r.won ? 'Sieg' : `Platz ${r.place}` }),
      el('p', { class: 'lead', text: `Platz ${r.place} von ${r.of}. ${line}` }),
      el('dl', { class: 'big' }, big.map(([t, v]) => el('div', {}, el('dd', { text: v }), el('dt', { text: t })))),
      el('dl', { class: 'rest' }, rest.map(([t, v]) => el('div', {}, el('dt', { text: t }), el('dd', { text: v })))),
      el('div', { class: 'go' },
        el('button', { type: 'button', class: 'primary', id: 'again', text: 'Neue Partie', onclick: () => this.hooks.again() }),
        r.canSpectate && el('button', { type: 'button', id: 'watch', text: 'Zuschauen', onclick: () => this.hooks.spectate() }),
        el('button', { type: 'button', id: 'to-lobby', text: 'Zur Lobby', onclick: () => this.hooks.quit() }))));
  }
}
