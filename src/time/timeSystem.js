// @ts-check

import { BASE_TIME_SCALE, CALENDAR_CONFIG, SPEED_PRESETS, TIME_CONFIG } from './timeConfig.js';
import { PauseStack } from './pauseStack.js';

export { BASE_TIME_SCALE };

/**
 * Pausierbares Echtzeit-Zeitsystem mit deterministischem Fixed-Tick-Accumulator.
 *
 * Verantwortlichkeiten:
 * - Berechnet aus realDeltaTime die skalierte gameDeltaTime (0 wenn pausiert)
 * - Führt den Fixed-Tick-Accumulator aus:
 *     1. Basis-Tick (fixe 0.1s Spielzeit)
 *     2. Tages-Tick (alle 10 Basis-Ticks = 1.0s Spielzeit bei 1×)
 *     3. Politischer Tick (alle 7 Spieltage)
 * - Verwaltet Geschwindigkeit (Stufen 1/2/3), Kalender und PauseStack
 */
export class TimeSystem {
  /**
   * @param {object} [options]
   * @param {import('../core/eventBus.js').EventBus} [options.eventBus]
   * @param {boolean} [options.startPaused]
   * @param {1 | 2 | 3} [options.initialSpeedLevel]
   */
  constructor({
    eventBus = null,
    startPaused = TIME_CONFIG.START_PAUSED,
    initialSpeedLevel = /** @type {1 | 2 | 3} */ (TIME_CONFIG.DEFAULT_SPEED_LEVEL),
  } = {}) {
    /** @type {import('../core/eventBus.js').EventBus | null} */
    this._eventBus = eventBus;

    this.pauseStack = new PauseStack({
      initialManualPaused: startPaused,
      eventBus,
    });

    /** @type {1 | 2 | 3} */
    this._speedLevel = this._validateSpeedLevel(initialSpeedLevel);

    this._initCounters();
  }

  _initCounters() {
    /** Kumulierte Echtzeit seit Start (läuft auch in Pause weiter) */
    this._totalRealTime = 0;
    /** Kumulierte Simulationszeit (friert in Pause ein) */
    this._totalGameTime = 0;

    /** Fixed-Tick-Accumulator in Spielsekunden */
    this._baseAccumulator = 0;
    /** Integer-Zähler innerhalb des aktuellen Tages (verhindert Gleitkomma-Drift) */
    this._baseTicksInCurrentDay = 0;
    /** Integer-Zähler innerhalb des aktuellen politischen Zyklus */
    this._daysInCurrentPoliticalCycle = 0;

    /** Globale Tick-Zähler */
    this._baseTickCount = 0;
    this._dayTickCount = 0;
    this._politicalTickCount = 0;

    /** Kalender (1-basiert) */
    this._year = CALENDAR_CONFIG.START_YEAR;
    this._monthIndex = 0; // 0..11
    this._dayOfMonth = 1; // 1..month.days
    this._totalDays = 1;

    /** Telemetrie des letzten Frames */
    this._lastFrame = Object.freeze({
      realDeltaTime: 0,
      gameDeltaTime: 0,
      baseTicks: 0,
      dayTicks: 0,
      politicalTicks: 0,
      isPaused: this.pauseStack.isPaused,
    });
  }

  /**
   * @param {number} level
   * @returns {1 | 2 | 3}
   */
  _validateSpeedLevel(level) {
    if (level === 1 || level === 2 || level === 3) {
      return level;
    }
    return /** @type {1 | 2 | 3} */ (TIME_CONFIG.DEFAULT_SPEED_LEVEL);
  }

  /** @returns {1 | 2 | 3} */
  get speedLevel() {
    return this._speedLevel;
  }

  /** @returns {{ level: 1 | 2 | 3, multiplier: number, label: string, shortLabel: string }} */
  get speedPreset() {
    return SPEED_PRESETS[this._speedLevel];
  }

