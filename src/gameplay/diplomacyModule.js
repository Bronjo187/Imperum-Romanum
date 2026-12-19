// @ts-check

/**
 * 2D-Diplomatie-Modul (Chronicle Engine, 100 % deterministisch & Node-kompatibel).
 *
 * Verwaltet Beziehungen je Fraktionspaar (`rome`, `etruscans`, `samnites`, `magna_graecia`, `carthage`):
 * - `status`: `'neutral' | 'war' | 'truce' | 'alliance' | 'client'`
 * - `relation`: `-100..100`
 * - `warScore`: `-100..100`
 * - `truceUntilBaseTick`: Integer-Ziel-Tick
 * - `tributePerDay`: täglicher Tribut in Gold
 *
 * Piraten (`pirates`) und Barbaren (`barbarians`) sind dauerhaft feindlich und frei angreifbar.
 */

/** @typedef {'neutral' | 'war' | 'truce' | 'alliance' | 'client'} DiplomacyStatus */
/** @typedef {'white_peace' | 'tribute' | 'subjugate'} PeaceTerms */

export const DIPLOMACY_FACTIONS = Object.freeze([
  'rome',
  'etruscans',
  'samnites',
  'magna_graecia',
  'carthage',
]);

export const ALWAYS_HOSTILE_FACTIONS = new Set(['pirates', 'barbarians']);

export const DIPLOMACY_CONFIG = Object.freeze({
  RELATION_MIN: -100,
  RELATION_MAX: 100,
  WAR_SCORE_MIN: -100,
  WAR_SCORE_MAX: 100,
  WHITE_PEACE_TRUCE_TICKS: 300, // 30 Spieltage
  TRIBUTE_TRUCE_TICKS: 300, // 30 Spieltage
  SUBJUGATE_TRUCE_TICKS: 600, // 60 Spieltage
  TRIBUTE_MIN_WAR_SCORE: 25,
  SUBJUGATE_MIN_WAR_SCORE: 60,
  TRIBUTE_GOLD_PER_DAY: 4,
  SUBJUGATE_GOLD_PER_DAY: 6,
  DECLARE_WAR_RELATION_DELTA_CB: -25,
  DECLARE_WAR_RELATION_DELTA_NO_CB: -40,
  DECLARE_WAR_NO_CB_OPTIMATES_PENALTY: -4,
});

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Liefert den kanonischen Paar-Schlüssel (alphabetisch sortiert).
 * @param {string} factionA
 * @param {string} factionB
 * @returns {string}
 */
export function getDiplomacyPairKey(factionA, factionB) {
  return factionA < factionB ? `${factionA}:${factionB}` : `${factionB}:${factionA}`;
}

/**
 * Prüft, ob eine Fraktion Teil des regulären Diplomatie-Systems ist.
 * @param {string} factionId
 * @returns {boolean}
 */
export function isDiplomaticFaction(factionId) {
  return DIPLOMACY_FACTIONS.includes(factionId);
}

/**
 * Erzeugt den deterministischen Initial-Diplomatiezustand (500 v. Chr.).
 */
export function createDefaultDiplomacyState() {
  /** @type {Record<string, any>} */
  const relations = {};

  for (let i = 0; i < DIPLOMACY_FACTIONS.length; i++) {
    for (let j = i + 1; j < DIPLOMACY_FACTIONS.length; j++) {
      const a = DIPLOMACY_FACTIONS[i];
      const b = DIPLOMACY_FACTIONS[j];
      const key = getDiplomacyPairKey(a, b);
      let initialRelation = 0;
      if (key === 'etruscans:rome') initialRelation = -15;
      else if (key === 'rome:samnites') initialRelation = -10;
      else if (key === 'magna_graecia:rome') initialRelation = -5;

      relations[key] = {
        factionA: a < b ? a : b,
        factionB: a < b ? b : a,
        status: /** @type {DiplomacyStatus} */ ('neutral'),
        relation: initialRelation,
        warScore: 0,
        truceUntilBaseTick: 0,
        tributePerDay: 0,
        tributePayer: null,
        casusBelli: null,
        lastChangedAtBaseTick: 0,
      };
    }
  }

  return { relations };
}

/**
 * Stellt sicher, dass `state.diplomacy.relations` vollständig initialisiert ist (Alt-State-kompatibel).
 * @param {any} state
 */
