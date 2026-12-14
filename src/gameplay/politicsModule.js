// @ts-check

import { DILEMMAS, getDilemmaById } from '../data/dilemmas.js';

/** Anti-Spam-Cooldown zwischen zwei politischen Dilemmata (1120 Basis-Ticks = 16 Spielwochen / 112 Tage) */
export const DILEMMA_COOLDOWN_TICKS = 1120;

/**
 * Zentrale Konfiguration für die Curia Iulia (30 Senatoren, Klientel-Armeen & Prinzipat).
 */
export const CURIA_CONFIG = Object.freeze({
  TOTAL_SEATS: 30,
  SEATS_PER_BLOCK: 10,
  MAJORITY_SEATS: 16,
  MAX_SEAT_BONUS: 15,

  // Aktionskosten & Effekte
  BIND_UNIT_COST: 60,
  BIND_UNIT_OPTIMATES_DELTA: -10,
  BIND_UNIT_MILITARISTS_DELTA: 4,

  SUBVERT_SENATE_COST: 80,
  SUBVERT_SENATE_OPTIMATES_DELTA: -8,

  ABOLISH_MIN_TREASURY: 120,
  ABOLISH_MIN_MILITARISTS: 80,
  ABOLISH_OPTIMATES_TARGET: 10,

  // Unterhalt & Kampfmodifikatoren
  PERSONAL_UNIT_DAILY_UPKEEP: 3,
  SENATE_BLOCKADE_ATTACK_MULT: 0.75,
  TREASURY_EMPTY_ATTACK_MULT: 0.75,

  // Einnahmen der persönlichen Kriegskasse (Treasury)
  CARAVAN_TREASURY_REWARD: 25,
  PIRATE_DEFEAT_TREASURY: 35,
  BARBARIAN_DEFEAT_TREASURY: 50,
});

const RESOURCE_BOUNDS = Object.freeze({
  grain: Object.freeze({ min: 0, max: 200 }),
  senate: Object.freeze({ min: 0, max: 100 }),
  people: Object.freeze({ min: 0, max: 100 }),
  faction: Object.freeze({ min: 0, max: 100 }),
});

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 */
function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

/**
 * Garantiert, dass das Politik-Objekt einer Fraktion alle Curia-Iulia-Felder besitzt.
 * @param {any} faction
 */
export function ensureCuriaPolitics(faction) {
  if (!faction) return null;
  if (!faction.politics) {
    faction.politics = {
      activeDilemma: null,
      nextDilemmaAllowedAtBaseTick: 0,
      resolvedDilemmaIds: [],
      factions: { optimates: 65, populares: 65, militarists: 70 },
      treasury: 150,
      senateMode: 'republic',
      seatBonus: 0,
    };
  }
  const p = faction.politics;
  if (!p.factions) {
    p.factions = { optimates: 65, populares: 65, militarists: 70 };
  }
  if (!Number.isFinite(p.treasury)) p.treasury = 150;
  if (p.senateMode !== 'republic' && p.senateMode !== 'subverted' && p.senateMode !== 'autocracy') {
    p.senateMode = 'republic';
  }
  if (!Number.isFinite(p.seatBonus)) p.seatBonus = 0;
  return p;
}

/**
 * Deterministische 30-Sitze-Berechnung der Curia Iulia (10 Sitze je Block:
 * Optimaten, Populares, Militaristen) inkl. anteiligem seatBonus (0..15).
 * Summe der Sitze ist strikt immer exakt 30.
 *
 * @param {any} politics
 */
