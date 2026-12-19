// @ts-check

/**
 * Historische Naturkatastrophen- & Krisen-Events (Phase 2 – Schritt 2).
 *
 * Jedes Ereignis bietet 3 öffentliche Statements (Optimaten / Populares / Militaristen),
 * die strikt über CommandDispatcher ({ type: 'RESOLVE_CRISIS_STATEMENT', faction, eventId, choiceIndex })
 * aufgelöst werden. Rein datengetrieben, 100 % Node-kompatibel ohne DOM/Three.js.
 */

/**
 * @typedef {object} CrisisEffects
 * @property {number} [treasury]
 * @property {number} [grain]
 * @property {number} [people]
 * @property {number} [optimates]
 * @property {number} [populares]
 * @property {number} [militarists]
 *
 * @typedef {object} CrisisStatementChoice
 * @property {'optimates' | 'populares' | 'militarists'} stance
 * @property {string} tag
 * @property {string} label
 * @property {string} description
 * @property {CrisisEffects} effects
 * @property {string} toastText
 *
 * @typedef {object} CrisisEventDef
 * @property {string} id
 * @property {string} category
 * @property {string} title
 * @property {string} description
 * @property {readonly CrisisStatementChoice[]} choices
 */

/** @type {readonly CrisisEventDef[]} */
export const CRISIS_EVENTS = Object.freeze([
  Object.freeze({
    id: 'tiber_flood',
    category: 'NATURKATASTROPHE · ROM',
    title: 'Tiber-Hochwasser in Rom',
    description:
      'Sturzfluten des Tiber überschwemmen das Marsfeld und die Speicher am Emporium. Feuchte Kornspeicher drohen zu verderben, während Bürger nach einer klaren Haltung der Republik verlangen.',
    choices: Object.freeze([
      Object.freeze({
        stance: 'optimates',
        tag: 'Optimaten-Statement',
        label: 'Staatskasse schützen & private Händler verpflichten',
        description: 'Keine Sonderausgaben aus dem Aerarium — Senatsedikt zwingt Getreidehändler zu Notverkäufen.',
        effects: Object.freeze({ treasury: 10, grain: -10, people: -6, optimates: 8, populares: -7 }),
        toastText: 'Tiber-Hochwasser: Staatskasse geschützt (+8 Optimaten, Volk unzufrieden).',
      }),
      Object.freeze({
        stance: 'populares',
        tag: 'Populares-Statement',
        label: 'Soforthilfe & kostenlose Brotspenden verteilen',
        description: 'Die Kriegskasse finanziert Dammreparaturen und sofortige Getreiderationen für betroffene Viertel.',
        effects: Object.freeze({ treasury: -25, grain: -12, people: 10, populares: 10, optimates: -6 }),
        toastText: 'Tiber-Hochwasser: Hilfsgelder & Brotspenden verteilt (+10 Volk, +10 Populares).',
      }),
      Object.freeze({
        stance: 'militarists',
        tag: 'Militaristen-Statement',
        label: 'Notstand ausrufen & Legionäre zu den Dämmen',
        description: 'Pioniere der Legion sichern die Speicher unter strengem Kriegsrecht und verhindern Plünderungen.',
        effects: Object.freeze({ treasury: -10, grain: -4, people: -3, militarists: 9, optimates: -3 }),
        toastText: 'Tiber-Hochwasser: Legionen sichern die Speicher (+9 Militaristen, Lage stabilisiert).',
      }),
    ]),
  }),

  Object.freeze({
    id: 'sicily_drought',
    category: 'ERNTEKRISE · SIZILIEN',
    title: 'Dürre auf Sizilien',
    description:
      'Wochenlange Hitze lässt die Weizenfelder rund um Syrakus verdorren. Die Getreidelieferungen für Rom brechen spürbar ein und schüren Unruhe auf den Märkten.',
    choices: Object.freeze([
      Object.freeze({
        stance: 'optimates',
        tag: 'Optimaten-Statement',
        label: 'Rationen straffen & Preise dem Markt überlassen',
        description: 'Disziplinierte Kontingentierung verhindert neue Staatsschulden, belastet aber die Plebs.',
        effects: Object.freeze({ grain: -15, people: -7, optimates: 8, populares: -8 }),
        toastText: 'Dürre auf Sizilien: Sparsame Rationierung durchgesetzt (+8 Optimaten, −7 Volk).',
      }),
      Object.freeze({
        stance: 'populares',
        tag: 'Populares-Statement',
        label: 'Notkäufe aus Kampanien & Subventionen zahlen',
        description: 'Teure Eilkäufe aus Staatsmitteln sichern den Brotpreis und beruhigen die Bevölkerung.',
        effects: Object.freeze({ treasury: -30, grain: 8, people: 8, populares: 10, optimates: -7 }),
        toastText: 'Dürre auf Sizilien: Notkäufe sichern die Versorgung (+8 Getreide, +10 Populares).',
      }),
      Object.freeze({
        stance: 'militarists',
        tag: 'Militaristen-Statement',
        label: 'Militärische Requirierung & Konvoi-Eskorte',
        description: 'Truppen beschlagnahmen Vorräte in Provinzhäfen und stellen die Versorgung der Garnisonen sicher.',
        effects: Object.freeze({ treasury: -10, grain: -5, people: -4, militarists: 8, optimates: -2 }),
        toastText: 'Dürre auf Sizilien: Requirierung sichert Nachschub (+8 Militaristen).',
      }),
    ]),
  }),

  Object.freeze({
    id: 'etna_eruption',
    category: 'NATURKATASTROPHE · ÄTNA',
    title: 'Ausbruch des Ätna & Erdbeben',
    description:
      'Ascheregen und Erdstöße erschüttern Ostsizilien. Küstenstraßen und Umschlagplätze sind beschädigt, Priester deuten das Beben als ernstes Omen.',
    choices: Object.freeze([
      Object.freeze({
        stance: 'optimates',
        tag: 'Optimaten-Statement',
        label: 'Sühneopfer anordnen & Wiederaufbau begrenzen',
        description: 'Traditionelle Riten im Senat wahren die Ordnung, während teure Provinzhilfen vertagt werden.',
        effects: Object.freeze({ treasury: -5, people: -5, optimates: 9, populares: -6 }),
        toastText: 'Ätna-Ausbruch: Traditionelle Sühneopfer vollzogen (+9 Optimaten).',
      }),
      Object.freeze({
        stance: 'populares',
        tag: 'Populares-Statement',
        label: 'Wiederaufbaufonds & Steuererlass für Betroffene',
        description: 'Großzügige Hilfsgelder und Nahrungslieferungen stärken das Vertrauen in die Republik.',
        effects: Object.freeze({ treasury: -25, grain: -8, people: 9, populares: 9, optimates: -6 }),
        toastText: 'Ätna-Ausbruch: Wiederaufbaufonds bewilligt (+9 Volk, +9 Populares).',
      }),
      Object.freeze({
        stance: 'militarists',
        tag: 'Militaristen-Statement',
        label: 'Truppen zur Räumung & Handelssicherung entsenden',
        description: 'Einheiten räumen die Küstenwege im Eiltempo und unterbinden lokale Unruhen sofort.',
        effects: Object.freeze({ treasury: -12, people: -2, militarists: 10, optimates: -4 }),
        toastText: 'Ätna-Ausbruch: Truppen stellen Ordnung wieder her (+10 Militaristen).',
      }),
    ]),
  }),

  Object.freeze({
    id: 'ostia_plague',
    category: 'SEUCHENKRISE · OSTIA',
    title: 'Seuche im Hafen von Ostia',
    description:
      'Ein Handelsschiff schleppt ein gefährliches Fieber in die Lagerhäuser von Ostia ein. Eine harte Sperre schützt Rom, lähmt aber den Getreide- und Goldfluss.',
    choices: Object.freeze([
      Object.freeze({
        stance: 'optimates',
        tag: 'Optimaten-Statement',
        label: 'Hafenbetrieb offenhalten & Kosten minimieren',
        description: 'Der Seehandel läuft unter knappen Auflagen weiter — die Staatskasse bleibt stabil, doch das Volk fürchtet Ansteckung.',
        effects: Object.freeze({ treasury: 15, people: -8, optimates: 8, populares: -8 }),
        toastText: 'Seuche in Ostia: Handel aufrechterhalten (+15 Gold, +8 Optimaten, −8 Volk).',
      }),
      Object.freeze({
        stance: 'populares',
        tag: 'Populares-Statement',
        label: 'Lazarette finanzieren & Hafenviertel versorgen',
        description: 'Ärzte, sauberes Wasser und Lebensmittelhilfe dämmen die Seuche auf Kosten der Kasse ein.',
        effects: Object.freeze({ treasury: -30, grain: -10, people: 9, populares: 10, optimates: -5 }),
        toastText: 'Seuche in Ostia: Lazarette & Versorgung eingerichtet (+9 Volk, +10 Populares).',
      }),
      Object.freeze({
        stance: 'militarists',
        tag: 'Militaristen-Statement',
        label: 'Militärische Quarantäne-Sperre um Ostia verhängen',
        description: 'Legionen riegeln den Hafen rigoros ab — schnelle Eindämmung, aber spürbarer Unmut bei Händlern und Bürgern.',
        effects: Object.freeze({ treasury: -10, grain: -6, people: -3, militarists: 9, optimates: -3 }),
        toastText: 'Seuche in Ostia: Militärische Quarantäne greift (+9 Militaristen).',
      }),
    ]),
  }),
]);

