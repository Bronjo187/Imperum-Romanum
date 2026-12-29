// @ts-check

import { TERRAIN_ID, TERRAIN_META } from './terrainTypes.js';
import { SeededPRNG } from '../core/prng.js';
import {
  CITY_DEFINITIONS,
  HILL_RANGES,
  LAND_POLYGONS,
  MAP_BOUNDS,
  MAP_POI_DEFINITIONS,
  MOUNTAIN_PASSES,
  MOUNTAIN_RANGES,
  NAMED_REGIONS,
  NORTH_AFRICA_DUNE_RIDGES,
  NORTH_AFRICA_OASES,
  NORTH_AFRICA_STEEP_ZONES,
  PORT_DEFINITIONS,
  RIVER_DEFINITIONS,
  geoToWorld,
  isDesertAt,
} from './italyGeography.js';
import {
  FRONTIER_COAST_BASE64,
  FRONTIER_COLS,
  FRONTIER_RELIEF_BASE64,
  FRONTIER_ROWS,
  FRONTIER_STEP,
  FRONTIER_UNIT_M,
} from './frontierData.js';
import { PASS_ROADS, roadTiles } from './passRoutes.js';
import {
  getCoastDirMeta,
  pickDynamicBarbarianCamp,
  pickDynamicPirateCove,
} from './dynamicSpawns.js';

/**
 * Deterministisches 2D-Value-Noise (ohne externe Abhängigkeiten) für
 * organische Hügel, Wälder und Mikro-Relief.
 */
function hash2D(ix, iz) {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

/**
 * Deterministischer 32-Bit-Hash aus einer Fluss-ID für SeededPRNG (rein deterministisch).
 * @param {string} id
 */
function hashRiverId(id) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1337;
}

/**
 * Catmull-Rom-2D-Spline-Interpolation zwischen p1 und p2.
 * @param {{ x: number, z: number }} p0
 * @param {{ x: number, z: number }} p1
 * @param {{ x: number, z: number }} p2
 * @param {{ x: number, z: number }} p3
 * @param {number} t
 */
function catmullRom2D(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    z:
      0.5 *
      (2 * p1.z +
        (-p0.z + p2.z) * t +
        (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
        (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
  };
}

function valueNoise2D(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smoothstep(x - ix);
  const fz = smoothstep(z - iz);

  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);

  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

function fbm2D(x, z, octaves = 3) {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += valueNoise2D(x * freq, z * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return value / norm;
}

/**
 * Ridged Multifractal Noise [0..1] für längliche, scharf modellierte Gebirgskämme
 * mit dazwischenliegenden Tälern (wie Alpen-Hauptkamm & Civ-6/Victoria-3-Relief).
 */
function ridgedFbm2D(x, z, octaves = 3) {
  let value = 0;
  let amp = 0.55;
  let freq = 1;
  let norm = 0;
  let weight = 1;
  for (let i = 0; i < octaves; i++) {
    let signal = 1 - Math.abs(valueNoise2D(x * freq, z * freq) * 2 - 1);
    signal = signal * signal * weight;
    weight = Math.max(0.25, Math.min(1, signal * 1.6));
    value += signal * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return value / norm;
}

/**
 * Punkt-in-Polygon-Test (Ray-Casting).
 * @param {number} px
 * @param {number} pz
 * @param {Array<[number, number]>} polygon
 */
function pointInPolygon(px, pz, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const zi = polygon[i][1];
    const xj = polygon[j][0];
    const zj = polygon[j][1];

    const intersects = zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/**
 * Minimaler Abstand eines Punkts zu einem Liniensegment.
 */
function distanceToSegment(px, pz, ax, az, bx, bz) {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-12) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, (wx * vx + wz * vz) / lenSq));
  const cx = ax + t * vx;
  const cz = az + t * vz;
  return Math.hypot(px - cx, pz - cz);
}

/**
 * Minimaler Abstand eines Punkts zu einer Polylinie inkl. lokaler Längs-/Querkoordinate
 * (ermöglicht längliche Hauptkämme, Nebengipfel und dazwischenliegende Alpentäler).
 * @param {number} px
 * @param {number} pz
 * @param {Array<[number, number]>} polyline
 */
function nearestPolylineInfo(px, pz, polyline) {
  let minD = Infinity;
  let bestAlong = 0;
  let bestSignedAcross = 0;
  let accumLen = 0;

  for (let i = 0; i < polyline.length - 1; i++) {
    const ax = polyline[i][0];
    const az = polyline[i][1];
    const bx = polyline[i + 1][0];
    const bz = polyline[i + 1][1];
    const vx = bx - ax;
    const vz = bz - az;
    const segLen = Math.hypot(vx, vz);
    const lenSq = segLen * segLen;
    let t = 0;
    if (lenSq > 1e-12) {
      t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / lenSq));
    }
    const cx = ax + t * vx;
    const cz = az + t * vz;
    const d = Math.hypot(px - cx, pz - cz);
    if (d < minD) {
      minD = d;
      bestAlong = accumLen + t * segLen;
      if (segLen > 1e-6) {
        bestSignedAcross = ((px - cx) * -vz + (pz - cz) * vx) / segLen;
      } else {
        bestSignedAcross = d;
      }
    }
    accumLen += segLen;
  }

  return { dist: minD, along: bestAlong, across: bestSignedAcross };
}

/**
 * Minimaler Abstand eines Punkts zu den Kanten eines geschlossenen Polygons.
 * @param {number} px
 * @param {number} pz
 * @param {Array<[number, number]>} polygon
 */
function distanceToPolygonEdge(px, pz, polygon) {
  let minD = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const d = distanceToSegment(px, pz, a[0], a[1], b[0], b[1]);
    if (d < minD) minD = d;
  }
  return minD;
}

/** Nillauf und Delta (Weltkoordinaten) für den grünen Streifen in der Wüste. */
const NILE_COURSE = [[31.25, 29.9], [31.2, 30.45], [30.85, 30.75], [30.38, 31.46]].map(([lon, lat]) => geoToWorld(lon, lat));
const NILE_DELTA = [[31.2, 30.1], [30.2, 31.6], [32.1, 31.6]].map(([lon, lat]) => geoToWorld(lon, lat));

/** @type {{ coast: Float32Array, meters: (x: number, z: number) => number } | null} */
let frontierCache = null;

/** Einzelne Meereskerben, die nur eckig darstellbar waren, sind Land: [Spalte, Zeile]. */
const COAST_FILLS = [
  [280, 218], // linkes Ufer des Golfs bei Athen
];

/** Entpackt Küste und Höhen der erweiterten Karte (einmal je Sitzung). */
function frontierFields() {
  if (frontierCache) return frontierCache;
  const coast = Float32Array.from(atob(FRONTIER_COAST_BASE64), (c) => (c.charCodeAt(0) - 128) / 8);
  const relief = Uint8Array.from(atob(FRONTIER_RELIEF_BASE64), (c) => c.charCodeAt(0));
  for (const [col, row] of COAST_FILLS) coast[row * MAP_BOUNDS.GRID_COLS + col] = 0.25;
  const meters = (x, z) => {
    // Mittel der vier Höhenpunkte im Feld
    const c = Math.max(0, Math.min(FRONTIER_COLS - 2, Math.round((x + MAP_BOUNDS.ORIGIN_X) / FRONTIER_STEP) - 1));
    const r = Math.max(0, Math.min(FRONTIER_ROWS - 2, Math.round((z + MAP_BOUNDS.ORIGIN_Z) / FRONTIER_STEP) - 1));
    const i = r * FRONTIER_COLS + c;
    return ((relief[i] + relief[i + 1] + relief[i + FRONTIER_COLS] + relief[i + FRONTIER_COLS + 1]) / 4) * FRONTIER_UNIT_M;
  };
  frontierCache = { coast, meters };
  return frontierCache;
}

/**
 * Reine 2D-Kartenlogik (Source of Truth für Gelände, Blockaden, Engpässe, Pathfinding).
 * Komplett unabhängig von Three.js oder DOM.
 */
export class MapGrid {
  /**
   * @param {object} [options]
   * @param {import('../core/prng.js').SeededPRNG | null} [options.prng=null]
   * @param {boolean} [options.dynamicSpawns=false]
   */
  constructor(options = {}) {
    this.cols = MAP_BOUNDS.GRID_COLS;
    this.rows = MAP_BOUNDS.GRID_ROWS;
    this.cellSize = MAP_BOUNDS.CELL_SIZE;
    this.waterSurfaceY = MAP_BOUNDS.WATER_SURFACE_Y;
    this.worldWidth = MAP_BOUNDS.WORLD_WIDTH;
    this.worldHeight = MAP_BOUNDS.WORLD_HEIGHT;
    this.originX = MAP_BOUNDS.ORIGIN_X;
    this.originZ = MAP_BOUNDS.ORIGIN_Z;
    this.centerX = this.worldWidth * 0.5 - this.originX;
    this.centerZ = this.worldHeight * 0.5 - this.originZ;

    const total = this.cols * this.rows;
    /** @type {Uint8Array} Geländetyp pro Zelle (TERRAIN_ID) */
    this.terrain = new Uint8Array(total);
    /** @type {Float32Array} Logische Höhe in Welt-Einheiten (See <= 0, Land > 0) */
    this.elevation = new Float32Array(total);
    /** @type {Float32Array} Feuchtigkeits-/Vegetationswert [0..1] */
    this.moisture = new Float32Array(total);
    /** @type {Float32Array} Abstand zur Küste (positiv an Land, negativ im Meer) */
    this.coastDistance = new Float32Array(total);
    /** @type {Uint8Array} 1 = Zelle gehört zur nordafrikanischen Landmasse, sonst 0 */
    this.isNorthAfrica = new Uint8Array(total);
    /** @type {Uint8Array} 1 = Land-Tile auf der italienischen Halbinsel südlich des Alpenwalls, sonst 0 */
    this.isItalyPeninsula = new Uint8Array(total);
    /** @type {Uint8Array} 1 = Land der erweiterten Karte (Spanien, Gallien, Balkan, Kleinasien, Ägypten …) */
    this.isFrontier = new Uint8Array(total);

    this.stats = {
      totalCells: total,
      seaCells: 0,
      landPassableCells: 0,
      mountainBlockadeCells: 0,
      mountainPassCells: 0,
      northAfricaLandCells: 0,
      steepDuneCells: 0,
    };

    /** @type {Readonly<Record<string, Readonly<{ id: string, name: string, subtitle: string, domain: 'land' | 'sea', col: number, row: number, x: number, z: number, y: number, terrainId: number, terrainKey: string }>>>} */
    this.pois = Object.freeze({});

    /**
     * Getrenntes 2D-Datenmodell für Städte & Feldlager (liegen immer auf domain: 'land').
     * Laufzeit-Statusfelder (faction, garrisonHp, loyalty, razed, occupied, respawnReadyAtTick, nextCombatAtTick)
     * sind gezielt mutierbar, damit Eroberung, Plünderung & Rückeroberung ohne GC-Allokationen laufen.
     * @type {Readonly<Record<string, {
     *   id: string, name: string, faction: string, initialFaction: string,
     *   col: number, row: number, x: number, z: number, y: number,
     *   terrainId: number, terrainKey: string,
     *   type: 'capital' | 'city' | 'camp', portId: string | null,
     *   garrisonHp: number, maxGarrisonHp: number, defenseAttack: number,
     *   taxIncomePerDay: number, upkeepGrainPerDay: number, upkeepGoldPerDay: number,
     *   loyalty: number, initialLoyalty: number,
     *   razeLoot: number, occupyLoot: number,
     *   razeMilitaristsDelta: number, occupyMilitaristsDelta: number,
     *   razed: boolean, occupied: boolean,
     *   respawnReadyAtTick: number, nextCombatAtTick: number, revoltRiskDays: number
     * }>>}
     */
    this.cities = Object.freeze({});
    /** @type {Array<any>} */
    this._cityList = [];

    /**
     * Getrenntes 2D-Datenmodell für gesonderte Seehäfen (liegen immer auf angrenzendem domain: 'sea').
     * @type {Readonly<Record<string, {
     *   id: string, name: string, cityId: string, faction: string, initialFaction: string,
     *   col: number, row: number, x: number, z: number, y: number,
     *   terrainId: number, terrainKey: string,
     *   waterType: 'mediterranean' | 'river', harborStyle: 'standard' | 'cothon'
     * }>>}
     */
    this.ports = Object.freeze({});
    /** @type {Array<any>} */
    this._portList = [];

    /**
     * Strukturierte 2D-Flussdaten (ID, Name, Region, Breite, Weltpunkte & gerasterte Tile-Koordinaten).
     * Haben aktuell bewusst KEINERLEI Einfluss auf isPassable() oder A*-Wegfindung.
     * @type {ReadonlyArray<Readonly<{
     *   id: string,
     *   name: string,
     *   region: string,
     *   kind: string,
     *   widthStart: number,
     *   widthEnd: number,
     *   worldPoints: ReadonlyArray<Readonly<{ x: number, z: number }>>,
     *   tiles: ReadonlyArray<Readonly<{ col: number, row: number }>>
     * }>>}
     */
    this.rivers = Object.freeze([]);
    /** @type {Set<string>} Schneller Lookup "col,row" für Fluss-Tiles (z. B. Baum-Freihaltung) */
    this._riverTileKeys = new Set();

    this._generate();
    /** @type {Float32Array} Höhenfeld ohne die Flussbetten, nur für die Darstellung des Gebirges */
    this.reliefElevation = this.elevation.slice();
    this._resolveRivers();
    this._openPassRoads();
    this._resolveAndValidatePois();
    this._resolveAndValidateCitiesAndPorts();
    this.dynamicSpawnsEnabled = Boolean(options.dynamicSpawns && options.prng);
    if (this.dynamicSpawnsEnabled) {
      this._applyDynamicSpawns(options.prng);
    }
  }

