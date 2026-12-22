// @ts-check

import { HERO_CATALOG, getHeroUsedCommandWeight } from '../gameplay/heroesModule.js';
import { createChronicleCanvas } from './chronicleIllustrations.js';

/**
 * Antikes SVG-Emblem: Lorbeerkranz + römischer Feldherrn-Helm & Adler in Gold & Purpur.
 * @param {number} [size=72]
 * @returns {string}
 */
export function buildHeroEmblemSvg(size = 72) {
  return `<svg class="hero-emblem-svg" width="${size}" height="${size}" viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <radialGradient id="heroMedallionBg" cx="50%" cy="42%" r="55%">
        <stop offset="0%" stop-color="#6e1f2d"/>
        <stop offset="72%" stop-color="#3c151c"/>
        <stop offset="100%" stop-color="#220f10"/>
      </radialGradient>
      <linearGradient id="heroGoldGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#f5d98a"/>
        <stop offset="50%" stop-color="#c9a24b"/>
        <stop offset="100%" stop-color="#8c6822"/>
      </linearGradient>
    </defs>
    <circle cx="40" cy="40" r="35" fill="url(#heroMedallionBg)" stroke="url(#heroGoldGrad)" stroke-width="2.4"/>
    <circle cx="40" cy="40" r="30.5" fill="none" stroke="rgba(234,220,195,0.28)" stroke-width="1"/>
    <!-- Linker Lorbeerzweig -->
    <path d="M24 61C15 53 12 40 16 26C18 20 22 15 27 12" stroke="url(#heroGoldGrad)" stroke-width="1.8" stroke-linecap="round"/>
    <path d="M18 51L11 49M15 41L9 38M16 31L11 27M21 21L17 16" stroke="#e8c873" stroke-width="2" stroke-linecap="round"/>
    <!-- Rechter Lorbeerzweig -->
    <path d="M56 61C65 53 68 40 64 26C62 20 58 15 53 12" stroke="url(#heroGoldGrad)" stroke-width="1.8" stroke-linecap="round"/>
    <path d="M62 51L69 49M65 41L71 38M64 31L69 27M59 21L63 16" stroke="#e8c873" stroke-width="2" stroke-linecap="round"/>
    <!-- Purpur-Helmbusch (Crista) -->
    <path d="M26 26C30 16 50 16 54 26C48 23 32 23 26 26Z" fill="#a62c3b" stroke="#f0d27f" stroke-width="1.3"/>
    <!-- Römischer Feldherrn-Helm (Galea) -->
    <path d="M28 38C28 28 33 23 40 23C47 23 52 28 52 38L55 43H25L28 38Z" fill="url(#heroGoldGrad)" stroke="#2d1d13" stroke-width="1.2"/>
    <path d="M30 43L32 54L37 51V43H30Z" fill="#d9b45b" stroke="#2d1d13" stroke-width="1"/>
    <path d="M50 43L48 54L43 51V43H50Z" fill="#d9b45b" stroke="#2d1d13" stroke-width="1"/>
    <!-- Stilisierter Legionsadler auf dem Stirnband -->
    <path d="M33 35L40 31L47 35L44 37L40 35L36 37L33 35Z" fill="#2d1d13"/>
    <!-- Unterer Kranz-Knoten -->
    <circle cx="40" cy="64" r="3.2" fill="url(#heroGoldGrad)"/>
  </svg>`;
}

/**
 * Kleines goldenes Lorbeer-Icon für Badges & Heer-Tab.
 * @returns {string}
 */
export function buildLaurelIconSvg() {
  return `<svg class="hero-laurel-svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M8 20c-4-3-5-9-2-14"/>
    <path d="M16 20c4-3 5-9 2-14"/>
    <path d="M6 15l-3-1M5 10l-3-1M18 15l3-1M19 10l3-1"/>
    <circle cx="12" cy="11" r="2.2"/>
  </svg>`;
}

/**
 * HTML-Escaping für sichere Darstellung.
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
 * Steuert das gesamte Kriegshelden-UI (Phase 3C Schritt 2):
 * 1. Einmalige Sammelkarte (Pop-up mit Pause-Stack `modalPauseCount`)
 * 2. HOI4-Kommando-Leiste unten Mitte + aufklappbares Zuweisungs-Pop-over
 * Arbeitet strikt über realDeltaTime (voll bedienbar im Pause-Modus).
 */
