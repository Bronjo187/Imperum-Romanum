// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';

import { DIPLOMACY_CONFIG } from '../src/gameplay/diplomacyModule.js';
import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { geoToWorld } from '../src/map/italyGeography.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import {
  FOG_EXPLORED,
  FOG_UNEXPLORED,
  FOG_VISIBLE,
  FogOfWarModule,
} from '../src/fog/fogOfWar.js';
import { CampaignModule, getFactionBorderSegments } from '../src/gameplay/campaignModule.js';
import { getRomeGrainEconomy } from '../src/gameplay/buildingsModule.js';
import { getTileOwnerFaction } from '../src/map/territoryModule.js';

function createScenarioHarness(options = {}) {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  gameState.map.cities = mapGrid.cities;
  gameState.map.ports = mapGrid.ports;

  const unitsModule = new UnitsModule({
    gameState,
    eventBus,
    mapGrid,
    autoSpawn: options.autoSpawn ?? true,
  });

  const prng = new SeededPRNG(gameState.prngState, gameState);
  const campaignModule = new CampaignModule({
    gameState,
    mapGrid,
    unitsModule,
    eventBus,
    prng,
    spawnCaravan: options.spawnCaravan ?? true,
    spawnPirate: options.spawnPirate ?? false,
    spawnBarbarian: options.spawnBarbarian ?? false,
    spawnCarthage: options.spawnCarthage ?? false,
    spawnItalianRivals: options.spawnItalianRivals ?? true,
  });

  const fogOfWar = new FogOfWarModule({
    gameState,
    mapGrid,
    unitsModule,
    eventBus,
  });
  campaignModule.setFogOfWar(fogOfWar);

  const dispatcher = new CommandDispatcher({
    unitsModule,
    campaignModule,
    eventBus,
  });

  return { eventBus, timeSystem, gameState, mapGrid, unitsModule, campaignModule, fogOfWar, dispatcher };
}

test('1) Start-Kriegsnebel: Italien FOG_EXPLORED=1, außerhalb FOG_UNEXPLORED=0, Feinde auf 1 verborgen', () => {
  const { mapGrid, fogOfWar, unitsModule } = createScenarioHarness();

  const romePoi = mapGrid.getPoi('rome');
  const ostiaPoi = mapGrid.getPoi('ostiaPort');
  const syracusePort = mapGrid.getPoi('syracusePort');
  const veii = mapGrid.getCity('veii');
  const bovianum = mapGrid.getCity('bovianum');
  const tarentum = mapGrid.getCity('tarentum');
  const carthage = mapGrid.getCity('carthage');

  // Aktiver Sichtradius um Rom & Ostia ist FOG_VISIBLE (2)
  assert.equal(fogOfWar.getFogState('rome', romePoi.col, romePoi.row), FOG_VISIBLE);
  assert.equal(fogOfWar.getFogState('rome', ostiaPoi.col, ostiaPoi.row), FOG_VISIBLE);

  // Italische Rivalen-Hauptstädte starten in Italien auf FOG_EXPLORED (1)
  assert.equal(fogOfWar.getFogState('rome', veii.col, veii.row), FOG_EXPLORED);
  assert.equal(fogOfWar.getFogState('rome', bovianum.col, bovianum.row), FOG_EXPLORED);
  assert.equal(fogOfWar.getFogState('rome', tarentum.col, tarentum.row), FOG_EXPLORED);

  // Außerhalb Italiens bleibt FOG_UNEXPLORED (0): Syrakus, Sardinien, Korsika, Nordafrika, Alpenhinterland
  assert.equal(fogOfWar.getFogState('rome', syracusePort.col, syracusePort.row), FOG_UNEXPLORED);
  assert.equal(fogOfWar.getFogState('rome', carthage.col, carthage.row), FOG_UNEXPLORED);

  const checkZeroGeo = (lon, lat, label) => {
    const [wx, wz] = geoToWorld(lon, lat);
    const { col, row } = mapGrid.worldToGrid(wx, wz);
    assert.equal(
      fogOfWar.getFogState('rome', col, row),
      FOG_UNEXPLORED,
      `${label} sollte FOG_UNEXPLORED (0) sein`
    );
  };
  checkZeroGeo(14.1, 37.55, 'Sizilien');
  checkZeroGeo(9.0, 40.1, 'Sardinien');
  checkZeroGeo(9.1, 42.15, 'Korsika');
  checkZeroGeo(11.4, 47.35, 'Alpenhinterland');

  // Feindliche Truppen auf FOG_EXPLORED (1) bleiben verborgen
  const etruscanArmy = unitsModule.getAllUnits().find((u) => u.faction === 'etruscans');
  assert.ok(etruscanArmy, 'Etruskische Start-Armee existiert');
  assert.equal(fogOfWar.isUnitVisibleToFaction(etruscanArmy, 'rome'), false);
});

