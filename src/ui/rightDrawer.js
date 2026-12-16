// @ts-check

import { TIME_CONFIG } from '../time/timeConfig.js';
import { RECRUITMENT_CATALOG, SHIP_CLASSES } from '../units/unitTypes.js';
import {
  CURIA_CONFIG,
  computeCuriaSeats,
  ensureCuriaPolitics,
  isSenateSupplyBlockaded,
} from '../gameplay/politicsModule.js';

const SHIP_RECRUIT_ORDER = /** @type {const} */ (['transport', 'liburna', 'trireme', 'quinquereme']);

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
    this._buildSubTab = 'provinces';
    this._researchSubTab = 'military';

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
    this._eventBus.on('transports:changed', forceRefresh);
    this._eventBus.on('recruitment:queued', forceRefresh);
    this._eventBus.on('recruitment:completed', forceRefresh);
    this._eventBus.on('recruitment:cancelled', forceRefresh);
    this._eventBus.on('shipyard:queued', forceRefresh);
    this._eventBus.on('shipyard:completed', forceRefresh);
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
    this._root.classList.remove('has-folder-tabs');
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
    this._root.classList.toggle('has-folder-tabs', isArmy);
    if (this._folderTabsEl) {
      this._folderTabsEl.hidden = !isArmy;
    }
    if (this._goldEl) {
      this._goldEl.hidden = !isArmy;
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
    const currentTick = this._recruitmentModule
      ? this._recruitmentModule.getCurrentBaseTick()
      : this._gameState.units.baseTicksProcessed || 0;

    const tabQueue = isSeaTab
      ? [
          ...queue
            .filter((o) => o.kind !== 'legion')
            .map((o) => ({
              id: o.id,
              isShipyard: false,
              label: o.label,
              locationName: o.kind === 'transport' ? 'Fähren-Pool' : o.locationName,
              costGold: o.costGold,
              startedAtBaseTick: o.startedAtBaseTick,
              readyAtBaseTick: o.readyAtBaseTick,
            })),
          ...shipyardQueue.map((o) => ({
            id: o.id,
            isShipyard: true,
            label: o.label || SHIP_CLASSES[o.shipClass]?.label || o.shipClass,
            locationName: o.portName || o.portId || 'Ostia',
            costGold: o.buildCost,
            startedAtBaseTick: o.startedAtBaseTick,
            readyAtBaseTick: o.readyAtBaseTick,
          })),
        ].sort((a, b) => a.readyAtBaseTick - b.readyAtBaseTick)
      : queue
          .filter((o) => o.kind === 'legion')
          .map((o) => ({
            id: o.id,
            isShipyard: false,
            label: o.label,
            locationName: o.locationName,
            costGold: o.costGold,
            startedAtBaseTick: o.startedAtBaseTick,
            readyAtBaseTick: o.readyAtBaseTick,
          }));

    if (this._goldEl) {
      this._goldEl.textContent = `${treasury} Gold`;
    }

    let key = `army:${subTab}|${treasury}|${blockaded ? 1 : 0}|${pool.available}/${pool.inUse}/${pool.total}|${this._selectedCityId}|${this._selectedPortId}|sel:${selectedIds.join(',')}|`;
    for (let i = 0; i < tabUnits.length; i++) {
      const u = tabUnits[i];
      key += `${u.id}:${u.hp}:${u.maxHp}:${u.shipClass || ''}:${u.shipCount || 0}:${u.state}:${u.combatState}:${u.allegiance}:${u.isEmbarked ? 1 : 0}:${u.embarkReadyAtTick}|`;
    }
    for (let i = 0; i < tabQueue.length; i++) {
      const o = tabQueue[i];
      key += `${o.isShipyard ? 's' : 'q'}${o.id}:${Math.max(0, o.readyAtBaseTick - currentTick)}|`;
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
              const spec = isSea ? SHIP_CLASSES[u.shipClass || 'trireme'] : null;
              const typeBadge = isSea
                ? `${spec?.label || 'Flotte'} · ${u.shipCount || 1}`
                : u.isEmbarked
                  ? 'Legion · Fähre'
                  : 'Legion';
              const isPersonal = u.allegiance === 'personal';
              const mandateLabel = isPersonal
                ? 'Klientel-Armee (−3 Gold/Tag)'
                : blockaded
                  ? 'Senat (Blockiert!)'
                  : 'Mandat: Senat';
              const canBind = !isPersonal && treasury >= CURIA_CONFIG.BIND_UNIT_COST;

              return `
                <article class="drawer-unit-card ${isSelected ? 'is-selected' : ''}" data-drawer-unit="${u.id}">
                  <button
                    type="button"
                    class="drawer-unit-select"
                    data-focus-unit="${u.id}"
                    title="${esc(u.name)} auswählen und Kamera zentrieren"
                  >
                    <div class="drawer-unit-top">
                      <strong>${esc(u.name)}</strong>
                      <span class="drawer-domain-pill ${isSea || u.isEmbarked ? 'is-sea' : 'is-land'}">${esc(typeBadge)}</span>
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

    const { cities, ports } = this._recruitmentModule
      ? this._recruitmentModule.getAvailableLocations('rome')
      : { cities: [], ports: [] };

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

    const recruitItems = isSeaTab
      ? SHIP_RECRUIT_ORDER.map((id) => RECRUITMENT_CATALOG[id])
      : [RECRUITMENT_CATALOG.legion];

    const recruitCardsHtml = recruitItems
      .map((item) => {
        const isWarship = item.kind === 'fleet' && item.shipClass && SHIP_CLASSES[item.shipClass];
        const shipSpec = isWarship ? SHIP_CLASSES[item.shipClass] : null;
        const costGold = shipSpec ? shipSpec.buildCost : item.costGold;
        const buildDays = shipSpec
          ? Math.round(shipSpec.buildTicks / TIME_CONFIG.BASE_TICKS_PER_DAY)
          : item.buildDays;
        const canAfford = treasury >= costGold;
        const isTransport = item.kind === 'transport';
        const tag = isTransport
          ? 'Fähren-Pool'
          : item.kind === 'fleet'
            ? 'Werft'
            : 'Stadt';
        const btnLabel = item.kind === 'legion' ? 'Ausheben' : 'Bauen';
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
              ${btnLabel}
            </button>
          </div>
        `;
      })
      .join('');

    const emptyQueueText = isSeaTab
      ? 'Keine laufenden Bauaufträge.'
      : 'Keine laufenden Aushebungsaufträge.';

    const queueHtml =
      tabQueue.length === 0
        ? `<div class="drawer-empty-inline">${emptyQueueText}</div>`
        : tabQueue
            .map((order) => {
              const totalTicks = Math.max(1, order.readyAtBaseTick - order.startedAtBaseTick);
              const elapsedTicks = Math.max(0, currentTick - order.startedAtBaseTick);
              const pct = Math.min(100, Math.max(0, Math.round((elapsedTicks / totalTicks) * 100)));
              const remTicks = Math.max(0, order.readyAtBaseTick - currentTick);
              const remDays = (remTicks / TIME_CONFIG.BASE_TICKS_PER_DAY).toFixed(1).replace('.', ',');

              return `
                <div class="drawer-queue-item">
                  <div class="drawer-queue-main">
                    <div class="drawer-queue-top">
                      <strong>${esc(order.label)}</strong>
                      <span>${esc(order.locationName)} · ${remDays} T</span>
                    </div>
                    <div class="drawer-progress-track">
                      <div class="drawer-progress-fill" style="width:${pct}%"></div>
                    </div>
                  </div>
                  ${
                    order.isShipyard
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
          <div class="drawer-loc-grid is-single">
            <label class="drawer-loc-field">
              <span>Aushebungs-Stadt</span>
              <select id="drawer-city-select" class="drawer-select">${cityOptions}</select>
            </label>
          </div>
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
   * Tab 2: Senat — Curia Iulia (30 Senatoren im Halbkreis, Fraktionen & Aktionen)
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

    const key = [
      'senate',
      politics.factions.optimates,
      politics.factions.populares,
      politics.factions.militarists,
      politics.treasury,
      politics.senateMode,
      politics.seatBonus,
      senateUnits,
      personalUnits,
    ].join('|');

    if (!force && key === this._lastRenderKey) return;
    this._lastRenderKey = key;

    const curia = computeCuriaSeats(politics);
    const upkeep = personalUnits * CURIA_CONFIG.PERSONAL_UNIT_DAILY_UPKEEP;

    let statusText = 'Senatsmehrheit aktiv (≥ 16 Sitze)';
    let statusTone = 'ok';
    if (curia.senateMode === 'autocracy') {
      statusText = 'Prinzipat aktiv · Senat entmachtet';
      statusTone = 'imperial';
    } else if (!curia.hasMajority) {
      statusText = 'Senat blockiert Nachschub! (−25 % Angriff)';
      statusTone = 'danger';
    }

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

    const canSubvert =
      politics.senateMode !== 'autocracy' &&
      politics.seatBonus < CURIA_CONFIG.MAX_SEAT_BONUS &&
      politics.treasury >= CURIA_CONFIG.SUBVERT_SENATE_COST;

    const hasPersonal = personalUnits >= 1;
    const meetsPower =
      politics.treasury >= CURIA_CONFIG.ABOLISH_MIN_TREASURY ||
      politics.factions.militarists >= CURIA_CONFIG.ABOLISH_MIN_MILITARISTS;
    const canAbolish = politics.senateMode !== 'autocracy' && hasPersonal && meetsPower;
    const abolishReq =
      politics.senateMode === 'autocracy'
        ? 'Bereits aktiv'
        : !hasPersonal
          ? '≥ 1 Klientel-Armee'
          : !meetsPower
            ? '120 Gold od. 80 % Milit.'
            : 'Bereit!';

    this._bodyEl.innerHTML = `
      <div class="drawer-senate-banner" data-tone="${statusTone}">
        <strong>${curia.loyalSeats} / ${curia.totalSeats} Loyale Senatoren</strong>
        <span>${statusText}</span>
      </div>

      <div class="drawer-senate-pills">
        <span>Kasse: <strong class="mono">${politics.treasury} Gold</strong>${upkeep > 0 ? ` (−${upkeep}/T)` : ''}</span>
        <span>Truppen: <strong>${senateUnits}</strong> Senat · <strong>${personalUnits}</strong> Klientel</span>
      </div>

      <div class="drawer-curia-chamber">
        ${this._buildSemicircleSvg(curia)}
        <div class="drawer-curia-legend">
          <span><i class="legend-dot is-loyal"></i> Loyal (<b>${curia.loyalSeats}</b>)</span>
          <span><i class="legend-dot is-undecided"></i> Unent. (<b>${curia.undecidedSeats}</b>)</span>
          <span><i class="legend-dot is-opposition"></i> Opp. (<b>${curia.oppositionSeats}</b>)</span>
          <span class="mono">+${curia.seatBonus}/${CURIA_CONFIG.MAX_SEAT_BONUS}</span>
        </div>
      </div>

      <div class="drawer-factions-stack">${factionsHtml}</div>

      <div class="drawer-senate-actions">
        <button type="button" class="drawer-action-card" data-drawer-subvert ${canSubvert ? '' : 'disabled'}>
          <div class="drawer-action-head">
            <strong>Senatssitz unterwandern</strong>
            <span class="drawer-cost-pill">${CURIA_CONFIG.SUBVERT_SENATE_COST} Gold</span>
          </div>
          <span class="drawer-action-desc">Dauerhaft +1 Gefolgsmann im Senat (Optimaten −8).</span>
        </button>

        <button type="button" class="drawer-action-card is-imperial" data-drawer-abolish ${canAbolish ? '' : 'disabled'}>
          <div class="drawer-action-head">
            <strong>Senat entmachten</strong>
            <span class="drawer-cost-pill">${abolishReq}</span>
          </div>
          <span class="drawer-action-desc">Ruft das Prinzipat aus — beendet Senatsblockaden dauerhaft, löst jedoch eine Krise aus.</span>
        </button>
      </div>
    `;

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
   * Tab 3: Bauen — bewusst leer mit vorbereiteter Tab-Struktur im Walnuss-Umbra-Gold-Stil
   * @param {boolean} force
   */
  _renderBuildTab(force) {
    const key = `build|${this._buildSubTab}`;
    if (!force && key === this._lastRenderKey) return;
    this._lastRenderKey = key;

    const tabs = [
      { id: 'provinces', label: 'Provinzen' },
      { id: 'harbors', label: 'Häfen' },
      { id: 'fortifications', label: 'Befestigung' },
    ];

    this._bodyEl.innerHTML = `
      <div class="drawer-subtabs" role="tablist" aria-label="Bauwesen-Kategorien">
        ${tabs
          .map(
            (t) =>
              `<button type="button" role="tab" class="drawer-subtab ${t.id === this._buildSubTab ? 'is-active' : ''}" data-build-subtab="${t.id}" aria-selected="${t.id === this._buildSubTab}">${t.label}</button>`
          )
          .join('')}
      </div>
      <div class="drawer-empty-state">
        <svg class="drawer-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path d="M14.5 5.5l4 4-8.5 8.5-4-4 8.5-8.5z" />
          <path d="M13 4l2.5-1.5 5 5L19 10" />
          <path d="M6 18l-2 2" />
        </svg>
        <span class="drawer-empty-rule" aria-hidden="true"></span>
        <strong>Noch keine Bauprojekte verfügbar</strong>
        <p>Provinz-Ausbauten, Aquädukte, Straßen und Hafenbefestigungen werden in einem künftigen Ausbauschritt freigeschaltet.</p>
      </div>
    `;

    this._bodyEl.querySelectorAll('[data-build-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._buildSubTab = btn.getAttribute('data-build-subtab') || 'provinces';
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

    const div1X1 = (SVG_CX + Math.cos((118 * Math.PI) / 180) * 72).toFixed(1);
    const div1Y1 = (SVG_CY - Math.sin((118 * Math.PI) / 180) * 72).toFixed(1);
    const div1X2 = (SVG_CX + Math.cos((118 * Math.PI) / 180) * 172).toFixed(1);
    const div1Y2 = (SVG_CY - Math.sin((118 * Math.PI) / 180) * 172).toFixed(1);

    const div2X1 = (SVG_CX + Math.cos((62 * Math.PI) / 180) * 72).toFixed(1);
    const div2Y1 = (SVG_CY - Math.sin((62 * Math.PI) / 180) * 72).toFixed(1);
    const div2X2 = (SVG_CX + Math.cos((62 * Math.PI) / 180) * 172).toFixed(1);
    const div2Y2 = (SVG_CY - Math.sin((62 * Math.PI) / 180) * 172).toFixed(1);

    return `
      <svg class="curia-svg" viewBox="0 0 460 220" role="img" aria-label="Curia Iulia Halbkreis mit 30 Senatssitzen">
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
