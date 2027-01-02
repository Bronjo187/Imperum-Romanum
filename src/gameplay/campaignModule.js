// @ts-check

import { NORTHERN_REALMS } from '../data/northernRealms.js';
import { findPathAStar } from '../units/pathfinding.js';

import { isTileInPatrolZone } from '../units/patrolZone.js';
import { pickDynamicBarbarianCamp } from '../map/dynamicSpawns.js';
import {
  LAND_CLASSES,
  SHIP_CLASSES,
  applyMergedLandStats,
  getEffectiveCombatDomain,
  getLandStatsForWeight,
  landArmyTypeOf,
} from '../units/unitTypes.js';
import {
  CURIA_CONFIG,
  applyBattleVictoryPeopleImpulse,
  computeCuriaSeats,
  computeMilitaryGrainUpkeep,
  computeMilitaryUpkeep,
  computePeopleDailyDrift,
  ensureCuriaPolitics,
  isSenateSupplyBlockaded,
  processLivingSenateDaily,
  round2,
  syncSenateFromCuria,
} from './politicsModule.js';
import {
  canHeroAbsorbMergeWeight,
  checkHeroUnlockMilestones,
  getUnitHeroBonuses,
  syncHeroAfterMerge,
} from './heroesModule.js';
import {
  enqueueBuildingConstruction,
  getCityRecruitTicks,
  getFactionBuildingGoldIncome,
  getFactionBuildingGoldUpkeep,
  getFactionGrainEconomy,
  getRomeBuildingGoldIncome,
  getRomeBuildingGoldUpkeep,
  getRomeGrainEconomy,
  getBuildingLevelTotal,
  getRomeMaxGrain,
  processConstructionQueue,
} from './buildingsModule.js';
import {
  checkMergeResearchUnlock,
  getResearchBonuses,
  getResearchBonusesFromFaction,
  isArmyUnlocked,
  recordCombatVictory,
  isResearchSpecialUnlocked,
} from './researchModule.js';
import {
  computeTerritoryMap,
  getFactionBorderSegments,
  getTileOwnerFaction,
  updateTerritoryState,
} from '../map/territoryModule.js';
import {
  canAttackFaction,
  FRONTIER_FACTIONS,
  ITALIAN_RIVAL_FACTIONS,
  processDiplomacyDailyTick,
  getPactTradeGold,
  isDiplomaticFaction,
  getDiplomacyRelation,
  isDemilitarized,
} from './diplomacyModule.js';
import { updatePunicPeace } from './punicPeace.js';
import { processAiFactionsDayTick, processAiFleetRepairs } from './aiFactionModule.js';
import { updateHannibal, HANNIBAL_CONFIG } from './hannibal.js';
import { isInHarborZone } from '../map/harborZone.js';
import { dispatchCommand } from '../core/commandDispatcher.js';

export { computeTerritoryMap, getFactionBorderSegments, getTileOwnerFaction, updateTerritoryState };

export const ITALIAN_RIVAL_CAPITALS = Object.freeze(['veii', 'bovianum', 'tarentum']);

/**
 * Konvertiert eine positive Ganzzahl deterministisch in römische Ziffern.
 * @param {number} num
 * @returns {string}
 */
function toRomanNumeral(num) {
  let n = Math.max(1, Math.floor(num));
  const vals = [1000, 900, 500, 400, 100, 90, 50, 40, 10, 9, 5, 4, 1];
  const syms = ['M', 'CM', 'D', 'CD', 'C', 'XC', 'L', 'XL', 'X', 'IX', 'V', 'IV', 'I'];
  let out = '';
  for (let i = 0; i < vals.length; i++) {
    while (n >= vals[i]) {
      out += syms[i];
      n -= vals[i];
    }
  }
  return out;
}

/**
 * Zentrale Konfiguration des Vertical-Slice-Spielkreislaufs (Schritt 5A).
 * Alle Cooldowns und Intervalle sind strikt Integer-Basis-Ticks (0.1s Spielzeit; 10 = 1 Tag).
 */
export const CAMPAIGN_CONFIG = Object.freeze({
  // Fraktions-Grenzen
  GRAIN_MIN: 0,
  GRAIN_MAX: 200,
  POLITICAL_MIN: 0,
  POLITICAL_MAX: 100,

  // Tages-Tick-Verbrauch, Eigenproduktion, Basis-Steuerumsatz & Heilung
  DAILY_GRAIN_PRODUCTION: 6,
  DAILY_GRAIN_CONSUMPTION: 2,
  DAILY_ROME_BASE_GOLD_INCOME: 2,
  /** Tage zwischen zwei Versorgungsfähren (Gold + Getreide) einer Küstenstadt */
  GOLD_SHIP_INTERVAL_DAYS: 3,
  STARVATION_PEOPLE_PENALTY: 2,
  DAILY_ROME_HEAL_HP: 5,

  // Getreide-Karawane (Syrakus -> Ostia)
  CARAVAN_DELIVER_GRAIN: 35,
  CARAVAN_DELIVER_PEOPLE: 3,
  CARAVAN_LOST_PEOPLE_PENALTY: 10,
  CARAVAN_RESPAWN_TICKS: 120,
  CARAVAN_LOST_RESPAWN_TICKS: 150,
  CARAVAN_ARRIVAL_DIST_SQ: 1.5 * 1.5,

  // Piraten-Korsaren (Piratenbucht)
  PIRATE_REPATH_TICKS: 20,
  PIRATE_DEFEAT_PEOPLE: 4,
  PIRATE_DEFEAT_SENATE: 3,
  PIRATE_RESPAWN_TICKS: 250,

  // Barbaren-Kriegstrupp (Norditalien / Alpen-Pässe)
  BARBARIAN_GRACE_PERIOD_TICKS: 450, // 45 Spieltage Schonfrist (500 v. Chr.)
  BARBARIAN_ADVANCE_START_TICK: 450, // Tag 45
  BARBARIAN_REPATH_TICKS: 30,
  BARBARIAN_DEFEAT_SENATE: 10,
  BARBARIAN_RESPAWN_TICKS: 350,

  // Römische Einheiten-Verluste & konfigurierbare Respawn-Zeit (vorerst 0 Ticks zum Testen)
  ROMAN_FLEET_RESPAWN_TICKS: 0,
  ROMAN_UNIT_LOST_SENATE_PENALTY: 8,
  ROMAN_UNIT_LOST_PEOPLE_PENALTY: 6,

  // Karthago-Patrouillen & Belohnungen
  CARTHAGE_REPATH_TICKS: 35,
  CARTHAGE_DEFEAT_TREASURY: 45,

  // Flottillen-Abfang, manuelle Verfolgung & Kampf
  INTERCEPT_REPATH_TICKS: 15,
  PURSUIT_REPATH_TICKS: 10,
  INTERCEPT_PURSUIT_BUFFER: 3,
  COMBAT_RANGE: 1.6,
  COMBAT_RANGE_SQ: 1.6 * 1.6,
  COMBAT_INTERVAL_TICKS: 5,

  // Städte- & Lager-Belagerung, Plünderung ('raze') & Besetzung ('occupy')
  CAMP_RESPAWN_TICKS: 400,
  CAMP_RESPAWN_MIN_TICKS: 600,
  CAMP_RESPAWN_MAX_TICKS: 900,
  CAMP_RESPAWN_BLOCKED_RETRY_TICKS: 50,
  OCCUPY_INITIAL_LOYALTY: 40,
  OCCUPY_GARRISON_RATIO: 0.35,
  OCCUPY_ORDER_RADIUS: 4,
  OCCUPY_ORDER_RADIUS_SQ: 4 * 4,
  OCCUPY_PACIFIED_LOYALTY: 60,
  OCCUPY_LOYALTY_GAIN_GUARDED: 3,
  OCCUPY_LOYALTY_GAIN_PACIFIED: 1,
  OCCUPY_LOYALTY_LOSS_UNGUARDED: 4,
  OCCUPY_LOYALTY_LOSS_STARVATION: 6,
  OCCUPY_LOYALTY_LOSS_THREATENED: 5,
  OCCUPY_REVOLT_THRESHOLD: 20,
  OCCUPY_REVOLT_GRACE_DAYS: 2,
  OCCUPY_DAILY_GARRISON_REPAIR: 4,
  RECAPTURE_GARRISON_RATIO: 0.6,
  REVOLT_GARRISON_RATIO: 0.65,
  PLUNDER_TREASURY_LOSS: 35, // nur noch Bürgerkriegs-Heer
  // Räuberüberfall: 60 Tage Ruhe für die ausgeraubte Stadt
  RAID_PROTECTION_TICKS: 600,
  RAID_GARRISON_RATIO: 0.4,
  RAID_PEOPLE_PENALTY: 4,
  // Wiederaufbau einer Ruine (30 Tage)
  REBUILD_COST_GOLD: 600,
  REBUILD_COST_GRAIN: 180,
  REBUILD_TICKS: 300,
  REBUILD_LOYALTY: 75,
  REBUILD_GARRISON_RATIO: 0.4,

  // Invasion in Italien: Bundesgenossen wanken, Geiseln halten sie
  INVASION_LOYALTY_LOSS: 3,
  HOSTAGE_COST_GOLD: 40,
  HOSTAGE_UPKEEP_GOLD: 2,

  // Messana: eingeladene Besatzung, genug Loyalität, um ohne Garnison ruhig zu bleiben
  MESSANA_LOYALTY: 75,

  // Seekrieg: Roms Malus gegen punische Schiffe bis zum Corvus, Küstenüberfälle Karthagos
  PUNIC_SEA_MALUS: 0.8,
  PUNIC_RAID_CHECK_TICKS: 10,
  PUNIC_RAID_COOLDOWN_TICKS: 600,
  PUNIC_RAID_COAST_RADIUS: 4,
  // deckt auch das diagonal entfernteste Küstenfeld (Radius 4) ab
  PUNIC_RAID_RANGE_SQ: 6 * 6,
  PUNIC_RAID_GUARD_RADIUS_SQ: 5 * 5,

  // Bundesgenossen: treue italische Städte stellen Truppen billiger
  SOCII_LOYALTY: 70,
  SOCII_COST_MULT: 0.7,

  // Söldner: sofort verfügbar, teuer im Kauf und Sold; unbezahlt meutern sie
  MERCENARY_COST_GOLD: 180,
  MERCENARY_UPKEEP_GOLD: 12,
  MERCENARY_MAX: 3,

  // Colonia auf einer Ruine (erst im Prinzipat)
  COLONIA_COST_GOLD: 1200,
  COLONIA_COST_GRAIN: 200,
  COLONIA_TAX_MULT: 3,
});

export const ROMAN_FLEET_RESPAWN_TICKS = CAMPAIGN_CONFIG.ROMAN_FLEET_RESPAWN_TICKS;

