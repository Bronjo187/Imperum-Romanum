import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { TIME_CONFIG } from '../src/time/timeConfig.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule, CAMPAIGN_CONFIG } from '../src/gameplay/campaignModule.js';
import { ROME_GRAIN_ECONOMY_DEFAULTS } from '../src/gameplay/buildingsModule.js';
import { CURIA_CONFIG, computeMilitaryGrainUpkeep, computeMilitaryUpkeep } from '../src/gameplay/politicsModule.js';
import { FogOfWarModule } from '../src/fog/fogOfWar.js';
import { spawnStartFleet } from './helpers/startFleet.mjs';

function createConquestHarness({
  seed = 1337,
  spawnCaravan = false,
  spawnPirate = false,
  spawnBarbarian = false,
  spawnCarthage = false,
} = {}) {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused: false });
  const gameState = new GameState({ timeSystem, eventBus });
  gameState.factions.rome.armyUnlocked = true;
  gameState.factions.rome.research.levels.army = 1;
  gameState.diplomacy.relations['carthage:rome'].status = 'war';
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  spawnStartFleet(unitsModule, mapGrid);
  const prng = new SeededPRNG(seed, gameState);
  const campaignModule = new CampaignModule({
    gameState,
    mapGrid,
    unitsModule,
    eventBus,
    prng,
    spawnCaravan,
    spawnPirate,
    spawnBarbarian,
    spawnCarthage,
  });
  const fogOfWar = new FogOfWarModule({ gameState, mapGrid, unitsModule, eventBus });
  campaignModule.setFogOfWar(fogOfWar);
  const dispatcher = new CommandDispatcher({ unitsModule, eventBus });

  function stepBaseTicks(ticks) {
    const startTick = timeSystem.getSnapshot().ticks.base;
    const targetTick = startTick + ticks;
    let guard = 0;
    while (timeSystem.getSnapshot().ticks.base < targetTick && guard < ticks * 20) {
      timeSystem.advance(0.05);
      guard += 1;
    }
    assert.equal(timeSystem.getSnapshot().ticks.base, targetTick, 'Exakte Basis-Tick-Anzahl erwartet');
  }

  function stepDays(days) {
    stepBaseTicks(days * TIME_CONFIG.BASE_TICKS_PER_DAY);
  }

  return {
    eventBus,
    timeSystem,
    gameState,
    mapGrid,
    unitsModule,
    prng,
    campaignModule,
    fogOfWar,
    dispatcher,
    stepBaseTicks,
    stepDays,
  };
}

function placeUnitAt(unit, col, row) {
  unit.currPos.x = col;
  unit.currPos.y = row;
  unit.prevPos.x = col;
  unit.prevPos.y = row;
  unit.currentTile.col = col;
  unit.currentTile.row = row;
  unit.path.length = 0;
  unit.pathIndex = 0;
  unit.state = 'idle';
}

test('Eroberung (1): Feindliche Städte & Lager besitzen vollständige Kampf-, Steuer-, Unterhalts- & Loyalitätswerte', () => {
  const grid = new MapGrid();
  const hostileIds = ['carthage', 'utica', 'barbarianCamp', 'capBonCamp', 'numidianCamp'];

  // Zero-GC: getAllCities liefert dieselbe gecachte Array-Referenz
  assert.strictEqual(grid.getAllCities(), grid.getAllCities());

  for (const id of hostileIds) {
    const city = grid.getCity(id);
    assert.ok(city, `Ziel "${id}" fehlt`);
    assert.ok(city.maxGarrisonHp > 0 && city.garrisonHp === city.maxGarrisonHp);
    assert.ok(city.defenseAttack > 0);
    assert.ok(city.taxIncomePerDay > 0);
    assert.ok(city.upkeepGrainPerDay > 0);
    assert.ok(city.loyalty >= 0 && city.loyalty <= 100);
    assert.equal(city.razed, false);
    assert.equal(city.occupied, false);
    assert.ok(city.razeLoot > city.occupyLoot, `${id}: razeLoot muss größer als occupyLoot sein`);
  }
});

