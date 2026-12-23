// @ts-check

/**
 * Sehr leises UI-Audio (Klick, Münze, Horn) rein über die Web Audio API, ohne Asset-Dateien.
 * Der AudioContext entsteht erst nach der ersten Nutzergeste; die Stummschaltung bleibt gespeichert.
 */

const STORAGE_KEY = 'imperium.audioMuted';
const MASTER_GAIN = 0.12;

const ICON_ON = '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"/>';
const ICON_OFF = '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5"/>';

export class UiAudio {
  /**
   * @param {object} params
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   * @param {HTMLElement} [params.host]
   */
  constructor({ eventBus, host = document.body }) {
    /** @type {AudioContext | null} */
    this._ctx = null;
    /** @type {GainNode | null} */
    this._master = null;
    this._muted = readMuted();

    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.className = 'dev-chip audio-toggle';
    this.button.addEventListener('click', () => this.setMuted(!this._muted));
    host.appendChild(this.button);
    this._renderButton();

    const unlock = () => this._ensureContext();
    document.addEventListener('pointerdown', unlock, true);
    document.addEventListener('keydown', unlock, true);
    document.addEventListener(
      'click',
      (e) => {
        const target = /** @type {Element | null} */ (e.target);
        if (target?.closest?.('button:not(:disabled), [role="tab"]')) this.click();
      },
      true
    );

    eventBus.on('campaign:caravanDelivered', () => this.coin());
    eventBus.on('campaign:targetOccupied', () => this.coin());
    eventBus.on('campaign:targetRazed', () => this.coin());
    eventBus.on('chronicle:opened', () => this.horn());
    eventBus.on('heroes:unlocked', () => this.horn());
    eventBus.on('diplomacy:warDeclared', ({ faction, targetFaction }) => {
      // Karthago wird bereits über das Chronik-Modal angekündigt.
      const pair = [faction, targetFaction];
      if (pair.includes('rome') && !pair.includes('carthage')) this.horn();
    });
  }

  /** @returns {boolean} */
  get muted() {
    return this._muted;
  }

  /** @param {boolean} muted */
  setMuted(muted) {
    this._muted = Boolean(muted);
    try {
      localStorage.setItem(STORAGE_KEY, this._muted ? '1' : '0');
    } catch {
      // Speicher gesperrt (privater Modus): Einstellung gilt nur für diese Sitzung.
    }
    this._renderButton();
  }

  click() {
    this._tone({ type: 'triangle', freq: 620, endFreq: 420, duration: 0.05, gain: 0.25 });
  }

  coin() {
    this._tone({ type: 'sine', freq: 1320, duration: 0.09, gain: 0.3 });
    this._tone({ type: 'sine', freq: 1760, duration: 0.22, gain: 0.25, delay: 0.07 });
  }

  horn() {
    this._tone({ type: 'sawtooth', freq: 196, duration: 0.35, gain: 0.22, attack: 0.06, cutoff: 900 });
    this._tone({ type: 'sawtooth', freq: 294, duration: 0.6, gain: 0.22, attack: 0.08, cutoff: 900, delay: 0.26 });
  }

  _renderButton() {
    const label = this._muted ? 'Ton einschalten' : 'Ton stummschalten';
    this.button.setAttribute('aria-pressed', String(this._muted));
    this.button.classList.toggle('is-active', !this._muted);
    this.button.title = label;
    this.button.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${this._muted ? ICON_OFF : ICON_ON}</svg><span>Ton: ${this._muted ? 'AUS' : 'AN'}</span>`;
  }

  _ensureContext() {
    if (this._muted) return;
    if (!this._ctx) {
      const Ctor = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
      if (!Ctor) return;
      this._ctx = new Ctor();
      this._master = this._ctx.createGain();
      this._master.gain.value = MASTER_GAIN;
      this._master.connect(this._ctx.destination);
    }
    if (this._ctx.state === 'suspended') void this._ctx.resume();
  }

  /**
   * @param {{ type: OscillatorType, freq: number, duration: number, gain: number,
   *   endFreq?: number, delay?: number, attack?: number, cutoff?: number }} spec
   */
  _tone({ type, freq, duration, gain, endFreq, delay = 0, attack = 0.005, cutoff }) {
    const ctx = this._ctx;
    if (this._muted || !ctx || !this._master) return;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, start + duration);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(gain, start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    if (cutoff) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = cutoff;
      osc.connect(filter);
      filter.connect(env);
    } else {
      osc.connect(env);
    }
    env.connect(this._master);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }
}

/** @returns {boolean} */
function readMuted() {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}