export class HeroUI {
  /**
   * @param {object} params
   * @param {HTMLElement} params.dockRoot
   * @param {HTMLElement} params.modalHost
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../time/timeSystem.js').TimeSystem} params.timeSystem
   * @param {import('../units/unitsModule.js').UnitsModule} params.unitsModule
   * @param {import('../units/unitInput.js').UnitInput | null} [params.unitInput]
   * @param {import('../core/commandDispatcher.js').CommandDispatcher} params.commandDispatcher
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   */
  constructor({
    dockRoot,
    modalHost,
    gameState,
    timeSystem,
    unitsModule,
    unitInput = null,
    commandDispatcher,
    eventBus,
  }) {
    this._dockRoot = dockRoot;
    this._modalHost = modalHost;
    this._gameState = gameState;
    this._timeSystem = timeSystem;
    this._unitsModule = unitsModule;
    this._unitInput = unitInput;
    this._commandDispatcher = commandDispatcher;
    this._eventBus = eventBus;

    /** @type {string | null} */
    this._openPopoverHeroId = null;
    /** @type {string | null} */
    this._activeCardHeroId = null;
    /** @type {HTMLElement | null} */
    this._activeCardBackdrop = null;
    /** @type {symbol | number | null} */
    this._activeCardPauseToken = null;

    this._lastDockKey = '';

    this._onDocumentPointerDown = (e) => {
      if (!this._openPopoverHeroId) return;
      const target = /** @type {Node | null} */ (e.target);
      if (target && !this._dockRoot.contains(target)) {
        this._openPopoverHeroId = null;
        this._lastDockKey = '';
        this.update();
      }
    };

    this._onDocumentKeyDown = (e) => {
      if (e.key === 'Escape' && this._openPopoverHeroId) {
        this._openPopoverHeroId = null;
        this._lastDockKey = '';
        this.update();
      }
    };

    document.addEventListener('pointerdown', this._onDocumentPointerDown);
    document.addEventListener('keydown', this._onDocumentKeyDown);

    this._dockRoot.addEventListener('click', (e) => this._handleDockClick(e));
  }

  /**
   * Frame-Update (realDeltaTime): prüft Sammelkarten-Pop-up & rendert Kommando-Leiste bei Änderung.
   */
  update() {
    this._syncUnlockCardModal();
    this._syncCommandDock();
  }

  /**
   * Öffnet einmalig das Sammelkarten-Pop-up für `state.pendingHeroUnlockId` (mit Pause-Stack).
   */
  _syncUnlockCardModal() {
    const pendingId = this._gameState.pendingHeroUnlockId;
    const romeHeroes = this._gameState.factions?.rome?.heroes || {};
    const record = pendingId ? romeHeroes[pendingId] : null;
    const heroDef = pendingId ? HERO_CATALOG[pendingId] : null;

    if (!pendingId || !record || record.cardAcknowledged || !heroDef) {
      if (this._activeCardBackdrop) {
        this._closeUnlockCardModal();
      }
      return;
    }

    if (this._activeCardHeroId === pendingId && this._activeCardBackdrop) {
      return;
    }

    this._openUnlockCardModal(heroDef);
  }

