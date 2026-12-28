// @ts-check

import { FRONTIER_FACTIONS } from '../gameplay/diplomacyModule.js';
import { TERRAIN_ID } from '../map/terrainTypes.js';

/**
 * Reine 2D-Logik für den zweistufigen Kriegsnebel (Fog of War).
 *
 * Architektur- & Performance-Garantien:
 * - Speichert den Zustand pro Fraktion strikt unter state.factions[factionId].fogOfWar
 *   als flaches Uint8Array(cols * rows) (1:1 zur 2D-Karte aus Schritt 2B).
 * - Dirty-Flag-Update im Basis-Tick: Neuberechnung erfolgt NUR bei Initialisierung,
 *   bei unit.movedTile === true oder explizitem fogDirty === true (sonst ~0 ms).
 * - Zero-GC in Basis-Ticks und recomputeFog() (klassische for-Schleifen, keine Allokationen).
 */

export const FOG_UNEXPLORED = 0;
export const FOG_EXPLORED = 1;
export const FOG_VISIBLE = 2;

export const ROME_CITY_VISION_RADIUS = 9;

/** Breite (Felder) des von Anfang an bekannten Meeresstreifens vor Italiens Küste. */
export const ITALY_COAST_SEA_RADIUS = 4;
/** Saum um das eigene Reich, der ebenfalls ohne Nebel ist */
export const REALM_FOG_MARGIN = 2;
/** Breite (Felder), über die der Streifen optisch ins Pergament ausläuft (nur Darstellung). */
export const ITALY_COAST_FADE_WIDTH = 4;

const coastDistanceCache = new WeakMap();

/** Deterministisches Rauschen [-1..1], damit der Rand organisch statt wie ein Lineal verläuft. */
function coastNoise(col, row) {
  const x = col / 6;
  const y = row / 6;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = (x - ix) * (x - ix) * (3 - 2 * (x - ix));
  const fy = (y - iy) * (y - iy) * (3 - 2 * (y - iy));
  const h = (a, b) => {
    let n = Math.imul(a, 374761393) ^ Math.imul(b, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const top = h(ix, iy) + (h(ix + 1, iy) - h(ix, iy)) * fx;
  const bottom = h(ix, iy + 1) + (h(ix + 1, iy + 1) - h(ix, iy + 1)) * fx;
  return (top + (bottom - top) * fy) * 2 - 1;
}

/**
 * Abstand jedes Meeresfelds zur italienischen Küste (leicht verrauscht), einmal je Karte berechnet.
 * Land und Felder außerhalb von Streifen + Auslauf bleiben Infinity.
 * @param {import('../map/mapGrid.js').MapGrid} mapGrid
 * @returns {Float32Array}
 */
export function getItalyCoastSeaDistance(mapGrid) {
  let dist = coastDistanceCache.get(mapGrid);
  if (dist) return dist;

  const { cols, rows, terrain, isItalyPeninsula } = mapGrid;
  dist = new Float32Array(cols * rows).fill(Infinity);
  const reach = ITALY_COAST_SEA_RADIUS + ITALY_COAST_FADE_WIDTH + 2;

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const idx = row * cols + col;
      if (terrain[idx] !== TERRAIN_ID.COASTAL_SEA && terrain[idx] !== TERRAIN_ID.DEEP_SEA) continue;
      let bestSq = Infinity;
      for (let r = Math.max(0, row - reach); r <= Math.min(rows - 1, row + reach); r++) {
        for (let c = Math.max(0, col - reach); c <= Math.min(cols - 1, col + reach); c++) {
          if (isItalyPeninsula[r * cols + c] !== 1) continue;
          const dSq = (c - col) * (c - col) + (r - row) * (r - row);
          if (dSq < bestSq) bestSq = dSq;
        }
      }
      if (bestSq <= reach * reach) dist[idx] = Math.sqrt(bestSq) + coastNoise(col, row) * 1.3;
    }
  }
  coastDistanceCache.set(mapGrid, dist);
  return dist;
}

/** @type {FogOfWarModule | null} */
let activeFogModule = null;

/**
 * @typedef {object} StaticVisionSource
 * @property {string} id
 * @property {number} col
 * @property {number} row
 * @property {number} visionRadius
 *
 * @typedef {object} FactionFogState
 * @property {string} factionId
 * @property {number} cols
 * @property {number} rows
 * @property {Uint8Array} grid
 * @property {number} updateCount
 * @property {number} version
 * @property {boolean} renderDirty
 * @property {boolean} fogDirty
 * @property {Array<StaticVisionSource>} staticSources
 */

