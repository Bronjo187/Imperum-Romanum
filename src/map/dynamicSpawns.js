// @ts-check

/**
 * Deterministische, faire dynamische Spawns für Piraten-Station (`pirateCove`)
 * und Barbaren-Lager (`barbarianCamp`) über den Seeded PRNG (`prng.js`).
 *
 * Reine 2D-Logik ohne DOM/Three.js-Abhängigkeit (vollständig in Node.js testbar).
 */

import { MAP_BOUNDS, geoToWorld } from './italyGeography.js';
import { TERRAIN_ID } from './terrainTypes.js';

/**
 * Küstenrichtungen für die Piratenbucht:
 * `landDx`/`landDz` zeigt von der Wasser-Kachel direkt ins angrenzende Land.
 * `rotY` ist die Three.js-Rotation um Y (0 = Land im Westen, Ausfahrt nach Osten).
 * `seaYaw` ist die Ausrichtung (Yaw) eines auslaufenden Piratenschiffs aufs offene Meer.
 */
export const COVE_COAST_DIRS = Object.freeze([
  Object.freeze({ dir: /** @type {'W'} */ ('W'), landDx: -1, landDz: 0, rotY: 0, seaYaw: Math.PI / 2 }),
  Object.freeze({ dir: /** @type {'S'} */ ('S'), landDx: 0, landDz: 1, rotY: Math.PI / 2, seaYaw: Math.PI }),
  Object.freeze({ dir: /** @type {'E'} */ ('E'), landDx: 1, landDz: 0, rotY: Math.PI, seaYaw: -Math.PI / 2 }),
  Object.freeze({ dir: /** @type {'N'} */ ('N'), landDx: 0, landDz: -1, rotY: -Math.PI / 2, seaYaw: 0 }),
]);

/** @type {Record<string, (typeof COVE_COAST_DIRS)[number]>} */
const COAST_DIR_MAP = Object.freeze({
  W: COVE_COAST_DIRS[0],
  S: COVE_COAST_DIRS[1],
  E: COVE_COAST_DIRS[2],
  N: COVE_COAST_DIRS[3],
});

/**
 * Liefert die Richtungs-Metadaten für eine Küstenrichtung (`'W' | 'S' | 'E' | 'N'`).
 * @param {string | undefined} dir
 */
export function getCoastDirMeta(dir) {
  return (dir && COAST_DIR_MAP[dir]) || COAST_DIR_MAP.W;
}

/** Standard-Zonengrenzen für das Barbaren-Lager (Norditalien/Alpenvorland vs. Süditalien/Kalabrien) */
const NORTH_ZONE_Z = geoToWorld(12.0, 44.3)[1];
const SOUTH_ZONE_Z = geoToWorld(16.0, 40.3)[1];

/**
 * Standard-Konfiguration für dynamische Spawns.
 */
export const DYNAMIC_SPAWN_CONFIG = Object.freeze({
  PIRATE_MIN_DIST_PRIMARY: 7,
  PIRATE_MIN_DIST_FALLBACK: 6,
  PIRATE_EDGE_MARGIN: 4,
  BARBARIAN_MIN_CITY_DIST_PRIMARY: 6,
  BARBARIAN_MIN_CITY_DIST_FALLBACK: 5,
  BARBARIAN_EDGE_MARGIN: 3,
  BARBARIAN_NORTH_WEIGHT: 0.7,
  BARBARIAN_RELOCATE_MIN_OLD_DIST: 8,
  BARBARIAN_RELOCATE_MIN_GUARD_DIST: 6,
});

/** Grenzt das Wasserfeld an Land der erweiterten Karte? */
function nearFrontier(mapGrid, col, row) {
  if (!mapGrid.isFrontier) return false;
  for (let r = row - 2; r <= row + 2; r++) {
    for (let c = col - 2; c <= col + 2; c++) {
      if (mapGrid.isFrontier[r * mapGrid.cols + c]) return true;
    }
  }
  return false;
}

