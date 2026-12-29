// @ts-check

import { TIME_CONFIG } from '../time/timeConfig.js';
import { BUILDINGS_CATALOG, getBuildingIdsByCategory } from './buildingsModule.js';

/**
 * 2D-Logikmodul für das römische Forschungssystem (0-Gold-Forschung, Meilensteine & Akademie-Skalierung).
 *
 * Invarianten:
 * - Deterministische Integer-Ziel-Ticks (`readyAtBaseTick`).
 * - Maximal 1 laufende Forschung pro Fraktion gleichzeitig.
 * - 3 Zweige (`economy`, `army`, `navy`) mit je 4 Stufen plus Sonderforschungen; Stufe 1 ist gratis freigeschaltet.
 * - Forschung kostet 0 Gold; höhere Stufen erfordern konkrete Reichs-/Kampf-Meilensteine & Akademie-Stufen.
 * - Vollständig kompatibel mit Alt-States ohne `faction.research` oder `landVictories`/`seaVictories`.
 */

/** @typedef {'economy' | 'army' | 'navy'} ResearchBranchId */

/** @type {ReadonlyArray<ResearchBranchId>} */
export const RESEARCH_BRANCH_IDS = Object.freeze(['economy', 'army', 'navy']);

export const RESEARCH_MIN_LEVEL = 1;
export const RESEARCH_MAX_LEVEL = 4;

const TICKS_PER_DAY = TIME_CONFIG.BASE_TICKS_PER_DAY;

/** Basis-Forschungsdauer pro Stufe in Spieltagen (Stufe I..IV) */
export const RESEARCH_BASE_DAYS_BY_LEVEL = Object.freeze([0, 14, 100, 210]);

/** Akademie-Forschungsdauer-Reduktion je höchster Akademie-Stufe im Reich (0..4) */
export const ACADEMY_REDUCTION_BY_LEVEL = Object.freeze([0, 0.3, 0.5, 0.65, 0.78]);

/**
 * Datengetriebener Forschungskatalog (3 Zweige × 4 Stufen, 0 Gold Kosten).
 */
export const RESEARCH_CATALOG = Object.freeze({
  economy: Object.freeze({
    id: /** @type {'economy'} */ ('economy'),
    label: 'Wirtschaft',
    levels: Object.freeze([
      Object.freeze({
        id: 'economy_1',
        level: 1,
        name: 'Grundversorgung',
        costGold: 0,
        durationDays: 0,
        durationTicks: 0,
        effectText: 'Schaltet Landgüter, Marktplatz & Kornspeicher (Stufe I) frei',
      }),
      Object.freeze({
        id: 'economy_2',
        level: 2,
        name: 'Landwirtschaftsreform',
        costGold: 0,
        durationDays: 14,
        durationTicks: 14 * TICKS_PER_DAY,
        effectText: 'Schaltet Wirtschaftsgebäude bis Stufe II frei',
      }),
      Object.freeze({
        id: 'economy_3',
        level: 3,
        name: 'Provinzialsteuerwesen',
        costGold: 0,
        durationDays: 100,
        durationTicks: 100 * TICKS_PER_DAY,
        effectText: 'Wirtschaftsgebäude Stufe III · +25 % Steuern auf besetzte Städte',
      }),
      Object.freeze({
        id: 'economy_4',
        level: 4,
        name: 'Annona-System',
        costGold: 0,
        durationDays: 210,
        durationTicks: 210 * TICKS_PER_DAY,
        effectText: 'Wirtschaftsgebäude Stufe IV · +100 Getreidelager · +0,08 Volks-Drift/T',
      }),
    ]),
  }),
  army: Object.freeze({
    id: /** @type {'army'} */ ('army'),
    label: 'Heer',
    levels: Object.freeze([
      Object.freeze({
        id: 'army_1',
        level: 1,
        name: 'Bürgeraufgebot',
        costGold: 0,
        durationDays: 0,
        durationTicks: 0,
        effectText: 'Schaltet Kaserne (Stufe I) & Zenturie frei',
      }),
      Object.freeze({
        id: 'army_2',
        level: 2,
        name: 'Kohortentaktik',
        costGold: 0,
        durationDays: 14,
        durationTicks: 14 * TICKS_PER_DAY,
        effectText: 'Kaserne Stufe II · Kohorte · +15 % Marschtempo (Land)',
      }),
      Object.freeze({
        id: 'army_3',
        level: 3,
        name: 'Legionsreform',
        costGold: 0,
        durationDays: 100,
        durationTicks: 100 * TICKS_PER_DAY,
        effectText: 'Kaserne Stufe III · volle 4/4-Legion inkl. Merge · +15 % Kampfwerte',
      }),
      Object.freeze({
        id: 'army_4',
        level: 4,
        name: 'Berufsheer & Heereslogistik',
        costGold: 0,
        durationDays: 210,
        durationTicks: 210 * TICKS_PER_DAY,
        effectText: 'Kaserne Stufe IV · −25 % Getreide-Unterhalt · +15 % Kampfwerte',
      }),
    ]),
  }),
  navy: Object.freeze({
    id: /** @type {'navy'} */ ('navy'),
    label: 'Flotte',
    levels: Object.freeze([
      Object.freeze({
        id: 'navy_1',
        level: 1,
        name: 'Küstenwache',
        costGold: 0,
        durationDays: 0,
        durationTicks: 0,
        effectText: 'Schaltet Fähre & Liburne frei',
      }),
      Object.freeze({
        id: 'navy_2',
        level: 2,
        name: 'Triremen-Flottenbau',
        costGold: 0,
        durationDays: 14,
        durationTicks: 14 * TICKS_PER_DAY,
        effectText: 'Schaltet Trireme frei · +20 % Patrouillenfläche',
      }),
      Object.freeze({
        id: 'navy_3',
        level: 3,
        name: 'Schwere Schlachtschiffe',
        costGold: 0,
        durationDays: 100,
        durationTicks: 100 * TICKS_PER_DAY,
        effectText: 'Schaltet Quinquereme frei · +25 % Kampfkraft (Trireme & Quinquereme)',
      }),
      Object.freeze({
        id: 'navy_4',
        level: 4,
        name: 'Serienwerften & Seeherrschaft',
        costGold: 0,
        durationDays: 210,
        durationTicks: 210 * TICKS_PER_DAY,
        effectText: '−25 % Schiffsbauzeit · −20 % Schiffskosten · +15 % Patrouillenfläche',
      }),
    ]),
  }),
});

/**
 * Sonder-Forschungsknoten (Abzweigungen innerhalb eines Zweigs, 0 Gold Kosten).
 */
