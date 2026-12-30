import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/eventBus.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { TERRAIN_ID } from '../src/map/terrainTypes.js';
import { getDiplomacyRelation } from '../src/gameplay/diplomacyModule.js';
import { updateHannibal, HANNIBAL_CONFIG, HANNIBAL_EXIT } from '../src/gameplay/hannibal.js';

function setup() {
  const eventBus = new EventBus();
  const gameState = new GameState({ timeSystem: new TimeSystem(eventBus), eventBus });
  const mapGrid = new MapGrid();
  gameState.map.cities = mapGrid.cities;
  const unitsModule = new UnitsModule({ gameState, mapGrid, eventBus, spawnDefaults: false });
  gameState.campaign.italyUnified = true;
  const rel = getDiplomacyRelation(gameState, 'carthage', 'rome');
  rel.status = 'war';
  const run = (tick) => updateHannibal({ gameState, mapGrid, unitsModule, eventBus, tick });
  const army = () => unitsModule.getUnitById(gameState.campaign.hannibal?.unitId);
  return { gameState, mapGrid, unitsModule, rel, run, army };
}

test('Hannibal kommt erst nach Vorwarnung, nur im Krieg und in Akt II', () => {
  const { gameState, run, army, rel } = setup();
  gameState.campaign.italyUnified = false;
  run(10);
  assert.equal(gameState.campaign.hannibal ?? null, null);
  gameState.campaign.italyUnified = true;
  run(20);
  assert.equal(army(), null);
  run(20 + HANNIBAL_CONFIG.WARNING_TICKS);
  assert.equal(army().hp, HANNIBAL_CONFIG.MAX_HP);
  rel.status = 'truce';
  run(400);
  assert.equal(army(), null);
  assert.equal(gameState.campaign.hannibal.done, true);
});

test('Das Heer zieht über den Pass nach Norditalien und verliert dabei HP', () => {
  const { mapGrid, unitsModule, run, army } = setup();
  run(10);
  const due = 10 + HANNIBAL_CONFIG.WARNING_TICKS;
  run(due);
  run(due + 10);
  const unit = army();
  const pass = unit.path.filter((w) => mapGrid.terrain[mapGrid.index(w.col, w.row)] === TERRAIN_ID.MOUNTAIN_PASS);
  assert.ok(pass.length > 0, 'Weg führt über den Pass');
  for (let tick = due + 11; tick < due + 2000 && !(unit.currentTile.col === HANNIBAL_EXIT.col && unit.currentTile.row === HANNIBAL_EXIT.row); tick++) {
    unitsModule._onBaseTick();
    run(tick);
  }
  assert.equal(mapGrid.isItalyPeninsula[mapGrid.index(unit.currentTile.col, unit.currentTile.row)], 1);
  assert.ok(unit.hp < unit.maxHp);
  assert.ok(unit.hp >= Math.ceil(unit.maxHp * HANNIBAL_CONFIG.MIN_HP_RATIO));
});
