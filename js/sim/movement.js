// Bewegung aller Akteure: freier Fall, Fallschirm, Laufen, Springen, Schwimmen, Fallschaden.
import { AIR, PLAYER } from '../config.js';
import { clamp, damp } from '../core/math.js';
import { GUN_SLOTS } from './inventory.js';

const G = { y: 0, collider: null };

/** Kopffreiheit an der aktuellen Position für eine gewünschte Haltung? */
function canStand(world, a, stance) {
  return world.grid.ceiling(a.x, a.z, PLAYER.radius * 0.8, a.y + 0.35) >= a.y + PLAYER.height[stance];
}

/** Sinkflug und Gleiten nach dem Absprung. */
export function stepAir(match, a, cmd, dt) {
  const { world } = match;
  const fx = -Math.sin(a.yaw), fz = -Math.cos(a.yaw);
  const rx = Math.cos(a.yaw), rz = -Math.sin(a.yaw);
  const len = Math.max(1, Math.hypot(cmd.fwd, cmd.right));
  const wx = (fx * cmd.fwd + rx * cmd.right) / len, wz = (fz * cmd.fwd + rz * cmd.right) / len;
  const dive = clamp((-a.pitch - 0.35) / 0.9, 0, 1) * (cmd.fwd > 0 ? 1 : 0.4);

  if (a.mode === 'fall') {
    const target = -(AIR.fallSpeed + (AIR.diveSpeed - AIR.fallSpeed) * dive);
    a.vy = damp(a.vy, target, 1.1, dt);
    const glide = AIR.fallGlide * (1 - dive * 0.45);
    a.vx = damp(a.vx, wx * glide, 1.3, dt);
    a.vz = damp(a.vz, wz * glide, 1.3, dt);
  } else {
    a.vy = damp(a.vy, -(AIR.chuteSink + (AIR.chuteDive - AIR.chuteSink) * dive), 2.6, dt);
    const glide = AIR.chuteGlide * (cmd.fwd > 0 ? 1 : 0.75);
    a.vx = damp(a.vx, wx * glide, 1.5, dt);
    a.vz = damp(a.vz, wz * glide, 1.5, dt);
  }
  a.x = clamp(a.x + a.vx * dt, -505, 505);
  a.z = clamp(a.z + a.vz * dt, -505, 505);
  a.y += a.vy * dt;

  world.grid.ground(a.x, a.z, PLAYER.radius, a.y + 2.5, G);
  const floor = Math.max(G.y, -PLAYER.eye[0] + 0.3);
  const agl = a.y - floor;
  const jump = cmd.jump && !a.jumpHeld;
  a.jumpHeld = cmd.jump;
  if (a.mode === 'fall' && agl > AIR.chuteMin && (jump || agl < AIR.chuteAuto) && !a.chuteCut) openChute(match, a);
  else if (a.mode === 'fall' && a.chuteCut && jump && agl > AIR.chuteMin) openChute(match, a);
  else if (a.mode === 'chute' && jump) {
    // Schirm abwerfen: schneller unten, aber riskant
    a.mode = 'fall';
    a.chuteCut = true;
    match.events.emit('chute', { actor: a, open: false });
  }
  if (a.y < 60) world.grid.resolve(a, PLAYER.radius, a.y, a.y + 1.8, PLAYER.step);
  if (agl <= 0) {
    a.y = floor;
    land(match, a, G.collider);
  }
}

function openChute(match, a) {
  a.mode = 'chute';
  a.chuteCut = false;
  a.vy = Math.max(a.vy, -26);
  match.events.emit('chute', { actor: a, open: true });
}

function land(match, a, collider) {
  const speed = -a.vy;
  a.mode = 'ground';
  a.grounded = true;
  a.chuteCut = false;
  impact(match, a, speed, collider);
  a.vy = 0;
}

/** Aufprall bewerten: Schaden erst oberhalb der sicheren Geschwindigkeit. */
function impact(match, a, speed, collider) {
  const water = match.world.field.height(a.x, a.z) < -1 && a.y < 0;
  const surface = water ? 'wasser' : match.world.surfaceAt(a.x, a.y, a.z, collider);
  if (speed > 3) match.events.emit('land', { actor: a, speed, surface });
  const over = speed - PLAYER.safeFall;
  if (over > 0 && !water) match.damage(a, over * PLAYER.fallDamage, { kind: 'fall', source: null, part: 'legs', pierce: true });
}

