// @ts-check

import { computePatrolTileBudget, computePatrolZone } from './patrolZone.js';

const CLICK_THRESHOLD_PX = 5;

/**
 * Einheiten-Maus- & Tastatur-Steuerung (läuft über realDeltaTime — funktioniert
 * im Pause-Modus genauso direkt wie bei laufender Zeit).
 *
 * Strikte Architektur-Regel:
 * - Manipuliert niemals unit.path oder unit.patrolZone direkt, sondern schickt jede
 *   Spieler-Aktion ausschließlich über commandDispatcher.dispatch(cmd).
 * - Unterscheidet strikt zwischen Drag (>= 5 px = Kamera) und Klick (< 5 px = Auswahl/Befehl).
 * - Interaktiver Patrouillen-Platzierungsmodus (Taste P) mit tile-gecachter Live-Vorschau.
 */
export class UnitInput {
  /**
   * @param {object} params
   * @param {HTMLCanvasElement} params.canvas
   * @param {import('../core/commandDispatcher.js').CommandDispatcher} params.commandDispatcher
   * @param {import('./unitsModule.js').UnitsModule} params.unitsModule
   * @param {import('./unitRenderer.js').UnitRenderer} params.unitRenderer
   * @param {import('./patrolRenderer.js').PatrolRenderer} params.patrolRenderer
   * @param {import('../map/mapModule.js').MapModule} params.mapModule
   * @param {import('../fog/fogOfWar.js').FogOfWarModule | null} [params.fogOfWar]
   * @param {import('../fog/fogRenderer.js').FogRenderer | null} [params.fogRenderer]
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   */
  constructor({
    canvas,
    commandDispatcher,
    unitsModule,
    unitRenderer,
    patrolRenderer,
    mapModule,
    fogOfWar = null,
    fogRenderer = null,
    gameState,
    eventBus,
  }) {
    this._canvas = canvas;
    this._dispatcher = commandDispatcher;
    this._unitsModule = unitsModule;
    this._unitRenderer = unitRenderer;
    this._patrolRenderer = patrolRenderer;
    this._mapModule = mapModule;
    this._mapRenderer3D = mapModule.renderer3D;
    this._mapGrid = mapModule.grid;
    this._fogOfWar = fogOfWar;
    this._fogRenderer = fogRenderer;
    this._gameState = gameState;
    this._eventBus = eventBus;

    /** @type {number | null} */
    this._selectedUnitId = null;

    /** Interaktiver Patrouillen-Platzierungsmodus */
    this._patrolPlacementMode = false;
    this._lastPreviewCol = -9999;
    this._lastPreviewRow = -9999;

    this._pointerActive = false;
    this._downButton = -1;
    this._downShift = false;
    this._downX = 0;
    this._downY = 0;
    this._maxDragDist = 0;

    this._boundPointerDown = this._onPointerDown.bind(this);
    this._boundPointerMove = this._onPointerMove.bind(this);
    this._boundPointerUp = this._onPointerUp.bind(this);
    this._boundPointerLeave = this._onPointerLeave.bind(this);
    this._boundKeyDown = this._onKeyDown.bind(this);

    this._attached = false;

    // Falls eine ausgewählte Einheit versenkt/besiegt wird: aktiven Patrouillen-Platzierungsmodus sofort beenden
    this._eventBus.on('units:removed', ({ unitId }) => {
      if (this._selectedUnitId === unitId && this._patrolPlacementMode) {
        this.setPatrolPlacementMode(false);
      }
    });
  }

  attach() {
    if (this._attached) return;
    this._canvas.addEventListener('pointerdown', this._boundPointerDown);
    this._canvas.addEventListener('pointermove', this._boundPointerMove);
    this._canvas.addEventListener('pointerup', this._boundPointerUp);
    this._canvas.addEventListener('pointerleave', this._boundPointerLeave);
    window.addEventListener('keydown', this._boundKeyDown);
    this._attached = true;
  }

  detach() {
    if (!this._attached) return;
    this._canvas.removeEventListener('pointerdown', this._boundPointerDown);
    this._canvas.removeEventListener('pointermove', this._boundPointerMove);
    this._canvas.removeEventListener('pointerup', this._boundPointerUp);
    this._canvas.removeEventListener('pointerleave', this._boundPointerLeave);
    window.removeEventListener('keydown', this._boundKeyDown);
    this._attached = false;
  }