/**
 * Prüft per Breitensuche alle erreichbaren Kacheln einer Domain ab einer Start-Kachel.
 * @param {import('./mapGrid.js').MapGrid} mapGrid
 * @param {number} startCol
 * @param {number} startRow
 * @param {'land' | 'sea'} domain
 * @returns {Uint8Array}
 */
function buildReachableMask(mapGrid, startCol, startRow, domain) {
  const cols = mapGrid.cols;
  const rows = mapGrid.rows;
  const mask = new Uint8Array(cols * rows);
  if (!mapGrid.isPassable(startCol, startRow, domain)) return mask;

  const queue = new Int32Array(cols * rows);
  let head = 0;
  let tail = 0;
  const startIdx = startRow * cols + startCol;
  mask[startIdx] = 1;
  queue[tail++] = startIdx;

  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];

  while (head < tail) {
    const idx = queue[head++];
    const c = idx % cols;
    const r = (idx - c) / cols;
    for (let i = 0; i < 4; i++) {
      const nc = c + dirs[i][0];
      const nr = r + dirs[i][1];
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const nIdx = nr * cols + nc;
      if (mask[nIdx]) continue;
      if (!mapGrid.isPassable(nc, nr, domain)) continue;
      mask[nIdx] = 1;
      queue[tail++] = nIdx;
    }
  }
  return mask;
}

/**
 * Prüft, ob eine Zelle echtes Land (kein Meer) ist.
 * @param {import('./mapGrid.js').MapGrid} mapGrid
 * @param {number} col
 * @param {number} row
 */
function isLandCell(mapGrid, col, row) {
  if (col < 0 || row < 0 || col >= mapGrid.cols || row >= mapGrid.rows) return false;
  const t = mapGrid.terrain[row * mapGrid.cols + col];
  return t !== TERRAIN_ID.DEEP_SEA && t !== TERRAIN_ID.SHALLOW_SEA;
}

/**
 * Sammelt alle relevanten Ausschluss-Anker (Städte & Seehäfen) für Abstandsregeln.
 * @param {import('./mapGrid.js').MapGrid} mapGrid
 * @param {boolean} includePorts
 * @returns {Array<{ col: number, row: number }>}
 */
function collectSettlementAnchors(mapGrid, includePorts) {
  /** @type {Array<{ col: number, row: number }>} */
  const anchors = [];
  if (mapGrid.cities) {
    for (const city of Object.values(mapGrid.cities)) {
      if (!city || city.id === 'barbarianCamp') continue;
      anchors.push({ col: city.col, row: city.row });
    }
  }
  if (includePorts && mapGrid.ports) {
    for (const port of Object.values(mapGrid.ports)) {
      if (!port) continue;
      anchors.push({ col: port.col, row: port.row });
    }
  }
  if (mapGrid.pois) {
    for (const poi of Object.values(mapGrid.pois)) {
      if (!poi || poi.id === 'pirateCove' || poi.id === 'barbarianCamp') continue;
      if (!includePorts && poi.domain === 'sea') continue;
      anchors.push({ col: poi.col, row: poi.row });
    }
  }
  return anchors;
}

/**
 * Prüft den minimalen euklidischen Tile-Abstand zu einer Liste von Punkten.
 * @param {number} col
 * @param {number} row
 * @param {Array<{ col: number, row: number }>} points
 * @param {number} minDist
 */
function satisfiesMinDistance(col, row, points, minDist) {
  const minDistSq = minDist * minDist;
  for (let i = 0; i < points.length; i++) {
    const dx = col - points[i].col;
    const dy = row - points[i].row;
    if (dx * dx + dy * dy < minDistSq) return false;
  }
  return true;
}

