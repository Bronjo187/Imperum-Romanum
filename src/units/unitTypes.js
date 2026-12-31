// @ts-check

import { EASTERN_FACTIONS, NORTHERN_FACTIONS, WESTERN_FACTIONS } from '../gameplay/diplomacyModule.js';

/**
 * Datengetriebene Einheiten-Vorlagen (Vorbereitung für Schritt 3–5:
 * Legionen, Flottillen sowie später Piraten, Barbaren und See-Karawanen).
 */

/**
 * @typedef {'land' | 'sea'} UnitDomain
 * @typedef {'legion' | 'fleet' | 'caravan' | 'pirate' | 'barbarian' | 'italianArmy' | 'carthageArmy' | 'carthageFleet' | 'hellenicArmy' | 'tribalArmy'} UnitTypeKey
 * @typedef {'liburna' | 'trireme' | 'quinquereme' | 'transport'} ShipClassKey
 * @typedef {'centuria' | 'cohors' | 'legio'} LandClassKey
 * @typedef {'idle' | 'moving' | 'patrolling' | 'intercepting' | 'forming'} UnitState
 * @typedef {'none' | 'fighting'} CombatState
 * @typedef {'senate' | 'personal'} UnitAllegiance
 * @typedef {'raze' | 'occupy'} ConquestMode
 *
 * @typedef {object} ShipClassSpec
 * @property {ShipClassKey} key
 * @property {string} label
 * @property {string} role
 * @property {number} basePatrolTiles
 * @property {number} speedTilesPerDay
 * @property {number} maxHp
 * @property {number} attack
 * @property {number} visionRadius
 * @property {number} buildCost
 * @property {number} buildTicks
 * @property {number} upkeepPerDay
 * @property {boolean} isPoolOnly
 * @property {number} costGold
 * @property {number} buildDays
 *
 * @typedef {object} LandClassSpec
 * @property {LandClassKey} key
 * @property {string} label
 * @property {string} role
 * @property {number} cohortWeight
 * @property {number} speedTilesPerDay
 * @property {number} visionRadius
 * @property {number} maxHp
 * @property {number} attack
 * @property {number} buildCost
 * @property {number} buildTicks
 * @property {number} upkeepPerDay
 * @property {number} upkeepGrainPerDay
 * @property {boolean} requiresMandate
 *
 * @typedef {object} UnitTemplate
 * @property {UnitTypeKey} type
 * @property {string} label
 * @property {UnitDomain} domain
 * @property {number} speedTilesPerDay
 * @property {number} visionRadius
 * @property {number} maxHp
 * @property {number} attack
 * @property {number} [upkeepPerDay]
 * @property {number} [upkeepGrainPerDay]
 * @property {number} transportCost
 * @property {number} [costGold]
 * @property {number} [buildDays]
 * @property {ShipClassKey | null} [defaultShipClass]
 * @property {LandClassKey | null} [defaultLandClass]
 *
 * @typedef {object} GridPoint
 * @property {number} col
 * @property {number} row
 *
 * @typedef {object} PatrolZone
 * @property {GridPoint} center
 * @property {number} tileBudget
 * @property {Array<GridPoint>} tiles
 * @property {Set<string>} tileKeys
 * @property {Array<GridPoint>} waypoints
 * @property {number} waypointIndex
 *
 * @typedef {object} PatrolRoute
 * @property {GridPoint} start
 * @property {GridPoint} end
 * @property {boolean} forward
 *
 * @typedef {object} UnitEntity
 * @property {number} id
 * @property {string} name
 * @property {string} faction
 * @property {UnitAllegiance} allegiance
 * @property {UnitTypeKey} type
 * @property {UnitDomain} domain
 * @property {ShipClassKey | null} shipClass
 * @property {number} shipCount
 * @property {LandClassKey | null} landClass
 * @property {number} cohortWeight
 * @property {string | null} heroId
 * @property {number} speedTilesPerDay
 * @property {number} visionRadius
 * @property {number} hp
 * @property {number} maxHp
 * @property {number} attack
 * @property {number} upkeepPerDay
 * @property {number} upkeepGrainPerDay
 * @property {number} transportCost
 * @property {boolean} isEmbarked
 * @property {number} embarkedTransports
 * @property {number} embarkReadyAtTick
 * @property {boolean} [aiRepairing] KI-Flotte fährt bzw. liegt zur Reparatur im Hafen
 * @property {number} [convoyId] Verband gemeinsam losgeschickter Schiffe/Fähren (0 = keiner)
 * @property {number} [convoySpeed] Tempo des langsamsten Verbandsmitglieds auf See
 * @property {boolean} embarkingAtPort
 * @property {CombatState} combatState
 * @property {number | null} interceptTargetId
 * @property {string | null} targetId
 * @property {ConquestMode | null} conquestMode
 * @property {boolean} alive
 * @property {number} nextRepathAtTick
 * @property {number} nextCombatAtTick
 * @property {number} [lastTargetCol]
 * @property {number} [lastTargetRow]
 * @property {{ x: number, y: number }} prevPos
 * @property {{ x: number, y: number }} currPos
 * @property {{ col: number, row: number }} currentTile
 * @property {boolean} movedTile
 * @property {boolean} [fogDirty]
 * @property {Array<GridPoint>} path
 * @property {number} pathIndex
 * @property {UnitState} state
 * @property {number} [formingUntilBaseTick]
 * @property {PatrolZone | null} patrolZone
 * @property {PatrolRoute | null} patrolRoute
 */

