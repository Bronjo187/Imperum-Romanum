// @ts-check

import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import {
  dispatchGroupAttackOrder,
  dispatchGroupCancelOrder,
  dispatchGroupMoveOrder,
  normalizeSelectionBox,
  selectUnitsInScreenBox,
} from '../src/units/unitSelection.js';
import { spawnStartFleet } from './helpers/startFleet.mjs';

function createHarness() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  gameState.factions.rome.armyUnlocked = true;
  gameState.factions.rome.research.levels.army = 1;
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid, autoSpawn: true });
  spawnStartFleet(unitsModule, mapGrid);
  const dispatcher = new CommandDispatcher({ unitsModule, eventBus });
  return { eventBus, timeSystem, gameState, mapGrid, unitsModule, dispatcher };
}

test('Schritt 8 (1): normalizeSelectionBox & selectUnitsInScreenBox in allen Ziehrichtungen inkl. Shift-Additiv', () => {
  // Ziehen von unten-rechts nach oben-links
  const box = normalizeSelectionBox(420, 360, 120, 140);
  assert.deepEqual(box, {
    left: 120,
    top: 140,
    right: 420,
    bottom: 360,
    width: 300,
    height: 220,
  });

  const projected = [
    { unitId: 5, x: 200, y: 200, inView: true },
    { unitId: 1, x: 420, y: 360, inView: true }, // exakt auf der Ecke -> enthalten
    { unitId: 2, x: 500, y: 200, inView: true }, // außerhalb
    { unitId: 3, x: 250, y: 250, inView: false }, // hinter Kamera -> ignoriert
  ];

  const picked = selectUnitsInScreenBox(projected, box);
  assert.deepEqual(picked, [1, 5]);

  // Additiv mit Shift behält bestehende Auswahl [2] bei und sortiert deterministisch
  const additive = selectUnitsInScreenBox(projected, box, {
    additive: true,
    currentIds: [2],
  });
  assert.deepEqual(additive, [1, 2, 5]);
});

test('Schritt 8 (2): Gruppen-Rechtsklick navigiert alle ausgewählten Einheiten gemeinsam über CommandDispatcher', () => {
  const { mapGrid, unitsModule, dispatcher } = createHarness();
  const rome = /** @type {any} */ (mapGrid.getCity('rome'));
  const ostiaPort = /** @type {any} */ (mapGrid.getPort('portusOstiae'));
  const syracusePort = /** @type {any} */ (mapGrid.getPort('portusSyracusae'));
  const barbPoi = /** @type {any} */ (mapGrid.getPoi('barbarianCamp'));

  // Zweite römische Legion & zweite Flotte spawnen
  const legion2 = unitsModule.spawnUnit({
    name: 'Legio II Augusta',
    faction: 'rome',
    type: 'legion',
    col: rome.col,
    row: rome.row,
  });
  const fleet2 = unitsModule.spawnUnit({
    name: 'Classis II Liburne',
    faction: 'rome',
    type: 'fleet',
    shipClass: 'liburna',
    col: ostiaPort.col,
    row: ostiaPort.row,
  });

  // Gemischte Rechteck-Auswahl: 2 Legionen (1, legion2) + 2 Flotten (2, fleet2)
  const mixedGroup = [1, 2, legion2.id, fleet2.id];

  // 1) Rechtsklick auf Landziel (Barbarenlager): beide Legionen marschieren, Flotten bleiben ungestört
  const landMove = dispatchGroupMoveOrder({
    unitIds: mixedGroup,
    unitsModule,
    dispatcher,
    targetCol: barbPoi.col,
    targetRow: barbPoi.row,
  });
  assert.equal(landMove.ok, true);
  assert.deepEqual(landMove.movedIds, [1, legion2.id]);
  assert.equal(landMove.total, 4);
  assert.equal(unitsModule.getUnitById(1)?.state, 'moving');
  assert.equal(legion2.state, 'moving');
  assert.equal(unitsModule.getUnitById(2)?.state, 'idle');

  // 2) Rechtsklick auf Seeziel ohne freie Fähren: beide Flotten segeln los, Legionen melden needsTransport
  const seaMoveNoFerry = dispatchGroupMoveOrder({
    unitIds: mixedGroup,
    unitsModule,
    dispatcher,
    targetCol: syracusePort.col,
    targetRow: syracusePort.row,
  });
  assert.equal(seaMoveNoFerry.ok, true);
  assert.deepEqual(seaMoveNoFerry.movedIds, [2, fleet2.id]);
  assert.equal(seaMoveNoFerry.needsTransportCount, 2);
  assert.equal(unitsModule.getUnitById(2)?.state, 'moving');
  assert.equal(fleet2.state, 'moving');

  // 3) Mit 2 freien Fähren im Pool: alle 4 (2 Legionen + 2 Flotten) nehmen Kurs aufs Meer!
  unitsModule.addTransports('rome', 2);
  const seaMoveWithFerries = dispatchGroupMoveOrder({
    unitIds: mixedGroup,
    unitsModule,
    dispatcher,
    targetCol: syracusePort.col,
    targetRow: syracusePort.row,
  });
  assert.equal(seaMoveWithFerries.ok, true);
  assert.equal(seaMoveWithFerries.movedIds.length, 4);

  // 4) Gruppen-Stopp (CANCEL_ORDER) stoppt alle 4 Einheiten sauber
  const stopped = dispatchGroupCancelOrder({ unitIds: mixedGroup, dispatcher });
  assert.equal(stopped, 4);
  for (const id of mixedGroup) {
    assert.equal(unitsModule.getUnitById(id)?.state, 'idle');
  }
});

test('Schritt 8 (3): Gruppen-Angriff befehligt alle ausgewählten Einheiten passender Domain', () => {
  const { mapGrid, unitsModule, dispatcher } = createHarness();
  const rome = /** @type {any} */ (mapGrid.getCity('rome'));
  const barbPoi = /** @type {any} */ (mapGrid.getPoi('barbarianCamp'));

  const legion2 = unitsModule.spawnUnit({
    name: 'Legio II Gallica',
    faction: 'rome',
    type: 'legion',
    col: rome.col,
    row: rome.row,
  });
  const enemyBarb = unitsModule.spawnUnit({
    name: 'Barbaren-Krieger',
    faction: 'barbarians',
    type: 'barbarian',
    col: barbPoi.col,
    row: barbPoi.row,
  });

  // Gemischte Auswahl [Legion 1, Flotte 2, Legion 2] greift Land-Gegner an -> beide Legionen greifen an
  const res = dispatchGroupAttackOrder({
    unitIds: [1, 2, legion2.id],
    unitsModule,
    dispatcher,
    targetUnitId: enemyBarb.id,
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.attackingIds, [1, legion2.id]);
  assert.equal(unitsModule.getUnitById(1)?.state, 'intercepting');
  assert.equal(legion2.state, 'intercepting');
  assert.equal(unitsModule.getUnitById(2)?.state, 'idle');
});
