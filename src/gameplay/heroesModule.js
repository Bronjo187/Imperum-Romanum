// @ts-check

/**
 * Phase 3C – Kriegshelden-Kommando-Layer (HOI4-Stil, reine 2D-Logik, Zero-Build).
 *
 * Kriegshelden sind keine eigenen Einheiten auf der Karte und übernehmen keine
 * automatisierte Frontführung/KI. Sie verleihen zugewiesenen Einheiten bis zum
 * Kommando-Limit ausschließlich passive Boni (Angriff, Schadenserhalt, Marschtempo).
 */

/**
 * Datengetriebener Katalog seltener Großfeldherren (später leicht erweiterbar).
 */
export const HERO_CATALOG = Object.freeze({
  scipio_africanus: Object.freeze({
    id: 'scipio_africanus',
    name: 'Scipio Africanus',
    fullName: 'Publius Cornelius Scipio Africanus',
    title: 'Bezwinger Karthagos',
    specialty: 'land_tactician',
    domain: 'land',
    maxCommandWeight: 16,
    bonuses: Object.freeze({
      attackMult: 1.2,
      damageTakenMult: 0.85,
      speedMult: 1.1,
    }),
    unlockTrigger: Object.freeze({
      type: 'DEFEAT_CITY',
      cityId: 'carthage',
    }),
  }),
});

/** Vorallokierte Katalog-Liste für Zero-GC-Iteration in Ticks */
const HERO_CATALOG_LIST = Object.freeze(Object.values(HERO_CATALOG));

/** Standard-Multiplikatoren für Einheiten ohne gültigen Kriegshelden (Zero-GC) */
export const DEFAULT_HERO_BONUSES = Object.freeze({
  attackMult: 1.0,
  damageTakenMult: 1.0,
  speedMult: 1.0,
});

/**
 * Liefert die Einheiten-Liste aus GameState oder einem minimalen Test-State.
 * @param {any} state
 * @returns {any[]}
 */
function getStateUnits(state) {
  if (Array.isArray(state?.units?.entities)) return state.units.entities;
  if (Array.isArray(state?.units)) return state.units;
  return [];
}

/**
 * Sucht eine Einheit per ID ohne unnötige Objekt-Allokation.
 * @param {any} state
 * @param {number} unitId
 * @returns {any | null}
 */
function findUnitById(state, unitId) {
  const units = getStateUnits(state);
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (u && u.id === unitId) return u;
  }
  return null;
}

/**
 * Stellt sicher, dass `state.factions[factionId].heroes` als Objekt existiert.
 * @param {any} state
 * @param {string} [factionId='rome']
 * @returns {Record<string, { id: string, unlockedAtBaseTick: number, cardAcknowledged: boolean, assignedUnitIds: number[] }> | null}
 */
export function ensureFactionHeroes(state, factionId = 'rome') {
  const faction = state?.factions?.[factionId];
  if (!faction) return null;
  if (!faction.heroes || typeof faction.heroes !== 'object') {
    faction.heroes = {};
  }
  return faction.heroes;
}

/**
 * Liefert den politischen Ruhm-/Einflusswert (0..100) eines freigeschalteten Helden
 * (Alt-State-sicher: fehlender Wert = 0, unbekannter Held = 0).
 * @param {any} state
 * @param {string} heroId
 * @param {string} [factionId='rome']
 * @returns {number}
 */
export function getHeroPoliticalInfluence(state, heroId, factionId = 'rome') {
  const rec = state?.factions?.[factionId]?.heroes?.[heroId];
  if (!rec) return 0;
  const v = Number(rec.politicalInfluence);
  return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0;
}

/**
 * Erhöht (oder senkt) den politischen Einfluss eines freigeschalteten Helden (geklemmt auf 0..100).
 * @param {any} state
 * @param {string} heroId
 * @param {number} amount
 * @param {string} [factionId='rome']
 * @returns {number} neuer Wert (0, falls Held nicht freigeschaltet)
 */