/**
 * Gestaffelte Land-Truppenklassen mit linearer Skalierung (4× Zenturie === 2× Kohorte === 1× Legion)
 * als Grundlage für verlustfreies Verschmelzen ohne Masse-Exploit.
 * @type {Readonly<Record<LandClassKey, Readonly<LandClassSpec>>>}
 */
export const LAND_CLASSES = Object.freeze({
  centuria: Object.freeze({
    key: 'centuria',
    label: 'Zenturie',
    role: 'Späh- & Wachtrupp',
    cohortWeight: 1,
    speedTilesPerDay: 5.5,
    visionRadius: 8,
    maxHp: 45,
    attack: 6,
    buildCost: 35,
    buildTicks: 30,
    upkeepPerDay: 2,
    upkeepGrainPerDay: 1,
    requiresMandate: false,
  }),
  cohors: Object.freeze({
    key: 'cohors',
    label: 'Kohorte',
    role: 'Kampfverband',
    cohortWeight: 2,
    speedTilesPerDay: 4.6,
    visionRadius: 6,
    maxHp: 90,
    attack: 12,
    buildCost: 70,
    buildTicks: 70,
    upkeepPerDay: 4,
    upkeepGrainPerDay: 2,
    requiresMandate: false,
  }),
  legio: Object.freeze({
    key: 'legio',
    label: 'Legion',
    role: 'Volles Großheer',
    cohortWeight: 4,
    speedTilesPerDay: 4.0,
    visionRadius: 6,
    maxHp: 180,
    attack: 24,
    buildCost: 140,
    buildTicks: 140,
    upkeepPerDay: 10,
    upkeepGrainPerDay: 5,
    requiresMandate: true,
  }),
});

/**
 * Exakte lineare Zielwerte für Land-Truppen nach Gesamtgewicht (cohortWeight 1..4)
 * ohne Masse-Exploit oder Gratis-Unterhaltsrabatt.
 * @type {Readonly<Record<number, Readonly<{ landClass: LandClassKey, cohortWeight: number, maxHp: number, attack: number, upkeepPerDay: number, upkeepGrainPerDay: number, speedTilesPerDay: number, visionRadius: number }>>>}
 */
