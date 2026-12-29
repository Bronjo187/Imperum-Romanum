import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule } from '../src/gameplay/campaignModule.js';

function harness() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused: false });
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  const campaign = new CampaignModule({
    gameState,
    mapGrid,
    unitsModule,
    eventBus,
    prng: new SeededPRNG(1, gameState),
    spawnCaravan: false,
    spawnPirate: false,
    spawnBarbarian: false,
    spawnCarthage: false,
  });
  const dispatcher = new CommandDispatcher({ unitsModule, eventBus, campaignModule: campaign });
  const raze = (cityId) => dispatcher.dispatch({ type: 'RAZE_CITY', faction: 'rome', cityId });
  return { gameState, mapGrid, campaign, raze };
}

test('RAZE_CITY: nur eingenommene Städte, einmalige Beute, Bauaufträge erstattet', () => {
  const { gameState, mapGrid, campaign, raze } = harness();
  const rome = gameState.factions.rome;
  const utica = mapGrid.getCity('utica');

  for (const id of ['utica', 'rome', 'barbarianCamp', 'unbekannt']) assert.equal(raze(id).ok, false, id);

  campaign._resolveCityConquest(utica, 'raze', 10);
  assert.equal(utica.faction, 'rome', 'Städte werden immer zuerst eingenommen');
  assert.equal(utica.razed, false);

  rome.constructionQueue = [{ id: 1, cityId: 'utica', costGold: 70 }];
  const gold = rome.politics.treasury;
  assert.equal(raze('utica').ok, true);
  assert.equal(utica.razed, true);
  assert.equal(utica.faction, 'neutral');
  assert.equal(rome.politics.treasury, gold + utica.razeLoot + 70);
  assert.equal(rome.constructionQueue.length, 0);

  assert.equal(raze('utica').ok, false, 'Beute gibt es nur einmal');
});