export function addHeroPoliticalInfluence(state, heroId, amount, factionId = 'rome') {
  const rec = state?.factions?.[factionId]?.heroes?.[heroId];
  if (!rec || !Number.isFinite(amount)) return 0;
  const next = Math.min(100, Math.max(0, Math.round((getHeroPoliticalInfluence(state, heroId, factionId) + amount) * 100) / 100));
  rec.politicalInfluence = next;
  return next;
}

/**
 * Höchster politischer Einfluss aller freigeschalteten Helden einer Fraktion (0, falls keine).
 * @param {any} state
 * @param {string} [factionId='rome']
 * @returns {number}
 */
export function getMaxHeroPoliticalInfluence(state, factionId = 'rome') {
  const heroes = state?.factions?.[factionId]?.heroes;
  if (!heroes || typeof heroes !== 'object') return 0;
  let max = 0;
  for (const id in heroes) {
    const v = getHeroPoliticalInfluence(state, id, factionId);
    if (v > max) max = v;
  }
  return max;
}

/**
 * Summiert das Kommando-Gewicht (`unit.cohortWeight || 1`) aller lebenden Einheiten,
 * die aktuell dem angegebenen Kriegshelden zugewiesen sind.
 *
 * @param {any} state
 * @param {string} heroId
 * @param {string} [factionId='rome']
 * @returns {number}
 */
export function getHeroUsedCommandWeight(state, heroId, factionId = 'rome') {
  if (!state || typeof heroId !== 'string' || !heroId) return 0;
  const hero = state?.factions?.[factionId]?.heroes?.[heroId];
  if (!hero || !Array.isArray(hero.assignedUnitIds) || hero.assignedUnitIds.length === 0) {
    return 0;
  }

  const units = getStateUnits(state);
  const assignedIds = hero.assignedUnitIds;
  let total = 0;

  for (let i = 0; i < assignedIds.length; i++) {
    const uid = assignedIds[i];
    for (let j = 0; j < units.length; j++) {
      const u = units[j];
      if (u && u.id === uid) {
        if (u.alive) {
          const weight = typeof u.cohortWeight === 'number' && u.cohortWeight > 0 ? u.cohortWeight : 1;
          total += weight;
        }
        break;
      }
    }
  }

  return total;
}

/**
 * Liefert die passiven Kampf- und Marsch-Multiplikatoren einer Einheit.
 * Bei fehlender/ungültiger `unit.heroId` oder nicht freigeschaltetem Helden wird
 * ein eingefrorenes Standardobjekt `{ attackMult: 1.0, damageTakenMult: 1.0, speedMult: 1.0 }`
 * zurückgegeben (Zero-GC).
 *
 * @param {any} state
 * @param {any} unit
 * @returns {{ readonly attackMult: number, readonly damageTakenMult: number, readonly speedMult: number }}
 */
export function getUnitHeroBonuses(state, unit) {
  if (!unit || typeof unit.heroId !== 'string' || !unit.heroId) {
    return DEFAULT_HERO_BONUSES;
  }

  const heroDef = HERO_CATALOG[unit.heroId];
  if (!heroDef) {
    return DEFAULT_HERO_BONUSES;
  }

  const factionId = typeof unit.faction === 'string' && unit.faction ? unit.faction : 'rome';
  const factionHeroes = state?.factions?.[factionId]?.heroes;
  if (!factionHeroes || !factionHeroes[unit.heroId]) {
    return DEFAULT_HERO_BONUSES;
  }

  return heroDef.bonuses;
}

/**
 * Schaltet einen Kriegshelden aus `HERO_CATALOG` deterministisch genau einmal frei.
 *
 * @param {any} state
 * @param {string} heroId
 * @param {number} [currentBaseTick=0]
 * @param {string} [factionId='rome']
 * @param {any} [eventBus=null]
 */