export const LAND_WEIGHT_STATS = Object.freeze({
  1: Object.freeze({
    landClass: 'centuria',
    cohortWeight: 1,
    maxHp: 45,
    attack: 6,
    upkeepPerDay: 2,
    upkeepGrainPerDay: 1,
    speedTilesPerDay: 5.5,
    visionRadius: 8,
  }),
  2: Object.freeze({
    landClass: 'cohors',
    cohortWeight: 2,
    maxHp: 90,
    attack: 12,
    upkeepPerDay: 4,
    upkeepGrainPerDay: 2,
    speedTilesPerDay: 4.6,
    visionRadius: 6,
  }),
  3: Object.freeze({
    landClass: 'cohors',
    cohortWeight: 3,
    maxHp: 135,
    attack: 18,
    upkeepPerDay: 6,
    upkeepGrainPerDay: 3,
    speedTilesPerDay: 4.3,
    visionRadius: 6,
  }),
  4: Object.freeze({
    landClass: 'legio',
    cohortWeight: 4,
    maxHp: 180,
    attack: 24,
    upkeepPerDay: 10,
    upkeepGrainPerDay: 5,
    speedTilesPerDay: 4.0,
    visionRadius: 6,
  }),
});

/**
 * Liefert die linearen Zielwerte für ein ganzzahliges cohortWeight (1..4).
 * @param {number} totalWeight
 */
export function getLandStatsForWeight(totalWeight) {
  if (!Number.isInteger(totalWeight) || totalWeight < 1 || totalWeight > 4) {
    return null;
  }
  return LAND_WEIGHT_STATS[totalWeight] || null;
}

/**
 * Wendet alle Land-Truppenklassen-Werte konsistent auf eine Land-Einheit an.
 * Unterstützt optionales `cohortWeightOverride` (1..4) für lineare Zwischenstufen (z. B. verstärkte Kohorte 3/4).
 * - Bei Neuerstellung (`isNew: true`): setzt `hp = maxHp`.
 * - Sonst: clampt `hp` auf `Math.min(unit.hp, unit.maxHp)`.
 * - Initialisiert `unit.heroId = unit.heroId ?? null`.
 * - Setzt bei geänderter `visionRadius` `fogDirty = true` (Einheit + Fraktions-Fog).
 *
 * @param {UnitEntity} unit
 * @param {LandClassKey} landClass
 * @param {object | number} [optionsOrWeight]
 * @param {boolean} [optionsOrWeight.isNew=false]
 * @param {any} [optionsOrWeight.gameState=null]
 * @param {number} [optionsOrWeight.cohortWeightOverride]
 * @returns {Readonly<LandClassSpec>}
 */
export function applyLandClassStats(unit, landClass, optionsOrWeight = {}) {
  const spec = LAND_CLASSES[landClass];
  if (!spec) {
    throw new Error(`Ungültige Land-Truppenklasse: "${landClass}"`);
  }

  const options =
    typeof optionsOrWeight === 'number'
      ? { cohortWeightOverride: optionsOrWeight }
      : optionsOrWeight || {};

  const targetWeight =
    typeof options.cohortWeightOverride === 'number'
      ? options.cohortWeightOverride
      : spec.cohortWeight;

  const weightStats = getLandStatsForWeight(targetWeight);
  if (!weightStats) {
    throw new Error(`Ungültiges Land-Truppengewicht: "${targetWeight}"`);
  }

  const prevVisionRadius = unit.visionRadius;
  const prevHp = unit.hp;

  unit.landClass = weightStats.landClass;
  unit.cohortWeight = weightStats.cohortWeight;
  unit.speedTilesPerDay = weightStats.speedTilesPerDay;
  unit.visionRadius = weightStats.visionRadius;
  unit.maxHp = weightStats.maxHp;
  unit.attack = weightStats.attack;
  unit.upkeepPerDay = weightStats.upkeepPerDay;
  unit.upkeepGrainPerDay = weightStats.upkeepGrainPerDay;
  unit.heroId = unit.heroId ?? null;

  if (options.isNew || typeof prevHp !== 'number' || !Number.isFinite(prevHp)) {
    unit.hp = weightStats.maxHp;
  } else {
    unit.hp = Math.min(prevHp, weightStats.maxHp);
  }

  if (prevVisionRadius !== weightStats.visionRadius) {
    unit.fogDirty = true;
    const fogState = options.gameState?.factions?.[unit.faction]?.fogOfWar;
    if (fogState) {
      fogState.fogDirty = true;
    }
  }

  return LAND_CLASSES[weightStats.landClass];
}

