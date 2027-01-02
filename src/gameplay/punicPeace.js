// @ts-check

/**
 * Etappen-Frieden mit Karthago: begrenzter Erster Krieg (Afrika-Feldzug nur mit Nachschub oder
 * Senatsbeschluss), langer Zwangswaffenstillstand mit Zwischenkriegen, Karthagos Wiederaufrüstung
 * und Kriegsmüdigkeit. Reine 2D-Logik; der Zustand liegt im Beziehungs-Eintrag Rom–Karthago.
 */

import { geoToWorld } from '../map/italyGeography.js';
import { declareWar, DIPLOMACY_CONFIG, getDiplomacyRelation } from './diplomacyModule.js';
import { syncSenateFromCuria } from './politicsModule.js';
import { getResearchLevel, isResearchSpecialUnlocked } from './researchModule.js';

const YEAR = DIPLOMACY_CONFIG.TICKS_PER_YEAR;

export const PUNIC_CONFIG = Object.freeze({
  AFRICA_DECREE_COST_GOLD: 150,
  AFRICA_DECREE_SENATE_PERCENT: 60,
  AFRICA_ATTRITION_RATIO: 0.05, // je Tag, Anteil der vollen Stärke
  AFRICA_MIN_HP_RATIO: 0.2,
  REARM_GOLD_PER_YEAR: 120,
  BARCID_INCOME: 8,
  PIRACY_GOLD_PER_DAY: 3,
  REVENGE_RELATION: -80,
  /** Ereignisse im Waffenstillstand: Abstand zum Friedensschluss in Ticks */
  INTERLUDE: Object.freeze([
    Object.freeze({ id: 'illyria', after: YEAR }),
    Object.freeze({ id: 'po', after: 3 * YEAR }),
    Object.freeze({ id: 'barcids', after: 4 * YEAR }),
    Object.freeze({ id: 'macedon', after: 6 * YEAR }),
  ]),
});

const box = (lonA, latA, lonB, latB) => {
  const [x0, z0] = geoToWorld(lonA, latB);
  const [x1, z1] = geoToWorld(lonB, latA);
  return (x, z) => x >= x0 && x <= x1 && z >= z0 && z <= z1;
};
/** Punisches Kernland in Nordafrika. */
const inAfrica = box(7, 33, 12.5, 37.6);
/** Sizilien, Sardinien und Korsika. */
const onIslands = [box(12.2, 36.5, 15.7, 38.25), box(8, 38.8, 9.9, 43.1)];

/** Reicht der Nachschub für einen Feldzug in Afrika? */
export function hasAfricaSupply(state) {
  const rel = getDiplomacyRelation(state, 'rome', 'carthage');
  return (
    rel?.africaDecree === true ||
    (isResearchSpecialUnlocked(state, 'army_supply') && getResearchLevel(state, 'navy') >= 3)
  );
}

/** Läuft der Erste Punische Krieg ohne gesicherten Nachschub? */
export function isAfricaUnsupplied(state) {
  const rel = getDiplomacyRelation(state, 'rome', 'carthage');
  return rel?.status === 'war' && rel.warCount === 1 && !hasAfricaSupply(state);
}