export function unlockHero(state, heroId, currentBaseTick = 0, factionId = 'rome', eventBus = null) {
  const heroDef = typeof heroId === 'string' ? HERO_CATALOG[heroId] : null;
  if (!heroDef) {
    return { ok: false, reason: 'Unbekannter Kriegsheld' };
  }

  const heroes = ensureFactionHeroes(state, factionId);
  if (!heroes) {
    return { ok: false, reason: 'Ungültige Fraktion' };
  }

  if (heroes[heroId]) {
    return { ok: true, newlyUnlocked: false, hero: heroes[heroId] };
  }

  const tick = Number.isFinite(currentBaseTick) ? Math.max(0, Math.floor(currentBaseTick)) : 0;
  const record = {
    id: heroDef.id,
    unlockedAtBaseTick: tick,
    cardAcknowledged: false,
    assignedUnitIds: [],
    politicalInfluence: 0,
  };
  heroes[heroId] = record;
  state.pendingHeroUnlockId = heroDef.id;

  if (typeof state.pushLog === 'function') {
    state.pushLog('system', `Kriegsheld freigeschaltet: ${heroDef.name}`, heroDef.title);
  }
  if (eventBus && typeof eventBus.emit === 'function') {
    eventBus.emit('heroes:unlocked', {
      faction: factionId,
      heroId: heroDef.id,
      name: heroDef.name,
      title: heroDef.title,
      unlockedAtBaseTick: tick,
    });
  }

  return { ok: true, newlyUnlocked: true, hero: record };
}

/**
 * Prüft deterministisch alle Meilenstein-Freischaltungen im `HERO_CATALOG`
 * (z. B. Sieg über Karthago -> `scipio_africanus`). Zero-GC nach Freischaltung.
 *
 * @param {any} state
 * @param {any} [mapGrid=null]
 * @param {number} [currentBaseTick=0]
 * @param {any} [eventBus=null]
 * @returns {boolean} true, falls mindestens ein Held neu freigeschaltet wurde
 */
export function checkHeroUnlockMilestones(state, mapGrid = null, currentBaseTick = 0, eventBus = null) {
  const rome = state?.factions?.rome;
  if (!rome) return false;
  const heroes = ensureFactionHeroes(state, 'rome');
  if (!heroes) return false;

  let unlockedAny = false;
  for (let i = 0; i < HERO_CATALOG_LIST.length; i++) {
    const heroDef = HERO_CATALOG_LIST[i];
    if (heroes[heroDef.id]) continue;

    const trigger = heroDef.unlockTrigger;
    if (trigger && trigger.type === 'DEFEAT_CITY') {
      const city =
        (mapGrid && typeof mapGrid.getCity === 'function' ? mapGrid.getCity(trigger.cityId) : null) ||
        state?.map?.cities?.[trigger.cityId] ||
        null;

      if (city && (city.faction === 'rome' || city.razed === true)) {
        const res = unlockHero(state, heroDef.id, currentBaseTick, 'rome', eventBus);
        if (res.ok && res.newlyUnlocked) {
          unlockedAny = true;
        }
      }
    }
  }

  return unlockedAny;
}

/**
 * Weist einen freigeschalteten Kriegshelden einer römischen Einheit zu (`ASSIGN_HERO`).
 *
 * @param {any} state
 * @param {string} heroId
 * @param {number} unitId
 * @param {string} [factionId='rome']
 * @param {any} [eventBus=null]
 */
export function assignHeroToUnit(state, heroId, unitId, factionId = 'rome', eventBus = null) {
  if (factionId !== 'rome') {
    return { ok: false, reason: 'Ungültige Fraktion' };
  }

  const heroDef = typeof heroId === 'string' ? HERO_CATALOG[heroId] : null;
  if (!heroDef) {
    return { ok: false, reason: 'Unbekannter Kriegsheld' };
  }

  const heroes = ensureFactionHeroes(state, factionId);
  const hero = heroes ? heroes[heroId] : null;
  if (!hero) {
    return { ok: false, reason: 'Kriegsheld nicht freigeschaltet' };
  }

  const unit = findUnitById(state, unitId);
  if (!unit || !unit.alive || unit.faction !== factionId) {
    return { ok: false, reason: 'Ungültige Einheit' };
  }

  if (unit.domain !== heroDef.domain) {
    return { ok: false, reason: 'Ungültige Einheiten-Domain für diesen Kriegshelden' };
  }

  if (unit.heroId !== null && unit.heroId !== undefined && unit.heroId !== '') {
    return { ok: false, reason: 'Einheit trägt bereits einen Kriegshelden' };
  }

  const unitWeight = typeof unit.cohortWeight === 'number' && unit.cohortWeight > 0 ? unit.cohortWeight : 1;
  const usedWeight = getHeroUsedCommandWeight(state, heroId, factionId);
  if (usedWeight + unitWeight > heroDef.maxCommandWeight) {
    return {
      ok: false,
      reason: `Kommando-Limit (${heroDef.maxCommandWeight}) überschritten`,
      usedCommandWeight: usedWeight,
      maxCommandWeight: heroDef.maxCommandWeight,
    };
  }

  unit.heroId = heroId;
  if (!hero.assignedUnitIds.includes(unitId)) {
    hero.assignedUnitIds.push(unitId);
  }

  const nextUsedWeight = usedWeight + unitWeight;
  if (eventBus && typeof eventBus.emit === 'function') {
    eventBus.emit('heroes:assigned', {
      faction: factionId,
      heroId,
      unitId,
      usedCommandWeight: nextUsedWeight,
      maxCommandWeight: heroDef.maxCommandWeight,
    });
  }

  return {
    ok: true,
    heroId,
    unitId,
    usedCommandWeight: nextUsedWeight,
    maxCommandWeight: heroDef.maxCommandWeight,
  };
}

