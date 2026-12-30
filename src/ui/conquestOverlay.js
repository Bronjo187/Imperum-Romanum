// @ts-check

import { FACTION_LABELS } from './diplomacyModal.js';
import {
  DIPLOMACY_CONFIG,
  getFabricateCasusBelliCost,
  getDiplomacyRelation,
  hasValidCasusBelli,
  isDiplomaticFaction,
} from '../gameplay/diplomacyModule.js';
import { buildAttackTargetCommands, computeCityInfoCardData } from './conquestUiLogic.js';
import { CAMPAIGN_CONFIG } from '../gameplay/campaignModule.js';
import { ensureCuriaPolitics } from '../gameplay/politicsModule.js';
import { TIME_CONFIG } from '../time/timeConfig.js';

/**
 * Verwaltet zwei schwebende 3D-verankerte HTML/SVG-Overlays (laufen über realDeltaTime,
 * funktionieren auch bei Pause):
 * 1. Auswahlmenü über entdeckter feindlicher/neutraler Stadt oder Lager:
 *    - Links, nur bei Lagern: Schwert-Piktogramm ("Zerstören & plündern" -> mode: 'raze')
 *    - Rechts: Stadtkrone-/Lorbeer-Piktogramm ("Einnehmen & verschonen" -> mode: 'occupy')
 * 2. Kompakte Stadt-Info-Karte beim Hover oder Klick auf eine eigene/besetzte römische Stadt:
 *    - Steuereinnahmen (+taxIncomePerDay Gold/Tag)
 *    - Pflichten (-upkeepGrainPerDay Getreide/Tag, Loyalität % mit Trend-Pfeil)
 *    - Warnhinweise bei Getreidemangel, fehlender Garnison/Legion oder Aufstandsgefahr
 */
export class ConquestOverlay {
  /**
   * @param {object} params
   * @param {HTMLElement} params.menuEl
   * @param {HTMLElement} params.cityCardEl
   * @param {import('../map/mapModule.js').MapModule} params.mapModule
   * @param {import('../units/unitsModule.js').UnitsModule} params.unitsModule
   * @param {import('../units/unitRenderer.js').UnitRenderer | null} [params.unitRenderer]
   * @param {import('../core/commandDispatcher.js').CommandDispatcher} params.commandDispatcher
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   */
  constructor({
    menuEl,
    cityCardEl,
    mapModule,
    unitsModule,
    unitRenderer = null,
    commandDispatcher,
    gameState,
    eventBus,
  }) {
    this._menuEl = menuEl;
    this._cityCardEl = cityCardEl;
    this._mapModule = mapModule;
    this._mapGrid = mapModule.grid;
    this._mapRenderer3D = mapModule.renderer3D;
    this._unitsModule = unitsModule;
    this._unitRenderer = unitRenderer;
    this._dispatcher = commandDispatcher;
    this._gameState = gameState;
    this._eventBus = eventBus;

    /** Aktuelles 2-Piktogramme-Auswahlmenü */
    /** @type {{ targetId: string, unitIds: number[] } | null} */
    this._activeMenu = null;

    /** Aktuell gehoverte / gepinnte eigene Stadt für die Info-Karte */
    /** @type {string | null} */
    this._hoveredCityId = null;
    /** @type {string | null} */
    this._pinnedCityId = null;
    /** Signatur-Cache für Zero-GC-DOM-Updates der Info-Karte */
    this._lastCardSignature = '';

    /** Wiederverwendbares Projektionsergebnis (Zero-GC) */
    this._projOut = { x: 0, y: 0, inView: false };

    this._menuTitleEl = menuEl.querySelector('.conquest-menu-title');
    this._razeBtn = /** @type {HTMLButtonElement | null} */ (
      menuEl.querySelector('[data-conquest-mode="raze"]')
    );
    this._occupyBtn = /** @type {HTMLButtonElement | null} */ (
      menuEl.querySelector('[data-conquest-mode="occupy"]')
    );

    this._boundOnWindowPointerDown = this._onWindowPointerDown.bind(this);
    this._boundOnKeyDown = this._onKeyDown.bind(this);

    this._bindEvents();
  }

