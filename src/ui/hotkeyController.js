// @ts-check

/**
 * Hotkey-Controller:
 * - Leertaste (Space): Manuelle Pause umschalten (isManualPaused)
 * - 1 / 2 / 3 (Ziffernreihe & Numpad): Spielgeschwindigkeit 1× / 2× / 4×
 * - F: Entwickler-Toggle für 3D-Kriegsnebel (AN / AUS)
 *
 * Ignoriert Eingaben in Formularfeldern sowie Modifier-Tastenkombinationen.
 */
export class HotkeyController {
  /**
   * @param {object} params
   * @param {import('../time/timeSystem.js').TimeSystem} params.timeSystem
   * @param {() => void} [params.onToggleDevFog]
   */
  constructor({ timeSystem, onToggleDevFog = null }) {
    this._timeSystem = timeSystem;
    this._onToggleDevFog = onToggleDevFog;
    this._boundKeyDown = this._handleKeyDown.bind(this);
    this._attached = false;
  }

  attach() {
    if (this._attached || typeof window === 'undefined') return;
    window.addEventListener('keydown', this._boundKeyDown);
    this._attached = true;
  }

  detach() {
    if (!this._attached || typeof window === 'undefined') return;
    window.removeEventListener('keydown', this._boundKeyDown);
    this._attached = false;
  }

  /**
   * @param {KeyboardEvent} event
   */
  _handleKeyDown(event) {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (this._isEditableTarget(event.target)) return;
    // In einem Fenster gehört die Leertaste dem fokussierten Knopf, nicht der Pause.
    if (event.code === 'Space' && event.target instanceof Element && event.target.closest('.modal-layer')) return;

    // Leertaste -> Manuelle Pause umschalten (kein Auto-Repeat-Flackern)
    if (event.code === 'Space') {
      event.preventDefault();
      if (event.repeat) return;
      this._timeSystem.pauseStack.toggleManualPause();
      return;
    }

    // 1 / 2 / 3 -> Geschwindigkeitsstufen
    if (event.code === 'Digit1' || event.code === 'Numpad1') {
      event.preventDefault();
      this._timeSystem.setSpeedLevel(1);
      return;
    }

    if (event.code === 'Digit2' || event.code === 'Numpad2') {
      event.preventDefault();
      this._timeSystem.setSpeedLevel(2);
      return;
    }

    if (event.code === 'Digit3' || event.code === 'Numpad3') {
      event.preventDefault();
      this._timeSystem.setSpeedLevel(3);
      return;
    }

    // F -> Nicht-destruktiver Entwickler-Toggle für 3D-Kriegsnebel (funktioniert auch in Pause)
    if (event.code === 'KeyF' && !event.repeat && this._onToggleDevFog) {
      event.preventDefault();
      this._onToggleDevFog();
    }
  }

  /** @param {EventTarget | null} target */
  _isEditableTarget(target) {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }
}
