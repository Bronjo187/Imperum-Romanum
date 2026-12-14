// @ts-check

import { PauseBanner } from './pauseBanner.js';
import { TimeControlsBar } from './timeControlsBar.js';
import { UnitHud } from './unitHud.js';
import { DilemmaModal } from './dilemmaModal.js';
import { CuriaModal } from './curiaModal.js';
import { RecruitmentModal } from './recruitmentModal.js';
import { TopbarTooltips } from './topbarTooltips.js';
import { computePatrolTileBudget } from '../units/patrolZone.js';
import { CURIA_CONFIG, ensureCuriaPolitics, isSenateSupplyBlockaded } from '../gameplay/politicsModule.js';

/**
 * UI-Manager (arbeitet strikt über realDeltaTime — bleibt auch bei Pause flüssig).
 * Koordiniert Topbar, Pause-Banner, Telemetrie-Inspector und einen stapelbaren
 * Demo-Modal-Dialog zum Testen von modalPauseCount.
 */
export class UIManager {
  /**
   * @param {object} params
   * @param {import('../time/timeSystem.js').TimeSystem} params.timeSystem
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   * @param {import('../core/engine.js').Engine} params.engine
   * @param {import('../units/unitsModule.js').UnitsModule} [params.unitsModule]
   * @param {import('../gameplay/campaignModule.js').CampaignModule} [params.campaignModule]
   * @param {import('../gameplay/politicsModule.js').PoliticsModule} [params.politicsModule]
   * @param {import('../gameplay/recruitmentModule.js').RecruitmentModule} [params.recruitmentModule]
   * @param {import('../core/commandDispatcher.js').CommandDispatcher} [params.commandDispatcher]
   * @param {import('../fog/fogOfWar.js').FogOfWarModule} [params.fogOfWar]
   * @param {import('../fog/fogRenderer.js').FogRenderer} [params.fogRenderer]
   * @param {import('../units/unitInput.js').UnitInput} [params.unitInput]
   * @param {() => void} params.onResetCamera
   * @param {(preset: 'overview' | 'alps' | 'apennines' | 'sicily') => void} [params.onFocusPreset]
   * @param {(visible: boolean) => void} [params.onToggleLogicOverlay]
   */
  constructor({
    timeSystem,
    gameState,
    eventBus,
    engine,
    unitsModule = null,
    campaignModule = null,
    politicsModule = null,
    recruitmentModule = null,
    commandDispatcher = null,
    fogOfWar = null,
    fogRenderer = null,
    unitInput = null,
    onResetCamera,
    onFocusPreset = null,
    onToggleLogicOverlay = null,
  }) {
    this._timeSystem = timeSystem;
    this._gameState = gameState;
    this._eventBus = eventBus;
    this._engine = engine;
    this._unitsModule = unitsModule;
    this._campaignModule = campaignModule;
    this._politicsModule = politicsModule;
    this._recruitmentModule = recruitmentModule;
    this._commandDispatcher = commandDispatcher;
    this._fogOfWar = fogOfWar;
    this._fogRenderer = fogRenderer;
    this._unitInput = unitInput;
    this._onFocusPreset = onFocusPreset;
    this._onToggleLogicOverlay = onToggleLogicOverlay;
    this._logicOverlayActive = false;

    const topBarRoot = /** @type {HTMLElement} */ (document.getElementById('time-controls-bar'));
    const pauseBannerEl = /** @type {HTMLElement} */ (document.getElementById('pause-banner'));

    this.timeControlsBar = new TimeControlsBar({
      root: topBarRoot,
      timeSystem,
      eventBus,
      onResetCamera,
    });

    this.pauseBanner = new PauseBanner({
      container: pauseBannerEl,
      timeSystem,
      eventBus,
    });

    const unitHudEl = document.getElementById('unit-hud');
    const patrolBannerEl = document.getElementById('patrol-mode-banner');
    /** @type {UnitHud | null} */
    this.unitHud =
      unitHudEl && unitsModule && unitInput
        ? new UnitHud({
            root: unitHudEl,
            patrolBanner: patrolBannerEl,
            unitsModule,
            unitInput,
            eventBus,
            gameState,
            commandDispatcher,
          })
        : null;

    this._modalHost = /** @type {HTMLElement} */ (document.getElementById('modal-stack-host'));
    this._logContainer = /** @type {HTMLElement} */ (document.getElementById('engine-event-log'));

    /** @type {DilemmaModal | null} */
    this.dilemmaModal =
      this._modalHost && commandDispatcher
        ? new DilemmaModal({
            modalHost: this._modalHost,
            commandDispatcher,
            eventBus,
          })
        : null;

    /** @type {CuriaModal | null} */
    this.curiaModal =
      this._modalHost && commandDispatcher
        ? new CuriaModal({
            modalHost: this._modalHost,
            gameState,
            unitsModule,
            commandDispatcher,
            eventBus,
          })
        : null;

    /** @type {RecruitmentModal | null} */
    this.recruitmentModal =
      this._modalHost && commandDispatcher && unitsModule && recruitmentModule
        ? new RecruitmentModal({
            modalHost: this._modalHost,
            gameState,
            unitsModule,
            recruitmentModule,
            commandDispatcher,
            eventBus,
          })
        : null;

    const richTooltipEl = document.getElementById('topbar-rich-tooltip');
    const metricsBarEl = document.getElementById('topbar-metrics-bar');
    /** @type {TopbarTooltips | null} */
    this.topbarTooltips =
      richTooltipEl && metricsBarEl
        ? new TopbarTooltips({
            tooltipEl: richTooltipEl,
            triggersRoot: metricsBarEl,
            gameState,
            unitsModule,
            recruitmentModule,
          })
        : null;

    /** Offener Info-Drawer für Subthemen ohne Einträge (Bauen / Forschung) */
    /** @type {'build' | 'research' | null} */
    this._activeInfoDrawerKey = null;
    /** @type {HTMLElement | null} */
    this._infoDrawerEl = null;

    this._refs = {
      realDt: /** @type {HTMLElement} */ (document.getElementById('val-real-dt')),
      gameDt: /** @type {HTMLElement} */ (document.getElementById('val-game-dt')),
      totalReal: /** @type {HTMLElement} */ (document.getElementById('val-total-real')),
      totalGame: /** @type {HTMLElement} */ (document.getElementById('val-total-game')),
      cameraPos: /** @type {HTMLElement} */ (document.getElementById('val-camera-pos')),

      baseCount: /** @type {HTMLElement} */ (document.getElementById('val-base-count')),
      dayCount: /** @type {HTMLElement} */ (document.getElementById('val-day-count')),
      politicalCount: /** @type {HTMLElement} */ (document.getElementById('val-political-count')),

      baseBar: /** @type {HTMLElement} */ (document.getElementById('bar-base-progress')),
      dayBar: /** @type {HTMLElement} */ (document.getElementById('bar-day-progress')),
      politicalBar: /** @type {HTMLElement} */ (document.getElementById('bar-political-progress')),

      manualFlag: /** @type {HTMLElement} */ (document.getElementById('val-manual-paused')),
      modalCount: /** @type {HTMLElement} */ (document.getElementById('val-modal-count')),
      effectivePaused: /** @type {HTMLElement} */ (document.getElementById('val-effective-paused')),
      unitsTicks: /** @type {HTMLElement} */ (document.getElementById('val-units-ticks')),
      unitsList: document.getElementById('val-units-list'),
      fleetClassSelect: /** @type {HTMLSelectElement | null} */ (document.getElementById('fleet-test-class')),
      fleetCountVal: document.getElementById('fleet-test-count'),
      fleetBudgetVal: document.getElementById('fleet-test-budget'),

      mapLogicStats: document.getElementById('val-map-logic-stats'),
      drawCalls: document.getElementById('val-draw-calls'),
      fogExplored: document.getElementById('val-fog-explored'),
      fogVisible: document.getElementById('val-fog-visible'),
      fogUpdates: document.getElementById('val-fog-updates'),
      devFogTopBtn: /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-dev-fog-top')),
      devFogTopLabel: document.getElementById('val-dev-fog-top-label'),
      devFogInspectorBtn: /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-dev-fog-inspector')),
      campGrain: document.getElementById('val-camp-grain'),
      campSenate: document.getElementById('val-camp-senate'),
      campPeople: document.getElementById('val-camp-people'),
      campStats: document.getElementById('val-camp-stats'),
      campActors: document.getElementById('val-camp-actors'),
      hudPillArmies: document.getElementById('hud-pill-armies'),
      hudResArmies: document.getElementById('hud-res-armies'),
      hudPillShips: document.getElementById('hud-pill-ships'),
      hudResShips: document.getElementById('hud-res-ships'),
      hudPillGrain: document.getElementById('hud-pill-grain'),
      hudPillGold: document.getElementById('hud-pill-gold'),
      hudResGold: document.getElementById('hud-res-gold'),
      hudResGoldDelta: document.getElementById('hud-res-gold-delta'),
      hudPillFerries: document.getElementById('hud-pill-ferries'),
      hudResFerries: document.getElementById('hud-res-ferries'),
      hudResFerriesTotal: document.getElementById('hud-res-ferries-total'),
      hudResFerriesMeta: document.getElementById('hud-res-ferries-meta'),
      hudPillSenate: document.getElementById('hud-pill-senate'),
      hudResGrain: document.getElementById('hud-res-grain'),
      hudResSenate: document.getElementById('hud-res-senate'),
      hudBarSenate: document.getElementById('hud-bar-senate'),
      hudResPeople: document.getElementById('hud-res-people'),
      hudBarPeople: document.getElementById('hud-bar-people'),
      navIconRecruit: /** @type {HTMLButtonElement | null} */ (document.getElementById('nav-icon-recruit')),
      navIconBuild: /** @type {HTMLButtonElement | null} */ (document.getElementById('nav-icon-build')),
      navIconSenate: /** @type {HTMLButtonElement | null} */ (document.getElementById('nav-icon-senate')),
      navIconResearch: /** @type {HTMLButtonElement | null} */ (document.getElementById('nav-icon-research')),
      navBadgeRecruit: document.getElementById('nav-badge-recruit'),
      navDotSenate: document.getElementById('nav-dot-senate'),
      inspectorPanel: document.getElementById('inspector-panel'),
      devUiToggleBtn: /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-toggle-dev-ui')),
      inspectorHideBtn: /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-toggle-inspector')),
      eventToastStack: document.getElementById('event-toast-stack'),
      feedbackToast: document.getElementById('ui-feedback-toast'),
      terrainTooltip: document.getElementById('terrain-tooltip'),
      ttRegion: document.getElementById('tt-region'),
      ttTerrain: document.getElementById('tt-terrain'),
      ttPassability: document.getElementById('tt-passability'),
      ttCoords: document.getElementById('tt-coords'),
    };

    /** Engine- & Karten-Inspector startet standardmäßig ausgeblendet */
    this._isInspectorOpen = false;
    this._modalCounter = 0;
    this._lastLogHeadId = -1;
    this._lastUnitsRenderKey = '';
    this._lastCampaignRenderKey = '';
    this._lastFogVersion = -1;
    this._feedbackTimer = 0;
    /** @type {Array<{ el: HTMLElement, ttl: number }>} */
    this._eventToasts = [];

    this._eventBus.on('ui:feedback', ({ message, tone = 'info' }) => {
      this._showFeedbackToast(message, tone);
    });

    this._eventBus.on('ui:drawerStateChanged', () => {
      this._syncSubpanelButtons();
    });

    this._eventBus.on('units:spawned', () => {
      this._lastCampaignRenderKey = '';
      this._renderCampaignInspector();
    });

    this._eventBus.on('units:removed', () => {
      this._lastCampaignRenderKey = '';
      this._renderCampaignInspector();
    });

    this._eventBus.on('campaign:caravanDelivered', () => {
      this._pushEventToast('Getreide-Karawane in Ostia eingetroffen (+35 Getreide)', 'success');
    });

    this._eventBus.on('politics:curiaUpdated', () => {
      this._lastCampaignRenderKey = '';
      this._renderCampaignInspector();
    });

    this._eventBus.on('transports:changed', () => {
      this._lastCampaignRenderKey = '';
      this._renderCampaignInspector();
    });

    this._eventBus.on('recruitment:completed', ({ order, unit, pool }) => {
      this._lastCampaignRenderKey = '';
      this._renderCampaignInspector();
      if (order?.kind === 'transport') {
        this._pushEventToast(
          `Transportschiff (Fähre) fertiggestellt — Pool: ${pool?.available ?? 0}/${pool?.total ?? 0} frei`,
          'success'
        );
      } else if (unit) {
        this._pushEventToast(
          `${unit.name} in ${order.locationName} einsatzbereit!`,
          'gold'
        );
      }
    });

    this._eventBus.on('units:transportShortage', ({ unitName }) => {
      this._pushEventToast(
        `${unitName} gestoppt: Keine freie Fähre mehr für die Überfahrt verfügbar!`,
        'danger'
      );
    });

    this._eventBus.on('politics:dilemmaResolved', ({ resultText }) => {
      if (resultText) {
        this._pushEventToast(resultText, 'gold');
      }
    });

    this._eventBus.on('politics:unitBoundPersonal', ({ unitName }) => {
      this._pushEventToast(`${unitName} schwört persönliche Treue (Klientel-Armee, −3 Gold/Tag)`, 'gold');
      this._lastCampaignRenderKey = '';
      this._renderCampaignInspector();
    });

    this._eventBus.on('politics:senateSubverted', ({ seatBonus }) => {
      this._pushEventToast(`Senat unterwandert! Dauerhafte Gefolgsleute: +${seatBonus}`, 'gold');
    });

    this._eventBus.on('politics:autocracyProclaimed', () => {
      this._pushEventToast(
        'PRINZIPAT AUSGERUFEN! Senat entmachtet — Republikanische Gegenarmee rückt aus dem Norden an!',
        'danger'
      );
    });

    this._eventBus.on('campaign:unitDefeated', ({ type, name, respawnedImmediately }) => {
      if (type === 'pirate') {
        this._pushEventToast('Classis Tyrrhena versenkt Piraten! (+4 Volk, +3 Senat)', 'gold');
      } else if (type === 'barbarian') {
        this._pushEventToast('Barbaren-Trupp im Norden besiegt! (+10 Senat)', 'gold');
      } else if (type === 'caravan') {
        this._pushEventToast('Karawane von Piraten versenkt! (-10 Volk)', 'danger');
      } else if (type === 'fleet') {
        const msg = respawnedImmediately
          ? `${name || 'Classis Tyrrhena'} versenkt! Ersatz-Flottille (gleicher Typ) direkt bei Rom/Ostia bereitgestellt.`
          : `${name || 'Classis Tyrrhena'} versenkt! (-8 Senat, -6 Volk)`;
        this._pushEventToast(msg, 'danger');
      } else if (type === 'legion') {
        const msg = respawnedImmediately
          ? `${name || 'Legio I Italica'} besiegt! Ersatz-Legion direkt in Rom bereitgestellt.`
          : `${name || 'Legio I Italica'} besiegt! (-8 Senat, -6 Volk)`;
        this._pushEventToast(msg, 'danger');
      } else if (type === 'carthageArmy' || type === 'carthageFleet') {
        this._pushEventToast(`${name || 'Karthagische Einheit'} besiegt! (+45 Gold, +8 Militaristen)`, 'gold');
      }
    });

    this._bindInspectorButtons();
    this._bindFleetTestControls();
    this._bindFogControls();
    this._renderMapSummary();
    this._renderUnitsInspector();
    this._renderFogStats();
    this._renderCampaignInspector();
  }

