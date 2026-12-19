// @ts-check

import {
  BUILDINGS_CATALOG,
  getBuildingGoldUpkeep,
  getFactionBuildingGoldIncome,
  getFactionBuildingGoldUpkeep,
  getFactionGrainEconomy,
} from './buildingsModule.js';
import {
  checkBuildingResearchUnlock,
  checkLandUnitResearchUnlock,
  ensureResearchState,
  evaluateResearchRequirements,
  getResearchLevel,
} from './researchModule.js';
import { computeMilitaryUpkeep, ensureCuriaPolitics } from './politicsModule.js';
import { hasActiveWar } from './diplomacyModule.js';
import { LAND_CLASSES } from '../units/unitTypes.js';

/**
 * Verbindliche Balance-Konstanten für den symmetrischen KI-Controller (reine 2D-Logik, deterministisch).
 */
export const AI_FACTION_CONFIG = Object.freeze({
  /** Staffelung über `(day + factionIndex) % STAGGER_MODULO === 0` */
  STAGGER_MODULO: 3,
  /** Mindest-Goldreserve nach Gebäudeausbau */
  BUILDING_GOLD_RESERVE: 45,
  /** Mindest-Goldreserve nach Einheiten-Rekrutierung */
  RECRUIT_GOLD_RESERVE: 40,
  /** Mindest-Abstand in Spieltagen zwischen zwei KI-Rekrutierungen derselben Fraktion */
  RECRUIT_COOLDOWN_DAYS: 18,
  /** Max. Land-Einheiten pro kontrollierter Stadt im Frieden / Krieg */
  MAX_UNITS_PER_CITY_PEACE: 2,
  MAX_UNITS_PER_CITY_WAR: 3,
  /** Max. cohortWeight pro kontrollierter Stadt im Frieden / Krieg */
  MAX_WEIGHT_PER_CITY_PEACE: 3,
  MAX_WEIGHT_PER_CITY_WAR: 6,
  /** Maximale Merge-Distanz (identisch zu campaignModule) */
  MERGE_MAX_DIST_SQ: 2.5 * 2.5,
  /** Mindest-Getreidebestand vor neuer Rekrutierung */
  MIN_GRAIN_FOR_RECRUIT: 20,
});

/**
 * Liefert alle kontrollierten, unzerstörten regulären Städte (keine Lager) einer Fraktion.
 * @param {any} state
 * @param {string} factionId
 * @param {any} [mapGrid=null]
 * @returns {Array<any>}
 */
function getControlledCities(state, factionId, mapGrid = null) {
  const allCities =
    mapGrid && typeof mapGrid.getAllCities === 'function'
      ? mapGrid.getAllCities()
      : Array.isArray(state?.map?.cities)
        ? state.map.cities
        : state?.map?.cities && typeof state.map.cities === 'object'
          ? Object.values(state.map.cities)
          : [];

  /** @type {Array<any>} */
  const owned = [];
  for (let i = 0; i < allCities.length; i++) {
    const city = allCities[i];
    if (!city || city.faction !== factionId || city.razed === true || city.type === 'camp') {
      continue;
    }
    owned.push(city);
  }
  return owned;
}

/**
 * Versucht für eine KI-Fraktion eine neue 0-Gold-Forschung zu starten (Fokus `economy` & `army`).
 * @param {any} state
 * @param {string} factionId
 * @param {any} mapGrid
 * @param {(cmd: any) => any} dispatch
 * @param {boolean} atWar
 * @returns {boolean}
 */
function tryAiStartResearch(state, factionId, mapGrid, dispatch, atWar) {
  const factionObj = state?.factions?.[factionId];
  if (!factionObj) return false;
  const research = ensureResearchState(factionObj);
  if (research.active) return false;

  /** @type {Array<'economy' | 'army'>} */
  const priority = atWar ? ['army', 'economy'] : ['economy', 'army'];

  for (let i = 0; i < priority.length; i++) {
    const branch = priority[i];
    const currentLvl = getResearchLevel(state, branch, factionId);
    if (currentLvl >= 4) continue;
    const nextLvl = currentLvl + 1;
    const req = evaluateResearchRequirements(state, branch, nextLvl, {
      factionId,
      mapGrid,
    });
    if (!req.met) continue;

    const res = dispatch({
      type: 'START_RESEARCH',
      faction: factionId,
      branch,
    });
    if (res && res.ok) {
      return true;
    }
  }
  return false;
}