export function computeCuriaSeats(politics) {
  const f = (politics && politics.factions) || { optimates: 65, populares: 65, militarists: 70 };
  const seatBonus = clamp(Math.floor(Number(politics && politics.seatBonus) || 0), 0, CURIA_CONFIG.MAX_SEAT_BONUS);
  const senateMode = (politics && politics.senateMode) || 'republic';

  const blockKeys = /** @type {const} */ (['optimates', 'populares', 'militarists']);
  /** @type {Record<string, { key: string, pct: number, loyal: number, undecided: number, opposition: number, seats: Array<'loyal' | 'undecided' | 'opposition'> }>} */
  const blocks = {};

  for (let i = 0; i < blockKeys.length; i++) {
    const key = blockKeys[i];
    const pct = clamp(Math.round(Number(f[key]) || 0), 0, 100);
    const baseLoyal = clamp(Math.round(pct / 10), 0, CURIA_CONFIG.SEATS_PER_BLOCK);
    const remaining = CURIA_CONFIG.SEATS_PER_BLOCK - baseLoyal;
    const undecided =
      remaining <= 0 ? 0 : pct >= 25 && pct <= 85 ? Math.min(2, remaining) : pct >= 10 && pct < 95 ? 1 : 0;
    const opposition = CURIA_CONFIG.SEATS_PER_BLOCK - baseLoyal - undecided;

    blocks[key] = {
      key,
      pct,
      loyal: baseLoyal,
      undecided,
      opposition,
      seats: [],
    };
  }

  // Deterministische Verteilung von seatBonus (Patronage / Unterwanderung) auf nicht-loyale Sitze
  let bonusLeft = seatBonus;
  let guard = 0;
  let rrIdx = 0;
  while (bonusLeft > 0 && guard < 60) {
    guard += 1;
    const key = blockKeys[rrIdx % 3];
    rrIdx += 1;
    const blk = blocks[key];
    if (blk.loyal < CURIA_CONFIG.SEATS_PER_BLOCK) {
      blk.loyal += 1;
      if (blk.opposition > 0) {
        blk.opposition -= 1;
      } else if (blk.undecided > 0) {
        blk.undecided -= 1;
      }
      bonusLeft -= 1;
    }
  }

  let loyalSeats = 0;
  let undecidedSeats = 0;
  let oppositionSeats = 0;
  /** @type {Array<{ index: number, block: 'optimates' | 'populares' | 'militarists', status: 'loyal' | 'undecided' | 'opposition' }>} */
  const seats = [];
  let seatIndex = 0;

  for (let i = 0; i < blockKeys.length; i++) {
    const key = blockKeys[i];
    const blk = blocks[key];
    loyalSeats += blk.loyal;
    undecidedSeats += blk.undecided;
    oppositionSeats += blk.opposition;

    for (let k = 0; k < blk.loyal; k++) {
      blk.seats.push('loyal');
      seats.push({ index: seatIndex++, block: key, status: 'loyal' });
    }
    for (let k = 0; k < blk.undecided; k++) {
      blk.seats.push('undecided');
      seats.push({ index: seatIndex++, block: key, status: 'undecided' });
    }
    for (let k = 0; k < blk.opposition; k++) {
      blk.seats.push('opposition');
      seats.push({ index: seatIndex++, block: key, status: 'opposition' });
    }
  }

  const syncedSenatePercent = Math.round((loyalSeats / CURIA_CONFIG.TOTAL_SEATS) * 100);
  const hasMajority = senateMode !== 'republic' || loyalSeats >= CURIA_CONFIG.MAJORITY_SEATS;
  const isBlockaded = senateMode === 'republic' && loyalSeats < CURIA_CONFIG.MAJORITY_SEATS;

  return {
    totalSeats: CURIA_CONFIG.TOTAL_SEATS,
    loyalSeats,
    undecidedSeats,
    oppositionSeats,
    hasMajority,
    isBlockaded,
    senateMode,
    seatBonus,
    syncedSenatePercent,
    blocks,
    seats,
  };
}

/**
 * Synchronisiert state.factions['rome'].senate automatisch aus der 30-Sitze-Berechnung.
 * @param {any} faction
 */
export function syncSenateFromCuria(faction) {
  const politics = ensureCuriaPolitics(faction);
  if (!politics) return null;
  const curia = computeCuriaSeats(politics);
  faction.senate = curia.syncedSenatePercent;
  return curia;
}

/**
 * Prüft deterministisch, ob der Senat aktuell den Nachschub für 'senate'-Armeen blockiert.
 * @param {any} faction
 * @returns {boolean}
 */
