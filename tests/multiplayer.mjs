// Mehrspielertest ohne Browser: ein Gastgeber und drei Mitspieler, deren Figuren von Bots gesteuert werden.
// Die Leitung dazwischen verzögert Nachrichten unregelmäßig. Aufruf: node tests/multiplayer.mjs [solo|duo|squad] [Startwert]
import { TICK } from '../js/config.js';
import { HostSession } from '../js/net/hostSession.js';
import { RemoteSession } from '../js/net/remoteSession.js';
import { Bot } from '../js/sim/ai/bot.js';
import { World } from '../js/sim/world/world.js';

const mode = process.argv[2] || 'squad', seed = Number(process.argv[3] || 7);
const assert = (ok, msg) => { if (!ok) { console.error('FEHLER:', msg); process.exitCode = 1; } };
const people = ['Anna', 'Ben', 'Cem', 'Dora'].map((name, i) => ({ name, color: ['#7a2e35', '#2f4a66', '#c2632a', '#59643d'][i] }));
const worlds = [];
for (let i = 0; i < 4; i++) worlds.push(await World.create());

let now = 0, bytes = 0, sent = 0;
const wire = [];
const post = (to, text) => {
  bytes += text.length;
  sent++;
  // 60 bis 180 ms Laufzeit, Reihenfolge bleibt erhalten
  const at = Math.max(now + 0.06 + Math.random() * 0.12, (wire.findLast((w) => w.to === to)?.at || 0));
  wire.push({ to, at, text });
};
const host = new HostSession(worlds[0], { mode, difficulty: 'normal', players: 40, people, seed }, [1, 2, 3], (id, text) => post(id, text));
const clients = new Map();
const seen = {};
const join = (id) => {
  const snap = JSON.parse(JSON.stringify(host.snapshot(id, {})));
  const s = new RemoteSession(worlds[id], snap, (msg) => post(0, JSON.stringify([id, msg])));
  s.player.brain = new Bot(s.match, s.player, 'normal');
  for (const t of ['shot', 'hit', 'kill', 'pickup', 'chest', 'glass', 'vehicleEnter', 'explosion', 'full']) s.match.events.on(t, () => { seen[t] = (seen[t] || 0) + 1; });
  clients.set(id, s);
  return s;
};
for (const id of [1, 2, 3]) join(id);
host.player.brain = new Bot(host.match, host.player, 'normal');

const drive = (s) => {
  s.match.pathBudget = 2;                  // Rechenzeit für die Wegsuche des Steuer-Bots
  if (s.player.alive && s.player.brain) s.player.brain.think(TICK);
  const { ...cmd } = s.player.cmd;
  s.held = cmd;
};
const err = [], hostErr = [];
let left = false, back = false;
const t0 = performance.now();
while (host.match.phase !== 'end' && now < 700) {
  now += TICK;
  host.held = {};
  host.advance(TICK);
  for (const s of clients.values()) { drive(s); s.advance(TICK); }
  while (wire.length) {
    const i = wire.findIndex((w) => w.at <= now);
    if (i < 0) break;
    const [{ to, text }] = wire.splice(i, 1);
    const msg = JSON.parse(text);
    if (to === 0) host.peers.get(msg[0])?.receive(msg[1]);
    else clients.get(to)?.receive(msg);
  }
  // Einer geht nach zwei Minuten, später nimmt jemand anderes einen Bot-Platz ein
  if (!left && now > 120) { left = true; host.remove(3); clients.delete(3); }
  if (!back && now > 150) { back = true; if (host.add(3, 'Emil', '#3c4147')) join(3); }
  if (Math.round(now * 60) % 60 === 0) {
    for (const [id, s] of clients) {
      assert(Number.isFinite(s.player.x + s.player.y + s.player.z), 'NaN beim Mitspieler');
      const p = host.peers.get(id);
      if (s.player.alive && p.actor.alive && s.player.mode !== 'bus') hostErr.push(Math.hypot(p.actor.x - s.player.x, p.actor.z - s.player.z));
      for (const a of s.match.actors) {
        const h = host.match.actors[a.id - 1];
        if (a !== s.player && a.alive && h.alive && a.mode === 'ground' && h.mode === 'ground' && !h.remote) err.push(Math.hypot(a.x - h.x, a.z - h.z));
      }
    }
  }
}
// Reste zustellen und Endstände vergleichen
for (let i = 0; i < 120; i++) {
  now += TICK;
  host.advance(TICK);
  while (wire.length && wire[0].at <= now + 5) { const { to, text } = wire.shift(); const msg = JSON.parse(text); if (to) clients.get(to)?.receive(msg); else host.peers.get(msg[0])?.receive(msg[1]); }
  for (const s of clients.values()) s.advance(TICK);
}
const q = (l, p) => { const s = [...l].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) * p)].toFixed(2) : '-'; };
const m = host.match;
console.log(`${mode}: ${m.phase} nach ${(m.time / 60).toFixed(1)} min, Sieger ${m.winner?.members.map((a) => a.name)}, gerechnet in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
console.log(`  Abweichung fremder Figuren Median ${q(err, 0.5)} m, 95 % ${q(err, 0.95)} m; Mitspieler beim Gastgeber Median ${q(hostErr, 0.5)} m, 95 % ${q(hostErr, 0.95)} m`);
console.log(`  Daten ${(bytes / 1024 / m.time).toFixed(0)} kB/s bei ${(sent / m.time).toFixed(0)} Nachrichten/s für alle zusammen; Ereignisse ${JSON.stringify(seen)}`);
for (const [id, s] of clients) {
  const h = host.peers.get(id).actor, c = s.player;
  console.log(`  ${c.name}: Platz ${c.placement}/${h.placement}, Abschüsse ${c.stats.kills}/${h.stats.kills}, Schaden ${Math.round(c.stats.damage)}, ${c.alive ? 'lebt' : `ausgeschieden bei ${Math.round(c.deathT)} s (${c.killInfo?.kind})`}`);
  assert(s.match.phase === m.phase, `${c.name}: Partie endet nicht`);
  assert(c.placement === h.placement && c.stats.kills === h.stats.kills, `${c.name}: Ergebnis weicht ab`);
  for (const a of s.match.actors) assert(a.alive === m.actors[a.id - 1].alive, `${a.name} lebt nur auf einer Seite`);
  assert(s.match.loot.items.size === m.loot.items.size, `Beute ${s.match.loot.items.size}/${m.loot.items.size}`);
  assert([...m.loot.items.keys()].every((k) => s.match.loot.items.has(k)), 'Beute unterscheidet sich');
  assert(m.world.glass.every((g, i) => !g.broken || worlds[id].glass[i].broken), 'Glas unterscheidet sich');
  assert(s.match.loot.chests.every((k, i) => k.open === m.loot.chests[i].open), 'Kisten unterscheiden sich');
  s.match.vehicles.list.forEach((v, i) => { const w = m.vehicles.list[i]; assert(Math.hypot(v.x - w.x, v.z - w.z) < 3 && v.alive === w.alive, `Fahrzeug ${i} weicht ${Math.hypot(v.x - w.x, v.z - w.z).toFixed(1)} m ab`); });
}
assert(m.phase === 'end', 'Partie endet nicht');
if (!process.exitCode) console.log('Alle Prüfungen bestanden.');
