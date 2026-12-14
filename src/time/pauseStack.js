// @ts-check

/**
 * Pause-Stack zur sauberen Trennung zwischen manueller Spieler-Pause
 * und gestapelten Modal-/Ereignis-Pausen.
 *
 * Invariante:
 *   isPaused === (isManualPaused || modalPauseCount > 0)
 *
 * Dadurch überschreibt das Schließen eines Modals niemals eine manuelle Pause,
 * und mehrere gleichzeitig geöffnete Modals heben die Pause erst auf,
 * wenn modalPauseCount wieder 0 erreicht.
 */
export class PauseStack {
  /**
   * @param {object} [options]
   * @param {boolean} [options.initialManualPaused=true]
   * @param {import('../core/eventBus.js').EventBus} [options.eventBus]
   */
  constructor({ initialManualPaused = true, eventBus = null } = {}) {
    /** @type {boolean} */
    this._isManualPaused = Boolean(initialManualPaused);
    /** @type {number} */
    this._modalPauseCount = 0;
    /** @type {Array<{ id: number, reason: string }>} */
    this._activeModals = [];
    /** @type {number} */
    this._nextTokenId = 1;
    /** @type {import('../core/eventBus.js').EventBus | null} */
    this._eventBus = eventBus;
  }

  /** @returns {boolean} */
  get isManualPaused() {
    return this._isManualPaused;
  }

  /** @returns {number} */
  get modalPauseCount() {
    return this._modalPauseCount;
  }

  /** @returns {boolean} */
  get isPaused() {
    return this._isManualPaused || this._modalPauseCount > 0;
  }

  /**
   * Gibt die aktive Pause-Quelle zurück.
   * @returns {'NONE' | 'MANUAL' | 'MODAL' | 'BOTH'}
   */
  get pauseSource() {
    const hasManual = this._isManualPaused;
    const hasModal = this._modalPauseCount > 0;
    if (hasManual && hasModal) return 'BOTH';
    if (hasModal) return 'MODAL';
    if (hasManual) return 'MANUAL';
    return 'NONE';
  }

  /**
   * Setzt die manuelle Pause explizit.
   * @param {boolean} paused
   * @returns {boolean} Neuer isPaused-Gesamtzustand
   */
  setManualPaused(paused) {
    const next = Boolean(paused);
    if (this._isManualPaused === next) {
      return this.isPaused;
    }
    this._isManualPaused = next;
    this._emitChange();
    return this.isPaused;
  }

  /**
   * Schaltet die manuelle Pause um (Leertaste / Play-Pause-Button).
   * Hinweis: Falls modalPauseCount > 0 ist, bleibt die Simulation pausiert,
   * bis alle Modals geschlossen wurden — die manuelle Präferenz wird aber sauber gemerkt.
   * @returns {boolean} Neuer isPaused-Gesamtzustand
   */
  toggleManualPause() {
    return this.setManualPaused(!this._isManualPaused);
  }

  /**
   * Erhöht modalPauseCount um 1 (z. B. beim Öffnen eines Ereignis-Dialogs)
   * und gibt ein eindeutiges Token zum sicheren Schließen zurück.
   * @param {string} [reason='Ereignis-Modal']
   * @returns {number} Eindeutiges Modal-Token
   */
  pushModalPause(reason = 'Ereignis-Modal') {
    const id = this._nextTokenId++;
    this._activeModals.push({ id, reason: String(reason) });
    this._modalPauseCount = this._activeModals.length;
    this._emitChange();
    return id;
  }

  /**
   * Verringert modalPauseCount sicher um 1.
   * Akzeptiert optional das Token aus pushModalPause(), um doppeltes Poppen zu verhindern.
   * Ohne Token wird das oberste Modal vom Stack entfernt (LIFO).
   * @param {number} [token]
   * @returns {boolean} true, falls tatsächlich ein Eintrag entfernt wurde
   */
  popModalPause(token) {
    if (this._activeModals.length === 0) {
      return false;
    }

    if (typeof token === 'number') {
      const idx = this._activeModals.findIndex((entry) => entry.id === token);
      if (idx === -1) {
        return false;
      }
      this._activeModals.splice(idx, 1);
    } else {
      this._activeModals.pop();
    }

    this._modalPauseCount = this._activeModals.length;
    this._emitChange();
    return true;
  }

  /**
   * Entfernt alle Modal-Pausen (z. B. bei hartem Reset).
   */
  clearModalPauses() {
    if (this._modalPauseCount === 0) return;
    this._activeModals = [];
    this._modalPauseCount = 0;
    this._emitChange();
  }

  /**
   * Liefert einen unveränderlichen Snapshot für UI, State und Debugging.
   */
  getSnapshot() {
    return Object.freeze({
      isManualPaused: this._isManualPaused,
      modalPauseCount: this._modalPauseCount,
      isPaused: this.isPaused,
      pauseSource: this.pauseSource,
      activeModals: Object.freeze(this._activeModals.map((m) => Object.freeze({ ...m }))),
    });
  }

  _emitChange() {
    if (this._eventBus) {
      this._eventBus.emit('time:pauseChanged', this.getSnapshot());
    }
  }
}
