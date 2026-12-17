// @ts-check

import { TIME_CONFIG } from '../time/timeConfig.js';
import { LAND_CLASSES, RECRUITMENT_CATALOG, SHIP_CLASSES } from '../units/unitTypes.js';
import {
  CURIA_CONFIG,
  computeCuriaSeats,
  computeMilitaryUpkeep,
  computeBudgetVoteChance,
  ensureCuriaPolitics,
  isSenateSupplyBlockaded,
} from '../gameplay/politicsModule.js';
import {
  BUILDINGS_CATALOG,
  ensureCityBuildings,
  getCityRecruitTicks,
} from '../gameplay/buildingsModule.js';

const SHIP_RECRUIT_ORDER = /** @type {const} */ (['transport', 'liburna', 'trireme', 'quinquereme']);
const LAND_RECRUIT_ORDER = /** @type {const} */ (['centuria', 'cohors', 'legio']);

const SEMICIRCLE_ROWS = Object.freeze([
  { radius: 88, count: 8, split: [3, 2, 3], dotR: 7.2 },
  { radius: 122, count: 10, split: [3, 4, 3], dotR: 7.2 },
  { radius: 156, count: 12, split: [4, 4, 4], dotR: 7.2 },
]);

const SVG_CX = 230;
const SVG_CY = 200;

const SEAT_LAYOUT = (() => {
  /** @type {Record<'optimates' | 'populares' | 'militarists', Array<{ x: number, y: number, r: number }>>} */
  const byBlock = { optimates: [], populares: [], militarists: [] };
  const keys = /** @type {const} */ (['optimates', 'populares', 'militarists']);

  for (let rIdx = 0; rIdx < SEMICIRCLE_ROWS.length; rIdx++) {
    const row = SEMICIRCLE_ROWS[rIdx];
    const startDeg = 171;
    const endDeg = 9;
    const stepDeg = (startDeg - endDeg) / (row.count - 1);

    let cursor = 0;
    for (let b = 0; b < 3; b++) {
      const n = row.split[b];
      const blockKey = keys[b];
      for (let k = 0; k < n; k++) {
        const deg = startDeg - cursor * stepDeg;
        const rad = (deg * Math.PI) / 180;
        const x = Number((SVG_CX + Math.cos(rad) * row.radius).toFixed(1));
        const y = Number((SVG_CY - Math.sin(rad) * row.radius).toFixed(1));
        byBlock[blockKey].push({ x, y, r: row.dotR });
        cursor += 1;
      }
    }
  }
  return byBlock;
})();

const FACTION_META = Object.freeze([
  { key: /** @type {const} */ ('optimates'), name: 'Optimaten', subtitle: 'Tradition & Senatsrechte' },
  { key: /** @type {const} */ ('populares'), name: 'Populares', subtitle: 'Getreide & Volk' },
  { key: /** @type {const} */ ('militarists'), name: 'Militaristen', subtitle: 'Siege & Armee' },
]);

const TAB_HEADER_META = Object.freeze({
  army: { title: 'Armee & Rekrutierung' },
  build: { title: 'Bauwesen & Provinzen' },
  senate: { title: 'Senat — Curia Iulia' },
  research: { title: 'Forschung & Doktrinen' },
});

