import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule, CAMPAIGN_CONFIG } from '../src/gameplay/campaignModule.js';
import { PoliticsModule, ensureCuriaPolitics } from '../src/gameplay/politicsModule.js';
import { getDiplomacyRelation } from '../src/gameplay/diplomacyModule.js';

function setup() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem(eventBus);
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  gameState.map.cities = mapGrid.cities;
  gameState.map.ports = mapGrid.ports;
  const unitsModule = new UnitsModule({ gameState, mapGrid, eventBus, spawnDefaults: false });
  const prng = new SeededPRNG(1);
  const campaign = new CampaignModule({
    gameState, mapGrid, unitsModule, eventBus, prng,
    spawnCaravan: false, spawnPirate: false, spawnBarbarian: false, spawnCarthage: false, spawnItalianRivals: false,
  });
  const politics = new PoliticsModule({ gameState, eventBus, timeSystem, prng });
  const city = mapGrid.getCity('tarentum');
  city.faction = 'rome';
  city.italianCore = true;
  const coast = campaign._coastTileNear(city);
  const fleet = (faction, at = coast) =>
    unitsModule.spawnUnit({
      name: `Flotte ${faction}`, faction, type: faction === 'rome' ? 'fleet' : 'carthageFleet',
      shipClass: 'trireme', col: at.col, row: at.row,
    });
  const war = () => {
    getDiplomacyRelation(gameState, 'rome', 'carthage').status = 'war';
  };
  return { gameState, mapGrid, unitsModule, campaign, politics, city, coast, fleet, war };
}

test('Seekampf-Malus gilt nur gegen Karthago und endet mit dem Corvus', () => {
  const { gameState, campaign, fleet } = setup();
  const roman = fleet('rome');
  const punic = fleet('carthage');
  assert.equal(campaign._punicSeaMalus(roman, punic), CAMPAIGN_CONFIG.PUNIC_SEA_MALUS);
  assert.equal(campaign._punicSeaMalus(punic, roman), 1);
  assert.equal(campaign._punicSeaMalus(roman, { faction: 'pirates', domain: 'sea' }), 1);
  gameState.factions.rome.research.specials = { navy_corvus: true };
  assert.equal(campaign._punicSeaMalus(roman, punic), 1);
});

test('Karthago plündert die ungeschützte Küste nur im Krieg', () => {
  const { gameState, campaign, city, fleet, war } = setup();
  const politics = ensureCuriaPolitics(gameState.factions.rome);
  politics.treasury = 500;
  fleet('carthage');
  campaign._updateCarthageRaids(100);
  assert.equal(politics.treasury, 500);
  war();
  campaign._updateCarthageRaids(200);
  assert.ok(politics.treasury < 500);
  assert.ok(city.raidProtectedUntilTick > 200);
});

test('Eine römische Flotte schützt die Küste', () => {
  const { gameState, campaign, fleet, war } = setup();
  const politics = ensureCuriaPolitics(gameState.factions.rome);
  politics.treasury = 500;
  war();
  fleet('carthage');
  fleet('rome');
  campaign._updateCarthageRaids(100);
  assert.equal(politics.treasury, 500);
});

test('Die punische Flotte findet den Seeweg von Karthago zur italischen Küste', () => {
  const { mapGrid, unitsModule, campaign, fleet, war } = setup();
  war();
  const raider = fleet('carthage', mapGrid.getPort('kothon'));
  campaign._updateCarthageRaids(100);
  assert.ok(raider.raidTargetId, 'Überfallziel gewählt');
  const unit = unitsModule.getUnitById(raider.id);
  const end = unit.path.at(-1);
  const target = mapGrid.getCity(raider.raidTargetId);
  assert.ok((end.col - target.col) ** 2 + (end.row - target.row) ** 2 <= CAMPAIGN_CONFIG.PUNIC_RAID_RANGE_SQ, 'Kurs endet in Überfall-Reichweite');
});

test('Messana helfen bringt die Stadt an Rom', () => {
  const { gameState, mapGrid, politics } = setup();
  gameState.campaign.sicilyCaravanUnlocked = true;
  assert.equal(politics.evaluatePoliticalTick('rome')?.id, 'messana');
  assert.equal(politics.resolveCrisisStatement('rome', 'messana', 2).ok, true);
  const messana = mapGrid.getCity('messana');
  assert.equal(messana.faction, 'rome');
  assert.equal(messana.occupied, true);
});
