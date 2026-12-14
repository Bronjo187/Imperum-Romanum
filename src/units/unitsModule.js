// @ts-check

import { TIME_CONFIG } from '../time/timeConfig.js';
import { INITIAL_UNIT_SPAWNS, SHIP_CLASSES, UNIT_TYPES } from './unitTypes.js';
import { findPathAStar } from './pathfinding.js';
import {
  computePatrolTileBudget,
  computePatrolZone,
  isTileInPatrolZone,
} from './patrolZone.js';

export { computePatrolTileBudget, computePatrolZone, isTileInPatrolZone };

/** @type {UnitsModule | null} */
let activeUnitsModule = null;

/**
 * Schätzt die verbleibende Reisezeit einer Einheit in Spieltagen anhand
 * der restlichen Wegpunkte und speedTilesPerDay.
 *
 * @param {import('./unitTypes.js').UnitEntity | null | undefined} unit
 * @returns {number}
 */
export function estimateEtaDays(unit) {
  if (
    !unit ||
    (unit.state !== 'moving' && unit.state !== 'patrolling' && unit.state !== 'intercepting') ||
    !unit.path ||
    unit.pathIndex >= unit.path.length
  ) {
    return 0;
  }
  if (unit.speedTilesPerDay <= 0) return Infinity;

  let totalDist = 0;
  let px = unit.currPos.x;
  let py = unit.currPos.y;
  const path = unit.path;
  const len = path.length;

  for (let i = unit.pathIndex; i < len; i++) {
    const wp = path[i];
    const dx = wp.col - px;
    const dy = wp.row - py;
    totalDist += Math.hypot(dx, dy);
    px = wp.col;
    py = wp.row;
  }

  return totalDist / unit.speedTilesPerDay;
}

/**
 * Einheiten-Modul (Schritt 3A: Reine 2D-Einheiten-Logik, gecachtes A*, Basis-Tick-Bewegung).
 *
 * Performance- & Determinismus-Garantien:
 * - Einheiten werden stabil aufsteigend nach ID gespeichert und iteriert.
 * - Keine Array-/Objekt-Allokationen in der Basis-Tick-Schleife (klassische for-Schleifen).
 * - A*-Wegfindung wird ausschließlich EINMALIG in issueMoveOrder() berechnet und gecacht.
 */
export class UnitsModule {
  /**
   * @param {object} params
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   * @param {import('../map/mapGrid.js').MapGrid} [params.mapGrid]
   * @param {boolean} [params.autoSpawn=true]
   */
  constructor({ gameState, eventBus, mapGrid = null, autoSpawn = true }) {
    this._gameState = gameState;
    this._eventBus = eventBus;
    /** @type {import('../map/mapGrid.js').MapGrid | null} */
    this._mapGrid = mapGrid;

    /** Stabil nach ID sortiertes Einheiten-Array (für zero-GC Basis-Tick-Iteration) */
    /** @type {Array<import('./unitTypes.js').UnitEntity>} */
    this._units = [];
    /** Schneller O(1)-Lookup per ID */
    /** @type {Map<number, import('./unitTypes.js').UnitEntity>} */
    this._unitsById = new Map();
    this._nextUnitId = 1;

    // Direkte Referenz im zentralen GameState (keine Kopie pro Frame)
    this._gameState.units.entities = this._units;

    activeUnitsModule = this;

    this._bindEvents();

    if (autoSpawn && this._mapGrid) {
      this.spawnInitialUnits();
    }
  }

  /**
   * Verknüpft das 2D-MapGrid (falls nachträglich übergeben).
   * @param {import('../map/mapGrid.js').MapGrid} mapGrid
   */
  setMapGrid(mapGrid) {
    this._mapGrid = mapGrid;
  }

  _bindEvents() {
    this._eventBus.on('time:baseTick', () => {
      this._onBaseTick();
    });

    this._eventBus.on('time:dayTick', () => {
      this._onDayTick();
    });

    this._eventBus.on('time:politicalTick', () => {
      this._onPoliticalTick();
    });
  }

