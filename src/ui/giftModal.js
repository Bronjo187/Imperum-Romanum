// @ts-check

import { DIPLOMACY_CONFIG, computeGiftRelationDelta, getDiplomacyRelation } from '../gameplay/diplomacyModule.js';

/** Schrittweite der Regler. */
const STEP = 5;

const RECIPIENTS = Object.freeze({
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
  britons: 'die Britannier',
  belgae: 'die Belger',
  germans: 'die Germanen',
  suiones: 'die Suionen',
});

/** @param {number} n */
export function formatSigned(n) {
  return n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0';
}

/** @param {string} key @param {string} label */
function sliderHtml(key, label) {
  return `
    <div class="gabe" data-gift-row="${key}">
      <label for="gift-${key}">${label}</label>
      <output for="gift-${key}"></output>
      <input id="gift-${key}" type="range" min="0" step="${STEP}" value="0">
    </div>`;
}

/**
 * Geschenk-Fenster: Gold und Getreide per Regler an ein Reich senden (`SEND_DIPLOMATIC_GIFT`).
 * Hält keine Spiellogik; die Zeit läuft weiter, Vorräte werden über `update()` nachgeführt.
 */
export class GiftModal {
  /**
   * @param {object} params
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../core/commandDispatcher.js').CommandDispatcher | null} params.commandDispatcher
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   * @param {() => void} params.onClose
   */
  constructor({ gameState, commandDispatcher, eventBus, onClose }) {
    this._gameState = gameState;
    this._dispatcher = commandDispatcher;
    this._eventBus = eventBus;
    this._onClose = onClose;
    /** @type {HTMLElement | null} */
    this._el = null;
    this._realmId = '';
    this._viewKey = '';

    // Esc schließt nur dieses Fenster, nicht das Diplomatie-Fenster dahinter
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this._el || e.key !== 'Escape') return;
        e.stopImmediatePropagation();
        this.close();
      },
      true
    );
    // Ein Ereignis-Dialog braucht die Bühne
    this._eventBus.on('time:pauseChanged', (pause) => {
      if (this._el && pause.modalPauseCount > 0) this.close();
    });
  }

  /** @param {string} realmId */
  open(realmId) {
    this.close();
    this._realmId = realmId;
    this._viewKey = '';
    const title = `Geschenk an ${RECIPIENTS[/** @type {keyof typeof RECIPIENTS} */ (realmId)] || realmId}`;
    const el = document.createElement('div');
    el.className = 'modal-layer geschenk-grund';
    el.innerHTML = `
      <div class="rf-modal geschenk" role="dialog" aria-modal="true" aria-label="${title}">
        <header class="rf-header">
          <h3 class="rf-title">${title}</h3>
          <button type="button" class="rf-close" data-gift-close aria-label="Schließen">✕</button>
        </header>
        <div class="geschenk-inhalt">
          ${sliderHtml('gold', 'Gold')}
          ${sliderHtml('grain', 'Getreide')}
          <div class="wirkung">
            <span>Beziehung</span><strong></strong>
            <div class="dip-rel-track"><i class="vorher"></i><i class="nachher"></i></div>
            <p aria-live="polite"></p>
          </div>
          <div class="geschenk-knoepfe">
            <button type="button" class="btn" data-gift-close>Abbrechen</button>
            <button type="button" class="btn is-haupt" data-gift-send>Geschenk senden</button>
          </div>
        </div>
      </div>`;
    el.addEventListener('input', () => this.update());
    el.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target === el || target?.closest('[data-gift-close]')) this.close();
      else if (target?.closest('[data-gift-send]')) this._send();
    });
    document.body.append(el);
    this._el = el;
    this.update();
    this._slider('gold').focus();
  }

  close() {
    if (!this._el) return;
    this._el.remove();
    this._el = null;
    this._onClose();
  }

  /** @param {'gold' | 'grain'} key */
  _slider(key) {
    return /** @type {HTMLInputElement} */ (this._el?.querySelector(`#gift-${key}`));
  }

  /** Führt Vorräte, Regler und Vorschau nach (nur bei echter Änderung). */
  update() {
    if (!this._el) return;
    const rel = getDiplomacyRelation(this._gameState, 'rome', this._realmId);
    if (!rel || rel.status === 'war') {
      this.close();
      return;
    }
    const rome = this._gameState.factions.rome;
    const relation = Math.round(rel.relation);
    const stock = {
      gold: Math.floor(rome?.politics?.treasury || 0),
      grain: Math.floor(rome?.grain || 0),
    };
    const gold = this._slider('gold');
    const grain = this._slider('grain');
    const key = `${relation}|${stock.gold}|${stock.grain}|${gold.value}|${grain.value}`;
    if (key === this._viewKey) return;

    // Regler endet beim Vorrat oder dort, wo mehr nichts mehr bringt
    const room = Math.min(DIPLOMACY_CONFIG.GIFT_MAX_RELATION_DELTA, DIPLOMACY_CONFIG.RELATION_MAX - relation);
    const rows = /** @type {const} */ ([
      ['gold', gold, DIPLOMACY_CONFIG.GIFT_RELATION_PER_GOLD],
      ['grain', grain, DIPLOMACY_CONFIG.GIFT_RELATION_PER_GRAIN],
    ]);
    for (const [name, input, perUnit] of rows) {
      const useful = Math.ceil(room / perUnit / STEP) * STEP;
      const max = Math.min(Math.floor(stock[name] / STEP) * STEP, useful);
      input.max = String(max);
      input.disabled = max <= 0;
      input.style.setProperty('--anteil', `${max > 0 ? (Number(input.value) / max) * 100 : 0}%`);
      const out = input.parentElement?.querySelector('output');
      if (out) out.innerHTML = `${input.value} <small>Vorrat ${stock[name]}</small>`;
    }

    const { raw, delta } = computeGiftRelationDelta(Number(gold.value), Number(grain.value), relation);
    const pct = (/** @type {number} */ v) => `${(v + 100) / 2}%`;
    const q = (/** @type {string} */ sel) => /** @type {HTMLElement} */ (this._el?.querySelector(sel));
    q('.wirkung strong').textContent = delta
      ? `${formatSigned(relation)} → ${formatSigned(relation + delta)}`
      : formatSigned(relation);
    q('.vorher').style.left = pct(relation);
    q('.nachher').style.left = pct(relation + delta);
    q('.wirkung p').textContent = raw > delta ? `Mehr als +${delta} bringt ein einzelnes Geschenk nicht.` : '';
    /** @type {HTMLButtonElement} */ (q('[data-gift-send]')).disabled = delta <= 0;
    this._viewKey = `${relation}|${stock.gold}|${stock.grain}|${gold.value}|${grain.value}`;
  }

  _send() {
    if (!this._dispatcher) return;
    const res = this._dispatcher.dispatch({
      type: 'SEND_DIPLOMATIC_GIFT',
      faction: 'rome',
      targetFaction: this._realmId,
      gold: Number(this._slider('gold').value),
      grain: Number(this._slider('grain').value),
    });
    if (!res.ok) {
      const message =
        res.reason === 'insufficient_treasury'
          ? 'Nicht genug Gold für dieses Geschenk.'
          : res.reason === 'insufficient_grain'
            ? 'Nicht genug Getreide für dieses Geschenk.'
            : 'Das Geschenk kann derzeit nicht gesandt werden.';
      this._eventBus.emit('ui:feedback', { tone: 'error', message });
      return;
    }
    this._eventBus.emit('ui:feedback', {
      tone: 'info',
      message: `Geschenk gesandt (Beziehung ${formatSigned(res.relationDelta)}, jetzt ${formatSigned(Math.round(res.relation))}).`,
    });
    this.close();
  }
}