export const RESEARCH_SPECIAL_NODES = Object.freeze({
  economy_aqueduct: Object.freeze({
    id: 'economy_aqueduct',
    branch: /** @type {'economy'} */ ('economy'),
    parentId: 'economy_1',
    requiredLevel: 1,
    requires: Object.freeze([]),
    effects: Object.freeze({}),
    name: 'Äquadukt (Aqua Appia)',
    costGold: 0,
    durationDays: 25,
    durationTicks: 25 * TICKS_PER_DAY,
    effectText: '+2 Getreide/Tag · +2 Gold/Tag · +0,05 Volks-Drift/Tag · Äquadukt auf der Karte',
  }),
  economy_roads: Object.freeze({
    id: 'economy_roads',
    branch: /** @type {'economy'} */ ('economy'),
    parentId: 'economy_aqueduct',
    after: 'economy_aqueduct',
    requiredLevel: 2,
    name: 'Via Appia',
    costGold: 0,
    durationDays: 30,
    durationTicks: 30 * TICKS_PER_DAY,
    requires: Object.freeze([]),
    effects: Object.freeze({ landSpeedMult: 1.1 }),
    effectText: '+10 % Marschtempo an Land',
  }),
  economy_coinage: Object.freeze({
    id: 'economy_coinage',
    branch: /** @type {'economy'} */ ('economy'),
    parentId: 'economy_2',
    requiredLevel: 2,
    name: 'Münzprägung',
    costGold: 0,
    durationDays: 40,
    durationTicks: 40 * TICKS_PER_DAY,
    requires: Object.freeze([Object.freeze({ metric: 'ecoBuildingsBuilt', label: 'Wirtschaftsgebäude auf Stufe I', required: 3 })]),
    effects: Object.freeze({ goldDailyBonus: 3 }),
    effectText: '+3 Gold/Tag',
  }),
  economy_latifundia: Object.freeze({
    id: 'economy_latifundia',
    branch: /** @type {'economy'} */ ('economy'),
    parentId: 'economy_coinage',
    after: 'economy_coinage',
    requiredLevel: 3,
    name: 'Latifundien',
    costGold: 0,
    durationDays: 60,
    durationTicks: 60 * TICKS_PER_DAY,
    requires: Object.freeze([Object.freeze({ metric: 'ecoBuildingsTier2', label: 'Wirtschaftsgebäude auf Stufe II', required: 2 })]),
    effects: Object.freeze({ grainDailyBonus: 3 }),
    effectText: '+3 Getreide/Tag',
  }),
  army_pilum: Object.freeze({
    id: 'army_pilum',
    branch: /** @type {'army'} */ ('army'),
    parentId: 'army_2',
    requiredLevel: 2,
    name: 'Pilum-Drill',
    costGold: 0,
    durationDays: 30,
    durationTicks: 30 * TICKS_PER_DAY,
    requires: Object.freeze([Object.freeze({ metric: 'landVictories', label: 'Landkampf-Siege', required: 2 })]),
    effects: Object.freeze({ landAttackMult: 1.1 }),
    effectText: '+10 % Kampfwerte an Land',
  }),
  army_supply: Object.freeze({
    id: 'army_supply',
    branch: /** @type {'army'} */ ('army'),
    parentId: 'army_2',
    requiredLevel: 2,
    name: 'Tross & Feldbäckerei',
    costGold: 0,
    durationDays: 40,
    durationTicks: 40 * TICKS_PER_DAY,
    requires: Object.freeze([Object.freeze({ metric: 'landVictories', label: 'Landkampf-Siege', required: 3 })]),
    effects: Object.freeze({ grainUpkeepMult: 0.9 }),
    effectText: '−10 % Getreide-Unterhalt',
  }),
  army_marches: Object.freeze({
    id: 'army_marches',
    branch: /** @type {'army'} */ ('army'),
    parentId: 'army_pilum',
    after: 'army_pilum',
    requiredLevel: 3,
    name: 'Gewaltmärsche',
    costGold: 0,
    durationDays: 50,
    durationTicks: 50 * TICKS_PER_DAY,
    requires: Object.freeze([Object.freeze({ metric: 'landVictories', label: 'Landkampf-Siege', required: 6 })]),
    effects: Object.freeze({ landSpeedMult: 1.1 }),
    effectText: '+10 % Marschtempo an Land',
  }),
  navy_corvus: Object.freeze({
    id: 'navy_corvus',
    branch: /** @type {'navy'} */ ('navy'),
    parentId: 'navy_1',
    requiredLevel: 1,
    name: 'Corvus (Enterbrücke)',
    costGold: 0,
    durationDays: 30,
    durationTicks: 30 * TICKS_PER_DAY,
    requires: Object.freeze([Object.freeze({ metric: 'carthageShipsDefeated', label: 'Besiegte karthagische Schiffe', required: 2 })]),
    effects: Object.freeze({ warshipAttackMult: 1.2 }),
    effectText: '+20 % Kriegsschiff-Kampfkraft',
  }),
  navy_lighthouses: Object.freeze({
    id: 'navy_lighthouses',
    branch: /** @type {'navy'} */ ('navy'),
    parentId: 'navy_2',
    requiredLevel: 2,
    name: 'Leuchtfeuer',
    costGold: 0,
    durationDays: 30,
    durationTicks: 30 * TICKS_PER_DAY,
    requires: Object.freeze([]),
    effects: Object.freeze({ patrolAreaMult: 1.1 }),
    effectText: '+10 % Patrouillenfläche',
  }),
  navy_drydocks: Object.freeze({
    id: 'navy_drydocks',
    branch: /** @type {'navy'} */ ('navy'),
    parentId: 'navy_2',
    requiredLevel: 2,
    name: 'Trockendocks',
    costGold: 0,
    durationDays: 45,
    durationTicks: 45 * TICKS_PER_DAY,
    requires: Object.freeze([Object.freeze({ metric: 'seaVictories', label: 'Seesiege', required: 2 })]),
    effects: Object.freeze({ shipBuildTimeMult: 0.9 }),
    effectText: '−10 % Schiffsbauzeit',
  }),
  navy_pitch: Object.freeze({
    id: 'navy_pitch',
    branch: /** @type {'navy'} */ ('navy'),
    parentId: 'navy_drydocks',
    after: 'navy_drydocks',
    requiredLevel: 3,
    name: 'Pech & Bauholz aus Bruttium',
    costGold: 0,
    durationDays: 60,
    durationTicks: 60 * TICKS_PER_DAY,
    requires: Object.freeze([Object.freeze({ metric: 'controlledCities', label: 'Kontrollierte Städte', required: 3 })]),
    effects: Object.freeze({ shipCostMult: 0.9 }),
    effectText: '−10 % Schiffskosten',
  }),
});

/** @type {ReadonlyArray<keyof typeof RESEARCH_SPECIAL_NODES>} */
export const RESEARCH_SPECIAL_IDS = Object.freeze(
  /** @type {Array<keyof typeof RESEARCH_SPECIAL_NODES>} */ (Object.keys(RESEARCH_SPECIAL_NODES))
);

/**
 * Effekt-Konstanten pro Forschungsstufe (Single Source of Truth).
 */
export const RESEARCH_EFFECTS = Object.freeze({
  ECONOMY_L3_OCCUPIED_TAX_MULT: 1.25,
  ECONOMY_L4_MAX_GRAIN_BONUS: 100,
  ECONOMY_L4_PEOPLE_DAILY_DRIFT_BONUS: 0.08,
  AQUEDUCT_GRAIN_BONUS: 2,
  AQUEDUCT_GOLD_BONUS: 2,
  AQUEDUCT_PEOPLE_DAILY_DRIFT_BONUS: 0.05,
  ARMY_L2_LAND_SPEED_MULT: 1.15,
  ARMY_L3_LAND_ATTACK_MULT: 1.15,
  ARMY_L4_LAND_ATTACK_MULT: 1.3,
  ARMY_L4_GRAIN_UPKEEP_MULT: 0.75,
  NAVY_L2_PATROL_AREA_MULT: 1.2,
  NAVY_L3_HEAVY_SHIP_ATTACK_MULT: 1.25,
  NAVY_L4_PATROL_AREA_MULT: 1.35,
  NAVY_L4_SHIP_BUILD_TIME_MULT: 0.75,
  NAVY_L4_SHIP_COST_MULT: 0.8,
});

/**
 * Normalisiert Branch-Aliases (z. B. deutsches `'heer'` -> kanonisches `'army'`).
 * @param {any} branch
 * @returns {ResearchBranchId | string}
 */
export function normalizeResearchBranch(branch) {
  if (branch === 'heer') return 'army';
  return branch;
}

/**
 * Prüft deterministisch, ob das stehende Heer (Dilectus / Bürgeraufgebot) für eine Fraktion freigeschaltet ist.
 * Alt-State-Fallback: `true`, falls `italyUnified !== false` und `armyUnlocked === undefined`.
 *
 * @param {any} state
 * @param {string} [factionId='rome']
 * @returns {boolean}
 */