  /**
   * @param {typeof HERO_CATALOG.scipio_africanus} heroDef
   */
  _openUnlockCardModal(heroDef) {
    this._closeUnlockCardModal();

    this._activeCardHeroId = heroDef.id;
    this._activeCardPauseToken = this._timeSystem.pauseStack.pushModalPause(`hero-unlock:${heroDef.id}`);

    const atkPct = Math.round((heroDef.bonuses.attackMult - 1) * 100);
    const dmgPct = Math.round((1 - heroDef.bonuses.damageTakenMult) * 100);
    const spdPct = Math.round((heroDef.bonuses.speedMult - 1) * 100);
    const maxLegions = Math.floor(heroDef.maxCommandWeight / 4);

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-layer hero-unlock-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', `Kriegsheld freigeschaltet: ${heroDef.name}`);

    const card = document.createElement('div');
    card.className = 'modal-card hero-unlock-card';
    card.innerHTML = `
      <div class="hero-card-banner">KRIEGSHELD FREIGESCHALTET</div>
      <div class="hero-card-emblem-wrap">${buildHeroEmblemSvg(86)}</div>
      <h2 class="hero-card-fullname">${esc(heroDef.fullName)}</h2>
      <p class="hero-card-title">„${esc(heroDef.title)}“</p>
      <div class="hero-card-divider" aria-hidden="true"></div>
      <ul class="hero-card-bonuses" aria-label="Passive Feldherrn-Boni">
        <li><strong class="is-pos">+${atkPct} %</strong><span>Angriff</span></li>
        <li><strong class="is-pos">−${dmgPct} %</strong><span>erlittener Schaden</span></li>
        <li><strong class="is-pos">+${spdPct} %</strong><span>Marschtempo</span></li>
        <li><strong class="is-gold">+35 %</strong><span>Volks-Siegesmoral</span></li>
      </ul>
      <div class="hero-card-capacity">
        <strong>Kommando-Limit: ${heroDef.maxCommandWeight}</strong>
        <span>(bis zu ${maxLegions} volle Legionen)</span>
      </div>
      <div class="hero-card-actions">
        <button type="button" class="btn btn-primary hero-card-confirm" data-hero-ack="${esc(heroDef.id)}">
          In den Oberbefehl berufen
        </button>
      </div>
    `;

    if (heroDef.id === 'scipio_africanus') {
      card.querySelector('.hero-card-emblem-wrap')?.replaceWith(createChronicleCanvas('scipio'));
    }

    const confirmBtn = /** @type {HTMLButtonElement | null} */ (card.querySelector('[data-hero-ack]'));
    if (confirmBtn) {
      confirmBtn.addEventListener('click', () => {
        this._commandDispatcher.dispatch({
          type: 'ACK_HERO_CARD',
          faction: 'rome',
          heroId: heroDef.id,
        });
        this._closeUnlockCardModal();
        this._lastDockKey = '';
        this._syncCommandDock();
      });
    }

    backdrop.appendChild(card);
    this._modalHost.appendChild(backdrop);
    this._activeCardBackdrop = backdrop;
  }

  _closeUnlockCardModal() {
    if (this._activeCardBackdrop) {
      this._activeCardBackdrop.remove();
      this._activeCardBackdrop = null;
    }
    if (this._activeCardPauseToken !== null) {
      this._timeSystem.pauseStack.popModalPause(this._activeCardPauseToken);
      this._activeCardPauseToken = null;
    }
    this._activeCardHeroId = null;
  }

