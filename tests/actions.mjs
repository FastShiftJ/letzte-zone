// Mehrspieler: Jede Aktion muss beim Gastgeber und bei allen Mitspielern ankommen. Aufruf: node tests/actions.mjs
import { TICK } from '../js/config.js';
import { HostSession } from '../js/net/hostSession.js';
import { RemoteSession } from '../js/net/remoteSession.js';
import { SLOT } from '../js/sim/inventory.js';
import { World } from '../js/sim/world/world.js';

let bad = 0;
const check = (ok, msg) => { console.log(ok ? '  ok    ' : '  FEHLER', msg); if (!ok) { bad++; process.exitCode = 1; } };
const worlds = [await World.create(), await World.create(), await World.create()];
const people = [['Anna', '#7a2e35'], ['Ben', '#2f4a66'], ['Cem', '#c2632a']].map(([name, color]) => ({ name, color }));
let now = 0;
const wire = [];
const post = (to, text) => wire.push({ to, text, at: Math.max(now + 0.04 + Math.random() * 0.08, wire.findLast((w) => w.to === to)?.at || 0) });
const host = new HostSession(worlds[0], { mode: 'duo', difficulty: 'normal', players: 20, people, seed: 3 }, [1, 2], post);
const H = host.match;
for (const a of H.actors) a.brain = null;                  // Statisten statt Bots

// Alle stehen in einer Reihe auf der ebensten freien Fläche neben einem Auto
const W = worlds[0];
let spot = null, flat = Infinity;
for (let x = -400; x <= 400; x += 10) {
  for (let z = -400; z <= 400; z += 10) {
    const h = W.field.height(x, z);
    if (h < 2) continue;
    let d = 0;
    for (let i = -30; i <= 30; i += 5) for (let k = -30; k <= 30; k += 5) d = Math.max(d, Math.abs(W.groundY(x + i, z + k) - h));
    if (d < flat) { flat = d; spot = { x, z }; }
  }
}
H.bus.active = false;
H.actors.forEach((a, i) => {
  const far = i >= 6;
  Object.assign(a, { mode: 'ground', grounded: true, x: spot.x + (far ? 300 + i : (i - 2) * 3), z: spot.z + (far ? 300 : 0) });
  a.y = W.groundY(a.x, a.z);
  a.px = a.x; a.py = a.y; a.pz = a.z;
});
H.loot.items.clear();
const [anna, ben, cem, dieb, ziel, ziel2] = H.actors;
const car = H.vehicles.list[0];
Object.assign(car, { x: ben.x, z: ben.z + 3.6, yaw: Math.PI / 2, settled: false });
car.y = W.groundY(car.x, car.z);
H.vehicles.remember(car);
ben.inv.weapons[0] = { kind: 'ar', count: 1, rarity: 1, mag: 30 };
ben.inv.active = 0;
ben.inv.addStack('frag', 2);
ben.inv.addStack('smoke', 1);
ben.inv.addStack('medium', 60);
ben.inv.addStack('medkit', 1);
anna.inv.weapons[0] = { kind: 'ar', count: 1, rarity: 0, mag: 30 };
anna.inv.active = 0;

const clients = [1, 2].map((id) => new RemoteSession(worlds[id], JSON.parse(JSON.stringify(host.snapshot(id, {}))), (m) => post(0, JSON.stringify([id, m]))));
const [B, C] = clients;
const log = [H, B.match, C.match].map((m) => { const l = []; for (const t of ['explosion', 'smoke', 'shot', 'hit', 'kill', 'ping', 'glass', 'chest', 'emote', 'vehicleEnter', 'vehicleExit', 'seat', 'full', 'reload', 'down', 'revived']) m.events.on(t, (e) => l.push([t, e])); return l; });
const saw = (i, t, f = () => true) => log[i].some(([k, e]) => k === t && f(e));
const run = (s) => {
  for (const end = now + s; now < end;) {
    now += TICK;
    host.advance(TICK);
    for (const c of clients) c.advance(TICK);
    for (let i; (i = wire.findIndex((w) => w.at <= now)) >= 0;) {
      const [{ to, text }] = wire.splice(i, 1);
      const m = JSON.parse(text);
      if (to) clients.find((c) => c.id === to || clients.indexOf(c) === to - 1)?.receive(m); else host.peers.get(m[0])?.receive(m[1]);
    }
  }
};
const aim = (s, t, extra = {}) => {
  const p = s.player, dx = t.x - p.x, dy = t.y + (t.downed ? 0.25 : 1.0) - p.eyeY(), dz = t.z - p.z;
  s.command({ fwd: 0, right: 0, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), sprint: false, jump: false, stance: 0, fire: false, ads: false, reload: false, slot: -1, ...extra });
};
const on = (s, a) => s.match.actors[a.id - 1];
for (const s of [host, B, C]) aim(s, ziel);
run(0.6);
check(B.player.name === 'Ben' && C.player.name === 'Cem' && B.player.inv.weapons[0]?.kind === 'ar', 'Snapshot: eigene Figur und Inventar');
check(Math.hypot(on(C, ben).x - ben.x, on(C, ben).z - ben.z) < 0.2, 'Positionen stimmen');

