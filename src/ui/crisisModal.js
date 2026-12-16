// @ts-check

const CRISIS_EFFECT_LABELS = Object.freeze({
  treasury: 'Gold',
  grain: 'Getreide',
  people: 'Volk',
  optimates: 'Optimaten',
  populares: 'Populares',
  militarists: 'Militaristen',
});

/**
 * Fokussiertes Naturkatastrophen- & Krisen-Event-Pop-up (Phase 2 – Schritt 2).
 *
 * - Rendert bei 'politics:crisisTriggered' ein zentriertes Umbra-Gold-Modal mit 3 öffentlichen Statements
 *   (Optimaten / Populares / Militaristen).
 * - Jede Auswahl sendet strikt { type: 'RESOLVE_CRISIS_STATEMENT', faction, eventId, choiceIndex }
 *   über CommandDispatcher.
 * - Arbeitet auf realDeltaTime während der Pause-Stack (modalPauseCount) die Simulation anhält.
 */
export class CrisisModal {
  /**
   * @param {object} params
   * @param {HTMLElement} params.modalHost
   * @param {import('../core/commandDispatcher.js').CommandDispatcher} params.commandDispatcher
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   */
  constructor({ modalHost, commandDispatcher, eventBus }) {
    this._modalHost = modalHost;
    this._dispatcher = commandDispatcher;
    this._eventBus = eventBus;

    /** @type {HTMLElement | null} */
    this._activeBackdrop = null;

    this._eventBus.on('politics:crisisTriggered', ({ factionId, crisis }) => {
      this.show(crisis, factionId || 'rome');
    });

    this._eventBus.on('politics:crisisResolved', () => {
      this.hide();
    });

    this._eventBus.on('politics:crisisCleared', () => {
      this.hide();
    });
  }

  /**
   * @param {any} crisis
   * @param {string} [factionId='rome']
   */
  show(crisis, factionId = 'rome') {
    this.hide();
    if (!crisis || !this._modalHost) return;

    const backdrop = document.createElement('div');
    backdrop.id = 'crisis-modal-backdrop';
    backdrop.className = 'modal-layer dilemma-layer crisis-layer';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'crisis-modal-title');
    backdrop.style.zIndex = '245';

    const card = document.createElement('div');
    card.className = 'dilemma-card crisis-card';

    const crestBar = document.createElement('div');
    crestBar.className = 'dilemma-crest-bar crisis-crest-bar';
    card.appendChild(crestBar);

    const bodyWrap = document.createElement('div');
    bodyWrap.className = 'dilemma-content';

    const header = document.createElement('div');
    header.className = 'dilemma-header';

    const category = document.createElement('span');
    category.className = 'dilemma-category crisis-category';
    category.textContent = crisis.category || 'KRISE DER REPUBLIK';

    const title = document.createElement('h3');
    title.id = 'crisis-modal-title';
    title.className = 'dilemma-title';
    title.textContent = crisis.title;

    header.appendChild(category);
    header.appendChild(title);
    bodyWrap.appendChild(header);

    const desc = document.createElement('p');
    desc.className = 'dilemma-desc';
    desc.textContent = crisis.description;
    bodyWrap.appendChild(desc);

    const choicesHost = document.createElement('div');
    choicesHost.className = 'dilemma-choices crisis-choices';

    const choices = crisis.choices || [];
    for (let i = 0; i < choices.length; i++) {
      const choice = choices[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `dilemma-choice-btn crisis-statement-btn is-${choice.stance || 'optimates'}`;
      btn.dataset.crisisId = crisis.id;
      btn.dataset.choiceIndex = String(i);

      const head = document.createElement('div');
      head.className = 'dilemma-choice-head';

      const labelEl = document.createElement('strong');
      labelEl.className = 'dilemma-choice-label';
      labelEl.textContent = choice.label;
      head.appendChild(labelEl);

      const tagEl = document.createElement('span');
      tagEl.className = `crisis-stance-tag is-${choice.stance || 'optimates'}`;
      tagEl.textContent = choice.tag || choice.stance;
      head.appendChild(tagEl);

      btn.appendChild(head);

      if (choice.description) {
        const subEl = document.createElement('span');
        subEl.className = 'crisis-choice-desc';
        subEl.textContent = choice.description;
        btn.appendChild(subEl);
      }

      const badges = document.createElement('div');
      badges.className = 'dilemma-badges';
      const effects = choice.effects || {};
      const keys = ['treasury', 'grain', 'people', 'optimates', 'populares', 'militarists'];
      for (let k = 0; k < keys.length; k++) {
        const key = keys[k];
        const val = effects[key];
        if (!val) continue;
        const badge = document.createElement('span');
        badge.className = `dilemma-badge ${val > 0 ? 'is-pos' : 'is-neg'}`;
        badge.textContent = `${val > 0 ? '+' : ''}${val} ${CRISIS_EFFECT_LABELS[key]}`;
        badges.appendChild(badge);
      }
      btn.appendChild(badges);

      const choiceIndex = i;
      btn.addEventListener('click', () => {
        this._dispatcher.dispatch({
          type: 'RESOLVE_CRISIS_STATEMENT',
          faction: factionId,
          eventId: crisis.id,
          choiceIndex,
        });
      });

      choicesHost.appendChild(btn);
    }

    bodyWrap.appendChild(choicesHost);

    const footerNote = document.createElement('div');
    footerNote.className = 'dilemma-footer-note';
    footerNote.textContent = 'Öffentliches Statement über Command-Dispatcher · Simulation automatisch pausiert';
    bodyWrap.appendChild(footerNote);

    card.appendChild(bodyWrap);
    backdrop.appendChild(card);
    this._modalHost.appendChild(backdrop);
    this._activeBackdrop = backdrop;
  }

  hide() {
    if (this._activeBackdrop) {
      this._activeBackdrop.remove();
      this._activeBackdrop = null;
    }
  }
}