  /**
   * Rendert die HOI4-Kommando-Leiste unten Mitte (unsichtbar vor Freischaltung).
   */
  _syncCommandDock() {
    const heroesMap = this._gameState.factions?.rome?.heroes || {};
    const unlockedIds = Object.keys(heroesMap);

    if (unlockedIds.length === 0) {
      if (!this._dockRoot.hidden) {
        this._dockRoot.hidden = true;
        this._dockRoot.innerHTML = '';
        this._openPopoverHeroId = null;
        this._lastDockKey = '';
      }
      return;
    }

    this._dockRoot.hidden = false;

    const allUnits = this._unitsModule.getAllUnits();
    /** @type {import('../units/unitTypes.js').UnitEntity[]} */
    const romanLandUnits = [];
    for (let i = 0; i < allUnits.length; i++) {
      const u = allUnits[i];
      if (u.alive && u.faction === 'rome' && u.domain === 'land') {
        romanLandUnits.push(u);
      }
    }

    const selectedId = this._unitInput ? this._unitInput.selectedUnitId : null;

    let key = `open:${this._openPopoverHeroId || ''}|sel:${selectedId ?? ''}|`;
    for (let i = 0; i < unlockedIds.length; i++) {
      const hid = unlockedIds[i];
      const h = heroesMap[hid];
      const used = getHeroUsedCommandWeight(this._gameState, hid, 'rome');
      key += `h:${hid}:${used}:${(h.assignedUnitIds || []).join(',')}|`;
    }
    for (let i = 0; i < romanLandUnits.length; i++) {
      const u = romanLandUnits[i];
      key += `u:${u.id}:${u.name}:${u.cohortWeight || 1}:${u.heroId || ''}|`;
    }

    if (key === this._lastDockKey) return;
    this._lastDockKey = key;

    let html = '';

    // 1) Pop-over oberhalb der Kommando-Karte (falls geöffnet)
    if (this._openPopoverHeroId && heroesMap[this._openPopoverHeroId] && HERO_CATALOG[this._openPopoverHeroId]) {
      const heroDef = HERO_CATALOG[this._openPopoverHeroId];
      const heroRecord = heroesMap[this._openPopoverHeroId];
      const usedWeight = getHeroUsedCommandWeight(this._gameState, heroDef.id, 'rome');
      const maxWeight = heroDef.maxCommandWeight;
      const atkPct = Math.round((heroDef.bonuses.attackMult - 1) * 100);
      const dmgPct = Math.round((1 - heroDef.bonuses.damageTakenMult) * 100);
      const spdPct = Math.round((heroDef.bonuses.speedMult - 1) * 100);

      const assignedUnits = [];
      const availableUnits = [];
      for (let i = 0; i < romanLandUnits.length; i++) {
        const u = romanLandUnits[i];
        if (u.heroId === heroDef.id || heroRecord.assignedUnitIds.includes(u.id)) {
          assignedUnits.push(u);
        } else if (!u.heroId) {
          availableUnits.push(u);
        }
      }

      const assignedHtml =
        assignedUnits.length === 0
          ? `<div class="hero-pop-empty">Noch keine Verbände unterstellt.</div>`
          : assignedUnits
              .map((u) => {
                const w = u.cohortWeight || 1;
                const isSel = selectedId === u.id;
                return `
                  <div class="hero-pop-row ${isSel ? 'is-selected' : ''}">
                    <button type="button" class="hero-pop-unit-btn" data-hero-select-unit="${u.id}" title="${esc(u.name)} auf der Karte auswählen">
                      <span class="hero-pop-unit-name">${esc(u.name)}</span>
                      <span class="hero-pop-weight mono">${w}/4</span>
                    </button>
                    <button type="button" class="hero-pop-unassign" data-hero-unassign="${esc(heroDef.id)}" data-unit-id="${u.id}" title="${esc(u.name)} abziehen" aria-label="${esc(u.name)} abziehen">✕</button>
                  </div>
                `;
              })
              .join('');

      const availableHtml =
        availableUnits.length === 0
          ? `<div class="hero-pop-empty">Keine weiteren freien Land-Verbände.</div>`
          : availableUnits
              .map((u) => {
                const w = u.cohortWeight || 1;
                const exceeds = usedWeight + w > maxWeight;
                return `
                  <div class="hero-pop-row">
                    <button type="button" class="hero-pop-unit-btn" data-hero-select-unit="${u.id}" title="${esc(u.name)} auf der Karte auswählen">
                      <span class="hero-pop-unit-name">${esc(u.name)}</span>
                      <span class="hero-pop-weight mono">${w}/4</span>
                    </button>
                    <button
                      type="button"
                      class="hero-pop-assign ${exceeds ? 'is-limit' : ''}"
                      data-hero-assign="${esc(heroDef.id)}"
                      data-unit-id="${u.id}"
                      ${exceeds ? 'disabled' : ''}
                      title="${exceeds ? `Limit ${maxWeight}/${maxWeight} erreicht` : `${esc(u.name)} ${heroDef.name} unterstellen`}"
                    >
                      ${exceeds ? `Limit ${maxWeight}/${maxWeight}` : '+ Zuweisen'}
                    </button>
                  </div>
                `;
              })
              .join('');

      html += `
        <div class="hero-command-popover" role="dialog" aria-label="Oberbefehl ${esc(heroDef.name)}">
          <div class="hero-pop-header">
            <div>
              <strong class="hero-pop-name">${esc(heroDef.name)}</strong>
              <span class="hero-pop-cap mono ${usedWeight >= maxWeight ? 'is-full' : ''}">${usedWeight} / ${maxWeight}</span>
            </div>
            <button type="button" class="hero-pop-close" data-hero-close-popover aria-label="Schließen">✕</button>
          </div>
          <div class="hero-pop-bonuses">
            +${atkPct} % Angr. · −${dmgPct} % Schad. · +${spdPct} % Tempo · +35 % Moral
          </div>
          <div class="hero-pop-section">
            <div class="hero-pop-section-title">Unterstellte Verbände (${assignedUnits.length})</div>
            <div class="hero-pop-list">${assignedHtml}</div>
          </div>
          <div class="hero-pop-section">
            <div class="hero-pop-section-title">Verfügbare Land-Verbände (${availableUnits.length})</div>
            <div class="hero-pop-list">${availableHtml}</div>
          </div>
        </div>
      `;
    }

    // 2) Kompakte HOI4-Porträt-Karte(n) unten Mitte
    html += `<div class="hero-command-cards">`;
    for (let i = 0; i < unlockedIds.length; i++) {
      const hid = unlockedIds[i];
      const heroDef = HERO_CATALOG[hid];
      if (!heroDef) continue;
      const usedWeight = getHeroUsedCommandWeight(this._gameState, hid, 'rome');
      const maxWeight = heroDef.maxCommandWeight;
      const pct = Math.min(100, Math.round((usedWeight / Math.max(1, maxWeight)) * 100));
      const isOpen = this._openPopoverHeroId === hid;
      const isFull = usedWeight >= maxWeight;

      html += `
        <button
          type="button"
          class="hero-dock-card ${isOpen ? 'is-open' : ''} ${isFull ? 'is-full' : ''}"
          data-hero-toggle="${esc(hid)}"
          aria-expanded="${String(isOpen)}"
          title="Oberbefehl: ${esc(heroDef.name)} (${usedWeight} / ${maxWeight} Kommando-Gewicht)"
        >
          <span class="hero-dock-emblem">${buildHeroEmblemSvg(36)}</span>
          <span class="hero-dock-body">
            <span class="hero-dock-top">
              <strong class="hero-dock-name">${esc(heroDef.name)}</strong>
              <span class="hero-dock-cap mono ${isFull ? 'is-full' : ''}">${usedWeight} / ${maxWeight}</span>
            </span>
            <span class="hero-dock-bar-track" aria-hidden="true">
              <span class="hero-dock-bar-fill" style="width:${pct}%"></span>
            </span>
          </span>
        </button>
      `;
    }
    html += `</div>`;

    this._dockRoot.innerHTML = html;
  }