test('2) Pausierte Sizilien-Karawane & Start-Wirtschaft Roms (200 Gold, +10/Tag, 120 Getreide, +6/-2)', () => {
  const { gameState, mapGrid, campaignModule, eventBus } = createScenarioHarness({
    autoSpawn: false,
    spawnItalianRivals: false,
  });

  const rome = gameState.factions.rome;
  assert.deepEqual(rome.cities, ['rome']);
  assert.deepEqual(rome.ports, ['portusOstiae']);
  assert.equal(gameState.campaign.italyUnified, false);
  assert.equal(gameState.campaign.sicilyCaravanUnlocked, false);

  // Keine Karawane spawnt solange sicilyCaravanUnlocked === false
  assert.equal(campaignModule.getActiveCaravan(), null);
  assert.equal(campaignModule.spawnCaravan(), null);

  // Startwerte & Ökonomie-Bilanz
  assert.equal(rome.politics.treasury, 200);
  assert.equal(rome.grain, 120);
  assert.equal(rome.baseGoldPerDay, 2);

  const econ = getRomeGrainEconomy(gameState, mapGrid);
  assert.equal(econ.baseProduction, 6);
  assert.equal(econ.baseConsumption, 2);
  assert.equal(econ.caravanUnlocked, false);
  assert.equal(econ.caravanGrainPerDay, 0);
  assert.equal(econ.baseGoldPerDay, 2);
  assert.equal(econ.netPerDay, 4);

  // 1 Tages-Tick ohne Truppen -> +2 Gold, +4 Getreide, 0 Karawanen
  eventBus.emit('time:dayTick', { dayTick: 1, date: { day: 2, week: 1, year: 1, formatted: 'Tag 2' } });
  assert.equal(rome.politics.treasury, 202 + DIPLOMACY_CONFIG.PACT_TRADE_GOLD_PER_DAY);
  assert.equal(rome.grain, 124);
  assert.equal(rome.stats.caravansDelivered, 0);

  // Alt-State-Kompatibilität ohne campaign-Feld
  const legacyState = { factions: { rome: { grain: 100, politics: { treasury: 150 } } } };
  const legacyEcon = getRomeGrainEconomy(legacyState, mapGrid);
  assert.equal(legacyEcon.caravanUnlocked, true);
  assert.equal(legacyEcon.baseProduction, 6);
});

test('3) Einigung Italiens (italyUnified) & Freischaltung der Syrakus-Karawane bei Erkundung von syracusePort', () => {
  const { gameState, mapGrid, campaignModule, fogOfWar, eventBus } = createScenarioHarness({
    autoSpawn: false,
    spawnItalianRivals: false,
  });

  let unifiedEvents = 0;
  let unlockToast = null;
  eventBus.on('campaign:italyUnified', () => {
    unifiedEvents += 1;
  });
  eventBus.on('campaign:sicilyCaravanUnlocked', (payload) => {
    unlockToast = payload?.toastText || null;
  });

  // Alle 3 italischen Hauptstädte erobern
  campaignModule._resolveCityConquest(mapGrid.getCity('veii'), 'occupy', 10);
  assert.equal(gameState.campaign.italyUnified, false);

  campaignModule._resolveCityConquest(mapGrid.getCity('bovianum'), 'occupy', 20);
  assert.equal(gameState.campaign.italyUnified, false);

  campaignModule._resolveCityConquest(mapGrid.getCity('tarentum'), 'occupy', 30);
  assert.equal(gameState.campaign.italyUnified, true);
  assert.equal(unifiedEvents, 1);

  // Solange syracusePort unerkundet (0) ist, bleibt Karawane pausiert
  assert.equal(gameState.campaign.sicilyCaravanUnlocked, false);
  assert.equal(campaignModule.getActiveCaravan(), null);

  // Sobald syracusePort für Rom erkundet wird -> Akt II & Karawane aktiv
  const syracusePort = mapGrid.getPoi('syracusePort');
  const romeFog = gameState.factions.rome.fogOfWar;
  romeFog.grid[syracusePort.row * romeFog.cols + syracusePort.col] = FOG_EXPLORED;

  eventBus.emit('time:baseTick', { tick: 35 });

  assert.equal(gameState.campaign.sicilyCaravanUnlocked, true);
  assert.ok(unlockToast && unlockToast.length > 0, 'Toast-Meldung bei Freischaltung erwartet');
  assert.ok(campaignModule.getActiveCaravan(), 'Karawane wurde nach Freischaltung gespawnt');
  assert.equal(fogOfWar.isTileExplored('rome', syracusePort.col, syracusePort.row), true);
});

