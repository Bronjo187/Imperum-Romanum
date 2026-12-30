import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule } from '../src/gameplay/campaignModule.js';
import { ResearchModule } from '../src/gameplay/researchModule.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import { computeAiRallyPoint } from '../src/gameplay/aiFactionModule.js';

function createHarness() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem(eventBus);
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  gameState.map.cities = mapGrid.cities;
  gameState.map.ports = mapGrid.ports;

  const prng = new SeededPRNG(987654);
  const unitsModule = new UnitsModule({
    gameState,
    mapGrid,
    eventBus,
    spawnDefaults: false,
  });
  const researchModule = new ResearchModule({
    gameState,
    eventBus,
    mapGrid,
  });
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
    spawnItalianRivals: true,
  });
  const dispatcher = new CommandDispatcher({
    unitsModule,
    campaignModule,
    researchModule,
    eventBus,
  });

  let tick = 0;
  let day = 0;
  const advanceDays = (days) => {
    for (let d = 0; d < days; d++) {
      for (let t = 0; t < 10; t++) {
        tick += 1;
        gameState.units.baseTicksProcessed = tick;
        eventBus.emit('time:baseTick', { tick });
      }
      day += 1;
      gameState.units.dayTicksProcessed = day;
      eventBus.emit('time:dayTick', { day, tick, date: { formatted: `Tag ${day}` } });
    }
  };

  return {
    eventBus,
    timeSystem,
    gameState,
    mapGrid,
    unitsModule,
    researchModule,
    campaignModule,
    dispatcher,
    advanceDays,
  };
}

test('1) KI-Abschlüsse (Bau, Forschung, Rekrutierung) landen in state.devEventLog (max. 40) statt im Spieler-Log', () => {
  const { gameState, advanceDays } = createHarness();
  const romeLogsBefore = gameState.eventLog.length;

  advanceDays(120);

  assert.ok(gameState.devEventLog.length > 0, 'KI-Abschlüsse müssen in state.devEventLog protokolliert sein');
  assert.ok(gameState.devEventLog.length <= 40, 'devEventLog Ringpuffer überschreitet 40 Einträge nicht');
  assert.ok(
    gameState.devEventLog.every((e) => e.faction !== 'rome' && typeof e.day === 'number'),
    'Alle Einträge in devEventLog gehören Nicht-Spieler-Fraktionen mit Spieltag'
  );
  // Keine KI-Bau-/Forschungs-Meldungen im Spieler-eventLog
  const leaked = gameState.eventLog.filter(
    (e) => e.label === 'Bauwerk fertiggestellt' || e.label === 'Forschung abgeschlossen'
  );
  assert.equal(leaked.length, 0, 'Fremde KI-Meldungen dürfen nicht im Spieler-eventLog landen');
  assert.ok(gameState.eventLog.length >= romeLogsBefore);

  // Ringpuffer-Limit (max 40) und Leeren prüfen
  for (let i = 0; i < 50; i++) {
    gameState.pushDevEventLog({ faction: 'etruscans', kind: 'building', text: `Test ${i}`, day: i });
  }
  assert.equal(gameState.devEventLog.length, 40);
  gameState.clearDevEventLog();
  assert.equal(gameState.devEventLog.length, 0);
});