  /**
   * Wandelt 3D-Weltkoordinaten (x, z) exakt 1:1 in 2D-Grid-Koordinaten um.
   * Gibt sowohl { col, row } (Schritt 2B API) als auch { gx, gz } (Kompatibilität) zurück.
   * @param {number} x
   * @param {number} z
   */
  worldToGrid(x, z) {
    const col = Math.floor((x + this.originX) / this.cellSize);
    const row = Math.floor((z + this.originZ) / this.cellSize);
    return { col, row, gx: col, gz: row };
  }

  /** Abstand eines Weltpunkts zum nächsten Kartenrand (außerhalb negativ). */
  edgeDistance(x, z) {
    return Math.min(
      x + this.originX,
      this.worldWidth - this.originX - x,
      z + this.originZ,
      this.worldHeight - this.originZ - z
    );
  }

  /**
   * Wandelt 2D-Grid-Koordinaten (col, row) exakt 1:1 in den 3D-Zellmittelpunkt um.
   * Gibt sowohl { x, z } (Schritt 2B API) als auch { wx, wz } (Kompatibilität) zurück.
   * @param {number} col
   * @param {number} row
   */
  gridToWorld(col, row) {
    const x = -this.originX + (col + 0.5) * this.cellSize;
    const z = -this.originZ + (row + 0.5) * this.cellSize;
    return { x, z, wx: x, wz: z };
  }

  /**
   * Zentrale Passierbarkeits-Schnittstelle für Einheiten, Pathfinding & POIs:
   * - domain === 'land': true nur für Land- und Pass-Tiles (false für Gebirge, Wasser, außerhalb)
   * - domain === 'sea' : true nur für Wasser-/Meer-Tiles (false für Land, Pässe, Gebirge, außerhalb)
   * @param {number} col
   * @param {number} row
   * @param {'land' | 'sea'} domain
   * @returns {boolean}
   */
  isPassable(col, row, domain) {
    if (!Number.isInteger(col) || !Number.isInteger(row)) return false;
    if (!this.inBounds(col, row)) return false;
    const meta = TERRAIN_META[this.terrain[this.index(col, row)]];
    if (domain === 'land') return meta.landPassable;
    if (domain === 'sea') return meta.navalPassable;
    return false;
  }

  /**
   * Exakte Vertex-Höhe am Gitter-Eckpunkt (vx ∈ [0..cols], vz ∈ [0..rows]).
   * Wird sowohl von MapRenderer3D als auch von getTerrainHeight(x, z) identisch verwendet,
   * sodass 3D-Mesh und Höhen-Abfrage exakt 1:1 übereinstimmen.
   * @param {number} vx
   * @param {number} vz
   * @param {Float32Array} [field] Höhenfeld (Darstellung: reliefElevation)
   * @returns {number}
   */
  getVertexElevation(vx, vz, field = this.elevation) {
    let elevSum = 0;
    let elevMax = -10;
    let count = 0;
    let hasMountain = false;

    for (let dz = -1; dz <= 0; dz++) {
      for (let dx = -1; dx <= 0; dx++) {
        const gx = Math.max(0, Math.min(this.cols - 1, vx + dx));
        const gz = Math.max(0, Math.min(this.rows - 1, vz + dz));
        const cIdx = this.index(gx, gz);
        const e = field[cIdx];
        elevSum += e;
        if (e > elevMax) elevMax = e;
        if (this.terrain[cIdx] === TERRAIN_ID.MOUNTAIN) hasMountain = true;
        count += 1;
      }
    }

    let finalY = elevSum / count;
    if (hasMountain) {
      finalY = finalY * 0.45 + elevMax * 0.55;
    }
    return finalY;
  }

  /**
   * Liefert für beliebige 2D-/Weltkoordinaten (x, z) die exakte 3D-Oberflächenhöhe:
   * - Wasseroberfläche (WATER_SURFACE_Y) für Meer-Tiles
   * - Exakte bilinear interpolierte 3D-Geländehöhe für Land, Pässe und Gebirge
   * @param {number} x
   * @param {number} z
   * @returns {number}
   */
  getTerrainHeight(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      return this.waterSurfaceY;
    }

    const clampedX = Math.max(-this.originX, Math.min(this.worldWidth - this.originX, x));
    const clampedZ = Math.max(-this.originZ, Math.min(this.worldHeight - this.originZ, z));

    const u = (clampedX + this.originX) / this.cellSize;
    const v = (clampedZ + this.originZ) / this.cellSize;

    const ix0 = Math.max(0, Math.min(this.cols - 1, Math.floor(u)));
    const iz0 = Math.max(0, Math.min(this.rows - 1, Math.floor(v)));
    const ix1 = Math.min(this.cols, ix0 + 1);
    const iz1 = Math.min(this.rows, iz0 + 1);

    const fx = Math.max(0, Math.min(1, u - ix0));
    const fz = Math.max(0, Math.min(1, v - iz0));

    const h00 = this.getVertexElevation(ix0, iz0);
    const h10 = this.getVertexElevation(ix1, iz0);
    const h01 = this.getVertexElevation(ix0, iz1);
    const h11 = this.getVertexElevation(ix1, iz1);

    const hx0 = h00 + (h10 - h00) * fx;
    const hx1 = h01 + (h11 - h01) * fx;
    const groundY = hx0 + (hx1 - hx0) * fz;