/** Befehl `AFRICA_DECREE`: Der Senat beschließt den Feldzug gegen die Stadt Karthago. */
export function decreeAfricaCampaign(state, { eventBus = null } = {}) {
  const rel = getDiplomacyRelation(state, 'rome', 'carthage');
  if (rel?.status !== 'war') return { ok: false, reason: 'not_at_war' };
  if (rel.africaDecree) return { ok: false, reason: 'already_decreed' };
  const politics = state.factions.rome.politics;
  const percent = syncSenateFromCuria(state.factions.rome).syncedSenatePercent;
  if (politics.senateMode !== 'autocracy' && percent < PUNIC_CONFIG.AFRICA_DECREE_SENATE_PERCENT) {
    return { ok: false, reason: 'insufficient_senate', requiredPercent: PUNIC_CONFIG.AFRICA_DECREE_SENATE_PERCENT };
  }
  if ((politics.treasury || 0) < PUNIC_CONFIG.AFRICA_DECREE_COST_GOLD) {
    return { ok: false, reason: 'insufficient_treasury', requiredGold: PUNIC_CONFIG.AFRICA_DECREE_COST_GOLD };
  }
  politics.treasury = Math.round(politics.treasury - PUNIC_CONFIG.AFRICA_DECREE_COST_GOLD);
  rel.africaDecree = true;
  state.pushLog?.('political', 'Senatsbeschluss', 'Der Senat rüstet den Feldzug nach Afrika aus.');
  eventBus?.emit('politics:curiaUpdated', { factionId: 'rome' });
  return { ok: true, costGold: PUNIC_CONFIG.AFRICA_DECREE_COST_GOLD };
}

function announce(state, eventBus, title, text) {
  state.pushLog?.('political', title, text);
  eventBus?.emit('ui:feedback', { tone: 'info', message: `${title}: ${text}` });
}

function spawnAt(unitsModule, mapGrid, lon, lat, spec) {
  const [x, z] = geoToWorld(lon, lat);
  const { col, row } = mapGrid.worldToGrid(x, z);
  return unitsModule.spawnUnit({ ...spec, col, row });
}

const INTERLUDE_EVENTS = {
  illyria({ state, mapGrid, unitsModule, eventBus, rel }) {
    rel.piracyUnitIds = [
      spawnAt(unitsModule, mapGrid, 17.8, 42.3, { name: 'Illyrische Lembos', faction: 'pirates', type: 'pirate' }).id,
      spawnAt(unitsModule, mapGrid, 18.6, 41.2, { name: 'Illyrische Lembos', faction: 'pirates', type: 'pirate' }).id,
    ];
    announce(state, eventBus, 'Illyrer in der Adria',
      `Königin Teutas Schiffe plündern Händler (−${PUNIC_CONFIG.PIRACY_GOLD_PER_DAY} Gold/Tag, bis sie versenkt sind).`);
  },
  po({ state, mapGrid, unitsModule, eventBus }) {
    for (const lon of [9.8, 11]) {
      const unit = spawnAt(unitsModule, mapGrid, lon, 45.3, { name: 'Boier-Aufgebot', faction: 'barbarians', type: 'barbarian' });
      unit.poInvader = true;
    }
    const boii = getDiplomacyRelation(state, 'rome', 'boii');
    if (boii && boii.status === 'neutral') boii.hasCasusBelli = true;
    announce(state, eventBus, 'Aufstand in der Po-Ebene', 'Die Boier fallen ein. Rom hat einen Kriegsgrund.');
  },
  barcids({ state, mapGrid, eventBus, campaign }) {
    for (const id of ['mastia', 'gades']) {
      const city = mapGrid.getCity(id);
      if (city && city.faction === 'neutral') campaign._setCityOwnership(city, 'carthage');
    }
    const carthage = state.factions.carthage;
    carthage.baseGoldPerDay = (carthage.baseGoldPerDay || 0) + PUNIC_CONFIG.BARCID_INCOME;
    announce(state, eventBus, 'Barkiden in Hispanien', 'Karthago erschließt Silberminen und rüstet zur Revanche.');
  },
  macedon({ state, eventBus, tick }) {
    const war = declareWar(state, { faction: 'macedon', targetFaction: 'rome', casusBelli: 'Bündnis mit Karthago', currentBaseTick: tick, eventBus });
    if (war.ok) announce(state, eventBus, 'Makedonien greift ein', 'König Philipp erklärt Rom den Krieg.');
  },
};

