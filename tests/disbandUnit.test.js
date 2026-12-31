import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import { computeMilitaryUpkeep } from '../src/gameplay/politicsModule.js';
import { getRomeGrainEconomy } from '../src/gameplay/buildingsModule.js';
import {
  unlockHero,
  assignHeroToUnit,
  getHeroUsedCommandWeight,
} from '../src/gameplay/heroesModule.js';
import { spawnStartFleet } from './helpers/startFleet.mjs';

function createTestHarness() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  gameState.factions.rome.armyUnlocked = true;
  gameState.factions.rome.research.levels.army = 1;
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid, autoSpawn: true });
  spawnStartFleet(unitsModule, mapGrid);
  const dispatcher = new CommandDispatcher({ unitsModule, eventBus });
  gameState.factions.rome.fogOfWar = { fogDirty: false };
  return { eventBus, timeSystem, gameState, mapGrid, unitsModule, dispatcher };
}

test('DISBAND_UNIT: Land-Einheit & Flottille auflösen senkt Gold-/Getreide-Unterhalt ohne Verluste oder Senats-/Volks-Malus', () => {
  const { gameState, unitsModule, dispatcher } = createTestHarness();
  const rome = gameState.factions.rome;

  const legion = unitsModule.getUnitById(1);
  const fleet = unitsModule.getUnitById(2);
  assert.ok(legion && legion.domain === 'land', 'Start-Legion vorhanden');
  assert.ok(fleet && fleet.domain === 'sea', 'Start-Flottille vorhanden');

  const initialSenate = rome.senate;
  const initialPeople = rome.people;
  const initialLost = rome.stats.romanUnitsLost || 0;

  const upkeepBefore = computeMilitaryUpkeep(gameState, 'rome');
  const grainBefore = getRomeGrainEconomy(gameState);

  // 1) Land-Einheit auflösen
  gameState.units.selectedUnitId = legion.id;
  const resLand = dispatcher.dispatch({
    type: 'DISBAND_UNIT',
    faction: 'rome',
    unitId: legion.id,
  });
  assert.equal(resLand.ok, true);
  assert.equal(unitsModule.getUnitById(legion.id), null, 'Legion wurde entfernt');
  assert.equal(gameState.units.selectedUnitId, null, 'Auswahl wurde aufgehoben');
  assert.equal(rome.fogOfWar.fogDirty, true, 'fogDirty wurde gesetzt');

  const upkeepAfterLand = computeMilitaryUpkeep(gameState, 'rome');
  const grainAfterLand = getRomeGrainEconomy(gameState);
  assert.ok(upkeepAfterLand < upkeepBefore, 'Gold-Unterhalt sinkt nach Land-Auflösung');
  assert.ok(grainAfterLand.armyConsumption < grainBefore.armyConsumption, 'Getreide-Unterhalt sinkt nach Land-Auflösung');
  assert.ok(grainAfterLand.netPerDay > grainBefore.netPerDay, 'Getreide-Nettobilanz steigt nach Land-Auflösung');

  // 2) Flottille auflösen
  rome.fogOfWar.fogDirty = false;
  const resSea = dispatcher.dispatch({
    type: 'DISBAND_UNIT',
    faction: 'rome',
    unitId: fleet.id,
  });
  assert.equal(resSea.ok, true);
  assert.equal(unitsModule.getUnitById(fleet.id), null, 'Flottille wurde entfernt');
  assert.equal(rome.fogOfWar.fogDirty, true, 'fogDirty wurde erneut gesetzt');

  const upkeepAfterSea = computeMilitaryUpkeep(gameState, 'rome');
  assert.ok(upkeepAfterSea < upkeepAfterLand, 'Gold-Unterhalt sinkt nach Flottillen-Auflösung');
  assert.equal(upkeepAfterSea, 0, 'Ohne Einheiten ist Gold-Unterhalt 0');

  // Kein Verlustzähler, kein Senats- oder Volks-Malus
  assert.equal(rome.stats.romanUnitsLost || 0, initialLost, 'romanUnitsLost bleibt unverändert');
  assert.equal(rome.senate, initialSenate, 'Senat bleibt unverändert');
  assert.equal(rome.people, initialPeople, 'Volk bleibt unverändert');
});

test('DISBAND_UNIT: Zuweisung bei einem Kriegshelden (heroId) wird sauber entfernt', () => {
  const { gameState, unitsModule, dispatcher } = createTestHarness();
  const legion = unitsModule.getUnitById(1);
  assert.ok(legion);

  unlockHero(gameState, 'scipio_africanus', 0, 'rome');
  const assignRes = assignHeroToUnit(gameState, 'scipio_africanus', legion.id, 'rome');
  assert.equal(assignRes.ok, true);
  assert.equal(legion.heroId, 'scipio_africanus');
  assert.ok(getHeroUsedCommandWeight(gameState, 'scipio_africanus', 'rome') > 0);

  const res = dispatcher.dispatch({
    type: 'DISBAND_UNIT',
    faction: 'rome',
    unitId: legion.id,
  });
  assert.equal(res.ok, true);

  const hero = gameState.factions.rome.heroes.scipio_africanus;
  assert.deepEqual(hero.assignedUnitIds, [], 'Keine tote Unit-ID mehr beim Kriegshelden');
  assert.equal(getHeroUsedCommandWeight(gameState, 'scipio_africanus', 'rome'), 0, 'Kommando-Gewicht ist wieder 0');
});

test('DISBAND_UNIT: Auflösen im aktiven Gefecht wird sauber abgelehnt', () => {
  const { unitsModule, dispatcher } = createTestHarness();
  const legion = unitsModule.getUnitById(1);
  assert.ok(legion);

  legion.combatState = 'fighting';
  const res = dispatcher.dispatch({
    type: 'DISBAND_UNIT',
    faction: 'rome',
    unitId: legion.id,
  });

  assert.equal(res.ok, false);
  assert.equal(res.reason, 'Im Gefecht nicht auflösbar');
  assert.ok(unitsModule.getUnitById(legion.id), 'Einheit im Gefecht bleibt aktiv');
});
