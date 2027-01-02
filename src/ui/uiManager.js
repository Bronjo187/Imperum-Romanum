// @ts-check

import { TEST_AUS } from '../core/testSchalter.js';
import { northern } from '../data/northernRealms.js';
import { PauseBanner } from './pauseBanner.js';
import { TimeControlsBar } from './timeControlsBar.js';
import { UnitHud } from './unitHud.js';
import { DilemmaModal } from './dilemmaModal.js';
import { CrisisModal } from './crisisModal.js';
import { CuriaModal } from './curiaModal.js';
import { RecruitmentModal } from './recruitmentModal.js';
import { TopbarTooltips } from './topbarTooltips.js';
import { RightDrawer } from './rightDrawer.js';
import { ResearchTreeModal } from './researchTreeModal.js';
import { initInstantTooltips } from './instantTooltip.js';
import { getAllResearchNodeStatuses } from '../gameplay/researchModule.js';
import { DiplomacyModal } from './diplomacyModal.js';
import { TopFrameSvg } from './topFrameSvg.js';
import { ConquestOverlay } from './conquestOverlay.js';
import { HeroUI } from './heroUi.js';
import { computePatrolTileBudget } from '../units/patrolZone.js';
import { TIME_CONFIG } from '../time/timeConfig.js';
import {
  CURIA_CONFIG,
  computePeopleDailyDrift,
  ensureCuriaPolitics,
  isSenateSupplyBlockaded,
} from '../gameplay/politicsModule.js';
import { getRomeGrainEconomy } from '../gameplay/buildingsModule.js';

