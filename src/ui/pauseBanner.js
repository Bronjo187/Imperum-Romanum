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
    this._hintEl = /** @type {HTMLElement} */ (container.querySelector('[data-pause-hint]'));

    this._eventBus.on('time:pauseChanged', (pauseSnap) => {
      this.render(pauseSnap);
    });

    // Klick auf die Plakette setzt fort – identisch zur Leertaste, hebt aber ausschließlich
    // die manuelle Pause auf. Offene Modals (modalPauseCount > 0) bleiben unangetastet.
    this._container.addEventListener('click', () => {
      const pauseStack = this._timeSystem.pauseStack;
      if (pauseStack.isManualPaused) {
        pauseStack.setManualPaused(false);
      }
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

    this._titleEl.textContent = 'PAUSIERT';

    if (pauseSnap.pauseSource === 'BOTH') {
      this._hintEl.textContent = 'Fenster schließen & Leertaste';
    } else if (pauseSnap.pauseSource === 'MODAL') {
      this._hintEl.textContent = 'Entscheidung ausstehend';
    } else {
      this._hintEl.textContent = 'Leertaste zum Fortsetzen';
    }
  }
}