  /**
   * @param {MouseEvent} e
   */
  _handleDockClick(e) {
    const target = /** @type {HTMLElement | null} */ (e.target);
    if (!target) return;

    const closeBtn = target.closest('[data-hero-close-popover]');
    if (closeBtn) {
      this._openPopoverHeroId = null;
      this._lastDockKey = '';
      this._syncCommandDock();
      return;
    }

    const toggleBtn = target.closest('[data-hero-toggle]');
    if (toggleBtn) {
      const hid = toggleBtn.getAttribute('data-hero-toggle');
      this._openPopoverHeroId = this._openPopoverHeroId === hid ? null : hid;
      this._lastDockKey = '';
      this._syncCommandDock();
      return;
    }

    const assignBtn = target.closest('[data-hero-assign]');
    if (assignBtn && !assignBtn.hasAttribute('disabled')) {
      const heroId = assignBtn.getAttribute('data-hero-assign');
      const unitId = Number(assignBtn.getAttribute('data-unit-id'));
      if (heroId && Number.isFinite(unitId)) {
        const res = this._commandDispatcher.dispatch({
          type: 'ASSIGN_HERO',
          faction: 'rome',
          heroId,
          unitId,
        });
        if (!res.ok) {
          this._eventBus.emit('ui:feedback', {
            message: res.reason || 'Zuweisung fehlgeschlagen',
            tone: 'error',
          });
        }
        this._lastDockKey = '';
        this._syncCommandDock();
      }
      return;
    }

    const unassignBtn = target.closest('[data-hero-unassign]');
    if (unassignBtn) {
      const heroId = unassignBtn.getAttribute('data-hero-unassign');
      const unitId = Number(unassignBtn.getAttribute('data-unit-id'));
      if (heroId && Number.isFinite(unitId)) {
        this._commandDispatcher.dispatch({
          type: 'UNASSIGN_HERO',
          faction: 'rome',
          heroId,
          unitId,
        });
        this._lastDockKey = '';
        this._syncCommandDock();
      }
      return;
    }

    const selectBtn = target.closest('[data-hero-select-unit]');
    if (selectBtn && this._unitInput) {
      const unitId = Number(selectBtn.getAttribute('data-hero-select-unit'));
      if (Number.isFinite(unitId)) {
        this._unitInput.selectUnit(unitId);
        this._lastDockKey = '';
        this._syncCommandDock();
      }
    }
  }
}
