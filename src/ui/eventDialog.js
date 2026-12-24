// @ts-check

/**
 * Gemeinsames Gerüst der Entscheidungs-Fenster (Krisen, Senats-Dilemmata, Dilectus).
 * Reine Darstellung: Jede Option ist eine anklickbare Karte (ein Knopf); lehnt der Befehl ab, steht der Grund im Fenster.
 */

/**
 * @typedef {object} EventOption
 * @property {string} label
 * @property {string} [tag]
 * @property {string} [tagTone] Farbton des Etiketts und der Randleiste (optimates | populares | militarists)
 * @property {string} [summary] Ein kurzer Satz auf der Karte
 * @property {string} [details] Ausführlicher Text beim Überfahren
 * @property {Array<{ value: number, name: string }>} [effects]
 * @property {string} [note] Bedingung oder Grund, warum die Option gerade nicht geht
 * @property {string} [action] Zusatzzeile, wenn die Wahl mehr auslöst als die Überschrift sagt
 * @property {boolean} [disabled]
 * @property {Record<string, string>} [dataset]
 * @property {() => any} onSelect Ergebnis mit `ok: false` wird als Fehlermeldung angezeigt
 */

/** Vorräte stehen getrennt von der Stimmung. */
const SUPPLY_NAMES = new Set(['Gold', 'Getreide']);

/**
 * @param {Array<{ value: number, name: string }>} effects
 * @param {string} heading
 * @param {string} kind
 */
function effectList(effects, heading, kind) {
  const list = el('span', `event-effects is-${kind}`);
  if (!effects.length) return list;
  list.appendChild(el('span', 'event-effects-heading', heading));
  for (const { value, name } of effects) {
    const row = el('span', 'event-effect');
    row.appendChild(el('span', 'event-effect-name', name));
    const amount = value > 0 ? `+${value}` : `−${Math.abs(value)}`;
    row.appendChild(el('span', `event-effect-value ${value > 0 ? 'is-pos' : 'is-neg'}`, amount));
    list.appendChild(row);
  }
  return list;
}

/**
 * @param {string} tag
 * @param {string} className
 * @param {string} [text]
 */
function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

/**
 * @param {object} params
 * @param {string} params.id
 * @param {string} params.layerClass
 * @param {string} params.titleId
 * @param {string} params.category
 * @param {string} params.title
 * @param {string} params.description
 * @param {EventOption[]} params.options
 * @returns {{ backdrop: HTMLElement, focus: () => void }}
 */
export function createEventDialog({ id, layerClass, titleId, category, title, description, options }) {
  const backdrop = el('div', `modal-layer dilemma-layer ${layerClass}`);
  backdrop.id = id;
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', titleId);

  const card = el('div', `dilemma-card event-card${options.length > 2 ? ' is-wide' : ''}`);
  card.tabIndex = -1;

  const header = el('div', 'event-header');
  header.appendChild(el('span', 'event-category', category));
  const heading = el('h3', 'event-title', title);
  heading.id = titleId;
  header.appendChild(heading);
  header.appendChild(el('p', 'event-desc', description));
  card.appendChild(header);

  const error = el('p', 'event-error');
  error.setAttribute('role', 'alert');
  error.hidden = true;

  const list = el('div', 'event-options');
  // Gleich hohe Vorrats-Blöcke, damit die Stimmung in allen Karten auf einer Linie beginnt.
  const supplyRows = Math.max(0, ...options.map((o) => (o.effects || []).filter((e) => SUPPLY_NAMES.has(e.name)).length));
  list.style.setProperty('--supply-rows', String(supplyRows));
  for (const option of options) {
    const btn = /** @type {HTMLButtonElement} */ (
      el('button', `event-option${option.tagTone ? ` is-${option.tagTone}` : ''}`)
    );
    btn.type = 'button';
    Object.assign(btn.dataset, option.dataset || {});
    btn.disabled = Boolean(option.disabled);
    if (option.details) btn.title = option.details;

    if (option.tag) btn.appendChild(el('span', 'event-option-tag', option.tag));
    const head = el('span', `event-option-head${option.summary ? ' has-desc' : ''}`);
    head.appendChild(el('strong', 'event-option-label', option.label));
    if (option.summary) head.appendChild(el('span', 'event-option-desc', option.summary));
    btn.appendChild(head);

    const effects = option.effects || [];
    if (supplyRows) {
      btn.appendChild(effectList(effects.filter((e) => SUPPLY_NAMES.has(e.name)), 'Vorräte', 'supplies'));
    }
    btn.appendChild(effectList(effects.filter((e) => !SUPPLY_NAMES.has(e.name)), 'Stimmung', 'mood'));
    if (option.action) btn.appendChild(el('span', 'event-option-action', option.action));
    if (option.note) btn.appendChild(el('span', 'event-option-note', option.note));

    btn.addEventListener('click', () => {
      const result = option.onSelect();
      if (result && result.ok === false) {
        error.textContent = 'Das geht gerade nicht. Wähle bitte eine andere Möglichkeit.';
        error.hidden = false;
      }
    });
    list.appendChild(btn);
  }
  card.appendChild(list);
  card.appendChild(el('p', 'event-hint', 'Zum Entscheiden eine Karte anklicken.'));
  card.appendChild(error);
  backdrop.appendChild(card);

  // Tab bleibt im Fenster, damit man nicht unbemerkt in der Leiste dahinter landet.
  backdrop.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    const buttons = Array.from(card.querySelectorAll('button:not(:disabled)'));
    if (!buttons.length) return;
    const index = buttons.indexOf(/** @type {Element} */ (document.activeElement));
    const step = event.shiftKey ? -1 : 1;
    const next = index < 0 ? (event.shiftKey ? buttons.length - 1 : 0) : (index + step + buttons.length) % buttons.length;
    event.preventDefault();
    /** @type {HTMLElement} */ (buttons[next]).focus();
  });

  return { backdrop, focus: () => card.focus({ preventScroll: true }) };
}
