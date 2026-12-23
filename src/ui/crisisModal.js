// @ts-check

import { getDilectusRequirement } from '../gameplay/politicsModule.js';
import { createEventDialog } from './eventDialog.js';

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
   * @param {any} params.gameState
   */
  constructor({ modalHost, commandDispatcher, eventBus, gameState }) {
    this._gameState = gameState;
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

    const options = (crisis.choices || []).map((choice, choiceIndex) => {
      const effects = choice.effects || {};
      /** @type {import('./eventDialog.js').EventOption} */
      const option = {
        label: choice.label,
        tag: choice.tag || choice.stance,
        tagTone: choice.stance || 'optimates',
        description: choice.description,
        effects: Object.keys(CRISIS_EFFECT_LABELS)
          .filter((key) => effects[key])
          .map((key) => ({ value: effects[key], name: CRISIS_EFFECT_LABELS[key] })),
        dataset: { crisisId: crisis.id, choiceIndex: String(choiceIndex) },
        onSelect: () =>
          this._dispatcher.dispatch({
            type: 'RESOLVE_CRISIS_STATEMENT',
            faction: factionId,
            eventId: crisis.id,
            choiceIndex,
          }),
      };
      if (choice.action === 'PROCLAIM_DILECTUS') this._describeDilectus(option, factionId);
      else if (choice.action === 'POSTPONE_DILECTUS') option.action = 'Vertagen';
      return option;
    });

    const dialog = createEventDialog({
      id: 'crisis-modal-backdrop',
      layerClass: 'crisis-layer',
      titleId: 'crisis-modal-title',
      category: crisis.category || 'Krise der Republik',
      title: crisis.title,
      description: crisis.description,
      options,
    });
    dialog.backdrop.style.zIndex = '245';
    this._modalHost.appendChild(dialog.backdrop);
    this._activeBackdrop = dialog.backdrop;
    dialog.focus();
  }

  /**
   * Schreibt in Option A, was der Senat gerade verlangt.
   * @param {import('./eventDialog.js').EventOption} option
   * @param {string} factionId
   */
  _describeDilectus(option, factionId) {
    const need = getDilectusRequirement(this._gameState, factionId);
    if (!need.needsSpeech) {
      option.note = need.hasActiveSpeech ? 'Deine Rede wirkt noch.' : 'Der Senat steht hinter dir.';
      option.action = 'Heer ausheben';
      return;
    }
    const missing = `Im Senat fehlen dir Stimmen (${need.loyalSeats} von ${need.requiredSeats} Sitzen).`;
    option.action = `Rede halten (${need.speechCost} Gold) und ausheben`;
    if (need.canPayForSpeech) {
      option.note = `${missing} Eine Rede gleicht das aus.`;
      return;
    }
    option.disabled = true;
    option.note = `${missing} Für die Rede brauchst du ${need.speechCost} Gold, du hast ${need.gold}. Vertage und komm später wieder.`;
  }

  hide() {
    if (this._activeBackdrop) {
      this._activeBackdrop.remove();
      this._activeBackdrop = null;
    }
  }
}