/**
 * Wendet lineare Land-Truppenwerte anhand des kombinierten Gesamtgewichts (1..4) an.
 *
 * @param {UnitEntity} unit
 * @param {number} totalWeight
 * @param {object} [options]
 * @param {boolean} [options.isNew=false]
 * @param {any} [options.gameState=null]
 */
export function applyMergedLandStats(unit, totalWeight, options = {}) {
  const weightStats = getLandStatsForWeight(totalWeight);
  if (!weightStats) {
    throw new Error(`Ungültiges Gesamtgewicht beim Verschmelzen: "${totalWeight}"`);
  }
  return applyLandClassStats(unit, weightStats.landClass, {
    ...options,
    cohortWeightOverride: totalWeight,
  });
}

/**
 * Schiffsklassen-Konfiguration (3 Kampfschiff-Klassen + 4. Typ: Transportschiff/Fähre als Pool-Einheit).
 * @type {Readonly<Record<ShipClassKey, Readonly<ShipClassSpec>>>}
 */
export const SHIP_CLASSES = Object.freeze({
  liburna: Object.freeze({
    key: 'liburna',
    label: 'Liburne',
    role: 'Aufklärer & Piratenjäger',
    basePatrolTiles: 70,
    speedTilesPerDay: 7.0,
    maxHp: 85,
    attack: 12,
    visionRadius: 10,
    buildCost: 45,
    buildTicks: 50,
    upkeepPerDay: 2,
    isPoolOnly: false,
    costGold: 50,
    buildDays: 4,
  }),
  trireme: Object.freeze({
    key: 'trireme',
    label: 'Trireme',
    role: 'Allround-Kriegsschiff',
    basePatrolTiles: 50,
    speedTilesPerDay: 6.0,
    maxHp: 120,
    attack: 16,
    visionRadius: 8,
    buildCost: 75,
    buildTicks: 90,
    upkeepPerDay: 6,
    isPoolOnly: false,
    costGold: 70,
    buildDays: 5,
  }),
  quinquereme: Object.freeze({
    key: 'quinquereme',
    label: 'Quinquereme',
    role: 'Schweres Schlachtschiff',
    basePatrolTiles: 35,
    speedTilesPerDay: 4.8,
    maxHp: 190,
    attack: 26,
    visionRadius: 6,
    buildCost: 130,
    buildTicks: 140,
    upkeepPerDay: 12,
    isPoolOnly: false,
    costGold: 100,
    buildDays: 7,
  }),
  transport: Object.freeze({
    key: 'transport',
    label: 'Transportschiff (Fähre)',
    role: 'Amphibische Fähre (Pool)',
    basePatrolTiles: 0,
    speedTilesPerDay: 4.2,
    maxHp: 85,
    attack: 0,
    visionRadius: 0,
    buildCost: 30,
    buildTicks: 30,
    upkeepPerDay: 0,
    isPoolOnly: true,
    costGold: 30,
    buildDays: 3,
  }),
});

/**
 * Liefert die effektive Gefechts-Domain einer Einheit:
 * Eingeschiffte Land-Einheiten (Fähren) gelten auf See als `'sea'`, sodass Schiffe sie
 * angreifen und versenken können.
 * @param {{ domain?: string, isEmbarked?: boolean } | null | undefined} unit
 * @returns {UnitDomain}
 */
export function getEffectiveCombatDomain(unit) {
  if (!unit) return 'land';
  return unit.domain === 'sea' || unit.isEmbarked ? 'sea' : 'land';
}

