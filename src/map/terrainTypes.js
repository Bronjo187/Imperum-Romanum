// @ts-check

/**
 * Reine 2D-Logik-Definitionen für Geländetypen (strikt getrennt von 3D-Darstellung).
 * Keine Rendering- oder Three.js-Abhängigkeiten — direkt nutzbar für Pathfinding & Tests.
 */
export const TERRAIN_ID = Object.freeze({
  DEEP_SEA: 0,
  COASTAL_SEA: 1,
  PLAINS: 2,
  HILLS: 3,
  FOREST: 4,
  MOUNTAIN_PASS: 5,
  MOUNTAIN: 6,
  DESERT_PLAINS: 7,
  DUNES: 8,
  OASIS: 9,
  STEEP_DUNES: 10,
});

/**
 * @typedef {object} TerrainMetadata
 * @property {number} id
 * @property {string} key
 * @property {string} label
 * @property {'sea' | 'land' | 'blockade'} category
 * @property {boolean} landPassable
 * @property {boolean} navalPassable
 * @property {boolean} isMountainBlockade
 * @property {boolean} isBottleneck
 * @property {number} movementCost
 */

/** @type {Readonly<Record<number, Readonly<TerrainMetadata>>>} */
export const TERRAIN_META = Object.freeze({
  [TERRAIN_ID.DEEP_SEA]: Object.freeze({
    id: TERRAIN_ID.DEEP_SEA,
    key: 'DEEP_SEA',
    label: 'Tiefes Mittelmeer',
    category: 'sea',
    landPassable: false,
    navalPassable: true,
    isMountainBlockade: false,
    isBottleneck: false,
    movementCost: Infinity,
  }),
  [TERRAIN_ID.COASTAL_SEA]: Object.freeze({
    id: TERRAIN_ID.COASTAL_SEA,
    key: 'COASTAL_SEA',
    label: 'Küstengewässer',
    category: 'sea',
    landPassable: false,
    navalPassable: true,
    isMountainBlockade: false,
    isBottleneck: false,
    movementCost: Infinity,
  }),
  [TERRAIN_ID.PLAINS]: Object.freeze({
    id: TERRAIN_ID.PLAINS,
    key: 'PLAINS',
    label: 'Mediterrane Ebene',
    category: 'land',
    landPassable: true,
    navalPassable: false,
    isMountainBlockade: false,
    isBottleneck: false,
    movementCost: 1.0,
  }),
  [TERRAIN_ID.HILLS]: Object.freeze({
    id: TERRAIN_ID.HILLS,
    key: 'HILLS',
    label: 'Hügelland',
    category: 'land',
    landPassable: true,
    navalPassable: false,
    isMountainBlockade: false,
    isBottleneck: false,
    movementCost: 1.4,
  }),
  [TERRAIN_ID.FOREST]: Object.freeze({
    id: TERRAIN_ID.FOREST,
    key: 'FOREST',
    label: 'Zypressen- & Pinienhain',
    category: 'land',
    landPassable: true,
    navalPassable: false,
    isMountainBlockade: false,
    isBottleneck: false,
    movementCost: 1.35,
  }),
  [TERRAIN_ID.MOUNTAIN_PASS]: Object.freeze({
    id: TERRAIN_ID.MOUNTAIN_PASS,
    key: 'MOUNTAIN_PASS',
    label: 'Gebirgspass (Engpass)',
    category: 'land',
    landPassable: true,
    navalPassable: false,
    isMountainBlockade: false,
    isBottleneck: true,
    movementCost: 2.0,
  }),
  [TERRAIN_ID.MOUNTAIN]: Object.freeze({
    id: TERRAIN_ID.MOUNTAIN,
    key: 'MOUNTAIN',
    label: 'Unpassierbares Gebirge',
    category: 'blockade',
    landPassable: false,
    navalPassable: false,
    isMountainBlockade: true,
    isBottleneck: false,
    movementCost: Infinity,
  }),
  [TERRAIN_ID.DESERT_PLAINS]: Object.freeze({
    id: TERRAIN_ID.DESERT_PLAINS,
    key: 'DESERT_PLAINS',
    label: 'Nordafrikanische Küstenebene',
    category: 'land',
    landPassable: true,
    navalPassable: false,
    isMountainBlockade: false,
    isBottleneck: false,
    movementCost: 1.15,
  }),
  [TERRAIN_ID.DUNES]: Object.freeze({
    id: TERRAIN_ID.DUNES,
    key: 'DUNES',
    label: 'Sanddünen',
    category: 'land',
    landPassable: true,
    navalPassable: false,
    isMountainBlockade: false,
    isBottleneck: false,
    movementCost: 1.55,
  }),
  [TERRAIN_ID.OASIS]: Object.freeze({
    id: TERRAIN_ID.OASIS,
    key: 'OASIS',
    label: 'Oasen- & Palmenhain',
    category: 'land',
    landPassable: true,
    navalPassable: false,
    isMountainBlockade: false,
    isBottleneck: false,
    movementCost: 1.1,
  }),
  [TERRAIN_ID.STEEP_DUNES]: Object.freeze({
    id: TERRAIN_ID.STEEP_DUNES,
    key: 'STEEP_DUNES',
    label: 'Steildünen & Sandsteinklippen',
    category: 'blockade',
    landPassable: false,
    navalPassable: false,
    isMountainBlockade: true,
    isBottleneck: false,
    movementCost: Infinity,
  }),
});