  /**
   * Spawnt eine generische, datengetriebene Einheit auf einem validierten 2D-Tile.
   *
   * @param {object} spec
   * @param {number} [spec.id]
   * @param {string} spec.name
   * @param {string} [spec.faction='rome']
   * @param {import('./unitTypes.js').UnitAllegiance} [spec.allegiance='senate']
   * @param {import('./unitTypes.js').UnitTypeKey} spec.type
   * @param {import('./unitTypes.js').ShipClassKey} [spec.shipClass]
   * @param {number} [spec.shipCount]
   * @param {number} spec.col
   * @param {number} spec.row
   * @returns {import('./unitTypes.js').UnitEntity}
   */
  spawnUnit({ id, name, faction = 'rome', allegiance = 'senate', type, shipClass, shipCount, col, row }) {
    const template = UNIT_TYPES[type];
    if (!template) {
      throw new Error(`Unbekannter Einheitentyp: "${type}"`);
    }

    const tileCol = Math.round(col);
    const tileRow = Math.round(row);

    if (this._mapGrid && !this._mapGrid.isPassable(tileCol, tileRow, template.domain)) {
      throw new Error(
        `Ungültiger Spawn für "${name}" (${template.domain}) auf Tile (${tileCol}, ${tileRow})`
      );
    }

    /** @type {import('./unitTypes.js').ShipClassKey | null} */
    let resolvedShipClass = null;
    let resolvedShipCount = 0;
    let speedTilesPerDay = template.speedTilesPerDay;

    if (template.type === 'fleet') {
      const classKey = shipClass || template.defaultShipClass || 'trireme';
      const classSpec = SHIP_CLASSES[classKey];
      if (!classSpec) {
        throw new Error(`Unbekannte Schiffsklasse: "${classKey}"`);
      }
      resolvedShipClass = classSpec.key;
      resolvedShipCount = Math.max(1, Math.floor(Number.isFinite(shipCount) ? /** @type {number} */ (shipCount) : 1));
      speedTilesPerDay = classSpec.speedTilesPerDay;
    }

    const unitId = typeof id === 'number' ? id : this._nextUnitId;
    if (unitId >= this._nextUnitId) {
      this._nextUnitId = unitId + 1;
    }

    /** @type {import('./unitTypes.js').UnitEntity} */
    const unit = {
      id: unitId,
      name,
      faction,
      allegiance: allegiance === 'personal' ? 'personal' : 'senate',
      type: template.type,
      domain: template.domain,
      shipClass: resolvedShipClass,
      shipCount: resolvedShipCount,
      speedTilesPerDay,
      visionRadius: template.visionRadius,
      hp: template.maxHp,
      maxHp: template.maxHp,
      attack: template.attack,
      combatState: 'none',
      interceptTargetId: null,
      alive: true,
      nextRepathAtTick: 0,
      nextCombatAtTick: 0,
      lastTargetCol: -1,
      lastTargetRow: -1,
      prevPos: { x: tileCol, y: tileRow },
      currPos: { x: tileCol, y: tileRow },
      currentTile: { col: tileCol, row: tileRow },
      movedTile: false,
      path: [],
      pathIndex: 0,
      state: 'idle',
      patrolZone: null,
      patrolRoute: null,
    };

    this._unitsById.set(unit.id, unit);
    this._units.push(unit);
    // Stabile, deterministische Reihenfolge nach ID sicherstellen
    this._units.sort((a, b) => a.id - b.id);

    if (this._eventBus) {
      this._eventBus.emit('units:spawned', { unitId: unit.id, faction: unit.faction });
    }

    return unit;
  }

