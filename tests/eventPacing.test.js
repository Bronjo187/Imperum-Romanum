// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import {
  CRISIS_COOLDOWN_TICKS,
  CRISIS_TRIGGER_CHANCE_PER_WEEK,
  FAMINE_CRISIS_COOLDOWN_TICKS,
  PoliticsModule,
} from '../src/gameplay/politicsModule.js';

function createSetup(seed = 42) {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  const prng = new SeededPRNG(seed, gameState);
  const politicsModule = new PoliticsModule({ gameState, timeSystem, eventBus, prng });
  return { eventBus, timeSystem, gameState, prng, politicsModule };
}

test('Random-Events sind 10x seltener (Chance 0.035, Cooldown 2100 Ticks)', () => {
  assert.equal(CRISIS_TRIGGER_CHANCE_PER_WEEK, 0.035);
  assert.equal(CRISIS_COOLDOWN_TICKS, 2100);
});

test('Getreidemangel-Event feuert sofort bei Mangel und lässt danach 180 Tage Ruhe', () => {
  const { gameState, timeSystem, politicsModule } = createSetup(99);
  const rome = gameState.factions.rome;
  rome.grain = 5;
  rome.lowGrainDays = 3;

  // Erster politischer Tick -> Getreidemangel feuert sofort
  const triggered = politicsModule.evaluatePoliticalTick(7, 'rome');
  assert.ok(triggered);
  assert.equal(triggered.id, 'sustained_famine');

  // Auflösen -> langer Ruhe-Cooldown (1800 Ticks = 180 Tage) + lowGrainDays zurückgesetzt
  const resolved = politicsModule.resolveCrisisStatement('rome', 'sustained_famine', 0);
  assert.equal(resolved.ok, true);
  assert.equal(rome.lowGrainDays, 0);
  assert.equal(
    rome.politics.nextGrainCrisisAllowedAtBaseTick,
    timeSystem.getSnapshot().ticks.base + FAMINE_CRISIS_COOLDOWN_TICKS
  );

  // Selbst bei anhaltendem Mangel feuert es während der Ruhezeit (z. B. nach 50 Tagen) NICHT erneut
  rome.grain = 0;
  rome.lowGrainDays = 50;
  timeSystem._baseTickCount = 500;
  const duringRest = politicsModule.evaluatePoliticalTick(50, 'rome');
  assert.notEqual(duringRest?.id, 'sustained_famine');

  // Nach Ablauf der 180 Tage (1800 Ticks) kann es bei weiter bestehendem Mangel wieder auslösen
  timeSystem._baseTickCount = FAMINE_CRISIS_COOLDOWN_TICKS + 10;
  const afterRest = politicsModule.evaluatePoliticalTick(181, 'rome');
  assert.equal(afterRest?.id, 'sustained_famine');
});

test('Rom produziert im Tages-Tick eigenes Basis-Getreide (+6/Tag)', async () => {
  const { MapGrid } = await import('../src/map/mapGrid.js');
  const { UnitsModule } = await import('../src/units/unitsModule.js');
  const { CampaignModule, CAMPAIGN_CONFIG } = await import('../src/gameplay/campaignModule.js');

  assert.equal(CAMPAIGN_CONFIG.DAILY_GRAIN_PRODUCTION, 6);

  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid, autoSpawn: false });
  const prng = new SeededPRNG(77, gameState);
  new CampaignModule({
    gameState,
    mapGrid,
    unitsModule,
    eventBus,
    prng,
    spawnCaravan: false,
    spawnPirate: false,
    spawnBarbarian: false,
    spawnCarthage: false,
    spawnItalianRivals: false,
  });

  // Ohne Truppen: +6 Produktion - 2 Grundverbrauch = +4 Getreide/Tag
  gameState.factions.rome.grain = 50;
  eventBus.emit('time:dayTick', { dayTick: 1, date: { formatted: '2. Januar, Jahr 1' } });
  assert.equal(gameState.factions.rome.grain, 54);
});
