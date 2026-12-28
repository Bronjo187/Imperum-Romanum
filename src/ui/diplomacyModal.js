// @ts-check

/**
 * Umbra-Gold-Modal für eingehende KI-Diplomatie-Meldungen & Angebote
 * (Kriegserklärung, Friedens- oder Bündnisangebot) mit Auto-Pause über `modalPauseCount`.
 */

export const FACTION_LABELS = Object.freeze({
  etruscans: 'Etrusker (Veji)',
  samnites: 'Samniten (Bovianum)',
  magna_graecia: 'Magna Graecia (Tarent)',
  carthage: 'Karthago',
  macedon: 'Makedonien (Pella)',
  hellas: 'Griechische Poleis (Athen)',
  egypt: 'Ptolemäer (Alexandria)',
  seleucids: 'Seleukiden (Antiochia)',
  gauls: 'Gallier (Gergovia)',
  celtiberians: 'Keltiberer (Numantia)',
  iberians: 'Iberer (Tarraco)',
  lusitanians: 'Lusitaner (Olisipo)',
  britons: 'Britannier (Camulodunum)',
  belgae: 'Belger (Durocortorum)',
  germans: 'Germanen (Mattium)',
  suiones: 'Suionen (Skara)',
  rome: 'Rom',
});

/** @param {string} str */
function esc(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export class DiplomacyModal {
  /**
   * @param {object} params
   * @param {HTMLElement} params.modalHost
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../time/timeSystem.js').TimeSystem} params.timeSystem
   * @param {import('../core/commandDispatcher.js').CommandDispatcher} params.commandDispatcher
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   */
  constructor({ modalHost, gameState, timeSystem, commandDispatcher, eventBus }) {
    this._modalHost = modalHost;
    this._gameState = gameState;
    this._timeSystem = timeSystem;
    this._dispatcher = commandDispatcher;
    this._eventBus = eventBus;

    this._isOpen = false;
    /** @type {HTMLElement | null} */
    this._backdrop = null;
    /** @type {symbol | null} */
    this._pauseToken = null;
    /** @type {any} */
    this._activeOffer = null;

    this._onKeyDown = (e) => {
      if (this._isOpen && e.key === 'Escape') {
        e.stopPropagation();
        this.close();
      }
    };

    // Eingehende KI-Kriegserklärung gegen Rom
    this._eventBus.on('diplomacy:warDeclared', (payload) => {
      if (!payload || payload.faction === 'rome' || payload.targetFaction !== 'rome') return;
      const fromLabel = FACTION_LABELS[/** @type {keyof typeof FACTION_LABELS} */ (payload.faction)] || payload.faction;
      this.open({
        kind: 'war_declared',
        fromFaction: payload.faction,
        category: 'KRIEGSERKLÄRUNG · GESANDTSCHAFT',
        title: `${fromLabel} erklärt Rom den Krieg`,
        description: payload.casusBelli
          ? `Ein Herold aus ${fromLabel} überbringt eine formelle Kriegserklärung (${payload.casusBelli}). Die Republik muss sich zur Verteidigung bereitmachen.`
          : `Ein Herold aus ${fromLabel} überbringt eine formelle Kriegserklärung an den Senat und das Volk von Rom.`,
        primaryLabel: 'Zu den Waffen',
        secondaryLabel: null,
      });
    });

    // Eingehendes KI-Friedens- oder Bündnisangebot
    this._eventBus.on('diplomacy:incomingOffer', (payload) => {
      if (!payload || !payload.fromFaction) return;
      const fromLabel =
        FACTION_LABELS[/** @type {keyof typeof FACTION_LABELS} */ (payload.fromFaction)] ||
        payload.fromFaction;
      const offerType = payload.offerType || 'peace';
      const terms = payload.terms || 'white_peace';
      const title =
        payload.title ||
        (offerType === 'alliance'
          ? `Bündnisangebot: ${fromLabel}`
          : `Friedensangebot: ${fromLabel}`);
      const description =
        payload.description ||
        (offerType === 'alliance'
          ? `Gesandte aus ${fromLabel} schlagen ein feierliches Bündnis mit der Römischen Republik vor.`
          : `Gesandte aus ${fromLabel} ersuchen den Senat um Frieden (${terms === 'tribute' ? 'Tributzahlung' : 'Weißer Frieden'}).`);

      this.open({
        kind: offerType,
        fromFaction: payload.fromFaction,
        terms,
        category: 'DIPLOMATIE · EINGEHENDES ANGEBOT',
        title,
        description,
        primaryLabel: 'Annehmen',
        secondaryLabel: 'Ablehnen',
      });
    });
  }

  get isOpen() {
    return this._isOpen;
  }

  /**
   * Öffnet das Diplomatie-Modal mit Auto-Pause (`modalPauseCount++`).
   * @param {any} offer
   */
  open(offer) {
    if (!offer) return;
    this._activeOffer = offer;

    if (!this._isOpen) {
      this._isOpen = true;
      if (this._gameState.config?.autoPauseOnModal !== false) {
        this._pauseToken = this._timeSystem.pauseStack.pushModalPause(`Diplomatie: ${offer.title}`);
      }
      window.addEventListener('keydown', this._onKeyDown, true);
    }

    this._render();
  }

  close() {
    if (!this._isOpen) return;
    this._isOpen = false;
    this._activeOffer = null;
    window.removeEventListener('keydown', this._onKeyDown, true);

    if (this._backdrop && this._backdrop.parentNode) {
      this._backdrop.parentNode.removeChild(this._backdrop);
    }
    this._backdrop = null;

    if (this._pauseToken !== null) {
      this._timeSystem.pauseStack.popModalPause(this._pauseToken);
      this._pauseToken = null;
    }
  }

  _render() {
    const offer = this._activeOffer;
    if (!offer) return;

    if (this._backdrop && this._backdrop.parentNode) {
      this._backdrop.parentNode.removeChild(this._backdrop);
    }

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-layer dip-modal-layer is-open';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', offer.title);

    backdrop.innerHTML = `
      <div class="dip-modal-card">
        <div class="dip-modal-kicker">${esc(offer.category || 'DIPLOMATIE')}</div>
        <h3 class="dip-modal-title">${esc(offer.title)}</h3>
        <p class="dip-modal-desc">${esc(offer.description)}</p>
        <div class="dip-modal-actions">
          <button type="button" class="btn btn-primary btn-sm" data-dip-modal-primary>
            ${esc(offer.primaryLabel || 'Bestätigen')}
          </button>
          ${
            offer.secondaryLabel
              ? `<button type="button" class="btn btn-secondary btn-sm" data-dip-modal-secondary>${esc(offer.secondaryLabel)}</button>`
              : ''
          }
        </div>
      </div>
    `;

    const primaryBtn = backdrop.querySelector('[data-dip-modal-primary]');
    primaryBtn?.addEventListener('click', () => {
      if (offer.kind === 'peace' && offer.fromFaction) {
        const res = this._dispatcher.dispatch({
          type: 'OFFER_PEACE',
          faction: 'rome',
          targetFaction: offer.fromFaction,
          terms: offer.terms || 'white_peace',
        });
        if (!res.ok) {
          this._eventBus.emit('ui:feedback', {
            tone: 'error',
            message: 'Friedensangebot konnte nicht angenommen werden.',
          });
        }
      }
      this.close();
    });

    const secondaryBtn = backdrop.querySelector('[data-dip-modal-secondary]');
    secondaryBtn?.addEventListener('click', () => {
      this._eventBus.emit('ui:feedback', {
        tone: 'info',
        message: 'Diplomatisches Angebot abgelehnt.',
      });
      this.close();
    });

    this._backdrop = backdrop;
    this._modalHost.appendChild(backdrop);
  }
}
