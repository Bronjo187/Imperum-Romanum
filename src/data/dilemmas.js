// @ts-check

/**
 * JSON-kompatible Datenbasis für politische Senat-vs.-Volk-Dilemmata (Schritt 5C).
 *
 * Jedes Dilemma ist rein datengetrieben (keine Funktionen, 100 % JSON-serialisierbar),
 * sodass es später direkt aus einer externen JSON-Datei oder vom Server geladen werden kann.
 *
 * Unterstützte Bedingungs-Operatoren (ausgewertet in politicsModule.js):
 * - any: Array<Condition>  (mindestens eine Teilbedingung erfüllt)
 * - all: Array<Condition>  (alle Teilbedingungen erfüllt)
 * - grainLt: number
 * - caravansLostGte: number
 * - dayCountGte: number
 * - barbariansDefeatedEq: number
 * - totalVictoriesGte: number
 */
export const DILEMMAS = Object.freeze([
  Object.freeze({
    id: 'grain_crisis_pirates',
    category: 'SENATSDEBATTEN & VOLK',
    title: 'Getreideknappheit & Piratenplage',
    description:
      'Korsaren im Tyrrhenischen Meer gefährden die Getreidelieferungen aus Sizilien. In den Gassen Roms wächst die Unruhe über steigende Brotpreise, während die Patrizier im Senat strengere Maßnahmen fordern.',
    condition: Object.freeze({
      any: Object.freeze([
        Object.freeze({ grainLt: 70 }),
        Object.freeze({ caravansLostGte: 1 }),
        Object.freeze({ dayCountGte: 84 }),
      ]),
    }),
    choices: Object.freeze([
      Object.freeze({
        id: 'emergency_escort',
        label: 'Notkauf & Flotten-Eskorte',
        hint: 'Volk stärken',
        effects: Object.freeze({ grain: 25, senate: -8, people: 12 }),
        resultText:
          'Notkäufe und Eskorten füllen Roms Kornspeicher (+25 Getreide, +12 Volk, -8 Senat).',
      }),
      Object.freeze({
        id: 'northern_war_chest',
        label: 'Kriegskasse für den Norden',
        hint: 'Senat stärken',
        effects: Object.freeze({ grain: -10, senate: 12, people: -10 }),
        resultText:
          'Der Senat lobt die eiserne Kriegskasse, doch die Bürger leiden unter Knappheit (+12 Senat, -10 Volk, -10 Getreide).',
      }),
      Object.freeze({
        id: 'rationing_rome',
        label: 'Rationierung in Rom',
        hint: 'Kompromiss',
        effects: Object.freeze({ grain: 10, senate: -3, people: -4 }),
        resultText:
          'Strenge Rationen sichern die Vorräte, dämpfen aber die Stimmung in Rom (+10 Getreide, -3 Senat, -4 Volk).',
      }),
    ]),
  }),

  Object.freeze({
    id: 'senate_demands_north',
    category: 'SENATSDEBATTEN & VOLK',
    title: 'Forderung des Senats: Nordgrenze sichern',
    description:
      'Aus der Po-Ebene treffen beunruhigende Berichte über bewaffnete Barbaren-Kriegstrupps an den Alpenpässen ein. Der Senat verlangt energisches Handeln, während das einfache Volk Entlastung fordert.',
    condition: Object.freeze({
      all: Object.freeze([
        Object.freeze({ barbariansDefeatedEq: 0 }),
        Object.freeze({ dayCountGte: 140 }),
      ]),
    }),
    choices: Object.freeze([
      Object.freeze({
        id: 'reinforce_north',
        label: 'Legionen im Norden stärken',
        hint: 'Senat stärken',
        effects: Object.freeze({ grain: 0, senate: 12, people: -6 }),
        resultText:
          'Die Senatoren feiern die Stärkung der Nordgrenze, doch Sonderabgaben verstimmen das Volk (+12 Senat, -6 Volk).',
      }),
      Object.freeze({
        id: 'bread_and_games',
        label: 'Brot & Spiele für das Volk',
        hint: 'Volk stärken',
        effects: Object.freeze({ grain: -15, senate: -8, people: 12 }),
        resultText:
          'Festspiele im Circus begeistern die Bürger, während der Senat über die leeren Kornkammern zürnt (+12 Volk, -15 Getreide, -8 Senat).',
      }),
    ]),
  }),

  Object.freeze({
    id: 'triumph_or_bread',
    category: 'SENATSDEBATTEN & VOLK',
    title: 'Triumphzug oder Getreidespende?',
    description:
      'Die Kunde vom römischen Sieg über die Feinde der Republik erfüllt die Stadt mit Stolz. Nun streiten Senat und Volkstribunen darüber, wie die Kriegsbeute angemessen gefeiert werden soll.',
    condition: Object.freeze({
      totalVictoriesGte: 1,
    }),
    choices: Object.freeze([
      Object.freeze({
        id: 'senate_triumph',
        label: 'Triumphzug vor dem Senat',
        hint: 'Senat stärken',
        effects: Object.freeze({ grain: 0, senate: 12, people: -4 }),
        resultText:
          'Ein prunkvoller Triumphzug hebt das Ansehen im Senat, lässt das einfache Volk jedoch kalt (+12 Senat, -4 Volk).',
      }),
      Object.freeze({
        id: 'forum_bread_dole',
        label: 'Freie Brotspende auf dem Forum',
        hint: 'Volk stärken',
        effects: Object.freeze({ grain: -15, senate: -4, people: 12 }),
        resultText:
          'Die Bürger bejubeln die großzügige Brotspende auf dem Forum (+12 Volk, -15 Getreide, -4 Senat).',
      }),
    ]),
  }),
]);

/**
 * Hilfsfunktion: Dilemma anhand seiner ID nachschlagen.
 * @param {string} dilemmaId
 */
export function getDilemmaById(dilemmaId) {
  for (let i = 0; i < DILEMMAS.length; i++) {
    if (DILEMMAS[i].id === dilemmaId) {
      return DILEMMAS[i];
    }
  }
  return null;
}
