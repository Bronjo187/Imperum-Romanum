// @ts-check

/**
 * Sichtbares Pause-Banner.
 * Zeigt unübersehbar den aktuellen Pause-Zustand und den genauen Grund
 * aus dem Pause-Stack (isManualPaused + modalPauseCount).
 */
export class PauseBanner {
  /**
   * @param {object} params
   * @param {HTMLElement} params.container
   * @param {import('../time/timeSystem.js').TimeSystem} params.timeSystem
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   */
  constructor({ container, timeSystem, eventBus }) {
    this._container = container;
    this._timeSystem = timeSystem;
    this._eventBus = eventBus;

    this._titleEl = /** @type {HTMLElement} */ (container.querySelector('[data-pause-title]'));
    this._reasonEl = /** @type {HTMLElement} */ (container.querySelector('[data-pause-reason]'));
    this._hintEl = /** @type {HTMLElement} */ (container.querySelector('[data-pause-hint]'));

    this._eventBus.on('time:pauseChanged', (pauseSnap) => {
      this.render(pauseSnap);
    });

    // Initialzustand direkt spiegeln
    this.render(this._timeSystem.pauseStack.getSnapshot());
  }

  /**
   * @param {ReturnType<import('../time/pauseStack.js').PauseStack['getSnapshot']>} pauseSnap
   */
  render(pauseSnap) {
    const isPaused = pauseSnap.isPaused;
    this._container.classList.toggle('is-visible', isPaused);
    this._container.setAttribute('aria-hidden', String(!isPaused));
    document.body.classList.toggle('is-game-paused', isPaused);

    if (!isPaused) {
      return;
    }

    this._titleEl.textContent = 'SIMULATION PAUSIERT';

    if (pauseSnap.pauseSource === 'BOTH') {
      const topModal = pauseSnap.activeModals[pauseSnap.activeModals.length - 1]?.reason || 'Modal';
      this._reasonEl.textContent = `Manuelle Pause + Modal-Stack (${pauseSnap.modalPauseCount}: ${topModal})`;
      this._hintEl.textContent = 'Modals schließen & Leertaste drücken';
    } else if (pauseSnap.pauseSource === 'MODAL') {
      const topModal = pauseSnap.activeModals[pauseSnap.activeModals.length - 1]?.reason || 'Modal';
      this._reasonEl.textContent = `Modal-Pause aktiv (Stack: ${pauseSnap.modalPauseCount} · ${topModal})`;
      this._hintEl.textContent = 'Läuft nach Schließen des Modals automatisch weiter';
    } else {
      this._reasonEl.textContent = 'Manuelle Pause (Kamera & UI laufen über realDeltaTime weiter)';
      this._hintEl.textContent = 'Leertaste zum Fortsetzen';
    }
  }
}
