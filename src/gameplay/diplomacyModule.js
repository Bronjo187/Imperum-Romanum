// @ts-check

/**
 * 2D-Diplomatie-Modul (Chronicle Engine, 100 % deterministisch & Node-kompatibel).
 *
 * Verwaltet Beziehungen je Fraktionspaar (Rom, italische Rivalen, Karthago und die Reiche in Ost und West):
 * - `status`: `'neutral' | 'war' | 'truce' | 'alliance' | 'client'`
 * - `relation`: `-100..100`
 * - `warScore`: `-100..100`
 * - `truceUntilBaseTick`: Integer-Ziel-Tick
 * - `tributePerDay`: täglicher Tribut in Gold
 *
 * Piraten (`pirates`) und Barbaren (`barbarians`) sind dauerhaft feindlich und frei angreifbar.
 */

import { NORTHERN_REALMS } from '../data/northernRealms.js';

/** @typedef {'neutral' | 'war' | 'truce' | 'alliance' | 'client'} DiplomacyStatus */
/** @typedef {'white_peace' | 'tribute' | 'subjugate'} PeaceTerms */

export const DIPLOMACY_FACTIONS = Object.freeze([
  'rome',
  'etruscans',
  'samnites',
  'magna_graecia',
  'carthage',
  'macedon',
  'hellas',
  'egypt',
  'seleucids',
  'gauls',
  'celtiberians',
  'iberians',
  'lusitanians',
  ...NORTHERN_REALMS.map((r) => r.id),
]);

/** Reiche der erweiterten Karte: Osten (Balkan, Ägypten, Asien) und Westen (Gallien, Spanien). */
export const EASTERN_FACTIONS = Object.freeze(['macedon', 'hellas', 'egypt', 'seleucids']);
export const WESTERN_FACTIONS = Object.freeze(['gauls', 'celtiberians', 'iberians', 'lusitanians']);
export const NORTHERN_FACTIONS = Object.freeze(NORTHERN_REALMS.map((r) => r.id));
export const FRONTIER_FACTIONS = Object.freeze([...EASTERN_FACTIONS, ...WESTERN_FACTIONS, ...NORTHERN_FACTIONS]);

export const ALWAYS_HOSTILE_FACTIONS = new Set(['pirates', 'barbarians']);

export const ITALIAN_RIVAL_FACTIONS = Object.freeze(['etruscans', 'samnites', 'magna_graecia']);

export const DIPLOMACY_CONFIG = Object.freeze({
  RELATION_MIN: -100,
  RELATION_MAX: 100,
  WAR_SCORE_MIN: -100,
  WAR_SCORE_MAX: 100,
  WORLD_TENSION_MIN: 0,
  WORLD_TENSION_MAX: 100,
  DILECTUS_MIN_WORLD_TENSION: 35,
  /** Täglicher Handelsertrag beider Seiten eines Handels- und Nichtangriffspakts */
  PACT_TRADE_GOLD_PER_DAY: 1,
  /** Ab dieser Beziehung erklärt eine KI Rom selbst den Krieg */
  AI_WAR_RELATION_THRESHOLD: -75,
  WHITE_PEACE_TRUCE_TICKS: 300, // 30 Spieltage
  TRIBUTE_TRUCE_TICKS: 300, // 30 Spieltage
  SUBJUGATE_TRUCE_TICKS: 600, // 60 Spieltage
  TICKS_PER_YEAR: 3650,
  /** Zwangswaffenstillstand nach jedem Frieden zwischen Rom und Karthago (10 Jahre) */
  PUNIC_TRUCE_TICKS: 36500,
  /** Reparationen Karthagos laufen ein Jahr lang */
  REPARATION_TICKS: 3650,
  /** Ab dieser Kriegsdauer gegen Karthago folgt Kriegsmüdigkeit (1 Jahr) */
  WEARINESS_MIN_WAR_TICKS: 3650,
  WEARINESS_TICKS: 7300, // 2 Jahre
  WEARY_WAR_PEOPLE_PENALTY: -12,
  WEARY_WAR_SENATE_PENALTY: -10,
  TRIBUTE_MIN_WAR_SCORE: 25,
  SUBJUGATE_MIN_WAR_SCORE: 60,
  TRIBUTE_GOLD_PER_DAY: 4,
  SUBJUGATE_GOLD_PER_DAY: 6,
  DEMILITARIZE_MIN_WAR_SCORE: 40,
  DEMILITARIZE_TICKS: 1200, // 120 Spieltage Kriegsverbot
  INCITE_COST_GOLD: 60,
  INCITE_RELATION_DELTA: -15,
  INCITE_TENSION_DELTA: 8,
  PROVOKE_COST_GOLD: 20,
  PROVOKE_COOLDOWN_TICKS: 100, // 10 Spieltage
  PROVOKE_RELATION_DELTA: -25,
  PROVOKE_TENSION_DELTA: 8,
  GIFT_RELATION_PER_GOLD: 0.3, // 10 Gold = +3
  GIFT_RELATION_PER_GRAIN: 0.15, // 20 Getreide = +3
  GIFT_MAX_RELATION_DELTA: 25, // Obergrenze je Geschenk
  GIFT_COOLDOWN_TICKS: 100, // 10 Spieltage je Reich
  FABRICATE_CB_COST_GOLD: 100, // bei Beziehung 0; je Beziehungspunkt ±1 Gold
  FABRICATE_CB_DURATION_TICKS: 100, // 10 Spieltage
  HOSTILE_CB_RELATION_THRESHOLD: -50,
  DECLARE_WAR_RELATION_DELTA_CB: -25,
  DECLARE_WAR_RELATION_DELTA_NO_CB: -40,
  DECLARE_WAR_NO_CB_PEOPLE_PENALTY: -6,
  DECLARE_WAR_NO_CB_OPTIMATES_PENALTY: -5,
  DECLARE_WAR_NO_CB_NEIGHBOR_RELATION_PENALTY: -12,
});

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Aufgelöste Staaten (nach der Einigung Italiens) nehmen an keiner Diplomatie mehr teil.
 * @param {any} state
 * @param {string} factionId
 * @returns {boolean}
 */