test('Eroberung (2): ATTACK_TARGET über CommandDispatcher (JSON-fähig, A*-Marsch, Validierung & Abbruch)', () => {
  const { dispatcher, unitsModule, mapGrid } = createConquestHarness();
  const legion = unitsModule.getUnitById(1);
  const camp = mapGrid.getCity('barbarianCamp');

  // JSON-Roundtrip beweist Multiplayer-Serialisierbarkeit
  const cmd = JSON.parse(
    JSON.stringify({
      type: 'ATTACK_TARGET',
      faction: 'rome',
      unitId: 1,
      targetId: 'barbarianCamp',
      mode: 'raze',
    })
  );
  const res = dispatcher.dispatch(cmd);
  assert.equal(res.ok, true);
  assert.equal(res.targetId, 'barbarianCamp');
  assert.equal(res.mode, 'raze');
  assert.ok(res.pathLength > 5);
  assert.equal(legion.state, 'moving');
  assert.equal(legion.targetId, 'barbarianCamp');
  assert.equal(legion.conquestMode, 'raze');
  assert.equal(legion.path[legion.path.length - 1].col, camp.col);
  assert.equal(legion.path[legion.path.length - 1].row, camp.row);

  // Ablehnungen prüfen
  assert.equal(
    dispatcher.dispatch({ type: 'ATTACK_TARGET', faction: 'rome', unitId: 1, targetId: 'barbarianCamp', mode: 'annex' })
      .reason,
    'invalid_mode'
  );
  assert.equal(
    dispatcher.dispatch({ type: 'ATTACK_TARGET', faction: 'rome', unitId: 2, targetId: 'utica', mode: 'occupy' })
      .reason,
    'invalid_domain'
  );
  assert.equal(
    dispatcher.dispatch({ type: 'ATTACK_TARGET', faction: 'rome', unitId: 1, targetId: 'rome', mode: 'occupy' })
      .reason,
    'not_hostile'
  );
  assert.equal(
    dispatcher.dispatch({ type: 'ATTACK_TARGET', faction: 'rome', unitId: 1, targetId: 'unbekannt', mode: 'raze' })
      .reason,
    'target_not_found'
  );
  assert.equal(
    dispatcher.dispatch({ type: 'ATTACK_TARGET', faction: 'carthage', unitId: 1, targetId: 'utica', mode: 'raze' })
      .reason,
    'unauthorized_faction'
  );

  // CANCEL_ORDER bereinigt targetId und conquestMode sauber
  const cancelRes = dispatcher.dispatch({ type: 'CANCEL_ORDER', faction: 'rome', unitId: 1 });
  assert.equal(cancelRes.ok, true);
  assert.equal(legion.targetId, null);
  assert.equal(legion.conquestMode, null);
});

