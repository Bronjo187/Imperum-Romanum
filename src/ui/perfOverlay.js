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
    /** Kameratempo je Bild (Welt-Einheiten pro Sekunde), gleicher Ringpuffer wie die Bildzeiten. */
    this._speeds = new Float32Array(CAPACITY);
    /** Zeitschritt des Spiels je Bild in ms (Takt des Bildschirms, ohne Schwankung der Messung). */
    this._steps = new Float32Array(CAPACITY);
    this._camX = 0;
    this._camZ = 0;
    /** Ergebnis des letzten Schwenks; bleibt stehen, bis wieder geschwenkt wird. */
    this._pan = 'Zum Messen ein paar Sekunden schwenken';
    this._active = false;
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
    this._speeds.fill(0);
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

  /**
   * Einmal je Bild aufrufen.
   * @param {number} dt Zeitschritt, mit dem die Kamera dieses Bild bewegt wurde (s)
   * @param {{ x: number, z: number }} camera Kameraort dieses Bildes
   */
  frame(dt, camera) {
    if (!this._active) return;
    const speed = dt > 0 ? Math.hypot(camera.x - this._camX, camera.z - this._camZ) / dt : 0;
    this._camX = camera.x;
    this._camZ = camera.z;
    const now = performance.now();
    const last = this._last;
    this._last = now;
    if (!last) return;
    this._times[this._next] = now - last;
    this._speeds[this._next] = speed;
    this._steps[this._next] = dt * 1000;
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
    this._pan = this._panReport(now) ?? this._pan;
    this._el.textContent =
      `FPS ${Math.round(1000 / average)} · Bildzeit ${average.toFixed(1)} ms (üblich ${usual.toFixed(1)} ms)\n` +
      `Schnellstes / schlechtestes Bild: ${recent[0].toFixed(1)} / ${recent[recent.length - 1].toFixed(1)} ms\n` +
      `Ausreißer (${SECONDS} s): ${outliers} von ${recent.length} Bildern\n` +
      `Grafik: ${d.gpu}\n` +
      (SOFTWARE.test(d.gpu) ? 'ACHTUNG: Der Browser zeichnet OHNE Grafikkarte!\n' : '') +
      `Bild ${d.width}×${d.height} · Fenster ${d.cssWidth}×${d.cssHeight} · DPR ${d.devicePixelRatio.toFixed(2)}` +
      ` (genutzt ${d.pixelRatio.toFixed(2)}) · ${d.quality}\n` +
      `Draw-Calls ${drawCalls} · Dreiecke ${(triangles / 1000).toFixed(0)}k\n` +
      this._pan;
  }

  /**
   * Gleichmäßigkeit beim Schwenken: Ein Sprung ist ein Bild, dessen Tempo um mehr als ein Viertel
   * vom Mittel seiner beiden Nachbarn abweicht (sanftes Anfahren und Bremsen zählt nicht).
   * @returns {string | null} null, wenn in den letzten Sekunden kaum geschwenkt wurde
   */
  _panReport(now) {
    let moving = 0;
    let jumps = 0;
    let still = 0;
    let shortest = Infinity;
    let longest = 0;
    for (let n = 1; n < CAPACITY - 1; n++) {
      const i = (this._next + n) % CAPACITY;
      if (!this._stamps[i] || now - this._stamps[i] > SECONDS * 1000) continue;
      const before = this._speeds[(i + CAPACITY - 1) % CAPACITY];
      const after = this._speeds[(i + 1) % CAPACITY];
      // Nur mitten im Schwenk: Anfahren aus dem Stand ist kein Aussetzer
      if (before < 0.5 || after < 0.5) continue;
      const around = (before + after) / 2;
      const speed = this._speeds[i];
      moving++;
      if (speed < around * 0.05) still++;
      else if (Math.abs(speed - around) > around * 0.25) jumps++;
      shortest = Math.min(shortest, this._steps[i]);
      longest = Math.max(longest, this._steps[i]);
    }
    if (moving < 30) return null;
    return (
      `Letzter Schwenk: ${moving} Bilder, Bildzeit ${shortest.toFixed(1)}–${longest.toFixed(1)} ms\n` +
      `Kamera-Sprünge: ${jumps} · Bilder ohne Bewegung: ${still}`
    );
  }

  dispose() {
    this._button?.removeEventListener('click', this._onClick);
    document.removeEventListener('visibilitychange', this._onVisibility);
    this._el.remove();
  }
}