  /** @returns {number | null} */
  get selectedUnitId() {
    return this._selectedUnitId;
  }

  /** @returns {boolean} */
  get isPatrolPlacementMode() {
    return this._patrolPlacementMode;
  }

  /**
   * Setzt die aktive Einheiten-Auswahl und synchronisiert Renderer & State.
   * @param {number | null} unitId
   */
  selectUnit(unitId) {
    if (this._selectedUnitId === unitId) return;

    if (this._patrolPlacementMode) {
      this.setPatrolPlacementMode(false);
    }

    this._selectedUnitId = unitId;
    this._unitRenderer.setSelectedUnitId(unitId);
    this._unitRenderer.setHoveredEnemyId(null);
    this._canvas.classList.remove('is-attack-hover');
    this._gameState.units.selectedUnitId = unitId;
    this._eventBus.emit('units:selectionChanged', { unitId });
  }

  /**
   * Prüft, ob eine Einheit eine eigene römische Flottille ist (einzige Patrouillen-fähige Klasse).
   * @param {import('./unitTypes.js').UnitEntity | null | undefined} unit
   * @returns {boolean}
   */
  _isOwnFleet(unit) {
    return Boolean(unit && unit.alive && unit.type === 'fleet' && unit.faction === 'rome');
  }

  /**
   * Aktiviert oder beendet den interaktiven Patrouillen-Platzierungsmodus (nur für eigene Flottillen).
   * @param {boolean} active
   */
  setPatrolPlacementMode(active) {
    const next = Boolean(active);
    if (next) {
      const unit = this._selectedUnitId !== null ? this._unitsModule.getUnitById(this._selectedUnitId) : null;
      if (!this._isOwnFleet(unit)) {
        return false;
      }
    }

    if (this._patrolPlacementMode === next) return next;
    this._patrolPlacementMode = next;
    this._lastPreviewCol = -9999;
    this._lastPreviewRow = -9999;

    this._canvas.classList.toggle('is-patrol-mode', next);
    if (!next) {
      this._patrolRenderer.clearPreview();
    }

    this._eventBus.emit('units:patrolModeChanged', {
      active: next,
      unitId: next ? this._selectedUnitId : null,
    });
    return next;
  }

  /**
   * Schaltet den Patrouillen-Platzierungsmodus um (Taste P / HUD-Button).
   */
  togglePatrolPlacementMode() {
    return this.setPatrolPlacementMode(!this._patrolPlacementMode);
  }

  /**
   * Aktualisiert die aktive Live-Vorschau (z. B. wenn im Inspector Schiffsklasse/-anzahl geändert wurde).
   */
  refreshPatrolPreview() {
    if (!this._patrolPlacementMode) return;
    const col = this._lastPreviewCol;
    const row = this._lastPreviewRow;
    if (col < 0 || row < 0) return;
    this._lastPreviewCol = -9999;
    this._lastPreviewRow = -9999;
    this._updatePatrolPreviewForTile(col, row);
  }

  /**
   * Zentriert die 3D-Kamera sanft auf die aktuell ausgewählte Einheit (Taste C / HUD-Button).
   */
  centerOnSelectedUnit() {
    if (this._selectedUnitId === null) return false;
    const unit = this._unitsModule.getUnitById(this._selectedUnitId);
    if (!unit) return false;
    const world = this._mapGrid.gridToWorld(unit.currPos.x, unit.currPos.y);
    this._mapModule.focusWorldPoint(world.x, world.z, 54);
    return true;
  }

  /**
   * Bricht den laufenden Befehl der ausgewählten Einheit per CommandDispatcher ab (Taste X / HUD-Button).
   */
  cancelSelectedOrder() {
    if (this._selectedUnitId === null) return false;
    const res = this._dispatcher.dispatch({
      type: 'CANCEL_ORDER',
      faction: 'rome',
      unitId: this._selectedUnitId,
    });
    return Boolean(res.ok);
  }

