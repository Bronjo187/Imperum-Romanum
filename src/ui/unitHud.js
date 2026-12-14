// @ts-check

import { SHIP_CLASSES } from '../units/unitTypes.js';
import { computePatrolTileBudget } from '../units/patrolZone.js';
import { estimateEtaDays } from '../units/unitsModule.js';
import { CURIA_CONFIG, ensureCuriaPolitics, isSenateSupplyBlockaded } from '../gameplay/politicsModule.js';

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
   */
  constructor({ root, patrolBanner, unitsModule, unitInput, eventBus, gameState = null, commandDispatcher = null }) {
    this._root = root;
    this._patrolBanner = patrolBanner;
    this._unitsModule = unitsModule;
    this._unitInput = unitInput;
    this._eventBus = eventBus;
    this._gameState = gameState;
    this._commandDispatcher = commandDispatcher;

    this._nameEl = /** @type {HTMLElement} */ (root.querySelector('[data-uh-name]'));
    this._badgeEl = /** @type {HTMLElement} */ (root.querySelector('[data-uh-badge]'));
    this._statusEl = /** @type {HTMLElement} */ (root.querySelector('[data-uh-status]'));
    this._hpEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-hp]'));
    this._coordsEl = /** @type {HTMLElement} */ (root.querySelector('[data-uh-coords]'));
    this._etaEl = /** @type {HTMLElement} */ (root.querySelector('[data-uh-eta]'));
    this._allegianceRowEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-allegiance-row]'));
    this._allegianceEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-allegiance]'));
    this._zoneRowEl = /** @type {HTMLElement} */ (root.querySelector('[data-uh-zone-row]'));
    this._zoneEl = /** @type {HTMLElement} */ (root.querySelector('[data-uh-zone]'));

    this._centerBtn = /** @type {HTMLButtonElement} */ (root.querySelector('[data-uh-center]'));
    this._patrolBtn = /** @type {HTMLButtonElement} */ (root.querySelector('[data-uh-patrol]'));
    this._cancelBtn = /** @type {HTMLButtonElement} */ (root.querySelector('[data-uh-cancel]'));
    this._bindWrapEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-uh-bind-wrap]'));
    this._bindBtn = /** @type {HTMLButtonElement | null} */ (root.querySelector('[data-uh-bind]'));
    this._patrolHintEl = /** @type {HTMLElement | null} */ (
      document.querySelector('[data-hint-patrol]')
    );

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

    this._eventBus.on('units:patrolModeChanged', ({ active }) => {
      this._syncPatrolModeBanner(active);
    });

    this._syncPatrolModeBanner(false);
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
   */
  update() {
    const selectedId = this._unitInput.selectedUnitId;
    const unit = selectedId !== null ? this._unitsModule.getUnitById(selectedId) : null;

    const visible = Boolean(unit);
    this._root.classList.toggle('is-visible', visible);
    this._root.setAttribute('aria-hidden', String(!visible));
    document.body.classList.toggle('has-unit-hud', visible);

    if (!unit) {
      this._zoneRowEl.hidden = true;
      this._patrolBtn.hidden = true;
      if (this._allegianceRowEl) this._allegianceRowEl.hidden = true;
      if (this._bindWrapEl) this._bindWrapEl.hidden = true;
      if (this._patrolHintEl) {
        this._patrolHintEl.hidden = true;
      }
      return;
    }

    this._nameEl.textContent = unit.name;

    if (unit.domain === 'sea') {
      const spec = SHIP_CLASSES[unit.shipClass || 'trireme'];
      const count = unit.shipCount || 1;
      const shipWord = count === 1 ? 'Schiff' : 'Schiffe';
      this._badgeEl.textContent = `${spec.label} · ${count} ${shipWord}`;
      this._badgeEl.dataset.domain = 'sea';
    } else if (unit.isEmbarked) {
      this._badgeEl.textContent = 'Legion · Auf Fähre (See)';
      this._badgeEl.dataset.domain = 'sea';
    } else {
      this._badgeEl.textContent = 'Legion · Land';
      this._badgeEl.dataset.domain = 'land';
    }

    if (unit.combatState === 'fighting') {
      this._statusEl.textContent = 'Im Gefecht';
      this._statusEl.dataset.state = 'fighting';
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
      this._hpEl.textContent = `${unit.hp} / ${unit.maxHp} HP`;
    }

    this._coordsEl.textContent = `(${unit.currentTile.col}, ${unit.currentTile.row})`;

    const remDist = computeRemainingDistanceTiles(unit);
    const etaDays = estimateEtaDays(unit);
    if (remDist > 0.01) {
      this._etaEl.textContent = `${remDist.toFixed(1)} Tiles · ${etaDays.toFixed(1)} T`;
    } else {
      this._etaEl.textContent = '—';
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
            this._allegianceEl.textContent = 'Klientel (Kasse leer!)';
            this._allegianceEl.dataset.tone = 'danger';
          } else {
            this._allegianceEl.textContent = 'Klientel-Armee (Eigene)';
            this._allegianceEl.dataset.tone = 'personal';
          }
        } else if (blockaded) {
          this._allegianceEl.textContent = 'Senat (Blockiert!)';
          this._allegianceEl.dataset.tone = 'danger';
        } else {
          this._allegianceEl.textContent = 'Mandat: Senat';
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
        this._zoneEl.textContent = `${unit.patrolZone.tiles.length} Tiles · Aktiv`;
      } else {
        this._zoneEl.textContent = `Budget: ${budget} Tiles`;
      }
    }

    const hasOrder =
      unit.state === 'moving' || unit.state === 'patrolling' || unit.state === 'intercepting';
    this._cancelBtn.disabled = !hasOrder;
  }
}