export function ensureDiplomacyState(state) {
  if (!state || typeof state !== 'object') {
    return createDefaultDiplomacyState();
  }
  if (!state.diplomacy || typeof state.diplomacy !== 'object' || !state.diplomacy.relations) {
    state.diplomacy = createDefaultDiplomacyState();
    return state.diplomacy;
  }
  const rels = state.diplomacy.relations;
  for (let i = 0; i < DIPLOMACY_FACTIONS.length; i++) {
    for (let j = i + 1; j < DIPLOMACY_FACTIONS.length; j++) {
      const a = DIPLOMACY_FACTIONS[i];
      const b = DIPLOMACY_FACTIONS[j];
      const key = getDiplomacyPairKey(a, b);
      if (!rels[key]) {
        rels[key] = {
          factionA: a < b ? a : b,
          factionB: a < b ? b : a,
          status: /** @type {DiplomacyStatus} */ ('neutral'),
          relation: 0,
          warScore: 0,
          truceUntilBaseTick: 0,
          tributePerDay: 0,
          tributePayer: null,
          casusBelli: null,
          lastChangedAtBaseTick: 0,
        };
      }
    }
  }
  return state.diplomacy;
}

/**
 * Liefert den Diplomatie-Eintrag für ein Fraktionspaar (oder `null` für gleiche/nicht-diplomatische Fraktionen).
 * @param {any} state
 * @param {string} factionA
 * @param {string} factionB
 */
export function getDiplomacyRelation(state, factionA, factionB) {
  if (!factionA || !factionB || factionA === factionB) return null;
  if (!isDiplomaticFaction(factionA) || !isDiplomaticFaction(factionB)) return null;
  const dip = ensureDiplomacyState(state);
  return dip.relations[getDiplomacyPairKey(factionA, factionB)] || null;
}

/**
 * Prüft deterministisch, ob `attackerFaction` `targetFaction` angreifen darf.
 * - Piraten & Barbaren sind immer frei angreifbar und immer feindlich gegenüber Zivilisationen.
 * - Reguläre Fraktionen dürfen sich nur im Status `'war'` angreifen (Angriffsschutz bei Frieden/Waffenstillstand).
 *
 * @param {any} state
 * @param {string} attackerFaction
 * @param {string} targetFaction
 * @returns {boolean}
 */
export function canAttackFaction(state, attackerFaction, targetFaction) {
  if (!attackerFaction || !targetFaction || attackerFaction === targetFaction) return false;
  if (ALWAYS_HOSTILE_FACTIONS.has(attackerFaction) || ALWAYS_HOSTILE_FACTIONS.has(targetFaction)) {
    return true;
  }
  if (!isDiplomaticFaction(attackerFaction) || !isDiplomaticFaction(targetFaction)) {
    return true;
  }
  const rel = state?.diplomacy?.relations?.[getDiplomacyPairKey(attackerFaction, targetFaction)];
  if (!rel) {
    // Alt-State ohne Diplomatie-Slice: bisheriges Verhalten beibehalten
    return true;
  }
  return rel.status === 'war';
}

/**
 * Liest den aktuellen Basis-Tick deterministisch aus dem GameState.
 * @param {any} state
 * @returns {number}
 */
function getCurrentBaseTick(state) {
  if (state && typeof state.getTimeSnapshot === 'function') {
    const snap = state.getTimeSnapshot();
    if (snap && snap.ticks && Number.isFinite(snap.ticks.base)) {
      return Math.floor(snap.ticks.base);
    }
  }
  return Math.floor(Number(state?.units?.baseTicksProcessed) || 0);
}

/**
 * Befehl: `DECLARE_WAR` — Erklärt einer diplomatischen Fraktion deterministisch den Krieg.
 *
 * @param {any} state
 * @param {object} params
 * @param {string} [params.faction='rome']
 * @param {string} params.targetFaction
 * @param {string | null} [params.casusBelli=null]
 * @param {number} [params.currentBaseTick]
 * @param {any} [params.eventBus=null]
 */