  _bindFogControls() {
    const syncFogButtons = (disabled) => {
      const fogActive = !disabled;
      const topBtn = this._refs.devFogTopBtn;
      if (topBtn) {
        topBtn.classList.toggle('is-active', fogActive);
        topBtn.classList.toggle('is-off', !fogActive);
        topBtn.setAttribute('aria-pressed', String(fogActive));
      }
      if (this._refs.devFogTopLabel) {
        this._refs.devFogTopLabel.textContent = fogActive ? 'DEV · Nebel: AN' : 'DEV · Nebel: AUS';
      }

      const inspBtn = this._refs.devFogInspectorBtn;
      if (inspBtn) {
        inspBtn.classList.toggle('is-active', fogActive);
        inspBtn.setAttribute('aria-pressed', String(fogActive));
        inspBtn.textContent = fogActive ? '3D-Kriegsnebel: AN' : '3D-Kriegsnebel: AUS';
      }
    };

    const toggleHandler = (btn) => {
      if (!this._fogRenderer) return;
      this._fogRenderer.toggleDevFogDisabled();
      if (btn instanceof HTMLElement) btn.blur();
    };

    if (this._refs.devFogTopBtn) {
      this._refs.devFogTopBtn.addEventListener('click', () => toggleHandler(this._refs.devFogTopBtn));
    }
    if (this._refs.devFogInspectorBtn) {
      this._refs.devFogInspectorBtn.addEventListener('click', () => toggleHandler(this._refs.devFogInspectorBtn));
    }

    const resetFogBtn = document.getElementById('btn-reset-fog');
    if (resetFogBtn && this._fogOfWar) {
      resetFogBtn.addEventListener('click', () => {
        this._fogOfWar?.resetFactionFog('rome');
        this._fogRenderer?.syncTexture(true);
        this._lastFogVersion = -1;
        this._renderFogStats();
        resetFogBtn.blur();
      });
    }

    this._eventBus.on('fog:devOverrideChanged', ({ disabled }) => {
      syncFogButtons(disabled);
    });

    syncFogButtons(Boolean(this._fogRenderer && this._fogRenderer.isDevFogDisabled));
  }