export function isArmyUnlocked(state, factionId = 'rome') {
  if (factionId !== 'rome') return true;
  const factionObj = state?.factions?.[factionId];
  if (factionObj && typeof factionObj.armyUnlocked === 'boolean') {
    return factionObj.armyUnlocked;
  }
  if (state?.campaign?.italyUnified === false) {
    const rawArmyLvl = factionObj?.research?.levels?.army;
    if (typeof rawArmyLvl === 'number' && Number.isFinite(rawArmyLvl) && rawArmyLvl >= 1) {
      return true;
    }
    return false;
  }
  return true;
}

/**
 * Erzeugt einen frischen Standard-Forschungszustand (Stufe 1 überall gratis freigeschaltet).
 * @param {{ armyUnlocked?: boolean }} [options]
 */
export function createDefaultResearchState(options = {}) {
  const armyUnlocked = options.armyUnlocked !== false;
  return {
    levels: {
      economy: 1,
      army: armyUnlocked ? 1 : 0,
      navy: 1,
    },
    specials: Object.fromEntries(Object.keys(RESEARCH_SPECIAL_NODES).map((id) => [id, false])),
    active: null,
  };
}

/**
 * Normalisiert eine Forschungsstufe auf den gültigen Bereich 1..4 (oder 0..4 bei gesperrtem Heer).
 * @param {any} value
 * @param {number} [minLevel=RESEARCH_MIN_LEVEL]
 * @returns {number}
 */
function normalizeLevel(value, minLevel = RESEARCH_MIN_LEVEL) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return minLevel;
  }
  const floored = Math.floor(value);
  if (floored < minLevel) return minLevel;
  if (floored > RESEARCH_MAX_LEVEL) return RESEARCH_MAX_LEVEL;
  return floored;
}

/**
 * Stellt sicher, dass ein Fraktions-Objekt einen gültigen `research`-Slice besitzt
 * (abwärtskompatibel für Alt-States ohne `research` oder `specials`).
 *
 * @param {any} factionObj
 */
export function ensureResearchState(factionObj) {
  if (!factionObj || typeof factionObj !== 'object') {
    return createDefaultResearchState();
  }
  const armyLocked = factionObj.armyUnlocked === false;
  if (!factionObj.research || typeof factionObj.research !== 'object') {
    factionObj.research = createDefaultResearchState({ armyUnlocked: !armyLocked });
    return factionObj.research;
  }
  const r = factionObj.research;
  if (!r.levels || typeof r.levels !== 'object') {
    r.levels = { economy: 1, army: armyLocked ? 0 : 1, navy: 1 };
  } else {
    r.levels.economy = normalizeLevel(r.levels.economy);
    r.levels.army = armyLocked ? 0 : normalizeLevel(r.levels.army);
    r.levels.navy = normalizeLevel(r.levels.navy);
  }
  if (!r.specials || typeof r.specials !== 'object') {
    r.specials = {};
  }
  {
    for (let i = 0; i < RESEARCH_SPECIAL_IDS.length; i++) {
      const sid = RESEARCH_SPECIAL_IDS[i];
      r.specials[sid] = Boolean(r.specials[sid]);
    }
  }
  if (!r.active || typeof r.active !== 'object') {
    r.active = null;
  }
  return r;
}

/**
 * Prüft Zero-GC, ob ein Sonder-Forschungsknoten (z. B. `economy_aqueduct`) erforscht wurde.
 * @param {any} factionObj
 * @param {string} specialId
 * @returns {boolean}
 */
export function isFactionResearchSpecialUnlocked(factionObj, specialId) {
  return Boolean(factionObj?.research?.specials?.[specialId]);
}

/**
 * Prüft Zero-GC, ob ein Sonder-Forschungsknoten im GameState erforscht wurde.
 * @param {any} state
 * @param {string} specialId
 * @param {string} [factionId='rome']
 * @returns {boolean}
 */
export function isResearchSpecialUnlocked(state, specialId, factionId = 'rome') {
  return isFactionResearchSpecialUnlocked(state?.factions?.[factionId], specialId);
}

/**
 * Prüft Zero-GC, ob das Äquadukt für eine Fraktion erforscht wurde.
 * @param {any} state
 * @param {string} [factionId='rome']
 * @returns {boolean}
 */
export function isAqueductResearched(state, factionId = 'rome') {
  return isResearchSpecialUnlocked(state, 'economy_aqueduct', factionId);
}

/**
 * Stellt sicher, dass `factionObj.stats` deterministische Felder `landVictories` und `seaVictories` besitzt
 * (Alt-State-kompatibel mit Fallback aus bestehenden Statistik-Zählern).
 *
 * @param {any} factionObj
 * @returns {{ landVictories: number, seaVictories: number }}
 */
export function ensureCombatVictoryStats(factionObj) {
  if (!factionObj || typeof factionObj !== 'object') {
    return { landVictories: 0, seaVictories: 0 };
  }
  if (!factionObj.stats || typeof factionObj.stats !== 'object') {
    factionObj.stats = {};
  }
  const stats = factionObj.stats;
  if (typeof stats.landVictories !== 'number' || !Number.isFinite(stats.landVictories) || stats.landVictories < 0) {
    const fallbackLand =
      (typeof stats.barbariansDefeated === 'number' && Number.isFinite(stats.barbariansDefeated)
        ? stats.barbariansDefeated
        : 0) +
      (typeof stats.campsCleared === 'number' && Number.isFinite(stats.campsCleared)
        ? stats.campsCleared
        : 0);
    stats.landVictories = Math.max(0, Math.floor(fallbackLand));
  }
  if (typeof stats.seaVictories !== 'number' || !Number.isFinite(stats.seaVictories) || stats.seaVictories < 0) {
    const fallbackSea =
      typeof stats.piratesDefeated === 'number' && Number.isFinite(stats.piratesDefeated)
        ? stats.piratesDefeated
        : 0;
    stats.seaVictories = Math.max(0, Math.floor(fallbackSea));
  }
  return {
    landVictories: stats.landVictories,
    seaVictories: stats.seaVictories,
  };
}

/**
 * Erfasst einen gewonnenen Land- oder Seekampf deterministisch im Fraktions-State.
 *
 * @param {any} state
 * @param {'land' | 'sea'} domain
 * @param {string} [factionId='rome']
 */
export function recordCombatVictory(state, domain, factionId = 'rome') {
  const factionObj = state?.factions?.[factionId];
  if (!factionObj) return { landVictories: 0, seaVictories: 0 };
  ensureCombatVictoryStats(factionObj);
  if (domain === 'sea') {
    factionObj.stats.seaVictories += 1;
  } else {
    factionObj.stats.landVictories += 1;
  }
  return {
    landVictories: factionObj.stats.landVictories,
    seaVictories: factionObj.stats.seaVictories,
  };
}

/**
 * Liest Land- und Seesiege einer Fraktion ohne Mutation (Alt-State-kompatibel).
 *
 * @param {any} state
 * @param {string} [factionId='rome']
 */
export function getCombatVictories(state, factionId = 'rome') {
  const stats = state?.factions?.[factionId]?.stats;
  if (!stats || typeof stats !== 'object') {
    return { landVictories: 0, seaVictories: 0 };
  }
  const landVictories =
    typeof stats.landVictories === 'number' && Number.isFinite(stats.landVictories)
      ? Math.max(0, Math.floor(stats.landVictories))
      : Math.max(
          0,
          Math.floor((stats.barbariansDefeated || 0) + (stats.campsCleared || 0))
        );
  const seaVictories =
    typeof stats.seaVictories === 'number' && Number.isFinite(stats.seaVictories)
      ? Math.max(0, Math.floor(stats.seaVictories))
      : Math.max(0, Math.floor(stats.piratesDefeated || 0));
  return { landVictories, seaVictories };
}

/**
 * Liefert alle Städte aus `mapGrid` oder `state.map.cities`.
 * @param {any} state
 * @param {any} [mapGrid=null]
 * @returns {Array<any>}
 */