  /**
   * Entfernt eine besiegte oder abgeschlossene Einheit sauber aus der aktiven Liste
   * (stabile ID-Reihenfolge bleibt erhalten) und benachrichtigt den Kriegsnebel.
   * @param {number} unitId
   * @returns {boolean}
   */
  removeUnit(unitId) {
    const unit = this._unitsById.get(unitId);
    if (!unit) return false;

    unit.alive = false;
    unit.combatState = 'none';
    unit.interceptTargetId = null;
    unit.path.length = 0;
    unit.pathIndex = 0;
    unit.state = 'idle';

    this._unitsById.delete(unitId);
    for (let i = 0; i < this._units.length; i++) {
      if (this._units[i].id === unitId) {
        this._units.splice(i, 1);
        break;
      }
    }

    if (this._eventBus) {
      this._eventBus.emit('units:removed', { unitId: unit.id, faction: unit.faction, type: unit.type });
    }
    return true;
  }

  /**
   * Spawnt die 2 Start-Einheiten exakt auf den geprüften POIs aus Schritt 2B:
   * 1. Legio I Italica (id: 1, land) am POI "rome"
   * 2. Classis Tyrrhena (id: 2, sea) am POI "ostiaPort"
   */
  spawnInitialUnits() {
    if (!this._mapGrid) {
      throw new Error('UnitsModule.spawnInitialUnits() benötigt ein initialisiertes MapGrid.');
    }

    this._units.length = 0;
    this._unitsById.clear();
    this._nextUnitId = 1;

    for (let i = 0; i < INITIAL_UNIT_SPAWNS.length; i++) {
      const def = INITIAL_UNIT_SPAWNS[i];
      const poi = this._mapGrid.getPoi(def.poiId);
      if (!poi) {
        throw new Error(`Start-POI "${def.poiId}" für Einheit "${def.name}" nicht gefunden.`);
      }
      this.spawnUnit({
        id: def.id,
        name: def.name,
        faction: def.faction,
        type: def.type,
        shipClass: 'shipClass' in def ? def.shipClass : undefined,
        shipCount: 'shipCount' in def ? def.shipCount : undefined,
        col: poi.col,
        row: poi.row,
      });
    }
  }

  /**
   * Berechnet EINMALIG einen A*-Pfad, cacht ihn in unit.path und startet die Bewegung.
   * Bei Ablehnung ('impassable' | 'unreachable') bleibt die aktuelle Bewegung unverändert.
   *
   * @param {number} unitId
   * @param {number} targetCol
   * @param {number} targetRow
   * @returns {{ ok: true, unitId: number, pathLength: number, etaDays: number } | { ok: false, reason: 'not_found' | 'no_map' | 'impassable' | 'unreachable' }}
   */
  issueMoveOrder(unitId, targetCol, targetRow) {
    const unit = this._unitsById.get(unitId);
    if (!unit) {
      return { ok: false, reason: 'not_found' };
    }
    if (!this._mapGrid) {
      return { ok: false, reason: 'no_map' };
    }

    const result = findPathAStar(
      this._mapGrid,
      unit.currentTile.col,
      unit.currentTile.row,
      targetCol,
      targetRow,
      unit.domain
    );

    if (!result.ok) {
      return { ok: false, reason: result.reason };
    }

    if (result.path.length === 0) {
      unit.patrolZone = null;
      unit.interceptTargetId = null;
      unit.path.length = 0;
      unit.pathIndex = 0;
      unit.state = 'idle';
      return { ok: true, unitId: unit.id, pathLength: 0, etaDays: 0 };
    }

    unit.patrolZone = null;
    unit.interceptTargetId = null;
    unit.path = result.path;
    unit.pathIndex = 0;
    unit.state = 'moving';

    return {
      ok: true,
      unitId: unit.id,
      pathLength: result.path.length,
      etaDays: estimateEtaDays(unit),
    };
  }

