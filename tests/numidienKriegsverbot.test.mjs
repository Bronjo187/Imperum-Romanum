import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/eventBus.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import {
  DIPLOMACY_CONFIG,
  getDiplomacyRelation,
  isDemilitarized,
  declareWar,
} from '../src/gameplay/diplomacyModule.js';
import { ensureCuriaPolitics } from '../src/gameplay/politicsModule.js';

function setup() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem(eventBus);
  const gameState = new GameState({ timeSystem, eventBus });
  const dispatcher = new CommandDispatcher({ unitsModule: { _gameState: gameState }, eventBus });
  const politics = ensureCuriaPolitics(gameState.factions.rome);
  politics.treasury = 200;
  const rel = () => getDiplomacyRelation(gameState, 'rome', 'carthage');
  return { gameState, dispatcher, politics, rel };
}

test('Numider anstiften liefert einen Kriegsgrund ohne Abzug', () => {
  const { gameState, dispatcher, politics } = setup();
  assert.equal(dispatcher.dispatch({ type: 'INCITE_NUMIDIANS', faction: 'rome' }).ok, true);
  assert.equal(politics.treasury, 200 - DIPLOMACY_CONFIG.INCITE_COST_GOLD);
  assert.equal(dispatcher.dispatch({ type: 'INCITE_NUMIDIANS', faction: 'rome' }).ok, false);
  const war = declareWar(gameState, { faction: 'rome', targetFaction: 'carthage' });
  assert.equal(war.hasCasusBelli, true);
  assert.equal(war.penalties.people, 0);
  assert.equal(war.penalties.optimates, 0);
});

test('Kriegsverbot braucht Kriegsstand, sperrt Aushebungen und endet durch Krieg', () => {
  const { gameState, dispatcher, rel } = setup();
  declareWar(gameState, { faction: 'rome', targetFaction: 'carthage' });
  const peace = () =>
    dispatcher.dispatch({ type: 'OFFER_PEACE', faction: 'rome', targetFaction: 'carthage', terms: 'demilitarize' });
  assert.equal(peace().ok, false);
  rel().warScore = DIPLOMACY_CONFIG.DEMILITARIZE_MIN_WAR_SCORE;
  gameState.factions.carthage.barracksQueue = [{}];
  assert.equal(peace().ok, true);
  assert.equal(gameState.factions.carthage.barracksQueue.length, 0);
  assert.equal(isDemilitarized(gameState, 'carthage', 0), true);
  assert.equal(isDemilitarized(gameState, 'rome', 0), false);
  assert.equal(isDemilitarized(gameState, 'carthage', DIPLOMACY_CONFIG.DEMILITARIZE_TICKS), false);
  rel().status = 'neutral';
  declareWar(gameState, { faction: 'rome', targetFaction: 'carthage' });
  assert.equal(isDemilitarized(gameState, 'carthage', 0), false);
});