test('4) 2D-Reichsgebiete & getFactionBorderSegments vor und nach Stadteroberung (ATTACK_TARGET)', () => {
  const { gameState, mapGrid, unitsModule, dispatcher, eventBus } = createScenarioHarness({
    autoSpawn: false,
    spawnItalianRivals: false,
  });

  const romeCity = mapGrid.getCity('rome');
  const veii = mapGrid.getCity('veii');
  const syracuse = mapGrid.getCity('syracuse');

  // Vor Eroberung: Rom & alle 3 italischen Rivalen haben eigene Gebiete & Grenzsegmente
  assert.equal(getTileOwnerFaction(gameState, romeCity.col, romeCity.row), 'rome');
  assert.equal(getTileOwnerFaction(gameState, veii.col, veii.row), 'etruscans');
  // Neutrale Stadt Syrakus & Meer bleiben unbesetzt
  assert.equal(getTileOwnerFaction(gameState, syracuse.col, syracuse.row), null);
  const ostiaPort = mapGrid.getPoi('ostiaPort');
  assert.equal(getTileOwnerFaction(gameState, ostiaPort.col, ostiaPort.row), null);

  const bordersBefore = getFactionBorderSegments(gameState);
  assert.ok(Array.isArray(bordersBefore.rome) && bordersBefore.rome.length > 0);
  assert.ok(Array.isArray(bordersBefore.etruscans) && bordersBefore.etruscans.length > 0);
  assert.ok(Array.isArray(bordersBefore.samnites) && bordersBefore.samnites.length > 0);
  assert.ok(Array.isArray(bordersBefore.magna_graecia) && bordersBefore.magna_graecia.length > 0);

  const romeTilesBefore = gameState.map.territory.tileCounts.rome;

  // Römische Legion direkt vor Veii platzieren & nach Kriegserklärung per ATTACK_TARGET erobern
  const legion = unitsModule.spawnUnit({
    name: 'Legio I Italica',
    faction: 'rome',
    type: 'legion',
    col: veii.col,
    row: veii.row,
  });
  legion.attack = 120;
  veii.garrisonHp = 20;

  assert.equal(
    dispatcher.dispatch({ type: 'DECLARE_WAR', faction: 'rome', targetFaction: 'etruscans' }).ok,
    true
  );

  const cmdRes = dispatcher.dispatch({
    type: 'ATTACK_TARGET',
    faction: 'rome',
    unitId: legion.id,
    targetId: 'veii',
    mode: 'occupy',
  });
  assert.equal(cmdRes.ok, true);

  // Basis-Ticks bis zur Einnahme von Veii simulieren
  for (let t = 1; t <= 12; t++) {
    eventBus.emit('time:baseTick', { tick: t });
  }

  assert.equal(veii.faction, 'rome');
  assert.equal(getTileOwnerFaction(gameState, veii.col, veii.row), 'rome');

  const bordersAfter = getFactionBorderSegments(gameState);
  assert.equal(bordersAfter.etruscans, undefined, 'Etrusker-Grenzen verschwinden nach Eroberung von Veii');
  assert.ok(
    gameState.map.territory.tileCounts.rome > romeTilesBefore,
    'Roms kontrollierte Fläche wächst nach Stadteroberung'
  );
  assert.ok(bordersAfter.rome.length > 0);
});