/** Abreißbar: eingenommene (ursprünglich fremde) römische Stadt, kein Lager, noch keine Ruine. */
export function isRazeableCity(city) {
  return Boolean(
    city &&
      city.faction === 'rome' &&
      city.initialFaction !== 'rome' &&
      city.id !== 'rome' &&
      city.type !== 'camp' &&
      !city.razed
  );
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

const ROME_HOSTILE_FACTIONS = new Set([
  'pirates',
  'barbarians',
  'carthage',
  'etruscans',
  'samnites',
  'magna_graecia',
  ...FRONTIER_FACTIONS,
]);

/**
 * Prüft Feindseligkeit zwischen zwei Fraktionen (berücksichtigt Diplomatie-Kriegsstatus;
 * Barbaren & Piraten sind stets feindlich gegenüber Zivilisationen).
 * @param {string} fa
 * @param {string} fb
 * @param {any} [state=null]
 */
function areHostile(fa, fb, state = null) {
  if (!fa || !fb || fa === fb) return false;
  if (fa === 'barbarians' || fb === 'barbarians' || fa === 'pirates' || fb === 'pirates') {
    return true;
  }
  if (state && state.diplomacy && state.diplomacy.relations) {
    return canAttackFaction(state, fa, fb);
  }
  return (
    (fa === 'rome' && ROME_HOSTILE_FACTIONS.has(fb)) ||
    (fb === 'rome' && ROME_HOSTILE_FACTIONS.has(fa))
  );
}

/** Aushebungskosten in Gold; treue Bundesgenossen (italische Städte außer Rom) sind billiger. */
export function getLandRecruitCost(mapGrid, city, factionId, buildCost) {
  const isSocius =
    factionId === 'rome' &&
    Boolean(city) &&
    city.faction === 'rome' &&
    city.id !== 'rome' &&
    !city.invader &&
    city.loyalty >= CAMPAIGN_CONFIG.SOCII_LOYALTY &&
    mapGrid?.isItalyPeninsula?.[city.row * mapGrid.cols + city.col] === 1;
  return isSocius ? Math.round(buildCost * CAMPAIGN_CONFIG.SOCII_COST_MULT) : buildCost;
}

/**
 * Berechnet den effektiven Basis-Angriff (Flottillen skalieren dezent mit shipCount;
 * römische Einheiten berücksichtigen Senatsblockade vs. Klientel-Armee & Kasse).
 * @param {import('../units/unitTypes.js').UnitEntity} unit
 * @param {any} [faction]
 */
export function getEffectiveAttack(unit, faction = null) {
  if (unit.isEmbarked) return SHIP_CLASSES.transport.attack;
  if (unit.attack <= 0) return 0;
  let atk = unit.attack;
  if (unit.type === 'fleet') {
    const count = unit.shipCount > 1 ? unit.shipCount : 1;
    atk = unit.attack * (1 + 0.25 * (count - 1));
  }

  if (unit.faction === 'rome' && faction) {
    const politics = ensureCuriaPolitics(faction);
    if (unit.allegiance === 'personal') {
      if (politics && politics.treasury <= 0) {
        atk *= CURIA_CONFIG.TREASURY_EMPTY_ATTACK_MULT;
      }
    } else if (isSenateSupplyBlockaded(faction)) {
      atk *= CURIA_CONFIG.SENATE_BLOCKADE_ATTACK_MULT;
    }

    const researchBonuses = getResearchBonusesFromFaction(faction);
    if (unit.domain === 'land') {
      atk *= researchBonuses.landAttackMult;
    } else if (
      unit.domain === 'sea' &&
      (unit.shipClass === 'trireme' || unit.shipClass === 'quinquereme')
    ) {
      atk *= researchBonuses.heavyShipAttackMult;
    }
    if (
      unit.domain === 'sea' &&
      (unit.shipClass === 'liburna' || unit.shipClass === 'trireme' || unit.shipClass === 'quinquereme')
    ) {
      atk *= researchBonuses.warshipAttackMult;
    }
  }

  // Defensive Gefechtsfähigkeit während laufender Formierung: -15 % Angriffsmalus
  if (unit.state === 'forming') {
    atk *= 0.85;
  }

  return atk;
}

const MERGE_MAX_DIST = 2.5;
const MERGE_MAX_DIST_SQ = MERGE_MAX_DIST * MERGE_MAX_DIST;
const MERGE_LEGIO_CLIENT_COST = 40;
const MERGE_LEGIO_OPTIMATES_PENALTY = 6;
const MERGE_FORMATION_TICKS_COHORS = 20;
const MERGE_FORMATION_TICKS_LEGIO = 30;

/**
 * Reine Hilfsfunktion für UI & Befehlsvalidierung: prüft einen geplanten Land-Truppen-Merge
 * und berechnet alle Zielwerte ohne Seiteneffekte.
 *
 * @param {any} state
 * @param {number} targetUnitId
 * @param {number[]} sourceUnitIds
 */
export function getMergePreview(state, targetUnitId, sourceUnitIds, factionId = null) {
  const invalid = (reason, extra = {}) => ({
    valid: false,
    reason,
    totalWeight: 0,
    resultingClass: null,
    combinedHp: 0,
    newMaxHp: 0,
    newAttack: 0,
    newUpkeepGold: 0,
    newUpkeepGrain: 0,
    formationDays: 0,
    requiresPersonalClient: false,
    clientCost: 0,
    ...extra,
  });

  if (!state || typeof targetUnitId !== 'number' || !Number.isFinite(targetUnitId)) {
    return invalid('Ungültige Ziel-Einheit');
  }

  const allUnits = Array.isArray(state?.units?.entities)
    ? state.units.entities
    : Array.isArray(state?.units)
      ? state.units
      : [];

  /** @type {Map<number, any>} */
  const byId = new Map();
  for (let i = 0; i < allUnits.length; i++) {
    const u = allUnits[i];
    if (u && typeof u.id === 'number') {
      byId.set(u.id, u);
    }
  }

  const targetUnit = byId.get(targetUnitId);
  const resolvedFaction =
    typeof factionId === 'string' && factionId
      ? factionId
      : targetUnit && typeof targetUnit.faction === 'string'
        ? targetUnit.faction
        : 'rome';

  if (!isArmyUnlocked(state, resolvedFaction)) {
    return invalid('Heeresaushebung (Dilectus) erforderlich');
  }
  if (!Array.isArray(sourceUnitIds) || sourceUnitIds.length === 0) {
    return invalid('Mindestens eine Quell-Einheit erforderlich');
  }

  const seenIds = new Set([targetUnitId]);
  if (!targetUnit || !targetUnit.alive || targetUnit.faction !== resolvedFaction || targetUnit.domain !== 'land') {
    return invalid('Ungültige Land-Einheit');
  }

  const participants = [targetUnit];
  for (let i = 0; i < sourceUnitIds.length; i++) {
    const srcId = sourceUnitIds[i];
    if (typeof srcId !== 'number' || !Number.isFinite(srcId)) {
      return invalid('Ungültige Quell-Einheit');
    }
    if (seenIds.has(srcId)) {
      return invalid('Doppelte Einheiten-ID beim Verschmelzen');
    }
    seenIds.add(srcId);

    const srcUnit = byId.get(srcId);
    if (!srcUnit || !srcUnit.alive || srcUnit.faction !== resolvedFaction || srcUnit.domain !== 'land') {
      return invalid('Ungültige Land-Einheit');
    }
    participants.push(srcUnit);
  }

  const currentBaseTick =
    typeof state?.units?.baseTicksProcessed === 'number'
      ? state.units.baseTicksProcessed
      : typeof state?.time?.base === 'number'
        ? state.time.base
        : 0;

  for (let i = 0; i < participants.length; i++) {
    const u = participants[i];
    if (u.combatState === 'fighting') {
      return invalid('Einheit befindet sich im Gefecht');
    }
    if (u.state === 'forming' || (typeof u.formingUntilBaseTick === 'number' && u.formingUntilBaseTick > currentBaseTick)) {
      return invalid('Einheit formiert sich noch');
    }
  }

  const tx = typeof targetUnit.currPos?.x === 'number' ? targetUnit.currPos.x : targetUnit.currentTile?.col ?? 0;
  const ty = typeof targetUnit.currPos?.y === 'number' ? targetUnit.currPos.y : targetUnit.currentTile?.row ?? 0;
  for (let i = 1; i < participants.length; i++) {
    const src = participants[i];
    const sx = typeof src.currPos?.x === 'number' ? src.currPos.x : src.currentTile?.col ?? 0;
    const sy = typeof src.currPos?.y === 'number' ? src.currPos.y : src.currentTile?.row ?? 0;
    const dx = sx - tx;
    const dy = sy - ty;
    if (dx * dx + dy * dy > MERGE_MAX_DIST_SQ) {
      return invalid('Truppen zu weit voneinander entfernt');
    }
  }

  let totalWeight = 0;
  let sumHp = 0;
  let hasPersonal = false;
  /** @type {string | null} */
  let preservedHeroId = null;

  for (let i = 0; i < participants.length; i++) {
    const u = participants[i];
    const w = typeof u.cohortWeight === 'number' && u.cohortWeight > 0 ? u.cohortWeight : 1;
    totalWeight += w;
    sumHp += typeof u.hp === 'number' && Number.isFinite(u.hp) ? Math.max(0, u.hp) : 0;
    if (u.allegiance === 'personal') {
      hasPersonal = true;
    }
    const hId = u.heroId ?? null;
    if (hId !== null && hId !== '') {
      if (preservedHeroId !== null && preservedHeroId !== hId) {
        return invalid('Zwei verschiedene Kriegshelden können nicht verschmolzen werden', { totalWeight });
      }
      preservedHeroId = hId;
    }
  }

  if (totalWeight > 4) {
    return invalid('Maximale Legionsgröße (4/4) überschritten', { totalWeight });
  }
  if (totalWeight !== 2 && totalWeight !== 4) {
    return invalid('Nur vollwertige Einheiten zulässig (Kohorte 2/4 oder Legion 4/4)', { totalWeight });
  }

  const mergeUnlock = checkMergeResearchUnlock(state, totalWeight, resolvedFaction);
  if (!mergeUnlock.ok) {
    return invalid(mergeUnlock.reason || 'Benötigt Forschung: Heer II (Kohortentaktik)', {
      totalWeight,
      researchLocked: true,
    });
  }

  if (preservedHeroId !== null) {
    const heroCheck = canHeroAbsorbMergeWeight(state, preservedHeroId, participants, resolvedFaction);
    if (!heroCheck.ok) {
      return invalid(heroCheck.reason || 'Kommando-Limit überschritten', { totalWeight });
    }
  }

  const stats = getLandStatsForWeight(totalWeight);
  if (!stats) {
    return invalid('Ungültiges Truppengewicht', { totalWeight });
  }

  const combinedHp = Math.min(stats.maxHp, sumHp);
  const formationTicks = totalWeight === 4 ? MERGE_FORMATION_TICKS_LEGIO : MERGE_FORMATION_TICKS_COHORS;
  const formationDays = formationTicks / 10;

  const factionObj = state?.factions?.[resolvedFaction] || null;
  const politics = factionObj ? ensureCuriaPolitics(factionObj) : null;
  const curia = politics ? computeCuriaSeats(politics) : null;
  const requiresPersonalClient = Boolean(
    !hasPersonal &&
      totalWeight === 4 &&
      politics &&
      politics.senateMode === 'republic' &&
      curia &&
      curia.loyalSeats < 16
  );
  const clientCost = requiresPersonalClient ? MERGE_LEGIO_CLIENT_COST : 0;

  return {
    valid: true,
    reason: null,
    totalWeight,
    resultingClass: stats.landClass,
    combinedHp,
    newMaxHp: stats.maxHp,
    newAttack: stats.attack,
    newUpkeepGold: stats.upkeepPerDay,
    newUpkeepGrain: stats.upkeepGrainPerDay,
    formationDays,
    requiresPersonalClient,
    clientCost,
  };
}

/**
 * Plant das gruppenweise Verschmelzen eines ausgewählten Stacks aus mehreren eigenen Land-Einheiten
 * (z. B. 4 Kohorten -> 2 Legionen, 5 Kohorten -> 2 Legionen + 1 Kohorte bleibt übrig).
 * Reine, seiteneffektfreie Planungsfunktion auf Basis von `getMergePreview`.
 *
 * @param {any} state
 * @param {number[]} unitIds
 * @param {string} [factionId='rome']
 */
export function planBatchMerge(state, unitIds, factionId = 'rome') {
  const invalid = (reason, extra = {}) => ({
    valid: false,
    reason,
    merges: /** @type {Array<{ targetUnitId: number, sourceUnitIds: number[], totalWeight: number, resultingClass: string | null, combinedHp: number, newMaxHp: number, formationDays: number, requiresPersonalClient: boolean, clientCost: number }>} */ ([]),
    remainingUnitIds: /** @type {number[]} */ ([]),
    totalClientCost: 0,
    requiresPersonalClient: false,
    usedUnitCount: 0,
    ...extra,
  });

  if (!state || !Array.isArray(unitIds) || unitIds.length < 2) {
    return invalid('Mindestens zwei Einheiten zum Verschmelzen erforderlich');
  }

  const resolvedFaction = typeof factionId === 'string' && factionId ? factionId : 'rome';
  if (!isArmyUnlocked(state, resolvedFaction)) {
    return invalid('Heeresaushebung (Dilectus) erforderlich');
  }

  const baseUnlock = checkMergeResearchUnlock(state, 2, resolvedFaction);
  if (!baseUnlock.ok) {
    return invalid(baseUnlock.reason || 'Benötigt Forschung: Heer II (Kohortentaktik)', {
      researchLocked: true,
    });
  }

  const legioUnlock = checkMergeResearchUnlock(state, 4, resolvedFaction);
  const allowedTargetWeights = legioUnlock.ok ? [4, 2] : [2];
  const maxTargetWeight = allowedTargetWeights[0];

  const allUnits = Array.isArray(state?.units?.entities)
    ? state.units.entities
    : Array.isArray(state?.units)
      ? state.units
      : [];

  /** @type {Map<number, any>} */
  const byId = new Map();
  for (let i = 0; i < allUnits.length; i++) {
    const u = allUnits[i];
    if (u && typeof u.id === 'number') {
      byId.set(u.id, u);
    }
  }

  const currentBaseTick =
    typeof state?.units?.baseTicksProcessed === 'number'
      ? state.units.baseTicksProcessed
      : typeof state?.time?.base === 'number'
        ? state.time.base
        : 0;

  /** @type {Set<number>} */
  const seenIds = new Set();
  /** @type {any[]} */
  const eligible = [];
  /** @type {number[]} */
  const remainingUnitIds = [];

  let skippedFighting = 0;
  let skippedForming = 0;
  let skippedFull = 0;

  for (let i = 0; i < unitIds.length; i++) {
    const id = unitIds[i];
    if (typeof id !== 'number' || !Number.isFinite(id) || seenIds.has(id)) continue;
    seenIds.add(id);

    const u = byId.get(id);
    if (!u || !u.alive || u.faction !== resolvedFaction || u.domain !== 'land') {
      continue;
    }

    const w = typeof u.cohortWeight === 'number' && u.cohortWeight > 0 ? u.cohortWeight : 1;
    if (u.combatState === 'fighting') {
      skippedFighting += 1;
      remainingUnitIds.push(u.id);
      continue;
    }
    if (
      u.state === 'forming' ||
      (typeof u.formingUntilBaseTick === 'number' && u.formingUntilBaseTick > currentBaseTick)
    ) {
      skippedForming += 1;
      remainingUnitIds.push(u.id);
      continue;
    }
    if (w >= maxTargetWeight) {
      skippedFull += 1;
      remainingUnitIds.push(u.id);
      continue;
    }

    eligible.push(u);
  }

  if (eligible.length < 2) {
    if (skippedFighting > 0) return invalid('Einheit befindet sich im Gefecht', { remainingUnitIds });
    if (skippedForming > 0) return invalid('Einheit formiert sich noch', { remainingUnitIds });
    if (skippedFull > 0) {
      return invalid(
        maxTargetWeight < 4
          ? legioUnlock.reason || 'Forschung erforderlich: Heer Stufe 3 für 4/4-Legion-Merge'
          : 'Maximale Legionsgröße (4/4) bereits erreicht',
        { remainingUnitIds, researchLocked: maxTargetWeight < 4 }
      );
    }
    return invalid('Mindestens zwei verschmelzbare Land-Einheiten erforderlich', { remainingUnitIds });
  }

  // Deterministische Sortierung: größtes Gewicht zuerst, danach kleinste ID (First-Fit Decreasing)
  eligible.sort((a, b) => {
    const wa = typeof a.cohortWeight === 'number' && a.cohortWeight > 0 ? a.cohortWeight : 1;
    const wb = typeof b.cohortWeight === 'number' && b.cohortWeight > 0 ? b.cohortWeight : 1;
    if (wb !== wa) return wb - wa;
    return a.id - b.id;
  });

  /** @type {Set<number>} */
  const usedIds = new Set();
  /** @type {Map<string, number>} */
  const plannedHeroExtraWeight = new Map();
  /** @type {Array<{ targetUnitId: number, sourceUnitIds: number[], totalWeight: number, resultingClass: string | null, combinedHp: number, newMaxHp: number, formationDays: number, requiresPersonalClient: boolean, clientCost: number }>} */
  const merges = [];

  let totalClientCost = 0;
  let usedUnitCount = 0;
  let sawDistanceFailure = false;
  let sawIncompleteWeight = false;
  /** @type {string | null} */
  let firstCandidateFailureReason = null;

  for (let i = 0; i < eligible.length; i++) {
    const target = eligible[i];
    if (usedIds.has(target.id)) continue;

    const targetWeight = typeof target.cohortWeight === 'number' && target.cohortWeight > 0 ? target.cohortWeight : 1;
    const tx = typeof target.currPos?.x === 'number' ? target.currPos.x : target.currentTile?.col ?? 0;
    const ty = typeof target.currPos?.y === 'number' ? target.currPos.y : target.currentTile?.row ?? 0;

    /** @type {any[] | null} */
    let matchedGroupUnits = null;
    /** @type {number[] | null} */
    let matchedSourceIds = null;
    /** @type {ReturnType<typeof getMergePreview> | null} */
    let matchedPreview = null;

    // Nur exakte Zielgrößen (4 = Legion, 2 = Kohorte) zulassen — keine 3/4-Zwischenstufen
    for (let t = 0; t < allowedTargetWeights.length; t++) {
      const goalWeight = allowedTargetWeights[t];
      if (goalWeight <= targetWeight) continue;

      /** @type {any[]} */
      const groupUnits = [target];
      /** @type {number[]} */
      const sourceIds = [];
      /** @type {Set<number>} */
      const tempUsed = new Set([target.id]);
      let currentWeight = targetWeight;
      /** @type {string | null} */
      let groupHeroId = target.heroId ?? null;
      if (groupHeroId === '') groupHeroId = null;

      while (currentWeight < goalWeight) {
        const remainingCapacity = goalWeight - currentWeight;
        let pickedUnit = null;

        for (let j = i + 1; j < eligible.length; j++) {
          const cand = eligible[j];
          if (usedIds.has(cand.id) || tempUsed.has(cand.id)) continue;

          const cw = typeof cand.cohortWeight === 'number' && cand.cohortWeight > 0 ? cand.cohortWeight : 1;
          if (cw > remainingCapacity) continue;

          const cx = typeof cand.currPos?.x === 'number' ? cand.currPos.x : cand.currentTile?.col ?? 0;
          const cy = typeof cand.currPos?.y === 'number' ? cand.currPos.y : cand.currentTile?.row ?? 0;
          const dx = cx - tx;
          const dy = cy - ty;
          if (dx * dx + dy * dy > MERGE_MAX_DIST_SQ) {
            sawDistanceFailure = true;
            continue;
          }

          const candHeroId = cand.heroId ?? null;
          if (candHeroId !== null && candHeroId !== '' && groupHeroId !== null && candHeroId !== groupHeroId) {
            if (!firstCandidateFailureReason) {
              firstCandidateFailureReason = 'Zwei verschiedene Kriegshelden können nicht verschmolzen werden';
            }
            continue;
          }

          pickedUnit = cand;
          break;
        }

        if (!pickedUnit) break;

        tempUsed.add(pickedUnit.id);
        groupUnits.push(pickedUnit);
        sourceIds.push(pickedUnit.id);
        currentWeight += typeof pickedUnit.cohortWeight === 'number' && pickedUnit.cohortWeight > 0
          ? pickedUnit.cohortWeight
          : 1;
        if (groupHeroId === null && pickedUnit.heroId) {
          groupHeroId = pickedUnit.heroId;
        }
      }

      if (currentWeight !== goalWeight || sourceIds.length === 0) {
        if (sourceIds.length > 0) {
          sawIncompleteWeight = true;
        }
        continue;
      }

      const preview = getMergePreview(state, target.id, sourceIds, resolvedFaction);
      if (!preview.valid) {
        if (!firstCandidateFailureReason && preview.reason) {
          firstCandidateFailureReason = preview.reason;
        }
        continue;
      }

      if (groupHeroId !== null) {
        const prevExtra = plannedHeroExtraWeight.get(groupHeroId) || 0;
        if (prevExtra > 0) {
          const heroCheck = canHeroAbsorbMergeWeight(state, groupHeroId, groupUnits, resolvedFaction);
          if (heroCheck.maxCommandWeight > 0 && heroCheck.projectedWeight + prevExtra > heroCheck.maxCommandWeight) {
            if (!firstCandidateFailureReason) {
              firstCandidateFailureReason = `Kommando-Limit (${heroCheck.maxCommandWeight}) überschritten`;
            }
            continue;
          }
        }
      }

      matchedGroupUnits = groupUnits;
      matchedSourceIds = sourceIds;
      matchedPreview = preview;
      break;
    }

    if (matchedGroupUnits && matchedSourceIds && matchedPreview) {
      usedIds.add(target.id);
      for (let k = 0; k < matchedSourceIds.length; k++) {
        usedIds.add(matchedSourceIds[k]);
      }

      /** @type {string | null} */
      let groupHeroId = null;
      for (let k = 0; k < matchedGroupUnits.length; k++) {
        const hId = matchedGroupUnits[k].heroId ?? null;
        if (hId !== null && hId !== '') {
          groupHeroId = hId;
          break;
        }
      }
      if (groupHeroId !== null) {
        let added = 0;
        for (let k = 0; k < matchedGroupUnits.length; k++) {
          if (matchedGroupUnits[k].heroId !== groupHeroId) {
            const uw = typeof matchedGroupUnits[k].cohortWeight === 'number' && matchedGroupUnits[k].cohortWeight > 0
              ? matchedGroupUnits[k].cohortWeight
              : 1;
            added += uw;
          }
        }
        if (added > 0) {
          plannedHeroExtraWeight.set(groupHeroId, (plannedHeroExtraWeight.get(groupHeroId) || 0) + added);
        }
      }

      merges.push({
        targetUnitId: target.id,
        sourceUnitIds: matchedSourceIds,
        totalWeight: matchedPreview.totalWeight,
        resultingClass: matchedPreview.resultingClass,
        combinedHp: matchedPreview.combinedHp,
        newMaxHp: matchedPreview.newMaxHp,
        formationDays: matchedPreview.formationDays,
        requiresPersonalClient: matchedPreview.requiresPersonalClient,
        clientCost: matchedPreview.clientCost,
      });
      totalClientCost += matchedPreview.clientCost;
      usedUnitCount += 1 + matchedSourceIds.length;
    } else {
      usedIds.add(target.id);
      remainingUnitIds.push(target.id);
    }
  }

  if (merges.length === 0) {
    if (firstCandidateFailureReason) {
      return invalid(firstCandidateFailureReason, { remainingUnitIds });
    }
    if (sawDistanceFailure) {
      return invalid('Truppen zu weit voneinander entfernt', { remainingUnitIds });
    }
    if (sawIncompleteWeight) {
      return invalid('Nur vollwertige Einheiten zulässig (Kohorte 2/4 oder Legion 4/4)', { remainingUnitIds });
    }
    return invalid('Ausgewählte Truppen können nicht verschmolzen werden', { remainingUnitIds });
  }

  return {
    valid: true,
    reason: null,
    merges,
    remainingUnitIds,
    totalClientCost,
    requiresPersonalClient: totalClientCost > 0,
    usedUnitCount,
  };
}

/**
 * Prüft O(1) per kleinem Integer-Quadrat, ob (col, row) innerhalb der Patrouillenzone
 * oder des Verfolgungspuffers (buffer Tiles) liegt.
 * @param {import('../units/unitTypes.js').UnitEntity} fleet
 * @param {number} col
 * @param {number} row
 * @param {number} buffer
 */
function isNearPatrolZone(fleet, col, row, buffer) {
  if (!fleet.patrolZone || !fleet.patrolZone.tileKeys) return false;
  const keys = fleet.patrolZone.tileKeys;
  if (keys.has(`${col},${row}`)) return true;

  for (let dr = -buffer; dr <= buffer; dr++) {
    for (let dc = -buffer; dc <= buffer; dc++) {
      if (dc * dc + dr * dr <= buffer * buffer) {
        if (keys.has(`${col + dc},${row + dr}`)) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Vertical-Slice-Spielkreislauf (Schritt 5A: reine 2D-Logik, 100% deterministisch):
 * - Getreide-Karawane (Syrakus -> Ostia) + Grundverbrauch & Hunger-Strafe
 * - Piraten-Korsaren (jagen Karawanen) + Flottillen-Abfang aus Patrouillenzone
 * - Barbaren-Kriegstrupp (Nordgrenze, rückt ab Tag 15 vor) + Landkampf
 * - Simultane Kampfticks alle 5 Basis-Ticks per Mulberry32-PRNG
 * - Alle Cooldowns & Respawns strikt als Integer-Ziel-Ticks (readyAtBaseTick)
 */
export class CampaignModule {
  /**
   * @param {object} params
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../map/mapGrid.js').MapGrid} params.mapGrid
   * @param {import('../units/unitsModule.js').UnitsModule} params.unitsModule
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   * @param {import('../core/prng.js').SeededPRNG} params.prng
   * @param {boolean} [params.spawnCaravan=true]
   * @param {boolean} [params.spawnPirate=true]
   * @param {boolean} [params.spawnBarbarian=true]
   * @param {boolean} [params.spawnCarthage=true]
   * @param {boolean} [params.spawnFrontierRealms] Startheere der Reiche auf der erweiterten Karte (Vorgabe wie spawnCarthage)
   * @param {boolean} [params.spawnItalianRivals=true]
   */
  constructor({
    gameState,
    mapGrid,
    unitsModule,
    eventBus,
    prng,
    spawnCaravan = true,
    spawnPirate = true,
    spawnBarbarian = true,
    spawnCarthage = true,
    spawnFrontierRealms = spawnCarthage,
    spawnItalianRivals = true,
  }) {
    this._gameState = gameState;
    this._mapGrid = mapGrid;
    if (this._gameState?.map && !this._gameState.map.cities && this._mapGrid?.cities) {
      this._gameState.map.cities = this._mapGrid.cities;
    }
    this._unitsModule = unitsModule;
    this._eventBus = eventBus;
    this._prng = prng;
    /** @type {import('../fog/fogOfWar.js').FogOfWarModule | null} */
    this._fogOfWar = null;
    /** @type {import('../core/commandDispatcher.js').CommandDispatcher | null} */
    this._commandDispatcher = null;

    this._currentBaseTick = 0;
    this._nextShipyardOrderId = 1;
    this._nextShipyardFleetNum = 2;
    this._nextBarracksOrderId = 1;
    this._nextLandUnitNum = {
      centuria: 1,
      cohors: 1,
      legio: 2,
    };

    // Integer-Ziel-Ticks für Respawns (-1 = kein Respawn geplant)
    this.respawns = {
      caravanReadyAtTick: -1,
      pirateReadyAtTick: -1,
      barbarianReadyAtTick: -1,
      /** @type {Array<{ readyAtTick: number, spec: { id: number, name: string, faction: string, allegiance: 'senate' | 'personal', type: 'fleet', shipClass: any, shipCount: number } }>} */
      romanQueue: [],
    };

    // Aktive Akteurs-IDs (O(1) Zugriff ohne Array-Suchen)
    /** @type {number | null} */
    this._activeCaravanId = null;
    /** @type {Set<string>} Staaten, die seit der letzten Prüfung eine Stadt verloren haben */
    this._lostCityFactions = new Set();
    /** @type {Map<number, string>} Versorgungsfähre (Einheit) -> Herkunftsstadt */
    this._goldShips = new Map();
    /** @type {number | null} */
    this._activePirateId = null;
    /** @type {number | null} */
    this._activeBarbarianId = null;
    /**
     * Patrouillen-Definitionen karthagischer Land- & See-Einheiten (Zero-GC im Basis-Tick).
     * @type {Array<{ unitId: number, pointA: { col: number, row: number }, pointB: { col: number, row: number }, headingToB: boolean }>}
     */
    this._carthagePatrols = [];
    this._mercenaryCount = 0;

    // Vorallokierte Scratch-Arrays für Kampf-Auswertung (zero-GC im Basis-Tick!)
    /** @type {number[]} */
    this._defeatedIds = [];
    /** @type {Array<import('../units/unitTypes.js').UnitEntity>} */
    this._siegeAttackers = [];

    this._bindEvents();

    // Initiale 2D-Reichsgebiete aus kontrollierten Städten berechnen
    this.recomputeTerritory();

    // Initiale Akteure spawnen (Sizilien-Karawane nur wenn sicilyCaravanUnlocked !== false)
    if (spawnCaravan && this._isSicilyCaravanUnlocked()) this.spawnCaravan();
    if (spawnPirate) this.spawnPirate();
    if (spawnBarbarian) {
      if (this._isBarbarianGraceActive(this._currentBaseTick)) {
        this.respawns.barbarianReadyAtTick = CAMPAIGN_CONFIG.BARBARIAN_GRACE_PERIOD_TICKS;
      } else {
        this.spawnBarbarian();
      }
    }
    if (spawnCarthage) this.spawnCarthageForces();
    if (spawnItalianRivals) this.spawnItalianRivalForces();
    if (spawnFrontierRealms) this.spawnFrontierForces();
  }

  /**
   * Prüft die 500-v.-Chr.-Barbaren-Schonfrist:
   * Keine Barbaren-Spawns/Überfälle in den ersten 45 Spieltagen (450 Basis-Ticks)
   * bzw. solange Rom noch keine erste Heeresaushebung (`armyUnlocked`) durchgeführt hat.
   * @param {number} tick
   * @returns {boolean}
   */
  _isBarbarianGraceActive(tick) {
    if (!isArmyUnlocked(this._gameState, 'rome')) {
      return true;
    }
    if (this._gameState?.campaign?.italyUnified === false) {
      return tick < CAMPAIGN_CONFIG.BARBARIAN_GRACE_PERIOD_TICKS;
    }
    return false;
  }

  /**
   * Verknüpft das FogOfWar-Modul für Sichtbarkeitsprüfung bei manueller Verfolgung.
   * @param {import('../fog/fogOfWar.js').FogOfWarModule | null} fogOfWar
   */
  setFogOfWar(fogOfWar) {
    this._fogOfWar = fogOfWar;
  }

  /**
   * Verknüpft den CommandDispatcher für reguläre KI-Befehle im Tages-Tick.
   * @param {import('../core/commandDispatcher.js').CommandDispatcher | null} dispatcher
   */
  setCommandDispatcher(dispatcher) {
    this._commandDispatcher = dispatcher;
  }

  _bindEvents() {
    this._eventBus.on('politics:crisisResolved', ({ eventId, choice }) => {
      if (eventId === 'messana' && choice.action === 'MESSANA_WAR') this._occupyMessana();
    });
    this._eventBus.on('time:baseTick', (payload) => {
      const tick = payload && typeof payload.tick === 'number' ? payload.tick : this._currentBaseTick + 1;
      this._onBaseTick(tick);
    });

    this._eventBus.on('time:dayTick', () => {
      this._onDayTick();
    });

    this._eventBus.on('politics:autocracyProclaimed', () => {
      this.spawnAutocracyCounterattack();
    });
  }

  /**
   * Löst nach Ausrufung des Prinzipats (ABOLISH_SENATE_AUTHORITY) sofort einen
   * starken republikanischen Gegenangriff aus dem Norden Richtung Rom aus.
   */
  spawnAutocracyCounterattack() {
    const camp = this._mapGrid.getPoi('barbarianCamp');
    const romePoi = this._mapGrid.getPoi('rome');
    if (!camp) return null;

    const rebel = this._unitsModule.spawnUnit({
      name: 'Republikanische Gegenarmee',
      faction: 'barbarians',
      type: 'barbarian',
      col: camp.col,
      row: camp.row,
    });
    rebel.maxHp = 150;
    rebel.hp = 150;
    rebel.attack = 18;
    rebel.civilWar = true; // Heer, kein Räuber: darf Städte erobern/zerstören
    rebel.nextRepathAtTick = this._currentBaseTick;

    if (this._activeBarbarianId === null) {
      this._activeBarbarianId = rebel.id;
    }

    if (romePoi) {
      this._unitsModule.issueMoveOrder(rebel.id, romePoi.col, romePoi.row);
    }

    this._gameState.pushLog(
      'system',
      'Republikanischer Gegenangriff!',
      'Senatstreue Rebellen marschieren aus dem Norden auf Rom!'
    );
    this._eventBus.emit('campaign:autocracyCounterattack', { unitId: rebel.id, name: rebel.name });
    return rebel;
  }

  /** @returns {import('../units/unitTypes.js').UnitEntity | null} */
  getActiveCaravan() {
    return this._activeCaravanId !== null ? this._unitsModule.getUnitById(this._activeCaravanId) : null;
  }

  /** @returns {import('../units/unitTypes.js').UnitEntity | null} */
  getActivePirate() {
    return this._activePirateId !== null ? this._unitsModule.getUnitById(this._activePirateId) : null;
  }

  /** @returns {import('../units/unitTypes.js').UnitEntity | null} */
  getActiveBarbarian() {
    return this._activeBarbarianId !== null ? this._unitsModule.getUnitById(this._activeBarbarianId) : null;
  }

  /**
   * Berechnet die deterministischen 2D-Reichsgebiete neu und aktualisiert `gameState.map.territory`.
   */
  recomputeTerritory() {
    const territory = updateTerritoryState(this._gameState, this._mapGrid);
    if (territory && this._eventBus) {
      this._eventBus.emit('territory:updated', {
        version: territory.version,
        tileCounts: territory.tileCounts,
      });
    }
    return territory;
  }

  /**
   * Sicherer Fallback für Alt-States ohne `campaign.sicilyCaravanUnlocked`:
   * Im Standard-Start 500 v. Chr. explizit `false`, in Alt-States ohne `campaign` `true`.
   * @returns {boolean}
   */
  _isSicilyCaravanUnlocked() {
    const campaign = this._gameState?.campaign;
    if (campaign && typeof campaign.sicilyCaravanUnlocked === 'boolean') {
      return campaign.sicilyCaravanUnlocked;
    }
    return true;
  }

  /**
   * Prüft O(1), ob ein Tile für `'rome'` mindestens erkundet (`>= FOG_EXPLORED`) ist.
   * @param {number} col
   * @param {number} row
   * @returns {boolean}
   */
  _isTileExploredByRome(col, row) {
    if (this._fogOfWar && typeof this._fogOfWar.isTileExplored === 'function') {
      return this._fogOfWar.isTileExplored('rome', col, row);
    }
    const fog = this._gameState?.factions?.rome?.fogOfWar;
    if (!fog || !fog.grid) return false;
    if (col < 0 || row < 0 || col >= fog.cols || row >= fog.rows) return false;
    return fog.grid[row * fog.cols + col] >= 1;
  }

  /**
   * Prüft, ob Rom alle italischen Rivalen-Hauptstädte (`veii`, `bovianum`, `tarentum`) hält oder
   * zerstört hat, und vereint dann Italien (einmalig, auch für bestehende Spielstände).
   * Während der Kampfschleife wartet die Prüfung bis zum Ende desselben Ticks, weil die
   * Auflösung der Staaten Verbände entfernt.
   * @param {number} tick
   * @returns {boolean}
   */
  _checkItalyUnification(tick) {
    const campaign = this._gameState?.campaign;
    if (!campaign || campaign.italyIntegrated === true || this._inCombat) return false;
    if (typeof this._mapGrid?.getCity !== 'function') return false;

    for (let i = 0; i < ITALIAN_RIVAL_CAPITALS.length; i++) {
      const city = this._mapGrid.getCity(ITALIAN_RIVAL_CAPITALS[i]);
      if (!city || (city.faction !== 'rome' && city.razed !== true)) return false;
    }

    campaign.italyUnified = true;
    campaign.italyIntegrated = true;
    this._integrateItaly();

    const toastText = 'Italien geeint! Die italischen Staaten sind in Rom aufgegangen.';
    if (typeof this._gameState.pushLog === 'function') {
      this._gameState.pushLog('system', 'Italien geeint', toastText);
    }
    if (this._eventBus) {
      this._eventBus.emit('campaign:italyUnified', { tick, toastText });
    }
    return true;
  }

  /**
   * Löst die italischen Staaten auf: Hauptstädte werden römische Kernstädte (voller Ertrag, kein
   * Unterhalt, keine Unruhe; zerstörte werden wieder aufgebaut), ihre Verbände lösen sich auf.
   */
  _integrateItaly() {
    const factions = this._gameState.factions;

    for (const factionId of ITALIAN_RIVAL_FACTIONS) {
      const faction = factions[factionId];
      if (!faction) continue;
      faction.dissolved = true;
      faction.isAI = false;
      faction.barracksQueue = [];
      faction.shipyardQueue = [];
      faction.constructionQueue = [];
    }

    for (const city of this._mapGrid.getAllCities()) {
      if (ITALIAN_RIVAL_CAPITALS.includes(city.id)) {
        city.italianCore = true;
        city.razed = false;
        city.rebuildReadyAtTick = -1;
        city.occupied = false;
        city.loyalty = 100;
        city.garrisonHp = city.maxGarrisonHp;
        city.upkeepGoldPerDay = 0;
        city.upkeepGrainPerDay = 0;
        city.revoltRiskDays = 0;
        city.nextCombatAtTick = 0;
        city.respawnReadyAtTick = -1;
        this._setCityOwnership(city, 'rome');
      } else if (ITALIAN_RIVAL_FACTIONS.includes(city.faction)) {
        // Von einem Italiker eroberte fremde Stadt geht an den ursprünglichen Besitzer zurück.
        this._setCityOwnership(city, city.initialFaction);
      }
    }

    this._disbandFactions(ITALIAN_RIVAL_FACTIONS);

    this.recomputeTerritory();
  }

  /**
   * Löst alle Verbände aufgelöster Staaten auf und beendet ihre diplomatischen Beziehungen.
   * @param {readonly string[]} factionIds
   */
  _disbandFactions(factionIds) {
    const factions = this._gameState.factions;
    const removedIds = new Set(
      this._unitsModule.getAllUnits().filter((u) => factionIds.includes(u.faction)).map((u) => u.id)
    );
    for (const id of removedIds) this._unitsModule.removeUnit(id);
    for (const unit of this._unitsModule.getAllUnits()) {
      // Gefechte und Verfolgungen gegen aufgelöste Verbände beenden
      if (unit.combatState === 'fighting') {
        unit.combatState = 'none';
        unit.nextCombatAtTick = 0;
      }
      if (removedIds.has(unit.interceptTargetId)) {
        unit.interceptTargetId = null;
        if (unit.patrolZone) {
          this._unitsModule.resumePatrol(unit.id);
        } else {
          unit.path.length = 0;
          unit.pathIndex = 0;
          unit.state = 'idle';
        }
      }
    }

    const relations = this._gameState.diplomacy?.relations || {};
    for (const rel of Object.values(relations)) {
      if (!factions[rel.factionA]?.dissolved && !factions[rel.factionB]?.dissolved) continue;
      Object.assign(rel, {
        status: 'neutral',
        relation: 0,
        warScore: 0,
        truceUntilBaseTick: 0,
        tributePerDay: 0,
        tributePayer: null,
        casusBelli: null,
        hasCasusBelli: false,
        fabricatingUntilBaseTick: 0,
        giftCooldownUntilBaseTick: 0,
      });
    }
  }

  /** Ein Staat ohne jede Stadt ist vollständig erobert und hört auf zu existieren. */
  _checkEliminatedFactions(tick) {
    if (this._lostCityFactions.size === 0) return;
    const cities = this._mapGrid.getAllCities();
    for (const factionId of this._lostCityFactions) {
      const faction = this._gameState.factions[factionId];
      if (!faction || faction.dissolved || cities.some((c) => c.faction === factionId)) continue;
      faction.dissolved = true;
      faction.isAI = false;
      faction.barracksQueue = [];
      faction.shipyardQueue = [];
      faction.constructionQueue = [];
      this._disbandFactions([factionId]);
      const name = faction.name || factionId;
      this._gameState.pushLog('system', `${name} ausgelöscht`, 'Die letzte Stadt ist gefallen.');
      this._eventBus.emit('campaign:factionEliminated', { factionId, name, tick });
    }
    this._lostCityFactions.clear();
  }

  // --- Versorgungsfähren --------------------------------------------------------------------

  /** Steuern und Ernte von Küstenstädten mit Seehafen reisen per Schiff nach Ostia. */
  _shipsTaxBySea(city) {
    if (!city.portId || city.portId === 'ostiaPort' || city.id === 'rome') return false;
    const port = this._mapGrid.getPort?.(city.portId);
    const ostia = this._mapGrid.getPoi('ostiaPort');
    if (!port || !ostia) return false;
    if (city.hasSeaRouteToRome === undefined) {
      const route = findPathAStar(this._mapGrid, port.col, port.row, ostia.col, ostia.row, 'sea');
      city.hasSeaRouteToRome = route.ok && route.path.length > 0;
    }
    return city.hasSeaRouteToRome;
  }

  _dispatchGoldShips() {
    const ostia = this._mapGrid.getPoi('ostiaPort');
    if (!ostia) return;
    for (const city of this._mapGrid.getAllCities()) {
      if (city.faction !== 'rome' || city.razed || !(city.pendingTradeGold > 0 || city.pendingTradeGrain > 0)) continue;
      city.tradeDays = (city.tradeDays || 0) + 1;
      if (city.tradeDays < CAMPAIGN_CONFIG.GOLD_SHIP_INTERVAL_DAYS) continue;
      if ([...this._goldShips.values()].includes(city.id)) continue;
      const port = this._mapGrid.getPort(city.portId);
      const unit = this._unitsModule.spawnUnit({
        name: `Versorgungsfähre ${city.name}`,
        faction: 'rome',
        type: 'caravan',
        col: port.col,
        row: port.row,
      });
      unit.cargoGold = city.pendingTradeGold || 0;
      unit.cargoGrain = city.pendingTradeGrain || 0;
      city.pendingTradeGold = 0;
    city.pendingTradeGrain = 0;
      city.pendingTradeGrain = 0;
      city.tradeDays = 0;
      this._goldShips.set(unit.id, city.id);
      this._unitsModule.issueMoveOrder(unit.id, ostia.col, ostia.row);
    }
  }

  _checkGoldShips(tick) {
    if (this._goldShips.size === 0) return;
    const ostia = this._mapGrid.getPoi('ostiaPort');
    for (const unitId of this._goldShips.keys()) {
      const unit = this._unitsModule.getUnitById(unitId);
      if (!unit || !unit.alive) {
        this._goldShips.delete(unitId);
        continue;
      }
      const dx = unit.currPos.x - ostia.col;
      const dy = unit.currPos.y - ostia.row;
      if (dx * dx + dy * dy > CAMPAIGN_CONFIG.CARAVAN_ARRIVAL_DIST_SQ) {
        if (unit.state === 'idle') this._unitsModule.issueMoveOrder(unitId, ostia.col, ostia.row);
        continue;
      }
      const gold = unit.cargoGold || 0;
      const grain = unit.cargoGrain || 0;
      const rome = this._gameState.factions.rome;
      const politics = ensureCuriaPolitics(rome);
      if (politics) politics.treasury += gold;
      rome.grain = clamp(
        rome.grain + grain,
        CAMPAIGN_CONFIG.GRAIN_MIN,
        getRomeGrainEconomy(this._gameState, this._mapGrid).maxGrain
      );
      this._goldShips.delete(unitId);
      this._unitsModule.removeUnit(unitId);
      this._gameState.pushLog('system', 'Ladung geliefert', `+${gold} Gold, +${grain} Getreide in Ostia`);
      this._eventBus.emit('politics:curiaUpdated', { factionId: 'rome' });
      this._eventBus.emit('campaign:goldDelivered', { tick, gold, grain });
    }
  }

  /**
   * Übergang Akt II: Sobald `italyUnified === true` UND `syracusePort` für `'rome'`
   * erkundet ist, wird `sicilyCaravanUnlocked = true` gesetzt und die Karawane aktiviert.
   * @param {number} tick
   * @returns {boolean}
   */
  _checkSicilyCaravanUnlock(tick) {
    const campaign = this._gameState?.campaign;
    if (!campaign || campaign.sicilyCaravanUnlocked === true) return false;
    if (campaign.italyUnified !== true) return false;

    const syracusePort = this._mapGrid?.getPoi?.('syracusePort');
    if (!syracusePort) return false;
    if (!this._isTileExploredByRome(syracusePort.col, syracusePort.row)) return false;

    campaign.sicilyCaravanUnlocked = true;
    const toastText = 'Akt II: Sizilien-Seeweg erschlossen – Getreide-Karawane Syrakus–Ostia aktiviert!';
    if (typeof this._gameState.pushLog === 'function') {
      this._gameState.pushLog('system', 'Sizilien-Karawane aktiviert', toastText);
    }
    if (!this.getActiveCaravan()) {
      this.spawnCaravan();
    }
    if (this._eventBus) {
      this._eventBus.emit('campaign:sicilyCaravanUnlocked', { tick, toastText });
    }
    return true;
  }

  /**
   * Sucht deterministisch eine gültige passierbare Land-Kachel nahe einer Stadt,
   * bevorzugt im eigenen Fraktionsgebiet und ohne Doppelbelegung.
   * @param {{ col: number, row: number }} city
   * @param {string} factionId
   * @param {Set<string>} usedKeys
   * @returns {{ col: number, row: number } | null}
   */
  _findRivalSpawnLandTile(city, factionId, usedKeys) {
    if (!this._mapGrid) return null;
    const baseCol = Math.round(city.col);
    const baseRow = Math.round(city.row);

    const isUsable = (c, r, requireOwnTerritory) => {
      if (!this._mapGrid.isPassable(c, r, 'land')) return false;
      const key = `${c},${r}`;
      if (usedKeys.has(key)) return false;
      if (requireOwnTerritory) {
        const owner = getTileOwnerFaction(this._gameState, c, r);
        if (owner && owner !== factionId) return false;
      }
      return true;
    };

    if (isUsable(baseCol, baseRow, false)) {
      return { col: baseCol, row: baseRow };
    }

    for (let pass = 0; pass < 2; pass++) {
      const requireOwn = pass === 0;
      for (let radius = 1; radius <= 5; radius++) {
        for (let dr = -radius; dr <= radius; dr++) {
          for (let dc = -radius; dc <= radius; dc++) {
            if (Math.abs(dc) !== radius && Math.abs(dr) !== radius) continue;
            const c = baseCol + dc;
            const r = baseRow + dr;
            if (isUsable(c, r, requireOwn)) {
              return { col: c, row: r };
            }
          }
        }
      }
    }

    if (this._mapGrid.isPassable(baseCol, baseRow, 'land')) {
      return { col: baseCol, row: baseRow };
    }
    return null;
  }

  /**
   * Spawnt lokale Streitkräfte der drei italischen Rivalen-Reiche (`etruscans`, `samnites`, `magna_graecia`)
   * zum 500-v.-Chr.-Start mit je 1–2 kleinen Start-Verbänden (`centuria` bzw. `cohors`)
   * auf gültigen passierbaren Land-Tiles in ihrem Gebiet.
   */
  spawnItalianRivalForces() {
    if (typeof this._mapGrid?.getCity !== 'function') return [];

    /** @type {Array<{ cityId: string, faction: string, units: Array<{ name: string, landClass: 'centuria' | 'cohors' }> }>} */
    const specs = [
      {
        cityId: 'veii',
        faction: 'etruscans',
        units: [
          { name: 'Etruskisches Aufgebot I', landClass: 'centuria' },
        ],
      },
      {
        cityId: 'bovianum',
        faction: 'samnites',
        units: [
          { name: 'Samnitische Bergkrieger', landClass: 'centuria' },
        ],
      },
      {
        cityId: 'tarentum',
        faction: 'magna_graecia',
        units: [
          { name: 'Tarentinische Vorhut', landClass: 'centuria' },
        ],
      },
    ];
    return this._spawnRealmForces(specs);
  }

  /** Startheere der Reiche auf der erweiterten Karte (Osten, Westen, Norden). */
  spawnFrontierForces() {
    if (typeof this._mapGrid?.getCity !== 'function') return [];
    return this._spawnRealmForces([
      { cityId: 'pella', faction: 'macedon', units: [{ name: 'Phalanx von Pella', landClass: 'cohors' }] },
      { cityId: 'amphipolis', faction: 'macedon', units: [{ name: 'Thrakische Grenzwache', landClass: 'centuria' }] },
      { cityId: 'athens', faction: 'hellas', units: [{ name: 'Attische Hopliten', landClass: 'centuria' }] },
      { cityId: 'sparta', faction: 'hellas', units: [{ name: 'Spartiaten', landClass: 'cohors' }] },
      { cityId: 'korinth', faction: 'hellas', units: [{ name: 'Korinthisches Aufgebot', landClass: 'centuria' }] },
      { cityId: 'thebai', faction: 'hellas', units: [{ name: 'Heilige Schar', landClass: 'cohors' }] },
      { cityId: 'larissa', faction: 'macedon', units: [{ name: 'Thessalische Schar', landClass: 'centuria' }] },
      { cityId: 'alexandria', faction: 'egypt', units: [{ name: 'Garde von Alexandria', landClass: 'cohors' }] },
      { cityId: 'cyrene', faction: 'egypt', units: [{ name: 'Kyrenische Schar', landClass: 'centuria' }] },
      { cityId: 'memphis', faction: 'egypt', units: [{ name: 'Makedonische Siedler von Memphis', landClass: 'centuria' }] },
      { cityId: 'antioch', faction: 'seleucids', units: [{ name: 'Syrisches Feldheer', landClass: 'cohors' }] },
      { cityId: 'ephesus', faction: 'seleucids', units: [{ name: 'Ionisches Aufgebot', landClass: 'centuria' }] },
      { cityId: 'gergovia', faction: 'gauls', units: [{ name: 'Arverner Heerbann', landClass: 'cohors' }] },
      { cityId: 'tolosa', faction: 'gauls', units: [{ name: 'Krieger der Volker', landClass: 'centuria' }] },
      { cityId: 'numantia', faction: 'celtiberians', units: [{ name: 'Aufgebot von Numantia', landClass: 'cohors' }] },
      { cityId: 'tarraco', faction: 'iberians', units: [{ name: 'Iberische Schildträger', landClass: 'centuria' }] },
      { cityId: 'corduba', faction: 'iberians', units: [{ name: 'Turdetanische Schar', landClass: 'centuria' }] },
      { cityId: 'olisipo', faction: 'lusitanians', units: [{ name: 'Lusitanische Krieger', landClass: 'cohors' }] },
      { cityId: 'lutetia', faction: 'gauls', units: [{ name: 'Krieger der Parisii', landClass: 'centuria' }] },
      ...NORTHERN_REALMS.map((r) => ({ cityId: r.capitalId, faction: r.id, units: [{ name: r.army, landClass: /** @type {const} */ ('cohors') }] })),
    ]);
  }

  /** @param {Array<{ cityId: string, faction: string, units: Array<{ name: string, landClass: 'centuria' | 'cohors' }> }>} specs */
  _spawnRealmForces(specs) {
    /** @type {import('../units/unitTypes.js').UnitEntity[]} */
    const spawned = [];
    const usedKeys = new Set();

    for (let i = 0; i < specs.length; i++) {
      const s = specs[i];
      const city = this._mapGrid.getCity(s.cityId);
      if (!city || city.faction !== s.faction || city.razed) continue;

      for (let u = 0; u < s.units.length; u++) {
        const uSpec = s.units[u];
        const tile = this._findRivalSpawnLandTile(city, s.faction, usedKeys);
        if (!tile) continue;
        usedKeys.add(`${tile.col},${tile.row}`);

        const unit = this._unitsModule.spawnUnit({
          name: uSpec.name,
          faction: s.faction,
          type: landArmyTypeOf(s.faction),
          landClass: uSpec.landClass,
          col: tile.col,
          row: tile.row,
        });
        spawned.push(unit);
      }
    }
    return spawned;
  }

  /**
   * Spawnt eine römische Getreide-Karawane in Syrakus und plant automatisch die A*-Route nach Ostia.
   * Solange `sicilyCaravanUnlocked === false`, spawnt keine Karawane.
   */
  spawnCaravan() {
    if (!this._isSicilyCaravanUnlocked()) return null;
    const syracuse = this._mapGrid.getPoi('syracusePort');
    const ostia = this._mapGrid.getPoi('ostiaPort');
    if (!syracuse || !ostia) return null;

    const unit = this._unitsModule.spawnUnit({
      name: 'Getreide-Karawane',
      faction: 'rome',
      type: 'caravan',
      col: syracuse.col,
      row: syracuse.row,
    });
    this._activeCaravanId = unit.id;
    this.respawns.caravanReadyAtTick = -1;

    this._unitsModule.issueMoveOrder(unit.id, ostia.col, ostia.row);
    return unit;
  }

  /**
   * Spawnt Piraten-Korsaren an der Piratenbucht.
   */
  spawnPirate() {
    const cove = this._mapGrid.getPoi('pirateCove');
    if (!cove) return null;

    const unit = this._unitsModule.spawnUnit({
      name: 'Piraten-Korsaren',
      faction: 'pirates',
      type: 'pirate',
      col: cove.col,
      row: cove.row,
    });
    this._activePirateId = unit.id;
    this.respawns.pirateReadyAtTick = -1;
    unit.nextRepathAtTick = this._currentBaseTick;
    return unit;
  }

  /**
   * Spawnt den Barbaren-Kriegstrupp am Norditalien-Lager nahe der Alpen-Pässe.
   * Frühe Nord-Plünderer (vor Einigung Italiens) spawnen maximal in `centuria`-Stärke.
   */
  spawnBarbarian() {
    const camp = this._mapGrid.getPoi('barbarianCamp');
    if (!camp) return null;

    const isEarlyRaider = this._gameState?.campaign?.italyUnified === false;
    const unit = this._unitsModule.spawnUnit({
      name: isEarlyRaider ? 'Nord-Plünderer' : 'Barbaren-Kriegstrupp',
      faction: 'barbarians',
      type: 'barbarian',
      landClass: isEarlyRaider ? 'centuria' : undefined,
      col: camp.col,
      row: camp.row,
    });
    this._activeBarbarianId = unit.id;
    this.respawns.barbarianReadyAtTick = -1;
    unit.nextRepathAtTick = Math.max(
      this._currentBaseTick,
      isEarlyRaider ? CAMPAIGN_CONFIG.BARBARIAN_GRACE_PERIOD_TICKS : 150
    );
    return unit;
  }

  /**
   * Spawnt stationierte & patrouillierende karthagische Streitkräfte auf geprüften
   * nordafrikanischen Stadt-, Lager- und Seehafen-Koordinaten (Karthago, Kap Bon, Kothon).
   */
  spawnCarthageForces() {
    if (typeof this._mapGrid.getCity !== 'function' || typeof this._mapGrid.getPort !== 'function') {
      return [];
    }

    const carthage = this._mapGrid.getCity('carthage');
    const utica = this._mapGrid.getCity('utica');
    const capBonCamp = this._mapGrid.getCity('capBonCamp');
    const numidianCamp = this._mapGrid.getCity('numidianCamp');
    const kothon = this._mapGrid.getPort('kothon');
    const uticaPort = this._mapGrid.getPort('uticaPort');

    /** @type {import('../units/unitTypes.js').UnitEntity[]} */
    const spawned = [];

    if (carthage) {
      const garrison = this._unitsModule.spawnUnit({
        name: 'Punische Hauptarmee',
        faction: 'carthage',
        type: 'carthageArmy',
        col: carthage.col,
        row: carthage.row,
      });
      garrison.nextRepathAtTick = this._currentBaseTick + 20;
      spawned.push(garrison);
      if (utica) {
        this._carthagePatrols.push({
          unitId: garrison.id,
          pointA: { col: carthage.col, row: carthage.row },
          pointB: { col: utica.col, row: utica.row },
          headingToB: true,
        });
      }
    }

    if (capBonCamp) {
      const campForce = this._unitsModule.spawnUnit({
        name: 'Feldheer Kap Bon',
        faction: 'carthage',
        type: 'carthageArmy',
        col: capBonCamp.col,
        row: capBonCamp.row,
      });
      campForce.nextRepathAtTick = this._currentBaseTick + 35;
      spawned.push(campForce);
      if (numidianCamp) {
        this._carthagePatrols.push({
          unitId: campForce.id,
          pointA: { col: capBonCamp.col, row: capBonCamp.row },
          pointB: { col: numidianCamp.col, row: numidianCamp.row },
          headingToB: true,
        });
      }
    }

    if (kothon) {
      const punicFleet = this._unitsModule.spawnUnit({
        name: 'Kothon-Kriegsflotte',
        faction: 'carthage',
        type: 'carthageFleet',
        shipClass: 'quinquereme',
        shipCount: 2,
        col: kothon.col,
        row: kothon.row,
      });
      punicFleet.nextRepathAtTick = this._currentBaseTick + 15;
      spawned.push(punicFleet);
      if (uticaPort) {
        this._carthagePatrols.push({
          unitId: punicFleet.id,
          pointA: { col: kothon.col, row: kothon.row },
          pointB: { col: uticaPort.col, row: uticaPort.row },
          headingToB: true,
        });
      }
    }

    return spawned;
  }

  /**
   * Liefert alle lebenden Einheiten der Fraktion 'carthage'.
   */
  getCarthageUnits() {
    const all = this._unitsModule.getAllUnits();
    /** @type {import('../units/unitTypes.js').UnitEntity[]} */
    const result = [];
    for (let i = 0; i < all.length; i++) {
      const u = all[i];
      if (u.alive && u.faction === 'carthage') result.push(u);
    }
    return result;
  }

  /**
   * Deterministische Patrouillen-KI für karthagische Land- & See-Einheiten im Golf von Tunis & Hinterland.
   * Nutzt strikt Integer-Ziel-Ticks (nextRepathAtTick) und vermeidet Allokationen im Basis-Tick.
   * @param {number} tick
   */
  _updateCarthageAI(tick) {
    const cities = typeof this._mapGrid.getAllCities === 'function' ? this._mapGrid.getAllCities() : null;
    const units = this._unitsModule.getAllUnits();

    for (let i = 0; i < this._carthagePatrols.length; i++) {
      const entry = this._carthagePatrols[i];
      const unit = this._unitsModule.getUnitById(entry.unitId);
      if (!unit || !unit.alive) continue;
      if (unit.combatState === 'fighting') continue;
      if (unit.aiRepairing || unit.raidTargetId) continue;
      if (tick < unit.nextRepathAtTick) continue;

      if (unit.state === 'idle') {
        // Schutzpflicht: Unbewachte, von Rom besetzte punische Städte/Lager gezielt zurückerobern
        let recaptureTarget = null;
        if (unit.domain === 'land' && cities) {
          let bestDistSq = Infinity;
          for (let c = 0; c < cities.length; c++) {
            const city = cities[c];
            if (city.initialFaction !== 'carthage' || city.faction !== 'rome' || !city.occupied || city.razed) {
              continue;
            }
            if (this._hasRomanLandGuardNear(city, units, CAMPAIGN_CONFIG.OCCUPY_ORDER_RADIUS_SQ)) {
              continue;
            }
            const dx = city.col - unit.currPos.x;
            const dy = city.row - unit.currPos.y;
            const dSq = dx * dx + dy * dy;
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              recaptureTarget = city;
            }
          }
        }

        if (recaptureTarget) {
          this._unitsModule.issueMoveOrder(unit.id, recaptureTarget.col, recaptureTarget.row);
          unit.nextRepathAtTick = tick + CAMPAIGN_CONFIG.CARTHAGE_REPATH_TICKS;
          continue;
        }

        const target = entry.headingToB ? entry.pointB : entry.pointA;
        if (unit.currentTile.col === target.col && unit.currentTile.row === target.row) {
          entry.headingToB = !entry.headingToB;
        }
        const nextTarget = entry.headingToB ? entry.pointB : entry.pointA;
        this._unitsModule.issueMoveOrder(unit.id, nextTarget.col, nextTarget.row);
        entry.headingToB = !entry.headingToB;
        unit.nextRepathAtTick = tick + CAMPAIGN_CONFIG.CARTHAGE_REPATH_TICKS;
      } else {
        unit.nextRepathAtTick = tick + CAMPAIGN_CONFIG.CARTHAGE_REPATH_TICKS;
      }
    }
  }

  /**
   * Löst eine Hafen-ID (z. B. 'ostiaPort', 'portusOstiae' oder eroberte Küstenhäfen)
   * auf ein validiertes, passierbares See-Tile im Besitz der Fraktion auf.
   * @param {string} factionId
   * @param {string} [portId='ostiaPort']
   * @returns {{ id: string, portId: string, name: string, col: number, row: number } | null}
   */
  _resolveShipyardPort(factionId, portId = 'ostiaPort') {
    const requestedId = typeof portId === 'string' && portId ? portId : 'ostiaPort';
    let port = typeof this._mapGrid.getPort === 'function' ? this._mapGrid.getPort(requestedId) : null;

    if (!port && typeof this._mapGrid.getAllPorts === 'function') {
      const allPorts = this._mapGrid.getAllPorts();
      for (let i = 0; i < allPorts.length; i++) {
        if (allPorts[i].poiId === requestedId) {
          port = allPorts[i];
          break;
        }
      }
    }

    if (port) {
      if (port.faction !== factionId) {
        return null;
      }
      if (!this._mapGrid.isPassable(port.col, port.row, 'sea')) {
        return null;
      }
      return {
        id: port.id,
        portId: requestedId,
        name: port.name,
        col: port.col,
        row: port.row,
      };
    }

    // Fallback für POI 'ostiaPort' bei minimalen Test-Setups
    if (factionId === 'rome' && requestedId === 'ostiaPort') {
      const poi = this._mapGrid.getPoi('ostiaPort');
      if (poi && this._mapGrid.isPassable(poi.col, poi.row, 'sea')) {
        return {
          id: 'ostiaPort',
          portId: 'ostiaPort',
          name: poi.name || 'Hafen von Ostia',
          col: poi.col,
          row: poi.row,
        };
      }
    }

    return null;
  }

  /**
   * Erster befahrbarer Hafen im Besitz der Fraktion (oder `null`).
   * @param {string} factionId
   */
  _findOwnPort(factionId) {
    const ports = this._mapGrid.getPortsByFaction?.(factionId) || [];
    return ports.find((p) => this._mapGrid.isPassable(p.col, p.row, 'sea')) || null;
  }

  /**
   * Legt einen deterministischen Schiffbau-Auftrag in `factions[faction].shipyardQueue` an.
   *
   * @param {object} params
   * @param {string} [params.faction='rome']
   * @param {string} [params.portId='ostiaPort']
   * @param {import('../units/unitTypes.js').ShipClassKey | string} params.shipClass
   */
  enqueueShipBuild({ faction = 'rome', portId = 'ostiaPort', shipClass }) {
    const factionObj = this._gameState.factions[faction];
    if (!factionObj) {
      return { ok: false, reason: 'Ungültige Fraktion' };
    }

    if (isDemilitarized(this._gameState, faction, this._currentBaseTick)) {
      return { ok: false, reason: 'Kriegsverbot: keine Rüstung erlaubt' };
    }

    const spec = SHIP_CLASSES[/** @type {import('../units/unitTypes.js').ShipClassKey} */ (shipClass)];
    if (!spec || spec.isPoolOnly) {
      return { ok: false, reason: 'Ungültige Schiffsklasse' };
    }

    const resolvedPort = this._resolveShipyardPort(faction, portId);
    if (!resolvedPort) {
      return { ok: false, reason: 'Ungültiger Hafen' };
    }

    const politics = ensureCuriaPolitics(factionObj);
    const researchBonuses = getResearchBonuses(this._gameState, faction);
    const cost = Math.max(1, Math.round(spec.buildCost * researchBonuses.shipCostMult));
    const buildTicks = Math.max(10, Math.round(spec.buildTicks * researchBonuses.shipBuildTimeMult));
    if (!politics || politics.treasury < cost) {
      return {
        ok: false,
        reason: 'Nicht genug Gold',
        requiredGold: cost,
        treasury: politics ? politics.treasury : 0,
      };
    }

    politics.treasury = Math.max(0, Math.round(politics.treasury - cost));

    if (!Array.isArray(factionObj.shipyardQueue)) {
      factionObj.shipyardQueue = [];
    }
    const queue = factionObj.shipyardQueue;

    let lastReadyAtTick = -1;
    for (let i = 0; i < queue.length; i++) {
      const existing = queue[i];
      if (existing.resolvedPortId === resolvedPort.id && existing.readyAtBaseTick > lastReadyAtTick) {
        lastReadyAtTick = existing.readyAtBaseTick;
      }
    }

    const baseStartTick =
      lastReadyAtTick >= this._currentBaseTick ? lastReadyAtTick : this._currentBaseTick;
    const readyAtBaseTick = baseStartTick + buildTicks;

    const order = {
      id: this._nextShipyardOrderId++,
      faction,
      portId: resolvedPort.portId,
      resolvedPortId: resolvedPort.id,
      portName: resolvedPort.name,
      shipClass: spec.key,
      label: spec.label,
      buildCost: cost,
      buildTicks,
      startedAtBaseTick: this._currentBaseTick,
      readyAtBaseTick,
      col: resolvedPort.col,
      row: resolvedPort.row,
    };

    queue.push(order);

    this._eventBus.emit('shipyard:queued', { faction, order, treasury: politics.treasury });
    this._eventBus.emit('politics:curiaUpdated', { factionId: faction, treasury: politics.treasury });

    return {
      ok: true,
      order,
      treasury: politics.treasury,
    };
  }

  /**
   * Verarbeitet fällige Werft-Aufträge deterministisch im Basis-Tick (zero-GC bei leerer/wartender Queue).
   * @param {number} tick
   */
  _processShipyardQueue(tick) {
    const rome = this._gameState.factions.rome;
    if (!rome || !Array.isArray(rome.shipyardQueue) || rome.shipyardQueue.length === 0) {
      return;
    }

    const queue = rome.shipyardQueue;
    for (let i = 0; i < queue.length; ) {
      const order = queue[i];
      if (tick < order.readyAtBaseTick) {
        i += 1;
        continue;
      }

      queue.splice(i, 1);

      const spec = SHIP_CLASSES[/** @type {import('../units/unitTypes.js').ShipClassKey} */ (order.shipClass)];
      if (!spec || spec.isPoolOnly) continue;

      // Hafen inzwischen verloren: auf einen eigenen ausweichen, nie im fremden Hafen spawnen
      const resolvedPort =
        this._resolveShipyardPort(order.faction, order.portId) || this._findOwnPort(order.faction);
      if (!resolvedPort) continue;
      const spawnCol = resolvedPort.col;
      const spawnRow = resolvedPort.row;

      const fleetNum = toRomanNumeral(this._nextShipyardFleetNum++);
      const unit = this._unitsModule.spawnUnit({
        name: `Classis ${fleetNum} (${spec.label})`,
        faction: order.faction,
        allegiance: 'senate',
        type: 'fleet',
        shipClass: spec.key,
        shipCount: 1,
        col: spawnCol,
        row: spawnRow,
      });

      unit.prevPos.x = unit.currPos.x;
      unit.prevPos.y = unit.currPos.y;
      unit.state = 'idle';
      unit.fogDirty = true;

      if (rome.fogOfWar) {
        rome.fogOfWar.fogDirty = true;
      }

      this._eventBus.emit('shipyard:completed', {
        faction: order.faction,
        order,
        unit,
      });
    }
  }

  /**
   * Löst eine Stadt-ID ('rome' oder eroberte, nicht zerstörte Stadt der Fraktion)
   * auf ein validiertes, passierbares Land-Tile auf.
   * @param {string} factionId
   * @param {string} [cityId='rome']
   * @returns {{ id: string, cityId: string, name: string, col: number, row: number } | null}
   */
  _resolveBarracksCity(factionId, cityId = 'rome') {
    const requestedId = typeof cityId === 'string' && cityId ? cityId : 'rome';
    const city = typeof this._mapGrid.getCity === 'function' ? this._mapGrid.getCity(requestedId) : null;

    if (city) {
      if (city.faction !== factionId || city.razed || city.type === 'camp') {
        return null;
      }
      if (!this._mapGrid.isPassable(city.col, city.row, 'land')) {
        return null;
      }
      return {
        id: city.id,
        cityId: requestedId,
        name: city.name,
        col: city.col,
        row: city.row,
      };
    }

    // Fallback für POI 'rome' bei minimalen Test-Setups
    if (factionId === 'rome' && requestedId === 'rome') {
      const poi = this._mapGrid.getPoi('rome');
      if (poi && this._mapGrid.isPassable(poi.col, poi.row, 'land')) {
        return {
          id: 'rome',
          cityId: 'rome',
          name: poi.name || 'Rom',
          col: poi.col,
          row: poi.row,
        };
      }
    }

    return null;
  }

  /**
   * Legt einen deterministischen Land-Aushebungsauftrag in `factions[faction].barracksQueue` an.
   *
   * @param {object} params
   * @param {string} [params.faction='rome']
   * @param {string} [params.cityId='rome']
   * @param {import('../units/unitTypes.js').LandClassKey | string} params.landClass
   * @param {'senate' | 'personal'} [params.allegiance='senate']
   */
  enqueueLandUnitBuild({ faction = 'rome', cityId = 'rome', landClass, allegiance = 'senate' }) {
    const factionObj = this._gameState.factions[faction];
    if (!factionObj) {
      return { ok: false, reason: 'Ungültige Fraktion' };
    }

    if (!isArmyUnlocked(this._gameState, faction)) {
      return {
        ok: false,
        reason: 'Heeresaushebung (Dilectus) im Senat erforderlich',
        armyLocked: true,
      };
    }

    if (isDemilitarized(this._gameState, faction, this._currentBaseTick)) {
      return { ok: false, reason: 'Kriegsverbot: keine Rüstung erlaubt' };
    }

    const spec = LAND_CLASSES[/** @type {import('../units/unitTypes.js').LandClassKey} */ (landClass)];
    if (!spec) {
      return { ok: false, reason: 'Ungültige Land-Truppenklasse' };
    }

    const resolvedCity = this._resolveBarracksCity(faction, cityId);
    if (!resolvedCity) {
      return { ok: false, reason: 'Ungültige Stadt' };
    }

    /** @type {'senate' | 'personal'} */
    const resolvedAllegiance = allegiance === 'personal' ? 'personal' : 'senate';
    const politics = ensureCuriaPolitics(factionObj);
    const curia = computeCuriaSeats(politics);

    if (
      spec.requiresMandate === true &&
      politics &&
      politics.senateMode === 'republic' &&
      resolvedAllegiance !== 'personal' &&
      curia.loyalSeats < 16
    ) {
      return {
        ok: false,
        reason: 'Senatsmehrheit für volle Legion erforderlich',
        loyalSeats: curia.loyalSeats,
        requiredSeats: 16,
      };
    }

    let personalSurcharge = 0;
    let optimatesPenalty = 0;
    if (resolvedAllegiance === 'personal') {
      if (spec.key === 'legio') {
        personalSurcharge = 40;
        optimatesPenalty = 6;
      } else if (spec.key === 'cohors') {
        personalSurcharge = 25;
        optimatesPenalty = 3;
      } else {
        personalSurcharge = 15;
        optimatesPenalty = 3;
      }
    }

    const baseCost = getLandRecruitCost(
      this._mapGrid,
      this._mapGrid.getCity?.(resolvedCity.id),
      faction,
      spec.buildCost
    );
    const totalCost = baseCost + personalSurcharge;
    if (!politics || politics.treasury < totalCost) {
      return {
        ok: false,
        reason: 'Nicht genug Gold',
        requiredGold: totalCost,
        treasury: politics ? politics.treasury : 0,
      };
    }

    politics.treasury = Math.max(0, Math.round(politics.treasury - totalCost));
    if (optimatesPenalty > 0) {
      politics.factions.optimates = clamp(politics.factions.optimates - optimatesPenalty, 0, 100);
      syncSenateFromCuria(factionObj);
    }

    if (!Array.isArray(factionObj.barracksQueue)) {
      factionObj.barracksQueue = [];
    }
    const queue = factionObj.barracksQueue;

    let lastReadyAtTick = -1;
    for (let i = 0; i < queue.length; i++) {
      const existing = queue[i];
      if (existing.resolvedCityId === resolvedCity.id && existing.readyAtBaseTick > lastReadyAtTick) {
        lastReadyAtTick = existing.readyAtBaseTick;
      }
    }

    const effectiveBuildTicks = getCityRecruitTicks(
      this._gameState,
      resolvedCity.id,
      spec.buildTicks,
      this._mapGrid
    );
    const baseStartTick =
      lastReadyAtTick >= this._currentBaseTick ? lastReadyAtTick : this._currentBaseTick;
    const readyAtBaseTick = baseStartTick + effectiveBuildTicks;

    const order = {
      id: this._nextBarracksOrderId++,
      faction,
      cityId: resolvedCity.cityId,
      resolvedCityId: resolvedCity.id,
      cityName: resolvedCity.name,
      landClass: spec.key,
      label: spec.label,
      allegiance: resolvedAllegiance,
      buildCost: totalCost,
      baseBuildCost: baseCost,
      personalSurcharge,
      buildTicks: effectiveBuildTicks,
      startedAtBaseTick: this._currentBaseTick,
      readyAtBaseTick,
      col: resolvedCity.col,
      row: resolvedCity.row,
    };

    queue.push(order);

    this._eventBus.emit('barracks:queued', { faction, order, treasury: politics.treasury });
    this._eventBus.emit('politics:curiaUpdated', { factionId: faction, treasury: politics.treasury });

    return {
      ok: true,
      order,
      treasury: politics.treasury,
    };
  }

  /**
   * Reiht einen Gebäude-Ausbauauftrag in `factions[faction].constructionQueue` ein.
   *
   * @param {object} params
   * @param {string} [params.faction='rome']
   * @param {string} [params.cityId='rome']
   * @param {string} params.buildingId
   */
  enqueueBuildingConstruction({ faction = 'rome', cityId = 'rome', buildingId }) {
    return enqueueBuildingConstruction(this._gameState, {
      faction,
      cityId,
      buildingId,
      currentBaseTick: this._currentBaseTick,
      mapGrid: this._mapGrid,
      eventBus: this._eventBus,
    });
  }

  /**
   * Verarbeitet fällige Kasernen-Aufträge aller Fraktionen deterministisch im Basis-Tick (zero-GC bei leerer/wartender Queue).
   * @param {number} tick
   */
  _processBarracksQueue(tick) {
    const factions = this._gameState?.factions;
    if (!factions || typeof factions !== 'object') {
      return;
    }

    for (const factionId in factions) {
      const factionObj = factions[factionId];
      if (!factionObj || !Array.isArray(factionObj.barracksQueue) || factionObj.barracksQueue.length === 0) {
        continue;
      }

      const queue = factionObj.barracksQueue;
      for (let i = 0; i < queue.length; ) {
        const order = queue[i];
        if (tick < order.readyAtBaseTick) {
          i += 1;
          continue;
        }

        queue.splice(i, 1);

        const spec = LAND_CLASSES[/** @type {import('../units/unitTypes.js').LandClassKey} */ (order.landClass)];
        if (!spec) continue;

        const resolvedCity = this._resolveBarracksCity(order.faction, order.cityId);
        const spawnCol = resolvedCity ? resolvedCity.col : order.col;
        const spawnRow = resolvedCity ? resolvedCity.row : order.row;
        if (!this._mapGrid.isPassable(spawnCol, spawnRow, 'land')) continue;

        const unitType = landArmyTypeOf(order.faction);

        const unit = this._unitsModule.spawnUnit({
          name: this._allocateNextLandUnitName(spec.key),
          faction: order.faction,
          allegiance: order.allegiance === 'personal' ? 'personal' : 'senate',
          type: unitType,
          landClass: spec.key,
          heroId: null,
          col: spawnCol,
          row: spawnRow,
        });

        unit.prevPos.x = unit.currPos.x;
        unit.prevPos.y = unit.currPos.y;
        unit.state = 'idle';
        unit.fogDirty = true;
        unit.heroId = unit.heroId ?? null;

        if (factionObj.fogOfWar) {
          factionObj.fogOfWar.fogDirty = true;
        }

        if (order.faction !== 'rome' && typeof this._gameState.pushDevEventLog === 'function') {
          this._gameState.pushDevEventLog({
            faction: order.faction,
            kind: 'recruit',
            text: `${unit.name} in ${order.cityName || order.cityId} ausgehoben`,
            day: Math.floor(this._gameState?.units?.dayTicksProcessed || tick / 10),
          });
        }

        this._eventBus.emit('barracks:completed', {
          faction: order.faction,
          order,
          unit,
        });
      }
    }
  }

  /**
   * Vergibt deterministisch den nächsten freien römischen Verbandsnamen
   * (z. B. "Centuria I", "Cohors II", "Legio II") ohne Kollision mit bestehenden Einheiten.
   * @param {import('../units/unitTypes.js').LandClassKey} landClass
   * @returns {string}
   */
  _allocateNextLandUnitName(landClass) {
    const prefix =
      landClass === 'centuria' ? 'Centuria' : landClass === 'cohors' ? 'Cohors' : 'Legio';
    const units = this._unitsModule.getAllUnits();
    let num = this._nextLandUnitNum[landClass] || 1;

    // Sicherstellen, dass kein bereits vergebener Name (inkl. z. B. "Legio I Italica") doppelt entsteht
    for (let guard = 0; guard < 1000; guard++) {
      const candidate = `${prefix} ${toRomanNumeral(num)}`;
      let taken = false;
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (!u || !u.alive) continue;
        if (u.name === candidate || u.name.startsWith(`${candidate} `)) {
          taken = true;
          break;
        }
      }
      num += 1;
      if (!taken) {
        this._nextLandUnitNum[landClass] = num;
        return candidate;
      }
    }

    this._nextLandUnitNum[landClass] = num;
    return `${prefix} ${toRomanNumeral(num - 1)}`;
  }

  /**
   * Verschmilzt kleine römische Land-Trupps zu einer Kohorte (2/4 oder 3/4) oder Legion (4/4)
   * ohne Masse-/Heilungs-/Unterhalts-Exploit.
   *
   * @param {object} params
   * @param {string} [params.faction='rome']
   * @param {number} params.targetUnitId
   * @param {number[]} params.sourceUnitIds
   * @param {'senate' | 'personal'} [params.allegiance]
   */
  mergeUnits({ faction = 'rome', targetUnitId, sourceUnitIds, allegiance }) {
    const factionObj = this._gameState?.factions?.[faction];
    if (!factionObj) {
      return { ok: false, reason: 'Ungültige Fraktion' };
    }

    if (!isArmyUnlocked(this._gameState, faction)) {
      return {
        ok: false,
        reason: 'Heeresaushebung (Dilectus) im Senat erforderlich',
        armyLocked: true,
      };
    }

    const preview = getMergePreview(this._gameState, targetUnitId, sourceUnitIds, faction);
    if (!preview.valid) {
      return { ok: false, reason: preview.reason || 'Verschmelzen nicht möglich' };
    }

    const targetUnit = this._unitsModule.getUnitById(targetUnitId);
    if (!targetUnit) {
      return { ok: false, reason: 'Ungültige Land-Einheit' };
    }

    /** @type {Array<import('../units/unitTypes.js').UnitEntity>} */
    const participants = [targetUnit];
    for (let i = 0; i < sourceUnitIds.length; i++) {
      const src = this._unitsModule.getUnitById(sourceUnitIds[i]);
      if (!src) {
        return { ok: false, reason: 'Ungültige Land-Einheit' };
      }
      participants.push(src);
    }

    let hasPersonal = false;
    /** @type {string | null} */
    let preservedHeroId = null;
    for (let i = 0; i < participants.length; i++) {
      const u = participants[i];
      if (u.allegiance === 'personal') {
        hasPersonal = true;
      }
      const hId = u.heroId ?? null;
      if (hId !== null && hId !== '') {
        preservedHeroId = hId;
      }
    }

    const politics = ensureCuriaPolitics(factionObj);
    const curia = politics ? computeCuriaSeats(politics) : null;
    /** @type {'senate' | 'personal'} */
    let resolvedAllegiance = hasPersonal ? 'personal' : 'senate';
    let clientCostPaid = 0;

    if (!hasPersonal && preview.requiresPersonalClient) {
      if (allegiance !== 'personal') {
        return {
          ok: false,
          reason: 'Senatsmehrheit für volle Legion erforderlich',
          loyalSeats: curia ? curia.loyalSeats : 0,
          requiredSeats: 16,
        };
      }
      if (!politics || politics.treasury < MERGE_LEGIO_CLIENT_COST) {
        return {
          ok: false,
          reason: 'Nicht genug Gold',
          requiredGold: MERGE_LEGIO_CLIENT_COST,
          treasury: politics ? politics.treasury : 0,
        };
      }
      politics.treasury = Math.max(0, Math.round(politics.treasury - MERGE_LEGIO_CLIENT_COST));
      politics.factions.optimates = clamp(
        politics.factions.optimates - MERGE_LEGIO_OPTIMATES_PENALTY,
        0,
        100
      );
      syncSenateFromCuria(factionObj);
      resolvedAllegiance = 'personal';
      clientCostPaid = MERGE_LEGIO_CLIENT_COST;
    }

    const prevLandClass = targetUnit.landClass;

    // 1) Lineare Zielwerte anwenden & HP ohne Gratis-Heilung summieren
    applyMergedLandStats(targetUnit, preview.totalWeight, {
      isNew: false,
      gameState: this._gameState,
    });
    targetUnit.hp = preview.combinedHp;
    targetUnit.allegiance = resolvedAllegiance;
    targetUnit.heroId = preservedHeroId;

    // 2) Namens-Upgrade bei Klassenaufstieg
    if (targetUnit.landClass === 'legio' && prevLandClass !== 'legio') {
      targetUnit.name = this._allocateNextLandUnitName('legio');
    } else if (targetUnit.landClass === 'cohors' && prevLandClass === 'centuria') {
      targetUnit.name = this._allocateNextLandUnitName('cohors');
    }

    // 3) Quell-Einheiten sauber entfernen & Auswahl-/Zielreferenzen bereinigen
    const removedSet = new Set(sourceUnitIds);
    for (let i = 0; i < sourceUnitIds.length; i++) {
      this._unitsModule.removeUnit(sourceUnitIds[i]);
    }

    if (preservedHeroId !== null) {
      syncHeroAfterMerge(this._gameState, preservedHeroId, targetUnit.id, sourceUnitIds, faction);
    }

    if (this._gameState.units) {
      if (removedSet.has(this._gameState.units.selectedUnitId)) {
        this._gameState.units.selectedUnitId = targetUnit.id;
      }
      if (Array.isArray(this._gameState.units.selectedUnitIds)) {
        this._gameState.units.selectedUnitIds = this._gameState.units.selectedUnitIds.filter(
          (id) => !removedSet.has(id)
        );
      }
    }

    const remainingUnits = this._unitsModule.getAllUnits();
    for (let i = 0; i < remainingUnits.length; i++) {
      const other = remainingUnits[i];
      if (other.interceptTargetId !== null && removedSet.has(other.interceptTargetId)) {
        other.interceptTargetId = null;
      }
    }

    // 4) Formierungszeit (Integer-Ziel-Tick) & Marsch-/Angriffsrouten löschen
    const currentBaseTick = Math.max(
      this._currentBaseTick,
      this._gameState?.units?.baseTicksProcessed || 0
    );
    const formationTicks =
      preview.totalWeight === 4 ? MERGE_FORMATION_TICKS_LEGIO : MERGE_FORMATION_TICKS_COHORS;

    this._unitsModule.cancelOrder(targetUnit.id);
    targetUnit.path.length = 0;
    targetUnit.pathIndex = 0;
    targetUnit.interceptTargetId = null;
    targetUnit.targetId = null;
    targetUnit.conquestMode = null;
    targetUnit.patrolZone = null;
    targetUnit.prevPos.x = targetUnit.currPos.x;
    targetUnit.prevPos.y = targetUnit.currPos.y;
    targetUnit.formingUntilBaseTick = currentBaseTick + formationTicks;
    targetUnit.state = 'forming';
    targetUnit.fogDirty = true;

    if (factionObj.fogOfWar) {
      factionObj.fogOfWar.fogDirty = true;
    }

    this._eventBus.emit('units:merged', {
      faction,
      targetUnitId: targetUnit.id,
      removedUnitIds: [...sourceUnitIds],
      totalWeight: preview.totalWeight,
      landClass: targetUnit.landClass,
      allegiance: resolvedAllegiance,
      formingUntilBaseTick: targetUnit.formingUntilBaseTick,
      formationTicks,
      clientCostPaid,
    });

    if (clientCostPaid > 0 && politics) {
      this._eventBus.emit('politics:curiaUpdated', {
        factionId: faction,
        treasury: politics.treasury,
      });
    }

    return {
      ok: true,
      unit: targetUnit,
      unitId: targetUnit.id,
      removedUnitIds: [...sourceUnitIds],
      totalWeight: preview.totalWeight,
      landClass: targetUnit.landClass,
      allegiance: resolvedAllegiance,
      formingUntilBaseTick: targetUnit.formingUntilBaseTick,
      formationTicks,
      formationDays: formationTicks / 10,
      clientCostPaid,
    };
  }

  /**
   * Prüft im Basis-Tick deterministisch (zero-GC), ob laufende Truppen-Formierungen
   * ihren Integer-Ziel-Tick erreicht haben.
   * @param {number} tick
   */
  _processFormations(tick) {
    const units = this._unitsModule.getAllUnits();
    const count = units.length;
    for (let i = 0; i < count; i++) {
      const unit = units[i];
      if (
        unit.alive &&
        unit.state === 'forming' &&
        typeof unit.formingUntilBaseTick === 'number' &&
        unit.formingUntilBaseTick > 0 &&
        tick >= unit.formingUntilBaseTick
      ) {
        unit.formingUntilBaseTick = 0;
        unit.state = 'idle';
        const toastText = `${unit.name} formiert und einsatzbereit`;
        this._eventBus.emit('units:formationCompleted', {
          unitId: unit.id,
          faction: unit.faction,
          name: unit.name,
          toastText,
        });
      }
    }
  }

  /**
   * Basis-Tick des Spielkreislaufs (läuft NACH UnitsModule, VOR FogOfWarModule).
   * Strikt zero-GC in stabiler ID-Reihenfolge.
   * @param {number} tick
   */
  _onBaseTick(tick) {
    this._currentBaseTick = tick;

    // 1) Geplante Respawns, Werft-, Kasernen-, Bau-Aufträge & Truppen-Formierungen über Integer-Ziel-Ticks ausführen
    this._processRespawns(tick);
    this._processShipyardQueue(tick);
    this._processBarracksQueue(tick);
    processConstructionQueue(this._gameState, tick, this._mapGrid, this._eventBus);
    this._processFormations(tick);

    // 2) Karawanen-Ankunft an Ostia prüfen
    this._checkCaravanDelivery(tick);
    this._checkGoldShips(tick);

    // 3) Flottillen-Abfang aus Patrouillenzonen (nutzt isTileInPatrolZone)
    this._updateFleetInterceptions(tick);

    // 4) Piraten-, Barbaren- & Karthago-KI (gestaffelt per Integer-Repath-Cooldown)
    this._updatePirateAI(tick);
    this._updateBarbarianAI(tick);
    this._updateCarthageAI(tick);
    this._updateCarthageRaids(tick);
    updateHannibal({
      gameState: this._gameState,
      mapGrid: this._mapGrid,
      unitsModule: this._unitsModule,
      eventBus: this._eventBus,
      tick,
    });

    // 5) Land- & Seekampf inkl. Städte-/Lager-Belagerung (simultan alle 5 Basis-Ticks, deterministisch via Mulberry32)
    this._inCombat = true;
    this._updateCombat(tick);
    this._inCombat = false;

    // 6) Absicherung Meilenstein-Freischaltung Kriegshelden (Zero-GC nach Freischaltung)
    checkHeroUnlockMilestones(this._gameState, this._mapGrid, tick, this._eventBus);

    // 7) Kampagnen-Fortschritt (Einigung Italiens, Sizilien-Karawane Akt II & Game-Over-Check)
    this._checkItalyUnification(tick);
    this._checkSicilyCaravanUnlock(tick);
    this._checkRomeLostGameOver();
    this._checkEliminatedFactions(tick);
  }

  /**
   * Tages-Tick: Zentrale Getreide-Bilanz (Eigenproduktion, Gebäude, Grundverbrauch, Truppen- & Provinz-Unterhalt),
   * direkter Basis-Goldumsatz Roms (+10 Gold/Tag), Gebäude-Goldeinnahmen (Macellum), besetzte Städte/Stützpunkte,
   * Hunger-Malus bei grain === 0, Militär-Sold aus Treasury, Populares-Kopplung & Senatsblockade bei HP-Regeneration.
   */
  _onDayTick() {
    const rome = this._gameState.factions.rome;
    if (!rome) return;
    checkHeroUnlockMilestones(this._gameState, this._mapGrid, this._currentBaseTick, this._eventBus);
    this._checkItalyUnification(this._currentBaseTick);
    this._checkSicilyCaravanUnlock(this._currentBaseTick);
    this._checkRomeLostGameOver();
    const politics = ensureCuriaPolitics(rome);
    const units = this._unitsModule.getAllUnits();

    // Seeweg vorab bestimmen, damit die Getreide-Bilanz verschiffte Ernte nicht doppelt zählt
    for (const city of this._mapGrid.getAllCities()) {
      if (city.faction === 'rome') this._shipsTaxBySea(city);
    }
    const grainEconomy = getRomeGrainEconomy(this._gameState, this._mapGrid);
    rome.maxGrain = grainEconomy.maxGrain;
    if (politics) {
      politics.lastDailyMilitaryGrainUpkeep = grainEconomy.armyConsumption;
    }

    rome.grain = clamp(
      rome.grain + grainEconomy.netPerDay,
      CAMPAIGN_CONFIG.GRAIN_MIN,
      grainEconomy.maxGrain
    );

    let curiaChanged = false;

    // Direkter Basis-Goldumsatz Roms (+10 Gold/Tag Steuern Roms) sowie Gebäude-Bilanz (Macellum / Akademie)
    const baseGoldIncome =
      typeof rome.baseGoldPerDay === 'number' && Number.isFinite(rome.baseGoldPerDay)
        ? rome.baseGoldPerDay
        : CAMPAIGN_CONFIG.DAILY_ROME_BASE_GOLD_INCOME;
    const buildingGoldIncome = getRomeBuildingGoldIncome(this._gameState, this._mapGrid);
    const buildingGoldUpkeep = getRomeBuildingGoldUpkeep(this._gameState, this._mapGrid);
    const researchGoldBonus = getResearchBonuses(this._gameState, 'rome').goldDailyBonus || 0;
    if (politics) {
      const dipDaily = processDiplomacyDailyTick(
        this._gameState,
        this._currentBaseTick,
        'rome',
        this._eventBus
      );
      politics.lastDailyBaseGoldIncome = baseGoldIncome;
      politics.lastDailyBuildingGoldIncome = buildingGoldIncome;
      politics.lastDailyBuildingGoldUpkeep = buildingGoldUpkeep;
      const netDirectGold =
        baseGoldIncome + buildingGoldIncome + researchGoldBonus - buildingGoldUpkeep + (dipDaily.tributeGold || 0) +
        getPactTradeGold(this._gameState, 'rome');
      if (netDirectGold !== 0) {
        politics.treasury = Math.max(0, Math.round(politics.treasury + netDirectGold));
        curiaChanged = true;
      }
    }

    // Besetzte Städte & Stützpunkte: Steuereinnahmen, Garnisons-Sold, Loyalität & Aufstände
    if (this._updateOccupiedCitiesDaily(rome, politics, units)) {
      curiaChanged = true;
    }

    if (rome.grain <= CURIA_CONFIG.FAMINE_CRISIS_GRAIN_THRESHOLD) {
      rome.lowGrainDays = (rome.lowGrainDays || 0) + 1;
    } else {
      rome.lowGrainDays = 0;
    }

    if (rome.grain === 0) {
      if (politics) {
        const popLoss = politics.stance === 'populares' ? 3 : 5;
        politics.factions.populares = clamp(politics.factions.populares - popLoss, 0, 100);
        curiaChanged = true;
      }
    } else if (rome.grain > 80 && politics) {
      const nextPop = clamp(politics.factions.populares + 1, 0, 100);
      if (nextPop !== politics.factions.populares) {
        politics.factions.populares = nextPop;
        curiaChanged = true;
      }
    }

    // Etappen-Frieden mit Karthago (Nachschub, Zwischenkriege, Aufrüstung)
    updatePunicPeace({
      state: this._gameState,
      mapGrid: this._mapGrid,
      unitsModule: this._unitsModule,
      eventBus: this._eventBus,
      campaign: this,
      tick: this._currentBaseTick,
    });

    // Etappe 3: Lebendiger Senat (Mandate, Unmut-Abbau, Veteranen-Forderung)
    processLivingSenateDaily(this._gameState, { currentTick: this._currentBaseTick, eventBus: this._eventBus });

    // HOI4-Stil Volkszufriedenheits-Tages-Drift (0..100, 2 Nachkommastellen) + Breakdown für HUD
    const peopleDrift = computePeopleDailyDrift(this._gameState, 'rome');
    rome.people = clamp(
      round2((Number.isFinite(rome.people) ? rome.people : 0) + peopleDrift.totalDrift),
      CAMPAIGN_CONFIG.POLITICAL_MIN,
      CAMPAIGN_CONFIG.POLITICAL_MAX
    );
    rome.peopleDailyDrift = peopleDrift.totalDrift;
    rome.peopleDriftBreakdown = peopleDrift.breakdown;

    if (politics) {
      const militaryUpkeep = computeMilitaryUpkeep(this._gameState, 'rome', units);
      const senateActive = politics.senateMode !== 'autocracy';
      let excess = 0;
      let totalUpkeepCost = militaryUpkeep;

      if (senateActive) {
        excess = Math.max(0, militaryUpkeep - politics.militaryBudgetCap);
        // Verschärfter Straf-Sold: Überschuss kostet zusätzlich ×BUDGET_EXCESS_PENALTY_MULT Gold/Tag
        excess = excess * CURIA_CONFIG.BUDGET_EXCESS_PENALTY_MULT;
        totalUpkeepCost = militaryUpkeep + excess;
        politics.budgetExceeded = excess > 0;
      } else {
        // Freier Goldtopf nach Senats-Entmachtung: kein Cap, kein Straf-Sold, 1:1 aus Treasury
        politics.budgetExceeded = false;
      }

      politics.lastDailyMilitaryUpkeep = militaryUpkeep;
      politics.lastDailyPenaltyUpkeep = excess;

      if (totalUpkeepCost > 0) {
        politics.treasury = Math.max(0, politics.treasury - totalUpkeepCost);
        curiaChanged = true;
      }
    }

    if (curiaChanged) {
      syncSenateFromCuria(rome);
      this._eventBus.emit('politics:curiaUpdated', { factionId: 'rome' });
    }

    const blockaded = isSenateSupplyBlockaded(rome);

    // Überlebende römische Einheiten regenerieren außerhalb von Gefechten +5 HP/Tag
    // (Flotten nur im Hafengebiet eines eigenen oder verbündeten Hafens):
    // Bei Senatsblockade (loyalSeats < 16 & republic) regenerieren 'senate'-Truppen NICHT;
    // 'personal'-Klientel-Truppen regenerieren unabhängig vom Senat weiter.
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (u.faction === 'rome' && u.alive && u.combatState === 'none' && u.hp < u.maxHp) {
        if (!u.unsupplied && (u.allegiance === 'personal' || !blockaded) && this._canRecover(u)) {
          u.hp = Math.min(u.maxHp, u.hp + CAMPAIGN_CONFIG.DAILY_ROME_HEAL_HP);
        }
      }
    }

    // Symmetrische Tages-Wirtschaft & Heilung für alle KI-Staaten (`isAI === true`)
    this._updateAiFactionsEconomyDaily(units);

    // Ausbalancierter, gestaffelter KI-Controller (nutzt reguläre Commands)
    const dispatchFn = this._commandDispatcher
      ? (cmd) => this._commandDispatcher.dispatch(cmd)
      : dispatchCommand;
    processAiFleetRepairs({
      gameState: this._gameState,
      mapGrid: this._mapGrid,
      unitsModule: this._unitsModule,
      dispatch: dispatchFn,
    });
    processAiFactionsDayTick({
      gameState: this._gameState,
      mapGrid: this._mapGrid,
      unitsModule: this._unitsModule,
      dispatch: dispatchFn,
      day: this._gameState?.units?.dayTicksProcessed || Math.floor(this._currentBaseTick / 10),
    });
  }

  /** Landtruppen erholen sich überall, Flotten nur im Hafengebiet. */
  _canRecover(unit) {
    return unit.domain !== 'sea' || isInHarborZone(this._mapGrid, this._gameState, unit);
  }

  /**
   * Führt die symmetrische tägliche Getreide-, Gold- und Heilungsbilanz für alle KI-Staaten aus.
   * @param {Array<import('../units/unitTypes.js').UnitEntity>} units
   */
  _updateAiFactionsEconomyDaily(units) {
    const factions = this._gameState?.factions;
    if (!factions || typeof factions !== 'object') return;

    for (const factionId in factions) {
      const factionObj = factions[factionId];
      if (!factionObj || factionObj.isAI !== true) continue;

      const aiPolitics = ensureCuriaPolitics(factionObj);
      const aiGrain = getFactionGrainEconomy(this._gameState, factionId, this._mapGrid);
      factionObj.maxGrain = aiGrain.maxGrain;
      factionObj.grain = clamp(
        (typeof factionObj.grain === 'number' ? factionObj.grain : 100) + aiGrain.netPerDay,
        CAMPAIGN_CONFIG.GRAIN_MIN,
        aiGrain.maxGrain
      );

      if (aiPolitics) {
        const aiBaseGold =
          typeof factionObj.baseGoldPerDay === 'number' && Number.isFinite(factionObj.baseGoldPerDay)
            ? factionObj.baseGoldPerDay
            : CAMPAIGN_CONFIG.DAILY_ROME_BASE_GOLD_INCOME;
        const aiBuildingGold = getFactionBuildingGoldIncome(this._gameState, factionId, this._mapGrid);
        const aiBuildingUpkeep = getFactionBuildingGoldUpkeep(this._gameState, factionId, this._mapGrid);
        const aiMilUpkeep = computeMilitaryUpkeep(this._gameState, factionId, units);

        aiPolitics.lastDailyBaseGoldIncome = aiBaseGold;
        aiPolitics.lastDailyBuildingGoldIncome = aiBuildingGold;
        aiPolitics.lastDailyBuildingGoldUpkeep = aiBuildingUpkeep;
        aiPolitics.lastDailyMilitaryUpkeep = aiMilUpkeep;
        aiPolitics.lastDailyMilitaryGrainUpkeep = aiGrain.armyConsumption;

        const netGold =
          aiBaseGold + aiBuildingGold - aiBuildingUpkeep - aiMilUpkeep + getPactTradeGold(this._gameState, factionId);
        if (aiPolitics.treasury + netGold < 0) this._revoltMercenaries(factionId, units);
        aiPolitics.treasury = Math.max(0, Math.round(aiPolitics.treasury + netGold));
      }

      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (
          u.faction === factionId &&
          u.alive &&
          u.combatState === 'none' &&
          u.hp < u.maxHp &&
          this._canRecover(u)
        ) {
          u.hp = Math.min(u.maxHp, u.hp + CAMPAIGN_CONFIG.DAILY_ROME_HEAL_HP);
        }
      }
    }
  }

  /** @param {number} tick */
  _processRespawns(tick) {
    if (this.respawns.caravanReadyAtTick >= 0 && tick >= this.respawns.caravanReadyAtTick) {
      if (this._isSicilyCaravanUnlocked()) {
        this.spawnCaravan();
      } else {
        this.respawns.caravanReadyAtTick = -1;
      }
    }
    if (this.respawns.pirateReadyAtTick >= 0 && tick >= this.respawns.pirateReadyAtTick) {
      this.spawnPirate();
    }
    if (this.respawns.barbarianReadyAtTick >= 0 && tick >= this.respawns.barbarianReadyAtTick) {
      if (this._isBarbarianGraceActive(tick)) {
        this.respawns.barbarianReadyAtTick = Math.max(
          tick + 10,
          CAMPAIGN_CONFIG.BARBARIAN_GRACE_PERIOD_TICKS
        );
      } else {
        const barbCamp =
          typeof this._mapGrid.getCity === 'function' ? this._mapGrid.getCity('barbarianCamp') : null;
        if (barbCamp && (barbCamp.razed || barbCamp.faction === 'rome')) {
          this.respawns.barbarianReadyAtTick = tick + CAMPAIGN_CONFIG.CAMP_RESPAWN_BLOCKED_RETRY_TICKS;
        } else {
          this.spawnBarbarian();
        }
      }
    }

    // Geräumte feindliche Lager über Integer-Respawn-Cooldown wiederherstellen (falls kein römisches Heer direkt davor steht)
    if (typeof this._mapGrid.getAllCities === 'function') {
      const cities = this._mapGrid.getAllCities();
      const units = this._unitsModule.getAllUnits();
      for (let i = 0; i < cities.length; i++) {
        const city = cities[i];
        if (
          city.type === 'camp' &&
          city.razed &&
          city.respawnReadyAtTick >= 0 &&
          tick >= city.respawnReadyAtTick
        ) {
          let relocated = false;
          if (
            city.id === 'barbarianCamp' &&
            this._prng &&
            typeof this._mapGrid.relocateBarbarianCamp === 'function'
          ) {
            /** @type {Array<{ col: number, row: number }>} */
            const romanLandGuards = [];
            for (let u = 0; u < units.length; u++) {
              const unit = units[u];
              if (!unit.alive || unit.faction !== 'rome' || unit.domain !== 'land') continue;
              romanLandGuards.push({
                col: Math.round(unit.currPos.x),
                row: Math.round(unit.currPos.y),
              });
            }
            const romeFog = this._gameState.factions?.rome?.fogOfWar || null;
            const nextSpot = pickDynamicBarbarianCamp(this._mapGrid, this._prng, {
              excludePos: { col: city.col, row: city.row },
              avoidPositions: romanLandGuards,
              fogArray: romeFog,
            });
            if (nextSpot && this._mapGrid.relocateBarbarianCamp(nextSpot.col, nextSpot.row, nextSpot.zone)) {
              relocated = true;
              if (this._gameState.map) {
                this._gameState.map.pois = this._mapGrid.pois;
              }
            }
          }

          if (!relocated && this._hasRomanLandGuardNear(city, units, CAMPAIGN_CONFIG.COMBAT_RANGE_SQ)) {
            city.respawnReadyAtTick = tick + CAMPAIGN_CONFIG.CAMP_RESPAWN_BLOCKED_RETRY_TICKS;
            continue;
          }
          city.razed = false;
          city.occupied = false;
          city.garrisonHp = city.maxGarrisonHp;
          city.loyalty = city.initialLoyalty;
          city.respawnReadyAtTick = -1;
          city.nextCombatAtTick = 0;
          city.revoltRiskDays = 0;
          this._setCityOwnership(city, city.initialFaction);
          this._gameState.pushLog(
            'system',
            `${city.name} neu errichtet`,
            relocated
              ? 'Barbaren haben im Verborgenen ein neues Lager an einem anderen Ort aufgeschlagen'
              : 'Feindliche Truppen haben das Lager wieder errichtet'
          );
          this._eventBus.emit('campaign:campRespawned', {
            targetId: city.id,
            name: city.name,
            faction: city.faction,
            col: city.col,
            row: city.row,
            zone: city.spawnZone || 'north',
            relocated,
            tick,
          });
        }
      }
    }

    this._processRebuilds(tick);
    this._updateRetreatingRaiders(tick);

    const romanQueue = this.respawns.romanQueue;
    for (let i = romanQueue.length - 1; i >= 0; i--) {
      const entry = romanQueue[i];
      if (tick >= entry.readyAtTick) {
        romanQueue.splice(i, 1);
        this._spawnRomanReplacement(entry.spec);
      }
    }
  }

  /**
   * Stellt eine versenkte römische Flottille mit vollen HP, identischem Schiffstyp/shipCount/allegiance
   * in einem eigenen Hafen wieder her. Legionen werden bewusst nicht ersetzt.
   * @param {{ id: number, name: string, faction: string, allegiance?: 'senate' | 'personal', type: 'fleet', shipClass: any, shipCount: number }} spec
   */
  _spawnRomanReplacement(spec) {
    const poi = this._resolveShipyardPort(spec.faction) || this._findOwnPort(spec.faction);
    if (!poi) {
      // Kein eigener Hafen: später erneut versuchen
      this.respawns.romanQueue.push({ readyAtTick: this._currentBaseTick + 50, spec });
      return null;
    }

    return this._unitsModule.spawnUnit({
      id: spec.id,
      name: spec.name,
      faction: spec.faction,
      allegiance: spec.allegiance || 'senate',
      type: spec.type,
      shipClass: spec.shipClass,
      shipCount: spec.shipCount,
      col: poi.col,
      row: poi.row,
    });
  }

  /** @param {number} tick */
  _checkCaravanDelivery(tick) {
    if (!this._isSicilyCaravanUnlocked()) return;
    const caravan = this.getActiveCaravan();
    if (!caravan || !caravan.alive) return;

    const ostia = this._mapGrid.getPoi('ostiaPort');
    if (!ostia) return;

    const dx = caravan.currPos.x - ostia.col;
    const dy = caravan.currPos.y - ostia.row;
    const arrived =
      (caravan.currentTile.col === ostia.col && caravan.currentTile.row === ostia.row) ||
      dx * dx + dy * dy <= CAMPAIGN_CONFIG.CARAVAN_ARRIVAL_DIST_SQ;

    if (!arrived) return;

    const rome = this._gameState.factions.rome;
    const maxGrain = getRomeMaxGrain(this._gameState, this._mapGrid);
    rome.maxGrain = maxGrain;
    rome.grain = clamp(
      rome.grain + CAMPAIGN_CONFIG.CARAVAN_DELIVER_GRAIN,
      CAMPAIGN_CONFIG.GRAIN_MIN,
      maxGrain
    );
    rome.people = clamp(
      rome.people + CAMPAIGN_CONFIG.CARAVAN_DELIVER_PEOPLE,
      CAMPAIGN_CONFIG.POLITICAL_MIN,
      CAMPAIGN_CONFIG.POLITICAL_MAX
    );
    rome.stats.caravansDelivered += 1;

    const politics = ensureCuriaPolitics(rome);
    if (politics) {
      politics.treasury += CURIA_CONFIG.CARAVAN_TREASURY_REWARD;
      politics.factions.populares = clamp(politics.factions.populares + 4, 0, 100);
      syncSenateFromCuria(rome);
    }

    this._activeCaravanId = null;
    this._unitsModule.removeUnit(caravan.id);
    this.respawns.caravanReadyAtTick = tick + CAMPAIGN_CONFIG.CARAVAN_RESPAWN_TICKS;

    this._gameState.pushLog('system', 'Getreide geliefert', `+${CAMPAIGN_CONFIG.CARAVAN_DELIVER_GRAIN} Getreide in Ostia`);
    this._eventBus.emit('campaign:caravanDelivered', { tick, grain: rome.grain });
  }

  /**
   * Behandelt sowohl automatisches Flottillen-Abfangen aus Patrouillenzonen als auch
   * manuelle Verfolgung per ATTACK_UNIT (Land & See, 10-Tick-Repath, Abbruch bei Nebelverlust).
   * @param {number} tick
   */
  _updateFleetInterceptions(tick) {
    const units = this._unitsModule.getAllUnits();
    const count = units.length;
    const devFogDisabled = Boolean(this._gameState.dev && this._gameState.dev.fogDisabled);

    for (let i = 0; i < count; i++) {
      const unit = units[i];
      if (unit.faction !== 'rome' || !unit.alive) continue;

      // 1) Manuelle Verfolgung (ATTACK_UNIT -> state === 'intercepting' ohne patrolZone, Land & See)
      if (unit.state === 'intercepting' && !unit.patrolZone) {
        const target =
          unit.interceptTargetId !== null
            ? this._unitsModule.getUnitById(unit.interceptTargetId)
            : null;

        // Ziel besiegt, verschwunden oder nicht mehr in derselben Gefechts-Domain (z. B. Fähre angelandet) -> sauber auf 'idle'
        if (
          !target ||
          !target.alive ||
          getEffectiveCombatDomain(target) !== getEffectiveCombatDomain(unit)
        ) {
          unit.interceptTargetId = null;
          unit.path.length = 0;
          unit.pathIndex = 0;
          unit.state = 'idle';
          continue;
        }

        // Ziel im Kriegsnebel verschwunden (bei aktivem Nebel) -> Verfolgung abbrechen, letzte bekannte Position anlaufen
        if (
          !devFogDisabled &&
          this._fogOfWar &&
          !this._fogOfWar.isUnitVisibleToFaction(target, unit.faction)
        ) {
          unit.interceptTargetId = null;
          unit.state = unit.pathIndex < unit.path.length ? 'moving' : 'idle';
          continue;
        }

        // Im Kampf pausiert Repathing
        if (unit.combatState === 'fighting') continue;

        if (unit.nextRepathAtTick === 0) {
          unit.nextRepathAtTick = tick + CAMPAIGN_CONFIG.PURSUIT_REPATH_TICKS;
        } else if (tick >= unit.nextRepathAtTick) {
          const targetMoved =
            target.currentTile.col !== unit.lastTargetCol ||
            target.currentTile.row !== unit.lastTargetRow;
          if (targetMoved || unit.path.length === 0) {
            this._unitsModule.issueInterceptOrder(
              unit.id,
              target.currentTile.col,
              target.currentTile.row,
              target.id
            );
          }
          unit.nextRepathAtTick = tick + CAMPAIGN_CONFIG.PURSUIT_REPATH_TICKS;
        }
        continue;
      }

      // 2) Automatisches Patrouillen-Abfangen (nur römische Flottillen mit aktiver patrolZone)
      if (unit.domain !== 'sea' || unit.type !== 'fleet') continue;

      if (unit.state === 'patrolling' && unit.patrolZone) {
        let targetEnemy = null;
        for (let j = 0; j < count; j++) {
          const other = units[j];
          if (!areHostile('rome', other.faction) || getEffectiveCombatDomain(other) !== 'sea' || !other.alive) continue;
          if (isTileInPatrolZone(unit, other.currentTile.col, other.currentTile.row)) {
            targetEnemy = other;
            break;
          }
        }

        if (targetEnemy) {
          this._unitsModule.issueInterceptOrder(
            unit.id,
            targetEnemy.currentTile.col,
            targetEnemy.currentTile.row,
            targetEnemy.id
          );
          unit.nextRepathAtTick = tick + CAMPAIGN_CONFIG.INTERCEPT_REPATH_TICKS;
        }
      } else if (unit.state === 'intercepting' && unit.patrolZone) {
        const target =
          unit.interceptTargetId !== null
            ? this._unitsModule.getUnitById(unit.interceptTargetId)
            : null;

        const targetLost =
          !target ||
          !target.alive ||
          !isNearPatrolZone(
            unit,
            target.currentTile.col,
            target.currentTile.row,
            CAMPAIGN_CONFIG.INTERCEPT_PURSUIT_BUFFER
          );

        if (targetLost) {
          this._unitsModule.resumePatrol(unit.id);
        } else if (unit.combatState !== 'fighting' && tick >= unit.nextRepathAtTick) {
          this._unitsModule.issueInterceptOrder(
            unit.id,
            target.currentTile.col,
            target.currentTile.row,
            target.id
          );
          unit.nextRepathAtTick = tick + CAMPAIGN_CONFIG.INTERCEPT_REPATH_TICKS;
        }
      }
    }
  }

  /** @param {number} tick */
  _updatePirateAI(tick) {
    const pirate = this.getActivePirate();
    if (!pirate || !pirate.alive || pirate.combatState === 'fighting') return;
    if (tick < pirate.nextRepathAtTick) return;

    const caravan = this.getActiveCaravan();
    if (caravan && caravan.alive) {
      this._unitsModule.issueMoveOrder(pirate.id, caravan.currentTile.col, caravan.currentTile.row);
      pirate.nextRepathAtTick = tick + CAMPAIGN_CONFIG.PIRATE_REPATH_TICKS;
      return;
    }

    const cove = this._mapGrid.getPoi('pirateCove');
    if (cove && (pirate.currentTile.col !== cove.col || pirate.currentTile.row !== cove.row)) {
      this._unitsModule.issueMoveOrder(pirate.id, cove.col, cove.row);
    }
    pirate.nextRepathAtTick = tick + CAMPAIGN_CONFIG.PIRATE_REPATH_TICKS;
  }

  /**
   * Ermittelt deterministisch das geografisch nächstgelegene gültige Land-Ziel (Stadt oder Einheit)
   * für einen Barbaren-Verband (statt hartkodiertem `'rome'`).
   * @param {import('../units/unitTypes.js').UnitEntity} barb
   * @returns {{ col: number, row: number, kind: 'unit' | 'city', faction: string, id: number | string } | null}
   */
  _findNearestBarbarianTarget(barb) {
    const bx = barb.currPos.x;
    const by = barb.currPos.y;
    let bestTarget = null;
    let bestDistSq = Infinity;

    const units = this._unitsModule.getAllUnits();
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.alive || u.domain !== 'land' || u.faction === 'barbarians' || u.faction === 'pirates') {
        continue;
      }
      if (!this._mapGrid.isPassable(u.currentTile.col, u.currentTile.row, 'land')) continue;
      const dx = u.currPos.x - bx;
      const dy = u.currPos.y - by;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestTarget = {
          col: u.currentTile.col,
          row: u.currentTile.row,
          kind: /** @type {'unit'} */ ('unit'),
          faction: u.faction,
          id: u.id,
        };
      }
    }

    if (typeof this._mapGrid.getAllCities === 'function') {
      const cities = this._mapGrid.getAllCities();
      for (let i = 0; i < cities.length; i++) {
        const city = cities[i];
        if (!city || city.razed || city.type === 'camp') continue;
        if (city.faction === 'barbarians' || city.faction === 'pirates') continue;
        if (this._isRaider(barb) && this._currentBaseTick < city.raidProtectedUntilTick) continue;
        if (!this._mapGrid.isPassable(city.col, city.row, 'land')) continue;
        const dx = city.col - bx;
        const dy = city.row - by;
        const dSq = dx * dx + dy * dy;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestTarget = {
            col: city.col,
            row: city.row,
            kind: /** @type {'city'} */ ('city'),
            faction: city.faction,
            id: city.id,
          };
        }
      }
    }

    return bestTarget;
  }

  /** @param {number} tick */
  _updateBarbarianAI(tick) {
    const barb = this.getActiveBarbarian();
    if (!barb || !barb.alive || barb.combatState === 'fighting' || barb.retreating) return;
    if (this._isBarbarianGraceActive(tick)) return;

    // Nähert sich eine feindliche Land-Einheit (<= 12 Tiles), stellt sich der Kriegstrupp dem Gefecht
    const units = this._unitsModule.getAllUnits();
    let nearestHostileLand = null;
    let nearestDistSq = 12 * 12;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.alive || u.domain !== 'land' || u.faction === 'barbarians' || u.faction === 'pirates') {
        continue;
      }
      const dx = u.currPos.x - barb.currPos.x;
      const dy = u.currPos.y - barb.currPos.y;
      const dSq = dx * dx + dy * dy;
      if (dSq <= nearestDistSq) {
        nearestDistSq = dSq;
        nearestHostileLand = u;
      }
    }

    if (nearestHostileLand) {
      if (tick >= barb.nextRepathAtTick || barb.state === 'idle') {
        this._unitsModule.issueMoveOrder(
          barb.id,
          nearestHostileLand.currentTile.col,
          nearestHostileLand.currentTile.row
        );
        barb.nextRepathAtTick = tick + CAMPAIGN_CONFIG.INTERCEPT_REPATH_TICKS;
      }
      return;
    }

    const advanceStartTick =
      this._gameState?.campaign?.italyUnified === false
        ? CAMPAIGN_CONFIG.BARBARIAN_GRACE_PERIOD_TICKS
        : 150;
    if (tick < advanceStartTick) return;
    if (tick < barb.nextRepathAtTick) return;

    const target = this._findNearestBarbarianTarget(barb);
    if (target && (barb.currentTile.col !== target.col || barb.currentTile.row !== target.row)) {
      this._unitsModule.issueMoveOrder(barb.id, target.col, target.row);
    }
    barb.nextRepathAtTick = tick + CAMPAIGN_CONFIG.BARBARIAN_REPATH_TICKS;
  }

  /**
   * Deterministisches Gefechtssystem (Land & See, gleiche Domain, Distanz <= 1.6 Tiles).
   * Simultane Schadensverrechnung alle 5 Basis-Ticks via Mulberry32-PRNG.
   * @param {number} tick
   */
  _updateCombat(tick) {
    const units = this._unitsModule.getAllUnits();
    const count = units.length;

    // 1) Kampf-Status frisch bestimmen (zero-GC)
    for (let i = 0; i < count; i++) {
      units[i].combatState = 'none';
    }

    const rangeSq = CAMPAIGN_CONFIG.COMBAT_RANGE_SQ;
    const defeated = this._defeatedIds;
    defeated.length = 0;

    for (let i = 0; i < count; i++) {
      const a = units[i];
      if (!a.alive) continue;

      for (let j = i + 1; j < count; j++) {
        const b = units[j];
        if (!b.alive) continue;
        if (getEffectiveCombatDomain(a) !== getEffectiveCombatDomain(b)) continue;
        if (!areHostile(a.faction, b.faction, this._gameState)) continue;

        const dx = a.currPos.x - b.currPos.x;
        const dy = a.currPos.y - b.currPos.y;
        if (dx * dx + dy * dy > rangeSq) continue;

        // Beide sind im Gefecht
        a.combatState = 'fighting';
        b.combatState = 'fighting';

        // Gemeinsamer 5-Tick-Kampfrhythmus (Integer-Ziel-Tick)
        if (a.nextCombatAtTick === 0) {
          a.nextCombatAtTick = tick + CAMPAIGN_CONFIG.COMBAT_INTERVAL_TICKS;
        }
        if (b.nextCombatAtTick === 0) {
          b.nextCombatAtTick = tick + CAMPAIGN_CONFIG.COMBAT_INTERVAL_TICKS;
        }

        if (tick >= a.nextCombatAtTick || tick >= b.nextCombatAtTick) {
          // Simultane Schadensberechnung (kein First-Strike-Bias durch Einheiten-ID!)
          const romeFaction = this._gameState.factions.rome;
          const bonusA = a.isEmbarked
            ? { attackMult: 1, damageTakenMult: 1 }
            : getUnitHeroBonuses(this._gameState, a);
          const bonusB = b.isEmbarked
            ? { attackMult: 1, damageTakenMult: 1 }
            : getUnitHeroBonuses(this._gameState, b);
          const atkA =
            getEffectiveAttack(a, a.faction === 'rome' ? romeFaction : null) *
            bonusA.attackMult *
            this._punicSeaMalus(a, b);
          const atkB =
            getEffectiveAttack(b, b.faction === 'rome' ? romeFaction : null) *
            bonusB.attackMult *
            this._punicSeaMalus(b, a);
          const dmgAtoB =
            atkA > 0 ? Math.round(atkA * (0.85 + 0.3 * this._prng.nextFloat()) * bonusB.damageTakenMult) : 0;
          const dmgBtoA =
            atkB > 0 ? Math.round(atkB * (0.85 + 0.3 * this._prng.nextFloat()) * bonusA.damageTakenMult) : 0;

          b.hp = Math.max(0, b.hp - dmgAtoB);
          a.hp = Math.max(0, a.hp - dmgBtoA);

          const nextTick = tick + CAMPAIGN_CONFIG.COMBAT_INTERVAL_TICKS;
          a.nextCombatAtTick = nextTick;
          b.nextCombatAtTick = nextTick;

          if (a.hp <= 0) {
            a.alive = false;
            defeated.push(a.id);
          }
          if (b.hp <= 0) {
            b.alive = false;
            defeated.push(b.id);
          }
          // Versenkte Einheit kämpft nicht weiter (sonst doppelt in `defeated`)
          if (!a.alive) break;
        }
      }
    }

    // 1b) Städte- & Lager-Belagerung (römische Landeinheiten gegen feindliche Garnisonen
    //     sowie feindliche Landeinheiten gegen unbewachte besetzte römische Städte)
    this._updateSiegeCombat(tick, units, defeated);

    // Einheiten außerhalb von Gefechten setzen ihren Kampf-Ziel-Tick zurück
    for (let i = 0; i < count; i++) {
      if (units[i].combatState === 'none') {
        units[i].nextCombatAtTick = 0;
      }
    }

    // 2) Besiegte Einheiten verbuchen, entfernen & Respawns planen
    for (let d = 0; d < defeated.length; d++) {
      const deadId = defeated[d];
      const dead = this._unitsModule.getUnitById(deadId);
      if (!dead) continue;
      this._handleUnitDefeated(dead, tick);
    }

    // 3) Falls durch Tod ein Gegner frei wurde, combatState sofort bereinigen
    if (defeated.length > 0) {
      const remaining = this._unitsModule.getAllUnits();
      const cities = typeof this._mapGrid.getAllCities === 'function' ? this._mapGrid.getAllCities() : null;
      for (let i = 0; i < remaining.length; i++) {
        const u = remaining[i];
        if (u.combatState !== 'fighting') continue;
        let stillEngaged = false;
        for (let j = 0; j < remaining.length; j++) {
          if (i === j) continue;
          const other = remaining[j];
          if (
            !other.alive ||
            getEffectiveCombatDomain(other) !== getEffectiveCombatDomain(u) ||
            !areHostile(u.faction, other.faction)
          ) {
            continue;
          }
          const dx = u.currPos.x - other.currPos.x;
          const dy = u.currPos.y - other.currPos.y;
          if (dx * dx + dy * dy <= rangeSq) {
            stillEngaged = true;
            break;
          }
        }
        if (!stillEngaged && cities && u.domain === 'land' && !u.isEmbarked) {
          for (let c = 0; c < cities.length; c++) {
            const city = cities[c];
            if (city.razed || city.garrisonHp <= 0) continue;
            const hostileCity =
              (u.faction === 'rome' && city.faction !== 'rome') ||
              (areHostile('rome', u.faction, this._gameState) &&
                city.faction === 'rome' &&
                (city.occupied || city.italianCore || city.id === 'rome'));
            if (!hostileCity) continue;
            const dx = u.currPos.x - city.col;
            const dy = u.currPos.y - city.row;
            if (dx * dx + dy * dy <= rangeSq) {
              stillEngaged = true;
              break;
            }
          }
        }
        if (!stillEngaged) {
          u.combatState = 'none';
          u.nextCombatAtTick = 0;
          // Falls Abfangziel gerade besiegt wurde -> zurück in Patrouille oder sauber auf 'idle'
          if (
            u.state === 'intercepting' &&
            (u.interceptTargetId === null || !this._unitsModule.getUnitById(u.interceptTargetId))
          ) {
            if (u.patrolZone) {
              this._unitsModule.resumePatrol(u.id);
            } else {
              u.interceptTargetId = null;
              u.path.length = 0;
              u.pathIndex = 0;
              u.state = 'idle';
            }
          }
        }
      }
    }
  }

  /**
   * @param {import('../units/unitTypes.js').UnitEntity} unit
   * @param {number} tick
   */
  _handleUnitDefeated(unit, tick) {
    const rome = this._gameState.factions.rome;
    let respawnedImmediately = false;

    // Nur Roms Verbände erhalten Ersatz; KI-Flotten tragen ebenfalls den Typ 'fleet'
    if (unit.faction === 'rome' && (unit.type === 'fleet' || unit.type === 'legion')) {
      // Verlust einer römischen Haupt-Einheit verbuchen
      rome.stats.romanUnitsLost += 1;
      rome.senate = clamp(
        rome.senate - CAMPAIGN_CONFIG.ROMAN_UNIT_LOST_SENATE_PENALTY,
        CAMPAIGN_CONFIG.POLITICAL_MIN,
        CAMPAIGN_CONFIG.POLITICAL_MAX
      );
      rome.people = clamp(
        rome.people - CAMPAIGN_CONFIG.ROMAN_UNIT_LOST_PEOPLE_PENALTY,
        CAMPAIGN_CONFIG.POLITICAL_MIN,
        CAMPAIGN_CONFIG.POLITICAL_MAX
      );

      // Identität, Schiffsklasse & Flottillengröße sichern bevor alle Befehle geleert werden
      const savedSpec = {
        id: unit.id,
        name: unit.name,
        faction: unit.faction,
        allegiance: unit.allegiance || 'senate',
        type: /** @type {'fleet'} */ (unit.type),
        shipClass: unit.shipClass,
        shipCount: unit.shipCount,
      };

      // Alle aktiven Befehle & Zonen sofort löschen
      unit.combatState = 'none';
      unit.path.length = 0;
      unit.pathIndex = 0;
      unit.patrolZone = null;
      unit.patrolRoute = null;
      unit.interceptTargetId = null;
      unit.state = 'idle';

      // Sauber aus der Einheitenliste entfernen (löst 'units:removed' aus -> 3D-Dispose, Fog-Dirty & Platzierungs-Reset)
      this._unitsModule.removeUnit(unit.id);

      // Gefallene Legionen bleiben verloren (Ersatz nur per Aushebung durch den Spieler).
      // Nur die Flotte wird ersetzt.
      if (savedSpec.type === 'fleet') {
        if (CAMPAIGN_CONFIG.ROMAN_FLEET_RESPAWN_TICKS <= 0) {
          this._spawnRomanReplacement(savedSpec);
          respawnedImmediately = true;
        } else {
          this.respawns.romanQueue.push({
            readyAtTick: tick + CAMPAIGN_CONFIG.ROMAN_FLEET_RESPAWN_TICKS,
            spec: savedSpec,
          });
        }
      }

      this._gameState.pushLog(
        'system',
        savedSpec.type === 'fleet' ? `${savedSpec.name} versenkt` : `${savedSpec.name} besiegt`,
        `Senat -${CAMPAIGN_CONFIG.ROMAN_UNIT_LOST_SENATE_PENALTY}, Volk -${CAMPAIGN_CONFIG.ROMAN_UNIT_LOST_PEOPLE_PENALTY}`
      );

      this._eventBus.emit('campaign:unitDefeated', {
        unitId: savedSpec.id,
        name: savedSpec.name,
        type: savedSpec.type,
        faction: savedSpec.faction,
        shipClass: savedSpec.shipClass,
        shipCount: savedSpec.shipCount,
        respawnedImmediately,
        tick,
      });
      return;
    }

    if (unit.type === 'pirate') {
      rome.stats.piratesDefeated += 1;
      recordCombatVictory(this._gameState, 'sea', 'rome');
      const victor = this._findRomanVictorNear(unit);
      const impulse = applyBattleVictoryPeopleImpulse(this._gameState, {
        enemyMaxHp: unit.maxHp,
        victorUnit: victor,
        currentTick: tick,
        factionId: 'rome',
      });
      const politics = ensureCuriaPolitics(rome);
      if (politics) {
        politics.treasury += CURIA_CONFIG.PIRATE_DEFEAT_TREASURY;
        politics.factions.militarists = clamp(politics.factions.militarists + 6, 0, 100);
        syncSenateFromCuria(rome);
      } else {
        rome.senate = clamp(
          rome.senate + CAMPAIGN_CONFIG.PIRATE_DEFEAT_SENATE,
          CAMPAIGN_CONFIG.POLITICAL_MIN,
          CAMPAIGN_CONFIG.POLITICAL_MAX
        );
      }
      this._activePirateId = null;
      this.respawns.pirateReadyAtTick = tick + CAMPAIGN_CONFIG.PIRATE_RESPAWN_TICKS;
      this._gameState.pushLog(
        'system',
        'Piraten versenkt',
        `Volk +${impulse.peopleGain.toFixed(1)}, Kasse +${CURIA_CONFIG.PIRATE_DEFEAT_TREASURY} Gold`
      );
    } else if (unit.type === 'caravan' && (unit.cargoGold > 0 || unit.cargoGrain > 0)) {
      this._goldShips.delete(unit.id);
      this._gameState.pushLog('system', 'Versorgungsfähre versenkt', `${unit.cargoGold} Gold und ${unit.cargoGrain || 0} Getreide verloren`);
    } else if (unit.type === 'caravan') {
      rome.stats.caravansLost += 1;
      rome.people = clamp(
        round2(rome.people - CAMPAIGN_CONFIG.CARAVAN_LOST_PEOPLE_PENALTY),
        CAMPAIGN_CONFIG.POLITICAL_MIN,
        CAMPAIGN_CONFIG.POLITICAL_MAX
      );
      const politics = ensureCuriaPolitics(rome);
      if (politics) {
        politics.factions.populares = clamp(politics.factions.populares - 6, 0, 100);
        syncSenateFromCuria(rome);
      }
      this._activeCaravanId = null;
      this.respawns.caravanReadyAtTick = tick + CAMPAIGN_CONFIG.CARAVAN_LOST_RESPAWN_TICKS;
      this._gameState.pushLog('system', 'Karawane versenkt', `Volk -${CAMPAIGN_CONFIG.CARAVAN_LOST_PEOPLE_PENALTY}`);
    } else if (unit.type === 'barbarian') {
      rome.stats.barbariansDefeated += 1;
      recordCombatVictory(this._gameState, 'land', 'rome');
      const victor = this._findRomanVictorNear(unit);
      const impulse = applyBattleVictoryPeopleImpulse(this._gameState, {
        enemyMaxHp: unit.maxHp,
        victorUnit: victor,
        currentTick: tick,
        factionId: 'rome',
      });
      const politics = ensureCuriaPolitics(rome);
      if (politics) {
        politics.treasury += CURIA_CONFIG.BARBARIAN_DEFEAT_TREASURY;
        politics.factions.militarists = clamp(politics.factions.militarists + 10, 0, 100);
        syncSenateFromCuria(rome);
      } else {
        rome.senate = clamp(
          rome.senate + CAMPAIGN_CONFIG.BARBARIAN_DEFEAT_SENATE,
          CAMPAIGN_CONFIG.POLITICAL_MIN,
          CAMPAIGN_CONFIG.POLITICAL_MAX
        );
      }
      if (this._activeBarbarianId === unit.id) {
        this._activeBarbarianId = null;
        this.respawns.barbarianReadyAtTick = tick + CAMPAIGN_CONFIG.BARBARIAN_RESPAWN_TICKS;
      }
      this._gameState.pushLog(
        'system',
        'Barbaren besiegt',
        `Volk +${impulse.peopleGain.toFixed(1)}, Militaristen +10, Kasse +${CURIA_CONFIG.BARBARIAN_DEFEAT_TREASURY} Gold`
      );
    } else if (unit.faction === 'carthage') {
      const carthageFaction = this._gameState.factions.carthage;
      if (carthageFaction && carthageFaction.stats) {
        if (unit.domain === 'sea') carthageFaction.stats.shipsLost += 1;
        else carthageFaction.stats.unitsLost += 1;
      }
      if (rome.stats && typeof rome.stats.carthageUnitsDefeated === 'number') {
        rome.stats.carthageUnitsDefeated += 1;
      }
      recordCombatVictory(this._gameState, unit.domain === 'sea' ? 'sea' : 'land', 'rome');
      const victor = this._findRomanVictorNear(unit);
      // Corvus-Meilenstein: nur karthagische Schiffe, die im Gefecht mit Rom sinken
      if (unit.domain === 'sea' && victor && rome.stats) {
        rome.stats.carthageShipsDefeated = (rome.stats.carthageShipsDefeated || 0) + (unit.shipCount || 1);
      }
      const impulse = applyBattleVictoryPeopleImpulse(this._gameState, {
        enemyMaxHp: unit.maxHp,
        victorUnit: victor,
        currentTick: tick,
        factionId: 'rome',
      });
      const politics = ensureCuriaPolitics(rome);
      if (politics) {
        politics.treasury += CAMPAIGN_CONFIG.CARTHAGE_DEFEAT_TREASURY;
        politics.factions.militarists = clamp(politics.factions.militarists + 8, 0, 100);
        syncSenateFromCuria(rome);
      }
      this._gameState.pushLog(
        'system',
        `${unit.name} besiegt`,
        `Volk +${impulse.peopleGain.toFixed(1)}, Militaristen +8, Kasse +${CAMPAIGN_CONFIG.CARTHAGE_DEFEAT_TREASURY} Gold`
      );
    }

    this._unitsModule.removeUnit(unit.id);
    this._eventBus.emit('campaign:unitDefeated', {
      unitId: unit.id,
      name: unit.name,
      type: unit.type,
      faction: unit.faction,
      tick,
    });
  }

  /**
   * Sucht die nächste lebende römische Einheit am Gefechtsort (bevorzugt mit heroId für Phase-3-Heldenbonus).
   * @param {import('../units/unitTypes.js').UnitEntity} defeatedUnit
   */
  _findRomanVictorNear(defeatedUnit) {
    const units = this._unitsModule.getAllUnits();
    let best = null;
    let bestDistSq = Infinity;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.alive || u.faction !== 'rome' || u.type === 'caravan') continue;
      if (getEffectiveCombatDomain(u) !== getEffectiveCombatDomain(defeatedUnit)) continue;
      const dx = u.currPos.x - defeatedUnit.currPos.x;
      const dy = u.currPos.y - defeatedUnit.currPos.y;
      const dSq = dx * dx + dy * dy;
      if (dSq > 16) continue;
      if (best === null || (u.heroId && !best.heroId) || (Boolean(u.heroId) === Boolean(best.heroId) && dSq < bestDistSq)) {
        best = u;
        bestDistSq = dSq;
      }
    }
    return best;
  }

  /**
   * Prüft Zero-GC, ob eine lebende, ausgeschiffte römische Landeinheit nahe einer Stadt steht.
   * @param {any} city
   * @param {Array<import('../units/unitTypes.js').UnitEntity>} units
   * @param {number} radiusSq
   */
  _hasRomanLandGuardNear(city, units, radiusSq) {
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.alive || u.faction !== 'rome' || u.domain !== 'land' || u.isEmbarked) continue;
      const dx = u.currPos.x - city.col;
      const dy = u.currPos.y - city.row;
      if (dx * dx + dy * dy <= radiusSq) return true;
    }
    return false;
  }

  /**
   * Prüft Zero-GC, ob eine lebende, ausgeschiffte feindliche Landeinheit nahe einer Stadt steht.
   * @param {any} city
   * @param {Array<import('../units/unitTypes.js').UnitEntity>} units
   * @param {number} radiusSq
   */
  _hasHostileLandThreatNear(city, units, radiusSq) {
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.alive || u.domain !== 'land' || u.isEmbarked || !areHostile('rome', u.faction)) continue;
      const dx = u.currPos.x - city.col;
      const dy = u.currPos.y - city.row;
      if (dx * dx + dy * dy <= radiusSq) return true;
    }
    return false;
  }

  /**
   * Aktualisiert Fraktionsbesitz einer Stadt inkl. verknüpftem Seehafen, gameState.factions
   * und statischer FogOfWar-Sichtquellen.
   * @param {any} city
   * @param {string} newFaction
   */
  _setCityOwnership(city, newFaction) {
    // Ausgelöschte Staaten kehren nicht zurück (z. B. durch Aufstände)
    if (this._gameState.factions[newFaction]?.dissolved) newFaction = 'neutral';
    const oldFaction = city.faction;
    if (oldFaction === newFaction) return;

    const factions = this._gameState.factions;
    if (oldFaction && factions[oldFaction] && Array.isArray(factions[oldFaction].cities)) {
      const idx = factions[oldFaction].cities.indexOf(city.id);
      if (idx >= 0) factions[oldFaction].cities.splice(idx, 1);
    }
    if (newFaction && factions[newFaction] && Array.isArray(factions[newFaction].cities)) {
      if (!factions[newFaction].cities.includes(city.id)) {
        factions[newFaction].cities.push(city.id);
      }
    }

    city.faction = newFaction;
    city.pendingTradeGold = 0;
    city.pendingTradeGrain = 0;
    if (oldFaction !== 'rome' && isDiplomaticFaction(oldFaction)) this._lostCityFactions.add(oldFaction);

    if (city.portId && typeof this._mapGrid.getPort === 'function') {
      const port = this._mapGrid.getPort(city.portId);
      if (port) {
        if (oldFaction && factions[oldFaction] && Array.isArray(factions[oldFaction].ports)) {
          const pIdx = factions[oldFaction].ports.indexOf(port.id);
          if (pIdx >= 0) factions[oldFaction].ports.splice(pIdx, 1);
        }
        if (newFaction && factions[newFaction] && Array.isArray(factions[newFaction].ports)) {
          if (!factions[newFaction].ports.includes(port.id)) {
            factions[newFaction].ports.push(port.id);
          }
        }
        port.faction = newFaction;
      }
    }

    if (this._fogOfWar) {
      if (oldFaction && typeof this._fogOfWar.removeStaticVisionSource === 'function') {
        this._fogOfWar.removeStaticVisionSource(oldFaction, city.id);
      }
      if (
        newFaction &&
        newFaction !== 'neutral' &&
        typeof this._fogOfWar.addStaticVisionSource === 'function'
      ) {
        this._fogOfWar.addStaticVisionSource(newFaction, {
          id: city.id,
          col: city.col,
          row: city.row,
          visionRadius: city.type === 'capital' ? 8 : 5,
        });
      }
    }

    this.recomputeTerritory();
  }

  /**
   * Deterministische Städte- & Lager-Belagerung im Basis-Tick (Zero-GC):
   * - Römische Landeinheiten direkt an einem feindlichen Ziel (dist <= 1.6) bekämpfen die Garnison.
   * - Feindliche Landeinheiten direkt an einer unbewachten besetzten römischen Stadt erobern/plündern sie.
   * @param {number} tick
   * @param {Array<import('../units/unitTypes.js').UnitEntity>} units
   * @param {number[]} defeated
   */
  _updateSiegeCombat(tick, units, defeated) {
    if (typeof this._mapGrid.getAllCities !== 'function') return;

    const cities = this._mapGrid.getAllCities();
    const cityCount = cities.length;
    const unitCount = units.length;
    const rangeSq = CAMPAIGN_CONFIG.COMBAT_RANGE_SQ;
    const attackers = this._siegeAttackers;
    const romeFaction = this._gameState.factions.rome;

    // 1) Veraltete ATTACK_TARGET-Befehle bereinigen (falls Ziel bereits geräumt/eingenommen wurde)
    for (let i = 0; i < unitCount; i++) {
      const u = units[i];
      if (!u.alive || !u.targetId) continue;
      const target = this._mapGrid.getCity(u.targetId);
      if (!target || target.razed || target.faction === u.faction) {
        u.targetId = null;
        u.conquestMode = null;
        if (u.state === 'moving') {
          u.path.length = 0;
          u.pathIndex = 0;
          u.state = 'idle';
        }
      }
    }

    // 2) Alle Städte & Lager auf Belagerung prüfen
    for (let c = 0; c < cityCount; c++) {
      const city = cities[c];
      if (city.razed || city.garrisonHp <= 0) {
        city.nextCombatAtTick = 0;
        continue;
      }

      // Fall A: Römische Landeinheiten greifen feindliche Stadt/Lager an
      if (city.faction !== 'rome') {
        // Ohne Krieg bleiben fremde Städte auch bei Truppen vor den Toren unangetastet
        if (!canAttackFaction(this._gameState, 'rome', city.faction)) {
          city.nextCombatAtTick = 0;
          continue;
        }
        attackers.length = 0;
        for (let i = 0; i < unitCount; i++) {
          const u = units[i];
          if (!u.alive || u.faction !== 'rome' || u.domain !== 'land' || u.isEmbarked) continue;
          if (u.combatState === 'fighting') continue;
          const dx = u.currPos.x - city.col;
          const dy = u.currPos.y - city.row;
          if (dx * dx + dy * dy <= rangeSq) {
            attackers.push(u);
          }
        }

        if (attackers.length === 0) {
          city.nextCombatAtTick = 0;
          continue;
        }

        if (city.nextCombatAtTick === 0) {
          city.nextCombatAtTick = tick + CAMPAIGN_CONFIG.COMBAT_INTERVAL_TICKS;
        }
        for (let k = 0; k < attackers.length; k++) {
          attackers[k].combatState = 'fighting';
          if (attackers[k].nextCombatAtTick === 0) {
            attackers[k].nextCombatAtTick = city.nextCombatAtTick;
          }
        }

        if (tick >= city.nextCombatAtTick) {
          let totalDmgToGarrison = 0;
          for (let k = 0; k < attackers.length; k++) {
            const heroBonus = getUnitHeroBonuses(this._gameState, attackers[k]);
            const atk = getEffectiveAttack(attackers[k], romeFaction) * heroBonus.attackMult;
            if (atk > 0) {
              totalDmgToGarrison += Math.round(atk * (0.85 + 0.3 * this._prng.nextFloat()));
            }
          }

          const rawDefDmg =
            city.defenseAttack > 0
              ? Math.round(city.defenseAttack * (0.85 + 0.3 * this._prng.nextFloat()))
              : 0;
          const perAttackerDmg =
            rawDefDmg > 0 ? Math.max(1, Math.round(rawDefDmg / attackers.length)) : 0;

          // Simultane Schadensverrechnung
          city.garrisonHp = Math.max(0, city.garrisonHp - totalDmgToGarrison);
          for (let k = 0; k < attackers.length; k++) {
            const a = attackers[k];
            const defBonus = getUnitHeroBonuses(this._gameState, a);
            const takenDmg = perAttackerDmg > 0 ? Math.round(perAttackerDmg * defBonus.damageTakenMult) : 0;
            a.hp = Math.max(0, a.hp - takenDmg);
            if (a.hp <= 0) {
              a.alive = false;
              defeated.push(a.id);
            }
          }

          const nextTick = tick + CAMPAIGN_CONFIG.COMBAT_INTERVAL_TICKS;
          city.nextCombatAtTick = nextTick;
          for (let k = 0; k < attackers.length; k++) {
            attackers[k].nextCombatAtTick = nextTick;
          }

          if (city.garrisonHp <= 0) {
            /** @type {'raze' | 'occupy'} */
            let chosenMode = city.type === 'camp' ? 'raze' : 'occupy';
            let victorUnit = null;
            for (let k = 0; k < attackers.length; k++) {
              const a = attackers[k];
              if (a.targetId === city.id && (a.conquestMode === 'raze' || a.conquestMode === 'occupy')) {
                chosenMode = a.conquestMode;
              }
              if (a.alive && (victorUnit === null || (a.heroId && !victorUnit.heroId))) {
                victorUnit = a;
              }
            }

            this._resolveCityConquest(city, chosenMode, tick, victorUnit);
            city.nextCombatAtTick = 0;

            for (let k = 0; k < attackers.length; k++) {
              const a = attackers[k];
              if (a.alive) {
                a.combatState = 'none';
                a.nextCombatAtTick = 0;
              }
              if (a.targetId === city.id) {
                a.targetId = null;
                a.conquestMode = null;
                a.path.length = 0;
                a.pathIndex = 0;
                a.state = 'idle';
              }
            }
          }
        }
        continue;
      }

      // Fall B: Schutzpflicht — feindliche Landtrupps greifen unbewachte besetzte römische Stadt oder Rom selbst an
      if (city.faction === 'rome' && (city.occupied || city.italianCore || city.id === 'rome')) {
        attackers.length = 0;
        for (let i = 0; i < unitCount; i++) {
          const u = units[i];
          if (!u.alive || u.domain !== 'land' || u.isEmbarked || !areHostile('rome', u.faction, this._gameState)) continue;
          if (u.combatState === 'fighting') continue;
          if (this._isRaider(u) && (u.retreating || tick < city.raidProtectedUntilTick)) continue;
          const dx = u.currPos.x - city.col;
          const dy = u.currPos.y - city.row;
          if (dx * dx + dy * dy <= rangeSq) {
            attackers.push(u);
          }
        }

        if (attackers.length === 0) {
          city.nextCombatAtTick = 0;
          continue;
        }

        if (city.nextCombatAtTick === 0) {
          city.nextCombatAtTick = tick + CAMPAIGN_CONFIG.COMBAT_INTERVAL_TICKS;
        }
        for (let k = 0; k < attackers.length; k++) {
          attackers[k].combatState = 'fighting';
          if (attackers[k].nextCombatAtTick === 0) {
            attackers[k].nextCombatAtTick = city.nextCombatAtTick;
          }
        }

        if (tick >= city.nextCombatAtTick) {
          let totalDmgToGarrison = 0;
          for (let k = 0; k < attackers.length; k++) {
            const garrisonMult = attackers[k].hannibal ? HANNIBAL_CONFIG.GARRISON_ATTACK_MULT : 1;
            const atk = getEffectiveAttack(attackers[k], null) * garrisonMult;
            if (atk > 0) {
              totalDmgToGarrison += Math.round(atk * (0.85 + 0.3 * this._prng.nextFloat()));
            }
          }

          const rawDefDmg =
            city.defenseAttack > 0
              ? Math.round(city.defenseAttack * 0.6 * (0.85 + 0.3 * this._prng.nextFloat()))
              : 0;
          const perAttackerDmg =
            rawDefDmg > 0 ? Math.max(1, Math.round(rawDefDmg / attackers.length)) : 0;

          city.garrisonHp = Math.max(0, city.garrisonHp - totalDmgToGarrison);
          for (let k = 0; k < attackers.length; k++) {
            const a = attackers[k];
            a.hp = Math.max(0, a.hp - perAttackerDmg);
            if (a.hp <= 0) {
              a.alive = false;
              defeated.push(a.id);
            }
          }

          const nextTick = tick + CAMPAIGN_CONFIG.COMBAT_INTERVAL_TICKS;
          city.nextCombatAtTick = nextTick;
          for (let k = 0; k < attackers.length; k++) {
            attackers[k].nextCombatAtTick = nextTick;
          }

          if (city.garrisonHp <= 0) {
            // Steht auch ein richtiges Heer davor, erobert dieses; sonst wird nur geraubt.
            const leadAttacker = attackers.find((a) => a.alive && !this._isRaider(a)) || attackers[0];
            this._resolveHostileCityCapture(city, leadAttacker, tick);
            city.nextCombatAtTick = 0;
            for (let k = 0; k < attackers.length; k++) {
              const a = attackers[k];
              if (a.alive) {
                a.combatState = 'none';
                a.nextCombatAtTick = 0;
              }
            }
          }
        }
      }
    }
  }

  /**
   * Wertet einen römischen Sieg über die Garnison (garrisonHp <= 0) aus:
   * - mode === 'raze' (nur Lager): Einmal-Beute, Militaristen steigen, Respawn-Cooldown.
   *   Städte werden immer zuerst eingenommen; abreißen lassen sie sich danach über razeCity().
   * - mode === 'occupy': Stadt wechselt zu 'rome', kleine Beute, tägliche Steuern & Besatzungspflichten (loyalty: 40).
   * @param {any} city
   * @param {'raze' | 'occupy'} mode
   * @param {number} tick
   * @param {any} [victorUnit=null]
   */
  _resolveCityConquest(city, mode, tick, victorUnit = null) {
    const rome = this._gameState.factions.rome;
    if (!rome) return;
    const politics = ensureCuriaPolitics(rome);
    const previousFaction = city.faction;
    if (city.type !== 'camp') mode = 'occupy';

    // Schlacht- & Helden-Impuls für eroberte oder geräumte feindliche Garnison
    recordCombatVictory(this._gameState, 'land', 'rome');
    applyBattleVictoryPeopleImpulse(this._gameState, {
      enemyMaxHp: city.maxGarrisonHp || 120,
      victorUnit,
      currentTick: tick,
      factionId: 'rome',
    });

    if (mode === 'raze') {
      const loot = city.razeLoot || 80;
      const milDelta = city.razeMilitaristsDelta || 8;
      if (politics) {
        politics.treasury += loot;
        politics.factions.militarists = clamp(politics.factions.militarists + milDelta, 0, 100);
        syncSenateFromCuria(rome);
        this._eventBus.emit('politics:curiaUpdated', { factionId: 'rome' });
      }

      city.garrisonHp = 0;
      city.razed = true;
      city.occupied = false;
      city.loyalty = 0;
      city.revoltRiskDays = 0;
      city.nextCombatAtTick = 0;

      const respawnDelay =
        city.id === 'barbarianCamp' && this._mapGrid?.dynamicSpawnsEnabled && this._prng
          ? this._prng.nextInt(
              CAMPAIGN_CONFIG.CAMP_RESPAWN_MIN_TICKS,
              CAMPAIGN_CONFIG.CAMP_RESPAWN_MAX_TICKS
            )
          : CAMPAIGN_CONFIG.CAMP_RESPAWN_TICKS;
      city.respawnReadyAtTick = tick + respawnDelay;
      if (city.id === 'barbarianCamp' && this.respawns.barbarianReadyAtTick >= 0) {
        this.respawns.barbarianReadyAtTick = Math.max(
          this.respawns.barbarianReadyAtTick,
          city.respawnReadyAtTick
        );
      }
      if (rome.stats) {
        rome.stats.campsCleared = (rome.stats.campsCleared || 0) + 1;
      }

      this._setCityOwnership(city, 'neutral');
      this._checkItalyUnification(tick);
      this._checkSicilyCaravanUnlock(tick);
      checkHeroUnlockMilestones(this._gameState, this._mapGrid, tick, this._eventBus);
      this._gameState.pushLog(
        'system',
        `${city.name} zerstört`,
        `Beute +${loot} Gold, Militaristen +${milDelta}`
      );
      this._eventBus.emit('campaign:targetRazed', {
        targetId: city.id,
        name: city.name,
        targetType: city.type,
        previousFaction,
        faction: 'rome',
        loot,
        militaristsDelta: milDelta,
        respawnReadyAtTick: city.respawnReadyAtTick,
        tick,
      });
      return;
    }

    // mode === 'occupy'
    const loot = city.occupyLoot || 25;
    const milDelta = city.occupyMilitaristsDelta || 3;
    if (politics) {
      politics.treasury += loot;
      politics.factions.militarists = clamp(politics.factions.militarists + milDelta, 0, 100);
      syncSenateFromCuria(rome);
      this._eventBus.emit('politics:curiaUpdated', { factionId: 'rome' });
    }

    city.razed = false;
    // Zurückeroberte Kernstädte sind sofort wieder Teil Italiens (keine Besatzung).
    city.occupied = !city.italianCore;
    city.respawnReadyAtTick = -1;
    city.loyalty = city.italianCore ? 100 : CAMPAIGN_CONFIG.OCCUPY_INITIAL_LOYALTY;
    city.garrisonHp = Math.max(20, Math.round(city.maxGarrisonHp * CAMPAIGN_CONFIG.OCCUPY_GARRISON_RATIO));
    city.revoltRiskDays = 0;
    city.nextCombatAtTick = 0;

    this._setCityOwnership(city, 'rome');
    this._checkItalyUnification(tick);
    this._checkSicilyCaravanUnlock(tick);
    checkHeroUnlockMilestones(this._gameState, this._mapGrid, tick, this._eventBus);

    if (rome.stats) {
      rome.stats.citiesOccupied = (rome.stats.citiesOccupied || 0) + 1;
    }

    this._gameState.pushLog(
      'system',
      `${city.name} eingenommen`,
      `Beute +${loot} Gold, Steuern +${city.taxIncomePerDay}/Tag, Loyalität ${city.loyalty}%`
    );
    this._eventBus.emit('campaign:targetOccupied', {
      targetId: city.id,
      name: city.name,
      targetType: city.type,
      previousFaction,
      faction: 'rome',
      loot,
      taxIncomePerDay: city.taxIncomePerDay,
      upkeepGrainPerDay: city.upkeepGrainPerDay,
      upkeepGoldPerDay: city.upkeepGoldPerDay,
      loyalty: city.loyalty,
      tick,
    });
  }

  /**
   * Wertet Rückeroberung oder Plünderung einer unbewachten römisch besetzten Stadt durch Feinde aus.
   * @param {any} city
   * @param {import('../units/unitTypes.js').UnitEntity} attacker
   * @param {number} tick
   */
  _resolveHostileCityCapture(city, attacker, tick) {
    if (this._isRaider(attacker) && city.type !== 'camp') {
      this._raidCity(city, attacker, tick);
      return;
    }

    const rome = this._gameState.factions.rome;
    const politics = rome ? ensureCuriaPolitics(rome) : null;
    if (rome) {
      rome.people = clamp(rome.people - 4, CAMPAIGN_CONFIG.POLITICAL_MIN, CAMPAIGN_CONFIG.POLITICAL_MAX);
      if (rome.stats) {
        rome.stats.citiesLost = (rome.stats.citiesLost || 0) + 1;
      }
    }

    if (
      attacker.faction === city.initialFaction ||
      (attacker.faction !== 'barbarians' && attacker.faction !== 'pirates')
    ) {
      city.occupied = false;
      city.razed = false;
      city.garrisonHp = Math.max(20, Math.round(city.maxGarrisonHp * CAMPAIGN_CONFIG.RECAPTURE_GARRISON_RATIO));
      city.loyalty = 60;
      city.revoltRiskDays = 0;
      city.respawnReadyAtTick = -1;
      this._setCityOwnership(city, attacker.faction);

      this._gameState.pushLog(
        'system',
        `${city.name} verloren`,
        `Von ${attacker.name} erobert`
      );
      this._eventBus.emit('campaign:cityRecaptured', {
        targetId: city.id,
        name: city.name,
        capturedBy: attacker.faction,
        attackerUnitId: attacker.id,
        tick,
      });
      this._checkRomeLostGameOver(attacker.faction);
      return;
    }

    // Fremde Plünderer (z. B. Barbaren plündern unbewachte punische Stadt)
    let plunderedGold = 0;
    if (politics) {
      plunderedGold = Math.min(politics.treasury, CAMPAIGN_CONFIG.PLUNDER_TREASURY_LOSS);
      politics.treasury = Math.max(0, politics.treasury - plunderedGold);
      syncSenateFromCuria(rome);
      this._eventBus.emit('politics:curiaUpdated', { factionId: 'rome' });
    }

    city.occupied = false;
    city.razed = true;
    city.garrisonHp = 0;
    city.loyalty = 0;
    city.revoltRiskDays = 0;
    city.respawnReadyAtTick = city.type === 'camp' ? tick + CAMPAIGN_CONFIG.CAMP_RESPAWN_TICKS : -1;
    this._setCityOwnership(city, 'neutral');

    this._gameState.pushLog(
      'system',
      `${city.name} geplündert`,
      `${attacker.name} plündert die unbewachte Stadt (-${plunderedGold} Gold)`
    );
    this._eventBus.emit('campaign:cityPlundered', {
      targetId: city.id,
      name: city.name,
      plunderedBy: attacker.faction,
      plunderedGold,
      tick,
    });
    this._checkRomeLostGameOver(attacker.faction);
  }

  /** Räuber und Barbaren plündern nur; das Bürgerkriegs-Heer zählt nicht dazu. */
  /** Wirbt sofort ein Söldnerheer an (teuer, hoher Sold). */
  hireMercenaries(factionId) {
    const factionObj = this._gameState.factions[factionId];
    const politics = factionObj ? ensureCuriaPolitics(factionObj) : null;
    if (!politics || factionObj.isAI !== true) return { ok: false, reason: 'invalid_faction' };
    if (isDemilitarized(this._gameState, factionId, this._currentBaseTick)) {
      return { ok: false, reason: 'Kriegsverbot: keine Rüstung erlaubt' };
    }
    const city = this._resolveBarracksCity(factionId, factionId);
    if (!city) return { ok: false, reason: 'Keine Hauptstadt' };
    const count = this._unitsModule
      .getAllUnits()
      .filter((u) => u.alive && u.faction === factionId && u.mercenary).length;
    if (count >= CAMPAIGN_CONFIG.MERCENARY_MAX) return { ok: false, reason: 'Keine Söldner verfügbar' };
    if (politics.treasury < CAMPAIGN_CONFIG.MERCENARY_COST_GOLD) return { ok: false, reason: 'Nicht genug Gold' };

    politics.treasury -= CAMPAIGN_CONFIG.MERCENARY_COST_GOLD;
    const unit = this._unitsModule.spawnUnit({
      name: `Söldnerheer ${++this._mercenaryCount}`,
      faction: factionId,
      type: landArmyTypeOf(factionId),
      landClass: 'cohors',
      col: city.col,
      row: city.row,
    });
    unit.mercenary = true;
    unit.upkeepPerDay = CAMPAIGN_CONFIG.MERCENARY_UPKEEP_GOLD;
    return { ok: true, unit };
  }

  /** Leere Kasse: Alle Söldner des Staates meutern und ziehen als Freischärler gegen die Hauptstadt. */
  _revoltMercenaries(factionId, units) {
    const capital = this._mapGrid.getCity(factionId);
    let count = 0;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.alive || u.faction !== factionId || !u.mercenary) continue;
      u.faction = 'barbarians';
      u.mercenary = false;
      u.civilWar = true; // Heer, kein Räuber
      u.targetId = null;
      u.combatState = 'none';
      u.path.length = 0;
      u.pathIndex = 0;
      u.state = 'idle';
      if (capital) this._unitsModule.issueMoveOrder(u.id, capital.col, capital.row);
      count += 1;
    }
    if (!count) return;
    const name = this._gameState.factions[factionId]?.name || factionId;
    this._gameState.pushLog('system', 'Söldneraufstand!', `${name}: Sold bleibt aus, ${count} Heer(e) meutern`);
    this._eventBus.emit('campaign:mercenaryRevolt', { factionId, count });
  }

  /** Roms Seeleute sind Karthago unterlegen, bis die Enterbrücke (Corvus) erforscht ist. */
  _punicSeaMalus(attacker, defender) {
    if (attacker.faction !== 'rome' || defender.faction !== 'carthage') return 1;
    if (attacker.domain !== 'sea' || attacker.isEmbarked || defender.domain !== 'sea') return 1;
    if (isResearchSpecialUnlocked(this._gameState, 'navy_corvus')) return 1;
    return CAMPAIGN_CONFIG.PUNIC_SEA_MALUS;
  }

  /** Nächstes Seefeld an einer Küstenstadt (ringweise, deterministisch) oder null im Binnenland. */
  _coastTileNear(city) {
    for (let r = 1; r <= CAMPAIGN_CONFIG.PUNIC_RAID_COAST_RADIUS; r++) {
      for (let dr = -r; dr <= r; dr++) {
        for (let dc = -r; dc <= r; dc++) {
          if (Math.max(Math.abs(dc), Math.abs(dr)) !== r) continue;
          if (this._mapGrid.isPassable(city.col + dc, city.row + dr, 'sea')) {
            return { col: city.col + dc, row: city.row + dr };
          }
        }
      }
    }
    return null;
  }

  /** Überfallziel: römische Stadt auf der italischen Halbinsel, deren Schonfrist abgelaufen ist. */
  _isPunicRaidTarget(city, tick) {
    return Boolean(
      city &&
        city.faction === 'rome' &&
        !city.razed &&
        city.type !== 'camp' &&
        !(tick < city.raidProtectedUntilTick) &&
        this._isInItaly(city.col, city.row)
    );
  }

  _findPunicRaidTarget(fleet, tick) {
    let best = null;
    let bestDistSq = Infinity;
    for (const city of this._mapGrid.getAllCities()) {
      if (!this._isPunicRaidTarget(city, tick) || !this._coastTileNear(city)) continue;
      const dx = city.col - fleet.currPos.x;
      const dy = city.row - fleet.currPos.y;
      if (dx * dx + dy * dy < bestDistSq) {
        bestDistSq = dx * dx + dy * dy;
        best = city;
      }
    }
    return best;
  }

  /** Eine Legion oder Kriegsflotte Roms in der Nähe schützt die Küste. */
  _isCoastGuarded(city, units) {
    if (this._hasRomanLandGuardNear(city, units, CAMPAIGN_CONFIG.OCCUPY_ORDER_RADIUS_SQ)) return true;
    return units.some(
      (u) =>
        u.alive &&
        u.faction === 'rome' &&
        u.domain === 'sea' &&
        (u.currPos.x - city.col) ** 2 + (u.currPos.y - city.row) ** 2 <= CAMPAIGN_CONFIG.PUNIC_RAID_GUARD_RADIUS_SQ
    );
  }

  /** Im Krieg plündern karthagische Flotten die italische Küste. */
  _updateCarthageRaids(tick) {
    if (tick % CAMPAIGN_CONFIG.PUNIC_RAID_CHECK_TICKS !== 0) return;
    const atWar = getDiplomacyRelation(this._gameState, 'carthage', 'rome')?.status === 'war';
    const units = this._unitsModule.getAllUnits();

    for (let i = 0; i < units.length; i++) {
      const fleet = units[i];
      if (!fleet.alive || fleet.faction !== 'carthage' || fleet.domain !== 'sea') continue;
      if (fleet.combatState === 'fighting' || fleet.aiRepairing || fleet.aiDefenseFleet) continue;
      if (!atWar) {
        fleet.raidTargetId = null;
        continue;
      }
      if (tick < (fleet.nextRaidAtTick || 0)) continue;

      let city = fleet.raidTargetId ? this._mapGrid.getCity(fleet.raidTargetId) : null;
      if (!this._isPunicRaidTarget(city, tick)) city = this._findPunicRaidTarget(fleet, tick);
      fleet.raidTargetId = city ? city.id : null;
      if (!city) continue;

      const dx = fleet.currPos.x - city.col;
      const dy = fleet.currPos.y - city.row;
      if (dx * dx + dy * dy > CAMPAIGN_CONFIG.PUNIC_RAID_RANGE_SQ) {
        const coast = this._coastTileNear(city);
        if (fleet.state === 'idle') this._unitsModule.issueMoveOrder(fleet.id, coast.col, coast.row);
      } else if (!this._isCoastGuarded(city, units)) {
        this._raidCity(city, fleet, tick);
        fleet.raidTargetId = null;
        fleet.nextRaidAtTick = tick + CAMPAIGN_CONFIG.PUNIC_RAID_COOLDOWN_TICKS;
        const home = this._findOwnPort('carthage');
        if (home) this._unitsModule.issueMoveOrder(fleet.id, home.col, home.row);
      }
    }
  }

  /** Messana-Hilfe: Die Mamertiner öffnen Rom die Tore. */
  _occupyMessana() {
    const city = this._mapGrid.getCity('messana');
    if (!city || city.faction !== 'neutral' || city.razed) return;
    city.occupied = true;
    city.loyalty = CAMPAIGN_CONFIG.MESSANA_LOYALTY;
    city.garrisonHp = Math.max(20, Math.round(city.maxGarrisonHp * CAMPAIGN_CONFIG.OCCUPY_GARRISON_RATIO));
    city.revoltRiskDays = 0;
    city.nextCombatAtTick = 0;
    this._setCityOwnership(city, 'rome');
    this._gameState.pushLog('system', 'Messana öffnet die Tore', 'Römische Besatzung an der Meerenge');
  }

  _isRaider(unit) {
    return (unit.faction === 'barbarians' || unit.faction === 'pirates') && !unit.civilWar;
  }

  /** Ausbauwert: 1 für die Stadt selbst plus alle Gebäudestufen. */
  _cityBuildValue(city) {
    let value = 1;
    for (const key in city.buildings) value += city.buildings[key] || 0;
    return value;
  }

  /**
   * Überfall: Die Stadt bleibt stehen. Geraubt wird vom gesamten Vorrat der Anteil
   * Ausbauwert der Stadt / Ausbauwerte aller römischen Städte (bei nur einer Stadt höchstens die Hälfte).
   * @param {any} city
   * @param {import('../units/unitTypes.js').UnitEntity} raider
   * @param {number} tick
   */
  _raidCity(city, raider, tick) {
    const rome = this._gameState.factions.rome;
    const politics = ensureCuriaPolitics(rome);

    let total = 0;
    let count = 0;
    for (const c of this._mapGrid.getAllCities()) {
      if (c.faction !== 'rome' || c.razed || c.type === 'camp') continue;
      total += this._cityBuildValue(c);
      count += 1;
    }
    const value = count > 1 ? this._cityBuildValue(city) : 1;
    const divisor = count > 1 ? total : 2;
    const share = (stock) => Math.floor((Math.max(0, Math.floor(stock)) * value) / divisor);

    const plunderedGold = politics ? share(politics.treasury) : 0;
    const plunderedGrain = share(rome.grain || 0);
    if (politics) politics.treasury -= plunderedGold;
    rome.grain -= plunderedGrain;
    rome.people = clamp(
      rome.people - CAMPAIGN_CONFIG.RAID_PEOPLE_PENALTY,
      CAMPAIGN_CONFIG.POLITICAL_MIN,
      CAMPAIGN_CONFIG.POLITICAL_MAX
    );

    city.raidProtectedUntilTick = tick + CAMPAIGN_CONFIG.RAID_PROTECTION_TICKS;
    city.garrisonHp = Math.max(20, Math.round(city.maxGarrisonHp * CAMPAIGN_CONFIG.RAID_GARRISON_RATIO));
    city.nextCombatAtTick = 0;

    // Alle Räuber vor dieser Stadt ziehen mit der Beute ab
    for (const unit of this._unitsModule.getAllUnits()) {
      if (!unit.alive || unit.domain !== 'land' || !this._isRaider(unit)) continue;
      const dx = unit.currPos.x - city.col;
      const dy = unit.currPos.y - city.row;
      if (unit !== raider && dx * dx + dy * dy > CAMPAIGN_CONFIG.COMBAT_RANGE_SQ) continue;
      unit.retreating = true;
      unit.combatState = 'none';
      const camp = this._mapGrid.getPoi('barbarianCamp');
      if (camp) this._unitsModule.issueMoveOrder(unit.id, camp.col, camp.row);
    }

    if (politics) {
      syncSenateFromCuria(rome);
      this._eventBus.emit('politics:curiaUpdated', { factionId: 'rome' });
    }
    this._gameState.pushLog(
      'system',
      `${city.name} überfallen`,
      `${raider.name} rauben ${plunderedGold} Gold und ${plunderedGrain} Getreide und ziehen ab`
    );
    this._eventBus.emit('campaign:cityPlundered', {
      targetId: city.id,
      name: city.name,
      plunderedBy: raider.faction,
      plunderedGold,
      plunderedGrain,
      tick,
    });
  }

  /** Abziehende Räuber verschwinden, sobald sie ihr Lager erreichen (oder nicht weiterkommen). */
  _updateRetreatingRaiders(tick) {
    const units = this._unitsModule.getAllUnits();
    const camp = this._mapGrid.getPoi('barbarianCamp');
    for (let i = units.length - 1; i >= 0; i--) {
      const unit = units[i];
      if (!unit.retreating || !unit.alive || unit.combatState === 'fighting') continue;
      const dx = camp ? unit.currPos.x - camp.col : 0;
      const dy = camp ? unit.currPos.y - camp.row : 0;
      const home = !camp || dx * dx + dy * dy <= CAMPAIGN_CONFIG.COMBAT_RANGE_SQ;
      if (!home && unit.state !== 'idle') continue;
      // Nach einem Gefecht erneut losschicken
      if (!home && this._unitsModule.issueMoveOrder(unit.id, camp.col, camp.row)?.ok) continue;

      this._unitsModule.removeUnit(unit.id);
      for (const other of this._unitsModule.getAllUnits()) {
        if (other.interceptTargetId !== unit.id) continue;
        other.interceptTargetId = null;
        if (other.patrolZone) {
          this._unitsModule.resumePatrol(other.id);
        } else {
          other.path.length = 0;
          other.pathIndex = 0;
          other.state = 'idle';
        }
      }
      if (this._activeBarbarianId === unit.id) {
        this._activeBarbarianId = null;
        this.respawns.barbarianReadyAtTick = tick + CAMPAIGN_CONFIG.BARBARIAN_RESPAWN_TICKS;
      }
    }
  }

  /**
   * Reißt eine eingenommene Stadt gegen einmalige Goldbeute zur Ruine ab.
   * Nur ehemals fremde Städte unter römischer Herrschaft, keine Lager.
   * @param {string} cityId
   */
  razeCity(cityId) {
    const rome = this._gameState.factions.rome;
    const politics = rome ? ensureCuriaPolitics(rome) : null;
    const city = this._mapGrid.getCity(cityId);
    if (!politics || !isRazeableCity(city)) return { ok: false, reason: 'not_razeable' };

    const tick = this._currentBaseTick;
    const loot = city.razeLoot || 80;
    const milDelta = city.razeMilitaristsDelta || 8;

    // Laufende Bauaufträge der Stadt abbrechen und erstatten
    let refund = 0;
    const queue = rome.constructionQueue || [];
    for (let i = queue.length - 1; i >= 0; i--) {
      if (queue[i].cityId !== city.id) continue;
      refund += queue[i].costGold || 0;
      queue.splice(i, 1);
    }

    politics.treasury += loot + refund;
    politics.factions.militarists = clamp(politics.factions.militarists + milDelta, 0, 100);
    syncSenateFromCuria(rome);
    this._eventBus.emit('politics:curiaUpdated', { factionId: 'rome' });

    city.garrisonHp = 0;
    city.razed = true;
    city.occupied = false;
    city.loyalty = 0;
    city.revoltRiskDays = 0;
    city.nextCombatAtTick = 0;
    city.respawnReadyAtTick = -1;
    city.pendingTradeGold = 0;
    city.pendingTradeGrain = 0;
    city.hostages = false;
    if (city.colonia) {
      city.colonia = false;
      city.italianCore = false;
    }
    if (rome.stats) rome.stats.citiesRazed = (rome.stats.citiesRazed || 0) + 1;

    this._setCityOwnership(city, 'neutral');
    this._checkItalyUnification(tick);
    this._checkSicilyCaravanUnlock(tick);
    checkHeroUnlockMilestones(this._gameState, this._mapGrid, tick, this._eventBus);
    this._gameState.pushLog('system', `${city.name} zerstört`, `Beute +${loot} Gold, Militaristen +${milDelta}`);
    this._eventBus.emit('campaign:targetRazed', {
      targetId: city.id,
      name: city.name,
      targetType: city.type,
      previousFaction: 'rome',
      faction: 'rome',
      loot,
      militaristsDelta: milDelta,
      respawnReadyAtTick: -1,
      tick,
    });
    return { ok: true, cityId: city.id, loot, refund };
  }

  /**
   * Beginnt den Wiederaufbau einer Ruine durch Rom (Kosten sofort, Fertigstellung nach Bauzeit).
   * @param {string} cityId
   */
  rebuildCity(cityId, { colonia = false } = {}) {
    const rome = this._gameState.factions.rome;
    const politics = rome ? ensureCuriaPolitics(rome) : null;
    const city = this._mapGrid.getCity(cityId);
    if (!politics || !city || !city.razed || city.type === 'camp') {
      return { ok: false, reason: 'not_a_ruin' };
    }
    if (city.rebuildReadyAtTick >= 0) return { ok: false, reason: 'already_rebuilding' };

    if (colonia && politics.senateMode !== 'autocracy') return { ok: false, reason: 'senate_still_rules' };

    const costGold = colonia ? CAMPAIGN_CONFIG.COLONIA_COST_GOLD : CAMPAIGN_CONFIG.REBUILD_COST_GOLD;
    const costGrain = colonia ? CAMPAIGN_CONFIG.COLONIA_COST_GRAIN : CAMPAIGN_CONFIG.REBUILD_COST_GRAIN;
    if (politics.treasury < costGold) return { ok: false, reason: 'insufficient_gold', costGold };
    if (rome.grain < costGrain) return { ok: false, reason: 'insufficient_grain', costGrain };

    politics.treasury -= costGold;
    rome.grain -= costGrain;
    city.rebuildReadyAtTick = this._currentBaseTick + CAMPAIGN_CONFIG.REBUILD_TICKS;
    city.coloniaPending = colonia;

    syncSenateFromCuria(rome);
    this._eventBus.emit('politics:curiaUpdated', { factionId: 'rome' });
    this._gameState.pushLog('system', `Wiederaufbau von ${city.name}`, `-${costGold} Gold, -${costGrain} Getreide`);
    return { ok: true, cityId: city.id, readyAtBaseTick: city.rebuildReadyAtTick, costGold, costGrain };
  }

  /**
   * Geiseln halten eine italische Stadt treu, solange ein feindliches Heer in Italien steht.
   * @param {string} cityId
   */
  takeHostages(cityId) {
    const rome = this._gameState.factions.rome;
    const politics = rome ? ensureCuriaPolitics(rome) : null;
    const city = this._mapGrid.getCity(cityId);
    if (!politics || !city || city.faction !== 'rome' || !city.invader) return { ok: false, reason: 'no_invasion' };
    if (city.hostages) return { ok: false, reason: 'already_held' };
    const costGold = CAMPAIGN_CONFIG.HOSTAGE_COST_GOLD;
    if (politics.treasury < costGold) return { ok: false, reason: 'insufficient_gold', costGold };

    politics.treasury -= costGold;
    city.hostages = true;
    syncSenateFromCuria(rome);
    this._eventBus.emit('politics:curiaUpdated', { factionId: 'rome' });
    this._gameState.pushLog('system', `Geiseln aus ${city.name}`, `-${costGold} Gold, die Stadt bleibt treu`);
    return { ok: true, cityId: city.id, costGold };
  }

  _isInItaly(col, row) {
    return this._mapGrid.isItalyPeninsula?.[row * this._mapGrid.cols + col] === 1;
  }

  /** Feindliches Heer auf der italischen Halbinsel (Karthago zuerst), ohne Barbaren & Räuber. */
  _findItalyInvader(units) {
    let invader = null;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.alive || u.domain !== 'land' || u.isEmbarked || u.faction === 'rome') continue;
      if (!isDiplomaticFaction(u.faction) || !canAttackFaction(this._gameState, u.faction, 'rome')) continue;
      if (!this._isInItaly(u.currentTile.col, u.currentTile.row)) continue;
      if (u.faction === 'carthage') return u.faction;
      invader = u.faction;
    }
    return invader;
  }

  /** Stellt fertig wiederaufgebaute Städte klein (ohne Gebäude) unter römische Herrschaft. */
  _processRebuilds(tick) {
    for (const city of this._mapGrid.getAllCities()) {
      if (!(city.rebuildReadyAtTick >= 0) || tick < city.rebuildReadyAtTick) continue;
      city.rebuildReadyAtTick = -1;
      if (!city.razed) continue;

      // Colonia: römische Kernstadt mit vervielfachtem Ertrag
      if (city.coloniaPending || city.colonia) {
        city.colonia = city.coloniaPending === true;
        city.italianCore = city.colonia;
        if (city.colonia) {
          city.upkeepGoldPerDay = 0;
          city.upkeepGrainPerDay = 0;
        }
        city.coloniaPending = false;
      }
      if (this._gameState.campaign?.italyIntegrated && ITALIAN_RIVAL_CAPITALS.includes(city.id)) {
        city.italianCore = true;
        city.upkeepGoldPerDay = 0;
        city.upkeepGrainPerDay = 0;
      }
      city.razed = false;
      city.occupied = !city.italianCore && city.id !== 'rome';
      city.loyalty = city.occupied ? CAMPAIGN_CONFIG.REBUILD_LOYALTY : 100;
      city.garrisonHp = Math.max(20, Math.round(city.maxGarrisonHp * CAMPAIGN_CONFIG.REBUILD_GARRISON_RATIO));
      city.revoltRiskDays = 0;
      city.nextCombatAtTick = 0;
      for (const key in city.buildings) city.buildings[key] = 0;
      this._setCityOwnership(city, 'rome');
      this._checkItalyUnification(tick);
      this._checkSicilyCaravanUnlock(tick);
      checkHeroUnlockMilestones(this._gameState, this._mapGrid, tick, this._eventBus);

      this._gameState.pushLog('system', `${city.name} wiederaufgebaut`, 'Die Stadt gehört nun zu Rom');
      this._eventBus.emit('campaign:cityRebuilt', { targetId: city.id, name: city.name, tick });
    }
  }

  /**
   * Prüft deterministisch, ob Rom (`'rome'`) gefallen ist (`faction !== 'rome'` oder `razed === true`).
   * Setzt `state.gameOver`, pausiert die Simulation über `modalPauseCount++` und emittiert `campaign:gameOver`.
   * @param {string | null} [conquerorHint=null]
   * @returns {boolean}
   */
  _checkRomeLostGameOver(conquerorHint = null) {
    if (!this._gameState || this._gameState.gameOver) return false;
    const romeCity =
      this._mapGrid && typeof this._mapGrid.getCity === 'function'
        ? this._mapGrid.getCity('rome')
        : null;
    if (!romeCity) return false;
    if (romeCity.faction === 'rome' && romeCity.razed !== true) {
      return false;
    }

    const dayCount =
      typeof this._gameState.units?.dayTicksProcessed === 'number' &&
      this._gameState.units.dayTicksProcessed > 0
        ? Math.floor(this._gameState.units.dayTicksProcessed)
        : Math.floor(this._currentBaseTick / 10);
    const conquerorFaction =
      conquerorHint ||
      (romeCity.faction && romeCity.faction !== 'rome' ? romeCity.faction : 'unknown');

    this._gameState.gameOver = {
      reason: 'ROME_LOST',
      conquerorFaction,
      dayCount,
    };

    const pauseStack = this._gameState._timeSystem?.pauseStack;
    if (pauseStack && typeof pauseStack.pushModalPause === 'function') {
      pauseStack.pushModalPause('game_over');
    }

    if (typeof this._gameState.pushLog === 'function') {
      this._gameState.pushLog(
        'system',
        'Roma Victa – Niederlage',
        `Rom ist an ${conquerorFaction} gefallen (Tag ${dayCount})`
      );
    }
    if (this._eventBus) {
      this._eventBus.emit('campaign:gameOver', this._gameState.gameOver);
    }
    return true;
  }

  /**
   * Tages-Tick-Pflichten & Erträge für alle von Rom besetzten Städte und Stützpunkte:
   * - Steuereinnahmen (+taxIncomePerDay) & Garnisons-Sold (-upkeepGoldPerDay)
   * - Versorgung (-upkeepGrainPerDay)
   * - Ordnung & Loyalität (0..100; bei < 20 Aufstandsgefahr / Rückfall)
   * @param {any} rome
   * @param {any} politics
   * @param {Array<import('../units/unitTypes.js').UnitEntity>} units
   * @returns {boolean} true wenn Curia/Treasury geändert wurde
   */
  _updateOccupiedCitiesDaily(rome, politics, units) {
    if (typeof this._mapGrid.getAllCities !== 'function') return false;
    const cities = this._mapGrid.getAllCities();
    let changed = false;
    const invader = this._findItalyInvader(units);

    for (let i = 0; i < cities.length; i++) {
      const city = cities[i];
      if (city.faction !== 'rome' || (!city.occupied && !city.italianCore) || city.razed) continue;

      city.invader = city.initialFaction !== 'rome' && this._isInItaly(city.col, city.row) ? invader : null;
      if (!city.invader) city.hostages = false;

      // a) Tägliche Steuereinnahmen (+15% bei Optimaten-Ausrichtung, +25% bei Wirtschaft Stufe 3) & Garnisons-Sold
      if (politics) {
        const rawTax = city.taxIncomePerDay || 0;
        const stanceMult =
          politics.stance === 'optimates' ? CURIA_CONFIG.OPTIMATES_TAX_BONUS_MULT : 1;
        const researchTaxMult = getResearchBonuses(this._gameState, 'rome').occupiedTaxMult;
        const coloniaMult = city.colonia ? CAMPAIGN_CONFIG.COLONIA_TAX_MULT : 1;
        const effectiveTax = Math.round(rawTax * stanceMult * researchTaxMult * coloniaMult);
        let directTax = effectiveTax;
        if (this._shipsTaxBySea(city)) {
          city.pendingTradeGold = (city.pendingTradeGold || 0) + effectiveTax;
          directTax = 0;
        }
        const hostageCost = city.hostages ? CAMPAIGN_CONFIG.HOSTAGE_UPKEEP_GOLD : 0;
        const netGold = directTax - (city.upkeepGoldPerDay || 0) - hostageCost;
        if (netGold !== 0) {
          politics.treasury = Math.max(0, politics.treasury + netGold);
          changed = true;
        }
      }

      const villaLvl = city.buildings?.villa_rustica || 0;
      if (villaLvl > 0 && this._shipsTaxBySea(city)) {
        city.pendingTradeGrain = (city.pendingTradeGrain || 0) + getBuildingLevelTotal('villa_rustica', villaLvl);
      }

      // b) Tägliche Versorgung (Getreide-Unterhalt wird zentral über getRomeGrainEconomy im Tages-Tick abgezogen)

      // c) Ordnung & Loyalität (Kernstädte wanken nur bei Invasion)
      if (city.italianCore) {
        const guarded =
          city.invader !== null &&
          this._hasRomanLandGuardNear(city, units, CAMPAIGN_CONFIG.OCCUPY_ORDER_RADIUS_SQ);
        if (city.invader && !guarded && !city.hostages) {
          city.loyalty = clamp(city.loyalty - CAMPAIGN_CONFIG.INVASION_LOYALTY_LOSS, 0, 100);
        } else if (!city.invader || guarded) {
          city.loyalty = clamp(city.loyalty + CAMPAIGN_CONFIG.OCCUPY_LOYALTY_GAIN_GUARDED, 0, 100);
        }
        if (this._checkRevolt(city, guarded, rome, politics)) changed = true;
        continue;
      }
      const hasGrain = rome.grain > 0;
      const hasRomanGuard = this._hasRomanLandGuardNear(
        city,
        units,
        CAMPAIGN_CONFIG.OCCUPY_ORDER_RADIUS_SQ
      );
      const hasHostileThreat = this._hasHostileLandThreatNear(
        city,
        units,
        CAMPAIGN_CONFIG.OCCUPY_ORDER_RADIUS_SQ
      );
      const orderSecured =
        hasRomanGuard ||
        city.hostages ||
        (city.loyalty >= CAMPAIGN_CONFIG.OCCUPY_PACIFIED_LOYALTY &&
          !hasHostileThreat &&
          rome.people >= 30);

      if (!hasGrain) {
        city.loyalty = clamp(city.loyalty - CAMPAIGN_CONFIG.OCCUPY_LOYALTY_LOSS_STARVATION, 0, 100);
      } else if (hasHostileThreat && !hasRomanGuard) {
        city.loyalty = clamp(city.loyalty - CAMPAIGN_CONFIG.OCCUPY_LOYALTY_LOSS_THREATENED, 0, 100);
      } else if (city.invader && !hasRomanGuard && !city.hostages) {
        city.loyalty = clamp(city.loyalty - CAMPAIGN_CONFIG.INVASION_LOYALTY_LOSS, 0, 100);
      } else if (orderSecured) {
        const gain = hasRomanGuard
          ? CAMPAIGN_CONFIG.OCCUPY_LOYALTY_GAIN_GUARDED
          : CAMPAIGN_CONFIG.OCCUPY_LOYALTY_GAIN_PACIFIED;
        city.loyalty = clamp(city.loyalty + gain, 0, 100);
        city.revoltRiskDays = 0;
        if (city.nextCombatAtTick === 0 && city.garrisonHp < city.maxGarrisonHp) {
          city.garrisonHp = Math.min(
            city.maxGarrisonHp,
            city.garrisonHp + CAMPAIGN_CONFIG.OCCUPY_DAILY_GARRISON_REPAIR
          );
        }
      } else {
        city.loyalty = clamp(city.loyalty - CAMPAIGN_CONFIG.OCCUPY_LOYALTY_LOSS_UNGUARDED, 0, 100);
      }

      // d) Aufstand / Rückfall bei Loyalität < 20
      if (this._checkRevolt(city, hasRomanGuard, rome, politics)) changed = true;
    }

    this._dispatchGoldShips();
    return changed;
  }

  /** Warnt bei niedriger Loyalität und löst nach der Gnadenfrist den Aufstand aus. */
  _checkRevolt(city, hasRomanGuard, rome, politics) {
    if (city.loyalty >= CAMPAIGN_CONFIG.OCCUPY_REVOLT_THRESHOLD) {
      city.revoltRiskDays = 0;
      return false;
    }
    city.revoltRiskDays += 1;
    this._eventBus.emit('campaign:cityUnrest', {
      targetId: city.id,
      name: city.name,
      loyalty: city.loyalty,
      revoltRiskDays: city.revoltRiskDays,
    });

    const revoltTriggered =
      city.loyalty <= 0 ||
      (!hasRomanGuard && city.revoltRiskDays >= CAMPAIGN_CONFIG.OCCUPY_REVOLT_GRACE_DAYS) ||
      (city.loyalty <= 10 && city.revoltRiskDays >= CAMPAIGN_CONFIG.OCCUPY_REVOLT_GRACE_DAYS + 1);
    if (!revoltTriggered) return false;
    this._triggerCityRevolt(city, rome, politics);
    return true;
  }

  /**
   * Löst bei anhaltend niedriger Loyalität (< 20) den deterministischen Aufstand/Rückfall aus.
   * @param {any} city
   * @param {any} rome
   * @param {any} politics
   */
  _triggerCityRevolt(city, rome, politics) {
    // Während einer Invasion laufen Kernstädte (und jede Stadt bei Karthagos Heer) zum Eindringling über
    const defectsToInvader = city.invader && (city.italianCore || city.invader === 'carthage');
    const revertFaction = defectsToInvader
      ? city.invader
      : city.initialFaction && city.initialFaction !== 'rome' ? city.initialFaction : 'barbarians';
    city.hostages = false;
    city.invader = null;
    city.occupied = false;
    city.razed = false;
    city.loyalty = 55;
    city.garrisonHp = Math.max(20, Math.round(city.maxGarrisonHp * CAMPAIGN_CONFIG.REVOLT_GARRISON_RATIO));
    city.revoltRiskDays = 0;
    city.nextCombatAtTick = 0;

    this._setCityOwnership(city, revertFaction);

    rome.people = clamp(rome.people - 4, CAMPAIGN_CONFIG.POLITICAL_MIN, CAMPAIGN_CONFIG.POLITICAL_MAX);
    if (politics) {
      politics.factions.optimates = clamp(politics.factions.optimates - 3, 0, 100);
    }
    if (rome.stats) {
      rome.stats.citiesLost = (rome.stats.citiesLost || 0) + 1;
    }

    this._gameState.pushLog(
      'system',
      `Aufstand in ${city.name}!`,
      revertFaction === 'neutral'
        ? 'Die Stadt ist wieder frei'
        : `Die Stadt fällt an ${this._gameState.factions[revertFaction]?.name || 'die Barbaren'} zurück`
    );
    this._eventBus.emit('campaign:cityRevolted', {
      targetId: city.id,
      name: city.name,
      previousFaction: 'rome',
      newFaction: revertFaction,
      tick: this._currentBaseTick,
    });
  }
}
