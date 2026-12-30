// @ts-check

import { CAMPAIGN_CONFIG } from '../gameplay/campaignModule.js';

/** Maximale Zeigerbewegung (px) für einen kurzen Rechtsklick ohne Kamera-Rotation */
export const CONQUEST_CLICK_THRESHOLD_PX = 5;

/** Klick- und Hover-Radius (in Grid-Tiles) für Städte und Lager */
export const CONQUEST_PICK_RADIUS = 1.65;

/**
 * Prüft, ob eine Zeigerbewegung als kurzer Klick (< 5 px) gilt.
 * @param {number} travelPx
 * @returns {boolean}
 */
export function isShortRightClick(travelPx) {
  return Number.isFinite(travelPx) && travelPx < CONQUEST_CLICK_THRESHOLD_PX;
}

/**
 * Prüft, ob eine Stadt oder ein Lager für Rom mindestens entdeckt (FOG_EXPLORED) ist.
 * @param {{ col: number, row: number }} city
 * @param {{ isTileExplored?: (faction: string, col: number, row: number) => boolean } | null | undefined} fogOfWar
 * @param {boolean} [devFogDisabled=false]
 * @returns {boolean}
 */
export function isCityRevealed(city, fogOfWar, devFogDisabled = false) {
  if (!city) return false;
  if (devFogDisabled || !fogOfWar || typeof fogOfWar.isTileExplored !== 'function') {
    return true;
  }
  return Boolean(fogOfWar.isTileExplored('rome', city.col, city.row));
}

/**
 * Ermittelt die nächste entdeckte, angreifbare feindliche oder neutrale Stadt bzw. ein Lager
 * rund um eine angeklickte Grid-Zelle.
 *
 * @param {number} col
 * @param {number} row
 * @param {{ getAllCities: () => any[] }} mapGrid
 * @param {{ isTileExplored?: (faction: string, col: number, row: number) => boolean } | null | undefined} fogOfWar
 * @param {boolean} [devFogDisabled=false]
 * @param {number} [radius=CONQUEST_PICK_RADIUS]
 * @returns {any | null}
 */
export function pickConquestTargetAtCell(
  col,
  row,
  mapGrid,
  fogOfWar,
  devFogDisabled = false,
  radius = CONQUEST_PICK_RADIUS
) {
  if (!mapGrid || typeof mapGrid.getAllCities !== 'function') return null;
  const cities = mapGrid.getAllCities();
  let best = null;
  let bestDist = radius;

  for (let i = 0; i < cities.length; i++) {
    const city = cities[i];
    if (!city || city.faction === 'rome' || city.razed) continue;
    if (!isCityRevealed(city, fogOfWar, devFogDisabled)) continue;

    const d = Math.hypot(city.col - col, city.row - row);
    if (d <= bestDist) {
      bestDist = d;
      best = city;
    }
  }
  return best;
}

/**
 * Ermittelt die nächste eigene oder besetzte römische Stadt rund um eine Grid-Zelle
 * (für Hover-/Klick-Info-Karte).
 *
 * @param {number} col
 * @param {number} row
 * @param {{ getAllCities: () => any[] }} mapGrid
 * @param {{ isTileExplored?: (faction: string, col: number, row: number) => boolean } | null | undefined} fogOfWar
 * @param {boolean} [devFogDisabled=false]
 * @param {number} [radius=CONQUEST_PICK_RADIUS]
 * @returns {any | null}
 */
export function pickOwnCityAtCell(
  col,
  row,
  mapGrid,
  fogOfWar,
  devFogDisabled = false,
  radius = CONQUEST_PICK_RADIUS
) {
  if (!mapGrid || typeof mapGrid.getAllCities !== 'function') return null;
  const cities = mapGrid.getAllCities();
  let best = null;
  let bestDist = radius;

  for (let i = 0; i < cities.length; i++) {
    const city = cities[i];
    if (!city || city.faction !== 'rome' || city.razed) continue;
    if (!isCityRevealed(city, fogOfWar, devFogDisabled)) continue;

    const d = Math.hypot(city.col - col, city.row - row);
    if (d <= bestDist) {
      bestDist = d;
      best = city;
    }
  }
  return best;
}

/** Findet eine aufgedeckte Stadt-Ruine (keine Lager) unter dem Zeiger. */
export function pickRuinAtCell(col, row, mapGrid, fogOfWar, devFogDisabled = false, radius = CONQUEST_PICK_RADIUS) {
  if (!mapGrid || typeof mapGrid.getAllCities !== 'function') return null;
  let best = null;
  let bestDist = radius;
  for (const city of mapGrid.getAllCities()) {
    if (!city.razed || city.type === 'camp') continue;
    if (!isCityRevealed(city, fogOfWar, devFogDisabled)) continue;
    const d = Math.hypot(city.col - col, city.row - row);
    if (d <= bestDist) {
      bestDist = d;
      best = city;
    }
  }
  return best;
}

