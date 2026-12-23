// Schrumpfende Sicherheitszone mit mehreren Phasen.
import { ZONE_PHASES, ZONE_START_RADIUS } from '../config.js';
import { lerp } from '../core/math.js';

export class Zone {
  constructor(match) {
    this.match = match;
    this.phase = 0;
    this.shrinking = false;
    this.t = 0;                            // Zeit in der aktuellen Teilphase
    this.x = 0;
    this.z = 0;
    this.r = ZONE_START_RADIUS;
    this.from = { x: 0, z: 0, r: this.r };
    this.next = this._pick(0, 0, 300, ZONE_PHASES[0].radius);
    this.done = false;
    this.dps = ZONE_PHASES[0].dps;
    this.active = false;                   // startet erst, wenn der Bus die Insel verlässt
  }

  /** Wählt einen neuen Mittelpunkt innerhalb des bisherigen Kreises, bevorzugt auf Land. */
  _pick(cx, cz, slack, r) {
    const { rng, world } = this.match;
    let best = null, score = -Infinity;
    for (let i = 0; i < 24; i++) {
      const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * slack;
      const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      let land = 0;
      for (let k = 0; k < 12; k++) {
        const b = (k / 12) * Math.PI * 2, e = r * (k % 2 ? 0.8 : 0.35);
        const h = world.field.height(x + Math.cos(b) * e, z + Math.sin(b) * e);
        land += h > 1.5 && h < 60 ? 1 : 0;
      }
      const s = land + rng() * 3;
      if (s > score) { score = s; best = { x, z, r }; }
    }
    return best;
  }

  start() {
    this.active = true;
    this.match.events.emit('zone', { kind: 'announce', phase: 0, time: ZONE_PHASES[0].wait });
  }

  step(dt) {
    if (!this.active || this.done) return;
    const p = ZONE_PHASES[this.phase];
    this.t += dt;
    if (!this.shrinking) {
      if (this.t >= p.wait) {
        this.shrinking = true;
        this.t = 0;
        this.from = { x: this.x, z: this.z, r: this.r };
        this.match.events.emit('zone', { kind: 'shrink', phase: this.phase, time: p.shrink });
      }
      return;
    }
    const k = Math.min(1, this.t / p.shrink);
    this.x = lerp(this.from.x, this.next.x, k);
    this.z = lerp(this.from.z, this.next.z, k);
    this.r = lerp(this.from.r, this.next.r, k);
    if (k < 1) return;
    this.phase++;
    this.shrinking = false;
    this.t = 0;
    if (this.phase >= ZONE_PHASES.length) {
      this.done = true;
      this.phase = ZONE_PHASES.length - 1;
      return;
    }
    const q = ZONE_PHASES[this.phase];
    this.dps = q.dps;
    this.next = this._pick(this.x, this.z, Math.max(0, this.r - q.radius), q.radius);
    this.match.events.emit('zone', { kind: 'announce', phase: this.phase, time: q.wait });
  }

  /** Restzeit der laufenden Teilphase in Sekunden. */
  get remaining() {
    const p = ZONE_PHASES[this.phase];
    return this.done ? 0 : Math.max(0, (this.shrinking ? p.shrink : p.wait) - this.t);
  }

  outside(x, z) {
    return this.active && Math.hypot(x - this.x, z - this.z) > this.r;
  }
}