/**
 * Wendet alle Schiffsklassen-Werte aus SHIP_CLASSES konsistent auf eine See-Einheit an.
 * - Bei Neuerstellung (`isNew: true`): setzt `hp = maxHp`.
 * - Bei Klassenwechsel: skaliert `hp` proportional (oder clampt auf `[0, maxHp]`).
 * - Setzt bei geänderter `visionRadius` `fogDirty = true` (sowohl auf Einheit als auch im Fraktions-Fog).
 * - Berechnet eine ggf. aktive `patrolZone` über `onPatrolRecompute` (oder `unitsModule`) mit dem neuen Budget neu.
 *
 * @param {UnitEntity} unit
 * @param {ShipClassKey} shipClass
 * @param {object} [options]
 * @param {boolean} [options.isNew=false]
 * @param {any} [options.gameState=null]
 * @param {((unit: UnitEntity) => void) | null} [options.onPatrolRecompute=null]
 * @returns {Readonly<ShipClassSpec>}
 */
export function applyShipClassStats(unit, shipClass, options = {}) {
  const spec = SHIP_CLASSES[shipClass];
  if (!spec || spec.isPoolOnly) {
    throw new Error(`Ungültige Kampfschiff-Klasse: "${shipClass}"`);
  }

  const prevVisionRadius = unit.visionRadius;
  const prevMaxHp = unit.maxHp;
  const prevHp = unit.hp;

  unit.shipClass = spec.key;
  unit.speedTilesPerDay = spec.speedTilesPerDay;
  unit.visionRadius = spec.visionRadius;
  unit.maxHp = spec.maxHp;
  unit.attack = spec.attack;
  unit.upkeepPerDay = spec.upkeepPerDay;

  if (options.isNew || typeof prevHp !== 'number' || !Number.isFinite(prevHp)) {
    unit.hp = spec.maxHp;
  } else if (prevHp <= 0) {
    unit.hp = 0;
  } else if (typeof prevMaxHp === 'number' && prevMaxHp > 0) {
    const ratio = prevHp / prevMaxHp;
    unit.hp = Math.max(1, Math.min(spec.maxHp, Math.round(ratio * spec.maxHp)));
  } else {
    unit.hp = Math.min(prevHp, spec.maxHp);
  }

  if (prevVisionRadius !== spec.visionRadius) {
    unit.fogDirty = true;
    const fogState = options.gameState?.factions?.[unit.faction]?.fogOfWar;
    if (fogState) {
      fogState.fogDirty = true;
    }
  }

  if (unit.patrolZone && typeof options.onPatrolRecompute === 'function') {
    options.onPatrolRecompute(unit);
  }

  return spec;
}

