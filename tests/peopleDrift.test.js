import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule } from '../src/gameplay/campaignModule.js';
import {
  PoliticsModule,
  CURIA_CONFIG,
  UNREST_CRISIS_COOLDOWN_TICKS,
  computePeopleDailyDrift,
  applyBattleVictoryPeopleImpulse,
} from '../src/gameplay/politicsModule.js';

function createPeopleDriftHarness({ seed = 4242, startPaused = false } = {}) {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused, initialSpeedLevel: 1 });
  const gameState = new GameState({ timeSystem, eventBus });
  gameState.factions.rome.armyUnlocked = true;
  gameState.factions.rome.research.levels.army = 1;
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  const prng = new SeededPRNG(seed, gameState);
  const campaignModule = new CampaignModule({
    gameState,
    mapGrid,
    unitsModule,
    eventBus,
    prng,
    spawnCaravan: false,
    spawnPirate: false,
    spawnBarbarian: false,
    spawnCarthage: false,
  });
  // Standard-Dilemmas bewusst geladen lassen, um zu prüfen dass sie NICHT mehr automatisch feuern
  const politicsModule = new PoliticsModule({
    gameState,
    timeSystem,
    eventBus,
    prng,
    crisisEvents: [],
  });
  const dispatcher = new CommandDispatcher({ unitsModule, politicsModule, campaignModule, eventBus });

  function stepBaseTicks(count) {
    const target = timeSystem.getSnapshot().ticks.base + count;
    let guard = 0;
    while (timeSystem.getSnapshot().ticks.base < target && guard < count * 10 + 50) {
      timeSystem.advance(0.1);
      guard += 1;
    }
    assert.equal(timeSystem.getSnapshot().ticks.base, target);
  }

  return {
    eventBus,
    timeSystem,
    gameState,
    mapGrid,
    unitsModule,
    campaignModule,
    politicsModule,
    dispatcher,
    stepBaseTicks,
  };
}

test('Phase 2C (1): computePeopleDailyDrift — Getreide voll vs. leer, populares-Bonus & Clamp 0..100', () => {
  const { gameState, stepBaseTicks } = createPeopleDriftHarness();
  const rome = gameState.factions.rome;

  // Volles Getreide (160 >= 60% von 200) + Optimaten -> base +0.05 + grain +0.15 = +0.20
  rome.grain = 160;
  rome.politics.stance = 'optimates';
  const fullOpt = computePeopleDailyDrift(gameState, 'rome');
  assert.equal(fullOpt.breakdown.base, 0.05);
  assert.equal(fullOpt.breakdown.grain, 0.15);
  assert.equal(fullOpt.breakdown.stance, 0);
  assert.equal(fullOpt.totalDrift, 0.2);

  // Populares-Ausrichtung addiert +0.15/Tag -> +0.35
  rome.politics.stance = 'populares';
  const fullPop = computePeopleDailyDrift(gameState, 'rome');
  assert.equal(fullPop.breakdown.stance, 0.15);
  assert.equal(fullPop.totalDrift, 0.35);

  // Leeres Getreide (0) + Optimaten -> base +0.05 + grain -0.45 = -0.40
  rome.grain = 0;
  rome.politics.stance = 'optimates';
  const emptyGrain = computePeopleDailyDrift(gameState, 'rome');
  assert.equal(emptyGrain.breakdown.grain, -0.45);
  assert.equal(emptyGrain.totalDrift, -0.4);

  // Tages-Tick wendet Drift an, speichert peopleDailyDrift & peopleDriftBreakdown und clampt 0..100
  rome.people = 99.9;
  rome.grain = 180;
  rome.politics.stance = 'populares';
  stepBaseTicks(10); // 1 Tag
  assert.equal(rome.people, 100, 'people darf 100 nicht überschreiten');
  assert.equal(rome.peopleDailyDrift, 0.35);
  assert.equal(rome.peopleDriftBreakdown.stance, 0.15);

  rome.people = 0.1;
  rome.grain = 0;
  rome.politics.stance = 'optimates';
  stepBaseTicks(10); // 1 Tag
  assert.equal(rome.people, 0, 'people darf 0 nicht unterschreiten');
  assert.equal(rome.peopleDailyDrift, -0.4);
});