/**
 * Filtert die ausgewählten Einheiten auf lebende eigene Landeinheiten (Legionen)
 * und baut JSON-fähige ATTACK_TARGET-Befehlsobjekte.
 *
 * @param {object} params
 * @param {number[]} params.unitIds
 * @param {{ getUnitById: (id: number) => any }} params.unitsModule
 * @param {string} params.targetId
 * @param {'raze' | 'occupy'} params.mode
 * @param {string} [params.faction='rome']
 * @returns {Array<{ type: 'ATTACK_TARGET', faction: string, unitId: number, targetId: string, mode: 'raze' | 'occupy' }>}
 */
export function buildAttackTargetCommands({
  unitIds,
  unitsModule,
  targetId,
  mode,
  faction = 'rome',
}) {
  /** @type {Array<{ type: 'ATTACK_TARGET', faction: string, unitId: number, targetId: string, mode: 'raze' | 'occupy' }>} */
  const commands = [];
  if (!Array.isArray(unitIds) || !unitsModule || !targetId) return commands;
  if (mode !== 'raze' && mode !== 'occupy') return commands;

  for (let i = 0; i < unitIds.length; i++) {
    const unit = unitsModule.getUnitById(unitIds[i]);
    if (!unit || !unit.alive || unit.faction !== faction || unit.domain !== 'land') continue;
    commands.push({
      type: 'ATTACK_TARGET',
      faction,
      unitId: unit.id,
      targetId,
      mode,
    });
  }
  return commands;
}

/**
 * Bestimmt den visuellen Pfeilstil für eine Einheit anhand ihres aktuellen Befehls.
 * - `'raze'`: Rot-Gold (Zerstören & plündern)
 * - `'occupy'`: Gold-Grün (Einnehmen & verschonen)
 * - `'intercept'`: Abfangkurs auf Einheit
 * - `'default'`: regulärer Marsch/Segelkurs
 *
 * @param {{ targetId?: string | null, conquestMode?: string | null, state?: string } | null | undefined} unit
 * @returns {'raze' | 'occupy' | 'intercept' | 'default'}
 */
export function getConquestArrowStyle(unit) {
  if (!unit) return 'default';
  if (unit.targetId && unit.conquestMode === 'raze') return 'raze';
  if (unit.targetId && unit.conquestMode === 'occupy') return 'occupy';
  if (unit.state === 'intercepting') return 'intercept';
  return 'default';
}

/**
 * Berechnet die Daten für die kompakte Stadt-Info-Karte (Steuern, Pflichten, Loyalität,
 * Trend-Pfeil und Warnhinweise) rein aus dem 2D-Zustand.
 *
 * @param {object} params
 * @param {any} params.city
 * @param {{ grain?: number } | null | undefined} params.romeFaction
 * @param {any[]} params.units
 * @returns {{
 *   cityId: string,
 *   name: string,
 *   type: string,
 *   occupied: boolean,
 *   italianCore: boolean,
 *   colonia: boolean,
 *   canTakeHostages: boolean,
 *   taxIncomePerDay: number,
 *   upkeepGrainPerDay: number,
 *   upkeepGoldPerDay: number,
 *   loyalty: number,
 *   loyaltyDeltaPerDay: number,
 *   loyaltyTrend: 'up' | 'down' | 'flat',
 *   trendSymbol: '▲' | '▼' | '▬',
 *   garrisonHp: number,
 *   maxGarrisonHp: number,
 *   hasGrain: boolean,
 *   hasGarrison: boolean,
 *   hasHostileNearby: boolean,
 *   warnings: string[],
 * } | null}
 */
