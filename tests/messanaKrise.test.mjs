import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { PoliticsModule } from '../src/gameplay/politicsModule.js';
import { getDiplomacyRelation } from '../src/gameplay/diplomacyModule.js';
import { MapGrid } from '../src/map/mapGrid.js';

function setup() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem(eventBus);
  const gameState = new GameState({ timeSystem, eventBus });
  const politics = new PoliticsModule({ gameState, eventBus, timeSystem, prng: new SeededPRNG(1) });
  const rel = () => getDiplomacyRelation(gameState, 'rome', 'carthage');
  return { gameState, politics, rel };
}

function trigger() {
  const ctx = setup();
  ctx.gameState.campaign.sicilyCaravanUnlocked = true;
  assert.equal(ctx.politics.evaluatePoliticalTick('rome')?.id, 'messana');
  return ctx;
}

test('Ohne Sizilien-Karawane kein Hilferuf', () => {
  const { politics } = setup();
  assert.notEqual(politics.evaluatePoliticalTick('rome')?.id, 'messana');
});

for (const [choice, status, decision, relation] of [
  [0, 'neutral', 'peace', 15],
  [1, 'neutral', 'peace', -25],
  [2, 'war', 'war', -25],
]) {
  test(`Messana-Entscheidung ${choice} führt zu ${decision} und kommt nicht wieder`, () => {
    const { gameState, politics, rel } = trigger();
    assert.equal(politics.resolveCrisisStatement('rome', 'messana', choice).ok, true);
    assert.equal(rel().status, status);
    assert.equal(rel().pact, status === 'neutral');
    assert.equal(rel().relation, relation);
    assert.equal(gameState.campaign.messanaDecision, decision);
    assert.notEqual(politics.evaluatePoliticalTick('rome')?.id, 'messana');
  });
}

test('Messana liegt als Stadt auf Sizilien, nicht auf dem Festland', () => {
  const grid = new MapGrid();
  const messana = grid.getCity('messana');
  assert.equal(grid.isItalyPeninsula[messana.row * grid.cols + messana.col], 0);
});