  _bindFleetTestControls() {
    const unitsModule = this._unitsModule;
    if (!unitsModule) return;

    const selectEl = this._refs.fleetClassSelect;
    const decBtn = document.getElementById('btn-fleet-dec');
    const incBtn = document.getElementById('btn-fleet-inc');

    const syncDisplay = () => {
      const fleet = unitsModule.getUnitById(2);
      if (!fleet) return;
      if (selectEl) selectEl.value = fleet.shipClass || 'trireme';
      if (this._refs.fleetCountVal) this._refs.fleetCountVal.textContent = String(fleet.shipCount || 1);
      if (this._refs.fleetBudgetVal) {
        const budget = computePatrolTileBudget(fleet.shipClass || 'trireme', fleet.shipCount || 1);
        this._refs.fleetBudgetVal.textContent = `${budget} Tiles`;
      }
      if (this._unitInput) {
        this._unitInput.refreshPatrolPreview();
      }
    };

    if (selectEl) {
      selectEl.addEventListener('change', () => {
        unitsModule.setFleetConfig(2, {
          shipClass: /** @type {'liburna' | 'trireme' | 'quinquereme'} */ (selectEl.value),
        });
        syncDisplay();
        selectEl.blur();
      });
    }

    if (decBtn) {
      decBtn.addEventListener('click', () => {
        const fleet = unitsModule.getUnitById(2);
        if (!fleet) return;
        unitsModule.setFleetConfig(2, { shipCount: Math.max(1, (fleet.shipCount || 1) - 1) });
        syncDisplay();
        decBtn.blur();
      });
    }

    if (incBtn) {
      incBtn.addEventListener('click', () => {
        const fleet = unitsModule.getUnitById(2);
        if (!fleet) return;
        unitsModule.setFleetConfig(2, { shipCount: Math.min(9, (fleet.shipCount || 1) + 1) });
        syncDisplay();
        incBtn.blur();
      });
    }

    // Klick auf Einheiten-Eintrag im Inspector wählt Einheit direkt aus
    if (this._refs.unitsList && this._unitInput) {
      this._refs.unitsList.addEventListener('click', (e) => {
        const target = e.target instanceof HTMLElement ? e.target.closest('[data-unit-id]') : null;
        if (!target) return;
        const unitId = Number(target.getAttribute('data-unit-id'));
        if (Number.isFinite(unitId)) {
          this._unitInput?.selectUnit(unitId);
        }
      });
    }

    syncDisplay();
  }

