// Einzelne Spielregeln ohne Browser: Heilen und Schild, drei Waffenplätze, faire Bots. Aufruf: node tests/rules.mjs
import { TICK } from '../js/config.js';
import { applyInventory, packInventory } from '../js/net/codec.js';
import { GUN_SLOTS, Inventory, SLOT } from '../js/sim/inventory.js';
import { Match } from '../js/sim/match.js';
import { World } from '../js/sim/world/world.js';

const check = (ok, msg) => { console.log(ok ? '  ok    ' : '  FEHLER', msg); if (!ok) process.exitCode = 1; };
const world = await World.create();
const fresh = (humans = 1) => {
  const m = new Match(world, { mode: 'solo', difficulty: 'normal', players: 12, playerName: 'Test', color: '#fff', seed: 5, humans });
  m.bus.active = false;
  m.actors.forEach((a, i) => {
    Object.assign(a, { mode: 'ground', grounded: true, x: -140 + (i ? 300 : 0), z: 100 + i * 4 });
    a.y = world.groundY(a.x, a.z);
  });
  return m;
};
const still = (a, extra = {}) => Object.assign(a.cmd, { fwd: 0, right: 0, yaw: a.yaw, pitch: 0, fire: false, reload: false, jump: false, slot: -1 }, extra);

console.log('Heilen und Schild');
{
  const m = fresh(), p = m.player, denied = [];
  for (const a of m.actors) if (a !== p) a.brain = null;
  m.events.on('useDenied', (e) => denied.push(e.why));
  const run = (s) => { for (let i = 0; i < s / TICK; i++) { m.combat.stepActor(p, p.cmd, TICK); p.cmd.slot = -1; } };
  const press = (wait = 5) => { still(p, { fire: true }); run(0.05); still(p); run(wait); };
  for (const [kind, count] of [['bandage', 1], ['shieldS', 3], ['shieldL', 2]]) p.inv.pickup({ kind, count });
  p.hp = 50;
  still(p, { slot: SLOT.HEAL }); run(0.05);
  press();
  check(p.hp === 75 && p.inv.healKind === 'shieldS', 'nach der letzten Bandage liegt der Schild bereit');
  press();
  check(p.shield === 25, `kleiner Schild wirkt: ${p.shield}`);
  press();
  check(p.shield === 50 && p.inv.count('shieldS') === 1 && p.inv.healKind === 'shieldL', 'bei 50 rückt der große Schild nach');
  press(6);
  check(p.shield === 100, `großer Schild füllt auf: ${p.shield}`);
  press();
  check(p.shield === 100 && denied.at(-1) === 'shield' && p.inv.count('shieldL') === 1, 'voller Schild: Meldung statt Verbrauch');
  p.shield = 0;
  p.inv.active = SLOT.FISTS;
  still(p, { slot: SLOT.HEAL }); run(0.02);
  press();
  check(p.shield > 0, 'Drücken direkt nach dem Platzwechsel geht nicht verloren');
  p.shield = 40;
  m.damage(p, 30, { kind: 'ar', part: 'torso', source: m.actors[3], dist: 9 });
  check(Math.abs(p.shield - 16) < 0.01 && p.hp === 75, `Schild fängt Schaden vor dem Leben ab: ${p.shield}`);
  m.damage(p, 50, { kind: 'ar', part: 'torso', source: m.actors[3], dist: 9 });
  check(p.shield === 0 && Math.abs(p.hp - 51) < 0.01, `Rest geht aufs Leben: ${p.hp}`);
}

console.log('Waffenplätze');
{
  const inv = new Inventory();
  const gun = (kind, rarity = 1) => ({ kind, rarity, mag: 5, count: 1 });
  check(['ar', 'smg', 'sniper'].every((k, i) => { const r = inv.pickup(gun(k)); return r.slot === i && !r.dropped.length; }), 'drei Waffen finden Platz');
  inv.active = 2;
  const r = inv.pickup(gun('shotgun'));
  check(r.slot === 2 && r.dropped[0].kind === 'sniper', 'die vierte tauscht die aktive Waffe');
  check(inv.move('w2', 'w0') && inv.weapons.map((w) => w.kind).join() === 'shotgun,smg,ar', 'Plätze tauschen');
  check(inv.move('w1', 's0') && inv.slots[0].kind === 'smg' && inv.move('s0', 'w1') && inv.weapons[1].kind === 'smg', 'in den Rucksack und zurück');
  const copy = new Inventory();
  applyInventory(copy, JSON.parse(JSON.stringify(packInventory(inv))));
  check(copy.weapons.length === GUN_SLOTS && copy.weapons[2].kind === 'ar' && copy.active === 2, 'alle drei gehen durchs Netz');
  check(inv.drainAll().filter((w) => w.mag).length === 3 && inv.weapons.every((w) => w === null), 'beim Ausscheiden fallen alle drei');
}

console.log('Bots untereinander');
for (const near of [true, false]) {
  // Zwei Bots verschiedener Teams mit Blick aufeinander, in der Zeit der Schonfrist
  const m = fresh(), [p, a, b] = m.actors;
  m.actors.slice(3).forEach((o) => { o.alive = false; });
  let hits = 0, onMe = 0;
  m.events.on('hit', (e) => { if (e.target === p) onMe++; else if (e.source?.isBot) hits++; });
  Object.assign(p, near ? { x: -140, z: 160 } : { x: 380, z: 380, hp: 1e9 });
  p.hp = 1e9;
  [[a, 100], [b, 118]].forEach(([o, z]) => { Object.assign(o, { x: -140, z, hp: 1e6 }); o.yaw = o.cmd.yaw = o === a ? Math.PI : 0; o.inv.pickup({ kind: 'ar', rarity: 1, mag: 30, count: 1 }); o.inv.pickup({ kind: 'medium', count: 120 }); o.inv.active = 0; o.brain.truce = 1e9; o.brain.state = 'Patrouille'; });
  for (const o of [p, a, b]) o.y = world.groundY(o.x, o.z);
  for (let i = 0; i < 15 / TICK; i++) { still(p); m.step(TICK); }
  check(near ? hits > 5 : hits === 0, near ? `in der Nähe eines Menschen bekämpfen sie einander: ${hits} Treffer, ${onMe} auf den Menschen` : 'weitab halten sie die Schonfrist ein');
}
console.log(process.exitCode ? 'Test fehlgeschlagen.' : 'Alle Prüfungen bestanden.');