/** Boier marschieren auf die nächste römische Stadt. */
function marchPoInvaders(mapGrid, unitsModule) {
  for (const unit of unitsModule.getAllUnits()) {
    if (!unit.poInvader || !unit.alive || unit.state !== 'idle' || unit.combatState === 'fighting') continue;
    let best = null;
    let bestSq = Infinity;
    for (const city of mapGrid.getAllCities()) {
      if (city.faction !== 'rome' || city.razed) continue;
      const sq = (city.col - unit.currPos.x) ** 2 + (city.row - unit.currPos.y) ** 2;
      if (sq < bestSq) [best, bestSq] = [city, sq];
    }
    if (best && bestSq > 1) unitsModule.issueMoveOrder(unit.id, best.col, best.row);
  }
}

/** Je Tag: Nachschubverluste, Inselabtretung, Zwischenkriege, Aufrüstung und Revanche. */
export function updatePunicPeace({ state, mapGrid, unitsModule, eventBus, campaign, tick }) {
  const rel = getDiplomacyRelation(state, 'rome', 'carthage');
  if (!rel) return;

  const unsupplied = isAfricaUnsupplied(state);
  let losses = false;
  for (const unit of unitsModule.getAllUnits()) {
    if (unit.faction !== 'rome' || !unit.alive || unit.domain !== 'land') continue;
    const { wx, wz } = mapGrid.gridToWorld(unit.currentTile.col, unit.currentTile.row);
    unit.unsupplied = unsupplied && inAfrica(wx, wz);
    if (!unit.unsupplied) continue;
    losses = true;
    const floor = Math.ceil(unit.maxHp * PUNIC_CONFIG.AFRICA_MIN_HP_RATIO);
    unit.hp = Math.max(Math.min(unit.hp, floor), unit.hp - Math.ceil(unit.maxHp * PUNIC_CONFIG.AFRICA_ATTRITION_RATIO));
  }
  if (losses && !rel.attritionWarned) {
    rel.attritionWarned = true;
    announce(state, eventBus, 'Nachschub reißt ab', 'In Afrika verhungert das Heer ohne Flotte, Tross oder Senatsbeschluss.');
  }

  if (rel.cedeIslands) {
    rel.cedeIslands = false;
    for (const city of mapGrid.getAllCities()) {
      if (city.faction !== 'carthage' || !onIslands.some((inside) => inside(city.x, city.z))) continue;
      city.occupied = true;
      city.loyalty = 60;
      campaign._setCityOwnership(city, 'rome');
    }
  }

  marchPoInvaders(mapGrid, unitsModule);

  if (rel.piracyUnitIds?.some((id) => unitsModule.getUnitById(id)?.alive)) {
    const politics = state.factions.rome.politics;
    politics.treasury = Math.max(0, politics.treasury - PUNIC_CONFIG.PIRACY_GOLD_PER_DAY);
  }

  const since = rel.punicPeaceAtBaseTick;
  if (!(since >= 0)) return;
  if (rel.status === 'truce') {
    const step = PUNIC_CONFIG.INTERLUDE[rel.interludeStep || 0];
    if (step && tick >= since + step.after) {
      rel.interludeStep = (rel.interludeStep || 0) + 1;
      INTERLUDE_EVENTS[step.id]({ state, mapGrid, unitsModule, eventBus, campaign, rel, tick });
    }
    if (tick >= (rel.nextRearmAtBaseTick || 0)) {
      rel.nextRearmAtBaseTick = tick + YEAR;
      const politics = state.factions.carthage.politics;
      if (politics) politics.treasury = (politics.treasury || 0) + PUNIC_CONFIG.REARM_GOLD_PER_YEAR;
    }
    return;
  }
  // Die Waffenruhe ist abgelaufen: Karthago will Revanche (die KI erklärt dann selbst den Krieg)
  rel.punicPeaceAtBaseTick = -1;
  if (rel.status === 'neutral') {
    rel.relation = Math.min(rel.relation, PUNIC_CONFIG.REVENGE_RELATION);
    announce(state, eventBus, 'Die Waffenruhe ist vorbei', 'Karthago sinnt auf Revanche.');
  }
}