test('2) KI-Einheiten sammeln sich am rallyPoint und greifen im Krieg erst ab Mindeststärke gemeinsam per ATTACK_TARGET an', () => {
  const { gameState, mapGrid, unitsModule, dispatcher, advanceDays } = createHarness();

  // Krieg zwischen Rom und Etruskern auslösen
  gameState.diplomacy.relations['etruscans:rome'].status = 'war';

  const veii = mapGrid.getCity('veii');
  const rome = mapGrid.getCity('rome');
  assert.ok(veii && rome);

  const rally = computeAiRallyPoint(mapGrid, veii, rome);

  // Fall A: Nur 1 einzelne Centuria (weight 1 < 3, count 1 < 2) -> darf NICHT alleine Rom angreifen, sondern sammelt sich
  const etruscanUnits = unitsModule
    .getAllUnits()
    .filter((u) => u.alive && u.faction === 'etruscans' && u.domain === 'land');
  assert.equal(etruscanUnits.length, 1);

  // Leere Kasse: die KI soll hier nichts Zweites ausheben
  gameState.factions.etruscans.politics.treasury = 0;
  advanceDays(6);
  const singleAfter = unitsModule
    .getAllUnits()
    .filter((u) => u.alive && u.faction === 'etruscans' && u.domain === 'land');
  assert.equal(singleAfter[0].targetId, null, 'Einzelne Centuria greift nicht alleine Rom an');
  assert.ok(gameState.factions.etruscans.ai.rallyPoint, 'rallyPoint wurde berechnet');

  // Fall B: Zweite Truppe am Sammelpunkt hinzufügen (jetzt >= 2 Einheiten am rallyPoint) -> koordinierter ATTACK_TARGET auf 'rome'
  const second = dispatcher.dispatch({
    type: 'DEV_SPAWN_UNIT',
    faction: 'rome',
    targetFaction: 'etruscans',
    unitClass: 'cohors',
  });
  assert.equal(second.ok, true);
  // Beide Einheiten an den rallyPoint stellen
  for (const u of unitsModule.getAllUnits()) {
    if (u.alive && u.faction === 'etruscans' && u.domain === 'land') {
      u.currPos.x = rally.col;
      u.currPos.y = rally.row;
      u.prevPos.x = rally.col;
      u.prevPos.y = rally.row;
      u.currentTile.col = rally.col;
      u.currentTile.row = rally.row;
      u.state = 'idle';
      u.targetId = null;
    }
  }

  advanceDays(4);

  const attackingUnits = unitsModule
    .getAllUnits()
    .filter((u) => u.alive && u.faction === 'etruscans' && u.domain === 'land' && u.targetId === 'rome');
  assert.ok(
    attackingUnits.length >= 2,
    `Gesammelter KI-Verband muss gemeinsam ATTACK_TARGET auf Rom ausführen (aktuell: ${attackingUnits.length})`
  );
  assert.ok(attackingUnits.every((u) => u.conquestMode === 'occupy'));
});

test('3) Verlust von Rom setzt state.gameOver (ROME_LOST) und pausiert Simulation über modalPauseCount', () => {
  const { timeSystem, gameState, mapGrid, unitsModule, dispatcher, advanceDays } = createHarness();

  // Simulation starten (manuelle Pause aus)
  timeSystem.pauseStack.setManualPaused(false);
  assert.equal(timeSystem.pauseStack.isPaused, false);
  assert.equal(gameState.gameOver, null);

  // Krieg mit Etruskern und starke etruskische Legion direkt auf Rom mit schwacher Garnison
  gameState.diplomacy.relations['etruscans:rome'].status = 'war';
  const romeCity = mapGrid.getCity('rome');
  assert.ok(romeCity);
  romeCity.garrisonHp = 10;

  const spawn = dispatcher.dispatch({
    type: 'DEV_SPAWN_UNIT',
    faction: 'rome',
    targetFaction: 'etruscans',
    unitClass: 'legio',
  });
  assert.equal(spawn.ok, true);
  const invader = spawn.unit;
  invader.currPos.x = romeCity.col;
  invader.currPos.y = romeCity.row;
  invader.prevPos.x = romeCity.col;
  invader.prevPos.y = romeCity.row;
  invader.currentTile.col = romeCity.col;
  invader.currentTile.row = romeCity.row;
  invader.targetId = 'rome';
  invader.conquestMode = 'occupy';

  let gameOverEvent = null;
  gameState._eventBus.on('campaign:gameOver', (payload) => {
    gameOverEvent = payload;
  });

  // 2 Spieltage (20 Basis-Ticks) reichen für Belagerung und Eroberung von 10 HP Garnison
  advanceDays(2);

  assert.equal(romeCity.faction, 'etruscans', 'Rom wurde von den Etruskern erobert');
  assert.ok(gameState.gameOver, 'state.gameOver muss gesetzt sein');
  assert.equal(gameState.gameOver.reason, 'ROME_LOST');
  assert.equal(gameState.gameOver.conquerorFaction, 'etruscans');
  assert.ok(gameOverEvent, 'campaign:gameOver Event muss gefeuert worden sein');
  assert.equal(timeSystem.pauseStack.isPaused, true, 'Simulation muss nach Game Over pausiert sein');
  assert.ok(timeSystem.pauseStack.modalPauseCount >= 1, 'Pause muss über modalPauseCount++ erfolgen');
});