/**
 * Entfernt die Zuweisung eines Kriegshelden von einer Einheit (`UNASSIGN_HERO`).
 *
 * @param {any} state
 * @param {string} heroId
 * @param {number} unitId
 * @param {string} [factionId='rome']
 * @param {any} [eventBus=null]
 */
export function unassignHeroFromUnit(state, heroId, unitId, factionId = 'rome', eventBus = null) {
  if (factionId !== 'rome') {
    return { ok: false, reason: 'Ungültige Fraktion' };
  }

  const heroes = ensureFactionHeroes(state, factionId);
  const hero = heroes && typeof heroId === 'string' ? heroes[heroId] : null;
  if (!hero) {
    return { ok: false, reason: 'Kriegsheld nicht freigeschaltet' };
  }

  const unit = findUnitById(state, unitId);
  const idx = hero.assignedUnitIds.indexOf(unitId);
  const hasOnUnit = Boolean(unit && unit.heroId === heroId);

  if (idx === -1 && !hasOnUnit) {
    return { ok: false, reason: 'Einheit ist diesem Kriegshelden nicht zugewiesen' };
  }

  if (idx !== -1) {
    hero.assignedUnitIds.splice(idx, 1);
  }
  if (unit && unit.heroId === heroId) {
    unit.heroId = null;
  }

  const usedWeight = getHeroUsedCommandWeight(state, heroId, factionId);
  const maxCommandWeight = HERO_CATALOG[heroId]?.maxCommandWeight || 16;

  if (eventBus && typeof eventBus.emit === 'function') {
    eventBus.emit('heroes:unassigned', {
      faction: factionId,
      heroId,
      unitId,
      usedCommandWeight: usedWeight,
      maxCommandWeight,
    });
  }

  return {
    ok: true,
    heroId,
    unitId,
    usedCommandWeight: usedWeight,
    maxCommandWeight,
  };
}

/**
 * Quittiert das einmalige Sammelkarten-Pop-up eines freigeschalteten Kriegshelden (`ACK_HERO_CARD`).
 *
 * @param {any} state
 * @param {string} heroId
 * @param {string} [factionId='rome']
 * @param {any} [eventBus=null]
 */
export function acknowledgeHeroCard(state, heroId, factionId = 'rome', eventBus = null) {
  if (factionId !== 'rome') {
    return { ok: false, reason: 'Ungültige Fraktion' };
  }

  const heroes = ensureFactionHeroes(state, factionId);
  const hero = heroes && typeof heroId === 'string' ? heroes[heroId] : null;
  if (!hero) {
    return { ok: false, reason: 'Kriegsheld nicht freigeschaltet' };
  }

  hero.cardAcknowledged = true;
  if (state.pendingHeroUnlockId === heroId) {
    state.pendingHeroUnlockId = null;
  }

  if (eventBus && typeof eventBus.emit === 'function') {
    eventBus.emit('heroes:cardAcknowledged', {
      faction: factionId,
      heroId,
    });
  }

  return { ok: true, heroId, cardAcknowledged: true };
}

