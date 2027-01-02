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
 * @property {string} shortLabel Kurze Kartenüberschrift
 * @property {string} summary Ein kurzer Satz für die Karte (voller Text: description)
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
        shortLabel: 'Händler verpflichten',
        summary: 'Sie müssen notfalls billig verkaufen.',
        description: 'Keine Sonderausgaben aus dem Aerarium — Senatsedikt zwingt Getreidehändler zu Notverkäufen.',
        effects: Object.freeze({ treasury: 20, grain: -20, people: -8, optimates: 16, populares: -14 }),
        toastText: 'Tiber-Hochwasser: Staatskasse geschützt (+16 Optimaten, −8 Volk).',
      }),
      Object.freeze({
        stance: 'populares',
        tag: 'Populares-Statement',
        label: 'Soforthilfe & kostenlose Brotspenden verteilen',
        shortLabel: 'Brot verteilen',
        summary: 'Die Kasse zahlt Dämme und Getreide.',
        description: 'Die Kriegskasse finanziert Dammreparaturen und sofortige Getreiderationen für betroffene Viertel.',
        effects: Object.freeze({ treasury: -50, grain: -24, people: 20, populares: 20, optimates: -12 }),
        toastText: 'Tiber-Hochwasser: Hilfsgelder & Brotspenden verteilt (+20 Volk, +20 Populares).',
      }),
      Object.freeze({
        stance: 'militarists',
        tag: 'Militaristen-Statement',
        label: 'Notstand ausrufen & Legionäre zu den Dämmen',
        shortLabel: 'Legion zu den Dämmen',
        summary: 'Soldaten sichern die Speicher.',
        description: 'Pioniere der Legion sichern die Speicher unter strengem Kriegsrecht und verhindern Plünderungen.',
        effects: Object.freeze({ treasury: -20, grain: -8, people: -6, militarists: 18, optimates: -6 }),
        toastText: 'Tiber-Hochwasser: Legionen sichern die Speicher (+18 Militaristen, Lage stabilisiert).',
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
        shortLabel: 'Rationen kürzen',
        summary: 'Keine neuen Schulden, die Plebs murrt.',
        description: 'Disziplinierte Kontingentierung verhindert neue Staatsschulden, belastet aber die Plebs.',
        effects: Object.freeze({ grain: -30, people: -10, optimates: 16, populares: -16 }),
        toastText: 'Dürre auf Sizilien: Sparsame Rationierung durchgesetzt (+16 Optimaten, −10 Volk).',
      }),
      Object.freeze({
        stance: 'populares',
        tag: 'Populares-Statement',
        label: 'Notkäufe aus Kampanien & Subventionen zahlen',
        shortLabel: 'Korn zukaufen',
        summary: 'Teuer, aber der Brotpreis bleibt stabil.',
        description: 'Teure Eilkäufe aus Staatsmitteln sichern den Brotpreis und beruhigen die Bevölkerung.',
        effects: Object.freeze({ treasury: -60, grain: 16, people: 12, populares: 20, optimates: -14 }),
        toastText: 'Dürre auf Sizilien: Notkäufe sichern die Versorgung (+16 Getreide, +20 Populares).',
      }),
      Object.freeze({
        stance: 'militarists',
        tag: 'Militaristen-Statement',
        label: 'Militärische Requirierung & Konvoi-Eskorte',
        shortLabel: 'Vorräte beschlagnahmen',
        summary: 'Truppen holen Korn aus den Häfen.',
        description: 'Truppen beschlagnahmen Vorräte in Provinzhäfen und stellen die Versorgung der Garnisonen sicher.',
        effects: Object.freeze({ treasury: -20, grain: -10, people: -8, militarists: 16, optimates: -4 }),
        toastText: 'Dürre auf Sizilien: Requirierung sichert Nachschub (+16 Militaristen).',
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
        shortLabel: 'Sühneopfer bringen',
        summary: 'Riten statt teurer Hilfen.',
        description: 'Traditionelle Riten im Senat wahren die Ordnung, während teure Provinzhilfen vertagt werden.',
        effects: Object.freeze({ treasury: -10, people: -8, optimates: 18, populares: -12 }),
        toastText: 'Ätna-Ausbruch: Traditionelle Sühneopfer vollzogen (+18 Optimaten).',
      }),
      Object.freeze({
        stance: 'populares',
        tag: 'Populares-Statement',
        label: 'Wiederaufbaufonds & Steuererlass für Betroffene',
        shortLabel: 'Wiederaufbau zahlen',
        summary: 'Geld und Essen für die Betroffenen.',
        description: 'Großzügige Hilfsgelder und Nahrungslieferungen stärken das Vertrauen in die Republik.',
        effects: Object.freeze({ treasury: -50, grain: -16, people: 12, populares: 18, optimates: -12 }),
        toastText: 'Ätna-Ausbruch: Wiederaufbaufonds bewilligt (+12 Volk, +18 Populares).',
      }),
      Object.freeze({
        stance: 'militarists',
        tag: 'Militaristen-Statement',
        label: 'Truppen zur Räumung & Handelssicherung entsenden',
        shortLabel: 'Truppen entsenden',
        summary: 'Sie räumen die Wege und halten Ruhe.',
        description: 'Einheiten räumen die Küstenwege im Eiltempo und unterbinden lokale Unruhen sofort.',
        effects: Object.freeze({ treasury: -24, people: -6, militarists: 20, optimates: -8 }),
        toastText: 'Ätna-Ausbruch: Truppen stellen Ordnung wieder her (+20 Militaristen).',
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
        shortLabel: 'Hafen offenhalten',
        summary: 'Der Handel läuft, die Angst wächst.',
        description: 'Der Seehandel läuft unter knappen Auflagen weiter — die Staatskasse bleibt stabil, doch das Volk fürchtet Ansteckung.',
        effects: Object.freeze({ treasury: 30, people: -10, optimates: 16, populares: -16 }),
        toastText: 'Seuche in Ostia: Handel aufrechterhalten (+30 Gold, +16 Optimaten, −10 Volk).',
      }),
      Object.freeze({
        stance: 'populares',
        tag: 'Populares-Statement',
        label: 'Lazarette finanzieren & Hafenviertel versorgen',
        shortLabel: 'Lazarette bauen',
        summary: 'Ärzte und Hilfe für das Hafenviertel.',
        description: 'Ärzte, sauberes Wasser und Lebensmittelhilfe dämmen die Seuche auf Kosten der Kasse ein.',
        effects: Object.freeze({ treasury: -60, grain: -20, people: 18, populares: 20, optimates: -10 }),
        toastText: 'Seuche in Ostia: Lazarette & Versorgung eingerichtet (+18 Volk, +20 Populares).',
      }),
      Object.freeze({
        stance: 'militarists',
        tag: 'Militaristen-Statement',
        label: 'Militärische Quarantäne-Sperre um Ostia verhängen',
        shortLabel: 'Hafen abriegeln',
        summary: 'Schnelle Sperre, viel Unmut.',
        description: 'Legionen riegeln den Hafen rigoros ab — schnelle Eindämmung, aber spürbarer Unmut bei Händlern und Bürgern.',
        effects: Object.freeze({ treasury: -20, grain: -12, people: -6, militarists: 18, optimates: -6 }),
        toastText: 'Seuche in Ostia: Militärische Quarantäne greift (+18 Militaristen).',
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
  war_weariness: Object.freeze({
    id: 'war_weariness',
    category: 'KRIEGSMÜDIGKEIT · CURIA IULIA',
    title: 'Rom will Frieden',
    description:
      'Die Veteranen sind kaum heimgekehrt, die Speicher noch leer, und schon ruft ein neuer Krieg. Volk und Senat verlangen eine Antwort.',
    choices: Object.freeze([
      Object.freeze({
        stance: 'optimates',
        tag: 'Optimaten-Statement',
        label: 'Veteranen mit Land abfinden',
        shortLabel: 'Land verteilen',
        summary: 'Der Senat gibt Äcker ab.',
        description: 'Staatsland beruhigt die Heimkehrer.',
        effects: Object.freeze({ treasury: -40, people: 8, optimates: -10, populares: 10 }),
        toastText: 'Kriegsmüdigkeit: Veteranen erhalten Land (+8 Volk).',
      }),
      Object.freeze({
        stance: 'populares',
        tag: 'Populares-Statement',
        label: 'Getreide und Sold nachzahlen',
        shortLabel: 'Nachzahlen',
        summary: 'Teuer, aber die Stadt bleibt ruhig.',
        description: 'Kasse und Speicher begleichen die alte Schuld.',
        effects: Object.freeze({ treasury: -80, grain: -30, people: 14, populares: 14 }),
        toastText: 'Kriegsmüdigkeit: Sold und Getreide nachgezahlt (+14 Volk).',
      }),
      Object.freeze({
        stance: 'militarists',
        tag: 'Militaristen-Statement',
        label: 'Murren übergehen',
        shortLabel: 'Durchgreifen',
        summary: 'Der Krieg geht vor.',
        description: 'Die Aushebung wird gegen den Widerstand durchgesetzt.',
        effects: Object.freeze({ people: -10, militarists: 14, optimates: -8, populares: -10 }),
        toastText: 'Kriegsmüdigkeit übergangen (−10 Volk).',
      }),
    ]),
  }),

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
        shortLabel: 'Ordnung anmahnen',
        summary: 'Strenge Regeln für Markt und Forum.',
        description: 'Strenge Markt- und Versammlungsregeln schützen die Staatskasse, heben die Stimmung aber nur zögerlich.',
        effects: Object.freeze({ treasury: 10, people: 8, optimates: 16, populares: -12 }),
        toastText: 'Unruhe im Volk: Senatsordnung bekräftigt (+16 Optimaten, +8 Volk).',
      }),
      Object.freeze({
        stance: 'populares',
        tag: 'Populares-Statement',
        label: 'Brotspenden & Spiele zur Beruhigung finanzieren',
        shortLabel: 'Brot und Spiele',
        summary: 'Beruhigt die Straßen, kostet viel.',
        description: 'Sofortige Geld- und Getreidegaben beruhigen die Straßen spürbar auf Kosten der Kriegskasse.',
        effects: Object.freeze({ treasury: -50, grain: -20, people: 24, populares: 20, optimates: -14 }),
        toastText: 'Unruhe im Volk: Brotspenden beruhigen Rom (+24 Volk, +20 Populares).',
      }),
      Object.freeze({
        stance: 'militarists',
        tag: 'Militaristen-Statement',
        label: 'Stadtkohorten patrouillieren lassen',
        shortLabel: 'Stadtwache schicken',
        summary: 'Soldaten halten das Forum ruhig.',
        description: 'Militärische Präsenz erstickt Ausschreitungen im Keim, stärkt die Militaristen, belastet aber die Volksgunst leicht.',
        effects: Object.freeze({ treasury: -20, people: 12, militarists: 18, optimates: -6 }),
        toastText: 'Unruhe im Volk: Stadtkohorten sichern das Forum (+18 Militaristen, +12 Volk).',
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
        shortLabel: 'Korn rationieren',
        summary: 'Mit Preisgrenze, ohne neue Schulden.',
        description: 'Verhindert Panikkäufe ohne neue Schulden, sorgt aber für Verdruss bei der Plebs.',
        effects: Object.freeze({ grain: 20, people: -6, optimates: 14, populares: -12 }),
        toastText: 'Getreidemangel: Rationierung stabilisiert Speicher (+20 Getreide, +14 Optimaten).',
      }),
      Object.freeze({
        stance: 'populares',
        tag: 'Populares-Statement',
        label: 'Sofortige Notimporte aus Kampanien kaufen',
        shortLabel: 'Korn importieren',
        summary: 'Teuer, füllt die Speicher rasch.',
        description: 'Teure Eilkäufe füllen die Speicher rasch wieder auf und sichern das Vertrauen des Volkes.',
        effects: Object.freeze({ treasury: -60, grain: 60, people: 16, populares: 18, optimates: -10 }),
        toastText: 'Getreidemangel: Notimporte füllen die Speicher (+60 Getreide, +16 Volk).',
      }),
      Object.freeze({
        stance: 'militarists',
        tag: 'Militaristen-Statement',
        label: 'Provinz-Vorräte militärisch einziehen',
        shortLabel: 'Vorräte einziehen',
        summary: 'Truppen holen Korn aus den Provinzen.',
        description: 'Truppen treiben Vorräte für Rom ein — wirksam für die Speicher, doch politisch umstritten.',
        effects: Object.freeze({ treasury: -20, grain: 40, people: 4, militarists: 16, optimates: -8 }),
        toastText: 'Getreidemangel: Militärische Requirierung liefert +40 Getreide (+16 Militaristen).',
      }),
    ]),
  }),

  messana: Object.freeze({
    id: 'messana',
    category: 'GESANDTSCHAFT · SIZILIEN',
    title: 'Hilferuf aus Messana',
    description:
      'Die Mamertiner halten Messana und rufen Rom gegen Syrakus und Karthago zu Hilfe. Wer die Meerenge hält, steht vor Italien. Ein Eingreifen bricht den Vertrag mit Karthago.',
    choices: Object.freeze([
      Object.freeze({
        stance: 'optimates',
        tag: 'Optimaten-Statement',
        label: 'Den Vertrag mit Karthago achten',
        shortLabel: 'Vertrag achten',
        summary: 'Frieden, der Handel bleibt.',
        description: 'Rom weist den Hilferuf ab. Der Pakt bleibt, die Beziehung steigt um 15.',
        effects: Object.freeze({ people: -6, optimates: 12, militarists: -8 }),
        action: 'MESSANA_KEEP',
        relationDelta: 15,
        toastText: 'Messana abgewiesen: Der Vertrag mit Karthago hält.',
      }),
      Object.freeze({
        stance: 'populares',
        tag: 'Populares-Statement',
        label: 'Von Karthago Entschädigung verlangen',
        shortLabel: 'Gold verlangen',
        summary: 'Frieden gegen Gold, das Klima leidet.',
        description: 'Karthago zahlt für Roms Zurückhaltung. Der Pakt bleibt, die Beziehung sinkt um 25.',
        effects: Object.freeze({ treasury: 40, populares: 10 }),
        action: 'MESSANA_KEEP',
        relationDelta: -25,
        toastText: 'Messana: Karthago zahlt, der Vertrag hält mit Mühe.',
      }),
      Object.freeze({
        stance: 'militarists',
        tag: 'Militaristen-Statement',
        label: 'Den Mamertinern ein Heer schicken',
        shortLabel: 'Messana helfen',
        summary: 'Krieg mit Karthago.',
        description: 'Rom bricht den Vertrag und erklärt Karthago den Krieg. Der Hilferuf gilt als Kriegsgrund, Messana nimmt eine römische Besatzung auf.',
        effects: Object.freeze({ people: 6, militarists: 16, optimates: -8 }),
        action: 'MESSANA_WAR',
        toastText: 'Messana: Rom greift ein — Krieg mit Karthago.',
      }),
    ]),
  }),

  dilectus_first_levy: Object.freeze({
    id: 'dilectus_first_levy',
    category: 'SENATSBESCHLUSS · HEERESAUSHEBUNG',
    title: 'Dilectus – Erste Heeresaushebung',
    description:
      'Der Streit mit den Nachbarn spitzt sich zu, und Rom hat noch kein Heer. Soll der Senat die ersten Soldaten einberufen?',
    choices: Object.freeze([
      Object.freeze({
        id: 'proclaim_dilectus',
        stance: 'militarists',
        tag: 'Senatsbeschluss',
        label: 'Heer ausheben',
        shortLabel: 'Heer ausheben',
        summary: 'Schaltet Zenturien und Kaserne frei.',
        description:
          'Schaltet Zenturien und die Kaserne (Stufe I) frei. Die erste Zenturie steht sofort in Rom.',
        effects: Object.freeze({ militarists: 4 }),
        action: 'PROCLAIM_DILECTUS',
        toastText: 'Dilectus beschlossen: Das römische Bürgeraufgebot (Zenturien & Kaserne I) ist freigeschaltet.',
      }),
      Object.freeze({
        id: 'postpone_dilectus',
        stance: 'optimates',
        tag: 'Vertagen',
        label: 'Noch warten',
        shortLabel: 'Noch warten',
        summary: 'Rom bleibt vorerst ohne Heer.',
        description:
          'Rom bleibt vorerst ohne Heer. Die Frage kommt später wieder.',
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
  if (id === 'messana') return CAUSAL_CRISIS_EVENTS.messana;
  if (id === 'dilectus_first_levy') return CAUSAL_CRISIS_EVENTS.dilectus_first_levy;
  return null;
}
