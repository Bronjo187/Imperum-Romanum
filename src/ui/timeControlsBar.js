// @ts-check

/**
 * Topbar-Zeitsteuerungsleiste:
 * - Kalenderdatum & Woche
 * - Play/Pause-Toggle (manuelle Pause)
 * - Geschwindigkeitsstufen 1 / 2 / 3 (1× / 2× / 4×)
 * - Kamera-Reset & Live-FPS-Anzeige
 */
export class TimeControlsBar {
  /**
   * @param {object} params
   * @param {HTMLElement} params.root
   * @param {import('../time/timeSystem.js').TimeSystem} params.timeSystem
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   * @param {() => void} params.onResetCamera
   */
  constructor({ root, timeSystem, eventBus, onResetCamera }) {
    this._root = root;
    this._timeSystem = timeSystem;
    this._eventBus = eventBus;

    this._dateEl = /** @type {HTMLElement} */ (root.querySelector('[data-hud-date]'));
    this._subDateEl = /** @type {HTMLElement} */ (root.querySelector('[data-hud-subdate]'));
    this._pauseBtn = /** @type {HTMLButtonElement} */ (root.querySelector('[data-btn-pause]'));
    this._pauseBtnLabel = /** @type {HTMLElement} */ (root.querySelector('[data-btn-pause-label]'));
    this._fpsEl = /** @type {HTMLElement} */ (root.querySelector('[data-hud-fps]'));
    this._resetCamBtn = /** @type {HTMLButtonElement} */ (root.querySelector('[data-btn-reset-cam]'));
    this._speedButtons = /** @type {HTMLButtonElement[]} */ ([...root.querySelectorAll('[data-speed-level]')]);

    this._pauseBtn.addEventListener('click', () => {
      this._timeSystem.pauseStack.toggleManualPause();
      this._pauseBtn.blur();
    });

    for (const btn of this._speedButtons) {
      btn.addEventListener('click', () => {
        const level = Number(btn.dataset.speedLevel);
        this._timeSystem.setSpeedLevel(level);
        btn.blur();
      });
    }

    this._resetCamBtn.addEventListener('click', () => {
      onResetCamera();
      this._resetCamBtn.blur();
    });

    this._eventBus.on('time:pauseChanged', () => this.syncControls());
    this._eventBus.on('time:speedChanged', () => this.syncControls());
    this._eventBus.on('time:reset', () => this.syncControls());

    this.syncControls();
  }

  syncControls() {
    const snap = this._timeSystem.getSnapshot();
    const { isManualPaused, modalPauseCount, isPaused } = snap.pause;

    this._pauseBtn.classList.toggle('is-paused', isPaused);
    this._pauseBtn.classList.toggle('is-modal-locked', modalPauseCount > 0);
    this._pauseBtn.setAttribute('aria-pressed', String(isManualPaused));

    if (modalPauseCount > 0) {
      this._pauseBtnLabel.textContent = isManualPaused ? 'Pause (Modal+Manuell)' : 'Pause (Modal)';
    } else {
      this._pauseBtnLabel.textContent = isManualPaused ? 'Fortsetzen' : 'Pausieren';
    }

    for (const btn of this._speedButtons) {
      const level = Number(btn.dataset.speedLevel);
      const isActive = level === snap.speedLevel;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    }
  }

  /**
   * Aktualisiert Datum und FPS auf Basis von realDeltaTime.
   * @param {ReturnType<import('../time/timeSystem.js').TimeSystem['getSnapshot']>} timeSnap
   * @param {number} fps
   */
  update(timeSnap, fps) {
    this._dateEl.textContent = timeSnap.date.formatted;
    this._subDateEl.textContent = `${timeSnap.date.compact} · Tempo ${timeSnap.speedPreset.shortLabel}`;
    this._fpsEl.textContent = `${Math.round(fps)} FPS`;
  }
}