function getCitiesList(state, mapGrid = null) {
  if (mapGrid && typeof mapGrid.getAllCities === 'function') {
    return mapGrid.getAllCities();
  }
  const citiesMap = state?.map?.cities;
  if (Array.isArray(citiesMap)) return citiesMap;
  if (citiesMap && typeof citiesMap === 'object') {
    return Object.values(citiesMap);
  }
  return [];
}

/**
 * Sammelt alle Reichs-Kennzahlen für Forschungs-Meilensteine & Akademie-Beschleunigung.
 * @param {any} state
 * @param {string} [factionId='rome']
 * @param {any} [mapGrid=null]
 */
function collectEmpireResearchMetrics(state, factionId = 'rome', mapGrid = null) {
  const cities = getCitiesList(state, mapGrid);
  const economyBuildingIds = getBuildingIdsByCategory('economy');
  let controlledCities = 0;
  let ecoBuildingsBuilt = 0;
  let ecoBuildingsTier2 = 0;
  let highestAcademyLevel = 0;
  let knowledgeCityMult = 1;

  for (let i = 0; i < cities.length; i++) {
    const city = cities[i];
    if (!city || city.faction !== factionId || city.razed === true) continue;

    if (city.type !== 'camp') {
      controlledCities += 1;
    }

    const buildings = city.buildings;
    if (buildings && typeof buildings === 'object') {
      for (let b = 0; b < economyBuildingIds.length; b++) {
        const lvl = buildings[economyBuildingIds[b]] || 0;
        if (lvl >= 1) ecoBuildingsBuilt += 1;
        if (lvl >= 2) ecoBuildingsTier2 += 1;
      }
      const akadLvl = buildings.akademie || 0;
      if (akadLvl > highestAcademyLevel) {
        highestAcademyLevel = Math.min(4, Math.floor(akadLvl));
      }
    }

    // Erweiterbarer Multiplikator-Hook für spätere Wissensstädte (z. B. Athen / Alexandria)
    if (
      typeof city.researchDurationMult === 'number' &&
      Number.isFinite(city.researchDurationMult) &&
      city.researchDurationMult > 0 &&
      city.researchDurationMult < 1
    ) {
      knowledgeCityMult *= city.researchDurationMult;
    }
  }

  const { landVictories, seaVictories } = getCombatVictories(state, factionId);
  const academyReduction = ACADEMY_REDUCTION_BY_LEVEL[highestAcademyLevel] || 0;

  return {
    controlledCities,
    ecoBuildingsBuilt,
    ecoBuildingsTier2,
    highestAcademyLevel,
    academyReduction,
    knowledgeCityMult,
    landVictories,
    seaVictories,
    carthageShipsDefeated: Math.max(0, Math.floor(state?.factions?.[factionId]?.stats?.carthageShipsDefeated || 0)),
  };
}

/**
 * Berechnet die effektive Forschungsdauer in Integer-Basis-Ticks unter Berücksichtigung der
 * höchsten Akademie im Reich sowie optionaler Wissensstadt-/Multiplikator-Hooks.
 *
 * @param {any} state
 * @param {number} baseTicks
 * @param {{ factionId?: string, mapGrid?: any, externalMultiplier?: number }} [options]
 */
export function getEffectiveResearchDurationTicks(state, baseTicks, options = {}) {
  const factionId = options?.factionId || 'rome';
  const mapGrid = options?.mapGrid || null;
  const metrics = collectEmpireResearchMetrics(state, factionId, mapGrid);

  const ext =
    typeof options?.externalMultiplier === 'number' &&
    Number.isFinite(options.externalMultiplier) &&
    options.externalMultiplier > 0
      ? options.externalMultiplier
      : 1;

  const academyMult = Math.max(0.05, 1 - metrics.academyReduction);
  const totalMultiplier = Math.max(0.05, academyMult * metrics.knowledgeCityMult * ext);

  if (!Number.isFinite(baseTicks) || baseTicks <= 0) {
    return {
      baseTicks: 0,
      effectiveTicks: 0,
      effectiveDays: 0,
      highestAcademyLevel: metrics.highestAcademyLevel,
      academyReduction: metrics.academyReduction,
      knowledgeCityMult: metrics.knowledgeCityMult,
      totalMultiplier,
    };
  }

  const effectiveTicks = Math.max(10, Math.round(baseTicks * totalMultiplier));
  const effectiveDays = Math.round((effectiveTicks / TICKS_PER_DAY) * 10) / 10;

  return {
    baseTicks: Math.round(baseTicks),
    effectiveTicks,
    effectiveDays,
    highestAcademyLevel: metrics.highestAcademyLevel,
    academyReduction: metrics.academyReduction,
    knowledgeCityMult: metrics.knowledgeCityMult,
    totalMultiplier,
  };
}

/**
 * Prüft alle Meilenstein- & Akademie-Voraussetzungen für einen Forschungsknoten
 * und liefert strukturierte Statusdaten (erfüllt/offen mit aktuellem Zähler, z. B. `2/4`).
 *
 * @param {any} state
 * @param {ResearchBranchId} branch
 * @param {number} targetLevel
 * @param {{ factionId?: string, mapGrid?: any }} [options]
 */
export function evaluateResearchRequirements(state, branch, targetLevel, options = {}) {
  const factionId = options?.factionId || 'rome';
  const mapGrid = options?.mapGrid || null;
  const branchId = /** @type {ResearchBranchId} */ (normalizeResearchBranch(branch));
  const level = Math.floor(Number.isFinite(targetLevel) ? targetLevel : 1);

  if (level <= 1) {
    if (branchId === 'army') {
      const unlocked = isArmyUnlocked(state, factionId);
      const req = {
        id: 'dilectus_decree',
        label: 'Senatsbeschluss Dilectus',
        current: unlocked ? 1 : 0,
        required: 1,
        met: unlocked,
        progressText: unlocked ? '1/1' : '0/1',
      };
      return {
        met: unlocked,
        requirements: [req],
        summary: unlocked ? '' : `${req.label} (${req.progressText})`,
      };
    }
    return { met: true, requirements: [], summary: '' };
  }

  const metrics = collectEmpireResearchMetrics(state, factionId, mapGrid);

  /** @type {Array<{ id: string, label: string, current: number, required: number, met: boolean, progressText: string }>} */
  const requirements = [];

  /**
   * @param {string} id
   * @param {string} label
   * @param {number} current
   * @param {number} required
   */
  const addReq = (id, label, current, required) => {
    const met = current >= required;
    requirements.push({
      id,
      label,
      current,
      required,
      met,
      progressText: `${current}/${required}`,
    });
  };

  // Direkte Vorstufe im Zweig Heer (ohne Dilectus-Vererbung auf Stufe II, III oder IV)
  if (branchId === 'army') {
    const currentArmyLvl = getResearchLevel(state, 'army', factionId);
    if (level === 2) {
      addReq(
        'prev_tier_army_1',
        'Stufe I (Bürgeraufgebot) abgeschlossen',
        currentArmyLvl >= 1 ? 1 : 0,
        1
      );
    } else if (level === 3) {
      addReq(
        'prev_tier_army_2',
        'Stufe II (Kohortentaktik) abgeschlossen',
        currentArmyLvl >= 2 ? 1 : 0,
        1
      );
    } else if (level >= 4) {
      addReq(
        'prev_tier_army_3',
        'Stufe III (Legionsreform) abgeschlossen',
        currentArmyLvl >= 3 ? 1 : 0,
        1
      );
    }
  }

  if (level === 2) {
    if (branchId === 'economy') {
      addReq('eco_buildings_built', '2 Wirtschaftsgebäude auf Stufe I', metrics.ecoBuildingsBuilt, 2);
    } else if (branchId === 'army') {
      addReq('land_victories', 'Landkampf-Siege', metrics.landVictories, 1);
    } else if (branchId === 'navy') {
      addReq('sea_victories', 'Seesiege', metrics.seaVictories, 1);
    }
  } else if (level === 3) {
    addReq('academy_level', 'Akademie Stufe I', metrics.highestAcademyLevel, 1);
    if (branchId === 'economy') {
      addReq('eco_buildings_tier2', '3 Wirtschaftsgebäude auf Stufe II', metrics.ecoBuildingsTier2, 3);
    } else if (branchId === 'army') {
      addReq('land_victories', 'Landkampf-Siege', metrics.landVictories, 4);
    } else if (branchId === 'navy') {
      addReq('sea_victories', 'Seesiege', metrics.seaVictories, 3);
    }
  } else if (level >= 4) {
    addReq('academy_level', 'Akademie Stufe II', metrics.highestAcademyLevel, 2);
    if (branchId === 'economy') {
      addReq('controlled_cities', 'Kontrollierte Städte', metrics.controlledCities, 3);
    } else if (branchId === 'army') {
      addReq('land_victories', 'Landkampf-Siege', metrics.landVictories, 10);
    } else if (branchId === 'navy') {
      addReq('sea_victories', 'Seesiege', metrics.seaVictories, 7);
    }
  }

  const missing = requirements.filter((r) => !r.met);
  const summary = missing.map((r) => `${r.label} (${r.progressText})`).join(', ');

  return {
    met: missing.length === 0,
    requirements,
    summary,
  };
}

