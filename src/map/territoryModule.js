// @ts-check

/**
 * Reine 2D-Logik für deterministische Reichsgebiete (Voronoi-Einfluss innerhalb
 * natürlicher Küsten- und Gebirgsgrenzen) sowie äußere Fraktions-Grenzsegmente.
 *
 * Komplett unabhängig von Three.js / DOM und direkt in Node.js testbar.
 */

import { geoToWorld } from './italyGeography.js';
import { TERRAIN_ID } from './terrainTypes.js';

/**
 * Nordgrenze des italischen Kernlands (etwa Linie La Spezia–Rimini). Po-Ebene, Ligurien und
 * die Alpen mit dem Barbarenlager liegen außerhalb; die Inseln gehören nicht zur Halbinsel.
 */
export const ITALY_CORE_NORTH_LAT = 44.5;
export const ITALY_CORE_WEST_LON = 9.8;
const [CORE_MIN_X, CORE_MIN_Z] = geoToWorld(ITALY_CORE_WEST_LON, ITALY_CORE_NORTH_LAT);

/**
 * @param {any} mapGrid
 * @param {number} col
 * @param {number} row
 * @returns {boolean} true, wenn das Land-Tile zum italischen Kernland gehört
 */
export function isItalyCoreTile(mapGrid, col, row) {
  if (mapGrid.isItalyPeninsula?.[row * mapGrid.cols + col] !== 1) return false;
  const { x, z } = mapGrid.gridToWorld(col, row);
  return x >= CORE_MIN_X && z >= CORE_MIN_Z && mapGrid.isPassable(col, row, 'land');
}

export const TERRITORY_RADII = Object.freeze({
  capital: 15,
  city: 11,
  camp: 7,
});

/** @type {Readonly<Record<string, number>>} */
const CITY_TYPE_PRIORITY = Object.freeze({
  capital: 0,
  city: 1,
  camp: 2,
});

/**
 * @typedef {{ x1: number, y1: number, x2: number, y2: number }} BorderSegment
 *
 * @typedef {object} TerritoryState
 * @property {number} cols
 * @property {number} rows
 * @property {number} version
 * @property {string[]} factionIds
 * @property {Uint8Array} ownerGrid
 * @property {Record<string, number>} tileCounts
 */

/**
 * Liefert den Regionalradius einer Stadt/Siedlung in Tiles.
 * @param {any} city
 * @returns {number}
 */
function getCityTerritoryRadius(city) {
  if (typeof city?.territoryRadius === 'number' && Number.isFinite(city.territoryRadius) && city.territoryRadius > 0) {
    return Math.floor(city.territoryRadius);
  }
  const type = city?.type;
  if (type === 'capital') return TERRITORY_RADII.capital;
  if (type === 'camp') return TERRITORY_RADII.camp;
  return TERRITORY_RADII.city;
}

/**
 * Extrahiert die Städteliste deterministisch aus `mapGrid` oder `state.map.cities`.
 * @param {any} state
 * @param {any} [mapGrid=null]
 * @returns {Array<any>}
 */
function resolveCities(state, mapGrid = null) {
  if (mapGrid && typeof mapGrid.getAllCities === 'function') {
    return mapGrid.getAllCities();
  }
  const cities = state?.map?.cities;
  if (Array.isArray(cities)) return cities;
  if (cities && typeof cities === 'object') return Object.values(cities);
  return [];
}

/**
 * Berechnet deterministisch für alle passierbaren Land-Tiles die Fraktionszugehörigkeit
 * (`ownerFaction`) über landverbundene Voronoi-Zuordnung der kontrollierten Städte
 * innerhalb natürlicher Küsten- & Gebirgsgrenzen, begrenzt auf regionale Stadtradien.
 *
 * @param {import('./mapGrid.js').MapGrid} mapGrid
 * @param {Array<any>} [citiesList]
 * @param {number} [prevVersion=0]
 * @returns {TerritoryState}
 */
