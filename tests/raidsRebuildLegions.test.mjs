import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule, CAMPAIGN_CONFIG } from '../src/gameplay/campaignModule.js';
import { ensureCuriaPolitics, proclaimDilectus } from '../src/gameplay/politicsModule.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import { pickRuinAtCell } from '../src/ui/conquestUiLogic.js';

function setup() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  gameState.map.cities = mapGrid.cities;
  gameState.map.ports = mapGrid.ports;
  const unitsModule = new UnitsModule({ gameState, mapGrid, eventBus, spawnDefaults: false });
  const campaign = new CampaignModule({
    gameState,
    mapGrid,
    unitsModule,
    eventBus,
    prng: new SeededPRNG(7),
    spawnCaravan: false,
    spawnPirate: false,
    spawnBarbarian: false,
    spawnCarthage: false,
    spawnItalianRivals: false,
  });
  const dispatcher = new CommandDispatcher({ unitsModule, campaignModule: campaign, eventBus });
  const rome = gameState.factions.rome;
  const politics = ensureCuriaPolitics(rome);
  let tick = 0;
  const advance = (n) => {
    for (let i = 0; i < n; i++) {
      tick += 1;
      gameState.units.baseTicksProcessed = tick;
      eventBus.emit('time:baseTick', { tick });
    }
  };
  const raiderAt = (city) => {
    const raider = unitsModule.spawnUnit({
      name: 'Nord-Plünderer',
      faction: 'barbarians',
      type: 'barbarian',
      col: city.col,
      row: city.row,
    });
    raider.hp = raider.maxHp = 500;
    return raider;
  };
  return { eventBus, gameState, mapGrid, unitsModule, campaign, dispatcher, rome, politics, advance, raiderAt, tick: () => tick };
}

/** Macht genau die genannten Städte römisch und unbewacht. */
function romanCities(mapGrid, ids) {
  for (const city of mapGrid.getAllCities()) {
    if (ids.includes(city.id)) {
      city.faction = 'rome';
      city.italianCore = true;
      city.garrisonHp = 1;
    } else if (city.faction === 'rome') {
      city.faction = 'neutral';
    }
  }
}

test('Gefallene Legionen kommen nicht von allein zurück', () => {
  const h = setup();
  proclaimDilectus(h.gameState, {
    unitsModule: h.unitsModule,
    mapGrid: h.mapGrid,
    eventBus: h.eventBus,
    bypassMajorityCheck: true,
    bypassWarTensionCheck: true,
  });
  h.raiderAt(h.mapGrid.getPoi('rome'));
  h.advance(600);
  assert.equal(h.gameState.factions.rome.stats.romanUnitsLost, 1);
  assert.equal(h.unitsModule.getAllUnits().filter((u) => u.faction === 'rome' && u.domain === 'land').length, 0);
});

test('Überfall: vier gleiche Städte => ein Viertel, Stadt bleibt stehen, Räuber ziehen ab, Schonzeit', () => {
  const h = setup();
  h.gameState.campaign.italyIntegrated = true; // sonst füllt die Reichseinigung die Garnisonen auf
  romanCities(h.mapGrid, ['rome', 'veii', 'bovianum', 'tarentum']);
  h.politics.treasury = 401;
  h.rome.grain = 100;
  let event = null;
  h.eventBus.on('campaign:cityPlundered', (e) => (event = e));
  const city = h.mapGrid.getCity('veii');
  const raider = h.raiderAt(city);
  h.advance(5 + 1);

  assert.equal(event.plunderedGold, 100);
  assert.equal(event.plunderedGrain, 25);
  assert.equal(h.politics.treasury, 301);
  assert.equal(h.rome.grain, 75);
  assert.equal(city.razed, false);
  assert.equal(city.faction, 'rome');
  assert.equal(raider.retreating, true);

  h.advance(CAMPAIGN_CONFIG.RAID_PROTECTION_TICKS - 100);
  assert.equal(h.unitsModule.getUnitById(raider.id), null, 'Räuber sind wieder in ihrem Lager');

  // Während der Schonzeit passiert nichts, auch wenn neue Räuber davorstehen
  city.garrisonHp = 1;
  h.raiderAt(city);
  event = null;
  h.advance(50);
  assert.equal(event, null);
  h.advance(100);
  assert.ok(event, 'nach der Schonzeit wieder angreifbar');
});

test('Überfall: Ausbau zählt, bei nur einer Stadt höchstens die Hälfte, Rom fällt nicht', () => {
  const h = setup();
  romanCities(h.mapGrid, ['rome', 'veii']);
  h.mapGrid.getCity('rome').buildings.macellum = 2; // Ausbauwert 3 von 4
  h.politics.treasury = 200;
  h.rome.grain = 80;
  h.campaign._raidCity(h.mapGrid.getCity('rome'), h.raiderAt(h.mapGrid.getCity('rome')), 1);
  assert.equal(h.politics.treasury, 50);
  assert.equal(h.rome.grain, 20);

  const solo = setup();
  romanCities(solo.mapGrid, ['rome']);
  solo.politics.treasury = 201;
  solo.rome.grain = 81;
  const rome = solo.mapGrid.getCity('rome');
  solo.raiderAt(rome);
  solo.advance(6);
  assert.equal(solo.politics.treasury, 101);
  assert.equal(solo.rome.grain, 41);
  assert.equal(rome.razed, false);
  assert.equal(solo.gameState.gameOver ?? null, null);
});

test('Ruine wieder aufbauen: Kosten, Bauzeit, kleine römische Stadt', () => {
  const h = setup();
  const city = h.mapGrid.getCity('utica');
  city.razed = true;
  city.faction = 'neutral';
  city.buildings.macellum = 3;
  assert.equal(pickRuinAtCell(city.col, city.row, h.mapGrid, null, true), city);

  const cmd = { type: 'REBUILD_CITY', faction: 'rome', cityId: 'utica' };
  h.politics.treasury = CAMPAIGN_CONFIG.REBUILD_COST_GOLD - 1;
  h.rome.grain = 200;
  assert.equal(h.dispatcher.dispatch(cmd).reason, 'insufficient_gold');
  h.politics.treasury = 1000;
  h.rome.grain = 10;
  assert.equal(h.dispatcher.dispatch(cmd).reason, 'insufficient_grain');
  h.rome.grain = 200;
  assert.equal(h.dispatcher.dispatch(cmd).ok, true);
  assert.equal(h.politics.treasury, 1000 - CAMPAIGN_CONFIG.REBUILD_COST_GOLD);
  assert.equal(h.rome.grain, 200 - CAMPAIGN_CONFIG.REBUILD_COST_GRAIN);
  assert.equal(h.dispatcher.dispatch(cmd).reason, 'already_rebuilding');

  h.advance(CAMPAIGN_CONFIG.REBUILD_TICKS - 1);
  assert.equal(city.razed, true);
  h.advance(1);
  assert.equal(city.razed, false);
  assert.equal(city.faction, 'rome');
  assert.equal(city.occupied, true);
  assert.equal(city.buildings.macellum, 0);
  assert.ok(city.garrisonHp < city.maxGarrisonHp);
});
