// Übersichtskarte (rund, eingenordet) und große Karte mit Markierung per Klick.
import { clamp, lerp, lerpAngle } from '../core/math.js';
import { closeButton, el } from './dom.js';
import { MAP_SIZE, toMap } from './worldMap.js';

const ZONE = '#7ad7ff', SAFE = '#ffffff', PING = { move: '#4fc3ff', enemy: '#ff5a3c', loot: '#ffd257' };
export const TEAM_COLORS = ['#ff6a2b', '#ffd257', '#62d08a', '#6fb7ff'];

function arrow(g, x, y, yaw, size, color) {
  g.save();
  g.translate(x, y);
  g.rotate(-yaw);
  g.beginPath();
  g.moveTo(0, -size);
  g.lineTo(size * 0.72, size * 0.85);
  g.lineTo(0, size * 0.45);
  g.lineTo(-size * 0.72, size * 0.85);
  g.closePath();
  g.fillStyle = color;
  g.strokeStyle = 'rgba(16,20,22,.9)';
  g.lineWidth = Math.max(1.5, size * 0.22);
  g.stroke();
  g.fill();
  g.restore();
}

/** Zeichnet Zone, Busroute, Team und Markierungen; p bildet Weltkoordinaten auf Pixel ab, k = Pixel je Meter. */
function overlay(g, match, team, subject, alpha, p, k, big) {
  const { zone, bus } = match;
  if (zone.active) {
    g.save();
    // Fläche außerhalb der Zone einfärben
    g.beginPath();
    g.rect(-20, -20, g.canvas.width + 40, g.canvas.height + 40);
    g.arc(...p(zone.x, zone.z), Math.max(0, zone.r * k), 0, Math.PI * 2, true);
    g.fillStyle = 'rgba(36,96,150,.38)';
    g.fill('evenodd');
    g.restore();
    g.strokeStyle = ZONE;
    g.lineWidth = big ? 4 : 3;
    g.beginPath();
    g.arc(...p(zone.x, zone.z), Math.max(0, zone.r * k), 0, Math.PI * 2);
    g.stroke();
    if (zone.next && zone.next.r > 0) {
      g.strokeStyle = SAFE;
      g.lineWidth = big ? 3 : 2.2;
      g.beginPath();
      g.arc(...p(zone.next.x, zone.next.z), zone.next.r * k, 0, Math.PI * 2);
      g.stroke();
      if (subject && Math.hypot(subject.x - zone.next.x, subject.z - zone.next.z) > zone.next.r) {
        g.setLineDash([6, 6]);
        g.beginPath();
        g.moveTo(...p(subject.x, subject.z));
        g.lineTo(...p(zone.next.x, zone.next.z));
        g.stroke();
        g.setLineDash([]);
      }
    }
  }
  if (bus.active && bus.progress < 1) {
    g.strokeStyle = 'rgba(255,255,255,.85)';
    g.lineWidth = 2.5;
    g.setLineDash([10, 7]);
    g.beginPath();
    g.moveTo(...p(bus.sx, bus.sz));
    g.lineTo(...p(bus.sx + bus.dx * bus.length, bus.sz + bus.dz * bus.length));
    g.stroke();
    g.setLineDash([]);
    arrow(g, ...p(bus.x, bus.z), bus.yaw, big ? 13 : 10, '#ffffff');
  }
  const ping = match.teamPing(team);
  if (ping && match.time - ping.t < 14) {
    const [x, y] = p(ping.x, ping.z);
    g.fillStyle = PING[ping.kind];
    g.strokeStyle = '#101416';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x - 6, y - 11);
    g.arc(x, y - 13, 6.5, Math.PI * 0.85, Math.PI * 0.15);
    g.closePath();
    g.stroke();
    g.fill();
  }
  match.teams[team].members.forEach((a, i) => {
    if (!a.alive || a === subject || a.mode === 'bus') return;
    arrow(g, ...p(lerp(a.px, a.x, alpha), lerp(a.pz, a.z, alpha)), a.yaw, big ? 10 : 7, TEAM_COLORS[i % 4]);
  });
  if (subject && subject.mode !== 'bus') {
    const i = match.teams[subject.team].members.indexOf(subject);
    arrow(g, ...p(lerp(subject.px, subject.x, alpha), lerp(subject.pz, subject.z, alpha)), lerpAngle(subject.pyaw, subject.yaw, alpha), big ? 13 : 9.5, TEAM_COLORS[Math.max(0, i)]);
  }
}