export function computeTerritoryMap(mapGrid, citiesList = null, prevVersion = 0, { italyCore = false } = {}) {
  const cols = mapGrid.cols;
  const rows = mapGrid.rows;
  const total = cols * rows;
  const ownerGrid = new Uint8Array(total);
  /** @type {string[]} */
  const factionIds = [];
  /** @type {Record<string, number>} */
  const factionCodeById = Object.create(null);
  /** @type {Record<string, number>} */
  const tileCounts = Object.create(null);

  const rawCities = Array.isArray(citiesList)
    ? citiesList
    : typeof mapGrid.getAllCities === 'function'
      ? mapGrid.getAllCities()
      : [];

  /** @type {Array<{ id: string, faction: string, factionCode: number, priority: number, col: number, row: number, maxRadiusSq: number }>} */
  const seeds = [];

  for (let i = 0; i < rawCities.length; i++) {
    const c = rawCities[i];
    if (!c || !c.faction || c.faction === 'neutral' || c.razed === true) continue;
    if (!mapGrid.isPassable(c.col, c.row, 'land')) continue;

    let code = factionCodeById[c.faction];
    if (!code) {
      factionIds.push(c.faction);
      code = factionIds.length; // 1-basiert (0 = unbesetzt)
      factionCodeById[c.faction] = code;
      tileCounts[c.faction] = 0;
    }

    const r = getCityTerritoryRadius(c);
    seeds.push({
      id: String(c.id || ''),
      faction: c.faction,
      factionCode: code,
      priority: CITY_TYPE_PRIORITY[c.type] ?? 1,
      col: c.col,
      row: c.row,
      maxRadiusSq: r * r,
    });
  }

  // Deterministische Tie-Breaker-Sortierung: Priorität (capital < city < camp), dann Stadt-ID
  seeds.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const bestDistSq = new Int32Array(total);
  bestDistSq.fill(0x7fffffff);
  const bestSeedRank = new Int16Array(total);
  bestSeedRank.fill(0x7fff);

  // Kompakte Ring-/Array-Queue ohne Objekt-Allokationen (je Eintrag: col, row, seedIdx)
  /** @type {number[]} */
  const queue = [];

  for (let s = 0; s < seeds.length; s++) {
    const seed = seeds[s];
    const idx = seed.row * cols + seed.col;
    if (0 < bestDistSq[idx] || (0 === bestDistSq[idx] && s < bestSeedRank[idx])) {
      bestDistSq[idx] = 0;
      bestSeedRank[idx] = s;
      ownerGrid[idx] = seed.factionCode;
      queue.push(seed.col, seed.row, s);
    }
  }

  const dirs = [
    1, 0,
    -1, 0,
    0, 1,
    0, -1,
  ];

  let head = 0;
  while (head < queue.length) {
    const col = queue[head++];
    const row = queue[head++];
    const sIdx = queue[head++];
    const idx = row * cols + col;

    // Überspringen, falls dieser Knoten inzwischen von einem näheren Seed überschrieben wurde
    if (bestSeedRank[idx] !== sIdx) continue;

    const seed = seeds[sIdx];
    const maxRadiusSq = seed.maxRadiusSq;
    const fCode = seed.factionCode;

    for (let d = 0; d < 8; d += 2) {
      const nc = col + dirs[d];
      const nr = row + dirs[d + 1];
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
      if (!mapGrid.isPassable(nc, nr, 'land')) continue;
      // Passwege sind Niemandsland: Reichsgrenzen enden weiter am Gebirge
      if (mapGrid.terrain?.[nr * cols + nc] === TERRAIN_ID.MOUNTAIN_PASS) continue;

      const dx = nc - seed.col;
      const dy = nr - seed.row;
      const dSq = dx * dx + dy * dy;
      if (dSq > maxRadiusSq) continue;

      const nIdx = nr * cols + nc;
      const prevDist = bestDistSq[nIdx];
      if (dSq < prevDist || (dSq === prevDist && sIdx < bestSeedRank[nIdx])) {
        bestDistSq[nIdx] = dSq;
        bestSeedRank[nIdx] = sIdx;
        ownerGrid[nIdx] = fCode;
        queue.push(nc, nr, sIdx);
      }
    }
  }

  // Nach der Einigung gehört die ganze Halbinsel zu Rom (fremde Eroberer behalten ihr Gebiet).
  if (italyCore) {
    let romeCode = factionCodeById.rome;
    if (!romeCode) {
      factionIds.push('rome');
      romeCode = factionIds.length;
      tileCounts.rome = 0;
    }
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const i = row * cols + col;
        if (ownerGrid[i] === 0 && isItalyCoreTile(mapGrid, col, row)) ownerGrid[i] = romeCode;
      }
    }
  }

  for (let i = 0; i < total; i++) {
    const code = ownerGrid[i];
    if (code > 0) {
      const fId = factionIds[code - 1];
      tileCounts[fId] = (tileCounts[fId] || 0) + 1;
    }
  }

  return {
    cols,
    rows,
    version: prevVersion + 1,
    factionIds,
    ownerGrid,
    tileCounts,
  };
}