/**
 * Liefert den strukturierten Status für einen einzelnen Forschungsknoten (UI-ready).
 *
 * @param {any} state
 * @param {ResearchBranchId | string} branch
 * @param {number} level
 * @param {{ factionId?: string, mapGrid?: any }} [options]
 */
export function getResearchNodeStatus(state, branch, level, options = {}) {
  const factionId = options?.factionId || 'rome';
  const branchId = /** @type {ResearchBranchId} */ (normalizeResearchBranch(branch));
  const branchSpec = RESEARCH_CATALOG[branchId];
  const lvlSpec = branchSpec?.levels?.[level - 1];
  if (!branchSpec || !lvlSpec) return null;

  const factionObj = state?.factions?.[factionId];
  const research = ensureResearchState(factionObj);
  const currentLvl = getResearchLevel(state, branchId, factionId);
  const active = research.active;

  const isDone = level <= currentLvl;
  const isActive = Boolean(active && active.branch === branchId && active.targetLevel === level);
  const isNext = !isDone && !isActive && level === currentLvl + 1;

  const reqEval = evaluateResearchRequirements(state, branchId, level, options);
  const dur = getEffectiveResearchDurationTicks(state, lvlSpec.durationTicks, options);

  /** @type {'done' | 'active' | 'available' | 'locked'} */
  let status = 'locked';
  if (isDone) status = 'done';
  else if (isActive) status = 'active';
  else if (isNext && reqEval.met && !active && !(branchId === 'army' && level === 1 && !isArmyUnlocked(state, factionId))) {
    status = 'available';
  }

  return {
    id: lvlSpec.id,
    branch: branchId,
    branchLabel: branchSpec.label,
    level,
    name: lvlSpec.name,
    effectText: lvlSpec.effectText,
    costGold: 0,
    baseDurationDays: lvlSpec.durationDays,
    baseDurationTicks: lvlSpec.durationTicks,
    effectiveDurationDays: dur.effectiveDays,
    effectiveDurationTicks: dur.effectiveTicks,
    academyReduction: dur.academyReduction,
    status,
    isNext,
    requirementsMet: reqEval.met,
    requirements: reqEval.requirements,
    missingSummary: reqEval.summary,
  };
}

/** Alias für UI/Tests: liefert direkte Knoten-Details & Voraussetzungen ohne Vererbung */
export const getResearchNodeDetails = getResearchNodeStatus;

/**
 * Liefert den strukturierten Status für einen Sonder-Forschungsknoten (z. B. `economy_aqueduct`).
 *
 * @param {any} state
 * @param {string} specialId
 * @param {{ factionId?: string, mapGrid?: any }} [options]
 */
export function getSpecialResearchNodeStatus(state, specialId, options = {}) {
  const factionId = options?.factionId || 'rome';
  const spec = RESEARCH_SPECIAL_NODES[/** @type {keyof typeof RESEARCH_SPECIAL_NODES} */ (specialId)];
  if (!spec) return null;

  const branchSpec = RESEARCH_CATALOG[spec.branch];
  const factionObj = state?.factions?.[factionId];
  const research = ensureResearchState(factionObj);
  const active = research.active;

  const isDone = Boolean(research.specials?.[spec.id]);
  const isActive = Boolean(active && active.isSpecial && active.id === spec.id);

  // Voraussetzungen: Stufe im Zweig + eigene Meilensteine
  const roman = ['', 'I', 'II', 'III', 'IV'][spec.requiredLevel];
  const parentName = branchSpec.levels[spec.requiredLevel - 1].name;
  const parentMet = getResearchLevel(state, spec.branch, factionId) >= spec.requiredLevel;
  const metrics = collectEmpireResearchMetrics(state, factionId, options?.mapGrid || null);
  const afterId = 'after' in spec ? spec.after : null;
  const afterSpec = afterId ? RESEARCH_SPECIAL_NODES[/** @type {keyof typeof RESEARCH_SPECIAL_NODES} */ (afterId)] : null;
  const requirements = [
    {
      id: `parent_${spec.branch}_${spec.requiredLevel}`,
      label: `Stufe ${roman} (${parentName}) abgeschlossen`,
      current: parentMet ? 1 : 0,
      required: 1,
    },
    ...(afterSpec
      ? [{ id: `parent_${afterSpec.id}`, label: `${afterSpec.name} erforscht`, current: research.specials?.[afterSpec.id] ? 1 : 0, required: 1 }]
      : []),
    ...spec.requires.map((r) => ({
      id: r.metric,
      label: r.label,
      current: metrics[/** @type {keyof typeof metrics} */ (r.metric)],
      required: r.required,
    })),
  ].map((r) => ({ ...r, met: r.current >= r.required, progressText: `${r.current}/${r.required}` }));
  const missing = requirements.filter((r) => !r.met);
  const reqMet = missing.length === 0;
  const missingSummary = missing.map((r) => `${r.label} (${r.progressText})`).join(', ');

  const dur = getEffectiveResearchDurationTicks(state, spec.durationTicks, options);

  /** @type {'done' | 'active' | 'available' | 'locked'} */
  let status = 'locked';
  if (isDone) status = 'done';
  else if (isActive) status = 'active';
  else if (reqMet && !active) status = 'available';

  return {
    id: spec.id,
    branch: spec.branch,
    branchLabel: branchSpec?.label || spec.branch,
    level: 0,
    isSpecial: true,
    parentId: spec.parentId,
    requiredLevel: spec.requiredLevel,
    afterId,
    name: spec.name,
    effectText: spec.effectText,
    costGold: 0,
    baseDurationDays: spec.durationDays,
    baseDurationTicks: spec.durationTicks,
    effectiveDurationDays: dur.effectiveDays,
    effectiveDurationTicks: dur.effectiveTicks,
    academyReduction: dur.academyReduction,
    status,
    isNext: !isDone && !isActive && reqMet,
    requirementsMet: reqMet,
    requirements,
    missingSummary,
  };
}

/**
 * Liefert strukturierte Status- & Voraussetzungsdaten für alle Forschungsknoten (3 Zweige × 4 Stufen + Sonderknoten).
 *
 * @param {any} state
 * @param {{ factionId?: string, mapGrid?: any }} [options]
 */
