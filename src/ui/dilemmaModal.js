// @ts-check

import { createEventDialog } from './eventDialog.js';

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

    const dialog = createEventDialog({
      id: 'dilemma-modal-backdrop',
      layerClass: '',
      titleId: 'dilemma-modal-title',
      category: dilemma.category || 'Senatsdebatten & Volk',
      title: dilemma.title,
      description: dilemma.description,
      options: (dilemma.choices || []).map((choice) => ({
        label: choice.label,
        tag: choice.hint,
        effects: Object.keys(EFFECT_LABELS)
          .filter((key) => choice.effects?.[key])
          .map((key) => ({ value: choice.effects[key], name: EFFECT_LABELS[key] })),
        dataset: { dilemmaId: dilemma.id, choiceId: choice.id },
        onSelect: () =>
          this._dispatcher.dispatch({
            type: 'RESOLVE_DILEMMA',
            faction: factionId,
            dilemmaId: dilemma.id,
            choiceId: choice.id,
          }),
      })),
    });
    dialog.backdrop.style.zIndex = '240';
    this._modalHost.appendChild(dialog.backdrop);
    this._activeBackdrop = dialog.backdrop;
    dialog.focus();
  }

  hide() {
    if (this._activeBackdrop) {
      this._activeBackdrop.remove();
      this._activeBackdrop = null;
    }
  }
}
