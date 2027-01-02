// @ts-check

import { DILEMMAS, getDilemmaById } from '../data/dilemmas.js';
import { CRISIS_EVENTS, CAUSAL_CRISIS_EVENTS, getCrisisEventById } from '../data/crisisEvents.js';
import { SeededPRNG } from '../core/prng.js';
import { LAND_CLASSES, SHIP_CLASSES } from '../units/unitTypes.js';
import { ensureResearchState, getResearchBonuses, isArmyUnlocked } from './researchModule.js';
import { addHeroPoliticalInfluence, getMaxHeroPoliticalInfluence } from './heroesModule.js';
import {
  DIPLOMACY_CONFIG,
  declareWar,
  getDiplomacyRelation,
  getWorldTension,
  hasActiveWar,
} from './diplomacyModule.js';

/** Deaktivierte alte Random-Dilemmata mit hartem -10/-12 Volk-Spam (abgelöst durch HOI4-Tages-Drift) */
export const DISABLED_RANDOM_DILEMMA_IDS = Object.freeze([
  'grain_crisis_pirates',
  'senate_demands_north',
  'triumph_or_bread',
]);

/** Anti-Spam-Cooldown zwischen zwei politischen Dilemmata (2240 Basis-Ticks = 224 Spieltage) */
export const DILEMMA_COOLDOWN_TICKS = 2240;

/** Anti-Spam-Cooldown zwischen zwei zufälligen Naturkatastrophen-Events (4200 Basis-Ticks = 420 Spieltage) */
export const CRISIS_COOLDOWN_TICKS = 4200;

/** Cooldown für kausale Unruhe-Krise (420 Basis-Ticks = 42 Spieltage) */
export const UNREST_CRISIS_COOLDOWN_TICKS = 420;

/** Langer Ruhe-Cooldown nach einem Getreidemangel-Event (1800 Basis-Ticks = 180 Spieltage) */
export const FAMINE_CRISIS_COOLDOWN_TICKS = 1800;

/** Deterministische Auslösewahrscheinlichkeit pro politischem Tick (1.75 %) */
export const CRISIS_TRIGGER_CHANCE_PER_WEEK = 0.0175;

export const VALID_POLITICAL_STANCES = Object.freeze(['optimates', 'populares', 'militarists']);

/**
 * Zentrale Konfiguration für die Curia Iulia (30 Basis-Senatoren bis max. 45 via Adlectio,
 * Klientel-Armeen, Militär-Budget, Ausrichtung, Rede, Abstimmung & Prinzipat).
 */
export const CURIA_CONFIG = Object.freeze({
  TOTAL_SEATS: 30,
  SEATS_PER_BLOCK: 10,
  MAJORITY_SEATS: 16,
  MAX_SEAT_BONUS: 15,

  // Militär-Unterhaltsbudget & Ausrichtung (Phase 2)
  DEFAULT_MILITARY_BUDGET_CAP: 24,
  BUDGET_EXCEEDED_SENATE_PENALTY: 7,
  /** Straf-Sold: Überschuss über `militaryBudgetCap` kostet zusätzlich `Überschuss × Mult` Gold/Tag (Senat aktiv). */
  BUDGET_EXCESS_PENALTY_MULT: 2,
  STANCE_COOLDOWN_TICKS: 140,
  OPTIMATES_TAX_BONUS_MULT: 1.15,
  POPULARES_POLITICAL_TICK_PEOPLE_GAIN: 2,
  MILITARISTS_UPKEEP_MULT: 0.85,
  STANCE_VOTE_FOCUS_BONUS: 8,

  // Volkszufriedenheit im HOI4-Stil & Schlacht-Impulse (Phase 2C)
  VICTORY_MOMENTUM_DAILY_DRIFT: 0.15,
  VICTORY_MOMENTUM_DURATION_TICKS: 70,
  HERO_VICTORY_IMPULSE_MULT: 1.35,
  UNREST_CRISIS_PEOPLE_THRESHOLD: 25,
  FAMINE_CRISIS_GRAIN_THRESHOLD: 10,
  FAMINE_CRISIS_MIN_DAYS: 3,

  // Rede (Oratio) & Budget-Abstimmung
  SPEECH_COST: 15,
  SPEECH_COOLDOWN_TICKS: 70,
  SPEECH_DURATION_TICKS: 140,
  SPEECH_BASE_BONUS: 12,
  SPEECH_MATCHED_BONUS: 18,
  SPEECH_FACTION_BOOST: 4,
  VOTE_COOLDOWN_TICKS: 210,
  VOTE_DEFAULT_INCREMENT: 36,
  VOTE_FAIL_SENATE_PENALTY: 4,
  VOTE_CHANCE_MIN: 5,
  VOTE_CHANCE_MAX: 95,

  // Senatserweiterung (Adlectio)
  ADLECTIO_BASE_COST: 110,
  ADLECTIO_COST_STEP: 45,
  ADLECTIO_SEATS_PER_ACTION: 3,
  ADLECTIO_MAX_TOTAL_SEATS: 45,
  ADLECTIO_MAX_EXTRA_SEATS: 15,
  ADLECTIO_OPTIMATES_DELTA: -12,
  ADLECTIO_COOLDOWN_TICKS: 140,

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
  PERSONAL_UNIT_DAILY_UPKEEP: 6,
  SENATE_BLOCKADE_ATTACK_MULT: 0.75,
  TREASURY_EMPTY_ATTACK_MULT: 0.75,

  // Etappe 3: Lebendiger Senat – zeitgebundene Mandate (Integer-Ziel-Ticks)
  MANDATE_DURATION_TICKS: 210,
  /** Catos Forderung braucht Zeit für einen ganzen Feldzug (180 Tage) */
  MANDATE_CARTHAGE_DURATION_TICKS: 1800,
  MANDATE_COOLDOWN_TICKS: 70,
  MANDATE_REWARD_SEAT_PCT: 10,
  MANDATE_REWARD_PEOPLE: 4,
  MANDATE_REWARD_GOLD: 50,
  MANDATE_PENALTY_SEAT_SHIFT_PCT: 20,
  MANDATE_PENALTY_OPTIMATES_GAIN_PCT: 10,
  MANDATE_PENALTY_PEOPLE: 4,
  MANDATE_PENALTY_SURCHARGE_TICKS: 140,
  MANDATE_SURCHARGE_PERCENT: 115,
  MANDATE_GRAIN_TARGET_FRACTION: 0.75,

  // Etappe 3: Machtmissbrauch -> Unmut/Korruption (0..100)
  CORRUPTION_ADLECTIO: 8,
  CORRUPTION_SUBVERT: 6,
  CORRUPTION_BIND_UNIT: 5,
  CORRUPTION_MERGE_PERSONAL: 6,
  CORRUPTION_DAILY_DECAY: 0.1,
  CORRUPTION_THRESHOLD: 40,
  CORRUPTION_DRIFT_PENALTY: -0.1,
  CORRUPTION_VOTE_PENALTY: -8,

  // Etappe 3: Veteranen-Forderung nach Friedensschluss
  VETERAN_DEMAND_GOLD: 40,
  VETERAN_DEMAND_GRAIN: 40,
  VETERAN_DEMAND_DRIFT_PENALTY: -0.08,
  VETERAN_DEMAND_RESOLVE_PEOPLE: 2,

  // Etappe 3: Kriegshelden als politische Akteure
  HERO_INFLUENCE_BASE: 2,
  HERO_INFLUENCE_MAX_GAIN: 6,
  HERO_VICTORY_BLOCK_BOOST: 1,
  HERO_JEALOUSY_THRESHOLD: 60,
  HERO_JEALOUSY_OPTIMATES_DRIFT: 5,
  HERO_JEALOUSY_OPTIMATES_FLOOR: 20,
  HERO_JEALOUSY_VOTE_PENALTY: -5,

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
 * @param {any} stance
 * @returns {stance is 'optimates' | 'populares' | 'militarists'}
 */
function isValidStance(stance) {
  return stance === 'optimates' || stance === 'populares' || stance === 'militarists';
}

/**
 * Liest den aktuellen Basis-Tick deterministisch aus dem GameState.
 * @param {any} state
 * @returns {number}
 */
function getCurrentBaseTick(state) {
  if (state && typeof state.getTimeSnapshot === 'function') {
    const snap = state.getTimeSnapshot();
    if (snap && snap.ticks && Number.isFinite(snap.ticks.base)) {
      return snap.ticks.base;
    }
  }
  return Number(state?.units?.baseTicksProcessed) || 0;
}

/**
 * Garantiert, dass das Politik-Objekt einer Fraktion alle Curia-Iulia- & Phase-2-Felder besitzt.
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
      militaryBudgetCap: CURIA_CONFIG.DEFAULT_MILITARY_BUDGET_CAP,
      stance: 'optimates',
      stanceCooldownUntilTick: 0,
      speechBonus: 0,
      speechTone: null,
      speechExpiresAtTick: 0,
      speechCooldownUntilTick: 0,
      voteCooldownUntilTick: 0,
      adlectioCount: 0,
      adlectioSeats: 0,
      adlectioCooldownUntilTick: 0,
      budgetExceeded: false,
      lastDailyMilitaryUpkeep: 0,
      lastDailyPenaltyUpkeep: 0,
      lastDailyBuildingGoldIncome: 0,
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
  if (!Number.isFinite(p.militaryBudgetCap) || p.militaryBudgetCap < 0) {
    p.militaryBudgetCap = CURIA_CONFIG.DEFAULT_MILITARY_BUDGET_CAP;
  }
  if (!isValidStance(p.stance)) p.stance = 'optimates';
  if (!Number.isFinite(p.stanceCooldownUntilTick)) p.stanceCooldownUntilTick = 0;
  if (!Number.isFinite(p.speechBonus)) p.speechBonus = 0;
  if (p.speechTone !== null && !isValidStance(p.speechTone)) p.speechTone = null;
  if (!Number.isFinite(p.speechExpiresAtTick)) p.speechExpiresAtTick = 0;
  if (!Number.isFinite(p.speechCooldownUntilTick)) p.speechCooldownUntilTick = 0;
  if (!Number.isFinite(p.voteCooldownUntilTick)) p.voteCooldownUntilTick = 0;
  if (!Number.isFinite(p.adlectioCount) || p.adlectioCount < 0) p.adlectioCount = 0;
  if (!Number.isFinite(p.adlectioSeats) || p.adlectioSeats < 0) p.adlectioSeats = 0;
  if (!Number.isFinite(p.adlectioCooldownUntilTick)) p.adlectioCooldownUntilTick = 0;
  if (typeof p.budgetExceeded !== 'boolean') p.budgetExceeded = false;
  if (!Number.isFinite(p.lastDailyMilitaryUpkeep)) p.lastDailyMilitaryUpkeep = 0;
  if (!Number.isFinite(p.lastDailyPenaltyUpkeep)) p.lastDailyPenaltyUpkeep = 0;
  if (!Number.isFinite(p.lastDailyBuildingGoldIncome)) p.lastDailyBuildingGoldIncome = 0;
  if (!Number.isFinite(p.victoryMomentumUntilTick)) p.victoryMomentumUntilTick = 0;
  if (p.activeCrisis === undefined) p.activeCrisis = null;
  if (!Number.isFinite(p.nextCrisisAllowedAtBaseTick)) p.nextCrisisAllowedAtBaseTick = 0;
  if (!Number.isFinite(p.nextUnrestCrisisAllowedAtBaseTick)) p.nextUnrestCrisisAllowedAtBaseTick = 0;
  if (!Number.isFinite(p.nextGrainCrisisAllowedAtBaseTick)) p.nextGrainCrisisAllowedAtBaseTick = 0;
  if (!Number.isFinite(p.nextDilectusEventAllowedAtBaseTick)) p.nextDilectusEventAllowedAtBaseTick = 0;
  if (!Array.isArray(p.casusBelliTargets)) p.casusBelliTargets = [];
  if (p.lastCrisisId === undefined) p.lastCrisisId = null;
  // Etappe 3: Lebendiger Senat (Alt-State-sichere Default-Fallbacks)
  if (p.activeMandate === undefined || (p.activeMandate !== null && typeof p.activeMandate !== 'object')) {
    p.activeMandate = null;
  }
  if (!Number.isFinite(p.mandateCooldownUntilTick)) p.mandateCooldownUntilTick = 0;
  if (!Number.isFinite(p.mandatesIssued) || p.mandatesIssued < 0) p.mandatesIssued = 0;
  if (!Number.isFinite(p.mandatesCompleted) || p.mandatesCompleted < 0) p.mandatesCompleted = 0;
  if (!Number.isFinite(p.mandatesFailed) || p.mandatesFailed < 0) p.mandatesFailed = 0;
  if (!Number.isFinite(p.mandateSurchargeUntilTick)) p.mandateSurchargeUntilTick = 0;
  if (!Number.isFinite(p.corruption)) p.corruption = 0;
  p.corruption = Math.min(100, Math.max(0, p.corruption));
  if (p.veteranDemand === undefined || (p.veteranDemand !== null && typeof p.veteranDemand !== 'object')) {
    p.veteranDemand = null;
  }
  if (typeof p.hadActiveWar !== 'boolean') p.hadActiveWar = false;
  return p;
}

/**
 * Rundet deterministisch auf 2 Nachkommastellen (HOI4-Stil Volkszufriedenheit).
 * @param {number} value
 * @returns {number}
 */
export function round2(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Reine Berechnungsfunktion für den täglichen Drift der Volkszufriedenheit (0–100 %, HOI4-Stil).
 * Liefert { totalDrift, breakdown } mit allen transparenten Tages-Faktoren.
 *
 * @param {any} state
 * @param {string} [factionId='rome']
 * @returns {{
 *   totalDrift: number,
 *   breakdown: {
 *     base: number,
 *     grain: number,
 *     stance: number,
 *     taxesAndOccupation: number,
 *     warWeariness: number,
 *     victoryMomentum: number
 *   }
 * }}
 */
export function computePeopleDailyDrift(state, factionId = 'rome') {
  const faction = state?.factions?.[factionId];
  const politics = ensureCuriaPolitics(faction);
  if (!faction || !politics) {
    return {
      totalDrift: 0,
      breakdown: {
        base: 0,
        grain: 0,
        stance: 0,
        taxesAndOccupation: 0,
        warWeariness: 0,
        victoryMomentum: 0,
      },
    };
  }

  // 1) Kleiner stabiler Verwaltungs-Grundwert
  const base = 0.05;

  // 2) Getreidevorrat (Max 200 -> >= 60% entspricht >= 120; < 25 knapp; 0 Hunger)
  const grainVal = Number.isFinite(faction.grain) ? faction.grain : 0;
  let grain = 0;
  if (grainVal <= 0) {
    grain = -0.45;
  } else if (grainVal < 25) {
    grain = -0.25;
  } else if (grainVal >= RESOURCE_BOUNDS.grain.max * 0.6) {
    grain = 0.15;
  }

  // 3) Politische Ausrichtung ('populares' stärkt Volkszufriedenheit kontinuierlich)
  const stance = politics.stance === 'populares' ? 0.15 : 0;

  // 4) Steuern & Besatzungs-Unruhe in besetzten Städten (bis -0.15)
  let occupationPenalty = 0;
  const cities = state?.map?.cities;
  if (cities && typeof cities === 'object') {
    const list = Array.isArray(cities) ? cities : Object.values(cities);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c || c.faction !== factionId || !c.occupied || c.razed) continue;
      if (typeof c.loyalty === 'number') {
        if (c.loyalty < 30) occupationPenalty -= 0.08;
        else if (c.loyalty < 50) occupationPenalty -= 0.04;
      }
    }
  }
  const taxesAndOccupation = round2(clamp(occupationPenalty, -0.15, 0));

  // 5) Kriegsmüdigkeit (laufende Gefechte & Verluste, bis -0.15; langer Punischer Krieg bis -0.3)
  let weariness = 0;
  const punic = state?.diplomacy?.relations?.['carthage:rome'];
  const longWar = factionId === 'rome' && punic?.status === 'war'
    && getCurrentBaseTick(state) - punic.warStartedAtBaseTick >= 2 * DIPLOMACY_CONFIG.TICKS_PER_YEAR;
  const units = Array.isArray(state?.units?.entities) ? state.units.entities : [];
  let inActiveCombat = false;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (u && u.alive && u.faction === factionId && u.combatState === 'fighting') {
      inActiveCombat = true;
      break;
    }
  }
  if (inActiveCombat) {
    weariness -= 0.05;
  }
  const stats = faction.stats || {};
  const lossesPenalty = Math.min(
    0.1,
    (stats.romanUnitsLost || 0) * 0.03 + (stats.caravansLost || 0) * 0.02
  );
  weariness -= lossesPenalty;
  const warWeariness = round2(clamp(weariness, -0.15, 0) - (longWar ? 0.15 : 0));

  // 6) Temporärer Sieges-Trend (victoryMomentum +0.15/Tag bis Integer-Ablauf-Tick)
  const currentTick = getCurrentBaseTick(state);
  const victoryMomentum =
    politics.victoryMomentumUntilTick > currentTick ? CURIA_CONFIG.VICTORY_MOMENTUM_DAILY_DRIFT : 0;

  // 7) Wirtschaftsforschung Stufe 4: leichter positiver Volks-Drift
  const research = getResearchBonuses(state, factionId).peopleDailyDriftBonus;

  // 8) Etappe 3: Unmut/Korruption (>= 40) & ungelöste Veteranen-Forderung dämpfen den Volks-Drift
  const corruption = politics.corruption >= CURIA_CONFIG.CORRUPTION_THRESHOLD ? CURIA_CONFIG.CORRUPTION_DRIFT_PENALTY : 0;
  const veterans = politics.veteranDemand ? CURIA_CONFIG.VETERAN_DEMAND_DRIFT_PENALTY : 0;

  const totalDrift = clamp(
    round2(base + grain + stance + taxesAndOccupation + warWeariness + victoryMomentum + research + corruption + veterans),
    -0.5,
    0.5
  );

  return {
    totalDrift,
    breakdown: {
      base,
      grain,
      stance,
      taxesAndOccupation,
      warWeariness,
      victoryMomentum,
      research,
      corruption,
      veterans,
    },
  };
}