/** Bewegung am Boden, im Sprung und im Wasser. */
export function stepGround(match, a, cmd, dt) {
  const { world } = match;
  const grid = world.grid;
  if (a.downed) cmd = { ...cmd, sprint: false, jump: false, stance: 2 };
  else if (a.reviving) cmd = { ...cmd, sprint: false, jump: false, stance: 1 };

  // Haltung wechseln, sofern über dem Kopf Platz ist
  if (cmd.stance !== a.stance && a.grounded) {
    if (cmd.stance > a.stance || canStand(world, a, cmd.stance)) a.stance = cmd.stance;
  }
  const moving = Math.hypot(cmd.fwd, cmd.right) > 0.05;
  if (cmd.sprint && moving && a.stance > 0 && canStand(world, a, 0)) a.stance = 0;
  a.eyeH = damp(a.eyeH, PLAYER.eye[a.stance], 11, dt);

  const terrain = world.field.height(a.x, a.z);
  a.swimming = terrain < -1.15 && a.y < -1.0;

  const gun = match.currentGun(a);
  const S = PLAYER.speed;
  let max = a.stance === 2 ? S.prone : a.stance === 1 ? S.crouch : S.walk;
  a.sprinting = cmd.sprint && cmd.fwd > 0.3 && a.stance === 0 && !a.use && a.ads < 0.3 && !a.swimming && !(cmd.fire && a.inv.active < GUN_SLOTS);
  if (a.sprinting) max = S.sprint;
  if (a.swimming) max = S.swim;
  if (a.downed) max = PLAYER.downed.speed;
  max *= gun.weight * (1 - a.ads * 0.42) * (a.use ? 0.55 : 1) * (a.boost > 0 ? 1.1 : 1);
  if (terrain < -0.35 && !a.swimming && a.y < 0.1) max *= 0.72;

  const fx = -Math.sin(a.yaw), fz = -Math.cos(a.yaw);
  const rx = Math.cos(a.yaw), rz = -Math.sin(a.yaw);
  const len = Math.max(1, Math.hypot(cmd.fwd, cmd.right));
  const back = cmd.fwd < 0 ? 0.8 : 1;
  const wx = ((fx * cmd.fwd + rx * cmd.right) / len) * max * back, wz = ((fz * cmd.fwd + rz * cmd.right) / len) * max * back;
  const accel = a.grounded || a.swimming ? PLAYER.accelGround : PLAYER.accelAir;
  a.vx = damp(a.vx, wx, accel, dt);
  a.vz = damp(a.vz, wz, accel, dt);

  // Springen
  const jump = cmd.jump && !a.jumpHeld;
  a.jumpHeld = cmd.jump;
  if (jump && a.grounded) {
    if (a.stance > 0) {
      if (canStand(world, a, 0)) a.stance = 0;
    } else {
      a.vy = PLAYER.jump;
      a.grounded = false;
      match.events.emit('jump', { actor: a });
    }
  }

  const ox = a.x, oz = a.z;
  a.x = clamp(a.x + a.vx * dt, -508, 508);
  a.z = clamp(a.z + a.vz * dt, -508, 508);

  // Zu steile Hänge bremsen den Aufstieg
  if (a.grounded) {
    const n = world.field.normal(a.x, a.z);
    if (n.y < 0.62 && world.field.height(a.x, a.z) > terrain && a.y < terrain + 0.4) {
      const into = a.vx * n.x + a.vz * n.z;
      if (into < 0) {
        const l2 = n.x * n.x + n.z * n.z;
        a.x -= (into * n.x / l2) * dt;
        a.z -= (into * n.z / l2) * dt;
      }
    }
  }

  const step = a.grounded || a.vy > -2 ? PLAYER.step : 0.25;
  grid.resolve(a, PLAYER.radius, a.y, a.y + a.height, step);
  match.pushFromVehicles(a);
  a.stats.distance += Math.hypot(a.x - ox, a.z - oz);

  if (a.swimming) {
    a.y = damp(a.y, -PLAYER.eye[0] + 0.32, 5, dt);
    a.vy = 0;
    a.grounded = false;
    a.surface = 'wasser';
    if (world.field.height(a.x, a.z) > -1.15) a.y = Math.max(a.y, world.field.height(a.x, a.z));
  } else {
    a.vy -= PLAYER.gravity * dt;
    a.y += a.vy * dt;
    if (a.vy > 0) {
      const ceil = grid.ceiling(a.x, a.z, PLAYER.radius * 0.8, a.y + 0.6);
      if (a.y + a.height > ceil) {
        a.y = ceil - a.height;
        a.vy = 0;
      }
    }
    grid.ground(a.x, a.z, PLAYER.radius * 0.8, a.y + step, G);
    // Am Boden haften, solange der Abstieg flach bleibt (Treppen, Hänge)
    const snap = a.grounded && a.vy <= 0 ? 0.42 : 0;
    if (a.y <= G.y + snap && a.vy <= 0) {
      const hard = -a.vy;
      const was = a.grounded;
      a.y = G.y;
      a.grounded = true;
      a.vy = 0;
      if (!was) impact(match, a, hard, G.collider);
      a.surface = world.surfaceAt(a.x, a.y, a.z, G.collider);
    } else a.grounded = false;
  }

  footsteps(match, a, dt);
}

/** Schritte: Ereignis für Audio und Bot-Gehör. */
export function footsteps(match, a, dt) {
  const v = a.speedH();
  if (!(a.grounded || a.swimming) || v <= 0.6) return;
  a.stepDist += v * dt;
  const stride = a.swimming ? 1.7 : a.sprinting ? 2.3 : a.stance === 1 ? 1.25 : a.stance === 2 ? 1.1 : 1.65;
  if (a.stepDist <= stride) return;
  a.stepDist = 0;
  const loud = a.sprinting ? 1 : a.stance === 0 ? 0.6 : 0.2;
  match.events.emit('step', { actor: a, surface: a.surface, loud });
  match.noise(a.x, a.y, a.z, 6 + 26 * loud * loud, a, 'step');
}
