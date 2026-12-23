// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';

import { MapGrid } from '../src/map/mapGrid.js';
import { HARBOR_ZONE_RADIUS, isInHarborZone } from '../src/map/harborZone.js';
import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule } from '../src/gameplay/campaignModule.js';
import { getDiplomacyRelation } from '../src/gameplay/diplomacyModule.js';
import { processAiFleetRepairs } from '../src/gameplay/aiFactionModule.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';

function setup() {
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
    prng: new SeededPRNG(gameState.prngState, gameState),
    spawnCaravan: false,
    spawnPirate: false,
    spawnBarbarian: false,
    spawnCarthage: false,
    spawnItalianRivals: false,
  });
  const dispatcher = new CommandDispatcher({ unitsModule, campaignModule: campaign, eventBus });
  const fleet = (faction, portId, dc = 0, dr = 0) => {
    const port = mapGrid.getPort(portId);
    const unit = unitsModule.spawnUnit({
      name: 'F',
      faction,
      type: 'fleet',
      shipClass: 'trireme',
      col: port.col + dc,
      row: port.row + dr,
    });
    unit.hp = 10;
    return unit;
  };
  return { gameState, mapGrid, unitsModule, campaign, dispatcher, fleet };
}

test('Flotten reparieren nur im eigenen Hafengebiet, auch bei der KI', () => {
  const { campaign, fleet } = setup();
  const home = fleet('rome', 'portusOstiae');
  const away = fleet('rome', 'portusOstiae', -(HARBOR_ZONE_RADIUS + 2));
  const foreign = fleet('rome', 'kothon');
  const punic = fleet('carthage', 'uticaPort');
  campaign._onDayTick();
  assert.equal(home.hp, 15);
  assert.equal(away.hp, 10);
  assert.equal(foreign.hp, 10);
  assert.equal(punic.hp, 15);
});

test('Verbündete Häfen zählen', () => {
  const { gameState, mapGrid, fleet } = setup();
  const guest = fleet('rome', 'kothon');
  assert.equal(isInHarborZone(mapGrid, gameState, guest), false);
  const relation = getDiplomacyRelation(gameState, 'rome', 'carthage');
  relation.status = 'alliance';
  assert.equal(isInHarborZone(mapGrid, gameState, guest), true);
});

test('Beschädigte KI-Flotte fährt heim, bleibt bis sie voll ist und gibt dann frei', () => {
  const { gameState, mapGrid, unitsModule, dispatcher, fleet } = setup();
  const ship = fleet('carthage', 'kothon', 3, -3);
  const run = () =>
    processAiFleetRepairs({ gameState, mapGrid, unitsModule, dispatch: (c) => dispatcher.dispatch(c) });
  run();
  assert.equal(ship.aiRepairing, true);
  assert.equal(ship.state, 'moving');
  for (let i = 0; i < 2000 && ship.state === 'moving'; i++) unitsModule._onBaseTick();
  assert.equal(isInHarborZone(mapGrid, gameState, ship), true);
  ship.hp = ship.maxHp;
  run();
  assert.equal(ship.aiRepairing, false);
});