export function declareWar(
  state,
  { faction = 'rome', targetFaction, casusBelli = null, currentBaseTick, eventBus = null }
) {
  if (!faction || !targetFaction || faction === targetFaction) {
    return { ok: false, reason: 'invalid_target_faction' };
  }
  if (!isDiplomaticFaction(faction) || !isDiplomaticFaction(targetFaction)) {
    return { ok: false, reason: 'non_diplomatic_faction' };
  }

  const rel = getDiplomacyRelation(state, faction, targetFaction);
  if (!rel) {
    return { ok: false, reason: 'invalid_relation' };
  }

  const nowTick =
    typeof currentBaseTick === 'number' && Number.isFinite(currentBaseTick)
      ? Math.floor(currentBaseTick)
      : getCurrentBaseTick(state);

  if (rel.status === 'war') {
    return { ok: false, reason: 'already_at_war', relation: rel };
  }

  if (rel.status === 'truce' && nowTick < (rel.truceUntilBaseTick || 0)) {
    return {
      ok: false,
      reason: 'truce_active',
      truceUntilBaseTick: rel.truceUntilBaseTick,
      relation: rel,
    };
  }

  const hasCb = typeof casusBelli === 'string' && casusBelli.trim().length > 0;
  const relDelta = hasCb
    ? DIPLOMACY_CONFIG.DECLARE_WAR_RELATION_DELTA_CB
    : DIPLOMACY_CONFIG.DECLARE_WAR_RELATION_DELTA_NO_CB;

  rel.status = 'war';
  rel.relation = clamp(rel.relation + relDelta, DIPLOMACY_CONFIG.RELATION_MIN, DIPLOMACY_CONFIG.RELATION_MAX);
  rel.warScore = 0;
  rel.truceUntilBaseTick = 0;
  rel.tributePerDay = 0;
  rel.tributePayer = null;
  rel.casusBelli = hasCb ? casusBelli.trim() : null;
  rel.lastChangedAtBaseTick = nowTick;

  if (!hasCb && faction === 'rome' && state?.factions?.rome?.politics?.factions) {
    const f = state.factions.rome.politics.factions;
    f.optimates = clamp(f.optimates + DIPLOMACY_CONFIG.DECLARE_WAR_NO_CB_OPTIMATES_PENALTY, 0, 100);
  }

  if (typeof state.pushLog === 'function') {
    state.pushLog(
      'political',
      'Kriegserklärung',
      `${faction} erklärt ${targetFaction} den Krieg${hasCb ? ` (Casus Belli: ${rel.casusBelli})` : ''}.`
    );
  }

  if (eventBus) {
    eventBus.emit('diplomacy:warDeclared', {
      faction,
      targetFaction,
      casusBelli: rel.casusBelli,
      relation: rel,
      tick: nowTick,
    });
    if (hasCb) {
      eventBus.emit('diplomacy:casusBelliFabricated', {
        factionId: faction,
        targetFaction,
        casusBelli: rel.casusBelli,
      });
    }
  }

  return {
    ok: true,
    faction,
    targetFaction,
    status: rel.status,
    casusBelli: rel.casusBelli,
    relation: rel,
  };
}

/**
 * Befehl: `OFFER_PEACE` — Bietet Frieden (`'white_peace' | 'tribute' | 'subjugate'`) an.
 *
 * @param {any} state
 * @param {object} params
 * @param {string} [params.faction='rome']
 * @param {string} params.targetFaction
 * @param {PeaceTerms | string} [params.terms='white_peace']
 * @param {number} [params.currentBaseTick]
 * @param {any} [params.eventBus=null]
 */
