// @ts-check

import { PUNIC_CONFIG } from '../gameplay/punicPeace.js';
import { getLandRecruitCost } from '../gameplay/campaignModule.js';
import { NORTHERN_REALMS } from '../data/northernRealms.js';
import { TIME_CONFIG } from '../time/timeConfig.js';
import { LAND_CLASSES, RECRUITMENT_CATALOG, SHIP_CLASSES } from '../units/unitTypes.js';
import { getQueueProgress } from '../gameplay/queueProgress.js';
import { CAMPAIGN_CONFIG, isRazeableCity } from '../gameplay/campaignModule.js';
import {
  CURIA_CONFIG,
  computeCuriaSeats,
  computeDilectusChance,
  computeMilitaryUpkeep,
  computeBudgetVoteChance,
  ensureCuriaPolitics,
  isSenateSupplyBlockaded,
  getMandateProgress,
} from '../gameplay/politicsModule.js';
import { getHeroPoliticalInfluence } from '../gameplay/heroesModule.js';
import {
  BUILDINGS_CATALOG,
  ensureCityBuildings,
  getBuildingGoldUpkeep,
  getBuildingLevelTotal,
  getCityRecruitTicks,
} from '../gameplay/buildingsModule.js';
import {
  RESEARCH_BRANCH_IDS,
  RESEARCH_CATALOG,
  checkBuildingResearchUnlock,
  checkLandUnitResearchUnlock,
  checkShipResearchUnlock,
  ensureResearchState,
  getAllResearchNodeStatuses,
  getResearchBonuses,
  getResearchLevel,
  isArmyUnlocked,
} from '../gameplay/researchModule.js';
import {
  DIPLOMACY_CONFIG,
  getFabricateCasusBelliCost,
  FRONTIER_FACTIONS,
  ensureDiplomacyState,
  getDiplomacyRelation,
  getWorldTension,
  hasValidCasusBelli,
} from '../gameplay/diplomacyModule.js';
import { RESEARCH_BRANCH_SVGS } from './researchTreeModal.js';
import { GiftModal, formatSigned } from './giftModal.js';
import { BUILDING_MEDALLIONS, DILECTUS_SEAL_SVG, REALM_META } from './panelIcons.js';

const SHIP_RECRUIT_ORDER = /** @type {const} */ (['transport', 'liburna', 'trireme', 'quinquereme']);
const LAND_RECRUIT_ORDER = /** @type {const} */ (['centuria', 'cohors', 'legio']);
const ROMAN_LEVELS = Object.freeze(['', 'I', 'II', 'III', 'IV']);

const LOCK_ICON_SVG =
  '<svg class="research-lock-svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

const CHECK_ICON_SVG =
  '<svg class="research-check-svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';

/**
 * Formatiert eine kurze Sperr-Angabe (z. B. "Ab Heer II").
 * @param {string | undefined} branch
 * @param {number | undefined} level
 */
function formatResearchReq(branch, level) {
  const branchLabel =
    branch && RESEARCH_CATALOG[/** @type {keyof typeof RESEARCH_CATALOG} */ (branch)]
      ? RESEARCH_CATALOG[/** @type {keyof typeof RESEARCH_CATALOG} */ (branch)].label
      : 'Forschung';
  const roman = (level && ROMAN_LEVELS[level]) || String(level || '');
  return `Ab ${branchLabel} ${roman}`.trim();
}

/**
 * Sitzplätze je Partei, aus der gerenderten Curia (assets/ui/curia.webp) projiziert.
 * Spaltenweise geordnet, damit gleiche Haltungen innerhalb der Partei beieinander sitzen.
 */
const SEAT_LAYOUT = Object.freeze({
  optimates: [[135.9, 182.4], [97.2, 164.7], [58.3, 146.8], [75.9, 127.8], [149.3, 167.2], [118, 143.1], [100, 111.7], [169.8, 155.2], [149.1, 126.6], [129.1, 99]],
  populares: [[204, 145.8], [192.3, 115.5], [181.1, 86.5], [213.6, 83.3], [230, 143.9], [230, 112.7], [246.4, 83.3], [256, 145.8], [267.7, 115.5], [278.9, 86.5]],
  militarists: [[290.2, 155.2], [310.9, 126.6], [330.9, 99], [360, 111.7], [310.7, 167.2], [342, 143.1], [384.1, 127.8], [324.1, 182.4], [362.8, 164.7], [401.7, 146.8]],
});

/** Ehrenplätze der Adlectio (bis 15) auf der Rückwand, von der Mitte nach außen. */
const ADLECTIO_LAYOUT = Object.freeze([
  [230, 56.7], [211.8, 57.1], [248.2, 57.1], [193.8, 58.3], [266.2, 58.3], [175.9, 60.3], [284.1, 60.3], [158.4, 63.1],
  [301.6, 63.1], [141.3, 66.6], [318.7, 66.6], [124.7, 71], [335.3, 71], [108.7, 76.2], [351.3, 76.2],
]);

/** Münze und Farbe je Partei (Muster in index.html). */
const PARTY_COINS = Object.freeze({
  optimates: { coin: 'gold', color: '#d9a94c' },
  populares: { coin: 'silber', color: '#cfcdc6' },
  militarists: { coin: 'rot', color: '#b8433a' },
});

const SEAT_STATUS_LABELS = Object.freeze({
  loyal: 'Loyal',
  undecided: 'Unentschlossen',
  opposition: 'Opposition',
});

const FACTION_META = Object.freeze([
  { key: /** @type {const} */ ('optimates'), name: 'Optimaten', subtitle: 'Tradition & Senatsrechte' },
  { key: /** @type {const} */ ('populares'), name: 'Populares', subtitle: 'Getreide & Volk' },
  { key: /** @type {const} */ ('militarists'), name: 'Militaristen', subtitle: 'Siege & Armee' },
]);

/** Icons der diplomatischen Aktions-Buttons (nur `currentColor`). */
const DIPLOMACY_ACTION_ICONS = Object.freeze(
  Object.fromEntries(
    Object.entries({
      spears: '<path d="M4 20 18 6M20 20 6 6"/><path d="M15 3h6v6zM9 3H3v6z"/>',
      seal: '<circle cx="12" cy="9" r="6"/><circle cx="12" cy="9" r="2"/><path d="M9 14l-2 8 5-3 5 3-2-8"/>',
      sword: '<path d="M14.5 3H21v6.500L10 20.500 3.500 14z"/><path d="M3 21l3.500-3.500M2.500 13l8.500 8.500"/>',
      laurel: '<path d="M9 21C3 17 3 8 8 3M15 21c6-4 6-13 1-18M5 8l4 1M4.500 13l4.500 1M19 8l-4 1M19.500 13 15 14M9 21h6"/>',
      coins: '<circle cx="9" cy="9" r="6"/><path d="M14 9.500a6 6 0 1 1-4.500 5"/>',
      gift: '<path d="M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-2-5-7-4-5-1 1 1 3 1 5 1zM12 7c2-5 7-4 5-1-1 1-3 1-5 1z"/>',
      crown: '<path d="M4 18 2.500 6l5.500 5 4-7 4 7 5.500-5L20 18z"/><path d="M4 21h16"/>',
    }).map(([key, body]) => [
      key,
      `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`,
    ])
  )
);

/** @param {number} n */
function giftCooldownLabel(n) {
  return `Wieder in ${n} ${n === 1 ? 'Tag' : 'Tagen'}`;
}

/**
 * Status-Zeile eines Reichs inkl. Beziehungswert (Farbfeld in der Reiche-Übersicht).
 * @param {any} rel
 * @param {number} truceDays
 */
function realmStatusLabel(rel, truceDays) {
  if (rel.status === 'truce') return `Waffenruhe · ${truceDays >= 365 ? `${Math.ceil(truceDays / 365)} Jahre` : `${truceDays} T`}`;
  const label =
    rel.status === 'war'
      ? 'Krieg'
      : rel.status === 'alliance'
        ? 'Bündnis'
        : rel.status === 'client'
          ? 'Klientel'
          : rel.pact
            ? 'Pakt'
            : 'Neutral';
  return `${label} (${formatSigned(Math.round(Number(rel.relation) || 0))})`;
}

const TAB_HEADER_META = Object.freeze({
  army: { title: 'Armee & Rekrutierung' },
  build: { title: 'Bauwesen & Provinzen' },
  senate: { title: 'Senat — Curia Iulia' },
  research: { title: 'Forschung' },
  diplomacy: { title: 'Diplomatie & Verträge' },
});

/**
 * @param {string} str
 */
/** Kleines ⓘ mit verzögerungsfreiem Hover-Tooltip */
function infoMark(text) {
  return `<span class="info-mark" tabindex="0" data-tip="${esc(text)}">ⓘ</span>`;
}

/** Ort, Wartezustand und Restzeit eines Auftrags. */
function formatQueueStatus(order, remaining) {
  return [order.locationName, order.isActive ? '' : 'Wartet', remaining].filter(Boolean).join(' · ');
}

/** Stand des Fähren-Pools in Worten. */
function formatFerryPool(pool) {
  return pool.total ? `${pool.available} von ${pool.total} frei` : 'noch keine';
}

/** Zahl mit deutschem Komma, ohne überflüssige Nachkommastelle. */
function formatStat(value) {
  return String(Math.round(value * 10) / 10).replace('.', ',');
}

