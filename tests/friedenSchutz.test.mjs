import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule } from '../src/gameplay/campaignModule.js';
import { getDiplomacyRelation } from '../src/gameplay/diplomacyModule.js';

test('Truppen vor Karthago belagern erst nach der Kriegserklärung', () => {
  const eventBus = new EventBus();
  const gameState = new GameState({ timeSystem: new TimeSystem(eventBus), eventBus });
  const mapGrid = new MapGrid();
  gameState.map.cities = mapGrid.cities;
  const unitsModule = new UnitsModule({ gameState, mapGrid, eventBus, spawnDefaults: false });
  const campaign = new CampaignModule({
    gameState, mapGrid, unitsModule, eventBus, prng: new SeededPRNG(1),
    spawnCaravan: false, spawnPirate: false, spawnBarbarian: false, spawnCarthage: false, spawnItalianRivals: false,
  });
  const city = mapGrid.getCity('carthage');
  unitsModule.spawnUnit({ name: 'Legio', faction: 'rome', type: 'legion', col: city.col, row: city.row });
  const before = city.garrisonHp;
  const siege = (from) => {
    for (let tick = from; tick < from + 100; tick++) campaign._updateCombat(tick);
  };

  siege(1);
  assert.equal(city.garrisonHp, before);
  getDiplomacyRelation(gameState, 'rome', 'carthage').status = 'war';
  siege(200);
  assert.ok(city.garrisonHp < before);
});
