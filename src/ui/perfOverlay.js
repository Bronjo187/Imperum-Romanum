// @ts-check

/**
 * Kleine, abschaltbare Leistungsanzeige: Bildzeit, schlechtestes Bild der letzten Sekunden,
 * Draw-Calls und Dreiecke. Aus = es wird nur ein Zustand geprüft.
 */

const SECONDS = 5;
const REFRESH_MS = 250;

export class PerfOverlay {
  /**
   * @param {object} params
   * @param {HTMLElement | null} params.button Schalter in der Entwickler-UI
   * @param {() => { drawCalls: number, triangles: number }} params.stats
   */
  constructor({ button, stats }) {
    this._button = button;
    this._stats = stats;
    this._active = false;
    /** Schlechtestes Bild je Sekunde (Ringpuffer). */
    this._worst = new Float32Array(SECONDS);
    this._el = document.createElement('div');
    this._el.className = 'perf-overlay';
    this._el.hidden = true;
    document.body.appendChild(this._el);
    this._onClick = () => {
      this.setActive(!this._active);
      this._button?.blur();
    };
    // Tab im Hintergrund zählt nicht als Ruckler
    this._onVisibility = () => (this._last = 0);
    button?.addEventListener('click', this._onClick);
    document.addEventListener('visibilitychange', this._onVisibility);
  }

  /** @param {boolean} active */
  setActive(active) {
    this._active = active;
    this._el.hidden = !active;
    this._worst.fill(0);
    this._last = 0;
    this._second = 0;
    this._shown = 0;
    this._sum = 0;
    this._frames = 0;
    if (this._button) {
      this._button.textContent = `Leistungsanzeige: ${active ? 'AN' : 'AUS'}`;
      this._button.setAttribute('aria-pressed', String(active));
      this._button.classList.toggle('is-active', active);
    }
  }

  /** Einmal je Bild aufrufen. */
  frame() {
    if (!this._active) return;
    const now = performance.now();
    const last = this._last;
    this._last = now;
    if (!last) return;
    const ms = now - last;
    const second = Math.floor(now / 1000);
    // Verstrichene Sekunden leeren, damit alte Ausreißer verfallen
    for (let s = Math.max(this._second + 1, second - SECONDS + 1); s <= second; s++) this._worst[s % SECONDS] = 0;
    this._second = second;
    this._worst[second % SECONDS] = Math.max(this._worst[second % SECONDS], ms);
    this._sum += ms;
    this._frames++;
    if (now - this._shown < REFRESH_MS) return;
    this._shown = now;
    const average = this._sum / this._frames;
    this._sum = 0;
    this._frames = 0;
    let worst = 0;
    for (let i = 0; i < SECONDS; i++) worst = Math.max(worst, this._worst[i]);
    const { drawCalls, triangles } = this._stats();
    this._el.textContent =
      `Bildzeit ${average.toFixed(1)} ms (${Math.round(1000 / average)} FPS)\n` +
      `Schlechtestes Bild (${SECONDS} s): ${worst.toFixed(1)} ms\n` +
      `Draw-Calls ${drawCalls} · Dreiecke ${(triangles / 1000).toFixed(0)}k`;
  }

  dispose() {
    this._button?.removeEventListener('click', this._onClick);
    document.removeEventListener('visibilitychange', this._onVisibility);
    this._el.remove();
  }
}