/** @type {Readonly<Record<UnitTypeKey, Readonly<UnitTemplate>>>} */
export const UNIT_TYPES = Object.freeze({
  legion: Object.freeze({
    type: 'legion',
    label: 'Legion',
    domain: 'land',
    speedTilesPerDay: LAND_CLASSES.legio.speedTilesPerDay,
    visionRadius: LAND_CLASSES.legio.visionRadius,
    maxHp: LAND_CLASSES.legio.maxHp,
    attack: LAND_CLASSES.legio.attack,
    upkeepPerDay: LAND_CLASSES.legio.upkeepPerDay,
    upkeepGrainPerDay: LAND_CLASSES.legio.upkeepGrainPerDay,
    transportCost: 1,
    costGold: LAND_CLASSES.legio.buildCost,
    buildDays: Math.round(LAND_CLASSES.legio.buildTicks / 10),
    defaultShipClass: null,
    defaultLandClass: 'legio',
  }),
  fleet: Object.freeze({
    type: 'fleet',
    label: 'Flottille',
    domain: 'sea',
    speedTilesPerDay: SHIP_CLASSES.trireme.speedTilesPerDay,
    visionRadius: 8,
    maxHp: 120,
    attack: 16,
    transportCost: 0,
    costGold: SHIP_CLASSES.trireme.costGold,
    buildDays: SHIP_CLASSES.trireme.buildDays,
    defaultShipClass: 'trireme',
  }),
  caravan: Object.freeze({
    type: 'caravan',
    label: 'Getreide-Karawane',
    domain: 'sea',
    speedTilesPerDay: 3.5,
    visionRadius: 4,
    maxHp: 45,
    attack: 0,
    transportCost: 0,
    defaultShipClass: null,
  }),
  pirate: Object.freeze({
    type: 'pirate',
    label: 'Piraten-Korsaren',
    domain: 'sea',
    speedTilesPerDay: 4.8,
    visionRadius: 6,
    maxHp: 75,
    attack: 12,
    transportCost: 0,
    defaultShipClass: null,
  }),
  barbarian: Object.freeze({
    type: 'barbarian',
    label: 'Barbaren-Kriegstrupp',
    domain: 'land',
    speedTilesPerDay: 2.8,
    visionRadius: 5,
    maxHp: 100,
    attack: 14,
    transportCost: 1,
    defaultShipClass: null,
  }),
  italianArmy: Object.freeze({
    type: 'italianArmy',
    label: 'Italisches Aufgebot',
    domain: 'land',
    speedTilesPerDay: 3.0,
    visionRadius: 5,
    maxHp: 100,
    attack: 12,
    upkeepPerDay: 4,
    transportCost: 1,
    defaultShipClass: null,
  }),
  carthageArmy: Object.freeze({
    type: 'carthageArmy',
    label: 'Karthagisches Heer',
    domain: 'land',
    speedTilesPerDay: 3.1,
    visionRadius: 6,
    maxHp: 135,
    attack: 17,
    upkeepPerDay: 6,
    transportCost: 1,
    defaultShipClass: null,
  }),
  hellenicArmy: Object.freeze({
    type: 'hellenicArmy',
    label: 'Hellenisches Heer',
    domain: 'land',
    speedTilesPerDay: 3.0,
    visionRadius: 5,
    maxHp: 100,
    attack: 12,
    upkeepPerDay: 4,
    transportCost: 1,
    defaultShipClass: null,
  }),
  tribalArmy: Object.freeze({
    type: 'tribalArmy',
    label: 'Stammesheer',
    domain: 'land',
    speedTilesPerDay: 3.0,
    visionRadius: 5,
    maxHp: 100,
    attack: 12,
    upkeepPerDay: 4,
    transportCost: 1,
    defaultShipClass: null,
  }),
  carthageFleet: Object.freeze({
    type: 'carthageFleet',
    label: 'Punische Flotte',
    domain: 'sea',
    speedTilesPerDay: SHIP_CLASSES.quinquereme.speedTilesPerDay,
    visionRadius: 7,
    maxHp: 125,
    attack: 16,
    upkeepPerDay: 12,
    transportCost: 0,
    defaultShipClass: 'quinquereme',
  }),
});

/**
 * Einheitentyp eines Landheers je Reich.
 * @param {string} factionId
 * @returns {UnitTypeKey}
 */
export function landArmyTypeOf(factionId) {
  if (factionId === 'rome') return 'legion';
  if (factionId === 'carthage') return 'carthageArmy';
  if (WESTERN_FACTIONS.includes(factionId) || NORTHERN_FACTIONS.includes(factionId)) return 'tribalArmy';
  return EASTERN_FACTIONS.includes(factionId) ? 'hellenicArmy' : 'italianArmy';
}

/**
 * Zentraler Aushebungs- & Werft-Katalog (Single Source of Truth für RecruitmentModule & UI).
 * Alle Bauzeiten werden über BASE_TICKS_PER_DAY strikt in Integer-Ziel-Ticks umgerechnet.
 */