    return Math.max(this.waterSurfaceY, groundY);
  }

  /**
   * Liefert einen validierten POI anhand seiner ID (rome, ostiaPort, syracusePort, pirateCove, barbarianCamp).
   * @param {string} id
   */
  getPoi(id) {
    return this.pois[id] || null;
  }

  /**
   * Liefert alle validierten POIs als unveränderliches Array.
   */
  getAllPois() {
    return Object.values(this.pois);
  }

  /**
   * Prüft alle registrierten POIs gegen isPassable(col, row, domain).
   * @returns {{ valid: boolean, errors: string[] }}
   */
  validatePois() {
    /** @type {string[]} */
    const errors = [];
    for (const poi of Object.values(this.pois)) {
      if (!this.isPassable(poi.col, poi.row, poi.domain)) {
        errors.push(
          `POI "${poi.id}" (${poi.name}) auf (${poi.col}, ${poi.row}) ist nicht passierbar für Domain "${poi.domain}" (Terrain: ${poi.terrainKey})`
        );
      }
    }
    return { valid: errors.length === 0, errors };
  }

  _resolveAndValidatePois() {
    /** @type {Record<string, any>} */
    const resolved = {};

    for (const def of Object.values(MAP_POI_DEFINITIONS)) {
      const [rawX, rawZ] = geoToWorld(def.geo[0], def.geo[1]);
      const { col, row } = this.worldToGrid(rawX, rawZ);
      const { x, z } = this.gridToWorld(col, row);
      const cell = this.getCell(col, row);
      const terrainId = cell ? cell.terrainId : TERRAIN_ID.DEEP_SEA;
      const terrainKey = cell ? cell.meta.key : 'OUT_OF_BOUNDS';
      const y = this.getTerrainHeight(x, z);

      const extra =
        def.id === 'pirateCove'
          ? (() => {
              const meta = getCoastDirMeta('W');
              return { coastDir: meta.dir, rotY: meta.rotY, seaYaw: meta.seaYaw };
            })()
          : def.id === 'barbarianCamp'
            ? { spawnZone: 'north' }
            : {};

      resolved[def.id] = Object.freeze({
        id: def.id,
        name: def.name,
        subtitle: def.subtitle,
        domain: def.domain,
        col,
        row,
        x,
        z,
        y,
        terrainId,
        terrainKey,
        ...extra,
      });
    }

    this.pois = Object.freeze(resolved);

    const check = this.validatePois();
    if (!check.valid) {
      throw new Error(`Ungültige POI-Platzierung:\n${check.errors.join('\n')}`);
    }
  }

  /**
   * Platziert Piraten-Station (immer direkt an einer Küste) und Barbaren-Lager
   * (70 % Norditalien / 30 % Süditalien) deterministisch über den Seeded PRNG neu.
   * @param {import('../core/prng.js').SeededPRNG} prng
   */
  _applyDynamicSpawns(prng) {
    const nextPois = { ...this.pois };

    // 1) Piraten-Station: immer direkt an einer einsamen Küste/Insel im Mittelmeer
    const pickedCove = pickDynamicPirateCove(this, prng);
    if (pickedCove && nextPois.pirateCove) {
      const { x, z } = this.gridToWorld(pickedCove.col, pickedCove.row);
      const cell = this.getCell(pickedCove.col, pickedCove.row);
      nextPois.pirateCove = Object.freeze({
        ...nextPois.pirateCove,
        subtitle: 'Dynamisches Küstenversteck im Mittelmeer',
        col: pickedCove.col,
        row: pickedCove.row,
        x,
        z,
        y: this.getTerrainHeight(x, z),
        terrainId: cell ? cell.terrainId : TERRAIN_ID.SHALLOW_SEA,
        terrainKey: cell ? cell.meta.key : 'SHALLOW_SEA',
        coastDir: pickedCove.coastDir,
        rotY: pickedCove.rotY,
        seaYaw: pickedCove.seaYaw,
      });
    }

    this.pois = Object.freeze(nextPois);

    // 2) Barbaren-Lager: 70 % Norditalien/Alpenvorland, 30 % tiefes Süditalien/Bergland
    const pickedCamp = pickDynamicBarbarianCamp(this, prng);
    if (pickedCamp) {
      this.relocateBarbarianCamp(pickedCamp.col, pickedCamp.row, pickedCamp.zone);
    }

    const check = this.validatePois();
    if (!check.valid) {
      throw new Error(`Ungültige dynamische POI-Platzierung:\n${check.errors.join('\n')}`);
    }
  }

  /**
   * Versetzt das Barbaren-Lager (POI & City-Objekt) atomar an eine neue passierbare Land-Kachel.
   * @param {number} col
   * @param {number} row
   * @param {'north' | 'south'} [zone='north']
   * @returns {boolean}
   */
  relocateBarbarianCamp(col, row, zone = 'north') {
    if (!this.isPassable(col, row, 'land')) return false;
    const { x, z } = this.gridToWorld(col, row);
    const cell = this.getCell(col, row);
    const terrainId = cell ? cell.terrainId : TERRAIN_ID.PLAINS;
    const terrainKey = cell ? cell.meta.key : 'PLAINS';
    const y = this.getTerrainHeight(x, z);
    const subtitle =
      zone === 'south'
        ? 'Aufständische Bergstämme im süditalischen Hinterland'
        : 'Norditalien nahe den Alpen-Pässen';

    if (this.pois.barbarianCamp) {
      const nextPois = { ...this.pois };
      nextPois.barbarianCamp = Object.freeze({
        ...nextPois.barbarianCamp,
        subtitle,
        col,
        row,
        x,
        z,
        y,
        terrainId,
        terrainKey,
        spawnZone: zone,
      });
      this.pois = Object.freeze(nextPois);
    }

    const campCity = this.cities.barbarianCamp;
    if (campCity) {
      campCity.col = col;
      campCity.row = row;
      campCity.x = x;
      campCity.z = z;
      campCity.y = y;
      campCity.terrainId = terrainId;
      campCity.terrainKey = terrainKey;
      campCity.spawnZone = zone;
    }

    return true;
  }

  /**
   * Liefert eine validierte Stadt / Siedlung anhand ihrer ID.
   * @param {string} id
   */
  getCity(id) {
    return this.cities[id] || null;
  }

  /**
   * Liefert alle validierten Städte & Feldlager als stabiles Array (Zero-GC im Basis-Tick).
   */
  getAllCities() {
    return this._cityList;
  }

  /**
   * Liefert alle Städte & Feldlager einer bestimmten Fraktion.
   * @param {string} faction
   */
  getCitiesByFaction(faction) {
    return this._cityList.filter((c) => c.faction === faction);
  }

  /**
   * Liefert einen validierten gesonderten Seehafen anhand seiner ID.
   * @param {string} id
   */
  getPort(id) {
    return this.ports[id] || null;
  }

  /**
   * Liefert alle validierten gesonderten Seehäfen als stabiles Array (Zero-GC).
   */
  getAllPorts() {
    return this._portList;
  }

  /**
   * Liefert alle Seehäfen einer bestimmten Fraktion.
   * @param {string} faction
   */
  getPortsByFaction(faction) {
    return this._portList.filter((p) => p.faction === faction);
  }

  /**
   * O(1)-Prüfung (Zero-GC), ob das Tile exakt ein Seehafen-Tile ist.
   * @param {number} col
   * @param {number} row
   * @returns {boolean}
   */
  isPortTile(col, row) {
    if (!this.portMask) return false;
    const c = Math.round(col);
    const r = Math.round(row);
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return false;
    return this.portMask[r * this.cols + c] === 1;
  }

  /**
   * O(1)-Prüfung (Zero-GC), ob das Tile ein Seehafen oder ein direkt angrenzendes Hafen-Ufer-Tile ist.
   * @param {number} col
   * @param {number} row
   * @returns {boolean}
   */
  isNearPort(col, row) {
    if (!this.portMask) return false;
    const c = Math.round(col);
    const r = Math.round(row);
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return false;
    return this.portMask[r * this.cols + c] > 0;
  }

  /**
   * Prüft, ob mindestens eine der 8 Nachbarzellen für die angegebene Domain passierbar ist.
   * @param {number} col
   * @param {number} row
   * @param {'land' | 'sea'} domain
   */
  hasAdjacentPassableDomain(col, row, domain) {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dc === 0 && dr === 0) continue;
        if (this.isPassable(col + dc, row + dr, domain)) return true;
      }
    }
    return false;
  }

  /**
   * Sucht deterministisch das nächstgelegene gültige Tile für eine Stadt (land) oder einen Seehafen (sea + angrenzendes Land).
   * @param {number} targetCol
   * @param {number} targetRow
   * @param {'land' | 'sea'} domain
   * @param {boolean} requireAdjacentOpposite
   * @param {number} [maxRadius=4]
   */
  _findNearestValidTile(targetCol, targetRow, domain, requireAdjacentOpposite, maxRadius = 4) {
    const opposite = domain === 'sea' ? 'land' : 'sea';
    const isValid = (c, r) => {
      if (!this.isPassable(c, r, domain)) return false;
      if (requireAdjacentOpposite && !this.hasAdjacentPassableDomain(c, r, opposite)) return false;
      return true;
    };

    if (isValid(targetCol, targetRow)) {
      return { col: targetCol, row: targetRow };
    }

    let bestCol = targetCol;
    let bestRow = targetRow;
    let bestDistSq = Infinity;

    for (let r = targetRow - maxRadius; r <= targetRow + maxRadius; r++) {
      for (let c = targetCol - maxRadius; c <= targetCol + maxRadius; c++) {
        if (!isValid(c, r)) continue;
        const dSq = (c - targetCol) * (c - targetCol) + (r - targetRow) * (r - targetRow);
        if (
          dSq < bestDistSq ||
          (dSq === bestDistSq && (r < bestRow || (r === bestRow && c < bestCol)))
        ) {
          bestDistSq = dSq;
          bestCol = c;
          bestRow = r;
        }
      }
    }

    return { col: bestCol, row: bestRow };
  }

  /**
   * Validiert strikt alle Städte (domain: 'land'), alle Seehäfen (domain: 'sea' + Küsten-Nachbarschaft)
   * und alle wechselseitigen Verknüpfungen (city.portId <-> port.cityId).
   * @returns {{ valid: boolean, errors: string[] }}
   */
  validateCitiesAndPorts() {
    /** @type {string[]} */
    const errors = [];

    for (const city of Object.values(this.cities)) {
      if (!this.isPassable(city.col, city.row, 'land')) {
        errors.push(
          `Stadt "${city.id}" (${city.name}) auf (${city.col}, ${city.row}) liegt nicht auf passierbarem Land (Terrain: ${city.terrainKey})`
        );
      }
      if (city.portId !== null) {
        const linkedPort = this.ports[city.portId];
        if (!linkedPort) {
          errors.push(`Stadt "${city.id}" verweist auf unbekannten Hafen "${city.portId}"`);
        } else if (linkedPort.cityId !== city.id) {
          errors.push(`Verknüpfung inkonsistent: Stadt "${city.id}" -> Hafen "${city.portId}" zeigt auf "${linkedPort.cityId}"`);
        }
      }
    }

    for (const port of Object.values(this.ports)) {
      if (!this.isPassable(port.col, port.row, 'sea')) {
        errors.push(
          `Seehafen "${port.id}" (${port.name}) auf (${port.col}, ${port.row}) liegt nicht auf passierbarem Wasser (Terrain: ${port.terrainKey})`
        );
      }
      if (!this.hasAdjacentPassableDomain(port.col, port.row, 'land')) {
        errors.push(
          `Seehafen "${port.id}" (${port.name}) auf (${port.col}, ${port.row}) grenzt an kein gültiges Land-Tile`
        );
      }
      const linkedCity = this.cities[port.cityId];
      if (!linkedCity) {
        errors.push(`Seehafen "${port.id}" verweist auf unbekannte Stadt "${port.cityId}"`);
      } else {
        if (linkedCity.portId !== port.id) {
          errors.push(`Verknüpfung inkonsistent: Hafen "${port.id}" -> Stadt "${port.cityId}" hat portId "${linkedCity.portId}"`);
        }
        const maxDist = port.waterType === 'river' ? 6.5 : 4.5;
        const dist = Math.hypot(linkedCity.col - port.col, linkedCity.row - port.row);
        if (dist > maxDist) {
          errors.push(
            `Seehafen "${port.id}" liegt zu weit von Stadt "${linkedCity.id}" entfernt (Distanz ${dist.toFixed(2)} > ${maxDist})`
          );
        }
      }
    }

    return { valid: errors.length === 0, errors };
  }

  _resolveAndValidateCitiesAndPorts() {
    /** @type {Record<string, any>} */
    const resolvedCities = {};
    /** @type {Record<string, any>} */
    const resolvedPorts = {};

    // 1) Städte auflösen (auf bestehende POIs oder nächstes gültiges Land-Tile)
    for (const def of Object.values(CITY_DEFINITIONS)) {
      let col;
      let row;
      if (def.poiId && this.pois[def.poiId]) {
        col = this.pois[def.poiId].col;
        row = this.pois[def.poiId].row;
      } else {
        const [rawX, rawZ] = geoToWorld(def.geo[0], def.geo[1]);
        const gridPos = this.worldToGrid(rawX, rawZ);
        const requireCoast = def.portId !== null;
        const snapped = this._findNearestValidTile(gridPos.col, gridPos.row, 'land', requireCoast, 4);
        col = snapped.col;
        row = snapped.row;
      }

      const { x, z } = this.gridToWorld(col, row);
      const cell = this.getCell(col, row);
      const terrainId = cell ? cell.terrainId : TERRAIN_ID.DEEP_SEA;
      const terrainKey = cell ? cell.meta.key : 'OUT_OF_BOUNDS';
      const y = this.getTerrainHeight(x, z);

      const maxGarrisonHp = typeof def.maxGarrisonHp === 'number' ? def.maxGarrisonHp : 100;
      const initialLoyalty = typeof def.loyalty === 'number' ? def.loyalty : 100;

      resolvedCities[def.id] = {
        id: def.id,
        name: def.name,
        faction: def.faction,
        initialFaction: def.faction,
        type: def.type,
        portId: def.portId,
        ...(def.territoryRadius ? { territoryRadius: def.territoryRadius } : null),
        col,
        row,
        x,
        z,
        y,
        terrainId,
        terrainKey,
        garrisonHp: maxGarrisonHp,
        maxGarrisonHp,
        defenseAttack: typeof def.defenseAttack === 'number' ? def.defenseAttack : 8,
        taxIncomePerDay: typeof def.taxIncomePerDay === 'number' ? def.taxIncomePerDay : 0,
        upkeepGrainPerDay: typeof def.upkeepGrainPerDay === 'number' ? def.upkeepGrainPerDay : 0,
        upkeepGoldPerDay: typeof def.upkeepGoldPerDay === 'number' ? def.upkeepGoldPerDay : 0,
        loyalty: initialLoyalty,
        initialLoyalty,
        razeLoot: typeof def.razeLoot === 'number' ? def.razeLoot : 80,
        occupyLoot: typeof def.occupyLoot === 'number' ? def.occupyLoot : 25,
        razeMilitaristsDelta: typeof def.razeMilitaristsDelta === 'number' ? def.razeMilitaristsDelta : 8,
        occupyMilitaristsDelta: typeof def.occupyMilitaristsDelta === 'number' ? def.occupyMilitaristsDelta : 3,
        razed: false,
        occupied: false,
        italianCore: false,
        respawnReadyAtTick: -1,
        nextCombatAtTick: 0,
        revoltRiskDays: 0,
        raidProtectedUntilTick: -1,
        rebuildReadyAtTick: -1,
        buildings: {
          villa_rustica: 0,
          horreum: 0,
          macellum: 0,
          castra: 0,
          akademie: 0,
        },
      };
    }

    // 2) Gesonderte Seehäfen auflösen (immer auf gültigem, direkt an Land angrenzendem Wasser-Tile)
    for (const def of Object.values(PORT_DEFINITIONS)) {
      let col;
      let row;
      if (def.poiId && this.pois[def.poiId]) {
        const poi = this.pois[def.poiId];
        const snapped = this._findNearestValidTile(poi.col, poi.row, 'sea', true, 3);
        col = snapped.col;
        row = snapped.row;
      } else {
        const [rawX, rawZ] = geoToWorld(def.geo[0], def.geo[1]);
        const gridPos = this.worldToGrid(rawX, rawZ);
        const snapped = this._findNearestValidTile(gridPos.col, gridPos.row, 'sea', true, 4);
        col = snapped.col;
        row = snapped.row;
      }

      const { x, z } = this.gridToWorld(col, row);
      const cell = this.getCell(col, row);
      const terrainId = cell ? cell.terrainId : TERRAIN_ID.DEEP_SEA;
      const terrainKey = cell ? cell.meta.key : 'OUT_OF_BOUNDS';
      const y = this.getTerrainHeight(x, z);

      resolvedPorts[def.id] = {
        id: def.id,
        name: def.name,
        cityId: def.cityId,
        poiId: def.poiId,
        faction: def.faction,
        initialFaction: def.faction,
        waterType: def.waterType,
        harborStyle: def.harborStyle,
        col,
        row,
        x,
        z,
        y,
        terrainId,
        terrainKey,
      };
    }

    this.cities = Object.freeze(resolvedCities);
    this._cityList = Object.values(resolvedCities);
    this.ports = Object.freeze(resolvedPorts);
    this._portList = Object.values(resolvedPorts);

    // O(1)-Hafenmaske für A* und Basis-Tick-Einschiffung (1 = Seehafen, 2 = direkt angrenzendes Ufer)
    const portMask = new Uint8Array(this.cols * this.rows);
    const portList = Object.values(resolvedPorts);
    for (let i = 0; i < portList.length; i++) {
      const p = portList[i];
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const nc = p.col + dc;
          const nr = p.row + dr;
          if (nc < 0 || nr < 0 || nc >= this.cols || nr >= this.rows) continue;
          const idx = nr * this.cols + nc;
          if (dc === 0 && dr === 0) {
            portMask[idx] = 1;
          } else if (portMask[idx] === 0) {
            portMask[idx] = 2;
          }
        }
      }
    }
    this.portMask = portMask;

    const check = this.validateCitiesAndPorts();
    if (!check.valid) {
      throw new Error(`Ungültige Stadt-/Seehafen-Platzierung:\n${check.errors.join('\n')}`);
    }
  }

  /**
   * @param {number} gx
   * @param {number} gz
   */
  inBounds(gx, gz) {
    return gx >= 0 && gx < this.cols && gz >= 0 && gz < this.rows;
  }

  /**
   * @param {number} gx
   * @param {number} gz
   */
  index(gx, gz) {
    return gz * this.cols + gx;
  }

  /**
   * Liefert vollständige 2D-Logikdaten für eine Zelle.
   * @param {number} gx
   * @param {number} gz
   */
  getCell(gx, gz) {
    if (!this.inBounds(gx, gz)) return null;
    const idx = this.index(gx, gz);
    const terrainId = this.terrain[idx];
    const meta = TERRAIN_META[terrainId];
    const { wx, wz } = this.gridToWorld(gx, gz);

    return {
      gx,
      gz,
      wx,
      wz,
      terrainId,
      meta,
      elevation: this.elevation[idx],
      moisture: this.moisture[idx],
      coastDistance: this.coastDistance[idx],
      region: this.getRegionNameAtWorld(wx, wz, terrainId),
    };
  }

  /**
   * Liefert die 2D-Zelle an beliebigen Weltkoordinaten (wx, wz).
   * @param {number} wx
   * @param {number} wz
   */
  getCellAtWorld(wx, wz) {
    const { gx, gz } = this.worldToGrid(wx, wz);
    return this.getCell(gx, gz);
  }

  /**
   * Prüft anhand der 2D-Logik, ob Landeinheiten diese Zelle betreten dürfen.
   * @param {number} gx
   * @param {number} gz
   */
  isCellLandPassable(gx, gz) {
    if (!this.inBounds(gx, gz)) return false;
    return TERRAIN_META[this.terrain[this.index(gx, gz)]].landPassable;
  }

  /**
   * Prüft anhand der 2D-Logik, ob Landeinheiten diese Weltposition betreten dürfen.
   * @param {number} wx
   * @param {number} wz
   */
  isLandPassable(wx, wz) {
    const { gx, gz } = this.worldToGrid(wx, wz);
    return this.isCellLandPassable(gx, gz);
  }

  /**
   * Prüft, ob Schiffe diese Weltposition befahren können.
   * @param {number} wx
   * @param {number} wz
   */
  isNavalPassable(wx, wz) {
    const { gx, gz } = this.worldToGrid(wx, wz);
    if (!this.inBounds(gx, gz)) return false;
    return TERRAIN_META[this.terrain[this.index(gx, gz)]].navalPassable;
  }

  /**
   * Prüft, ob diese Weltposition durch ein unpassierbares Gebirge blockiert ist.
   * @param {number} wx
   * @param {number} wz
   */
  isBlockedByMountain(wx, wz) {
    const { gx, gz } = this.worldToGrid(wx, wz);
    if (!this.inBounds(gx, gz)) return false;
    return TERRAIN_META[this.terrain[this.index(gx, gz)]].isMountainBlockade;
  }

  /**
   * Liefert die 2D-Bewegungskosten für Landeinheiten (Infinity wenn unpassierbar).
   * @param {number} gx
   * @param {number} gz
   */
  getMovementCost(gx, gz) {
    if (!this.inBounds(gx, gz)) return Infinity;
    return TERRAIN_META[this.terrain[this.index(gx, gz)]].movementCost;
  }

  /**
   * Bestimmt den passenden geografischen Regions- oder Passnamen.
   * @param {number} wx
   * @param {number} wz
   * @param {number} terrainId
   */
  getRegionNameAtWorld(wx, wz, terrainId) {
    if (terrainId === TERRAIN_ID.MOUNTAIN_PASS) {
      const { col, row } = this.worldToGrid(wx, wz);
      const pass = MOUNTAIN_PASSES[this.passRoadId[this.index(col, row)] - 1];
      if (pass) return { name: pass.name, subtitle: 'Strategischer Engpass' };
    }

    let best = null;
    let bestScore = Infinity;
    for (const region of NAMED_REGIONS) {
      const dist = Math.hypot(wx - region.pos[0], wz - region.pos[1]);
      const normalized = dist / region.radius;
      if (normalized < 1.35 && normalized < bestScore) {
        bestScore = normalized;
        best = region;
      }
    }

    if (best) {
      return { name: best.name, subtitle: best.subtitle };
    }

    if (terrainId === TERRAIN_ID.DEEP_SEA || terrainId === TERRAIN_ID.COASTAL_SEA) {
      return { name: 'Mittelmeer', subtitle: 'Offene See' };
    }

    return { name: 'Italienische Halbinsel', subtitle: 'Provinzgebiet' };
  }

  /**
   * Liefert alle strukturierten 2D-Flussdefinitionen inkl. Tile-Koordinaten.
   */
  getRivers() {
    return this.rivers;
  }

  /**
   * Liefert einen Fluss anhand seiner ID (z. B. 'tiber', 'po-main', 'po-delta-venice').
   * @param {string} id
   */
  getRiverById(id) {
    for (let i = 0; i < this.rivers.length; i++) {
      if (this.rivers[i].id === id) return this.rivers[i];
    }
    return null;
  }

  /**
   * Prüft in O(1), ob auf diesem 2D-Tile ein Flusssegment liegt (rein informativ / Rendering).
   * @param {number} col
   * @param {number} row
   */
  hasRiverAtTile(col, row) {
    return this._riverTileKeys.has(`${col},${row}`);
  }

  /**
   * Berechnet für jeden Fluss deterministische Mäander-Splines, streng monotones Gefälle
   * (riverY[i] = Math.min(riverY[i-1], targetY[i])), sanfte Flussbett-Einbettung ins
   * 2D-Höhenfeld sowie die strukturierten 2D-Tile-Koordinaten — OHNE terrain/isPassable/A* zu ändern.
   */
  _resolveRivers() {
    this._riverTileKeys.clear();

    const romeDef = MAP_POI_DEFINITIONS.rome;
    const [romeX, romeZ] = geoToWorld(romeDef.geo[0], romeDef.geo[1]);

    // Hauptströme zuerst, dann primäre Delta-Arme, dann sekundäre Delta-Arme & Zuflüsse
    const orderWeight = (d) => {
      if (d.id === 'po-main' || d.id === 'tiber') return 0;
      if (d.id === 'po-delta-north' || d.id === 'po-delta-south') return 1;
      if (d.kind === 'delta') return 2;
      return 3;
    };
    const orderedDefs = [...RIVER_DEFINITIONS].sort((a, b) => orderWeight(a) - orderWeight(b));

    /** @type {Array<{ id: string, samples: Array<{ x: number, y: number, z: number, progress: number, halfW: number }> }>} */
    const builtSplines = [];
    /** @type {Map<string, any>} */
    const resolvedById = new Map();

    const SEA_EXT_DEPTH = 2.4;
    const WATER_OFFSET = 0.06;
    const SEA_TIP_OFFSET = 0.008;

    const findParentJunction = (x, z, maxDist = 2.2) => {
      let best = null;
      let bestDist = maxDist;
      for (let r = 0; r < builtSplines.length; r++) {
        const samples = builtSplines[r].samples;
        for (let i = 0; i < samples.length; i++) {
          const s = samples[i];
          const d = Math.hypot(x - s.x, z - s.z);
          if (d < bestDist) {
            bestDist = d;
            best = { x: s.x, y: s.y, z: s.z, halfW: s.halfW, parentId: builtSplines[r].id };
          }
        }
      }
      return best;
    };

    const applyMeanders = (def, rawPts, hasStartJunction, hasEndJunction) => {
      if (rawPts.length < 2) return rawPts;
      const prng = new SeededPRNG(hashRiverId(def.id));
      /** @type {Array<{ x: number, z: number, pinned: boolean }>} */
      const enriched = [];

      for (let i = 0; i < rawPts.length; i++) {
        const p = rawPts[i];
        const isEnd = i === 0 || i === rawPts.length - 1;
        const nearRoma = Math.hypot(p.x - romeX, p.z - romeZ) < 2.2;
        const cell = this.getCellAtWorld(p.x, p.z);
        const nearSea = !cell || cell.coastDistance < 1.3;
        const pinned =
          isEnd ||
          nearRoma ||
          nearSea ||
          (hasStartJunction && i === 1) ||
          (hasEndJunction && i === rawPts.length - 2);
        enriched.push({ x: p.x, z: p.z, pinned });

        if (i < rawPts.length - 1) {
          const next = rawPts[i + 1];
          const segLen = Math.hypot(next.x - p.x, next.z - p.z);
          if (segLen >= 2.8) {
            const midX = (p.x + next.x) * 0.5;
            const midZ = (p.z + next.z) * 0.5;
            const midCell = this.getCellAtWorld(midX, midZ);
            const midNearRoma = Math.hypot(midX - romeX, midZ - romeZ) < 2.1;
            if (midCell && midCell.coastDistance > 1.5 && !midNearRoma) {
              enriched.push({ x: midX, z: midZ, pinned: false });
            }
          }
        }
      }

      const ampMin = def.kind === 'delta' ? 0.26 : 0.35;
      const ampSpan = def.kind === 'delta' ? 0.2 : 0.28;
      let sideSign = prng.nextFloat() < 0.5 ? 1 : -1;
      /** @type {Array<{ x: number, z: number }>} */
      const out = [];

      for (let i = 0; i < enriched.length; i++) {
        const cur = enriched[i];
        if (cur.pinned || i === 0 || i === enriched.length - 1) {
          out.push({ x: cur.x, z: cur.z });
          continue;
        }
        const prev = enriched[i - 1];
        const next = enriched[i + 1];
        let tx = next.x - prev.x;
        let tz = next.z - prev.z;
        const len = Math.hypot(tx, tz) || 1;
        tx /= len;
        tz /= len;
        const nx = -tz;
        const nz = tx;

        const signedOffset = sideSign * (ampMin + prng.nextFloat() * ampSpan);
        sideSign = -sideSign;

        let chosenX = cur.x;
        let chosenZ = cur.z;
        const scales = [1.0, 0.65, 0.35];
        for (let s = 0; s < scales.length; s++) {
          const cx = cur.x + nx * signedOffset * scales[s];
          const cz = cur.z + nz * signedOffset * scales[s];
          const { col, row } = this.worldToGrid(cx, cz);
          if (!this.isPassable(col, row, 'land')) continue;
          const candCell = this.getCell(col, row);
          if (!candCell || candCell.coastDistance < 1.1) continue;
          if (Math.hypot(cx - romeX, cz - romeZ) < 1.65) continue;
          chosenX = cx;
          chosenZ = cz;
          break;
        }
        out.push({ x: chosenX, z: chosenZ });
      }
      return out;
    };

    const extendMouthIntoSea = (pts) => {
      if (pts.length < 2) return pts;
      const out = pts.map((p) => ({ x: p.x, z: p.z }));
      const prev = out[out.length - 2];
      let tip = out[out.length - 1];
      let dx = tip.x - prev.x;
      let dz = tip.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;

      for (let s = 0; s < 14; s++) {
        const cell = this.getCellAtWorld(tip.x, tip.z);
        if (!cell) break;
        if (
          (cell.terrainId === TERRAIN_ID.COASTAL_SEA || cell.terrainId === TERRAIN_ID.DEEP_SEA) &&
          cell.coastDistance <= -SEA_EXT_DEPTH
        ) {
          break;
        }
        const nx = tip.x + dx * 0.55;
        const nz = tip.z + dz * 0.55;
        if (this.edgeDistance(nx, nz) < 0.5) break;
        tip = { x: nx, z: nz };
        out.push(tip);
      }
      return out;
    };

    const sampleSpline = (pts) => {
      /** @type {Array<{ x: number, z: number, progress: number }>} */
      const raw = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[Math.max(0, i - 1)];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p3 = pts[Math.min(pts.length - 1, i + 2)];
        const segLen = Math.hypot(p2.x - p1.x, p2.z - p1.z);
        const subSteps = Math.max(7, Math.ceil(segLen / 0.34));
        for (let s = 0; s < subSteps; s++) {
          const pt = catmullRom2D(p0, p1, p2, p3, s / subSteps);
          raw.push({ x: pt.x, z: pt.z, progress: 0 });
        }
      }
      const last = pts[pts.length - 1];
      raw.push({ x: last.x, z: last.z, progress: 1 });

      let totalLen = 0;
      const cum = new Float32Array(raw.length);
      for (let i = 1; i < raw.length; i++) {
        totalLen += Math.hypot(raw[i].x - raw[i - 1].x, raw[i].z - raw[i - 1].z);
        cum[i] = totalLen;
      }
      if (totalLen > 1e-6) {
        for (let i = 0; i < raw.length; i++) {
          raw[i].progress = cum[i] / totalLen;
        }
      }
      return raw;
    };

    for (let r = 0; r < orderedDefs.length; r++) {
      const def = orderedDefs[r];
      const worldPoints = def.points.map(([x, z]) => Object.freeze({ x, z }));
      let controlPts = def.points.map(([x, z]) => ({ x, z }));

      const startJunction =
        def.kind === 'delta' ? findParentJunction(controlPts[0].x, controlPts[0].z, 2.2) : null;
      const endJunction =
        def.kind === 'tributary'
          ? findParentJunction(controlPts[controlPts.length - 1].x, controlPts[controlPts.length - 1].z, 2.2)
          : null;

      if (startJunction) {
        controlPts[0] = { x: startJunction.x, z: startJunction.z };
      }
      if (endJunction) {
        controlPts[controlPts.length - 1] = { x: endJunction.x, z: endJunction.z };
      }

      controlPts = applyMeanders(def, controlPts, Boolean(startJunction), Boolean(endJunction));
      if (!endJunction) {
        controlPts = extendMouthIntoSea(controlPts);
      }

      const rawSamples = sampleSpline(controlPts);
      const n = rawSamples.length;
      const targetY = new Float32Array(n);
      const riverY = new Float32Array(n);

      // 1) Zielhöhe pro Spline-Punkt aus lokalem Terrain + Meereshöhe berechnen
      const minFloorY = endJunction ? endJunction.y : this.waterSurfaceY + SEA_TIP_OFFSET;
      for (let i = 0; i < n; i++) {
        const pt = rawSamples[i];
        const gh = this.getTerrainHeight(pt.x, pt.z);
        const cell = this.getCellAtWorld(pt.x, pt.z);
        let yVal;
        if (
          !endJunction &&
          cell &&
          (cell.terrainId === TERRAIN_ID.COASTAL_SEA || cell.terrainId === TERRAIN_ID.DEEP_SEA) &&
          gh <= this.waterSurfaceY + 0.015 &&
          cell.coastDistance < -0.75
        ) {
          const seaT = Math.max(0, Math.min(1, (-cell.coastDistance - 0.75) / (SEA_EXT_DEPTH - 0.75)));
          yVal = this.waterSurfaceY + WATER_OFFSET + (SEA_TIP_OFFSET - WATER_OFFSET) * seaT;
        } else {
          yVal = Math.max(gh, this.waterSurfaceY) + WATER_OFFSET;
        }
        targetY[i] = Math.max(yVal, minFloorY);
      }

      if (startJunction) {
        targetY[0] = startJunction.y;
      }
      if (endJunction) {
        targetY[n - 1] = endJunction.y;
      }

      // 2) STRENG MONOTONES GEFÄLLE erzwingen: riverY[i] = Math.min(riverY[i - 1], targetY[i])
      riverY[0] = targetY[0];
      for (let i = 1; i < n; i++) {
        riverY[i] = Math.min(riverY[i - 1], targetY[i]);
      }

      // 3) Lokale Terrain-Zellen direkt unter dem Flussbett sanft auf riverY - 0.03 einbetten,
      //    damit der Fluss niemals im Boden versinkt UND niemals bergauf fließt!
      const splinePoints = [];
      for (let i = 0; i < n; i++) {
        const pt = rawSamples[i];
        const p = pt.progress;
        const sourceTaper = startJunction ? 1.0 : smoothstep(Math.min(1, p / 0.14));
        let estuaryFlare = 1.0;
        if (!endJunction && p > 0.72) {
          const flareStrength = def.kind === 'delta' ? 0.5 : def.kind === 'main' ? 0.42 : 0.26;
          estuaryFlare = 1 + Math.pow((p - 0.72) / 0.28, 1.35) * flareStrength;
        }
        // Hauptstrom (Po) wird nach jedem nördlichen Alpen-Zufluss (Ticino, Adda, Mincio, Etsch) sanft breiter
        let confluenceBoost = 0;
        if (def.id === 'po-main') {
          confluenceBoost =
            0.055 * smoothstep(Math.max(0, Math.min(1, (p - 0.24) / 0.08))) +
            0.065 * smoothstep(Math.max(0, Math.min(1, (p - 0.4) / 0.08))) +
            0.075 * smoothstep(Math.max(0, Math.min(1, (p - 0.58) / 0.08))) +
            0.085 * smoothstep(Math.max(0, Math.min(1, (p - 0.74) / 0.08)));
        }
        const halfW =
          ((def.widthStart + (def.widthEnd - def.widthStart) * Math.pow(p, 0.85)) * 0.5 +
            confluenceBoost * 0.5) *
          estuaryFlare *
          sourceTaper;

        const ry = riverY[i];
        splinePoints.push(
          Object.freeze({
            x: pt.x,
            y: ry,
            z: pt.z,
            progress: p,
            halfW,
          })
        );

        // Nur auf passierbarem Land lokal leicht eintiefen (niemals auf Gebirgs-Blockaden oder im Meer)
        const { col, row } = this.worldToGrid(pt.x, pt.z);
        const bedRadius = Math.max(1, Math.ceil(halfW + 0.9));
        for (let dr = -bedRadius; dr <= bedRadius; dr++) {
          for (let dc = -bedRadius; dc <= bedRadius; dc++) {
            const c = col + dc;
            const rIdx = row + dr;
            if (!this.inBounds(c, rIdx)) continue;
            const cellIdx = this.index(c, rIdx);
            const tid = this.terrain[cellIdx];
            if (
              tid === TERRAIN_ID.MOUNTAIN ||
              tid === TERRAIN_ID.COASTAL_SEA ||
              tid === TERRAIN_ID.DEEP_SEA
            ) {
              continue;
            }
            const { wx, wz } = this.gridToWorld(c, rIdx);
            const distToRiver = Math.hypot(wx - pt.x, wz - pt.z);
            const innerR = halfW + 0.42;
            const outerR = halfW + 1.35;
            if (distToRiver <= innerR) {
              const bedTarget = Math.max(this.waterSurfaceY + 0.005, ry - 0.035);
              if (this.elevation[cellIdx] > bedTarget) {
                this.elevation[cellIdx] = bedTarget;
              }
            } else if (distToRiver < outerR) {
              const blend = smoothstep((distToRiver - innerR) / (outerR - innerR));
              const softCeiling = Math.max(this.waterSurfaceY + 0.01, ry - 0.02) + blend * 0.48;
              if (this.elevation[cellIdx] > softCeiling) {
                this.elevation[cellIdx] = softCeiling;
              }
            }
          }
        }
      }

      builtSplines.push({ id: def.id, samples: splinePoints });

      // 4) Strukturierte 2D-Tile-Koordinaten aus den Original-Wegpunkten erfassen (API bleibt stabil)
      /** @type {Array<Readonly<{ col: number, row: number }>>} */
      const tiles = [];
      const seen = new Set();
      for (let i = 0; i < worldPoints.length - 1; i++) {
        const a = worldPoints[i];
        const b = worldPoints[i + 1];
        const dist = Math.hypot(b.x - a.x, b.z - a.z);
        const steps = Math.max(1, Math.ceil(dist * 3));
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const x = a.x + (b.x - a.x) * t;
          const z = a.z + (b.z - a.z) * t;
          const { col, row } = this.worldToGrid(x, z);
          if (!this.inBounds(col, row)) continue;
          const key = `${col},${row}`;
          if (!seen.has(key)) {
            seen.add(key);
            tiles.push(Object.freeze({ col, row }));
            this._riverTileKeys.add(key);
          }
        }
      }
      // Auch gemäanderte Spline-Tiles in _riverTileKeys markieren (hält Bäume sauber außerhalb der Bögen)
      for (let i = 0; i < splinePoints.length; i++) {
        const { col, row } = this.worldToGrid(splinePoints[i].x, splinePoints[i].z);
        if (this.inBounds(col, row)) {
          this._riverTileKeys.add(`${col},${row}`);
        }
      }

      resolvedById.set(
        def.id,
        Object.freeze({
          id: def.id,
          name: def.name,
          region: def.region,
          kind: def.kind,
          widthStart: def.widthStart,
          widthEnd: def.widthEnd,
          worldPoints: Object.freeze(worldPoints),
          tiles: Object.freeze(tiles),
          splinePoints: Object.freeze(splinePoints),
          startJunction: startJunction ? Object.freeze({ ...startJunction }) : null,
          endJunction: endJunction ? Object.freeze({ ...endJunction }) : null,
        })
      );
    }

    // Ursprüngliche Reihenfolge aus RIVER_DEFINITIONS beibehalten
    this.rivers = Object.freeze(RIVER_DEFINITIONS.map((d) => resolvedById.get(d.id)));
  }

  /**
   * Öffnet die drei Alpenpässe entlang der gezeichneten Wege (passRoutes.js) als schmalen,
   * durchgehenden Pfad. `reliefTerrain` behält den Stand davor für die Darstellung.
   * `isItalyPeninsula` bleibt unverändert (Startsicht und italisches Kernland).
   */
  _openPassRoads() {
    /** @type {Uint8Array} Gelände für die 3D-Darstellung des Gebirges */
    this.reliefTerrain = this.terrain.slice();
    /** @type {Uint8Array} 0 = kein Passweg, sonst Nummer des Passes (1–3) */
    this.passRoadId = new Uint8Array(this.terrain.length);
    /** @type {Uint8Array} Wie passRoadId, dazu die flachen Zufahrtsfelder (nur Darstellung) */
    this._roadCell = new Uint8Array(this.terrain.length);

    /** Je Pass: an welcher Stelle des Wegs (Punktnummer) jedes Wegfeld liegt (nur Darstellung) */
    this._passMarks = PASS_ROADS.map((road) => {
      const marks = new Map();
      let from = 0;
      for (const [col, row] of roadTiles(road)) {
        let best = Infinity;
        let found = from;
        for (let i = from; i < Math.min(road.length, from + 40); i++) {
          const d = (road[i][0] - col) ** 2 + (road[i][1] - row) ** 2;
          if (d < best) {
            best = d;
            found = i;
          }
        }
        from = found;
        marks.set(this.index(col, row), found);
      }
      return { road, marks };
    });

    PASS_ROADS.forEach((road, n) => {
      // Auch die Passmitte gehört dazu (beim Isonzo liegt sie direkt neben dem Weg)
      const mid = this.worldToGrid(...MOUNTAIN_PASSES[n].center);
      for (const [col, row] of [...roadTiles(road), [mid.col, mid.row]]) {
        const i = this.index(col, row);
        this._roadCell[i] = n + 1;
        const t = this.reliefTerrain[i];
        if (t !== TERRAIN_ID.MOUNTAIN && t !== TERRAIN_ID.MOUNTAIN_PASS) continue;
        this.terrain[i] = TERRAIN_ID.MOUNTAIN_PASS;
        this.passRoadId[i] = n + 1;
      }
      // Passmitte neben dem Weg: auf den nächsten Wegpunkt
      const i = this.index(mid.col, mid.row);
      const { marks } = this._passMarks[n];
      if (!marks.has(i)) {
        const near = road.map(([x, y]) => (x - mid.col) ** 2 + (y - mid.row) ** 2);
        marks.set(i, near.indexOf(Math.min(...near)));
      }
    });

    // Alte Passfelder abseits der Wege sind wieder Gebirge
    let passCells = 0;
    let blocked = 0;
    for (let i = 0; i < this.terrain.length; i++) {
      if (this.terrain[i] === TERRAIN_ID.MOUNTAIN_PASS && this.passRoadId[i] === 0) {
        this.terrain[i] = TERRAIN_ID.MOUNTAIN;
      }
      if (this.terrain[i] === TERRAIN_ID.MOUNTAIN_PASS) passCells += 1;
      else if (this.terrain[i] === TERRAIN_ID.MOUNTAIN) blocked += 1;
    }
    this.stats.landPassableCells += passCells - this.stats.mountainPassCells;
    this.stats.mountainPassCells = passCells;
    this.stats.mountainBlockadeCells = blocked + this.stats.steepDuneCells;
  }

  /**
   * Nur für die Darstellung: rückt eine Position an einem Pass genau auf den gezeichneten Weg.
   * Zum offenen Land hin geht der Versatz weich auf null.
   * @param {number} col
   * @param {number} row
   * @param {{ col: number, row: number }} out
   */
  toPassRoad(col, row, out) {
    out.col = col;
    out.row = row;
    const c0 = Math.floor(col);
    const r0 = Math.floor(row);
    let on = 0;
    let sum = 0;
    let id = 0;
    for (let k = 0; k < 4; k++) {
      const c = c0 + (k & 1);
      const r = r0 + (k >> 1);
      const w = (1 - Math.abs(col - c)) * (1 - Math.abs(row - r));
      if (w <= 0 || !this.isPassable(c, r, 'land')) continue;
      sum += w;
      const road = this._roadCell[this.index(c, r)];
      if (road) {
        on += w;
        id = road;
      }
    }
    if (!id) return out;

    // Nicht auf den nächsten Punkt (springt in Kurven), sondern der Reihe nach am Weg entlang
    const { road, marks } = this._passMarks[id - 1];
    let at = 0;
    let weight = 0;
    for (let k = 0; k < 4; k++) {
      const c = c0 + (k & 1);
      const r = r0 + (k >> 1);
      const w = (1 - Math.abs(col - c)) * (1 - Math.abs(row - r));
      const mark = w > 0 ? marks.get(this.index(c, r)) : undefined;
      if (mark === undefined) continue;
      at += w * mark;
      weight += w;
    }
    if (!weight) return out;
    const i = Math.min(road.length - 2, Math.floor(at / weight));
    const t = at / weight - i;
    const x = road[i][0] + (road[i + 1][0] - road[i][0]) * t;
    const y = road[i][1] + (road[i + 1][1] - road[i][1]) * t;
    out.col += (x - col) * (on / sum);
    out.row += (y - row) * (on / sum);
    return out;
  }

  /**
   * Kompakte Logik-Zusammenfassung für HUD & Tests.
   */
  getLogicSummary() {
    return Object.freeze({
      cols: this.cols,
      rows: this.rows,
      worldWidth: this.worldWidth,
      worldHeight: this.worldHeight,
      waterSurfaceY: this.waterSurfaceY,
      ...this.stats,
      poiCount: Object.keys(this.pois).length,
      cityCount: Object.keys(this.cities).length,
      portCount: Object.keys(this.ports).length,
      riverCount: this.rivers.length,
      passNames: MOUNTAIN_PASSES.map((p) => p.name),
    });
  }

  /**
   * Ein Feld der erweiterten Karte aus echten Küsten- und Höhendaten. Alles Land ist begehbar;
   * Gebirge zählt als Hügelland (langsamer), damit keine Region eingeschlossen ist.
   * @param {number} idx
   * @param {number} wx
   * @param {number} wz
   * @param {number} coast Küstenabstand, positiv an Land
   * @param {number} meters mittlere Höhe in Metern
   * @returns {'sea' | 'land'}
   */
  _generateFrontierCell(idx, wx, wz, coast, meters) {
    const moisture = fbm2D(wx * 0.075 + 41.2, wz * 0.075 + 9.8, 3);
    this.coastDistance[idx] = coast;
    this.moisture[idx] = moisture;
    if (coast < 0) {
      this.terrain[idx] = coast > -4.6 ? TERRAIN_ID.COASTAL_SEA : TERRAIN_ID.DEEP_SEA;
      this.elevation[idx] = -Math.min(2.6, 0.28 - coast * 0.24);
      return 'sea';
    }
    this.isFrontier[idx] = 1;
    const ramp = Math.min(1, coast / 2.4);
    const noise = fbm2D(wx * 0.12 + 53.7, wz * 0.12 + 19.3, 3);

    if (isDesertAt(wx, wz)) {
      this.isNorthAfrica[idx] = 1;
      const ripple = Math.sin(wx * 0.42 + wz * 0.26 + noise * 3.4) * 0.5 + 0.5;
      const river = nearestPolylineInfo(wx, wz, NILE_COURSE).dist;
      const inDelta = pointInPolygon(wx, wz, NILE_DELTA);
      if (inDelta || river < 1.7) {
        this.terrain[idx] = TERRAIN_ID.OASIS;
        this.elevation[idx] = 0.42 + ramp * 0.2;
      } else if (noise > 0.52 && coast > 2.4) {
        this.terrain[idx] = TERRAIN_ID.DUNES;
        this.elevation[idx] = Math.min(1.9, 0.8 + (noise - 0.52) * 2.2 + ripple * 0.32);
      } else {
        this.terrain[idx] = TERRAIN_ID.DESERT_PLAINS;
        this.elevation[idx] = Math.min(1.5, 0.44 + ramp * 0.36 + noise * 0.3 + meters * 0.0004);
      }
      return 'land';
    }

    const base = 0.42 + ramp * 0.5 + (noise - 0.4) * 0.5;
    if (meters > 520 && coast > 0.9) {
      this.terrain[idx] = TERRAIN_ID.HILLS;
      this.elevation[idx] = Math.min(2.6, Math.max(1.28, base + meters * 0.0008));
    } else {
      const wooded = noise > 0.52 && moisture > 0.44 && coast > 1.2;
      this.terrain[idx] = wooded ? TERRAIN_ID.FOREST : TERRAIN_ID.PLAINS;
      this.elevation[idx] = Math.max(0.42, Math.min(1.5, base + meters * 0.0006));
    }
    return 'land';
  }

  _generate() {
    const polygonEntries = Object.entries(LAND_POLYGONS);
    const frontier = frontierFields();
    const alpsRange = MOUNTAIN_RANGES.find((r) => r.id === 'alps') || null;
    const alpsEndPoint = alpsRange ? alpsRange.points[alpsRange.points.length - 1] : null;

    let seaCells = 0;
    let landPassableCells = 0;
    let mountainBlockadeCells = 0;
    let mountainPassCells = 0;
    let northAfricaLandCells = 0;
    let steepDuneCells = 0;

    for (let gz = 0; gz < this.rows; gz++) {
      for (let gx = 0; gx < this.cols; gx++) {
        const idx = this.index(gx, gz);
        const { wx, wz } = this.gridToWorld(gx, gz);
        const frontierCoast = frontier.coast[idx];
        const isCore = gx >= MAP_BOUNDS.CORE_COL_0 && gx < MAP_BOUNDS.CORE_COL_0 + MAP_BOUNDS.CORE_COLS && gz >= MAP_BOUNDS.CORE_ROW_0 && gz < MAP_BOUNDS.CORE_ROW_0 + MAP_BOUNDS.CORE_ROWS;
        if (!isCore) {
          const kind = this._generateFrontierCell(idx, wx, wz, frontierCoast, frontier.meters(wx, wz));
          if (kind === 'sea') seaCells += 1;
          else landPassableCells += 1;
          if (this.isNorthAfrica[idx]) northAfricaLandCells += 1;
          continue;
        }

        // Organische Küsten-Mikroverformung (klein genug, damit Italien, Sizilien & Golf von Tunis scharf bleiben)
        const warpX = (fbm2D(wx * 0.09 + 11.3, wz * 0.09 + 5.7, 2) - 0.5) * 2.1;
        const warpZ = (fbm2D(wx * 0.09 + 29.1, wz * 0.09 + 17.4, 2) - 0.5) * 2.1;
        const sampleX = wx + warpX;
        const sampleZ = wz + warpZ;

        let isLand = false;
        let inNorthAfrica = false;
        let inItalyMainland = false;
        let minEdgeDist = Infinity;

        for (let p = 0; p < polygonEntries.length; p++) {
          const [polyKey, poly] = polygonEntries[p];
          const inside = pointInPolygon(sampleX, sampleZ, poly);
          const edgeDist = distanceToPolygonEdge(sampleX, sampleZ, poly);
          if (edgeDist < minEdgeDist) minEdgeDist = edgeDist;
          if (inside) {
            isLand = true;
            if (polyKey === 'northAfrica') {
              inNorthAfrica = true;
            } else if (polyKey === 'italyMainland') {
              inItalyMainland = true;
            }
          }
        }

        const signedCoastDist = isLand ? minEdgeDist : -minEdgeDist;
        if (!isLand && frontierCoast > signedCoastDist) {
          // Kernraum östlich der Adria und hinter den Alpen: dort beginnt schon die erweiterte Karte
          const kind = this._generateFrontierCell(idx, wx, wz, frontierCoast, frontier.meters(wx, wz));
          if (kind === 'sea') seaCells += 1;
          else landPassableCells += 1;
          continue;
        }
        this.coastDistance[idx] = Math.max(signedCoastDist, frontierCoast);
        this.isNorthAfrica[idx] = inNorthAfrica ? 1 : 0;
        this.isItalyPeninsula[idx] = 0;

        const mNoise = fbm2D(wx * 0.075 + 41.2, wz * 0.075 + 9.8, 3);
        this.moisture[idx] = mNoise;

        if (!isLand) {
          // Meer: Unterscheidung zwischen türkisem Küstengewässer und tiefem Mittelmeer
          const isCoastal = minEdgeDist < 4.6;
          this.terrain[idx] = isCoastal ? TERRAIN_ID.COASTAL_SEA : TERRAIN_ID.DEEP_SEA;
          const depth = Math.min(2.6, 0.28 + minEdgeDist * 0.24);
          this.elevation[idx] = -depth;
          seaCells += 1;
          continue;
        }

        // Nordafrika / Karthago: Dünen-, Steilküsten-, Oasen- und Küstenebenen-Topografie (Single Source of Truth)
        if (inNorthAfrica) {
          northAfricaLandCells += 1;
          const coastStep = Math.min(1, signedCoastDist / 2.2);
          const duneFlow = fbm2D(wx * 0.09 + 13.7, wz * 0.09 + 31.1, 3);
          const windRipple = Math.sin(wx * 0.42 + wz * 0.26 + duneFlow * 3.4) * 0.5 + 0.5;

          // Basis-Höhe: warme Küstenebene (mit dezentem Sandstein-Klippen-Absatz westlich von Utica)
          let elev = 0.44 + coastStep * 0.46 + (duneFlow - 0.45) * 0.45;
          if (wx < -25 && signedCoastDist < 2.2) {
            elev += 0.28 * Math.min(1, signedCoastDist / 1.4);
          }

          // 1) Unpassierbare Steildünen & Sandsteinklippen
          let steepInfluence = 0;
          let maxSteepBoost = 0;
          for (let s = 0; s < NORTH_AFRICA_STEEP_ZONES.length; s++) {
            const zone = NORTH_AFRICA_STEEP_ZONES[s];
            const info = nearestPolylineInfo(wx, wz, zone.points);
            const effWidth = zone.width * (0.88 + duneFlow * 0.28);
            if (info.dist < effWidth * 1.45) {
              const t = smoothstep(Math.max(0, 1 - info.dist / (effWidth * 1.45)));
              const coreT = smoothstep(Math.max(0, 1 - info.dist / effWidth));
              const crest = 0.72 + windRipple * 0.34;
              const boost = t * zone.cliffHeight * crest;
              if (boost > maxSteepBoost) maxSteepBoost = boost;
              if (coreT > steepInfluence) steepInfluence = coreT;
            }
          }

          // 2) Passierbare, sanft geschwungene Sanddünen-Ketten (keine spitzen Alpen-Kegel)
          let duneInfluence = 0;
          let maxDuneBoost = 0;
          for (let dIdx = 0; dIdx < NORTH_AFRICA_DUNE_RIDGES.length; dIdx++) {
            const ridge = NORTH_AFRICA_DUNE_RIDGES[dIdx];
            const info = nearestPolylineInfo(wx, wz, ridge.points);
            const effWidth = ridge.width * (0.85 + duneFlow * 0.3);
            if (info.dist < effWidth * 1.5) {
              const t = smoothstep(Math.max(0, 1 - info.dist / (effWidth * 1.5)));
              const coreT = smoothstep(Math.max(0, 1 - info.dist / effWidth));
              const wave = 0.62 + 0.38 * (Math.sin(info.across * 0.85 + duneFlow * 3.0) * 0.5 + 0.5);
              const boost = t * ridge.duneHeight * wave;
              if (boost > maxDuneBoost) maxDuneBoost = boost;
              if (coreT > duneInfluence) duneInfluence = coreT;
            }
          }

          // 3) Fruchtbare Oasen- & Olivenstreifen (Medjerda, Kap Bon, Hinterland)
          let oasisInfluence = 0;
          for (let o = 0; o < NORTH_AFRICA_OASES.length; o++) {
            const oasis = NORTH_AFRICA_OASES[o];
            const distO = Math.hypot(wx - oasis.center[0], wz - oasis.center[1]);
            if (distO < oasis.radius) {
              const oT = smoothstep(1 - distO / oasis.radius);
              if (oT > oasisInfluence) oasisInfluence = oT;
            }
          }

          let naTerrainId = TERRAIN_ID.DESERT_PLAINS;
          const isSouthBorderRow = gz >= this.rows - 2;
          if (steepInfluence > 0.24 && signedCoastDist > 1.1 && !isSouthBorderRow) {
            naTerrainId = TERRAIN_ID.STEEP_DUNES;
            elev = Math.min(2.85, Math.max(1.75, 0.9 + maxSteepBoost));
            steepDuneCells += 1;
            mountainBlockadeCells += 1;
          } else if (oasisInfluence > 0.34 && duneInfluence < 0.45) {
            naTerrainId = TERRAIN_ID.OASIS;
            elev = Math.min(1.18, elev + maxDuneBoost * 0.15);
            landPassableCells += 1;
          } else if (
            duneInfluence > 0.24 ||
            (wz > 54.5 && signedCoastDist > 2.4 && duneFlow > 0.46) ||
            (isSouthBorderRow && signedCoastDist > 1.4 && (duneFlow > 0.48 || windRipple > 0.56))
          ) {
            naTerrainId = TERRAIN_ID.DUNES;
            // Plastische geschwungene Sanddünen-Kämme & Dünen-Täler bis direkt an die Südkante
            const southSwirl = wz > 58 ? (windRipple - 0.3) * 0.34 : 0;
            elev = Math.min(2.05, Math.max(0.76, elev + maxDuneBoost * 0.85 + windRipple * 0.22 + southSwirl));
            landPassableCells += 1;
          } else {
            naTerrainId = TERRAIN_ID.DESERT_PLAINS;
            const southShelf = wz > 58 && signedCoastDist > 1.5 ? 0.14 * (0.4 + duneFlow) : 0;
            elev = Math.min(1.52, Math.max(0.62, elev + maxDuneBoost * 0.35 + maxSteepBoost * 0.16 + southShelf));
            landPassableCells += 1;
          }

          this.terrain[idx] = naTerrainId;
          this.elevation[idx] = elev;
          continue;
        }

        // Land-Basisrelief (sanfter Küstenanstieg + Hügelfaltung)
        const coastalRamp = Math.min(1, signedCoastDist / 2.6);
        const hillNoise = fbm2D(wx * 0.08 + 3.1, wz * 0.08 + 7.4, 3);
        const ridgeNoise = fbm2D(wx * 0.16 + 19.7, wz * 0.16 + 23.2, 2);

        let elev = 0.42 + coastalRamp * 0.65 + (hillNoise - 0.35) * 1.15;

        // Hochgebirgszüge auswerten (Alpen, Ätna, Sardinien — längliche Hauptkämme + Alpentäler)
        let mountainInfluence = 0;
        let maxPeakBoost = 0;

        for (const range of MOUNTAIN_RANGES) {
          const info = nearestPolylineInfo(wx, wz, range.points);
          const d = info.dist;
          const jitteredWidth =
            range.id === 'etna'
              ? range.width * (0.94 + ridgeNoise * 0.14)
              : range.width * (0.86 + ridgeNoise * 0.3);
          if (d < jitteredWidth * 1.55) {
            const t = Math.max(0, 1 - d / (jitteredWidth * 1.55));
            const coreT = Math.max(0, 1 - d / jitteredWidth);

            let boost;
            if (range.id === 'etna') {
              // Geschlossenes, proportionales Vulkan-Relief für den Ätna (niedriger als Alpen, keine Löcher)
              boost = Math.pow(t, 1.28) * range.peakHeight * (0.9 + ridgeNoise * 0.18);
            } else if (range.id === 'sardinia-ridge') {
              // Realistisches, kompakteres Mittelgebirgsrelief für Sardinien
              const gentleRidge = ridgedFbm2D(info.along * 0.1 + 2.1, info.across * 0.22 + 5.7, 2);
              boost = Math.pow(t, 1.35) * range.peakHeight * (0.68 + gentleRidge * 0.42);
            } else {
              // Mächtiger, zusammenhängender Alpen-Hauptkamm mit länglichen Graten & Tälern
              const elongatedRidge = ridgedFbm2D(
                info.along * 0.085 + 4.3,
                info.across * 0.24 + 9.1,
                3
              );
              const valleyMod =
                0.62 + 0.38 * smoothstep(fbm2D(info.along * 0.13 + 17.2, info.across * 0.16 + 3.4, 2));
              boost = Math.pow(t, 1.32) * (0.62 + elongatedRidge * 0.72) * valleyMod * range.peakHeight;
            }
            if (boost > maxPeakBoost) maxPeakBoost = boost;
            if (coreT > mountainInfluence) mountainInfluence = coreT;
          }
        }

        // Passierbare Hügellandschaften auswerten (Apennin-Hügelkette & toskanische Ausläufer)
        let hillRangeInfluence = 0;
        let maxHillBoost = 0;
        const rollingNoise = fbm2D(wx * 0.14 + 31.4, wz * 0.14 + 13.8, 3);
        const knollNoise = fbm2D(wx * 0.28 + 7.2, wz * 0.28 + 41.9, 2);

        for (const hillRange of HILL_RANGES) {
          const d = nearestPolylineInfo(wx, wz, hillRange.points).dist;
          const organicWidth = hillRange.width * (0.82 + rollingNoise * 0.42);
          if (d < organicWidth * 1.55) {
            const apronT = smoothstep(Math.max(0, 1 - d / (organicWidth * 1.55)));
            const coreT = smoothstep(Math.max(0, 1 - d / organicWidth));
            // Sanft gewellte Kuppen & Sättel statt steiler Bergspitzen
            const undulation = 0.66 + rollingNoise * 0.36 + (knollNoise - 0.5) * 0.26;
            const coastTaper = Math.min(1, Math.max(0.15, (signedCoastDist - 0.6) / 2.2));
            const boost = apronT * hillRange.hillHeight * undulation * coastTaper;
            if (boost > maxHillBoost) maxHillBoost = boost;
            if (coreT > hillRangeInfluence) hillRangeInfluence = coreT;
          }
        }

        // Strategische Gebirgspässe ausschneiden (klare Engpässe in den Alpen!)
        let passCarve = 0;
        for (const pass of MOUNTAIN_PASSES) {
          const dp = Math.hypot(wx - pass.center[0], wz - pass.center[1]);
          if (dp < pass.radius) {
            const pT = smoothstep(1 - dp / pass.radius);
            if (pT > passCarve) passCarve = pT;
          }
        }

        // Schmale Küstenkorridore außerhalb des Alpenwalls passierbar halten
        const isCoastalCorridor = signedCoastDist < 1.85 && wz > -33;

        let terrainId = TERRAIN_ID.PLAINS;

        if (passCarve > 0.32 && mountainInfluence > 0.05) {
          // Ausgeprägter Gebirgspass (passierbarer Sattel zwischen Gipfeln!)
          terrainId = TERRAIN_ID.MOUNTAIN_PASS;
          elev = 1.55 + (1 - passCarve) * 0.95;
          mountainPassCells += 1;
          landPassableCells += 1;
        } else if (mountainInfluence > 0.18 && !isCoastalCorridor) {
          // Unpassierbare Hochgebirgs-Blockade (Alpen / Ätna / Sardinien)
          // Behält Täler/Sättel zwischen den Hauptkämmen sichtbar (tieferes Relief in Zwischentälern)
          terrainId = TERRAIN_ID.MOUNTAIN;
          elev = Math.max(1.85, 1.15 + maxPeakBoost);
          mountainBlockadeCells += 1;
        } else {
          // Passierbares Land: regionale Biome (fruchtbare Po-Ebene, Küstenebenen, Apennin-Hügel, Haine)
          elev += maxPeakBoost * 0.24 + maxHillBoost;

          // Geografische Zonen nach DEM-Relief:
          // - Po-Ebene: flaches, sanft Richtung Adria/Venedig abfallendes Tiefland
          const inPoValley = wx > -36 && wx < 8 && wz > -39 && wz < -24;
          // - Tiber-Tal: sanftes, Richtung Rom/Ostia abfallendes Flusstal
          const tiberDef = RIVER_DEFINITIONS.find((rd) => rd.id === 'tiber');
          const tiberDist = tiberDef ? nearestPolylineInfo(wx, wz, tiberDef.points).dist : 99;
          // - Apulische Ebene (Foggia -> Bari -> Lecce): weites sonniges Tiefland am Absatz
          const inApuliaPlain = wx > 23 && wz > -2 && wz < 22;
          // - Latium / Kampanien (Rom -> Neapel): fruchtbare tyrrhenische Küstenebenen
          const inTyrrhenianPlain = wx > -6 && wx < 22 && wz > -6 && wz < 14 && signedCoastDist < 4.5;

          // Organische Waldcluster-Dichte (stärker an Alpen-Vorland, Toskana/Umbrien & Hügelhängen)
          const groveNoise = fbm2D(wx * 0.12 + 53.7, wz * 0.12 + 19.3, 3);
          const nearAlpineFoothills = wz < -34 && mountainInfluence > 0.015;

          if (inPoValley) {
            // Sanftes Ostgefälle von Piemont (~1.05) bis Venedig-Delta (~0.48)
            const poEastT = Math.max(0, Math.min(1, (wx + 36) / 38));
            const poCeiling = 1.08 - poEastT * 0.56;
            elev = Math.min(elev, poCeiling);
            terrainId = groveNoise > 0.67 && mNoise > 0.56 ? TERRAIN_ID.FOREST : TERRAIN_ID.PLAINS;
          } else if (tiberDist < 2.25 && signedCoastDist > 0.5) {
            // Sanft abfallendes Tiber-Tal (Nord-Umbrien ~1.35 -> Rom ~0.72 -> Ostia ~0.38)
            const tiberSouthT = Math.max(0, Math.min(1, (wz + 21) / 23));
            const valleyFloor = 1.32 - tiberSouthT * 0.86;
            const vBlend = smoothstep(1 - tiberDist / 2.25);
            elev = elev * (1 - vBlend * 0.72) + Math.min(elev, valleyFloor) * (vBlend * 0.72);
            terrainId = mNoise > 0.65 && tiberDist > 1.0 ? TERRAIN_ID.FOREST : TERRAIN_ID.PLAINS;
          } else if (hillRangeInfluence > 0.18 && signedCoastDist > 1.05) {
            // Organische, voll passierbare Apennin- & Sizilien-Hügellandschaft
            terrainId = TERRAIN_ID.HILLS;
            elev = Math.min(2.62, Math.max(1.28, elev));
          } else if (nearAlpineFoothills && groveNoise > 0.44) {
            // Bewaldete Voralpenhänge zwischen Po-Ebene und Hochgebirge
            terrainId = TERRAIN_ID.FOREST;
            elev = Math.min(2.15, elev + 0.12);
          } else if (elev > 1.58 || mountainInfluence > 0.06) {
            terrainId = TERRAIN_ID.HILLS;
            elev = Math.min(2.35, elev + 0.16);
          } else if (inApuliaPlain || inTyrrhenianPlain) {
            // Fruchtbare Küstenebenen (Rom, Neapel, Apulien): offen mit gezielten Oliven-/Pinienhainen
            terrainId = groveNoise > 0.68 && mNoise > 0.54 && signedCoastDist > 1.4
              ? TERRAIN_ID.FOREST
              : TERRAIN_ID.PLAINS;
          } else if (groveNoise > 0.56 && mNoise > 0.48 && signedCoastDist > 1.2) {
            // Toskana, Umbrien, Hügelvorland & Inselhaine
            terrainId = TERRAIN_ID.FOREST;
          } else {
            terrainId = TERRAIN_ID.PLAINS;
          }
          landPassableCells += 1;
        }

        this.terrain[idx] = terrainId;
        this.elevation[idx] = elev;

        if (inItalyMainland && !inNorthAfrica) {
          const southOfAlps =
            !alpsRange ||
            (nearestPolylineInfo(wx, wz, alpsRange.points).across >= 0 &&
              (!alpsEndPoint || wx <= alpsEndPoint[0] + 1.5 || wz >= alpsEndPoint[1] + 8));
          if (southOfAlps && terrainId !== TERRAIN_ID.MOUNTAIN) {
            this.isItalyPeninsula[idx] = 1;
          }
        }
      }
    }

    this.stats = {
      totalCells: this.cols * this.rows,
      seaCells,
      landPassableCells,
      mountainBlockadeCells,
      mountainPassCells,
      northAfricaLandCells,
      steepDuneCells,
    };
  }
}

/**
 * Exportierte Funktions-Schnittstellen auf Basis einer MapGrid-Instanz (API für Schritt 3–5).
 */

/**
 * @param {MapGrid} mapGrid
 * @param {number} col
 * @param {number} row
 * @param {'land' | 'sea'} domain
 */
export function isPassable(mapGrid, col, row, domain) {
  return mapGrid.isPassable(col, row, domain);
}

/**
 * @param {MapGrid} mapGrid
 * @param {number} col
 * @param {number} row
 */
export function gridToWorld(mapGrid, col, row) {
  return mapGrid.gridToWorld(col, row);
}

/**
 * @param {MapGrid} mapGrid
 * @param {number} x
 * @param {number} z
 */
export function worldToGrid(mapGrid, x, z) {
  return mapGrid.worldToGrid(x, z);
}

/**
 * @param {MapGrid} mapGrid
 * @param {number} x
 * @param {number} z
 */
export function getTerrainHeight(mapGrid, x, z) {
  return mapGrid.getTerrainHeight(x, z);
}