export function getAllResearchNodeStatuses(state, options = {}) {
  /** @type {Record<ResearchBranchId, Array<any>>} */
  const result = { economy: [], army: [], navy: [] };
  for (let i = 0; i < RESEARCH_BRANCH_IDS.length; i++) {
    const branch = RESEARCH_BRANCH_IDS[i];
    for (let lvl = 1; lvl <= RESEARCH_MAX_LEVEL; lvl++) {
      const node = getResearchNodeStatus(state, branch, lvl, options);
      if (node) result[branch].push(node);
    }
  }
  for (let i = 0; i < RESEARCH_SPECIAL_IDS.length; i++) {
    const sNode = getSpecialResearchNodeStatus(state, RESEARCH_SPECIAL_IDS[i], options);
    if (sNode && result[sNode.branch]) {
      result[sNode.branch].push(sNode);
    }
  }
  return result;
}

/**
 * Liefert die aktuelle Forschungsstufe eines Zweigs direkt aus einem Fraktions-Objekt (Zero-GC).
 * @param {any} factionObj
 * @param {ResearchBranchId | string} branch
 * @returns {number}
 */
export function getFactionResearchLevel(factionObj, branch) {
  const branchId = /** @type {ResearchBranchId} */ (normalizeResearchBranch(branch));
  if (branchId === 'army' && factionObj && factionObj.armyUnlocked === false) {
    return 0;
  }
  const raw = factionObj?.research?.levels?.[branchId];
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw < RESEARCH_MIN_LEVEL
      ? RESEARCH_MIN_LEVEL
      : raw > RESEARCH_MAX_LEVEL
        ? RESEARCH_MAX_LEVEL
        : Math.floor(raw);
  }
  return RESEARCH_MIN_LEVEL;
}

/**
 * Liefert die aktuelle Forschungsstufe eines Zweigs aus dem GameState (Zero-GC).
 * @param {any} state
 * @param {ResearchBranchId | string} branch
 * @param {string} [factionId='rome']
 * @returns {number}
 */
export function getResearchLevel(state, branch, factionId = 'rome') {
  const branchId = /** @type {ResearchBranchId} */ (normalizeResearchBranch(branch));
  if (branchId === 'army' && !isArmyUnlocked(state, factionId)) {
    return 0;
  }
  return getFactionResearchLevel(state?.factions?.[factionId], branchId);
}

/**
 * Berechnet alle aktiven Forschungsboni direkt aus einem Fraktions-Objekt.
 * @param {any} factionObj
 */
export function getResearchBonusesFromFaction(factionObj) {
  const economy = getFactionResearchLevel(factionObj, 'economy');
  const army = getFactionResearchLevel(factionObj, 'army');
  const navy = getFactionResearchLevel(factionObj, 'navy');
  const aqueductUnlocked = isFactionResearchSpecialUnlocked(factionObj, 'economy_aqueduct');

  const bonuses = {
    economyLevel: economy,
    armyLevel: army,
    navyLevel: navy,
    aqueductUnlocked,
    aqueductGrainBonus: aqueductUnlocked ? RESEARCH_EFFECTS.AQUEDUCT_GRAIN_BONUS : 0,
    aqueductGoldBonus: aqueductUnlocked ? RESEARCH_EFFECTS.AQUEDUCT_GOLD_BONUS : 0,
    occupiedTaxMult: economy >= 3 ? RESEARCH_EFFECTS.ECONOMY_L3_OCCUPIED_TAX_MULT : 1,
    maxGrainBonus: economy >= 4 ? RESEARCH_EFFECTS.ECONOMY_L4_MAX_GRAIN_BONUS : 0,
    peopleDailyDriftBonus:
      (economy >= 4 ? RESEARCH_EFFECTS.ECONOMY_L4_PEOPLE_DAILY_DRIFT_BONUS : 0) +
      (aqueductUnlocked ? RESEARCH_EFFECTS.AQUEDUCT_PEOPLE_DAILY_DRIFT_BONUS : 0),
    landSpeedMult: army >= 2 ? RESEARCH_EFFECTS.ARMY_L2_LAND_SPEED_MULT : 1,
    landAttackMult:
      army >= 4
        ? RESEARCH_EFFECTS.ARMY_L4_LAND_ATTACK_MULT
        : army >= 3
          ? RESEARCH_EFFECTS.ARMY_L3_LAND_ATTACK_MULT
          : 1,
    grainUpkeepMult: army >= 4 ? RESEARCH_EFFECTS.ARMY_L4_GRAIN_UPKEEP_MULT : 1,
    patrolAreaMult:
      navy >= 4
        ? RESEARCH_EFFECTS.NAVY_L4_PATROL_AREA_MULT
        : navy >= 2
          ? RESEARCH_EFFECTS.NAVY_L2_PATROL_AREA_MULT
          : 1,
    heavyShipAttackMult: navy >= 3 ? RESEARCH_EFFECTS.NAVY_L3_HEAVY_SHIP_ATTACK_MULT : 1,
    shipBuildTimeMult: navy >= 4 ? RESEARCH_EFFECTS.NAVY_L4_SHIP_BUILD_TIME_MULT : 1,
    shipCostMult: navy >= 4 ? RESEARCH_EFFECTS.NAVY_L4_SHIP_COST_MULT : 1,
    goldDailyBonus: aqueductUnlocked ? RESEARCH_EFFECTS.AQUEDUCT_GOLD_BONUS : 0,
    grainDailyBonus: aqueductUnlocked ? RESEARCH_EFFECTS.AQUEDUCT_GRAIN_BONUS : 0,
    warshipAttackMult: 1,
  };

  // Effekte der Sonderforschungen: Zuschläge addieren, Faktoren multiplizieren
  for (let i = 0; i < RESEARCH_SPECIAL_IDS.length; i++) {
    const id = RESEARCH_SPECIAL_IDS[i];
    if (!isFactionResearchSpecialUnlocked(factionObj, id)) continue;
    const effects = /** @type {Record<string, number>} */ (RESEARCH_SPECIAL_NODES[id].effects);
    const target = /** @type {Record<string, any>} */ (bonuses);
    for (const key in effects) {
      if (key.endsWith('Mult')) target[key] *= effects[key];
      else target[key] += effects[key];
    }
  }
  return bonuses;
}

/**
 * Berechnet alle aktiven Forschungsboni einer Fraktion aus dem GameState.
 * @param {any} state
 * @param {string} [factionId='rome']
 */
export function getResearchBonuses(state, factionId = 'rome') {
  return getResearchBonusesFromFaction(state?.factions?.[factionId]);
}

/**
 * Prüft, ob eine Gebäude-Ausbaustufe durch die Forschung freigeschaltet ist.
 * Stufe 1 (außer `castra` bei gesperrtem Heer) sowie `akademie` (Forschungs-Voraussetzung) sind immer freigeschaltet.
 *
 * @param {any} state
 * @param {string} buildingId
 * @param {number} targetLevel
 * @param {string} [factionId='rome']
 */
export function checkBuildingResearchUnlock(state, buildingId, targetLevel, factionId = 'rome') {
  const safeTarget = Math.max(1, Math.floor(Number.isFinite(targetLevel) ? targetLevel : 1));
  const spec = BUILDINGS_CATALOG[/** @type {keyof typeof BUILDINGS_CATALOG} */ (buildingId)];
  const category = spec?.category || null;

  if (!category || category === 'academy') {
    return { ok: true };
  }

  if (category === 'army') {
    const unlocked = isArmyUnlocked(state, factionId);
    const currentLevel = getResearchLevel(state, 'army', factionId);
    if (!unlocked || currentLevel < 1) {
      return {
        ok: false,
        reason: 'Heeresaushebung (Dilectus) erforderlich: Heer Stufe 1 für Kaserne',
        requiredBranch: /** @type {ResearchBranchId} */ ('army'),
        requiredLevel: safeTarget,
        currentLevel: 0,
        armyLocked: true,
      };
    }
    if (currentLevel < safeTarget) {
      const branchLabel = RESEARCH_CATALOG.army.label;
      return {
        ok: false,
        reason: `Forschung erforderlich: ${branchLabel} Stufe ${safeTarget}`,
        requiredBranch: /** @type {ResearchBranchId} */ ('army'),
        requiredLevel: safeTarget,
        currentLevel,
      };
    }
    return { ok: true };
  }

  // category === 'economy'
  if (safeTarget <= 1) {
    return { ok: true };
  }

  const currentLevel = getResearchLevel(state, 'economy', factionId);
  if (currentLevel < safeTarget) {
    const branchLabel = RESEARCH_CATALOG.economy.label;
    return {
      ok: false,
      reason: `Forschung erforderlich: ${branchLabel} Stufe ${safeTarget}`,
      requiredBranch: /** @type {ResearchBranchId} */ ('economy'),
      requiredLevel: safeTarget,
      currentLevel,
    };
  }

  return { ok: true };
}

