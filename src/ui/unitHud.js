// @ts-check

import { LAND_CLASSES, SHIP_CLASSES } from '../units/unitTypes.js';
import { computePatrolTileBudget } from '../units/patrolZone.js';
import { estimateEtaDays } from '../units/unitsModule.js';
import { CURIA_CONFIG, ensureCuriaPolitics, isSenateSupplyBlockaded } from '../gameplay/politicsModule.js';
import { HERO_CATALOG, getHeroUsedCommandWeight } from '../gameplay/heroesModule.js';
import { getMergePreview, planBatchMerge } from '../gameplay/campaignModule.js';
import { getResearchLevel } from '../gameplay/researchModule.js';
import { isInHarborZone } from '../map/harborZone.js';

/**
 * Formatiert die entstehenden Truppen eines Batch-Merges knapp auf Deutsch
 * (z. B. „2 Legionen“ oder „1 Legion, 1 Kohorte“).
 * @param {Array<{ resultingClass: string | null }>} merges
 */
function formatBatchMergeSummary(merges) {
  let legioCount = 0;
  let cohorsCount = 0;
  for (let i = 0; i < merges.length; i++) {
    if (merges[i].resultingClass === 'legio') legioCount += 1;
    else cohorsCount += 1;
  }
  const parts = [];
  if (legioCount > 0) parts.push(`${legioCount} ${legioCount === 1 ? 'Legion' : 'Legionen'}`);
  if (cohorsCount > 0) parts.push(`${cohorsCount} ${cohorsCount === 1 ? 'Kohorte' : 'Kohorten'}`);
  return parts.join(', ');
}

/**
 * Berechnet die verbleibende geometrische Weglänge in Tiles für das Einheiten-HUD.
 * @param {import('../units/unitTypes.js').UnitEntity} unit
 */
function computeRemainingDistanceTiles(unit) {
  if (
    (unit.state !== 'moving' && unit.state !== 'patrolling') ||
    !unit.path ||
    unit.pathIndex >= unit.path.length
  ) {
    return 0;
  }

  let dist = 0;
  let px = unit.currPos.x;
  let py = unit.currPos.y;
  for (let i = unit.pathIndex; i < unit.path.length; i++) {
    const wp = unit.path[i];
    dist += Math.hypot(wp.col - px, wp.row - py);
    px = wp.col;
    py = wp.row;
  }
  return dist;
}

/** Eine Nachkommastelle mit deutschem Komma. */
function formatNumber(value) {
  return value.toFixed(1).replace('.', ',');
}

/** @param {import('../units/unitTypes.js').UnitEntity} unit */
function formatCombatStats(unit) {
  return `Tempo ${formatNumber(unit.speedTilesPerDay)} · Sicht ${unit.visionRadius} · Angr. ${unit.attack}`;
}

/** Kurzer Reparatur-Hinweis für eigene Flotten. */
function getRepairHint(mapGrid, gameState, unit) {
  if (!isInHarborZone(mapGrid, gameState, unit)) {
    return unit.hp < unit.maxHp ? ['Keine – nur im Hafengebiet', 'danger'] : ['Nur im Hafengebiet', ''];
  }
  if (unit.hp >= unit.maxHp) return ['Im Hafengebiet', ''];
  if (unit.combatState !== 'none') return ['Nach dem Kampf', ''];
  const blocked =
    unit.allegiance !== 'personal' && isSenateSupplyBlockaded(gameState?.factions?.rome);
  return blocked ? ['Senat blockiert', 'danger'] : ['Läuft (+5 HP/Tag)', 'personal'];
}

/**
 * Kompaktes Einheiten-HUD (unten links, im dunklen Gold-Stil der Chronicle Engine).
 * Nur sichtbar, wenn eine Einheit ausgewählt ist.
 */