/**
 * Wendet bei einem gewonnenen Gefecht (Einheit besiegt oder Garnison erobert/geräumt)
 * einen kontrollierten Sofort-Bonus auf `people` (+1.0 bis +4.0, optional +35% mit unit.heroId)
 * an und setzt/verlängert `victoryMomentumUntilTick` (+70 Basis-Ticks = 7 Tage).
 *
 * @param {any} state
 * @param {object} params
 * @param {number} params.enemyMaxHp
 * @param {any} [params.victorUnit=null]
 * @param {number | null} [params.currentTick=null]
 * @param {string} [params.factionId='rome']
 */
export function applyBattleVictoryPeopleImpulse(
  state,
  { enemyMaxHp, victorUnit = null, currentTick = null, factionId = 'rome' }
) {
  const faction = state?.factions?.[factionId];
  const politics = ensureCuriaPolitics(faction);
  if (!faction || !politics) {
    return { peopleGain: 0, heroBonusApplied: false, victoryMomentumUntilTick: 0 };
  }

  const hpScale = Number.isFinite(enemyMaxHp) && enemyMaxHp > 0 ? enemyMaxHp : 80;
  const baseBonus = clamp(round2(1.0 + (hpScale / 100) * 1.5), 1.0, 4.0);
  const heroBonusApplied = Boolean(victorUnit && victorUnit.heroId);
  const peopleGain = heroBonusApplied
    ? round2(baseBonus * CURIA_CONFIG.HERO_VICTORY_IMPULSE_MULT)
    : baseBonus;

  faction.people = clamp(
    round2((Number.isFinite(faction.people) ? faction.people : 0) + peopleGain),
    RESOURCE_BOUNDS.people.min,
    RESOURCE_BOUNDS.people.max
  );

  const tick = Number.isFinite(currentTick) ? /** @type {number} */ (currentTick) : getCurrentBaseTick(state);
  const targetTick = tick + CURIA_CONFIG.VICTORY_MOMENTUM_DURATION_TICKS;
  politics.victoryMomentumUntilTick = Math.max(politics.victoryMomentumUntilTick || 0, targetTick);

  // Etappe 3: Siege unter einem Kriegshelden mehren dessen politischen Ruhm (+ sanfter Schub für Populares & Militaristen)
  let heroInfluence = 0;
  if (heroBonusApplied) {
    const gain = clamp(
      round2(CURIA_CONFIG.HERO_INFLUENCE_BASE + (hpScale / 100) * 2),
      CURIA_CONFIG.HERO_INFLUENCE_BASE,
      CURIA_CONFIG.HERO_INFLUENCE_MAX_GAIN
    );
    heroInfluence = addHeroPoliticalInfluence(state, victorUnit.heroId, gain, factionId);
    const boost = CURIA_CONFIG.HERO_VICTORY_BLOCK_BOOST;
    politics.factions.populares = clamp(politics.factions.populares + boost, 0, 100);
    politics.factions.militarists = clamp(politics.factions.militarists + boost, 0, 100);
    syncSenateFromCuria(faction);
  }

  return {
    peopleGain,
    heroBonusApplied,
    heroInfluence,
    victoryMomentumUntilTick: politics.victoryMomentumUntilTick,
  };
}

// ---------------------------------------------------------------------------
// Etappe 3 – Lebendiger Senat: Mandate, Machtmissbrauch-Gegenreaktionen, Veteranen-Forderung
// ---------------------------------------------------------------------------

const ITALIC_RIVAL_FACTIONS = Object.freeze(['etruscans', 'samnites', 'magna_graecia']);

/**
 * Erhöht den Unmut-/Korruptionswert (0..100) nach Machtmissbrauch.
 * @param {any} state
 * @param {number} amount
 * @param {string} [factionId='rome']
 * @returns {number} neuer Wert
 */
export function addCorruption(state, amount, factionId = 'rome') {
  const politics = ensureCuriaPolitics(state?.factions?.[factionId]);
  if (!politics || !Number.isFinite(amount)) return 0;
  politics.corruption = clamp(round2(politics.corruption + amount), 0, 100);
  return politics.corruption;
}

/** @param {any} state @param {string} factionId */
function countRomanItalicConquests(state, factionId) {
  const cities = state?.map?.cities;
  if (!cities || typeof cities !== 'object') return 0;
  const list = Array.isArray(cities) ? cities : Object.values(cities);
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c || c.razed || c.faction !== factionId) continue;
    if (ITALIC_RIVAL_FACTIONS.includes(c.initialFaction)) n += 1;
  }
  return n;
}

/** @param {any} state @param {string} cityId */
function findCity(state, cityId) {
  const cities = state?.map?.cities;
  if (!cities) return null;
  return (Array.isArray(cities) ? cities : Object.values(cities)).find((c) => c.id === cityId) || null;
}

/** @param {any} state @param {string} factionId */
function countFactionShips(state, factionId) {
  const units = Array.isArray(state?.units?.entities) ? state.units.entities : [];
  let n = 0;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (u && u.alive && u.faction === factionId && u.domain === 'sea') n += 1;
  }
  return n;
}

/**
 * Vergibt deterministisch ein Senats-Mandat (separater Mulberry32-Strom aus Tick & Zähler,
 * damit der Haupt-PRNG-Zustand bestehender Systeme unberührt bleibt).
 * Liefert `null`, falls bereits ein Mandat aktiv ist, der Cooldown läuft oder der Senat entmachtet ist.
 *
 * @param {any} state
 * @param {{ currentTick?: number | null, factionId?: string, eventBus?: any }} [options]
 */