test('Eroberung (3): Utica einnehmen, dann RAZE_CITY (razed: true, hohe Beute, keine Steuern/Pflichten) & Lager-Respawn', () => {
  const { dispatcher, campaignModule, unitsModule, mapGrid, gameState, eventBus, stepBaseTicks, stepDays } =
    createConquestHarness({ seed: 2026 });

  const rome = gameState.factions.rome;
  const utica = mapGrid.getCity('utica');
  const legion = unitsModule.getUnitById(1);
  placeUnitAt(legion, utica.col, utica.row);

  let razedEvent = null;
  eventBus.on('campaign:targetRazed', (e) => {
    razedEvent = e;
  });

  // Städte lassen sich nicht direkt zerstören
  dispatcher.setCampaignModule(campaignModule);
  assert.equal(
    dispatcher.dispatch({ type: 'ATTACK_TARGET', faction: 'rome', unitId: legion.id, targetId: 'utica', mode: 'raze' })
      .reason,
    'invalid_mode'
  );

  const orderRes = dispatcher.dispatch({
    type: 'ATTACK_TARGET',
    faction: 'rome',
    unitId: legion.id,
    targetId: 'utica',
    mode: 'occupy',
  });
  assert.equal(orderRes.ok, true);

  const dailyUpkeep = computeMilitaryUpkeep(gameState, 'rome');
  // Basis-Ticks bis Garnison fällt
  stepBaseTicks(60);
  assert.equal(utica.faction, 'rome');
  assert.equal(utica.razed, false);

  const treasuryBefore = rome.politics.treasury;
  const milBefore = rome.politics.factions.militarists;
  assert.equal(dispatcher.dispatch({ type: 'RAZE_CITY', faction: 'rome', cityId: 'utica' }).ok, true);

  assert.ok(razedEvent, 'campaign:targetRazed Event muss ausgelöst worden sein');
  assert.equal(utica.garrisonHp, 0);
  assert.equal(utica.razed, true);
  assert.equal(utica.occupied, false);
  assert.equal(utica.faction, 'neutral');
  assert.equal(rome.politics.treasury, treasuryBefore + utica.razeLoot);
  assert.equal(
    rome.politics.factions.militarists,
    Math.min(100, milBefore + utica.razeMilitaristsDelta)
  );
  assert.equal(legion.targetId, null);
  assert.equal(legion.conquestMode, null);

  // Zerstörte Stadt generiert im Tages-Tick weder Steuern noch Getreide-Unterhalt (nur Basis-Gold & Militär-Unterhalt)
  const treasuryAfterRaze = rome.politics.treasury;
  const grainBeforeDay = rome.grain;
  stepDays(1);
  assert.equal(
    rome.politics.treasury,
    treasuryAfterRaze + rome.baseGoldPerDay - dailyUpkeep,
    'Zerstörte Stadt liefert keine Steuern (nur Basis-Gold & Militär-Unterhalt)'
  );
  const dailyGrainUpkeep = computeMilitaryGrainUpkeep(gameState, 'rome');
  assert.equal(
    rome.grain,
    grainBeforeDay + ROME_GRAIN_ECONOMY_DEFAULTS.BASE_PRODUCTION - CAMPAIGN_CONFIG.DAILY_GRAIN_CONSUMPTION - dailyGrainUpkeep,
    'Zerstörte Stadt verursacht keinen zusätzlichen Getreide-Unterhalt (nur Eigenproduktion - Basis - Truppen)'
  );

  // Erneuter Angriff auf zerstörte Stadt wird abgelehnt
  const retryRes = dispatcher.dispatch({
    type: 'ATTACK_TARGET',
    faction: 'rome',
    unitId: legion.id,
    targetId: 'utica',
    mode: 'occupy',
  });
  assert.equal(retryRes.ok, false);
  assert.equal(retryRes.reason, 'target_razed');

  // Jetzt Lager (barbarianCamp) räumen -> Respawn-Cooldown prüfen
  const camp = mapGrid.getCity('barbarianCamp');
  legion.hp = legion.maxHp;
  placeUnitAt(legion, camp.col, camp.row);

  const campOrder = dispatcher.dispatch({
    type: 'ATTACK_TARGET',
    faction: 'rome',
    unitId: legion.id,
    targetId: 'barbarianCamp',
    mode: 'raze',
  });
  assert.equal(campOrder.ok, true);
  stepBaseTicks(45);

  assert.equal(camp.razed, true);
  assert.ok(camp.respawnReadyAtTick > 0, 'Geräumtes Lager muss Integer-Respawn-Ziel-Tick besitzen');

  // Legion abziehen, damit Lager nach Ablauf des Cooldowns wieder respawnen kann
  const romePoi = mapGrid.getPoi('rome');
  placeUnitAt(legion, romePoi.col, romePoi.row);
  stepBaseTicks(CAMPAIGN_CONFIG.CAMP_RESPAWN_TICKS + 5);

  assert.equal(camp.razed, false, 'Lager muss nach Respawn-Cooldown wiederhergestellt sein');
  assert.equal(camp.faction, 'barbarians');
  assert.equal(camp.garrisonHp, camp.maxGarrisonHp);
});