export function isSenateSupplyBlockaded(faction) {
  const politics = ensureCuriaPolitics(faction);
  if (!politics) return false;
  return computeCuriaSeats(politics).isBlockaded;
}

/**
 * Politik-, Dilemma- & Curia-Iulia-Modul (Schritt 5C + Curia Iulia).
 *
 * Verantwortlichkeiten:
 * - Hört auf den politischen Tick (alle 7 Spieltage) der Chronicle Engine.
 * - Wertet JSON-definierte Senat-vs.-Volk-Dilemmata deterministisch (ohne Zufallszahlen) aus.
 * - Verwaltet die 3 Senatsblöcke (Optimaten, Populares, Militaristen), 30 Sitze,
 *   persönliche Kriegskasse (treasury) sowie Klientel-Bindung, Senats-Unterwanderung
 *   und Prinzipats-Ausrufung strikt über CommandDispatcher.
 */
export class PoliticsModule {
  /**
   * @param {object} params
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../time/timeSystem.js').TimeSystem} params.timeSystem
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   * @param {readonly any[]} [params.dilemmas]
   * @param {string} [params.factionId]
   */
  constructor({ gameState, timeSystem, eventBus, dilemmas = DILEMMAS, factionId = 'rome' }) {
    this._gameState = gameState;
    this._timeSystem = timeSystem;
    this._eventBus = eventBus;
    this._dilemmas = dilemmas;
    this._factionId = factionId;

    /** @type {symbol | null} */
    this._activeModalToken = null;
    this._testCycleIndex = 0;

    this._ensurePoliticsState(factionId);
    syncSenateFromCuria(this._gameState.factions[factionId]);

    this._eventBus.on('time:politicalTick', ({ dayTick }) => {
      this.evaluatePoliticalTick(dayTick);
    });

    this._eventBus.on('time:reset', () => {
      this._resetPoliticsState(this._factionId);
    });
  }

  /**
   * @param {string} factionId
   */
  _ensurePoliticsState(factionId) {
    const faction = this._gameState.factions[factionId];
    return ensureCuriaPolitics(faction);
  }

  /**
   * @param {string} factionId
   */
  _resetPoliticsState(factionId) {
    if (this._activeModalToken !== null) {
      this._timeSystem.pauseStack.popModalPause(this._activeModalToken);
      this._activeModalToken = null;
    }
    const faction = this._gameState.factions[factionId];
    const politics = this._ensurePoliticsState(factionId);
    if (!politics) return;
    politics.activeDilemma = null;
    politics.nextDilemmaAllowedAtBaseTick = 0;
    politics.resolvedDilemmaIds = [];
    syncSenateFromCuria(faction);
    this._eventBus.emit('politics:dilemmaCleared', { factionId });
    this._eventBus.emit('politics:curiaUpdated', { factionId });
  }

  /**
   * Liefert die aktuelle 30-Sitze-Berechnung der Curia Iulia für UI & Tests.
   * @param {string} [factionId]
   */
  getCuriaSnapshot(factionId = this._factionId) {
    const faction = this._gameState.factions[factionId];
    const politics = ensureCuriaPolitics(faction);
    if (!politics) return null;
    const seatsInfo = computeCuriaSeats(politics);
    return {
      ...seatsInfo,
      treasury: politics.treasury,
      factions: { ...politics.factions },
    };
  }

  /**
   * Synchronisiert faction.senate aus den aktuellen 30 Senatssitzen und benachrichtigt die UI.
   * @param {string} [factionId]
   */
  syncCuria(factionId = this._factionId) {
    const faction = this._gameState.factions[factionId];
    if (!faction) return null;
    const curia = syncSenateFromCuria(faction);
    this._eventBus.emit('politics:curiaUpdated', { factionId, curia });
    return curia;
  }