export function issueSenateMandate(state, options = {}) {
  const factionId = options.factionId || 'rome';
  const faction = state?.factions?.[factionId];
  const politics = ensureCuriaPolitics(faction);
  if (!faction || !politics) return null;
  if (politics.senateMode === 'autocracy' || politics.activeMandate) return null;
  const tick = Number.isFinite(options.currentTick) ? /** @type {number} */ (options.currentTick) : getCurrentBaseTick(state);
  if (tick < politics.mandateCooldownUntilTick) return null;

  /** @type {Array<{ id: string, title: string, type: string, targetId?: string, targetValue?: number }>} */
  const candidates = [];
  if (state?.campaign?.italyUnified === false) {
    candidates.push({
      id: 'conquer_italic_city',
      title: 'Erobere eine unabhängige italische Stadt',
      type: 'conquer_italic_city',
      targetValue: countRomanItalicConquests(state, factionId) + 1,
    });
  }
  const grainTarget = Math.round(RESOURCE_BOUNDS.grain.max * CURIA_CONFIG.MANDATE_GRAIN_TARGET_FRACTION);
  if ((Number.isFinite(faction.grain) ? faction.grain : 0) < grainTarget) {
    candidates.push({
      id: 'secure_grain',
      title: `Sichere einen Getreidevorrat von mindestens ${grainTarget}`,
      type: 'secure_grain',
      targetValue: grainTarget,
    });
  }
  if (state?.campaign?.sicilyCaravanUnlocked === true) {
    candidates.push({
      id: 'build_fleet_vs_carthage',
      title: 'Baue die Flotte gegen Karthago aus (+2 Schiffe)',
      type: 'build_fleet_vs_carthage',
      targetId: 'carthage',
      targetValue: countFactionShips(state, factionId) + 2,
    });
  }
  candidates.push({
    id: 'keep_budget',
    title: 'Halte das Militärbudget des Senats ein',
    type: 'keep_budget',
  });

  const rng = new SeededPRNG(((tick * 31 + politics.mandatesIssued * 7919 + 0x2f6b) >>> 0) || 1);
  // Cato: nach dem ersten Sieg über Karthago, im Wechsel mit anderen Mandaten, bis die Stadt fällt
  const cato =
    (faction.stats?.carthageUnitsDefeated || 0) > 0 &&
    politics.lastMandateType !== 'destroy_carthage' &&
    findCity(state, 'carthage')?.razed === false;
  const def = cato
    ? {
        id: 'destroy_carthage',
        title: 'Ceterum censeo: Karthago muss zerstört werden',
        type: 'destroy_carthage',
        targetId: 'carthage',
        targetValue: 1,
      }
    : candidates[rng.nextInt(0, candidates.length - 1)];
  const rewardKinds = /** @type {const} */ (['seats', 'people', 'gold']);
  const penaltyKinds = /** @type {const} */ (['seats', 'people', 'surcharge']);
  const rewardKind = rewardKinds[rng.nextInt(0, 2)];
  const penaltyKind = penaltyKinds[rng.nextInt(0, 2)];

  const mandate = {
    ...def,
    reward: {
      kind: rewardKind,
      amount:
        rewardKind === 'seats'
          ? CURIA_CONFIG.MANDATE_REWARD_SEAT_PCT
          : rewardKind === 'people'
            ? CURIA_CONFIG.MANDATE_REWARD_PEOPLE
            : CURIA_CONFIG.MANDATE_REWARD_GOLD,
    },
    penalty: {
      kind: penaltyKind,
      amount:
        penaltyKind === 'seats'
          ? CURIA_CONFIG.MANDATE_PENALTY_SEAT_SHIFT_PCT
          : penaltyKind === 'people'
            ? CURIA_CONFIG.MANDATE_PENALTY_PEOPLE
            : CURIA_CONFIG.MANDATE_PENALTY_SURCHARGE_TICKS,
    },
    issuedAtBaseTick: tick,
    expiresAtBaseTick:
      tick + (cato ? CURIA_CONFIG.MANDATE_CARTHAGE_DURATION_TICKS : CURIA_CONFIG.MANDATE_DURATION_TICKS),
    violations: 0,
  };
  politics.activeMandate = mandate;
  politics.lastMandateType = mandate.type;
  politics.mandatesIssued += 1;

  if (typeof state.pushLog === 'function') {
    state.pushLog('political', 'Senats-Mandat erteilt', mandate.title);
  }
  options.eventBus?.emit?.('politics:mandateIssued', { factionId, mandate });
  options.eventBus?.emit?.('politics:curiaUpdated', { factionId });
  return mandate;
}

/**
 * @param {any} state
 * @param {any} mandate
 * @param {string} factionId
 */
function isMandateFulfilled(state, mandate, factionId) {
  const faction = state.factions[factionId];
  switch (mandate.type) {
    case 'conquer_italic_city':
      return countRomanItalicConquests(state, factionId) >= (mandate.targetValue || 1);
    case 'secure_grain':
      return (Number.isFinite(faction.grain) ? faction.grain : 0) >= (mandate.targetValue || 0);
    case 'destroy_carthage':
      return findCity(state, 'carthage')?.razed === true;
    case 'build_fleet_vs_carthage':
      return countFactionShips(state, factionId) >= (mandate.targetValue || 1);
    default:
      return false; // keep_budget wird erst bei Fristablauf (ohne Verstöße) belohnt
  }
}

/**
 * Lesender Fortschritt des aktiven Mandats für die UI (verändert keinen State).
 * Beim Budget-Mandat zählt die verstrichene Frist, da erst am Ende abgerechnet wird.
 * @param {any} state
 * @param {number} currentTick
 * @param {string} [factionId='rome']
 * @returns {{ current: number, target: number, pct: number } | null}
 */
export function getMandateProgress(state, currentTick, factionId = 'rome') {
  const faction = state?.factions?.[factionId];
  const mandate = faction?.politics?.activeMandate;
  if (!mandate) return null;
  let current = 0;
  let target = mandate.targetValue || 1;
  let base = 0;
  if (mandate.type === 'conquer_italic_city') {
    current = countRomanItalicConquests(state, factionId);
    base = target - 1;
  } else if (mandate.type === 'secure_grain') {
    current = Math.floor(Number.isFinite(faction.grain) ? faction.grain : 0);
  } else if (mandate.type === 'destroy_carthage') {
    current = findCity(state, 'carthage')?.razed ? 1 : 0;
  } else if (mandate.type === 'build_fleet_vs_carthage') {
    current = countFactionShips(state, factionId);
    base = target - 2;
  } else {
    target = mandate.expiresAtBaseTick - mandate.issuedAtBaseTick;
    current = clamp(currentTick - mandate.issuedAtBaseTick, 0, target);
  }
  const pct = clamp(Math.round(((current - base) / Math.max(1, target - base)) * 100), 0, 100);
  return { current, target, pct };
}

/**
 * Tages-Auswertung des Senats-Mandats: Erfüllung -> Belohnung, Fristablauf -> Konsequenz.
 * @param {any} state
 * @param {{ currentTick?: number | null, factionId?: string, eventBus?: any }} [options]
 * @returns {'completed' | 'failed' | null}
 */
export function evaluateSenateMandateDaily(state, options = {}) {
  const factionId = options.factionId || 'rome';
  const faction = state?.factions?.[factionId];
  const politics = ensureCuriaPolitics(faction);
  if (!faction || !politics || !politics.activeMandate) return null;
  const tick = Number.isFinite(options.currentTick) ? /** @type {number} */ (options.currentTick) : getCurrentBaseTick(state);
  const mandate = politics.activeMandate;

  if (mandate.type === 'keep_budget' && politics.senateMode !== 'autocracy') {
    if (computeMilitaryUpkeep(state, factionId) > politics.militaryBudgetCap) {
      mandate.violations = (mandate.violations || 0) + 1;
    }
  }

  const expired = tick >= mandate.expiresAtBaseTick;
  let success = false;
  if (mandate.type === 'keep_budget') {
    success = expired && (mandate.violations || 0) === 0;
  } else {
    success = isMandateFulfilled(state, mandate, factionId);
  }
  if (!success && !expired) return null;

  politics.activeMandate = null;
  politics.mandateCooldownUntilTick = tick + CURIA_CONFIG.MANDATE_COOLDOWN_TICKS;

  if (success) {
    politics.mandatesCompleted += 1;
    const r = mandate.reward;
    let text = '';
    if (r.kind === 'seats') {
      const key = politics.stance;
      politics.factions[key] = clamp(politics.factions[key] + r.amount, 0, 100);
      text = `+${Math.round(r.amount / 10)} Senatssitz (${key})`;
    } else if (r.kind === 'people') {
      faction.people = clamp(round2((Number.isFinite(faction.people) ? faction.people : 0) + r.amount), 0, 100);
      text = `+${r.amount} Ruf beim Volk`;
    } else {
      politics.treasury += r.amount;
      text = `+${r.amount} Gold aus der Staatskasse`;
    }
    syncSenateFromCuria(faction);
    if (typeof state.pushLog === 'function') {
      state.pushLog('political', 'Senats-Mandat erfüllt', `${mandate.title} – ${text}`);
    }
    options.eventBus?.emit?.('politics:mandateCompleted', { factionId, mandate, rewardText: text });
    options.eventBus?.emit?.('politics:curiaUpdated', { factionId });
    return 'completed';
  }

  politics.mandatesFailed += 1;
  const pen = mandate.penalty;
  let text = '';
  if (pen.kind === 'seats') {
    const loser = politics.stance === 'optimates' ? 'populares' : politics.stance;
    politics.factions[loser] = clamp(politics.factions[loser] - pen.amount, 0, 100);
    politics.factions.optimates = clamp(
      politics.factions.optimates + CURIA_CONFIG.MANDATE_PENALTY_OPTIMATES_GAIN_PCT,
      0,
      100
    );
    text = `${Math.round(pen.amount / 10)} Sitze (${loser}) an die Optimaten verloren`;
  } else if (pen.kind === 'people') {
    faction.people = clamp(round2((Number.isFinite(faction.people) ? faction.people : 0) - pen.amount), 0, 100);
    text = `-${pen.amount} Ruf beim Volk`;
  } else {
    politics.mandateSurchargeUntilTick = tick + pen.amount;
    text = `+${CURIA_CONFIG.MANDATE_SURCHARGE_PERCENT - 100} % Sold für ${Math.round(pen.amount / 10)} Tage`;
  }
  syncSenateFromCuria(faction);
  if (typeof state.pushLog === 'function') {
    state.pushLog('political', 'Senats-Mandat gescheitert', `${mandate.title} – ${text}`);
  }
  options.eventBus?.emit?.('politics:mandateFailed', { factionId, mandate, penaltyText: text });
  options.eventBus?.emit?.('politics:curiaUpdated', { factionId });
  return 'failed';
}

/**
 * Tages-Hook des lebendigen Senats: Mandate, Unmut-Abbau und Veteranen-Forderung nach Friedensschluss.
 * @param {any} state
 * @param {{ currentTick?: number | null, factionId?: string, eventBus?: any }} [options]
 */
export function processLivingSenateDaily(state, options = {}) {
  const factionId = options.factionId || 'rome';
  const faction = state?.factions?.[factionId];
  const politics = ensureCuriaPolitics(faction);
  if (!faction || !politics) return;
  const tick = Number.isFinite(options.currentTick) ? /** @type {number} */ (options.currentTick) : getCurrentBaseTick(state);

  if (politics.corruption > 0) {
    politics.corruption = Math.max(0, round2(politics.corruption - CURIA_CONFIG.CORRUPTION_DAILY_DECAY));
  }

  evaluateSenateMandateDaily(state, { ...options, currentTick: tick });

  // Friedensschluss: aktive Kriege fallen auf 0 -> einmalige Veteranen-Forderung
  const warNow = hasActiveWar(state, factionId);
  if (politics.hadActiveWar && !warNow && !politics.veteranDemand && politics.senateMode !== 'autocracy') {
    politics.veteranDemand = {
      issuedAtBaseTick: tick,
      goldCost: CURIA_CONFIG.VETERAN_DEMAND_GOLD,
      grainCost: CURIA_CONFIG.VETERAN_DEMAND_GRAIN,
    };
    if (typeof state.pushLog === 'function') {
      state.pushLog(
        'political',
        'Veteranen fordern Land & Sold',
        `Ausgleich: ${CURIA_CONFIG.VETERAN_DEMAND_GOLD} Gold oder ${CURIA_CONFIG.VETERAN_DEMAND_GRAIN} Getreide – sonst wächst der Unmut`
      );
    }
    options.eventBus?.emit?.('politics:veteranDemandIssued', { factionId, demand: politics.veteranDemand });
  }
  politics.hadActiveWar = warNow;
}

