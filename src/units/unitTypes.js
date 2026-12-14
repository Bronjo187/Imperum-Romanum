// @ts-check

/**
 * Datengetriebene Einheiten-Vorlagen (Vorbereitung für Schritt 3–5:
 * Legionen, Flottillen sowie später Piraten, Barbaren und See-Karawanen).
 */

/**
 * @typedef {'land' | 'sea'} UnitDomain
 * @typedef {'legion' | 'fleet' | 'caravan' | 'pirate' | 'barbarian' | 'carthageArmy' | 'carthageFleet'} UnitTypeKey
 * @typedef {'liburna' | 'trireme' | 'quinquereme'} ShipClassKey
 * @typedef {'idle' | 'moving' | 'patrolling' | 'intercepting'} UnitState
 * @typedef {'none' | 'fighting'} CombatState
 * @typedef {'senate' | 'personal'} UnitAllegiance
 *
 * @typedef {object} ShipClassSpec
 * @property {ShipClassKey} key
 * @property {string} label
 * @property {number} basePatrolTiles
 * @property {number} speedTilesPerDay
 *
 * @typedef {object} UnitTemplate
 * @property {UnitTypeKey} type
 * @property {string} label
 * @property {UnitDomain} domain
 * @property {number} speedTilesPerDay
 * @property {number} visionRadius
 * @property {number} maxHp
 * @property {number} attack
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
 * @property {CombatState} combatState
 * @property {number | null} interceptTargetId
 * @property {boolean} alive
 * @property {number} nextRepathAtTick
 * @property {number} nextCombatAtTick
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
 * Schiffsklassen-Konfiguration für See-Einheiten (domain === 'sea').
 * @type {Readonly<Record<ShipClassKey, Readonly<ShipClassSpec>>>}
 */
export const SHIP_CLASSES = Object.freeze({
  liburna: Object.freeze({
    key: 'liburna',
    label: 'Liburne',
    basePatrolTiles: 70,
    speedTilesPerDay: 7.0,
  }),
  trireme: Object.freeze({
    key: 'trireme',
    label: 'Trireme',
    basePatrolTiles: 50,
    speedTilesPerDay: 6.0,
  }),
  quinquereme: Object.freeze({
    key: 'quinquereme',
    label: 'Quinquereme',
    basePatrolTiles: 35,
    speedTilesPerDay: 4.8,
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
    defaultShipClass: 'quinquereme',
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