test('Eroberung (4): ATTACK_TARGET mode="occupy" — Einnahme von Utica, tägliche Steuern, Versorgung & steigende Loyalität', () => {
  const { dispatcher, unitsModule, mapGrid, gameState, eventBus, stepBaseTicks, stepDays } =
    createConquestHarness({ seed: 4242 });

  const rome = gameState.factions.rome;
  const utica = mapGrid.getCity('utica');
  const uticaPort = mapGrid.getPort('uticaPort');
  const legion = unitsModule.getUnitById(1);
  placeUnitAt(legion, utica.col, utica.row);

  const treasuryStart = rome.politics.treasury;
  let occupiedEvent = null;
  eventBus.on('campaign:targetOccupied', (e) => {
    occupiedEvent = e;
  });

  const orderRes = dispatcher.dispatch({
    type: 'ATTACK_TARGET',
    faction: 'rome',
    unitId: legion.id,
    targetId: 'utica',
    mode: 'occupy',
  });
  assert.equal(orderRes.ok, true);

  // Bis Garnison fällt (noch vor Tages-Tick oder direkt nach Eroberung messen)
  stepBaseTicks(55);

  assert.ok(occupiedEvent, 'campaign:targetOccupied Event muss ausgelöst worden sein');
  assert.equal(utica.faction, 'rome');
  assert.equal(utica.occupied, true);
  assert.equal(utica.razed, false);
  assert.equal(uticaPort.faction, 'rome', 'Verknüpfter Seehafen muss ebenfalls zu Rom wechseln');
  assert.ok(rome.cities.includes('utica'));
  assert.ok(rome.ports.includes('uticaPort'));
  assert.ok(occupiedEvent.loot === utica.occupyLoot);
  assert.ok(occupiedEvent.loot < utica.razeLoot);
  const dailyUpkeep = computeMilitaryUpkeep(gameState, 'rome');
  assert.ok(rome.politics.treasury >= treasuryStart + utica.occupyLoot - 5 * dailyUpkeep);

  // Exakten Tages-Tick mit gesicherter Ordnung (Legion vor Ort) und vollem Getreide prüfen
  rome.grain = 100;
  utica.loyalty = CAMPAIGN_CONFIG.OCCUPY_INITIAL_LOYALTY;
  const treasuryBeforeDay = rome.politics.treasury;
  const grainBeforeDay = rome.grain;
  const loyaltyBeforeDay = utica.loyalty;

  stepDays(1);

  const effectiveTax = Math.round(utica.taxIncomePerDay * CURIA_CONFIG.OPTIMATES_TAX_BONUS_MULT);
  // Utica hat einen Seehafen: die Steuer wartet auf die Goldfähre statt direkt gebucht zu werden
  const inTransit = unitsModule.getAllUnits().reduce((sum, u) => sum + (u.cargoGold || 0), 0);
  assert.ok(utica.pendingTradeGold + inTransit >= effectiveTax);
  const expectedNetGold = rome.baseGoldPerDay - utica.upkeepGoldPerDay - dailyUpkeep;
  assert.equal(
    rome.politics.treasury,
    treasuryBeforeDay + expectedNetGold,
    'Tägliche Steuereinnahmen (+15% Optimaten-Bonus) abzüglich Garnisons-Sold & Militär-Unterhalt müssen gebucht werden'
  );
  const dailyGrainUpkeep = computeMilitaryGrainUpkeep(gameState, 'rome');
  assert.equal(
    rome.grain,
    grainBeforeDay + ROME_GRAIN_ECONOMY_DEFAULTS.BASE_PRODUCTION - CAMPAIGN_CONFIG.DAILY_GRAIN_CONSUMPTION - dailyGrainUpkeep - utica.upkeepGrainPerDay,
    'Täglicher Getreide-Unterhalt der besetzten Stadt & Truppen (inkl. Eigenproduktion) muss gebucht werden'
  );
  assert.equal(
    utica.loyalty,
    loyaltyBeforeDay + CAMPAIGN_CONFIG.OCCUPY_LOYALTY_GAIN_GUARDED,
    'Loyalität muss bei Getreide > 0 und gesicherter Ordnung steigen'
  );
});