/**
 * Prüft, ob eine Land-Einheitenklasse (`centuria`, `cohors`, `legio` / `legion`) erforscht ist.
 *
 * @param {any} state
 * @param {string} landClass
 * @param {string} [factionId='rome']
 */
export function checkLandUnitResearchUnlock(state, landClass, factionId = 'rome') {
  let requiredLevel = 1;
  let unitLabel = 'Zenturie';

  if (landClass === 'cohors') {
    requiredLevel = 2;
    unitLabel = 'Kohorte';
  } else if (landClass === 'legio' || landClass === 'legion') {
    requiredLevel = 3;
    unitLabel = 'volle Legion (4/4)';
  }

  if (!isArmyUnlocked(state, factionId)) {
    return {
      ok: false,
      reason: `Heeresaushebung (Dilectus) erforderlich: Heer Stufe ${requiredLevel} für ${unitLabel}`,
      requiredBranch: /** @type {ResearchBranchId} */ ('army'),
      requiredLevel,
      currentLevel: 0,
      armyLocked: true,
    };
  }

  const currentLevel = getResearchLevel(state, 'army', factionId);
  if (currentLevel < requiredLevel) {
    return {
      ok: false,
      reason: `Forschung erforderlich: Heer Stufe ${requiredLevel} für ${unitLabel}`,
      requiredBranch: /** @type {ResearchBranchId} */ ('army'),
      requiredLevel,
      currentLevel,
    };
  }

  return { ok: true };
}

/**
 * Prüft, ob eine Schiffsklasse (`transport`, `liburna`, `trireme`, `quinquereme`) erforscht ist.
 *
 * @param {any} state
 * @param {string} shipClass
 * @param {string} [factionId='rome']
 */
export function checkShipResearchUnlock(state, shipClass, factionId = 'rome') {
  let requiredLevel = 1;
  let shipLabel = 'Schiff';

  if (shipClass === 'trireme') {
    requiredLevel = 2;
    shipLabel = 'Trireme';
  } else if (shipClass === 'quinquereme') {
    requiredLevel = 3;
    shipLabel = 'Quinquereme';
  }

  const currentLevel = getResearchLevel(state, 'navy', factionId);
  if (currentLevel < requiredLevel) {
    return {
      ok: false,
      reason: `Forschung erforderlich: Flotte Stufe ${requiredLevel} für ${shipLabel}`,
      requiredBranch: /** @type {ResearchBranchId} */ ('navy'),
      requiredLevel,
      currentLevel,
    };
  }

  return { ok: true };
}

/**
 * Prüft, ob ein Land-Truppen-Merge freigeschaltet ist (Dilectus-Sperre + Heer Stufe 2 Kohortentaktik + Heer Stufe 3 für 4/4-Legion).
 *
 * @param {any} state
 * @param {number} totalWeight
 * @param {string} [factionId='rome']
 */
export function checkMergeResearchUnlock(state, totalWeight, factionId = 'rome') {
  if (!isArmyUnlocked(state, factionId)) {
    return {
      ok: false,
      reason: 'Heeresaushebung (Dilectus) erforderlich: Verschmelzen gesperrt',
      requiredBranch: /** @type {ResearchBranchId} */ ('army'),
      requiredLevel: 2,
      currentLevel: 0,
      armyLocked: true,
    };
  }

  const currentLevel = getResearchLevel(state, 'army', factionId);
  if (currentLevel < 2) {
    return {
      ok: false,
      reason: 'Benötigt Forschung: Heer II (Kohortentaktik)',
      requiredBranch: /** @type {ResearchBranchId} */ ('army'),
      requiredLevel: 2,
      currentLevel,
    };
  }

  if (Number.isFinite(totalWeight) && totalWeight >= 4 && currentLevel < 3) {
    return {
      ok: false,
      reason: 'Forschung erforderlich: Heer Stufe 3 für 4/4-Legion-Merge',
      requiredBranch: /** @type {ResearchBranchId} */ ('army'),
      requiredLevel: 3,
      currentLevel,
    };
  }

  return { ok: true };
}

/**
 * Startet eine neue Forschung für eine Fraktion (0 Gold, Meilenstein-Prüfung,
 * max. 1 laufende Forschung, Akademie-skalierte Integer-Ziel-Ticks).
 *
 * @param {any} state
 * @param {object} params
 * @param {string} [params.faction='rome']
 * @param {string} params.branch
 * @param {number} [params.currentBaseTick]
 * @param {any} [params.eventBus=null]
 * @param {any} [params.mapGrid=null]
 */