/**
 * Aktualisiert `state.map.territory` (und optional `mapGrid.territory`) deterministisch.
 * @param {any} state
 * @param {import('./mapGrid.js').MapGrid} mapGrid
 * @returns {TerritoryState | null}
 */
export function updateTerritoryState(state, mapGrid) {
  if (!mapGrid) return null;
  const prevVersion =
    typeof state?.map?.territory?.version === 'number'
      ? state.map.territory.version
      : typeof mapGrid?.territory?.version === 'number'
        ? mapGrid.territory.version
        : 0;
  const cities = resolveCities(state, mapGrid);
  const territory = computeTerritoryMap(mapGrid, cities, prevVersion, {
    italyCore: state?.campaign?.italyIntegrated === true,
  });
  if (state && typeof state === 'object') {
    if (!state.map || typeof state.map !== 'object') {
      state.map = {};
    }
    state.map.territory = territory;
  }
  /** @type {any} */ (mapGrid).territory = territory;
  return territory;
}

/**
 * Liefert die `ownerFaction` eines 2D-Tiles (`null` wenn unbesetzt, Meer oder Gebirge).
 * @param {any} state
 * @param {number} col
 * @param {number} row
 * @returns {string | null}
 */
export function getTileOwnerFaction(state, col, row) {
  const territory = state?.map?.territory || state?.territory || null;
  if (!territory || !territory.ownerGrid || !Array.isArray(territory.factionIds)) {
    return null;
  }
  const c = Math.floor(col);
  const r = Math.floor(row);
  if (c < 0 || r < 0 || c >= territory.cols || r >= territory.rows) {
    return null;
  }
  const code = territory.ownerGrid[r * territory.cols + c];
  return code > 0 ? territory.factionIds[code - 1] || null : null;
}

/**
 * Reine Hilfsfunktion: liefert pro Fraktion alle äußeren Tile-Kanten (Nachbar-Tile
 * gehört nicht derselben Fraktion) als kompakte Koordinatenliste `{ x1, y1, x2, y2 }`
 * im 2D-Grid-Eckenkoordinatensystem `[0..cols] × [0..rows]`.
 *
 * @param {any} state
 * @returns {Record<string, Array<BorderSegment>>}
 */
export function getFactionBorderSegments(state) {
  const territory = state?.map?.territory || state?.territory || null;
  if (!territory || !territory.ownerGrid || !Array.isArray(territory.factionIds)) {
    return {};
  }

  const { cols, rows, ownerGrid, factionIds } = territory;
  /** @type {Record<string, Array<BorderSegment>>} */
  const segmentsByFaction = {};

  for (let row = 0; row < rows; row++) {
    const rowOffset = row * cols;
    for (let col = 0; col < cols; col++) {
      const code = ownerGrid[rowOffset + col];
      if (code === 0) continue;

      const factionId = factionIds[code - 1];
      if (!factionId) continue;

      let list = segmentsByFaction[factionId];
      if (!list) {
        list = [];
        segmentsByFaction[factionId] = list;
      }

      // Nordkante
      if (row === 0 || ownerGrid[(row - 1) * cols + col] !== code) {
        list.push({ x1: col, y1: row, x2: col + 1, y2: row });
      }
      // Südkante
      if (row === rows - 1 || ownerGrid[(row + 1) * cols + col] !== code) {
        list.push({ x1: col, y1: row + 1, x2: col + 1, y2: row + 1 });
      }
      // Westkante
      if (col === 0 || ownerGrid[rowOffset + col - 1] !== code) {
        list.push({ x1: col, y1: row, x2: col, y2: row + 1 });
      }
      // Ostkante
      if (col === cols - 1 || ownerGrid[rowOffset + col + 1] !== code) {
        list.push({ x1: col + 1, y1: row, x2: col + 1, y2: row + 1 });
      }
    }
  }

  return segmentsByFaction;
}
