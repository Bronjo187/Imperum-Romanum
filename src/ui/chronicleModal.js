// @ts-check

/**
 * Chronik-Modals für die großen Wendepunkte (Einigung Italiens, Krieg mit Karthago, Fall Karthagos).
 * Reine UI: lauscht auf den EventBus, pausiert über den Pause-Stack und zeigt jedes Ereignis einmal.
 * Die Freischaltung Scipios nutzt die bestehende Sammelkarte in `heroUi.js`.
 */

import { createChronicleCanvas } from './chronicleIllustrations.js';

const ENTRIES = Object.freeze({
  italy: {
    scene: 'italy',
    title: 'Italien ist geeint',
    text: 'Etrusker, Samniten und Griechen gehen in Rom auf. Vom Apennin bis nach Tarent gibt es nur noch ein Land: Italien, das Kernland Roms. Der Blick des Senats wandert nun über das Meer.',
  },
  war: {
    scene: 'war',
    title: 'Krieg mit Karthago',
    text: 'Die Fetialen haben gesprochen, die Lanze ist geworfen. Zwei Mächte, ein Meer – und auf ihm ist nur für eine Platz.',
  },
  carthageFall: {
    scene: 'carthageFall',
    title: 'Der Fall Karthagos',
    text: 'Die Byrsa brennt. Die alte Herrin der Meere liegt Rom zu Füßen, und in Africa wird ein Name gerufen, den man nicht mehr vergessen wird.',
  },
});

export class ChronicleModal {
  /**
   * @param {object} params
   * @param {import('../time/timeSystem.js').TimeSystem} params.timeSystem
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   * @param {HTMLElement} params.host
   */
  constructor({ timeSystem, eventBus, host }) {
    this._timeSystem = timeSystem;
    this._eventBus = eventBus;
    this._host = host;
    /** @type {Set<string>} bereits gezeigte Einträge */
    this._seen = new Set();

    eventBus.on('campaign:italyUnified', () => this.show('italy'));
    eventBus.on('diplomacy:warDeclared', ({ faction, targetFaction }) => {
      const pair = [faction, targetFaction];
      if (pair.includes('rome') && pair.includes('carthage')) this.show('war');
    });
    const onConquest = ({ targetId, previousFaction }) => {
      if (targetId === 'carthage' && previousFaction === 'carthage') this.show('carthageFall');
    };
    eventBus.on('campaign:targetOccupied', onConquest);
    eventBus.on('campaign:targetRazed', onConquest);
  }

  /** @param {keyof typeof ENTRIES} key */
  show(key) {
    const entry = ENTRIES[key];
    if (!entry || this._seen.has(key)) return;
    this._seen.add(key);

    const token = this._timeSystem.pauseStack.pushModalPause(`Chronik: ${entry.title}`);

    const layer = document.createElement('div');
    layer.className = 'modal-layer chronicle-backdrop';
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-modal', 'true');
    layer.setAttribute('aria-label', `Chronik: ${entry.title}`);

    const card = document.createElement('div');
    card.className = 'modal-card chronicle-card';
    card.innerHTML = `
      <div class="hero-card-banner">CHRONIK</div>
      <h2 class="chronicle-title">${entry.title}</h2>
      <p class="chronicle-text">${entry.text}</p>
      <button type="button" class="btn btn-primary">Weiter</button>
    `;
    card.querySelector('.chronicle-title')?.before(createChronicleCanvas(/** @type {any} */ (entry.scene)));
    const button = /** @type {HTMLButtonElement} */ (card.querySelector('button'));
    button.addEventListener('click', () => {
      layer.remove();
      this._timeSystem.pauseStack.popModalPause(token);
    });

    layer.appendChild(card);
    // Ältere Chronik-Einträge bleiben oben: neuer Eintrag wird darunter eingereiht.
    this._host.insertBefore(layer, this._host.querySelector('.chronicle-backdrop'));
    this._eventBus.emit('chronicle:opened', { key });
  }
}