export class UnitHud {
  /**
   * @param {object} params
   * @param {HTMLElement} params.root
   * @param {HTMLElement | null} params.patrolBanner
   * @param {import('../units/unitsModule.js').UnitsModule} params.unitsModule
   * @param {import('../units/unitInput.js').UnitInput} params.unitInput
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   * @param {import('../state/gameState.js').GameState | null} [params.gameState]
   * @param {import('../core/commandDispatcher.js').CommandDispatcher | null} [params.commandDispatcher]
   * @param {import('../map/mapGrid.js').MapGrid | null} [params.mapGrid]
   */
  constructor({ root, patrolBanner, unitsModule, unitInput, eventBus, gameState = null, commandDispatcher = null, mapGrid = null }) {
    this._mapGrid = mapGrid;
    this._root = root;
    this._patrolBanner = patrolBanner;
    this._unitsModule = unitsModule;
    this._unitInput = unitInput;
    this._eventBus = eventBus;
    this._gameState = gameState;
    this._commandDispatcher = commandDispatcher;

    this._nameEl = /** @type {HTMLElement} */ (root.querySelector('[data-uh-name]'));
    this._badgeEl = /** @type {HTMLElement} */ (root.querySelector('[data-uh-badge]'));
    this._singleStatsEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-single-stats]'));
    this._groupWrapEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-group]'));
    this._groupListEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-group-list]'));
    this._statusEl = /** @type {HTMLElement} */ (root.querySelector('[data-uh-status]'));
    this._hpEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-hp]'));
    this._repairRowEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-repair-row]'));
    this._repairEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-repair]'));
    this._lifeEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-life]'));
    this._lifeFillEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-life-fill]'));
    this._etaRowEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-eta-row]'));
    this._upkeepRowEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-upkeep-row]'));
    this._upkeepEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-upkeep]'));
    this._moreEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-more]'));
    this._coordsEl = /** @type {HTMLElement} */ (root.querySelector('[data-uh-coords]'));
    this._etaEl = /** @type {HTMLElement} */ (root.querySelector('[data-uh-eta]'));
    this._allegianceRowEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-allegiance-row]'));
    this._allegianceEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-allegiance]'));
    this._shipRoleRowEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-ship-role-row]'));
    this._shipRoleEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-ship-role]'));
    this._shipStatsRowEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-ship-stats-row]'));
    this._shipStatsEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-ship-stats]'));
    this._zoneRowEl = /** @type {HTMLElement} */ (root.querySelector('[data-uh-zone-row]'));
    this._zoneEl = /** @type {HTMLElement} */ (root.querySelector('[data-uh-zone]'));

    this._centerBtn = /** @type {HTMLButtonElement} */ (root.querySelector('[data-uh-center]'));
    this._patrolBtn = /** @type {HTMLButtonElement} */ (root.querySelector('[data-uh-patrol]'));
    this._cancelBtn = /** @type {HTMLButtonElement} */ (root.querySelector('[data-uh-cancel]'));
    this._disbandBtn = /** @type {HTMLButtonElement | null} */ (root.querySelector('[data-uh-disband]'));
    this._bindWrapEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-bind-wrap]'));
    this._bindBtn = /** @type {HTMLButtonElement | null} */ (root.querySelector('[data-uh-bind]'));
    this._heroWrapEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-hero-wrap]'));
    this._heroAssignedEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-hero-assigned]'));
    this._heroBadgeEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-hero-badge]'));
    this._heroUnassignBtn = /** @type {HTMLButtonElement | null} */ (root.querySelector('[data-uh-hero-unassign]'));
    this._heroAssignBtn = /** @type {HTMLButtonElement | null} */ (root.querySelector('[data-uh-hero-assign]'));
    this._mergeWrapEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-merge-wrap]'));
    this._mergeBodyEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-merge-body]'));
    this._groupMergeWrapEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-group-merge-wrap]'));
    this._groupMergeBtn = /** @type {HTMLButtonElement | null} */ (root.querySelector('[data-uh-group-merge-btn]'));
    this._groupBindWrapEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-group-bind-wrap]'));
    this._groupBindBtn = /** @type {HTMLButtonElement | null} */ (root.querySelector('[data-uh-group-bind-btn]'));
    this._patrolHintEl = /** @type {HTMLElement | null} */ (
      document.querySelector('[data-hint-patrol]')
    );
    this._lastGroupRenderKey = '';
    this._lastMergeRenderKey = '';
    /** @type {number | null} */
    this._pendingDisbandUnitId = null;
    this._pendingDisbandTimer = 0;

    if (this._groupMergeBtn) {
      this._groupMergeBtn.addEventListener('click', () => {
        if (this._groupMergeBtn?.disabled || !this._commandDispatcher || !this._gameState) return;
        const selectedIds = this._unitInput.selectedUnitIds || [];
        /** @type {import('../units/unitTypes.js').UnitEntity[]} */
        const ownLand = [];
        for (let i = 0; i < selectedIds.length; i++) {
          const u = this._unitsModule.getUnitById(selectedIds[i]);
          if (u && u.alive && u.faction === 'rome' && u.domain === 'land') {
            ownLand.push(u);
          }
        }
        if (ownLand.length < 2) return;
        const ownLandIds = ownLand.map((u) => u.id);
        const plan = planBatchMerge(this._gameState, ownLandIds, 'rome');
        if (!plan.valid || plan.merges.length === 0) {
          this._eventBus.emit('ui:feedback', {
            tone: 'error',
            message: plan.reason || 'Ausgewählte Truppen konnten nicht verschmolzen werden',
          });
          this._groupMergeBtn?.blur();
          return;
        }

        if (plan.totalClientCost > 0) {
          const rome = this._gameState.factions?.rome || null;
          const politics = rome ? ensureCuriaPolitics(rome) : null;
          const treasury = politics ? politics.treasury : 0;
          if (treasury < plan.totalClientCost) {
            this._eventBus.emit('ui:feedback', {
              tone: 'error',
              message: `Nicht genug Gold (${plan.totalClientCost} Gold für Klientel-Verschmelzung benötigt)`,
            });
            this._groupMergeBtn?.blur();
            return;
          }
        }

        /** @type {number[]} */
        const mergedTargetIds = [];
        /** @type {string | null} */
        let failedReason = null;
        for (let i = 0; i < plan.merges.length; i++) {
          const op = plan.merges[i];
          /** @type {any} */
          const cmd = {
            type: 'MERGE_UNITS',
            faction: 'rome',
            targetUnitId: op.targetUnitId,
            sourceUnitIds: op.sourceUnitIds,
          };
          if (op.requiresPersonalClient) {
            cmd.allegiance = 'personal';
          }
          const res = this._commandDispatcher.dispatch(cmd);
          if (res && res.ok) {
            mergedTargetIds.push(op.targetUnitId);
          } else if (!failedReason) {
            failedReason = res?.reason || 'Ausgewählte Truppen konnten nicht verschmolzen werden';
          }
        }

        if (mergedTargetIds.length > 0) {
          const survivingIds = [...mergedTargetIds, ...plan.remainingUnitIds];
          this._lastGroupRenderKey = '';
          this._lastMergeRenderKey = '';
          this._unitInput.selectUnits(survivingIds);
          if (failedReason) {
            this._eventBus.emit('ui:feedback', {
              tone: 'error',
              message: failedReason,
            });
          }
        } else {
          this._eventBus.emit('ui:feedback', {
            tone: 'error',
            message: failedReason || 'Ausgewählte Truppen konnten nicht verschmolzen werden',
          });
        }
        this._groupMergeBtn?.blur();
      });
    }

    if (this._groupBindBtn) {
      this._groupBindBtn.addEventListener('click', () => {
        if (this._groupBindBtn?.disabled || !this._commandDispatcher || !this._gameState) return;
        const selectedIds = this._unitInput.selectedUnitIds || [];
        /** @type {import('../units/unitTypes.js').UnitEntity[]} */
        const bindable = [];
        for (let i = 0; i < selectedIds.length; i++) {
          const u = this._unitsModule.getUnitById(selectedIds[i]);
          if (
            u &&
            u.alive &&
            u.faction === 'rome' &&
            (u.type === 'legion' || u.type === 'fleet') &&
            u.allegiance !== 'personal'
          ) {
            bindable.push(u);
          }
        }
        if (bindable.length === 0) return;

        const totalCost = bindable.length * CURIA_CONFIG.BIND_UNIT_COST;
        const rome = this._gameState.factions?.rome || null;
        const politics = rome ? ensureCuriaPolitics(rome) : null;
        const treasury = politics ? politics.treasury : 0;
        if (treasury < totalCost) {
          this._eventBus.emit('ui:feedback', {
            tone: 'error',
            message: `Nicht genug Gold (${totalCost} Gold für ${bindable.length} Einheiten benötigt)`,
          });
          this._groupBindBtn?.blur();
          return;
        }

        let boundCount = 0;
        let failedReason = null;
        for (let i = 0; i < bindable.length; i++) {
          const res = this._commandDispatcher.dispatch({
            type: 'BIND_UNIT_PERSONAL',
            faction: 'rome',
            unitId: bindable[i].id,
          });
          if (res && res.ok) {
            boundCount += 1;
          } else if (!failedReason) {
            failedReason =
              res?.reason === 'insufficient_treasury'
                ? `Nicht genug Gold (${totalCost} Gold benötigt)`
                : 'Einheit konnte nicht gebunden werden';
          }
        }

        if (boundCount > 0) {
          this._lastGroupRenderKey = '';
          this._eventBus.emit('ui:feedback', {
            tone: 'info',
            message: `${boundCount} ${boundCount === 1 ? 'Einheit' : 'Einheiten'} als Klientel gebunden (−${boundCount * CURIA_CONFIG.BIND_UNIT_COST} Gold)`,
          });
        } else if (failedReason) {
          this._eventBus.emit('ui:feedback', {
            tone: 'error',
            message: failedReason,
          });
        }
        this._groupBindBtn?.blur();
      });
    }

    if (this._mergeBodyEl) {
      this._mergeBodyEl.addEventListener('click', (e) => {
        const target = /** @type {HTMLElement | null} */ (e.target);
        const btn = /** @type {HTMLButtonElement | null} */ (target?.closest('[data-uh-merge-source]'));
        if (!btn || btn.disabled) return;
        const selectedId = this._unitInput.selectedUnitId;
        const sourceId = Number(btn.getAttribute('data-uh-merge-source'));
        const allegianceAttr = btn.getAttribute('data-uh-merge-allegiance');
        if (selectedId === null || !Number.isFinite(sourceId) || !this._commandDispatcher) return;

        /** @type {any} */
        const cmd = {
          type: 'MERGE_UNITS',
          faction: 'rome',
          targetUnitId: selectedId,
          sourceUnitIds: [sourceId],
        };
        if (allegianceAttr === 'personal') {
          cmd.allegiance = 'personal';
        }
        const res = this._commandDispatcher.dispatch(cmd);
        if (!res.ok) {
          this._eventBus.emit('ui:feedback', {
            message: res.reason || 'Truppen konnten nicht verschmolzen werden',
            tone: 'error',
          });
        } else {
          this._lastMergeRenderKey = '';
        }
        btn.blur();
      });
    }

    if (this._heroAssignBtn) {
      this._heroAssignBtn.addEventListener('click', () => {
        const selectedId = this._unitInput.selectedUnitId;
        if (selectedId === null || !this._commandDispatcher) return;
        const res = this._commandDispatcher.dispatch({
          type: 'ASSIGN_HERO',
          faction: 'rome',
          heroId: 'scipio_africanus',
          unitId: selectedId,
        });
        if (!res.ok) {
          this._eventBus.emit('ui:feedback', {
            message: res.reason || 'Kriegsheld konnte nicht zugewiesen werden',
            tone: 'error',
          });
        }
        this._heroAssignBtn?.blur();
      });
    }

    if (this._heroUnassignBtn) {
      this._heroUnassignBtn.addEventListener('click', () => {
        const selectedId = this._unitInput.selectedUnitId;
        if (selectedId === null || !this._commandDispatcher) return;
        const unit = this._unitsModule.getUnitById(selectedId);
        if (!unit || !unit.heroId) return;
        this._commandDispatcher.dispatch({
          type: 'UNASSIGN_HERO',
          faction: 'rome',
          heroId: unit.heroId,
          unitId: selectedId,
        });
        this._heroUnassignBtn?.blur();
      });
    }

    if (this._groupListEl) {
      this._groupListEl.addEventListener('click', (e) => {
        const target = /** @type {HTMLElement | null} */ (e.target);
        if (!target) return;
        const removeBtn = target.closest('[data-uh-remove]');
        if (removeBtn) {
          const id = Number(removeBtn.getAttribute('data-uh-remove'));
          if (Number.isFinite(id)) {
            this._unitInput.deselectUnit(id);
          }
          return;
        }
        const chipBtn = target.closest('[data-uh-focus-unit]');
        if (chipBtn) {
          const id = Number(chipBtn.getAttribute('data-uh-focus-unit'));
          if (Number.isFinite(id)) {
            this._unitInput.selectUnit(id);
          }
        }
      });
    }

    if (this._bindBtn) {
      this._bindBtn.addEventListener('click', () => {
        const selectedId = this._unitInput.selectedUnitId;
        if (selectedId === null || !this._commandDispatcher) return;
        const res = this._commandDispatcher.dispatch({
          type: 'BIND_UNIT_PERSONAL',
          faction: 'rome',
          unitId: selectedId,
        });
        if (!res.ok) {
          this._eventBus.emit('ui:feedback', {
            message:
              res.reason === 'insufficient_treasury'
                ? 'Nicht genug Gold (60 Gold benötigt)'
                : 'Einheit konnte nicht gebunden werden',
            tone: 'error',
          });
        }
        this._bindBtn?.blur();
      });
    }

    this._centerBtn.addEventListener('click', () => {
      this._unitInput.centerOnSelectedUnit();
      this._centerBtn.blur();
    });

    this._patrolBtn.addEventListener('click', () => {
      this._unitInput.togglePatrolPlacementMode();
      this._patrolBtn.blur();
    });

    this._cancelBtn.addEventListener('click', () => {
      if (this._unitInput.isPatrolPlacementMode) {
        this._unitInput.setPatrolPlacementMode(false);
      }
      this._unitInput.cancelSelectedOrder();
      this._cancelBtn.blur();
    });

    if (this._disbandBtn) {
      this._disbandBtn.addEventListener('click', () => {
        const selectedId = this._unitInput.selectedUnitId;
        if (selectedId === null || !this._commandDispatcher) return;
        const unit = this._unitsModule.getUnitById(selectedId);
        if (!unit || !unit.alive || unit.faction !== 'rome') return;
        if (unit.combatState && unit.combatState !== 'none') return;

        if (this._pendingDisbandUnitId !== unit.id) {
          this._pendingDisbandUnitId = unit.id;
          this._pendingDisbandTimer = 4.0;
          this._syncDisbandButton(unit);
          return;
        }

        this._clearPendingDisband();
        const res = this._commandDispatcher.dispatch({
          type: 'DISBAND_UNIT',
          faction: 'rome',
          unitId: unit.id,
        });
        if (!res.ok) {
          this._eventBus.emit('ui:feedback', {
            message: res.reason || 'Einheit konnte nicht aufgelöst werden',
            tone: 'error',
          });
        }
        this._disbandBtn?.blur();
      });
    }

    document.addEventListener('pointerdown', (e) => {
      if (this._pendingDisbandUnitId === null) return;
      const target = /** @type {Node | null} */ (e.target);
      if (this._disbandBtn && target && this._disbandBtn.contains(target)) return;
      this._clearPendingDisband();
    });

    window.addEventListener('keydown', (e) => {
      if (this._pendingDisbandUnitId !== null && e.key === 'Escape') {
        this._clearPendingDisband();
      }
    });

    this._eventBus.on('units:patrolModeChanged', ({ active }) => {
      this._syncPatrolModeBanner(active);
    });

    this._syncPatrolModeBanner(false);
  }

  _clearPendingDisband() {
    this._pendingDisbandUnitId = null;
    this._pendingDisbandTimer = 0;
  }

  _updateRepairHint(unit) {
    if (!this._repairRowEl || !this._repairEl) return;
    const show =
      unit.faction === 'rome' && unit.domain === 'sea' && unit.hp < unit.maxHp && Boolean(this._mapGrid);
    this._repairRowEl.hidden = !show;
    if (!show) return;
    const [text, tone] = getRepairHint(this._mapGrid, this._gameState, unit);
    this._repairEl.textContent = text;
    this._repairEl.dataset.tone = tone;
  }

  /**
   * Synchronisiert den Auflösen-Button (Ruhezustand, 2-Klick-Bestätigung oder Gefecht-Sperre).
   * @param {import('../units/unitTypes.js').UnitEntity | null} unit
   */
  _syncDisbandButton(unit) {
    if (!this._disbandBtn) return;
    const isOwnCombatUnit = Boolean(
      unit && unit.alive && unit.faction === 'rome' && (unit.type === 'legion' || unit.type === 'fleet')
    );
    this._disbandBtn.hidden = !isOwnCombatUnit;
    if (!isOwnCombatUnit || !unit) {
      this._disbandBtn.classList.remove('is-confirm');
      return;
    }

    const inCombat = Boolean(unit.combatState && unit.combatState !== 'none');
    if (inCombat) {
      if (this._pendingDisbandUnitId === unit.id) {
        this._clearPendingDisband();
      }
      this._disbandBtn.disabled = true;
      this._disbandBtn.classList.remove('is-confirm');
      this._disbandBtn.textContent = 'Auflösen';
      this._disbandBtn.title = 'Im Gefecht nicht auflösbar';
      return;
    }

    const isConfirm = this._pendingDisbandUnitId === unit.id;
    this._disbandBtn.disabled = false;
    this._disbandBtn.classList.toggle('is-confirm', isConfirm);
    this._disbandBtn.textContent = isConfirm ? 'Bestätigen?' : 'Auflösen';
    this._disbandBtn.title = isConfirm
      ? `Erneut klicken, um ${unit.name} endgültig aufzulösen`
      : `${unit.name} auflösen (spart laufenden Unterhalt)`;
  }

  /** @param {boolean} active */
  _syncPatrolModeBanner(active) {
    if (this._patrolBanner) {
      this._patrolBanner.classList.toggle('is-visible', active);
      this._patrolBanner.setAttribute('aria-hidden', String(!active));
    }
    this._patrolBtn.classList.toggle('is-active', active);
    this._patrolBtn.setAttribute('aria-pressed', String(active));
  }

  /**
   * Aktualisiert das Einheiten-HUD auf Basis von realDeltaTime (auch bei Pause!).
   * @param {number} [realDeltaTime=0]
   */
  update(realDeltaTime = 0) {
    if (this._pendingDisbandUnitId !== null && realDeltaTime > 0) {
      this._pendingDisbandTimer -= realDeltaTime;
      if (this._pendingDisbandTimer <= 0) {
        this._clearPendingDisband();
      }
    }

    const selectedIds = this._unitInput.selectedUnitIds || [];
    /** @type {import('../units/unitTypes.js').UnitEntity[]} */
    const selectedUnits = [];
    for (let i = 0; i < selectedIds.length; i++) {
      const u = this._unitsModule.getUnitById(selectedIds[i]);
      if (u && u.alive) {
        selectedUnits.push(u);
      }
    }

    const visible = selectedUnits.length > 0;
    this._root.classList.toggle('is-visible', visible);
    this._root.setAttribute('aria-hidden', String(!visible));
    document.body.classList.toggle('has-unit-hud', visible);

    if (!visible) {
      this._clearPendingDisband();
      this._lastGroupRenderKey = '';
      this._lastMergeRenderKey = '';
      this._zoneRowEl.hidden = true;
      this._patrolBtn.hidden = true;
      if (this._disbandBtn) this._disbandBtn.hidden = true;
      if (this._singleStatsEl) this._singleStatsEl.hidden = false;
      if (this._groupWrapEl) this._groupWrapEl.hidden = true;
      if (this._allegianceRowEl) this._allegianceRowEl.hidden = true;
      if (this._bindWrapEl) this._bindWrapEl.hidden = true;
      if (this._heroWrapEl) this._heroWrapEl.hidden = true;
      if (this._mergeWrapEl) this._mergeWrapEl.hidden = true;
      if (this._patrolHintEl) {
        this._patrolHintEl.hidden = true;
      }
      return;
    }

    // Gruppen-Ansicht (2+ Einheiten ausgewählt)
    if (selectedUnits.length > 1) {
      this._clearPendingDisband();
      this._lastMergeRenderKey = '';
      if (this._disbandBtn) this._disbandBtn.hidden = true;
      if (this._heroWrapEl) this._heroWrapEl.hidden = true;
      if (this._mergeWrapEl) this._mergeWrapEl.hidden = true;
      this._renderGroupView(selectedUnits);
      return;
    }

    // Einzel-Ansicht (1 Einheit ausgewählt — bestehende Logik unverändert)
    this._lastGroupRenderKey = '';
    if (this._singleStatsEl) this._singleStatsEl.hidden = false;
    if (this._groupWrapEl) this._groupWrapEl.hidden = true;
    const unit = selectedUnits[0];
    if (this._pendingDisbandUnitId !== null && this._pendingDisbandUnitId !== unit.id) {
      this._clearPendingDisband();
    }
    this._syncDisbandButton(unit);

    this._nameEl.textContent = unit.name;

    if (unit.domain === 'sea') {
      const spec = SHIP_CLASSES[unit.shipClass || 'trireme'];
      const count = unit.shipCount || 1;
      const shipWord = count === 1 ? 'Schiff' : 'Schiffe';
      this._badgeEl.textContent = `${spec.label} · ${count} ${shipWord}`;
      this._badgeEl.dataset.domain = 'sea';
      if (this._shipRoleRowEl && this._shipRoleEl) {
        this._shipRoleRowEl.hidden = false;
        this._shipRoleEl.textContent = spec.role || 'Kriegsschiff';
      }
      if (this._shipStatsRowEl && this._shipStatsEl) {
        this._shipStatsRowEl.hidden = false;
        this._shipStatsEl.textContent = formatCombatStats(unit);
      }
      if (this._upkeepRowEl) this._upkeepRowEl.hidden = true;
    } else {
      const landSpec = LAND_CLASSES[unit.landClass || 'legio'];
      const classLabel = landSpec ? landSpec.label : 'Legion';
      if (unit.isEmbarked) {
        this._badgeEl.textContent = `${classLabel} · Auf Fähre (See)`;
        this._badgeEl.dataset.domain = 'sea';
      } else {
        this._badgeEl.textContent = `${classLabel} · Land`;
        this._badgeEl.dataset.domain = 'land';
      }
      if (this._shipRoleRowEl && this._shipRoleEl) {
        this._shipRoleRowEl.hidden = !landSpec;
        if (landSpec) {
          this._shipRoleEl.textContent = landSpec.role;
        }
      }
      if (this._shipStatsRowEl && this._shipStatsEl) {
        this._shipStatsRowEl.hidden = false;
        const upkeepG = unit.upkeepPerDay || landSpec?.upkeepPerDay || 0;
        const upkeepGr = unit.upkeepGrainPerDay || landSpec?.upkeepGrainPerDay || 0;
        this._shipStatsEl.textContent = formatCombatStats(unit);
        if (this._upkeepRowEl && this._upkeepEl) {
          this._upkeepRowEl.hidden = false;
          this._upkeepEl.textContent = `${upkeepG} Gold · ${upkeepGr} Getreide/Tag`;
        }
      }
    }

    if (unit.combatState === 'fighting') {
      this._statusEl.textContent = 'Im Gefecht';
      this._statusEl.dataset.state = 'fighting';
    } else if (unit.state === 'forming') {
      const nowTick = this._gameState?.units?.baseTicksProcessed || 0;
      const remTicks = Math.max(0, (unit.formingUntilBaseTick || 0) - nowTick);
      const remDays = formatNumber(remTicks / 10);
      this._statusEl.textContent = `Formiert sich (${remDays} Tage)`;
      this._statusEl.dataset.state = 'moving';
    } else if (unit.embarkReadyAtTick > 0) {
      this._statusEl.textContent = unit.embarkingAtPort
        ? 'Einschiffen (Hafen)'
        : 'Einschiffen (Küste)';
      this._statusEl.dataset.state = 'moving';
    } else if (unit.state === 'intercepting') {
      this._statusEl.textContent = 'Fängt ab';
      this._statusEl.dataset.state = 'intercepting';
    } else if (unit.state === 'patrolling') {
      this._statusEl.textContent = 'Patrouilliert';
      this._statusEl.dataset.state = 'patrolling';
    } else if (unit.state === 'moving') {
      this._statusEl.textContent = 'Marschiert';
      this._statusEl.dataset.state = 'moving';
    } else {
      this._statusEl.textContent = 'Bereit';
      this._statusEl.dataset.state = 'idle';
    }

    if (this._hpEl) {
      this._hpEl.textContent = `${unit.hp} / ${unit.maxHp} LP`;
    }
    if (this._lifeEl) this._lifeEl.hidden = false;
    if (this._lifeFillEl) {
      // Gleiche Schwelle und Farben wie der Balken über den Einheiten
      const ratio = unit.maxHp > 0 ? Math.max(0, Math.min(1, unit.hp / unit.maxHp)) : 0;
      this._lifeFillEl.style.transform = `scaleX(${ratio})`;
      this._lifeFillEl.dataset.low = String(ratio < 0.45);
    }
    if (this._moreEl) this._moreEl.hidden = false;

    this._updateRepairHint(unit);

    this._coordsEl.textContent = `(${unit.currentTile.col}, ${unit.currentTile.row})`;

    const remDist = computeRemainingDistanceTiles(unit);
    const etaDays = estimateEtaDays(unit);
    if (this._etaRowEl) this._etaRowEl.hidden = remDist <= 0.01;
    if (remDist > 0.01) {
      this._etaEl.textContent = `in ${formatNumber(etaDays)} Tagen · ${formatNumber(remDist)} Felder`;
    }

    const isOwnCombatUnit =
      unit.faction === 'rome' && (unit.type === 'legion' || unit.type === 'fleet');
    if (this._allegianceRowEl && this._allegianceEl) {
      this._allegianceRowEl.hidden = !isOwnCombatUnit;
      if (isOwnCombatUnit) {
        const rome = this._gameState && this._gameState.factions ? this._gameState.factions.rome : null;
        const politics = ensureCuriaPolitics(rome);
        const blockaded = isSenateSupplyBlockaded(rome);
        if (unit.allegiance === 'personal') {
          if (politics && politics.treasury <= 0) {
            this._allegianceEl.textContent = 'Klientel · Kasse leer';
            this._allegianceEl.dataset.tone = 'danger';
          } else {
            this._allegianceEl.textContent = 'Eigene Klientel-Armee';
            this._allegianceEl.dataset.tone = 'personal';
          }
        } else if (blockaded) {
          this._allegianceEl.textContent = 'Senat · blockiert';
          this._allegianceEl.dataset.tone = 'danger';
        } else {
          this._allegianceEl.textContent = 'Senat';
          this._allegianceEl.dataset.tone = 'senate';
        }

        if (this._bindWrapEl && this._bindBtn) {
          const canShowBind = unit.allegiance !== 'personal';
          this._bindWrapEl.hidden = !canShowBind;
          if (canShowBind) {
            const treasury = politics ? politics.treasury : 0;
            this._bindBtn.disabled = treasury < CURIA_CONFIG.BIND_UNIT_COST;
          }
        }
      } else if (this._bindWrapEl) {
        this._bindWrapEl.hidden = true;
      }
    }

    const isOwnFleet = unit.type === 'fleet' && unit.faction === 'rome';
    this._zoneRowEl.hidden = !isOwnFleet;
    this._patrolBtn.hidden = !isOwnFleet;
    if (this._patrolHintEl) {
      this._patrolHintEl.hidden = !isOwnFleet;
    }

    if (isOwnFleet) {
      const budget = computePatrolTileBudget(unit.shipClass || 'trireme', unit.shipCount || 1);
      if (unit.patrolZone) {
        this._zoneEl.textContent = `aktiv · ${unit.patrolZone.tiles.length} Felder`;
      } else {
        this._zoneEl.textContent = `bis ${budget} Felder`;
      }
    }

    // Ein Hauptknopf: bei Flotten die Patrouille, sonst das Zentrieren
    this._centerBtn.classList.toggle('btn-primary', !isOwnFleet);
    this._centerBtn.classList.toggle('btn-secondary', isOwnFleet);

    const hasOrder =
      unit.state === 'moving' || unit.state === 'patrolling' || unit.state === 'intercepting';
    this._cancelBtn.disabled = !hasOrder;

    // Feldherrn-Zuweisung (nur für römische Land-Einheiten)
    if (this._heroWrapEl) {
      const isRomanLand = unit.faction === 'rome' && unit.domain === 'land';
      const romeHeroes = this._gameState?.factions?.rome?.heroes || {};
      const scipioUnlocked = Boolean(romeHeroes.scipio_africanus);

      if (!isRomanLand || (!unit.heroId && !scipioUnlocked)) {
        this._heroWrapEl.hidden = true;
      } else {
        this._heroWrapEl.hidden = false;
        if (unit.heroId && HERO_CATALOG[unit.heroId]) {
          const heroDef = HERO_CATALOG[unit.heroId];
          const atkPct = Math.round((heroDef.bonuses.attackMult - 1) * 100);
          const dmgPct = Math.round((1 - heroDef.bonuses.damageTakenMult) * 100);
          const spdPct = Math.round((heroDef.bonuses.speedMult - 1) * 100);
          if (this._heroAssignedEl) this._heroAssignedEl.hidden = false;
          if (this._heroAssignBtn) this._heroAssignBtn.hidden = true;
          if (this._heroBadgeEl) {
            this._heroBadgeEl.textContent = `Feldherr: ${heroDef.name}`;
            this._heroBadgeEl.title = `Aktive Boni: +${atkPct} % Angriff · −${dmgPct} % erlittener Schaden · +${spdPct} % Marschtempo · +35 % Volks-Siegesmoral`;
          }
        } else {
          const heroDef = HERO_CATALOG.scipio_africanus;
          const used = getHeroUsedCommandWeight(this._gameState, heroDef.id, 'rome');
          const unitWeight = unit.cohortWeight || 1;
          const canFit = used + unitWeight <= heroDef.maxCommandWeight;
          if (this._heroAssignedEl) this._heroAssignedEl.hidden = true;
          if (this._heroAssignBtn) {
            this._heroAssignBtn.hidden = false;
            this._heroAssignBtn.disabled = !canFit;
            this._heroAssignBtn.textContent = canFit
              ? `Scipio zuweisen (${used}/${heroDef.maxCommandWeight})`
              : `Kommando-Limit (${used}/${heroDef.maxCommandWeight})`;
            this._heroAssignBtn.title = canFit
              ? `Unterstellt ${unit.name} (${unitWeight}/4) Scipio Africanus (+20 % Angr., −15 % Schad., +10 % Tempo)`
              : `Kommando-Limit (${heroDef.maxCommandWeight}/${heroDef.maxCommandWeight}) reicht für ${unitWeight}/4 nicht aus`;
          }
        }
      }
    }

    this._updateMergeSection(unit);
  }

  /**
   * Rendert den Block „Truppen verschmelzen“ für ausgewählte eigene Land-Einheiten (< 4/4)
   * inkl. Forschungshinweis, Distanzhinweis, Vorschau und Klientel-Option (auch in der Pause).
   * @param {import('../units/unitTypes.js').UnitEntity} unit
   */
  _updateMergeSection(unit) {
    if (!this._mergeWrapEl || !this._mergeBodyEl) return;

    const unitWeight = typeof unit.cohortWeight === 'number' && unit.cohortWeight > 0 ? unit.cohortWeight : 1;
    const isMergeCandidate =
      unit.alive && unit.faction === 'rome' && unit.domain === 'land' && unitWeight < 4;

    if (!isMergeCandidate || !this._gameState) {
      this._mergeWrapEl.hidden = true;
      this._lastMergeRenderKey = '';
      return;
    }

    this._mergeWrapEl.hidden = false;

    const armyLvl = getResearchLevel(this._gameState, 'army', 'rome');
    if (armyLvl < 2) {
      const key = `locked:${unit.id}:${armyLvl}`;
      if (key !== this._lastMergeRenderKey) {
        this._lastMergeRenderKey = key;
        this._mergeBodyEl.innerHTML =
          '<div class="uh-merge-hint is-locked">Gesperrt · Benötigt Forschung: Heer II (Kohortentaktik)</div>';
      }
      return;
    }

    const allUnits = this._unitsModule.getAllUnits();
    const ux = typeof unit.currPos?.x === 'number' ? unit.currPos.x : unit.currentTile.col;
    const uy = typeof unit.currPos?.y === 'number' ? unit.currPos.y : unit.currentTile.row;
    const rome = this._gameState.factions?.rome || null;
    const politics = rome ? ensureCuriaPolitics(rome) : null;
    const treasury = politics ? politics.treasury : 0;

    /** @type {Array<{ other: import('../units/unitTypes.js').UnitEntity, preview: ReturnType<typeof getMergePreview> }>} */
    const neighbors = [];
    for (let i = 0; i < allUnits.length; i++) {
      const other = allUnits[i];
      if (!other || !other.alive || other.id === unit.id) continue;
      if (other.faction !== 'rome' || other.domain !== 'land') continue;
      const otherWeight = typeof other.cohortWeight === 'number' && other.cohortWeight > 0 ? other.cohortWeight : 1;
      const mergedWeight = unitWeight + otherWeight;
      if (mergedWeight !== 2 && mergedWeight !== 4) continue;

      const ox = typeof other.currPos?.x === 'number' ? other.currPos.x : other.currentTile.col;
      const oy = typeof other.currPos?.y === 'number' ? other.currPos.y : other.currentTile.row;
      const distSq = (ox - ux) * (ox - ux) + (oy - uy) * (oy - uy);
      if (distSq > 2.5 * 2.5) continue;

      const preview = getMergePreview(this._gameState, unit.id, [other.id], 'rome');
      neighbors.push({ other, preview });
    }

    if (neighbors.length === 0) {
      const key = `none:${unit.id}:${Math.round(ux)}:${Math.round(uy)}`;
      if (key !== this._lastMergeRenderKey) {
        this._lastMergeRenderKey = key;
        this._mergeBodyEl.innerHTML =
          '<div class="uh-merge-hint">Zweiten eigenen Trupp (≤ 2,5 Felder) heranführen</div>';
      }
      return;
    }

    let renderKey = `ok:${unit.id}:${unit.hp}:${unit.state}:${armyLvl}:${treasury}|`;
    for (let i = 0; i < neighbors.length; i++) {
      const { other, preview } = neighbors[i];
      renderKey += `${other.id}:${other.hp}:${other.state}:${preview.valid ? 1 : 0}:${preview.requiresPersonalClient ? 1 : 0}:${preview.reason || ''}|`;
    }
    if (renderKey === this._lastMergeRenderKey) return;
    this._lastMergeRenderKey = renderKey;

    let html = '';
    for (let i = 0; i < neighbors.length; i++) {
      const { other, preview } = neighbors[i];
      const totalWeight = unitWeight + (other.cohortWeight || 1);
      const targetLabel =
        totalWeight >= 4 ? 'Legion (4/4)' : totalWeight === 3 ? 'Kohorte (3/4)' : 'Kohorte (2/4)';

      if (preview.valid) {
        if (preview.requiresPersonalClient) {
          const canAfford = treasury >= preview.clientCost;
          html += `
            <div class="uh-merge-item">
              <button
                type="button"
                class="btn btn-secondary btn-xs uh-merge-btn"
                data-uh-merge-source="${other.id}"
                data-uh-merge-allegiance="personal"
                ${canAfford ? '' : 'disabled'}
                title="Senatsmehrheit fehlt – als Klientel-Legion verschmelzen (+${preview.clientCost} Gold, −6 Optimaten)"
              >
                Als Klientel verschmelzen (+${preview.clientCost} Gold)
              </button>
              <div class="uh-merge-meta">${other.name} → ${targetLabel} · HP ${preview.combinedHp}/${preview.newMaxHp} · ${preview.newUpkeepGold}G/${preview.newUpkeepGrain}Getr. · ${preview.formationDays.toFixed(1)} T</div>
            </div>
          `;
        } else {
          html += `
            <div class="uh-merge-item">
              <button
                type="button"
                class="btn btn-primary btn-xs uh-merge-btn"
                data-uh-merge-source="${other.id}"
                title="Mit ${other.name} zu ${targetLabel} verschmelzen"
              >
                Mit ${other.name} verschmelzen → ${targetLabel}
              </button>
              <div class="uh-merge-meta">HP ${preview.combinedHp}/${preview.newMaxHp} · ${preview.newUpkeepGold}G/${preview.newUpkeepGrain}Getr. · Formierung ${preview.formationDays.toFixed(1)} T</div>
            </div>
          `;
        }
      } else {
        html += `
          <div class="uh-merge-item">
            <button
              type="button"
              class="btn btn-secondary btn-xs uh-merge-btn"
              disabled
              title="${preview.reason || 'Verschmelzen derzeit nicht möglich'}"
            >
              Mit ${other.name} verschmelzen → ${targetLabel}
            </button>
            <div class="uh-merge-meta is-locked">${preview.reason || 'Nicht möglich'}</div>
          </div>
        `;
      }
    }

    this._mergeBodyEl.innerHTML = html;
  }

  /**
   * Rendert die kompakte Gruppen-Ansicht im Einheiten-HUD (2+ ausgewählte Einheiten).
   * @param {import('../units/unitTypes.js').UnitEntity[]} selectedUnits
   */
  _renderGroupView(selectedUnits) {
    if (this._singleStatsEl) this._singleStatsEl.hidden = true;
    if (this._groupWrapEl) this._groupWrapEl.hidden = false;
    this._zoneRowEl.hidden = true;
    // Reine Flottenverbände dürfen gemeinsam patrouillieren
    const fleetOnly = selectedUnits.every((u) => u.type === 'fleet' && u.faction === 'rome');
    this._patrolBtn.hidden = !fleetOnly;
    if (this._lifeEl) this._lifeEl.hidden = true;
    if (this._moreEl) this._moreEl.hidden = true;
    this._centerBtn.classList.remove('btn-primary');
    this._centerBtn.classList.add('btn-secondary');
    if (this._allegianceRowEl) this._allegianceRowEl.hidden = true;
    if (this._bindWrapEl) this._bindWrapEl.hidden = true;
    if (this._patrolHintEl) this._patrolHintEl.hidden = !fleetOnly;

    let landCount = 0;
    let seaCount = 0;
    let anyHasOrder = false;
    let renderKey = '';

    for (let i = 0; i < selectedUnits.length; i++) {
      const u = selectedUnits[i];
      if (u.domain === 'sea') seaCount += 1;
      else landCount += 1;
      if (u.state === 'moving' || u.state === 'patrolling' || u.state === 'intercepting') {
        anyHasOrder = true;
      }
      renderKey += `${u.id}:${u.hp}:${u.state}:${u.combatState}:${u.isEmbarked ? 1 : 0}|`;
    }

    this._nameEl.textContent = `${selectedUnits.length} Einheiten ausgewählt`;
    const parts = [];
    if (landCount > 0) parts.push(`${landCount} Land`);
    if (seaCount > 0) parts.push(`${seaCount} See`);
    this._badgeEl.textContent = parts.join(' · ') || 'Gruppe';
    this._badgeEl.dataset.domain = landCount > 0 && seaCount === 0 ? 'land' : 'sea';
    this._cancelBtn.disabled = !anyHasOrder;

    // Gruppen-Merge-Button (bei >= 2 eigenen Land-Einheiten)
    if (this._groupMergeWrapEl && this._groupMergeBtn) {
      const ownLand = [];
      for (let i = 0; i < selectedUnits.length; i++) {
        const u = selectedUnits[i];
        if (u.faction === 'rome' && u.domain === 'land') ownLand.push(u);
      }
      if (ownLand.length >= 2 && this._gameState) {
        this._groupMergeWrapEl.hidden = false;
        if (seaCount > 0) {
          this._groupMergeBtn.disabled = true;
          this._groupMergeBtn.textContent = 'Ausgewählte verschmelzen';
          this._groupMergeBtn.title = 'Nur Land-Einheiten können verschmolzen werden';
        } else {
          const ownLandIds = ownLand.map((u) => u.id);
          const plan = planBatchMerge(this._gameState, ownLandIds, 'rome');
          if (plan.valid && plan.merges.length > 0) {
            const rome = this._gameState.factions?.rome || null;
            const politics = rome ? ensureCuriaPolitics(rome) : null;
            const treasury = politics ? politics.treasury : 0;
            const canAfford = !plan.requiresPersonalClient || treasury >= plan.totalClientCost;
            const summary = formatBatchMergeSummary(plan.merges);
            const costSuffix = plan.requiresPersonalClient ? ` (+${plan.totalClientCost} G)` : '';

            this._groupMergeBtn.disabled = !canAfford;
            if (plan.merges.length === 1) {
              this._groupMergeBtn.textContent = `Ausgewählte verschmelzen${costSuffix}`;
              const op = plan.merges[0];
              const remNote =
                plan.remainingUnitIds.length > 0
                  ? ` · ${plan.remainingUnitIds.length} bleibt übrig`
                  : '';
              this._groupMergeBtn.title = canAfford
                ? `${plan.usedUnitCount} Truppen → ${summary} (HP ${op.combinedHp}/${op.newMaxHp}, Formierung ${op.formationDays.toFixed(1)} T)${remNote}`
                : `Nicht genug Gold (${plan.totalClientCost} Gold für Klientel-Legion benötigt)`;
            } else {
              this._groupMergeBtn.textContent = `Verschmelzen → ${summary}${costSuffix}`;
              const remCount = plan.remainingUnitIds.length;
              const remNote =
                remCount > 0
                  ? ` · ${remCount} ${remCount === 1 ? 'Einheit bleibt' : 'Einheiten bleiben'} übrig`
                  : '';
              this._groupMergeBtn.title = canAfford
                ? `${plan.usedUnitCount} Truppen → ${summary}${remNote}`
                : `Nicht genug Gold (${plan.totalClientCost} Gold für Klientel-Legionen benötigt)`;
            }
          } else {
            this._groupMergeBtn.disabled = true;
            this._groupMergeBtn.textContent = 'Ausgewählte verschmelzen';
            this._groupMergeBtn.title = plan.reason || 'Verschmelzen derzeit nicht möglich';
          }
        }
      } else {
        this._groupMergeWrapEl.hidden = true;
      }
    }

    // Gruppen-Bind-Button (alle ausgewählten ungebundenen Einheiten auf einmal an sich binden)
    if (this._groupBindWrapEl && this._groupBindBtn) {
      let bindableCount = 0;
      for (let i = 0; i < selectedUnits.length; i++) {
        const u = selectedUnits[i];
        if (
          u.alive &&
          u.faction === 'rome' &&
          (u.type === 'legion' || u.type === 'fleet') &&
          u.allegiance !== 'personal'
        ) {
          bindableCount += 1;
        }
      }
      if (bindableCount > 0 && this._gameState) {
        this._groupBindWrapEl.hidden = false;
        const rome = this._gameState.factions?.rome || null;
        const politics = rome ? ensureCuriaPolitics(rome) : null;
        const treasury = politics ? politics.treasury : 0;
        const totalCost = bindableCount * CURIA_CONFIG.BIND_UNIT_COST;
        const canAfford = treasury >= totalCost;
        const unitWord = bindableCount === 1 ? 'Einheit' : 'Einheiten';

        this._groupBindBtn.disabled = !canAfford;
        this._groupBindBtn.textContent =
          bindableCount === selectedUnits.length
            ? `Alle an mich binden · ${totalCost} G`
            : `${bindableCount} an mich binden · ${totalCost} G`;
        this._groupBindBtn.title = canAfford
          ? `Bindet ${bindableCount} ${unitWord} für ${totalCost} Gold (${bindableCount} × ${CURIA_CONFIG.BIND_UNIT_COST} G) als eigene Klientel-Armee`
          : `Nicht genug Gold (${totalCost} Gold für ${bindableCount} ${unitWord} benötigt)`;
      } else {
        this._groupBindWrapEl.hidden = true;
      }
    }

    if (!this._groupListEl || renderKey === this._lastGroupRenderKey) {
      return;
    }
    this._lastGroupRenderKey = renderKey;

    let html = '';
    for (let i = 0; i < selectedUnits.length; i++) {
      const u = selectedUnits[i];
      const domainTag =
        u.domain === 'sea'
          ? SHIP_CLASSES[u.shipClass || 'trireme']?.label || 'See'
          : u.isEmbarked
            ? 'Fähre'
            : LAND_CLASSES[u.landClass || 'legio']?.label || 'Land';
      const domainAttr = u.domain === 'sea' || u.isEmbarked ? 'sea' : 'land';
      const stateText =
        u.combatState === 'fighting'
          ? 'Kampf'
          : u.state === 'moving'
            ? 'Marsch'
            : u.state === 'patrolling'
              ? 'Patrouille'
              : u.state === 'intercepting'
                ? 'Abfang'
                : 'Bereit';

      html += `
        <div class="uh-group-row" data-uh-group-unit="${u.id}">
          <button
            type="button"
            class="uh-group-focus"
            data-uh-focus-unit="${u.id}"
            title="Nur ${u.name} auswählen"
          >
            <span class="uh-group-main">
              <span class="uh-group-tag" data-domain="${domainAttr}">${domainTag}</span>
              <span class="uh-group-name">${u.name}</span>
            </span>
            <span class="uh-group-meta">${u.hp}/${u.maxHp} · ${stateText}</span>
          </button>
          <button
            type="button"
            class="uh-group-remove"
            data-uh-remove="${u.id}"
            title="${u.name} aus Auswahl entfernen"
            aria-label="${u.name} aus Auswahl entfernen"
          >×</button>
        </div>
      `;
    }
    this._groupListEl.innerHTML = html;
  }
}
