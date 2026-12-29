import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CRISIS_EVENTS } from '../src/data/crisisEvents.js';
import { PoliticsModule, CRISIS_COOLDOWN_TICKS } from '../src/gameplay/politicsModule.js';

function createCrisisHarness({ seed = 2026, startPaused = false } = {}) {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused, initialSpeedLevel: 1 });
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  const prng = new SeededPRNG(seed, gameState);
  const politicsModule = new PoliticsModule({
    gameState,
    timeSystem,
    eventBus,
    prng,
    dilemmas: [],
  });
  const dispatcher = new CommandDispatcher({ unitsModule, politicsModule, eventBus });
  return { eventBus, timeSystem, gameState, politicsModule, dispatcher };
}

test('Krisen-Events (1): 4 historische Events mit je 3 Statements & RESOLVE_CRISIS_STATEMENT wendet Werte + 210-Tick-Cooldown an', () => {
  assert.equal(CRISIS_EVENTS.length, 4);
  for (const ev of CRISIS_EVENTS) {
    assert.equal(ev.choices.length, 3);
    assert.deepEqual(
      ev.choices.map((c) => c.stance),
      ['optimates', 'populares', 'militarists']
    );
  }

  const { timeSystem, gameState, politicsModule, dispatcher } = createCrisisHarness({ startPaused: false });
  const rome = gameState.factions.rome;
  const politics = rome.politics;

  assert.equal(timeSystem.pauseStack.isPaused, false);
  const crisis = politicsModule.triggerCrisisEvent('tiber_flood');
  assert.ok(crisis);
  assert.equal(politics.activeCrisis.id, 'tiber_flood');
  assert.equal(timeSystem.pauseStack.modalPauseCount, 1);
  assert.equal(timeSystem.pauseStack.isPaused, true);

  const treasuryBefore = politics.treasury;
  const peopleBefore = rome.people;
  const popBefore = politics.factions.populares;
  const optBefore = politics.factions.optimates;

  // Populares-Statement (Index 1): -50 Gold, +20 Volk, +20 Populares, -12 Optimaten
  const res = dispatcher.dispatch({
    type: 'RESOLVE_CRISIS_STATEMENT',
    faction: 'rome',
    eventId: 'tiber_flood',
    choiceIndex: 1,
  });

  assert.equal(res.ok, true);
  assert.equal(res.stance, 'populares');
  assert.equal(politics.activeCrisis, null);
  assert.equal(politics.treasury, treasuryBefore - 50);
  assert.equal(rome.people, peopleBefore + 20);
  assert.equal(politics.factions.populares, popBefore + 20);
  assert.equal(politics.factions.optimates, optBefore - 12);
  assert.equal(politics.nextCrisisAllowedAtBaseTick, CRISIS_COOLDOWN_TICKS);
  assert.equal(timeSystem.pauseStack.modalPauseCount, 0);
  assert.equal(timeSystem.pauseStack.isPaused, false);
});

test('Krisen-Events (2): Pause-Stack-Schutz — manuelle Pause bleibt nach RESOLVE_CRISIS_STATEMENT erhalten & Cooldown blockiert vor 210 Ticks', () => {
  const { timeSystem, gameState, politicsModule, dispatcher } = createCrisisHarness({ startPaused: true });
  const politics = gameState.factions.rome.politics;

  assert.equal(timeSystem.pauseStack.isManualPaused, true);
  assert.equal(timeSystem.pauseStack.modalPauseCount, 0);

  const crisis = politicsModule.triggerCrisisEvent('ostia_plague');
  assert.ok(crisis);
  assert.equal(timeSystem.pauseStack.modalPauseCount, 1);

  // Militaristen-Statement (Index 2)
  const res = dispatcher.dispatch({
    type: 'RESOLVE_CRISIS_STATEMENT',
    faction: 'rome',
    eventId: 'ostia_plague',
    choiceIndex: 2,
  });
  assert.equal(res.ok, true);
  assert.equal(timeSystem.pauseStack.modalPauseCount, 0);
  assert.equal(timeSystem.pauseStack.isManualPaused, true, 'Manuelle Pause darf nicht aufgehoben werden');
  assert.equal(timeSystem.pauseStack.isPaused, true);

  // Cooldown 210 Ticks aktiv -> evaluatePoliticalTick darf vor Ablauf keine neue Krise starten
  assert.ok(politics.nextCrisisAllowedAtBaseTick >= 210);
  const early = politicsModule.evaluatePoliticalTick(14);
  assert.equal(early, null, 'Vor Ablauf des 210-Tick-Cooldowns darf keine neue Krise ausgelöst werden');
});