  /**
   * Befehl: BIND_UNIT_PERSONAL — Bindet eine eigene römische Einheit für 60 Treasury
   * persönlich an den Feldherrn (Klientel-Armee), senkt Optimaten (-10), stärkt Militaristen (+4).
   * @param {string} factionId
   * @param {number} unitId
   * @param {import('../units/unitsModule.js').UnitsModule} unitsModule
   */
  bindUnitPersonal(factionId, unitId, unitsModule) {
    const faction = this._gameState.factions[factionId];
    const politics = this._ensurePoliticsState(factionId);
    if (!faction || !politics) {
      return { ok: false, reason: 'invalid_faction' };
    }
    if (!unitsModule) {
      return { ok: false, reason: 'no_units_module' };
    }

    const unit = unitsModule.getUnitById(unitId);
    if (!unit || !unit.alive) {
      return { ok: false, reason: 'not_found' };
    }
    if (unit.faction !== factionId || (unit.type !== 'legion' && unit.type !== 'fleet')) {
      return { ok: false, reason: 'invalid_unit' };
    }
    if (unit.allegiance === 'personal') {
      return { ok: false, reason: 'already_personal' };
    }
    if (politics.treasury < CURIA_CONFIG.BIND_UNIT_COST) {
      return { ok: false, reason: 'insufficient_treasury' };
    }

    politics.treasury -= CURIA_CONFIG.BIND_UNIT_COST;
    unit.allegiance = 'personal';
    politics.factions.optimates = clamp(
      politics.factions.optimates + CURIA_CONFIG.BIND_UNIT_OPTIMATES_DELTA,
      RESOURCE_BOUNDS.faction.min,
      RESOURCE_BOUNDS.faction.max
    );
    politics.factions.militarists = clamp(
      politics.factions.militarists + CURIA_CONFIG.BIND_UNIT_MILITARISTS_DELTA,
      RESOURCE_BOUNDS.faction.min,
      RESOURCE_BOUNDS.faction.max
    );

    const curia = syncSenateFromCuria(faction);
    this._gameState.pushLog('political', 'Klientel-Armee', `${unit.name} an dich gebunden (-${CURIA_CONFIG.BIND_UNIT_COST} Gold)`);
    this._eventBus.emit('politics:unitBoundPersonal', { factionId, unitId: unit.id, unitName: unit.name, curia });
    this._eventBus.emit('politics:curiaUpdated', { factionId, curia });

    return { ok: true, unitId: unit.id, allegiance: 'personal', treasury: politics.treasury, curia };
  }

  /**
   * Befehl: SUBVERT_SENATE — Besetzt für 80 Treasury einen dauerhaften Gefolgsmann-Sitz
   * im Senat (seatBonus +1, max 15), senkt Optimaten (-8).
   * @param {string} factionId
   */
  subvertSenate(factionId) {
    const faction = this._gameState.factions[factionId];
    const politics = this._ensurePoliticsState(factionId);
    if (!faction || !politics) {
      return { ok: false, reason: 'invalid_faction' };
    }
    if (politics.senateMode === 'autocracy') {
      return { ok: false, reason: 'already_autocracy' };
    }
    if (politics.seatBonus >= CURIA_CONFIG.MAX_SEAT_BONUS) {
      return { ok: false, reason: 'max_seat_bonus' };
    }
    if (politics.treasury < CURIA_CONFIG.SUBVERT_SENATE_COST) {
      return { ok: false, reason: 'insufficient_treasury' };
    }

    politics.treasury -= CURIA_CONFIG.SUBVERT_SENATE_COST;
    politics.seatBonus = Math.min(CURIA_CONFIG.MAX_SEAT_BONUS, politics.seatBonus + 1);
    politics.factions.optimates = clamp(
      politics.factions.optimates + CURIA_CONFIG.SUBVERT_SENATE_OPTIMATES_DELTA,
      RESOURCE_BOUNDS.faction.min,
      RESOURCE_BOUNDS.faction.max
    );

    const curia = syncSenateFromCuria(faction);
    this._gameState.pushLog(
      'political',
      'Senat unterwandert',
      `Gefolgsmann-Sitz +1 (Bonus: ${politics.seatBonus}/${CURIA_CONFIG.MAX_SEAT_BONUS})`
    );
    this._eventBus.emit('politics:senateSubverted', { factionId, seatBonus: politics.seatBonus, curia });
    this._eventBus.emit('politics:curiaUpdated', { factionId, curia });

    return { ok: true, seatBonus: politics.seatBonus, treasury: politics.treasury, curia };
  }

