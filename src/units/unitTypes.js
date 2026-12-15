// @ts-check

/**
 * Datengetriebene Einheiten-Vorlagen (Vorbereitung für Schritt 3–5:
 * Legionen, Flottillen sowie später Piraten, Barbaren und See-Karawanen).
 */

/**
 * @typedef {'land' | 'sea'} UnitDomain
 * @typedef {'legion' | 'fleet' | 'caravan' | 'pirate' | 'barbarian' | 'carthageArmy' | 'carthageFleet'} UnitTypeKey
 * @typedef {'liburna' | 'trireme' | 'quinquereme' | 'transport'} ShipClassKey
 * @typedef {'idle' | 'moving' | 'patrolling' | 'intercepting'} UnitState
 * @typedef {'none' | 'fighting'} CombatState
 * @typedef {'senate' | 'personal'} UnitAllegiance
 * @typedef {'raze' | 'occupy'} ConquestMode
 *
 * @typedef {object} ShipClassSpec
 * @property {ShipClassKey} key
 * @property {string} label
 * @property {number} basePatrolTiles
 * @property {number} speedTilesPerDay
 * @property {boolean} isPoolOnly
 * @property {number} costGold
 * @property {number} buildDays
 *
 * @typedef {object} UnitTemplate
 * @property {UnitTypeKey} type
 * @property {string} label
 * @property {UnitDomain} domain
 * @property {number} speedTilesPerDay
 * @property {number} visionRadius
 * @property {number} maxHp
 * @property {number} attack
 * @property {number} transportCost
 * @property {number} [costGold]
 * @property {number} [buildDays]
 * @property {ShipClassKey | null} [defaultShipClass]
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
 * @property {number} speedTilesPerDay
 * @property {number} visionRadius
 * @property {number} hp
 * @property {number} maxHp
 * @property {number} attack
 * @property {number} transportCost
 * @property {boolean} isEmbarked
 * @property {number} embarkedTransports
 * @property {number} embarkReadyAtTick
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
 * @property {Array<GridPoint>} path
 * @property {number} pathIndex
 * @property {UnitState} state
 * @property {PatrolZone | null} patrolZone
 * @property {PatrolRoute | null} patrolRoute
 */

/**
 * Schiffsklassen-Konfiguration (3 Kampfschiff-Klassen + 4. Typ: Transportschiff/Fähre als Pool-Einheit).
 * @type {Readonly<Record<ShipClassKey, Readonly<ShipClassSpec>>>}
 */
export const SHIP_CLASSES = Object.freeze({
  liburna: Object.freeze({
    key: 'liburna',
    label: 'Liburne',
    basePatrolTiles: 70,
    speedTilesPerDay: 7.0,
    isPoolOnly: false,
    costGold: 50,
    buildDays: 4,
  }),
  trireme: Object.freeze({
    key: 'trireme',
    label: 'Trireme',
    basePatrolTiles: 50,
    speedTilesPerDay: 6.0,
    isPoolOnly: false,
    costGold: 70,
    buildDays: 5,
  }),
  quinquereme: Object.freeze({
    key: 'quinquereme',
    label: 'Quinquereme',
    basePatrolTiles: 35,
    speedTilesPerDay: 4.8,
    isPoolOnly: false,
    costGold: 100,
    buildDays: 7,
  }),
  transport: Object.freeze({
    key: 'transport',
    label: 'Transportschiff (Fähre)',
    basePatrolTiles: 0,
    speedTilesPerDay: 4.2,
    isPoolOnly: true,
    costGold: 30,
    buildDays: 3,
  }),
});

/** @type {Readonly<Record<UnitTypeKey, Readonly<UnitTemplate>>>} */
export const UNIT_TYPES = Object.freeze({
  legion: Object.freeze({
    type: 'legion',
    label: 'Legion',
    domain: 'land',
    speedTilesPerDay: 3.5,
    visionRadius: 6,
    maxHp: 140,
    attack: 18,
    transportCost: 1,
    costGold: 90,
    buildDays: 6,
    defaultShipClass: null,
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
  carthageArmy: Object.freeze({
    type: 'carthageArmy',
    label: 'Karthagisches Heer',
    domain: 'land',
    speedTilesPerDay: 3.1,
    visionRadius: 6,
    maxHp: 135,
    attack: 17,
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
    transportCost: 0,
    defaultShipClass: 'quinquereme',
  }),
});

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
    description: 'Schneller Aufklärer & Piratenjäger (70 Patrouillen-Tiles, Tempo 7.0). Spawnt im gewählten Seehafen.',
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
    description: 'Ausgewogenes römisches Kampfschiff (50 Patrouillen-Tiles, Tempo 6.0). Spawnt im gewählten Seehafen.',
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
    description: 'Schweres Flaggschiff gegen punische Flotten (35 Patrouillen-Tiles, hohe Schlagkraft). Spawnt im Seehafen.',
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