  /**
   * Aktualisiert die BFS-Patrouillenvorschau NUR bei echtem Tile-Wechsel.
   * @param {number} col
   * @param {number} row
   */
  _updatePatrolPreviewForTile(col, row) {
    if (col === this._lastPreviewCol && row === this._lastPreviewRow) {
      return;
    }
    this._lastPreviewCol = col;
    this._lastPreviewRow = row;

    const unit = this._selectedUnitId !== null ? this._unitsModule.getUnitById(this._selectedUnitId) : null;
    if (!this._isOwnFleet(unit)) {
      this._patrolRenderer.clearPreview();
      return;
    }

    const budget = computePatrolTileBudget(unit.shipClass || 'trireme', unit.shipCount || 1);
    const res = computePatrolZone(this._mapGrid, col, row, budget);
    if (res.ok) {
      this._patrolRenderer.setPreviewZone(res.zone);
    } else {
      this._patrolRenderer.setPreviewInvalid(col, row);
    }
  }

  /** @param {PointerEvent} e */
  _onPointerDown(e) {
    if (e.button !== 0 && e.button !== 2) return;
    this._pointerActive = true;
    this._downButton = e.button;
    this._downShift = e.shiftKey;
    this._downX = e.clientX;
    this._downY = e.clientY;
    this._maxDragDist = 0;
  }

  /** @param {PointerEvent} e */
  _onPointerMove(e) {
    if (this._pointerActive) {
      const d = Math.hypot(e.clientX - this._downX, e.clientY - this._downY);
      if (d > this._maxDragDist) {
        this._maxDragDist = d;
      }
      return;
    }

    // Im Patrouillen-Platzierungsmodus: Live-Vorschau nur bei Tile-Wechsel aktualisieren
    if (this._patrolPlacementMode) {
      this._unitRenderer.setHoveredEnemyId(null);
      this._canvas.classList.remove('is-attack-hover');
      const cell = this._mapRenderer3D.pickCellAtScreen(e.clientX, e.clientY);
      if (cell) {
        this._updatePatrolPreviewForTile(cell.gx, cell.gz);
      } else {
        this._lastPreviewCol = -9999;
        this._lastPreviewRow = -9999;
        this._patrolRenderer.clearPreview();
      }
      return;
    }

    // Optionales Hover-Feedback: rotes Ziel-Highlight beim Überfahren eines sichtbaren Gegners
    if (this._selectedUnitId !== null) {
      const selected = this._unitsModule.getUnitById(this._selectedUnitId);
      if (selected && selected.alive && selected.faction === 'rome') {
        const enemyId = this._findVisibleEnemyAtScreen(e.clientX, e.clientY, selected.domain);
        this._unitRenderer.setHoveredEnemyId(enemyId);
        this._canvas.classList.toggle('is-attack-hover', enemyId !== null);
        return;
      }
    }
    this._unitRenderer.setHoveredEnemyId(null);
    this._canvas.classList.remove('is-attack-hover');
  }

  _onPointerLeave() {
    this._unitRenderer.setHoveredEnemyId(null);
    this._canvas.classList.remove('is-attack-hover');
    if (this._patrolPlacementMode) {
      this._lastPreviewCol = -9999;
      this._lastPreviewRow = -9999;
      this._patrolRenderer.clearPreview();
    }
  }

  /** @param {PointerEvent} e */
  _onPointerUp(e) {
    if (!this._pointerActive || e.button !== this._downButton) return;
    const finalDist = Math.hypot(e.clientX - this._downX, e.clientY - this._downY);
    const travel = Math.max(this._maxDragDist, finalDist);
    const button = this._downButton;
    const hadShift = this._downShift;
    this._pointerActive = false;
    this._downButton = -1;

    // Strikte Unterscheidung: >= 5 px war ein Kamera-Drag -> KEIN Einheiten-Klick!
    if (travel >= CLICK_THRESHOLD_PX) {
      return;
    }

    if (this._patrolPlacementMode) {
      if (button === 0 && !hadShift) {
        this._handlePatrolConfirmClick(e.clientX, e.clientY);
      } else if (button === 2) {
        this.setPatrolPlacementMode(false);
      }
      return;
    }

    if (button === 0 && !hadShift) {
      this._handleLeftClick(e.clientX, e.clientY);
    } else if (button === 2) {
      this._handleRightClick(e.clientX, e.clientY);
    }
  }

