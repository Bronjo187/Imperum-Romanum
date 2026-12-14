// @ts-check

import { TIME_CONFIG } from '../time/timeConfig.js';
import { RECRUITMENT_CATALOG, SHIP_CLASSES } from '../units/unitTypes.js';
import { ensureCuriaPolitics } from '../gameplay/politicsModule.js';

const SHIP_ORDER = /** @type {const} */ (['transport', 'liburna', 'trireme', 'quinquereme']);
const LAND_ORDER = /** @type {const} */ (['legion']);

/**
 * Escapet Text sicher für HTML-Templates.
 * @param {string} text
 * @returns {string}
 */
function esc(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Overlay für "Aushebung & Werft" (Schritt 7):
 * - Übersicht über den Fähren-Pool (Frei / Im Einsatz / Gesamt)
 * - Bau aller 4 Schiffstypen (Transportschiff/Fähre als Pool-Einheit + Liburne, Trireme, Quinquereme)
 * - Aushebung neuer römischer Legionen in eigenen Städten
 * - Live-Warteschlange mit Fortschrittsbalken & Abbruch (volle Gold-Erstattung)
 *
 * Läuft rein über HTML/realDeltaTime (0 WebGL Draw-Calls, jederzeit im Pause-Modus bedienbar).
 */
export class RecruitmentModal {
  /**
   * @param {object} params
   * @param {HTMLElement} params.modalHost
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../units/unitsModule.js').UnitsModule} params.unitsModule
   * @param {import('../gameplay/recruitmentModule.js').RecruitmentModule} params.recruitmentModule
   * @param {import('../core/commandDispatcher.js').CommandDispatcher} params.commandDispatcher
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   */
  constructor({
    modalHost,
    gameState,
    unitsModule,
    recruitmentModule,
    commandDispatcher,
    eventBus,
  }) {
    this._modalHost = modalHost;
    this._gameState = gameState;
    this._unitsModule = unitsModule;
    this._recruitmentModule = recruitmentModule;
    this._dispatcher = commandDispatcher;
    this._eventBus = eventBus;

    this._isOpen = false;
    /** @type {HTMLElement | null} */
    this._backdrop = null;
    this._lastRenderKey = '';

    /** @type {string | null} */
    this._selectedCityId = null;
    /** @type {string | null} */
    this._selectedPortId = null;

    this._onKeyDown = (e) => {
      if (this._isOpen && e.key === 'Escape') {
        e.stopPropagation();
        this.close();
      }
    };

    const refreshIfOpen = () => {
      if (this._isOpen) {
        this._render(true);
      }
    };

    this._eventBus.on('transports:changed', refreshIfOpen);
    this._eventBus.on('recruitment:queued', refreshIfOpen);
    this._eventBus.on('recruitment:completed', refreshIfOpen);
    this._eventBus.on('recruitment:cancelled', refreshIfOpen);
    this._eventBus.on('politics:curiaUpdated', refreshIfOpen);
  }

  get isOpen() {
    return this._isOpen;
  }

  toggle() {
    if (this._isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  open() {
    if (this._isOpen) return;
    this._isOpen = true;
    this._ensureDefaultLocations();

    const backdrop = document.createElement('div');
    backdrop.className = 'drawer-layer recruit-backdrop';
    backdrop.id = 'recruitment-modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'false');
    backdrop.setAttribute('aria-label', 'Aushebung & Werft');

    this._backdrop = backdrop;
    this._modalHost.appendChild(backdrop);
    window.addEventListener('keydown', this._onKeyDown, true);
    this._render(true);
    this._eventBus.emit('ui:drawerStateChanged', { panel: 'recruit', open: true });
  }

  close() {
    if (!this._isOpen) return;
    this._isOpen = false;
    window.removeEventListener('keydown', this._onKeyDown, true);
    if (this._backdrop) {
      this._backdrop.remove();
      this._backdrop = null;
    }
    this._lastRenderKey = '';
    this._eventBus.emit('ui:drawerStateChanged', { panel: 'recruit', open: false });
  }

  update() {
    if (this._isOpen) {
      this._render(false);
    }
  }

  _ensureDefaultLocations() {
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
    if (!this._backdrop) return;
    this._ensureDefaultLocations();

    const rome = this._gameState.factions.rome;
    const politics = ensureCuriaPolitics(rome);
    const treasury = politics ? Math.round(politics.treasury) : 0;
    const pool = this._unitsModule.getTransportPool('rome');
    const queue = this._recruitmentModule.getQueue('rome');
    const currentTick = this._recruitmentModule.getCurrentBaseTick();
    const { cities, ports } = this._recruitmentModule.getAvailableLocations('rome');

    const queueSig = queue
      .map((o) => `${o.id}:${Math.max(0, o.readyAtBaseTick - currentTick)}`)
      .join(',');
    const renderKey = `${treasury}|${pool.total}:${pool.inUse}|${this._selectedCityId}|${this._selectedPortId}|${queueSig}`;

    if (!force && renderKey === this._lastRenderKey) {
      return;
    }
    this._lastRenderKey = renderKey;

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

    const shipCardsHtml = SHIP_ORDER.map((id) =>
      this._buildItemCardHtml(RECRUITMENT_CATALOG[id], treasury)
    ).join('');

    const landCardsHtml = LAND_ORDER.map((id) =>
      this._buildItemCardHtml(RECRUITMENT_CATALOG[id], treasury)
    ).join('');

    const queueHtml =
      queue.length === 0
        ? `<div class="recruit-queue-empty">Keine laufenden Aufträge in Werft oder Kaserne.</div>`
        : queue
            .map((order) => {
              const totalTicks = Math.max(1, order.readyAtBaseTick - order.startedAtBaseTick);
              const elapsedTicks = Math.max(0, currentTick - order.startedAtBaseTick);
              const pct = Math.min(100, Math.max(0, Math.round((elapsedTicks / totalTicks) * 100)));
              const remTicks = Math.max(0, order.readyAtBaseTick - currentTick);
              const remDays = (remTicks / TIME_CONFIG.BASE_TICKS_PER_DAY).toFixed(1).replace('.', ',');
              const badge =
                order.kind === 'transport'
                  ? 'Fähren-Pool'
                  : order.kind === 'fleet'
                    ? `Werft · ${order.locationName}`
                    : `Stadt · ${order.locationName}`;

              return `
                <div class="recruit-queue-item" data-order-id="${order.id}">
                  <div class="recruit-queue-main">
                    <div class="recruit-queue-top">
                      <span class="recruit-queue-name">${esc(order.label)}</span>
                      <span class="recruit-queue-loc">${esc(badge)}</span>
                      <span class="recruit-queue-eta">noch ${remDays} Tage</span>
                    </div>
                    <div class="recruit-progress-track">
                      <div class="recruit-progress-fill" style="width: ${pct}%"></div>
                    </div>
                  </div>
                  <button
                    type="button"
                    class="btn recruit-cancel-btn"
                    data-cancel-order="${order.id}"
                    title="Auftrag abbrechen und ${order.costGold} Gold zurückerhalten"
                  >
                    Abbrechen (+${order.costGold})
                  </button>
                </div>
              `;
            })
            .join('');

    this._backdrop.innerHTML = `
      <div class="modal-card recruit-card">
        <header class="recruit-header">
          <div class="recruit-header-left">
            <span class="recruit-kicker">ARSENAL &amp; CLASSIS ROMANA</span>
            <h2 class="recruit-title">Aushebung &amp; Werft</h2>
            <p class="recruit-subtitle">
              Verwalte den römischen Fähren-Pool für Seeüberquerungen und baue Kriegsschiffe oder Legionen.
            </p>
          </div>
          <button
            type="button"
            class="btn btn-ghost recruit-close-btn"
            data-recruit-close
            aria-label="Aushebung & Werft schließen"
          >
            Schließen
          </button>
        </header>

        <section class="recruit-summary-bar" aria-label="Fähren-Pool und Kriegskasse">
          <div class="recruit-ferry-panel">
            <div class="recruit-ferry-head">
              <span class="recruit-summary-label">Fähren-Pool (Transportschiffe)</span>
              <span class="recruit-pool-badge">UI-Pool · kein Karten-Spawn</span>
            </div>
            <div class="recruit-ferry-metrics">
              <div class="recruit-metric" data-tone="${pool.available > 0 ? 'ok' : 'warn'}">
                <strong id="recruit-pool-available">${pool.available}</strong>
                <span>Frei</span>
              </div>
              <div class="recruit-metric" data-tone="${pool.inUse > 0 ? 'active' : 'muted'}">
                <strong id="recruit-pool-inuse">${pool.inUse}</strong>
                <span>Im Einsatz</span>
              </div>
              <div class="recruit-metric">
                <strong id="recruit-pool-total">${pool.total}</strong>
                <span>Gesamt</span>
              </div>
            </div>
            <p class="recruit-ferry-note">
              Jede Legion benötigt beim Überqueren von Wasser <strong>1 freie Fähre</strong>. Beim Anlanden wird sie automatisch wieder frei.
            </p>
          </div>

          <div class="recruit-meta-col">
            <div class="recruit-treasury-box" data-low="${treasury < 30 ? 'true' : 'false'}">
              <span class="recruit-summary-label">Kriegskasse</span>
              <strong id="recruit-treasury-val">${treasury} Gold</strong>
            </div>

            <div class="recruit-locations">
              <label class="recruit-select-wrap">
                <span>Ziel-Seehafen (Schiffe)</span>
                <select id="recruit-select-port" class="recruit-select">
                  ${portOptions}
                </select>
              </label>
              <label class="recruit-select-wrap">
                <span>Ziel-Stadt (Legionen)</span>
                <select id="recruit-select-city" class="recruit-select">
                  ${cityOptions}
                </select>
              </label>
            </div>
          </div>
        </section>

        <div class="recruit-body">
          <section class="recruit-section">
            <div class="recruit-section-head">
              <h3>Werft — 4 Schiffstypen</h3>
              <span>3 Kriegsschiff-Klassen (Karten-Spawn) + Transportschiff (Fähren-Pool)</span>
            </div>
            <div class="recruit-grid recruit-grid-ships">
              ${shipCardsHtml}
            </div>
          </section>

          <section class="recruit-section">
            <div class="recruit-section-head">
              <h3>Heer — Land-Einheiten</h3>
              <span>Aushebung in einer eigenen Stadt</span>
            </div>
            <div class="recruit-grid recruit-grid-land">
              ${landCardsHtml}
            </div>
          </section>

          <section class="recruit-section">
            <div class="recruit-section-head">
              <h3>Aktive Bau- &amp; Aushebungs-Warteschlange (${queue.length})</h3>
              <span>Bauzeit läuft über Spieltage (pausiert bei Pause)</span>
            </div>
            <div class="recruit-queue-list" id="recruit-queue-list">
              ${queueHtml}
            </div>
          </section>
        </div>
      </div>
    `;

    this._bindInteractions();
  }

  /**
   * @param {import('../units/unitTypes.js').RecruitmentItemSpec} item
   * @param {number} treasury
   */
  _buildItemCardHtml(item, treasury) {
    const canAfford = treasury >= item.costGold;
    const isTransport = item.kind === 'transport';
    const shipSpec = item.shipClass ? SHIP_CLASSES[item.shipClass] : null;

    let metaLine = '';
    if (isTransport) {
      metaLine = `Kapazität: 1 Legion · See-Tempo ${shipSpec ? shipSpec.speedTilesPerDay.toFixed(1).replace('.', ',') : '4,2'} Tiles/Tag`;
    } else if (item.kind === 'fleet' && shipSpec) {
      metaLine = `Tempo ${shipSpec.speedTilesPerDay.toFixed(1).replace('.', ',')} Tiles/Tag · Patrouillen-Budget ${shipSpec.basePatrolTiles} Tiles`;
    } else {
      metaLine = `120 LP · 24 Angriff · 3,0 Tiles/Tag · 1 Fähre auf See`;
    }

    const typeTag = isTransport
      ? `<span class="recruit-tag tag-pool">4. Typ · Fähren-Pool</span>`
      : item.kind === 'fleet'
        ? `<span class="recruit-tag tag-sea">Kriegsschiff · Hafen-Spawn</span>`
        : `<span class="recruit-tag tag-land">Land-Einheit · Stadt-Spawn</span>`;

    const actionLabel =
      item.kind === 'legion' ? 'Ausheben' : isTransport ? 'Fähre bauen' : 'Schiff bauen';

    return `
      <article class="recruit-item-card ${isTransport ? 'is-transport' : ''}" data-item-card="${esc(item.id)}">
        <div class="recruit-item-top">
          <h4>${esc(item.label)}</h4>
          ${typeTag}
        </div>
        <p class="recruit-item-desc">${esc(item.description)}</p>
        <div class="recruit-item-meta">${esc(metaLine)}</div>
        <div class="recruit-item-footer">
          <div class="recruit-cost-group">
            <span class="recruit-cost-gold">${item.costGold} Gold</span>
            <span class="recruit-cost-days">${item.buildDays} Tage</span>
          </div>
          <button
            type="button"
            class="btn ${isTransport ? 'btn-primary' : 'btn-recruit-action'}"
            data-recruit-item="${esc(item.id)}"
            ${canAfford ? '' : 'disabled'}
            title="${canAfford ? `${item.label} für ${item.costGold} Gold in Auftrag geben` : `Nicht genug Gold (${item.costGold} Gold benötigt)`}"
          >
            ${actionLabel}
          </button>
        </div>
      </article>
    `;
  }

  _bindInteractions() {
    if (!this._backdrop) return;

    const closeBtn = this._backdrop.querySelector('[data-recruit-close]');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => this.close());
    }

    const portSel = /** @type {HTMLSelectElement | null} */ (
      this._backdrop.querySelector('#recruit-select-port')
    );
    if (portSel) {
      portSel.addEventListener('change', () => {
        this._selectedPortId = portSel.value || null;
      });
    }

    const citySel = /** @type {HTMLSelectElement | null} */ (
      this._backdrop.querySelector('#recruit-select-city')
    );
    if (citySel) {
      citySel.addEventListener('change', () => {
        this._selectedCityId = citySel.value || null;
      });
    }

    this._backdrop.querySelectorAll('[data-recruit-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const itemId = btn.getAttribute('data-recruit-item');
        if (!itemId) return;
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
                : 'Bauauftrag konnte nicht gestartet werden',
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

    this._backdrop.querySelectorAll('[data-cancel-order]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const raw = btn.getAttribute('data-cancel-order');
        const orderId = raw ? Number(raw) : NaN;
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
        this._render(true);
      });
    });
  }
}