  /**
   * Befehl: ABOLISH_SENATE_AUTHORITY — Ruft das Prinzipat aus (senateMode = 'autocracy').
   * Voraussetzung: >= 1 Klientel-Einheit (allegiance === 'personal') UND (treasury >= 120 ODER militarists >= 80).
   * @param {string} factionId
   * @param {import('../units/unitsModule.js').UnitsModule} unitsModule
   */
  abolishSenateAuthority(factionId, unitsModule) {
    const faction = this._gameState.factions[factionId];
    const politics = this._ensurePoliticsState(factionId);
    if (!faction || !politics) {
      return { ok: false, reason: 'invalid_faction' };
    }
    if (politics.senateMode === 'autocracy') {
      return { ok: false, reason: 'already_autocracy' };
    }

    let hasPersonalUnit = false;
    if (unitsModule) {
      const units = unitsModule.getAllUnits();
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (u.alive && u.faction === factionId && u.allegiance === 'personal') {
          hasPersonalUnit = true;
          break;
        }
      }
    }
    if (!hasPersonalUnit) {
      return { ok: false, reason: 'no_personal_unit' };
    }

    const meetsPowerReq =
      politics.treasury >= CURIA_CONFIG.ABOLISH_MIN_TREASURY ||
      politics.factions.militarists >= CURIA_CONFIG.ABOLISH_MIN_MILITARISTS;
    if (!meetsPowerReq) {
      return { ok: false, reason: 'requirements_not_met' };
    }

    politics.senateMode = 'autocracy';
    politics.factions.optimates = CURIA_CONFIG.ABOLISH_OPTIMATES_TARGET;

    const curia = syncSenateFromCuria(faction);
    this._gameState.pushLog('political', 'Prinzipat ausgerufen!', 'Senat entmachtet — Republikanische Krise!');
    this._eventBus.emit('politics:autocracyProclaimed', { factionId, curia });
    this._eventBus.emit('politics:curiaUpdated', { factionId, curia });