  /**
   * Bestätigt die Patrouillenzone im Platzierungs-Modus über CommandDispatcher.
   * Klickt der Spieler stattdessen per Linksklick auf eine andere eigene Einheit (z. B. Legion),
   * wird der Platzierungsmodus sofort sauber beendet und die neue Einheit ausgewählt.
   * @param {number} clientX
   * @param {number} clientY
   */
  _handlePatrolConfirmClick(clientX, clientY) {
    if (this._selectedUnitId === null) {
      this.setPatrolPlacementMode(false);
      return;
    }

    const pickedUnitId = this._pickSelectableUnitAtScreen(clientX, clientY);
    if (pickedUnitId !== null && pickedUnitId !== this._selectedUnitId) {
      this.selectUnit(pickedUnitId);
      return;
    }

    const cell = this._mapRenderer3D.pickCellAtScreen(clientX, clientY);
    if (!cell) {
      this.setPatrolPlacementMode(false);
      return;
    }

    const res = this._dispatcher.dispatch({
      type: 'SET_PATROL_ZONE',
      faction: 'rome',
      unitId: this._selectedUnitId,
      centerCol: cell.gx,
      centerRow: cell.gz,
    });

    if (res.ok) {
      this.setPatrolPlacementMode(false);
    } else {
      this._unitRenderer.flashRejectedTile(cell.gx, cell.gz);
      const message =
        res.reason === 'unreachable'
          ? 'Seezone nicht erreichbar'
          : 'Patrouillenzone nur auf See möglich';
      this._eventBus.emit('ui:feedback', { tone: 'error', message });
    }
  }