/**
 * Ermittelt alle gültigen, direkt an der Küste liegenden Kandidaten-Tiles für die Piraten-Station.
 *
 * Regeln:
 * - Passierbares Wasser-Tile (`isPassable(col, row, 'sea')`), erreichbar vom offenen Mittelmeer.
 * - Liegt IMMER direkt an einer Küste (1 Tile Abstand zum Land, 2 Tiles Landtiefe für die Bucht,
 *   freies Meer gegenüber als Ausfahrt).
 * - Selbstständigkeits-Regel: Mindestabstand zu allen Städten und Seehäfen (Standard 7 Tiles, Fallback 6).
 *
 * @param {import('./mapGrid.js').MapGrid} mapGrid
 * @param {object} [options]
 * @param {number} [options.minDistance]
 * @returns {Array<{ col: number, row: number, coastDir: 'W' | 'S' | 'E' | 'N', rotY: number, seaYaw: number }>}
 */
export function findPirateCoveCandidates(mapGrid, options = {}) {
  const cols = mapGrid.cols;
  const rows = mapGrid.rows;
  const margin = DYNAMIC_SPAWN_CONFIG.PIRATE_EDGE_MARGIN;
  const minDist = options.minDistance ?? DYNAMIC_SPAWN_CONFIG.PIRATE_MIN_DIST_PRIMARY;
  const anchors = collectSettlementAnchors(mapGrid, true);

  // Erreichbarkeit ab Ostia (oder Syrakus) im zusammenhängenden Mittelmeer
  const seaSeed = mapGrid.getPoi('ostiaPort') || mapGrid.getPoi('syracusePort');
  const reachableSea = seaSeed ? buildReachableMask(mapGrid, seaSeed.col, seaSeed.row, 'sea') : null;

  /** @type {Array<{ col: number, row: number, coastDir: 'W' | 'S' | 'E' | 'N', rotY: number, seaYaw: number }>} */
  const candidates = [];

  // Nur im Kernraum (Italien bis Karthago), nicht auf der erweiterten Karte
  for (let row = MAP_BOUNDS.CORE_ROW_0 + margin; row < Math.min(rows, MAP_BOUNDS.CORE_ROW_0 + MAP_BOUNDS.CORE_ROWS) - margin; row++) {
    for (let col = MAP_BOUNDS.CORE_COL_0 + margin; col < MAP_BOUNDS.CORE_COL_0 + MAP_BOUNDS.CORE_COLS - margin; col++) {
      if (!mapGrid.isPassable(col, row, 'sea')) continue;
      if (nearFrontier(mapGrid, col, row)) continue;
      if (reachableSea && !reachableSea[row * cols + col]) continue;
      if (!satisfiesMinDistance(col, row, anchors, minDist)) continue;

      // Direkte Küstenrichtung suchen: Land auf einer Seite, offenes Meer auf der Gegenseite
      /** @type {(typeof COVE_COAST_DIRS)[number] | null} */
      let chosen = null;
      for (let d = 0; d < COVE_COAST_DIRS.length; d++) {
        const meta = COVE_COAST_DIRS[d];
        const ldx = meta.landDx;
        const ldz = meta.landDz;
        const perpX = -ldz;
        const perpZ = ldx;

        // 1) Direkt an der Küste + stabile Landflanke dahinter (für das 3D-Lager / carveCove)
        if (!isLandCell(mapGrid, col + ldx, row + ldz)) continue;
        if (!isLandCell(mapGrid, col + ldx * 2, row + ldz * 2)) continue;

        // 2) Freie See-Ausfahrt gegenüber (mind. 2 Tiles + seitliche Manövrierfreiheit)
        if (!mapGrid.isPassable(col - ldx, row - ldz, 'sea')) continue;
        if (!mapGrid.isPassable(col - ldx * 2, row - ldz * 2, 'sea')) continue;
        if (!mapGrid.isPassable(col - ldx + perpX, row - ldz + perpZ, 'sea')) continue;
        if (!mapGrid.isPassable(col - ldx - perpX, row - ldz - perpZ, 'sea')) continue;

        chosen = meta;
        break;
      }

      if (chosen) {
        candidates.push({
          col,
          row,
          coastDir: chosen.dir,
          rotY: chosen.rotY,
          seaYaw: chosen.seaYaw,
        });
      }
    }
  }

  if (candidates.length === 0 && minDist > DYNAMIC_SPAWN_CONFIG.PIRATE_MIN_DIST_FALLBACK) {
    return findPirateCoveCandidates(mapGrid, { minDistance: DYNAMIC_SPAWN_CONFIG.PIRATE_MIN_DIST_FALLBACK });
  }
  return candidates;
}