export class FogOfWarModule {
  /**
   * @param {object} params
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../map/mapGrid.js').MapGrid} params.mapGrid
   * @param {import('../units/unitsModule.js').UnitsModule} params.unitsModule
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   */
  constructor({ gameState, mapGrid, unitsModule, eventBus }) {
    this._gameState = gameState;
    this._mapGrid = mapGrid;
    this._unitsModule = unitsModule;
    this._eventBus = eventBus;

    /** Stabile Liste registrierter Fraktions-IDs (keine Object.keys()-Allokation im Basis-Tick) */
    /** @type {string[]} */
    this._factionIds = [];

    activeFogModule = this;

    // Fraktion 'rome' initialisieren inkl. fester Sichtquellen an Rom & Ostia
    const romePoi = mapGrid.getPoi('rome');
    const ostiaPoi = mapGrid.getPoi('ostiaPort');
    /** @type {StaticVisionSource[]} */
    const romeStaticSources = [];
    if (romePoi) {
      romeStaticSources.push({
        id: 'rome',
        col: romePoi.col,
        row: romePoi.row,
        visionRadius: ROME_CITY_VISION_RADIUS,
      });
    }
    if (ostiaPoi) {
      romeStaticSources.push({
        id: 'ostiaPort',
        col: ostiaPoi.col,
        row: ostiaPoi.row,
        visionRadius: 5,
      });
    }

    this.initFaction('rome', romeStaticSources);
    this._applyInitialItalyExplored('rome');

    // KI-Fraktionen (Karthago sowie italische Rivalen) mit ihren Städten initialisieren
    const aiFactions = ['carthage', 'etruscans', 'samnites', 'magna_graecia', ...FRONTIER_FACTIONS];
    for (let f = 0; f < aiFactions.length; f++) {
      const fId = aiFactions[f];
      if (!this._gameState.factions[fId]) continue;
      const factionCities = typeof mapGrid.getCitiesByFaction === 'function'
        ? mapGrid.getCitiesByFaction(fId)
        : [];
      /** @type {StaticVisionSource[]} */
      const staticSources = factionCities.map((c) => ({
        id: c.id,
        col: c.col,
        row: c.row,
        visionRadius: c.type === 'capital' ? 8 : 5,
      }));
      this.initFaction(fId, staticSources);
      this.recomputeFog(fId, { isInitial: true });
    }

    // Initialer Sicht-Pass für Rom (markiert Start-Sichtbarkeit ohne runtime updateCount hochzuzählen)
    this.recomputeFog('rome', { isInitial: true });

    this._bindEvents();
  }

  /**
   * Initialisiert alle Land-Tiles der italienischen Halbinsel (ohne Inseln, Nordafrika &
   * Alpenhinterland) direkt als FOG_EXPLORED (1) für Rom (Kampagnen-Start 500 v. Chr.),
   * dazu einen Streifen Meer vor der Küste (bekannt, aber nicht beobachtet).
   * @param {string} factionId
   */
  _applyInitialItalyExplored(factionId) {
    if (factionId !== 'rome') return;
    const fog = this._getFactionFog(factionId);
    const italyMask = this._mapGrid?.isItalyPeninsula;
    if (!fog || !italyMask) return;
    const grid = fog.grid;
    const len = Math.min(grid.length, italyMask.length);
    const seaDistance = getItalyCoastSeaDistance(this._mapGrid);
    for (let i = 0; i < len; i++) {
      const known = italyMask[i] === 1 || seaDistance[i] <= ITALY_COAST_SEA_RADIUS;
      if (known && grid[i] === FOG_UNEXPLORED) {
        grid[i] = FOG_EXPLORED;
      }
    }
  }

  /**
   * Legt die FogOfWar-Struktur unter gameState.factions[factionId].fogOfWar an.
   * @param {string} factionId
   * @param {StaticVisionSource[]} [staticSources=[]]
   * @returns {FactionFogState}
   */
  initFaction(factionId, staticSources = []) {
    if (!this._gameState.factions[factionId]) {
      this._gameState.factions[factionId] = {
        id: factionId,
        name: factionId,
        fogOfWar: null,
      };
    }

    const cols = this._mapGrid.cols;
    const rows = this._mapGrid.rows;

    /** @type {FactionFogState} */
    const fogState = {
      factionId,
      cols,
      rows,
      grid: new Uint8Array(cols * rows),
      updateCount: 0,
      version: 0,
      renderDirty: true,
      fogDirty: false,
      staticSources: staticSources.slice(),
    };

    this._gameState.factions[factionId].fogOfWar = fogState;
    if (!this._factionIds.includes(factionId)) {
      this._factionIds.push(factionId);
    }
    return fogState;
  }

