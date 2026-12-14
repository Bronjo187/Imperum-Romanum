import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EventBus } from '../src/core/eventBus.js';
import { Engine } from '../src/core/engine.js';
import { CommandDispatcher, dispatchCommand } from '../src/core/commandDispatcher.js';
import { TimeSystem, BASE_TIME_SCALE } from '../src/time/timeSystem.js';
import { TIME_CONFIG } from '../src/time/timeConfig.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { PoliticsModule, DILEMMA_COOLDOWN_TICKS } from '../src/gameplay/politicsModule.js';
import { DILEMMAS, getDilemmaById } from '../src/data/dilemmas.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function createPoliticsHarness({ startPaused = false, initialSpeedLevel = 1 } = {}) {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused, initialSpeedLevel });
  const engine = new Engine({ timeSystem, eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  const politicsModule = new PoliticsModule({ gameState, timeSystem, eventBus });
  const dispatcher = new CommandDispatcher({ unitsModule, politicsModule, eventBus });

  return {
    eventBus,
    timeSystem,
    engine,
    gameState,
    mapGrid,
    unitsModule,
    politicsModule,
    dispatcher,
  };
}

/**
 * Hilfsfunktion: Spielzeit um exakt N Basis-Ticks voranschreiten lassen (sofern unpausiert).
 */
function advanceUntilBaseTick(timeSystem, targetBaseTick) {
  let guard = 0;
  while (timeSystem.getSnapshot().ticks.base < targetBaseTick && !timeSystem.isPaused && guard < 5000) {
    timeSystem.advance(0.1);
    guard += 1;
  }
}

test('Schritt 5C (1): Grundtempo 30 % langsamer — BASE_TIME_SCALE === 0.7 (1.0s realDt bei 1× => exakt 7 Basis-Ticks)', () => {
  assert.equal(BASE_TIME_SCALE, 0.7);
  assert.equal(TIME_CONFIG.BASE_TIME_SCALE, 0.7);
  assert.equal(TIME_CONFIG.BASE_TICK_INTERVAL, 0.1);
  assert.equal(TIME_CONFIG.BASE_TICKS_PER_DAY, 10);
  assert.equal(TIME_CONFIG.DAYS_PER_POLITICAL_TICK, 7);

  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused: false, initialSpeedLevel: 1 });

  let baseTicks = 0;
  eventBus.on('time:baseTick', () => {
    baseTicks += 1;
  });

  // 1.0 s realDt in 50 Schritten à 0.02s bei 1×
  for (let i = 0; i < 50; i++) {
    timeSystem.advance(0.02);
  }

  assert.equal(baseTicks, 7, '1.0s realDt bei 1× muss exakt 7 Basis-Ticks liefern');
  assert.equal(timeSystem.getSnapshot().ticks.base, 7);
  assert.ok(Math.abs(timeSystem.getSnapshot().totalGameTime - 0.7) < 1e-9);
});