    return { ok: true, senateMode: 'autocracy', curia };
  }

  /**
   * Prüft im politischen Tick deterministisch, ob ein neues Dilemma ausgelöst werden darf.
   * @param {number} dayCount
   * @param {string} [factionId]
   */
  evaluatePoliticalTick(dayCount, factionId = this._factionId) {
    const faction = this._gameState.factions[factionId];
    if (!faction) return null;
    const politics = this._ensurePoliticsState(factionId);
    if (!politics) return null;

    if (politics.activeDilemma !== null) return null;

    const baseTickCount = this._timeSystem.getSnapshot().ticks.base;
    if (baseTickCount < politics.nextDilemmaAllowedAtBaseTick) return null;

    for (let i = 0; i < this._dilemmas.length; i++) {
      const dilemma = this._dilemmas[i];
      if (this._isResolved(politics.resolvedDilemmaIds, dilemma.id)) {
        continue;
      }
      if (this._matchesCondition(dilemma.condition, faction, dayCount)) {
        return this._activateDilemma(factionId, dilemma, baseTickCount);
      }
    }

    return null;
  }

  /**
   * Löst das nächste verfügbare Dilemma sofort aus (Dev-/Inspector-Test-Button).
   * @param {string} [factionId]
   */
  triggerTestDilemma(factionId = this._factionId) {
    const faction = this._gameState.factions[factionId];
    if (!faction) return null;
    const politics = this._ensurePoliticsState(factionId);
    if (!politics) return null;

    if (politics.activeDilemma !== null) {
      return this.getDilemmaDefinition(politics.activeDilemma.id);
    }

    let chosen = null;
    for (let i = 0; i < this._dilemmas.length; i++) {
      const d = this._dilemmas[i];
      if (!this._isResolved(politics.resolvedDilemmaIds, d.id)) {
        chosen = d;
        break;
      }
    }

    if (!chosen && this._dilemmas.length > 0) {
      chosen = this._dilemmas[this._testCycleIndex % this._dilemmas.length];
      this._testCycleIndex += 1;
    }

    if (!chosen) return null;
    const baseTickCount = this._timeSystem.getSnapshot().ticks.base;
    return this._activateDilemma(factionId, chosen, baseTickCount);
  }

  /**
   * @param {string} factionId
   * @param {any} dilemma
   * @param {number} baseTickCount
   */
  _activateDilemma(factionId, dilemma, baseTickCount) {
    const politics = this._ensurePoliticsState(factionId);
    if (!politics) return null;

    const shouldAutoPause = Boolean(
      this._gameState.config && this._gameState.config.autoPauseOnModal
    );

    if (shouldAutoPause) {
      this._activeModalToken = this._timeSystem.pauseStack.pushModalPause(
        `Dilemma: ${dilemma.title}`
      );
    } else {
      this._activeModalToken = null;
    }

    politics.activeDilemma = {
      id: dilemma.id,
      triggeredAtBaseTick: baseTickCount,
      pausedByAutoModal: shouldAutoPause,
    };

    this._gameState.pushLog('political', 'Politisches Dilemma', dilemma.title);
    this._eventBus.emit('politics:dilemmaTriggered', {
      factionId,
      dilemma,
      activeDilemma: politics.activeDilemma,
    });

    return dilemma;
  }

  /**
   * Löst das aktive Dilemma deterministisch über CommandDispatcher (RESOLVE_DILEMMA) auf.
   * Aktualisiert sowohl die klassischen Werte als auch die Curia-Iulia-Fraktionsblöcke.
   * @param {string} factionId
   * @param {string} dilemmaId
   * @param {string} choiceId
   */
  resolveDilemma(factionId, dilemmaId, choiceId) {
    const faction = this._gameState.factions[factionId];
    if (!faction) {
      return { ok: false, reason: 'invalid_faction' };
    }

    const politics = this._ensurePoliticsState(factionId);
    if (!politics || !politics.activeDilemma) {
      return { ok: false, reason: 'no_active_dilemma' };
    }

    if (politics.activeDilemma.id !== dilemmaId) {
      return { ok: false, reason: 'dilemma_mismatch' };
    }

    const dilemma = this.getDilemmaDefinition(dilemmaId);
    if (!dilemma) {
      return { ok: false, reason: 'unknown_dilemma' };
    }

    let choice = null;
    for (let i = 0; i < dilemma.choices.length; i++) {
      if (dilemma.choices[i].id === choiceId) {
        choice = dilemma.choices[i];
        break;
      }
    }
    if (!choice) {
      return { ok: false, reason: 'invalid_choice' };
    }

    const effects = choice.effects || {};
    const deltaGrain = Number.isFinite(effects.grain) ? effects.grain : 0;
    const deltaSenate = Number.isFinite(effects.senate) ? effects.senate : 0;
    const deltaPeople = Number.isFinite(effects.people) ? effects.people : 0;

    faction.grain = clamp(faction.grain + deltaGrain, RESOURCE_BOUNDS.grain.min, RESOURCE_BOUNDS.grain.max);
    faction.people = clamp(faction.people + deltaPeople, RESOURCE_BOUNDS.people.min, RESOURCE_BOUNDS.people.max);

    // Curia-Blöcke mitführen & Senat synchronisieren
    if (deltaSenate !== 0) {
      politics.factions.optimates = clamp(
        politics.factions.optimates + deltaSenate,
        RESOURCE_BOUNDS.faction.min,
        RESOURCE_BOUNDS.faction.max
      );
      politics.factions.militarists = clamp(
        politics.factions.militarists + Math.round(deltaSenate * 0.5),
        RESOURCE_BOUNDS.faction.min,
        RESOURCE_BOUNDS.faction.max
      );
    }
    if (deltaPeople !== 0) {
      politics.factions.populares = clamp(
        politics.factions.populares + deltaPeople,
        RESOURCE_BOUNDS.faction.min,
        RESOURCE_BOUNDS.faction.max
      );
    }

    // Abwärtskompatibel: falls keine manuelle Senats-Abweichung vorliegt, direkt aus den 30 Sitzen synchronisieren
    syncSenateFromCuria(faction);

    const wasAutoPaused = Boolean(politics.activeDilemma.pausedByAutoModal);
    const baseTickCount = this._timeSystem.getSnapshot().ticks.base;

    politics.activeDilemma = null;
    if (!this._isResolved(politics.resolvedDilemmaIds, dilemmaId)) {
      politics.resolvedDilemmaIds.push(dilemmaId);
    }
    politics.nextDilemmaAllowedAtBaseTick = baseTickCount + DILEMMA_COOLDOWN_TICKS;

    if (wasAutoPaused && this._activeModalToken !== null) {
      this._timeSystem.pauseStack.popModalPause(this._activeModalToken);
      this._activeModalToken = null;
    }

    this._gameState.pushLog('political', dilemma.title, choice.label);
    this._eventBus.emit('politics:dilemmaResolved', {
      factionId,
      dilemma,
      choice,
      effects: { grain: deltaGrain, senate: deltaSenate, people: deltaPeople },
      resultText: choice.resultText,
    });
    this._eventBus.emit('politics:curiaUpdated', { factionId });

    return {
      ok: true,
      dilemmaId,
      choiceId,
      effects: { grain: deltaGrain, senate: deltaSenate, people: deltaPeople },
      resultText: choice.resultText,
    };
  }

  /**
   * @param {string} dilemmaId
   */
  getDilemmaDefinition(dilemmaId) {
    for (let i = 0; i < this._dilemmas.length; i++) {
      if (this._dilemmas[i].id === dilemmaId) {
        return this._dilemmas[i];
      }
    }
    return getDilemmaById(dilemmaId);
  }

  /**
   * @param {string} [factionId]
   */
  getActiveDilemma(factionId = this._factionId) {
    const faction = this._gameState.factions[factionId];
    if (!faction || !faction.politics || !faction.politics.activeDilemma) {
      return null;
    }
    return this.getDilemmaDefinition(faction.politics.activeDilemma.id);
  }

  /**
   * @param {string[]} resolvedIds
   * @param {string} id
   */
  _isResolved(resolvedIds, id) {
    for (let i = 0; i < resolvedIds.length; i++) {
      if (resolvedIds[i] === id) return true;
    }
    return false;
  }

  /**
   * Deterministische Auswertung deklarativer JSON-Bedingungen.
   * @param {any} condition
   * @param {any} faction
   * @param {number} dayCount
   * @returns {boolean}
   */
  _matchesCondition(condition, faction, dayCount) {
    if (!condition || typeof condition !== 'object') return true;

    if (Array.isArray(condition.any)) {
      for (let i = 0; i < condition.any.length; i++) {
        if (this._matchesCondition(condition.any[i], faction, dayCount)) {
          return true;
        }
      }
      return false;
    }

    if (Array.isArray(condition.all)) {
      for (let i = 0; i < condition.all.length; i++) {
        if (!this._matchesCondition(condition.all[i], faction, dayCount)) {
          return false;
        }
      }
      return true;
    }

    const stats = faction.stats || {};

    if (typeof condition.grainLt === 'number' && !(faction.grain < condition.grainLt)) {
      return false;
    }
    if (
      typeof condition.caravansLostGte === 'number' &&
      !((stats.caravansLost || 0) >= condition.caravansLostGte)
    ) {
      return false;
    }
    if (typeof condition.dayCountGte === 'number' && !(dayCount >= condition.dayCountGte)) {
      return false;
    }
    if (
      typeof condition.barbariansDefeatedEq === 'number' &&
      !((stats.barbariansDefeated || 0) === condition.barbariansDefeatedEq)
    ) {
      return false;
    }
    if (typeof condition.totalVictoriesGte === 'number') {
      const victories = (stats.piratesDefeated || 0) + (stats.barbariansDefeated || 0);
      if (!(victories >= condition.totalVictoriesGte)) {
        return false;
      }
    }

    return true;
  }
}
