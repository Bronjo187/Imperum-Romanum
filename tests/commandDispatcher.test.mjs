import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { CommandDispatcher, dispatchCommand } from '../src/core/commandDispatcher.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { geoToWorld } from '../src/map/italyGeography.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { spawnStartFleet } from './helpers/startFleet.mjs';

function createDispatcherHarness() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused: true });
  const gameState = new GameState({ timeSystem, eventBus });
  gameState.factions.rome.armyUnlocked = true;
  gameState.factions.rome.research.levels.army = 1;
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  spawnStartFleet(unitsModule, mapGrid);
  const dispatcher = new CommandDispatcher({ unitsModule, eventBus });
  return { eventBus, mapGrid, unitsModule, dispatcher };
}

test('CommandDispatcher: MOVE_UNIT gültig für Legion & Flottille (JSON-fähiger Befehl)', () => {
  const { eventBus, mapGrid, unitsModule } = createDispatcherHarness();
  const camp = mapGrid.getPoi('barbarianCamp');
  const syracuse = mapGrid.getPoi('syracusePort');

  let executedCount = 0;
  eventBus.on('command:executed', () => { executedCount += 1; });

  // JSON-Roundtrip beweist Multiplayer-Serialisierbarkeit
  const cmdLand = JSON.parse(
    JSON.stringify({
      type: 'MOVE_UNIT',
      faction: 'rome',
      unitId: 1,
      targetCol: camp.col,
      targetRow: camp.row,
    })
  );

  const resLand = dispatchCommand(cmdLand);
  assert.equal(resLand.ok, true);
  assert.equal(resLand.unitId, 1);
  assert.ok(resLand.pathLength > 10);
  assert.equal(unitsModule.getUnitById(1).state, 'moving');

  const resSea = dispatchCommand({
    type: 'MOVE_UNIT',
    faction: 'rome',
    unitId: 2,
    targetCol: syracuse.col,
    targetRow: syracuse.row,
  });
  assert.equal(resSea.ok, true);
  assert.equal(resSea.unitId, 2);
  assert.equal(unitsModule.getUnitById(2).state, 'moving');
  assert.equal(executedCount, 2);
});

test('CommandDispatcher: MOVE_UNIT ungültig (Gebirge, fremde Fraktion, fehlende Einheit)', () => {
  const { eventBus, mapGrid, unitsModule, dispatcher } = createDispatcherHarness();
  let rejectedCount = 0;
  eventBus.on('command:rejected', () => { rejectedCount += 1; });

  // 1) Unpassierbares Gebirge für Legion
  const [alpX, alpZ] = geoToWorld(9.5, 46.4);
  const alpTile = mapGrid.worldToGrid(alpX, alpZ);
  const resMountain = dispatcher.dispatch({
    type: 'MOVE_UNIT',
    faction: 'rome',
    unitId: 1,
    targetCol: alpTile.col,
    targetRow: alpTile.row,
  });
  assert.equal(resMountain.ok, false);
  assert.equal(resMountain.reason, 'impassable');
  assert.equal(unitsModule.getUnitById(1).state, 'idle');

  // 2) Falsche Fraktion (Multiplayer-Autorisierung)
  const camp = mapGrid.getPoi('barbarianCamp');
  const resFaction = dispatcher.dispatch({
    type: 'MOVE_UNIT',
    faction: 'carthage',
    unitId: 1,
    targetCol: camp.col,
    targetRow: camp.row,
  });
  assert.equal(resFaction.ok, false);
  assert.equal(resFaction.reason, 'unauthorized_faction');

  // 3) Unbekannte Einheit
  const resMissing = dispatcher.dispatch({
    type: 'MOVE_UNIT',
    faction: 'rome',
    unitId: 999,
    targetCol: camp.col,
    targetRow: camp.row,
  });
  assert.equal(resMissing.ok, false);
  assert.equal(resMissing.reason, 'not_found');

  assert.equal(rejectedCount, 3);
});

test('CommandDispatcher: CANCEL_ORDER bricht laufenden Marsch sauber ab', () => {
  const { mapGrid, unitsModule, dispatcher } = createDispatcherHarness();
  const camp = mapGrid.getPoi('barbarianCamp');

  const moveRes = dispatcher.dispatch({
    type: 'MOVE_UNIT',
    faction: 'rome',
    unitId: 1,
    targetCol: camp.col,
    targetRow: camp.row,
  });
  assert.equal(moveRes.ok, true);
  assert.equal(unitsModule.getUnitById(1).state, 'moving');

  // Fremde Fraktion darf nicht abbrechen
  const badCancel = dispatcher.dispatch({
    type: 'CANCEL_ORDER',
    faction: 'carthage',
    unitId: 1,
  });
  assert.equal(badCancel.ok, false);
  assert.equal(unitsModule.getUnitById(1).state, 'moving');

  // Gültiger Abbruch
  const okCancel = dispatcher.dispatch({
    type: 'CANCEL_ORDER',
    faction: 'rome',
    unitId: 1,
  });
  assert.equal(okCancel.ok, true);
  assert.equal(unitsModule.getUnitById(1).state, 'idle');
  assert.equal(unitsModule.getUnitById(1).path.length, 0);
});