  /**
   * @param {string} message
   * @param {'info' | 'error'} [tone='info']
   */
  _showFeedbackToast(message, tone = 'info') {
    const el = this._refs.feedbackToast;
    if (!el) return;
    el.textContent = message;
    el.dataset.tone = tone;
    el.classList.add('is-visible');
    this._feedbackTimer = 2.0;
  }

  _renderMapSummary() {
    const summary = this._gameState.map.summary;
    if (!summary || !this._refs.mapLogicStats) return;
    this._refs.mapLogicStats.textContent =
      `Land: ${summary.landPassableCells} · Gebirge: ${summary.mountainBlockadeCells} · Pässe: ${summary.mountainPassCells}`;
  }

  _bindInspectorButtons() {
    const openModalBtn = document.getElementById('btn-open-demo-modal');
    if (openModalBtn) {
      openModalBtn.addEventListener('click', () => {
        this.openDemoModal();
        openModalBtn.blur();
      });
    }

    const openCuriaBtn = document.getElementById('btn-open-curia');
    if (openCuriaBtn && this.curiaModal) {
      openCuriaBtn.addEventListener('click', () => {
        this._toggleSubpanel('senate');
        openCuriaBtn.blur();
      });
    }

    if (this._refs.hudPillArmies) {
      this._refs.hudPillArmies.addEventListener('click', () => {
        this._toggleSubpanel('recruit');
        if (this._refs.hudPillArmies instanceof HTMLElement) this._refs.hudPillArmies.blur();
      });
    }

    if (this._refs.hudPillShips) {
      this._refs.hudPillShips.addEventListener('click', () => {
        this._toggleSubpanel('recruit');
        if (this._refs.hudPillShips instanceof HTMLElement) this._refs.hudPillShips.blur();
      });
    }

    if (this._refs.hudPillGold) {
      this._refs.hudPillGold.addEventListener('click', () => {
        this._toggleSubpanel('senate');
        if (this._refs.hudPillGold instanceof HTMLElement) this._refs.hudPillGold.blur();
      });
    }

    if (this._refs.hudPillFerries) {
      this._refs.hudPillFerries.addEventListener('click', () => {
        this._toggleSubpanel('recruit');
        if (this._refs.hudPillFerries instanceof HTMLElement) this._refs.hudPillFerries.blur();
      });
    }

    if (this._refs.hudPillSenate) {
      this._refs.hudPillSenate.addEventListener('click', () => {
        this._toggleSubpanel('senate');
        if (this._refs.hudPillSenate instanceof HTMLElement) this._refs.hudPillSenate.blur();
      });
    }

    const bindPict = (btn, key) => {
      if (!btn) return;
      btn.addEventListener('click', () => {
        this._toggleSubpanel(key);
        btn.blur();
      });
    };
    bindPict(this._refs.navIconRecruit, 'recruit');
    bindPict(this._refs.navIconBuild, 'build');
    bindPict(this._refs.navIconSenate, 'senate');
    bindPict(this._refs.navIconResearch, 'research');

    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && this._activeInfoDrawerKey) {
          e.stopPropagation();
          this._closeInfoDrawer();
        }
      },
      true
    );

    this._bindInspectorButtonsTail();
  }

  /**
   * Öffnet oder schließt genau ein rechtes Subthemen-Fenster (wechselt flüssig zwischen Piktogrammen).
   * @param {'recruit' | 'build' | 'senate' | 'research'} panelKey
   */
  _toggleSubpanel(panelKey) {
    if (panelKey === 'recruit') {
      const wasOpen = Boolean(this.recruitmentModal?.isOpen);
      this.curiaModal?.close();
      this._closeInfoDrawer();
      if (wasOpen) {
        this.recruitmentModal?.close();
      } else {
        this.recruitmentModal?.open();
      }
      this._syncSubpanelButtons();
      return;
    }

    if (panelKey === 'senate') {
      const wasOpen = Boolean(this.curiaModal?.isOpen);
      this.recruitmentModal?.close();
      this._closeInfoDrawer();
      if (wasOpen) {
        this.curiaModal?.close();
      } else {
        this.curiaModal?.open();
      }
      this._syncSubpanelButtons();
      return;
    }

    // Subthemen ohne bisherige Einträge (Bauen / Forschung): ruhiges rechtes Fenster ohne Fake-Buttons
    const wasSame = this._activeInfoDrawerKey === panelKey;
    this.recruitmentModal?.close();
    this.curiaModal?.close();
    this._closeInfoDrawer();
    if (!wasSame) {
      this._openInfoDrawer(panelKey);
    }
    this._syncSubpanelButtons();
  }

  /**
   * @param {'build' | 'research'} key
   */
  _openInfoDrawer(key) {
    if (!this._modalHost) return;
    this._activeInfoDrawerKey = key;

    const meta =
      key === 'build'
        ? {
            kicker: 'AEDIFICIA · PROVINZAUSBAU',
            title: 'Bauen',
            note: 'Für diesen Bereich sind noch keine Bauprojekte hinterlegt. Sobald das Provinz- & Gebäudesystem umgesetzt wird, erscheinen die Einträge direkt hier.',
          }
        : {
            kicker: 'DOCTRINA · REFORMEN',
            title: 'Forschung',
            note: 'Für diesen Bereich sind noch keine Lehren oder Reformen hinterlegt. Sobald das Forschungssystem umgesetzt wird, erscheinen die Einträge direkt hier.',
          };

    const layer = document.createElement('div');
    layer.id = `subpanel-info-${key}`;
    layer.className = 'drawer-layer info-drawer-layer';
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-modal', 'false');
    layer.setAttribute('aria-label', meta.title);

    layer.innerHTML = `
      <div class="drawer-card info-drawer-card">
        <header class="drawer-header">
          <div>
            <span class="recruit-kicker">${meta.kicker}</span>
            <h2 class="recruit-title">${meta.title}</h2>
          </div>
          <button type="button" class="btn btn-ghost btn-xs" data-info-close aria-label="${meta.title} schließen">✕</button>
        </header>
        <div class="info-drawer-body">
          <p>${meta.note}</p>
        </div>
      </div>
    `;

    const closeBtn = layer.querySelector('[data-info-close]');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => this._closeInfoDrawer());
    }

    this._infoDrawerEl = layer;
    this._modalHost.appendChild(layer);
    this._syncSubpanelButtons();
  }

  _closeInfoDrawer() {
    this._activeInfoDrawerKey = null;
    if (this._infoDrawerEl) {
      this._infoDrawerEl.remove();
      this._infoDrawerEl = null;
    }
    this._syncSubpanelButtons();
  }

  _syncSubpanelButtons() {
    const states = [
      [this._refs.navIconRecruit, Boolean(this.recruitmentModal?.isOpen)],
      [this._refs.navIconBuild, this._activeInfoDrawerKey === 'build'],
      [this._refs.navIconSenate, Boolean(this.curiaModal?.isOpen)],
      [this._refs.navIconResearch, this._activeInfoDrawerKey === 'research'],
    ];
    for (let i = 0; i < states.length; i++) {
      const btn = /** @type {HTMLButtonElement | null} */ (states[i][0]);
      const active = /** @type {boolean} */ (states[i][1]);
      if (!btn) continue;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
  }

  _bindInspectorButtonsTail() {

    const testDilemmaBtn = document.getElementById('btn-test-dilemma');
    if (testDilemmaBtn && this._politicsModule) {
      testDilemmaBtn.addEventListener('click', () => {
        this._politicsModule?.triggerTestDilemma('rome');
        testDilemmaBtn.blur();
      });
    }

    const resetClockBtn = document.getElementById('btn-reset-clock');
    if (resetClockBtn) {
      resetClockBtn.addEventListener('click', () => {
        this._timeSystem.reset({ keepPauseState: true });
        resetClockBtn.blur();
      });
    }

    const devUiToggleBtn = this._refs.devUiToggleBtn;
    const inspectorHideBtn = this._refs.inspectorHideBtn;
    if (devUiToggleBtn) {
      devUiToggleBtn.addEventListener('click', () => {
        this._setInspectorOpen(!this._isInspectorOpen);
        devUiToggleBtn.blur();
      });
    }
    if (inspectorHideBtn) {
      inspectorHideBtn.addEventListener('click', () => {
        this._setInspectorOpen(false);
        inspectorHideBtn.blur();
      });
    }
    // Startzustand explizit synchronisieren (standardmäßig ausgeblendet)
    this._setInspectorOpen(this._isInspectorOpen);

    const overlayBtn = document.getElementById('btn-toggle-logic-overlay');
    if (overlayBtn && this._onToggleLogicOverlay) {
      overlayBtn.addEventListener('click', () => {
        this._logicOverlayActive = !this._logicOverlayActive;
        this._onToggleLogicOverlay(this._logicOverlayActive);
        overlayBtn.classList.toggle('is-active', this._logicOverlayActive);
        overlayBtn.setAttribute('aria-pressed', String(this._logicOverlayActive));
        overlayBtn.textContent = this._logicOverlayActive
          ? '2D-Logik-Overlay: AN'
          : '2D-Logik-Overlay: AUS';
        overlayBtn.blur();
      });
    }

    const presetButtons = document.querySelectorAll('[data-cam-preset]');
    for (const btn of presetButtons) {
      btn.addEventListener('click', () => {
        const preset = /** @type {'overview' | 'alps' | 'apennines' | 'sicily'} */ (
          btn.getAttribute('data-cam-preset')
        );
        if (this._onFocusPreset && preset) {
          this._onFocusPreset(preset);
        }
        if (btn instanceof HTMLElement) btn.blur();
      });
    }
  }

  /**
   * Blendet den rechten Engine- & Karten-Inspector synchron mit dem Topbar-Toggle ein/aus.
   * Funktioniert jederzeit über realDeltaTime / DOM-Events (auch im Pause-Modus).
   * @param {boolean} isOpen
   */
  _setInspectorOpen(isOpen) {
    this._isInspectorOpen = Boolean(isOpen);
    const inspectorPanel = this._refs.inspectorPanel;
    const devUiBtn = this._refs.devUiToggleBtn;
    const inspectorHideBtn = this._refs.inspectorHideBtn;

    if (inspectorPanel) {
      inspectorPanel.classList.toggle('is-hidden', !this._isInspectorOpen);
      inspectorPanel.classList.remove('is-collapsed');
      inspectorPanel.setAttribute('aria-hidden', String(!this._isInspectorOpen));
    }
    if (devUiBtn) {
      devUiBtn.classList.toggle('is-active', this._isInspectorOpen);
      devUiBtn.setAttribute('aria-pressed', String(this._isInspectorOpen));
    }
    if (inspectorHideBtn) {
      inspectorHideBtn.textContent = 'Ausblenden';
    }
  }

  /**
   * Öffnet ein echtes, stapelbares Demo-Modal, das modalPauseCount inkrementiert
   * und beim Schließen per Token sauber dekrementiert.
   */
  openDemoModal() {
    this._modalCounter += 1;
    const modalNumber = this._modalCounter;
    const title = modalNumber === 1 ? 'Diplomatische Depesche' : `Verschachteltes Ereignis #${modalNumber}`;
    const token = this._timeSystem.pauseStack.pushModalPause(title);

    const depth = this._timeSystem.pauseStack.modalPauseCount;
    const offset = Math.min(depth - 1, 5) * 18;

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-layer';
    backdrop.style.zIndex = String(200 + depth);

    const card = document.createElement('div');
    card.className = 'modal-card';
    card.style.transform = `translate(${offset}px, ${offset}px)`;
    card.innerHTML = `
      <div class="modal-header">
        <span class="modal-badge">MODAL-STACK #${depth}</span>
        <h3>${title}</h3>
      </div>
      <p class="modal-body">
        Dieses Modal hat <code>modalPauseCount</code> um <strong>+1</strong> erhöht (aktuell: <strong>${depth}</strong>).
        Solange mindestens ein Modal geöffnet ist, bleibt <code>gameDeltaTime === 0</code> —
        selbst wenn du die manuelle Pause per Leertaste umschaltest.
      </p>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" data-modal-nested>+ Weiteres Modal stapeln</button>
        <button type="button" class="btn btn-primary" data-modal-close>Modal schließen (Pop)</button>
      </div>
    `;

    const closeModal = () => {
      this._timeSystem.pauseStack.popModalPause(token);
      backdrop.remove();
    };

    const nestedBtn = /** @type {HTMLButtonElement} */ (card.querySelector('[data-modal-nested]'));
    nestedBtn.addEventListener('click', () => {
      this.openDemoModal();
    });

    const closeBtn = /** @type {HTMLButtonElement} */ (card.querySelector('[data-modal-close]'));
    closeBtn.addEventListener('click', closeModal);

    backdrop.appendChild(card);
    this._modalHost.appendChild(backdrop);
  }

  /**
   * Zeigt eine dezente Ereignis-Benachrichtigung für ca. 3.8 s Echtzeit (realDeltaTime).
   * @param {string} message
   * @param {'gold' | 'success' | 'danger'} [tone='gold']
   */
  _pushEventToast(message, tone = 'gold') {
    const stack = this._refs.eventToastStack;
    if (!stack) return;

    const el = document.createElement('div');
    el.className = 'event-toast';
    el.dataset.tone = tone;
    el.textContent = message;
    stack.appendChild(el);
    this._eventToasts.push({ el, ttl: 3.8 });

    // Maximal 3 gleichzeitige Toasts
    while (this._eventToasts.length > 3) {
      const oldest = this._eventToasts.shift();
      if (oldest) oldest.el.remove();
    }
  }

  /**
   * Wird JEDEN Frame mit realDeltaTime aufgerufen (bleibt auch bei Pause aktiv).
   * @param {number} realDeltaTime
   */
  update(realDeltaTime) {
    if (this._feedbackTimer > 0) {
      this._feedbackTimer = Math.max(0, this._feedbackTimer - realDeltaTime);
      if (this._feedbackTimer <= 0 && this._refs.feedbackToast) {
        this._refs.feedbackToast.classList.remove('is-visible');
      }
    }

    if (this._eventToasts.length > 0) {
      for (let i = this._eventToasts.length - 1; i >= 0; i--) {
        this._eventToasts[i].ttl -= realDeltaTime;
        if (this._eventToasts[i].ttl <= 0) {
          this._eventToasts[i].el.remove();
          this._eventToasts.splice(i, 1);
        }
      }
    }

    const snap = this._timeSystem.getSnapshot();
    const { lastFrame, ticks, pause } = snap;
    const cam = this._gameState.camera;

    this.timeControlsBar.update(snap, this._engine.smoothedFps);

    // Delta-Zeit-Trennung
    this._refs.realDt.textContent = `${(lastFrame.realDeltaTime * 1000).toFixed(2)} ms`;
    this._refs.gameDt.textContent = `${(lastFrame.gameDeltaTime * 1000).toFixed(2)} ms`;
    this._refs.gameDt.classList.toggle('is-frozen', lastFrame.gameDeltaTime === 0);

    this._refs.totalReal.textContent = `${snap.totalRealTime.toFixed(1)} s`;
    this._refs.totalGame.textContent = `${snap.totalGameTime.toFixed(1)} s`;
    this._refs.cameraPos.textContent =
      `(${Math.round(cam.x)}, ${Math.round(cam.z)}) · D:${Math.round(cam.distance)} · ${Math.round(cam.yawDeg)}°/${Math.round(cam.pitchDeg)}°`;

    if (this._refs.drawCalls && this._gameState.map.renderStats) {
      const { drawCalls, triangles } = this._gameState.map.renderStats;
      const trisK = (triangles / 1000).toFixed(1);
      this._refs.drawCalls.textContent = `${drawCalls} Calls · ${trisK}k Tris`;
    }

    // 2D-Logik-Hover-Tooltip aktualisieren
    this._updateTerrainTooltip();

    // Fixed-Tick-Accumulator
    this._refs.baseCount.textContent = String(ticks.base);
    this._refs.dayCount.textContent = String(ticks.day);
    this._refs.politicalCount.textContent = String(ticks.political);

    this._refs.baseBar.style.width = `${(ticks.baseProgress * 100).toFixed(1)}%`;
    this._refs.dayBar.style.width = `${(ticks.dayProgress * 100).toFixed(1)}%`;
    this._refs.politicalBar.style.width = `${(ticks.politicalProgress * 100).toFixed(1)}%`;

    // Pause-Stack
    this._refs.manualFlag.textContent = String(pause.isManualPaused);
    this._refs.manualFlag.dataset.state = pause.isManualPaused ? 'warn' : 'ok';

    this._refs.modalCount.textContent = String(pause.modalPauseCount);
    this._refs.modalCount.dataset.state = pause.modalPauseCount > 0 ? 'warn' : 'ok';

    this._refs.effectivePaused.textContent = pause.isPaused ? 'PAUSIERT' : 'LÄUFT';
    this._refs.effectivePaused.dataset.state = pause.isPaused ? 'warn' : 'ok';

    // Units-Modul-Verifikation, Kriegsnebel-Stats, Spielkreislauf & Einheiten-HUD
    const u = this._gameState.units;
    this._refs.unitsTicks.textContent = `B:${u.baseTicksProcessed} · T:${u.dayTicksProcessed} · P:${u.politicalTicksProcessed}`;
    this._renderUnitsInspector();
    this._renderFogStats();
    this._renderCampaignInspector();
    if (this.unitHud) {
      this.unitHud.update();
    }
    if (this.curiaModal) {
      this.curiaModal.update();
    }
    if (this.recruitmentModal) {
      this.recruitmentModal.update();
    }
    if (this.topbarTooltips) {
      this.topbarTooltips.update();
    }

    // Ereignis-Protokoll nur bei Änderung neu rendern
    const headId = this._gameState.eventLog[0]?.id ?? -1;
    if (headId !== this._lastLogHeadId) {
      this._lastLogHeadId = headId;
      this._renderEventLog();
    }
  }

  _updateTerrainTooltip() {
    const tooltip = this._refs.terrainTooltip;
    if (!tooltip) return;

    const cell = this._gameState.map.hoveredCell;
    if (!cell) {
      tooltip.classList.remove('is-visible');
      return;
    }

    tooltip.classList.add('is-visible');
    if (this._refs.ttRegion) {
      this._refs.ttRegion.textContent = `${cell.region.name} · ${cell.region.subtitle}`;
    }
    if (this._refs.ttTerrain) {
      this._refs.ttTerrain.textContent = cell.meta.label;
    }
    if (this._refs.ttPassability) {
      if (cell.meta.isMountainBlockade) {
        this._refs.ttPassability.textContent = 'BLOCKIERT (Unpassierbares Gebirge)';
        this._refs.ttPassability.dataset.state = 'danger';
      } else if (cell.meta.isBottleneck) {
        this._refs.ttPassability.textContent = `ENGPASS · Land passierbar (Kosten ${cell.meta.movementCost.toFixed(1)}×)`;
        this._refs.ttPassability.dataset.state = 'ok';
      } else if (cell.meta.landPassable) {
        this._refs.ttPassability.textContent = `Land passierbar (Kosten ${cell.meta.movementCost.toFixed(1)}×)`;
        this._refs.ttPassability.dataset.state = 'ok';
      } else {
        this._refs.ttPassability.textContent = 'Seeweg (Marine · Land mit Fähre)';
        this._refs.ttPassability.dataset.state = 'sea';
      }
    }
    if (this._refs.ttCoords) {
      this._refs.ttCoords.textContent = `2D-Zelle (${cell.gx}, ${cell.gz}) · Höhe ${cell.elevation.toFixed(1)}`;
    }
  }

  _renderFogStats() {
    if (!this._fogOfWar) return;
    const romeFog = this._gameState.factions.rome && this._gameState.factions.rome.fogOfWar;
    if (!romeFog || romeFog.version === this._lastFogVersion) return;

    this._lastFogVersion = romeFog.version;
    const stats = this._fogOfWar.getFogStats('rome');
    if (this._refs.fogExplored) {
      this._refs.fogExplored.textContent = `${stats.exploredPercent.toFixed(1)}%`;
    }
    if (this._refs.fogVisible) {
      this._refs.fogVisible.textContent = `${stats.visiblePercent.toFixed(1)}%`;
    }
    if (this._refs.fogUpdates) {
      this._refs.fogUpdates.textContent = String(stats.updateCount);
    }
  }

  _renderCampaignInspector() {
    const rome = this._gameState.factions.rome;
    if (!rome) return;

    const caravan = this._campaignModule ? this._campaignModule.getActiveCaravan() : null;
    const pirate = this._campaignModule ? this._campaignModule.getActivePirate() : null;
    const barb = this._campaignModule ? this._campaignModule.getActiveBarbarian() : null;
    const s = rome.stats;

    const politics = ensureCuriaPolitics(rome);
    const treasury = politics ? Math.round(politics.treasury) : 0;
    const pool = this._unitsModule
      ? this._unitsModule.getTransportPool('rome')
      : { total: 0, inUse: 0, available: 0 };
    const queueCount = Array.isArray(rome.recruitmentQueue) ? rome.recruitmentQueue.length : 0;

    // Aktive Legionen, Kriegsschiffe & persönliche Klientel-Einheiten zählen (Zero-GC for-Schleife)
    let activeArmies = 0;
    let activeShips = 0;
    let personalUnits = 0;
    const entities = this._gameState.units.entities;
    for (let i = 0; i < entities.length; i++) {
      const u = entities[i];
      if (!u.alive || u.faction !== 'rome') continue;
      if (u.type === 'legion') {
        activeArmies += 1;
      } else if (u.type === 'fleet') {
        activeShips += u.shipCount || 1;
      } else {
        continue;
      }
      if (u.allegiance === 'personal') personalUnits += 1;
    }
    const dailyGoldCost = personalUnits * CURIA_CONFIG.PERSONAL_UNIT_DAILY_UPKEEP;

    const key = [
      rome.grain,
      rome.senate,
      rome.people,
      treasury,
      activeArmies,
      activeShips,
      personalUnits,
      pool.available,
      pool.inUse,
      pool.total,
      queueCount,
      politics ? politics.senateMode : 'republic',
      politics ? politics.seatBonus : 0,
      s.caravansDelivered,
      s.caravansLost,
      s.piratesDefeated,
      s.barbariansDefeated,
      caravan ? `${caravan.hp}/${caravan.state}/${caravan.combatState}` : 'off',
      pirate ? `${pirate.hp}/${pirate.state}/${pirate.combatState}` : 'off',
      barb ? `${barb.hp}/${barb.state}/${barb.combatState}` : 'off',
    ].join('|');

    if (key === this._lastCampaignRenderKey) return;
    this._lastCampaignRenderKey = key;

    if (this._refs.campGrain) {
      this._refs.campGrain.textContent = String(rome.grain);
      this._refs.campGrain.dataset.state = rome.grain <= 25 ? 'warn' : 'ok';
    }
    if (this._refs.campSenate) {
      this._refs.campSenate.textContent = String(rome.senate);
      this._refs.campSenate.dataset.state = rome.senate <= 30 ? 'warn' : 'ok';
    }
    if (this._refs.campPeople) {
      this._refs.campPeople.textContent = String(rome.people);
      this._refs.campPeople.dataset.state = rome.people <= 30 ? 'warn' : 'ok';
    }
    if (this._refs.campStats) {
      this._refs.campStats.textContent =
        `Lief:${s.caravansDelivered} · Verl:${s.caravansLost} · Pir:${s.piratesDefeated} · Barb:${s.barbariansDefeated}`;
    }

    // Oberes kompaktes Ressourcen- & Streitkräfte-HUD aktualisieren
    if (this._refs.hudResArmies) {
      this._refs.hudResArmies.textContent = String(activeArmies);
    }
    if (this._refs.hudResShips) {
      this._refs.hudResShips.textContent = String(activeShips);
    }
    if (this._refs.hudResGrain) {
      this._refs.hudResGrain.textContent = String(rome.grain);
    }
    if (this._refs.hudPillGrain) {
      this._refs.hudPillGrain.dataset.level =
        rome.grain === 0 ? 'danger' : rome.grain < 35 ? 'warn' : 'ok';
    }
    if (this._refs.hudResGold) {
      this._refs.hudResGold.textContent = String(treasury);
    }
    if (this._refs.hudPillGold) {
      const goldLevel = treasury <= 0 ? 'danger' : treasury < 30 ? 'warn' : 'ok';
      this._refs.hudPillGold.dataset.level = goldLevel;
    }
    if (this._refs.hudResGoldDelta) {
      if (dailyGoldCost > 0) {
        this._refs.hudResGoldDelta.hidden = false;
        this._refs.hudResGoldDelta.textContent = `-${dailyGoldCost}/Tag`;
        this._refs.hudResGoldDelta.dataset.tone = treasury < 30 ? 'danger' : 'warn';
      } else {
        this._refs.hudResGoldDelta.hidden = true;
      }
    }
    if (this._refs.hudResFerries) {
      this._refs.hudResFerries.textContent = String(pool.available);
    }
    if (this._refs.hudResFerriesTotal) {
      this._refs.hudResFerriesTotal.textContent = `/${pool.total}`;
    }
    if (this._refs.hudPillFerries) {
      const ferryLevel =
        pool.total === 0 ? 'empty' : pool.available === 0 && pool.inUse > 0 ? 'busy' : 'ok';
      this._refs.hudPillFerries.dataset.level = ferryLevel;
    }
    if (this._refs.hudResFerriesMeta) {
      if (pool.inUse > 0) {
        this._refs.hudResFerriesMeta.hidden = false;
        this._refs.hudResFerriesMeta.textContent = `${pool.inUse} aktiv`;
        this._refs.hudResFerriesMeta.dataset.tone = pool.available === 0 ? 'warn' : 'info';
      } else if (queueCount > 0) {
        this._refs.hudResFerriesMeta.hidden = false;
        this._refs.hudResFerriesMeta.textContent = `${queueCount} Bau`;
        this._refs.hudResFerriesMeta.dataset.tone = 'info';
      } else {
        this._refs.hudResFerriesMeta.hidden = true;
      }
    }

    // Piktogramm-Badges rechts oben aktualisieren
    if (this._refs.navBadgeRecruit) {
      if (queueCount > 0) {
        this._refs.navBadgeRecruit.hidden = false;
        this._refs.navBadgeRecruit.textContent = String(queueCount);
      } else {
        this._refs.navBadgeRecruit.hidden = true;
      }
    }

    const blockaded = isSenateSupplyBlockaded(rome);
    const isAutocracy = Boolean(rome.politics && rome.politics.senateMode === 'autocracy');
    const senateLevel = isAutocracy ? 'imperial' : blockaded ? 'danger' : 'ok';

    if (this._refs.navIconSenate) {
      this._refs.navIconSenate.dataset.level = senateLevel;
    }
    if (this._refs.navDotSenate) {
      this._refs.navDotSenate.hidden = senateLevel === 'ok';
      this._refs.navDotSenate.dataset.level = senateLevel;
    }
    if (this._refs.hudResSenate) {
      this._refs.hudResSenate.textContent = String(rome.senate);
    }
    if (this._refs.hudPillSenate) {
      this._refs.hudPillSenate.dataset.level = senateLevel;
    }
    if (this._refs.hudBarSenate) {
      this._refs.hudBarSenate.style.width = `${rome.senate}%`;
    }
    if (this._refs.hudResPeople) {
      this._refs.hudResPeople.textContent = String(rome.people);
    }
    if (this._refs.hudBarPeople) {
      this._refs.hudBarPeople.style.width = `${rome.people}%`;
    }

    if (this._refs.campActors) {
      const rows = [
        { label: 'Karawane', tag: 'See', cls: 'domain-sea', unit: caravan },
        { label: 'Piraten', tag: 'Feind', cls: 'domain-enemy', unit: pirate },
        { label: 'Barbaren', tag: 'Feind', cls: 'domain-enemy', unit: barb },
      ];
      let html = '';
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const u = row.unit;
        const meta = u
          ? `HP ${u.hp}/${u.maxHp} · ${u.combatState === 'fighting' ? 'Kampf' : u.state}`
          : 'Respawn wartet';
        html += `
          <li class="unit-mini-row">
            <div class="unit-mini-main">
              <span class="unit-domain-tag ${row.cls}">${row.tag}</span>
              <span class="unit-mini-name">${row.label}</span>
            </div>
            <code class="unit-mini-meta">${meta}</code>
          </li>
        `;
      }
      this._refs.campActors.innerHTML = html;
    }
  }

  _renderUnitsInspector() {
    const listEl = this._refs.unitsList;
    if (!listEl) return;

    const entities = this._gameState.units.entities;
    const selectedId = this._gameState.units.selectedUnitId;
    let key = `sel:${selectedId}|`;
    for (let i = 0; i < entities.length; i++) {
      const unit = entities[i];
      if (unit.type !== 'legion' && unit.type !== 'fleet') continue;
      key += `${unit.id}:${unit.currentTile.col},${unit.currentTile.row}:${unit.state}:${unit.hp}|`;
    }
    if (key === this._lastUnitsRenderKey) return;
    this._lastUnitsRenderKey = key;

    let html = '';
    for (let i = 0; i < entities.length; i++) {
      const unit = entities[i];
      if (unit.type !== 'legion' && unit.type !== 'fleet') continue;
      const domainClass = unit.domain === 'sea' ? 'domain-sea' : 'domain-land';
      const domainLabel = unit.domain === 'sea' ? 'See' : 'Land';
      const selClass = unit.id === selectedId ? ' is-selected' : '';
      const statusText = unit.combatState === 'fighting' ? 'Kampf' : unit.state;
      html += `
        <li class="unit-mini-row${selClass}" data-unit-id="${unit.id}" role="button" tabindex="0">
          <div class="unit-mini-main">
            <span class="unit-domain-tag ${domainClass}">${domainLabel}</span>
            <span class="unit-mini-name">${unit.name}</span>
          </div>
          <code class="unit-mini-meta">HP ${unit.hp}/${unit.maxHp} · ${statusText}</code>
        </li>
      `;
    }
    listEl.innerHTML = html || '<li class="unit-mini-empty">Keine Einheiten aktiv</li>';
  }

  _renderEventLog() {
    const entries = this._gameState.eventLog;
    if (entries.length === 0) {
      this._logContainer.innerHTML = '<li class="log-empty">Noch keine Ereignisse — Leertaste zum Starten.</li>';
      return;
    }

    this._logContainer.innerHTML = entries
      .map(
        (entry) => `
          <li class="log-item log-type-${entry.type}">
            <span class="log-label">${entry.label}</span>
            <span class="log-detail">${entry.detail}</span>
          </li>
        `
      )
      .join('');
  }
}
