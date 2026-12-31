import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { Engine } from '../src/core/engine.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { geoToWorld } from '../src/map/italyGeography.js';
import {
  UnitsModule,
  issueMoveOrder,
  cancelOrder,
  getUnitById,
  getAllUnits,
  estimateEtaDays,
} from '../src/units/unitsModule.js';
import { spawnStartFleet } from './helpers/startFleet.mjs';

function createTestHarness({ startPaused = false, initialSpeedLevel = 1 } = {}) {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused, initialSpeedLevel });
  const engine = new Engine({ timeSystem, eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  gameState.factions.rome.armyUnlocked = true;
  gameState.factions.rome.research.levels.army = 1;
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  spawnStartFleet(unitsModule, mapGrid);

  engine.registerSimulationUpdater((dt) => unitsModule.updateSimulation(dt));

  return { eventBus, timeSystem, engine, gameState, mapGrid, unitsModule };
}

/**
 * Prüft jeden einzelnen Schritt eines Pfades auf Passierbarkeit, 8-Nachbarschaft
 * und striktes Verbot von Corner-Cutting.
 */
function assertPathValidAndNoCornerCutting(mapGrid, startTile, path, domain) {
  assert.ok(Array.isArray(path) && path.length > 0, `Pfad (${domain}) darf nicht leer sein`);

  let prevCol = startTile.col;
  let prevRow = startTile.row;

  for (let i = 0; i < path.length; i++) {
    const wp = path[i];
    assert.equal(
      mapGrid.isPassable(wp.col, wp.row, domain),
      true,
      `Pfad-Wegpunkt #${i} (${wp.col}, ${wp.row}) muss für "${domain}" passierbar sein`
    );

    const dc = wp.col - prevCol;
    const dr = wp.row - prevRow;
    assert.ok(
      Math.abs(dc) <= 1 && Math.abs(dr) <= 1 && (dc !== 0 || dr !== 0),
      `Schritt #${i} von (${prevCol},${prevRow}) nach (${wp.col},${wp.row}) ist kein gültiger 8-Wege-Schritt`
    );

    // Strikt kein Corner-Cutting bei diagonalem Schritt
    if (dc !== 0 && dr !== 0) {
      assert.equal(
        mapGrid.isPassable(prevCol + dc, prevRow, domain),
        true,
        `Corner-Cutting erkannt bei Schritt #${i}: (${prevCol + dc}, ${prevRow}) blockiert`
      );
      assert.equal(
        mapGrid.isPassable(prevCol, prevRow + dr, domain),
        true,
        `Corner-Cutting erkannt bei Schritt #${i}: (${prevCol}, ${prevRow + dr}) blockiert`
      );
    }

    prevCol = wp.col;
    prevRow = wp.row;
  }
}

test('Schritt 3A (1): Start-Spawns auf POIs "rome" und "ostiaPort" mit prevPos === currPos', () => {
  const { mapGrid, unitsModule } = createTestHarness();
  const units = unitsModule.getAllUnits();

  assert.equal(units.length, 2);
  assert.equal(getAllUnits().length, 2);

  const legion = unitsModule.getUnitById(1);
  const fleet = unitsModule.getUnitById(2);
  const rome = mapGrid.getPoi('rome');
  const ostia = mapGrid.getPoi('ostiaPort');

  assert.ok(legion);
  assert.ok(fleet);
  assert.equal(getUnitById(1), legion);
  assert.equal(getUnitById(2), fleet);

  assert.equal(legion.name, 'Legio I Italica');
  assert.equal(legion.faction, 'rome');
  assert.equal(legion.type, 'legion');
  assert.equal(legion.domain, 'land');
  assert.equal(legion.speedTilesPerDay, 4.0);
  assert.equal(legion.visionRadius, 6);
  assert.equal(legion.currentTile.col, rome.col);
  assert.equal(legion.currentTile.row, rome.row);
  assert.equal(legion.prevPos.x, legion.currPos.x);
  assert.equal(legion.prevPos.y, legion.currPos.y);
  assert.equal(legion.state, 'idle');
  assert.equal(legion.patrolRoute, null);
  assert.equal(mapGrid.isPassable(legion.currentTile.col, legion.currentTile.row, 'land'), true);

  assert.equal(fleet.name, 'Classis Tyrrhena');
  assert.equal(fleet.faction, 'rome');
  assert.equal(fleet.type, 'fleet');
  assert.equal(fleet.domain, 'sea');
  assert.equal(fleet.speedTilesPerDay, 6.0);
  assert.equal(fleet.visionRadius, 8);
  assert.equal(fleet.currentTile.col, ostia.col);
  assert.equal(fleet.currentTile.row, ostia.row);
  assert.equal(fleet.prevPos.x, fleet.currPos.x);
  assert.equal(fleet.prevPos.y, fleet.currPos.y);
  assert.equal(fleet.state, 'idle');
  assert.equal(fleet.patrolRoute, null);
  assert.equal(mapGrid.isPassable(fleet.currentTile.col, fleet.currentTile.row, 'sea'), true);
});

test('Schritt 3A (2): Land-Wegfindung Rom -> Barbarenlager (passierbar & kein Corner-Cutting)', () => {
  const { mapGrid, unitsModule } = createTestHarness();
  const legion = unitsModule.getUnitById(1);
  const startTile = { ...legion.currentTile };
  const camp = mapGrid.getPoi('barbarianCamp');

  const order = issueMoveOrder(legion.id, camp.col, camp.row);
  assert.equal(order.ok, true);
  assert.equal(legion.state, 'moving');
  assert.equal(legion.pathIndex, 0);
  assert.ok(order.pathLength > 15);
  assert.ok(order.etaDays > 5 && order.etaDays < 35, `Unerwartete ETA: ${order.etaDays} Tage`);
  assert.ok(Math.abs(estimateEtaDays(legion) - order.etaDays) < 1e-9);

  assertPathValidAndNoCornerCutting(mapGrid, startTile, legion.path, 'land');

  const lastWp = legion.path[legion.path.length - 1];
  assert.equal(lastWp.col, camp.col);
  assert.equal(lastWp.row, camp.row);

  // Abbruch-Hilfsfunktion prüfen
  assert.equal(cancelOrder(legion.id), true);
  assert.equal(legion.state, 'idle');
  assert.equal(legion.path.length, 0);
  assert.equal(estimateEtaDays(legion), 0);
});

test('Schritt 3A (3): Land-Ablehnung für Gebirge, Meer und isoliertes Sizilien ohne Status-Änderung', () => {
  const { mapGrid, unitsModule } = createTestHarness();
  const legion = unitsModule.getUnitById(1);
  const camp = mapGrid.getPoi('barbarianCamp');

  // Erst gültige Marschorder erteilen, um sicherzustellen, dass Ablehnungen sie NICHT überschreiben
  const validOrder = unitsModule.issueMoveOrder(legion.id, camp.col, camp.row);
  assert.equal(validOrder.ok, true);
  const savedPath = legion.path;
  const savedLen = legion.path.length;

  // 1) Hochgebirge (Alpen) -> impassable
  const [alpX, alpZ] = geoToWorld(9.5, 46.4);
  const alpTile = mapGrid.worldToGrid(alpX, alpZ);
  const mountainRes = unitsModule.issueMoveOrder(legion.id, alpTile.col, alpTile.row);
  assert.equal(mountainRes.ok, false);
  assert.equal(mountainRes.reason, 'impassable');

  // 2) Hafen von Syrakus (Meer-Tile) -> impassable
  const syracuse = mapGrid.getPoi('syracusePort');
  const seaRes = unitsModule.issueMoveOrder(legion.id, syracuse.col, syracuse.row);
  assert.equal(seaRes.ok, false);
  assert.equal(seaRes.reason, 'impassable');

  // 3) Land-Tile auf Sizilien ohne Landbrücke -> unreachable
  const [sicX, sicZ] = geoToWorld(13.8, 37.65);
  const sicTile = mapGrid.worldToGrid(sicX, sicZ);
  assert.equal(mapGrid.isPassable(sicTile.col, sicTile.row, 'land'), true);
  const sicilyRes = unitsModule.issueMoveOrder(legion.id, sicTile.col, sicTile.row);
  assert.equal(sicilyRes.ok, false);
  assert.equal(sicilyRes.reason, 'unreachable');

  // Bestehende Bewegung der Legion blieb komplett unberührt
  assert.equal(legion.state, 'moving');
  assert.equal(legion.path, savedPath);
  assert.equal(legion.path.length, savedLen);
});

test('Schritt 3A (4): See-Wegfindung Ostia -> Syrakus & Piratenbucht + Ablehnung von Land-Zielen', () => {
  const { mapGrid, unitsModule } = createTestHarness();
  const fleet = unitsModule.getUnitById(2);
  const ostia = mapGrid.getPoi('ostiaPort');
  const syracuse = mapGrid.getPoi('syracusePort');
  const pirateCove = mapGrid.getPoi('pirateCove');
  const rome = mapGrid.getPoi('rome');

  // Ostia -> Syrakus
  const toSyracuse = unitsModule.issueMoveOrder(fleet.id, syracuse.col, syracuse.row);
  assert.equal(toSyracuse.ok, true);
  assertPathValidAndNoCornerCutting(mapGrid, ostia, fleet.path, 'sea');
  assert.equal(fleet.path[fleet.path.length - 1].col, syracuse.col);
  assert.equal(fleet.path[fleet.path.length - 1].row, syracuse.row);

  // Ostia -> Piratenbucht
  const toPirates = unitsModule.issueMoveOrder(fleet.id, pirateCove.col, pirateCove.row);
  assert.equal(toPirates.ok, true);
  assertPathValidAndNoCornerCutting(mapGrid, ostia, fleet.path, 'sea');
  assert.equal(fleet.path[fleet.path.length - 1].col, pirateCove.col);
  assert.equal(fleet.path[fleet.path.length - 1].row, pirateCove.row);

  // Land-Ziel (Rom) wird sauber abgelehnt
  const savedPath = fleet.path;
  const toRome = unitsModule.issueMoveOrder(fleet.id, rome.col, rome.row);
  assert.equal(toRome.ok, false);
  assert.equal(toRome.reason, 'impassable');
  assert.equal(fleet.path, savedPath);
});

test('Schritt 3A (5): 400-Tick-Stresstest (40 Spieltage bei 4×) für Legion & Flottille', () => {
  const { timeSystem, engine, mapGrid, unitsModule, eventBus } = createTestHarness({
    startPaused: false,
    initialSpeedLevel: 3, // 4× Tempo
  });

  const legion = unitsModule.getUnitById(1);
  const fleet = unitsModule.getUnitById(2);
  const camp = mapGrid.getPoi('barbarianCamp');
  const syracuse = mapGrid.getPoi('syracusePort');

  assert.equal(unitsModule.issueMoveOrder(legion.id, camp.col, camp.row).ok, true);
  assert.equal(unitsModule.issueMoveOrder(fleet.id, syracuse.col, syracuse.row).ok, true);

  let ticksChecked = 0;
  let legionMovedTileCount = 0;
  let fleetMovedTileCount = 0;
  let lastLegionTile = `${legion.currentTile.col},${legion.currentTile.row}`;
  let lastFleetTile = `${fleet.currentTile.col},${fleet.currentTile.row}`;

  // Nach JEDEM einzelnen Basis-Tick prüfen (Listener wird nach UnitsModule registriert)
  eventBus.on('time:baseTick', () => {
    ticksChecked += 1;

    // 1) Keine Einheit darf jemals ein unpassierbares Tile betreten
    assert.equal(
      mapGrid.isPassable(legion.currentTile.col, legion.currentTile.row, 'land'),
      true,
      `Tick #${ticksChecked}: Legion auf unpassierbarem Tile (${legion.currentTile.col}, ${legion.currentTile.row})`
    );
    assert.equal(
      mapGrid.isPassable(fleet.currentTile.col, fleet.currentTile.row, 'sea'),
      true,
      `Tick #${ticksChecked}: Flottille auf unpassierbarem Tile (${fleet.currentTile.col}, ${fleet.currentTile.row})`
    );

    // 2) movedTile-Dirty-Flag muss exakt bei Tile-Wechsel feuern
    const curLegionTile = `${legion.currentTile.col},${legion.currentTile.row}`;
    const legionChanged = curLegionTile !== lastLegionTile;
    assert.equal(legion.movedTile, legionChanged, `Tick #${ticksChecked}: legion.movedTile inkonsistent`);
    if (legion.movedTile) legionMovedTileCount += 1;
    lastLegionTile = curLegionTile;

    const curFleetTile = `${fleet.currentTile.col},${fleet.currentTile.row}`;
    const fleetChanged = curFleetTile !== lastFleetTile;
    assert.equal(fleet.movedTile, fleetChanged, `Tick #${ticksChecked}: fleet.movedTile inkonsistent`);
    if (fleet.movedTile) fleetMovedTileCount += 1;
    lastFleetTile = curFleetTile;
  });

  // Exakt 400 Basis-Ticks = 40 Spieltage (bei 4× Tempo und BASE_TIME_SCALE = 0.7)
  while (ticksChecked < 400) {
    engine.step(0.025);
  }

  assert.equal(ticksChecked, 400);
  assert.equal(timeSystem.getSnapshot().ticks.base, 400);
  assert.equal(timeSystem.getSnapshot().ticks.day, 40);
  assert.ok(legionMovedTileCount > 20, `Legion hätte viele Tiles wechseln müssen (${legionMovedTileCount})`);
  assert.ok(fleetMovedTileCount > 20, `Flottille hätte viele Tiles wechseln müssen (${fleetMovedTileCount})`);

  // Beide Einheiten müssen ihr Ziel exakt erreicht haben und sauber auf 'idle' stehen
  assert.equal(legion.state, 'idle');
  assert.equal(legion.path.length, 0);
  assert.equal(legion.currentTile.col, camp.col);
  assert.equal(legion.currentTile.row, camp.row);
  assert.equal(legion.currPos.x, camp.col);
  assert.equal(legion.currPos.y, camp.row);

  assert.equal(fleet.state, 'idle');
  assert.equal(fleet.path.length, 0);
  assert.equal(fleet.currentTile.col, syracuse.col);
  assert.equal(fleet.currentTile.row, syracuse.row);
  assert.equal(fleet.currPos.x, syracuse.col);
  assert.equal(fleet.currPos.y, syracuse.row);
});

test('Schritt 3A (6): Pause-Sicherheit — 100 Updates bei isManualPaused=true verändern nichts', () => {
  const { timeSystem, engine, mapGrid, unitsModule, gameState } = createTestHarness({
    startPaused: true,
    initialSpeedLevel: 3,
  });

  const legion = unitsModule.getUnitById(1);
  const fleet = unitsModule.getUnitById(2);
  const camp = mapGrid.getPoi('barbarianCamp');
  const syracuse = mapGrid.getPoi('syracusePort');

  // Marschbefehle im Pausezustand erteilen (typisches pausierbares Echtzeit-Gameplay!)
  assert.equal(unitsModule.issueMoveOrder(legion.id, camp.col, camp.row).ok, true);
  assert.equal(unitsModule.issueMoveOrder(fleet.id, syracuse.col, syracuse.row).ok, true);

  const lPrevX = legion.prevPos.x;
  const lPrevY = legion.prevPos.y;
  const lCurrX = legion.currPos.x;
  const lCurrY = legion.currPos.y;
  const fPrevX = fleet.prevPos.x;
  const fPrevY = fleet.prevPos.y;
  const fCurrX = fleet.currPos.x;
  const fCurrY = fleet.currPos.y;

  assert.equal(timeSystem.pauseStack.isManualPaused, true);

  for (let i = 0; i < 100; i++) {
    const frame = engine.step(0.05);
    assert.equal(frame.gameDeltaTime, 0);
    assert.equal(frame.baseTicks, 0);
  }

  assert.equal(gameState.units.baseTicksProcessed, 0);
  assert.equal(legion.prevPos.x, lPrevX);
  assert.equal(legion.prevPos.y, lPrevY);
  assert.equal(legion.currPos.x, lCurrX);
  assert.equal(legion.currPos.y, lCurrY);
  assert.equal(legion.movedTile, false);

  assert.equal(fleet.prevPos.x, fPrevX);
  assert.equal(fleet.prevPos.y, fPrevY);
  assert.equal(fleet.currPos.x, fCurrX);
  assert.equal(fleet.currPos.y, fCurrY);
  assert.equal(fleet.movedTile, false);
});