export function startResearch(
  state,
  { faction = 'rome', branch, researchId = undefined, currentBaseTick, eventBus = null, mapGrid = null }
) {
  const factionObj = state?.factions?.[faction];
  if (!factionObj) {
    return { ok: false, reason: 'Ungültige Fraktion' };
  }

  const specialSpec =
    typeof researchId === 'string' &&
    Object.prototype.hasOwnProperty.call(RESEARCH_SPECIAL_NODES, researchId)
      ? RESEARCH_SPECIAL_NODES[/** @type {keyof typeof RESEARCH_SPECIAL_NODES} */ (researchId)]
      : null;

  const normalizedBranch = specialSpec ? specialSpec.branch : normalizeResearchBranch(branch);
  const branchSpec = RESEARCH_CATALOG[/** @type {ResearchBranchId} */ (normalizedBranch)];
  if (!branchSpec) {
    return { ok: false, reason: 'Unbekannter Forschungszweig' };
  }

  if (branchSpec.id === 'army' && !isArmyUnlocked(state, faction)) {
    return {
      ok: false,
      reason: 'Heeresaushebung (Dilectus) im Senat erforderlich, um den Zweig Heer freizuschalten',
      armyLocked: true,
    };
  }

  const research = ensureResearchState(factionObj);
  if (research.active) {
    return {
      ok: false,
      reason: 'Es läuft bereits eine Forschung',
      activeResearch: research.active,
    };
  }

  const nowTick =
    typeof currentBaseTick === 'number' && Number.isFinite(currentBaseTick)
      ? Math.floor(currentBaseTick)
      : typeof state?.units?.baseTicksProcessed === 'number'
        ? Math.floor(state.units.baseTicksProcessed)
        : 0;

  // Sonderknoten (z. B. Äquadukt im Wirtschaftszweig)
  if (specialSpec) {
    if (research.specials?.[specialSpec.id]) {
      return {
        ok: false,
        reason: 'Forschung bereits abgeschlossen',
        researchId: specialSpec.id,
      };
    }

    const nodeStatus = getSpecialResearchNodeStatus(state, specialSpec.id, {
      factionId: faction,
      mapGrid,
    });
    if (!nodeStatus || !nodeStatus.requirementsMet) {
      return {
        ok: false,
        reason: `Voraussetzungen nicht erfüllt: ${nodeStatus?.missingSummary || ''}`.trim(),
        requirements: nodeStatus?.requirements || [],
      };
    }

    const dur = getEffectiveResearchDurationTicks(state, specialSpec.durationTicks, {
      factionId: faction,
      mapGrid,
    });

    const order = {
      id: specialSpec.id,
      branch: specialSpec.branch,
      label: branchSpec.label,
      levelName: specialSpec.name,
      targetLevel: 0,
      isSpecial: true,
      costGold: 0,
      baseDurationDays: specialSpec.durationDays,
      baseDurationTicks: specialSpec.durationTicks,
      durationDays: dur.effectiveDays,
      durationTicks: dur.effectiveTicks,
      academyReduction: dur.academyReduction,
      durationMultiplier: dur.totalMultiplier,
      startedAtBaseTick: nowTick,
      readyAtBaseTick: nowTick + dur.effectiveTicks,
    };

    research.active = order;

    const treasury =
      typeof factionObj.politics?.treasury === 'number' ? Math.round(factionObj.politics.treasury) : 0;

    if (eventBus) {
      eventBus.emit('research:started', {
        faction,
        research: order,
        treasury,
      });
    }

    return {
      ok: true,
      research: order,
      treasury,
    };
  }

  const currentLevel = research.levels[branchSpec.id] || RESEARCH_MIN_LEVEL;
  if (currentLevel >= RESEARCH_MAX_LEVEL) {
    return {
      ok: false,
      reason: 'Maximale Forschungsstufe bereits erreicht',
      branch: branchSpec.id,
      currentLevel,
    };
  }

  const targetLevel = currentLevel + 1;
  const levelSpec = branchSpec.levels[targetLevel - 1];

  // Meilenstein- & Akademie-Voraussetzungen prüfen
  const reqEval = evaluateResearchRequirements(state, branchSpec.id, targetLevel, {
    factionId: faction,
    mapGrid,
  });
  if (!reqEval.met) {
    return {
      ok: false,
      reason: `Voraussetzungen nicht erfüllt: ${reqEval.summary}`,
      requirements: reqEval.requirements,
    };
  }

  // Effektive Dauer (Integer-Ticks) unter Berücksichtigung der höchsten Akademie & Wissensstadt-Hooks
  const dur = getEffectiveResearchDurationTicks(state, levelSpec.durationTicks, {
    factionId: faction,
    mapGrid,
  });

  const order = {
    id: levelSpec.id,
    branch: branchSpec.id,
    label: branchSpec.label,
    levelName: levelSpec.name,
    targetLevel,
    costGold: 0,
    baseDurationDays: levelSpec.durationDays,
    baseDurationTicks: levelSpec.durationTicks,
    durationDays: dur.effectiveDays,
    durationTicks: dur.effectiveTicks,
    academyReduction: dur.academyReduction,
    durationMultiplier: dur.totalMultiplier,
    startedAtBaseTick: nowTick,
    readyAtBaseTick: nowTick + dur.effectiveTicks,
  };

  research.active = order;

  const treasury =
    typeof factionObj.politics?.treasury === 'number' ? Math.round(factionObj.politics.treasury) : 0;

  if (eventBus) {
    eventBus.emit('research:started', {
      faction,
      research: order,
      treasury,
    });
  }

  return {
    ok: true,
    research: order,
    treasury,
  };
}

/**
 * Verarbeitet fällige Forschungen aller Fraktionen deterministisch im Basis-Tick (Zero-GC bei inaktiver/wartender Forschung).
 *
 * @param {any} state
 * @param {number} currentBaseTick
 * @param {any} [eventBus=null]
 */
export function processResearchProgress(state, currentBaseTick, eventBus = null) {
  const factions = state?.factions;
  if (!factions || typeof factions !== 'object') return false;

  let anyCompleted = false;

  for (const factionId in factions) {
    const factionObj = factions[factionId];
    const active = factionObj?.research?.active;
    if (!active) continue;

    if (currentBaseTick < active.readyAtBaseTick) {
      continue;
    }

    const research = ensureResearchState(factionObj);
    const branch = /** @type {ResearchBranchId} */ (active.branch);
    const branchLabel = RESEARCH_CATALOG[branch]?.label || branch;
    const isSpecial = Boolean(active.isSpecial && active.id);
    let nextLevel = research.levels[branch] || RESEARCH_MIN_LEVEL;
    let toastText = '';

    if (isSpecial) {
      research.specials[active.id] = true;
      research.active = null;
      const specName =
        RESEARCH_SPECIAL_NODES[/** @type {keyof typeof RESEARCH_SPECIAL_NODES} */ (active.id)]?.name ||
        active.levelName ||
        active.id;
      toastText = `Forschung abgeschlossen: ${specName}`;
    } else {
      nextLevel = normalizeLevel(active.targetLevel);
      research.levels[branch] = nextLevel;
      research.active = null;

      // Bei Wirtschaft Stufe 4 das gecachte maxGrain direkt mitziehen (+100)
      if (branch === 'economy' && nextLevel === 4 && typeof factionObj.maxGrain === 'number') {
        factionObj.maxGrain += RESEARCH_EFFECTS.ECONOMY_L4_MAX_GRAIN_BONUS;
      }

      toastText = `Forschung abgeschlossen: ${branchLabel} Stufe ${nextLevel}`;
    }

    if (factionId === 'rome' && typeof state.pushLog === 'function') {
      state.pushLog('system', 'Forschung abgeschlossen', toastText);
    } else if (factionId !== 'rome' && typeof state.pushDevEventLog === 'function') {
      state.pushDevEventLog({
        faction: factionId,
        kind: 'research',
        text: toastText,
        day: Math.floor(state?.units?.dayTicksProcessed || currentBaseTick / 10),
      });
    }

    if (eventBus) {
      eventBus.emit('research:completed', {
        faction: factionId,
        branch,
        level: nextLevel,
        researchId: active.id || `${branch}_${nextLevel}`,
        isSpecial,
        completedAtBaseTick: currentBaseTick,
        toastText,
      });
    }

    anyCompleted = true;
  }

  return anyCompleted;
}

/**
 * Modul-Wrapper für die Engine-Verdrahtung (abonniert `time:baseTick`).
 */
export class ResearchModule {
  /**
   * @param {object} params
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   * @param {any} [params.mapGrid=null]
   */
  constructor({ gameState, eventBus, mapGrid = null }) {
    this._gameState = gameState;
    this._eventBus = eventBus;
    this._mapGrid = mapGrid;
    this._currentBaseTick = 0;

    const factions = this._gameState?.factions;
    if (factions && typeof factions === 'object') {
      for (const factionId in factions) {
        const f = factions[factionId];
        if (!f) continue;
        ensureResearchState(f);
        ensureCombatVictoryStats(f);
      }
    }

    this._eventBus.on('time:baseTick', (payload) => {
      const tick =
        payload && typeof payload.tick === 'number'
          ? payload.tick
          : this._currentBaseTick + 1;
      this._currentBaseTick = tick;
      processResearchProgress(this._gameState, tick, this._eventBus);
    });
  }

  /**
   * @param {{ faction?: string, branch: string, researchId?: string }} params
   */
  startResearch({ faction = 'rome', branch, researchId }) {
    return startResearch(this._gameState, {
      faction,
      branch,
      researchId,
      currentBaseTick: this._currentBaseTick,
      eventBus: this._eventBus,
      mapGrid: this._mapGrid,
    });
  }

  /**
   * @param {string} [factionId='rome']
   */
  getResearchState(factionId = 'rome') {
    return ensureResearchState(this._gameState?.factions?.[factionId]);
  }

  /**
   * @param {string} [factionId='rome']
   */
  getBonuses(factionId = 'rome') {
    return getResearchBonuses(this._gameState, factionId);
  }

  /**
   * @param {ResearchBranchId} branch
   * @param {number} targetLevel
   * @param {string} [factionId='rome']
   */
  evaluateRequirements(branch, targetLevel, factionId = 'rome') {
    return evaluateResearchRequirements(this._gameState, branch, targetLevel, {
      factionId,
      mapGrid: this._mapGrid,
    });
  }

  /**
   * @param {string} [factionId='rome']
   */
  getAllNodeStatuses(factionId = 'rome') {
    return getAllResearchNodeStatuses(this._gameState, {
      factionId,
      mapGrid: this._mapGrid,
    });
  }
}