console.log('Bewegung');
aim(B, ziel, { fwd: 1, yaw: 0, pitch: 0 }); const bz = B.player.z; run(1.5); aim(B, ziel, { yaw: 0, pitch: 0 }); run(1);
check(bz - B.player.z > 4, `Mitspieler läuft ${(bz - B.player.z).toFixed(1)} m`);
check(Math.abs(ben.z - B.player.z) < 0.1 && Math.abs(on(C, ben).z - B.player.z) < 0.1, 'beim Gastgeber und beim anderen Mitspieler am selben Ort');
aim(host, ziel, { fwd: 1, yaw: 0, pitch: 0 }); run(1); aim(host, ziel, { yaw: 0, pitch: 0 }); run(1);
check([B, C].every((s) => Math.abs(on(s, anna).z - anna.z) < 0.1), 'Gastgeber läuft bei beiden Mitspielern');

console.log('Aufheben und Ablegen');
const place = (item, a) => H.loot.spawn(item, a.x + 0.4, a.y, a.z);
let e = place({ kind: 'vest2', count: 1 }, ben); run(1.1);
check(C.match.loot.items.has(e.id), 'neuer Bodenfund erscheint überall');
check(B.act({ type: 'pickup', id: e.id }) && !B.act({ type: 'pickup', id: e.id }), 'Aufheben angefragt, Doppelanfrage abgewiesen'); run(1.1);
check(B.player.inv.vest?.kind === 'vest2' && ben.inv.vest?.kind === 'vest2' && on(C, ben).inv.vest?.kind === 'vest2', 'Weste bei Ben, beim Gastgeber und bei Cem sichtbar');
check(![H, B.match, C.match].some((m) => m.loot.items.has(e.id)), 'Fund ist überall verschwunden');
B.act({ type: 'drop', ref: 'vest' }); run(1.1);
check(!ben.inv.vest && H.loot.items.size === 1 && C.match.loot.items.size === 1, 'Abgelegtes liegt überall');
H.loot.remove([...H.loot.items.keys()][0]);
const mid = { x: (B.player.x + C.player.x) / 2, y: ben.y, z: (B.player.z + C.player.z) / 2 };
e = H.loot.spawn({ kind: 'medkit', count: 1 }, mid.x, mid.y, mid.z); run(1.1);
const medkits = () => B.player.inv.count('medkit') + C.player.inv.count('medkit'), before = medkits();
const both = [B.act({ type: 'pickup', id: e.id }), C.act({ type: 'pickup', id: e.id })]; run(1.1);
check(both.some(Boolean) && medkits() === before + 1, `gleichzeitiges Aufheben (${both}): nur einer bekommt den Fund`);

console.log('Gefecht');
aim(B, on(B, ziel)); run(0.4); aim(B, on(B, ziel), { fire: true, ads: true }); run(0.15); aim(B, on(B, ziel)); run(0.6);
check(ziel.hp < 100 && Math.abs(on(C, ziel).hp - ziel.hp) < 1.1, `Ben trifft: ${Math.round(ziel.hp)} Leben beim Gastgeber, ${Math.round(on(C, ziel).hp)} bei Cem`);
check(saw(0, 'shot', (x) => x.actor === ben) && saw(2, 'shot', (x) => x.actor === on(C, ben)), 'Schüsse sind überall zu sehen');
check(ben.inv.weapons[0].mag === B.player.inv.weapons[0].mag && ben.inv.weapons[0].mag < 30, 'Magazin stimmt überein');
for (let i = 0; i < 16 && ziel.alive; i++) { aim(B, on(B, ziel), { fire: true, ads: true }); run(0.7); aim(B, on(B, ziel)); run(0.3); }
run(0.5);
check(!ziel.alive && !on(B, ziel).alive && !on(C, ziel).alive && B.player.stats.kills === 1, 'Ausscheiden und Abschuss gezählt');
aim(host, cem); run(0.3); aim(host, cem, { fire: true, ads: true }); run(0.12); aim(host, cem); run(0.6);
check(C.player.hp < 100 && Math.abs(C.player.hp - cem.hp) < 0.2, `Gastgeber trifft Cem: ${C.player.hp} Leben`);
aim(host, ben); run(0.3); aim(host, ben, { fire: true, ads: true }); run(0.3); aim(host, ben); run(0.5);
check(B.player.hp === 100, 'kein Schaden im eigenen Team');
aim(B, on(B, ziel2), { reload: true }); run(3); check(B.player.inv.weapons[0].mag === 30 && saw(0, 'reload'), 'Nachladen');
B.player.hp = ben.hp = 40; B.act({ type: 'use', kind: 'medkit' }); aim(B, on(B, ziel2)); run(8);
check(ben.hp > 90 && B.player.hp > 90, `Heilen: ${B.player.hp} Leben`);