/**
 * Wählt deterministisch über `prng` eine faire Küsten-Position für die Piraten-Station.
 *
 * @param {import('./mapGrid.js').MapGrid} mapGrid
 * @param {import('../core/prng.js').SeededPRNG} prng
 * @param {object} [options]
 * @param {number} [options.minDistance]
 * @returns {{ col: number, row: number, coastDir: 'W' | 'S' | 'E' | 'N', rotY: number, seaYaw: number } | null}
 */
export function pickDynamicPirateCove(mapGrid, prng, options = {}) {
  const candidates = findPirateCoveCandidates(mapGrid, options);
  if (candidates.length === 0) return null;
  const idx = prng.nextInt(0, candidates.length - 1);
  return candidates[idx];
}

/**
 * Ermittelt alle gültigen Land-Kandidaten für das Barbaren-Lager, aufgeteilt in
 * Nord-Zone (Norditalien/Alpenvorland) und Süd-Zone (tiefes Süditalien/Bergland).
 *
 * @param {import('./mapGrid.js').MapGrid} mapGrid
 * @param {object} [options]
 * @param {number} [options.minCityDist]
 * @param {{ col: number, row: number } | null} [options.excludePos]
 * @param {number} [options.minOldDist]
 * @param {Array<{ col: number, row: number }>} [options.avoidPositions]
 * @param {number} [options.minAvoidDist]
 * @param {Uint8Array | null} [options.fogArray] Optionaler Kriegsnebel (bevorzugt != 2)
 * @returns {{ north: Array<{ col: number, row: number, zone: 'north' }>, south: Array<{ col: number, row: number, zone: 'south' }> }}
 */
