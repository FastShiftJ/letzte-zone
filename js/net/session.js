// Sitzungsschicht zwischen Anwendung und Simulation. Die Anwendung kennt nur diese Schnittstelle:
//   command(cmd)  – Eingaben des lokalen Spielers für den nächsten Schritt (idempotent, pro Takt)
//   act(action)   – einmalige Aktion (Aufheben, Ablegen, Emote ...), zuverlässig zu übertragen
//   advance(dt)   – Zeit fortschreiben, liefert den Interpolationsanteil
//   match, player – lesbarer Zustand; match.events – Ereignisstrom
// LocalSession rechnet im Browser. Eine Netzwerkvariante würde dieselben Methoden anbieten:
// command/act als Nachrichten verschicken und match aus Server-Abbildern (match.snapshot()) speisen.
import { TICK } from '../config.js';
import { Match } from '../sim/match.js';

const LATCHED = ['fire', 'jump', 'reload'];

export class LocalSession {
  constructor(world, options) {
    this.match = new Match(world, options);
    this.player = this.match.player;
    this.acc = 0;
    this.tick = 0;
    this.held = {};
    this.latch = {};
  }

  command(cmd) {
    const { slot, ...rest } = cmd;
    this.held = rest;
    // Kurze Tastendrücke zwischen zwei Simulationsschritten gehen nicht verloren
    for (const k of LATCHED) if (cmd[k]) this.latch[k] = true;
    if (slot >= 0) this.player.cmd.slot = slot;
  }

  act(action) {
    return this.match.act(this.player, action);
  }

  advance(dt) {
    // Nach Rucklern höchstens fünf Schritte nachholen, damit keine Zeitspirale entsteht
    this.acc = Math.min(this.acc + dt, TICK * 5);
    while (this.acc >= TICK) {
      Object.assign(this.player.cmd, this.held, this.latch);
      this.latch = {};
      this.match.step(TICK);
      this.tick++;
      this.acc -= TICK;
    }
    return this.acc / TICK;
  }

  close() {
    this.match.events.clear();
  }
}