export function computeCityInfoCardData({ city, romeFaction, units }) {
  if (!city) return null;

  const orderRadiusSq = CAMPAIGN_CONFIG.OCCUPY_ORDER_RADIUS_SQ;
  let hasGarrison = false;
  let hasHostileNearby = false;

  if (Array.isArray(units)) {
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u || !u.alive || u.domain !== 'land') continue;
      const dx = (u.currPos?.x ?? u.currentTile?.col ?? 0) - city.col;
      const dy = (u.currPos?.y ?? u.currentTile?.row ?? 0) - city.row;
      const distSq = dx * dx + dy * dy;
      if (distSq > orderRadiusSq) continue;
      if (u.faction === 'rome') {
        hasGarrison = true;
      } else {
        hasHostileNearby = true;
      }
    }
  }

  const grain = romeFaction?.grain ?? 0;
  const hasGrain = grain > 0;
  const occupied = Boolean(city.occupied);
  const loyalty = Math.max(0, Math.min(100, Math.round(city.loyalty ?? 100)));
  const taxIncomePerDay = Number(city.taxIncomePerDay ?? 0);
  const upkeepGrainPerDay = Number(city.upkeepGrainPerDay ?? 0);
  const upkeepGoldPerDay = Number(city.upkeepGoldPerDay ?? 0);

  // Trend-Berechnung entspricht exakt campaignModule._processOccupiedCitiesDayTick
  let loyaltyDeltaPerDay = 0;
  if (occupied) {
    if (!hasGrain) {
      loyaltyDeltaPerDay = -CAMPAIGN_CONFIG.OCCUPY_LOYALTY_LOSS_STARVATION;
    } else if (hasHostileNearby) {
      loyaltyDeltaPerDay = -CAMPAIGN_CONFIG.OCCUPY_LOYALTY_LOSS_THREATENED;
    } else if (hasGarrison) {
      loyaltyDeltaPerDay = CAMPAIGN_CONFIG.OCCUPY_LOYALTY_GAIN_GUARDED;
    } else if (loyalty >= 65) {
      loyaltyDeltaPerDay = CAMPAIGN_CONFIG.OCCUPY_LOYALTY_GAIN_PACIFIED;
    } else {
      loyaltyDeltaPerDay = -CAMPAIGN_CONFIG.OCCUPY_LOYALTY_LOSS_UNGUARDED;
    }
  } else {
    // Kernstädte (Rom, Syrakus): stabil, außer bei Getreidemangel oder akuter Bedrohung
    if (!hasGrain) {
      loyaltyDeltaPerDay = -2;
    } else if (hasHostileNearby) {
      loyaltyDeltaPerDay = -3;
    }
  }

  if (city.invader && hasGrain && !hasHostileNearby) {
    if (hasGarrison) loyaltyDeltaPerDay = CAMPAIGN_CONFIG.OCCUPY_LOYALTY_GAIN_GUARDED;
    else if (city.hostages) loyaltyDeltaPerDay = occupied ? CAMPAIGN_CONFIG.OCCUPY_LOYALTY_GAIN_PACIFIED : 0;
    else loyaltyDeltaPerDay = -CAMPAIGN_CONFIG.INVASION_LOYALTY_LOSS;
  }

  /** @type {'up' | 'down' | 'flat'} */
  const loyaltyTrend =
    loyaltyDeltaPerDay > 0 ? 'up' : loyaltyDeltaPerDay < 0 ? 'down' : 'flat';
  /** @type {'▲' | '▼' | '▬'} */
  const trendSymbol = loyaltyTrend === 'up' ? '▲' : loyaltyTrend === 'down' ? '▼' : '▬';

  /** @type {string[]} */
  const warnings = [];
  if (!hasGrain && (occupied || upkeepGrainPerDay > 0)) {
    warnings.push('Getreidemangel! Versorgung & Loyalität gefährdet.');
  }
  if (!hasGarrison && occupied) {
    warnings.push('Ungeschützt: keine Legion/Garnison in der Nähe.');
  }
  if (city.invader) {
    warnings.push(
      city.hostages
        ? `Geiseln halten die Stadt treu (−${CAMPAIGN_CONFIG.HOSTAGE_UPKEEP_GOLD} Gold/Tag).`
        : 'Feindliches Heer in Italien: Bundesgenossen wanken.'
    );
  }
  if (hasHostileNearby) {
    warnings.push('Feindliche Truppen in Stadtnähe!');
  }
  if (occupied && loyalty < CAMPAIGN_CONFIG.OCCUPY_REVOLT_THRESHOLD) {
    warnings.push('Aufstandsgefahr (Loyalität unter 20 %)!') ;
  }

  return {
    cityId: city.id,
    name: city.name,
    type: city.type,
    occupied,
    italianCore: Boolean(city.italianCore),
    colonia: Boolean(city.colonia),
    canTakeHostages: Boolean(city.invader) && !city.hostages,
    taxIncomePerDay: taxIncomePerDay * (city.colonia ? CAMPAIGN_CONFIG.COLONIA_TAX_MULT : 1),
    upkeepGrainPerDay,
    upkeepGoldPerDay,
    loyalty,
    loyaltyDeltaPerDay,
    loyaltyTrend,
    trendSymbol,
    garrisonHp: Math.max(0, Math.round(city.garrisonHp ?? 0)),
    maxGarrisonHp: Math.max(1, Math.round(city.maxGarrisonHp ?? 100)),
    hasGrain,
    hasGarrison,
    hasHostileNearby,
    warnings,
  };
}