  /**
   * Manuelle Verfolgung & Angriff auf eine feindliche Einheit derselben Domain (ATTACK_UNIT):
   * Löscht eine ggf. aktive patrolZone, setzt state = 'intercepting' und plant sofort per A*
   * den Kurs auf das aktuelle Tile des Ziels.
   *
   * @param {number} unitId
   * @param {number} targetUnitId
   */
  issueAttackUnitOrder(unitId, targetUnitId) {
    const unit = this._unitsById.get(unitId);
    const target = this._unitsById.get(targetUnitId);
    if (!unit || !unit.alive || !this._mapGrid) {
      return { ok: false, reason: 'not_found' };
    }
    if (!target || !target.alive) {
      return { ok: false, reason: 'target_not_found' };
    }
    if (target.faction === unit.faction) {
      return { ok: false, reason: 'not_hostile' };
    }
    if (target.domain !== unit.domain) {
      return { ok: false, reason: 'domain_mismatch' };
    }

    const result = findPathAStar(
      this._mapGrid,
      unit.currentTile.col,
      unit.currentTile.row,
      target.currentTile.col,
      target.currentTile.row,
      unit.domain
    );

    if (!result.ok) {
      return { ok: false, reason: result.reason };
    }

    unit.patrolZone = null;
    unit.interceptTargetId = target.id;
    unit.path = result.path;
    unit.pathIndex = 0;
    unit.state = 'intercepting';
    unit.lastTargetCol = target.currentTile.col;
    unit.lastTargetRow = target.currentTile.row;
    unit.nextRepathAtTick = 0;

    return {
      ok: true,
      unitId: unit.id,
      targetUnitId: target.id,
      pathLength: result.path.length,
      etaDays: estimateEtaDays(unit),
    };
  }

  /**
   * Plant einen A*-Abfangkurs für eine patrouillierende Einheit, ohne ihre bestehende
   * patrolZone zu löschen (wird von CampaignModule bei Feindkontakt in der Zone genutzt).
   *
   * @param {number} unitId
   * @param {number} targetCol
   * @param {number} targetRow
   * @param {number} targetUnitId
   */
  issueInterceptOrder(unitId, targetCol, targetRow, targetUnitId) {
    const unit = this._unitsById.get(unitId);
    if (!unit || !this._mapGrid) {
      return { ok: false, reason: 'not_found' };
    }

    const result = findPathAStar(
      this._mapGrid,
      unit.currentTile.col,
      unit.currentTile.row,
      targetCol,
      targetRow,
      unit.domain
    );

    if (!result.ok) {
      return { ok: false, reason: result.reason };
    }

    unit.interceptTargetId = targetUnitId;
    unit.path = result.path;
    unit.pathIndex = 0;
    unit.state = 'intercepting';
    unit.lastTargetCol = Math.round(targetCol);
    unit.lastTargetRow = Math.round(targetRow);
    return { ok: true, unitId: unit.id, pathLength: result.path.length };
  }

  /**
   * Führt eine Einheit nach beendetem Abfangmanöver sauber in ihre aktive Patrouillenzone zurück.
   * @param {number} unitId
   */
  resumePatrol(unitId) {
    const unit = this._unitsById.get(unitId);
    if (!unit || !this._mapGrid) return false;

    unit.interceptTargetId = null;
    const zone = unit.patrolZone;
    if (!zone || zone.waypoints.length === 0) {
      unit.path.length = 0;
      unit.pathIndex = 0;
      unit.state = 'idle';
      return false;
    }

    const wp = zone.waypoints[zone.waypointIndex % zone.waypoints.length];
    const res = findPathAStar(
      this._mapGrid,
      unit.currentTile.col,
      unit.currentTile.row,
      wp.col,
      wp.row,
      unit.domain
    );

    unit.state = 'patrolling';
    if (res.ok) {
      unit.path = res.path;
      unit.pathIndex = 0;
    } else {
      unit.path.length = 0;
      unit.pathIndex = 0;
    }
    return true;
  }