export function offerPeace(
  state,
  { faction = 'rome', targetFaction, terms = 'white_peace', currentBaseTick, eventBus = null }
) {
  if (!faction || !targetFaction || faction === targetFaction) {
    return { ok: false, reason: 'invalid_target_faction' };
  }
  if (!isDiplomaticFaction(faction) || !isDiplomaticFaction(targetFaction)) {
    return { ok: false, reason: 'non_diplomatic_faction' };
  }
  if (terms !== 'white_peace' && terms !== 'tribute' && terms !== 'subjugate') {
    return { ok: false, reason: 'invalid_peace_terms' };
  }

  const rel = getDiplomacyRelation(state, faction, targetFaction);
  if (!rel) {
    return { ok: false, reason: 'invalid_relation' };
  }
  if (rel.status !== 'war') {
    return { ok: false, reason: 'not_at_war', relation: rel };
  }

  const nowTick =
    typeof currentBaseTick === 'number' && Number.isFinite(currentBaseTick)
      ? Math.floor(currentBaseTick)
      : getCurrentBaseTick(state);

  if (terms === 'tribute' && (rel.warScore || 0) < DIPLOMACY_CONFIG.TRIBUTE_MIN_WAR_SCORE) {
    return {
      ok: false,
      reason: 'insufficient_war_score',
      warScore: rel.warScore || 0,
      requiredWarScore: DIPLOMACY_CONFIG.TRIBUTE_MIN_WAR_SCORE,
    };
  }
  if (terms === 'subjugate' && (rel.warScore || 0) < DIPLOMACY_CONFIG.SUBJUGATE_MIN_WAR_SCORE) {
    return {
      ok: false,
      reason: 'insufficient_war_score',
      warScore: rel.warScore || 0,
      requiredWarScore: DIPLOMACY_CONFIG.SUBJUGATE_MIN_WAR_SCORE,
    };
  }

  if (terms === 'white_peace') {
    rel.status = 'truce';
    rel.truceUntilBaseTick = nowTick + DIPLOMACY_CONFIG.WHITE_PEACE_TRUCE_TICKS;
    rel.tributePerDay = 0;
    rel.tributePayer = null;
    rel.relation = clamp(rel.relation + 10, DIPLOMACY_CONFIG.RELATION_MIN, DIPLOMACY_CONFIG.RELATION_MAX);
  } else if (terms === 'tribute') {
    rel.status = 'truce';
    rel.truceUntilBaseTick = nowTick + DIPLOMACY_CONFIG.TRIBUTE_TRUCE_TICKS;
    rel.tributePerDay = DIPLOMACY_CONFIG.TRIBUTE_GOLD_PER_DAY;
    rel.tributePayer = targetFaction;
    rel.relation = clamp(rel.relation - 5, DIPLOMACY_CONFIG.RELATION_MIN, DIPLOMACY_CONFIG.RELATION_MAX);
  } else {
    rel.status = 'client';
    rel.truceUntilBaseTick = nowTick + DIPLOMACY_CONFIG.SUBJUGATE_TRUCE_TICKS;
    rel.tributePerDay = DIPLOMACY_CONFIG.SUBJUGATE_GOLD_PER_DAY;
    rel.tributePayer = targetFaction;
    rel.relation = clamp(rel.relation - 15, DIPLOMACY_CONFIG.RELATION_MIN, DIPLOMACY_CONFIG.RELATION_MAX);
  }

  rel.warScore = 0;
  rel.casusBelli = null;
  rel.lastChangedAtBaseTick = nowTick;

  if (typeof state.pushLog === 'function') {
    state.pushLog(
      'political',
      'Friedensschluss',
      `${faction} und ${targetFaction} schließen Frieden (${terms}, Waffenstillstand bis Tick ${rel.truceUntilBaseTick}).`
    );
  }

  if (eventBus) {
    eventBus.emit('diplomacy:peaceConcluded', {
      faction,
      targetFaction,
      terms,
      status: rel.status,
      truceUntilBaseTick: rel.truceUntilBaseTick,
      tributePerDay: rel.tributePerDay,
      relation: rel,
      tick: nowTick,
    });
  }

  return {
    ok: true,
    faction,
    targetFaction,
    terms,
    status: rel.status,
    truceUntilBaseTick: rel.truceUntilBaseTick,
    tributePerDay: rel.tributePerDay,
    relation: rel,
  };
}

/**
 * Aktualisiert abgelaufene Waffenstillstände und summiert tägliche Tribute für eine Fraktion (Tages-Tick).
 * @param {any} state
 * @param {number} currentBaseTick
 * @param {string} [receiverFaction='rome']
 * @returns {{ expiredTruces: number, tributeGold: number }}
 */
export function processDiplomacyDailyTick(state, currentBaseTick, receiverFaction = 'rome') {
  const rels = state?.diplomacy?.relations;
  if (!rels || typeof rels !== 'object') {
    return { expiredTruces: 0, tributeGold: 0 };
  }

  let expiredTruces = 0;
  let tributeGold = 0;
  const keys = Object.keys(rels);

  for (let i = 0; i < keys.length; i++) {
    const rel = rels[keys[i]];
    if (!rel) continue;

    if (
      rel.tributePerDay > 0 &&
      (rel.status === 'truce' || rel.status === 'client') &&
      rel.tributePayer &&
      rel.tributePayer !== receiverFaction &&
      (rel.factionA === receiverFaction || rel.factionB === receiverFaction)
    ) {
      tributeGold += rel.tributePerDay;
    }

    if (rel.status === 'truce' && rel.truceUntilBaseTick > 0 && currentBaseTick >= rel.truceUntilBaseTick) {
      rel.status = 'neutral';
      rel.truceUntilBaseTick = 0;
      rel.tributePerDay = 0;
      rel.tributePayer = null;
      rel.lastChangedAtBaseTick = currentBaseTick;
      expiredTruces += 1;
    }
  }

  return { expiredTruces, tributeGold };
}

/**
 * Hilfsfunktion: passt den War-Score bei Kampf-/Eroberungsereignissen deterministisch an.
 * @param {any} state
 * @param {string} factionA
 * @param {string} factionB
 * @param {number} delta
 */
export function adjustWarScore(state, factionA, factionB, delta) {
  const rel = getDiplomacyRelation(state, factionA, factionB);
  if (!rel || rel.status !== 'war' || !Number.isFinite(delta)) return 0;
  rel.warScore = clamp(
    Math.round((rel.warScore || 0) + delta),
    DIPLOMACY_CONFIG.WAR_SCORE_MIN,
    DIPLOMACY_CONFIG.WAR_SCORE_MAX
  );
  return rel.warScore;
}