/**
 * @param {string} str
 */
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
 *
 * Inhalte der 4 Piktogramm-Tabs:
 * - 'army'     : Aktive Legionen/Flottillen (Auswahl, Zentrieren, Klientel-Bindung) + Aushebung & Werft
 * - 'senate'   : Curia Iulia (30 Senatoren im Halbkreis, Fraktionen, Unterwandern & Entmachten)
 * - 'build'    : Vorbereitetes Bauwesen-Fenster (bewusst noch leer)
 * - 'research' : Vorbereitetes Forschungs-Fenster (bewusst noch leer)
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
   */
  constructor({
    root,
    gameState,
    unitsModule,
    recruitmentModule,
    unitInput,
    commandDispatcher,
    eventBus,
  }) {
    this._root = root;
    this._titleEl = /** @type {HTMLElement} */ (root.querySelector('[data-drawer-title]'));
    this._goldEl = /** @type {HTMLElement | null} */ (root.querySelector('[data-drawer-gold]'));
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

    /** @type {'army' | 'build' | 'senate' | 'research' | null} */
    this._activeTab = null;
    /** @type {'land' | 'sea'} */
    this._armySubTab = 'land';
    this._lastRenderKey = '';

    /** @type {string | null} */
    this._selectedCityId = null;
    /** @type {string | null} */
    this._selectedPortId = null;
    /** @type {string} */
    this._selectedBuildCityId = 'rome';
    this._buildSubTab = 'provinces';
    this._researchSubTab = 'military';
    /** @type {'optimates' | 'populares' | 'militarists' | null} */
    this._selectedSpeechTone = null;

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

  _bindEvents() {
    this._closeBtn.addEventListener('click', () => this.close());

    for (const btn of this._tabButtons) {
      btn.addEventListener('click', () => {
        const tab = /** @type {'army' | 'build' | 'senate' | 'research'} */ (btn.dataset.drawerTab);
        this.toggle(tab);
        btn.blur();
      });
    }

    for (const btn of this._armySubTabButtons) {
      btn.addEventListener('click', () => {
        const sub = /** @type {'land' | 'sea'} */ (btn.dataset.armySubtab);
        if (sub !== 'land' && sub !== 'sea') return;
        if (this._armySubTab !== sub) {
          this._armySubTab = sub;
          this._syncArmyFolderTabs();
          this._render(true);
        }
        btn.blur();
      });
    }

    window.addEventListener('keydown', (e) => {
      if (this._activeTab !== null && e.key === 'Escape') {
        e.stopPropagation();
        this.close();
      }
    });

    const forceRefresh = () => {
      if (this._activeTab !== null) {
        this._render(true);
      }
    };

    this._eventBus.on('politics:curiaUpdated', forceRefresh);
    this._eventBus.on('politics:stanceChanged', forceRefresh);
    this._eventBus.on('politics:speechGiven', forceRefresh);
    this._eventBus.on('politics:budgetVoteResolved', forceRefresh);
    this._eventBus.on('politics:senateExpanded', forceRefresh);
    this._eventBus.on('politics:crisisResolved', forceRefresh);
    this._eventBus.on('transports:changed', forceRefresh);
    this._eventBus.on('recruitment:queued', forceRefresh);
    this._eventBus.on('recruitment:completed', forceRefresh);
    this._eventBus.on('recruitment:cancelled', forceRefresh);
    this._eventBus.on('shipyard:queued', forceRefresh);
    this._eventBus.on('shipyard:completed', forceRefresh);
    this._eventBus.on('barracks:queued', forceRefresh);
    this._eventBus.on('barracks:completed', forceRefresh);
    this._eventBus.on('buildings:queued', forceRefresh);
    this._eventBus.on('buildings:completed', forceRefresh);
    this._eventBus.on('heroes:unlocked', forceRefresh);
    this._eventBus.on('heroes:assigned', forceRefresh);
    this._eventBus.on('heroes:unassigned', forceRefresh);
    this._eventBus.on('units:spawned', forceRefresh);
    this._eventBus.on('units:removed', forceRefresh);
    this._eventBus.on('units:selectionChanged', forceRefresh);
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
    this._activeTab = tab;
    if (tab === 'army') {
      this._armySubTab = 'land';
    }
    this._root.hidden = false;
    this._root.setAttribute('aria-hidden', 'false');
    this._root.classList.toggle('is-senate-tab', tab === 'senate');
    this._root.classList.toggle('is-build-tab', tab === 'build');
    this._syncTabButtons();
    this._syncArmyFolderTabs();
    this._render(true);
  }

  close() {
    if (this._activeTab === null) return;
    this._activeTab = null;
    this._lastRenderKey = '';
    this._root.hidden = true;
    this._root.setAttribute('aria-hidden', 'true');
    this._root.classList.remove('has-folder-tabs', 'is-senate-tab', 'is-build-tab');
    if (this._folderTabsEl) this._folderTabsEl.hidden = true;
    if (this._goldEl) this._goldEl.hidden = true;
    this._syncTabButtons();
  }

  update() {
    if (this._activeTab !== null) {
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
    const isBuild = this._activeTab === 'build';
    this._root.classList.toggle('has-folder-tabs', isArmy);
    if (this._folderTabsEl) {
      this._folderTabsEl.hidden = !isArmy;
    }
    if (this._goldEl) {
      this._goldEl.hidden = !(isArmy || isBuild);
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

    if (this._activeTab === 'army') {
      this._renderArmyTab(force);
    } else if (this._activeTab === 'senate') {
      this._renderSenateTab(force);
    } else if (this._activeTab === 'build') {
      this._renderBuildTab(force);
    } else if (this._activeTab === 'research') {
      this._renderResearchTab(force);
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
      const prevId = activeBarracksByCity.get(cid);
      if (prevId === undefined) {
        activeBarracksByCity.set(cid, o.id);
      }
    }

    const tabQueue = isSeaTab
      ? [
          ...queue
            .filter((o) => o.kind !== 'legion')
            .map((o) => ({
              id: o.id,
              isShipyard: false,
              isBarracks: false,
              isActive: true,
              allegiance: 'senate',
              label: o.label,
              locationName: o.kind === 'transport' ? 'Fähren-Pool' : o.locationName,
              costGold: o.costGold,
              buildTicks: Math.max(1, o.readyAtBaseTick - o.startedAtBaseTick),
              startedAtBaseTick: o.startedAtBaseTick,
              readyAtBaseTick: o.readyAtBaseTick,
            })),
          ...shipyardQueue.map((o) => ({
            id: o.id,
            isShipyard: true,
            isBarracks: false,
            isActive: true,
            allegiance: 'senate',
            label: o.label || SHIP_CLASSES[o.shipClass]?.label || o.shipClass,
            locationName: o.portName || o.portId || 'Ostia',
            costGold: o.buildCost,
            buildTicks: o.buildTicks || Math.max(1, o.readyAtBaseTick - o.startedAtBaseTick),
            startedAtBaseTick: o.startedAtBaseTick,
            readyAtBaseTick: o.readyAtBaseTick,
          })),
        ].sort((a, b) => a.readyAtBaseTick - b.readyAtBaseTick)
      : [
          ...barracksQueue.map((o) => {
            const cid = o.resolvedCityId || o.cityId || 'rome';
            const buildTicks = o.buildTicks || LAND_CLASSES[o.landClass]?.buildTicks || 30;
            return {
              id: o.id,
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

    if (this._goldEl) {
      this._goldEl.textContent = `${treasury} Gold`;
    }

    const selectedCityObj =
      this._selectedCityId && this._gameState?.map?.cities
        ? this._gameState.map.cities[this._selectedCityId] || null
        : null;
    const selectedCityCastraLevel = selectedCityObj?.buildings?.castra || 0;

    let key = `army:${subTab}|${treasury}|${curia.loyalSeats}|${politics?.senateMode || 'republic'}|${blockaded ? 1 : 0}|${pool.available}/${pool.inUse}/${pool.total}|${this._selectedCityId}:c${selectedCityCastraLevel}|${this._selectedPortId}|sel:${selectedIds.join(',')}|`;
    for (let i = 0; i < tabUnits.length; i++) {
      const u = tabUnits[i];
      key += `${u.id}:${u.hp}:${u.maxHp}:${u.shipClass || ''}:${u.landClass || ''}:${u.shipCount || 0}:${u.state}:${u.combatState}:${u.allegiance}:${u.isEmbarked ? 1 : 0}:${u.embarkReadyAtTick}:${u.heroId || ''}|`;
    }
    for (let i = 0; i < tabQueue.length; i++) {
      const o = tabQueue[i];
      key += `${o.isBarracks ? 'b' : o.isShipyard ? 's' : 'q'}${o.id}:${Math.max(0, o.readyAtBaseTick - currentTick)}|`;
    }

    if (!force && key === this._lastRenderKey) return;
    this._lastRenderKey = key;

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
                ? `${shipSpec?.label || 'Flotte'} · ${u.shipCount || 1}`
                : u.isEmbarked
                  ? `${landSpec?.label || 'Legion'} · Fähre`
                  : landSpec?.label || 'Legion';
              const isPersonal = u.allegiance === 'personal';
              const upkeepGold = u.upkeepPerDay || (isSea ? shipSpec?.upkeepPerDay : landSpec?.upkeepPerDay) || 0;
              const mandateLabel = isPersonal
                ? `Klientel (${upkeepGold}G/T)`
                : blockaded
                  ? 'Senat (Blockiert!)'
                  : 'Mandat: Senat';
              const canBind = !isPersonal && treasury >= CURIA_CONFIG.BIND_UNIT_COST;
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
                        <span class="drawer-domain-pill ${isSea || u.isEmbarked ? 'is-sea' : 'is-land'}">${esc(typeBadge)}</span>
                      </span>
                    </div>
                    <div class="drawer-unit-meta">
                      <span>${esc(formatUnitState(u))}</span>
                      <span class="mono">${u.hp}/${u.maxHp} HP</span>
                      <span class="drawer-mandate ${isPersonal ? 'is-personal' : blockaded ? 'is-danger' : ''}">${mandateLabel}</span>
                    </div>
                  </button>
                  ${
                    !isPersonal
                      ? `<div class="drawer-unit-actions">
                          <button
                            type="button"
                            class="btn btn-imperial btn-xs"
                            data-bind-unit="${u.id}"
                            ${canBind ? '' : 'disabled'}
                            title="Einheit für ${CURIA_CONFIG.BIND_UNIT_COST} Gold persönlich an dich binden"
                          >
                            An mich binden (${CURIA_CONFIG.BIND_UNIT_COST} Gold)
                          </button>
                        </div>`
                      : ''
                  }
                </article>
              `;
            })
            .join('');

    const { cities: rawCities, ports } = this._recruitmentModule
      ? this._recruitmentModule.getAvailableLocations('rome')
      : { cities: [], ports: [] };
    const cities = rawCities.filter((c) => !c.razed);
    if (!this._selectedCityId || !cities.some((c) => c.id === this._selectedCityId)) {
      const romeCity = cities.find((c) => c.id === 'rome');
      this._selectedCityId = romeCity ? romeCity.id : cities[0]?.id || 'rome';
    }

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

    const recruitCardsHtml = isSeaTab
      ? SHIP_RECRUIT_ORDER.map((id) => RECRUITMENT_CATALOG[id])
          .map((item) => {
            const isWarship = item.kind === 'fleet' && item.shipClass && SHIP_CLASSES[item.shipClass];
            const shipSpec = isWarship ? SHIP_CLASSES[item.shipClass] : null;
            const costGold = shipSpec ? shipSpec.buildCost : item.costGold;
            const buildDays = shipSpec
              ? Math.round(shipSpec.buildTicks / TIME_CONFIG.BASE_TICKS_PER_DAY)
              : item.buildDays;
            const canAfford = treasury >= costGold;
            const isTransport = item.kind === 'transport';
            const tag = isTransport ? 'Fähren-Pool' : 'Werft';
            const roleLine = shipSpec
              ? `${shipSpec.role} · Tempo ${shipSpec.speedTilesPerDay.toFixed(1)} · Sicht ${shipSpec.visionRadius} · Angr. ${shipSpec.attack}`
              : '';
            const tooltipText = shipSpec
              ? `${shipSpec.label} (${shipSpec.role}): ${shipSpec.maxHp} HP, ${shipSpec.attack} Angr., Tempo ${shipSpec.speedTilesPerDay.toFixed(1)}, Sicht ${shipSpec.visionRadius}, Unterhalt ${shipSpec.upkeepPerDay} Gold/T`
              : item.description;

            return `
              <div class="drawer-recruit-row ${isTransport ? 'is-transport' : ''}" title="${esc(tooltipText)}">
                <div class="drawer-recruit-info">
                  <div class="drawer-recruit-head">
                    <strong>${esc(item.label)}</strong>
                    <span class="drawer-recruit-tag">${tag}</span>
                  </div>
                  <div class="drawer-recruit-sub">${costGold} Gold · ${buildDays} Tage</div>
                  ${roleLine ? `<div class="drawer-recruit-sub">${esc(roleLine)}</div>` : ''}
                </div>
                <button
                  type="button"
                  class="btn ${isTransport ? 'btn-primary' : 'btn-secondary'} btn-xs"
                  data-drawer-recruit="${esc(item.id)}"
                  ${canAfford ? '' : 'disabled'}
                >
                  Bauen
                </button>
              </div>
            `;
          })
          .join('')
      : LAND_RECRUIT_ORDER.map((classKey) => {
          const spec = LAND_CLASSES[classKey];
          const effectiveTicks = getCityRecruitTicks(
            this._gameState,
            this._selectedCityId || 'rome',
            spec.buildTicks
          );
          const effectiveDaysRaw = effectiveTicks / TIME_CONFIG.BASE_TICKS_PER_DAY;
          const buildDaysText = Number.isInteger(effectiveDaysRaw)
            ? String(effectiveDaysRaw)
            : effectiveDaysRaw.toFixed(1).replace('.', ',');
          const hasCastraBonus = selectedCityCastraLevel > 0 && effectiveTicks < spec.buildTicks;
          const buildDaysHtml = hasCastraBonus
            ? `<span class="drawer-castra-bonus" title="Kaserne Stufe ${selectedCityCastraLevel}: −${Math.round(selectedCityCastraLevel * 15)} % Aushebungszeit">${buildDaysText} Tage</span>`
            : `${buildDaysText} Tage`;
          const needsMandate =
            spec.requiresMandate &&
            politics?.senateMode === 'republic' &&
            curia.loyalSeats < 16;
          const canAffordSenate = !needsMandate && treasury >= spec.buildCost;
          const personalCost = spec.buildCost + 40;
          const canAffordPersonal = treasury >= personalCost;
          const statsLine = `Tempo ${spec.speedTilesPerDay.toFixed(1)} · Sicht ${spec.visionRadius} · ${spec.maxHp} HP · ${spec.attack} Angr.`;
          const econLine = `${spec.buildCost} Gold · ${buildDaysHtml} · Unterhalt ${spec.upkeepPerDay}G &amp; ${spec.upkeepGrainPerDay} Getr.`;
          const tooltipText = `${spec.label} (${spec.role}): ${spec.maxHp} HP, ${spec.attack} Angr., Tempo ${spec.speedTilesPerDay.toFixed(1)}, Sicht ${spec.visionRadius}, Bauzeit ${buildDaysText} Tage, Unterhalt ${spec.upkeepPerDay} Gold & ${spec.upkeepGrainPerDay} Getreide/Tag`;

          return `
            <div class="drawer-recruit-row drawer-recruit-land ${needsMandate ? 'is-mandate-blocked' : ''}" title="${esc(tooltipText)}">
              <div class="drawer-recruit-main">
                <div class="drawer-recruit-info">
                  <div class="drawer-recruit-head">
                    <strong>${esc(spec.label)}</strong>
                    <span class="drawer-recruit-tag">${esc(spec.role)}</span>
                  </div>
                  <div class="drawer-recruit-sub">${econLine}</div>
                  <div class="drawer-recruit-sub drawer-recruit-stats">${statsLine}</div>
                </div>
                <button
                  type="button"
                  class="btn btn-secondary btn-xs"
                  data-drawer-recruit-land="${esc(spec.key)}"
                  data-allegiance="senate"
                  ${canAffordSenate ? '' : 'disabled'}
                  title="${
                    needsMandate
                      ? `Senatsmehrheit erforderlich (aktuell ${curia.loyalSeats}/16 loyale Sitze)`
                      : `${spec.label} im Senatsmandat ausheben (${spec.buildCost} Gold)`
                  }"
                >
                  ${needsMandate ? 'Senatsmehrheit nötig' : 'Ausheben'}
                </button>
              </div>
              ${
                needsMandate
                  ? `<div class="drawer-recruit-clientele">
                      <button
                        type="button"
                        class="btn btn-imperial btn-xs drawer-clientele-btn"
                        data-drawer-recruit-land="${esc(spec.key)}"
                        data-allegiance="personal"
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

    const emptyQueueText = isSeaTab
      ? 'Keine laufenden Bauaufträge.'
      : 'Keine laufenden Aushebungsaufträge.';

    const queueHtml =
      tabQueue.length === 0
        ? `<div class="drawer-empty-inline">${emptyQueueText}</div>`
        : tabQueue
            .map((order) => {
              const totalTicks = Math.max(1, order.buildTicks || order.readyAtBaseTick - order.startedAtBaseTick);
              const elapsedTicks = order.isActive ? Math.max(0, currentTick - order.startedAtBaseTick) : 0;
              const pct = order.isActive
                ? Math.min(100, Math.max(0, Math.round((elapsedTicks / totalTicks) * 100)))
                : 0;
              const remTicks = Math.max(0, order.readyAtBaseTick - currentTick);
              const remDaysLabel = order.isBarracks
                ? `${Math.max(0, Math.ceil(remTicks / TIME_CONFIG.BASE_TICKS_PER_DAY))} T`
                : `${(remTicks / TIME_CONFIG.BASE_TICKS_PER_DAY).toFixed(1).replace('.', ',')} T`;
              const allegianceBadge =
                order.allegiance === 'personal'
                  ? ' <span class="drawer-queue-personal">Klientel</span>'
                  : '';

              return `
                <div class="drawer-queue-item ${order.isActive ? 'is-active' : 'is-queued'}">
                  <div class="drawer-queue-main">
                    <div class="drawer-queue-top">
                      <strong>${esc(order.label)}${allegianceBadge}</strong>
                      <span>${esc(order.locationName)} · ${remDaysLabel}</span>
                    </div>
                    <div class="drawer-progress-track">
                      <div class="drawer-progress-fill" style="width:${pct}%"></div>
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

    if (isSeaTab) {
      this._bodyEl.innerHTML = `
        <section class="drawer-section">
          <div class="drawer-section-head">
            <h3>Aktive Flotten (${tabUnits.length})</h3>
          </div>
          <div class="drawer-units-list">${unitCardsHtml}</div>
        </section>

        <section class="drawer-section">
          <div class="drawer-section-head">
            <h3>Werft &amp; Fähren</h3>
            <span class="mono">Fähren: ${pool.available}/${pool.total} frei</span>
          </div>
          <div class="drawer-ferry-strip">
            <div><span>Frei</span><strong class="mono">${pool.available}</strong></div>
            <div><span>Im Einsatz</span><strong class="mono">${pool.inUse}</strong></div>
            <div><span>Gesamt</span><strong class="mono">${pool.total}</strong></div>
          </div>
          <div class="drawer-loc-grid is-single">
            <label class="drawer-loc-field">
              <span>Werft-Hafen</span>
              <select id="drawer-port-select" class="drawer-select">${portOptions}</select>
            </label>
          </div>
          <div class="drawer-recruit-list">${recruitCardsHtml}</div>
        </section>

        <section class="drawer-section">
          <div class="drawer-section-head">
            <h3>Werft-Warteschlange (${tabQueue.length})</h3>
          </div>
          <div class="drawer-queue-list">${queueHtml}</div>
        </section>
      `;
    } else {
      const citySelectorHtml =
        cities.length > 1
          ? `<div class="drawer-loc-grid is-single">
              <label class="drawer-loc-field">
                <span>Aushebungs-Stadt</span>
                <select id="drawer-city-select" class="drawer-select">${cityOptions}</select>
              </label>
            </div>`
          : '';

      this._bodyEl.innerHTML = `
        <section class="drawer-section">
          <div class="drawer-section-head">
            <h3>Aktive Landeinheiten (${tabUnits.length})</h3>
          </div>
          <div class="drawer-units-list">${unitCardsHtml}</div>
        </section>

        <section class="drawer-section">
          <div class="drawer-section-head">
            <h3>Aushebung</h3>
          </div>
          ${citySelectorHtml}
          <div class="drawer-recruit-list">${recruitCardsHtml}</div>
        </section>

        <section class="drawer-section">
          <div class="drawer-section-head">
            <h3>Aushebungs-Warteschlange (${tabQueue.length})</h3>
          </div>
          <div class="drawer-queue-list">${queueHtml}</div>
        </section>
      `;
    }

    this._bindArmyInteractions();
  }

  _bindArmyInteractions() {
    this._bodyEl.querySelectorAll('[data-focus-unit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-focus-unit'));
        if (!Number.isFinite(id) || !this._unitInput) return;
        this._unitInput.selectUnit(id);
        this._unitInput.centerOnSelectedUnit();
      });
    });

    this._bodyEl.querySelectorAll('[data-bind-unit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.getAttribute('data-bind-unit'));
        if (!Number.isFinite(id) || !this._dispatcher) return;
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
        this._render(true);
      });
    });

    const portSel = /** @type {HTMLSelectElement | null} */ (
      this._bodyEl.querySelector('#drawer-port-select')
    );
    if (portSel) {
      portSel.addEventListener('change', () => {
        this._selectedPortId = portSel.value || null;
      });
    }

    const citySel = /** @type {HTMLSelectElement | null} */ (
      this._bodyEl.querySelector('#drawer-city-select')
    );
    if (citySel) {
      citySel.addEventListener('change', () => {
        this._selectedCityId = citySel.value || null;
      });
    }

    this._bodyEl.querySelectorAll('[data-drawer-recruit-land]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const landClass = btn.getAttribute('data-drawer-recruit-land');
        const allegiance = btn.getAttribute('data-allegiance') === 'personal' ? 'personal' : 'senate';
        if (!landClass || !this._dispatcher) return;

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
        this._render(true);
      });
    });

    this._bodyEl.querySelectorAll('[data-drawer-recruit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const itemId = btn.getAttribute('data-drawer-recruit');
        if (!itemId || !this._dispatcher) return;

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
          this._render(true);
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
        this._render(true);
      });
    });

    this._bodyEl.querySelectorAll('[data-drawer-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const orderId = Number(btn.getAttribute('data-drawer-cancel'));
        if (!Number.isFinite(orderId) || !this._dispatcher) return;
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
        this._render(true);
      });
    });
  }

  /**
   * Tab 2: Senat — Curia Iulia (Zweigeteiltes Flex-Layout: fixierter Halbkreis oben,
   * scrollbare Budget-/Stance-/Fraktions-/Entscheidungs-Sektion unten).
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

    const militaryUpkeep = computeMilitaryUpkeep(this._gameState, 'rome');
    const voteEval = computeBudgetVoteChance(this._gameState, 'rome');

    const key = [
      'senate-v2',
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

    // Scroll-Position des unteren Bereichs beim Re-Render erhalten
    const prevScrollEl = this._bodyEl.querySelector('.senate-scroll-body');
    const prevScrollTop = prevScrollEl ? prevScrollEl.scrollTop : 0;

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

    // 1) Militär-Unterhaltsrahmen oder Freier Goldtopf
    const budgetPct = budgetCap > 0 ? Math.min(100, Math.round((militaryUpkeep / budgetCap) * 100)) : 100;
    const budgetBlockHtml = isAutocracy
      ? `
        <div class="senate-free-treasury-plaque">
          <div class="senate-plaque-head">
            <span class="senate-plaque-crown" aria-hidden="true">✦</span>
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
            <span class="senate-card-title">Militär-Unterhaltsrahmen</span>
            <span class="mono senate-budget-val ${excessUpkeep > 0 ? 'is-warn' : ''}">${militaryUpkeep} / ${budgetCap} Gold/Tag</span>
          </div>
          <div class="senate-meter-track">
            <div class="senate-meter-fill ${excessUpkeep > 0 ? 'is-danger' : 'is-gold'}" style="width:${budgetPct}%"></div>
          </div>
          ${
            politics.stance === 'militarists'
              ? '<div class="senate-micro-note">Militaristen-Ausrichtung aktiv: −15 % Truppen-Unterhalt eingerechnet.</div>'
              : ''
          }
          ${
            excessUpkeep > 0
              ? `<div class="senate-budget-alert">Budget überzogen (+${excessUpkeep}): Straf-Sold aktiv (${effectiveDailyCost} Gold/Tag) · Senat unruhig (Loyalisten unbeeindruckt).</div>`
              : ''
          }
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

    // 3) Wahrscheinlichkeitsbalken + Faktor-Aufschlüsselung (nur bei aktivem Senat)
    const fmtDelta = (n) => (n > 0 ? `+${n}%` : `${n}%`);
    const bd = voteEval.breakdown;
    const voteChanceTone = voteEval.chance >= 65 ? 'is-good' : voteEval.chance >= 40 ? 'is-mid' : 'is-low';
    const voteMeterHtml = isAutocracy
      ? ''
      : `
        <div class="senate-card">
          <div class="senate-card-head">
            <span class="senate-card-title">Budget-Abstimmung · Erfolgschance</span>
            <strong class="mono senate-chance-val ${voteChanceTone}">${voteEval.chance}%</strong>
          </div>
          <div class="senate-meter-track">
            <div class="senate-meter-fill ${voteChanceTone}" style="width:${voteEval.chance}%"></div>
          </div>
          <div class="senate-breakdown-grid">
            <span>Senat-Basis <b class="mono">${fmtDelta(bd.senateBase)}</b></span>
            <span>Weltspannung <b class="mono ${bd.worldTension > 0 ? 'is-pos' : ''}">${fmtDelta(bd.worldTension)}</b></span>
            <span>Ausrichtung <b class="mono ${bd.stanceBonus > 0 ? 'is-pos' : ''}">${fmtDelta(bd.stanceBonus)}</b></span>
            <span>Rede-Bonus <b class="mono ${bd.speechBonus > 0 ? 'is-pos' : ''}">${fmtDelta(bd.speechBonus)}</b></span>
            <span>Innenpolitik <b class="mono ${bd.domesticPenalty < 0 ? 'is-neg' : ''}">${fmtDelta(bd.domesticPenalty)}</b></span>
          </div>
        </div>
      `;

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
    const canVote = !isAutocracy && voteCdDays === 0;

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

    const senateOnlyActionsHtml = isAutocracy
      ? ''
      : `
        <div class="senate-speech-box">
          <div class="drawer-action-head">
            <strong>Rede halten (Oratio)</strong>
            <span class="drawer-cost-pill">${speechCdDays > 0 ? `Cooldown ${speechCdDays}T` : `${CURIA_CONFIG.SPEECH_COST} Gold`}</span>
          </div>
          <div class="senate-tone-row" role="group" aria-label="Rede-Tonart">${speechToneButtonsHtml}</div>
          <button type="button" class="senate-inline-cta" data-drawer-speech ${canSpeech ? '' : 'disabled'}>
            Oratio halten (+${speechMatchBonus}% Abstimmung · +4 Fraktion)
          </button>
        </div>

        <button type="button" class="drawer-action-card is-gold-cta" data-drawer-vote ${canVote ? '' : 'disabled'}>
          <div class="drawer-action-head">
            <strong>Abstimmung einberufen (+${CURIA_CONFIG.VOTE_DEFAULT_INCREMENT} Gold/Tag)</strong>
            <span class="drawer-cost-pill">${voteCdDays > 0 ? `Cooldown ${voteCdDays}T` : `${voteEval.chance}% Chance`}</span>
          </div>
          <span class="drawer-action-desc">Erhöht den Militär-Unterhaltsrahmen bei Erfolg; Ablehnung kostet −4 Senatszustimmung.</span>
        </button>

        <div class="senate-power-group">
          <div class="senate-group-label">Machtausbau im Senat · Trade-off</div>
          <button type="button" class="drawer-action-card" data-drawer-subvert ${canSubvert ? '' : 'disabled'}>
            <div class="drawer-action-head">
              <strong>Senatssitz unterwandern</strong>
              <span class="drawer-cost-pill">${CURIA_CONFIG.SUBVERT_SENATE_COST} Gold</span>
            </div>
            <span class="drawer-action-desc">Günstig pro Sitz: +1 Gefolgsmann (Optimaten −8, ohne Cooldown).</span>
          </button>

          <button type="button" class="drawer-action-card is-adlectio" data-drawer-adlectio ${canAdlectio ? '' : 'disabled'}>
            <div class="drawer-action-head">
              <strong>Senat erweitern (Adlectio · +3 Sitze)</strong>
              <span class="drawer-cost-pill">${adlectioAtCap ? 'Max. 45 Sitze' : adlectioCdDays > 0 ? `Cooldown ${adlectioCdDays}T` : `${adlectioCost} Gold`}</span>
            </div>
            <span class="drawer-action-desc">Sofort +3 loyale Sitze (${curia.totalSeats}/${CURIA_CONFIG.ADLECTIO_MAX_TOTAL_SEATS}), aber provokant: Optimaten −12 & steigende Kosten.</span>
          </button>
        </div>
      `;

    this._bodyEl.innerHTML = `
      <div class="senate-fixed-top">
        <div class="drawer-senate-banner" data-tone="${statusTone}">
          <strong>${curia.loyalSeats} / ${curia.totalSeats} Loyale Senatoren</strong>
          <span>${statusText}</span>
        </div>

        <div class="drawer-senate-pills">
          <span>Kasse: <strong class="mono">${politics.treasury} Gold</strong>${effectiveDailyCost > 0 ? ` (−${effectiveDailyCost}/T)` : ''}</span>
          <span>Truppen: <strong>${senateUnits}</strong> Senat · <strong>${personalUnits}</strong> Klientel</span>
        </div>

        <div class="drawer-curia-chamber">
          ${this._buildSemicircleSvg(curia)}
          <div class="drawer-curia-legend">
            <span><i class="legend-dot is-loyal"></i> Loyal (<b>${curia.loyalSeats}</b>)</span>
            <span><i class="legend-dot is-undecided"></i> Unent. (<b>${curia.undecidedSeats}</b>)</span>
            <span><i class="legend-dot is-opposition"></i> Opp. (<b>${curia.oppositionSeats}</b>)</span>
            <span class="mono">+${curia.seatBonus}/${CURIA_CONFIG.MAX_SEAT_BONUS}${curia.adlectioSeats > 0 ? ` · +${curia.adlectioSeats} Adl.` : ''}</span>
          </div>
        </div>
      </div>

      <div class="senate-scroll-body">
        ${budgetBlockHtml}

        <div class="senate-card">
          <div class="senate-card-head">
            <span class="senate-card-title">Politische Ausrichtung</span>
            <span class="mono senate-cd-tag">${stanceCdDays > 0 ? `Wechsel in ${stanceCdDays}T` : 'Bereit'}</span>
          </div>
          <div class="senate-stance-grid">${stanceCardsHtml}</div>
        </div>

        ${voteMeterHtml}

        <div class="drawer-factions-stack">${factionsHtml}</div>

        <div class="drawer-senate-actions">
          ${senateOnlyActionsHtml}

          <button type="button" class="drawer-action-card is-imperial" data-drawer-abolish ${canAbolish ? '' : 'disabled'}>
            <div class="drawer-action-head">
              <strong>Senat entmachten</strong>
              <span class="drawer-cost-pill">${abolishReq}</span>
            </div>
            <span class="drawer-action-desc">Ruft das Prinzipat aus — schaltet den Freien Goldtopf frei, löst jedoch eine Krise aus.</span>
          </button>
        </div>
      </div>
    `;

    // Scroll-Position wiederherstellen
    const nextScrollEl = this._bodyEl.querySelector('.senate-scroll-body');
    if (nextScrollEl && prevScrollTop > 0) {
      nextScrollEl.scrollTop = prevScrollTop;
    }

    // Event-Listener binden (alle strikt über CommandDispatcher!)
    this._bodyEl.querySelectorAll('[data-stance-select]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this._dispatcher) return;
        const stance = /** @type {'optimates' | 'populares' | 'militarists'} */ (
          btn.getAttribute('data-stance-select')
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
        this._render(true);
      });
    });

    this._bodyEl.querySelectorAll('[data-speech-tone]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tone = /** @type {'optimates' | 'populares' | 'militarists'} */ (
          btn.getAttribute('data-speech-tone')
        );
        if (tone && tone !== this._selectedSpeechTone) {
          this._selectedSpeechTone = tone;
          this._render(true);
        }
      });
    });

    const speechBtn = this._bodyEl.querySelector('[data-drawer-speech]');
    if (speechBtn) {
      speechBtn.addEventListener('click', () => {
        if (!this._dispatcher) return;
        const tone = this._selectedSpeechTone || politics.stance || 'optimates';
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
        this._render(true);
      });
    }

    const voteBtn = this._bodyEl.querySelector('[data-drawer-vote]');
    if (voteBtn) {
      voteBtn.addEventListener('click', () => {
        if (!this._dispatcher) return;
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
        this._render(true);
      });
    }

    const subvertBtn = this._bodyEl.querySelector('[data-drawer-subvert]');
    if (subvertBtn) {
      subvertBtn.addEventListener('click', () => {
        if (!this._dispatcher) return;
        const res = this._dispatcher.dispatch({ type: 'SUBVERT_SENATE', faction: 'rome' });
        if (!res.ok) {
          this._eventBus.emit('ui:feedback', {
            tone: 'error',
            message: this._reasonToGerman(res.reason),
          });
        }
        this._render(true);
      });
    }

    const adlectioBtn = this._bodyEl.querySelector('[data-drawer-adlectio]');
    if (adlectioBtn) {
      adlectioBtn.addEventListener('click', () => {
        if (!this._dispatcher) return;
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
        this._render(true);
      });
    }

    const abolishBtn = this._bodyEl.querySelector('[data-drawer-abolish]');
    if (abolishBtn) {
      abolishBtn.addEventListener('click', () => {
        if (!this._dispatcher) return;
        const res = this._dispatcher.dispatch({ type: 'ABOLISH_SENATE_AUTHORITY', faction: 'rome' });
        if (!res.ok) {
          this._eventBus.emit('ui:feedback', {
            tone: 'error',
            message: this._reasonToGerman(res.reason),
          });
        }
        this._render(true);
      });
    }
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

    if (this._goldEl) {
      this._goldEl.textContent = `${treasury} Gold`;
    }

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
      this._bodyEl.innerHTML = `<div class="drawer-empty-inline">Keine unzerstörten römischen Städte verfügbar.</div>`;
      return;
    }

    let selectedCity = ownedCities.find((c) => c.id === this._selectedBuildCityId) || ownedCities[0];
    this._selectedBuildCityId = selectedCity.id;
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

    // Render-Key für Zero-Flicker bei realDeltaTime-Updates
    let key = `build-v2|${treasury}|${selectedCity.id}|${buildings.villa_rustica},${buildings.horreum},${buildings.macellum},${buildings.castra}|cities:${ownedCities.map((c) => c.id).join(',')}|q:${queue.length}`;
    for (let i = 0; i < queue.length; i++) {
      const o = queue[i];
      const rem = Math.max(0, o.readyAtBaseTick - currentTick);
      const isAct = activeOrderIdByCity.get(o.cityId) === o.id;
      key += `|${o.id}:${o.cityId}:${o.buildingId}:${o.targetLevel}:${isAct ? rem : 'w'}`;
    }

    if (!force && key === this._lastRenderKey) return;
    this._lastRenderKey = key;

    const prevScrollEl = this._bodyEl.querySelector('.build-scroll-body');
    const prevScrollTop = prevScrollEl ? prevScrollEl.scrollTop : 0;

    // 1-Zeilen-Zusammenfassung für die gewählte Stadt
    const cityGrain = buildings.villa_rustica * BUILDINGS_CATALOG.villa_rustica.effectPerLevel.grainPerDay;
    const cityGold = buildings.macellum * BUILDINGS_CATALOG.macellum.effectPerLevel.goldPerDay;
    const cityCastraPct = Math.round(
      Math.min(0.45, buildings.castra * BUILDINGS_CATALOG.castra.effectPerLevel.recruitTimeReduction) * 100
    );
    const cityMaxGrainBonus = buildings.horreum * BUILDINGS_CATALOG.horreum.effectPerLevel.maxGrain;

    const summaryParts = [
      `Landgüter: <strong>+${cityGrain} Getreide/Tag</strong>`,
      `Markt: <strong>+${cityGold} Gold/Tag</strong>`,
      `Kaserne: <strong>−${cityCastraPct} % Zeit</strong>`,
    ];
    if (cityMaxGrainBonus > 0) {
      summaryParts.push(`Speicher: <strong>+${cityMaxGrainBonus}</strong>`);
    }

    const cityOptionsHtml = ownedCities
      .map((city) => {
        const displayName = city.id === 'rome' ? 'Rom (Hauptstadt)' : city.name;
        return `<option value="${esc(city.id)}" ${city.id === selectedCity.id ? 'selected' : ''}>${esc(displayName)}</option>`;
      })
      .join('');

    // Effekt-Beschreibung der nächsten Stufe je Gebäude
    /** @param {string} id */
    const getNextEffectLabel = (id) => {
      if (id === 'villa_rustica') return '+3 Getreide/Tag';
      if (id === 'horreum') return '+80 max. Getreide';
      if (id === 'macellum') return '+3 Gold/Tag';
      if (id === 'castra') return '−15 % Aushebungszeit';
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
        const cost = isMaxed ? 0 : spec.costs[nextLevel - 1];
        const buildTicks = isMaxed ? 0 : spec.buildTicks[nextLevel - 1];
        const buildDays = Math.round(buildTicks / TIME_CONFIG.BASE_TICKS_PER_DAY);
        const canAfford = !isMaxed && treasury >= cost;

        const btnLabel = isMaxed ? 'Max. Stufe' : canAfford ? 'Ausbauen' : 'Zu wenig Gold';
        const btnTitle = isMaxed
          ? `${spec.label} hat bereits die maximale Ausbaustufe (${spec.maxLevel}) erreicht`
          : canAfford
            ? `${spec.label} (Stufe ${nextLevel}) in ${selectedCity.id === 'rome' ? 'Rom' : selectedCity.name} bauen (${cost} Gold, ${buildDays} Tage)`
            : `Benötigt ${cost} Gold (aktuell ${treasury} Gold)`;

        return `
          <article class="build-card ${isMaxed ? 'is-maxed' : ''}">
            <div class="build-card-head">
              <div class="build-card-titles">
                <strong>${esc(spec.label)}</strong>
                <span class="build-card-latin">${esc(spec.latin)}</span>
              </div>
              <div class="build-card-badges">
                <span class="build-level-pill mono">Stufe ${currentLevel} / ${spec.maxLevel}</span>
                ${queuedCount > 0 ? `<span class="build-queued-pill mono">(+${queuedCount} im Bau)</span>` : ''}
              </div>
            </div>
            <div class="build-card-foot">
              <div class="build-card-info">
                <span class="build-card-effect">${isMaxed ? 'Maximale Ausbaustufe erreicht' : `Nächste Stufe: ${getNextEffectLabel(spec.id)}`}</span>
                ${
                  isMaxed
                    ? ''
                    : `<span class="build-card-cost mono ${canAfford ? '' : 'is-short'}">${cost} Gold · ${buildDays} Tage</span>`
                }
              </div>
              <button
                type="button"
                class="btn ${canAfford ? 'btn-primary' : 'btn-secondary'} btn-xs build-action-btn"
                data-build-construct="${esc(spec.id)}"
                ${canAfford ? '' : 'disabled'}
                title="${esc(btnTitle)}"
              >
                ${btnLabel}
              </button>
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
                <div class="drawer-queue-item ${isActive ? 'is-active' : 'is-queued'}">
                  <div class="drawer-queue-main">
                    <div class="drawer-queue-top">
                      <strong>${esc(order.label)} (Stufe ${order.targetLevel})<span class="build-queue-city-badge">${esc(cityDisplay)}</span></strong>
                      <span class="mono">${isActive ? `${remDays} T` : `Wartet · ${remDays} T`}</span>
                    </div>
                    <div class="drawer-progress-track">
                      <div class="drawer-progress-fill" style="width:${pct}%"></div>
                    </div>
                  </div>
                </div>
              `;
            })
            .join('');

    this._bodyEl.innerHTML = `
      <div class="build-fixed-top">
        <div class="build-city-row">
          <label class="build-city-label" for="build-city-select">Stadt</label>
          <select id="build-city-select" class="build-city-select" data-build-city-select>
            ${cityOptionsHtml}
          </select>
        </div>
        <div class="build-city-summary">${summaryParts.join(' · ')}</div>
      </div>

      <div class="build-scroll-body">
        <section class="drawer-section">
          <div class="drawer-section-head">
            <h3>Stadt-Ausbau</h3>
            <span class="mono">${esc(selectedCity.id === 'rome' ? 'Rom' : selectedCity.name)}</span>
          </div>
          <div class="build-cards-list">${buildingCardsHtml}</div>
        </section>

        <section class="drawer-section">
          <div class="drawer-section-head">
            <h3>Bau-Warteschlange (${queue.length})</h3>
          </div>
          <div class="drawer-queue-list">${queueHtml}</div>
        </section>
      </div>
    `;

    const nextScrollEl = this._bodyEl.querySelector('.build-scroll-body');
    if (nextScrollEl && prevScrollTop > 0) {
      nextScrollEl.scrollTop = prevScrollTop;
    }

    const citySelect = this._bodyEl.querySelector('[data-build-city-select]');
    if (citySelect) {
      citySelect.addEventListener('change', () => {
        this._selectedBuildCityId = /** @type {HTMLSelectElement} */ (citySelect).value || 'rome';
        this._render(true);
      });
    }

    this._bodyEl.querySelectorAll('[data-build-construct]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this._dispatcher) return;
        const buildingId = btn.getAttribute('data-build-construct');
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
        this._render(true);
      });
    });
  }

  /**
   * Tab 4: Forschung — bewusst leer mit vorbereiteter Tab-Struktur im Walnuss-Umbra-Gold-Stil
   * @param {boolean} force
   */
  _renderResearchTab(force) {
    const key = `research|${this._researchSubTab}`;
    if (!force && key === this._lastRenderKey) return;
    this._lastRenderKey = key;

    const tabs = [
      { id: 'military', label: 'Militär' },
      { id: 'naval', label: 'Marine' },
      { id: 'civic', label: 'Verwaltung' },
    ];

    this._bodyEl.innerHTML = `
      <div class="drawer-subtabs" role="tablist" aria-label="Forschungs-Kategorien">
        ${tabs
          .map(
            (t) =>
              `<button type="button" role="tab" class="drawer-subtab ${t.id === this._researchSubTab ? 'is-active' : ''}" data-research-subtab="${t.id}" aria-selected="${t.id === this._researchSubTab}">${t.label}</button>`
          )
          .join('')}
      </div>
      <div class="drawer-empty-state">
        <svg class="drawer-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path d="M6 4h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" />
          <path d="M8 8h6M8 12h6M8 16h4" />
        </svg>
        <span class="drawer-empty-rule" aria-hidden="true"></span>
        <strong>Noch keine Forschungen verfügbar</strong>
        <p>Römische Militärdoktrinen, Schiffbaukunst und Staatsreformen werden in einem späteren Schritt hier verwaltet.</p>
      </div>
    `;

    this._bodyEl.querySelectorAll('[data-research-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._researchSubTab = btn.getAttribute('data-research-subtab') || 'military';
        this._render(true);
      });
    });
  }

  /** @param {string | undefined} reason */
  _reasonToGerman(reason) {
    if (reason === 'insufficient_treasury') return 'Nicht genug Gold in der Kriegskasse';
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
    const keys = /** @type {const} */ (['optimates', 'populares', 'militarists']);
    let circles = '';

    for (let b = 0; b < keys.length; b++) {
      const key = keys[b];
      const positions = SEAT_LAYOUT[key];
      const statuses = curia.blocks[key].seats;

      for (let i = 0; i < positions.length; i++) {
        const pos = positions[i];
        const st = statuses[i] || 'undecided';
        const fill = st === 'loyal' ? '#dfb862' : st === 'opposition' ? '#c95345' : '#85735c';
        const stroke = st === 'loyal' ? '#f7e4b2' : st === 'opposition' ? '#f2b1a8' : '#cbb898';
        circles += `<circle cx="${pos.x}" cy="${pos.y}" r="${pos.r}" fill="${fill}" stroke="${stroke}" stroke-width="1.3"><title>${FACTION_META[b].name}: ${st === 'loyal' ? 'Loyal' : st === 'opposition' ? 'Opposition' : 'Unentschlossen'}</title></circle>`;
      }
    }

    // Dynamische Adlectio-Sitze (1..15 -> bis 45 Gesamtsitze) auf äußerem Ehrenbogen
    const adlectioSeats = curia.adlectioSeats || 0;
    let adlectioArcHtml = '';
    if (adlectioSeats > 0) {
      const outerR = 172;
      adlectioArcHtml = `<path d="M ${SVG_CX - outerR} ${SVG_CY} A ${outerR} ${outerR} 0 0 1 ${SVG_CX + outerR} ${SVG_CY}" fill="none" stroke="rgba(223,184,98,0.28)" stroke-dasharray="2 3" stroke-width="1" />`;
      const startDeg = 172;
      const endDeg = 8;
      const stepDeg = adlectioSeats > 1 ? (startDeg - endDeg) / (adlectioSeats - 1) : 0;
      for (let i = 0; i < adlectioSeats; i++) {
        const deg = adlectioSeats === 1 ? 90 : startDeg - i * stepDeg;
        const rad = (deg * Math.PI) / 180;
        const x = (SVG_CX + Math.cos(rad) * outerR).toFixed(1);
        const y = (SVG_CY - Math.sin(rad) * outerR).toFixed(1);
        circles += `<circle cx="${x}" cy="${y}" r="5.6" fill="#f1cf7a" stroke="#fff2c6" stroke-width="1.4"><title>Adlectio: Loyaler Senator</title></circle>`;
      }
    }

    const div1X1 = (SVG_CX + Math.cos((118 * Math.PI) / 180) * 72).toFixed(1);
    const div1Y1 = (SVG_CY - Math.sin((118 * Math.PI) / 180) * 72).toFixed(1);
    const div1X2 = (SVG_CX + Math.cos((118 * Math.PI) / 180) * 172).toFixed(1);
    const div1Y2 = (SVG_CY - Math.sin((118 * Math.PI) / 180) * 172).toFixed(1);

    const div2X1 = (SVG_CX + Math.cos((62 * Math.PI) / 180) * 72).toFixed(1);
    const div2Y1 = (SVG_CY - Math.sin((62 * Math.PI) / 180) * 72).toFixed(1);
    const div2X2 = (SVG_CX + Math.cos((62 * Math.PI) / 180) * 172).toFixed(1);
    const div2Y2 = (SVG_CY - Math.sin((62 * Math.PI) / 180) * 172).toFixed(1);

    return `
      <svg class="curia-svg" viewBox="0 0 460 220" role="img" aria-label="Curia Iulia Halbkreis mit ${curia.totalSeats} Senatssitzen">
        <defs>
          <radialGradient id="drawerCuriaGrad" cx="50%" cy="95%" r="85%">
            <stop offset="0%" stop-color="rgba(184,66,57,0.28)" />
            <stop offset="65%" stop-color="rgba(52,34,22,0.45)" />
            <stop offset="100%" stop-color="rgba(34,21,14,0.08)" />
          </radialGradient>
        </defs>
        <path d="M 52 200 A 178 178 0 0 1 408 200 Z" fill="url(#drawerCuriaGrad)" stroke="rgba(201,162,75,0.34)" stroke-width="1.2" />
        <path d="M 142 200 A 88 88 0 0 1 318 200" fill="none" stroke="rgba(201,162,75,0.18)" stroke-width="1" />
        <path d="M 108 200 A 122 122 0 0 1 352 200" fill="none" stroke="rgba(201,162,75,0.18)" stroke-width="1" />
        <path d="M 74 200 A 156 156 0 0 1 386 200" fill="none" stroke="rgba(201,162,75,0.18)" stroke-width="1" />
        ${adlectioArcHtml}
        <line x1="${div1X1}" y1="${div1Y1}" x2="${div1X2}" y2="${div1Y2}" stroke="rgba(201,162,75,0.28)" stroke-dasharray="3 3" stroke-width="1" />
        <line x1="${div2X1}" y1="${div2Y1}" x2="${div2X2}" y2="${div2Y2}" stroke="rgba(201,162,75,0.28)" stroke-dasharray="3 3" stroke-width="1" />
        <text x="68" y="38" fill="#dfb862" font-size="10" font-weight="700" letter-spacing="1.2" text-anchor="middle">OPTIMATEN</text>
        <text x="230" y="16" fill="#dfb862" font-size="10" font-weight="700" letter-spacing="1.2" text-anchor="middle">POPULARES</text>
        <text x="392" y="38" fill="#dfb862" font-size="10" font-weight="700" letter-spacing="1.2" text-anchor="middle">MILITARISTEN</text>
        <g>${circles}</g>
        <g transform="translate(230, 174)">
          <circle cx="0" cy="4" r="30" fill="rgba(34,21,14,0.94)" stroke="rgba(201,162,75,0.72)" stroke-width="1.4" />
          <path d="M -20 -2 C -13 -11 -6 -9 -2 -4 L 0 -12 L 2 -4 C 6 -9 13 -11 20 -2 C 13 -1 8 2 4 6 L 6 11 L 0 8 L -6 11 L -4 6 C -8 2 -13 -1 -20 -2 Z" fill="#dfb862" stroke="#f7e4b2" stroke-width="0.6" />
          <text x="0" y="23" fill="#eadcc3" font-size="8.5" font-weight="800" letter-spacing="1.5" text-anchor="middle">SPQR</text>
        </g>
      </svg>
    `;
  }
}