/**
 * Löst die Veteranen-Forderung durch Gold- oder Getreide-Ausgleich.
 * @param {any} state
 * @param {'gold' | 'grain'} choice
 * @param {{ factionId?: string, eventBus?: any }} [options]
 */
export function resolveVeteranDemand(state, choice, options = {}) {
  const factionId = options.factionId || 'rome';
  const faction = state?.factions?.[factionId];
  const politics = ensureCuriaPolitics(faction);
  if (!faction || !politics) return { ok: false, reason: 'invalid_faction' };
  const demand = politics.veteranDemand;
  if (!demand) return { ok: false, reason: 'no_demand' };
  if (choice !== 'gold' && choice !== 'grain') return { ok: false, reason: 'invalid_choice' };

  if (choice === 'gold') {
    if (politics.treasury < demand.goldCost) return { ok: false, reason: 'insufficient_treasury' };
    politics.treasury -= demand.goldCost;
  } else {
    if (!(faction.grain >= demand.grainCost)) return { ok: false, reason: 'insufficient_grain' };
    faction.grain = Math.max(0, faction.grain - demand.grainCost);
  }
  politics.veteranDemand = null;
  faction.people = clamp(round2((Number.isFinite(faction.people) ? faction.people : 0) + CURIA_CONFIG.VETERAN_DEMAND_RESOLVE_PEOPLE), 0, 100);
  if (typeof state.pushLog === 'function') {
    state.pushLog('political', 'Veteranen befriedet', choice === 'gold' ? `-${demand.goldCost} Gold` : `-${demand.grainCost} Getreide`);
  }
  options.eventBus?.emit?.('politics:veteranDemandResolved', { factionId, choice });
  options.eventBus?.emit?.('politics:curiaUpdated', { factionId });
  return { ok: true, choice, treasury: politics.treasury, grain: faction.grain };
}

/**
 * Liefert den täglichen Basis-Unterhalt einer Einheit (mit Fallback für Legion & 3 Schiffsklassen).
 * @param {any} unit
 * @returns {number}
 */
export function getUnitBaseUpkeep(unit) {
  if (!unit || !unit.alive) return 0;
  if (typeof unit.upkeepPerDay === 'number' && Number.isFinite(unit.upkeepPerDay) && unit.upkeepPerDay > 0) {
    // Alt-State-Kompatibilität: gespeicherte Alt-Werte werden auf die aktuelle Klassentabelle angehoben
    let classUpkeep = 0;
    if (unit.startUnit === true) {
      return unit.upkeepPerDay;
    }
    if (unit.domain === 'sea' && unit.shipClass && SHIP_CLASSES[unit.shipClass]) {
      classUpkeep = SHIP_CLASSES[unit.shipClass].upkeepPerDay || 0;
    } else if (unit.domain === 'land' && unit.landClass && LAND_CLASSES[unit.landClass]) {
      classUpkeep = unit.landClass === 'legio' ? LAND_CLASSES.legio.upkeepPerDay : 0;
    }
    return unit.upkeepPerDay >= classUpkeep ? unit.upkeepPerDay : classUpkeep;
  }
  if (unit.type === 'legion') {
    if (unit.landClass && LAND_CLASSES[/** @type {import('../units/unitTypes.js').LandClassKey} */ (unit.landClass)]) {
      return LAND_CLASSES[/** @type {import('../units/unitTypes.js').LandClassKey} */ (unit.landClass)].upkeepPerDay;
    }
    return LAND_CLASSES.legio.upkeepPerDay;
  }
  if (unit.type === 'fleet') {
    if (unit.shipClass === 'liburna') return SHIP_CLASSES.liburna.upkeepPerDay;
    if (unit.shipClass === 'quinquereme') return SHIP_CLASSES.quinquereme.upkeepPerDay;
    return SHIP_CLASSES.trireme.upkeepPerDay;
  }
  return 0;
}

/**
 * Liefert den täglichen Getreide-Unterhalt einer Einheit (aus unit.upkeepGrainPerDay oder LAND_CLASSES).
 * @param {any} unit
 * @returns {number}
 */
export function getUnitGrainUpkeep(unit) {
  if (!unit || !unit.alive) return 0;
  if (
    typeof unit.upkeepGrainPerDay === 'number' &&
    Number.isFinite(unit.upkeepGrainPerDay) &&
    unit.upkeepGrainPerDay > 0
  ) {
    return unit.upkeepGrainPerDay;
  }
  if (
    unit.domain === 'land' &&
    unit.landClass &&
    LAND_CLASSES[/** @type {import('../units/unitTypes.js').LandClassKey} */ (unit.landClass)]
  ) {
    return LAND_CLASSES[/** @type {import('../units/unitTypes.js').LandClassKey} */ (unit.landClass)]
      .upkeepGrainPerDay;
  }
  return 0;
}

/**
 * Summiert den täglichen Getreide-Unterhalt aller aktiven Einheiten einer Fraktion.
 *
 * @param {any} state
 * @param {string} [factionId='rome']
 * @param {Array<any> | null} [unitsOverride=null]
 * @returns {number}
 */
export function computeMilitaryGrainUpkeep(state, factionId = 'rome', unitsOverride = null) {
  const units = Array.isArray(unitsOverride)
    ? unitsOverride
    : Array.isArray(state?.units?.entities)
      ? state.units.entities
      : [];

  let totalGrain = 0;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!u || !u.alive || u.faction !== factionId) continue;
    totalGrain += getUnitGrainUpkeep(u);
  }

  const grainMult = getResearchBonuses(state, factionId).grainUpkeepMult;
  return grainMult === 1 ? totalGrain : round2(totalGrain * grainMult);
}

/**
 * Summiert den täglichen Militär-Unterhalt aller aktiven Einheiten einer Fraktion
 * und wendet bei aktiver Militaristen-Ausrichtung den -15%-Rabatt (kaufmännisch gerundet, mind. 1) an.
 *
 * @param {any} state
 * @param {string} [factionId='rome']
 * @param {Array<any> | null} [unitsOverride=null]
 * @returns {number}
 */
export function computeMilitaryUpkeep(state, factionId = 'rome', unitsOverride = null) {
  const units = Array.isArray(unitsOverride)
    ? unitsOverride
    : Array.isArray(state?.units?.entities)
      ? state.units.entities
      : [];

  let rawUpkeep = 0;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!u || !u.alive || u.faction !== factionId) continue;
    rawUpkeep += getUnitBaseUpkeep(u);
  }

  if (rawUpkeep <= 0) return 0;

  const faction = state?.factions?.[factionId];
  // Etappe 3: temporärer Sold-Aufschlag nach gescheitertem Senats-Mandat
  const surchargeUntil = faction?.politics?.mandateSurchargeUntilTick;
  if (Number.isFinite(surchargeUntil) && surchargeUntil > 0 && surchargeUntil > getCurrentBaseTick(state)) {
    rawUpkeep = Math.ceil((rawUpkeep * CURIA_CONFIG.MANDATE_SURCHARGE_PERCENT) / 100);
  }
  const stance = faction?.politics?.stance || 'optimates';
  if (stance === 'militarists') {
    return Math.max(1, Math.round(rawUpkeep * CURIA_CONFIG.MILITARISTS_UPKEEP_MULT));
  }

  return rawUpkeep;
}

/**
 * Deterministische Sitze-Berechnung der Curia Iulia (30 Basis-Sitze: 10 je Block
 * Optimaten, Populares, Militaristen inkl. seatBonus 0..15 + optionale Adlectio-Sitze 0..15 -> max. 45).
 *
 * @param {any} politics
 */
export function computeCuriaSeats(politics) {
  const f = (politics && politics.factions) || { optimates: 65, populares: 65, militarists: 70 };
  const seatBonus = clamp(Math.floor(Number(politics && politics.seatBonus) || 0), 0, CURIA_CONFIG.MAX_SEAT_BONUS);
  const adlectioSeats = clamp(
    Math.floor(Number(politics && politics.adlectioSeats) || 0),
    0,
    CURIA_CONFIG.ADLECTIO_MAX_EXTRA_SEATS
  );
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
  /** @type {Array<{ index: number, block: 'optimates' | 'populares' | 'militarists' | 'adlectio', status: 'loyal' | 'undecided' | 'opposition' }>} */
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

  // Adlectio-Sitze: direkt loyale neue Senatssitze (max. +15 -> insgesamt max. 45)
  for (let k = 0; k < adlectioSeats; k++) {
    loyalSeats += 1;
    seats.push({ index: seatIndex++, block: 'adlectio', status: 'loyal' });
  }

  const totalSeats = CURIA_CONFIG.TOTAL_SEATS + adlectioSeats;
  const majoritySeats = Math.floor(totalSeats / 2) + 1;
  const syncedSenatePercent = Math.round((loyalSeats / totalSeats) * 100);
  const hasMajority = senateMode !== 'republic' || loyalSeats >= majoritySeats;
  const isBlockaded = senateMode === 'republic' && loyalSeats < majoritySeats;

  return {
    totalSeats,
    majoritySeats,
    adlectioSeats,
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
 * Reine, deterministische Auswertung der Erfolgschance einer Militärbudget-Abstimmung (5..95 %).
 *
 * @param {any} state
 * @param {string} [factionId='rome']
 * @returns {{
 *   chance: number,
 *   breakdown: {
 *     senateBase: number,
 *     worldTension: number,
 *     stanceBonus: number,
 *     speechBonus: number,
 *     domesticPenalty: number
 *   }
 * }}
 */
export function computeBudgetVoteChance(state, factionId = 'rome') {
  const faction = state?.factions?.[factionId];
  const politics = ensureCuriaPolitics(faction);
  if (!faction || !politics) {
    return {
      chance: CURIA_CONFIG.VOTE_CHANCE_MIN,
      breakdown: {
        senateBase: 0,
        worldTension: 0,
        stanceBonus: 0,
        speechBonus: 0,
        domesticPenalty: 0,
        optimatesResistance: 0,
      },
    };
  }

  // 1) Senats-Basis aus Anteil loyaler Senatoren (0..60 %)
  const curia = computeCuriaSeats(politics);
  const loyalRatio = curia.totalSeats > 0 ? curia.loyalSeats / curia.totalSeats : 0.5;
  const senateBase = Math.round(loyalRatio * 60);

  // 2) Weltspannung (Bedrohungslage durch Karthago, Piraten, Barbaren & feindliche Lager -> 0..25 %)
  let tension = 0;
  const units = Array.isArray(state?.units?.entities) ? state.units.entities : [];
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!u || !u.alive || u.faction === factionId) continue;
    if (u.type === 'carthageArmy') tension += 6;
    else if (u.type === 'carthageFleet') tension += 5;
    else if (u.type === 'barbarian') tension += 5;
    else if (u.type === 'pirate') tension += 4;
    else tension += 3;
  }
  const cities = state?.map?.cities;
  if (cities && typeof cities === 'object') {
    const list = Array.isArray(cities) ? cities : Object.values(cities);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c || c.faction === factionId || c.razed) continue;
      tension += 2;
    }
  }
  const worldTension = clamp(tension, 0, 25);

  // 3) Rede-Bonus (nur aktiv wenn nicht abgelaufen)
  const currentTick = getCurrentBaseTick(state);
  const speechActive = politics.speechBonus > 0 && currentTick < politics.speechExpiresAtTick;
  const speechBonus = speechActive ? politics.speechBonus : 0;

  // 4) Ausrichtungs-Bonus (Stance / Passung zur Rede)
  let stanceBonus = 0;
  if (speechActive) {
    stanceBonus = politics.speechTone === politics.stance ? CURIA_CONFIG.STANCE_VOTE_FOCUS_BONUS : 0;
  } else if (
    politics.stance === 'militarists' ||
    (politics.factions && (politics.factions[politics.stance] || 0) >= 65)
  ) {
    stanceBonus = CURIA_CONFIG.STANCE_VOTE_FOCUS_BONUS;
  } else {
    stanceBonus = 4;
  }

  // 5) Innenpolitischer Malus (knappes Gold < 50, wenig Getreide < 40, Budgetüberschreitung -> bis -20 %)
  let penalty = 0;
  if (politics.treasury < 50) penalty -= 8;
  if (faction.grain < 40) penalty -= 7;
  if (computeMilitaryUpkeep(state, factionId) > politics.militaryBudgetCap) penalty -= 8;
  const domesticPenalty = clamp(penalty, -20, 0);

  // Etappe 3: Optimaten-Blockade durch Korruption/Unmut und Heldenneid
  let optimatesResistance = 0;
  if (politics.corruption >= CURIA_CONFIG.CORRUPTION_THRESHOLD) {
    optimatesResistance += CURIA_CONFIG.CORRUPTION_VOTE_PENALTY;
  }
  if (getMaxHeroPoliticalInfluence(state, factionId) >= CURIA_CONFIG.HERO_JEALOUSY_THRESHOLD) {
    optimatesResistance += CURIA_CONFIG.HERO_JEALOUSY_VOTE_PENALTY;
  }

  const rawChance = senateBase + worldTension + stanceBonus + speechBonus + domesticPenalty + optimatesResistance;
  const chance = clamp(Math.round(rawChance), CURIA_CONFIG.VOTE_CHANCE_MIN, CURIA_CONFIG.VOTE_CHANCE_MAX);

  return {
    chance,
    breakdown: {
      senateBase,
      worldTension,
      stanceBonus,
      speechBonus,
      domesticPenalty,
      optimatesResistance,
    },
  };
}