export function findBarbarianCampCandidates(mapGrid, options = {}) {
  const cols = mapGrid.cols;
  const rows = mapGrid.rows;
  const margin = DYNAMIC_SPAWN_CONFIG.BARBARIAN_EDGE_MARGIN;
  const minCityDist = options.minCityDist ?? DYNAMIC_SPAWN_CONFIG.BARBARIAN_MIN_CITY_DIST_PRIMARY;
  const excludePos = options.excludePos || null;
  const minOldDistSq =
    (options.minOldDist ?? DYNAMIC_SPAWN_CONFIG.BARBARIAN_RELOCATE_MIN_OLD_DIST) ** 2;
  const avoidPositions = options.avoidPositions || [];
  const minAvoidDist = options.minAvoidDist ?? DYNAMIC_SPAWN_CONFIG.BARBARIAN_RELOCATE_MIN_GUARD_DIST;
  const fogArray = options.fogArray || null;

  const anchors = collectSettlementAnchors(mapGrid, false);
  const romePoi = mapGrid.getPoi('rome');
  // Nur Festland-Italien (auf dem Landweg ab Rom erreichbar -> schließt Inseln & Nordafrika aus)
  const reachableLand = romePoi ? buildReachableMask(mapGrid, romePoi.col, romePoi.row, 'land') : null;

  /** @type {Array<{ col: number, row: number, zone: 'north' }>} */
  const north = [];
  /** @type {Array<{ col: number, row: number, zone: 'south' }>} */
  const south = [];
  /** @type {Array<{ col: number, row: number, zone: 'north' }>} */
  const northVisibleFallback = [];
  /** @type {Array<{ col: number, row: number, zone: 'south' }>} */
  const southVisibleFallback = [];

  // Nur im Kernraum (Italien bis Karthago), nicht auf der erweiterten Karte
  for (let row = MAP_BOUNDS.CORE_ROW_0 + margin; row < Math.min(rows, MAP_BOUNDS.CORE_ROW_0 + MAP_BOUNDS.CORE_ROWS) - margin; row++) {
    for (let col = MAP_BOUNDS.CORE_COL_0 + margin; col < MAP_BOUNDS.CORE_COL_0 + MAP_BOUNDS.CORE_COLS - margin; col++) {
      if (!mapGrid.isPassable(col, row, 'land')) continue;
      const idx = row * cols + col;
      if (mapGrid.terrain[idx] === TERRAIN_ID.MOUNTAIN_PASS) continue;
      if (mapGrid.isNorthAfrica && mapGrid.isNorthAfrica[idx]) continue;
      if (mapGrid.isFrontier?.[idx]) continue;
      if (reachableLand && !reachableLand[idx]) continue;

      if (!satisfiesMinDistance(col, row, anchors, minCityDist)) continue;
      if (avoidPositions.length > 0 && !satisfiesMinDistance(col, row, avoidPositions, minAvoidDist)) {
        continue;
      }
      if (excludePos) {
        const odx = col - excludePos.col;
        const ody = row - excludePos.row;
        if (odx * odx + ody * ody < minOldDistSq) continue;
      }

      const { z } = mapGrid.gridToWorld(col, row);
      const inFog = !fogArray || fogArray[idx] !== 2;

      if (z <= NORTH_ZONE_Z) {
        if (inFog) north.push({ col, row, zone: 'north' });
        else northVisibleFallback.push({ col, row, zone: 'north' });
      } else if (z >= SOUTH_ZONE_Z) {
        if (inFog) south.push({ col, row, zone: 'south' });
        else southVisibleFallback.push({ col, row, zone: 'south' });
      }
    }
  }

  const finalNorth = north.length > 0 ? north : northVisibleFallback;
  const finalSouth = south.length > 0 ? south : southVisibleFallback;

  if (
    finalNorth.length === 0 &&
    finalSouth.length === 0 &&
    minCityDist > DYNAMIC_SPAWN_CONFIG.BARBARIAN_MIN_CITY_DIST_FALLBACK
  ) {
    return findBarbarianCampCandidates(mapGrid, {
      ...options,
      minCityDist: DYNAMIC_SPAWN_CONFIG.BARBARIAN_MIN_CITY_DIST_FALLBACK,
    });
  }

  return { north: finalNorth, south: finalSouth };
}

/**
 * Wählt deterministisch über `prng` eine faire Position für das Barbaren-Lager
 * (~70 % Norditalien/Alpenvorland, ~30 % tiefes Süditalien/Bergland).
 *
 * @param {import('./mapGrid.js').MapGrid} mapGrid
 * @param {import('../core/prng.js').SeededPRNG} prng
 * @param {object} [options]
 * @param {number} [options.minCityDist]
 * @param {{ col: number, row: number } | null} [options.excludePos]
 * @param {number} [options.minOldDist]
 * @param {Array<{ col: number, row: number }>} [options.avoidPositions]
 * @param {number} [options.minAvoidDist]
 * @param {Uint8Array | null} [options.fogArray]
 * @returns {{ col: number, row: number, zone: 'north' | 'south' } | null}
 */
export function pickDynamicBarbarianCamp(mapGrid, prng, options = {}) {
  const { north, south } = findBarbarianCampCandidates(mapGrid, options);
  if (north.length === 0 && south.length === 0) return null;

  const preferNorth = prng.nextFloat() < DYNAMIC_SPAWN_CONFIG.BARBARIAN_NORTH_WEIGHT;
  /** @type {Array<{ col: number, row: number, zone: 'north' | 'south' }>} */
  const pool =
    preferNorth
      ? north.length > 0
        ? north
        : south
      : south.length > 0
        ? south
        : north;

  const idx = prng.nextInt(0, pool.length - 1);
  return pool[idx];
}
