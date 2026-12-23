// Transportbus: fliegt auf einer zufälligen Geraden über die Insel.
import { AIR } from '../config.js';

export class Bus {
  constructor(rng) {
    const a = rng() * Math.PI * 2;
    const off = (rng() - 0.5) * 260;
    this.dx = Math.cos(a);
    this.dz = Math.sin(a);
    this.yaw = Math.atan2(-this.dx, -this.dz);
    const start = 640;
    this.sx = -this.dx * start - this.dz * off;
    this.sz = -this.dz * start + this.dx * off;
    this.length = start * 2;
    this.t = 0;
    this.active = true;
    this.y = AIR.busAltitude;
    this._place();
    this.px = this.x;
    this.pz = this.z;
  }

  _place() {
    const s = this.t * AIR.busSpeed;
    this.x = this.sx + this.dx * s;
    this.z = this.sz + this.dz * s;
    this.progress = s / this.length;
  }

  step(dt) {
    this.px = this.x;
    this.pz = this.z;
    this.t += dt;
    this._place();
    if (this.progress > 1.15) this.active = false;
  }

  /** Verbleibende Zeit bis zur Freigabe des Absprungs. */
  get countdown() {
    return Math.max(0, AIR.unlockDelay - this.t);
  }

  get canJump() {
    return this.countdown === 0;
  }

  /** Letzte Gelegenheit: kurz vor Ende der Route werden alle abgesetzt. */
  get mustJump() {
    return this.progress > 0.86;
  }

  /** Zeitpunkt, zu dem der Bus dem Punkt am nächsten ist. */
  closestTime(x, z) {
    return ((x - this.sx) * this.dx + (z - this.sz) * this.dz) / AIR.busSpeed;
  }
}
