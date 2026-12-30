import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule, CAMPAIGN_CONFIG } from '../src/gameplay/campaignModule.js';
import {
  CURIA_CONFIG,
  ensureCuriaPolitics,
  evaluateSenateMandateDaily,
  issueSenateMandate,
} from '../src/gameplay/politicsModule.js';
import { getDiplomacyRelation } from '../src/gameplay/diplomacyModule.js';

function setup() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem(eventBus);
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  gameState.map.cities = mapGrid.cities;
  gameState.map.ports = mapGrid.ports;
  const unitsModule = new UnitsModule({ gameState, mapGrid, eventBus, spawnDefaults: false });
  const campaign = new CampaignModule({
    gameState, mapGrid, unitsModule, eventBus, prng: new SeededPRNG(1),
    spawnCaravan: false, spawnPirate: false, spawnBarbarian: false, spawnCarthage: false, spawnItalianRivals: false,
  });
  const rome = gameState.factions.rome;
  const politics = ensureCuriaPolitics(rome);
  const city = mapGrid.getAllCities().find((c) => c.initialFaction === 'samnites');
  city.faction = 'rome';
  city.italianCore = true;
  city.loyalty = 100;
  const day = () => campaign._updateOccupiedCitiesDaily(rome, politics, unitsModule.getAllUnits());
  const invade = () => {
    getDiplomacyRelation(gameState, 'rome', 'carthage').status = 'war';
    const home = mapGrid.getCity('rome');
    return unitsModule.spawnUnit({ name: 'Punier', faction: 'carthage', type: 'carthageArmy', col: home.col, row: home.row });
  };
  return { gameState, mapGrid, campaign, rome, politics, city, day, invade };
}

test('Invasion: auch Kernstädte wanken und fallen an Karthago', () => {
  const { city, day, invade } = setup();
  day();
  assert.equal(city.loyalty, 100);
  invade();
  day();
  assert.equal(city.loyalty, 100 - CAMPAIGN_CONFIG.INVASION_LOYALTY_LOSS);
  for (let i = 0; i < 40 && city.faction === 'rome'; i++) day();
  assert.equal(city.faction, 'carthage');
});

test('Geiseln halten die Treue und enden mit der Invasion', () => {
  const { campaign, politics, city, day, invade } = setup();
  assert.equal(campaign.takeHostages(city.id).reason, 'no_invasion');
  const army = invade();
  day();
  const before = politics.treasury;
  assert.equal(campaign.takeHostages(city.id).ok, true);
  assert.equal(politics.treasury, before - CAMPAIGN_CONFIG.HOSTAGE_COST_GOLD);
  const loyalty = city.loyalty;
  day();
  assert.equal(city.loyalty, loyalty);
  army.alive = false;
  day();
  assert.equal(city.hostages, false);
  assert.ok(city.loyalty > loyalty);
});

test('Cato fordert nach dem ersten Sieg Karthagos Zerstörung', () => {
  const { gameState, mapGrid, rome, politics } = setup();
  rome.stats.carthageUnitsDefeated = 1;
  const mandate = issueSenateMandate(gameState, { currentTick: 0 });
  assert.equal(mandate.type, 'destroy_carthage');
  assert.equal(mandate.expiresAtBaseTick, CURIA_CONFIG.MANDATE_CARTHAGE_DURATION_TICKS);
  mapGrid.getCity('carthage').razed = true;
  assert.equal(evaluateSenateMandateDaily(gameState, { currentTick: 1 }), 'completed');
  assert.equal(politics.activeMandate, null);
});

test('Colonia erst im Prinzipat, dann Kernstadt mit vielfachem Ertrag', () => {
  const { campaign, rome, politics, mapGrid } = setup();
  const carthage = mapGrid.getCity('carthage');
  carthage.razed = true;
  politics.treasury = 2000;
  rome.grain = 300;
  assert.equal(campaign.rebuildCity('carthage', { colonia: true }).reason, 'senate_still_rules');
  politics.senateMode = 'autocracy';
  assert.equal(campaign.rebuildCity('carthage', { colonia: true }).ok, true);
  campaign._processRebuilds(CAMPAIGN_CONFIG.REBUILD_TICKS + 10_000);
  assert.equal(carthage.colonia, true);
  assert.equal(carthage.italianCore, true);
  assert.equal(carthage.faction, 'rome');
});
