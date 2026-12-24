// @ts-check

/**
 * Kleine, abschaltbare Leistungsanzeige zum Abfotografieren: Bildrate, Bildzeit, Ausreißer,
 * Grafikkarte, Auflösung, Draw-Calls und Dreiecke. Aus = es wird nur ein Zustand geprüft.
 */

const SECONDS = 5;
const REFRESH_MS = 250;
/** Platz für die Bildzeiten von 5 s auch bei 240 Hz. */
const CAPACITY = 1200;
/** Ab diesem Vielfachen der üblichen Bildzeit zählt ein Bild als Ausreißer. */
const OUTLIER = 1.5;
/** Namen, unter denen Browser ohne Grafikkarte zeichnen. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;

export class PerfOverlay {
  /**
   * @param {object} params
   * @param {HTMLElement | null} params.button Schalter in der Entwickler-UI
   * @param {() => { drawCalls: number, triangles: number }} params.stats
   * @param {() => { gpu: string, width: number, height: number, cssWidth: number, cssHeight: number,
   *   devicePixelRatio: number, pixelRatio: number, quality: string }} params.display
   */
  constructor({ button, stats, display }) {
    this._button = button;
    this._stats = stats;
    this._display = display;
    /** Bildzeiten und Zeitpunkte als Ringpuffer. */
    this._times = new Float32Array(CAPACITY);
    this._stamps = new Float64Array(CAPACITY);
    this._next = 0;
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
    this._times.fill(0);
    this._stamps.fill(0);
    this._next = 0;
    this._last = 0;
    this._shown = 0;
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
    this._times[this._next] = now - last;
    this._stamps[this._next] = now;
    this._next = (this._next + 1) % CAPACITY;
    if (now - this._shown < REFRESH_MS) return;
    this._shown = now;
    this._write(now);
  }

  /** Nur viermal je Sekunde: Auswertung der letzten Sekunden. */
  _write(now) {
    const recent = [];
    for (let i = 0; i < CAPACITY; i++) {
      if (this._stamps[i] && now - this._stamps[i] <= SECONDS * 1000) recent.push(this._times[i]);
    }
    if (!recent.length) return;
    recent.sort((a, b) => a - b);
    const average = recent.reduce((sum, ms) => sum + ms, 0) / recent.length;
    const usual = recent[recent.length >> 1];
    const outliers = recent.filter((ms) => ms > usual * OUTLIER).length;
    const { drawCalls, triangles } = this._stats();
    const d = this._display();
    this._el.textContent =
      `FPS ${Math.round(1000 / average)} · Bildzeit ${average.toFixed(1)} ms (üblich ${usual.toFixed(1)} ms)\n` +
      `Schnellstes / schlechtestes Bild: ${recent[0].toFixed(1)} / ${recent[recent.length - 1].toFixed(1)} ms\n` +
      `Ausreißer (${SECONDS} s): ${outliers} von ${recent.length} Bildern\n` +
      `Grafik: ${d.gpu}\n` +
      (SOFTWARE.test(d.gpu) ? 'ACHTUNG: Der Browser zeichnet OHNE Grafikkarte!\n' : '') +
      `Bild ${d.width}×${d.height} · Fenster ${d.cssWidth}×${d.cssHeight} · DPR ${d.devicePixelRatio.toFixed(2)}` +
      ` (genutzt ${d.pixelRatio.toFixed(2)}) · ${d.quality}\n` +
      `Draw-Calls ${drawCalls} · Dreiecke ${(triangles / 1000).toFixed(0)}k`;
  }

  dispose() {
    this._button?.removeEventListener('click', this._onClick);
    document.removeEventListener('visibilitychange', this._onVisibility);
    this._el.remove();
  }
}