/**
 * Entfernt eine verstorbene/gelöschte Einheit sofort aus `hero.assignedUnitIds`.
 * Der Kriegsheld selbst bleibt dauerhaft erhalten.
 *
 * @param {any} state
 * @param {any} unit
 * @returns {boolean}
 */
export function detachUnitFromHero(state, unit) {
  if (!state || !unit || typeof unit.heroId !== 'string' || !unit.heroId) {
    return false;
  }

  const factionId = typeof unit.faction === 'string' && unit.faction ? unit.faction : 'rome';
  const hero = state?.factions?.[factionId]?.heroes?.[unit.heroId];
  if (hero && Array.isArray(hero.assignedUnitIds)) {
    const idx = hero.assignedUnitIds.indexOf(unit.id);
    if (idx !== -1) {
      hero.assignedUnitIds.splice(idx, 1);
    }
  }
  unit.heroId = null;
  return true;
}

/**
 * Prüft vor `MERGE_UNITS`, ob der Gewichtszuwachs durch bisher nicht zugewiesene
 * beteiligte Einheiten das `maxCommandWeight` des übernommenen Helden einhält.
 *
 * @param {any} state
 * @param {string} heroId
 * @param {any[]} participants
 * @param {string} [factionId='rome']
 */
export function canHeroAbsorbMergeWeight(state, heroId, participants, factionId = 'rome') {
  const heroDef = typeof heroId === 'string' ? HERO_CATALOG[heroId] : null;
  if (!heroDef) {
    return { ok: true, addedWeight: 0, projectedWeight: 0, maxCommandWeight: 0 };
  }

  let addedWeight = 0;
  for (let i = 0; i < participants.length; i++) {
    const u = participants[i];
    if (!u || u.heroId === heroId) continue;
    addedWeight += typeof u.cohortWeight === 'number' && u.cohortWeight > 0 ? u.cohortWeight : 1;
  }

  const usedWeight = getHeroUsedCommandWeight(state, heroId, factionId);
  const projectedWeight = usedWeight + addedWeight;
  if (projectedWeight > heroDef.maxCommandWeight) {
    return {
      ok: false,
      reason: `Kommando-Limit (${heroDef.maxCommandWeight}) überschritten`,
      addedWeight,
      projectedWeight,
      maxCommandWeight: heroDef.maxCommandWeight,
    };
  }

  return {
    ok: true,
    addedWeight,
    projectedWeight,
    maxCommandWeight: heroDef.maxCommandWeight,
  };
}

/**
 * Synchronisiert `hero.assignedUnitIds` nach einem erfolgreichen `MERGE_UNITS`:
 * entfernt alle verschmolzenen `sourceUnitIds` und stellt sicher, dass `targetUnitId`
 * genau einmal enthalten ist.
 *
 * @param {any} state
 * @param {string} heroId
 * @param {number} targetUnitId
 * @param {number[]} sourceUnitIds
 * @param {string} [factionId='rome']
 */
export function syncHeroAfterMerge(state, heroId, targetUnitId, sourceUnitIds, factionId = 'rome') {
  if (!state || typeof heroId !== 'string' || !heroId) return;
  const hero = state?.factions?.[factionId]?.heroes?.[heroId];
  if (!hero || !Array.isArray(hero.assignedUnitIds)) return;

  const removed = new Set(sourceUnitIds);
  for (let i = hero.assignedUnitIds.length - 1; i >= 0; i--) {
    const id = hero.assignedUnitIds[i];
    if (removed.has(id)) {
      hero.assignedUnitIds.splice(i, 1);
    }
  }

  // Sicherstellen, dass targetUnitId genau einmal eingetragen ist
  let foundTarget = false;
  for (let i = hero.assignedUnitIds.length - 1; i >= 0; i--) {
    if (hero.assignedUnitIds[i] === targetUnitId) {
      if (foundTarget) {
        hero.assignedUnitIds.splice(i, 1);
      } else {
        foundTarget = true;
      }
    }
  }
  if (!foundTarget) {
    hero.assignedUnitIds.push(targetUnitId);
  }
}