/**
 * Synchronisiert state.factions['rome'].senate automatisch aus der Curia-Sitze-Berechnung.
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
 * Berechnet deterministisch die Zustimmungs-Wahrscheinlichkeit für *Dilectus* (Bürgeraufgebot)
 * aus Senatsmehrheit, aktiver Kriegslage, `worldTension` und aktivem Rede-Bonus.
 * Voraussetzung für Ausführbarkeit: mindestens 1 aktiver Krieg gegen Rom ODER `worldTension >= 35`.
 *
 * @param {any} state
 * @param {string} [factionId='rome']
 */
export function computeDilectusChance(state, factionId = 'rome') {
  const faction = state?.factions?.[factionId];
  const politics = ensureCuriaPolitics(faction);
  const activeWar = hasActiveWar(state, factionId);
  const worldTension = getWorldTension(state);
  const requiredTension = DIPLOMACY_CONFIG.DILECTUS_MIN_WORLD_TENSION;
  const eligible = activeWar || worldTension >= requiredTension;

  if (!faction || !politics) {
    return {
      chance: 0,
      eligible: false,
      activeWar,
      worldTension,
      requiredTension,
      breakdown: {
        senateBase: 0,
        majorityBonus: 0,
        warBonus: 0,
        tensionBonus: 0,
        speechBonus: 0,
      },
    };
  }

  const curia = computeCuriaSeats(politics);
  const currentTick = getCurrentBaseTick(state);
  const speechActive = politics.speechBonus > 0 && currentTick < politics.speechExpiresAtTick;
  const speechBonus = speechActive ? politics.speechBonus : 0;

  const senateBase =
    politics.senateMode !== 'republic'
      ? 100
      : Math.round((curia.loyalSeats / Math.max(1, curia.totalSeats)) * 70);
  const majorityBonus = curia.hasMajority || politics.senateMode !== 'republic' ? 15 : 0;
  const warBonus = activeWar ? 36 : 0;
  const tensionBonus = Math.min(20, Math.round(worldTension * 0.4));

  const rawChance = senateBase + majorityBonus + warBonus + tensionBonus + speechBonus;
  const chance = eligible ? clamp(Math.round(rawChance), 5, 100) : 0;

  return {
    chance,
    eligible,
    activeWar,
    worldTension,
    requiredTension,
    breakdown: {
      senateBase,
      majorityBonus,
      warBonus,
      tensionBonus,
      speechBonus,
    },
  };
}

/**
 * Was Option A des Dilectus-Ereignisses gerade verlangt (auch für die Anzeige im Fenster):
 * Senatsmehrheit oder laufende Rede, sonst eine Eil-Rede gegen Gold.
 *
 * @param {any} state
 * @param {string} [factionId='rome']
 */
export function getDilectusRequirement(state, factionId = 'rome') {
  const politics = ensureCuriaPolitics(state?.factions?.[factionId]);
  const curia = politics ? computeCuriaSeats(politics) : null;
  const hasMajority = Boolean(
    politics && (politics.senateMode !== 'republic' || curia.loyalSeats >= CURIA_CONFIG.MAJORITY_SEATS)
  );
  const hasActiveSpeech = Boolean(
    politics && politics.speechBonus > 0 && getCurrentBaseTick(state) < politics.speechExpiresAtTick
  );
  const needsSpeech = !hasMajority && !hasActiveSpeech;
  const gold = politics ? Math.floor(politics.treasury) : 0;
  return {
    hasMajority,
    hasActiveSpeech,
    needsSpeech,
    canPayForSpeech: Boolean(politics && politics.treasury >= CURIA_CONFIG.SPEECH_COST),
    speechCost: CURIA_CONFIG.SPEECH_COST,
    gold,
    loyalSeats: curia ? curia.loyalSeats : 0,
    requiredSeats: CURIA_CONFIG.MAJORITY_SEATS,
  };
}

/**
 * Führt den Senatsbeschluss *Dilectus* (erste Heeresaushebung) deterministisch aus:
 * - Voraussetzung: `armyUnlocked === false`, mindestens 1 aktiver Krieg ODER `worldTension >= 35`,
 *   sowie Senatsrückhalt (`loyalSeats >= 16` oder `senateMode !== 'republic'`).
 * - Nutzt `computeDilectusChance(state)` deterministisch (via Mulberry32-PRNG bei < 100 %).
 * - Effekt: Setzt `armyUnlocked = true`, schaltet Heer-Forschung Stufe 1 (*Bürgeraufgebot*) frei und
 *   spawnt optional eine erste Miliz-`centuria` am POI `rome`.
 *
 * @param {any} gameState
 * @param {object} [options]
 * @param {string} [options.factionId='rome']
 * @param {any} [options.unitsModule=null]
 * @param {any} [options.mapGrid=null]
 * @param {any} [options.eventBus=null]
 * @param {any} [options.prng=null]
 * @param {boolean} [options.spawnMilitia=true]
 * @param {boolean} [options.bypassMajorityCheck=false]
 * @param {boolean} [options.bypassWarTensionCheck=false]
 */
