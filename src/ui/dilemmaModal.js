// @ts-check

const EFFECT_LABELS = Object.freeze({
  grain: 'Getreide',
  senate: 'Senat',
  people: 'Volk',
});

/**
 * Antikes Senat-vs.-Volk-Dilemma-Pop-up (Schritt 5C).
 *
 * - Rendert bei 'politics:dilemmaTriggered' ein zentriertes Modal im dunklen Rot-Gold-Pergament-Stil.
 * - Jede Auswahl sendet strikt einen JSON-Befehl { type: 'RESOLVE_DILEMMA', ... } über commandDispatcher.
 * - Bleibt über realDeltaTime voll bedienbar, während gameDeltaTime über modalPauseCount auf 0.00 ms steht.
 */
export class DilemmaModal {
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

    this._eventBus.on('politics:dilemmaTriggered', ({ factionId, dilemma }) => {
      this.show(dilemma, factionId || 'rome');
    });

    this._eventBus.on('politics:dilemmaResolved', () => {
      this.hide();
    });

    this._eventBus.on('politics:dilemmaCleared', () => {
      this.hide();
    });
  }

  /**
   * @param {any} dilemma
   * @param {string} [factionId='rome']
   */
  show(dilemma, factionId = 'rome') {
    this.hide();
    if (!dilemma || !this._modalHost) return;

    const backdrop = document.createElement('div');
    backdrop.id = 'dilemma-modal-backdrop';
    backdrop.className = 'modal-layer dilemma-layer';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'dilemma-modal-title');
    backdrop.style.zIndex = '240';

    const card = document.createElement('div');
    card.className = 'dilemma-card';

    const crestBar = document.createElement('div');
    crestBar.className = 'dilemma-crest-bar';
    card.appendChild(crestBar);

    const bodyWrap = document.createElement('div');
    bodyWrap.className = 'dilemma-content';

    const header = document.createElement('div');
    header.className = 'dilemma-header';

    const category = document.createElement('span');
    category.className = 'dilemma-category';
    category.textContent = dilemma.category || 'SENATSDEBATTEN & VOLK';

    const title = document.createElement('h3');
    title.id = 'dilemma-modal-title';
    title.className = 'dilemma-title';
    title.textContent = dilemma.title;

    header.appendChild(category);
    header.appendChild(title);
    bodyWrap.appendChild(header);

    const desc = document.createElement('p');
    desc.className = 'dilemma-desc';
    desc.textContent = dilemma.description;
    bodyWrap.appendChild(desc);

    const choicesHost = document.createElement('div');
    choicesHost.className = 'dilemma-choices';

    const choices = dilemma.choices || [];
    for (let i = 0; i < choices.length; i++) {
      const choice = choices[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dilemma-choice-btn';
      btn.dataset.dilemmaId = dilemma.id;
      btn.dataset.choiceId = choice.id;

      const head = document.createElement('div');
      head.className = 'dilemma-choice-head';

      const labelEl = document.createElement('strong');
      labelEl.className = 'dilemma-choice-label';
      labelEl.textContent = choice.label;
      head.appendChild(labelEl);

      if (choice.hint) {
        const hintEl = document.createElement('span');
        hintEl.className = 'dilemma-choice-hint';
        hintEl.textContent = choice.hint;
        head.appendChild(hintEl);
      }

      btn.appendChild(head);

      const badges = document.createElement('div');
      badges.className = 'dilemma-badges';
      const effects = choice.effects || {};
      const keys = ['people', 'senate', 'grain'];
      for (let k = 0; k < keys.length; k++) {
        const key = keys[k];
        const val = effects[key];
        if (!val) continue;
        const badge = document.createElement('span');
        badge.className = `dilemma-badge ${val > 0 ? 'is-pos' : 'is-neg'}`;
        badge.textContent = `${val > 0 ? '+' : ''}${val} ${EFFECT_LABELS[key]}`;
        badges.appendChild(badge);
      }
      btn.appendChild(badges);

      btn.addEventListener('click', () => {
        this._dispatcher.dispatch({
          type: 'RESOLVE_DILEMMA',
          faction: factionId,
          dilemmaId: dilemma.id,
          choiceId: choice.id,
        });
      });

      choicesHost.appendChild(btn);
    }

    bodyWrap.appendChild(choicesHost);

    const footerNote = document.createElement('div');
    footerNote.className = 'dilemma-footer-note';
    footerNote.textContent = 'Entscheidung über Command-Dispatcher · Simulation automatisch pausiert';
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