  _bindEvents() {
    // Wird NACH UnitsModule auf 'time:baseTick' registriert, sodass unit.movedTile bereits aktuell ist
    this._eventBus.on('time:baseTick', () => {
      this._onBaseTick();
    });

    // Bei Spawn oder Entfernen von Einheiten zur Laufzeit das Dirty-Flag der jeweiligen Fraktion setzen
    this._eventBus.on('units:spawned', ({ faction }) => {
      this.markFogDirty(faction);
    });
    this._eventBus.on('territory:updated', () => {
      this.markFogDirty('rome');
    });
    this._eventBus.on('units:removed', ({ faction }) => {
      this.markFogDirty(faction);
    });
  }

  /**
   * Setzt den Kriegsnebel einer Fraktion auf den Ausgangszustand zurück (nur aktuelle Sichtquellen).
   * @param {string} factionId
   */
  resetFactionFog(factionId) {
    const fog = this._getFactionFog(factionId);
    if (!fog) return false;
    fog.grid.fill(FOG_UNEXPLORED);
    this._applyInitialItalyExplored(factionId);
    fog.updateCount = 0;
    return this.recomputeFog(factionId, { isInitial: true });
  }

  /**
   * Markiert den Kriegsnebel einer Fraktion explizit zur Neuberechnung im nächsten Basis-Tick.
   * @param {string} factionId
   */
  markFogDirty(factionId) {
    const fog = this._getFactionFog(factionId);
    if (fog) {
      fog.fogDirty = true;
    }
  }

  /**
   * Fügt einer Fraktion eine statische Sichtquelle (z. B. neu eingenommene Stadt) hinzu.
   * @param {string} factionId
   * @param {StaticVisionSource} source
   */
  addStaticVisionSource(factionId, source) {
    const fog = this._getFactionFog(factionId);
    if (!fog || !source) return false;
    for (let i = 0; i < fog.staticSources.length; i++) {
      if (fog.staticSources[i].id === source.id) {
        fog.staticSources[i] = source;
        fog.fogDirty = true;
        return true;
      }
    }
    fog.staticSources.push(source);
    fog.fogDirty = true;
    return true;
  }

  /**
   * Entfernt eine statische Sichtquelle einer Fraktion (z. B. nach Verlust/Aufstand einer Stadt).
   * @param {string} factionId
   * @param {string} sourceId
   */
  removeStaticVisionSource(factionId, sourceId) {
    const fog = this._getFactionFog(factionId);
    if (!fog) return false;
    for (let i = 0; i < fog.staticSources.length; i++) {
      if (fog.staticSources[i].id === sourceId) {
        fog.staticSources.splice(i, 1);
        fog.fogDirty = true;
        return true;
      }
    }
    return false;
  }

  /**
   * @param {string} factionId
   * @returns {FactionFogState | null}
   */
  _getFactionFog(factionId) {
    const faction = this._gameState.factions[factionId];
    return faction && faction.fogOfWar ? faction.fogOfWar : null;
  }

  /**
   * Dirty-Flag-Prüfung im Basis-Tick (zero-GC, klassische for-Schleifen).
   * Kostet bei stehenden Einheiten praktisch 0 ms und erhöht updateCount nicht.
   */
  _onBaseTick() {
    const factionIds = this._factionIds;
    const fCount = factionIds.length;
    const units = this._unitsModule.getAllUnits();
    const uCount = units.length;

    for (let f = 0; f < fCount; f++) {
      const factionId = factionIds[f];
      const fog = this._getFactionFog(factionId);
      if (!fog) continue;

      let needsRecompute = fog.fogDirty;

      if (!needsRecompute) {
        for (let i = 0; i < uCount; i++) {
          const u = units[i];
          if (u.faction === factionId && (u.movedTile || u.fogDirty)) {
            needsRecompute = true;
            break;
          }
        }
      }

      if (needsRecompute) {
        this.recomputeFog(factionId);
        for (let i = 0; i < uCount; i++) {
          const u = units[i];
          if (u.faction === factionId && u.fogDirty) {
            u.fogDirty = false;
          }
        }
      }
    }
  }

