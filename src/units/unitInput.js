// @ts-check

import { TEST_AUS } from '../core/testSchalter.js';
import { computePatrolTileBudget, computePatrolZone } from './patrolZone.js';
import {
  dispatchGroupAttackOrder,
  dispatchGroupCancelOrder,
  dispatchGroupMoveOrder,
  normalizeSelectionBox,
  selectUnitsInScreenBox,
} from './unitSelection.js';
import {
  CONQUEST_CLICK_THRESHOLD_PX,
  pickConquestTargetAtCell,
  pickOwnCityAtCell,
  pickRuinAtCell,
} from '../ui/conquestUiLogic.js';
import { getMergePreview } from '../gameplay/campaignModule.js';
import { getEffectiveCombatDomain } from './unitTypes.js';

const CLICK_THRESHOLD_PX = CONQUEST_CLICK_THRESHOLD_PX;
const MERGE_CHIP_MAX_DIST_SQ = 2.5 * 2.5;

/**
 * Einheiten-Maus- & Tastatur-Steuerung (läuft über realDeltaTime — funktioniert
 * im Pause-Modus genauso direkt wie bei laufender Zeit).
 *
 * HOI4-inspirierte Bedienung:
 * - Linksklick (< 5 px): Einzelauswahl (mit Shift: Einheit hinzufügen/entfernen).
 * - Linksklick ziehen (>= 5 px): Auswahl-Rechteck (Marquee-Box wie Windows-Desktop) —
 *   wählt alle eigenen Einheiten im Rechteck gemeinsam aus (mit Shift: additiv).
 * - Rechtsklick (< 5 px): Bewegt alle ausgewählten Einheiten gemeinsam zum Ziel
 *   bzw. greift sichtbaren Gegner an (Rechtsklick ziehen >= 5 px = Kamera drehen).
 * - Alle Spieler-Aktionen laufen strikt über commandDispatcher.dispatch(cmd).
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

    /** Stabil sortierte Liste aktuell ausgewählter eigener Einheiten-IDs */
    /** @type {number[]} */
    this._selectedUnitIds = [];

    /** Interaktiver Patrouillen-Platzierungsmodus (nur bei genau 1 eigener Flottille) */
    this._patrolPlacementMode = false;
    this._lastPreviewCol = -9999;
    this._lastPreviewRow = -9999;

    /** Zuletzt gehoverte eigene/besetzte Stadt (Zero-GC-Diff für Info-Karte) */
    /** @type {string | null} */
    this._lastHoveredOwnCityId = null;

    // Pointer- & Rechteck-Auswahl-Zustand
    this._pointerActive = false;
    this._downButton = -1;
    this._downShift = false;
    this._downX = 0;
    this._downY = 0;
    this._currX = 0;
    this._currY = 0;
    this._maxDragDist = 0;
    this._isBoxSelecting = false;

    /** @type {HTMLElement | null} */
    this._selectionBoxEl = document.getElementById('selection-box-overlay');

    this._boundPointerDown = this._onPointerDown.bind(this);
    this._boundPointerMove = this._onPointerMove.bind(this);
    this._boundPointerUp = this._onPointerUp.bind(this);
    this._boundPointerLeave = this._onPointerLeave.bind(this);
    this._boundWindowBlur = this._cancelBoxSelection.bind(this);
    this._boundKeyDown = this._onKeyDown.bind(this);

    this._attached = false;

    // Falls eine ausgewählte Einheit versenkt/besiegt wird: sauber aus Auswahl entfernen
    this._eventBus.on('units:removed', ({ unitId }) => {
      if (this._selectedUnitIds.includes(unitId)) {
        const remaining = this._selectedUnitIds.filter((id) => id !== unitId);
        this.selectUnits(remaining);
      }
    });
  }

  attach() {
    if (this._attached) return;
    this._canvas.addEventListener('pointerdown', this._boundPointerDown);
    window.addEventListener('pointermove', this._boundPointerMove);
    window.addEventListener('pointerup', this._boundPointerUp);
    window.addEventListener('pointercancel', this._boundWindowBlur);
    window.addEventListener('blur', this._boundWindowBlur);
    this._canvas.addEventListener('pointerleave', this._boundPointerLeave);
    window.addEventListener('keydown', this._boundKeyDown);
    this._attached = true;
  }

  detach() {
    if (!this._attached) return;
    this._canvas.removeEventListener('pointerdown', this._boundPointerDown);
    window.removeEventListener('pointermove', this._boundPointerMove);
    window.removeEventListener('pointerup', this._boundPointerUp);
    window.removeEventListener('pointercancel', this._boundWindowBlur);
    window.removeEventListener('blur', this._boundWindowBlur);
    this._canvas.removeEventListener('pointerleave', this._boundPointerLeave);
    window.removeEventListener('keydown', this._boundKeyDown);
    this._cancelBoxSelection();
    this._attached = false;
  }

  /** @returns {number | null} Primäre ausgewählte Einheiten-ID (abwärtskompatibel) */
  get selectedUnitId() {
    return this._selectedUnitIds.length > 0 ? this._selectedUnitIds[0] : null;
  }

  /** @returns {number[]} Alle aktuell ausgewählten Einheiten-IDs (sortiert) */
  get selectedUnitIds() {
    return this._selectedUnitIds;
  }

  /** @returns {boolean} */
  get isPatrolPlacementMode() {
    return this._patrolPlacementMode;
  }

  /** @returns {boolean} */
  get isBoxSelecting() {
    return this._isBoxSelecting;
  }

  /**
   * Setzt eine einzelne aktive Einheit (oder null zum Abwählen).
   * @param {number | null} unitId
   */
  selectUnit(unitId) {
    if (unitId === null || unitId === undefined) {
      this.selectUnits([]);
    } else {
      this.selectUnits([unitId]);
    }
  }

  /**
   * Setzt eine Liste ausgewählter eigener Einheiten und synchronisiert Renderer & State.
   * @param {number[]} unitIds
   */
  selectUnits(unitIds) {
    /** @type {Set<number>} */
    const valid = new Set();
    if (Array.isArray(unitIds)) {
      for (let i = 0; i < unitIds.length; i++) {
        const id = unitIds[i];
        const unit = this._unitsModule.getUnitById(id);
        if (this._isSelectableOwnUnit(unit)) {
          valid.add(id);
        }
      }
    }

    const nextIds = Array.from(valid).sort((a, b) => a - b);
    const same =
      nextIds.length === this._selectedUnitIds.length &&
      nextIds.every((id, idx) => id === this._selectedUnitIds[idx]);
    if (same) return;

    if (this._patrolPlacementMode) {
      this.setPatrolPlacementMode(false);
    }

    this._selectedUnitIds = nextIds;
    const primaryId = nextIds.length > 0 ? nextIds[0] : null;

    this._unitRenderer.setSelectedUnitIds(nextIds);
    this._unitRenderer.setHoveredEnemyId(null);
    this._canvas.classList.remove('is-attack-hover');

    this._gameState.units.selectedUnitId = primaryId;
    this._gameState.units.selectedUnitIds = nextIds;

    this._eventBus.emit('units:selectionChanged', {
      unitId: primaryId,
      unitIds: nextIds,
    });
  }

  /**
   * Fügt eine eigene Einheit per Shift+Klick zur Auswahl hinzu oder entfernt sie.
   * @param {number} unitId
   */
  toggleUnitInSelection(unitId) {
    const unit = this._unitsModule.getUnitById(unitId);
    if (!this._isSelectableOwnUnit(unit)) return;

    if (this._selectedUnitIds.includes(unitId)) {
      this.selectUnits(this._selectedUnitIds.filter((id) => id !== unitId));
    } else {
      this.selectUnits([...this._selectedUnitIds, unitId]);
    }
  }

  /**
   * Klick auf einen Stapel: erst alle Verbände, jeder weitere Klick den nächsten einzeln,
   * danach wieder alle. Mit Shift wird der ganze Stapel hinzugefügt bzw. entfernt.
   * @param {number} unitId
   * @param {boolean} additive
   */
  _selectStack(unitId, additive) {
    const ids = this._unitRenderer
      .getStackUnitIds(unitId)
      .filter((id) => this._isSelectableOwnUnit(this._unitsModule.getUnitById(id)));
    const current = this._selectedUnitIds;
    if (ids.length < 2) {
      if (additive) this.toggleUnitInSelection(unitId);
      else this.selectUnit(unitId);
      return;
    }
    const allSelected = ids.every((id) => current.includes(id));
    if (additive) {
      this.selectUnits(
        allSelected ? current.filter((id) => !ids.includes(id)) : [...current, ...ids]
      );
      return;
    }
    const single = current.length === 1 ? ids.indexOf(current[0]) : -1;
    if (single >= 0 && single < ids.length - 1) this.selectUnit(ids[single + 1]);
    else if (single < 0 && allSelected && current.length === ids.length) this.selectUnit(ids[0]);
    else this.selectUnits(ids);
  }

  /**
   * Entfernt eine einzelne Einheit aus der Mehrfachauswahl (z. B. über Chip im Gruppen-HUD).
   * @param {number} unitId
   */
  deselectUnit(unitId) {
    if (!this._selectedUnitIds.includes(unitId)) return;
    this.selectUnits(this._selectedUnitIds.filter((id) => id !== unitId));
  }

  /**
   * @param {import('./unitTypes.js').UnitEntity | null | undefined} unit
   * @returns {boolean}
   */
  _isSelectableOwnUnit(unit) {
    return Boolean(
      unit &&
        unit.alive &&
        unit.faction === 'rome' &&
        (unit.type === 'legion' || unit.type === 'fleet')
    );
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
   * Leitschiff einer Patrouille: nur wenn ausschließlich eigene Flottillen ausgewählt
   * sind; bei einem Verband bestimmt die größte Flotte die Zonengröße.
   */
  _getPatrolLead() {
    let lead = null;
    let best = -1;
    for (const id of this._selectedUnitIds) {
      const unit = this._unitsModule.getUnitById(id);
      if (!this._isOwnFleet(unit)) return null;
      const budget = computePatrolTileBudget(unit.shipClass || 'trireme', unit.shipCount || 1);
      if (budget > best) {
        best = budget;
        lead = unit;
      }
    }
    return lead;
  }

  /**
   * Aktiviert oder beendet den interaktiven Patrouillen-Platzierungsmodus (nur bei genau 1 eigener Flottille).
   * @param {boolean} active
   */
  setPatrolPlacementMode(active) {
    const next = Boolean(active);
    if (next) {
      if (!this._getPatrolLead()) return false;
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
      unitId: next ? this.selectedUnitId : null,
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
   * Zentriert die 3D-Kamera sanft auf die ausgewählte Einheit bzw. den Mittelpunkt der Gruppe (Taste C / HUD).
   */
  centerOnSelectedUnit() {
    if (this._selectedUnitIds.length === 0) return false;

    let sumX = 0;
    let sumZ = 0;
    let count = 0;
    for (let i = 0; i < this._selectedUnitIds.length; i++) {
      const unit = this._unitsModule.getUnitById(this._selectedUnitIds[i]);
      if (!unit || !unit.alive) continue;
      const world = this._mapGrid.gridToWorld(unit.currPos.x, unit.currPos.y);
      sumX += world.x;
      sumZ += world.z;
      count += 1;
    }
    if (count === 0) return false;

    const targetDist = count > 1 ? 66 : 54;
    this._mapModule.focusWorldPoint(sumX / count, sumZ / count, targetDist);
    return true;
  }

  /**
   * Bricht laufende Befehle aller ausgewählten Einheiten per CommandDispatcher ab (Taste X / HUD).
   */
  cancelSelectedOrder() {
    if (this._selectedUnitIds.length === 0) return false;
    const stopped = dispatchGroupCancelOrder({
      unitIds: this._selectedUnitIds,
      dispatcher: this._dispatcher,
      faction: 'rome',
    });
    return stopped > 0;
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

    const unit = this._getPatrolLead();
    if (!unit) {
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

  /**
   * Aktualisiert das visuelle Rechteck-Overlay und die 3D-Ring-Vorschau beim Aufziehen.
   */
  _updateSelectionBoxVisual() {
    const rect = this._canvas.getBoundingClientRect();
    const clampedX1 = Math.max(rect.left, Math.min(rect.right, this._downX));
    const clampedY1 = Math.max(rect.top, Math.min(rect.bottom, this._downY));
    const clampedX2 = Math.max(rect.left, Math.min(rect.right, this._currX));
    const clampedY2 = Math.max(rect.top, Math.min(rect.bottom, this._currY));
    const box = normalizeSelectionBox(clampedX1, clampedY1, clampedX2, clampedY2);

    if (this._selectionBoxEl) {
      this._selectionBoxEl.hidden = false;
      this._selectionBoxEl.style.left = `${box.left}px`;
      this._selectionBoxEl.style.top = `${box.top}px`;
      this._selectionBoxEl.style.width = `${Math.max(1, box.width)}px`;
      this._selectionBoxEl.style.height = `${Math.max(1, box.height)}px`;
    }

    const projected = this._unitRenderer.getSelectableScreenPositions();
    const previewIds = selectUnitsInScreenBox(projected, box, {
      additive: this._downShift,
      currentIds: this._selectedUnitIds,
    });
    this._unitRenderer.setPreviewSelectedUnitIds(previewIds);
  }

  /**
   * Beendet oder bricht ein aktives Auswahl-Rechteck sauber ab.
   */
  _cancelBoxSelection() {
    this._pointerActive = false;
    this._downButton = -1;
    if (this._isBoxSelecting) {
      this._isBoxSelecting = false;
      this._canvas.classList.remove('is-box-selecting');
      if (this._selectionBoxEl) {
        this._selectionBoxEl.hidden = true;
      }
      this._unitRenderer.setPreviewSelectedUnitIds(null);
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
    this._currX = e.clientX;
    this._currY = e.clientY;
    this._maxDragDist = 0;
    this._isBoxSelecting = false;
  }

  /** @param {PointerEvent} e */
  _onPointerMove(e) {
    if (this._pointerActive) {
      this._currX = e.clientX;
      this._currY = e.clientY;
      const d = Math.hypot(e.clientX - this._downX, e.clientY - this._downY);
      if (d > this._maxDragDist) {
        this._maxDragDist = d;
      }

      // Linksklick-Drag >= 5 px -> Rechteck-Auswahl (Marquee-Box wie Windows-Desktop / HOI4)
      if (this._downButton === 0 && !this._patrolPlacementMode && this._maxDragDist >= CLICK_THRESHOLD_PX) {
        if (!this._isBoxSelecting) {
          this._isBoxSelecting = true;
          this._canvas.classList.add('is-box-selecting');
          this._unitRenderer.setHoveredEnemyId(null);
          this._canvas.classList.remove('is-attack-hover');
        }
        this._updateSelectionBoxVisual();
      }
      return;
    }

    // Hover-Aktionen nur, wenn Zeiger direkt über dem Karten-Canvas steht
    if (e.target !== this._canvas) {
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

    if (TEST_AUS.ziel) return;

    // Hover-Feedback: rotes Ziel-Highlight beim Überfahren eines sichtbaren Gegners
    // oder einer entdeckten feindlichen Stadt / eines Barbarenlagers
    const hoveredCell = this._mapRenderer3D.pickCellAtScreen(e.clientX, e.clientY);
    this._updateOwnCityHover(hoveredCell);

    if (this._selectedUnitIds.length > 0) {
      const enemyId = this._findVisibleEnemyForSelectionAtScreen(e.clientX, e.clientY);
      this._unitRenderer.setHoveredEnemyId(enemyId);
      let isConquestHover = false;
      if (enemyId === null && hoveredCell && this._getSelectedOwnLandUnitIds().length > 0) {
        const devRevealAll = Boolean(this._fogRenderer && this._fogRenderer.isDevFogDisabled);
        isConquestHover =
          pickConquestTargetAtCell(
            hoveredCell.gx,
            hoveredCell.gz,
            this._mapGrid,
            this._fogOfWar,
            devRevealAll
          ) !== null;
      }
      this._canvas.classList.toggle('is-attack-hover', enemyId !== null || isConquestHover);
      return;
    }

    this._unitRenderer.setHoveredEnemyId(null);
    this._canvas.classList.remove('is-attack-hover');
  }

  _onPointerLeave() {
    this._unitRenderer.setHoveredEnemyId(null);
    this._canvas.classList.remove('is-attack-hover');
    if (this._lastHoveredOwnCityId !== null) {
      this._lastHoveredOwnCityId = null;
      this._eventBus.emit('ui:cityHover', { cityId: null });
    }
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
    const wasBoxSelecting = this._isBoxSelecting;
    const downX = this._downX;
    const downY = this._downY;

    this._pointerActive = false;
    this._downButton = -1;

    // 1) Rechteck-Auswahl abschließen
    if (button === 0 && wasBoxSelecting) {
      this._isBoxSelecting = false;
      this._canvas.classList.remove('is-box-selecting');
      if (this._selectionBoxEl) {
        this._selectionBoxEl.hidden = true;
      }
      this._unitRenderer.setPreviewSelectedUnitIds(null);

      const rect = this._canvas.getBoundingClientRect();
      const box = normalizeSelectionBox(
        Math.max(rect.left, Math.min(rect.right, downX)),
        Math.max(rect.top, Math.min(rect.bottom, downY)),
        Math.max(rect.left, Math.min(rect.right, e.clientX)),
        Math.max(rect.top, Math.min(rect.bottom, e.clientY))
      );

      const projected = this._unitRenderer.getSelectableScreenPositions();
      const selectedIds = selectUnitsInScreenBox(projected, box, {
        additive: hadShift,
        currentIds: this._selectedUnitIds,
      });
      this.selectUnits(selectedIds);
      return;
    }

    // 2) Rechtsklick-Drag >= 5 px war Kamera-Rotation -> KEIN Einheiten-Befehl!
    if (travel >= CLICK_THRESHOLD_PX) {
      return;
    }

    if (this._patrolPlacementMode) {
      if (button === 0) {
        this._handlePatrolConfirmClick(e.clientX, e.clientY);
      } else if (button === 2) {
        this.setPatrolPlacementMode(false);
      }
      return;
    }

    if (button === 0) {
      this._handleLeftClick(e.clientX, e.clientY, hadShift);
    } else if (button === 2) {
      this._handleRightClick(e.clientX, e.clientY);
    }
  }

  /**
   * Bestätigt die Patrouillenzone im Platzierungs-Modus über CommandDispatcher.
   * @param {number} clientX
   * @param {number} clientY
   */
  _handlePatrolConfirmClick(clientX, clientY) {
    const primaryId = this._getPatrolLead()?.id ?? null;
    if (primaryId === null) {
      this.setPatrolPlacementMode(false);
      return;
    }

    const pickedUnitId = this._pickSelectableUnitAtScreen(clientX, clientY);
    if (pickedUnitId !== null && !this._selectedUnitIds.includes(pickedUnitId)) {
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
      unitId: primaryId,
      followerIds: this._selectedUnitIds.filter((id) => id !== primaryId),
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
      if (!this._isSelectableOwnUnit(u)) continue;
      const d = Math.hypot(u.currPos.x - cell.gx, u.currPos.y - cell.gz);
      if (d < closestDist) {
        closestDist = d;
        closestId = u.id;
      }
    }
    return closestId;
  }

  /**
   * Linksklick (< 5 px): Einzelauswahl (oder Shift+Klick für Mehrfachauswahl),
   * ansonsten Klick auf eigene/besetzte Stadt -> Info-Karte anheften.
   * @param {number} clientX
   * @param {number} clientY
   * @param {boolean} additive
   */
  _handleLeftClick(clientX, clientY, additive) {
    this._eventBus.emit('ui:conquestMenuClose');
    this._closeMergeChip();

    const pickedUnitId = this._pickSelectableUnitAtScreen(clientX, clientY);
    if (pickedUnitId !== null) {
      this._eventBus.emit('ui:citySelect', { cityId: null });
      this._selectStack(pickedUnitId, additive);
      return;
    }

    const cell = this._mapRenderer3D.pickCellAtScreen(clientX, clientY);
    if (cell) {
      const devRevealAll = Boolean(this._fogRenderer && this._fogRenderer.isDevFogDisabled);
      const ownCity =
        pickOwnCityAtCell(cell.gx, cell.gz, this._mapGrid, this._fogOfWar, devRevealAll) ||
        pickRuinAtCell(cell.gx, cell.gz, this._mapGrid, this._fogOfWar, devRevealAll) ||
        pickConquestTargetAtCell(cell.gx, cell.gz, this._mapGrid, this._fogOfWar, devRevealAll);
      if (ownCity) {
        if (!additive) {
          this.selectUnits([]);
        }
        this._eventBus.emit('ui:citySelect', { cityId: ownCity.id });
        return;
      }
    }

    this._eventBus.emit('ui:citySelect', { cityId: null });
    if (!additive) {
      this.selectUnits([]);
    }
  }

  /**
   * Aktualisiert den Hover-Zustand für eigene/besetzte Städte (nur bei Änderung).
   * @param {{ gx: number, gz: number } | null} cell
   */
  _updateOwnCityHover(cell) {
    let nextCityId = null;
    if (cell) {
      const devRevealAll = Boolean(this._fogRenderer && this._fogRenderer.isDevFogDisabled);
      const ownCity =
        pickOwnCityAtCell(cell.gx, cell.gz, this._mapGrid, this._fogOfWar, devRevealAll) ||
        pickRuinAtCell(cell.gx, cell.gz, this._mapGrid, this._fogOfWar, devRevealAll);
      if (ownCity) {
        nextCityId = ownCity.id;
      }
    }
    if (nextCityId !== this._lastHoveredOwnCityId) {
      this._lastHoveredOwnCityId = nextCityId;
      this._eventBus.emit('ui:cityHover', { cityId: nextCityId });
    }
  }

  /**
   * Liefert alle aktuell ausgewählten lebenden eigenen Landeinheiten (Legionen).
   * @returns {number[]}
   */
  _getSelectedOwnLandUnitIds() {
    /** @type {number[]} */
    const out = [];
    for (let i = 0; i < this._selectedUnitIds.length; i++) {
      const u = this._unitsModule.getUnitById(this._selectedUnitIds[i]);
      if (u && u.alive && u.faction === 'rome' && u.domain === 'land') {
        out.push(u.id);
      }
    }
    return out;
  }

  /**
   * Prüft, ob unter dem Mauszeiger ein sichtbarer Gegner liegt, der mindestens
   * eine der ausgewählten Einheiten (passende Domain) angreifen kann.
   * @param {number} clientX
   * @param {number} clientY
   * @returns {number | null}
   */
  _findVisibleEnemyForSelectionAtScreen(clientX, clientY) {
    let hasLand = false;
    let hasSea = false;
    for (let i = 0; i < this._selectedUnitIds.length; i++) {
      const u = this._unitsModule.getUnitById(this._selectedUnitIds[i]);
      if (!u || !u.alive) continue;
      if (u.domain === 'land') hasLand = true;
      if (u.domain === 'sea') hasSea = true;
    }
    if (hasLand) {
      const landEnemy = this._findVisibleEnemyAtScreen(clientX, clientY, 'land');
      if (landEnemy !== null) return landEnemy;
    }
    if (hasSea) {
      const seaEnemy = this._findVisibleEnemyAtScreen(clientX, clientY, 'sea');
      if (seaEnemy !== null) return seaEnemy;
    }
    return null;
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
      if (!u.alive || u.faction === 'rome' || getEffectiveCombatDomain(u) !== requiredDomain) continue;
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
   * 1. Trifft entdeckte feindliche/neutrale Stadt oder Barbarenlager (bei ausgewählter Legion)
   *    -> öffnet 2-Piktogramme-Auswahlmenü (Zerstören vs. Einnehmen)
   * 2. Trifft sichtbaren Gegner -> Gruppen-ATTACK_UNIT über CommandDispatcher
   * 3. Sonst -> Gruppen-MOVE_UNIT für alle ausgewählten Einheiten über CommandDispatcher
   * @param {number} clientX
   * @param {number} clientY
   */
  _handleRightClick(clientX, clientY) {
    if (this._selectedUnitIds.length === 0) return;

    // 1) Entdeckte feindliche/neutrale Stadt oder Barbarenlager prüfen (nur für ausgewählte Landeinheiten)
    const clickedCell = this._mapRenderer3D.pickCellAtScreen(clientX, clientY);
    if (clickedCell) {
      const landUnitIds = this._getSelectedOwnLandUnitIds();
      if (landUnitIds.length > 0) {
        const devRevealAll = Boolean(this._fogRenderer && this._fogRenderer.isDevFogDisabled);
        const conquestTarget = pickConquestTargetAtCell(
          clickedCell.gx,
          clickedCell.gz,
          this._mapGrid,
          this._fogOfWar,
          devRevealAll
        );
        if (conquestTarget) {
          this._eventBus.emit('ui:conquestMenuOpen', {
            targetId: conquestTarget.id,
            unitIds: landUnitIds,
          });
          return;
        }
      }
    }

    this._eventBus.emit('ui:conquestMenuClose');
    this._closeMergeChip();

    // 1b) Kurzer Rechtsklick auf eigenen nahen Land-Trupp (<= 2,5 Tiles, totalWeight <= 4) -> schwebender Merge-Chip
    const selectedLandIds = this._getSelectedOwnLandUnitIds();
    if (selectedLandIds.length === 1) {
      const sourceUnit = this._unitsModule.getUnitById(selectedLandIds[0]);
      const pickedOwnId = this._pickSelectableUnitAtScreen(clientX, clientY);
      if (sourceUnit && pickedOwnId !== null && pickedOwnId !== sourceUnit.id) {
        const targetUnit = this._unitsModule.getUnitById(pickedOwnId);
        if (targetUnit && targetUnit.alive && targetUnit.faction === 'rome' && targetUnit.domain === 'land') {
          const srcWeight = sourceUnit.cohortWeight || 1;
          const tgtWeight = targetUnit.cohortWeight || 1;
          const mergedWeight = srcWeight + tgtWeight;
          const dx = targetUnit.currPos.x - sourceUnit.currPos.x;
          const dy = targetUnit.currPos.y - sourceUnit.currPos.y;
          if ((mergedWeight === 2 || mergedWeight === 4) && dx * dx + dy * dy <= MERGE_CHIP_MAX_DIST_SQ) {
            this._openMergeChip(targetUnit, sourceUnit, clientX, clientY);
            return;
          }
        }
      }
    }

    // 2) Sichtbaren Gegner prüfen
    const targetEnemyId = this._findVisibleEnemyForSelectionAtScreen(clientX, clientY);
    if (targetEnemyId !== null) {
      const attackSummary = dispatchGroupAttackOrder({
        unitIds: this._selectedUnitIds,
        unitsModule: this._unitsModule,
        dispatcher: this._dispatcher,
        targetUnitId: targetEnemyId,
        faction: 'rome',
      });

      if (!attackSummary.ok) {
        const enemy = this._unitsModule.getUnitById(targetEnemyId);
        if (enemy) {
          this._unitRenderer.flashRejectedTile(enemy.currentTile.col, enemy.currentTile.row);
        }
        const message =
          attackSummary.needsTransportCount > 0
            ? `Keine freie Fähre verfügbar (${attackSummary.availableTransports}/${attackSummary.totalTransports}) — baue Transportschiffe in der Werft`
            : 'Ziel nicht erreichbar (kein direkter Weg)';
        this._eventBus.emit('ui:feedback', { tone: 'error', message });
      } else if (attackSummary.total > 1) {
        this._eventBus.emit('ui:feedback', {
          tone: 'info',
          message:
            attackSummary.attackingIds.length === attackSummary.total
              ? `${attackSummary.attackingIds.length} Einheiten greifen an`
              : `${attackSummary.attackingIds.length}/${attackSummary.total} Einheiten greifen an`,
        });
      }
      return;
    }

    // 2) Regulärer Marsch-/Segelbefehl für alle ausgewählten Einheiten zum angeklickten Terrain-Tile
    const cell = this._mapRenderer3D.pickCellAtScreen(clientX, clientY);
    if (!cell) return;

    const moveSummary = dispatchGroupMoveOrder({
      unitIds: this._selectedUnitIds,
      unitsModule: this._unitsModule,
      dispatcher: this._dispatcher,
      targetCol: cell.gx,
      targetRow: cell.gz,
      faction: 'rome',
    });

    if (!moveSummary.ok) {
      this._unitRenderer.flashRejectedTile(cell.gx, cell.gz);
      const firstReason = moveSummary.failed[0]?.reason;
      const message =
        moveSummary.needsTransportCount > 0
          ? `Keine freie Fähre verfügbar (${moveSummary.availableTransports}/${moveSummary.totalTransports}) — baue Transportschiffe in der Werft`
          : firstReason === 'unreachable'
            ? 'Ziel nicht erreichbar (kein Land-/Seeweg)'
            : 'Unpassierbares Terrain';
      this._eventBus.emit('ui:feedback', { tone: 'error', message });
      return;
    }

    if (moveSummary.total > 1) {
      if (moveSummary.movedIds.length === moveSummary.total) {
        this._eventBus.emit('ui:feedback', {
          tone: 'info',
          message: `${moveSummary.movedIds.length} Einheiten in Bewegung gesetzt`,
        });
      } else if (moveSummary.needsTransportCount > 0) {
        this._eventBus.emit('ui:feedback', {
          tone: 'info',
          message: `${moveSummary.movedIds.length}/${moveSummary.total} Einheiten bewegt (${moveSummary.needsTransportCount} ohne freie Fähre)`,
        });
      } else {
        this._eventBus.emit('ui:feedback', {
          tone: 'info',
          message: `${moveSummary.movedIds.length}/${moveSummary.total} Einheiten bewegt (andere Domain übersprungen)`,
        });
      }
    }
  }

  /** @param {KeyboardEvent} e */
  _onKeyDown(e) {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (this._isEditableTarget(e.target)) return;

    if (e.code === 'Escape') {
      if (this._isBoxSelecting) {
        e.preventDefault();
        this._cancelBoxSelection();
        return;
      }
      if (this._patrolPlacementMode) {
        e.preventDefault();
        this.setPatrolPlacementMode(false);
        return;
      }
      if (this._selectedUnitIds.length > 0) {
        e.preventDefault();
        this.selectUnits([]);
      }
      return;
    }

    if (e.code === 'KeyP' && !e.repeat) {
      if (this._getPatrolLead()) {
        e.preventDefault();
        this.togglePatrolPlacementMode();
      }
      return;
    }

    if (e.code === 'KeyC' && !e.repeat) {
      if (this._selectedUnitIds.length > 0) {
        e.preventDefault();
        this.centerOnSelectedUnit();
      }
      return;
    }

    if (e.code === 'KeyX' && !e.repeat) {
      if (this._selectedUnitIds.length > 0) {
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

  /**
   * Öffnet direkt über einer nahen eigenen Land-Einheit den schwebenden Umbra-Gold-Merge-Chip
   * (funktioniert auch im Pause-Modus).
   * @param {import('./unitTypes.js').UnitEntity} targetUnit
   * @param {import('./unitTypes.js').UnitEntity} sourceUnit
   * @param {number} clientX
   * @param {number} clientY
   */
  _openMergeChip(targetUnit, sourceUnit, clientX, clientY) {
    if (typeof document === 'undefined') return;
    this._closeMergeChip();

    const state = this._unitsModule._gameState;
    const preview = getMergePreview(state, targetUnit.id, [sourceUnit.id], 'rome');
    const totalWeight = (targetUnit.cohortWeight || 1) + (sourceUnit.cohortWeight || 1);
    const targetLabel =
      totalWeight >= 4 ? 'Legion (4/4)' : totalWeight === 3 ? 'Kohorte (3/4)' : 'Kohorte (2/4)';

    const chip = document.createElement('div');
    chip.id = 'unit-merge-chip';
    chip.className = 'unit-merge-chip';
    chip.setAttribute('role', 'dialog');
    chip.setAttribute('aria-label', 'Truppen verschmelzen');

    const titleEl = document.createElement('div');
    titleEl.className = 'unit-merge-chip-title';
    titleEl.textContent = `${sourceUnit.name} + ${targetUnit.name} → ${targetLabel}`;
    chip.appendChild(titleEl);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = preview.requiresPersonalClient
      ? 'btn btn-imperial btn-xs unit-merge-chip-btn'
      : 'btn btn-primary btn-xs unit-merge-chip-btn';

    if (preview.valid) {
      btn.textContent = preview.requiresPersonalClient
        ? `Verschmelzen · Klientel (+${preview.clientCost} G)`
        : 'Verschmelzen';
      btn.title = `HP ${preview.combinedHp}/${preview.newMaxHp} · Formierung ${preview.formationDays.toFixed(1)} T`;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        /** @type {any} */
        const cmd = {
          type: 'MERGE_UNITS',
          faction: 'rome',
          targetUnitId: targetUnit.id,
          sourceUnitIds: [sourceUnit.id],
        };
        if (preview.requiresPersonalClient) {
          cmd.allegiance = 'personal';
        }
        const res = this._dispatcher.dispatch(cmd);
        this._closeMergeChip();
        if (res && res.ok) {
          this.selectUnit(targetUnit.id);
        } else {
          this._eventBus.emit('ui:feedback', {
            tone: 'error',
            message: res?.reason || 'Verschmelzen nicht möglich',
          });
        }
      });
    } else {
      btn.textContent = 'Verschmelzen';
      btn.disabled = true;
      btn.title = preview.reason || 'Verschmelzen nicht möglich';
      const hintEl = document.createElement('div');
      hintEl.className = 'unit-merge-chip-hint';
      hintEl.textContent = preview.reason || 'Nicht möglich';
      chip.appendChild(hintEl);
    }
    chip.appendChild(btn);

    const clampedX = Math.max(120, Math.min(window.innerWidth - 120, clientX));
    const clampedY = Math.max(70, Math.min(window.innerHeight - 40, clientY - 18));
    chip.style.left = `${clampedX}px`;
    chip.style.top = `${clampedY}px`;
    document.body.appendChild(chip);

    this._mergeChipEl = chip;
    this._mergeChipOutsideHandler = (ev) => {
      if (this._mergeChipEl && ev.target instanceof Node && this._mergeChipEl.contains(ev.target)) {
        return;
      }
      this._closeMergeChip();
    };
    this._mergeChipKeyHandler = (ev) => {
      if (ev.key === 'Escape') {
        this._closeMergeChip();
      }
    };
    window.addEventListener('pointerdown', this._mergeChipOutsideHandler, true);
    window.addEventListener('keydown', this._mergeChipKeyHandler);
  }

  _closeMergeChip() {
    if (this._mergeChipOutsideHandler) {
      window.removeEventListener('pointerdown', this._mergeChipOutsideHandler, true);
      this._mergeChipOutsideHandler = null;
    }
    if (this._mergeChipKeyHandler) {
      window.removeEventListener('keydown', this._mergeChipKeyHandler);
      this._mergeChipKeyHandler = null;
    }
    if (this._mergeChipEl) {
      this._mergeChipEl.remove();
      this._mergeChipEl = null;
    }
  }
}
