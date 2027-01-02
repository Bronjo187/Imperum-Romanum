import { getRomeGrainEconomy } from '../src/gameplay/buildingsModule.js';
import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule } from '../src/gameplay/campaignModule.js';
import { FogOfWarModule, FOG_VISIBLE } from '../src/fog/fogOfWar.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import { ensureCuriaPolitics } from '../src/gameplay/politicsModule.js';
import { spawnStartFleet } from './helpers/startFleet.mjs';

function createEnv() {
  const eventBus = new EventBus();
  const gameState = new GameState({ timeSystem: new TimeSystem({ eventBus }), eventBus });
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ mapGrid, gameState, eventBus });
  spawnStartFleet(unitsModule, mapGrid);
  const campaign = new CampaignModule({
    gameState, mapGrid, unitsModule, eventBus, prng: new SeededPRNG(7, gameState),
    spawnCaravan: false, spawnPirate: false, spawnBarbarian: false, spawnCarthage: false,
  });
  const fog = new FogOfWarModule({ gameState, mapGrid, unitsModule, eventBus });
  campaign.setFogOfWar(fog);
  const dispatcher = new CommandDispatcher({ unitsModule, eventBus, gameState });
  return { eventBus, gameState, mapGrid, unitsModule, campaign, fog, dispatcher };
}

test('Ohne Städte hört eine Fraktion auf zu existieren', () => {
  const env = createEnv();
  const cities = env.mapGrid.getAllCities().filter((c) => c.faction === 'carthage');
  for (const city of cities) env.campaign._setCityOwnership(city, 'rome');
  env.campaign._checkEliminatedFactions(1);
  assert.equal(env.gameState.factions.carthage.dissolved, true);
  assert.ok(!env.unitsModule.getAllUnits().some((u) => u.faction === 'carthage'));
  env.campaign._setCityOwnership(cities[0], 'carthage');
  assert.equal(cities[0].faction, 'neutral');
});

test('Eigenes Reichsgebiet liegt ohne Kriegsnebel', () => {
  const env = createEnv();
  env.campaign._setCityOwnership(env.mapGrid.getCity('carthage'), 'rome');
  env.fog.recomputeFog('rome');
  const territory = env.gameState.map.territory;
  const code = territory.factionIds.indexOf('rome') + 1;
  let owned = 0;
  territory.ownerGrid.forEach((c, i) => {
    if (c !== code) return;
    owned++;
    assert.equal(env.gameState.factions.rome.fogOfWar.grid[i], FOG_VISIBLE);
  });
  assert.ok(owned > 0);
});

test('Küstensteuern und Ernte kommen auf einer Versorgungsfähre in Rom an', () => {
  const env = createEnv();
  const utica = env.mapGrid.getCity('utica');
  env.campaign._setCityOwnership(utica, 'rome');
  utica.occupied = true;
  utica.pendingTradeGold = 40;
  utica.tradeDays = 10;
  utica.pendingTradeGrain = 12;
  env.gameState.factions.rome.grain = 50;
  env.campaign._dispatchGoldShips();
  const ship = env.unitsModule.getAllUnits().find((u) => u.cargoGold === 40);
  assert.ok(ship && ship.state === 'moving');
  const ostia = env.mapGrid.getPoi('ostiaPort');
  ship.currPos = { x: ostia.col, y: ostia.row };
  const politics = ensureCuriaPolitics(env.gameState.factions.rome);
  const before = politics.treasury;
  env.campaign._checkGoldShips(1);
  assert.equal(politics.treasury, before + 40);
  assert.equal(env.gameState.factions.rome.grain, 62);
  assert.equal(env.unitsModule.getUnitById(ship.id), null);
});

test('Ernte ferner Küstenstädte zählt erst bei Ankunft der Fähre', () => {
  const env = createEnv();
  const utica = env.mapGrid.getCity('utica');
  env.campaign._setCityOwnership(utica, 'rome');
  utica.occupied = true;
  utica.buildings = { ...utica.buildings, villa_rustica: 1 };
  env.campaign._onDayTick(10);
  const eco = getRomeGrainEconomy(env.gameState, env.mapGrid);
  assert.equal(eco.shippedProduction, 4);
  const underway = env.unitsModule.getAllUnits().reduce((sum, u) => sum + (u.cargoGrain || 0), 0);
  assert.equal((utica.pendingTradeGrain || 0) + underway, 4);
});

test('Verband patrouilliert gemeinsam mit gleichem Tempo', () => {
  const env = createEnv();
  const a = env.unitsModule.getAllUnits().find((u) => u.domain === 'sea' && u.faction === 'rome');
  const b = env.unitsModule.spawnUnit({
    name: 'Zweite Flotte', faction: 'rome', type: a.type, col: a.currentTile.col, row: a.currentTile.row,
  });
  env.unitsModule.setFleetConfig(b.id, { shipClass: 'quinquereme' });
  const res = env.dispatcher.dispatch({
    type: 'SET_PATROL_ZONE', faction: 'rome', unitId: a.id, followerIds: [b.id],
    centerCol: a.currentTile.col, centerRow: a.currentTile.row,
  });
  assert.ok(res.ok);
  assert.equal(b.state, 'patrolling');
  assert.equal(a.convoyId, b.convoyId);
  for (let i = 0; i < 300; i++) env.unitsModule._onBaseTick();
  assert.equal(a.state, 'patrolling');
  assert.ok(Math.hypot(a.currPos.x - b.currPos.x, a.currPos.y - b.currPos.y) < 2.5);
});