test('Eroberung (5): Pflichten bei Hunger & fehlender Ordnung — Loyalität sinkt unter 20 und löst Aufstand/Rückfall aus', () => {
  const { dispatcher, unitsModule, mapGrid, gameState, eventBus, stepBaseTicks, stepDays } =
    createConquestHarness({ seed: 777 });

  const rome = gameState.factions.rome;
  const utica = mapGrid.getCity('utica');
  const uticaPort = mapGrid.getPort('uticaPort');
  const legion = unitsModule.getUnitById(1);
  placeUnitAt(legion, utica.col, utica.row);

  dispatcher.dispatch({
    type: 'ATTACK_TARGET',
    faction: 'rome',
    unitId: legion.id,
    targetId: 'utica',
    mode: 'occupy',
  });
  stepBaseTicks(55);
  assert.equal(utica.faction, 'rome');
  assert.equal(utica.occupied, true);

  // Legion verlässt die Stadt & Getreide auf 0 -> Ordnung unsicher + Hunger
  const romePoi = mapGrid.getPoi('rome');
  placeUnitAt(legion, romePoi.col, romePoi.row);
  rome.grain = 0;
  utica.loyalty = 40;

  let unrestCount = 0;
  let revoltedEvent = null;
  eventBus.on('campaign:cityUnrest', () => {
    unrestCount += 1;
  });
  eventBus.on('campaign:cityRevolted', (e) => {
    revoltedEvent = e;
  });

  // 1 Tag -> Loyalität sinkt um OCCUPY_LOYALTY_LOSS_STARVATION (6)
  stepDays(1);
  assert.equal(utica.loyalty, 40 - CAMPAIGN_CONFIG.OCCUPY_LOYALTY_LOSS_STARVATION);

  // Weitere Tage bis Loyalität < 20 und Aufstand auslöst
  stepDays(6);

  assert.ok(unrestCount >= 1, 'Bei loyalty < 20 muss Unruhe-Event ausgelöst werden');
  assert.ok(revoltedEvent, 'Anhaltend niedrige Loyalität (< 20) muss Aufstand/Rückfall auslösen');
  assert.equal(utica.faction, 'carthage', 'Stadt muss an ursprüngliche Fraktion zurückfallen');
  assert.equal(utica.occupied, false);
  assert.equal(uticaPort.faction, 'carthage');

  // Nach Rückfall keine Steuern mehr für Rom (nur Basis-Gold & regulärer Militär-Unterhalt)
  const treasuryAfterRevolt = rome.politics.treasury;
  const dailyUpkeep = computeMilitaryUpkeep(gameState, 'rome');
  stepDays(1);
  assert.equal(rome.politics.treasury, treasuryAfterRevolt + rome.baseGoldPerDay - dailyUpkeep);
});

test('Eroberung (6): Schutzpflicht — Unbewachte besetzte Stadt wird von feindlichem Trupp zurückerobert', () => {
  const { dispatcher, unitsModule, mapGrid, eventBus, stepBaseTicks } = createConquestHarness({
    seed: 9001,
  });

  const utica = mapGrid.getCity('utica');
  const legion = unitsModule.getUnitById(1);
  placeUnitAt(legion, utica.col, utica.row);

  dispatcher.dispatch({
    type: 'ATTACK_TARGET',
    faction: 'rome',
    unitId: legion.id,
    targetId: 'utica',
    mode: 'occupy',
  });
  stepBaseTicks(55);
  assert.equal(utica.faction, 'rome');
  assert.equal(utica.occupied, true);

  // Legion zieht ab -> Utica bleibt unbewacht
  const romePoi = mapGrid.getPoi('rome');
  placeUnitAt(legion, romePoi.col, romePoi.row);

  // Feindlicher karthagischer Trupp greift die unbewachte Stadt an
  const raider = unitsModule.spawnUnit({
    name: 'Punische Rückeroberer',
    faction: 'carthage',
    type: 'carthageArmy',
    col: utica.col,
    row: utica.row,
  });

  let recapturedEvent = null;
  eventBus.on('campaign:cityRecaptured', (e) => {
    recapturedEvent = e;
  });

  stepBaseTicks(40);

  assert.ok(recapturedEvent, 'Unbewachte Stadt muss von feindlichem Trupp zurückerobert werden');
  assert.equal(recapturedEvent.capturedBy, 'carthage');
  assert.equal(utica.faction, 'carthage');
  assert.equal(utica.occupied, false);
  assert.ok(utica.garrisonHp > 0);
  assert.equal(raider.alive, true);
});

test('Eroberung (7): Determinismus — Identischer Mulberry32-Seed erzeugt exakt identischen Belagerungsverlauf', () => {
  function runOnce() {
    const h = createConquestHarness({ seed: 55555 });
    const utica = h.mapGrid.getCity('utica');
    const legion = h.unitsModule.getUnitById(1);
    placeUnitAt(legion, utica.col, utica.row);

    h.dispatcher.dispatch({
      type: 'ATTACK_TARGET',
      faction: 'rome',
      unitId: legion.id,
      targetId: 'utica',
      mode: 'occupy',
    });

    h.stepBaseTicks(80);
    return {
      legionHp: legion.hp,
      garrisonHp: utica.garrisonHp,
      loyalty: utica.loyalty,
      treasury: h.gameState.factions.rome.politics.treasury,
      grain: h.gameState.factions.rome.grain,
      prngState: h.gameState.prngState,
    };
  }

  const runA = runOnce();
  const runB = runOnce();
  assert.deepEqual(runA, runB);
});