  /**
   * Ermittelt per 3D-Hitbox oder Tile-Nähe eine auswählbare eigene Einheit unter dem Cursor.
   * @param {number} clientX
   * @param {number} clientY
   * @returns {number | null}
   */
  _pickSelectableUnitAtScreen(clientX, clientY) {
    const pickedUnitId = this._unitRenderer.pickUnitAtScreen(clientX, clientY);
    if (pickedUnitId !== null) {
      return pickedUnitId;
    }

    const cell = this._mapRenderer3D.pickCellAtScreen(clientX, clientY);
    if (!cell) return null;

    const units = this._unitsModule.getAllUnits();
    let closestId = null;
    let closestDist = 1.15;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.alive || u.faction !== 'rome' || (u.type !== 'legion' && u.type !== 'fleet')) continue;
      const d = Math.hypot(u.currPos.x - cell.gx, u.currPos.y - cell.gz);
      if (d < closestDist) {
        closestDist = d;
        closestId = u.id;
      }
    }
    return closestId;
  }

  /**
   * Linksklick (< 5 px): Einheit per 3D-Hitbox oder Tile auswählen, sonst Auswahl aufheben.
   * @param {number} clientX
   * @param {number} clientY
   */
  _handleLeftClick(clientX, clientY) {
    const pickedUnitId = this._pickSelectableUnitAtScreen(clientX, clientY);
    if (pickedUnitId !== null) {
      this.selectUnit(pickedUnitId);
      return;
    }

    this.selectUnit(null);
  }

  /**
   * Prüft per 3D-Hitbox-Raycast (plus Tile-Fallback), ob unter dem Mauszeiger ein
   * sichtbarer feindlicher Gegner mit passender Domain liegt.
   * @param {number} clientX
   * @param {number} clientY
   * @param {'land' | 'sea'} requiredDomain
   * @returns {number | null}
   */
  _findVisibleEnemyAtScreen(clientX, clientY, requiredDomain) {
    // 1) Direktes 3D-Enemy-Hitbox-Raycasting
    const directId = this._unitRenderer.pickVisibleEnemyAtScreen(clientX, clientY, requiredDomain);
    if (directId !== null) return directId;

    // 2) Fallback: Klick nahe dem aktuellen Tile eines sichtbaren Gegners (tolerant bis 1.35 Tiles)
    const cell = this._mapRenderer3D.pickCellAtScreen(clientX, clientY);
    if (!cell) return null;

    const devRevealAll = Boolean(this._fogRenderer && this._fogRenderer.isDevFogDisabled);
    const units = this._unitsModule.getAllUnits();
    let bestId = null;
    let bestDist = 1.35;

    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.alive || u.faction === 'rome' || u.domain !== requiredDomain) continue;
      const visible =
        devRevealAll ||
        !this._fogOfWar ||
        this._fogOfWar.isUnitVisibleToFaction(u, 'rome');
      if (!visible) continue;

      const d = Math.hypot(u.currPos.x - cell.gx, u.currPos.y - cell.gz);
      if (d < bestDist) {
        bestDist = d;
        bestId = u.id;
      }
    }
    return bestId;
  }

  /**
   * Rechtsklick (< 5 px):
   * 1. Trifft sichtbaren Gegner mit passender Domain -> ATTACK_UNIT via dispatchCommand()
   * 2. Sonst -> MOVE_UNIT zum angeklickten Terrain-Tile
   * @param {number} clientX
   * @param {number} clientY
   */
  _handleRightClick(clientX, clientY) {
    if (this._selectedUnitId === null) return;
    const selected = this._unitsModule.getUnitById(this._selectedUnitId);
    if (!selected || !selected.alive) return;

    // 1) Sichtbaren Gegner mit passender Domain prüfen
    const targetEnemyId = this._findVisibleEnemyAtScreen(clientX, clientY, selected.domain);
    if (targetEnemyId !== null) {
      const attackRes = this._dispatcher.dispatch({
        type: 'ATTACK_UNIT',
        faction: 'rome',
        unitId: selected.id,
        targetUnitId: targetEnemyId,
      });

      if (!attackRes.ok) {
        const enemy = this._unitsModule.getUnitById(targetEnemyId);
        if (enemy) {
          this._unitRenderer.flashRejectedTile(enemy.currentTile.col, enemy.currentTile.row);
        }
        const message = attackRes.needsTransport
          ? `Keine freie Fähre verfügbar (${attackRes.availableTransports ?? 0}/${attackRes.totalTransports ?? 0}) — baue Transportschiffe in der Werft`
          : 'Ziel nicht erreichbar (kein direkter Weg)';
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message,
        });
      }
      return;
    }

    // 2) Regulärer Marschbefehl zum angeklickten Terrain-Tile
    const cell = this._mapRenderer3D.pickCellAtScreen(clientX, clientY);
    if (!cell) return;

    const res = this._dispatcher.dispatch({
      type: 'MOVE_UNIT',
      faction: 'rome',
      unitId: this._selectedUnitId,
      targetCol: cell.gx,
      targetRow: cell.gz,
    });

    if (!res.ok) {
      this._unitRenderer.flashRejectedTile(cell.gx, cell.gz);
      const message = res.needsTransport
        ? `Keine freie Fähre verfügbar (${res.availableTransports ?? 0}/${res.totalTransports ?? 0}) — baue Transportschiffe in der Werft`
        : res.reason === 'unreachable'
          ? 'Ziel nicht erreichbar (kein Land-/Seeweg)'
          : 'Unpassierbares Terrain';
      this._eventBus.emit('ui:feedback', { tone: 'error', message });
    }
  }

  /** @param {KeyboardEvent} e */
  _onKeyDown(e) {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (this._isEditableTarget(e.target)) return;

    if (e.code === 'Escape') {
      if (this._patrolPlacementMode) {
        e.preventDefault();
        this.setPatrolPlacementMode(false);
        return;
      }
      if (this._selectedUnitId !== null) {
        e.preventDefault();
        this.selectUnit(null);
      }
      return;
    }

    if (e.code === 'KeyP' && !e.repeat) {
      if (this._selectedUnitId !== null) {
        const unit = this._unitsModule.getUnitById(this._selectedUnitId);
        if (this._isOwnFleet(unit)) {
          e.preventDefault();
          this.togglePatrolPlacementMode();
        }
      }
      return;
    }

    if (e.code === 'KeyC' && !e.repeat) {
      if (this._selectedUnitId !== null) {
        e.preventDefault();
        this.centerOnSelectedUnit();
      }
      return;
    }

    if (e.code === 'KeyX' && !e.repeat) {
      if (this._selectedUnitId !== null) {
        e.preventDefault();
        if (this._patrolPlacementMode) {
          this.setPatrolPlacementMode(false);
        }
        this.cancelSelectedOrder();
      }
    }
  }

  /** @param {EventTarget | null} target */
  _isEditableTarget(target) {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }
}