export const RECRUITMENT_CATALOG = Object.freeze({
  transport: Object.freeze({
    id: 'transport',
    kind: /** @type {'transport'} */ ('transport'),
    label: 'Transportschiff (Fähre)',
    category: 'Fähren-Pool (4. Schiffstyp)',
    description: 'Spawnt nicht auf der Karte — erhöht den Fähren-Pool (+1) für amphibische Überfahrten von Legionen.',
    costGold: SHIP_CLASSES.transport.costGold,
    buildDays: SHIP_CLASSES.transport.buildDays,
    domain: /** @type {'sea'} */ ('sea'),
    unitType: null,
    shipClass: /** @type {'transport'} */ ('transport'),
  }),
  liburna: Object.freeze({
    id: 'liburna',
    kind: /** @type {'fleet'} */ ('fleet'),
    label: 'Liburne',
    category: 'Leichtes Kriegsschiff',
    description: 'Schneller Aufklärer & Piratenjäger (70 Patrouillen-Felder, Tempo 7.0). Spawnt im gewählten Seehafen.',
    costGold: SHIP_CLASSES.liburna.costGold,
    buildDays: SHIP_CLASSES.liburna.buildDays,
    domain: /** @type {'sea'} */ ('sea'),
    unitType: /** @type {'fleet'} */ ('fleet'),
    shipClass: /** @type {'liburna'} */ ('liburna'),
  }),
  trireme: Object.freeze({
    id: 'trireme',
    kind: /** @type {'fleet'} */ ('fleet'),
    label: 'Trireme',
    category: 'Mittleres Kriegsschiff',
    description: 'Ausgewogenes römisches Kampfschiff (50 Patrouillen-Felder, Tempo 6.0). Spawnt im gewählten Seehafen.',
    costGold: SHIP_CLASSES.trireme.costGold,
    buildDays: SHIP_CLASSES.trireme.buildDays,
    domain: /** @type {'sea'} */ ('sea'),
    unitType: /** @type {'fleet'} */ ('fleet'),
    shipClass: /** @type {'trireme'} */ ('trireme'),
  }),
  quinquereme: Object.freeze({
    id: 'quinquereme',
    kind: /** @type {'fleet'} */ ('fleet'),
    label: 'Quinquereme',
    category: 'Schweres Kriegsschiff',
    description: 'Schweres Flaggschiff gegen punische Flotten (35 Patrouillen-Felder, hohe Schlagkraft). Spawnt im Seehafen.',
    costGold: SHIP_CLASSES.quinquereme.costGold,
    buildDays: SHIP_CLASSES.quinquereme.buildDays,
    domain: /** @type {'sea'} */ ('sea'),
    unitType: /** @type {'fleet'} */ ('fleet'),
    shipClass: /** @type {'quinquereme'} */ ('quinquereme'),
  }),
  legion: Object.freeze({
    id: 'legion',
    kind: /** @type {'legion'} */ ('legion'),
    label: 'Römische Legion',
    category: 'Land-Einheit',
    description: 'Schwere Infanterie (140 HP, 18 Angriff). Benötigt 1 freie Fähre für Überfahrten. Spawnt in der Stadt.',
    costGold: UNIT_TYPES.legion.costGold || 90,
    buildDays: UNIT_TYPES.legion.buildDays || 6,
    domain: /** @type {'land'} */ ('land'),
    unitType: /** @type {'legion'} */ ('legion'),
    shipClass: null,
  }),
});

/**
 * Start-Einheiten für den Vertical Slice auf den geprüften POIs aus Schritt 2B.
 */
export const INITIAL_UNIT_SPAWNS = Object.freeze([
  Object.freeze({
    id: 1,
    name: 'Legio I Italica',
    faction: 'rome',
    type: /** @type {'legion'} */ ('legion'),
    landClass: /** @type {'legio'} */ ('legio'),
    poiId: 'rome',
  }),
  Object.freeze({
    id: 2,
    name: 'Classis Tyrrhena',
    faction: 'rome',
    type: /** @type {'fleet'} */ ('fleet'),
    shipClass: /** @type {'trireme'} */ ('trireme'),
    shipCount: 1,
    poiId: 'ostiaPort',
  }),
]);