  /**
   * Weist einer See-Einheit eine dynamische BFS-Patrouillenzone zu und plant sofort
   * per A* den Weg zum ersten Patrouillen-Wegpunkt.
   *
   * @param {number} unitId
   * @param {number} centerCol
   * @param {number} centerRow
   * @returns {{ ok: true, unitId: number, tileBudget: number, tileCount: number, waypointCount: number } | { ok: false, reason: 'not_found' | 'no_map' | 'invalid_domain' | 'impassable' | 'unreachable' }}
   */
  issuePatrolZoneOrder(unitId, centerCol, centerRow) {
    const unit = this._unitsById.get(unitId);
    if (!unit) {
      return { ok: false, reason: 'not_found' };
    }
    if (!this._mapGrid) {
      return { ok: false, reason: 'no_map' };
    }
    if (unit.domain !== 'sea') {
      return { ok: false, reason: 'invalid_domain' };
    }

    const tileBudget = computePatrolTileBudget(unit.shipClass || 'trireme', unit.shipCount || 1);
    const zoneRes = computePatrolZone(this._mapGrid, centerCol, centerRow, tileBudget);
    if (!zoneRes.ok) {
      return { ok: false, reason: zoneRes.reason };
    }

    const zone = zoneRes.zone;
    const waypoints = zone.waypoints;
    if (waypoints.length === 0) {
      return { ok: false, reason: 'impassable' };
    }

    let firstWpIndex = 0;
    if (
      waypoints.length > 1 &&
      unit.currentTile.col === waypoints[0].col &&
      unit.currentTile.row === waypoints[0].row
    ) {
      firstWpIndex = 1;
    }

    const targetWp = waypoints[firstWpIndex];
    const pathRes = findPathAStar(
      this._mapGrid,
      unit.currentTile.col,
      unit.currentTile.row,
      targetWp.col,
      targetWp.row,
      'sea'
    );
    if (!pathRes.ok) {
      return { ok: false, reason: pathRes.reason };
    }

    zone.waypointIndex = firstWpIndex;
    unit.patrolZone = zone;
    unit.interceptTargetId = null;
    unit.path = pathRes.path;
    unit.pathIndex = 0;
    unit.state = 'patrolling';

    return {
      ok: true,
      unitId: unit.id,
      tileBudget: zone.tileBudget,
      tileCount: zone.tiles.length,
      waypointCount: waypoints.length,
    };
  }

  /**
   * Bricht den laufenden Befehl (inkl. aktiver Patrouillenzone) sauber ab.
   * @param {number} unitId
   * @returns {boolean}
   */
  cancelOrder(unitId) {
    const unit = this._unitsById.get(unitId);
    if (!unit) return false;
    unit.path.length = 0;
    unit.pathIndex = 0;
    unit.state = 'idle';
    unit.patrolZone = null;
    unit.patrolRoute = null;
    unit.interceptTargetId = null;
    unit.lastTargetCol = -1;
    unit.lastTargetRow = -1;
    return true;
  }

  /**
   * Passt Schiffsklasse und/oder Schiffsanzahl einer See-Einheit an (z. B. für Inspector-Tests)
   * und aktualisiert speedTilesPerDay sowie ggf. eine bereits aktive Patrouillenzone.
   *
   * @param {number} unitId
   * @param {{ shipClass?: import('./unitTypes.js').ShipClassKey, shipCount?: number }} config
   */
  setFleetConfig(unitId, { shipClass, shipCount } = {}) {
    const unit = this._unitsById.get(unitId);
    if (!unit || unit.domain !== 'sea') {
      return { ok: false, reason: 'invalid_unit' };
    }

    if (shipClass) {
      const spec = SHIP_CLASSES[shipClass];
      if (!spec) {
        return { ok: false, reason: 'invalid_ship_class' };
      }
      unit.shipClass = spec.key;
      unit.speedTilesPerDay = spec.speedTilesPerDay;
    }

    if (typeof shipCount === 'number' && Number.isFinite(shipCount)) {
      unit.shipCount = Math.max(1, Math.min(20, Math.floor(shipCount)));
    }

    // Falls bereits eine Patrouillenzone aktiv ist: mit neuem Budget sofort neu berechnen
    if (unit.state === 'patrolling' && unit.patrolZone) {
      const center = unit.patrolZone.center;
      this.issuePatrolZoneOrder(unit.id, center.col, center.row);
    }

    return {
      ok: true,
      unitId: unit.id,
      shipClass: unit.shipClass,
      shipCount: unit.shipCount,
      tileBudget: computePatrolTileBudget(unit.shipClass || 'trireme', unit.shipCount || 1),
    };
  }

