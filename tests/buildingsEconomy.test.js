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
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule } from '../src/gameplay/campaignModule.js';
import {
  BUILDINGS_CATALOG,
  getCityRecruitTicks,
  getRomeBuildingGoldIncome,
  getRomeGrainEconomy,
} from '../src/gameplay/buildingsModule.js';

/**
 * Erzeugt eine deterministische Headless-Simulationsumgebung ohne DOM/Three.js.
 */
function createHarness() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused: false });
  const gameState = new GameState({ timeSystem, eventBus });
  gameState.factions.rome.armyUnlocked = true;
  gameState.factions.rome.research.levels.army = 1;
  const mapGrid = new MapGrid();
  gameState.map.cities = mapGrid.cities;
  gameState.map.ports = mapGrid.ports;
  gameState.map.pois = mapGrid.pois;

  const prng = new SeededPRNG(gameState.prngState);
  const unitsModule = new UnitsModule({ gameState, mapGrid, eventBus });
  const campaignModule = new CampaignModule({
    gameState,
    mapGrid,
    unitsModule,
    eventBus,
    prng,
    spawnCaravan: false,
    spawnPirate: false,
    spawnBarbarian: false,
    spawnCarthage: false,
  });

  const dispatcher = new CommandDispatcher({
    unitsModule,
    campaignModule,
    eventBus,
  });

  /**
   * Simuliert exakt `n` Basis-Ticks über das echte TimeSystem (inkl. Tages-Ticks alle 10 Basis-Ticks).
   * @param {number} n
   */
  function stepBaseTicks(n) {
    let done = 0;
    let guard = 0;
    while (done < n && guard < n * 20 + 100) {
      const frame = timeSystem.advance(0.05);
      done += frame.baseTicks;
      guard += 1;
    }
    assert.equal(done, n);
  }

  return {
    eventBus,
    timeSystem,
    gameState,
    mapGrid,
    unitsModule,
    campaignModule,
    dispatcher,
    stepBaseTicks,
  };
}

test('1) Tages-Tick-Präzision: Start-Rom (+6/-2) + Legio I Italica (-4) => exakt 0 Getreide/Tag', () => {
  const { gameState, stepBaseTicks } = createHarness();
  const rome = gameState.factions.rome;
  const startGrain = rome.grain;

  const eco = getRomeGrainEconomy(gameState);
  assert.equal(eco.baseProduction, 6);
  assert.equal(eco.buildingProduction, 0);
  assert.equal(eco.baseConsumption, 2);
  assert.equal(eco.armyConsumption, 4);
  assert.equal(eco.cityConsumption, 0);
  assert.equal(eco.netPerDay, 0);
  assert.equal(eco.maxGrain, 200);

  // Basis-Ticks 1..9 dürfen Getreide NICHT verändern
  stepBaseTicks(9);
  assert.equal(rome.grain, startGrain);

  // 10. Basis-Tick = exakt 1 Spieltag => Getreide bleibt bei netto 0 konstant
  stepBaseTicks(1);
  assert.equal(rome.grain, startGrain);
});

test('2) Landgüter & Kornspeicher: Villa Rustica liefert +4/Tag (netPerDay +4), Horreum erhöht maxGrain sofort auf 280', () => {
  const { gameState, dispatcher, eventBus, stepBaseTicks } = createHarness();
  const rome = gameState.factions.rome;
  const startTreasury = rome.politics.treasury;

  /** @type {string[]} */
  const toasts = [];
  eventBus.on('buildings:completed', (payload) => {
    if (payload?.toastText) toasts.push(payload.toastText);
  });

  const villaRes = dispatcher.dispatch({
    type: 'CONSTRUCT_BUILDING',
    faction: 'rome',
    cityId: 'rome',
    buildingId: 'villa_rustica',
  });
  assert.equal(villaRes.ok, true);
  assert.equal(rome.politics.treasury, startTreasury - BUILDINGS_CATALOG.villa_rustica.costs[0]);
  assert.equal(villaRes.order.readyAtBaseTick, 40);

  // Nach 39 Basis-Ticks noch nicht fertig
  stepBaseTicks(39);
  assert.equal(gameState.map.cities.rome.buildings.villa_rustica, 0);

  // Nach 40 Basis-Ticks fertiggestellt
  stepBaseTicks(1);
  assert.equal(gameState.map.cities.rome.buildings.villa_rustica, 1);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0], 'Landgüter (Stufe 1) in Rom fertiggestellt');

  const ecoAfterVilla = getRomeGrainEconomy(gameState);
  assert.equal(ecoAfterVilla.buildingProduction, 4);
  assert.equal(ecoAfterVilla.netPerDay, 4);

  // Kornspeicher (Horreum) bauen: 45 Gold, 50 Ticks -> maxGrain steigt sofort auf 280
  rome.politics.treasury = 200;
  const horreumRes = dispatcher.dispatch({
    type: 'CONSTRUCT_BUILDING',
    faction: 'rome',
    cityId: 'rome',
    buildingId: 'horreum',
  });
  assert.equal(horreumRes.ok, true);
  assert.equal(horreumRes.order.readyAtBaseTick, 90);

  stepBaseTicks(50);
  assert.equal(gameState.map.cities.rome.buildings.horreum, 1);
  assert.equal(rome.maxGrain, 280);
  assert.equal(getRomeGrainEconomy(gameState).maxGrain, 280);
});

