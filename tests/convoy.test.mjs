import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { SHIP_CLASSES } from '../src/units/unitTypes.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import { dispatchGroupMoveOrder } from '../src/units/unitSelection.js';
import { spawnStartFleet } from './helpers/startFleet.mjs';

function createEnv() {
  const eventBus = new EventBus();
  const gameState = new GameState({ timeSystem: new TimeSystem({ eventBus }), eventBus });
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ mapGrid, gameState, eventBus });
  spawnStartFleet(unitsModule, mapGrid);
  const dispatcher = new CommandDispatcher({ unitsModule, eventBus, gameState });
  return { mapGrid, unitsModule, dispatcher };
}

/** Längste waagrechte Wasserstraße der Karte. */
function longestSeaRow(mapGrid) {
  let best = { len: 0, col: 0, row: 0 };
  for (let row = 0; row < mapGrid.rows; row++) {
    let len = 0;
    for (let col = 0; col < mapGrid.cols; col++) {
      len = mapGrid.isPassable(col, row, 'sea') ? len + 1 : 0;
      if (len > best.len) best = { len, col: col - len + 1, row };
    }
  }
  return best;
}

function place(unit, col, row) {
  unit.currentTile = { col, row };
  unit.currPos = { x: col, y: row };
  unit.prevPos = { x: col, y: row };
}

function ships(env, offset) {
  const sea = longestSeaRow(env.mapGrid);
  assert.ok(sea.len > 20);
  const fleet = env.unitsModule.getAllUnits().filter((u) => u.domain === 'sea' && u.faction === 'rome');
  assert.ok(fleet.length >= 1);
  const a = fleet[0];
  const b = env.unitsModule.spawnUnit({ name: 'Nachzügler', faction: 'rome', type: fleet[0].type, col: sea.col, row: sea.row, shipClass: 'quinquereme' });
  env.unitsModule.setFleetConfig(a.id, { shipClass: 'liburna' });
  place(a, sea.col + offset, sea.row);
  place(b, sea.col, sea.row);
  return { a, b, target: { col: sea.col + 20, row: sea.row } };
}

function order(env, units, target) {
  return dispatchGroupMoveOrder({
    unitIds: units.map((u) => u.id),
    unitsModule: env.unitsModule,
    dispatcher: env.dispatcher,
    targetCol: target.col,
    targetRow: target.row,
  });
}

test('Verband fährt mit dem Tempo des langsamsten Schiffs', () => {
  const env = createEnv();
  const { a, b, target } = ships(env, 0);
  assert.ok(order(env, [a, b], target).ok);
  for (let i = 0; i < 10; i++) env.unitsModule._onBaseTick();
  assert.ok(Math.abs(a.currPos.x - b.currPos.x) < 1e-6);
  assert.ok(Math.abs(a.convoySpeed - SHIP_CLASSES.quinquereme.speedTilesPerDay) < 1e-6);
});

test('Vorausfahrende warten, Einzelbefehl löst aus dem Verband', () => {
  const env = createEnv();
  const { a, b, target } = ships(env, 6);
  order(env, [a, b], target);
  const startA = a.currPos.x;
  env.unitsModule._onBaseTick();
  assert.equal(a.currPos.x, startA);
  env.unitsModule.issueMoveOrder(a.id, target.col, target.row);
  env.unitsModule._onBaseTick();
  assert.ok(a.currPos.x > startA);
});

test('Kriegsschiff und eingeschiffte Legion fahren gemeinsam im Fährentempo', () => {
  const env = createEnv();
  const { a, b, target } = ships(env, 0);
  const rome = env.mapGrid.getCity('rome');
  const legion = env.unitsModule.spawnUnit({ name: 'Legio', faction: 'rome', type: 'legion', col: rome.col, row: rome.row });
  place(legion, a.currPos.x, a.currPos.y);
  legion.isEmbarked = true;
  legion.embarkedTransports = 1;
  assert.equal(order(env, [a, b, legion], target).movedIds.length, 3);
  for (let i = 0; i < 10; i++) env.unitsModule._onBaseTick();
  assert.ok(Math.abs(a.currPos.x - legion.currPos.x) < 1e-6);
  assert.ok(Math.abs(a.convoySpeed - SHIP_CLASSES.transport.speedTilesPerDay) < 1e-6);
});