  /**
   * @param {number} unitId
   * @returns {import('./unitTypes.js').UnitEntity | null}
   */
  getUnitById(unitId) {
    return this._unitsById.get(unitId) || null;
  }

  /**
   * Liefert alle Einheiten in stabiler, deterministischer ID-Reihenfolge.
   * @returns {Array<import('./unitTypes.js').UnitEntity>}
   */
  getAllUnits() {
    return this._units;
  }

  /**
   * @param {import('./unitTypes.js').UnitEntity | number} unitOrId
   * @returns {number}
   */
  estimateEtaDays(unitOrId) {
    const unit = typeof unitOrId === 'number' ? this.getUnitById(unitOrId) : unitOrId;
    return estimateEtaDays(unit);
  }

  /**
   * Deterministischer Basis-Tick (0.1s fix; 10 Basis-Ticks = 1 Spieltag).
   * STRIKT ZERO-GC: klassische for-Schleife, keine Array-/Objekt-Allokationen.
   */
  _onBaseTick() {
    this._gameState.units.baseTicksProcessed += 1;

    const units = this._units;
    const count = units.length;
    const ticksPerDay = TIME_CONFIG.BASE_TICKS_PER_DAY;

    for (let i = 0; i < count; i++) {
      const unit = units[i];

      // 1) Vor dem Schritt: prevPos sichern & movedTile-Dirty-Flag zurücksetzen
      unit.prevPos.x = unit.currPos.x;
      unit.prevPos.y = unit.currPos.y;
      unit.movedTile = false;

      // Im aktiven Gefecht oder bei besiegten Einheiten pausiert die Bewegung sauber
      if (!unit.alive || unit.combatState === 'fighting') continue;

      // 2) Bewegung nur im Zustand 'moving', 'patrolling' oder 'intercepting'
      const isMoving = unit.state === 'moving';
      const isPatrolling = unit.state === 'patrolling';
      const isIntercepting = unit.state === 'intercepting';
      if (!isMoving && !isPatrolling && !isIntercepting) continue;

      const path = unit.path;
      const pathLen = path.length;
      if (pathLen === 0 || unit.pathIndex >= pathLen) {
        if (isPatrolling) {
          this._advancePatrolLeg(unit);
        } else if (isMoving) {
          unit.path.length = 0;
          unit.pathIndex = 0;
          unit.state = 'idle';
        }
        continue;
      }

      let remaining = unit.speedTilesPerDay / ticksPerDay;

      while (remaining > 1e-9 && unit.pathIndex < pathLen) {
        const wp = path[unit.pathIndex];
        const dx = wp.col - unit.currPos.x;
        const dy = wp.row - unit.currPos.y;
        const dist = Math.hypot(dx, dy);

        if (dist <= remaining + 1e-9) {
          // Wegpunkt erreicht -> verbleibende Rest-Distanz sauber für das nächste Segment nutzen
          unit.currPos.x = wp.col;
          unit.currPos.y = wp.row;
          remaining -= dist;
          unit.pathIndex += 1;
        } else {
          const ratio = remaining / dist;
          unit.currPos.x += dx * ratio;
          unit.currPos.y += dy * ratio;
          remaining = 0;
        }
      }

      // 3) Letzter Wegpunkt erreicht -> exakt auf Ziel snappen
      const reachedEnd = unit.pathIndex >= pathLen;
      if (reachedEnd) {
        const lastWp = path[pathLen - 1];
        unit.currPos.x = lastWp.col;
        unit.currPos.y = lastWp.row;
      }

      // 4) Integer-Tile-Wechsel prüfen & movedTile-Dirty-Flag setzen (Vorbereitung für Schritt 4 Kriegsnebel)
      const newCol = Math.round(unit.currPos.x);
      const newRow = Math.round(unit.currPos.y);
      if (newCol !== unit.currentTile.col || newRow !== unit.currentTile.row) {
        unit.currentTile.col = newCol;
        unit.currentTile.row = newRow;
        unit.movedTile = true;
      }

      // 5) Abschluss: 'moving' -> 'idle', 'patrolling' -> nächste Etappe, 'intercepting' -> Pfad leeren (CampaignModule übernimmt)
      if (reachedEnd) {
        if (isPatrolling) {
          this._advancePatrolLeg(unit);
        } else if (isIntercepting) {
          unit.path.length = 0;
          unit.pathIndex = 0;
        } else {
          unit.path.length = 0;
          unit.pathIndex = 0;
          unit.state = 'idle';
        }
      }
    }
  }

