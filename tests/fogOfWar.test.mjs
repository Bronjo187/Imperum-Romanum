import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { Engine } from '../src/core/engine.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import {
  FOG_UNEXPLORED,
  FOG_EXPLORED,
  FOG_VISIBLE,
  FogOfWarModule,
  getFogState,
  isTileExplored,
  isTileVisible,
  isUnitVisibleToFaction,
  getFogStats,
  markFogDirty,
  getItalyCoastSeaDistance,
  ITALY_COAST_SEA_RADIUS,
} from '../src/fog/fogOfWar.js';

function createFogHarness({ startPaused = false, initialSpeedLevel = 1 } = {}) {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused, initialSpeedLevel });
  const engine = new Engine({ timeSystem, eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  gameState.factions.rome.armyUnlocked = true;
  gameState.factions.rome.research.levels.army = 1;
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  // Wichtig: NACH UnitsModule registrieren
  const fogOfWar = new FogOfWarModule({ gameState, mapGrid, unitsModule, eventBus });

  engine.registerSimulationUpdater((dt) => unitsModule.updateSimulation(dt));

  return { eventBus, timeSystem, engine, gameState, mapGrid, unitsModule, fogOfWar };
}

test('Schritt 4A (1): Fraktions-State & Initial-Sicht um Rom/Ostia vs. Alpen/Sizilien', () => {
  const { gameState, mapGrid } = createFogHarness();

  // Strikte Speicherung unter state.factions['rome'].fogOfWar als flaches Uint8Array
  assert.ok(gameState.factions.rome);
  const romeFog = gameState.factions.rome.fogOfWar;
  assert.ok(romeFog);
  assert.ok(romeFog.grid instanceof Uint8Array);
  assert.equal(romeFog.grid.length, mapGrid.cols * mapGrid.rows);

  const rome = mapGrid.getPoi('rome');
  const ostia = mapGrid.getPoi('ostiaPort');
  const camp = mapGrid.getPoi('barbarianCamp');
  const syracuse = mapGrid.getPoi('syracusePort');

  // Rund um Rom & Ostia: aktiv sichtbar (2)
  assert.equal(getFogState('rome', rome.col, rome.row), FOG_VISIBLE);
  assert.equal(getFogState('rome', ostia.col, ostia.row), FOG_VISIBLE);
  assert.equal(isTileVisible('rome', rome.col, rome.row), true);
  assert.equal(isTileExplored('rome', rome.col, rome.row), true);
  assert.equal(isTileVisible('rome', ostia.col - 4, ostia.row), true);

  // Italienische Halbinsel (inkl. Norditalien) initial erkundet (1); außerhalb (Syrakus) unerkundet (0)
  assert.equal(getFogState('rome', camp.col, camp.row), FOG_EXPLORED);
  assert.equal(getFogState('rome', syracuse.col, syracuse.row), FOG_UNEXPLORED);
  assert.equal(isTileExplored('rome', camp.col, camp.row), true);
  assert.equal(isTileVisible('rome', camp.col, camp.row), false);
  assert.equal(isTileVisible('rome', syracuse.col, syracuse.row), false);

  const stats = getFogStats('rome');
  assert.equal(stats.unexplored + stats.explored + stats.visible, stats.total);
  assert.ok(stats.explored > 0);
  assert.ok(stats.visible > 200);
  assert.equal(stats.updateCount, 0);
});

test('Schritt 4A (2): Erkundungs-Übergang (2 -> 1) beim Marschieren, niemals zurück auf 0', () => {
  const { engine, mapGrid, unitsModule } = createFogHarness({
    startPaused: false,
    initialSpeedLevel: 3, // 4× Tempo
  });

  const legion = unitsModule.getUnitById(1);
  const camp = mapGrid.getPoi('barbarianCamp');
  const initialStats = getFogStats('rome');

  assert.equal(unitsModule.issueMoveOrder(legion.id, camp.col, camp.row).ok, true);

  // 1) Erst ~40 Basis-Ticks marschieren und ein Zwischen-Tile merken (außerhalb Rom-Radius 9)
  let midTile = null;
  for (let frame = 0; frame < 15; frame++) {
    engine.step(0.1); // 4 Basis-Ticks pro Frame => 60 Basis-Ticks
    const rome = mapGrid.getPoi('rome');
    const distFromRome = Math.hypot(legion.currentTile.col - rome.col, legion.currentTile.row - rome.row);
    if (!midTile && distFromRome > 12) {
      midTile = { col: legion.currentTile.col, row: legion.currentTile.row };
      assert.equal(getFogState('rome', midTile.col, midTile.row), FOG_VISIBLE);
    }
  }
  assert.ok(midTile, 'Legion hätte sich mehr als 12 Tiles von Rom entfernen müssen');

  // 2) Weiter marschieren bis ins Barbarenlager, sodass midTile auch den Legion-Radius (6) verlässt
  for (let frame = 0; frame < 60; frame++) {
    engine.step(0.1);
  }

  // midTile muss jetzt von 2 auf 1 (FOG_EXPLORED) gefallen sein — niemals zurück auf 0!
  assert.equal(getFogState('rome', midTile.col, midTile.row), FOG_EXPLORED);
  assert.equal(isTileExplored('rome', midTile.col, midTile.row), true);
  assert.equal(isTileVisible('rome', midTile.col, midTile.row), false);

  // Das Ziel (Barbarenlager) ist jetzt aktiv sichtbar (2)
  assert.equal(getFogState('rome', camp.col, camp.row), FOG_VISIBLE);

  const afterStats = getFogStats('rome');
  assert.ok(afterStats.explored > 50, 'Verlassene Marsch-Tiles müssen FOG_EXPLORED sein');
  assert.ok(afterStats.exploredPercent > initialStats.exploredPercent);
  assert.ok(afterStats.updateCount > 20);
});

test('Schritt 4A (3): Dirty-Flag-Performance — 50 Basis-Ticks ohne Bewegung => 0 Fog-Updates', () => {
  const { engine, timeSystem } = createFogHarness({
    startPaused: false,
    initialSpeedLevel: 1,
  });

  const beforeUpdates = getFogStats('rome').updateCount;

  // 50 Basis-Ticks bei stehenden Einheiten (unabhängig von BASE_TIME_SCALE)
  while (timeSystem.getSnapshot().ticks.base < 50) {
    engine.step(0.1);
  }

  assert.equal(timeSystem.getSnapshot().ticks.base, 50);
  const afterUpdates = getFogStats('rome').updateCount;
  assert.equal(afterUpdates - beforeUpdates, 0, 'Ohne Bewegung darf updateCount nicht steigen');

  // Explizites fogDirty = true muss im nächsten Basis-Tick genau 1 Update auslösen
  markFogDirty('rome');
  while (timeSystem.getSnapshot().ticks.base < 51) {
    engine.step(0.1);
  }
  assert.equal(getFogStats('rome').updateCount, beforeUpdates + 1);

  // Danach ohne weitere Bewegung wieder 0 Updates
  while (timeSystem.getSnapshot().ticks.base < 61) {
    engine.step(0.1);
  }
  assert.equal(getFogStats('rome').updateCount, beforeUpdates + 1);
});

test('Schritt 4A (4): Feind-Sichtbarkeit (0/1 => false, 2 => true, eigene Einheit => immer true)', () => {
  const { engine, mapGrid, unitsModule } = createFogHarness({
    startPaused: false,
    initialSpeedLevel: 3,
  });

  const legion = unitsModule.getUnitById(1);
  const ostia = mapGrid.getPoi('ostiaPort');
  const syracuse = mapGrid.getPoi('syracusePort');
  const camp = mapGrid.getPoi('barbarianCamp');

  // Legion marschieren lassen, um garantiert ein FOG_EXPLORED (1) Tile zu erzeugen
  assert.equal(unitsModule.issueMoveOrder(legion.id, camp.col, camp.row).ok, true);
  let exploredSample = null;
  for (let f = 0; f < 80; f++) {
    engine.step(0.1);
    const rome = mapGrid.getPoi('rome');
    const dRome = Math.hypot(legion.currentTile.col - rome.col, legion.currentTile.row - rome.row);
    if (!exploredSample && dRome > 12) {
      exploredSample = { col: legion.currentTile.col, row: legion.currentTile.row };
    }
  }
  assert.ok(exploredSample);
  assert.equal(getFogState('rome', exploredSample.col, exploredSample.row), FOG_EXPLORED);

  // 1) Fremde Einheit auf FOG_UNEXPLORED (0) -> false
  const enemyUnexplored = {
    id: 101,
    faction: 'pirates',
    currentTile: { col: syracuse.col, row: syracuse.row },
  };
  assert.equal(getFogState('rome', syracuse.col, syracuse.row), FOG_UNEXPLORED);
  assert.equal(isUnitVisibleToFaction(enemyUnexplored, 'rome'), false);

  // 2) Fremde Einheit auf FOG_EXPLORED (1) -> false
  const enemyExplored = {
    id: 102,
    faction: 'pirates',
    currentTile: { col: exploredSample.col, row: exploredSample.row },
  };
  assert.equal(isUnitVisibleToFaction(enemyExplored, 'rome'), false);

  // 3) Fremde Einheit auf FOG_VISIBLE (2) -> true
  const enemyVisible = {
    id: 103,
    faction: 'pirates',
    currentTile: { col: ostia.col, row: ostia.row },
  };
  assert.equal(getFogState('rome', ostia.col, ostia.row), FOG_VISIBLE);
  assert.equal(isUnitVisibleToFaction(enemyVisible, 'rome'), true);

  // 4) Eigene Einheit -> immer true
  assert.equal(isUnitVisibleToFaction(legion, 'rome'), true);
});

test('Küstenmeer vor Italien ist bekannt, aber nicht beobachtet; ferne Küsten bleiben verdeckt', () => {
  const { mapGrid, fogOfWar } = createFogHarness();
  const distance = getItalyCoastSeaDistance(mapGrid);
  const fog = () => fogOfWar._getFactionFog('rome').grid;

  const check = () => {
    let hidden = null;
    for (let i = 0; i < distance.length; i++) {
      if (distance[i] > ITALY_COAST_SEA_RADIUS) continue;
      assert.notEqual(fog()[i], FOG_UNEXPLORED);
      if (fog()[i] === FOG_EXPLORED) hidden = { col: i % mapGrid.cols, row: Math.floor(i / mapGrid.cols) };
    }
    assert.ok(hidden);
    assert.equal(isUnitVisibleToFaction({ faction: 'pirates', currentTile: hidden }, 'rome'), false);
    for (const id of ['syracusePort', 'pirateCove']) {
      const poi = mapGrid.getPoi(id);
      assert.equal(getFogState('rome', poi.col, poi.row), FOG_UNEXPLORED, id);
    }
    const carthage = mapGrid.getCitiesByFaction('carthage')[0];
    assert.equal(getFogState('rome', carthage.col, carthage.row), FOG_UNEXPLORED);
  };

  check();
  fogOfWar.resetFactionFog('rome');
  check();
});
