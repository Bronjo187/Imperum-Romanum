import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { Engine } from '../src/core/engine.js';
import { TimeSystem, BASE_TIME_SCALE } from '../src/time/timeSystem.js';
import { TIME_CONFIG } from '../src/time/timeConfig.js';
import { GameState } from '../src/state/gameState.js';
import { UnitsModule } from '../src/units/unitsModule.js';

test('Strikte Trennung: realDeltaTime läuft bei Pause weiter, gameDeltaTime ist 0', () => {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused: true });
  const engine = new Engine({ timeSystem, eventBus });

  let realCalls = 0;
  let realSum = 0;
  let simCalls = 0;

  engine.registerRealTimeUpdater((dt) => {
    realCalls += 1;
    realSum += dt;
  });
  engine.registerSimulationUpdater(() => {
    simCalls += 1;
  });

  for (let i = 0; i < 10; i++) {
    const frame = engine.step(0.016);
    assert.equal(frame.gameDeltaTime, 0);
    assert.equal(frame.baseTicks, 0);
    assert.equal(frame.isPaused, true);
  }

  assert.equal(realCalls, 10);
  assert.ok(Math.abs(realSum - 0.16) < 1e-9);
  assert.equal(simCalls, 0);
  assert.equal(timeSystem.getSnapshot().totalGameTime, 0);
  assert.ok(Math.abs(timeSystem.getSnapshot().totalRealTime - 0.16) < 1e-9);
});

test('Fixed-Tick-Accumulator: Basis-, Tages- und politischer Tick sind framerate-unabhängig', () => {
  const runSimWithStep = (dt, totalSeconds) => {
    const eventBus = new EventBus();
    const timeSystem = new TimeSystem({ eventBus, startPaused: false, initialSpeedLevel: 1 });
    const gameState = new GameState({ timeSystem, eventBus });
    const units = new UnitsModule({ gameState, eventBus });

    let baseEvents = 0;
    let dayEvents = 0;
    let politicalEvents = 0;

    eventBus.on('time:baseTick', () => { baseEvents += 1; });
    eventBus.on('time:dayTick', () => { dayEvents += 1; });
    eventBus.on('time:politicalTick', () => { politicalEvents += 1; });

    const steps = Math.round(totalSeconds / dt);
    for (let i = 0; i < steps; i++) {
      const frame = timeSystem.advance(dt);
      if (frame.gameDeltaTime > 0) {
        units.updateSimulation(frame.gameDeltaTime);
      }
    }

    return {
      baseEvents,
      dayEvents,
      politicalEvents,
      units: { ...gameState.units },
      date: timeSystem.getDateSnapshot(),
    };
  };

  // 10.0 Sekunden Echtzeit bei 1× und BASE_TIME_SCALE = 0.7 => exakt 7.0s Spielzeit = 70 Basis-Ticks, 7 Tage, 1 politischer Tick
  const res50 = runSimWithStep(0.02, 10.0); // 50 FPS
  const res25 = runSimWithStep(0.04, 10.0); // 25 FPS

  assert.equal(BASE_TIME_SCALE, 0.7);
  assert.equal(res50.baseEvents, 70);
  assert.equal(res50.dayEvents, 7);
  assert.equal(res50.politicalEvents, 1);
  assert.equal(res50.date.totalDays, 8);
  assert.equal(res50.date.dayOfMonth, 8);

  // Determinismus über unterschiedliche Framerates
  assert.equal(res25.baseEvents, res50.baseEvents);
  assert.equal(res25.dayEvents, res50.dayEvents);
  assert.equal(res25.politicalEvents, res50.politicalEvents);
  assert.equal(res25.units.politicalTicksProcessed, 1);
});

test('Geschwindigkeitsstufen 1 / 2 / 3 skalieren gameDeltaTime mit 1× / 2× / 4× * BASE_TIME_SCALE (0.7)', () => {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused: false, initialSpeedLevel: 1 });

  let frame = timeSystem.advance(0.05);
  assert.ok(Math.abs(frame.gameDeltaTime - 0.05 * BASE_TIME_SCALE) < 1e-9);

  timeSystem.setSpeedLevel(2);
  frame = timeSystem.advance(0.05);
  assert.ok(Math.abs(frame.gameDeltaTime - 0.1 * BASE_TIME_SCALE) < 1e-9);

  timeSystem.setSpeedLevel(3);
  frame = timeSystem.advance(0.05);
  assert.ok(Math.abs(frame.gameDeltaTime - 0.2 * BASE_TIME_SCALE) < 1e-9);
});

test('Pause-Stack: isManualPaused + gestapelter modalPauseCount', () => {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused: false });
  const stack = timeSystem.pauseStack;

  assert.equal(stack.isPaused, false);
  assert.equal(stack.pauseSource, 'NONE');

  // 1. Modal öffnet -> pausiert
  const token1 = stack.pushModalPause('Diplomatie');
  assert.equal(stack.modalPauseCount, 1);
  assert.equal(stack.isPaused, true);
  assert.equal(stack.pauseSource, 'MODAL');

  // 2. Verschachteltes Modal öffnet -> bleibt pausiert
  const token2 = stack.pushModalPause('Bestätigung');
  assert.equal(stack.modalPauseCount, 2);
  assert.equal(stack.isPaused, true);

  // Doppeltes Poppen desselben Tokens darf den Stack nicht korrumpieren
  assert.equal(stack.popModalPause(token2), true);
  assert.equal(stack.popModalPause(token2), false);
  assert.equal(stack.modalPauseCount, 1);
  assert.equal(stack.isPaused, true);

  // 1. Modal schließt -> läuft automatisch weiter, da isManualPaused === false
  assert.equal(stack.popModalPause(token1), true);
  assert.equal(stack.modalPauseCount, 0);
  assert.equal(stack.isPaused, false);

  // Manuelle Pause + Modal: Schließen des Modals darf manuelle Pause NICHT aufheben!
  stack.setManualPaused(true);
  const token3 = stack.pushModalPause('Ereignis');
  assert.equal(stack.pauseSource, 'BOTH');
  stack.popModalPause(token3);
  assert.equal(stack.modalPauseCount, 0);
  assert.equal(stack.isManualPaused, true);
  assert.equal(stack.isPaused, true);
  assert.equal(stack.pauseSource, 'MANUAL');

  // Leerer Stack darf niemals unter 0 fallen
  assert.equal(stack.popModalPause(), false);
  assert.equal(stack.modalPauseCount, 0);
});

test('Frame-Delta-Clamping verhindert Sprünge nach Tab-Wechsel', () => {
  const timeSystem = new TimeSystem({ startPaused: false, initialSpeedLevel: 1 });
  const frame = timeSystem.advance(5.0); // z. B. 5 Sekunden Tab im Hintergrund
  assert.equal(frame.realDeltaTime, TIME_CONFIG.MAX_FRAME_DELTA_SECONDS);
  assert.ok(
    Math.abs(frame.gameDeltaTime - TIME_CONFIG.MAX_FRAME_DELTA_SECONDS * BASE_TIME_SCALE) < 1e-9
  );
});