test('Phase 2C (2): Schlacht-Sieg erzeugt Sofort-Bonus (+ optional heroId +35%) & victoryMomentum mit exaktem Integer-Ablauf-Tick', () => {
  const { gameState, stepBaseTicks } = createPeopleDriftHarness();
  const rome = gameState.factions.rome;

  rome.people = 60;
  rome.grain = 100; // neutral

  // Sieg ohne Held (Gegner maxHp = 100 -> 1.0 + 1.5 = +2.50) bei Tick 20
  stepBaseTicks(20);
  const peopleBefore = rome.people;
  const resBase = applyBattleVictoryPeopleImpulse(gameState, {
    enemyMaxHp: 100,
    victorUnit: { id: 1, heroId: null },
    currentTick: 20,
    factionId: 'rome',
  });
  assert.equal(resBase.peopleGain, 2.5);
  assert.equal(resBase.heroBonusApplied, false);
  assert.equal(rome.people, Math.round((peopleBefore + 2.5) * 100) / 100);
  assert.equal(
    rome.politics.victoryMomentumUntilTick,
    20 + CURIA_CONFIG.VICTORY_MOMENTUM_DURATION_TICKS
  );

  // Während Momentum aktiv (Tick 20 < 90): victoryMomentum === +0.15
  const driftActive = computePeopleDailyDrift(gameState, 'rome');
  assert.equal(driftActive.breakdown.victoryMomentum, 0.15);

  // Sieg mit Kriegsheld (unit.heroId -> +35 % auf 2.50 = 3.38) bei Tick 30
  stepBaseTicks(10); // jetzt Tick 30
  const peopleBeforeHero = rome.people;
  const resHero = applyBattleVictoryPeopleImpulse(gameState, {
    enemyMaxHp: 100,
    victorUnit: { id: 1, heroId: 'scipio_africanus' },
    currentTick: 30,
    factionId: 'rome',
  });
  assert.equal(resHero.heroBonusApplied, true);
  assert.equal(resHero.peopleGain, 3.38);
  assert.equal(rome.people, Math.round((peopleBeforeHero + 3.38) * 100) / 100);
  assert.equal(rome.politics.victoryMomentumUntilTick, 100);

  // Nach Ablauf des Integer-Ziel-Ticks (Tick 100): victoryMomentum === 0
  stepBaseTicks(70); // jetzt Tick 100
  const driftExpired = computePeopleDailyDrift(gameState, 'rome');
  assert.equal(driftExpired.breakdown.victoryMomentum, 0);
});

test('Phase 2C (3): Kontextlose Random-Dilemmata triggern nicht mehr; Schwellenwert-Krise feuert erst bei people < 25', () => {
  const { timeSystem, gameState, politicsModule, dispatcher, stepBaseTicks } =
    createPeopleDriftHarness();
  const rome = gameState.factions.rome;

  // Bedingungen eines alten Random-Dilemmas erfüllen (caravansLost >= 1, totalVictories >= 1) ohne Hungersnot
  rome.grain = 120;
  rome.stats.caravansLost = 1;
  rome.stats.piratesDefeated = 1;
  rome.people = 40; // >= 25 -> KEINE Unruhe-Krise

  // 2 politische Ticks (14 Tage = 140 Basis-Ticks) simulieren
  stepBaseTicks(140);
  assert.equal(rome.politics.activeDilemma, null, 'Alte kontextlose Random-Dilemmata dürfen nicht mehr feuern');
  assert.equal(rome.politics.activeCrisis, null, 'Bei people >= 25 darf keine Unruhe-Krise auslösen');
  assert.equal(timeSystem.pauseStack.modalPauseCount, 0);

  // Jetzt people unter Schwellenwert 25 senken -> beim nächsten politischen Tick feuert 'popular_unrest'
  rome.people = 20;
  const triggered = politicsModule.evaluatePoliticalTick(21);
  assert.ok(triggered, 'Schwellenwert-Krise muss bei people < 25 auslösen');
  assert.equal(triggered.id, 'popular_unrest');
  assert.equal(rome.politics.activeCrisis.id, 'popular_unrest');
  assert.equal(timeSystem.pauseStack.modalPauseCount, 1);

  // Auflösung über RESOLVE_CRISIS_STATEMENT setzt 210-Tick-Cooldown & hebt Pause auf
  const resolveRes = dispatcher.dispatch({
    type: 'RESOLVE_CRISIS_STATEMENT',
    faction: 'rome',
    eventId: 'popular_unrest',
    choiceIndex: 1,
  });
  assert.equal(resolveRes.ok, true);
  assert.equal(rome.politics.activeCrisis, null);
  assert.equal(timeSystem.pauseStack.modalPauseCount, 0);
  assert.ok(
    rome.politics.nextUnrestCrisisAllowedAtBaseTick >=
      timeSystem.getSnapshot().ticks.base + UNREST_CRISIS_COOLDOWN_TICKS
  );
});
