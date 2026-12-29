import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DIPLOMACY_CONFIG,
  canAttackFaction,
  createDefaultDiplomacyState,
  declareWar,
  getDiplomacyRelation,
  getPactTradeGold,
  processDiplomacyDailyTick,
} from '../src/gameplay/diplomacyModule.js';
import { processAiFactionsDayTick } from '../src/gameplay/aiFactionModule.js';
import { EventBus } from '../src/core/eventBus.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';

const newState = () => ({ factions: {}, diplomacy: createDefaultDiplomacyState() });

test('Rom und Karthago starten mit Handels- und Nichtangriffspakt', () => {
  const state = newState();
  assert.equal(getDiplomacyRelation(state, 'rome', 'carthage').pact, true);
  assert.equal(canAttackFaction(state, 'rome', 'carthage'), false);
  assert.equal(getPactTradeGold(state, 'rome'), DIPLOMACY_CONFIG.PACT_TRADE_GOLD_PER_DAY);
  assert.equal(getPactTradeGold(state, 'carthage'), DIPLOMACY_CONFIG.PACT_TRADE_GOLD_PER_DAY);
  assert.equal(getPactTradeGold(state, 'etruscans'), 0);
});

test('Krieg bricht den Pakt', () => {
  const state = newState();
  assert.equal(declareWar(state, { faction: 'carthage', targetFaction: 'rome', currentBaseTick: 0 }).ok, true);
  assert.equal(getDiplomacyRelation(state, 'rome', 'carthage').pact, false);
  assert.equal(getPactTradeGold(state, 'rome'), 0);
});

test('Zerrüttete Beziehung beendet den Pakt ohne Krieg', () => {
  const state = newState();
  const rel = getDiplomacyRelation(state, 'rome', 'carthage');
  rel.relation = DIPLOMACY_CONFIG.HOSTILE_CB_RELATION_THRESHOLD;
  processDiplomacyDailyTick(state, 10);
  assert.equal(rel.pact, false);
  assert.equal(rel.status, 'neutral');
});

test('KI erklärt Rom erst bei tief zerrütteter Beziehung den Krieg', () => {
  const eventBus = new EventBus();
  const gameState = new GameState({ timeSystem: new TimeSystem(eventBus), eventBus });
  const mapGrid = new MapGrid();
  const units = [1, 2].map((id) => ({
    id, alive: true, faction: 'carthage', domain: 'land', state: 'idle', cohortWeight: 1, currPos: { x: 0, y: 0 },
  }));
  const run = () => {
    const sent = [];
    for (let day = 0; day < 3; day++) {
      processAiFactionsDayTick({
        gameState, mapGrid, unitsModule: { getAllUnits: () => units }, day,
        dispatch: (cmd) => sent.push(cmd),
      });
    }
    return sent.filter((c) => c.type === 'DECLARE_WAR');
  };
  assert.equal(run().length, 0);
  getDiplomacyRelation(gameState, 'rome', 'carthage').relation = DIPLOMACY_CONFIG.AI_WAR_RELATION_THRESHOLD;
  assert.deepEqual(run()[0], { type: 'DECLARE_WAR', faction: 'carthage', targetFaction: 'rome' });
});