export function isFactionDissolved(state, factionId) {
  return state?.factions?.[factionId]?.dissolved === true;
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
 * Erzeugt ein frisches Paar-Relation-Objekt.
 * @param {string} a
 * @param {string} b
 * @param {number} [initialRelation=0]
 */
function createPairRelation(a, b, initialRelation = 0) {
  return {
    factionA: a < b ? a : b,
    factionB: a < b ? b : a,
    status: /** @type {DiplomacyStatus} */ ('neutral'),
    relation: initialRelation,
    warScore: 0,
    truceUntilBaseTick: 0,
    tributePerDay: 0,
    tributePayer: null,
    casusBelli: null,
    hasCasusBelli: false,
    pact: false,
    demilitarizedFaction: null,
    demilitarizedUntilBaseTick: 0,
    fabricatingUntilBaseTick: 0,
    provokeCooldownUntilBaseTick: 0,
    giftCooldownUntilBaseTick: 0,
    lastChangedAtBaseTick: 0,
  };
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

      relations[key] = createPairRelation(a, b, initialRelation);
      // 509 v. Chr.: Handels- und Nichtangriffsvertrag zwischen Rom und Karthago
      if (key === 'carthage:rome') relations[key].pact = true;
    }
  }

  return {
    worldTension: 0,
    relations,
  };
}

/**
 * Stellt sicher, dass `state.diplomacy.relations` und `worldTension` vollständig initialisiert sind (Alt-State-kompatibel).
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
  if (typeof state.diplomacy.worldTension !== 'number' || !Number.isFinite(state.diplomacy.worldTension)) {
    state.diplomacy.worldTension = 0;
  } else {
    state.diplomacy.worldTension = clamp(
      state.diplomacy.worldTension,
      DIPLOMACY_CONFIG.WORLD_TENSION_MIN,
      DIPLOMACY_CONFIG.WORLD_TENSION_MAX
    );
  }
  const rels = state.diplomacy.relations;
  for (let i = 0; i < DIPLOMACY_FACTIONS.length; i++) {
    for (let j = i + 1; j < DIPLOMACY_FACTIONS.length; j++) {
      const a = DIPLOMACY_FACTIONS[i];
      const b = DIPLOMACY_FACTIONS[j];
      const key = getDiplomacyPairKey(a, b);
      if (!rels[key]) {
        rels[key] = createPairRelation(a, b, 0);
      } else {
        const r = rels[key];
        if (typeof r.hasCasusBelli !== 'boolean') r.hasCasusBelli = false;
        if (typeof r.pact !== 'boolean') r.pact = false;
        if (!Number.isFinite(r.fabricatingUntilBaseTick)) r.fabricatingUntilBaseTick = 0;
        if (!Number.isFinite(r.provokeCooldownUntilBaseTick)) r.provokeCooldownUntilBaseTick = 0;
        if (!Number.isFinite(r.giftCooldownUntilBaseTick)) r.giftCooldownUntilBaseTick = 0;
      }
    }
  }
  return state.diplomacy;
}

/**
 * Liefert die aktuelle globale Kriegsspannung (`0..100`).
 * @param {any} state
 * @returns {number}
 */
export function getWorldTension(state) {
  const val = state?.diplomacy?.worldTension;
  if (typeof val !== 'number' || !Number.isFinite(val)) return 0;
  return clamp(val, DIPLOMACY_CONFIG.WORLD_TENSION_MIN, DIPLOMACY_CONFIG.WORLD_TENSION_MAX);
}

/**
 * Prüft deterministisch, ob für eine Fraktion mindestens 1 aktiver Krieg (`status === 'war'`) besteht.
 * @param {any} state
 * @param {string} [factionId='rome']
 * @returns {boolean}
 */
