// Verknüpft Spielereignisse mit Klängen und ermittelt die Umgebung des Zuhörers.
import { clamp, dist2 } from '../core/math.js';
import { itemRarity } from '../sim/inventory.js';

export class Soundscape {
  constructor(audio, world) {
    this.audio = audio;
    this.world = world;
    this.env = { alt: 0, forest: 0, water: 0, indoor: false, day: 1, airspeed: 0, zoneEdge: 0, outside: false, bus: 0, vehicle: null, lowHp: 0 };
    this.scanT = 0;
  }

  bind(match, player) {
    this.match = match;
    const a = this.audio;
    const own = (e) => (e.actor || e.target) === player;
    const at = (o) => ({ x: o.x, y: o.y + 1, z: o.z });
    const on = (t, f) => match.events.on(t, f);
    on('shot', (e) => a.shot(e.kind, e, own(e)));
    on('whiz', (e) => { if (e.actor === player) a.whiz(e); });
    on('reload', (e) => a.reload(e.kind, e.time, at(e.actor), own(e)));
    on('dry', (e) => { if (own(e)) a.dry(); });
    on('switch', (e) => { if (own(e)) a.equip(); });
    on('step', (e) => a.step(e.surface, e.loud, e.actor, own(e)));
    on('land', (e) => a.land(e.surface, e.speed, e.actor, own(e)));
    on('impact', (e) => a.impact(e.surface, e));
    on('glass', (e) => a.glass({ x: e.pane.x0, y: e.pane.y0, z: e.pane.z0 }));
    on('explosion', (e) => a.explosion(e, e.kind === 'frag' ? 1 : 1.25));
    on('bounce', (e) => a.bounce(e));
    on('smoke', (e) => a.hiss(e));
    on('crash', (e) => a.crash(e, e.power));
    on('chute', (e) => a.chute(e.open, e.actor, own(e)));
    on('punch', (e) => { if (own(e)) a.melee(false); });
    on('chest', (e) => a.chest(e.chest));
    on('pickup', (e) => { if (own(e)) a.pickup(itemRarity(e.item)); });
    on('useStart', (e) => { if (own(e)) a.heal(false); });
    on('useEnd', (e) => { if (own(e)) a.heal(true); });
    on('down', (e) => { if (e.target.team === player.team) a.hurt(40, false); });
    on('revived', (e) => { if (e.target === player || e.actor === player) a.heal(true); });
    on('ping', (e) => { if (e.actor.team === player.team) a.ping(e.ping.kind); });
    on('jumpBus', (e) => { if (own(e)) a.chute(false, null, true); });
    on('hit', (e) => {
      if (e.source === player && e.target !== player) a.hitmarker(e.info.part === 'head', e.fatal, e.shield);
      if (e.target === player) a.hurt(e.amount, e.shield && !e.shieldBroken);
      if (e.shieldBroken) a.shieldBreak(at(e.target));
      if (e.source === player && e.info.kind === 'fists') a.melee(true);
    });
    on('zone', (e) => a.siren(e.kind === 'shrink'));
    this.count = null;
  }

  update(dt, cam, subject, day) {
    const { audio, world, env, match } = this;
    audio.setListener(cam.x, cam.y, cam.z, cam.yaw, cam.pitch);
    const ground = world.field.height(clamp(cam.x, -511, 511), clamp(cam.z, -511, 511));
    env.alt = Math.max(0, cam.y - Math.max(0, ground));
    env.day = day;
    this.scanT -= dt;
    if (this.scanT <= 0) {
      this.scanT = 0.4;
      env.indoor = world.isIndoors(cam.x, cam.y, cam.z);
      let trees = 0, water = 0;
      for (const t of world.trees) if (Math.abs(t.x - cam.x) < 28 && Math.abs(t.z - cam.z) < 28) trees++;
      for (let i = 0; i < 12; i++) {
        const r = i % 2 ? 14 : 34, b = (i / 12) * 6.283;
        if (world.field.height(clamp(cam.x + Math.cos(b) * r, -511, 511), clamp(cam.z + Math.sin(b) * r, -511, 511)) < 0) water += i % 2 ? 1.4 : 0.6;
      }
      env.forest = clamp(trees / 22, 0, 1);
      env.water = clamp(water / 7, 0, 1) * clamp(1 - env.alt / 60, 0, 1);
    }
    env.vehicle = null;
    env.bus = env.zoneEdge = env.airspeed = env.lowHp = 0;
    env.outside = false;
    if (match && subject) {
      const { bus, zone } = match;
      if (bus.active) env.bus = clamp(1.1 - Math.hypot(bus.x - cam.x, bus.y - cam.y, bus.z - cam.z) / 260, 0, 1);
      if (zone.active) {
        const edge = zone.r - dist2(cam.x, cam.z, zone.x, zone.z);
        env.outside = edge < 0 && subject.mode !== 'bus';
        env.zoneEdge = clamp(1 - Math.abs(edge) / 45, 0, 1);
      }
      if (subject.mode === 'fall' || subject.mode === 'chute') env.airspeed = Math.hypot(subject.vx, subject.vy, subject.vz) * (subject.mode === 'chute' ? 0.8 : 1);
      if (subject.alive && subject.hp < 30) env.lowHp = 1 - subject.hp / 30;
      let best = 70;
      for (const v of match.vehicles.list) {
        if (!v.alive || !v.driver) continue;
        const d = Math.hypot(v.x - cam.x, v.z - cam.z);
        const mine = subject.vehicle === v;
        if (mine || d < best) {
          best = mine ? -1 : d;
          env.vehicle = { x: v.x, y: v.y + 0.7, z: v.z, speed: v.speed, throttle: v.driver.cmd.fwd, gain: 1, own: mine };
        }
      }
      // Hörbarer Countdown bis zum Absprung
      const c = Math.ceil(bus.countdown);
      if (this.count !== null && c !== this.count && c < 6) audio.countdown(c === 0);
      this.count = c;
    }
    audio.update(dt, env);
  }
}