test('3) Marktplatz & Kaserne: Macellum bringt +5 Gold/Tag (+10 Basis-Gold), Castra Stufe 1 verkürzt Legio von 140 auf 123 Ticks', () => {
  const { gameState, dispatcher, stepBaseTicks } = createHarness();
  const rome = gameState.factions.rome;
  rome.politics.treasury = 400;

  // Marktplatz in Rom bauen (50 Gold, 50 Ticks)
  const macRes = dispatcher.dispatch({
    type: 'CONSTRUCT_BUILDING',
    faction: 'rome',
    cityId: 'rome',
    buildingId: 'macellum',
  });
  assert.equal(macRes.ok, true);
  stepBaseTicks(50);
  assert.equal(gameState.map.cities.rome.buildings.macellum, 1);
  assert.equal(getRomeBuildingGoldIncome(gameState), 5);

  // Alle laufenden Truppen-Upkeeps entfernen, um Basis-Gold (+10) + Marktplatz (+5) isoliert zu prüfen
  for (const u of gameState.units.entities) {
    u.alive = false;
  }
  const treasuryBeforeDay = rome.politics.treasury;
  stepBaseTicks(10);
  assert.equal(rome.politics.treasury, treasuryBeforeDay + rome.baseGoldPerDay + 5 + DIPLOMACY_CONFIG.PACT_TRADE_GOLD_PER_DAY);
  assert.equal(rome.politics.lastDailyBuildingGoldIncome, 5);

  // Kaserne (Castra) Stufe 1 in Rom bauen (55 Gold, 60 Ticks)
  const castraRes = dispatcher.dispatch({
    type: 'CONSTRUCT_BUILDING',
    faction: 'rome',
    cityId: 'rome',
    buildingId: 'castra',
  });
  assert.equal(castraRes.ok, true);
  stepBaseTicks(60);
  assert.equal(gameState.map.cities.rome.buildings.castra, 1);

  assert.equal(getCityRecruitTicks(gameState, 'rome', 140), 123);

  // RECRUIT_LAND_UNIT für volle Legion (erfordert Heer Stufe 3) muss exakt 123 Ticks dauern
  rome.research.levels.army = 3;
  rome.politics.treasury = 500;
  const recruitRes = dispatcher.dispatch({
    type: 'RECRUIT_LAND_UNIT',
    faction: 'rome',
    cityId: 'rome',
    landClass: 'legio',
    allegiance: 'senate',
  });
  assert.equal(recruitRes.ok, true);
  assert.equal(recruitRes.order.buildTicks, 123);
  assert.equal(recruitRes.order.readyAtBaseTick - recruitRes.order.startedAtBaseTick, 123);
});

test('4) Validierung & sequenzielle Queue: Goldmangel, fremde/zerstörte Stadt, maxLevel & additive Ziel-Ticks', () => {
  const { gameState, dispatcher } = createHarness();
  const rome = gameState.factions.rome;

  // Zu wenig Gold
  rome.politics.treasury = 10;
  const noGold = dispatcher.dispatch({
    type: 'CONSTRUCT_BUILDING',
    faction: 'rome',
    cityId: 'rome',
    buildingId: 'villa_rustica',
  });
  assert.equal(noGold.ok, false);
  assert.equal(noGold.reason, 'Nicht genug Gold');

  // Fremde Stadt (Karthago gehört nicht Rom)
  rome.politics.treasury = 2000;
  const foreignCity = dispatcher.dispatch({
    type: 'CONSTRUCT_BUILDING',
    faction: 'rome',
    cityId: 'carthage',
    buildingId: 'villa_rustica',
  });
  assert.equal(foreignCity.ok, false);

  // Zerstörte römische Stadt
  gameState.map.cities.syracuse.razed = true;
  const razedCity = dispatcher.dispatch({
    type: 'CONSTRUCT_BUILDING',
    faction: 'rome',
    cityId: 'syracuse',
    buildingId: 'villa_rustica',
  });
  assert.equal(razedCity.ok, false);

  // Sequenzielle Queue in derselben Stadt (Horreum Stufe 1–4 mit Wirtschaft Stufe 4: 50 / 50 / 80 / 110 Ticks)
  rome.research.levels.economy = 4;
  const h1 = dispatcher.dispatch({
    type: 'CONSTRUCT_BUILDING',
    faction: 'rome',
    cityId: 'rome',
    buildingId: 'horreum',
  });
  const h2 = dispatcher.dispatch({
    type: 'CONSTRUCT_BUILDING',
    faction: 'rome',
    cityId: 'rome',
    buildingId: 'horreum',
  });
  const h3 = dispatcher.dispatch({
    type: 'CONSTRUCT_BUILDING',
    faction: 'rome',
    cityId: 'rome',
    buildingId: 'horreum',
  });
  const h4 = dispatcher.dispatch({
    type: 'CONSTRUCT_BUILDING',
    faction: 'rome',
    cityId: 'rome',
    buildingId: 'horreum',
  });
  assert.equal(h1.ok, true);
  assert.equal(h2.ok, true);
  assert.equal(h3.ok, true);
  assert.equal(h4.ok, true);
  assert.equal(h1.order.readyAtBaseTick, 50);
  assert.equal(h2.order.readyAtBaseTick, 100);
  assert.equal(h3.order.readyAtBaseTick, 180);
  assert.equal(h4.order.readyAtBaseTick, 290);

  // Überschreiten von maxLevel (Horreum maxLevel = 4) wird sauber abgelehnt
  const h5 = dispatcher.dispatch({
    type: 'CONSTRUCT_BUILDING',
    faction: 'rome',
    cityId: 'rome',
    buildingId: 'horreum',
  });
  assert.equal(h5.ok, false);
  assert.equal(h5.reason, 'Maximale Ausbaustufe erreicht');
});