export function hasActiveWar(state, factionId = 'rome') {
  const rels = state?.diplomacy?.relations;
  if (!rels || typeof rels !== 'object') return false;
  const keys = Object.keys(rels);
  for (let i = 0; i < keys.length; i++) {
    const rel = rels[keys[i]];
    if (!rel || rel.status !== 'war') continue;
    if (rel.factionA === factionId || rel.factionB === factionId) {
      return true;
    }
  }
  return false;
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
 * Prüft, ob zwischen zwei Fraktionen ein gültiger Casus Belli besteht
 * (fertig fingiert, abgelaufener `fabricatingUntilBaseTick`, oder `relation <= -50`).
 * @param {any} state
 * @param {string} factionA
 * @param {string} factionB
 * @param {number} [currentBaseTick]
 * @returns {boolean}
 */
export function hasValidCasusBelli(state, factionA, factionB, currentBaseTick) {
  const rel = getDiplomacyRelation(state, factionA, factionB);
  if (!rel) return false;
  const nowTick =
    typeof currentBaseTick === 'number' && Number.isFinite(currentBaseTick)
      ? Math.floor(currentBaseTick)
      : getCurrentBaseTick(state);
  if (rel.hasCasusBelli === true) return true;
  if (rel.relation <= DIPLOMACY_CONFIG.HOSTILE_CB_RELATION_THRESHOLD) return true;
  if (rel.fabricatingUntilBaseTick > 0 && nowTick >= rel.fabricatingUntilBaseTick) return true;
  return false;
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
  if (isFactionDissolved(state, attackerFaction) || isFactionDissolved(state, targetFaction)) return false;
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
 * Befehl: `PROVOKE_BORDER_INCIDENT` — Provoziert einen Grenzkonflikt:
 * kostet 20 Gold (Cooldown 100 Ticks), senkt `relation` um -25 und erhöht `worldTension` um +8.
 *
 * @param {any} state
 * @param {object} params
 * @param {string} [params.faction='rome']
 * @param {string} params.targetFaction
 * @param {number} [params.currentBaseTick]
 * @param {any} [params.eventBus=null]
 */
export function provokeBorderIncident(
  state,
  { faction = 'rome', targetFaction, currentBaseTick, eventBus = null }
) {
  if (!faction || !targetFaction || faction === targetFaction) {
    return { ok: false, reason: 'invalid_target_faction' };
  }
  if (!isDiplomaticFaction(faction) || !isDiplomaticFaction(targetFaction)) {
    return { ok: false, reason: 'non_diplomatic_faction' };
  }
  if (isFactionDissolved(state, targetFaction)) {
    return { ok: false, reason: 'faction_dissolved' };
  }

  const dip = ensureDiplomacyState(state);
  const rel = getDiplomacyRelation(state, faction, targetFaction);
  if (!rel) return { ok: false, reason: 'invalid_relation' };
  if (rel.status === 'war') {
    return { ok: false, reason: 'already_at_war', relation: rel };
  }

  const nowTick =
    typeof currentBaseTick === 'number' && Number.isFinite(currentBaseTick)
      ? Math.floor(currentBaseTick)
      : getCurrentBaseTick(state);

  if (nowTick < (rel.provokeCooldownUntilBaseTick || 0)) {
    return {
      ok: false,
      reason: 'provoke_cooldown',
      cooldownUntilTick: rel.provokeCooldownUntilBaseTick,
    };
  }

  const factionObj = state?.factions?.[faction];
  const politics = factionObj?.politics;
  const costGold = DIPLOMACY_CONFIG.PROVOKE_COST_GOLD;
  if (!politics || (politics.treasury || 0) < costGold) {
    return {
      ok: false,
      reason: 'insufficient_treasury',
      requiredGold: costGold,
      treasury: politics ? politics.treasury : 0,
    };
  }

  politics.treasury = Math.max(0, Math.round(politics.treasury - costGold));
  rel.relation = clamp(
    rel.relation + DIPLOMACY_CONFIG.PROVOKE_RELATION_DELTA,
    DIPLOMACY_CONFIG.RELATION_MIN,
    DIPLOMACY_CONFIG.RELATION_MAX
  );
  if (rel.relation <= DIPLOMACY_CONFIG.HOSTILE_CB_RELATION_THRESHOLD) {
    rel.hasCasusBelli = true;
    rel.fabricatingUntilBaseTick = 0;
  }
  rel.provokeCooldownUntilBaseTick = nowTick + DIPLOMACY_CONFIG.PROVOKE_COOLDOWN_TICKS;
  rel.lastChangedAtBaseTick = nowTick;

  dip.worldTension = clamp(
    (dip.worldTension || 0) + DIPLOMACY_CONFIG.PROVOKE_TENSION_DELTA,
    DIPLOMACY_CONFIG.WORLD_TENSION_MIN,
    DIPLOMACY_CONFIG.WORLD_TENSION_MAX
  );

  if (typeof state.pushLog === 'function') {
    state.pushLog(
      'political',
      'Grenzkonflikt provoziert',
      `Zwischenfall mit ${targetFaction} (Beziehung ${rel.relation}, Spannung ${dip.worldTension} %, −${costGold} Gold).`
    );
  }

  if (eventBus) {
    eventBus.emit('diplomacy:borderProvoked', {
      faction,
      targetFaction,
      costGold,
      relation: rel.relation,
      hasCasusBelli: rel.hasCasusBelli,
      worldTension: dip.worldTension,
      cooldownUntilTick: rel.provokeCooldownUntilBaseTick,
      tick: nowTick,
    });
    eventBus.emit('politics:curiaUpdated', { factionId: faction });
  }

  return {
    ok: true,
    faction,
    targetFaction,
    costGold,
    treasury: politics.treasury,
    relation: rel.relation,
    hasCasusBelli: rel.hasCasusBelli,
    worldTension: dip.worldTension,
    cooldownUntilTick: rel.provokeCooldownUntilBaseTick,
  };
}

/**
 * Wirkung eines Geschenks auf die Beziehung (gemeinsame Rechnung für Spiellogik und Vorschau im Fenster).
 * @param {number} gold
 * @param {number} grain
 * @param {number} relation aktueller Beziehungswert
 * @returns {{ raw: number, delta: number }} `raw` ohne, `delta` mit Obergrenze
 */
export function computeGiftRelationDelta(gold, grain, relation) {
  const raw = Math.round(
    gold * DIPLOMACY_CONFIG.GIFT_RELATION_PER_GOLD + grain * DIPLOMACY_CONFIG.GIFT_RELATION_PER_GRAIN
  );
  const delta = Math.max(
    0,
    Math.min(raw, DIPLOMACY_CONFIG.GIFT_MAX_RELATION_DELTA, DIPLOMACY_CONFIG.RELATION_MAX - relation)
  );
  return { raw, delta };
}

/**
 * Befehl: `SEND_DIPLOMATIC_GIFT` — Gold und/oder Getreide verschenken, um die Beziehung zu verbessern.
 * Nicht im Krieg möglich; danach nimmt das Reich 10 Spieltage lang kein weiteres Geschenk an.
 *
 * @param {any} state
 * @param {object} params
 * @param {string} [params.faction='rome']
 * @param {string} params.targetFaction
 * @param {number} [params.gold=0] ganzzahlig, >= 0
 * @param {number} [params.grain=0] ganzzahlig, >= 0
 * @param {number} [params.currentBaseTick]
 * @param {any} [params.eventBus=null]
 */
export function sendDiplomaticGift(
  state,
  { faction = 'rome', targetFaction, gold = 0, grain = 0, currentBaseTick, eventBus = null }
) {
  if (!faction || !targetFaction || faction === targetFaction) {
    return { ok: false, reason: 'invalid_target_faction' };
  }
  if (!isDiplomaticFaction(faction) || !isDiplomaticFaction(targetFaction)) {
    return { ok: false, reason: 'non_diplomatic_faction' };
  }
  if (isFactionDissolved(state, targetFaction)) {
    return { ok: false, reason: 'faction_dissolved' };
  }
  if (!Number.isInteger(gold) || !Number.isInteger(grain) || gold < 0 || grain < 0) {
    return { ok: false, reason: 'invalid_gift' };
  }

  ensureDiplomacyState(state);
  const rel = getDiplomacyRelation(state, faction, targetFaction);
  if (!rel) return { ok: false, reason: 'invalid_relation' };
  if (rel.status === 'war') return { ok: false, reason: 'already_at_war' };

  const nowTick =
    typeof currentBaseTick === 'number' && Number.isFinite(currentBaseTick)
      ? Math.floor(currentBaseTick)
      : getCurrentBaseTick(state);
  if (nowTick < (rel.giftCooldownUntilBaseTick || 0)) {
    return { ok: false, reason: 'gift_cooldown', cooldownUntilTick: rel.giftCooldownUntilBaseTick };
  }

  const { delta } = computeGiftRelationDelta(gold, grain, rel.relation);
  if (delta <= 0) return { ok: false, reason: 'gift_without_effect' };

  const factionObj = state?.factions?.[faction];
  const politics = factionObj?.politics;
  if (gold > 0 && (politics?.treasury || 0) < gold) {
    return { ok: false, reason: 'insufficient_treasury', requiredGold: gold };
  }
  if (grain > 0 && (factionObj?.grain || 0) < grain) {
    return { ok: false, reason: 'insufficient_grain', requiredGrain: grain };
  }

  if (gold > 0) politics.treasury = Math.max(0, Math.round(politics.treasury - gold));
  if (grain > 0) factionObj.grain = Math.max(0, factionObj.grain - grain);
  rel.relation = clamp(rel.relation + delta, DIPLOMACY_CONFIG.RELATION_MIN, DIPLOMACY_CONFIG.RELATION_MAX);
  rel.giftCooldownUntilBaseTick = nowTick + DIPLOMACY_CONFIG.GIFT_COOLDOWN_TICKS;
  rel.lastChangedAtBaseTick = nowTick;

  if (typeof state.pushLog === 'function') {
    const parts = [gold > 0 ? `${gold} Gold` : '', grain > 0 ? `${grain} Getreide` : ''].filter(Boolean);
    const name = state.factions?.[targetFaction]?.name || targetFaction;
    state.pushLog('political', 'Geschenk gesandt', `${parts.join(' und ')} an ${name} (Beziehung ${rel.relation}).`);
  }

  if (eventBus) {
    eventBus.emit('diplomacy:giftSent', {
      faction,
      targetFaction,
      gold,
      grain,
      relationDelta: delta,
      relation: rel.relation,
      cooldownUntilTick: rel.giftCooldownUntilBaseTick,
      tick: nowTick,
    });
    eventBus.emit('politics:curiaUpdated', { factionId: faction });
  }

  return {
    ok: true,
    faction,
    targetFaction,
    gold,
    grain,
    relationDelta: delta,
    relation: rel.relation,
    cooldownUntilTick: rel.giftCooldownUntilBaseTick,
  };
}

/**
 * Preis eines fingierten Kriegsgrunds: 100 Gold ± Beziehung (−100 → 0 Gold, +100 → 200 Gold).
 * @param {{ relation?: number } | null | undefined} rel
 */
export function getFabricateCasusBelliCost(rel) {
  return Math.max(0, DIPLOMACY_CONFIG.FABRICATE_CB_COST_GOLD + Math.round(rel?.relation || 0));
}

/**
 * Befehl: `FABRICATE_CASUS_BELLI` — Fingiert einen Kriegsgrund:
 * kostet 100 Gold ± Beziehung, setzt `fabricatingUntilBaseTick = currentBaseTick + 100` (10 Spieltage);
 * nach Ablauf (oder sobald `relation <= -50`) gilt `hasCasusBelli = true`.
 *
 * @param {any} state
 * @param {object} params
 * @param {string} [params.faction='rome']
 * @param {string} params.targetFaction
 * @param {number} [params.currentBaseTick]
 * @param {any} [params.eventBus=null]
 */
export function fabricateCasusBelli(
  state,
  { faction = 'rome', targetFaction, currentBaseTick, eventBus = null }
) {
  if (!faction || !targetFaction || faction === targetFaction) {
    return { ok: false, reason: 'invalid_target_faction' };
  }
  if (!isDiplomaticFaction(faction) || !isDiplomaticFaction(targetFaction)) {
    return { ok: false, reason: 'non_diplomatic_faction' };
  }
  if (isFactionDissolved(state, targetFaction)) {
    return { ok: false, reason: 'faction_dissolved' };
  }

  ensureDiplomacyState(state);
  const rel = getDiplomacyRelation(state, faction, targetFaction);
  if (!rel) return { ok: false, reason: 'invalid_relation' };
  if (rel.status === 'war') {
    return { ok: false, reason: 'already_at_war', relation: rel };
  }

  const nowTick =
    typeof currentBaseTick === 'number' && Number.isFinite(currentBaseTick)
      ? Math.floor(currentBaseTick)
      : getCurrentBaseTick(state);

  if (rel.hasCasusBelli === true) {
    return { ok: false, reason: 'already_has_casus_belli', relation: rel };
  }
  if (rel.fabricatingUntilBaseTick > nowTick) {
    return {
      ok: false,
      reason: 'already_fabricating',
      fabricatingUntilBaseTick: rel.fabricatingUntilBaseTick,
    };
  }

  const factionObj = state?.factions?.[faction];
  const politics = factionObj?.politics;
  const costGold = getFabricateCasusBelliCost(rel);
  if (!politics || (politics.treasury || 0) < costGold) {
    return {
      ok: false,
      reason: 'insufficient_treasury',
      requiredGold: costGold,
      treasury: politics ? politics.treasury : 0,
    };
  }

  politics.treasury = Math.max(0, Math.round(politics.treasury - costGold));
  if (rel.relation <= DIPLOMACY_CONFIG.HOSTILE_CB_RELATION_THRESHOLD) {
    rel.hasCasusBelli = true;
    rel.fabricatingUntilBaseTick = 0;
  } else {
    rel.fabricatingUntilBaseTick = nowTick + DIPLOMACY_CONFIG.FABRICATE_CB_DURATION_TICKS;
  }
  rel.lastChangedAtBaseTick = nowTick;

  if (typeof state.pushLog === 'function') {
    state.pushLog(
      'political',
      'Kriegsgrund fingiert',
      rel.hasCasusBelli
        ? `Sofortiger Casus Belli gegen ${targetFaction} gesichert (−${costGold} Gold).`
        : `Fingierung eines Casus Belli gegen ${targetFaction} begonnen (10 Tage, −${costGold} Gold).`
    );
  }

  if (eventBus) {
    eventBus.emit('diplomacy:casusBelliStarted', {
      faction,
      targetFaction,
      costGold,
      fabricatingUntilBaseTick: rel.fabricatingUntilBaseTick,
      hasCasusBelli: rel.hasCasusBelli,
      tick: nowTick,
    });
    if (rel.hasCasusBelli) {
      eventBus.emit('diplomacy:casusBelliFabricated', {
        factionId: faction,
        targetFaction,
      });
    }
    eventBus.emit('politics:curiaUpdated', { factionId: faction });
  }

  return {
    ok: true,
    faction,
    targetFaction,
    costGold,
    treasury: politics.treasury,
    fabricatingUntilBaseTick: rel.fabricatingUntilBaseTick,
    hasCasusBelli: rel.hasCasusBelli,
  };
}

/**
 * Befehl: `DECLARE_WAR` — Erklärt einer diplomatischen Fraktion deterministisch den Krieg.
 * - Mit `hasCasusBelli === true` (oder `relation <= -50` / explizitem `casusBelli`):
 *   0 Abzug bei `people`, `optimates` oder Nachbar-Beziehungen.
 * - Ohne Kriegsgrund: -6 `people`, -5 `optimates` und -12 Beziehung bei den übrigen italischen Reichen.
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
  if (isFactionDissolved(state, targetFaction)) {
    return { ok: false, reason: 'faction_dissolved' };
  }

  const dip = ensureDiplomacyState(state);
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

  const hasExplicitCb = typeof casusBelli === 'string' && casusBelli.trim().length > 0;
  const hasCb = hasExplicitCb || hasValidCasusBelli(state, faction, targetFaction, nowTick);
  const relDelta = hasCb
    ? DIPLOMACY_CONFIG.DECLARE_WAR_RELATION_DELTA_CB
    : DIPLOMACY_CONFIG.DECLARE_WAR_RELATION_DELTA_NO_CB;

  const pactBroken = rel.pact === true;
  rel.demilitarizedFaction = null;
  rel.demilitarizedUntilBaseTick = 0;
  rel.pact = false;
  rel.status = 'war';
  rel.warStartedAtBaseTick = nowTick;
  const punicRel = getDiplomacyRelation(state, 'rome', 'carthage');
  const warWeary = faction === 'rome' && nowTick < (punicRel?.wearinessUntilBaseTick || 0);
  if (rel === punicRel) {
    rel.warCount = (rel.warCount || 0) + 1;
    rel.africaDecree = false;
    rel.attritionWarned = false;
    rel.tributeUntilBaseTick = 0;
    rel.punicPeaceAtBaseTick = -1;
  }
  rel.relation = clamp(rel.relation + relDelta, DIPLOMACY_CONFIG.RELATION_MIN, DIPLOMACY_CONFIG.RELATION_MAX);
  rel.warScore = 0;
  rel.truceUntilBaseTick = 0;
  rel.tributePerDay = 0;
  rel.tributePayer = null;
  rel.casusBelli = hasExplicitCb ? casusBelli.trim() : hasCb ? 'Casus Belli' : null;
  rel.hasCasusBelli = false;
  rel.fabricatingUntilBaseTick = 0;
  rel.lastChangedAtBaseTick = nowTick;

  dip.worldTension = clamp(
    (dip.worldTension || 0) + (hasCb ? 10 : 15),
    DIPLOMACY_CONFIG.WORLD_TENSION_MIN,
    DIPLOMACY_CONFIG.WORLD_TENSION_MAX
  );

  let peoplePenalty = 0;
  let optimatesPenalty = 0;
  let neighborRelationPenalty = 0;

  if (!hasCb && faction === 'rome') {
    const rome = state?.factions?.rome;
    if (rome && typeof rome.people === 'number' && Number.isFinite(rome.people)) {
      peoplePenalty = DIPLOMACY_CONFIG.DECLARE_WAR_NO_CB_PEOPLE_PENALTY;
      rome.people = clamp(Math.round((rome.people + peoplePenalty) * 100) / 100, 0, 100);
    }
    if (rome?.politics?.factions) {
      optimatesPenalty = DIPLOMACY_CONFIG.DECLARE_WAR_NO_CB_OPTIMATES_PENALTY;
      rome.politics.factions.optimates = clamp(
        rome.politics.factions.optimates + optimatesPenalty,
        0,
        100
      );
    }
    neighborRelationPenalty = DIPLOMACY_CONFIG.DECLARE_WAR_NO_CB_NEIGHBOR_RELATION_PENALTY;
    for (let i = 0; i < ITALIAN_RIVAL_FACTIONS.length; i++) {
      const other = ITALIAN_RIVAL_FACTIONS[i];
      if (other === targetFaction) continue;
      const otherRel = getDiplomacyRelation(state, faction, other);
      if (otherRel) {
        otherRel.relation = clamp(
          otherRel.relation + neighborRelationPenalty,
          DIPLOMACY_CONFIG.RELATION_MIN,
          DIPLOMACY_CONFIG.RELATION_MAX
        );
      }
    }
  }

  if (warWeary) {
    const rome = state.factions?.rome;
    if (rome && Number.isFinite(rome.people)) {
      rome.people = clamp(rome.people + DIPLOMACY_CONFIG.WEARY_WAR_PEOPLE_PENALTY, 0, 100);
    }
    const groups = rome?.politics?.factions;
    if (groups) {
      for (const id of ['optimates', 'populares']) {
        groups[id] = clamp(groups[id] + DIPLOMACY_CONFIG.WEARY_WAR_SENATE_PENALTY, 0, 100);
      }
    }
  }

  if (typeof state.pushLog === 'function') {
    state.pushLog(
      'political',
      'Kriegserklärung',
      `${faction} erklärt ${targetFaction} den Krieg${pactBroken ? ' und bricht den Vertrag' : ''}${hasCb ? ` (Casus Belli: ${rel.casusBelli})` : ' (ohne Kriegsgrund)'}.`
    );
  }

  if (eventBus) {
    eventBus.emit('diplomacy:warDeclared', {
      faction,
      targetFaction,
      hasCasusBelli: hasCb,
      casusBelli: rel.casusBelli,
      pactBroken,
      warWeary,
      penalties: { people: peoplePenalty, optimates: optimatesPenalty, neighbors: neighborRelationPenalty },
      worldTension: dip.worldTension,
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
    hasCasusBelli: hasCb,
    casusBelli: rel.casusBelli,
    penalties: {
      people: peoplePenalty,
      optimates: optimatesPenalty,
      neighbors: neighborRelationPenalty,
    },
    worldTension: dip.worldTension,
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
  if (isFactionDissolved(state, targetFaction)) {
    return { ok: false, reason: 'faction_dissolved' };
  }
  if (!['white_peace', 'tribute', 'subjugate', 'demilitarize'].includes(terms)) {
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

  if (terms === 'demilitarize' && (rel.warScore || 0) < DIPLOMACY_CONFIG.DEMILITARIZE_MIN_WAR_SCORE) {
    return {
      ok: false,
      reason: 'insufficient_war_score',
      warScore: rel.warScore || 0,
      requiredWarScore: DIPLOMACY_CONFIG.DEMILITARIZE_MIN_WAR_SCORE,
    };
  }

  const punic = faction === 'rome' && targetFaction === 'carthage';
  // Erster Punischer Krieg: begrenzte Ziele, keine Unterwerfung Karthagos
  if (punic && terms === 'subjugate' && rel.warCount === 1) {
    return { ok: false, reason: 'first_war_limited' };
  }

  if (terms === 'demilitarize') {
    rel.status = 'truce';
    rel.truceUntilBaseTick = nowTick + DIPLOMACY_CONFIG.WHITE_PEACE_TRUCE_TICKS;
    rel.tributePerDay = 0;
    rel.tributePayer = null;
    rel.demilitarizedFaction = targetFaction;
    rel.demilitarizedUntilBaseTick = nowTick + DIPLOMACY_CONFIG.DEMILITARIZE_TICKS;
    rel.relation = clamp(rel.relation - 10, DIPLOMACY_CONFIG.RELATION_MIN, DIPLOMACY_CONFIG.RELATION_MAX);
    // Laufende Aushebungen werden aufgelöst
    const queue = state.factions?.[targetFaction]?.barracksQueue;
    if (Array.isArray(queue)) queue.length = 0;
  } else if (terms === 'white_peace') {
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

  if (punic) {
    if (terms === 'tribute') {
      rel.tributeUntilBaseTick = nowTick + DIPLOMACY_CONFIG.REPARATION_TICKS;
      rel.cedeIslands = true;
    }
    if (terms !== 'subjugate') {
      rel.truceUntilBaseTick = nowTick + DIPLOMACY_CONFIG.PUNIC_TRUCE_TICKS;
      rel.punicPeaceAtBaseTick = nowTick;
      rel.interludeStep = 0;
      rel.nextRearmAtBaseTick = nowTick + DIPLOMACY_CONFIG.TICKS_PER_YEAR;
    }
    if (rel.warStartedAtBaseTick >= 0 && nowTick - rel.warStartedAtBaseTick >= DIPLOMACY_CONFIG.WEARINESS_MIN_WAR_TICKS) {
      rel.wearinessUntilBaseTick = nowTick + DIPLOMACY_CONFIG.WEARINESS_TICKS;
    }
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
 * Steht der Staat unter Kriegsverbot (keine Rekrutierung, keine eigene Kriegserklärung)?
 * @param {any} state
 * @param {string} factionId
 * @param {number} [currentBaseTick]
 */
export function isDemilitarized(state, factionId, currentBaseTick) {
  const rels = state?.diplomacy?.relations;
  if (!rels) return false;
  const nowTick = Number.isFinite(currentBaseTick) ? currentBaseTick : getCurrentBaseTick(state);
  for (const key in rels) {
    const rel = rels[key];
    if (rel.demilitarizedFaction === factionId && nowTick < rel.demilitarizedUntilBaseTick) return true;
  }
  return false;
}

/**
 * Befehl: `INCITE_NUMIDIANS` — Massinissas Reiter überfallen Karthagos Grenzland. Wehrt sich Karthago,
 * hat Rom seinen Kriegsgrund (ohne Volks-/Senats-Malus).
 *
 * @param {any} state
 * @param {object} params
 * @param {string} [params.faction='rome']
 * @param {number} [params.currentBaseTick]
 * @param {any} [params.eventBus=null]
 */
export function inciteNumidians(state, { faction = 'rome', currentBaseTick, eventBus = null } = {}) {
  if (faction !== 'rome') return { ok: false, reason: 'invalid_faction' };
  if (isFactionDissolved(state, 'carthage')) return { ok: false, reason: 'faction_dissolved' };
  ensureDiplomacyState(state);
  const rel = getDiplomacyRelation(state, faction, 'carthage');
  if (rel.status !== 'neutral') return { ok: false, reason: 'not_at_peace' };
  const nowTick = Number.isFinite(currentBaseTick) ? Math.floor(currentBaseTick) : getCurrentBaseTick(state);
  if (hasValidCasusBelli(state, faction, 'carthage', nowTick)) {
    return { ok: false, reason: 'already_has_casus_belli' };
  }
  if (state.map?.cities?.numidianCamp?.razed) return { ok: false, reason: 'no_numidians' };
  const politics = state.factions?.[faction]?.politics;
  const costGold = DIPLOMACY_CONFIG.INCITE_COST_GOLD;
  if (!politics || (politics.treasury || 0) < costGold) {
    return { ok: false, reason: 'insufficient_treasury', requiredGold: costGold };
  }

  politics.treasury = Math.round(politics.treasury - costGold);
  rel.hasCasusBelli = true;
  rel.fabricatingUntilBaseTick = 0;
  rel.relation = clamp(
    rel.relation + DIPLOMACY_CONFIG.INCITE_RELATION_DELTA,
    DIPLOMACY_CONFIG.RELATION_MIN,
    DIPLOMACY_CONFIG.RELATION_MAX
  );
  rel.lastChangedAtBaseTick = nowTick;
  state.diplomacy.worldTension = clamp(
    (state.diplomacy.worldTension || 0) + DIPLOMACY_CONFIG.INCITE_TENSION_DELTA,
    DIPLOMACY_CONFIG.WORLD_TENSION_MIN,
    DIPLOMACY_CONFIG.WORLD_TENSION_MAX
  );
  state.pushLog?.('political', 'Numider angestiftet', `Massinissas Reiter provozieren Karthago (−${costGold} Gold).`);
  eventBus?.emit('diplomacy:casusBelliFabricated', { factionId: faction, targetFaction: 'carthage' });
  eventBus?.emit('politics:curiaUpdated', { factionId: faction });
  return { ok: true, costGold, relation: rel };
}

/**
 * Täglicher Handelsertrag einer Fraktion aus allen bestehenden Pakten.
 * @param {any} state
 * @param {string} factionId
 * @returns {number}
 */
export function getPactTradeGold(state, factionId) {
  const rels = state?.diplomacy?.relations;
  if (!rels) return 0;
  let gold = 0;
  for (const key in rels) {
    const rel = rels[key];
    if (!rel.pact || rel.status !== 'neutral') continue;
    if (rel.factionA !== factionId && rel.factionB !== factionId) continue;
    if (isFactionDissolved(state, rel.factionA) || isFactionDissolved(state, rel.factionB)) continue;
    gold += DIPLOMACY_CONFIG.PACT_TRADE_GOLD_PER_DAY;
  }
  return gold;
}

/**
 * Aktualisiert abgelaufene Waffenstillstände und summiert tägliche Tribute für eine Fraktion (Tages-Tick).
 * @param {any} state
 * @param {number} currentBaseTick
 * @param {string} [receiverFaction='rome']
 * @returns {{ expiredTruces: number, tributeGold: number }}
 */
export function processDiplomacyDailyTick(
  state,
  currentBaseTick,
  receiverFaction = 'rome',
  eventBus = null
) {
  const rels = state?.diplomacy?.relations;
  if (!rels || typeof rels !== 'object') {
    return { expiredTruces: 0, tributeGold: 0, fabricatedCount: 0 };
  }

  let expiredTruces = 0;
  let tributeGold = 0;
  let fabricatedCount = 0;
  const keys = Object.keys(rels);

  for (let i = 0; i < keys.length; i++) {
    const rel = rels[keys[i]];
    if (!rel || isFactionDissolved(state, rel.factionA) || isFactionDissolved(state, rel.factionB)) continue;

    // Zerrüttete Beziehungen beenden den Vertrag
    if (rel.pact && rel.relation <= DIPLOMACY_CONFIG.HOSTILE_CB_RELATION_THRESHOLD) {
      rel.pact = false;
      rel.lastChangedAtBaseTick = currentBaseTick;
      state.pushLog?.('political', 'Vertrag zerbrochen', `${rel.factionA} und ${rel.factionB} beenden den Handel.`);
    }

    if (
      rel.status !== 'war' &&
      !rel.hasCasusBelli &&
      ((rel.fabricatingUntilBaseTick > 0 && currentBaseTick >= rel.fabricatingUntilBaseTick) ||
        rel.relation <= DIPLOMACY_CONFIG.HOSTILE_CB_RELATION_THRESHOLD)
    ) {
      rel.hasCasusBelli = true;
      rel.fabricatingUntilBaseTick = 0;
      rel.lastChangedAtBaseTick = currentBaseTick;
      fabricatedCount += 1;
      if (eventBus && (rel.factionA === receiverFaction || rel.factionB === receiverFaction)) {
        const targetFaction = rel.factionA === receiverFaction ? rel.factionB : rel.factionA;
        eventBus.emit('diplomacy:casusBelliFabricated', {
          factionId: receiverFaction,
          targetFaction,
          tick: currentBaseTick,
        });
      }
    }

    if (rel.tributeUntilBaseTick > 0 && currentBaseTick >= rel.tributeUntilBaseTick) {
      rel.tributeUntilBaseTick = 0;
      rel.tributePerDay = 0;
      rel.tributePayer = null;
    }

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

  return { expiredTruces, tributeGold, fabricatedCount };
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
