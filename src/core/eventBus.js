// @ts-check

/**
 * Leichtgewichtiger Event-Bus zur entkoppelten Kommunikation zwischen Modulen
 * (Zeit, Spielzustand, Karte, Einheiten, UI).
 */
export class EventBus {
  constructor() {
    /** @type {Map<string, Set<(payload: any) => void>>} */
    this._listeners = new Map();
  }

  /**
   * Abonniert ein Event und gibt eine Unsubscribe-Funktion zurück.
   * @param {string} eventName
   * @param {(payload: any) => void} handler
   * @returns {() => void}
   */
  on(eventName, handler) {
    let handlers = this._listeners.get(eventName);
    if (!handlers) {
      handlers = new Set();
      this._listeners.set(eventName, handlers);
    }
    handlers.add(handler);
    return () => this.off(eventName, handler);
  }

  /**
   * Abonniert ein Event einmalig.
   * @param {string} eventName
   * @param {(payload: any) => void} handler
   * @returns {() => void}
   */
  once(eventName, handler) {
    const off = this.on(eventName, (payload) => {
      off();
      handler(payload);
    });
    return off;
  }

  /**
   * Entfernt einen Listener.
   * @param {string} eventName
   * @param {(payload: any) => void} handler
   */
  off(eventName, handler) {
    const handlers = this._listeners.get(eventName);
    if (!handlers) return;
    handlers.delete(handler);
    if (handlers.size === 0) {
      this._listeners.delete(eventName);
    }
  }

  /**
   * Sendet ein Event synchron an alle Abonnenten.
   * @param {string} eventName
   * @param {any} [payload]
   */
  emit(eventName, payload) {
    const handlers = this._listeners.get(eventName);
    if (!handlers || handlers.size === 0) return;
    // Kopie iterieren, damit Unsubscribes während emit sicher sind
    for (const handler of [...handlers]) {
      handler(payload);
    }
  }

  /**
   * Entfernt alle Listener (z. B. für Tests oder kompletten Reset).
   */
  clear() {
    this._listeners.clear();
  }
}
