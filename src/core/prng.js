// @ts-check

/**
 * Deterministischer Seeded PRNG (Mulberry32) fuer reproduzierbare Simulationen.
 *
 * Speichert seinen internen 32-Bit-Integer-Zustand direkt in state.prngState,
 * sodass Multiplayer-Sync, Replays und Save/Load bitgenau reproduzierbar bleiben.
 */
export const DEFAULT_PRNG_SEED = 0x524f4d45; // "ROME" (1380928837)

export class SeededPRNG {
  /**
   * @param {number} [seed=DEFAULT_PRNG_SEED]
   * @param {{ prngState: number } | null} [stateHost=null]
   */
  constructor(seed = DEFAULT_PRNG_SEED, stateHost = null) {
    /** @type {{ prngState: number } | null} */
    this._stateHost = stateHost;
    const normalized = (Number.isFinite(seed) ? seed : DEFAULT_PRNG_SEED) >>> 0;
    this._state = normalized;
    if (this._stateHost) {
      this._stateHost.prngState = normalized;
    }
  }

  /** @returns {number} Aktueller 32-Bit-Seed-Zustand */
  get state() {
    return this._state;
  }

  /**
   * Setzt den internen Seed-Zustand (z. B. beim Laden eines Spielstands).
   * @param {number} seed
   */
  setState(seed) {
    this._state = (seed >>> 0);
    if (this._stateHost) {
      this._stateHost.prngState = this._state;
    }
  }

  /**
   * Liefert die nächste deterministische 32-Bit-Ganzzahl (Mulberry32).
   * @returns {number}
   */
  nextUint32() {
    let t = (this._state = (this._state + 0x6d2b79f5) | 0);
    if (this._stateHost) {
      this._stateHost.prngState = this._state >>> 0;
    }
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  /**
   * Liefert eine deterministische Fließkommazahl im Intervall [0, 1).
   * @returns {number}
   */
  nextFloat() {
    return this.nextUint32() / 4294967296;
  }

  /**
   * Liefert eine deterministische Ganzzahl im inklusiven Intervall [min, max].
   * @param {number} min
   * @param {number} max
   * @returns {number}
   */
  nextInt(min, max) {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (hi <= lo) return lo;
    return lo + (this.nextUint32() % (hi - lo + 1));
  }
}
