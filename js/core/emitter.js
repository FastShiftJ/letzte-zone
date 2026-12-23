// Schlanker Ereignisverteiler: einzige Verbindung von der Simulation zur Darstellung.
export class Emitter {
  constructor() {
    this.handlers = new Map();
  }

  /** Registriert einen Handler und liefert eine Funktion zum Abmelden. */
  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(fn);
    return () => this.handlers.get(type).delete(fn);
  }

  emit(type, data) {
    const set = this.handlers.get(type);
    if (set) for (const fn of set) fn(data);
  }

  clear() {
    this.handlers.clear();
  }
}