  /** @returns {number} Aktiver Multiplikator (auch im Pausezustand für UI-Anzeige lesbar) */
  get speedMultiplier() {
    return SPEED_PRESETS[this._speedLevel].multiplier;
  }

  /** @returns {number} Tatsächlich wirksamer Multiplikator (0 wenn pausiert) */
  get effectiveSpeedMultiplier() {
    return this.pauseStack.isPaused ? 0 : this.speedMultiplier;
  }

  /** @returns {boolean} */
  get isPaused() {
    return this.pauseStack.isPaused;
  }

  /**
   * Setzt die Simulationsgeschwindigkeit auf Stufe 1, 2 oder 3.
   * @param {number} level
   */
  setSpeedLevel(level) {
    const validated = this._validateSpeedLevel(level);
    if (validated === this._speedLevel) return;
    this._speedLevel = validated;
    if (this._eventBus) {
      this._eventBus.emit('time:speedChanged', this.speedPreset);
    }
  }

  /**
   * Verarbeitet einen Frame mit strikter Trennung von realDeltaTime und gameDeltaTime.
   *
   * @param {number} rawRealDeltaTime Ungeclampte oder geclampte Echtzeit-Differenz in Sekunden
   * @returns {{
   *   realDeltaTime: number,
   *   gameDeltaTime: number,
   *   baseTicks: number,
   *   dayTicks: number,
   *   politicalTicks: number,
   *   isPaused: boolean
   * }}
   */
  advance(rawRealDeltaTime) {
    const safeRaw = Number.isFinite(rawRealDeltaTime) && rawRealDeltaTime > 0 ? rawRealDeltaTime : 0;
    const realDeltaTime = Math.min(safeRaw, TIME_CONFIG.MAX_FRAME_DELTA_SECONDS);

    // Echtzeit läuft immer weiter (für Kamera, UI, Animationen)
    this._totalRealTime += realDeltaTime;

    if (this.pauseStack.isPaused) {
      this._lastFrame = Object.freeze({
        realDeltaTime,
        gameDeltaTime: 0,
        baseTicks: 0,
        dayTicks: 0,
        politicalTicks: 0,
        isPaused: true,
      });
      return this._lastFrame;
    }

    const gameDeltaTime = realDeltaTime * this.speedMultiplier * BASE_TIME_SCALE;
    this._totalGameTime += gameDeltaTime;
    this._baseAccumulator += gameDeltaTime;

    let baseTicks = 0;
    let dayTicks = 0;
    let politicalTicks = 0;

    const interval = TIME_CONFIG.BASE_TICK_INTERVAL;

    while (
      this._baseAccumulator + 1e-12 >= interval &&
      baseTicks < TIME_CONFIG.MAX_BASE_TICKS_PER_FRAME
    ) {
      this._baseAccumulator -= interval;
      if (this._baseAccumulator < 1e-12) {
        this._baseAccumulator = 0;
      }

      baseTicks += 1;
      this._baseTickCount += 1;

      if (this._eventBus) {
        this._eventBus.emit('time:baseTick', {
          tick: this._baseTickCount,
          fixedDelta: interval,
          totalGameTime: this._totalGameTime,
        });
      }

      this._baseTicksInCurrentDay += 1;
      if (this._baseTicksInCurrentDay >= TIME_CONFIG.BASE_TICKS_PER_DAY) {
        this._baseTicksInCurrentDay = 0;
        dayTicks += 1;
        this._dayTickCount += 1;
        this._advanceCalendarDay();

        const dateSnapshot = this.getDateSnapshot();
        if (this._eventBus) {
          this._eventBus.emit('time:dayTick', {
            dayTick: this._dayTickCount,
            date: dateSnapshot,
          });
        }

        this._daysInCurrentPoliticalCycle += 1;
        if (this._daysInCurrentPoliticalCycle >= TIME_CONFIG.DAYS_PER_POLITICAL_TICK) {
          this._daysInCurrentPoliticalCycle = 0;
          politicalTicks += 1;
          this._politicalTickCount += 1;

          if (this._eventBus) {
            this._eventBus.emit('time:politicalTick', {
              politicalTick: this._politicalTickCount,
              dayTick: this._dayTickCount,
              date: dateSnapshot,
            });
          }
        }
      }
    }

    // Sicherheits-Clamp gegen Spiral-of-Death
    if (baseTicks >= TIME_CONFIG.MAX_BASE_TICKS_PER_FRAME && this._baseAccumulator > interval) {
      this._baseAccumulator = interval;
    }

    this._lastFrame = Object.freeze({
      realDeltaTime,
      gameDeltaTime,
      baseTicks,
      dayTicks,
      politicalTicks,
      isPaused: false,
    });

    return this._lastFrame;
  }