console.log('Granaten');
const hp2 = ziel2.hp;
aim(B, on(B, ziel2), { slot: SLOT.THROW }); run(0.5); aim(B, on(B, ziel2), { fire: true, pitch: -0.2 }); run(0.1); aim(B, on(B, ziel2)); run(4);
check([0, 1, 2].every((i) => saw(i, 'explosion', (x) => x.kind === 'frag')) && log.every((l) => l.filter(([k]) => k === 'explosion').length === 1), 'Explosion genau einmal bei allen');
console.log('         Schaden am Ziel', Math.round(hp2 - ziel2.hp));
B.act({ type: 'select', kind: 'smoke' }); aim(B, on(B, ziel2), { fire: true, pitch: -0.2 }); run(0.1); aim(B, on(B, ziel2)); run(2.6);
check([H, B.match, C.match].every((m) => m.combat.smokes.length === 1), 'Rauch steht bei allen');

console.log('Welt');
const chest = H.loot.chests.find((c) => !c.open), old = [ben.x, ben.y, ben.z];
const teleport = (s, a, x, y, z) => { for (const q of [s.player, a]) Object.assign(q, { x, y, z, px: x, py: y, pz: z, vx: 0, vy: 0, vz: 0 }); };
teleport(B, ben, chest.x + 0.9, chest.y + 0.05, chest.z + 0.9); run(0.5);
B.act({ type: 'open', id: chest.id }); run(1.1);
check([H, B.match, C.match].every((m) => m.loot.chests.find((c) => c.id === chest.id).open), 'Kiste überall offen');
check([B, C].every((s) => s.match.loot.items.size === H.loot.items.size) && H.loot.items.size > 2, `Inhalt überall gleich (${H.loot.items.size} Teile)`);
teleport(B, ben, ...old); run(0.6);
B.match.breakGlass(5, 1, 0); H.breakGlass(9, 1, 0); run(1.1);
check(worlds.every((w) => w.glass[5].broken && w.glass[9].broken), 'zerbrochene Scheiben in beide Richtungen');
B.act({ type: 'ping', x: 10, z: 10 }); run(1.1);
check(saw(0, 'ping') && saw(1, 'ping') && B.match.teamPing(0), 'Markierung');
B.act({ type: 'emote', index: 1 }); run(1.2);
check(ben.emote === 'dance' && on(C, ben).emote === 'dance', 'Emote'); run(6.5);

console.log('Fahrzeug');
teleport(B, ben, car.x, W.groundY(car.x, car.z - 2.2), car.z - 2.2); run(0.6);
check(B.act({ type: 'vehicle', id: 0 }), 'Ben will einsteigen'); run(1.1);
check(B.player.mode === 'vehicle' && ben.vehicle === car && on(C, ben).seat === 0, 'Ben sitzt überall am Steuer');
Object.assign(anna, { x: car.x, z: car.z + 2.4 }); run(0.2);
check(host.act({ type: 'vehicle', id: 0 }), 'Gastgeber steigt dazu'); run(1.1);
check(on(B, anna).vehicle?.id === 0 && on(C, anna).seat === 1, 'Gastgeber ist überall Beifahrer');
const cx = car.x, cz = car.z;
aim(B, on(B, ziel2), { fwd: 1 }); run(2.5); aim(B, on(B, ziel2), { fwd: -1 }); run(0.8); aim(B, on(B, ziel2), { jump: true }); run(1.6);
const bv = B.match.vehicles.list[0], cv = C.match.vehicles.list[0];
check(Math.hypot(car.x - cx, car.z - cz) > 10, `gefahren: ${Math.hypot(car.x - cx, car.z - cz).toFixed(0)} m`);
check(Math.hypot(car.x - bv.x, car.z - bv.z) < 0.3 && Math.hypot(cv.x - bv.x, cv.z - bv.z) < 0.3, 'Auto steht überall am selben Ort');
check(Math.hypot(anna.x - car.x, anna.z - car.z) < 1.5, 'Beifahrer fährt mit');
B.act({ type: 'exit' }); check(B.player.mode === 'ground', 'Aussteigen wirkt sofort'); run(1.1);
check(ben.mode === 'ground' && car.seats[0] === null && on(C, ben).mode === 'ground', 'Ben ist überall ausgestiegen');
check(host.act({ type: 'seat', seat: 0 }), 'Gastgeber rutscht ans Steuer'); run(1.1);
check(bv.seats[0] === on(B, anna) && cv.seats[0] === on(C, anna), 'Platzwechsel überall');
aim(host, ziel2, { fwd: 1 }); run(2); aim(host, ziel2, { jump: true }); run(2);
check(Math.hypot(car.x - bv.x, car.z - bv.z) < 0.3, 'Fahrt des Gastgebers kommt an');
host.act({ type: 'exit' }); run(1.1);
teleport(B, ben, car.x, car.y, car.z - 2.4); run(0.5); B.act({ type: 'vehicle', id: 0 }); run(1.1);
H.vehicles.damage(car, 5000, null); run(1);
check(!bv.alive && !cv.alive && B.player.mode !== 'vehicle', 'zerstörtes Auto wirft Insassen ab');