export function proclaimDilectus(
  gameState,
  {
    factionId = 'rome',
    unitsModule = null,
    mapGrid = null,
    eventBus = null,
    prng = null,
    spawnMilitia = true,
    bypassMajorityCheck = false,
    bypassWarTensionCheck = false,
  } = {}
) {
  const faction = gameState?.factions?.[factionId];
  if (!faction) {
    return { ok: false, reason: 'invalid_faction' };
  }

  if (isArmyUnlocked(gameState, factionId)) {
    return { ok: false, reason: 'army_already_unlocked' };
  }

  const dilectusEval = computeDilectusChance(gameState, factionId);
  if (!bypassWarTensionCheck && !dilectusEval.eligible) {
    return {
      ok: false,
      reason: 'dilectus_requires_war_or_tension',
      activeWar: dilectusEval.activeWar,
      worldTension: dilectusEval.worldTension,
      requiredTension: dilectusEval.requiredTension,
      chance: 0,
    };
  }

  const politics = ensureCuriaPolitics(faction);
  const curia = politics ? computeCuriaSeats(politics) : null;
  const loyalSeats = curia ? curia.loyalSeats : 0;
  const senateMode = politics ? politics.senateMode : 'republic';
  const hasPoliticalBacking =
    bypassMajorityCheck || senateMode !== 'republic' || loyalSeats >= CURIA_CONFIG.MAJORITY_SEATS;

  if (!hasPoliticalBacking) {
    return {
      ok: false,
      reason: 'senate_majority_required',
      loyalSeats,
      requiredSeats: CURIA_CONFIG.MAJORITY_SEATS,
      chance: dilectusEval.chance,
    };
  }

  if (!bypassMajorityCheck && dilectusEval.chance < 100) {
    const rng = prng || new SeededPRNG(gameState.prngState || 1, gameState);
    const roll = Math.floor(rng.nextFloat() * 100) + 1;
    if (roll > dilectusEval.chance) {
      return {
        ok: false,
        reason: 'dilectus_vote_failed',
        chance: dilectusEval.chance,
        roll,
        loyalSeats,
      };
    }
  }

  faction.armyUnlocked = true;
  const research = ensureResearchState(faction);
  if (research.levels.army < 1) {
    research.levels.army = 1;
  }

  let spawnedUnit = null;
  const resolvedMapGrid = mapGrid || unitsModule?._mapGrid || null;
  if (spawnMilitia !== false && unitsModule && resolvedMapGrid) {
    const romePoi =
      (typeof resolvedMapGrid.getPoi === 'function' ? resolvedMapGrid.getPoi('rome') : null) ||
      (typeof resolvedMapGrid.getCity === 'function' ? resolvedMapGrid.getCity('rome') : null);
    if (romePoi && resolvedMapGrid.isPassable(romePoi.col, romePoi.row, 'land')) {
      spawnedUnit = unitsModule.spawnUnit({
        name: 'Centuria I Urbana',
        faction: factionId,
        allegiance: 'senate',
        type: 'legion',
        landClass: 'centuria',
        col: romePoi.col,
        row: romePoi.row,
      });
    }
  }

  if (typeof gameState.pushLog === 'function') {
    gameState.pushLog(
      'political',
      'Dilectus verkündet',
      'Der Senat genehmigt die erste Heeresaushebung (Bürgeraufgebot: Zenturien & Kaserne Stufe I freigeschaltet).'
    );
  }

  if (eventBus) {
    eventBus.emit('politics:dilectusProclaimed', {
      factionId,
      armyUnlocked: true,
      armyResearchLevel: research.levels.army,
      loyalSeats,
      senateMode,
      chance: dilectusEval.chance,
      spawnedUnit,
      curia,
    });
    eventBus.emit('politics:curiaUpdated', { factionId, curia });
  }

  return {
    ok: true,
    faction: factionId,
    armyUnlocked: true,
    armyResearchLevel: research.levels.army,
    loyalSeats,
    senateMode,
    chance: dilectusEval.chance,
    spawnedUnit,
    curia,
  };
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
   * @param {import('../core/prng.js').SeededPRNG | null} [params.prng]
   * @param {readonly any[]} [params.dilemmas]
   * @param {readonly any[]} [params.crisisEvents]
   * @param {string} [params.factionId]
   * @param {import('../units/unitsModule.js').UnitsModule | null} [params.unitsModule]
   * @param {import('../map/mapGrid.js').MapGrid | null} [params.mapGrid]
   */
  constructor({
    gameState,
    timeSystem,
    eventBus,
    prng = null,
    dilemmas = DILEMMAS,
    crisisEvents = CRISIS_EVENTS,
    factionId = 'rome',
    unitsModule = null,
    mapGrid = null,
  }) {
    this._gameState = gameState;
    this._timeSystem = timeSystem;
    this._eventBus = eventBus;
    this._prng = prng || new SeededPRNG(gameState.prngState, gameState);
    this._dilemmas = dilemmas;
    this._crisisEvents = crisisEvents;
    this._factionId = factionId;
    this._unitsModule = unitsModule;
    this._mapGrid = mapGrid;

    /** @type {symbol | null} */
    this._activeModalToken = null;
    /** @type {symbol | null} */
    this._activeCrisisModalToken = null;
    this._testCycleIndex = 0;

    this._ensurePoliticsState(factionId);
    syncSenateFromCuria(this._gameState.factions[factionId]);

    this._eventBus.on('time:politicalTick', ({ dayTick }) => {
      this.evaluatePoliticalTick(dayTick);
    });

    this._eventBus.on('time:reset', () => {
      this._resetPoliticsState(this._factionId);
    });

    this._eventBus.on('diplomacy:warDeclared', (payload) => {
      if (payload?.warWeary) this.triggerCrisisEvent('war_weariness', 'rome');
    });

    this._eventBus.on('diplomacy:casusBelliFabricated', (payload) => {
      const targetFaction = payload?.targetFaction || payload?.target || 'etruscans';
      const fId = payload?.factionId || payload?.faction || this._factionId;
      this.onCasusBelliFabricated(targetFaction, fId);
    });

    this._eventBus.on('campaign:rivalMobilized', (payload) => {
      const rivalFaction = payload?.rivalFaction || payload?.faction || 'etruscans';
      this.onRivalMobilized(rivalFaction, this._factionId);
    });
  }

  /**
   * @param {import('../units/unitsModule.js').UnitsModule | null} unitsModule
   */
  setUnitsModule(unitsModule) {
    this._unitsModule = unitsModule;
  }

  /**
   * @param {import('../map/mapGrid.js').MapGrid | null} mapGrid
   */
  setMapGrid(mapGrid) {
    this._mapGrid = mapGrid;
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
    if (this._activeCrisisModalToken !== null) {
      this._timeSystem.pauseStack.popModalPause(this._activeCrisisModalToken);
      this._activeCrisisModalToken = null;
    }
    const faction = this._gameState.factions[factionId];
    const politics = this._ensurePoliticsState(factionId);
    if (!politics) return;
    politics.activeDilemma = null;
    politics.nextDilemmaAllowedAtBaseTick = 0;
    politics.resolvedDilemmaIds = [];
    politics.activeCrisis = null;
    politics.nextCrisisAllowedAtBaseTick = 0;
    politics.nextUnrestCrisisAllowedAtBaseTick = 0;
    politics.nextGrainCrisisAllowedAtBaseTick = 0;
    politics.victoryMomentumUntilTick = 0;
    politics.lastCrisisId = null;
    politics.stanceCooldownUntilTick = 0;
    politics.speechBonus = 0;
    politics.speechTone = null;
    politics.speechExpiresAtTick = 0;
    politics.speechCooldownUntilTick = 0;
    politics.voteCooldownUntilTick = 0;
    politics.adlectioCooldownUntilTick = 0;
    politics.activeMandate = null;
    politics.mandateCooldownUntilTick = 0;
    politics.mandateSurchargeUntilTick = 0;
    politics.corruption = 0;
    politics.veteranDemand = null;
    politics.hadActiveWar = false;
    syncSenateFromCuria(faction);
    this._eventBus.emit('politics:dilemmaCleared', { factionId });
    this._eventBus.emit('politics:crisisCleared', { factionId });
    this._eventBus.emit('politics:curiaUpdated', { factionId });
  }

  /**
   * Liefert die aktuelle Sitze-Berechnung der Curia Iulia inkl. Budget-, Ausrichtungs- & Rede-Status.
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
      militaryBudgetCap: politics.militaryBudgetCap,
      militaryUpkeep: computeMilitaryUpkeep(this._gameState, factionId),
      stance: politics.stance,
      stanceCooldownUntilTick: politics.stanceCooldownUntilTick,
      speechBonus: politics.speechBonus,
      speechTone: politics.speechTone,
      speechExpiresAtTick: politics.speechExpiresAtTick,
      speechCooldownUntilTick: politics.speechCooldownUntilTick,
      voteCooldownUntilTick: politics.voteCooldownUntilTick,
      adlectioCount: politics.adlectioCount,
      adlectioCooldownUntilTick: politics.adlectioCooldownUntilTick,
      budgetExceeded: politics.budgetExceeded,
      activeMandate: politics.activeMandate,
      corruption: politics.corruption,
      veteranDemand: politics.veteranDemand,
      lastDailyMilitaryUpkeep: politics.lastDailyMilitaryUpkeep,
      lastDailyPenaltyUpkeep: politics.lastDailyPenaltyUpkeep,
    };
  }

  /**
   * Synchronisiert faction.senate aus den aktuellen Senatssitzen und benachrichtigt die UI.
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

    addCorruption(this._gameState, CURIA_CONFIG.CORRUPTION_BIND_UNIT, factionId);
    const curia = syncSenateFromCuria(faction);
    this._gameState.pushLog('political', 'Klientel-Armee', `${unit.name} an dich gebunden (-${CURIA_CONFIG.BIND_UNIT_COST} Gold)`);
    this._eventBus.emit('politics:unitBoundPersonal', { factionId, unitId: unit.id, unitName: unit.name, curia });
    this._eventBus.emit('politics:curiaUpdated', { factionId, curia });

    return { ok: true, unitId: unit.id, allegiance: 'personal', treasury: politics.treasury, curia };
  }

  /**
   * Befehl: RESOLVE_VETERAN_DEMAND — Gold- oder Getreide-Ausgleich für die Veteranen-Forderung.
   * @param {string} factionId
   * @param {'gold' | 'grain'} choice
   */
  resolveVeteranDemand(factionId, choice) {
    if (!this._gameState.factions[factionId]) return { ok: false, reason: 'invalid_faction' };
    return resolveVeteranDemand(this._gameState, choice, { factionId, eventBus: this._eventBus });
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

    addCorruption(this._gameState, CURIA_CONFIG.CORRUPTION_SUBVERT, factionId);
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
    politics.budgetExceeded = false;
    politics.lastDailyPenaltyUpkeep = 0;

    const curia = syncSenateFromCuria(faction);
    this._gameState.pushLog('political', 'Prinzipat ausgerufen!', 'Senat entmachtet — Republikanische Krise!');
    this._eventBus.emit('politics:autocracyProclaimed', { factionId, curia });
    this._eventBus.emit('politics:curiaUpdated', { factionId, curia });

    return { ok: true, senateMode: 'autocracy', curia };
  }

  /**
   * Befehl: SET_POLITICAL_STANCE — Wechselt die politische Ausrichtung (Optimaten / Populares / Militaristen).
   * Integer-Cooldown: 140 Basis-Ticks (14 Tage).
   * @param {string} factionId
   * @param {'optimates' | 'populares' | 'militarists'} stance
   */
  setPoliticalStance(factionId, stance) {
    const faction = this._gameState.factions[factionId];
    const politics = this._ensurePoliticsState(factionId);
    if (!faction || !politics) {
      return { ok: false, reason: 'invalid_faction' };
    }
    if (!isValidStance(stance)) {
      return { ok: false, reason: 'invalid_stance' };
    }
    if (politics.stance === stance) {
      return { ok: false, reason: 'same_stance' };
    }

    const currentTick = this._timeSystem.getSnapshot().ticks.base;
    if (currentTick < politics.stanceCooldownUntilTick) {
      return {
        ok: false,
        reason: 'cooldown_active',
        cooldownUntilTick: politics.stanceCooldownUntilTick,
      };
    }

    politics.stance = stance;
    politics.stanceCooldownUntilTick = currentTick + CURIA_CONFIG.STANCE_COOLDOWN_TICKS;

    this._gameState.pushLog('political', 'Politische Ausrichtung', `Fokus gewechselt auf: ${stance}`);
    this._eventBus.emit('politics:stanceChanged', {
      factionId,
      stance,
      cooldownUntilTick: politics.stanceCooldownUntilTick,
    });
    this._eventBus.emit('politics:curiaUpdated', { factionId });

    return {
      ok: true,
      stance,
      cooldownUntilTick: politics.stanceCooldownUntilTick,
    };
  }

  /**
   * Befehl: GIVE_SENATE_SPEECH — Hält eine Senatsrede (Oratio) für 15 Gold (Cooldown 70 Ticks).
   * Gewährt +12 % Rede-Bonus (oder +18 % bei passender Ausrichtung) für 140 Ticks und stärkt die Fraktion (+4).
   * @param {string} factionId
   * @param {'optimates' | 'populares' | 'militarists'} tone
   */
  giveSenateSpeech(factionId, tone) {
    const faction = this._gameState.factions[factionId];
    const politics = this._ensurePoliticsState(factionId);
    if (!faction || !politics) {
      return { ok: false, reason: 'invalid_faction' };
    }
    if (politics.senateMode === 'autocracy') {
      return { ok: false, reason: 'senate_abolished' };
    }
    if (!isValidStance(tone)) {
      return { ok: false, reason: 'invalid_tone' };
    }

    const currentTick = this._timeSystem.getSnapshot().ticks.base;
    if (currentTick < politics.speechCooldownUntilTick) {
      return {
        ok: false,
        reason: 'cooldown_active',
        cooldownUntilTick: politics.speechCooldownUntilTick,
      };
    }
    if (politics.treasury < CURIA_CONFIG.SPEECH_COST) {
      return { ok: false, reason: 'insufficient_treasury' };
    }

    politics.treasury -= CURIA_CONFIG.SPEECH_COST;
    const matchedStance = tone === politics.stance;
    politics.speechBonus = matchedStance ? CURIA_CONFIG.SPEECH_MATCHED_BONUS : CURIA_CONFIG.SPEECH_BASE_BONUS;
    politics.speechTone = tone;
    politics.speechExpiresAtTick = currentTick + CURIA_CONFIG.SPEECH_DURATION_TICKS;
    politics.speechCooldownUntilTick = currentTick + CURIA_CONFIG.SPEECH_COOLDOWN_TICKS;

    politics.factions[tone] = clamp(
      politics.factions[tone] + CURIA_CONFIG.SPEECH_FACTION_BOOST,
      RESOURCE_BOUNDS.faction.min,
      RESOURCE_BOUNDS.faction.max
    );

    const curia = syncSenateFromCuria(faction);
    this._gameState.pushLog(
      'political',
      'Oratio im Senat',
      `Rede (${tone}): +${politics.speechBonus}% Abstimmungsbonus (-${CURIA_CONFIG.SPEECH_COST} Gold)`
    );
    this._eventBus.emit('politics:speechGiven', {
      factionId,
      tone,
      speechBonus: politics.speechBonus,
      matchedStance,
      cooldownUntilTick: politics.speechCooldownUntilTick,
      expiresAtTick: politics.speechExpiresAtTick,
    });
    this._eventBus.emit('politics:curiaUpdated', { factionId, curia });

    return {
      ok: true,
      tone,
      speechBonus: politics.speechBonus,
      matchedStance,
      treasury: politics.treasury,
      cooldownUntilTick: politics.speechCooldownUntilTick,
      expiresAtTick: politics.speechExpiresAtTick,
      curia,
    };
  }

  /**
   * Befehl: CALL_BUDGET_VOTE — Bringt eine Militärbudget-Erhöhung im Senat zur Abstimmung.
   * Deterministischer Check über SeededPRNG (nextFloat() * 100 < chance), Cooldown 210 Ticks.
   * @param {string} factionId
   * @param {number} [increment=36]
   */
  callBudgetVote(factionId, increment = CURIA_CONFIG.VOTE_DEFAULT_INCREMENT) {
    const faction = this._gameState.factions[factionId];
    const politics = this._ensurePoliticsState(factionId);
    if (!faction || !politics) {
      return { ok: false, reason: 'invalid_faction' };
    }
    if (politics.senateMode === 'autocracy') {
      return { ok: false, reason: 'senate_abolished' };
    }

    const currentTick = this._timeSystem.getSnapshot().ticks.base;
    if (currentTick < politics.voteCooldownUntilTick) {
      return {
        ok: false,
        reason: 'cooldown_active',
        cooldownUntilTick: politics.voteCooldownUntilTick,
      };
    }

    const resolvedIncrement =
      typeof increment === 'number' && Number.isFinite(increment) && increment > 0
        ? Math.floor(increment)
        : CURIA_CONFIG.VOTE_DEFAULT_INCREMENT;

    const { chance, breakdown } = computeBudgetVoteChance(this._gameState, factionId);
    const roll = this._prng.nextFloat() * 100;
    const passed = roll < chance;

    politics.voteCooldownUntilTick = currentTick + CURIA_CONFIG.VOTE_COOLDOWN_TICKS;
    politics.speechBonus = 0;
    politics.speechTone = null;
    politics.speechExpiresAtTick = 0;

    if (passed) {
      politics.militaryBudgetCap += resolvedIncrement;
      this._gameState.pushLog(
        'political',
        'Militärbudget erhöht',
        `Senat stimmt zu (${chance}%): Limit jetzt ${politics.militaryBudgetCap} Gold/Tag`
      );
    } else {
      const prevSenate = faction.senate;
      const pen = CURIA_CONFIG.VOTE_FAIL_SENATE_PENALTY;
      politics.factions.optimates = clamp(politics.factions.optimates - pen, 0, 100);
      politics.factions.populares = clamp(politics.factions.populares - pen, 0, 100);
      politics.factions.militarists = clamp(politics.factions.militarists - pen, 0, 100);
      syncSenateFromCuria(faction);
      faction.senate = clamp(Math.min(faction.senate, prevSenate - pen), 0, 100);
      this._gameState.pushLog(
        'political',
        'Budget-Antrag abgelehnt',
        `Senat lehnt ab (${chance}%): Senatszustimmung -${pen}`
      );
    }

    const curia = computeCuriaSeats(politics);
    this._eventBus.emit('politics:budgetVoteResolved', {
      factionId,
      passed,
      chance,
      roll,
      breakdown,
      newCap: politics.militaryBudgetCap,
      cooldownUntilTick: politics.voteCooldownUntilTick,
    });
    this._eventBus.emit('politics:curiaUpdated', { factionId, curia });

    return {
      ok: true,
      passed,
      chance,
      roll,
      breakdown,
      newCap: politics.militaryBudgetCap,
      cooldownUntilTick: politics.voteCooldownUntilTick,
    };
  }

  /**
   * Befehl: EXPAND_SENATE_ADLECTIO — Erweitert den Senat um +3 sofort loyale Sitze (max. 45 Gesamtsitze).
   * Skalierende Kosten: 110 + adlectioCount * 45 Gold, Optimaten -12, Cooldown 140 Ticks.
   * @param {string} factionId
   */
  expandSenateAdlectio(factionId) {
    const faction = this._gameState.factions[factionId];
    const politics = this._ensurePoliticsState(factionId);
    if (!faction || !politics) {
      return { ok: false, reason: 'invalid_faction' };
    }
    if (politics.senateMode === 'autocracy') {
      return { ok: false, reason: 'senate_abolished' };
    }

    const currentTotalSeats = CURIA_CONFIG.TOTAL_SEATS + politics.adlectioSeats;
    if (currentTotalSeats >= CURIA_CONFIG.ADLECTIO_MAX_TOTAL_SEATS) {
      return { ok: false, reason: 'max_senate_seats' };
    }

    const currentTick = this._timeSystem.getSnapshot().ticks.base;
    if (currentTick < politics.adlectioCooldownUntilTick) {
      return {
        ok: false,
        reason: 'cooldown_active',
        cooldownUntilTick: politics.adlectioCooldownUntilTick,
      };
    }

    const cost = CURIA_CONFIG.ADLECTIO_BASE_COST + politics.adlectioCount * CURIA_CONFIG.ADLECTIO_COST_STEP;
    if (politics.treasury < cost) {
      return { ok: false, reason: 'insufficient_treasury', cost };
    }

    const addedSeats = Math.min(
      CURIA_CONFIG.ADLECTIO_SEATS_PER_ACTION,
      CURIA_CONFIG.ADLECTIO_MAX_TOTAL_SEATS - currentTotalSeats
    );

    politics.treasury -= cost;
    politics.adlectioCount += 1;
    politics.adlectioSeats += addedSeats;
    politics.factions.optimates = clamp(
      politics.factions.optimates + CURIA_CONFIG.ADLECTIO_OPTIMATES_DELTA,
      RESOURCE_BOUNDS.faction.min,
      RESOURCE_BOUNDS.faction.max
    );
    politics.adlectioCooldownUntilTick = currentTick + CURIA_CONFIG.ADLECTIO_COOLDOWN_TICKS;
    addCorruption(this._gameState, CURIA_CONFIG.CORRUPTION_ADLECTIO, factionId);

    const curia = syncSenateFromCuria(faction);
    const nextCost = CURIA_CONFIG.ADLECTIO_BASE_COST + politics.adlectioCount * CURIA_CONFIG.ADLECTIO_COST_STEP;

    this._gameState.pushLog(
      'political',
      'Adlectio im Senat',
      `+${addedSeats} loyale Sitze (${curia.totalSeats} gesamt, -${cost} Gold, Optimaten ${CURIA_CONFIG.ADLECTIO_OPTIMATES_DELTA})`
    );
    this._eventBus.emit('politics:senateExpanded', {
      factionId,
      addedSeats,
      totalSeats: curia.totalSeats,
      loyalSeats: curia.loyalSeats,
      cost,
      nextCost,
      adlectioCount: politics.adlectioCount,
      cooldownUntilTick: politics.adlectioCooldownUntilTick,
      curia,
    });
    this._eventBus.emit('politics:curiaUpdated', { factionId, curia });

    return {
      ok: true,
      addedSeats,
      totalSeats: curia.totalSeats,
      loyalSeats: curia.loyalSeats,
      cost,
      nextCost,
      adlectioCount: politics.adlectioCount,
      treasury: politics.treasury,
      cooldownUntilTick: politics.adlectioCooldownUntilTick,
      curia,
    };
  }

  /**
   * Wertet im politischen Tick (alle 7 Tage) Ausrichtungs-Boni, Budget-Überschreitung,
   * Rede-Ablauf sowie deterministische Dilemmata aus.
   * @param {number} dayCount
   * @param {string} [factionId]
   */
  evaluatePoliticalTick(dayCount, factionId = this._factionId) {
    const faction = this._gameState.factions[factionId];
    if (!faction) return null;
    const politics = this._ensurePoliticsState(factionId);
    if (!politics) return null;

    const baseTickCount = this._timeSystem.getSnapshot().ticks.base;
    let curiaChanged = false;

    // Abgelaufene Rede bereinigen
    if (politics.speechBonus > 0 && baseTickCount >= politics.speechExpiresAtTick) {
      politics.speechBonus = 0;
      politics.speechTone = null;
      politics.speechExpiresAtTick = 0;
      curiaChanged = true;
    }

    // Überschrittenes Militärbudget drückt bei aktivem Senat die Senats-Zustimmung (-5)
    if (politics.senateMode !== 'autocracy') {
      const currentUpkeep = computeMilitaryUpkeep(this._gameState, factionId);
      if (currentUpkeep > politics.militaryBudgetCap) {
        const prevSenate = faction.senate;
        const pen = CURIA_CONFIG.BUDGET_EXCEEDED_SENATE_PENALTY;
        politics.factions.optimates = clamp(politics.factions.optimates - pen, 0, 100);
        politics.factions.populares = clamp(politics.factions.populares - pen, 0, 100);
        politics.factions.militarists = clamp(politics.factions.militarists - pen, 0, 100);
        syncSenateFromCuria(faction);
        faction.senate = clamp(Math.min(faction.senate, prevSenate - pen), 0, 100);
        politics.budgetExceeded = true;
        curiaChanged = true;
      } else {
        politics.budgetExceeded = false;
      }
    } else {
      politics.budgetExceeded = false;
    }

    // Etappe 3: Heldenneid der Optimaten ab politicalInfluence >= 60 (sanfter Sitz-Drift, Untergrenze)
    if (
      politics.senateMode !== 'autocracy' &&
      getMaxHeroPoliticalInfluence(this._gameState, factionId) >= CURIA_CONFIG.HERO_JEALOUSY_THRESHOLD &&
      politics.factions.optimates > CURIA_CONFIG.HERO_JEALOUSY_OPTIMATES_FLOOR
    ) {
      politics.factions.optimates = Math.max(
        CURIA_CONFIG.HERO_JEALOUSY_OPTIMATES_FLOOR,
        politics.factions.optimates - CURIA_CONFIG.HERO_JEALOUSY_OPTIMATES_DRIFT
      );
      syncSenateFromCuria(faction);
      curiaChanged = true;
    }

    // Etappe 3: Zeitgebundenes Senats-Mandat im politischen Tick erteilen (falls keines aktiv)
    issueSenateMandate(this._gameState, { currentTick: baseTickCount, factionId, eventBus: this._eventBus });

    if (curiaChanged) {
      this._eventBus.emit('politics:curiaUpdated', { factionId });
    }

    if (politics.activeDilemma !== null || politics.activeCrisis !== null) return null;

    // Alte kontextlose Random-Dilemmata sind deaktiviert — es feuern ausschließlich kausale Krisen & Naturkatastrophen,
    // und nur wenn kein anderes Event-Modal offen ist (modalPauseCount === 0).
    const modalOpen = this._timeSystem.pauseStack.modalPauseCount > 0;
    if (modalOpen) return null;

    // Messana-Krise: einmalig, sobald die Sizilien-Karawane läuft und der Pakt noch besteht
    const campaign = this._gameState?.campaign;
    if (
      factionId === 'rome' &&
      campaign?.sicilyCaravanUnlocked === true &&
      !campaign.messanaDecision &&
      getDiplomacyRelation(this._gameState, 'rome', 'carthage')?.pact === true
    ) {
      return this._activateCrisis(factionId, CAUSAL_CRISIS_EVENTS.messana, baseTickCount);
    }

    // 0) Kausales Ereignis „Dilectus – Erste Heeresaushebung“ bei gesperrtem Heer + Casus Belli oder Nachbar-Mobilmachung
    if (
      !isArmyUnlocked(this._gameState, factionId) &&
      (politics.casusBelliTargets.length > 0 || this._gameState?.campaign?.rivalMobilized === true) &&
      baseTickCount >= (politics.nextDilectusEventAllowedAtBaseTick || 0)
    ) {
      return this._activateCrisis(factionId, CAUSAL_CRISIS_EVENTS.dilectus_first_levy, baseTickCount);
    }

    // 1) Schwellenwert-Krise „Unruhe im Volk“: löst ausschließlich aus, wenn people < 25
    if (
      faction.people < CURIA_CONFIG.UNREST_CRISIS_PEOPLE_THRESHOLD &&
      baseTickCount >= politics.nextUnrestCrisisAllowedAtBaseTick
    ) {
      return this._activateCrisis(factionId, CAUSAL_CRISIS_EVENTS.popular_unrest, baseTickCount);
    }

    // 2) Anhaltender Getreidemangel: löst ausschließlich aus, wenn grain <= 10 über mehrere Tage anhält
    if (
      faction.grain <= CURIA_CONFIG.FAMINE_CRISIS_GRAIN_THRESHOLD &&
      (faction.lowGrainDays || 0) >= CURIA_CONFIG.FAMINE_CRISIS_MIN_DAYS &&
      baseTickCount >= politics.nextGrainCrisisAllowedAtBaseTick
    ) {
      return this._activateCrisis(factionId, CAUSAL_CRISIS_EVENTS.sustained_famine, baseTickCount);
    }

    // 3) Historische Naturkatastrophen-Events (deterministisch via prng.js, Cooldown >= 210 Ticks)
    if (
      this._crisisEvents.length > 0 &&
      dayCount >= 7 &&
      baseTickCount >= politics.nextCrisisAllowedAtBaseTick
    ) {
      const roll = this._prng.nextFloat();
      if (roll < CRISIS_TRIGGER_CHANCE_PER_WEEK) {
        const pool =
          this._crisisEvents.length > 1 && politics.lastCrisisId
            ? this._crisisEvents.filter((ev) => ev.id !== politics.lastCrisisId)
            : this._crisisEvents;
        const idx = this._prng.nextInt(0, pool.length - 1);
        return this._activateCrisis(factionId, pool[idx], baseTickCount);
      }
    }

    return null;
  }

  /**
   * Befehl: PROCLAIM_DILECTUS — Verkündet die erste Heeresaushebung im Senat.
   * @param {string} [factionId]
   * @param {{ unitsModule?: any, mapGrid?: any, spawnMilitia?: boolean, bypassMajorityCheck?: boolean }} [options]
   */
  proclaimDilectus(factionId = this._factionId, options = {}) {
    return proclaimDilectus(this._gameState, {
      factionId,
      unitsModule: options.unitsModule || this._unitsModule,
      mapGrid: options.mapGrid || this._mapGrid,
      eventBus: this._eventBus,
      prng: this._prng,
      spawnMilitia: options.spawnMilitia !== false,
      bypassMajorityCheck: Boolean(options.bypassMajorityCheck),
      bypassWarTensionCheck: Boolean(options.bypassWarTensionCheck),
    });
  }

  /**
   * Löst das kausale politische Ereignis „Dilectus – Erste Heeresaushebung“ (mit Auto-Pause über modalPauseCount)
   * aus, solange `armyUnlocked === false`.
   * @param {string} [triggerReason='rival_mobilized']
   * @param {string} [factionId]
   */
  triggerDilectusEvent(triggerReason = 'rival_mobilized', factionId = this._factionId) {
    if (isArmyUnlocked(this._gameState, factionId)) return null;
    const faction = this._gameState.factions[factionId];
    if (!faction) return null;
    const politics = this._ensurePoliticsState(factionId);
    if (!politics) return null;
    if (politics.activeCrisis !== null || politics.activeDilemma !== null) return null;

    const baseTickCount = this._timeSystem.getSnapshot().ticks.base;
    const activated = this._activateCrisis(
      factionId,
      CAUSAL_CRISIS_EVENTS.dilectus_first_levy,
      baseTickCount
    );
    if (activated && politics.activeCrisis) {
      politics.activeCrisis.triggerReason = triggerReason;
    }
    return activated;
  }

  /**
   * Kausaler Auslöser: Rom fingiert einen Casus Belli gegen einen italischen Nachbarn.
   * @param {string} targetFaction
   * @param {string} [factionId]
   */
  onCasusBelliFabricated(targetFaction, factionId = this._factionId) {
    const politics = this._ensurePoliticsState(factionId);
    if (!politics) return null;
    if (typeof targetFaction === 'string' && targetFaction && !politics.casusBelliTargets.includes(targetFaction)) {
      politics.casusBelliTargets.push(targetFaction);
    }
    return this.triggerDilectusEvent(`casus_belli:${targetFaction}`, factionId);
  }

  /**
   * Kausaler Auslöser: Ein italischer Nachbar macht mobil.
   * @param {string} rivalFaction
   * @param {string} [factionId]
   */
  onRivalMobilized(rivalFaction, factionId = this._factionId) {
    if (this._gameState?.campaign) {
      this._gameState.campaign.rivalMobilized = true;
    }
    return this.triggerDilectusEvent(`rival_mobilized:${rivalFaction}`, factionId);
  }

  /**
   * Löst ein Krisen-/Naturkatastrophen-Event deterministisch aus (z. B. für Tests oder direkte Auslösung).
   * @param {string | null} [crisisId=null]
   * @param {string} [factionId]
   */
  triggerCrisisEvent(crisisId = null, factionId = this._factionId) {
    const faction = this._gameState.factions[factionId];
    if (!faction) return null;
    const politics = this._ensurePoliticsState(factionId);
    if (!politics) return null;

    if (politics.activeCrisis !== null) {
      return this.getCrisisDefinition(politics.activeCrisis.id);
    }
    if (politics.activeDilemma !== null) {
      return null;
    }

    let chosen = crisisId ? this.getCrisisDefinition(crisisId) : null;
    if (!chosen && this._crisisEvents.length > 0) {
      const idx = this._prng.nextInt(0, this._crisisEvents.length - 1);
      chosen = this._crisisEvents[idx];
    }
    if (!chosen) return null;

    const baseTickCount = this._timeSystem.getSnapshot().ticks.base;
    return this._activateCrisis(factionId, chosen, baseTickCount);
  }

  /**
   * @param {string} factionId
   * @param {any} crisis
   * @param {number} baseTickCount
   */
  _activateCrisis(factionId, crisis, baseTickCount) {
    const politics = this._ensurePoliticsState(factionId);
    if (!politics) return null;

    const shouldAutoPause = Boolean(
      !this._gameState.config || this._gameState.config.autoPauseOnModal !== false
    );

    if (shouldAutoPause) {
      this._activeCrisisModalToken = this._timeSystem.pauseStack.pushModalPause(
        `Krise: ${crisis.title}`
      );
    } else {
      this._activeCrisisModalToken = null;
    }

    politics.activeCrisis = {
      id: crisis.id,
      triggeredAtBaseTick: baseTickCount,
      pausedByAutoModal: shouldAutoPause,
    };

    this._gameState.pushLog('political', 'Krise in der Republik', crisis.title);
    this._eventBus.emit('politics:crisisTriggered', {
      factionId,
      crisis,
      activeCrisis: politics.activeCrisis,
    });

    return crisis;
  }

  /**
   * Befehl: RESOLVE_CRISIS_STATEMENT — Löst das aktive Krisen-Event über eines der Statements auf.
   * @param {string} factionId
   * @param {string} eventId
   * @param {number} choiceIndex
   * @param {{ unitsModule?: any, mapGrid?: any, spawnMilitia?: boolean }} [options]
   */
  resolveCrisisStatement(factionId, eventId, choiceIndex, options = {}) {
    const faction = this._gameState.factions[factionId];
    if (!faction) {
      return { ok: false, reason: 'invalid_faction' };
    }
    const politics = this._ensurePoliticsState(factionId);
    if (!politics || !politics.activeCrisis) {
      return { ok: false, reason: 'no_active_crisis' };
    }
    if (politics.activeCrisis.id !== eventId) {
      return { ok: false, reason: 'crisis_mismatch' };
    }

    const crisis = this.getCrisisDefinition(eventId);
    if (!crisis) {
      return { ok: false, reason: 'unknown_crisis' };
    }

    const idx = Math.floor(Number(choiceIndex));
    if (!Number.isFinite(idx) || idx < 0 || idx >= crisis.choices.length) {
      return { ok: false, reason: 'invalid_choice' };
    }

    const choice = crisis.choices[idx];
    const eff = choice.effects || {};
    const baseTickCount = this._timeSystem.getSnapshot().ticks.base;

    // Sonderbehandlung: Kausales Dilectus-Ereignis Option A (Senatsbeschluss durchsetzen)
    let dilectusResult = null;
    if (eventId === 'dilectus_first_levy' && choice.action === 'PROCLAIM_DILECTUS') {
      const need = getDilectusRequirement(this._gameState, factionId);
      if (need.needsSpeech && !need.canPayForSpeech) {
        return {
          ok: false,
          reason: 'dilectus_requires_majority_or_speech',
          loyalSeats: need.loyalSeats,
          requiredSeats: need.requiredSeats,
          speechCost: need.speechCost,
        };
      }

      // Das Ereignis selbst ist der Kriegsgrund, und erfüllte Bedingungen gelten ohne Würfelwurf.
      dilectusResult = this.proclaimDilectus(factionId, {
        unitsModule: options.unitsModule || this._unitsModule,
        mapGrid: options.mapGrid || this._mapGrid,
        spawnMilitia: options.spawnMilitia !== false,
        bypassMajorityCheck: true,
        bypassWarTensionCheck: true,
      });
      if (!dilectusResult.ok) {
        return dilectusResult;
      }
      if (need.needsSpeech) {
        politics.treasury = Math.max(0, Math.round(politics.treasury - need.speechCost));
      }
    }

    if (eventId === 'messana') {
      const rel = getDiplomacyRelation(this._gameState, 'rome', 'carthage');
      if (choice.action === 'MESSANA_WAR' && rel.status !== 'war') {
        const war = declareWar(this._gameState, {
          targetFaction: 'carthage',
          casusBelli: 'Hilferuf aus Messana',
          currentBaseTick: baseTickCount,
          eventBus: this._eventBus,
        });
        if (!war.ok) return war;
      } else if (choice.action === 'MESSANA_KEEP') {
        rel.relation = clamp(
          rel.relation + choice.relationDelta,
          DIPLOMACY_CONFIG.RELATION_MIN,
          DIPLOMACY_CONFIG.RELATION_MAX
        );
      }
      if (this._gameState.campaign) {
        this._gameState.campaign.messanaDecision = choice.action === 'MESSANA_WAR' ? 'war' : 'peace';
      }
    }

    if (Number.isFinite(eff.treasury) && eff.treasury !== 0) {
      politics.treasury = Math.max(0, Math.round(politics.treasury + eff.treasury));
    }
    if (Number.isFinite(eff.grain) && eff.grain !== 0) {
      const grainMax = Math.max(RESOURCE_BOUNDS.grain.max, faction.maxGrain || 0);
      faction.grain = clamp(faction.grain + eff.grain, RESOURCE_BOUNDS.grain.min, grainMax);
    }
    if (Number.isFinite(eff.people) && eff.people !== 0) {
      faction.people = clamp(
        round2(faction.people + eff.people),
        RESOURCE_BOUNDS.people.min,
        RESOURCE_BOUNDS.people.max
      );
    }
    if (Number.isFinite(eff.optimates) && eff.optimates !== 0) {
      politics.factions.optimates = clamp(
        politics.factions.optimates + eff.optimates,
        RESOURCE_BOUNDS.faction.min,
        RESOURCE_BOUNDS.faction.max
      );
    }
    if (Number.isFinite(eff.populares) && eff.populares !== 0) {
      politics.factions.populares = clamp(
        politics.factions.populares + eff.populares,
        RESOURCE_BOUNDS.faction.min,
        RESOURCE_BOUNDS.faction.max
      );
    }
    if (Number.isFinite(eff.militarists) && eff.militarists !== 0) {
      politics.factions.militarists = clamp(
        politics.factions.militarists + eff.militarists,
        RESOURCE_BOUNDS.faction.min,
        RESOURCE_BOUNDS.faction.max
      );
    }

    const curia = syncSenateFromCuria(faction);

    const wasAutoPaused = Boolean(politics.activeCrisis.pausedByAutoModal);

    politics.activeCrisis = null;
    politics.lastCrisisId = eventId;
    if (eventId === 'dilectus_first_levy') {
      politics.nextDilectusEventAllowedAtBaseTick = baseTickCount + 70;
    } else if (eventId === 'popular_unrest') {
      politics.nextUnrestCrisisAllowedAtBaseTick = baseTickCount + UNREST_CRISIS_COOLDOWN_TICKS;
      politics.nextCrisisAllowedAtBaseTick = Math.max(
        politics.nextCrisisAllowedAtBaseTick || 0,
        baseTickCount + UNREST_CRISIS_COOLDOWN_TICKS
      );
    } else if (eventId === 'sustained_famine') {
      politics.nextGrainCrisisAllowedAtBaseTick = baseTickCount + FAMINE_CRISIS_COOLDOWN_TICKS;
      politics.nextCrisisAllowedAtBaseTick = Math.max(
        politics.nextCrisisAllowedAtBaseTick || 0,
        baseTickCount + UNREST_CRISIS_COOLDOWN_TICKS
      );
      faction.lowGrainDays = 0;
    } else {
      const cooldownTarget = baseTickCount + CRISIS_COOLDOWN_TICKS;
      politics.nextCrisisAllowedAtBaseTick = Math.max(politics.nextCrisisAllowedAtBaseTick || 0, cooldownTarget);
    }

    if (wasAutoPaused && this._activeCrisisModalToken !== null) {
      this._timeSystem.pauseStack.popModalPause(this._activeCrisisModalToken);
      this._activeCrisisModalToken = null;
    }

    this._gameState.pushLog('political', crisis.title, `${choice.tag}: ${choice.label}`);
    this._eventBus.emit('politics:crisisResolved', {
      factionId,
      eventId,
      choiceIndex: idx,
      crisis,
      choice,
      effects: eff,
      dilectusResult,
      toastText: choice.toastText,
      cooldownUntilTick: politics.nextCrisisAllowedAtBaseTick,
    });
    this._eventBus.emit('politics:curiaUpdated', { factionId, curia });

    return {
      ok: true,
      eventId,
      choiceIndex: idx,
      stance: choice.stance,
      effects: eff,
      dilectusResult,
      toastText: choice.toastText,
      cooldownUntilTick: politics.nextCrisisAllowedAtBaseTick,
      curia,
    };
  }

  /**
   * @param {string} eventId
   */
  getCrisisDefinition(eventId) {
    for (let i = 0; i < this._crisisEvents.length; i++) {
      if (this._crisisEvents[i].id === eventId) return this._crisisEvents[i];
    }
    return getCrisisEventById(eventId);
  }

  /**
   * @param {string} [factionId]
   */
  getActiveCrisis(factionId = this._factionId) {
    const faction = this._gameState.factions[factionId];
    if (!faction || !faction.politics || !faction.politics.activeCrisis) return null;
    return this.getCrisisDefinition(faction.politics.activeCrisis.id);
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

    const grainMax = Math.max(RESOURCE_BOUNDS.grain.max, faction.maxGrain || 0);
    faction.grain = clamp(faction.grain + deltaGrain, RESOURCE_BOUNDS.grain.min, grainMax);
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