  /**
   * Stempelt einen Integer-Sichtkreis (dx*dx + dy*dy <= r*r) auf FOG_VISIBLE (2).
   * @param {Uint8Array} grid
   * @param {number} cols
   * @param {number} rows
   * @param {number} centerCol
   * @param {number} centerRow
   * @param {number} radius
   */
  _stampVisionCircle(grid, cols, rows, centerCol, centerRow, radius) {
    const r = Math.max(0, Math.floor(radius));
    const rSq = r * r;

    const minCol = centerCol - r < 0 ? 0 : centerCol - r;
    const maxCol = centerCol + r >= cols ? cols - 1 : centerCol + r;
    const minRow = centerRow - r < 0 ? 0 : centerRow - r;
    const maxRow = centerRow + r >= rows ? rows - 1 : centerRow + r;

    for (let row = minRow; row <= maxRow; row++) {
      const dy = row - centerRow;
      const dySq = dy * dy;
      const rowOffset = row * cols;

      for (let col = minCol; col <= maxCol; col++) {
        const dx = col - centerCol;
        if (dx * dx + dySq <= rSq) {
          grid[rowOffset + col] = FOG_VISIBLE;
        }
      }
    }
  }

  /**
   * Reichsfelder samt schmalem Saum (Gebirge, Küstengewässer), je Grenzstand gecacht.
   * @returns {Uint8Array | null}
   */
  _getRealmMask(factionId, cols, rows) {
    const territory = this._gameState.map?.territory;
    if (!territory?.ownerGrid) return null;
    if (this._realmMaskSource === territory) return this._realmMask;
    const code = territory.factionIds.indexOf(factionId) + 1;
    const mask = new Uint8Array(cols * rows);
    for (let i = 0; code > 0 && i < mask.length; i++) {
      if (territory.ownerGrid[i] === code) {
        this._stampVisionCircle(mask, cols, rows, i % cols, Math.floor(i / cols), REALM_FOG_MARGIN);
      }
    }
    this._realmMaskSource = territory;
    this._realmMask = mask;
    return mask;
  }

  /**
   * Berechnet die Sichtbarkeit für factionId deterministisch neu (zero-GC):
   * 1. Alle Felder mit Wert 2 (VISIBLE) fallen auf 1 (EXPLORED) zurück; 0 bleibt 0, 1 bleibt 1.
   * 2. Alle aktiven Sichtquellen (eigene Städte + eigene Einheiten) setzen ihren Radius auf 2 (VISIBLE).
   * 3. Aktualisiert updateCount, version und renderDirty (für den 3D-Renderer in Schritt 4B).
   *
   * @param {string} factionId
   * @param {{ isInitial?: boolean }} [options]
   * @returns {boolean}
   */
  recomputeFog(factionId, { isInitial = false } = {}) {
    const fog = this._getFactionFog(factionId);
    if (!fog) return false;

    const grid = fog.grid;
    const cols = fog.cols;
    const rows = fog.rows;
    const len = grid.length;

    // 1) VISIBLE (2) -> EXPLORED (1); UNEXPLORED (0) bleibt 0, EXPLORED (1) bleibt 1
    for (let i = 0; i < len; i++) {
      if (grid[i] === FOG_VISIBLE) {
        grid[i] = FOG_EXPLORED;
      }
    }

    // 2a) Feste eigene Städte / POIs
    const statics = fog.staticSources;
    for (let i = 0; i < statics.length; i++) {
      const src = statics[i];
      this._stampVisionCircle(grid, cols, rows, src.col, src.row, src.visionRadius);
    }

    // 2a2) Das gesamte eigene Reichsgebiet liegt offen
    if (factionId === 'rome') {
      const realm = this._getRealmMask(factionId, cols, rows);
      if (realm) {
        for (let i = 0; i < len; i++) {
          if (realm[i]) grid[i] = FOG_VISIBLE;
        }
      }
    }

    // 2b) Alle eigenen Einheiten der Fraktion
    const units = this._unitsModule.getAllUnits();
    for (let i = 0; i < units.length; i++) {
      const unit = units[i];
      if (unit.faction !== factionId) continue;
      this._stampVisionCircle(
        grid,
        cols,
        rows,
        unit.currentTile.col,
        unit.currentTile.row,
        unit.visionRadius
      );
    }

    // 3) Dirty-Flags & Zähler aktualisieren
    fog.fogDirty = false;
    if (!isInitial) {
      fog.updateCount += 1;
    }
    fog.version += 1;
    fog.renderDirty = true;
    return true;
  }

  /**
   * Liefert den Sichtzustand (0 = UNEXPLORED, 1 = EXPLORED, 2 = VISIBLE).
   * @param {string} factionId
   * @param {number} col
   * @param {number} row
   * @returns {0 | 1 | 2}
   */
  getFogState(factionId, col, row) {
    const fog = this._getFactionFog(factionId);
    if (!fog) return FOG_UNEXPLORED;
    if (col < 0 || col >= fog.cols || row < 0 || row >= fog.rows) {
      return FOG_UNEXPLORED;
    }
    return /** @type {0 | 1 | 2} */ (fog.grid[row * fog.cols + col]);
  }