console.log('Am Boden');
for (const a of [anna, ben]) { a.hp = 100; a.shield = 0; }
const knock = (a) => H.damage(a, 900, { kind: 'ar', source: cem, part: 'body', dist: 10, x: a.x, z: a.z });
const near = (a) => { Object.assign(anna, { x: a.x + 1.2, y: a.y, z: a.z, vx: 0, vz: 0 }); };
teleport(B, ben, spot.x + 12, W.groundY(spot.x + 12, spot.z - 8), spot.z - 8); run(0.4);
near(B.player); aim(host, ben); aim(B, on(B, ziel2)); run(0.6);
if (anna.downed) H.revive(ben, anna); run(0.4); anna.hp = 100; knock(ben); run(0.6);
check(ben.alive && ben.downed && B.player.downed && on(C, ben).downed, 'Ben liegt überall am Boden, scheidet aber nicht aus');
const shots = log[0].filter(([k, x]) => k === 'shot' && x.actor === ben).length, sx = B.player.x, sz = B.player.z;
aim(B, on(B, ziel2), { fire: true, fwd: 1, sprint: true, jump: true, yaw: 0 }); run(2); aim(B, on(B, ziel2)); run(0.6);
const way = Math.hypot(B.player.x - sx, B.player.z - sz);
check(way > 1 && way < 2.6 && Math.hypot(ben.x - B.player.x, ben.z - B.player.z) < 0.2, `kriecht ${way.toFixed(1)} m in 2 s, überall am selben Ort`);
check(log[0].filter(([k, x]) => k === 'shot' && x.actor === ben).length === shots, 'kann am Boden nicht schießen');
check(ben.hp < 97 && Math.abs(B.player.hp - ben.hp) < 3, `verliert langsam Kraft: ${Math.round(ben.hp)} %`);
near(ben); run(0.2);
check(H.findInteraction(anna)?.type === 'revive' && host.act({ type: 'interact' }), 'Gastgeber hilft auf'); run(2);
check(B.player.helper === on(B, anna) && on(C, anna).reviving?.target === on(C, ben), 'Aufhelfen ist überall zu sehen'); run(3.8);
check(!ben.downed && !B.player.downed && !on(C, ben).downed && ben.hp === 30, `Ben steht wieder: ${ben.hp} Leben`);
knock(anna); run(0.8);
check(anna.downed && on(B, anna).downed && B.match.findInteraction(B.player)?.type === 'revive', 'Gastgeber liegt am Boden, Ben kann helfen');
check(B.act({ type: 'interact' }), 'Ben hilft auf'); run(1); aim(B, on(B, ziel2), { fwd: 1 }); run(0.3); aim(B, on(B, ziel2)); run(1.1);
check(!B.player.reviving && !anna.helper && anna.downed, 'Weglaufen bricht das Aufhelfen ab');
B.act({ type: 'interact' }); run(5.8);
check(!anna.downed && !on(B, anna).downed && anna.hp === 30, 'Gastgeber steht wieder');

console.log('Weggang');
check(cem.alive, 'Cem spielt noch');
host.remove(2); run(1); check(cem.isBot && !!cem.brain && on(B, cem).isBot, 'Bot übernimmt für Cem');
cem.brain = null;
knock(ben); run(1.2); knock(anna); run(0.6);
check(!ben.alive && !anna.alive && !B.player.alive && !on(B, anna).alive, 'liegt das ganze Team am Boden, scheidet es aus');
console.log(bad ? `${bad} Fehler` : 'Alle Prüfungen bestanden.');
