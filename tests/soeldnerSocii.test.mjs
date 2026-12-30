import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule, CAMPAIGN_CONFIG, getLandRecruitCost } from '../src/gameplay/campaignModule.js';
import { ensureCuriaPolitics } from '../src/gameplay/politicsModule.js';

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
  const carthage = ensureCuriaPolitics(gameState.factions.carthage);
  return { gameState, mapGrid, unitsModule, campaign, carthage };
}

test('Söldner kommen sofort, leere Kasse löst den Aufstand aus', () => {
  const { gameState, unitsModule, campaign, carthage } = setup();
  carthage.treasury = 500;
  const { ok, unit } = campaign.hireMercenaries('carthage');
  assert.equal(ok, true);
  assert.equal(carthage.treasury, 500 - CAMPAIGN_CONFIG.MERCENARY_COST_GOLD);

  campaign._updateAiFactionsEconomyDaily(unitsModule.getAllUnits());
  assert.equal(unit.faction, 'carthage', 'bezahlte Söldner bleiben');

  carthage.treasury = 0;
  gameState.factions.carthage.baseGoldPerDay = -20;
  campaign._updateAiFactionsEconomyDaily(unitsModule.getAllUnits());
  assert.equal(unit.faction, 'barbarians');
  assert.equal(unit.civilWar, true);
});

test('Rom kann keine Söldner anwerben, die Zahl ist begrenzt', () => {
  const { campaign, carthage } = setup();
  assert.equal(campaign.hireMercenaries('rome').ok, false);
  carthage.treasury = 5000;
  for (let i = 0; i < CAMPAIGN_CONFIG.MERCENARY_MAX; i++) assert.equal(campaign.hireMercenaries('carthage').ok, true);
  assert.equal(campaign.hireMercenaries('carthage').ok, false);
});

test('Treue italische Städte stellen Truppen billiger', () => {
  const { mapGrid } = setup();
  const city = mapGrid.getCity('tarentum');
  city.faction = 'rome';
  city.loyalty = 90;
  assert.equal(getLandRecruitCost(mapGrid, city, 'rome', 140), 98);
  city.loyalty = 40;
  assert.equal(getLandRecruitCost(mapGrid, city, 'rome', 140), 140);
  const rome = mapGrid.getCity('rome');
  assert.equal(getLandRecruitCost(mapGrid, rome, 'rome', 140), 140);
});