  /**
   * Schaltet eine patrouillierende Flottille deterministisch auf den nächsten Wegpunkt
   * ihrer Patrouillenzone weiter und berechnet einmalig per A* den neuen Pfad.
   * @param {import('./unitTypes.js').UnitEntity} unit
   */
  _advancePatrolLeg(unit) {
    const zone = unit.patrolZone;
    if (!this._mapGrid || !zone || zone.waypoints.length === 0) {
      unit.path.length = 0;
      unit.pathIndex = 0;
      unit.state = 'idle';
      return;
    }

    const wpCount = zone.waypoints.length;
    const nextIdx = (zone.waypointIndex + 1) % wpCount;
    zone.waypointIndex = nextIdx;
    const nextWp = zone.waypoints[nextIdx];

    const res = findPathAStar(
      this._mapGrid,
      unit.currentTile.col,
      unit.currentTile.row,
      nextWp.col,
      nextWp.row,
      unit.domain
    );

    if (!res.ok || res.path.length === 0) {
      unit.path.length = 0;
      unit.pathIndex = 0;
      if (wpCount <= 1) {
        unit.state = 'idle';
      }
      return;
    }

    unit.path = res.path;
    unit.pathIndex = 0;
  }

  _onDayTick() {
    this._gameState.units.dayTicksProcessed += 1;
  }

  _onPoliticalTick() {
    this._gameState.units.politicalTicksProcessed += 1;
  }

  /**
   * Kontinuierlicher Simulationsschritt (wird von der Engine NUR bei gameDeltaTime > 0 aufgerufen).
   * @param {number} gameDeltaTime
   */
  updateSimulation(gameDeltaTime) {
    if (gameDeltaTime <= 0) return;
    this._gameState.units.lastSimDelta = gameDeltaTime;
    this._gameState.units.accumulatedSimTime += gameDeltaTime;
  }
}

/**
 * Exportierte Hilfsfunktionen auf Modul-Ebene (delegieren an die aktive UnitsModule-Instanz).
 */

/**
 * @param {number} unitId
 * @param {number} targetCol
 * @param {number} targetRow
 */
export function issueMoveOrder(unitId, targetCol, targetRow) {
  if (!activeUnitsModule) {
    return { ok: false, reason: /** @type {const} */ ('no_map') };
  }
  return activeUnitsModule.issueMoveOrder(unitId, targetCol, targetRow);
}

/** @param {number} unitId */
export function cancelOrder(unitId) {
  if (!activeUnitsModule) return false;
  return activeUnitsModule.cancelOrder(unitId);
}

/** @param {number} unitId */
export function getUnitById(unitId) {
  if (!activeUnitsModule) return null;
  return activeUnitsModule.getUnitById(unitId);
}

export function getAllUnits() {
  if (!activeUnitsModule) return [];
  return activeUnitsModule.getAllUnits();
}