/**
 * UI-Manager (arbeitet strikt über realDeltaTime — bleibt auch bei Pause flüssig).
 * Koordiniert Flügel-Leisten, Hover-Tooltips, abgesetztes rechtes Submenü-Fenster,
 * Pause-Banner, Einheiten-HUD und Entwickler-Inspector.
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
   * @param {(preset: 'overview' | 'mediterranean' | 'alps' | 'apennines' | 'sicily') => void} [params.onFocusPreset]
   * @param {(visible: boolean) => void} [params.onToggleLogicOverlay]
   */
  constructor({
    timeSystem,
    gameState,
    eventBus,
    engine,
    mapModule = null,
    unitsModule = null,
    unitRenderer = null,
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
    this._mapModule = mapModule;
    this._unitsModule = unitsModule;
    this._unitRenderer = unitRenderer;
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

    const topFrameSvgEl = /** @type {SVGSVGElement | null} */ (
      /** @type {unknown} */ (document.getElementById('top-frame-svg'))
    );
    const leftWingEl = document.getElementById('hud-wing-left');
    const rightWingEl = document.getElementById('hud-wing-right');
    /** @type {TopFrameSvg | null} */
    this.topFrameSvg =
      topFrameSvgEl && leftWingEl && rightWingEl
        ? new TopFrameSvg({ svg: topFrameSvgEl, leftWing: leftWingEl, rightWing: rightWingEl })
        : null;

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
            mapGrid: mapModule?.grid ?? null,
          })
        : null;

    const conquestMenuEl = document.getElementById('conquest-action-menu');
    const cityInfoCardEl = document.getElementById('city-info-card');
    /** @type {ConquestOverlay | null} */
    this.conquestOverlay =
      conquestMenuEl && cityInfoCardEl && mapModule && unitsModule && commandDispatcher
        ? new ConquestOverlay({
            menuEl: conquestMenuEl,
            cityCardEl: cityInfoCardEl,
            mapModule,
            unitsModule,
            unitRenderer,
            commandDispatcher,
            gameState,
            eventBus,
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

    /** @type {CrisisModal | null} */
    this.crisisModal =
      this._modalHost && commandDispatcher
        ? new CrisisModal({
            gameState,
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

    const hoverTooltipEl = document.getElementById('topbar-hover-tooltip');
    const italyBadgeEl = document.getElementById('hud-badge-italy');
    /** @type {TopbarTooltips | null} */
    this.topbarTooltips =
      leftWingEl && hoverTooltipEl
        ? new TopbarTooltips({
            tooltipEl: hoverTooltipEl,
            badgesHost: leftWingEl,
            extraTriggers: italyBadgeEl ? [italyBadgeEl] : [],
            gameState,
            unitsModule,
            campaignModule,
          })
        : null;

    /** @type {ResearchTreeModal | null} */
    this.researchTreeModal =
      this._modalHost && commandDispatcher
        ? new ResearchTreeModal({
            modalHost: this._modalHost,
            gameState,
            timeSystem,
            commandDispatcher,
            eventBus,
            onToggle: (open) => {
              document.body.classList.toggle('has-research-panel', open);
              this._researchTabBtn?.classList.toggle('is-active', open);
              this._researchTabBtn?.setAttribute('aria-pressed', String(open));
            },
            mapGrid: mapModule?.grid || null,
          })
        : null;

    /** @type {DiplomacyModal | null} */
    this.diplomacyModal =
      this._modalHost && commandDispatcher
        ? new DiplomacyModal({
            modalHost: this._modalHost,
            gameState,
            timeSystem,
            commandDispatcher,
            eventBus,
          })
        : null;

    const rightDrawerEl = document.getElementById('right-drawer');
    /** @type {RightDrawer | null} */
    this.rightDrawer = rightDrawerEl
      ? new RightDrawer({
          root: rightDrawerEl,
          gameState,
          unitsModule,
          recruitmentModule,
          unitInput,
          commandDispatcher,
          eventBus,
          onOpenResearchTree: (branch) => this.openTopPanel('research', branch),
          onTabButton: (tab) => this.toggleTopPanel(tab),
        })
      : null;

    // Top-Icon „Forschung“: öffnet das zentrierte 2-Spalten-Forschungsfenster + Fortschritts-Indikator
    this._researchTabBtn = document.getElementById('btn-submenu-research');
    this._researchIndEl = document.getElementById('research-tab-indicator');
    this._nextResearchIndCheck = 0;
    initInstantTooltips();
    if (this._researchTabBtn) {
      this._researchTabBtn.addEventListener('click', () => {
        this.toggleTopPanel('research');
        this._researchTabBtn?.blur();
      });
    }

    const heroDockEl = document.getElementById('hero-command-dock');
    /** @type {HeroUI | null} */
    this.heroUi =
      heroDockEl && this._modalHost && unitsModule && commandDispatcher
        ? new HeroUI({
            dockRoot: heroDockEl,
            modalHost: this._modalHost,
            gameState,
            timeSystem,
            unitsModule,
            unitInput,
            commandDispatcher,
            eventBus,
          })
        : null;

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
      shipyardQueueList: document.getElementById('val-shipyard-queue'),
      barracksQueueList: document.getElementById('val-barracks-queue'),

      mapLogicStats: document.getElementById('val-map-logic-stats'),
      drawCalls: document.getElementById('val-draw-calls'),
      fogExplored: document.getElementById('val-fog-explored'),
      fogVisible: document.getElementById('val-fog-visible'),
      fogUpdates: document.getElementById('val-fog-updates'),
      devFogTopBtn: /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-dev-fog-top')),
      devFogTopLabel: document.getElementById('val-dev-fog-top-label'),
      devFogInspectorBtn: /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-dev-fog-inspector')),
      bordersToggleBtn: /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-toggle-borders')),
      bordersToggleLabel: document.getElementById('val-borders-label'),
      hudBadgeItaly: /** @type {HTMLButtonElement | null} */ (document.getElementById('hud-badge-italy')),
      hudResItalyLabel: document.getElementById('hud-res-italy-label'),
      campGrain: document.getElementById('val-camp-grain'),
      campSenate: document.getElementById('val-camp-senate'),
      campPeople: document.getElementById('val-camp-people'),
      campStats: document.getElementById('val-camp-stats'),
      campActors: document.getElementById('val-camp-actors'),

      // 5 obere linke Badges (Armeen, Schiffe, Fähren, Gold, Getreide)
      hudBadgeArmies: document.getElementById('hud-badge-armies'),
      hudResArmies: document.getElementById('hud-res-armies'),
      hudBadgeShips: document.getElementById('hud-badge-ships'),
      hudResShips: document.getElementById('hud-res-ships'),
      hudBadgeFerries: document.getElementById('hud-badge-ferries'),
      hudResFerries: document.getElementById('hud-res-ferries'),
      hudResFerriesTotal: document.getElementById('hud-res-ferries-total'),
      hudBadgeGold: document.getElementById('hud-badge-gold'),
      hudResGold: document.getElementById('hud-res-gold'),
      hudResGoldDelta: document.getElementById('hud-res-gold-delta'),
      hudBadgeGrain: document.getElementById('hud-badge-grain'),
      hudResGrain: document.getElementById('hud-res-grain'),
      hudResGrainMax: document.getElementById('hud-res-grain-max'),
      hudBadgePeople: document.getElementById('hud-badge-people'),
      hudResPeople: document.getElementById('hud-res-people'),
      hudResPeopleTrend: document.getElementById('hud-res-people-trend'),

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
    this._lastShipyardRenderKey = '';
    this._lastBarracksRenderKey = '';
    this._lastCampaignRenderKey = '';
    this._lastFogVersion = -1;
    /** @type {Element | null} Zuletzt aufbereitetes Kachel-Raster des Bauen-Tabs */
    this._buildTilesList = null;
    /** @type {Array<{ card: Element, buildingId: string, cityId: string, wrap: HTMLElement | null, label: HTMLElement | null, days: HTMLElement | null, fill: HTMLElement | null, key: string }>} */
    this._buildTiles = [];
    this._feedbackTimer = 0;
    /** @type {Array<{ el: HTMLElement, ttl: number }>} */
    this._eventToasts = [];

    this._eventBus.on('ui:feedback', ({ message, tone = 'info' }) => {
      this._showFeedbackToast(message, tone);
    });

    this._eventBus.on('campaign:caravanDelivered', () => {
      this._pushEventToast('Getreide-Karawane in Ostia eingetroffen (+35 Getreide)', 'success');
    });
    this._eventBus.on('campaign:italyUnified', ({ toastText }) => {
      if (toastText) this._pushEventToast(toastText, 'gold');
    });
    this._eventBus.on('campaign:sicilyCaravanUnlocked', ({ toastText }) => {
      if (toastText) this._pushEventToast(toastText, 'gold');
    });

    this._eventBus.on('politics:curiaUpdated', () => {
      this._lastCampaignRenderKey = '';
      this._renderCampaignInspector();
    });

    this._eventBus.on('politics:dilectusProclaimed', ({ spawnedUnit }) => {
      this._lastCampaignRenderKey = '';
      this._lastUnitsRenderKey = '';
      this._lastBarracksRenderKey = '';
      this._renderCampaignInspector();
      this._renderUnitsInspector();
      const suffix = spawnedUnit ? ` (${spawnedUnit.name} in Rom aufgestellt)` : '';
      this._pushEventToast(
        `Dilectus beschlossen: Bürgeraufgebot (Zenturien & Kaserne I) freigeschaltet!${suffix}`,
        'gold'
      );
    });

    this._eventBus.on('diplomacy:warDeclared', ({ faction, targetFaction }) => {
      if (faction === 'rome') {
        this._pushEventToast(`Kriegszustand erklärt: Rom gegen ${targetFaction}.`, 'warn');
      }
    });

    this._eventBus.on('diplomacy:peaceConcluded', ({ targetFaction, terms }) => {
      const label =
        terms === 'subjugate'
          ? 'Unterwerfung als Klientelstaat'
          : terms === 'tribute'
            ? 'Tributfrieden'
            : 'Weißer Frieden';
      this._pushEventToast(`Friedensschluss mit ${targetFaction}: ${label}.`, 'gold');
    });

    this._eventBus.on('transports:changed', () => {
      this._lastCampaignRenderKey = '';
      this._renderCampaignInspector();
    });

    this._eventBus.on('shipyard:queued', () => {
      this._lastShipyardRenderKey = '';
      this._renderUnitsInspector();
    });

    this._eventBus.on('shipyard:completed', ({ order, unit }) => {
      this._lastUnitsRenderKey = '';
      this._lastShipyardRenderKey = '';
      this._lastCampaignRenderKey = '';
      this._renderCampaignInspector();
      this._renderUnitsInspector();
      if (unit) {
        this._pushEventToast(
          `${unit.name} in ${order?.portName || 'Ostia'} vom Stapel gelaufen!`,
          'gold'
        );
      }
    });

    this._eventBus.on('barracks:queued', () => {
      this._lastBarracksRenderKey = '';
      this._renderUnitsInspector();
    });

    this._eventBus.on('barracks:completed', ({ faction, order, unit }) => {
      this._lastUnitsRenderKey = '';
      this._lastBarracksRenderKey = '';
      this._lastCampaignRenderKey = '';
      this._renderCampaignInspector();
      this._renderUnitsInspector();
      const resolvedFaction = faction || order?.faction || unit?.faction || 'rome';
      if (resolvedFaction === 'rome' && unit) {
        this._pushEventToast(
          `${unit.name} in ${order?.cityName || 'Rom'} ausgehoben!`,
          'gold'
        );
      } else {
        this._renderDevEventLog();
      }
    });

    this._eventBus.on('buildings:queued', () => {
      this._lastCampaignRenderKey = '';
      this._renderCampaignInspector();
    });

    this._eventBus.on('buildings:completed', ({ faction, order, toastText }) => {
      this._lastCampaignRenderKey = '';
      this._renderCampaignInspector();
      const resolvedFaction = faction || order?.faction || 'rome';
      if (resolvedFaction === 'rome' && toastText) {
        this._pushEventToast(toastText, 'gold');
      } else {
        this._renderDevEventLog();
      }
    });

    this._eventBus.on('research:completed', ({ faction, toastText }) => {
      const resolvedFaction = faction || 'rome';
      if (resolvedFaction === 'rome' && toastText) {
        this._pushEventToast(toastText, 'gold');
      } else {
        this._renderDevEventLog();
      }
    });

    this._eventBus.on('dev:eventLogUpdated', () => {
      this._renderDevEventLog();
    });

    this._eventBus.on('campaign:gameOver', (payload) => {
      this._syncGameOverModal(payload);
    });

    this._eventBus.on('recruitment:completed', ({ faction, order, unit, pool }) => {
      this._lastCampaignRenderKey = '';
      this._renderCampaignInspector();
      const resolvedFaction = faction || order?.faction || unit?.faction || 'rome';
      if (resolvedFaction !== 'rome') {
        this._renderDevEventLog();
        return;
      }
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

    this._eventBus.on('units:disbanded', ({ name }) => {
      this._lastUnitsRenderKey = '';
      this._lastCampaignRenderKey = '';
      this._renderCampaignInspector();
      this._renderUnitsInspector();
      this._pushEventToast(
        `${name || 'Einheit'} aufgelöst – laufender Unterhalt entlastet.`,
        'gold'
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

    this._eventBus.on('politics:crisisResolved', ({ toastText }) => {
      if (toastText) {
        this._pushEventToast(toastText, 'gold');
      }
    });

    this._eventBus.on('campaign:cityPlundered', ({ name, plunderedGold, plunderedGrain }) => {
      const loot =
        plunderedGrain === undefined
          ? `${plunderedGold} Gold`
          : `${plunderedGold} Gold und ${plunderedGrain} Getreide`;
      this._pushEventToast(`${name} überfallen! Geraubt: ${loot}.`, 'danger');
    });

    this._eventBus.on('campaign:cityRebuilt', ({ name }) => {
      this._pushEventToast(`${name} ist wiederaufgebaut!`, 'gold');
    });

    this._eventBus.on('campaign:unitDefeated', ({ type, name, respawnedImmediately }) => {
      if (type === 'pirate') {
        this._pushEventToast('Classis Tyrrhena versenkt Piraten! (+4 Volk, +3 Senat)', 'gold');
      } else if (type === 'barbarian') {
        this._pushEventToast('Barbaren-Trupp im Norden besiegt! (+10 Senat)', 'gold');
      } else if (type === 'caravan' && name?.startsWith('Versorgungsfähre')) {
        this._pushEventToast(`${name} versenkt! Ladung verloren`, 'danger');
      } else if (type === 'caravan') {
        this._pushEventToast('Karawane von Piraten versenkt! (-10 Volk)', 'danger');
      } else if (type === 'fleet') {
        const msg = respawnedImmediately
          ? `${name || 'Classis Tyrrhena'} versenkt! Ersatz-Flottille (gleicher Typ) direkt bei Rom/Ostia bereitgestellt.`
          : `${name || 'Classis Tyrrhena'} versenkt! (-8 Senat, -6 Volk)`;
        this._pushEventToast(msg, 'danger');
      } else if (type === 'legion') {
        this._pushEventToast(`${name || 'Legio I Italica'} besiegt! (-8 Senat, -6 Volk)`, 'danger');
      } else if (type === 'carthageArmy' || type === 'carthageFleet') {
        this._pushEventToast(`${name || 'Karthagische Einheit'} besiegt! (+45 Gold, +8 Militaristen)`, 'gold');
      }
    });

    this._eventBus.on('campaign:factionEliminated', ({ name }) => {
      this._pushEventToast(`${name} ist vollständig erobert und existiert nicht mehr.`, 'gold');
    });
    this._eventBus.on('campaign:goldDelivered', ({ gold, grain }) => {
      this._pushEventToast(`Versorgungsfähre eingelaufen: +${gold} Gold, +${grain} Getreide`, 'gold');
    });
    // Stadtkarte: Sprung in die Diplomatie beim gewählten Reich
    this._eventBus.on('ui:openDiplomacy', ({ factionId, gift }) => {
      this.openTopPanel('diplomacy');
      this.rightDrawer?.showRealm(factionId, gift);
    });

    this._bindRerenderSafeClicks([unitHudEl, rightDrawerEl]);
    this._bindInspectorButtons();
    this._bindFleetTestControls();
    this._bindFogControls();
    this._renderMapSummary();
    this._renderUnitsInspector();
    this._renderFogStats();
    this._renderCampaignInspector();
  }

  /**
   * Rettet Klicks auf Knöpfe, die zwischen Drücken und Loslassen neu gerendert wurden (z. B. die
   * Verschmelz-Optionen bei 4×-Tempo): Der Browser löst dann kein `click` aus. Liegt beim Loslassen
   * ein Knopf mit identischen data-Attributen unter dem Zeiger, wird dessen Klick nachgeholt.
   * @param {Array<HTMLElement | null>} roots
   */
  _bindRerenderSafeClicks(roots) {
    /** @type {{ btn: HTMLButtonElement, signature: string } | null} */
    let pressed = null;
    const signatureOf = (btn) => JSON.stringify(btn.dataset);

    for (const root of roots) {
      root?.addEventListener('pointerdown', (e) => {
        const btn = e.button === 0 && e.target instanceof Element ? e.target.closest('button') : null;
        pressed = btn ? { btn, signature: signatureOf(btn) } : null;
      });
      root?.addEventListener('pointerup', (e) => {
        const press = pressed;
        pressed = null;
        if (!press || press.btn.isConnected || press.signature === '{}') return;
        const btn = e.target instanceof Element ? e.target.closest('button') : null;
        if (btn && signatureOf(btn) === press.signature) btn.click();
      });
    }
    const reset = () => {
      pressed = null;
    };
    window.addEventListener('pointerup', reset);
    window.addEventListener('pointercancel', reset);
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

    const syncBorderButton = (visible) => {
      const btn = this._refs.bordersToggleBtn;
      if (btn) {
        btn.classList.toggle('is-active', visible);
        btn.classList.toggle('is-off', !visible);
        btn.setAttribute('aria-pressed', String(visible));
      }
      if (this._refs.bordersToggleLabel) {
        this._refs.bordersToggleLabel.textContent = visible ? 'Grenzen: AN' : 'Grenzen: AUS';
      }
    };

    if (this._refs.bordersToggleBtn && this._mapModule) {
      syncBorderButton(this._mapModule.isTerritoryBordersVisible);
      this._refs.bordersToggleBtn.addEventListener('click', () => {
        const next = this._mapModule.toggleTerritoryBorders();
        syncBorderButton(next);
        this._refs.bordersToggleBtn?.blur();
      });
      this._eventBus.on('map:territoryBordersChanged', ({ visible }) => {
        syncBorderButton(Boolean(visible));
      });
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
        this._refs.fleetBudgetVal.textContent = `${budget} Felder`;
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

  /**
   * Zentraler Zustand der 5 Haupt-Panels: es ist höchstens eines offen.
   * @param {'army' | 'build' | 'senate' | 'research' | 'diplomacy' | null} panelId
   * @param {'economy' | 'army' | 'navy'} [branch] Zweig für das Forschungsfenster
   */
  openTopPanel(panelId, branch) {
    if (panelId === 'research') {
      this.rightDrawer?.close();
      if (branch) this.researchTreeModal?.open(branch);
      else if (!this.researchTreeModal?.isOpen) this.researchTreeModal?.toggle();
      return;
    }
    // close() gibt das Modal-Pause-Token des Forschungsfensters wieder frei
    this.researchTreeModal?.close();
    if (panelId) this.rightDrawer?.open(panelId);
    else this.rightDrawer?.close();
  }

  /**
   * Klick auf ein Panel-Symbol: offenes Panel schließen, sonst wechseln.
   * @param {'army' | 'build' | 'senate' | 'research' | 'diplomacy'} panelId
   */
  toggleTopPanel(panelId) {
    const isOpen =
      panelId === 'research'
        ? Boolean(this.researchTreeModal?.isOpen)
        : this.rightDrawer?.activeTab === panelId;
    this.openTopPanel(isOpen ? null : panelId);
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
    if (openCuriaBtn) {
      openCuriaBtn.addEventListener('click', () => {
        this.toggleTopPanel('senate');
        openCuriaBtn.blur();
      });
    }

    const bindBadgeDrawer = (el, tab) => {
      if (!el) return;
      el.addEventListener('click', () => {
        this.toggleTopPanel(tab);
        if (el instanceof HTMLElement) {
          el.blur();
        }
      });
    };

    bindBadgeDrawer(this._refs.hudBadgeArmies, 'army');
    bindBadgeDrawer(this._refs.hudBadgeShips, 'army');
    bindBadgeDrawer(this._refs.hudBadgeFerries, 'army');
    bindBadgeDrawer(this._refs.hudBadgeGold, 'senate');
    bindBadgeDrawer(this._refs.hudBadgePeople, 'senate');

    const testDilemmaBtn = document.getElementById('btn-test-dilemma');
    if (testDilemmaBtn && this._politicsModule) {
      testDilemmaBtn.addEventListener('click', () => {
        this._politicsModule?.triggerTestDilemma('rome');
        testDilemmaBtn.blur();
      });
    }

    const devUnlockScipioBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('btn-dev-unlock-scipio')
    );
    this._devUnlockScipioBtn = devUnlockScipioBtn;
    if (devUnlockScipioBtn && this._commandDispatcher) {
      devUnlockScipioBtn.addEventListener('click', () => {
        this._commandDispatcher?.dispatch({
          type: 'DEV_UNLOCK_HERO',
          faction: 'rome',
          heroId: 'scipio_africanus',
        });
        devUnlockScipioBtn.blur();
      });
    }

    const devSpawnUnitBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('btn-dev-spawn-unit')
    );
    const devSpawnClassSelect = /** @type {HTMLSelectElement | null} */ (
      document.getElementById('dev-spawn-unit-class')
    );
    const devSpawnFactionSelect = /** @type {HTMLSelectElement | null} */ (
      document.getElementById('dev-spawn-faction')
    );
    // Aufgelöste Staaten stehen im DEV-Spawn nicht mehr zur Wahl
    const syncDevFactions = () => {
      for (const option of devSpawnFactionSelect?.options || []) {
        const gone = Boolean(this._gameState?.factions?.[option.value]?.dissolved);
        option.disabled = gone;
        option.hidden = gone;
        if (gone && option.selected) devSpawnFactionSelect.value = 'rome';
      }
    };
    this._eventBus.on('campaign:italyUnified', syncDevFactions);
    syncDevFactions();
    if (devSpawnUnitBtn && this._commandDispatcher) {
      devSpawnUnitBtn.addEventListener('click', () => {
        const unitClass = /** @type {any} */ (devSpawnClassSelect?.value || 'centuria');
        const targetFaction = devSpawnFactionSelect?.value || 'rome';
        const res = this._commandDispatcher?.dispatch({
          type: 'DEV_SPAWN_UNIT',
          faction: 'rome',
          targetFaction,
          unitClass,
        });
        if (res && res.ok) {
          this._renderUnitsInspector();
          this._eventBus.emit('ui:feedback', {
            tone: 'info',
            message: `DEV-Spawn: ${res.unit?.name || unitClass} (${targetFaction})`,
          });
        } else {
          this._eventBus.emit('ui:feedback', {
            tone: 'error',
            message: res?.reason || 'DEV-Spawn fehlgeschlagen',
          });
        }
        devSpawnUnitBtn.blur();
      });
    }

    // DEV · Live-Werte (Ressourcen, Politik, Forschung & ausgewählte Einheit)
    const dispatchDevLive = (payload, btnEl) => {
      if (!this._commandDispatcher) return;
      const res = this._commandDispatcher.dispatch({
        type: 'DEV_SET_VALUE',
        faction: 'rome',
        ...payload,
      });
      if (res && res.ok) {
        this._renderCampaignInspector();
        this._renderUnitsInspector();
        this._eventBus.emit('ui:feedback', {
          tone: 'info',
          message: res.message || 'DEV-Wert angewendet',
        });
      } else {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message: res?.reason || 'DEV-Aktion fehlgeschlagen',
        });
      }
      if (btnEl) btnEl.blur();
    };

    const devGoldPlusBtn = document.getElementById('btn-dev-gold-plus');
    if (devGoldPlusBtn) {
      devGoldPlusBtn.addEventListener('click', () =>
        dispatchDevLive({ action: 'add_gold', amount: 500 }, devGoldPlusBtn)
      );
    }
    const devGoldMinusBtn = document.getElementById('btn-dev-gold-minus');
    if (devGoldMinusBtn) {
      devGoldMinusBtn.addEventListener('click', () =>
        dispatchDevLive({ action: 'add_gold', amount: -500 }, devGoldMinusBtn)
      );
    }
    const devGrainPlusBtn = document.getElementById('btn-dev-grain-plus');
    if (devGrainPlusBtn) {
      devGrainPlusBtn.addEventListener('click', () =>
        dispatchDevLive({ action: 'add_grain', amount: 200 }, devGrainPlusBtn)
      );
    }
    const devSenate30Btn = document.getElementById('btn-dev-senate-30');
    if (devSenate30Btn) {
      devSenate30Btn.addEventListener('click', () =>
        dispatchDevLive({ action: 'senate_loyal_30' }, devSenate30Btn)
      );
    }
    const devResearchAllBtn = document.getElementById('btn-dev-research-all');
    if (devResearchAllBtn) {
      devResearchAllBtn.addEventListener('click', () =>
        dispatchDevLive({ action: 'unlock_all_research' }, devResearchAllBtn)
      );
    }

    this._devLiveUnitWrap = document.getElementById('dev-live-unit-wrap');
    this._devUnitHealBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('btn-dev-unit-heal')
    );
    this._devUnitFinishFormingBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('btn-dev-unit-finish-forming')
    );
    if (this._devUnitHealBtn) {
      this._devUnitHealBtn.addEventListener('click', () => {
        const unitId = this._unitInput?.selectedUnitId ?? null;
        if (unitId === null) return;
        dispatchDevLive({ action: 'heal_unit', unitId }, this._devUnitHealBtn);
      });
    }
    if (this._devUnitFinishFormingBtn) {
      this._devUnitFinishFormingBtn.addEventListener('click', () => {
        const unitId = this._unitInput?.selectedUnitId ?? null;
        if (unitId === null) return;
        dispatchDevLive({ action: 'finish_forming', unitId }, this._devUnitFinishFormingBtn);
      });
    }

    // Topbar-Toggle: Rand-Scrollen AN / AUS (HOI4-Edge-Scroll, auch in der Pause)
    const edgeScrollBtn = /** @type {HTMLButtonElement | null} */ (
      document.getElementById('btn-toggle-edge-scroll')
    );
    const edgeScrollLabel = document.getElementById('val-edge-scroll-label');
    const syncEdgeScrollBtn = (enabled) => {
      if (!edgeScrollBtn) return;
      edgeScrollBtn.classList.toggle('is-active', enabled);
      edgeScrollBtn.setAttribute('aria-pressed', String(enabled));
      if (edgeScrollLabel) {
        edgeScrollLabel.textContent = enabled ? 'Rand-Scrollen: AN' : 'Rand-Scrollen: AUS';
      }
    };
    if (edgeScrollBtn) {
      const cam = this._mapModule?.cameraController || null;
      syncEdgeScrollBtn(cam ? cam.isEdgeScrollEnabled : true);
      edgeScrollBtn.addEventListener('click', () => {
        const controller = this._mapModule?.cameraController || null;
        if (controller) {
          const next = !controller.isEdgeScrollEnabled;
          controller.setEdgeScrollEnabled(next);
          syncEdgeScrollBtn(next);
        }
        edgeScrollBtn.blur();
      });
    }

    // KI-Protokoll im rechten Entwickler-Inspector (Leeren-Button)
    const clearDevLogBtn = document.getElementById('btn-clear-dev-ai-log');
    if (clearDevLogBtn) {
      clearDevLogBtn.addEventListener('click', () => {
        if (typeof this._gameState?.clearDevEventLog === 'function') {
          this._gameState.clearDevEventLog();
        }
        this._renderDevEventLog();
        clearDevLogBtn.blur();
      });
    }
    this._renderDevEventLog();

    // Game-Over-Screen Restart-Button (über realDeltaTime bedienbar)
    const gameOverRestartBtn = document.getElementById('btn-game-over-restart');
    if (gameOverRestartBtn) {
      gameOverRestartBtn.addEventListener('click', () => {
        window.location.reload();
      });
    }
    this._syncGameOverModal(this._gameState?.gameOver || null);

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
        const preset = /** @type {'overview' | 'mediterranean' | 'alps' | 'apennines' | 'sicily'} */ (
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
    if (this._refs.devFogTopBtn) {
      this._refs.devFogTopBtn.hidden = !this._isInspectorOpen;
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
      this.unitHud.update(realDeltaTime);
    }
    if (this.heroUi) {
      this.heroUi.update();
    }
    if (this._devUnlockScipioBtn) {
      const unlocked = Boolean(this._gameState.factions?.rome?.heroes?.scipio_africanus);
      this._devUnlockScipioBtn.disabled = unlocked;
      this._devUnlockScipioBtn.textContent = unlocked
        ? 'DEV · Scipio freigeschaltet'
        : 'DEV · Scipio freischalten';
    }
    if (this._devLiveUnitWrap) {
      const selId = this._unitInput?.selectedUnitId ?? null;
      const selUnit = selId !== null && this._unitsModule ? this._unitsModule.getUnitById(selId) : null;
      const hasAliveUnit = Boolean(selUnit && selUnit.alive);
      this._devLiveUnitWrap.hidden = !hasAliveUnit;
      if (hasAliveUnit && selUnit) {
        if (this._devUnitHealBtn) {
          this._devUnitHealBtn.disabled = selUnit.hp >= selUnit.maxHp;
        }
        if (this._devUnitFinishFormingBtn) {
          this._devUnitFinishFormingBtn.disabled = selUnit.state !== 'forming';
        }
      }
    }
    if (this.conquestOverlay) {
      this.conquestOverlay.update();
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
    if (this.rightDrawer) {
      this.rightDrawer.update(realDeltaTime);
      this._syncBuildTiles(ticks);
    }
    if (this.researchTreeModal) {
      this.researchTreeModal.update(realDeltaTime);
    }
    this._updateResearchTabIndicator();

    // Ereignis-Protokoll nur bei Änderung neu rendern
    const headId = this._gameState.eventLog[0]?.id ?? -1;
    if (headId !== this._lastLogHeadId) {
      this._lastLogHeadId = headId;
      this._renderEventLog();
    }
  }

  /**
   * Goldener Punkt am Top-Icon „Forschung“: ruhig bei freiem Platz und startbereiter Reform,
   * pulsierend bei laufender Forschung. Auf 2 Prüfungen/s gedrosselt (auch in der Pause).
   */
  _updateResearchTabIndicator() {
    const dot = this._researchIndEl;
    if (!dot) return;
    const now = performance.now();
    if (now < this._nextResearchIndCheck) return;
    this._nextResearchIndCheck = now + 500;

    let state = 'none';
    if (this._gameState?.factions?.rome?.research?.active) {
      state = 'running';
    } else {
      const statuses = getAllResearchNodeStatuses(this._gameState, { factionId: 'rome', mapGrid: this._mapModule?.grid || null });
      if (Object.values(statuses).some((nodes) => nodes.some((n) => n.status === 'available'))) state = 'ready';
    }
    if (dot.dataset.state === state) return;
    dot.dataset.state = state;
    dot.hidden = state === 'none';
    dot.classList.toggle('is-running', state === 'running');
  }

  /**
   * Führt die Fortschrittsbalken der Gebäudekarten im Bauen-Tab nach.
   * Nur In-Place-Updates (kein innerHTML pro Frame), damit bei 4×-Tempo nichts flackert.
   * @param {{ base: number, baseProgress: number }} ticks
   */
  _syncBuildTiles(ticks) {
    const drawer = this.rightDrawer;
    if (!drawer || !drawer.isOpen || drawer.activeTab !== 'build') return;

    if (!this._buildTilesList || !this._buildTilesList.isConnected) {
      this._buildTilesList = document.querySelector('#right-drawer-body .build-cards-list');
      this._buildTiles = [];
      if (!this._buildTilesList) return;
      const citySelect = /** @type {HTMLSelectElement | null} */ (
        document.getElementById('build-city-select')
      );
      const cityId = citySelect?.value || 'rome';
      for (const card of this._buildTilesList.querySelectorAll('.build-card')) {
        const buildingId =
          card.querySelector('[data-build-construct]')?.getAttribute('data-build-construct') ||
          card.querySelector('[data-build-cost]')?.getAttribute('data-build-cost') ||
          '';
        this._buildTiles.push({
          card, buildingId, cityId, wrap: null, label: null, days: null, fill: null, key: '',
        });
      }
    }

    const queue = this._gameState.factions?.rome?.constructionQueue || [];
    for (const tile of this._buildTiles) {
      const order = queue.find((o) => o.buildingId === tile.buildingId && o.cityId === tile.cityId);
      tile.card.classList.toggle('has-progress', Boolean(order));
      if (tile.wrap) tile.wrap.hidden = !order;
      if (!order) continue;

      if (!tile.wrap) {
        const wrap = document.createElement('div');
        wrap.className = 'build-tile-progress';
        wrap.innerHTML = `
          <div class="build-tile-progress-label"><span></span><span></span></div>
          <div class="drawer-progress-track"><div class="drawer-progress-fill"></div></div>
        `;
        const [label, days] = wrap.querySelectorAll('span');
        tile.wrap = wrap;
        tile.label = label;
        tile.days = days;
        tile.fill = wrap.querySelector('.drawer-progress-fill');
        tile.card.querySelector('.build-card-info')?.after(wrap);
      }

      // Aufträge laufen nacheinander: der echte Baubeginn ergibt sich aus Fertigstellung − Bauzeit
      const now = ticks.base + ticks.baseProgress;
      const buildTicks = Math.max(1, order.buildTicks || order.readyAtBaseTick - order.startedAtBaseTick);
      const startTick = order.readyAtBaseTick - buildTicks;
      const isWaiting = ticks.base < startTick;
      const progress = Math.min(1, Math.max(0, (now - startTick) / buildTicks));
      const daysLeft = Math.max(
        1,
        Math.ceil((order.readyAtBaseTick - ticks.base) / TIME_CONFIG.BASE_TICKS_PER_DAY)
      );
      if (tile.fill) tile.fill.style.width = `${(progress * 100).toFixed(1)}%`;
      const key = `${order.id}:${isWaiting}:${daysLeft}`;
      if (key !== tile.key && tile.label && tile.days) {
        tile.key = key;
        tile.label.textContent = `St. ${order.targetLevel} ${isWaiting ? 'wartet' : 'im Bau'}`;
        tile.days.textContent = `${daysLeft} T`;
      }
    }
  }

  _updateTerrainTooltip() {
    const tooltip = this._refs.terrainTooltip;
    if (!tooltip) return;

    const cell = TEST_AUS.info ? null : this._gameState.map.hoveredCell;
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

    // Aktive römische Armeen, Schiffe & persönliche Klientel-Einheiten zählen (Zero-GC for-Schleife)
    let armyCount = 0;
    let shipCount = 0;
    let personalUnits = 0;
    const entities = this._gameState.units.entities;
    for (let i = 0; i < entities.length; i++) {
      const u = entities[i];
      if (!u.alive || u.faction !== 'rome') continue;
      if (u.type === 'legion') {
        armyCount += 1;
      } else if (u.type === 'fleet') {
        shipCount += u.shipCount || 1;
      } else {
        continue;
      }
      if (u.allegiance === 'personal') personalUnits += 1;
    }
    const dailyGoldCost = personalUnits * CURIA_CONFIG.PERSONAL_UNIT_DAILY_UPKEEP;
    const peopleDriftInfo = computePeopleDailyDrift(this._gameState, 'rome');
    const peopleDrift = peopleDriftInfo.totalDrift;
    const peopleRounded = Math.round(rome.people ?? 0);
    const grainEco = getRomeGrainEconomy(this._gameState);
    const italyUnified = Boolean(this._gameState?.campaign?.italyUnified);
    const citiesMap = this._gameState?.map?.cities || {};
    const italyTargets = ['veii', 'bovianum', 'tarentum'];
    let italyConqueredCount = 0;
    for (let i = 0; i < italyTargets.length; i++) {
      const c = citiesMap[italyTargets[i]];
      if (c && (c.faction === 'rome' || c.razed === true)) {
        italyConqueredCount += 1;
      }
    }

    const key = [
      rome.grain,
      grainEco.maxGrain,
      grainEco.netPerDay,
      rome.senate,
      peopleRounded,
      peopleDrift,
      treasury,
      armyCount,
      shipCount,
      personalUnits,
      pool.available,
      pool.inUse,
      pool.total,
      queueCount,
      italyUnified ? 1 : 0,
      italyConqueredCount,
      politics ? politics.senateMode : 'republic',
      politics ? politics.stance : 'optimates',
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

    // Kampagnen-Fortschritts-Plakette („Akt I · Italien (X/3)“ -> „Akt II · Italien geeint“)
    if (this._refs.hudResItalyLabel) {
      this._refs.hudResItalyLabel.textContent = italyUnified
        ? 'Akt II · Italien geeint'
        : `Akt I · Italien (${italyConqueredCount}/3)`;
    }
    if (this._refs.hudBadgeItaly) {
      this._refs.hudBadgeItaly.classList.toggle('is-unified', italyUnified);
    }

    if (this._refs.campGrain) {
      this._refs.campGrain.textContent = String(rome.grain);
      this._refs.campGrain.dataset.state = rome.grain <= 25 ? 'warn' : 'ok';
    }
    if (this._refs.campSenate) {
      this._refs.campSenate.textContent = String(rome.senate);
      this._refs.campSenate.dataset.state = rome.senate <= 30 ? 'warn' : 'ok';
    }
    if (this._refs.campPeople) {
      this._refs.campPeople.textContent = String(peopleRounded);
      this._refs.campPeople.dataset.state = rome.people < 25 ? 'warn' : 'ok';
    }
    if (this._refs.campStats) {
      this._refs.campStats.textContent =
        `Lief:${s.caravansDelivered} · Verl:${s.caravansLost} · Pir:${s.piratesDefeated} · Barb:${s.barbariansDefeated}`;
    }

    // 5 obere linke Badges (Armeen / Schiffe / Fähren / Gold / Getreide) aktualisieren
    if (this._refs.hudResArmies) {
      this._refs.hudResArmies.textContent = String(armyCount);
    }
    if (this._refs.hudResShips) {
      this._refs.hudResShips.textContent = String(shipCount);
    }
    if (this._refs.hudResFerries) {
      this._refs.hudResFerries.textContent = String(pool.available);
    }
    if (this._refs.hudResFerriesTotal) {
      this._refs.hudResFerriesTotal.textContent = `/${pool.total}`;
    }
    if (this._refs.hudBadgeFerries) {
      const ferryLevel =
        pool.total === 0 ? 'empty' : pool.available === 0 && pool.inUse > 0 ? 'busy' : 'ok';
      this._refs.hudBadgeFerries.dataset.level = ferryLevel;
    }
    if (this._refs.hudResGold) {
      this._refs.hudResGold.textContent = String(treasury);
    }
    if (this._refs.hudBadgeGold) {
      const goldLevel = treasury <= 0 ? 'danger' : treasury < 30 ? 'warn' : 'ok';
      this._refs.hudBadgeGold.dataset.level = goldLevel;
    }
    if (this._refs.hudResGoldDelta) {
      if (dailyGoldCost > 0) {
        this._refs.hudResGoldDelta.hidden = false;
        this._refs.hudResGoldDelta.textContent = `-${dailyGoldCost}/T`;
        this._refs.hudResGoldDelta.dataset.tone = treasury < 30 ? 'danger' : 'warn';
      } else {
        this._refs.hudResGoldDelta.hidden = true;
      }
    }
    if (this._refs.hudResGrain) {
      this._refs.hudResGrain.textContent = String(rome.grain);
    }
    if (this._refs.hudResGrainMax) {
      this._refs.hudResGrainMax.textContent = `/${grainEco.maxGrain}`;
    }
    if (this._refs.hudBadgeGrain) {
      this._refs.hudBadgeGrain.dataset.level =
        rome.grain === 0
          ? 'danger'
          : rome.grain < 35 || grainEco.netPerDay <= -4
            ? 'warn'
            : 'ok';
    }
    if (this._refs.hudResPeople) {
      this._refs.hudResPeople.textContent = `${peopleRounded} %`;
    }
    if (this._refs.hudBadgePeople) {
      const peopleLevel = rome.people >= 75 ? 'good' : rome.people < 25 ? 'danger' : 'ok';
      this._refs.hudBadgePeople.dataset.level = peopleLevel;
    }
    if (this._refs.hudResPeopleTrend) {
      const absStr = Math.abs(peopleDrift).toFixed(1).replace('.', ',');
      if (peopleDrift > 0.02) {
        this._refs.hudResPeopleTrend.textContent = `+${absStr} %/T`;
        this._refs.hudResPeopleTrend.dataset.trend = 'up';
      } else if (peopleDrift < -0.02) {
        this._refs.hudResPeopleTrend.textContent = `−${absStr} %/T`;
        this._refs.hudResPeopleTrend.dataset.trend = 'down';
      } else {
        this._refs.hudResPeopleTrend.textContent = `0,0 %/T`;
        this._refs.hudResPeopleTrend.dataset.trend = 'flat';
      }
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
    this._renderShipyardInspector();
    this._renderBarracksInspector();

    const listEl = this._refs.unitsList;
    if (!listEl) return;

    const entities = this._gameState.units.entities;
    const selectedId = this._gameState.units.selectedUnitId;
    let key = `sel:${selectedId}|`;
    for (let i = 0; i < entities.length; i++) {
      const unit = entities[i];
      if (unit.type !== 'legion' && unit.type !== 'fleet') continue;
      key += `${unit.id}:${unit.currentTile.col},${unit.currentTile.row}:${unit.state}:${unit.hp}:${unit.maxHp}|`;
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

  _renderShipyardInspector() {
    const queueEl = this._refs.shipyardQueueList;
    if (!queueEl) return;

    const queue = this._gameState.factions.rome?.shipyardQueue;
    if (!Array.isArray(queue) || queue.length === 0) {
      if (this._lastShipyardRenderKey !== 'empty') {
        this._lastShipyardRenderKey = 'empty';
        queueEl.hidden = true;
        queueEl.innerHTML = '';
      }
      return;
    }

    const currentTick = this._timeSystem.getSnapshot().ticks.base;
    let key = `t:${currentTick}|`;
    for (let i = 0; i < queue.length; i++) {
      const o = queue[i];
      key += `${o.id}:${o.shipClass}:${o.readyAtBaseTick}|`;
    }
    if (key === this._lastShipyardRenderKey) return;
    this._lastShipyardRenderKey = key;

    queueEl.hidden = false;
    let html = '';
    for (let i = 0; i < queue.length; i++) {
      const order = queue[i];
      const remTicks = Math.max(0, order.readyAtBaseTick - currentTick);
      const remDays = (remTicks / TIME_CONFIG.BASE_TICKS_PER_DAY).toFixed(1).replace('.', ',');
      html += `
        <li class="unit-mini-row">
          <div class="unit-mini-main">
            <span class="unit-domain-tag domain-sea">Bau</span>
            <span class="unit-mini-name">${order.label || order.shipClass}</span>
          </div>
          <code class="unit-mini-meta">noch ${remDays} T</code>
        </li>
      `;
    }
    queueEl.innerHTML = html;
  }

  _renderBarracksInspector() {
    const queueEl = this._refs.barracksQueueList;
    if (!queueEl) return;

    const queue = this._gameState.factions.rome?.barracksQueue;
    if (!Array.isArray(queue) || queue.length === 0) {
      if (this._lastBarracksRenderKey !== 'empty') {
        this._lastBarracksRenderKey = 'empty';
        queueEl.hidden = true;
        queueEl.innerHTML = '';
      }
      return;
    }

    const currentTick = this._timeSystem.getSnapshot().ticks.base;
    let key = `t:${currentTick}|`;
    for (let i = 0; i < queue.length; i++) {
      const o = queue[i];
      key += `${o.id}:${o.landClass}:${o.readyAtBaseTick}|`;
    }
    if (key === this._lastBarracksRenderKey) return;
    this._lastBarracksRenderKey = key;

    queueEl.hidden = false;
    let html = '';
    for (let i = 0; i < queue.length; i++) {
      const order = queue[i];
      const remTicks = Math.max(0, order.readyAtBaseTick - currentTick);
      const remDays = (remTicks / TIME_CONFIG.BASE_TICKS_PER_DAY).toFixed(1).replace('.', ',');
      html += `
        <li class="unit-mini-row">
          <div class="unit-mini-main">
            <span class="unit-domain-tag domain-land">Aushebung</span>
            <span class="unit-mini-name">${order.label || order.landClass}</span>
          </div>
          <code class="unit-mini-meta">noch ${remDays} T</code>
        </li>
      `;
    }
    queueEl.innerHTML = html;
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

  /**
   * Rendert den kompakten Ringpuffer `gameState.devEventLog` im Block „KI-Protokoll“ des Entwickler-UIs.
   */
  _renderDevEventLog() {
    const listEl = document.getElementById('dev-ai-log-list');
    if (!listEl) return;
    const entries = Array.isArray(this._gameState?.devEventLog) ? this._gameState.devEventLog : [];
    if (entries.length === 0) {
      listEl.innerHTML = '<div class="dev-ai-log-empty">Noch keine KI-Ereignisse protokolliert.</div>';
      return;
    }

    const factionLabels = {
      etruscans: 'Etrusker',
      samnites: 'Samniten',
      magna_graecia: 'Magna Graecia',
      carthage: 'Karthago',
      macedon: 'Makedonien',
      hellas: 'Griechische Poleis',
      egypt: 'Ptolemäer',
      seleucids: 'Seleukiden',
      gauls: 'Gallier',
      celtiberians: 'Keltiberer',
      iberians: 'Iberer',
      lusitanians: 'Lusitaner',
      ...northern((r) => r.name),
    };

    let html = '';
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const fLabel = factionLabels[e.faction] || e.faction;
      html += `<div class="dev-ai-log-row"><span class="dev-ai-log-meta">T${e.day} · ${fLabel}</span><span class="dev-ai-log-text">${e.text}</span></div>`;
    }
    listEl.innerHTML = html;
  }

  /**
   * Zeigt das Umbra-Gold Game-Over-Modal „Roma Victa – Niederlage“ bei Verlust von Rom an.
   * @param {{ reason: string, conquerorFaction: string, dayCount: number } | null} gameOver
   */
  _syncGameOverModal(gameOver) {
    const modal = document.getElementById('game-over-modal');
    if (!modal) return;
    if (!gameOver) {
      modal.hidden = true;
      return;
    }

    const factionLabels = {
      etruscans: 'die Etrusker',
      samnites: 'die Samniten',
      magna_graecia: 'Magna Graecia',
      carthage: 'Karthago',
      macedon: 'Makedonien',
      hellas: 'die griechischen Poleis',
      egypt: 'die Ptolemäer',
      seleucids: 'die Seleukiden',
      gauls: 'die Gallier',
      celtiberians: 'die Keltiberer',
      iberians: 'die Iberer',
      lusitanians: 'die Lusitaner',
      ...northern((r) => r.article),
      barbarians: 'Barbaren',
    };
    const conqueror = factionLabels[gameOver.conquerorFaction] || gameOver.conquerorFaction || 'Feinde';
    const reasonEl = document.getElementById('game-over-reason');
    const daysEl = document.getElementById('game-over-days');

    if (reasonEl) {
      reasonEl.textContent = `Die Ewige Stadt Rom ist an ${conqueror} gefallen. Die Republik ist untergegangen.`;
    }
    if (daysEl) {
      daysEl.textContent = `Überlebte Spieltage: ${gameOver.dayCount ?? 0}`;
    }
    modal.hidden = false;
  }
}
