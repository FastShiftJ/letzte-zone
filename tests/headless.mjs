// Headless-Test der Simulation: reine Bot-Partien ohne Browser.
// Aufruf: node tests/headless.mjs [solo|duo|squad] [Startwert]   (ohne Angabe: alle drei Modi)
import { TICK } from '../js/config.js';
import { STATE } from '../js/sim/ai/bot.js';
import { Match } from '../js/sim/match.js';
import { World } from '../js/sim/world/world.js';

const assert = (ok, msg) => { if (!ok) { console.error('FEHLER:', msg); process.exitCode = 1; } };
const world = await World.create();
const modes = process.argv[2] ? [process.argv[2]] : ['solo', 'duo', 'squad'];
const seed = Number(process.argv[3] || 1000);

for (const mode of modes) {
  const m = new Match(world, { mode, difficulty: 'normal', players: 40, playerName: 'Test', color: '#fff', seed, humans: 0 });
  const count = {}, causes = {}, states = {};
  const curve = [];
  let hard = 0;
  for (const type of ['shot', 'kill', 'pickup', 'chest', 'explosion', 'glass', 'smoke', 'useEnd', 'reload', 'hit']) m.events.on(type, () => { count[type] = (count[type] || 0) + 1; });
  m.events.on('kill', ({ info }) => { causes[info.kind] = (causes[info.kind] || 0) + 1; });
  m.events.on('hit', ({ info }) => { if (info.kind === 'fall') hard++; });
  const t0 = performance.now();
  let ticks = 0, worst = 0;
  while (m.phase !== 'end' && m.time < 900) {
    const s = performance.now();
    m.step(TICK);
    worst = Math.max(worst, performance.now() - s);
    ticks++;
    if (ticks % 60 === 0) {
      for (const a of m.actors) {
        if (!a.alive) continue;
        if (a.brain) states[a.brain.state] = (states[a.brain.state] || 0) + 1;
        assert(Number.isFinite(a.x + a.y + a.z + a.yaw + a.pitch), `NaN bei ${a.name}`);
        if (a.mode === 'ground') assert(a.y > world.field.height(a.x, a.z) - 0.6, `${a.name} unter dem Gelände (${a.x.toFixed(1)}, ${a.y.toFixed(1)}, ${a.z.toFixed(1)})`);
      }
    }
    if (ticks % 3600 === 0) curve.push(m.aliveCount);
  }
  const ms = (performance.now() - t0) / ticks;
  assert(m.phase === 'end', 'Partie endet nicht');
  const places = m.teams.map((t) => t.placement).sort((a, b) => a - b);
  assert(places[0] === 1 && places.every((p, k) => p === k + 1), 'Platzierungen lückenhaft: ' + places.join(','));
  assert(count.shot > 50 && count.kill >= 30, 'Zu wenig Kampfgeschehen');
  assert(JSON.stringify(m.snapshot()).length < 20000, 'Zustandsabbild zu groß');
  for (const s of [STATE.PATROL, STATE.SEARCH, STATE.ATTACK, STATE.HEAL, STATE.LOOT, STATE.ZONE]) assert(states[s] > 0, `Zustand ${s} nie erreicht`);
  console.log(`${mode}: Sieger ${m.winner ? m.winner.members.map((a) => `${a.name} (${a.stats.kills})`).join(', ') : 'niemand'} nach ${(m.time / 60).toFixed(1)} min`);
  console.log('  Lebende je Minute', curve.join(' '));
  console.log('  Ereignisse', JSON.stringify(count), 'Todesursachen', JSON.stringify(causes), 'Sturzschäden', hard);
  console.log('  Zustände', JSON.stringify(states));
  console.log(`  Schritt im Mittel ${ms.toFixed(3)} ms, Maximum ${worst.toFixed(1)} ms`);
}
console.log(process.exitCode ? 'Test fehlgeschlagen.' : 'Alle Prüfungen bestanden.');