  /**
   * @param {string} factionId
   * @param {number} col
   * @param {number} row
   * @returns {boolean}
   */
  isTileExplored(factionId, col, row) {
    return this.getFogState(factionId, col, row) >= FOG_EXPLORED;
  }

  /**
   * @param {string} factionId
   * @param {number} col
   * @param {number} row
   * @returns {boolean}
   */
  isTileVisible(factionId, col, row) {
    return this.getFogState(factionId, col, row) === FOG_VISIBLE;
  }

  /**
   * Prüft, ob eine Einheit für viewerFactionId sichtbar ist:
   * - Eigene Einheiten sind immer sichtbar.
   * - Fremde Einheiten (z. B. Piraten, Barbaren) sind NUR sichtbar, wenn ihr currentTile === FOG_VISIBLE (2).
   *
   * @param {{ faction: string, currentTile: { col: number, row: number } } | null | undefined} unit
   * @param {string} viewerFactionId
   * @returns {boolean}
   */
  isUnitVisibleToFaction(unit, viewerFactionId) {
    if (!unit || !unit.currentTile) return false;
    if (unit.faction === viewerFactionId) return true;
    return this.getFogState(viewerFactionId, unit.currentTile.col, unit.currentTile.row) === FOG_VISIBLE;
  }

  /**
   * Berechnet kompakte Statistiken für Inspector & Tests.
   * @param {string} factionId
   */
  getFogStats(factionId) {
    const fog = this._getFactionFog(factionId);
    if (!fog) {
      return {
        unexplored: 0,
        explored: 0,
        visible: 0,
        total: 0,
        exploredPercent: 0,
        visiblePercent: 0,
        updateCount: 0,
      };
    }

    const grid = fog.grid;
    const total = grid.length;
    let unexplored = 0;
    let explored = 0;
    let visible = 0;

    for (let i = 0; i < total; i++) {
      const v = grid[i];
      if (v === FOG_VISIBLE) {
        visible += 1;
      } else if (v === FOG_EXPLORED) {
        explored += 1;
      } else {
        unexplored += 1;
      }
    }

    const totalExplored = explored + visible;
    return {
      unexplored,
      explored,
      visible,
      total,
      exploredPercent: total > 0 ? (totalExplored / total) * 100 : 0,
      visiblePercent: total > 0 ? (visible / total) * 100 : 0,
      updateCount: fog.updateCount,
    };
  }
}

/**
 * Exportierte Hilfsfunktionen auf Modul-Ebene (delegieren an die aktive FogOfWarModule-Instanz).
 */

/**
 * @param {string} factionId
 * @param {number} col
 * @param {number} row
 */
export function getFogState(factionId, col, row) {
  return activeFogModule ? activeFogModule.getFogState(factionId, col, row) : FOG_UNEXPLORED;
}

/**
 * @param {string} factionId
 * @param {number} col
 * @param {number} row
 */
export function isTileExplored(factionId, col, row) {
  return activeFogModule ? activeFogModule.isTileExplored(factionId, col, row) : false;
}

/**
 * @param {string} factionId
 * @param {number} col
 * @param {number} row
 */
export function isTileVisible(factionId, col, row) {
  return activeFogModule ? activeFogModule.isTileVisible(factionId, col, row) : false;
}

/**
 * @param {{ faction: string, currentTile: { col: number, row: number } } | null | undefined} unit
 * @param {string} viewerFactionId
 */
export function isUnitVisibleToFaction(unit, viewerFactionId) {
  return activeFogModule ? activeFogModule.isUnitVisibleToFaction(unit, viewerFactionId) : false;
}

/**
 * @param {string} factionId
 */
export function getFogStats(factionId) {
  return activeFogModule
    ? activeFogModule.getFogStats(factionId)
    : {
        unexplored: 0,
        explored: 0,
        visible: 0,
        total: 0,
        exploredPercent: 0,
        visiblePercent: 0,
        updateCount: 0,
      };
}

/**
 * @param {string} factionId
 */
export function recomputeFog(factionId) {
  return activeFogModule ? activeFogModule.recomputeFog(factionId) : false;
}

/**
 * @param {string} factionId
 */
export function markFogDirty(factionId) {
  if (activeFogModule) {
    activeFogModule.markFogDirty(factionId);
  }
}
