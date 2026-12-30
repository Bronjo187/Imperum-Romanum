import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import { createSave, applySave, decodeGraph, saveBlockedReason } from '../src/core/saveGame.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule } from '../src/gameplay/campaignModule.js';
import { PoliticsModule } from '../src/gameplay/politicsModule.js';
import { RecruitmentModule } from '../src/gameplay/recruitmentModule.js';
import { ResearchModule } from '../src/gameplay/researchModule.js';
import { FogOfWarModule } from '../src/fog/fogOfWar.js';

/** Verdrahtung wie in src/main.js, ohne Darstellung. */
function createGame(seed) {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  const prng = new SeededPRNG(seed, gameState);
  const mapGrid = new MapGrid({ prng, dynamicSpawns: true });
  gameState.map.cities = mapGrid.cities;
  gameState.map.ports = mapGrid.ports;
  gameState.map.pois = mapGrid.pois;
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  const campaignModule = new CampaignModule({ gameState, mapGrid, unitsModule, eventBus, prng });
  const fogOfWar = new FogOfWarModule({ gameState, mapGrid, unitsModule, eventBus });
  campaignModule.setFogOfWar(fogOfWar);
  const politicsModule = new PoliticsModule({ gameState, timeSystem, eventBus, prng, unitsModule, mapGrid });
  const recruitmentModule = new RecruitmentModule({ gameState, mapGrid, unitsModule, eventBus });
  const researchModule = new ResearchModule({ gameState, eventBus, mapGrid });
  new CommandDispatcher({
    unitsModule, politicsModule, recruitmentModule, campaignModule, researchModule, eventBus,
  });

  /** Spielt Tage durch; Entscheidungs-Fenster werden sofort geschlossen. */
  const run = (days) => {
    timeSystem.pauseStack.setManualPaused(false);
    for (let i = 0; i < days * 10; i++) {
      timeSystem.pauseStack.clearModalPauses();
      unitsModule.updateSimulation(0.1);
      timeSystem.advance(0.1 / 0.7);
    }
    timeSystem.pauseStack.clearModalPauses();
  };

  return {
    seed, gameState, timeSystem, prng, mapGrid, unitsModule, campaignModule,
    recruitmentModule, researchModule, politicsModule, fogOfWar, run,
  };
}

/** Vergleichbarer Zustand ohne Protokoll und reine Anzeigezähler des Nebels. */
const snapshot = (game) => {
  const state = decodeGraph(createSave(game).state);
  delete state.gameState.eventLog;
  delete state.gameState._nextLogId;
  for (const faction of Object.values(state.gameState.factions)) {
    if (!faction.fogOfWar) continue;
    delete faction.fogOfWar.fogDirty;
    delete faction.fogOfWar.version;
    delete faction.fogOfWar.updateCount;
  }
  return state;
};

test('Laden setzt den Spielstand so fort, als wäre nie gespeichert worden', () => {
  const original = createGame(4711);
  original.run(200);
  const text = JSON.stringify(createSave(original));
  const packed = gzipSync(text).length * (4 / 3);
  assert.ok(packed < 2_000_000, `Spielstand zu groß: ${packed} (roh ${text.length})`);

  const loaded = createGame(4711);
  applySave(loaded, JSON.parse(text));
  assert.deepStrictEqual(snapshot(loaded), snapshot(original));
  assert.equal(loaded.gameState.units.entities, loaded.unitsModule._units);
  assert.equal(loaded.gameState.map.cities, loaded.mapGrid.cities);

  original.run(200);
  loaded.run(200);
  assert.deepStrictEqual(snapshot(loaded), snapshot(original));
});

test('Verlegtes Barbaren-Lager und Sonderwerte überstehen das Speichern', () => {
  const original = createGame(12);
  const camp = original.mapGrid.cities.barbarianCamp;
  assert.ok(original.mapGrid.relocateBarbarianCamp(camp.col + 1, camp.row, 'north'));
  original.gameState.factions.rome.treasury = 1234;

  const loaded = createGame(12);
  applySave(loaded, JSON.parse(JSON.stringify(createSave(original))));
  assert.equal(loaded.mapGrid.pois.barbarianCamp.col, original.mapGrid.pois.barbarianCamp.col);
  assert.equal(loaded.mapGrid.cities.barbarianCamp.col, original.mapGrid.cities.barbarianCamp.col);
  assert.equal(loaded.gameState.factions.rome.treasury, 1234);
});

test('Kein Speichern bei offener Entscheidung, keine fremde Version', () => {
  const game = createGame(1);
  assert.equal(saveBlockedReason(game), null);
  game.timeSystem.pauseStack.pushModalPause('Krise');
  assert.ok(saveBlockedReason(game));
  assert.throws(() => applySave(game, { version: 99 }));
});