/**
 * Prüft ob in `constructionQueue` bereits ein Bauauftrag für die gegebene Stadt läuft.
 * @param {any} factionObj
 * @param {string} cityId
 * @returns {boolean}
 */
function hasCityConstructionOrder(factionObj, cityId) {
  const queue = factionObj?.constructionQueue;
  if (!Array.isArray(queue) || queue.length === 0) return false;
  for (let i = 0; i < queue.length; i++) {
    if (queue[i] && queue[i].cityId === cityId) return true;
  }
  return false;
}

/**
 * Prüft ob in `barracksQueue` bereits ein Rekrutierungsauftrag für die gegebene Stadt läuft.
 * @param {any} factionObj
 * @param {string} cityId
 * @returns {boolean}
 */
function hasCityBarracksOrder(factionObj, cityId) {
  const queue = factionObj?.barracksQueue;
  if (!Array.isArray(queue) || queue.length === 0) return false;
  for (let i = 0; i < queue.length; i++) {
    const q = queue[i];
    if (q && (q.resolvedCityId === cityId || q.cityId === cityId)) return true;
  }
  return false;
}

/**
 * Versucht für eine KI-Fraktion einen wirtschaftlichen/militärischen Gebäudeausbau
 * (`villa_rustica`, `macellum`, `castra`, `akademie`) mit Goldreserve +45.
 * @param {any} state
 * @param {string} factionId
 * @param {Array<any>} cities
 * @param {any} grainEconomy
 * @param {number} netGoldPerDay
 * @param {(cmd: any) => any} dispatch
 * @returns {boolean}
 */
