// @ts-check

/**
 * Rechte obere Zeitsteuerungs-Leiste:
 * - Kompaktes Kalenderdatum & Woche in Sandstein
 * - Pause-Button (|| / ▶) + Geschwindigkeitsstufen 1x / 2x / 4x
 * - Kamera-Reset & Live-FPS-Anzeige (im kompakten DEV-Streifen)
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
    this._pauseBtnLabel = /** @type {HTMLElement | null} */ (root.querySelector('[data-btn-pause-label]'));
    this._pauseGlyphEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-btn-pause-glyph]'));
    this._fpsEl = /** @type {HTMLElement | null} */ (
      root.querySelector('[data-hud-fps]') || document.querySelector('[data-hud-fps]')
    );
    this._resetCamBtn = /** @type {HTMLButtonElement | null} */ (
      root.querySelector('[data-btn-reset-cam]') || document.querySelector('[data-btn-reset-cam]')
    );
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

    if (this._resetCamBtn) {
      this._resetCamBtn.addEventListener('click', () => {
        onResetCamera();
        this._resetCamBtn?.blur();
      });
    }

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
    this._pauseBtn.setAttribute('aria-pressed', String(isPaused));

    if (this._pauseGlyphEl) {
      this._pauseGlyphEl.textContent = isPaused ? '▶' : '||';
    }

    const label =
      modalPauseCount > 0
        ? isManualPaused
          ? 'Pause (Modal + Manuell)'
          : 'Pause (Modal aktiv)'
        : isManualPaused
          ? 'Fortsetzen (Leertaste)'
          : 'Pausieren (Leertaste)';

    if (this._pauseBtnLabel) {
      this._pauseBtnLabel.textContent = label;
    }
    this._pauseBtn.title = label;

    for (const btn of this._speedButtons) {
      const level = Number(btn.dataset.speedLevel);
      const isActive = !isPaused && level === snap.speedLevel;
      const isSelected = level === snap.speedLevel;
      btn.classList.toggle('is-active', isSelected);
      btn.classList.toggle('is-running', isActive);
      btn.setAttribute('aria-pressed', String(isSelected));
    }
  }

  /**
   * Aktualisiert Datum und FPS auf Basis von realDeltaTime.
   * @param {ReturnType<import('../time/timeSystem.js').TimeSystem['getSnapshot']>} timeSnap
   * @param {number} fps
   */
  update(timeSnap, fps) {
    if (this._dateEl) {
      this._dateEl.textContent = timeSnap.date.formatted;
    }
    if (this._subDateEl) {
      this._subDateEl.textContent = `${timeSnap.date.compact} · ${timeSnap.speedPreset.shortLabel}`;
    }
    if (this._fpsEl) {
      this._fpsEl.textContent = `${Math.round(fps)} FPS`;
    }
  }
}