test('Schritt 5C (2): Dilemma-Trigger im politischen Tick, Auto-Pause über modalPauseCount & JSON-Validität', async () => {
  const { timeSystem, gameState, eventBus } = createPoliticsHarness({
    startPaused: false,
    initialSpeedLevel: 3,
  });

  // JSON-Serialisierbarkeit der Dilemma-Daten & kein Math.random() im neuen Politik-Code
  const roundtrip = JSON.parse(JSON.stringify(DILEMMAS));
  assert.equal(roundtrip.length >= 3, true);
  const politicsSrc = await fs.readFile(path.resolve(__dirname, '../src/gameplay/politicsModule.js'), 'utf8');
  const dilemmasSrc = await fs.readFile(path.resolve(__dirname, '../src/data/dilemmas.js'), 'utf8');
  assert.equal(/Math\.random\s*\(/.test(politicsSrc), false, 'politicsModule.js darf kein Math.random() enthalten');
  assert.equal(/Math\.random\s*\(/.test(dilemmasSrc), false, 'dilemmas.js darf kein Math.random() enthalten');

  assert.equal(gameState.config.autoPauseOnModal, true);

  // Getreide unter 70 setzen -> grain_crisis_pirates erfüllt Bedingung bereits am 1. politischen Tick (Tag 7 / Basis-Tick 70)
  gameState.factions.rome.grain = 65;

  let triggeredEvent = null;
  eventBus.on('politics:dilemmaTriggered', (payload) => {
    triggeredEvent = payload;
  });

  // Bis zum 1. politischen Tick (70 Basis-Ticks) simulieren
  advanceUntilBaseTick(timeSystem, 100);

  const politics = gameState.factions.rome.politics;
  assert.ok(triggeredEvent, 'Dilemma muss im politischen Tick ausgelöst worden sein');
  assert.ok(politics.activeDilemma, 'activeDilemma muss unter state.factions.rome.politics gesetzt sein');
  assert.equal(politics.activeDilemma.id, 'grain_crisis_pirates');
  assert.equal(timeSystem.pauseStack.modalPauseCount, 1, 'modalPauseCount muss auf 1 stehen');
  assert.equal(timeSystem.isPaused, true, 'Spiel muss automatisch pausiert sein');

  // Während aktivem Modal bleibt gameDeltaTime === 0
  const frozenFrame = timeSystem.advance(0.05);
  assert.equal(frozenFrame.gameDeltaTime, 0);
  assert.equal(frozenFrame.baseTicks, 0);
});

test('Schritt 5C (3): RESOLVE_DILEMMA via CommandDispatcher wendet JSON-Effekte exakt an, löst Modal-Pause & hält 140-Tick-Cooldown ein', () => {
  const { timeSystem, gameState } = createPoliticsHarness({
    startPaused: false,
    initialSpeedLevel: 3,
  });

  const rome = gameState.factions.rome;
  rome.grain = 60;
  rome.people = 55;
  const startOptimates = rome.politics.factions.optimates;
  rome.stats.piratesDefeated = 1; // Bedingung für "triumph_or_bread" ebenfalls erfüllt (für Cooldown-Prüfung)

  // 1. politischer Tick (70 Basis-Ticks) -> grain_crisis_pirates triggert
  advanceUntilBaseTick(timeSystem, 80);
  assert.equal(rome.politics.activeDilemma.id, 'grain_crisis_pirates');
  const resolvedAtBaseTick = timeSystem.getSnapshot().ticks.base;

  // Ungültige Choice wird sauber abgelehnt
  const badRes = dispatchCommand({
    type: 'RESOLVE_DILEMMA',
    faction: 'rome',
    dilemmaId: 'grain_crisis_pirates',
    choiceId: 'does_not_exist',
  });
  assert.equal(badRes.ok, false);
  assert.equal(rome.politics.activeDilemma.id, 'grain_crisis_pirates');

  // Option A ("Notkauf & Flotten-Eskorte"): grain +25, senate -8, people +12
  const def = getDilemmaById('grain_crisis_pirates');
  const optA = def.choices.find((c) => c.id === 'emergency_escort');
  assert.ok(optA);

  const res = dispatchCommand({
    type: 'RESOLVE_DILEMMA',
    faction: 'rome',
    dilemmaId: 'grain_crisis_pirates',
    choiceId: 'emergency_escort',
  });

  assert.equal(res.ok, true);
  assert.equal(rome.grain, 60 + optA.effects.grain);
  assert.equal(rome.politics.factions.optimates, startOptimates + optA.effects.senate);
  assert.equal(rome.people, 55 + optA.effects.people);
  assert.equal(rome.politics.activeDilemma, null);
  assert.equal(timeSystem.pauseStack.modalPauseCount, 0);
  assert.equal(timeSystem.isPaused, false);
  assert.equal(rome.politics.nextDilemmaAllowedAtBaseTick, resolvedAtBaseTick + DILEMMA_COOLDOWN_TICKS);

  // Nächster politischer Tick (+70 Basis-Ticks = 140) liegt noch UNTER Cooldown (70 + 140 = 210) -> KEIN neues Dilemma!
  advanceUntilBaseTick(timeSystem, resolvedAtBaseTick + 75);
  assert.equal(
    rome.politics.activeDilemma,
    null,
    'Vor Ablauf der 140 Basis-Ticks darf kein neues Dilemma auslösen'
  );

  // Nach Ablauf des Cooldowns (nächster politischer Tick >= 210) löst das nächste passende Dilemma aus
  advanceUntilBaseTick(timeSystem, resolvedAtBaseTick + DILEMMA_COOLDOWN_TICKS + 10);
  assert.ok(rome.politics.activeDilemma, 'Nach Ablauf der 140 Basis-Ticks muss das nächste Dilemma auslösen');
  assert.notEqual(rome.politics.activeDilemma.id, 'grain_crisis_pirates');
});

test('Schritt 5C (4): Pause-Stack-Schutz — vorherige isManualPaused === true bleibt nach RESOLVE_DILEMMA strikt aktiv', () => {
  const { timeSystem, gameState, politicsModule } = createPoliticsHarness({
    startPaused: true, // Manuelle Pause VOR dem Dilemma aktiv!
    initialSpeedLevel: 1,
  });

  assert.equal(timeSystem.pauseStack.isManualPaused, true);
  assert.equal(timeSystem.pauseStack.modalPauseCount, 0);
  assert.equal(timeSystem.isPaused, true);

  // Dilemma öffnen (z. B. über Dev-Button / Trigger)
  const triggered = politicsModule.triggerTestDilemma('rome');
  assert.ok(triggered);
  assert.equal(timeSystem.pauseStack.modalPauseCount, 1);
  assert.equal(timeSystem.pauseStack.isManualPaused, true);
  assert.equal(timeSystem.pauseStack.pauseSource, 'BOTH');

  // Entscheidung treffen
  const res = dispatchCommand({
    type: 'RESOLVE_DILEMMA',
    faction: 'rome',
    dilemmaId: triggered.id,
    choiceId: triggered.choices[0].id,
  });
  assert.equal(res.ok, true);

  // modalPauseCount sinkt sauber auf 0, ABER isManualPaused === true bleibt strikt erhalten!
  assert.equal(timeSystem.pauseStack.modalPauseCount, 0);
  assert.equal(timeSystem.pauseStack.isManualPaused, true);
  assert.equal(timeSystem.isPaused, true, 'Spiel darf nach Dilemma bei manueller Pause nicht ungewollt weiterlaufen');

  const frameAfter = timeSystem.advance(0.1);
  assert.equal(frameAfter.gameDeltaTime, 0);
  assert.equal(frameAfter.baseTicks, 0);
});