  _bindEvents() {
    if (this._razeBtn) {
      this._razeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._dispatchMode('raze');
      });
      this._razeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    }
    if (this._occupyBtn) {
      this._occupyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._dispatchMode('occupy');
      });
      this._occupyBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    }

    this._cityCardEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    this._cityCardEl.addEventListener('click', (e) => {
      const dip = /** @type {HTMLElement} */ (e.target).closest('[data-city-dip]');
      if (dip) {
        this._runDiplomacyAction(dip.getAttribute('data-city-dip'), dip.getAttribute('data-faction'));
        return;
      }
      const btn = /** @type {HTMLElement} */ (e.target).closest('[data-city-cmd]');
      if (!btn) return;
      const res = this._dispatcher.dispatch({
        type: btn.getAttribute('data-city-cmd'),
        faction: 'rome',
        cityId: btn.getAttribute('data-city-id'),
      });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', { tone: 'error', message: 'Derzeit nicht möglich' });
      }
      this._lastCardSignature = '';
    });

    window.addEventListener('pointerdown', this._boundOnWindowPointerDown, true);
    window.addEventListener('keydown', this._boundOnKeyDown);

    // EventBus-Verdrahtung von UnitInput & Kampagne
    this._eventBus.on('ui:conquestMenuOpen', ({ targetId, unitIds }) => {
      this.openMenu(targetId, unitIds);
    });
    this._eventBus.on('ui:conquestMenuClose', () => {
      this.closeMenu();
    });
    this._eventBus.on('units:selectionChanged', ({ selectedUnitIds }) => {
      if (!this._activeMenu) return;
      const landIds = this._filterOwnLandUnits(selectedUnitIds);
      if (landIds.length === 0) {
        this.closeMenu();
      } else {
        this._activeMenu.unitIds = landIds;
      }
    });
    this._eventBus.on('ui:cityHover', ({ cityId }) => {
      this._hoveredCityId = cityId || null;
    });
    this._eventBus.on('ui:citySelect', ({ cityId }) => {
      this._pinnedCityId = cityId || null;
      if (this._pinnedCityId) {
        this._lastCardSignature = '';
      }
    });

    const closeIfTargetChanged = (payload) => {
      const id = payload?.targetId ?? payload?.cityId ?? null;
      if (this._activeMenu && id && this._activeMenu.targetId === id) {
        this.closeMenu();
      }
      if (id && this._pinnedCityId === id) {
        const city = this._mapGrid.getCity(id);
        if (!city) this._pinnedCityId = null;
      }
      this._lastCardSignature = '';
    };

    this._eventBus.on('campaign:targetRazed', closeIfTargetChanged);
    this._eventBus.on('campaign:targetOccupied', closeIfTargetChanged);
    this._eventBus.on('campaign:cityRevolted', closeIfTargetChanged);
    this._eventBus.on('campaign:cityRecaptured', closeIfTargetChanged);
    this._eventBus.on('campaign:cityRebuilt', closeIfTargetChanged);
  }

  /** @returns {boolean} */
  get isMenuOpen() {
    return this._activeMenu !== null;
  }

  /** @returns {boolean} */
  get isCityPinned() {
    return this._pinnedCityId !== null;
  }

  /**
   * Öffnet das 2-Piktogramme-Auswahlmenü über dem Ziel.
   * @param {string} targetId
   * @param {number[]} unitIds
   */
  openMenu(targetId, unitIds) {
    const city = this._mapGrid.getCity(targetId);
    const landIds = this._filterOwnLandUnits(unitIds);
    if (!city || city.faction === 'rome' || city.razed || landIds.length === 0) {
      this.closeMenu();
      return;
    }

    this._activeMenu = { targetId: city.id, unitIds: landIds };
    if (this._menuTitleEl) {
      this._menuTitleEl.textContent = city.name;
    }
    // Zerstören direkt gibt es nur für Lager; Städte erst nach der Einnahme (Bauen-Tab)
    if (this._razeBtn) this._razeBtn.hidden = city.type !== 'camp';
    this._menuEl.hidden = false;
    this._positionElementAboveCity(this._menuEl, city, 2.3, 18);
  }

  closeMenu() {
    if (!this._activeMenu && this._menuEl.hidden) return;
    this._activeMenu = null;
    this._menuEl.hidden = true;
  }

  clearPinnedCity() {
    this._pinnedCityId = null;
  }

  /**
   * Sendet für alle ausgewählten eigenen Landeinheiten den ATTACK_TARGET-Befehl
   * über CommandDispatcher und schließt das Overlay sofort.
   * @param {'raze' | 'occupy'} mode
   */
  _dispatchMode(mode) {
    if (!this._activeMenu) return;
    const { targetId, unitIds } = this._activeMenu;
    const city = this._mapGrid.getCity(targetId);

    const commands = buildAttackTargetCommands({
      unitIds,
      unitsModule: this._unitsModule,
      targetId,
      mode,
      faction: 'rome',
    });

    this.closeMenu();

    if (commands.length === 0) return;

    let okCount = 0;
    let lastReason = null;
    const marchingIds = [];
    for (let i = 0; i < commands.length; i++) {
      const res = this._dispatcher.dispatch(commands[i]);
      if (res && res.ok) {
        okCount++;
        marchingIds.push(commands[i].unitId);
      } else if (res && res.reason) {
        lastReason = res.reason;
      }
    }

    // Überfahrten gemeinsam befohlener Legionen reisen als Verband
    this._unitsModule.formConvoy(marchingIds);

    if (okCount === 0) {
      if (city && this._unitRenderer) {
        this._unitRenderer.flashRejectedTile(city.col, city.row);
      }
      const message =
        lastReason === 'needs_transport'
          ? 'Keine freie Fähre verfügbar — baue Transportschiffe in der Werft'
          : lastReason === 'unreachable'
            ? 'Ziel nicht erreichbar (kein direkter Weg)'
            : 'Angriffsbefehl nicht möglich';
      this._eventBus.emit('ui:feedback', { tone: 'error', message });
      return;
    }

    const modeLabel = mode === 'raze' ? 'Zerstören & plündern' : 'Einnehmen & verschonen';
    const targetName = city ? city.name : targetId;
    this._eventBus.emit('ui:feedback', {
      tone: 'info',
      message:
        okCount > 1
          ? `${okCount} Legionen marschieren auf ${targetName} (${modeLabel})`
          : `Befehl erteilt: ${targetName} — ${modeLabel}`,
    });
  }

  /**
   * Wird im Render-Frame über realDeltaTime aufgerufen (läuft auch in Pause).
   * Aktualisiert die 3D-Screen-Position beider Overlays sowie die Daten der Stadt-Info-Karte.
   */
  update() {
    // 1) 2-Piktogramme-Auswahlmenü nachführen
    if (this._activeMenu) {
      const city = this._mapGrid.getCity(this._activeMenu.targetId);
      if (!city || city.faction === 'rome' || city.razed) {
        this.closeMenu();
      } else {
        this._positionElementAboveCity(this._menuEl, city, 2.3, 18);
      }
    }

    // 2) Stadt-Info-Karte (Hover oder gepinnter Klick auf eigene/besetzte Stadt)
    const activeCityId = this._pinnedCityId || this._hoveredCityId;
    if (!activeCityId || this._activeMenu) {
      if (!this._cityCardEl.hidden) {
        this._cityCardEl.hidden = true;
        this._lastCardSignature = '';
      }
      return;
    }

    const city = this._mapGrid.getCity(activeCityId);
    if (city && city.razed && city.type !== 'camp') {
      this._renderRuinCard(city);
      this._cityCardEl.hidden = false;
      this._positionElementAboveCity(this._cityCardEl, city, 2.5, 16);
      return;
    }
    if (city && !city.razed && city.faction !== 'rome' && this._pinnedCityId === activeCityId) {
      this._renderForeignCard(city);
      this._cityCardEl.hidden = false;
      this._positionElementAboveCity(this._cityCardEl, city, 2.5, 16);
      return;
    }
    if (!city || city.faction !== 'rome' || city.razed) {
      if (this._pinnedCityId === activeCityId) this._pinnedCityId = null;
      this._cityCardEl.hidden = true;
      this._lastCardSignature = '';
      return;
    }

    const data = computeCityInfoCardData({
      city,
      romeFaction: this._gameState.factions.rome,
      units: this._unitsModule.getAllUnits(),
    });
    if (!data) {
      this._cityCardEl.hidden = true;
      return;
    }

    this._renderCityCard(data);
    this._cityCardEl.hidden = false;
    this._positionElementAboveCity(this._cityCardEl, city, 2.5, 16);
  }

  /** Fremde Stadt: Besitzer, Beziehung und diplomatische Möglichkeiten. */
  _renderForeignCard(city) {
    const faction = city.faction;
    const state = this._gameState;
    const owner =
      FACTION_LABELS[faction] ||
      { barbarians: 'Barbaren', pirates: 'Piraten', neutral: 'Niemand (herrenlos)' }[faction] ||
      faction;
    const rel = isDiplomaticFaction(faction) ? getDiplomacyRelation(state, 'rome', faction) : null;
    const tick = state.getTimeSnapshot().ticks.base;
    const treasury = Math.floor(ensureCuriaPolitics(state.factions.rome)?.treasury ?? 0);
    const row = (label, value) =>
      `<div class="city-card-row"><span>${label}</span><strong class="city-val-muted">${value}</strong></div>`;
    const button = (action, label, enabled = true) =>
      `<button type="button" class="city-card-btn" data-city-dip="${action}" data-faction="${faction}" ${enabled ? '' : 'disabled'}>${label}</button>`;

    let body = row('Besitzer', owner);
    let actions = '';
    if (!rel) {
      body += row('Beziehung', faction === 'neutral' ? 'Keine' : 'Immer feindlich');
    } else {
      const status = rel.status || 'neutral';
      const hasCb = hasValidCasusBelli(state, 'rome', faction, tick);
      const labels = { neutral: 'Frieden', war: 'Krieg', truce: 'Waffenruhe', alliance: 'Bündnis', client: 'Klientelstaat' };
      body += row('Status', status === 'neutral' && rel.pact ? 'Handelspakt' : labels[status] || status);
      body += row('Beziehung', `${rel.relation > 0 ? '+' : ''}${Math.round(rel.relation)}`);
      if (status === 'war') {
        const score = Math.round(rel.warScore || 0);
        body += row('Kriegsstand', `${score > 0 ? '+' : ''}${score}`);
        actions =
          button('white_peace', 'Weißer Frieden') +
          button('tribute', 'Tribut fordern', score >= DIPLOMACY_CONFIG.TRIBUTE_MIN_WAR_SCORE) +
          button('subjugate', 'Unterwerfen', score >= DIPLOMACY_CONFIG.SUBJUGATE_MIN_WAR_SCORE);
      } else {
        actions = button('gift', 'Geschenk senden');
        if (status === 'neutral') {
          actions +=
            button(
              'provoke',
              `Grenzstreit (${DIPLOMACY_CONFIG.PROVOKE_COST_GOLD} Gold)`,
              treasury >= DIPLOMACY_CONFIG.PROVOKE_COST_GOLD && !(rel.provokeCooldownUntilBaseTick > tick)
            ) +
            button(
              'fabricate',
              hasCb ? 'Kriegsgrund bereit' : `Kriegsgrund (${getFabricateCasusBelliCost(rel)} Gold)`,
              !hasCb && !(rel.fabricatingUntilBaseTick > tick) && treasury >= getFabricateCasusBelliCost(rel)
            ) +
            button('war', hasCb ? 'Krieg erklären' : 'Krieg erklären (ohne Grund)');
        } else if (status === 'alliance' || status === 'client') {
          actions += button('break', 'Vertrag auflösen');
        }
      }
      actions += button('open', 'Zur Diplomatie');
    }

    const html = `
      <div class="city-card-head">
        <span class="city-card-name">${city.name}</span>
        <span class="city-card-badge is-occupied">Fremd</span>
      </div>
      <div class="city-card-grid">${body}</div>
      ${actions}
    `;
    this._cityCardEl.classList.add('is-clickable');
    const signature = `foreign|${city.id}|${html}`;
    if (signature === this._lastCardSignature) return;
    this._lastCardSignature = signature;
    this._cityCardEl.innerHTML = html;
  }

  /**
   * @param {string | null} action
   * @param {string | null} factionId
   */
  _runDiplomacyAction(action, factionId) {
    if (!action || !factionId) return;
    if (action === 'open' || action === 'gift') {
      this.clearPinnedCity();
      this._eventBus.emit('ui:openDiplomacy', { factionId, gift: action === 'gift' });
      return;
    }
    const types = {
      provoke: 'PROVOKE_BORDER_INCIDENT',
      fabricate: 'FABRICATE_CASUS_BELLI',
      war: 'DECLARE_WAR',
      break: 'BREAK_PACT',
      white_peace: 'OFFER_PEACE',
      tribute: 'OFFER_PEACE',
      subjugate: 'OFFER_PEACE',
    };
    const res = this._dispatcher.dispatch({
      type: types[action],
      faction: 'rome',
      targetFaction: factionId,
      ...(types[action] === 'OFFER_PEACE' ? { terms: action } : {}),
    });
    if (!res.ok) {
      this._eventBus.emit('ui:feedback', { tone: 'error', message: 'Das ist derzeit nicht möglich.' });
    }
    this._lastCardSignature = '';
  }

  /** Fenster an der Ruine: Kosten und Knopf zum Wiederaufbau. */
  _renderRuinCard(city) {
    const rome = this._gameState.factions.rome;
    const gold = Math.floor(ensureCuriaPolitics(rome)?.treasury ?? 0);
    const grain = Math.floor(rome.grain ?? 0);
    const { REBUILD_COST_GOLD, REBUILD_COST_GRAIN, REBUILD_TICKS } = CAMPAIGN_CONFIG;
    const perDay = TIME_CONFIG.BASE_TICKS_PER_DAY;
    const building = city.rebuildReadyAtTick >= 0;
    const daysLeft = building
      ? Math.max(1, Math.ceil((city.rebuildReadyAtTick - this._gameState.getTimeSnapshot().ticks.base) / perDay))
      : REBUILD_TICKS / perDay;
    const goldOk = gold >= REBUILD_COST_GOLD;
    const grainOk = grain >= REBUILD_COST_GRAIN;

    // Klickbar nur angeheftet, sonst würde die Karte beim Überfahren flackern
    const pinned = this._pinnedCityId === city.id;
    this._cityCardEl.classList.toggle('is-clickable', pinned);

    const { COLONIA_COST_GOLD, COLONIA_COST_GRAIN, COLONIA_TAX_MULT } = CAMPAIGN_CONFIG;
    const principate = ensureCuriaPolitics(rome)?.senateMode === 'autocracy';
    const coloniaOk = gold >= COLONIA_COST_GOLD && grain >= COLONIA_COST_GRAIN;

    const sig = `ruin|${principate ? 1 : 0}${coloniaOk ? 1 : 0}|${pinned ? 1 : 0}|${city.id}|${building ? 1 : 0}|${daysLeft}|${goldOk ? 1 : 0}|${grainOk ? 1 : 0}`;
    if (sig === this._lastCardSignature) return;
    this._lastCardSignature = sig;

    const row = (label, value, ok) =>
      `<div class="city-card-row"><span>${label}</span><strong class="${ok ? 'city-val-muted' : 'city-val-neg'}">${value}</strong></div>`;
    const body = building
      ? row('Wiederaufbau läuft', `noch ${daysLeft} Tage`, true)
      : `${row('Gold', REBUILD_COST_GOLD, goldOk)}
        ${row('Getreide', REBUILD_COST_GRAIN, grainOk)}
        ${row('Bauzeit', `${daysLeft} Tage`, true)}`;
    const button = building
      ? ''
      : `<button type="button" class="city-card-btn" data-city-cmd="REBUILD_CITY" data-city-id="${city.id}" ${goldOk && grainOk ? '' : 'disabled'}>Wieder aufbauen</button>${
          principate
            ? `<button type="button" class="city-card-btn" data-city-cmd="FOUND_COLONIA" data-city-id="${city.id}" ${coloniaOk ? '' : 'disabled'}>Colonia gründen · ${COLONIA_COST_GOLD} Gold, ${COLONIA_COST_GRAIN} Getreide · ${COLONIA_TAX_MULT}× Steuern</button>`
            : ''
        }`;

    this._cityCardEl.innerHTML = `
      <div class="city-card-head">
        <span class="city-card-name">${city.name}</span>
        <span class="city-card-badge is-occupied">Ruine</span>
      </div>
      <div class="city-card-grid">${body}</div>
      ${button}
    `;
  }

  /**
   * @param {ReturnType<typeof computeCityInfoCardData>} data
   */
  _renderCityCard(data) {
    if (!data) return;
    const isPinned = this._pinnedCityId === data.cityId;
    this._cityCardEl.classList.toggle('is-clickable', isPinned && data.canTakeHostages);
    const sig = `${data.cityId}|${isPinned ? 1 : 0}|${data.occupied ? 1 : 0}|${data.italianCore ? 1 : 0}|${data.taxIncomePerDay}|${data.upkeepGrainPerDay}|${data.upkeepGoldPerDay}|${data.loyalty}|${data.loyaltyDeltaPerDay}|${data.canTakeHostages ? 1 : 0}${data.colonia ? 1 : 0}|${data.garrisonHp}|${data.warnings.join(';')}`;
    if (sig === this._lastCardSignature) return;
    this._lastCardSignature = sig;

    const hostageHtml = data.canTakeHostages
      ? `<button type="button" class="city-card-btn" data-city-cmd="TAKE_HOSTAGES" data-city-id="${data.cityId}">Geiseln nehmen · ${CAMPAIGN_CONFIG.HOSTAGE_COST_GOLD} Gold, ${CAMPAIGN_CONFIG.HOSTAGE_UPKEEP_GOLD}/Tag</button>`
      : '';

    const badgeText = data.colonia
      ? 'Colonia'
      : data.occupied
      ? 'Besetzt'
      : data.italianCore
        ? 'Kernstadt'
        : data.type === 'capital'
        ? 'Hauptstadt'
        : 'Römisch';
    const badgeClass = data.occupied ? 'is-occupied' : 'is-core';
    const deltaSign = data.loyaltyDeltaPerDay > 0 ? `+${data.loyaltyDeltaPerDay}` : `${data.loyaltyDeltaPerDay}`;
    const trendClass =
      data.loyaltyTrend === 'up'
        ? 'is-up'
        : data.loyaltyTrend === 'down'
          ? 'is-down'
          : 'is-flat';

    const upkeepGoldHtml =
      data.upkeepGoldPerDay > 0
        ? `<div class="city-card-row"><span>Garnisons-Sold</span><strong class="city-val-neg">-${data.upkeepGoldPerDay} Gold/Tag</strong></div>`
        : '';

    const warningsHtml =
      data.warnings.length > 0
        ? `<div class="city-card-warnings">${data.warnings
            .map((w) => `<div class="city-card-warning">⚠ ${w}</div>`)
            .join('')}</div>`
        : '';

    this._cityCardEl.innerHTML = `
      <div class="city-card-head">
        <span class="city-card-name">${data.name}</span>
        <span class="city-card-badge ${badgeClass}">${badgeText}</span>
      </div>
      <div class="city-card-grid">
        <div class="city-card-row">
          <span>Steuereinnahmen</span>
          <strong class="city-val-pos">+${data.taxIncomePerDay} Gold/Tag</strong>
        </div>
        <div class="city-card-row">
          <span>Pflichten (Getreide)</span>
          <strong class="${data.upkeepGrainPerDay > 0 ? 'city-val-neg' : 'city-val-muted'}">${data.upkeepGrainPerDay > 0 ? `-${data.upkeepGrainPerDay}` : '0'} Getreide/Tag</strong>
        </div>
        ${upkeepGoldHtml}
        <div class="city-card-row">
          <span>Loyalität</span>
          <strong class="city-loyalty ${trendClass}">${data.loyalty}% <span class="city-trend-arrow">${data.trendSymbol}</span> <small>(${deltaSign}/Tag)</small></strong>
        </div>
      </div>
      ${warningsHtml}
      ${hostageHtml}
    `;
  }

  /**
   * Projiziert eine Stadt (gridToWorld + sichtbare Geländehöhe) in Screen-Koordinaten
   * und klemmt das Overlay sauber innerhalb des Viewports.
   *
   * @param {HTMLElement} el
   * @param {{ col: number, row: number, x?: number, z?: number }} city
   * @param {number} heightOffset
   * @param {number} marginPx
   */
  _positionElementAboveCity(el, city, heightOffset, marginPx) {
    const world = this._mapGrid.gridToWorld(city.col, city.row);
    const wy = this._mapRenderer3D.getSurfaceHeight(world.x, world.z) + heightOffset;
    const proj = this._mapRenderer3D.projectWorldToScreen(world.x, wy, world.z, this._projOut);

    if (!proj.inView) {
      el.style.opacity = '0';
      el.style.pointerEvents = 'none';
      return;
    }

    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const x = Math.max(marginPx + 80, Math.min(vw - marginPx - 80, proj.x));
    // Hohe Karten nahe am oberen Rand klappen unter die Stadt, statt abgeschnitten zu werden
    const height = el.offsetHeight || 0;
    const topSafe = 72;
    const below = proj.y - height < topSafe;
    const y = below
      ? Math.max(topSafe, Math.min(vh - marginPx - height, proj.y + 24))
      : Math.max(marginPx + 64, Math.min(vh - marginPx - 24, proj.y));

    el.style.opacity = '1';
    el.style.pointerEvents = '';
    el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) translate(-50%, ${below ? '0' : '-100%'})`;
  }

  /** @param {number[]} unitIds */
  _filterOwnLandUnits(unitIds) {
    /** @type {number[]} */
    const out = [];
    if (!Array.isArray(unitIds)) return out;
    for (let i = 0; i < unitIds.length; i++) {
      const u = this._unitsModule.getUnitById(unitIds[i]);
      if (u && u.alive && u.faction === 'rome' && u.domain === 'land') {
        out.push(u.id);
      }
    }
    return out;
  }

  /** @param {PointerEvent} e */
  _onWindowPointerDown(e) {
    const target = /** @type {Node | null} */ (e.target);
    if (this._activeMenu && target && !this._menuEl.contains(target)) {
      this.closeMenu();
    }
    if (this._pinnedCityId && target && !this._cityCardEl.contains(target)) {
      // Nur bei Linksklick außerhalb schließen (Rechtsklick-Drag dreht Kamera)
      if (e.button === 0) {
        this._pinnedCityId = null;
      }
    }
  }

  /** @param {KeyboardEvent} e */
  _onKeyDown(e) {
    if (e.code === 'Escape') {
      if (this._activeMenu) {
        e.preventDefault();
        this.closeMenu();
      } else if (this._pinnedCityId) {
        e.preventDefault();
        this._pinnedCityId = null;
      }
    }
  }

  dispose() {
    window.removeEventListener('pointerdown', this._boundOnWindowPointerDown, true);
    window.removeEventListener('keydown', this._boundOnKeyDown);
  }
}