/**
 * Kausale Schwellenwert-Krisen (Phase 2C): lösen ausschließlich bei realen Spielursachen aus
 * (popular_unrest bei people < 25; sustained_famine bei grain <= 10 über mehrere Tage).
 * @type {Readonly<Record<'popular_unrest' | 'sustained_famine', CrisisEventDef>>}
 */
export const CAUSAL_CRISIS_EVENTS = Object.freeze({
  popular_unrest: Object.freeze({
    id: 'popular_unrest',
    category: 'SCHWELLENWERT-KRISE · ROM',
    title: 'Unruhe im Volk',
    description:
      'Die Stimmung in den Stadtvierteln Roms ist auf einen kritischen Tiefpunkt gefallen. Auf dem Forum versammeln sich aufgebrachte Bürger und fordern eine sofortige Antwort der Führung.',
    choices: Object.freeze([
      Object.freeze({
        stance: 'optimates',
        tag: 'Optimaten-Statement',
        label: 'Senatsautorität bekräftigen & Ordnung anmahnen',
        description: 'Strenge Markt- und Versammlungsregeln schützen die Staatskasse, heben die Stimmung aber nur zögerlich.',
        effects: Object.freeze({ treasury: 5, people: 4, optimates: 8, populares: -6 }),
        toastText: 'Unruhe im Volk: Senatsordnung bekräftigt (+8 Optimaten, +4 Volk).',
      }),
      Object.freeze({
        stance: 'populares',
        tag: 'Populares-Statement',
        label: 'Brotspenden & Spiele zur Beruhigung finanzieren',
        description: 'Sofortige Geld- und Getreidegaben beruhigen die Straßen spürbar auf Kosten der Kriegskasse.',
        effects: Object.freeze({ treasury: -25, grain: -10, people: 12, populares: 10, optimates: -7 }),
        toastText: 'Unruhe im Volk: Brotspenden beruhigen Rom (+12 Volk, +10 Populares).',
      }),
      Object.freeze({
        stance: 'militarists',
        tag: 'Militaristen-Statement',
        label: 'Stadtkohorten patrouillieren lassen',
        description: 'Militärische Präsenz erstickt Ausschreitungen im Keim, stärkt die Militaristen, belastet aber die Volksgunst leicht.',
        effects: Object.freeze({ treasury: -10, people: 6, militarists: 9, optimates: -3 }),
        toastText: 'Unruhe im Volk: Stadtkohorten sichern das Forum (+9 Militaristen, +6 Volk).',
      }),
    ]),
  }),

  sustained_famine: Object.freeze({
    id: 'sustained_famine',
    category: 'VERSORGUNGSKRISE · ROM',
    title: 'Anhaltender Getreidemangel',
    description:
      'Seit Tagen sind die Kornspeicher Roms fast leer. Bäckereien schließen, und die Bürger fordern entschlossenes Handeln zur Sicherung der Getreideversorgung.',
    choices: Object.freeze([
      Object.freeze({
        stance: 'optimates',
        tag: 'Optimaten-Statement',
        label: 'Strenge Rationierung & Preisobergrenzen',
        description: 'Verhindert Panikkäufe ohne neue Schulden, sorgt aber für Verdruss bei der Plebs.',
        effects: Object.freeze({ grain: 10, people: -3, optimates: 7, populares: -6 }),
        toastText: 'Getreidemangel: Rationierung stabilisiert Speicher (+10 Getreide, +7 Optimaten).',
      }),
      Object.freeze({
        stance: 'populares',
        tag: 'Populares-Statement',
        label: 'Sofortige Notimporte aus Kampanien kaufen',
        description: 'Teure Eilkäufe füllen die Speicher rasch wieder auf und sichern das Vertrauen des Volkes.',
        effects: Object.freeze({ treasury: -30, grain: 30, people: 8, populares: 9, optimates: -5 }),
        toastText: 'Getreidemangel: Notimporte füllen die Speicher (+30 Getreide, +8 Volk).',
      }),
      Object.freeze({
        stance: 'militarists',
        tag: 'Militaristen-Statement',
        label: 'Provinz-Vorräte militärisch einziehen',
        description: 'Truppen treiben Vorräte für Rom ein — wirksam für die Speicher, doch politisch umstritten.',
        effects: Object.freeze({ treasury: -10, grain: 20, people: 2, militarists: 8, optimates: -4 }),
        toastText: 'Getreidemangel: Militärische Requirierung liefert +20 Getreide (+8 Militaristen).',
      }),
    ]),
  }),

  dilectus_first_levy: Object.freeze({
    id: 'dilectus_first_levy',
    category: 'SENATSBESCHLUSS · HEERESAUSHEBUNG',
    title: 'Dilectus – Erste Heeresaushebung',
    description:
      'Ein italischer Nachbar macht mobil oder ein Casus Belli gegen Latiums Rivalen verlangt nach bewaffneter Durchsetzung. Rom verfügt noch über keine Feldarmee — der Senat muss über den ersten Dilectus entscheiden.',
    choices: Object.freeze([
      Object.freeze({
        id: 'proclaim_dilectus',
        stance: 'militarists',
        tag: 'Option A · Senatsbeschluss',
        label: 'Dilectus im Senat durchsetzen',
        description:
          'Erfordert Senatsmehrheit (≥ 16 Sitze, Nicht-Republik) oder Redeeinsatz (aktive Rede bzw. 15 Gold). Schaltet das Bürgeraufgebot (Zenturien & Kaserne Stufe I) frei.',
        effects: Object.freeze({ militarists: 4 }),
        action: 'PROCLAIM_DILECTUS',
        toastText: 'Dilectus beschlossen: Das römische Bürgeraufgebot (Zenturien & Kaserne I) ist freigeschaltet.',
      }),
      Object.freeze({
        id: 'postpone_dilectus',
        stance: 'optimates',
        tag: 'Option B · Vertagen',
        label: 'Heeresaushebung vertagen',
        description:
          'Die Aushebung wird vertagt — Roms Feldarmee bleibt vorerst gesperrt, die Optimaten begrüßen die Zurückhaltung.',
        effects: Object.freeze({ optimates: 3 }),
        action: 'POSTPONE_DILECTUS',
        toastText: 'Dilectus vertagt: Heeresaushebung bleibt vorerst gesperrt.',
      }),
    ]),
  }),
});

/**
 * @param {string} id
 * @returns {CrisisEventDef | null}
 */
export function getCrisisEventById(id) {
  for (let i = 0; i < CRISIS_EVENTS.length; i++) {
    if (CRISIS_EVENTS[i].id === id) return CRISIS_EVENTS[i];
  }
  if (id === 'popular_unrest') return CAUSAL_CRISIS_EVENTS.popular_unrest;
  if (id === 'sustained_famine') return CAUSAL_CRISIS_EVENTS.sustained_famine;
  if (id === 'dilectus_first_levy') return CAUSAL_CRISIS_EVENTS.dilectus_first_levy;
  return null;
}
