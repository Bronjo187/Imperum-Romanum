import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { Engine } from '../src/core/engine.js';
import { CommandDispatcher, dispatchCommand } from '../src/core/commandDispatcher.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { geoToWorld } from '../src/map/italyGeography.js';
import { SHIP_CLASSES } from '../src/units/unitTypes.js';
import {
  computePatrolTileBudget,
  computePatrolZone,
  isTileInPatrolZone,
} from '../src/units/patrolZone.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { spawnStartFleet } from './helpers/startFleet.mjs';

function createPatrolHarness({ startPaused = false, initialSpeedLevel = 1 } = {}) {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused, initialSpeedLevel });
  const engine = new Engine({ timeSystem, eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  gameState.factions.rome.armyUnlocked = true;
  gameState.factions.rome.research.levels.army = 1;
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  spawnStartFleet(unitsModule, mapGrid);
  const dispatcher = new CommandDispatcher({ unitsModule, eventBus });

  engine.registerSimulationUpdater((dt) => unitsModule.updateSimulation(dt));
  return { eventBus, timeSystem, engine, gameState, mapGrid, unitsModule, dispatcher };
}

function measureZoneDiameter(tiles) {
  let maxDistSq = 0;
  for (let i = 0; i < tiles.length; i++) {
    for (let j = i + 1; j < tiles.length; j++) {
      const dc = tiles[i].col - tiles[j].col;
      const dr = tiles[i].row - tiles[j].row;
      const dSq = dc * dc + dr * dr;
      if (dSq > maxDistSq) maxDistSq = dSq;
    }
  }
  return Math.sqrt(maxDistSq);
}

test('Schritt 3C-1 (1): Schiffsklassen & Budget-Skalierung (computePatrolTileBudget)', () => {
  assert.equal(SHIP_CLASSES.liburna.basePatrolTiles, 70);
  assert.equal(SHIP_CLASSES.trireme.basePatrolTiles, 50);
  assert.equal(SHIP_CLASSES.quinquereme.basePatrolTiles, 35);

  assert.equal(computePatrolTileBudget('trireme', 1), 50);
  assert.equal(computePatrolTileBudget('trireme', 2), 65);
  assert.ok(computePatrolTileBudget('trireme', 4) > computePatrolTileBudget('trireme', 2));
  assert.ok(computePatrolTileBudget('trireme', 9) > computePatrolTileBudget('trireme', 4));

  // Abnehmender Grenzertrag: Schritt 1->2 (+15) > Schritt 3->4
  const gain1to2 = computePatrolTileBudget('trireme', 2) - computePatrolTileBudget('trireme', 1);
  const gain3to4 = computePatrolTileBudget('trireme', 4) - computePatrolTileBudget('trireme', 3);
  assert.ok(gain1to2 > gain3to4, `Grenzertrag sollte abnehmen (${gain1to2} vs ${gain3to4})`);

  // Rangfolge der Schiffsklassen
  assert.ok(computePatrolTileBudget('liburna', 1) > computePatrolTileBudget('trireme', 1));
  assert.ok(computePatrolTileBudget('trireme', 1) > computePatrolTileBudget('quinquereme', 1));
});

test('Schritt 3C-1 (2): Offenes Meer vs. Küste (BFS-Ausgleich & Determinismus)', () => {
  const mapGrid = new MapGrid();
  const budget = 50;

  // A) Offenes Tyrrhenisches Meer
  const [openX, openZ] = geoToWorld(11.6, 39.8);
  const openCenter = mapGrid.worldToGrid(openX, openZ);
  const openRes = computePatrolZone(mapGrid, openCenter.col, openCenter.row, budget);
  assert.equal(openRes.ok, true);
  assert.equal(openRes.zone.tiles.length, budget);
  assert.equal(openRes.zone.tileKeys.size, budget);
  assert.ok(openRes.zone.waypoints.length >= 3 && openRes.zone.waypoints.length <= 4);

  for (const tile of openRes.zone.tiles) {
    assert.equal(mapGrid.isPassable(tile.col, tile.row, 'sea'), true);
    assert.equal(openRes.zone.tileKeys.has(`${tile.col},${tile.row}`), true);
  }

  // B) Direkt an der Küste (Hafen von Ostia)
  const ostia = mapGrid.getPoi('ostiaPort');
  const coastRes = computePatrolZone(mapGrid, ostia.col, ostia.row, budget);
  assert.equal(coastRes.ok, true);
  assert.equal(coastRes.zone.tiles.length, budget);
  assert.equal(coastRes.zone.tileKeys.size, budget);
  assert.ok(coastRes.zone.waypoints.length >= 3 && coastRes.zone.waypoints.length <= 4);

  for (const tile of coastRes.zone.tiles) {
    assert.equal(
      mapGrid.isPassable(tile.col, tile.row, 'sea'),
      true,
      `Küsten-Patrouillen-Tile (${tile.col}, ${tile.row}) darf kein Land sein`
    );
  }

  // Küstenzone muss sich spürbar weiter strecken als die runde Hochsee-Zone bei gleichem Budget
  const openDiameter = measureZoneDiameter(openRes.zone.tiles);
  const coastDiameter = measureZoneDiameter(coastRes.zone.tiles);
  assert.ok(
    coastDiameter > openDiameter,
    `Küstenzone sollte sich entlang der Küste ausdehnen (Küste=${coastDiameter.toFixed(2)} vs Meer=${openDiameter.toFixed(2)})`
  );

  // Determinismus: zweiter Aufruf liefert bitgenau dieselben Tiles und Wegpunkte
  const coastRes2 = computePatrolZone(mapGrid, ostia.col, ostia.row, budget);
  assert.deepEqual(coastRes2.zone.tiles, coastRes.zone.tiles);
  assert.deepEqual(coastRes2.zone.waypoints, coastRes.zone.waypoints);
});

test('Schritt 3C-1 (3): Ungültiges Zentrum (Land-Tile) und Land-Einheit sauber abgelehnt', () => {
  const { mapGrid, unitsModule } = createPatrolHarness();
  const rome = mapGrid.getPoi('rome');
  const ostia = mapGrid.getPoi('ostiaPort');

  // Direkter Aufruf von computePatrolZone auf Land-Tile -> impassable
  const directRes = computePatrolZone(mapGrid, rome.col, rome.row, 50);
  assert.equal(directRes.ok, false);
  assert.equal(directRes.reason, 'impassable');

  // SET_PATROL_ZONE für Flottille auf Land-Tile -> impassable
  const fleetOnLand = dispatchCommand({
    type: 'SET_PATROL_ZONE',
    faction: 'rome',
    unitId: 2,
    centerCol: rome.col,
    centerRow: rome.row,
  });
  assert.equal(fleetOnLand.ok, false);
  assert.equal(fleetOnLand.reason, 'impassable');
  assert.equal(unitsModule.getUnitById(2).state, 'idle');
  assert.equal(unitsModule.getUnitById(2).patrolZone, null);

  // SET_PATROL_ZONE für Legion (Land-Einheit) -> invalid_domain
  const legionPatrol = dispatchCommand({
    type: 'SET_PATROL_ZONE',
    faction: 'rome',
    unitId: 1,
    centerCol: ostia.col,
    centerRow: ostia.row,
  });
  assert.equal(legionPatrol.ok, false);
  assert.equal(legionPatrol.reason, 'invalid_domain');
  assert.equal(unitsModule.getUnitById(1).state, 'idle');
});

test('Schritt 3C-1 (4): SET_PATROL_ZONE, 300-Tick-Patrouille, isTileInPatrolZone & CANCEL_ORDER', () => {
  const { engine, mapGrid, unitsModule, eventBus } = createPatrolHarness({
    startPaused: false,
    initialSpeedLevel: 3, // 4× Tempo -> 75 Frames à 0.1s = 300 Basis-Ticks (30 Spieltage)
  });

  const fleet = unitsModule.getUnitById(2);
  const ostia = mapGrid.getPoi('ostiaPort');
  const rome = mapGrid.getPoi('rome');
  const pirateCove = mapGrid.getPoi('pirateCove');

  assert.equal(fleet.shipClass, 'trireme');
  assert.equal(fleet.shipCount, 1);

  const cmdRes = dispatchCommand({
    type: 'SET_PATROL_ZONE',
    faction: 'rome',
    unitId: fleet.id,
    centerCol: ostia.col,
    centerRow: ostia.row,
  });

  assert.equal(cmdRes.ok, true);
  assert.equal(cmdRes.tileBudget, 50);
  assert.equal(cmdRes.tileCount, 50);
  assert.equal(fleet.state, 'patrolling');
  assert.ok(fleet.patrolZone);

  // O(1) Zonen-Lookup prüfen
  assert.equal(isTileInPatrolZone(fleet, ostia.col, ostia.row), true);
  assert.equal(isTileInPatrolZone(fleet, rome.col, rome.row), false);

  const visitedWaypoints = new Set([fleet.patrolZone.waypointIndex]);
  let ticks = 0;

  eventBus.on('time:baseTick', () => {
    ticks += 1;
    assert.equal(
      mapGrid.isPassable(fleet.currentTile.col, fleet.currentTile.row, 'sea'),
      true,
      `Tick #${ticks}: Flottille hat Land betreten (${fleet.currentTile.col}, ${fleet.currentTile.row})`
    );
    if (fleet.patrolZone) {
      visitedWaypoints.add(fleet.patrolZone.waypointIndex);
    }
  });

  // Exakt 300 Basis-Ticks simulieren (bei 4× Tempo und BASE_TIME_SCALE = 0.7)
  while (ticks < 300) {
    engine.step(0.025);
  }

  assert.equal(ticks, 300);
  assert.equal(fleet.state, 'patrolling');
  assert.ok(
    visitedWaypoints.size >= 3,
    `Flottille hätte mehrere Patrouillen-Wegpunkte durchlaufen müssen (erreicht: ${visitedWaypoints.size})`
  );

  // MOVE_UNIT beendet Patrouille und löscht patrolZone
  const moveRes = dispatchCommand({
    type: 'MOVE_UNIT',
    faction: 'rome',
    unitId: fleet.id,
    targetCol: pirateCove.col,
    targetRow: pirateCove.row,
  });
  assert.equal(moveRes.ok, true);
  assert.equal(fleet.state, 'moving');
  assert.equal(fleet.patrolZone, null);

  // Wieder Patrouille aktivieren, dann per CANCEL_ORDER abbrechen
  assert.equal(
    dispatchCommand({
      type: 'SET_PATROL_ZONE',
      faction: 'rome',
      unitId: fleet.id,
      centerCol: ostia.col,
      centerRow: ostia.row,
    }).ok,
    true
  );
  assert.equal(fleet.state, 'patrolling');
  assert.ok(fleet.patrolZone);

  const cancelRes = dispatchCommand({
    type: 'CANCEL_ORDER',
    faction: 'rome',
    unitId: fleet.id,
  });
  assert.equal(cancelRes.ok, true);
  assert.equal(fleet.state, 'idle');
  assert.equal(fleet.patrolZone, null);
  assert.equal(fleet.path.length, 0);
  assert.equal(isTileInPatrolZone(fleet, ostia.col, ostia.row), false);
});
