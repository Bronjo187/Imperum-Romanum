// @ts-check

import { TIME_CONFIG } from '../time/timeConfig.js';

/**
 * Zentraler Game-Loop (requestAnimationFrame) mit strikter Trennung:
 * - realDeltaTime -> Kamera, Viewport, UI, Animationen (läuft IMMER)
 * - gameDeltaTime -> Simulation (strikt 0 bei Pause, sonst realDeltaTime * speed)
 * - Fixed Ticks   -> Deterministische Simulations-Events über TimeSystem
 */
export class Engine {
  /**
   * @param {object} params
   * @param {import('../time/timeSystem.js').TimeSystem} params.timeSystem
   * @param {import('./eventBus.js').EventBus} params.eventBus
   */
  constructor({ timeSystem, eventBus }) {
    this._timeSystem = timeSystem;
    this._eventBus = eventBus;

    this._running = false;
    /** @type {number | null} */
    this._rafId = null;
    /** @type {number | null} */
    this._lastTimestampMs = null;

    /** @type {Array<(gameDeltaTime: number) => void>} */
    this._simulationUpdaters = [];
    /** @type {Array<(realDeltaTime: number) => void>} */
    this._realTimeUpdaters = [];
    /** @type {Array<(realDeltaTime: number) => void>} */
    this._renderers = [];

    /** FPS-Messung (geglätteter gleitender Durchschnitt auf Basis von realDeltaTime) */
    this._smoothedFps = 60;

    this._boundLoop = this._loop.bind(this);
    this._boundVisibilityChange = this._handleVisibilityChange.bind(this);
  }

  /** @returns {boolean} */
  get isRunning() {
    return this._running;
  }

  /** @returns {number} */
  get smoothedFps() {
    return this._smoothedFps;
  }

  /**
   * Registriert einen kontinuierlichen Simulations-Updater.
   * Wird NUR aufgerufen, wenn gameDeltaTime > 0 ist (niemals in Pause).
   * @param {(gameDeltaTime: number) => void} fn
   */
  registerSimulationUpdater(fn) {
    this._simulationUpdaters.push(fn);
  }

  /**
   * Registriert einen Echtzeit-Updater (Kamera, Input, UI).
   * Wird JEDEN Frame mit realDeltaTime aufgerufen (auch in Pause).
   * @param {(realDeltaTime: number) => void} fn
   */
  registerRealTimeUpdater(fn) {
    this._realTimeUpdaters.push(fn);
  }

  /**
   * Registriert einen Renderer (Canvas / DOM-Sync).
   * @param {(realDeltaTime: number) => void} fn
   */
  registerRenderer(fn) {
    this._renderers.push(fn);
  }

  /**
   * Startet die Engine-Schleife.
   */
  start() {
    if (this._running) return;
    this._running = true;
    this._lastTimestampMs = null;

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._boundVisibilityChange);
    }

    this._rafId = requestAnimationFrame(this._boundLoop);
  }

  /**
   * Stoppt die Engine-Schleife sauber.
   */
  stop() {
    if (!this._running) return;
    this._running = false;

    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }

    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._boundVisibilityChange);
    }
  }

  /**
   * Führt genau einen deterministischen Frame-Schritt aus (auch direkt in Tests nutzbar).
   * @param {number} rawRealDeltaTime Sekunden
   */
  step(rawRealDeltaTime) {
    const safeDelta = Number.isFinite(rawRealDeltaTime) && rawRealDeltaTime > 0
      ? Math.min(rawRealDeltaTime, TIME_CONFIG.MAX_FRAME_DELTA_SECONDS)
      : 0;

    if (safeDelta > 0) {
      const instantFps = 1 / safeDelta;
      this._smoothedFps = this._smoothedFps * 0.9 + instantFps * 0.1;
    }

    // 1. Zeitsystem fortschreiben (produziert gameDeltaTime + Fixed Ticks)
    const frame = this._timeSystem.advance(safeDelta);

    // 2. Kontinuierliche Simulation (strikt NUR bei gameDeltaTime > 0)
    if (frame.gameDeltaTime > 0) {
      for (const updateSim of this._simulationUpdaters) {
        updateSim(frame.gameDeltaTime);
      }
    }

    // 3. Echtzeit-Systeme: Kamera & UI (immer mit realDeltaTime, auch in Pause!)
    for (const updateReal of this._realTimeUpdaters) {
      updateReal(frame.realDeltaTime);
    }

    // 4. Rendering
    for (const render of this._renderers) {
      render(frame.realDeltaTime);
    }

    return frame;
  }

  /**
   * @param {number} timestampMs
   */
  _loop(timestampMs) {
    if (!this._running) return;

    if (this._lastTimestampMs === null) {
      this._lastTimestampMs = timestampMs;
    }

    const rawDeltaSeconds = (timestampMs - this._lastTimestampMs) / 1000;
    this._lastTimestampMs = timestampMs;

    this.step(rawDeltaSeconds);

    this._rafId = requestAnimationFrame(this._boundLoop);
  }

  _handleVisibilityChange() {
    // Beim Zurückkehren in den Tab Zeitstempel neu synchronisieren,
    // damit kein großer Frame-Delta-Sprung entsteht.
    if (typeof document !== 'undefined' && !document.hidden) {
      this._lastTimestampMs = null;
    }
  }
}
