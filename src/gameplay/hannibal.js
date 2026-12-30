// @ts-check

import { PASS_ROADS } from '../map/passRoutes.js';
import { TERRAIN_ID } from '../map/terrainTypes.js';
import { getDiplomacyRelation } from './diplomacyModule.js';

/** Hannibals Alpenzug (Akt II, Krieg mit Karthago): einmaliges, deterministisches Ereignis. */
export const HANNIBAL_CONFIG = Object.freeze({
  WARNING_TICKS: 300, // 30 Spieltage Vorwarnung
  MAX_HP: 320,
  ATTACK: 30,
  PASS_HP_LOSS: 8, // je betretener Passkachel
  MIN_HP_RATIO: 0.35,
  GARRISON_ATTACK_MULT: 1.5,
  CHECK_TICKS: 10,
});

const tile = ([c, r]) => ({ col: Math.round(c), row: Math.round(r) });
/** Mont-Cenis: Startpunkt jenseits der Alpen und Austritt auf italischer Seite. */
export const HANNIBAL_START = Object.freeze(tile(PASS_ROADS[0][PASS_ROADS[0].length - 1]));
export const HANNIBAL_EXIT = Object.freeze(tile(PASS_ROADS[0][0]));

/** Nächste römische Stadt der Halbinsel. */
function nearestTarget(mapGrid, unit) {
  let best = null;
  let bestSq = Infinity;
  for (const city of mapGrid.getAllCities()) {
    if (city.faction !== 'rome' || city.razed || city.type === 'camp') continue;
    if (mapGrid.isItalyPeninsula?.[city.row * mapGrid.cols + city.col] !== 1) continue;
    const sq = (city.col - unit.currPos.x) ** 2 + (city.row - unit.currPos.y) ** 2;
    if (sq < bestSq) {
      bestSq = sq;
      best = city;
    }
  }
  return best;
}

function announce(gameState, eventBus, title, text) {
  gameState.pushLog('military', title, text);
  eventBus?.emit('ui:feedback', { tone: 'error', message: `${title}: ${text}` });
}

/** Je Basis-Tick: Ankündigung, Aufmarsch, Passverluste und Vormarsch. */
export function updateHannibal({ gameState, mapGrid, unitsModule, eventBus, tick }) {
  const campaign = gameState.campaign;
  if (!campaign || campaign.hannibal?.done) return;
  const state = campaign.hannibal;
  const unit = state?.unitId != null ? unitsModule.getUnitById(state.unitId) : null;

  // Passverluste zählen jede neu betretene Kachel
  if (unit?.alive) {
    const { col, row } = unit.currentTile;
    const key = row * mapGrid.cols + col;
    if (key !== state.lastTile) {
      state.lastTile = key;
      if (mapGrid.terrain[key] === TERRAIN_ID.MOUNTAIN_PASS) {
        const floor = Math.ceil(unit.maxHp * HANNIBAL_CONFIG.MIN_HP_RATIO);
        unit.hp = Math.max(Math.min(unit.hp, floor), unit.hp - HANNIBAL_CONFIG.PASS_HP_LOSS);
      }
      if (col === HANNIBAL_EXIT.col && row === HANNIBAL_EXIT.row) state.crossed = true;
    }
  }

  if (tick % HANNIBAL_CONFIG.CHECK_TICKS !== 0) return;
  const atWar = getDiplomacyRelation(gameState, 'carthage', 'rome')?.status === 'war';

  if (!state) {
    if (atWar && campaign.italyUnified === true) {
      campaign.hannibal = { dueTick: tick + HANNIBAL_CONFIG.WARNING_TICKS, unitId: null };
      announce(gameState, eventBus, 'Hannibal rüstet', 'Ein punisches Heer sammelt sich jenseits der Alpen.');
    }
    return;
  }

  if (state.unitId == null) {
    if (!atWar) {
      campaign.hannibal = null;
    } else if (tick >= state.dueTick) {
      const army = unitsModule.spawnUnit({
        name: 'Hannibals Heer',
        faction: 'carthage',
        type: 'carthageArmy',
        landClass: 'legio',
        ...HANNIBAL_START,
      });
      Object.assign(army, {
        maxHp: HANNIBAL_CONFIG.MAX_HP,
        hp: HANNIBAL_CONFIG.MAX_HP,
        attack: HANNIBAL_CONFIG.ATTACK,
        upkeepPerDay: 0,
        upkeepGrainPerDay: 0,
        hannibal: true,
      });
      state.unitId = army.id;
      announce(gameState, eventBus, 'Hannibal ante portas', 'Mit Elefanten über den Mont-Cenis.');
    }
    return;
  }

  if (!unit?.alive) {
    state.done = true;
    return;
  }
  if (!atWar) {
    unitsModule.removeUnit(unit.id);
    state.done = true;
    announce(gameState, eventBus, 'Hannibal zieht ab', 'Der Frieden ruft das Heer nach Afrika zurück.');
    return;
  }
  if (unit.combatState === 'fighting' || (unit.state !== 'idle' && tick < unit.nextRepathAtTick)) return;

  const target = state.crossed ? nearestTarget(mapGrid, unit) : HANNIBAL_EXIT;
  if (target && (unit.currentTile.col !== target.col || unit.currentTile.row !== target.row)) {
    unitsModule.issueMoveOrder(unit.id, target.col, target.row);
    unit.nextRepathAtTick = tick + 100;
  }
}