  _advanceCalendarDay() {
    this._totalDays += 1;
    const currentMonth = CALENDAR_CONFIG.MONTHS[this._monthIndex];
    this._dayOfMonth += 1;
    if (this._dayOfMonth > currentMonth.days) {
      this._dayOfMonth = 1;
      this._monthIndex += 1;
      if (this._monthIndex >= CALENDAR_CONFIG.MONTHS.length) {
        this._monthIndex = 0;
        this._year += 1;
      }
    }
  }

  /**
   * Setzt die Simulationsuhr, Ticks und den Kalender auf den Ausgangszustand zurück.
   * @param {object} [options]
   * @param {boolean} [options.keepPauseState=true]
   */
  reset({ keepPauseState = true } = {}) {
    if (!keepPauseState) {
      this.pauseStack.clearModalPauses();
      this.pauseStack.setManualPaused(TIME_CONFIG.START_PAUSED);
    }
    this._initCounters();
    if (this._eventBus) {
      this._eventBus.emit('time:reset', this.getSnapshot());
    }
  }

  /**
   * Liefert den aktuellen Kalenderstand als Snapshot.
   */
  getDateSnapshot() {
    const month = CALENDAR_CONFIG.MONTHS[this._monthIndex];
    const week = Math.floor((this._totalDays - 1) / TIME_CONFIG.DAYS_PER_POLITICAL_TICK) + 1;
    return Object.freeze({
      dayOfMonth: this._dayOfMonth,
      monthIndex: this._monthIndex,
      monthName: month.name,
      monthShortName: month.shortName,
      year: this._year,
      totalDays: this._totalDays,
      week,
      formatted: `${this._dayOfMonth}. ${month.name}, Jahr ${this._year}`,
      compact: `Tag ${this._totalDays} · Woche ${week}`,
    });
  }

  /**
   * Vollständiger unveränderlicher Snapshot für GameState und UI.
   */
  getSnapshot() {
    const baseProgress = Math.min(1, this._baseAccumulator / TIME_CONFIG.BASE_TICK_INTERVAL);
    const dayProgress = Math.min(
      1,
      (this._baseTicksInCurrentDay + baseProgress) / TIME_CONFIG.BASE_TICKS_PER_DAY
    );
    const politicalProgress = Math.min(
      1,
      (this._daysInCurrentPoliticalCycle + dayProgress) / TIME_CONFIG.DAYS_PER_POLITICAL_TICK
    );

    return Object.freeze({
      totalRealTime: this._totalRealTime,
      totalGameTime: this._totalGameTime,
      speedLevel: this._speedLevel,
      speedPreset: this.speedPreset,
      effectiveSpeedMultiplier: this.effectiveSpeedMultiplier,
      pause: this.pauseStack.getSnapshot(),
      ticks: Object.freeze({
        base: this._baseTickCount,
        day: this._dayTickCount,
        political: this._politicalTickCount,
        baseAccumulator: this._baseAccumulator,
        baseProgress,
        dayProgress,
        politicalProgress,
      }),
      date: this.getDateSnapshot(),
      lastFrame: this._lastFrame,
    });
  }
}