function tryAiConstructBuilding(state, factionId, cities, grainEconomy, netGoldPerDay, dispatch) {
  const factionObj = state?.factions?.[factionId];
  if (!factionObj || cities.length === 0) return false;

  const politics = ensureCuriaPolitics(factionObj);
  const treasury = politics ? politics.treasury : 0;

  const grainTight = grainEconomy.netPerDay <= 1 || (factionObj.grain || 0) < 55;

  for (let c = 0; c < cities.length; c++) {
    const city = cities[c];
    if (hasCityConstructionOrder(factionObj, city.id)) continue;

    const b = city.buildings || {};
    const villaLvl = b.villa_rustica || 0;
    const macellumLvl = b.macellum || 0;
    const castraLvl = b.castra || 0;
    const akadLvl = b.akademie || 0;

    /** @type {Array<'villa_rustica' | 'macellum' | 'castra' | 'akademie'>} */
    const candidates = [];

    if (grainTight) {
      candidates.push('villa_rustica', 'macellum', 'castra', 'akademie');
    } else if (macellumLvl === 0) {
      candidates.push('macellum', 'villa_rustica', 'castra', 'akademie');
    } else if (villaLvl === 0) {
      // Zweites Wirtschaftsgebäude auf Stufe I schaltet Wirtschaft Stufe II frei
      candidates.push('villa_rustica', 'castra', 'macellum', 'akademie');
    } else if (castraLvl === 0) {
      candidates.push('castra', 'macellum', 'villa_rustica', 'akademie');
    } else {
      // Gleichmäßiger Weiterbau
      if (macellumLvl <= villaLvl) {
        candidates.push('macellum', 'villa_rustica', 'castra', 'akademie');
      } else {
        candidates.push('villa_rustica', 'macellum', 'castra', 'akademie');
      }
    }

    for (let i = 0; i < candidates.length; i++) {
      const buildingId = candidates[i];
      const spec = BUILDINGS_CATALOG[buildingId];
      if (!spec) continue;

      const currentLvl = b[buildingId] || 0;
      const nextLvl = currentLvl + 1;
      if (nextLvl > spec.maxLevel) continue;

      // Akademie nur ausbauen, wenn laufender Gold-Netto-Überschuss den Unterhalt sicher deckt
      if (buildingId === 'akademie') {
        const curUpkeep = getBuildingGoldUpkeep('akademie', currentLvl);
        const nextUpkeep = getBuildingGoldUpkeep('akademie', nextLvl);
        const deltaUpkeep = nextUpkeep - curUpkeep;
        if (netGoldPerDay - deltaUpkeep < 2) {
          continue;
        }
        // Keine zweite Akademie bauen, wenn bereits eine andere Stadt eine höhere hat
        if (akadLvl >= 2 && macellumLvl < 2) {
          continue;
        }
      }

      const unlock = checkBuildingResearchUnlock(state, buildingId, nextLvl, factionId);
      if (!unlock.ok) continue;

      const cost = spec.costs[nextLvl - 1];
      if (treasury < cost + AI_FACTION_CONFIG.BUILDING_GOLD_RESERVE) {
        continue;
      }

      const res = dispatch({
        type: 'CONSTRUCT_BUILDING',
        faction: factionId,
        cityId: city.id,
        buildingId,
      });
      if (res && res.ok) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Versucht zwei nahe `centuria` zu einer `cohors` (sobald Heer Stufe 2 erforscht)
 * oder zwei nahe `cohors` zu einer `legio` (sobald Heer Stufe 3 erforscht) zu verschmelzen.
 * @param {any} state
 * @param {string} factionId
 * @param {Array<any>} landUnits
 * @param {(cmd: any) => any} dispatch
 * @returns {boolean}
 */
function tryAiMergeUnits(state, factionId, landUnits, dispatch) {
  const armyLevel = getResearchLevel(state, 'army', factionId);
  if (armyLevel < 2 || landUnits.length < 2) return false;

  const currentBaseTick = state?.units?.baseTicksProcessed || 0;

  /** @type {Array<any>} */
  const eligible = [];
  for (let i = 0; i < landUnits.length; i++) {
    const u = landUnits[i];
    if (!u || !u.alive) continue;
    if (u.combatState === 'fighting') continue;
    if (u.state === 'forming' || (typeof u.formingUntilBaseTick === 'number' && u.formingUntilBaseTick > currentBaseTick)) {
      continue;
    }
    eligible.push(u);
  }
  if (eligible.length < 2) return false;

  // 1) Zwei nahe Centurien -> Kohorte (ab Heer Stufe 2)
  for (let i = 0; i < eligible.length; i++) {
    const a = eligible[i];
    if ((a.cohortWeight || 1) !== 1) continue;
    const ax = typeof a.currPos?.x === 'number' ? a.currPos.x : a.currentTile?.col ?? 0;
    const ay = typeof a.currPos?.y === 'number' ? a.currPos.y : a.currentTile?.row ?? 0;

    for (let j = i + 1; j < eligible.length; j++) {
      const b = eligible[j];
      if ((b.cohortWeight || 1) !== 1) continue;
      const bx = typeof b.currPos?.x === 'number' ? b.currPos.x : b.currentTile?.col ?? 0;
      const by = typeof b.currPos?.y === 'number' ? b.currPos.y : b.currentTile?.row ?? 0;
      const dx = bx - ax;
      const dy = by - ay;
      if (dx * dx + dy * dy <= AI_FACTION_CONFIG.MERGE_MAX_DIST_SQ) {
        const res = dispatch({
          type: 'MERGE_UNITS',
          faction: factionId,
          targetUnitId: a.id,
          sourceUnitIds: [b.id],
        });
        if (res && res.ok) return true;
      }
    }
  }

  // 2) Zwei nahe Kohorten (2/4 + 2/4) -> Legion (4/4, ab Heer Stufe 3)
  if (armyLevel >= 3) {
    for (let i = 0; i < eligible.length; i++) {
      const a = eligible[i];
      if ((a.cohortWeight || 1) !== 2) continue;
      const ax = typeof a.currPos?.x === 'number' ? a.currPos.x : a.currentTile?.col ?? 0;
      const ay = typeof a.currPos?.y === 'number' ? a.currPos.y : a.currentTile?.row ?? 0;

      for (let j = i + 1; j < eligible.length; j++) {
        const b = eligible[j];
        if ((b.cohortWeight || 1) !== 2) continue;
        const bx = typeof b.currPos?.x === 'number' ? b.currPos.x : b.currentTile?.col ?? 0;
        const by = typeof b.currPos?.y === 'number' ? b.currPos.y : b.currentTile?.row ?? 0;
        const dx = bx - ax;
        const dy = by - ay;
        if (dx * dx + dy * dy <= AI_FACTION_CONFIG.MERGE_MAX_DIST_SQ) {
          const res = dispatch({
            type: 'MERGE_UNITS',
            faction: factionId,
            targetUnitId: a.id,
            sourceUnitIds: [b.id],
          });
          if (res && res.ok) return true;
        }
      }
    }
  }

  return false;
}

/**
 * Versucht für eine KI-Fraktion eine ausgewogene Land-Einheit zu rekrutieren
 * (mit Cooldown, Goldreserve, Getreide-/Gold-Puffer und Stadt-Cap).
 * @param {any} state
 * @param {string} factionId
 * @param {number} day
 * @param {Array<any>} cities
 * @param {Array<any>} landUnits
 * @param {any} grainEconomy
 * @param {number} netGoldPerDay
 * @param {boolean} atWar
 * @param {(cmd: any) => any} dispatch
 * @returns {boolean}
 */
function tryAiRecruitUnit(state, factionId, day, cities, landUnits, grainEconomy, netGoldPerDay, atWar, dispatch) {
  const factionObj = state?.factions?.[factionId];
  if (!factionObj || cities.length === 0) return false;

  if (!factionObj.ai || typeof factionObj.ai !== 'object') {
    factionObj.ai = { lastRecruitDay: -100 };
  }
  const lastRecruitDay =
    typeof factionObj.ai.lastRecruitDay === 'number' ? factionObj.ai.lastRecruitDay : -100;
  if (day - lastRecruitDay < AI_FACTION_CONFIG.RECRUIT_COOLDOWN_DAYS) {
    return false;
  }

  const cityCount = cities.length;
  const maxUnits =
    cityCount * (atWar ? AI_FACTION_CONFIG.MAX_UNITS_PER_CITY_WAR : AI_FACTION_CONFIG.MAX_UNITS_PER_CITY_PEACE);
  const maxWeight =
    cityCount * (atWar ? AI_FACTION_CONFIG.MAX_WEIGHT_PER_CITY_WAR : AI_FACTION_CONFIG.MAX_WEIGHT_PER_CITY_PEACE);

  let currentUnits = landUnits.length;
  let currentWeight = 0;
  for (let i = 0; i < landUnits.length; i++) {
    const w = typeof landUnits[i].cohortWeight === 'number' && landUnits[i].cohortWeight > 0 ? landUnits[i].cohortWeight : 1;
    currentWeight += w;
  }

  const barracksQueue = Array.isArray(factionObj.barracksQueue) ? factionObj.barracksQueue : [];
  for (let i = 0; i < barracksQueue.length; i++) {
    const q = barracksQueue[i];
    if (!q) continue;
    currentUnits += 1;
    const spec = LAND_CLASSES[/** @type {import('../units/unitTypes.js').LandClassKey} */ (q.landClass)];
    currentWeight += spec ? spec.cohortWeight : 1;
  }

  if (currentUnits >= maxUnits || currentWeight >= maxWeight) {
    return false;
  }

  const politics = ensureCuriaPolitics(factionObj);
  const treasury = politics ? politics.treasury : 0;
  const grain = typeof factionObj.grain === 'number' ? factionObj.grain : 0;
  if (grain < AI_FACTION_CONFIG.MIN_GRAIN_FOR_RECRUIT) {
    return false;
  }

  // Freie Stadt ohne laufenden Kasernen-Auftrag finden
  let targetCity = null;
  for (let i = 0; i < cities.length; i++) {
    if (!hasCityBarracksOrder(factionObj, cities[i].id)) {
      targetCity = cities[i];
      break;
    }
  }
  if (!targetCity) return false;

  const remainingWeight = maxWeight - currentWeight;

  // Beste erforschte Klasse zuerst (legio > cohors > centuria)
  /** @type {Array<'legio' | 'cohors' | 'centuria'>} */
  const classOrder = ['legio', 'cohors', 'centuria'];

  for (let i = 0; i < classOrder.length; i++) {
    const landClass = classOrder[i];
    const spec = LAND_CLASSES[landClass];
    if (!spec) continue;
    if (spec.cohortWeight > remainingWeight) continue;

    const unlock = checkLandUnitResearchUnlock(state, landClass, factionId);
    if (!unlock.ok) continue;

    if (treasury < spec.buildCost + AI_FACTION_CONFIG.RECRUIT_GOLD_RESERVE) {
      continue;
    }

    // Positiver Gold- & Getreide-Puffer erforderlich (im Frieden >= +1 Gold/Tag gegen Stagnation)
    const minGoldBuffer = atWar ? 0 : 1;
    if (netGoldPerDay - spec.upkeepPerDay < minGoldBuffer) {
      continue;
    }
    if (grainEconomy.netPerDay - spec.upkeepGrainPerDay < 0) {
      continue;
    }

    const res = dispatch({
      type: 'RECRUIT_LAND_UNIT',
      faction: factionId,
      cityId: targetCity.id,
      landClass,
    });
    if (res && res.ok) {
      factionObj.ai.lastRecruitDay = day;
      return true;
    }
  }

  return false;
}

/**
 * Deterministischer KI-Tages-Tick für alle Nicht-Spieler-Staaten (`isAI === true`).
 * Gestaffelt über `(day + factionIndex) % 3 === 0` für minimale CPU-Last.
 *
 * @param {object} params
 * @param {any} params.gameState
 * @param {any} params.mapGrid
 * @param {any} params.unitsModule
 * @param {(cmd: any) => any} params.dispatch
 * @param {number} [params.day]
 */
export function processAiFactionsDayTick({ gameState, mapGrid, unitsModule, dispatch, day }) {
  if (!gameState || !gameState.factions || typeof dispatch !== 'function') return;

  const currentDay =
    typeof day === 'number' && Number.isFinite(day)
      ? Math.floor(day)
      : Math.floor(gameState.units?.dayTicksProcessed || 0);

  const factionIds = Object.keys(gameState.factions);
  const allUnits = unitsModule && typeof unitsModule.getAllUnits === 'function' ? unitsModule.getAllUnits() : [];

  for (let idx = 0; idx < factionIds.length; idx++) {
    const factionId = factionIds[idx];
    const factionObj = gameState.factions[factionId];
    if (!factionObj || factionObj.isAI !== true) continue;

    // Deterministische Staffelung: jede KI handelt alle 3 Spieltage
    if ((currentDay + idx) % AI_FACTION_CONFIG.STAGGER_MODULO !== 0) {
      continue;
    }

    const cities = getControlledCities(gameState, factionId, mapGrid);
    if (cities.length === 0) continue;

    const atWar = hasActiveWar(gameState, factionId);
    const grainEconomy = getFactionGrainEconomy(gameState, factionId, mapGrid);
    const baseGold =
      typeof factionObj.baseGoldPerDay === 'number' && Number.isFinite(factionObj.baseGoldPerDay)
        ? factionObj.baseGoldPerDay
        : 2;
    const buildingGoldIncome = getFactionBuildingGoldIncome(gameState, factionId, mapGrid);
    const buildingGoldUpkeep = getFactionBuildingGoldUpkeep(gameState, factionId, mapGrid);
    const militaryUpkeep = computeMilitaryUpkeep(gameState, factionId, allUnits);
    const netGoldPerDay = baseGold + buildingGoldIncome - buildingGoldUpkeep - militaryUpkeep;

    /** @type {Array<any>} */
    const landUnits = [];
    for (let u = 0; u < allUnits.length; u++) {
      const unit = allUnits[u];
      if (unit && unit.alive && unit.faction === factionId && unit.domain === 'land') {
        landUnits.push(unit);
      }
    }

    // 1) Forschung (0 Gold)
    tryAiStartResearch(gameState, factionId, mapGrid, dispatch, atWar);

    // 2) Verschmelzen (2 nahe Centurien -> Kohorte, sobald erforscht)
    tryAiMergeUnits(gameState, factionId, landUnits, dispatch);

    // 3) Wirtschaft & Ausbau (mit +45 Gold Reserve)
    tryAiConstructBuilding(gameState, factionId, cities, grainEconomy, netGoldPerDay, dispatch);

    // 4) Ausgewogene Truppenproduktion (mit Cooldown, Reserve, Puffer & Stadt-Cap)
    tryAiRecruitUnit(
      gameState,
      factionId,
      currentDay,
      cities,
      landUnits,
      grainEconomy,
      netGoldPerDay,
      atWar,
      dispatch
    );
  }
}