export class Minimap {
  constructor(canvas, image) {
    this.canvas = canvas;
    this.image = image;
    this.g = canvas.getContext('2d');
    this.range = 110;
    this.t = 0;
  }

  update(dt, match, team, subject, alpha, speed) {
    this.t -= dt;
    if (this.t > 0) return;
    this.t = 1 / 30;
    const { g, canvas } = this;
    const S = canvas.width;
    const want = subject.mode === 'bus' || subject.mode === 'fall' || subject.mode === 'chute' ? 330 : 105 + clamp(speed / 28, 0, 1) * 85;
    this.range += (want - this.range) * 0.08;
    const k = S / 2 / this.range;
    const x = lerp(subject.px, subject.x, alpha), z = lerp(subject.pz, subject.z, alpha);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = 'rgb(42,86,110)';
    g.fillRect(0, 0, S, S);
    g.imageSmoothingEnabled = true;
    g.drawImage(this.image, S / 2 - toMap(x) * k, S / 2 - toMap(z) * k, MAP_SIZE * k, MAP_SIZE * k);
    overlay(g, match, team, subject, alpha, (a, b) => [S / 2 + (a - x) * k, S / 2 + (b - z) * k], k, false);
  }
}

export class BigMap {
  constructor(root, image, world, onPing, onClose) {
    this.root = root;
    this.image = image;
    this.canvas = el('canvas', { width: 1024, height: 1024, 'aria-label': 'Karte der Insel' });
    this.g = this.canvas.getContext('2d');
    this.world = world;
    this.open = false;
    root.append(el('div', { class: 'map-sheet' }, this.canvas, el('div', { class: 'map-foot' }, el('p', { text: 'Ein Klick oder Tippen setzt eine Markierung für dein Team. Der weiße Kreis zeigt die nächste Zone.' }), closeButton('map-close', () => onClose()))));
    this.canvas.addEventListener('click', (e) => {
      const r = this.canvas.getBoundingClientRect();
      onPing(((e.clientX - r.left) / r.width) * 1024 - 512, ((e.clientY - r.top) / r.height) * 1024 - 512);
    });
  }

  toggle(on) {
    this.open = on;
    this.root.hidden = !on;
  }

  draw(match, team, subject, alpha) {
    const { g } = this;
    g.drawImage(this.image, 0, 0);
    g.strokeStyle = 'rgba(20,30,34,.16)';
    g.lineWidth = 1;
    for (let i = 128; i < 1024; i += 128) {
      g.beginPath();
      g.moveTo(i, 0); g.lineTo(i, 1024);
      g.moveTo(0, i); g.lineTo(1024, i);
      g.stroke();
    }
    overlay(g, match, team, subject, alpha, (x, z) => [toMap(x), toMap(z)], 1, true);
    g.textAlign = 'center';
    g.font = '600 25px "Barlow Condensed", "Arial Narrow", sans-serif';
    g.lineJoin = 'round';
    for (const t of this.world.towns) {
      const y = toMap(t.z) - t.hz - 9;
      g.strokeStyle = 'rgba(246,243,234,.92)';
      g.lineWidth = 6;
      g.strokeText(t.name, toMap(t.x), y);
      g.fillStyle = '#20282a';
      g.fillText(t.name, toMap(t.x), y);
    }
  }
}
