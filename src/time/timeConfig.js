// @ts-check

/**
 * Globale Grundtempo-Skalierung (30 % langsameres, ruhigeres Spieltempo).
 * FIXED_DT (0.1s), Tick-Verhältnisse (10 / 7) und UI-Stufen (1× / 2× / 4×) bleiben unverändert.
 */
export const BASE_TIME_SCALE = 0.7;

/**
 * Zentrale Konfiguration des Zeitsystems.
 * Alle Intervalle sind in Spielsekunden definiert.
 */
export const TIME_CONFIG = Object.freeze({
  /** Globale Grundtempo-Skalierung (0.7 => 7 Basis-Ticks/s bei 1×) */
  BASE_TIME_SCALE,

  /** Maximale realDeltaTime pro Frame (100 ms), schützt vor Tab-Wechsel-Sprüngen */
  MAX_FRAME_DELTA_SECONDS: 0.1,

  /** Fester Basis-Tick: 0.1s Spielzeit => 10 Basis-Ticks pro Spielsekunde */
  BASE_TICK_INTERVAL: 0.1,

  /** Anzahl Basis-Ticks pro Spieltag (10 * 0.1s = 1.0s pro Tag bei 1×) */
  BASE_TICKS_PER_DAY: 10,

  /** Anzahl Spieltage pro politischem Tick (alle 7 Tage = wöchentlicher politischer Zyklus) */
  DAYS_PER_POLITICAL_TICK: 7,

  /** Sicherheitsgrenze gegen Spiral-of-Death bei extremen Frame-Drops */
  MAX_BASE_TICKS_PER_FRAME: 50,

  /** Standard-Geschwindigkeitsstufe (1, 2 oder 3) */
  DEFAULT_SPEED_LEVEL: 1,

  /** Spiel startet standardmäßig pausiert (typisches Grand-Strategy-Verhalten) */
  START_PAUSED: true,
});

/**
 * Geschwindigkeitsstufen passend zu den Hotkeys 1 / 2 / 3.
 * @type {Readonly<Record<1 | 2 | 3, { level: 1 | 2 | 3, multiplier: number, label: string, shortLabel: string }>>}
 */
export const SPEED_PRESETS = Object.freeze({
  1: Object.freeze({ level: 1, multiplier: 1, label: 'Normal', shortLabel: '1×' }),
  2: Object.freeze({ level: 2, multiplier: 2, label: 'Schnell', shortLabel: '2×' }),
  3: Object.freeze({ level: 3, multiplier: 4, label: 'Sehr schnell', shortLabel: '4×' }),
});

/**
 * Kalender-Definition (Startjahr & Monatslängen).
 */
export const CALENDAR_CONFIG = Object.freeze({
  START_YEAR: 1,
  MONTHS: Object.freeze([
    Object.freeze({ name: 'Januar', shortName: 'Jan', days: 31 }),
    Object.freeze({ name: 'Februar', shortName: 'Feb', days: 28 }),
    Object.freeze({ name: 'März', shortName: 'Mär', days: 31 }),
    Object.freeze({ name: 'April', shortName: 'Apr', days: 30 }),
    Object.freeze({ name: 'Mai', shortName: 'Mai', days: 31 }),
    Object.freeze({ name: 'Juni', shortName: 'Jun', days: 30 }),
    Object.freeze({ name: 'Juli', shortName: 'Jul', days: 31 }),
    Object.freeze({ name: 'August', shortName: 'Aug', days: 31 }),
    Object.freeze({ name: 'September', shortName: 'Sep', days: 30 }),
    Object.freeze({ name: 'Oktober', shortName: 'Okt', days: 31 }),
    Object.freeze({ name: 'November', shortName: 'Nov', days: 30 }),
    Object.freeze({ name: 'Dezember', shortName: 'Dez', days: 31 }),
  ]),
});