function esc(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * @param {import('../units/unitTypes.js').UnitEntity} u
 */
function formatUnitState(u) {
  if (u.combatState === 'fighting') return 'Gefecht';
  if (u.embarkReadyAtTick > 0) return u.embarkingAtPort ? 'Einschiffen (Hafen)' : 'Einschiffen (Küste)';
  if (u.isEmbarked) return 'Auf Fähre';
  if (u.state === 'intercepting') return 'Abfang';
  if (u.state === 'patrolling') return 'Patrouille';
  if (u.state === 'moving') return 'Marsch';
  return 'Bereit';
}

/**
 * Abgesetztes rechtes Submenü-Fenster (Umbra-Pergament & Antikes Gold, 0 WebGL Draw-Calls,
 * strikt über realDeltaTime — jederzeit auch im Pause-Modus bedienbar).
 */
export class RightDrawer {
  /**
   * @param {object} params
   * @param {HTMLElement} params.root
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../units/unitsModule.js').UnitsModule | null} params.unitsModule
   * @param {import('../gameplay/recruitmentModule.js').RecruitmentModule | null} params.recruitmentModule
   * @param {import('../units/unitInput.js').UnitInput | null} params.unitInput
   * @param {import('../core/commandDispatcher.js').CommandDispatcher | null} params.commandDispatcher
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   * @param {((branch: 'economy' | 'army' | 'navy') => void) | null} [params.onOpenResearchTree=null]
   * @param {((tab: any) => void) | null} [params.onTabButton=null] zentrale Panel-Steuerung
   */
  constructor({
    root,
    gameState,
    unitsModule,
    recruitmentModule,
    unitInput,
    commandDispatcher,
    eventBus,
    onTabButton = null,
    onOpenResearchTree = null,
  }) {
    this._root = root;
    this._titleEl = /** @type {HTMLElement} */ (root.querySelector('[data-drawer-title]'));
    this._tensionEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-dip-tension]'));
    this._senatePillEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-drawer-senate-pill]'));
    this._senateFiguresEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-drawer-senate-figures]'));
    this._folderTabsEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-army-folder-tabs]'));
    this._armySubTabButtons = /** @type {HTMLButtonElement[]} */ ([
      ...root.querySelectorAll('[data-army-subtab]'),
    ]);
    this._bodyEl = /** @type {HTMLElement} */ (root.querySelector('#right-drawer-body'));
    this._closeBtn = /** @type {HTMLButtonElement} */ (root.querySelector('[data-drawer-close]'));

    this._gameState = gameState;
    this._unitsModule = unitsModule;
    this._recruitmentModule = recruitmentModule;
    this._unitInput = unitInput;
    this._dispatcher = commandDispatcher;
    this._eventBus = eventBus;
    this._onOpenResearchTree = onOpenResearchTree;
    this._onTabButton = onTabButton;

    /** @type {'army' | 'build' | 'senate' | 'research' | null} */
    this._activeTab = null;
    /** @type {'land' | 'sea'} */
    this._armySubTab = 'land';
    this._lastRenderKey = '';
    this._dirty = false;
    this._liveUpdateAccum = 0;
    this._liveUpdateInterval = 0.1; // max. ~10 In-Place-Updates/Sekunde über realDeltaTime

    /** @type {number | null} */
    /** @type {string | null} Stadt mit offener Zerstören-Abfrage */
    this._pendingRazeCityId = null;
    this._pendingDisbandUnitId = null;
    this._pendingDisbandTimer = 0;

    /** @type {string | null} */
    this._selectedCityId = null;
    /** @type {string | null} */
    this._selectedPortId = null;
    /** @type {string} */
    this._selectedBuildCityId = 'rome';
    this._buildSubTab = 'provinces';
    this._researchSubTab = 'military';
    /** @type {'mandate' | 'factions' | 'power'} */
    this._senateTab = 'mandate';
    /** @type {'optimates' | 'populares' | 'militarists' | null} */
    this._selectedSpeechTone = null;
    /** @type {string | null} */
    this._selectedRealmId = null;

    this._giftModal = new GiftModal({
      gameState,
      commandDispatcher,
      eventBus,
      onClose: () => {
        this._render(false);
        /** @type {HTMLElement | null} */ (this._bodyEl.querySelector('[data-dip-gift]'))?.focus();
      },
    });

    this._tabButtons = /** @type {HTMLButtonElement[]} */ ([
      ...document.querySelectorAll('[data-drawer-tab]'),
    ]);

    this._bindEvents();
  }

  get activeTab() {
    return this._activeTab;
  }

  get isOpen() {
    return this._activeTab !== null;
  }

  /**
   * @param {boolean} [rerender=false]
   */
  _clearPendingDisband(rerender = false) {
    if (this._pendingDisbandUnitId === null) return;
    this._pendingDisbandUnitId = null;
    this._pendingDisbandTimer = 0;
    if (rerender && this._activeTab === 'army') {
      this._render(false);
    }
  }

  _bindEvents() {
    this._closeBtn.addEventListener('click', () => this.close());

    for (const btn of this._tabButtons) {
      btn.addEventListener('click', () => {
        const tab = /** @type {'army' | 'build' | 'senate' | 'research'} */ (btn.dataset.drawerTab);
        if (this._onTabButton) this._onTabButton(tab);
        else this.toggle(tab);
        btn.blur();
      });
    }

    for (const btn of this._armySubTabButtons) {
      btn.addEventListener('click', () => {
        const sub = /** @type {'land' | 'sea'} */ (btn.dataset.armySubtab);
        if (sub !== 'land' && sub !== 'sea') return;
        if (this._armySubTab !== sub) {
          this._clearPendingDisband(false);
          this._armySubTab = sub;
          this._syncArmyFolderTabs();
          this._render(true);
        }
        btn.blur();
      });
    }

    // Stabile einmalige Event-Delegation am Container (keine verlorenen Klicks bei 4x-Speed)
    this._bodyEl.addEventListener('click', (e) => this._onBodyClick(e));
    this._bodyEl.addEventListener('change', (e) => this._onBodyChange(e));

    // Klick außerhalb eines Auflösen-Buttons bricht offene 2-Klick-Bestätigung ab
    document.addEventListener('pointerdown', (e) => {
      if (this._pendingDisbandUnitId === null) return;
      const target = e.target instanceof Element ? e.target.closest('[data-disband-unit]') : null;
      if (!target) {
        this._clearPendingDisband(true);
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (this._pendingDisbandUnitId !== null) {
        e.stopPropagation();
        this._clearPendingDisband(true);
        return;
      }
      if (this._activeTab !== null) {
        e.stopPropagation();
        this.close();
      }
    });

    const markDirty = () => {
      this._dirty = true;
      if (this._activeTab !== null) {
        this._render(false);
      }
    };

    this._eventBus.on('politics:curiaUpdated', markDirty);
    this._eventBus.on('politics:dilectusProclaimed', markDirty);
    this._eventBus.on('diplomacy:warDeclared', markDirty);
    this._eventBus.on('diplomacy:peaceConcluded', markDirty);
    this._eventBus.on('diplomacy:borderProvoked', markDirty);
    this._eventBus.on('diplomacy:giftSent', markDirty);
    this._eventBus.on('diplomacy:casusBelliStarted', markDirty);
    this._eventBus.on('diplomacy:casusBelliFabricated', markDirty);
    this._eventBus.on('politics:stanceChanged', markDirty);
    this._eventBus.on('politics:speechGiven', markDirty);
    this._eventBus.on('politics:budgetVoteResolved', markDirty);
    this._eventBus.on('politics:senateExpanded', markDirty);
    this._eventBus.on('politics:crisisResolved', markDirty);
    this._eventBus.on('transports:changed', markDirty);
    this._eventBus.on('recruitment:queued', markDirty);
    this._eventBus.on('recruitment:completed', markDirty);
    this._eventBus.on('recruitment:cancelled', markDirty);
    this._eventBus.on('shipyard:queued', markDirty);
    this._eventBus.on('shipyard:completed', markDirty);
    this._eventBus.on('barracks:queued', markDirty);
    this._eventBus.on('barracks:completed', markDirty);
    this._eventBus.on('buildings:queued', markDirty);
    this._eventBus.on('buildings:completed', markDirty);
    this._eventBus.on('research:started', markDirty);
    this._eventBus.on('research:completed', markDirty);
    this._eventBus.on('heroes:unlocked', markDirty);
    this._eventBus.on('heroes:assigned', markDirty);
    this._eventBus.on('heroes:unassigned', markDirty);
    this._eventBus.on('units:spawned', markDirty);
    this._eventBus.on('units:removed', markDirty);
    this._eventBus.on('units:disbanded', markDirty);
    this._eventBus.on('units:selectionChanged', markDirty);
  }

  /**
   * Zentrale Event-Delegation für alle Klick-Aktionen im rechten Panel.
   * @param {MouseEvent} e
   */
  _onBodyClick(e) {
    const rawTarget = e.target instanceof Element ? e.target : null;
    if (!rawTarget) return;

    // 1) Armee: Auflösen (Inline 2-Klick-Bestätigung)
    const disbandBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-disband-unit]'));
    if (disbandBtn) {
      if (disbandBtn.disabled || !this._dispatcher) return;
      const id = Number(disbandBtn.getAttribute('data-disband-unit'));
      if (!Number.isFinite(id)) return;
      const unit = this._unitsModule ? this._unitsModule.getUnitById(id) : null;
      if (!unit || !unit.alive || (unit.combatState && unit.combatState !== 'none')) return;

      if (this._pendingDisbandUnitId !== id) {
        this._pendingDisbandUnitId = id;
        this._pendingDisbandTimer = 4.0;
        this._render(false);
        return;
      }

      this._pendingDisbandUnitId = null;
      this._pendingDisbandTimer = 0;
      const res = this._dispatcher.dispatch({
        type: 'DISBAND_UNIT',
        faction: 'rome',
        unitId: id,
      });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message: res.reason || 'Einheit konnte nicht aufgelöst werden',
        });
      }
      this._render(false);
      return;
    }

    // 2) Armee: Einheit fokussieren
    const focusBtn = rawTarget.closest('[data-focus-unit]');
    if (focusBtn) {
      const id = Number(focusBtn.getAttribute('data-focus-unit'));
      if (!Number.isFinite(id) || !this._unitInput) return;
      this._unitInput.selectUnit(id);
      this._unitInput.centerOnSelectedUnit();
      return;
    }

    // 3) Armee: Persönliche Klientel-Bindung
    const bindBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-bind-unit]'));
    if (bindBtn) {
      if (bindBtn.disabled || !this._dispatcher) return;
      const id = Number(bindBtn.getAttribute('data-bind-unit'));
      if (!Number.isFinite(id)) return;
      const res = this._dispatcher.dispatch({
        type: 'BIND_UNIT_PERSONAL',
        faction: 'rome',
        unitId: id,
      });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message:
            res.reason === 'insufficient_treasury'
              ? `Nicht genug Gold (${CURIA_CONFIG.BIND_UNIT_COST} Gold benötigt)`
              : 'Einheit konnte nicht gebunden werden',
        });
      }
      this._render(false);
      return;
    }

    // 3a) Armee/Flotte: Alle ungebundenen Einheiten im Tab auf einmal an sich binden
    const bindAllBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-bind-all-units]'));
    if (bindAllBtn) {
      if (bindAllBtn.disabled || !this._dispatcher || !this._unitsModule) return;
      const domain = bindAllBtn.getAttribute('data-bind-all-units') === 'sea' ? 'sea' : 'land';
      const allUnits = this._unitsModule.getAllUnits();
      const bindable = [];
      for (let i = 0; i < allUnits.length; i++) {
        const u = allUnits[i];
        if (
          u &&
          u.alive &&
          u.faction === 'rome' &&
          u.domain === domain &&
          (u.type === 'legion' || u.type === 'fleet') &&
          u.allegiance !== 'personal'
        ) {
          bindable.push(u);
        }
      }
      if (bindable.length === 0) return;

      const rome = this._gameState?.factions?.rome || null;
      const politics = rome ? ensureCuriaPolitics(rome) : null;
      const treasury = politics ? politics.treasury : 0;
      const totalCost = bindable.length * CURIA_CONFIG.BIND_UNIT_COST;
      if (treasury < totalCost) {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message: `Nicht genug Gold (${totalCost} Gold für ${bindable.length} Einheiten benötigt)`,
        });
        return;
      }

      let boundCount = 0;
      for (let i = 0; i < bindable.length; i++) {
        const res = this._dispatcher.dispatch({
          type: 'BIND_UNIT_PERSONAL',
          faction: 'rome',
          unitId: bindable[i].id,
        });
        if (res && res.ok) boundCount += 1;
      }

      if (boundCount > 0) {
        this._eventBus.emit('ui:feedback', {
          tone: 'info',
          message: `${boundCount} ${boundCount === 1 ? 'Einheit' : 'Einheiten'} als Klientel gebunden (−${boundCount * CURIA_CONFIG.BIND_UNIT_COST} Gold)`,
        });
      }
      this._render(true);
      return;
    }

    // 3b) Dilectus im Senat beantragen / ausrufen (funktioniert auch im Pause-Modus)
    const dilectusBtn = /** @type {HTMLButtonElement | null} */ (
      rawTarget.closest('[data-drawer-proclaim-dilectus]')
    );
    if (dilectusBtn) {
      if (!this._dispatcher) return;
      const res = this._dispatcher.dispatch({ type: 'PROCLAIM_DILECTUS', faction: 'rome' });
      if (!res.ok) {
        const msg =
          res.reason === 'dilectus_requires_war_or_tension'
            ? `Gesperrt: Benötigt aktiven Krieg oder Spannung ≥ ${res.requiredTension ?? 35} % (aktuell ${res.worldTension ?? 0} %).`
            : res.reason === 'dilectus_vote_failed'
              ? `Abstimmung im Senat gescheitert (Chance ${res.chance ?? 0} %).`
              : res.reason === 'senate_majority_required'
                ? `Fehlender Rückhalt im Senat (${res.loyalSeats ?? 0}/16 loyale Senatoren) — Rückhalt in der Curia Iulia sichern.`
                : res.reason === 'army_already_unlocked'
                  ? 'Dilectus wurde bereits beschlossen.'
                  : 'Heeresaushebung derzeit nicht möglich.';
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message: msg,
        });
      }
      this._render(true);
      return;
    }

    // 3c) Direktsprung zur Curia Iulia (Senats-Tab)
    const openSenateBtn = rawTarget.closest('[data-drawer-open-senate]');
    if (openSenateBtn) {
      this.open('senate');
      return;
    }

    // 3c-1) Diplomatie: Reich für die Detailansicht wählen
    const realmBtn = rawTarget.closest('[data-dip-select]');
    if (realmBtn) {
      this._selectedRealmId = realmBtn.getAttribute('data-dip-select');
      this._render(false);
      return;
    }

    // 3c-1b) Diplomatie: Geschenk-Fenster öffnen
    const giftBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-dip-gift]'));
    if (giftBtn) {
      if (!giftBtn.disabled) this._giftModal.open(giftBtn.getAttribute('data-dip-gift') || '');
      return;
    }

    // 3c-2) Diplomatie: Grenzstreit provozieren (PROVOKE_BORDER_INCIDENT, auch im Pause-Modus)
    const provokeBtn = /** @type {HTMLButtonElement | null} */ (
      rawTarget.closest('[data-dip-provoke]')
    );
    if (provokeBtn) {
      if (provokeBtn.disabled || !this._dispatcher) return;
      const targetFaction = provokeBtn.getAttribute('data-dip-provoke');
      if (!targetFaction) return;
      const res = this._dispatcher.dispatch({
        type: 'PROVOKE_BORDER_INCIDENT',
        faction: 'rome',
        targetFaction,
      });
      if (!res.ok) {
        const msg =
          res.reason === 'insufficient_treasury'
            ? `Nicht genug Gold (${res.requiredGold ?? 20} Gold benötigt).`
            : res.reason === 'provoke_cooldown'
              ? 'Grenzstreit-Cooldown noch aktiv.'
              : 'Grenzstreit konnte nicht provoziert werden.';
        this._eventBus.emit('ui:feedback', { tone: 'error', message: msg });
      } else {
        this._eventBus.emit('ui:feedback', {
          tone: 'info',
          message: `Grenzstreit provoziert (−25 Beziehung, Spannung ${res.worldTension} %${res.hasCasusBelli ? ', Casus Belli aktiv!' : ''}).`,
        });
      }
      this._render(true);
      return;
    }

    // 3c-2b) Diplomatie: Numider anstiften (INCITE_NUMIDIANS)
    const inciteBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-dip-incite]'));
    if (inciteBtn) {
      if (inciteBtn.disabled || !this._dispatcher) return;
      const res = this._dispatcher.dispatch({ type: 'INCITE_NUMIDIANS', faction: 'rome' });
      this._eventBus.emit('ui:feedback', {
        tone: res.ok ? 'info' : 'error',
        message: res.ok ? 'Die Numider schlagen los: Kriegsgrund gegen Karthago.' : 'Die Numider lassen sich nicht anstiften.',
      });
      this._render(true);
      return;
    }

    // 3c-3) Diplomatie: Kriegsgrund fingieren (FABRICATE_CASUS_BELLI, auch im Pause-Modus)
    const fabBtn = /** @type {HTMLButtonElement | null} */ (
      rawTarget.closest('[data-dip-fabricate-cb]')
    );
    if (fabBtn) {
      if (fabBtn.disabled || !this._dispatcher) return;
      const targetFaction = fabBtn.getAttribute('data-dip-fabricate-cb');
      if (!targetFaction) return;
      const res = this._dispatcher.dispatch({
        type: 'FABRICATE_CASUS_BELLI',
        faction: 'rome',
        targetFaction,
      });
      if (!res.ok) {
        const msg =
          res.reason === 'insufficient_treasury'
            ? `Nicht genug Gold (${res.requiredGold} Gold benötigt).`
            : res.reason === 'already_fabricating'
              ? 'Kriegsgrund wird bereits fingiert.'
              : res.reason === 'already_has_casus_belli'
                ? 'Ein Kriegsgrund liegt bereits vor.'
                : 'Kriegsgrund konnte nicht fingiert werden.';
        this._eventBus.emit('ui:feedback', { tone: 'error', message: msg });
      } else {
        this._eventBus.emit('ui:feedback', {
          tone: 'info',
          message: res.hasCasusBelli
            ? 'Sofortiger Kriegsgrund (Casus Belli) gesichert!'
            : 'Fingierung eines Kriegsgrunds gestartet (10 Spieltage).',
        });
      }
      this._render(true);
      return;
    }

    // 3d) Diplomatie: Krieg erklären (DECLARE_WAR, auch im Pause-Modus)
    const declareWarBtn = /** @type {HTMLButtonElement | null} */ (
      rawTarget.closest('[data-dip-declare-war]')
    );
    if (declareWarBtn) {
      if (declareWarBtn.disabled || !this._dispatcher) return;
      const targetFaction = declareWarBtn.getAttribute('data-dip-declare-war');
      if (!targetFaction) return;
      const res = this._dispatcher.dispatch({
        type: 'DECLARE_WAR',
        faction: 'rome',
        targetFaction,
      });
      if (!res.ok) {
        const msg =
          res.reason === 'truce_active'
            ? 'Waffenstillstand noch aktiv — Kriegserklärung derzeit gesperrt.'
            : res.reason === 'already_at_war'
              ? 'Rom befindet sich bereits im Krieg mit diesem Reich.'
              : 'Kriegserklärung derzeit nicht möglich.';
        this._eventBus.emit('ui:feedback', { tone: 'error', message: msg });
      }
      this._render(true);
      return;
    }

    const africaBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-dip-africa]'));
    if (africaBtn) {
      if (africaBtn.disabled || !this._dispatcher) return;
      const res = this._dispatcher.dispatch({ type: 'AFRICA_DECREE', faction: 'rome' });
      if (!res.ok) {
        const message = res.reason === 'insufficient_senate'
          ? `Der Senat verweigert den Feldzug (${res.requiredPercent} % Zustimmung nötig).`
          : 'Der Feldzug kann nicht beschlossen werden.';
        this._eventBus.emit('ui:feedback', { tone: 'error', message });
      }
      this._render(true);
      return;
    }

    // 3e) Diplomatie: Friedensangebot (OFFER_PEACE, auch im Pause-Modus)
    const offerPeaceBtn = /** @type {HTMLButtonElement | null} */ (
      rawTarget.closest('[data-dip-offer-peace]')
    );
    if (offerPeaceBtn) {
      if (offerPeaceBtn.disabled || !this._dispatcher) return;
      const targetFaction = offerPeaceBtn.getAttribute('data-dip-offer-peace');
      const terms = offerPeaceBtn.getAttribute('data-peace-terms') || 'white_peace';
      if (!targetFaction) return;
      const res = this._dispatcher.dispatch({
        type: 'OFFER_PEACE',
        faction: 'rome',
        targetFaction,
        terms,
      });
      if (!res.ok) {
        const msg =
          res.reason === 'insufficient_war_score'
            ? `Kriegsstand zu niedrig (${res.warScore ?? 0}/${res.requiredWarScore ?? '?'} benötigt).`
            : 'Friedensangebot wurde abgelehnt.';
        this._eventBus.emit('ui:feedback', { tone: 'error', message: msg });
      }
      this._render(true);
      return;
    }

    // 3f) Diplomatie: Vertrag auflösen (BREAK_PACT)
    const breakPactBtn = /** @type {HTMLButtonElement | null} */ (
      rawTarget.closest('[data-dip-break-pact]')
    );
    if (breakPactBtn) {
      if (breakPactBtn.disabled || !this._dispatcher) return;
      const targetFaction = breakPactBtn.getAttribute('data-dip-break-pact');
      if (!targetFaction) return;
      const res = this._dispatcher.dispatch({
        type: 'BREAK_PACT',
        faction: 'rome',
        targetFaction,
      });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message: 'Vertrag konnte derzeit nicht aufgelöst werden.',
        });
      }
      this._render(true);
      return;
    }

    // 4) Armee: Land-Einheit ausheben
    const recruitLandBtn = /** @type {HTMLButtonElement | null} */ (
      rawTarget.closest('[data-drawer-recruit-land]')
    );
    if (recruitLandBtn) {
      if (recruitLandBtn.disabled || !this._dispatcher) return;
      const landClass = recruitLandBtn.getAttribute('data-drawer-recruit-land');
      const allegiance = recruitLandBtn.getAttribute('data-allegiance') === 'personal' ? 'personal' : 'senate';
      if (!landClass) return;

      const res = this._dispatcher.dispatch({
        type: 'RECRUIT_LAND_UNIT',
        faction: 'rome',
        cityId: this._selectedCityId || 'rome',
        landClass: /** @type {'centuria' | 'cohors' | 'legio'} */ (landClass),
        allegiance,
      });

      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message:
            res.reason === 'Nicht genug Gold'
              ? `Nicht genug Gold (${res.requiredGold ?? '?'} Gold benötigt)`
              : res.reason || 'Aushebung konnte nicht gestartet werden',
        });
      } else {
        const days = Math.round(res.order.buildTicks / TIME_CONFIG.BASE_TICKS_PER_DAY);
        const suffix = allegiance === 'personal' ? ' (Klientel)' : '';
        this._eventBus.emit('ui:feedback', {
          tone: 'info',
          message: `${res.order.label}${suffix} in ${res.order.cityName} in Aushebung (${days} Tage)`,
        });
      }
      this._render(false);
      return;
    }

    // 5) Armee: Werft / Fähren rekrutieren
    const recruitBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-drawer-recruit]'));
    if (recruitBtn) {
      if (recruitBtn.disabled || !this._dispatcher) return;
      const itemId = recruitBtn.getAttribute('data-drawer-recruit');
      if (!itemId) return;

      const isWarship =
        itemId === 'liburna' || itemId === 'trireme' || itemId === 'quinquereme';

      if (isWarship) {
        const res = this._dispatcher.dispatch({
          type: 'BUILD_SHIP',
          faction: 'rome',
          portId: this._selectedPortId || 'ostiaPort',
          shipClass: itemId,
        });
        if (!res.ok) {
          this._eventBus.emit('ui:feedback', {
            tone: 'error',
            message:
              res.reason === 'Nicht genug Gold'
                ? `Nicht genug Gold (${res.requiredGold ?? '?'} Gold benötigt)`
                : res.reason || 'Schiffbau konnte nicht gestartet werden',
          });
        } else {
          const days = Math.round(res.order.buildTicks / TIME_CONFIG.BASE_TICKS_PER_DAY);
          this._eventBus.emit('ui:feedback', {
            tone: 'info',
            message: `${res.order.label} in Auftrag gegeben (${days} Tage)`,
          });
        }
        this._render(false);
        return;
      }

      const res = this._dispatcher.dispatch({
        type: 'RECRUIT_UNIT',
        faction: 'rome',
        itemId,
        cityId: this._selectedCityId,
        portId: this._selectedPortId,
      });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message:
            res.reason === 'insufficient_gold'
              ? `Nicht genug Gold (${res.requiredGold ?? '?'} Gold benötigt)`
              : 'Auftrag konnte nicht gestartet werden',
        });
      } else {
        this._eventBus.emit('ui:feedback', {
          tone: 'info',
          message: `${res.order.label} in Auftrag gegeben (${res.order.durationDays} Tage)`,
        });
      }
      this._render(false);
      return;
    }

    // 6) Armee: Rekrutierungsauftrag abbrechen
    const cancelBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-drawer-cancel]'));
    if (cancelBtn) {
      if (cancelBtn.disabled || !this._dispatcher) return;
      const orderId = Number(cancelBtn.getAttribute('data-drawer-cancel'));
      if (!Number.isFinite(orderId)) return;
      const res = this._dispatcher.dispatch({
        type: 'CANCEL_RECRUITMENT',
        faction: 'rome',
        orderId,
      });
      if (res.ok) {
        this._eventBus.emit('ui:feedback', {
          tone: 'info',
          message: `${res.order.label} abgebrochen (+${res.order.costGold} Gold erstattet)`,
        });
      }
      this._render(false);
      return;
    }

    // 7) Bauen: Gebäude ausbauen
    const buildBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-build-construct]'));
    if (buildBtn) {
      if (buildBtn.disabled || !this._dispatcher) return;
      const buildingId = buildBtn.getAttribute('data-build-construct');
      if (!buildingId) return;
      const res = this._dispatcher.dispatch({
        type: 'CONSTRUCT_BUILDING',
        faction: 'rome',
        cityId: this._selectedBuildCityId,
        buildingId: /** @type {'villa_rustica' | 'horreum' | 'macellum' | 'castra'} */ (buildingId),
      });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message: res.reason || 'Bauauftrag fehlgeschlagen',
        });
      }
      this._render(false);
      return;
    }

    // 7a) Bauen: Stadt zerstören (erst Sicherheitsabfrage, dann Befehl)
    if (rawTarget.closest('[data-raze-ask]')) {
      this._pendingRazeCityId = this._selectedBuildCityId;
      this._render(false);
      return;
    }
    if (rawTarget.closest('[data-raze-cancel]')) {
      this._pendingRazeCityId = null;
      this._render(false);
      return;
    }
    const razeBtn = rawTarget.closest('[data-raze-confirm]');
    if (razeBtn) {
      if (!this._dispatcher) return;
      this._pendingRazeCityId = null;
      const res = this._dispatcher.dispatch({
        type: 'RAZE_CITY',
        faction: 'rome',
        cityId: razeBtn.getAttribute('data-raze-confirm'),
      });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', { tone: 'error', message: 'Diese Stadt lässt sich nicht zerstören' });
      }
      this._render(false);
      return;
    }

    // 7b) Senat: Register-Reiter wechseln
    const senateTabBtn = rawTarget.closest('[data-senate-tab]');
    if (senateTabBtn) {
      const next = /** @type {'mandate' | 'factions' | 'power'} */ (senateTabBtn.getAttribute('data-senate-tab'));
      if (next !== this._senateTab) {
        this._senateTab = next;
        this._render(false);
      }
      return;
    }

    // 8) Senat: Politische Ausrichtung
    const stanceBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-stance-select]'));
    if (stanceBtn) {
      if (stanceBtn.disabled || !this._dispatcher) return;
      const stance = /** @type {'optimates' | 'populares' | 'militarists'} */ (
        stanceBtn.getAttribute('data-stance-select')
      );
      const res = this._dispatcher.dispatch({ type: 'SET_POLITICAL_STANCE', faction: 'rome', stance });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message: this._reasonToGerman(res.reason),
        });
      } else {
        this._selectedSpeechTone = stance;
        this._eventBus.emit('ui:feedback', {
          tone: 'info',
          message: `Ausrichtung auf ${stance.charAt(0).toUpperCase() + stance.slice(1)} umgestellt.`,
        });
      }
      this._render(false);
      return;
    }

    // 9) Senat: Rede-Tonart
    const toneBtn = rawTarget.closest('[data-speech-tone]');
    if (toneBtn) {
      const tone = /** @type {'optimates' | 'populares' | 'militarists'} */ (
        toneBtn.getAttribute('data-speech-tone')
      );
      if (tone && tone !== this._selectedSpeechTone) {
        this._selectedSpeechTone = tone;
        this._render(false);
      }
      return;
    }

    // 10) Senat: Rede halten
    const speechBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-drawer-speech]'));
    if (speechBtn) {
      if (speechBtn.disabled || !this._dispatcher) return;
      const politics = ensureCuriaPolitics(this._gameState.factions.rome);
      const tone = this._selectedSpeechTone || politics?.stance || 'optimates';
      const res = this._dispatcher.dispatch({ type: 'GIVE_SENATE_SPEECH', faction: 'rome', tone });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message: this._reasonToGerman(res.reason),
        });
      } else {
        this._eventBus.emit('ui:feedback', {
          tone: 'info',
          message: `Oratio gehalten: +${res.speechBonus}% Abstimmungsbonus (${res.matchedStance ? 'Ausrichtungs-Treffer!' : 'Standard'})`,
        });
      }
      this._render(false);
      return;
    }

    // 11) Senat: Budget-Abstimmung
    const voteBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-drawer-vote]'));
    if (voteBtn) {
      if (voteBtn.disabled || !this._dispatcher) return;
      const res = this._dispatcher.dispatch({
        type: 'CALL_BUDGET_VOTE',
        faction: 'rome',
        increment: CURIA_CONFIG.VOTE_DEFAULT_INCREMENT,
      });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message: this._reasonToGerman(res.reason),
        });
      } else if (res.passed) {
        this._eventBus.emit('ui:feedback', {
          tone: 'info',
          message: `Budget-Abstimmung angenommen (${res.chance}%) · Neues Limit: ${res.newCap} Gold/Tag`,
        });
      } else {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message: `Budget-Abstimmung abgelehnt (${res.chance}%) · Senatszustimmung −${CURIA_CONFIG.VOTE_FAIL_SENATE_PENALTY}`,
        });
      }
      this._render(false);
      return;
    }

    // 12) Senat: Unterwandern
    const subvertBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-drawer-subvert]'));
    if (subvertBtn) {
      if (subvertBtn.disabled || !this._dispatcher) return;
      const res = this._dispatcher.dispatch({ type: 'SUBVERT_SENATE', faction: 'rome' });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message: this._reasonToGerman(res.reason),
        });
      }
      this._render(false);
      return;
    }

    // 13) Senat: Adlectio
    const adlectioBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-drawer-adlectio]'));
    if (adlectioBtn) {
      if (adlectioBtn.disabled || !this._dispatcher) return;
      const res = this._dispatcher.dispatch({ type: 'EXPAND_SENATE_ADLECTIO', faction: 'rome' });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message: this._reasonToGerman(res.reason),
        });
      } else {
        this._eventBus.emit('ui:feedback', {
          tone: 'info',
          message: `Adlectio beschlossen: +${res.addedSeats} loyale Sitze (${res.totalSeats} gesamt, −${res.cost} Gold)`,
        });
      }
      this._render(false);
      return;
    }

    // 14a) Senat: Veteranen-Forderung ausgleichen
    const veteranBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-drawer-veterans]'));
    if (veteranBtn) {
      if (veteranBtn.disabled || !this._dispatcher) return;
      const res = this._dispatcher.dispatch({
        type: 'RESOLVE_VETERAN_DEMAND',
        faction: 'rome',
        choice: veteranBtn.getAttribute('data-drawer-veterans'),
      });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message: this._reasonToGerman(res.reason),
        });
      }
      this._render(false);
      return;
    }

    // 14) Senat: Entmachten
    const abolishBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-drawer-abolish]'));
    if (abolishBtn) {
      if (abolishBtn.disabled || !this._dispatcher) return;
      const res = this._dispatcher.dispatch({ type: 'ABOLISH_SENATE_AUTHORITY', faction: 'rome' });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message: this._reasonToGerman(res.reason),
        });
      }
      this._render(false);
      return;
    }

    // 15) Forschung: Baum-Karte öffnet das große Forschungsbaum-Overlay
    const openTreeBtn = rawTarget.closest('[data-open-research-tree]');
    if (openTreeBtn) {
      const branch = /** @type {'economy' | 'army' | 'navy'} */ (
        openTreeBtn.getAttribute('data-open-research-tree') || 'economy'
      );
      if (typeof this._onOpenResearchTree === 'function') {
        this._onOpenResearchTree(branch);
      }
      return;
    }

    // 16) Forschung starten (Fallback für direkte Buttons)
    const researchBtn = /** @type {HTMLButtonElement | null} */ (rawTarget.closest('[data-research-start]'));
    if (researchBtn) {
      if (researchBtn.disabled || !this._dispatcher) return;
      const researchId = researchBtn.getAttribute('data-research-id') || '';
      const branch = researchBtn.getAttribute('data-research-start') || '';
      if (!researchId && !branch) return;
      const res = this._dispatcher.dispatch({
        type: 'START_RESEARCH',
        faction: 'rome',
        researchId: researchId || branch,
        branch: /** @type {'economy' | 'army' | 'navy'} */ (branch || researchId.split('_')[0]),
      });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message: this._reasonToGerman(res.reason),
        });
      }
      this._render(false);
      return;
    }
  }

  /**
   * Zentrale Event-Delegation für alle <select>-Änderungen im rechten Panel.
   * @param {Event} e
   */
  _onBodyChange(e) {
    const target = e.target;
    if (!(target instanceof HTMLSelectElement)) return;

    if (target.id === 'drawer-port-select') {
      this._selectedPortId = target.value || null;
      this._render(false);
      return;
    }
    if (target.id === 'drawer-city-select') {
      this._selectedCityId = target.value || null;
      this._render(false);
      return;
    }
    if (target.hasAttribute('data-build-city-select')) {
      this._selectedBuildCityId = target.value || 'rome';
      this._render(false);
    }
  }

  /**
   * @param {'army' | 'build' | 'senate' | 'research'} tab
   */
  toggle(tab) {
    if (this._activeTab === tab) {
      this.close();
    } else {
      this.open(tab);
    }
  }

  /**
   * @param {'army' | 'build' | 'senate' | 'research'} tab
   */
  open(tab) {
    if (!TAB_HEADER_META[tab]) return;
    this._clearPendingDisband(false);
    // Beim (Neu-)Öffnen des Senats immer mit „Mandate & Etat" beginnen
    if (tab === 'senate' && this._activeTab !== 'senate') this._senateTab = 'mandate';
    this._activeTab = tab;
    if (tab === 'army') {
      this._armySubTab = 'land';
    }
    this._root.hidden = false;
    this._root.setAttribute('aria-hidden', 'false');
    this._root.classList.toggle('is-senate-window', tab === 'senate');
    this._root.classList.toggle('is-diplomacy-window', tab === 'diplomacy');
    this._root.classList.toggle('is-build-tab', tab === 'build' || tab === 'research');
    this._syncTabButtons();
    this._syncArmyFolderTabs();
    this._render(true);
  }

  /** Wählt ein Reich im Diplomatie-Reiter, optional mit offenem Geschenk-Fenster. */
  showRealm(factionId, gift = false) {
    this._selectedRealmId = factionId;
    this._render(true);
    if (gift) this._giftModal.open(factionId);
  }

  close() {
    if (this._activeTab === null) return;
    this._clearPendingDisband(false);
    this._activeTab = null;
    this._giftModal.close();
    this._lastRenderKey = '';
    this._dirty = false;
    this._liveUpdateAccum = 0;
    this._root.hidden = true;
    this._root.setAttribute('aria-hidden', 'true');
    this._root.classList.remove('has-folder-tabs', 'is-senate-window', 'is-diplomacy-window', 'is-build-tab');
    if (this._folderTabsEl) this._folderTabsEl.hidden = true;
    this._syncTabButtons();
    this._syncSenateHead();
  }

  /** Status-Pill & Kennzahlen im Kopf: nur beim Senat, Kriegsspannung nur bei der Diplomatie. */
  _syncSenateHead() {
    const isSenate = this._activeTab === 'senate';
    if (this._senatePillEl) this._senatePillEl.hidden = !isSenate;
    if (this._senateFiguresEl) this._senateFiguresEl.hidden = !isSenate;
    if (this._tensionEl) this._tensionEl.hidden = this._activeTab !== 'diplomacy';
  }

  /**
   * Gedrosseltes Live-Update über realDeltaTime (~10 Hz) statt pro Basis-Tick.
   * @param {number} [realDeltaTime=0]
   */
  update(realDeltaTime = 0) {
    if (this._pendingDisbandUnitId !== null && realDeltaTime > 0) {
      this._pendingDisbandTimer -= realDeltaTime;
      if (this._pendingDisbandTimer <= 0) {
        this._clearPendingDisband(true);
      }
    }

    if (this._activeTab === null) return;
    this._giftModal.update();

    this._liveUpdateAccum += Math.max(0, realDeltaTime);
    if (this._dirty || this._liveUpdateAccum >= this._liveUpdateInterval) {
      this._dirty = false;
      this._liveUpdateAccum = 0;
      this._render(false);
    }
  }

  _syncTabButtons() {
    for (const btn of this._tabButtons) {
      const isActive = btn.dataset.drawerTab === this._activeTab;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    }
  }

  _syncArmyFolderTabs() {
    const isArmy = this._activeTab === 'army';
    this._root.classList.toggle('has-folder-tabs', isArmy);
    if (this._folderTabsEl) {
      this._folderTabsEl.hidden = !isArmy;
    }
    for (const btn of this._armySubTabButtons) {
      const isActive = btn.dataset.armySubtab === this._armySubTab;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    }
  }

  _ensureDefaultLocations() {
    if (!this._recruitmentModule) return;
    const { cities, ports } = this._recruitmentModule.getAvailableLocations('rome');
    if (!this._selectedCityId || !cities.some((c) => c.id === this._selectedCityId)) {
      this._selectedCityId = cities[0]?.id || null;
    }
    if (!this._selectedPortId || !ports.some((p) => p.id === this._selectedPortId)) {
      this._selectedPortId = ports[0]?.id || null;
    }
  }

  /**
   * @param {boolean} force
   */
  _render(force) {
    if (!this._activeTab) return;
    const meta = TAB_HEADER_META[this._activeTab];
    this._titleEl.textContent = meta.title;
    this._syncArmyFolderTabs();
    this._syncSenateHead();

    if (this._activeTab === 'army') {
      this._renderArmyTab(force);
    } else if (this._activeTab === 'senate') {
      this._renderSenateTab(force);
    } else if (this._activeTab === 'build') {
      this._renderBuildTab(force);
    } else if (this._activeTab === 'research') {
      this._renderResearchTab(force);
    } else if (this._activeTab === 'diplomacy') {
      this._renderDiplomacyTab(force);
    }
  }

  /**
   * Tab 1: Armee & Rekrutierung — aufgeteilt in zwei Registerkarten:
   * - 'land' (Heer)  : Aktive Landeinheiten, Aushebung (Stadt + Legionen), Aushebungs-Warteschlange
   * - 'sea'  (Flotte): Aktive Flotten, Werft & Fähren (Pool + Hafen + 4 Schiffstypen), Werft-Warteschlange
   * @param {boolean} force
   */
  _renderArmyTab(force) {
    this._ensureDefaultLocations();
    const subTab = this._armySubTab === 'sea' ? 'sea' : 'land';
    const isSeaTab = subTab === 'sea';
    const rome = this._gameState.factions.rome;
    const politics = ensureCuriaPolitics(rome);
    const curia = computeCuriaSeats(politics);
    const treasury = politics ? Math.round(politics.treasury) : 0;
    const blockaded = isSenateSupplyBlockaded(rome);
    const units = this._unitsModule ? this._unitsModule.getAllUnits() : [];
    const ownUnits = units.filter(
      (u) => u.alive && u.faction === 'rome' && (u.type === 'legion' || u.type === 'fleet')
    );
    const tabUnits = ownUnits.filter((u) => (isSeaTab ? u.domain === 'sea' : u.domain === 'land'));
    if (
      this._pendingDisbandUnitId !== null &&
      !tabUnits.some((u) => u.id === this._pendingDisbandUnitId)
    ) {
      this._pendingDisbandUnitId = null;
      this._pendingDisbandTimer = 0;
    }

    const selectedIds = this._unitInput ? this._unitInput.selectedUnitIds : [];
    const pool = this._unitsModule
      ? this._unitsModule.getTransportPool('rome')
      : { total: 0, inUse: 0, available: 0 };
    const queue = this._recruitmentModule ? this._recruitmentModule.getQueue('rome') : [];
    const shipyardQueue = Array.isArray(rome?.shipyardQueue) ? rome.shipyardQueue : [];
    const barracksQueue = Array.isArray(rome?.barracksQueue) ? rome.barracksQueue : [];
    const currentTick = this._recruitmentModule
      ? this._recruitmentModule.getCurrentBaseTick()
      : this._gameState.units.baseTicksProcessed || 0;

    // Aktiv-Auftrag je Stadt bestimmen (erster fälliger Auftrag in barracksQueue pro Stadt)
    /** @type {Map<string, number>} */
    const activeBarracksByCity = new Map();
    for (let i = 0; i < barracksQueue.length; i++) {
      const o = barracksQueue[i];
      const cid = o.resolvedCityId || o.cityId || 'rome';
      if (!activeBarracksByCity.has(cid)) {
        activeBarracksByCity.set(cid, o.id);
      }
    }

    const tabQueue = isSeaTab
      ? [
          ...queue
            .filter((o) => o.kind !== 'legion')
            .map((o) => ({
              id: o.id,
              queueKey: `q-${o.id}`,
              isShipyard: false,
              isBarracks: false,
              isActive: true,
              allegiance: 'senate',
              label: o.kind === 'transport' ? 'Fähre' : o.label,
              locationName: o.kind === 'transport' ? '' : o.locationName,
              costGold: o.costGold,
              buildTicks: Math.max(1, o.readyAtBaseTick - o.startedAtBaseTick),
              startedAtBaseTick: o.startedAtBaseTick,
              readyAtBaseTick: o.readyAtBaseTick,
            })),
          // Werft baut je Hafen nacheinander
          ...shipyardQueue.map((o) => ({
            ...getQueueProgress(o, currentTick),
            id: o.id,
            queueKey: `s-${o.id}`,
            isShipyard: true,
            isBarracks: false,
            allegiance: 'senate',
            label: o.label || SHIP_CLASSES[o.shipClass]?.label || o.shipClass,
            locationName: o.portName || o.portId || 'Ostia',
            costGold: o.buildCost,
            buildTicks: o.buildTicks,
            readyAtBaseTick: o.readyAtBaseTick,
          })),
        ].sort((a, b) => a.readyAtBaseTick - b.readyAtBaseTick)
      : [
          ...barracksQueue.map((o) => {
            const cid = o.resolvedCityId || o.cityId || 'rome';
            const buildTicks = o.buildTicks || LAND_CLASSES[o.landClass]?.buildTicks || 30;
            return {
              id: o.id,
              queueKey: `b-${o.id}`,
              isShipyard: false,
              isBarracks: true,
              isActive: activeBarracksByCity.get(cid) === o.id,
              allegiance: o.allegiance || 'senate',
              label: o.label || LAND_CLASSES[o.landClass]?.label || o.landClass,
              locationName: o.cityName || o.cityId || 'Rom',
              costGold: o.buildCost,
              buildTicks,
              startedAtBaseTick: o.readyAtBaseTick - buildTicks,
              readyAtBaseTick: o.readyAtBaseTick,
            };
          }),
          ...queue
            .filter((o) => o.kind === 'legion')
            .map((o) => ({
              id: o.id,
              queueKey: `q-${o.id}`,
              isShipyard: false,
              isBarracks: false,
              isActive: true,
              allegiance: 'senate',
              label: o.label,
              locationName: o.locationName,
              costGold: o.costGold,
              buildTicks: Math.max(1, o.readyAtBaseTick - o.startedAtBaseTick),
              startedAtBaseTick: o.startedAtBaseTick,
              readyAtBaseTick: o.readyAtBaseTick,
            })),
        ].sort((a, b) => a.readyAtBaseTick - b.readyAtBaseTick);

    const { cities: rawCities, ports } = this._recruitmentModule
      ? this._recruitmentModule.getAvailableLocations('rome')
      : { cities: [], ports: [] };
    const cities = rawCities.filter((c) => !c.razed);
    if (!this._selectedCityId || !cities.some((c) => c.id === this._selectedCityId)) {
      const romeCity = cities.find((c) => c.id === 'rome');
      this._selectedCityId = romeCity ? romeCity.id : cities[0]?.id || 'rome';
    }

    const selectedCityObj =
      this._selectedCityId && this._gameState?.map?.cities
        ? this._gameState.map.cities[this._selectedCityId] || null
        : null;
    const selectedCityCastraLevel = selectedCityObj?.buildings?.castra || 0;
    const needsLegionMandate =
      politics?.senateMode === 'republic' && curia.loyalSeats < 16;
    const armyUnlocked = isArmyUnlocked(this._gameState, 'rome');
    const dilectusEval = computeDilectusChance(this._gameState, 'rome');
    const dilectusHasBacking =
      politics?.senateMode !== 'republic' || curia.loyalSeats >= CURIA_CONFIG.MAJORITY_SEATS;
    const canProclaimDilectus = !armyUnlocked && dilectusEval.eligible && dilectusHasBacking;
    const researchBonuses = getResearchBonuses(this._gameState, 'rome');

    // 1) Kompakter Struktur-Schlüssel: innerHTML wird AUSSCHLIESSLICH bei echter Strukturänderung ersetzt!
    let structureKey = `army-v7:${subTab}|armyU:${armyUnlocked ? 1 : 0}|dilectus:${dilectusEval.eligible ? 1 : 0}:${dilectusEval.chance}:${dilectusEval.worldTension}:${dilectusHasBacking ? 1 : 0}:${curia.loyalSeats}|res:${researchBonuses.armyLevel}:${researchBonuses.navyLevel}|cities:${cities.map((c) => c.id).join(',')}|ports:${ports.map((p) => p.id).join(',')}|loc:${this._selectedCityId}:c${selectedCityCastraLevel}:${this._selectedPortId}|mandate:${needsLegionMandate ? 1 : 0}|disband:${this._pendingDisbandUnitId ?? ''}|u:${tabUnits.length}:`;
    for (let i = 0; i < tabUnits.length; i++) {
      const u = tabUnits[i];
      structureKey += `${u.id}:${u.name}:${u.shipClass || ''}:${u.landClass || ''}:${u.shipCount || 0}:${u.allegiance}:${u.heroId || ''},`;
    }
    structureKey += `|q:${tabQueue.length}:`;
    for (let i = 0; i < tabQueue.length; i++) {
      const o = tabQueue[i];
      structureKey += `${o.queueKey}:${o.isActive ? 1 : 0},`;
    }

    if (force || structureKey !== this._lastRenderKey) {
      this._lastRenderKey = structureKey;
      const prevScrollTop = this._bodyEl.scrollTop;

      const emptyUnitsText = isSeaTab
        ? 'Keine aktiven Flotten im Dienst.'
        : 'Keine aktiven Landeinheiten im Dienst.';

      const unitCardsHtml =
        tabUnits.length === 0
          ? `<div class="drawer-empty-inline">${emptyUnitsText}</div>`
          : tabUnits
              .map((u) => {
                const isSelected = selectedIds.includes(u.id);
                const isSea = u.domain === 'sea';
                const shipSpec = isSea ? SHIP_CLASSES[u.shipClass || 'trireme'] : null;
                const landSpec = !isSea ? LAND_CLASSES[u.landClass || 'legio'] : null;
                const typeBadge = isSea
                  ? `${shipSpec?.label || 'Flotte'}${u.shipCount > 1 ? ` ×${u.shipCount}` : ''}`
                  : u.isEmbarked
                    ? `${landSpec?.label || 'Legion'} · Fähre`
                    : landSpec?.label || 'Legion';
                const isPersonal = u.allegiance === 'personal';
                const upkeepGold = u.upkeepPerDay || (isSea ? shipSpec?.upkeepPerDay : landSpec?.upkeepPerDay) || 0;
                const mandateLabel = isPersonal
                  ? `Klientel · ${upkeepGold} Gold/Tag`
                  : blockaded
                    ? 'Senat blockiert'
                    : 'Senat';
                const canBind = !isPersonal && treasury >= CURIA_CONFIG.BIND_UNIT_COST;
                const inCombat = Boolean(u.combatState && u.combatState !== 'none');
                const isConfirmDisband = !inCombat && this._pendingDisbandUnitId === u.id;
                const disbandTitle = inCombat
                  ? 'Im Gefecht nicht auflösbar'
                  : isConfirmDisband
                    ? `Erneut klicken, um ${u.name} endgültig aufzulösen`
                    : `${u.name} auflösen (spart laufenden Unterhalt)`;
                const heroTagHtml =
                  !isSea && u.heroId
                    ? `<span class="drawer-hero-tag" title="Unterstellt: Scipio Africanus (+20 % Angr., −15 % Schad., +10 % Tempo)"><svg class="hero-laurel-svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 20c-4-3-5-9-2-14"/><path d="M16 20c4-3 5-9 2-14"/><path d="M6 15l-3-1M5 10l-3-1M18 15l3-1M19 10l3-1"/><circle cx="12" cy="11" r="2.2"/></svg><span>Scipio</span></span>`
                    : '';

                return `
                  <article class="drawer-unit-card ${isSelected ? 'is-selected' : ''} ${!isSea && u.heroId ? 'has-hero' : ''}" data-drawer-unit="${u.id}">
                    <button
                      type="button"
                      class="drawer-unit-select"
                      data-focus-unit="${u.id}"
                      title="${esc(u.name)} auswählen und Kamera zentrieren"
                    >
                      <div class="drawer-unit-top">
                        <strong>${esc(u.name)}</strong>
                        <span class="drawer-unit-badges">
                          ${heroTagHtml}
                          <span class="drawer-domain-pill ${isSea || u.isEmbarked ? 'is-sea' : 'is-land'}" data-unit-type-badge>${esc(typeBadge)}</span>
                        </span>
                      </div>
                      <div class="drawer-unit-meta">
                        <span data-unit-state>${esc(formatUnitState(u))}</span>
                        <span class="mono" data-unit-hp>${u.hp}/${u.maxHp} HP</span>
                        <span class="drawer-mandate ${isPersonal ? 'is-personal' : blockaded ? 'is-danger' : ''}" data-unit-mandate title="Blockiert der Senat, heilt die Einheit nicht und kämpft schwächer. Persönlich gebundene Einheiten sind davon nicht betroffen.">${mandateLabel}</span>
                      </div>
                    </button>
                    <div class="drawer-unit-actions">
                      ${
                        !isPersonal
                          ? `<button
                              type="button"
                              class="btn btn-secondary btn-xs"
                              data-bind-unit="${u.id}"
                              ${canBind ? '' : 'disabled'}
                              title="Einheit für ${CURIA_CONFIG.BIND_UNIT_COST} Gold persönlich an dich binden"
                            >
                              Binden · ${CURIA_CONFIG.BIND_UNIT_COST} Gold
                            </button>`
                          : ''
                      }
                      <button
                        type="button"
                        class="btn btn-disband btn-xs ${isConfirmDisband ? 'is-confirm' : ''}"
                        data-disband-unit="${u.id}"
                        ${inCombat ? 'disabled' : ''}
                        title="${esc(disbandTitle)}"
                      >
                        ${isConfirmDisband ? 'Bestätigen?' : 'Auflösen'}
                      </button>
                    </div>
                  </article>
                `;
              })
              .join('');

      const portOptions = ports
        .map(
          (p) =>
            `<option value="${esc(p.id)}" ${p.id === this._selectedPortId ? 'selected' : ''}>${esc(p.name)}</option>`
        )
        .join('');
      const cityOptions = cities
        .map(
          (c) =>
            `<option value="${esc(c.id)}" ${c.id === this._selectedCityId ? 'selected' : ''}>${esc(c.name)}</option>`
        )
        .join('');

      // Ort steht im Abschnittskopf; eine Auswahl gibt es erst ab zwei Orten
      const portSelectorHtml =
        ports.length > 1
          ? `<select id="drawer-port-select" class="drawer-select" aria-label="Werft-Hafen">${portOptions}</select>`
          : `<span class="drawer-loc-single">${esc(ports[0]?.name || 'Kein Hafen')}</span>`;
      const citySelectorHtml =
        cities.length > 1
          ? `<select id="drawer-city-select" class="drawer-select" aria-label="Aushebungs-Stadt">${cityOptions}</select>`
          : `<span class="drawer-loc-single">${esc(cities[0]?.name || '')}</span>`;

      const recruitCardsHtml = isSeaTab
        ? SHIP_RECRUIT_ORDER.map((id) => RECRUITMENT_CATALOG[id])
            .map((item) => {
              const isWarship = item.kind === 'fleet' && item.shipClass && SHIP_CLASSES[item.shipClass];
              const shipSpec = isWarship ? SHIP_CLASSES[item.shipClass] : null;
              const rawCost = shipSpec ? shipSpec.buildCost : item.costGold;
              const rawTicks = shipSpec ? shipSpec.buildTicks : item.buildDays * TIME_CONFIG.BASE_TICKS_PER_DAY;
              const costGold = Math.max(1, Math.round(rawCost * researchBonuses.shipCostMult));
              const buildTicks = Math.max(10, Math.round(rawTicks * researchBonuses.shipBuildTimeMult));
              const buildDaysRaw = buildTicks / TIME_CONFIG.BASE_TICKS_PER_DAY;
              const buildDays = Number.isInteger(buildDaysRaw)
                ? String(buildDaysRaw)
                : buildDaysRaw.toFixed(1).replace('.', ',');
              const unlock = checkShipResearchUnlock(this._gameState, item.shipClass || item.id, 'rome');
              const isLocked = !unlock.ok;
              const lockHint = isLocked ? formatResearchReq(unlock.requiredBranch, unlock.requiredLevel) : '';
              const canAfford = !isLocked && treasury >= costGold;
              const isTransport = item.kind === 'transport';
              const tag = isTransport ? formatFerryPool(pool) : shipSpec?.role || '';
              const roleLine = shipSpec
                ? `Tempo ${formatStat(shipSpec.speedTilesPerDay)} · Sicht ${shipSpec.visionRadius} · Angriff ${shipSpec.attack}`
                : '';
              const tooltipText = isLocked
                ? `${item.label} gesperrt — ${lockHint}`
                : shipSpec
                  ? `${shipSpec.label} (${shipSpec.role}): ${shipSpec.maxHp} HP, ${shipSpec.attack} Angr., Tempo ${shipSpec.speedTilesPerDay.toFixed(1)}, Sicht ${shipSpec.visionRadius}, Unterhalt ${shipSpec.upkeepPerDay} Gold/T`
                  : item.description;

              return `
                <div class="drawer-recruit-row ${isLocked ? 'is-research-locked' : ''}" title="${esc(tooltipText)}">
                  <div class="drawer-recruit-info">
                    <div class="drawer-recruit-head">
                      <strong>${esc(isTransport ? 'Fähre' : item.label)}</strong>
                      <span class="drawer-recruit-tag" ${isTransport ? 'data-ferry-summary' : ''}>${esc(tag)}</span>
                    </div>
                    <div class="drawer-recruit-sub">${costGold} Gold · ${buildDays} Tage</div>
                    ${roleLine ? `<div class="drawer-recruit-sub">${esc(roleLine)}</div>` : ''}
                  </div>
                  ${
                    isLocked
                      ? `<button
                          type="button"
                          class="btn btn-secondary btn-xs research-lock-hint"
                          data-drawer-recruit="${esc(item.id)}"
                          data-cost-gold="${costGold}"
                          data-research-locked="1"
                          disabled
                          title="${esc(lockHint)}"
                        >
                          ${LOCK_ICON_SVG}<span>${esc(lockHint)}</span>
                        </button>`
                      : `<button
                          type="button"
                          class="btn btn-secondary btn-xs"
                          data-drawer-recruit="${esc(item.id)}"
                          data-cost-gold="${costGold}"
                          data-research-locked="0"
                          ${canAfford ? '' : 'disabled'}
                        >
                          Bauen
                        </button>`
                  }
                </div>
              `;
            })
            .join('')
        : !armyUnlocked
          ? `
            <div class="dilectus-lock-card" data-dilectus-lock-card>
              <div class="dilectus-seal-row" data-tip="Kein stehendes Heer (500 v. Chr.): Der Senat muss erst das Bürgeraufgebot (Dilectus) beschließen.&#10;Voraussetzung: aktiver Krieg oder Spannung ≥ ${dilectusEval.requiredTension} % und ${CURIA_CONFIG.MAJORITY_SEATS} loyale Senatoren.">
                <span class="dilectus-seal">${DILECTUS_SEAL_SVG}</span>
                <div class="dilectus-seal-body">
                  <div class="dilectus-chance-head">
                    <strong>Dilectus</strong>
                    <span class="mono" data-dilectus-chance>${dilectusEval.chance} %</span>
                  </div>
                  <div class="dilectus-chance-track">
                    <div class="dilectus-chance-fill" style="width:${dilectusEval.chance}%"></div>
                  </div>
                  <div class="dilectus-lock-meta mono ${canProclaimDilectus ? '' : 'is-warning'}">${
                    !dilectusEval.eligible
                      ? `${LOCK_ICON_SVG} Krieg oder Spannung ≥ ${dilectusEval.requiredTension} % (jetzt ${dilectusEval.worldTension} %)`
                      : `Senat: ${curia.loyalSeats}/${CURIA_CONFIG.MAJORITY_SEATS} loyale Sitze`
                  }</div>
                </div>
              </div>
              <div class="dilectus-lock-actions">
                <button
                  type="button"
                  class="btn btn-primary btn-xs dilectus-proclaim-btn"
                  data-drawer-proclaim-dilectus
                  ${canProclaimDilectus ? '' : 'disabled'}
                  title="${
                    !dilectusEval.eligible
                      ? `Gesperrt: Benötigt aktiven Krieg oder Spannung ≥ ${dilectusEval.requiredTension} %`
                      : !dilectusHasBacking
                        ? `Benötigt mindestens ${CURIA_CONFIG.MAJORITY_SEATS} loyale Senatoren (aktuell ${curia.loyalSeats})`
                        : `Bürgeraufgebot (Dilectus) im Senat ausrufen (Chance ${dilectusEval.chance} %)`
                  }"
                >
                  Dilectus ausrufen
                </button>
                ${
                  !dilectusHasBacking && dilectusEval.eligible
                    ? `<button type="button" class="btn btn-secondary btn-xs" data-drawer-open-senate>Curia Iulia öffnen</button>`
                    : ''
                }
              </div>
            </div>
          `
          : LAND_RECRUIT_ORDER.map((classKey) => {
            const spec = LAND_CLASSES[classKey];
            const unlock = checkLandUnitResearchUnlock(this._gameState, spec.key, 'rome');
            const isLocked = !unlock.ok;
            const lockHint = isLocked ? formatResearchReq(unlock.requiredBranch, unlock.requiredLevel) : '';
            const effectiveTicks = getCityRecruitTicks(
              this._gameState,
              this._selectedCityId || 'rome',
              spec.buildTicks
            );
            const effectiveDaysRaw = effectiveTicks / TIME_CONFIG.BASE_TICKS_PER_DAY;
            const buildDaysText = Number.isInteger(effectiveDaysRaw)
              ? String(effectiveDaysRaw)
              : effectiveDaysRaw.toFixed(1).replace('.', ',');
            const castraPct = Math.round(getBuildingLevelTotal('castra', selectedCityCastraLevel) * 100);
            const hasCastraBonus = selectedCityCastraLevel > 0 && effectiveTicks < spec.buildTicks;
            const buildDaysHtml = hasCastraBonus
              ? `<span class="drawer-castra-bonus" title="Kaserne Stufe ${selectedCityCastraLevel}: −${castraPct} % Aushebungszeit">${buildDaysText} Tage</span>`
              : `${buildDaysText} Tage`;
            const needsMandate = !isLocked && Boolean(spec.requiresMandate && needsLegionMandate);
            const recruitCityId = this._selectedCityId || 'rome';
            const landGrid = this._unitsModule?._mapGrid || null;
            const cost = getLandRecruitCost(landGrid, landGrid?.getCity(recruitCityId), 'rome', spec.buildCost);
            const sociiNote = cost < spec.buildCost ? ' (Bundesgenossen)' : '';
            const canAffordSenate = !isLocked && !needsMandate && treasury >= cost;
            const personalCost = cost + 40;
            const canAffordPersonal = !isLocked && treasury >= personalCost;
            const statsLine = `Tempo ${formatStat(spec.speedTilesPerDay)} · Sicht ${spec.visionRadius} · Angriff ${spec.attack} · ${spec.maxHp} HP`;
            const econLine = `${cost} Gold${sociiNote} · ${buildDaysHtml} · Unterhalt ${spec.upkeepPerDay} Gold, ${spec.upkeepGrainPerDay} Getreide`;
            const tooltipText = isLocked
              ? `${spec.label} gesperrt — ${lockHint}`
              : `${spec.label} (${spec.role}): ${spec.maxHp} HP, ${spec.attack} Angr., Tempo ${spec.speedTilesPerDay.toFixed(1)}, Sicht ${spec.visionRadius}, Bauzeit ${buildDaysText} Tage, Unterhalt ${spec.upkeepPerDay} Gold & ${spec.upkeepGrainPerDay} Getreide/Tag`;

            return `
              <div class="drawer-recruit-row drawer-recruit-land ${needsMandate ? 'is-mandate-blocked' : ''} ${isLocked ? 'is-research-locked' : ''}" title="${esc(tooltipText)}">
                <div class="drawer-recruit-main">
                  <div class="drawer-recruit-info">
                    <div class="drawer-recruit-head">
                      <strong>${esc(spec.label)}</strong>
                      <span class="drawer-recruit-tag">${esc(spec.role)}</span>
                    </div>
                    <div class="drawer-recruit-sub">${econLine}</div>
                    <div class="drawer-recruit-sub drawer-recruit-stats">${statsLine}</div>
                  </div>
                  ${
                    isLocked
                      ? `<button
                          type="button"
                          class="btn btn-secondary btn-xs research-lock-hint"
                          data-drawer-recruit-land="${esc(spec.key)}"
                          data-allegiance="senate"
                          data-cost-gold="${cost}"
                          data-needs-mandate="0"
                          data-research-locked="1"
                          disabled
                          title="${esc(lockHint)}"
                        >
                          ${LOCK_ICON_SVG}<span>${esc(lockHint)}</span>
                        </button>`
                      : `<button
                          type="button"
                          class="btn btn-secondary btn-xs"
                          data-drawer-recruit-land="${esc(spec.key)}"
                          data-allegiance="senate"
                          data-cost-gold="${cost}"
                          data-needs-mandate="${needsMandate ? '1' : '0'}"
                          data-research-locked="0"
                          ${canAffordSenate ? '' : 'disabled'}
                          title="${
                            needsMandate
                              ? `Senatsmehrheit erforderlich (aktuell ${curia.loyalSeats}/16 loyale Sitze)`
                              : `${spec.label} im Senatsmandat ausheben (${cost} Gold)`
                          }"
                        >
                          ${needsMandate ? 'Senatsmehrheit nötig' : 'Ausheben'}
                        </button>`
                  }
                </div>
                ${
                  needsMandate
                    ? `<div class="drawer-recruit-clientele">
                        <button
                          type="button"
                          class="btn btn-imperial btn-xs drawer-clientele-btn"
                          data-drawer-recruit-land="${esc(spec.key)}"
                          data-allegiance="personal"
                          data-cost-gold="${personalCost}"
                          data-research-locked="0"
                          ${canAffordPersonal ? '' : 'disabled'}
                          title="Ohne Senatsmehrheit als persönliche Klientel-Legion ausheben (${personalCost} Gold, −6 Optimaten)"
                        >
                          Als Klientel ausheben (+40 Gold · −6 Optimaten)
                        </button>
                      </div>`
                    : ''
                }
              </div>
            `;
          }).join('');

      const queueHtml = tabQueue
        .map((order) => {
          const totalTicks = Math.max(1, order.buildTicks || order.readyAtBaseTick - order.startedAtBaseTick);
          const elapsedTicks = order.isActive ? Math.max(0, currentTick - order.startedAtBaseTick) : 0;
          const pct = order.isActive
            ? Math.min(100, Math.max(0, Math.round((elapsedTicks / totalTicks) * 100)))
            : 0;
          const remTicks = Math.max(0, order.readyAtBaseTick - currentTick);
          const remDaysLabel = order.isBarracks
            ? `${Math.max(0, Math.ceil(remTicks / TIME_CONFIG.BASE_TICKS_PER_DAY))} Tage`
            : `${(remTicks / TIME_CONFIG.BASE_TICKS_PER_DAY).toFixed(1).replace('.', ',')} Tage`;
          const allegianceBadge =
            order.allegiance === 'personal'
              ? ' <span class="drawer-queue-personal">Klientel</span>'
              : '';

          return `
            <div class="drawer-queue-item ${order.isActive ? 'is-active' : 'is-queued'}" data-queue-id="${esc(order.queueKey)}">
              <div class="drawer-queue-main">
                <div class="drawer-queue-top">
                  <strong>${esc(order.label)}${allegianceBadge}</strong>
                  <span data-queue-rem>${esc(formatQueueStatus(order, remDaysLabel))}</span>
                </div>
                <div class="drawer-progress-track">
                  <div class="drawer-progress-fill" data-queue-progress style="width:${pct}%"></div>
                </div>
              </div>
              ${
                order.isShipyard || order.isBarracks
                  ? ''
                  : `<button
                      type="button"
                      class="btn btn-danger-soft btn-xs"
                      data-drawer-cancel="${order.id}"
                      title="Auftrag abbrechen (+${order.costGold} Gold)"
                    >✕</button>`
              }
            </div>
          `;
        })
        .join('');

      // Leere Warteschlange braucht keinen eigenen Abschnitt
      const queueSectionHtml = tabQueue.length
        ? `<section class="drawer-section">
            <div class="drawer-section-head">
              <h3>${isSeaTab ? 'Im Bau' : 'In Aushebung'} (${tabQueue.length})</h3>
            </div>
            <div class="drawer-queue-list">${queueHtml}</div>
          </section>`
        : '';

      if (isSeaTab) {
        this._bodyEl.innerHTML = `
          <section class="drawer-section">
            <div class="drawer-section-head">
              <h3>Werft</h3>
              ${portSelectorHtml}
            </div>
            <div class="drawer-recruit-list">${recruitCardsHtml}</div>
          </section>

          ${queueSectionHtml}
          <section class="drawer-section">
            <div class="drawer-section-head">
              <h3>Flotten${tabUnits.length ? ` (${tabUnits.length})` : ''}</h3>
              ${(() => {
                const cnt = tabUnits.filter((u) => u.allegiance !== 'personal').length;
                if (cnt < 2) return '';
                const cost = cnt * CURIA_CONFIG.BIND_UNIT_COST;
                return `<button type="button" class="btn btn-secondary btn-xs" data-bind-all-units="sea" ${treasury >= cost ? '' : 'disabled'} title="Alle ${cnt} ungebundenen Flotten für ${cost} Gold persönlich an dich binden">Alle binden · ${cost} Gold</button>`;
              })()}
            </div>
            <div class="drawer-units-list">${unitCardsHtml}</div>
          </section>
        `;
      } else {
        this._bodyEl.innerHTML = `
          <section class="drawer-section">
            <div class="drawer-section-head">
              <h3>Aushebung</h3>
              ${citySelectorHtml}
            </div>
            <div class="drawer-recruit-list">${recruitCardsHtml}</div>
          </section>

          ${queueSectionHtml}
          <section class="drawer-section">
            <div class="drawer-section-head">
              <h3>Einheiten${tabUnits.length ? ` (${tabUnits.length})` : ''}</h3>
              ${(() => {
                const cnt = tabUnits.filter((u) => u.allegiance !== 'personal').length;
                if (cnt < 2) return '';
                const cost = cnt * CURIA_CONFIG.BIND_UNIT_COST;
                return `<button type="button" class="btn btn-secondary btn-xs" data-bind-all-units="land" ${treasury >= cost ? '' : 'disabled'} title="Alle ${cnt} ungebundenen Landeinheiten für ${cost} Gold persönlich an dich binden">Alle binden · ${cost} Gold</button>`;
              })()}
            </div>
            <div class="drawer-units-list">${unitCardsHtml}</div>
          </section>
        `;
      }

      if (prevScrollTop > 0) {
        this._bodyEl.scrollTop = prevScrollTop;
      }
    }

    // 2) In-Place-Live-Updates direkt am bestehenden DOM (kein innerHTML-Neuaufbau, kein Flackern!)
    this._updateArmyLiveValues({
      isSeaTab,
      treasury,
      blockaded,
      pool,
      tabUnits,
      selectedIds,
      tabQueue,
      currentTick,
    });
  }

  /**
   * Aktualisiert sich ändernde Live-Werte im Armee-Tab direkt in-place auf den bestehenden DOM-Knoten.
   * @param {object} ctx
   */
  _updateArmyLiveValues({ isSeaTab, treasury, blockaded, pool, tabUnits, selectedIds, tabQueue, currentTick }) {
    if (isSeaTab) {
      const ferrySummary = this._bodyEl.querySelector('[data-ferry-summary]');
      const ferryText = formatFerryPool(pool);
      if (ferrySummary && ferrySummary.textContent !== ferryText) ferrySummary.textContent = ferryText;
    }

    // Aktive Einheiten in-place aktualisieren
    for (let i = 0; i < tabUnits.length; i++) {
      const u = tabUnits[i];
      const card = this._bodyEl.querySelector(`[data-drawer-unit="${u.id}"]`);
      if (!card) continue;

      const isSelected = selectedIds.includes(u.id);
      card.classList.toggle('is-selected', isSelected);

      const isSea = u.domain === 'sea';
      const shipSpec = isSea ? SHIP_CLASSES[u.shipClass || 'trireme'] : null;
      const landSpec = !isSea ? LAND_CLASSES[u.landClass || 'legio'] : null;

      const typeBadgeEl = card.querySelector('[data-unit-type-badge]');
      if (typeBadgeEl) {
        const typeBadge = isSea
          ? `${shipSpec?.label || 'Flotte'}${u.shipCount > 1 ? ` ×${u.shipCount}` : ''}`
          : u.isEmbarked
            ? `${landSpec?.label || 'Legion'} · Fähre`
            : landSpec?.label || 'Legion';
        if (typeBadgeEl.textContent !== typeBadge) typeBadgeEl.textContent = typeBadge;
        typeBadgeEl.classList.toggle('is-sea', isSea || Boolean(u.isEmbarked));
        typeBadgeEl.classList.toggle('is-land', !(isSea || Boolean(u.isEmbarked)));
      }

      const stateEl = card.querySelector('[data-unit-state]');
      if (stateEl) {
        const stateText = formatUnitState(u);
        if (stateEl.textContent !== stateText) stateEl.textContent = stateText;
      }

      const hpEl = card.querySelector('[data-unit-hp]');
      if (hpEl) {
        const hpText = `${u.hp}/${u.maxHp} HP`;
        if (hpEl.textContent !== hpText) hpEl.textContent = hpText;
      }

      const isPersonal = u.allegiance === 'personal';
      const mandateEl = card.querySelector('[data-unit-mandate]');
      if (mandateEl) {
        const upkeepGold = u.upkeepPerDay || (isSea ? shipSpec?.upkeepPerDay : landSpec?.upkeepPerDay) || 0;
        const mandateText = isPersonal
          ? `Klientel · ${upkeepGold} Gold/Tag`
          : blockaded
            ? 'Senat blockiert'
            : 'Senat';
        if (mandateEl.textContent !== mandateText) mandateEl.textContent = mandateText;
        mandateEl.classList.toggle('is-danger', !isPersonal && blockaded);
      }

      const bindBtn = /** @type {HTMLButtonElement | null} */ (card.querySelector('[data-bind-unit]'));
      if (bindBtn) {
        bindBtn.disabled = isPersonal || treasury < CURIA_CONFIG.BIND_UNIT_COST;
      }

      const disbandBtn = /** @type {HTMLButtonElement | null} */ (card.querySelector('[data-disband-unit]'));
      if (disbandBtn) {
        const inCombat = Boolean(u.combatState && u.combatState !== 'none');
        if (inCombat && this._pendingDisbandUnitId === u.id) {
          this._pendingDisbandUnitId = null;
          this._pendingDisbandTimer = 0;
        }
        const isConfirm = !inCombat && this._pendingDisbandUnitId === u.id;
        disbandBtn.disabled = inCombat;
        disbandBtn.classList.toggle('is-confirm', isConfirm);
        const btnText = isConfirm ? 'Bestätigen?' : 'Auflösen';
        if (disbandBtn.textContent !== btnText) disbandBtn.textContent = btnText;
        const btnTitle = inCombat
          ? 'Im Gefecht nicht auflösbar'
          : isConfirm
            ? `Erneut klicken, um ${u.name} endgültig aufzulösen`
            : `${u.name} auflösen (spart laufenden Unterhalt)`;
        if (disbandBtn.title !== btnTitle) disbandBtn.title = btnTitle;
      }
    }

    const bindAllBtn = /** @type {HTMLButtonElement | null} */ (
      this._bodyEl.querySelector('[data-bind-all-units]')
    );
    if (bindAllBtn) {
      let bindableCount = 0;
      for (let i = 0; i < tabUnits.length; i++) {
        if (tabUnits[i].allegiance !== 'personal') bindableCount += 1;
      }
      const totalCost = bindableCount * CURIA_CONFIG.BIND_UNIT_COST;
      bindAllBtn.hidden = bindableCount < 2;
      bindAllBtn.disabled = bindableCount < 2 || treasury < totalCost;
      const text = `Alle binden · ${totalCost} Gold`;
      if (bindAllBtn.textContent !== text) bindAllBtn.textContent = text;
    }

    // Rekrutierungs-Buttons disabled-Zustand in-place aktualisieren
    const costButtons = this._bodyEl.querySelectorAll('[data-cost-gold]');
    for (let i = 0; i < costButtons.length; i++) {
      const btn = /** @type {HTMLButtonElement} */ (costButtons[i]);
      const cost = Number(btn.getAttribute('data-cost-gold'));
      const needsMandate = btn.getAttribute('data-needs-mandate') === '1';
      const isResearchLocked = btn.getAttribute('data-research-locked') === '1';
      btn.disabled = isResearchLocked || needsMandate || (Number.isFinite(cost) && treasury < cost);
    }

    // Warteschlange: Fortschrittsbalken & Resttage in-place aktualisieren
    for (let i = 0; i < tabQueue.length; i++) {
      const order = tabQueue[i];
      const itemEl = this._bodyEl.querySelector(`[data-queue-id="${order.queueKey}"]`);
      if (!itemEl) continue;

      const totalTicks = Math.max(1, order.buildTicks || order.readyAtBaseTick - order.startedAtBaseTick);
      const elapsedTicks = order.isActive ? Math.max(0, currentTick - order.startedAtBaseTick) : 0;
      const pct = order.isActive
        ? Math.min(100, Math.max(0, Math.round((elapsedTicks / totalTicks) * 100)))
        : 0;
      const remTicks = Math.max(0, order.readyAtBaseTick - currentTick);
      const remDaysLabel = order.isBarracks
        ? `${Math.max(0, Math.ceil(remTicks / TIME_CONFIG.BASE_TICKS_PER_DAY))} Tage`
        : `${(remTicks / TIME_CONFIG.BASE_TICKS_PER_DAY).toFixed(1).replace('.', ',')} Tage`;

      const remEl = itemEl.querySelector('[data-queue-rem]');
      const remText = formatQueueStatus(order, remDaysLabel);
      if (remEl && remEl.textContent !== remText) {
        remEl.textContent = remText;
      }

      const barEl = /** @type {HTMLElement | null} */ (itemEl.querySelector('[data-queue-progress]'));
      if (barEl) {
        const widthStr = `${pct}%`;
        if (barEl.style.width !== widthStr) {
          barEl.style.width = widthStr;
        }
      }
    }
  }

  /**
   * Senat — Curia Iulia: Halbkreis-Bühne oben, darunter drei Register
   * (Mandate & Etat · Fraktionen & Stimmung · Machtausbau & Staatsstreich).
   * @param {boolean} force
   */
  _renderSenateTab(force) {
    const rome = this._gameState.factions.rome;
    const politics = ensureCuriaPolitics(rome);
    if (!politics) return;

    let senateUnits = 0;
    let personalUnits = 0;
    if (this._unitsModule) {
      const units = this._unitsModule.getAllUnits();
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (!u.alive || u.faction !== 'rome') continue;
        if (u.type !== 'legion' && u.type !== 'fleet') continue;
        if (u.allegiance === 'personal') personalUnits += 1;
        else senateUnits += 1;
      }
    }

    const currentTick = this._gameState.getTimeSnapshot().ticks.base;
    const ticksPerDay = TIME_CONFIG.BASE_TICKS_PER_DAY;
    const stanceCdDays = Math.max(0, Math.ceil((politics.stanceCooldownUntilTick - currentTick) / ticksPerDay));
    const speechCdDays = Math.max(0, Math.ceil((politics.speechCooldownUntilTick - currentTick) / ticksPerDay));
    const voteCdDays = Math.max(0, Math.ceil((politics.voteCooldownUntilTick - currentTick) / ticksPerDay));
    const adlectioCdDays = Math.max(0, Math.ceil((politics.adlectioCooldownUntilTick - currentTick) / ticksPerDay));

    if (!this._selectedSpeechTone) {
      this._selectedSpeechTone = politics.stance || 'optimates';
    }

    const armyUnlocked = isArmyUnlocked(this._gameState, 'rome');
    const dilectusEval = computeDilectusChance(this._gameState, 'rome');
    const militaryUpkeep = computeMilitaryUpkeep(this._gameState, 'rome');
    const voteEval = computeBudgetVoteChance(this._gameState, 'rome');

    const mandate = politics.activeMandate;
    const mandateProgress = getMandateProgress(this._gameState, currentTick, 'rome');
    const mandateDays = mandate
      ? Math.max(0, Math.ceil((mandate.expiresAtBaseTick - currentTick) / ticksPerDay))
      : 0;
    const corruption = Math.round(politics.corruption || 0);
    const veteranDemand = politics.veteranDemand;
    const hasScipio = Boolean(rome.heroes?.scipio_africanus);
    const scipioInfluence = Math.round(getHeroPoliticalInfluence(this._gameState, 'scipio_africanus', 'rome'));

    const key = [
      'senate-v8',
      this._senateTab,
      mandate ? `${mandate.id}:${mandate.issuedAtBaseTick}:${mandateDays}:${mandateProgress?.pct}:${mandate.violations || 0}` : '-',
      corruption,
      veteranDemand ? veteranDemand.issuedAtBaseTick : '-',
      hasScipio ? scipioInfluence : '-',
      armyUnlocked ? 1 : 0,
      dilectusEval.eligible ? 1 : 0,
      dilectusEval.chance,
      dilectusEval.worldTension,
      politics.factions.optimates,
      politics.factions.populares,
      politics.factions.militarists,
      politics.treasury,
      rome.grain,
      politics.senateMode,
      politics.seatBonus,
      politics.adlectioSeats,
      politics.adlectioCount,
      politics.militaryBudgetCap,
      militaryUpkeep,
      politics.stance,
      politics.speechBonus,
      politics.speechTone,
      this._selectedSpeechTone,
      stanceCdDays,
      speechCdDays,
      voteCdDays,
      adlectioCdDays,
      voteEval.chance,
      voteEval.breakdown.worldTension,
      voteEval.breakdown.domesticPenalty,
      senateUnits,
      personalUnits,
    ].join('|');

    if (!force && key === this._lastRenderKey) return;
    this._lastRenderKey = key;

    const curia = computeCuriaSeats(politics);
    const isAutocracy = curia.senateMode === 'autocracy';
    const majorityReq = curia.majoritySeats || CURIA_CONFIG.MAJORITY_SEATS;
    const budgetCap = politics.militaryBudgetCap;
    const excessUpkeep = isAutocracy ? 0 : Math.max(0, militaryUpkeep - budgetCap);
    const effectiveDailyCost = isAutocracy ? militaryUpkeep : militaryUpkeep + excessUpkeep;

    let statusText = `Senatsmehrheit aktiv (≥ ${majorityReq} Sitze)`;
    let statusTone = 'ok';
    if (isAutocracy) {
      statusText = 'Prinzipat aktiv · Senat entmachtet';
      statusTone = 'imperial';
    } else if (!curia.hasMajority) {
      statusText = 'Senat blockiert Nachschub! (−25 % Angriff)';
      statusTone = 'danger';
    }

    // 1) Faktoren der Budget-Abstimmung (nur im Hover-Tooltip)
    const budgetPct = budgetCap > 0 ? Math.min(100, Math.round((militaryUpkeep / budgetCap) * 100)) : 100;
    const fmtDelta = (n) => (n > 0 ? `+${n}%` : `${n}%`);
    const bd = voteEval.breakdown;
    const voteChanceTone = voteEval.chance >= 65 ? 'is-good' : voteEval.chance >= 40 ? 'is-mid' : 'is-low';
    const voteTip = [
      `Senat-Basis ${fmtDelta(bd.senateBase)}`,
      `Weltspannung ${fmtDelta(bd.worldTension)}`,
      `Ausrichtung ${fmtDelta(bd.stanceBonus)}`,
      `Rede-Bonus ${fmtDelta(bd.speechBonus)}`,
      `Innenpolitik ${fmtDelta(bd.domesticPenalty)}`,
      `Erfolg erhöht den Unterhaltsrahmen; Ablehnung kostet −${CURIA_CONFIG.VOTE_FAIL_SENATE_PENALTY} Senatszustimmung.`,
    ].join('\n');

    // 1b) Militär-Etat & Abstimmung oder (Prinzipat) Freier Goldtopf
    const budgetBlockHtml = isAutocracy
      ? `
        <div class="senate-free-treasury-plaque">
          <div class="senate-plaque-head">
            <strong>Freier Goldtopf · Volle Autorität</strong>
          </div>
          <p class="senate-plaque-sub">
            Täglicher Truppen-Unterhalt: <strong class="mono">${militaryUpkeep} Gold/Tag</strong> (1:1 aus der Kasse, ohne Senatslimit${politics.stance === 'militarists' ? ' · −15 % Militaristen' : ''}).
          </p>
        </div>
      `
      : `
        <div class="senate-card ${excessUpkeep > 0 ? 'is-over-budget' : ''}">
          <div class="senate-card-head">
            <span class="senate-card-title">Militär-Unterhaltsrahmen${
              politics.stance === 'militarists' ? infoMark('Militaristen-Ausrichtung aktiv: −15 % Truppen-Unterhalt eingerechnet.') : ''
            }</span>
            <span class="mono senate-budget-val ${excessUpkeep > 0 ? 'is-warn' : ''}">${militaryUpkeep} / ${budgetCap} Gold/Tag</span>
          </div>
          <div class="senate-meter-track">
            <div class="senate-meter-fill ${excessUpkeep > 0 ? 'is-danger' : 'is-gold'}" style="width:${budgetPct}%"></div>
          </div>
          ${
            excessUpkeep > 0
              ? `<div class="senate-budget-alert" data-tip="Straf-Sold aktiv (${effectiveDailyCost} Gold/Tag). Der Senat ist unruhig, Loyalisten bleiben unbeeindruckt.">Budget überzogen (+${excessUpkeep}) ⓘ</div>`
              : ''
          }
          <div class="senate-card-head senate-vote-head">
            <span class="senate-card-title">Erfolgschance${infoMark(voteTip)}</span>
            <strong class="mono senate-chance-val ${voteChanceTone}">${voteEval.chance} %</strong>
          </div>
          <div class="senate-meter-track">
            <div class="senate-meter-fill ${voteChanceTone}" style="width:${voteEval.chance}%"></div>
          </div>
          <button type="button" class="senate-inline-cta" data-drawer-vote ${voteCdDays === 0 ? '' : 'disabled'}>
            ${voteCdDays > 0 ? `Cooldown ${voteCdDays}T` : `Etat erhöhen (+${CURIA_CONFIG.VOTE_DEFAULT_INCREMENT} Gold/Tag)`}
          </button>
        </div>
      `;

    // 2) Politische Ausrichtung (Stance — 3 Toggle-Karten)
    const stanceOptions = [
      { key: 'optimates', name: 'Optimaten', bonus: '+15 % Steuern' },
      { key: 'populares', name: 'Populares', bonus: '+Volk · −Unruhe' },
      { key: 'militarists', name: 'Militaristen', bonus: '−15 % Unterhalt' },
    ];
    const stanceCardsHtml = stanceOptions
      .map((opt) => {
        const active = politics.stance === opt.key;
        const disabled = active || stanceCdDays > 0;
        return `
          <button
            type="button"
            class="senate-stance-card ${active ? 'is-active' : ''}"
            data-stance-select="${opt.key}"
            ${disabled ? 'disabled' : ''}
          >
            <strong>${opt.name}</strong>
            <span>${opt.bonus}</span>
          </button>
        `;
      })
      .join('');

    // 3b) Lebendiger Senat: Mandat, Veteranen, Korruption & Scipios Einfluss
    const meter = (pct, tone) => `
      <div class="senate-meter-track">
        <div class="senate-meter-fill ${tone}" style="width:${pct}%"></div>
      </div>`;
    const rewardText = (r) =>
      r.kind === 'seats'
        ? `+${Math.round(r.amount / 10)} Senatssitz`
        : r.kind === 'people'
          ? `+${r.amount} Ruf beim Volk`
          : `+${r.amount} Gold`;
    const penaltyText = (p) =>
      p.kind === 'seats'
        ? `−${Math.round(p.amount / 10)} Sitze an die Optimaten`
        : p.kind === 'people'
          ? `−${p.amount} Ruf beim Volk`
          : `+${CURIA_CONFIG.MANDATE_SURCHARGE_PERCENT - 100} % Sold für ${Math.round(p.amount / ticksPerDay)} Tage`;

    const mandateHtml = isAutocracy
      ? ''
      : mandate && mandateProgress
        ? `
          <div class="senate-card senate-mandate-card" data-tip="${esc(
            `Belohnung bei Erfüllung: ${rewardText(mandate.reward)}\nStrafe bei Scheitern: ${penaltyText(mandate.penalty)}\nFrist: noch ${mandateDays} Tage`
          )}">
            <div class="senate-card-head">
              <span class="senate-card-title">Senats-Mandat</span>
              <span class="mono senate-cd-tag">noch ${mandateDays}T</span>
            </div>
            <strong class="senate-living-headline">${mandate.title}</strong>
            ${meter(mandateProgress.pct, mandate.violations ? 'is-danger' : 'is-gold')}
            <span class="senate-living-note">${
              mandate.type === 'keep_budget'
                ? mandate.violations
                  ? `Budget bereits überschritten (${mandate.violations}×): Mandat wird scheitern.`
                  : 'Bisher eingehalten · Abrechnung bei Fristablauf.'
                : `Stand: ${mandateProgress.current} / ${mandateProgress.target}`
            }</span>
            <div class="senate-living-row">
              <span class="is-reward">Belohnung: ${rewardText(mandate.reward)}</span>
              <span class="is-penalty">Strafe: ${penaltyText(mandate.penalty)}</span>
            </div>
          </div>
        `
        : `
          <div class="senate-card senate-mandate-card">
            <span class="senate-card-title">Senats-Mandat</span>
            <span class="senate-living-note">Derzeit kein offenes Senats-Mandat.</span>
          </div>
        `;

    const veteranHtml = veteranDemand
      ? `
        <div class="senate-card is-over-budget">
          <span class="senate-card-title">Veteranen-Forderung${infoMark('Die Veteranen fordern Land & Sold. Ohne Ausgleich leidet der Ruf beim Volk.')}</span>
          <div class="senate-living-actions">
            <button type="button" class="senate-inline-cta" data-drawer-veterans="gold" ${politics.treasury >= veteranDemand.goldCost ? '' : 'disabled'}>
              ${veteranDemand.goldCost} Gold zahlen
            </button>
            <button type="button" class="senate-inline-cta" data-drawer-veterans="grain" ${rome.grain >= veteranDemand.grainCost ? '' : 'disabled'}>
              ${veteranDemand.grainCost} Getreide geben
            </button>
          </div>
        </div>
      `
      : '';

    const corruptionHigh = corruption >= CURIA_CONFIG.CORRUPTION_THRESHOLD;
    const scipioHigh = scipioInfluence >= CURIA_CONFIG.HERO_JEALOUSY_THRESHOLD;
    const corruptionTip = [
      `Quellen: Adlectio +${CURIA_CONFIG.CORRUPTION_ADLECTIO}, Sitz unterwandern +${CURIA_CONFIG.CORRUPTION_SUBVERT}, Klientel-Bindung +${CURIA_CONFIG.CORRUPTION_BIND_UNIT}`,
      `Abbau: −${String(CURIA_CONFIG.CORRUPTION_DAILY_DECAY).replace('.', ',')} pro Tag`,
      `Ab ${CURIA_CONFIG.CORRUPTION_THRESHOLD}: Volksgunst sinkt, Abstimmungen ${CURIA_CONFIG.CORRUPTION_VOTE_PENALTY} %${corruptionHigh ? ' (aktiv)' : ''}`,
    ].join('\n');
    const corruptionHtml = `
      <div class="senate-card ${corruptionHigh ? 'is-over-budget' : ''}">
        <div class="senate-card-head">
          <span class="senate-card-title">Korruption &amp; Unmut${infoMark(corruptionTip)}</span>
          <span class="mono senate-budget-val ${corruptionHigh ? 'is-warn' : ''}">${corruption} / 100</span>
        </div>
        ${meter(corruption, corruptionHigh ? 'is-danger' : 'is-gold')}
      </div>
    `;
    const scipioHtml = hasScipio
      ? `
        <div class="senate-card senate-hero-card ${scipioHigh ? 'is-over-budget' : ''}">
          <div class="senate-card-head">
            <span class="senate-card-title">Einfluss: Scipio Africanus${infoMark(
              scipioHigh
                ? `Die Optimaten sind eifersüchtig: weniger Rückhalt, Abstimmungen ${CURIA_CONFIG.HERO_JEALOUSY_VOTE_PENALTY} %.`
                : `Ab ${CURIA_CONFIG.HERO_JEALOUSY_THRESHOLD} regt sich die Eifersucht der Optimaten.`
            )}</span>
            <span class="mono senate-budget-val ${scipioHigh ? 'is-warn' : ''}">${scipioInfluence} / 100</span>
          </div>
          ${meter(scipioInfluence, 'is-hero')}
          ${scipioHigh ? '<span class="senate-warn-badge">Senats-Argwohn aktiv</span>' : ''}
        </div>
      `
      : '';

    // 4) Bestehende Fraktionsbalken
    const factionsHtml = FACTION_META.map((meta) => {
      const blk = curia.blocks[meta.key];
      return `
        <div class="drawer-faction-card" data-block="${meta.key}">
          <div class="drawer-faction-top">
            <strong>${meta.name}</strong>
            <span class="mono">${blk.pct}%</span>
          </div>
          <div class="drawer-progress-track">
            <div class="drawer-progress-fill fill-${meta.key}" style="width:${blk.pct}%"></div>
          </div>
          <div class="drawer-faction-meta">
            <span class="seat-loyal">${blk.loyal} Loyal</span>
            <span>·</span>
            <span class="seat-undec">${blk.undecided} Unent.</span>
            <span>·</span>
            <span class="seat-opp">${blk.opposition} Opp.</span>
          </div>
        </div>
      `;
    }).join('');

    // 5) Aktions-Zustände
    const canSpeech =
      !isAutocracy && speechCdDays === 0 && politics.treasury >= CURIA_CONFIG.SPEECH_COST;
    const speechMatchBonus =
      this._selectedSpeechTone === politics.stance
        ? CURIA_CONFIG.SPEECH_MATCHED_BONUS
        : CURIA_CONFIG.SPEECH_BASE_BONUS;

    const canSubvert =
      !isAutocracy &&
      politics.seatBonus < CURIA_CONFIG.MAX_SEAT_BONUS &&
      politics.treasury >= CURIA_CONFIG.SUBVERT_SENATE_COST;

    const adlectioCost =
      CURIA_CONFIG.ADLECTIO_BASE_COST + politics.adlectioCount * CURIA_CONFIG.ADLECTIO_COST_STEP;
    const adlectioAtCap = curia.totalSeats >= CURIA_CONFIG.ADLECTIO_MAX_TOTAL_SEATS;
    const canAdlectio =
      !isAutocracy && !adlectioAtCap && adlectioCdDays === 0 && politics.treasury >= adlectioCost;

    const hasPersonal = personalUnits >= 1;
    const meetsPower =
      politics.treasury >= CURIA_CONFIG.ABOLISH_MIN_TREASURY ||
      politics.factions.militarists >= CURIA_CONFIG.ABOLISH_MIN_MILITARISTS;
    const canAbolish = !isAutocracy && hasPersonal && meetsPower;
    const abolishReq = isAutocracy
      ? 'Bereits aktiv'
      : !hasPersonal
        ? '≥ 1 Klientel-Armee'
        : !meetsPower
          ? '120 Gold od. 80 % Milit.'
          : 'Bereit!';

    const speechToneButtonsHtml = FACTION_META.map((m) => {
      const selected = this._selectedSpeechTone === m.key;
      const matchesStance = politics.stance === m.key;
      return `
        <button
          type="button"
          class="senate-tone-btn ${selected ? 'is-selected' : ''} ${matchesStance ? 'is-matched' : ''}"
          data-speech-tone="${m.key}"
        >
          ${m.name}${matchesStance ? ' ★' : ''}
        </button>
      `;
    }).join('');

    const speechHtml = isAutocracy
      ? ''
      : `
        <div class="senate-card">
          <div class="senate-card-head">
            <span class="senate-card-title">Rede halten (<em>Oratio</em> · ${CURIA_CONFIG.SPEECH_COST} Gold)${infoMark('Gibt einen Bonus auf die nächste Abstimmung und +4 bei der gewählten Fraktion. ★ = passt zur Ausrichtung.')}</span>
            ${speechCdDays > 0 ? `<span class="mono senate-cd-tag">Cooldown ${speechCdDays}T</span>` : ''}
          </div>
          <div class="senate-tone-row" role="group" aria-label="Rede-Tonart">${speechToneButtonsHtml}</div>
          <button type="button" class="senate-inline-cta" data-drawer-speech ${canSpeech ? '' : 'disabled'}>
            Oratio halten (+${speechMatchBonus} %)
          </button>
        </div>
      `;

    // Effekt-Tags zeigen die echten Werte aus CURIA_CONFIG
    const signed = (n) => (n < 0 ? `−${Math.abs(n)}` : `+${n}`);
    const adlectioAdd = Math.max(
      0,
      Math.min(CURIA_CONFIG.ADLECTIO_SEATS_PER_ACTION, CURIA_CONFIG.ADLECTIO_MAX_TOTAL_SEATS - curia.totalSeats)
    );
    const powerRow = ({ attr, cls = '', disabled, tip, title, tag, badge, extra = '' }) => `
      <button type="button" class="drawer-action-card senate-power-row ${cls}" ${attr} ${disabled ? 'disabled' : ''} data-tip="${esc(tip)}">
        <span class="senate-power-text">
          <strong>${title}</strong>
          <span class="senate-power-tag">${tag}</span>
          ${extra}
        </span>
        <span class="drawer-cost-pill">${badge}</span>
      </button>
    `;

    const dilectusBacked =
      curia.loyalSeats >= CURIA_CONFIG.MAJORITY_SEATS || politics.senateMode !== 'republic';
    const dilectusHtml =
      isAutocracy || armyUnlocked
        ? ''
        : powerRow({
            attr: 'data-drawer-proclaim-dilectus',
            cls: 'is-dilectus',
            disabled: !(dilectusEval.eligible && dilectusBacked),
            tip: !dilectusEval.eligible
              ? `Gesperrt: Benötigt aktiven Krieg oder Spannung ≥ ${dilectusEval.requiredTension} % (aktuell ${dilectusEval.worldTension} %).`
              : !dilectusBacked
                ? `Benötigt mindestens ${CURIA_CONFIG.MAJORITY_SEATS} loyale Senatoren (aktuell ${curia.loyalSeats}).`
                : 'Ermächtigt das Bürgeraufgebot (Zenturien & Kaserne Stufe I) und stellt eine erste Miliz-Zenturie bei Rom auf.',
            title: 'Dilectus ausrufen',
            tag: 'Bürgeraufgebot · Zenturien & Kaserne I',
            extra: `<span class="dilectus-chance-track is-inline"><span class="dilectus-chance-fill" style="width:${dilectusEval.chance}%"></span></span>`,
            badge: !dilectusEval.eligible
              ? `Krieg od. ≥ ${dilectusEval.requiredTension} %`
              : `Zustimmung ${dilectusEval.chance} %`,
          });

    const subvertHtml = isAutocracy
      ? ''
      : powerRow({
          attr: 'data-drawer-subvert',
          disabled: !canSubvert,
          tip: 'Günstig pro Sitz: +1 Gefolgsmann, ohne Cooldown.',
          title: 'Sitz unterwandern',
          tag: `+1 loyaler Sitz · ${signed(CURIA_CONFIG.SUBVERT_SENATE_OPTIMATES_DELTA)} Optimaten · +${CURIA_CONFIG.CORRUPTION_SUBVERT} Korruption`,
          badge:
            politics.seatBonus >= CURIA_CONFIG.MAX_SEAT_BONUS
              ? `Max. +${CURIA_CONFIG.MAX_SEAT_BONUS}`
              : `${CURIA_CONFIG.SUBVERT_SENATE_COST} Gold`,
        }) +
        powerRow({
          attr: 'data-drawer-adlectio',
          cls: 'is-adlectio',
          disabled: !canAdlectio,
          tip: `Adlectio: sofort loyale Sitze (${curia.totalSeats}/${CURIA_CONFIG.ADLECTIO_MAX_TOTAL_SEATS}), aber provokant und mit steigenden Kosten.`,
          title: `Senat erweitern (+${CURIA_CONFIG.ADLECTIO_SEATS_PER_ACTION})`,
          tag: `+${adlectioAdd} loyale Sitze · ${signed(CURIA_CONFIG.ADLECTIO_OPTIMATES_DELTA)} Optimaten · +${CURIA_CONFIG.CORRUPTION_ADLECTIO} Korruption`,
          badge: adlectioAtCap
            ? `Max. ${CURIA_CONFIG.ADLECTIO_MAX_TOTAL_SEATS} Sitze`
            : adlectioCdDays > 0
              ? `Cooldown ${adlectioCdDays}T`
              : `${adlectioCost} Gold`,
        });

    const abolishHtml = powerRow({
      attr: 'data-drawer-abolish',
      cls: 'is-imperial',
      disabled: !canAbolish,
      tip: `⚠ Warnung: Ruft das Prinzipat aus: schaltet den Freien Goldtopf frei, löst jedoch eine Krise aus. Benötigt eine Klientel-Armee sowie ${CURIA_CONFIG.ABOLISH_MIN_TREASURY} Gold oder ${CURIA_CONFIG.ABOLISH_MIN_MILITARISTS} % Militaristen.`,
      title: 'Senat entmachten',
      tag: `Prinzipat · Optimaten auf ${CURIA_CONFIG.ABOLISH_OPTIMATES_TARGET} %`,
      badge: abolishReq,
    });

    // 6) Register-Inhalte: immer nur eines ist sichtbar
    let panelHtml = '';
    if (this._senateTab === 'factions') {
      panelHtml = `
        <div class="senate-card">
          <div class="senate-card-head">
            <span class="senate-card-title">Politische Ausrichtung</span>
            <span class="mono senate-cd-tag">${stanceCdDays > 0 ? `Wechsel in ${stanceCdDays}T` : 'Bereit'}</span>
          </div>
          <div class="senate-stance-grid">${stanceCardsHtml}</div>
        </div>
        <div class="senate-factions">${factionsHtml}</div>
        <div class="senate-pair">${corruptionHtml}${scipioHtml}</div>
      `;
    } else if (this._senateTab === 'power') {
      panelHtml = `<div class="senate-power-group">${subvertHtml}${dilectusHtml}${abolishHtml}</div>`;
    } else {
      panelHtml = `
        ${veteranHtml}
        ${mandateHtml}
        <div class="senate-pair">${budgetBlockHtml}${speechHtml}</div>
      `;
    }

    const tabs = [
      { key: 'mandate', label: 'Mandate &amp; Etat' },
      { key: 'factions', label: 'Fraktionen &amp; Stimmung' },
      { key: 'power', label: 'Machtausbau &amp; Staatsstreich' },
    ];
    const tabsHtml = tabs
      .map((t) => {
        const active = t.key === this._senateTab;
        const alert =
          t.key === 'mandate' && veteranDemand
            ? '<span class="senate-tab-alert" data-tip="Offene Veteranen-Forderung">!</span>'
            : '';
        return `<button type="button" role="tab" class="drawer-folder-tab ${active ? 'is-active' : ''}" data-senate-tab="${t.key}" aria-selected="${active}">${t.label}${alert}</button>`;
      })
      .join('');

    if (this._senatePillEl) {
      this._senatePillEl.textContent = `${curia.loyalSeats} / ${curia.totalSeats} Loyale Senatoren`;
      this._senatePillEl.dataset.tone = statusTone;
    }
    if (this._senateFiguresEl) {
      const figuresHtml = `
        <span>Etat: <strong class="mono ${excessUpkeep > 0 ? 'is-warn' : ''}">${isAutocracy ? `${militaryUpkeep} Gold/T` : `${militaryUpkeep} / ${budgetCap} Gold/T`}</strong></span>
        <span${effectiveDailyCost > 0 ? ` data-tip="Täglicher Truppen-Sold: −${effectiveDailyCost} Gold"` : ''}>Kasse: <strong class="mono">${politics.treasury} Gold</strong></span>
        <span>Truppen: <strong class="mono">${senateUnits}</strong> Senat · <strong class="mono">${personalUnits}</strong> Klientel</span>
      `;
      if (this._senateFiguresEl.innerHTML !== figuresHtml) this._senateFiguresEl.innerHTML = figuresHtml;
    }

    const stageHtml = `
      <div class="senate-legend is-left">
        <span><i class="legend-dot is-loyal"></i> Loyal (<b>${curia.loyalSeats}</b>)</span>
        <small data-tone="${statusTone}">${statusText}</small>
      </div>
      ${this._buildSemicircleSvg(curia)}
      <div class="senate-legend is-right">
        <span><i class="legend-dot is-undecided"></i> Unent. (<b>${curia.undecidedSeats}</b>)</span>
        <span><i class="legend-dot is-opposition"></i> Opp. (<b>${curia.oppositionSeats}</b>)</span>
        ${curia.seatBonus > 0 || curia.adlectioSeats > 0 ? `<small class="mono">+${curia.seatBonus}/${CURIA_CONFIG.MAX_SEAT_BONUS} Patronage${curia.adlectioSeats > 0 ? ` · +${curia.adlectioSeats} Adl.` : ''}</small>` : ''}
      </div>
    `;

    // Gerüst nur einmal aufbauen, danach je Bereich nur bei geändertem Inhalt ersetzen
    // (Reiter & Buttons bleiben bei 4x-Tempo stabil und anklickbar)
    if (!this._bodyEl.querySelector('.senate-window')) {
      this._bodyEl.innerHTML = `
        <div class="senate-window">
          <div class="senate-stage"></div>
          <div class="senate-tabs" role="tablist" aria-label="Senats-Bereich"></div>
          <div class="senate-panel" role="tabpanel"></div>
        </div>
      `;
    }
    const patch = (selector, html) => {
      const el = /** @type {HTMLElement & { _html?: string }} */ (this._bodyEl.querySelector(selector));
      if (el._html === html) return;
      el._html = html;
      el.innerHTML = html;
    };
    patch('.senate-stage', stageHtml);
    patch('.senate-tabs', tabsHtml);
    const panel = /** @type {HTMLElement} */ (this._bodyEl.querySelector('.senate-panel'));
    if (panel.dataset.senatePanel !== this._senateTab) {
      panel.dataset.senatePanel = this._senateTab;
      panel.scrollTop = 0;
    }
    patch('.senate-panel', panelHtml);
  }

  /**
   * Tab 3: Bauwesen & Provinzen — zweigeteiltes Panel (fixierte Stadtauswahl + scrollbare Ausbaukarten & Warteschlange).
   * Alle Bauaufträge laufen strikt über dispatchCommand({ type: 'CONSTRUCT_BUILDING', ... }).
   * @param {boolean} force
   */
  _renderBuildTab(force) {
    const rome = this._gameState.factions.rome;
    if (!rome) return;

    const politics = ensureCuriaPolitics(rome);
    const treasury = politics ? Math.round(politics.treasury) : 0;
    const currentTick = this._gameState.getTimeSnapshot().ticks.base;

    // Alle eigenen, unzerstörten römischen Städte sammeln ('rome' immer zuerst)
    const citiesObj = this._gameState?.map?.cities;
    const allCities = Array.isArray(citiesObj)
      ? citiesObj
      : citiesObj && typeof citiesObj === 'object'
        ? Object.values(citiesObj)
        : [];
    const ownedCities = allCities
      .filter((c) => c && c.faction === 'rome' && c.razed !== true)
      .sort((a, b) => {
        if (a.id === 'rome') return -1;
        if (b.id === 'rome') return 1;
        return String(a.name || a.id).localeCompare(String(b.name || b.id), 'de');
      });

    if (ownedCities.length === 0) {
      const emptyKey = 'build-empty';
      if (force || this._lastRenderKey !== emptyKey) {
        this._lastRenderKey = emptyKey;
        this._bodyEl.innerHTML = `<div class="drawer-empty-inline">Keine unzerstörten römischen Städte verfügbar.</div>`;
      }
      return;
    }

    let selectedCity = ownedCities.find((c) => c.id === this._selectedBuildCityId) || ownedCities[0];
    this._selectedBuildCityId = selectedCity.id;
    // Offene Sicherheitsabfrage verfällt beim Stadtwechsel
    if (this._pendingRazeCityId !== selectedCity.id) this._pendingRazeCityId = null;
    const razeAsking = this._pendingRazeCityId !== null;
    const buildings = ensureCityBuildings(selectedCity);

    const queue = Array.isArray(rome.constructionQueue) ? rome.constructionQueue : [];

    // Aktiven (ersten fälligen) Auftrag je Stadt bestimmen
    /** @type {Map<string, number>} */
    const activeOrderIdByCity = new Map();
    for (let i = 0; i < queue.length; i++) {
      const o = queue[i];
      if (!activeOrderIdByCity.has(o.cityId)) {
        activeOrderIdByCity.set(o.cityId, o.id);
      }
    }

    const researchBonuses = getResearchBonuses(this._gameState, 'rome');

    // 1) Kompakter Struktur-Schlüssel: kein treasury, keine Restticks -> kein innerHTML-Rebuild bei 4x-Speed!
    let structureKey = `build-v5|raze:${razeAsking ? 1 : 0}${isRazeableCity(selectedCity) ? 1 : 0}|res:${researchBonuses.economyLevel}:${researchBonuses.armyLevel}|${selectedCity.id}|${buildings.villa_rustica},${buildings.horreum},${buildings.macellum},${buildings.castra},${buildings.akademie || 0}|cities:${ownedCities.map((c) => c.id).join(',')}|q:${queue.length}`;
    for (let i = 0; i < queue.length; i++) {
      const o = queue[i];
      const isAct = activeOrderIdByCity.get(o.cityId) === o.id;
      structureKey += `|${o.id}:${o.cityId}:${o.buildingId}:${o.targetLevel}:${isAct ? 1 : 0}`;
    }

    if (force || structureKey !== this._lastRenderKey) {
      this._lastRenderKey = structureKey;

      const prevScrollEl = this._bodyEl.querySelector('.build-scroll-body');
      const prevScrollTop = prevScrollEl ? prevScrollEl.scrollTop : 0;

      // 1-Zeilen-Zusammenfassung für die gewählte Stadt (progressive Gesamtwerte)
      const cityGrain = getBuildingLevelTotal('villa_rustica', buildings.villa_rustica);
      const cityGold = getBuildingLevelTotal('macellum', buildings.macellum);
      const cityCastraPct = Math.round(getBuildingLevelTotal('castra', buildings.castra) * 100);
      const cityMaxGrainBonus = getBuildingLevelTotal('horreum', buildings.horreum);
      const cityAkadPct = Math.round(getBuildingLevelTotal('akademie', buildings.akademie || 0) * 100);

      // Nullwerte bleiben unsichtbar, bis ein Gebäude wirklich etwas bringt
      const summaryParts = [];
      if (cityGrain > 0) summaryParts.push(`Landgüter: <strong>+${cityGrain} Getreide/Tag</strong>`);
      if (cityGold > 0) summaryParts.push(`Markt: <strong>+${cityGold} Gold/Tag</strong>`);
      if (cityCastraPct > 0) summaryParts.push(`Kaserne: <strong>−${cityCastraPct} % Zeit</strong>`);
      if (cityMaxGrainBonus > 0) {
        summaryParts.push(`Speicher: <strong>+${cityMaxGrainBonus}</strong>`);
      }
      if (cityAkadPct > 0) {
        summaryParts.push(`Akademie: <strong>−${cityAkadPct} % Forschung</strong>`);
      }

      const cityOptionsHtml = ownedCities
        .map((city) => {
          const displayName = city.id === 'rome' ? 'Rom (Hauptstadt)' : city.name;
          return `<option value="${esc(city.id)}" ${city.id === selectedCity.id ? 'selected' : ''}>${esc(displayName)}</option>`;
        })
        .join('');

      // Progressive Effekt-Beschreibung der nächsten Stufe je Gebäude
      /** @param {keyof typeof BUILDINGS_CATALOG} id @param {number} targetLvl */
      const getNextEffectLabel = (id, targetLvl) => {
        const nextTotal = getBuildingLevelTotal(id, targetLvl);
        const prevTotal = getBuildingLevelTotal(id, targetLvl - 1);
        const delta = nextTotal - prevTotal;
        if (id === 'villa_rustica') return `+${delta} Getreide/Tag (Gesamt ${nextTotal})`;
        if (id === 'horreum') return `+${delta} Lager (Gesamt +${nextTotal})`;
        if (id === 'macellum') return `+${delta} Gold/Tag (Gesamt ${nextTotal})`;
        if (id === 'castra') return `−${Math.round(nextTotal * 100)} % Aushebungszeit`;
        if (id === 'akademie') return `−${Math.round(nextTotal * 100)} % Forschungszeit`;
        return '';
      };

      const buildingCardsHtml = Object.values(BUILDINGS_CATALOG)
        .map((spec) => {
          const currentLevel = buildings[spec.id] || 0;
          let queuedCount = 0;
          for (let i = 0; i < queue.length; i++) {
            if (queue[i].cityId === selectedCity.id && queue[i].buildingId === spec.id) {
              queuedCount += 1;
            }
          }
          const nextLevel = currentLevel + queuedCount + 1;
          const isMaxed = nextLevel > spec.maxLevel;
          const unlock = !isMaxed
            ? checkBuildingResearchUnlock(this._gameState, spec.id, nextLevel, 'rome')
            : { ok: true };
          const isLocked = !isMaxed && !unlock.ok;
          const lockHint = isLocked ? formatResearchReq(unlock.requiredBranch, unlock.requiredLevel) : '';
          const cost = isMaxed ? 0 : spec.costs[nextLevel - 1];
          const buildTicks = isMaxed ? 0 : spec.buildTicks[nextLevel - 1];
          const buildDaysRaw = buildTicks / TIME_CONFIG.BASE_TICKS_PER_DAY;
          const buildDays = Number.isInteger(buildDaysRaw)
            ? String(buildDaysRaw)
            : buildDaysRaw.toFixed(1).replace('.', ',');
          const canAfford = !isMaxed && !isLocked && treasury >= cost;

          // Akademie zeigt den stufenspezifischen Namen (Schola -> Bibliotheca -> Athenaeum -> Magna Bibliotheca)
          const tierNames = /** @type {any} */ (spec).tierNames;
          const latinSubtitle = Array.isArray(tierNames)
            ? currentLevel > 0
              ? `${tierNames[Math.min(tierNames.length, currentLevel) - 1]}${!isMaxed ? ` → ${tierNames[nextLevel - 1]}` : ''}`
              : tierNames[0]
            : spec.latin;
          const nextUpkeep = !isMaxed ? getBuildingGoldUpkeep(spec.id, nextLevel) : getBuildingGoldUpkeep(spec.id, currentLevel);
          const upkeepPart = nextUpkeep > 0 ? ` · Unterhalt ${nextUpkeep} G/T` : '';

          const btnLabel = isMaxed ? 'Max. Stufe' : canAfford ? 'Ausbauen' : 'Zu wenig Gold';
          const btnTitle = isMaxed
            ? `${spec.label} hat bereits die maximale Ausbaustufe (${spec.maxLevel}) erreicht`
            : isLocked
              ? `${spec.label} (Stufe ${nextLevel}) gesperrt — ${lockHint}`
              : canAfford
                ? `${spec.label} (Stufe ${nextLevel}) in ${selectedCity.id === 'rome' ? 'Rom' : selectedCity.name} bauen (${cost} Gold, ${buildDays} Tage)`
                : `Benötigt ${cost} Gold (aktuell ${treasury} Gold)`;

          // Kernwert: Zuwachs der nächsten Stufe (ausgebaut: Gesamtwert)
          const coreLevel = isMaxed ? spec.maxLevel : nextLevel;
          const coreTotal = getBuildingLevelTotal(spec.id, coreLevel);
          const coreDelta = isMaxed ? coreTotal : coreTotal - getBuildingLevelTotal(spec.id, coreLevel - 1);
          const coreValue =
            spec.id === 'villa_rustica'
              ? `+${coreDelta} Getreide/T`
              : spec.id === 'horreum'
                ? `+${coreDelta} Lager`
                : spec.id === 'macellum'
                  ? `+${coreDelta} Gold/T`
                  : `−${Math.round(coreTotal * 100)} % ${spec.id === 'castra' ? 'Aushebung' : 'Forschung'}`;

          const levelLines = spec.costs.map((c, i) => {
            const lvl = i + 1;
            const upkeep = getBuildingGoldUpkeep(spec.id, lvl);
            const name = Array.isArray(tierNames) ? ` ${tierNames[i]}` : '';
            return `${lvl <= currentLevel ? '●' : '○'} ${ROMAN_LEVELS[lvl]}${name}: ${getNextEffectLabel(spec.id, lvl)} — ${c} Gold, ${String(spec.buildTicks[i] / TIME_CONFIG.BASE_TICKS_PER_DAY).replace('.', ',')} T${upkeep > 0 ? `, Unterhalt ${upkeep} G/T` : ''}`;
          });
          const cardTip = `${spec.label} (${latinSubtitle})\n${levelLines.join('\n')}`;

          const shownLevel = Math.min(spec.maxLevel, currentLevel);
          const dots =
            '<i class="is-on"></i>'.repeat(shownLevel) + '<i></i>'.repeat(Math.max(0, spec.maxLevel - shownLevel));

          return `
            <article class="build-card ${isMaxed ? 'is-maxed' : ''} ${isLocked ? 'is-locked' : ''}" data-tip="${esc(cardTip)}">
              <span class="build-medallion">${BUILDING_MEDALLIONS[spec.id] || ''}</span>
              <div class="build-card-main">
                <div class="build-card-head">
                  <strong>${esc(spec.label)}</strong>
                  <span class="build-dots" role="img" aria-label="Stufe ${currentLevel} von ${spec.maxLevel}">${dots}</span>
                </div>
                <div class="build-card-info">
                  <span class="build-card-effect">${isMaxed ? `Voll ausgebaut · ${coreValue}` : coreValue}</span>
                  ${
                    isMaxed
                      ? ''
                      : `<span class="build-card-cost mono ${!isLocked && !canAfford ? 'is-short' : ''}" data-build-cost="${esc(spec.id)}">${cost} Gold · ${buildDays} Tage</span>`
                  }
                  ${queuedCount > 0 ? `<span class="build-queued-pill mono">+${queuedCount} im Bau</span>` : ''}
                </div>
              </div>
              <div class="build-card-foot">
                ${
                  isLocked
                    ? `<button
                        type="button"
                        class="btn btn-secondary btn-xs research-lock-hint"
                        data-build-construct="${esc(spec.id)}"
                        data-build-cost-gold="${cost}"
                        data-build-maxed="0"
                        data-build-locked="1"
                        disabled
                        data-tip="${esc(btnTitle)}"
                      >
                        ${LOCK_ICON_SVG}<span>${esc(lockHint)}</span>
                      </button>`
                    : `<button
                        type="button"
                        class="btn ${canAfford ? 'btn-primary' : 'btn-secondary'} btn-xs build-action-btn"
                        data-build-construct="${esc(spec.id)}"
                        data-build-cost-gold="${cost}"
                        data-build-maxed="${isMaxed ? '1' : '0'}"
                        data-build-locked="0"
                        ${canAfford ? '' : 'disabled'}
                        data-tip="${esc(btnTitle)}"
                      >
                        ${btnLabel}
                      </button>`
                }
              </div>
            </article>
          `;
        })
        .join('');

      const queueHtml =
        queue.length === 0
          ? `<div class="drawer-empty-inline">Keine laufenden Bauaufträge.</div>`
          : queue
              .map((order) => {
                const isActive = activeOrderIdByCity.get(order.cityId) === order.id;
                const totalTicks = Math.max(1, order.buildTicks || 10);
                const activeStartTick = order.readyAtBaseTick - totalTicks;
                const elapsedTicks = isActive ? Math.max(0, currentTick - activeStartTick) : 0;
                const pct = isActive
                  ? Math.min(100, Math.max(0, Math.round((elapsedTicks / totalTicks) * 100)))
                  : 0;
                const remTicks = Math.max(0, order.readyAtBaseTick - currentTick);
                const remDays = Math.max(0, Math.ceil(remTicks / TIME_CONFIG.BASE_TICKS_PER_DAY));
                const cityDisplay = order.cityId === 'rome' ? 'Rom' : order.cityName || order.cityId;

                return `
                  <div class="drawer-queue-item ${isActive ? 'is-active' : 'is-queued'}" data-build-queue-id="${order.id}">
                    <div class="drawer-queue-main">
                      <div class="drawer-queue-top">
                        <strong>${esc(order.label)} (Stufe ${order.targetLevel})<span class="build-queue-city-badge">${esc(cityDisplay)}</span></strong>
                        <span class="mono" data-queue-rem>${isActive ? `${remDays} T` : `Wartet · ${remDays} T`}</span>
                      </div>
                      <div class="drawer-progress-track">
                        <div class="drawer-progress-fill" data-queue-progress style="width:${pct}%"></div>
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('');

      const razeName = esc(selectedCity.name);
      const razeLoot = selectedCity.razeLoot || 80;
      const razeHtml = !isRazeableCity(selectedCity)
        ? ''
        : razeAsking
          ? `<section class="drawer-section build-raze" role="alertdialog" aria-label="Stadt zerstören bestätigen">
               <p><strong>${razeName} wirklich zerstören?</strong></p>
               <p>Du erhältst einmalig ${razeLoot} Gold. Die Stadt wird zur Ruine: keine Steuern mehr, alle Gebäude gehen verloren. Ein Wiederaufbau kostet ${CAMPAIGN_CONFIG.REBUILD_COST_GOLD} Gold und ${CAMPAIGN_CONFIG.REBUILD_COST_GRAIN} Getreide.</p>
               <div class="build-raze-actions">
                 <button type="button" class="btn btn-secondary btn-xs" data-raze-cancel>Abbrechen</button>
                 <button type="button" class="btn btn-disband is-confirm btn-xs" data-raze-confirm="${esc(selectedCity.id)}">Ja, zerstören</button>
               </div>
             </section>`
          : `<section class="drawer-section build-raze">
               <button type="button" class="btn btn-disband btn-xs" data-raze-ask data-tip="${razeName} zur Ruine abreißen (einmalig ${razeLoot} Gold Beute)">Stadt zerstören</button>
             </section>`;

      this._bodyEl.innerHTML = `
        <div class="build-fixed-top">
          <div class="build-city-row">
            <label class="build-city-label" for="build-city-select">Stadt</label>
            <select id="build-city-select" class="build-city-select" data-build-city-select>
              ${cityOptionsHtml}
            </select>
          </div>
          ${summaryParts.length ? `<div class="build-city-summary">${summaryParts.join(' · ')}</div>` : ''}
        </div>

        <div class="build-scroll-body">
          <section class="drawer-section">
            <div class="drawer-section-head">
              <h3>Stadt-Ausbau</h3>
            </div>
            <div class="build-cards-list">${buildingCardsHtml}</div>
          </section>

          <section class="drawer-section">
            <div class="drawer-section-head">
              <h3>Bau-Warteschlange${queue.length ? ` (${queue.length})` : ''}</h3>
            </div>
            <div class="drawer-queue-list">${queueHtml}</div>
          </section>
          ${razeHtml}
        </div>
      `;

      const nextScrollEl = this._bodyEl.querySelector('.build-scroll-body');
      if (nextScrollEl && prevScrollTop > 0) {
        nextScrollEl.scrollTop = prevScrollTop;
      }
    }

    // 2) In-Place-Live-Updates (Gold, Button-Disabled, Fortschrittsbalken, Resttage)
    this._updateBuildLiveValues({ treasury, queue, activeOrderIdByCity, currentTick });
  }

  /**
   * Aktualisiert sich ändernde Live-Werte im Bauwesen-Tab direkt in-place ohne innerHTML-Rebuild.
   * @param {object} ctx
   */
  _updateBuildLiveValues({ treasury, queue, activeOrderIdByCity, currentTick }) {
    const buildBtns = this._bodyEl.querySelectorAll('[data-build-construct]');
    for (let i = 0; i < buildBtns.length; i++) {
      const btn = /** @type {HTMLButtonElement} */ (buildBtns[i]);
      const buildingId = btn.getAttribute('data-build-construct') || '';
      const isMaxed = btn.getAttribute('data-build-maxed') === '1';
      const isLocked = btn.getAttribute('data-build-locked') === '1';
      if (isLocked) {
        btn.disabled = true;
        continue;
      }
      const cost = Number(btn.getAttribute('data-build-cost-gold')) || 0;
      const canAfford = !isMaxed && treasury >= cost;
      btn.disabled = !canAfford;
      btn.classList.toggle('btn-primary', canAfford);
      btn.classList.toggle('btn-secondary', !canAfford);
      const label = isMaxed ? 'Max. Stufe' : canAfford ? 'Ausbauen' : 'Zu wenig Gold';
      if (btn.textContent?.trim() !== label) {
        btn.textContent = label;
      }
      const costEl = this._bodyEl.querySelector(`[data-build-cost="${buildingId}"]`);
      if (costEl) {
        costEl.classList.toggle('is-short', !canAfford);
      }
    }

    for (let i = 0; i < queue.length; i++) {
      const order = queue[i];
      const itemEl = this._bodyEl.querySelector(`[data-build-queue-id="${order.id}"]`);
      if (!itemEl) continue;

      const isActive = activeOrderIdByCity.get(order.cityId) === order.id;
      const totalTicks = Math.max(1, order.buildTicks || 10);
      const activeStartTick = order.readyAtBaseTick - totalTicks;
      const elapsedTicks = isActive ? Math.max(0, currentTick - activeStartTick) : 0;
      const pct = isActive
        ? Math.min(100, Math.max(0, Math.round((elapsedTicks / totalTicks) * 100)))
        : 0;
      const remTicks = Math.max(0, order.readyAtBaseTick - currentTick);
      const remDays = Math.max(0, Math.ceil(remTicks / TIME_CONFIG.BASE_TICKS_PER_DAY));

      const remEl = itemEl.querySelector('[data-queue-rem]');
      const remText = isActive ? `${remDays} T` : `Wartet · ${remDays} T`;
      if (remEl && remEl.textContent !== remText) {
        remEl.textContent = remText;
      }

      const barEl = /** @type {HTMLElement | null} */ (itemEl.querySelector('[data-queue-progress]'));
      if (barEl) {
        const widthStr = `${pct}%`;
        if (barEl.style.width !== widthStr) {
          barEl.style.width = widthStr;
        }
      }
    }
  }

  /**
   * Tab 4: Forschung — entschlackte Übersicht mit Statusbox oben + 3 Baum-Karten
   * (Wirtschaft, Heer, Flotte). Klick auf eine Karte öffnet das große Forschungsbaum-Overlay.
   * @param {boolean} force
   */
  _renderResearchTab(force) {
    const rome = this._gameState.factions.rome;
    if (!rome) return;

    const currentTick = this._gameState.getTimeSnapshot().ticks.base;
    const research = ensureResearchState(rome);
    const active = research.active;
    const statuses = getAllResearchNodeStatuses(this._gameState, {
      factionId: 'rome',
      mapGrid: this._unitsModule?._mapGrid || null,
    });

    const armyUnlocked = isArmyUnlocked(this._gameState, 'rome');
    const readinessKey = RESEARCH_BRANCH_IDS.map((bId) => {
      const nextNode = (statuses[bId] || []).find((n) => !n.isSpecial && n.isNext);
      const curLvl = getResearchLevel(this._gameState, bId, 'rome');
      const specials = (statuses[bId] || []).filter((n) => n.isSpecial).map((n) => n.status).join('');
      return `${bId}:${curLvl}:${nextNode ? (nextNode.requirementsMet ? 1 : 0) : 2}:${specials}`;
    }).join(',');

    // 1) Kompakter Struktur-Schlüssel: keine Restticks -> kein innerHTML-Rebuild bei 4x-Speed!
    const structureKey = `research-v3|armyU:${armyUnlocked ? 1 : 0}|${readinessKey}|active:${
      active ? `${active.id}:${active.branch}:${active.targetLevel}:${active.readyAtBaseTick}` : 'none'
    }`;

    if (force || structureKey !== this._lastRenderKey) {
      this._lastRenderKey = structureKey;

      let statusHtml = '';
      if (active) {
        const totalTicks = Math.max(1, active.durationTicks || 10);
        const elapsedTicks = Math.max(0, currentTick - active.startedAtBaseTick);
        const pct = Math.min(100, Math.max(0, Math.round((elapsedTicks / totalTicks) * 100)));
        const remTicks = Math.max(0, active.readyAtBaseTick - currentTick);
        const remDays = Math.max(0, Math.ceil(remTicks / TIME_CONFIG.BASE_TICKS_PER_DAY));
        const roman = ROMAN_LEVELS[active.targetLevel] || String(active.targetLevel);
        const activeTitle = active.isSpecial
          ? `${active.label} — ${active.levelName || ''}`.trim()
          : `${active.label} ${roman} — ${active.levelName || ''}`.trim();

        statusHtml = `
          <div class="research-status-card is-running" data-research-status>
            <div class="research-status-top">
              <span class="research-status-title">${esc(activeTitle)}</span>
              <span class="research-status-rem mono" data-research-rem>${remDays} T</span>
            </div>
            <div class="drawer-progress-track">
              <div class="drawer-progress-fill" data-research-progress style="width:${pct}%"></div>
            </div>
          </div>
        `;
      } else {
        statusHtml = `
          <div class="research-status-card is-idle" data-research-status>
            <span class="research-status-title">Kein Forschungsauftrag aktiv</span>
            <span class="research-status-sub">Wähle einen Baum, um den Forschungsbaum zu öffnen.</span>
          </div>
        `;
      }

      const branchCardsHtml = RESEARCH_BRANCH_IDS.map((branchId) => {
        const spec = RESEARCH_CATALOG[branchId];
        const curLvl = getResearchLevel(this._gameState, branchId, 'rome');
        const curRoman = curLvl > 0 ? ROMAN_LEVELS[curLvl] || String(curLvl) : '0';
        const branchNodes = statuses[branchId] || [];
        const isActiveBranch = Boolean(active && active.branch === branchId);
        const nextNode = branchNodes.find((n) => !n.isSpecial && n.isNext) || null;
        const availableSpecial = branchNodes.find((n) => n.isSpecial && n.status === 'available') || null;

        let hintClass = 'is-muted';
        let hintText = 'Vollständig erforscht';
        if (branchId === 'army' && !armyUnlocked) {
          hintClass = 'is-locked';
          hintText = 'Voraussetzung: Senatsbeschluss Dilectus';
        } else if (isActiveBranch && active) {
          hintClass = 'is-active';
          hintText = active.isSpecial
            ? `In Arbeit: ${active.levelName}`
            : `In Arbeit: Stufe ${ROMAN_LEVELS[active.targetLevel]} (${active.levelName})`;
        } else if (nextNode) {
          if (nextNode.requirementsMet && !active) {
            hintClass = 'is-ready';
            hintText = `Bereit: Stufe ${ROMAN_LEVELS[nextNode.level]} (${nextNode.name})`;
          } else if (availableSpecial && !active) {
            hintClass = 'is-ready';
            hintText = `Bereit: ${availableSpecial.name}`;
          } else if (nextNode.requirementsMet && active) {
            hintClass = 'is-muted';
            hintText = `Stufe ${ROMAN_LEVELS[nextNode.level]} bereit (andere Forschung aktiv)`;
          } else {
            const openCount = nextNode.requirements.filter((r) => !r.met).length;
            hintClass = 'is-locked';
            hintText = `Stufe ${ROMAN_LEVELS[nextNode.level]}: ${openCount} Voraussetzung${openCount === 1 ? '' : 'en'} offen`;
          }
        } else if (availableSpecial && !active) {
          hintClass = 'is-ready';
          hintText = `Bereit: ${availableSpecial.name}`;
        } else {
          hintClass = 'is-done';
        }

        return `
          <button
            type="button"
            class="research-tree-card ${isActiveBranch ? 'is-running' : ''}"
            data-open-research-tree="${esc(branchId)}"
          >
            <span class="research-tree-emblem">${RESEARCH_BRANCH_SVGS[branchId]}</span>
            <span class="research-tree-body">
              <span class="research-tree-head">
                <strong>${esc(spec.label)}</strong>
                <span class="build-level-pill mono">${curRoman} / IV</span>
              </span>
              <span class="research-tree-hint ${hintClass}">${esc(hintText)}</span>
            </span>
            <span class="research-tree-chevron" aria-hidden="true">›</span>
          </button>
        `;
      }).join('');

      this._bodyEl.innerHTML = `
        <div class="research-fixed-top">
          ${statusHtml}
        </div>
        <div class="research-scroll-body">
          <div class="research-tree-cards">
            ${branchCardsHtml}
          </div>
        </div>
      `;
    }

    // 2) Flackerfreie In-Place-Updates (Fortschrittsbalken & Resttage)
    this._updateResearchLiveValues({ research, currentTick });
  }

  /**
   * Tab 5: Diplomatie & Verträge (flackerfreie In-Place-Updates, auch bei Pause bedienbar).
   * @param {boolean} force
   */
  _renderDiplomacyTab(force) {
    ensureDiplomacyState(this._gameState);
    const currentTick = this._gameState.getTimeSnapshot().ticks.base;
    const ticksPerDay = TIME_CONFIG.BASE_TICKS_PER_DAY;
    const mapGrid = this._unitsModule?._mapGrid || null;
    const romeFog = this._gameState?.factions?.rome?.fogOfWar || null;
    const rome = this._gameState?.factions?.rome;
    const treasury = Math.round(rome?.politics?.treasury || 0);
    const worldTension = getWorldTension(this._gameState);

    const realms = [
      { id: 'etruscans', name: 'Etrusker', capitalId: 'veii', capitalName: 'Veji', alwaysVisible: true },
      { id: 'samnites', name: 'Samniten', capitalId: 'bovianum', capitalName: 'Bovianum', alwaysVisible: true },
      { id: 'magna_graecia', name: 'Magna Graecia', capitalId: 'tarentum', capitalName: 'Tarent', alwaysVisible: true },
      { id: 'carthage', name: 'Karthago', capitalId: 'carthage', capitalName: 'Karthago', alwaysVisible: false },
      { id: 'macedon', name: 'Makedonien', capitalId: 'pella', capitalName: 'Pella', alwaysVisible: false },
      { id: 'hellas', name: 'Griechische Poleis', capitalId: 'athens', capitalName: 'Athen', alwaysVisible: false },
      { id: 'egypt', name: 'Ptolemäer', capitalId: 'alexandria', capitalName: 'Alexandria', alwaysVisible: false },
      { id: 'seleucids', name: 'Seleukiden', capitalId: 'antioch', capitalName: 'Antiochia', alwaysVisible: false },
      { id: 'gauls', name: 'Gallier', capitalId: 'gergovia', capitalName: 'Gergovia', alwaysVisible: false },
      { id: 'celtiberians', name: 'Keltiberer', capitalId: 'numantia', capitalName: 'Numantia', alwaysVisible: false },
      { id: 'iberians', name: 'Iberer', capitalId: 'tarraco', capitalName: 'Tarraco', alwaysVisible: false },
      { id: 'lusitanians', name: 'Lusitaner', capitalId: 'olisipo', capitalName: 'Olisipo', alwaysVisible: false },
      ...NORTHERN_REALMS.map((r) => ({ id: r.id, name: r.name, capitalId: r.capitalId, capitalName: r.capitalName, alwaysVisible: false })),
    ];

    const visibleRealms = realms.filter((r) => {
      if (this._gameState?.factions?.[r.id]?.dissolved) return false;
      if (r.alwaysVisible) return true;
      const remote = FRONTIER_FACTIONS.includes(r.id);
      if (this._gameState?.campaign?.italyUnified && !remote) return true;
      const rel = getDiplomacyRelation(this._gameState, 'rome', r.id);
      if (rel && (rel.status !== 'neutral' || rel.pact)) return true;
      if (!mapGrid || typeof mapGrid.getCity !== 'function' || !romeFog?.grid || !(romeFog.cols > 0)) return false;
      const isKnown = (c) => Boolean(c) && (romeFog.grid[c.row * romeFog.cols + c.col] || 0) > 0;
      // Auf der erweiterten Karte genügt es, irgendeine Stadt des Reichs entdeckt zu haben
      return remote
        ? mapGrid.getAllCities().some((c) => c.initialFaction === r.id && isKnown(c))
        : isKnown(mapGrid.getCity(r.capitalId));
    });

    const entries = visibleRealms.map((r) => {
      const rel = getDiplomacyRelation(this._gameState, 'rome', r.id) || {
        status: 'neutral',
        relation: 0,
        warScore: 0,
        truceUntilBaseTick: 0,
        tributePerDay: 0,
        hasCasusBelli: false,
        fabricatingUntilBaseTick: 0,
        provokeCooldownUntilBaseTick: 0,
        giftCooldownUntilBaseTick: 0,
      };
      const cap = mapGrid && typeof mapGrid.getCity === 'function' ? mapGrid.getCity(r.capitalId) : null;
      const capitalOccupiedByRome = Boolean(cap && cap.faction === 'rome');
      const truceDays =
        rel.status === 'truce' && rel.truceUntilBaseTick > currentTick
          ? Math.max(1, Math.ceil((rel.truceUntilBaseTick - currentTick) / ticksPerDay))
          : 0;
      const hasCb = hasValidCasusBelli(this._gameState, 'rome', r.id, currentTick);
      const fabDays =
        !hasCb && rel.fabricatingUntilBaseTick > currentTick
          ? Math.max(1, Math.ceil((rel.fabricatingUntilBaseTick - currentTick) / ticksPerDay))
          : 0;
      const provCdDays =
        rel.provokeCooldownUntilBaseTick > currentTick
          ? Math.max(1, Math.ceil((rel.provokeCooldownUntilBaseTick - currentTick) / ticksPerDay))
          : 0;
      const giftCdDays =
        rel.giftCooldownUntilBaseTick > currentTick
          ? Math.max(1, Math.ceil((rel.giftCooldownUntilBaseTick - currentTick) / ticksPerDay))
          : 0;
      const fabCost = getFabricateCasusBelliCost(rel);
      return { realm: r, rel, fabCost, canAffordFab: treasury >= fabCost, capitalOccupiedByRome, truceDays, hasCb, fabDays, provCdDays, giftCdDays };
    });

    const canAffordProvoke = treasury >= DIPLOMACY_CONFIG.PROVOKE_COST_GOLD;
    const canAffordGift = treasury >= 5 || Math.floor(rome?.grain || 0) >= 5;

    if (!entries.some((e) => e.realm.id === this._selectedRealmId)) {
      this._selectedRealmId = (entries.find((e) => e.rel.status === 'war') || entries[0])?.realm.id || null;
    }

    const structureKey =
      `dip-v6|sel:${this._selectedRealmId}|g:${canAffordGift ? 1 : 0}:${canAffordProvoke ? 1 : 0}|` +
      entries
        .map(
          ({ realm, rel, fabCost, canAffordFab, capitalOccupiedByRome, hasCb, fabDays, provCdDays, giftCdDays }) =>
            `${fabCost}:${canAffordFab ? 1 : 0}:${realm.id}:${rel.status}:${rel.pact ? 'p' : ''}${hasCb ? 1 : 0}:${fabDays > 0 ? 1 : 0}:${provCdDays > 0 ? 1 : 0}:${giftCdDays > 0 ? 1 : 0}${rel.relation >= DIPLOMACY_CONFIG.RELATION_MAX ? 'm' : ''}${rel.relation <= DIPLOMACY_CONFIG.HOSTILE_CB_RELATION_THRESHOLD ? 'h' : ''}:${rel.tributePerDay || 0}:${capitalOccupiedByRome ? 1 : 0}:${rel.warScore >= DIPLOMACY_CONFIG.TRIBUTE_MIN_WAR_SCORE ? 1 : 0}:${rel.warScore >= DIPLOMACY_CONFIG.SUBJUGATE_MIN_WAR_SCORE ? 1 : 0}:${rel.warScore >= DIPLOMACY_CONFIG.DEMILITARIZE_MIN_WAR_SCORE ? 1 : 0}:${currentTick < (rel.demilitarizedUntilBaseTick || 0) ? 1 : 0}:${treasury >= DIPLOMACY_CONFIG.INCITE_COST_GOLD ? 1 : 0}`
        )
        .join(',');

    if (force || structureKey !== this._lastRenderKey) {
      this._lastRenderKey = structureKey;

      const bannersHtml = entries
        .map(({ realm, rel, truceDays, capitalOccupiedByRome }) => {
          const meta = REALM_META[realm.id];
          const relPct = Math.max(0, Math.min(100, Math.round(((rel.relation + 100) / 200) * 100)));
          const selected = realm.id === this._selectedRealmId;
          return `
            <button type="button" class="dip-banner ${selected ? 'is-selected' : ''} ${rel.status === 'war' ? 'is-war' : ''}" style="--realm:${meta.color}" data-dip-select="${esc(realm.id)}" aria-pressed="${selected}" data-tip="${esc(meta.culture)}">
              <span class="dip-emblem">${meta.emblem}</span>
              <strong>${esc(realm.name)}</strong>
              <span class="dip-capital-sub">${esc(realm.capitalName)}${capitalOccupiedByRome ? ' (Besetzt)' : ''}</span>
              <span class="dip-status-badge" data-dip-banner-badge="${esc(realm.id)}">${esc(realmStatusLabel(rel, truceDays))}</span>
              <span class="dip-rel-track"><span class="dip-rel-fill" data-dip-banner-bar="${esc(realm.id)}" style="width:${relPct}%"></span></span>
            </button>
          `;
        })
        .join('');

      const detailHtml = entries
        .filter((e) => e.realm.id === this._selectedRealmId)
        .map(({ realm, rel, fabCost, canAffordFab, capitalOccupiedByRome, truceDays, hasCb, fabDays, provCdDays, giftCdDays }) => {
          const meta = REALM_META[realm.id];
          const status = rel.status || 'neutral';
          const warScoreVal = Math.round(Number(rel.warScore) || 0);
          const canTribute = warScoreVal >= DIPLOMACY_CONFIG.TRIBUTE_MIN_WAR_SCORE;
          const canSubjugate =
            warScoreVal >= DIPLOMACY_CONFIG.SUBJUGATE_MIN_WAR_SCORE || capitalOccupiedByRome;

          // Effekt-Pills zeigen ausschließlich die echten Werte aus DIPLOMACY_CONFIG
          const actionBtn = ({ cls, attrs, disabled, tip, icon, title, pill, pillAttr = '', extra = '' }) => `
            <button type="button" class="dip-act ${cls}" ${attrs} ${disabled ? 'disabled' : ''} data-tip="${esc(tip)}">
              <span class="dip-act-face">
                <span class="dip-act-icon" aria-hidden="true">${DIPLOMACY_ACTION_ICONS[icon]}</span>
                ${title}
                <span class="dip-act-pill" ${pillAttr}>${pill}</span>
                ${extra}
              </span>
            </button>
          `;
          const titleHtml = (text, attr = '') => `<strong class="dip-act-title" ${attr}>${esc(text)}</strong>`;
          const days = (ticks) => Math.round(ticks / ticksPerDay);

          const giftMaxed = rel.relation >= DIPLOMACY_CONFIG.RELATION_MAX;
          const giftHtml =
            status === 'war'
              ? ''
              : actionBtn({
                  cls: 'is-geschenk',
                  attrs: `data-dip-gift="${esc(realm.id)}"`,
                  disabled: giftCdDays > 0 || giftMaxed || !canAffordGift,
                  tip: `Gold oder Getreide schenken: bis +${DIPLOMACY_CONFIG.GIFT_MAX_RELATION_DELTA} Beziehung, alle ${days(DIPLOMACY_CONFIG.GIFT_COOLDOWN_TICKS)} Tage`,
                  icon: 'gift',
                  title: titleHtml('Beziehungen verbessern'),
                  pill: giftMaxed ? 'Beste Beziehungen' : giftCdDays > 0 ? giftCooldownLabel(giftCdDays) : 'Gold oder Getreide',
                  pillAttr: `data-dip-gift-label="${esc(realm.id)}"`,
                });

          const banNote =
            currentTick < (rel.demilitarizedUntilBaseTick || 0)
              ? `<div class="dip-truce-note">Kriegsverbot: keine Rüstung für noch ${days(rel.demilitarizedUntilBaseTick - currentTick)} Tage.</div>`
              : '';

          let actionsHtml = '';
          if (status === 'neutral') {
            const fabInstant = rel.relation <= DIPLOMACY_CONFIG.HOSTILE_CB_RELATION_THRESHOLD;
            const warPill = hasCb
              ? '0 Abzug (Casus Belli)'
              : `${DIPLOMACY_CONFIG.DECLARE_WAR_NO_CB_PEOPLE_PENALTY} Volk · ${DIPLOMACY_CONFIG.DECLARE_WAR_NO_CB_OPTIMATES_PENALTY} Opt. · ${DIPLOMACY_CONFIG.DECLARE_WAR_NO_CB_NEIGHBOR_RELATION_PENALTY} Nachbarn`.replaceAll('-', '−');
            actionsHtml =
              (rel.pact
                ? `<div class="dip-truce-note">Handels- und Nichtangriffspakt: +${DIPLOMACY_CONFIG.PACT_TRADE_GOLD_PER_DAY} Gold/Tag. Eine Kriegserklärung bricht ihn.</div>`
                : '') +
              banNote +
              giftHtml +
              (realm.id === 'carthage'
                ? actionBtn({
                    cls: 'is-provoke',
                    attrs: 'data-dip-incite',
                    disabled: hasCb || treasury < DIPLOMACY_CONFIG.INCITE_COST_GOLD,
                    tip: 'Massinissas Reiter provozieren Karthago: Kriegsgrund ohne Abzug bei Volk und Senat',
                    icon: 'spears',
                    title: titleHtml('Numider anstiften'),
                    pill: `${DIPLOMACY_CONFIG.INCITE_COST_GOLD} Gold · sofort`,
                  })
                : '') +
              actionBtn({
                cls: 'is-provoke',
                attrs: `data-dip-provoke="${esc(realm.id)}"`,
                disabled: !canAffordProvoke || provCdDays > 0,
                tip: `Beziehung ${DIPLOMACY_CONFIG.PROVOKE_RELATION_DELTA}, Spannung +${DIPLOMACY_CONFIG.PROVOKE_TENSION_DELTA}, ${days(DIPLOMACY_CONFIG.PROVOKE_COOLDOWN_TICKS)} Tage Cooldown`,
                icon: 'spears',
                title: titleHtml(
                  provCdDays > 0 ? `Grenzstreit (${provCdDays} T Cooldown)` : 'Grenzstreit provozieren',
                  `data-dip-prov-label="${esc(realm.id)}"`
                ),
                pill: `${DIPLOMACY_CONFIG.PROVOKE_COST_GOLD} Gold · −${Math.abs(DIPLOMACY_CONFIG.PROVOKE_RELATION_DELTA)} Bez.`,
              }) +
              actionBtn({
                cls: `is-fabricate ${fabDays > 0 ? 'is-running' : ''}`,
                attrs: `data-dip-fabricate-cb="${esc(realm.id)}"`,
                disabled: hasCb || fabDays > 0 || !canAffordFab,
                tip: `Fingiert in ${days(DIPLOMACY_CONFIG.FABRICATE_CB_DURATION_TICKS)} Spieltagen einen Kriegsgrund (ab Beziehung ${DIPLOMACY_CONFIG.HOSTILE_CB_RELATION_THRESHOLD} sofort)`,
                icon: 'seal',
                title: titleHtml(
                  hasCb ? 'Kriegsgrund bereit' : fabDays > 0 ? `Fingierung läuft (${fabDays} T)` : 'Kriegsgrund fingieren',
                  `data-dip-fab-label="${esc(realm.id)}"`
                ),
                pill: `${fabCost} Gold · ${fabInstant ? 'sofort' : `${days(DIPLOMACY_CONFIG.FABRICATE_CB_DURATION_TICKS)} Tage`}`,
                extra:
                  fabDays > 0
                    ? `<span class="dip-act-progress"><span data-dip-fab-progress="${esc(realm.id)}"></span></span>`
                    : '',
              }) +
              actionBtn({
                cls: `is-war-declare ${hasCb ? 'is-just-war' : ''}`,
                attrs: `data-dip-declare-war="${esc(realm.id)}"`,
                disabled: false,
                tip: hasCb
                  ? `Gerechter Krieg gegen ${realm.name} (0 Abzug bei Volk, Senat und Nachbarn)`
                  : `Krieg gegen ${realm.name} ohne Kriegsgrund`,
                icon: 'sword',
                title: titleHtml('Krieg erklären'),
                pill: warPill,
              });
          } else if (status === 'war') {
            const peaceAttrs = (terms) => `data-dip-offer-peace="${esc(realm.id)}" data-peace-terms="${terms}"`;
            actionsHtml =
              actionBtn({
                cls: 'is-provoke',
                attrs: peaceAttrs('white_peace'),
                disabled: false,
                tip: realm.id === 'carthage' ? 'Jeder Frieden mit Karthago erzwingt 10 Jahre Waffenruhe' : `Weißer Frieden (${days(DIPLOMACY_CONFIG.WHITE_PEACE_TRUCE_TICKS)} Tage Waffenstillstand)`,
                icon: 'laurel',
                title: titleHtml('Weißer Frieden'),
                pill: realm.id === 'carthage' ? '10 Jahre Waffenruhe' : `${days(DIPLOMACY_CONFIG.WHITE_PEACE_TRUCE_TICKS)} Tage Waffenruhe`,
              }) +
              actionBtn({
                cls: 'is-fabricate',
                attrs: peaceAttrs('tribute'),
                disabled: !canTribute,
                tip: `Benötigt Kriegsstand ≥ ${DIPLOMACY_CONFIG.TRIBUTE_MIN_WAR_SCORE}`,
                icon: 'coins',
                title: titleHtml(realm.id === 'carthage' ? 'Reparationen & Inseln' : 'Tribut fordern'),
                pill: `+${DIPLOMACY_CONFIG.TRIBUTE_GOLD_PER_DAY} Gold/Tag${realm.id === 'carthage' ? ' für 1 Jahr' : ''} · Stand ≥ ${DIPLOMACY_CONFIG.TRIBUTE_MIN_WAR_SCORE}`,
              }) +
              actionBtn({
                cls: 'is-war-declare',
                attrs: peaceAttrs('subjugate'),
                disabled: !canSubjugate || (realm.id === 'carthage' && rel.warCount === 1),
                tip: `Benötigt Kriegsstand ≥ ${DIPLOMACY_CONFIG.SUBJUGATE_MIN_WAR_SCORE} oder besetzte Hauptstadt`,
                icon: 'crown',
                title: titleHtml('Zum Klientelstaat unterwerfen'),
                pill: `+${DIPLOMACY_CONFIG.SUBJUGATE_GOLD_PER_DAY} Gold/Tag · Stand ≥ ${DIPLOMACY_CONFIG.SUBJUGATE_MIN_WAR_SCORE}`,
              }) +
              (realm.id === 'carthage' && rel.warCount === 1 && !rel.africaDecree
                ? actionBtn({
                    cls: 'is-war-declare',
                    attrs: 'data-dip-africa',
                    disabled: treasury < PUNIC_CONFIG.AFRICA_DECREE_COST_GOLD,
                    tip: `Ohne Nachschub (Tross & Feldbäckerei und Flotte 3) verlieren Heere in Afrika täglich Stärke. Senat ab ${PUNIC_CONFIG.AFRICA_DECREE_SENATE_PERCENT} %`,
                    icon: 'spears',
                    title: titleHtml('Afrika-Feldzug beschließen'),
                    pill: `${PUNIC_CONFIG.AFRICA_DECREE_COST_GOLD} Gold · Senat`,
                  })
                : '') +
              actionBtn({
                cls: 'is-fabricate',
                attrs: peaceAttrs('demilitarize'),
                disabled: warScoreVal < DIPLOMACY_CONFIG.DEMILITARIZE_MIN_WAR_SCORE,
                tip: `Gegner darf ${days(DIPLOMACY_CONFIG.DEMILITARIZE_TICKS)} Tage nicht rekrutieren und keinen Krieg erklären`,
                icon: 'seal',
                title: titleHtml('Kriegsverbot auferlegen'),
                pill: `${days(DIPLOMACY_CONFIG.DEMILITARIZE_TICKS)} Tage · Stand ≥ ${DIPLOMACY_CONFIG.DEMILITARIZE_MIN_WAR_SCORE}`,
              });
          } else if (status === 'truce') {
            actionsHtml = `${banNote}
              <div class="dip-truce-note">
                Bis die Waffenruhe endet, kann niemand Krieg erklären.${
                  rel.tributePerDay > 0 ? ` Tribut: +${rel.tributePerDay} Gold/Tag.` : ''
                }
              </div>
            `;
          } else if (status === 'alliance' || status === 'client') {
            actionsHtml = actionBtn({
              cls: 'is-provoke',
              attrs: `data-dip-break-pact="${esc(realm.id)}"`,
              disabled: false,
              tip: 'Beendet den bestehenden Vertrag',
              icon: 'seal',
              title: titleHtml('Vertrag auflösen'),
              pill:
                status === 'client'
                  ? `Klientel endet${rel.tributePerDay > 0 ? ` · −${rel.tributePerDay} Gold/Tag` : ''}`
                  : 'Bündnis endet',
            });
          }

          return `
            <div class="dip-card is-${esc(status)}" data-dip-card="${esc(realm.id)}" style="--realm:${meta.color}">
              ${
                status === 'war'
                  ? `<div class="dip-metrics">
                      <div class="dip-metric-row is-warscore">
                        <span>Kriegsstand</span>
                        <strong data-dip-warscore="${esc(realm.id)}">${formatSigned(warScoreVal)}</strong>
                      </div>
                      <div class="dip-war-track"><div class="dip-war-fill" data-dip-warscore-bar="${esc(realm.id)}" style="width:${(warScoreVal + 100) / 2}%"></div></div>
                    </div>`
                  : ''
              }
              <div class="dip-action-zone">${actionsHtml}${status === 'neutral' ? '' : giftHtml}</div>
            </div>
          `;
        })
        .join('');

      // Die Völkerliste scrollt für sich und behält beim Neuaufbau ihre Stelle
      const listTop = this._bodyEl.querySelector('.dip-master')?.scrollTop || 0;
      this._bodyEl.innerHTML = `
        <div class="dip-master">${bannersHtml}</div>
        ${detailHtml}
      `;
      const list = this._bodyEl.querySelector('.dip-master');
      if (list) list.scrollTop = listTop;
    }

    // Flackerfreie In-Place-Updates für Beziehung, WarScore, Spannung & Resttage
    this._updateDiplomacyLiveValues(entries, worldTension);
  }

  /**
   * @param {Array<{ realm: { id: string }, rel: any, truceDays: number, fabDays: number, provCdDays: number, giftCdDays: number }>} entries
   * @param {number} worldTension
   */
  _updateDiplomacyLiveValues(entries, worldTension) {
    const tensionEl = this._tensionEl;
    const tensionText = `Spannung: ${worldTension} %`;
    if (tensionEl && tensionEl.textContent !== tensionText) {
      tensionEl.textContent = tensionText;
    }

    for (let i = 0; i < entries.length; i++) {
      const { realm, rel, truceDays, fabDays, provCdDays, giftCdDays } = entries[i];
      const relVal = Math.round(Number(rel.relation) || 0);
      const badgeEl = this._bodyEl.querySelector(`[data-dip-banner-badge="${realm.id}"]`);
      const badgeText = realmStatusLabel(rel, truceDays);
      if (badgeEl && badgeEl.textContent !== badgeText) badgeEl.textContent = badgeText;

      if (giftCdDays > 0) {
        const giftEl = this._bodyEl.querySelector(`[data-dip-gift-label="${realm.id}"]`);
        const giftText = giftCooldownLabel(giftCdDays);
        if (giftEl && giftEl.textContent !== giftText) giftEl.textContent = giftText;
      }

      if (fabDays > 0) {
        const fabBar = /** @type {HTMLElement | null} */ (
          this._bodyEl.querySelector(`[data-dip-fab-progress="${realm.id}"]`)
        );
        if (fabBar) {
          const left = rel.fabricatingUntilBaseTick - this._gameState.getTimeSnapshot().ticks.base;
          const done = 1 - left / DIPLOMACY_CONFIG.FABRICATE_CB_DURATION_TICKS;
          const w = `${Math.round(Math.max(0, Math.min(1, done)) * 100)}%`;
          if (fabBar.style.width !== w) fabBar.style.width = w;
        }
        const fabEl = this._bodyEl.querySelector(`[data-dip-fab-label="${realm.id}"]`);
        const fabText = `Fingierung läuft (${fabDays} T)`;
        if (fabEl && fabEl.textContent !== fabText) fabEl.textContent = fabText;
      }
      if (provCdDays > 0) {
        const provEl = this._bodyEl.querySelector(`[data-dip-prov-label="${realm.id}"]`);
        const provText = `Grenzstreit (${provCdDays} T Cooldown)`;
        if (provEl && provEl.textContent !== provText) provEl.textContent = provText;
      }

      const bannerBar = /** @type {HTMLElement | null} */ (
        this._bodyEl.querySelector(`[data-dip-banner-bar="${realm.id}"]`)
      );
      if (bannerBar) {
        const w = `${Math.max(0, Math.min(100, Math.round(((relVal + 100) / 200) * 100)))}%`;
        if (bannerBar.style.width !== w) bannerBar.style.width = w;
      }

      if (rel.status === 'war') {
        const wsEl = this._bodyEl.querySelector(`[data-dip-warscore="${realm.id}"]`);
        const warScore = Math.round(Number(rel.warScore) || 0);
        const wsText = formatSigned(warScore);
        if (wsEl && wsEl.textContent !== wsText) wsEl.textContent = wsText;
        const wsBar = /** @type {HTMLElement | null} */ (
          this._bodyEl.querySelector(`[data-dip-warscore-bar="${realm.id}"]`)
        );
        if (wsBar) {
          const w = `${(warScore + 100) / 2}%`;
          if (wsBar.style.width !== w) wsBar.style.width = w;
        }
      }
    }
  }

  /**
   * Aktualisiert Fortschrittsbalken und Resttage im Forschung-Tab direkt in-place.
   * @param {object} ctx
   */
  _updateResearchLiveValues({ research, currentTick }) {
    const active = research.active;
    if (!active) return;

    const totalTicks = Math.max(1, active.durationTicks || 10);
    const elapsedTicks = Math.max(0, currentTick - active.startedAtBaseTick);
    const pct = Math.min(100, Math.max(0, Math.round((elapsedTicks / totalTicks) * 100)));
    const remTicks = Math.max(0, active.readyAtBaseTick - currentTick);
    const remDays = Math.max(0, Math.ceil(remTicks / TIME_CONFIG.BASE_TICKS_PER_DAY));

    const remEl = this._bodyEl.querySelector('[data-research-rem]');
    const remText = `${remDays} T`;
    if (remEl && remEl.textContent !== remText) {
      remEl.textContent = remText;
    }

    const barEl = /** @type {HTMLElement | null} */ (this._bodyEl.querySelector('[data-research-progress]'));
    if (barEl) {
      const widthStr = `${pct}%`;
      if (barEl.style.width !== widthStr) {
        barEl.style.width = widthStr;
      }
    }
  }

  /** @param {string | undefined} reason */
  _reasonToGerman(reason) {
    if (reason === 'insufficient_treasury') return 'Nicht genug Gold in der Kriegskasse';
    if (reason === 'insufficient_grain') return 'Nicht genug Getreide';
    if (reason === 'max_seat_bonus') return 'Maximale Patronage-Sitze (15) erreicht';
    if (reason === 'max_senate_seats') return 'Maximale Senatsgröße (45 Sitze) erreicht';
    if (reason === 'cooldown_active') return 'Abklingzeit noch aktiv';
    if (reason === 'same_stance') return 'Diese Ausrichtung ist bereits aktiv';
    if (reason === 'senate_abolished') return 'Der Senat wurde bereits entmachtet';
    if (reason === 'no_personal_unit') return 'Mindestens 1 eigene Klientel-Armee erforderlich';
    if (reason === 'requirements_not_met') return 'Benötigt ≥ 120 Gold oder ≥ 80 % Militaristen';
    if (reason === 'already_autocracy') return 'Das Prinzipat ist bereits ausgerufen';
    return 'Aktion derzeit nicht möglich';
  }

  /**
   * @param {ReturnType<typeof computeCuriaSeats>} curia
   */
  _buildSemicircleSvg(curia) {
    let seatsHtml = '';
    for (const { key, name } of FACTION_META) {
      const { coin, color } = PARTY_COINS[key];
      const positions = SEAT_LAYOUT[key];
      const statuses = curia.blocks[key].seats;
      for (let i = 0; i < positions.length; i++) {
        const st = statuses[i] || 'undecided';
        // Farbe = Partei, Zeichen = Haltung: volle Münze, leerer Ring, Kreuz
        seatsHtml += `
          <g class="sitz is-${st}" style="--partei:${color}" transform="translate(${positions[i][0]} ${positions[i][1]})">
            <title>${name}: ${SEAT_STATUS_LABELS[st]}</title>
            <circle class="muenze" r="9.5" fill="url(#muenze-${coin})"/><circle class="rand" r="8.6"/>
            ${st === 'opposition' ? '<path class="kreuz" d="M-3.4-3.4 3.4 3.4M3.4-3.4-3.4 3.4"/>' : ''}
          </g>`;
      }
    }

    const adlectioSeats = Math.min(curia.adlectioSeats || 0, ADLECTIO_LAYOUT.length);
    for (let i = 0; i < adlectioSeats; i++) {
      const [x, y] = ADLECTIO_LAYOUT[i];
      seatsHtml += `
          <g class="sitz is-adlectio" transform="translate(${x} ${y})"><title>Adlectio: Loyaler Senator</title><circle r="6.4"/></g>`;
    }

    return `
      <svg class="curia-svg" viewBox="0 0 460 220" role="img" aria-label="Curia Iulia mit ${curia.totalSeats} Senatssitzen, nach Parteien geordnet">
        <text x="62" y="66" text-anchor="middle">Optimaten</text>
        <text x="230" y="44" text-anchor="middle">Populares</text>
        <text x="398" y="66" text-anchor="middle">Militaristen</text>
        <g class="sitze">${seatsHtml}</g>
      </svg>
    `;
  }
}
