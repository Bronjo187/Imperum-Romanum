import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule } from '../src/gameplay/campaignModule.js';
import { ResearchModule } from '../src/gameplay/researchModule.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';

function createSimHarness() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem(eventBus);
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  gameState.map.cities = mapGrid.cities;
  gameState.map.ports = mapGrid.ports;

  const prng = new SeededPRNG(123456);
  const unitsModule = new UnitsModule({
    gameState,
    mapGrid,
    eventBus,
    spawnDefaults: false,
  });
  const researchModule = new ResearchModule({
    gameState,
    eventBus,
    mapGrid,
  });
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
    spawnItalianRivals: true,
  });
  const dispatcher = new CommandDispatcher({
    unitsModule,
    campaignModule,
    researchModule,
    eventBus,
  });

  let tick = 0;
  let day = 0;
  const advanceDays = (days) => {
    for (let d = 0; d < days; d++) {
      for (let t = 0; t < 10; t++) {
        tick += 1;
        gameState.units.baseTicksProcessed = tick;
        eventBus.emit('time:baseTick', { tick });
      }
      day += 1;
      gameState.units.dayTicksProcessed = day;
      eventBus.emit('time:dayTick', { day, tick, date: { formatted: `Tag ${day}` } });
    }
  };

  return {
    eventBus,
    gameState,
    mapGrid,
    unitsModule,
    researchModule,
    campaignModule,
    dispatcher,
    advanceDays,
  };
}

test('Symmetrischer KI-State & deterministisches Wachstum ohne Bankrott oder Überproduktion', () => {
  const { gameState, mapGrid, unitsModule, advanceDays } = createSimHarness();

  // 1) Symmetrischer Startzustand (500 v. Chr.)
  for (const factionId of ['etruscans', 'samnites', 'magna_graecia', 'carthage']) {
    const f = gameState.factions[factionId];
    assert.ok(f, `Fraktion ${factionId} muss existieren`);
    assert.equal(f.isAI, true);
    assert.equal(f.armyUnlocked, true);
    assert.ok(f.treasury >= 85 && f.treasury <= 105, `${factionId} moderates Startgold`);
    assert.ok(f.grain >= 90 && f.grain <= 120, `${factionId} Basis-Getreide`);
    assert.equal(f.research.levels.economy, 1);
    assert.equal(f.research.levels.army, 1);
    assert.ok(Array.isArray(f.barracksQueue));
    assert.ok(Array.isArray(f.constructionQueue));
  }

  for (const factionId of ['etruscans', 'samnites', 'magna_graecia']) {
    const startUnits = unitsModule
      .getAllUnits()
      .filter((u) => u.alive && u.faction === factionId && u.domain === 'land');
    assert.equal(startUnits.length, 1, `${factionId} startet mit genau 1 kleinen Truppe`);
    assert.equal(startUnits[0].landClass, 'centuria');
  }

  // 2) Über 180 Spieltage deterministisch simulieren
  advanceDays(180);

  for (const factionId of ['etruscans', 'samnites', 'magna_graecia']) {
    const f = gameState.factions[factionId];
    const cityId = f.cities[0];
    const city = mapGrid.getCity(cityId);
    assert.ok(city && city.buildings, `Stadt ${cityId} besitzt Gebäude`);

    const builtLevels =
      (city.buildings.villa_rustica || 0) +
      (city.buildings.macellum || 0) +
      (city.buildings.castra || 0) +
      (city.buildings.akademie || 0);
    assert.ok(builtLevels >= 2, `${factionId} muss Gebäude ausgebaut haben (aktuell ${builtLevels})`);

    // Forschung gestartet oder bereits auf Stufe >= 2
    assert.ok(
      f.research.levels.economy >= 2 || f.research.active !== null,
      `${factionId} muss Forschung gestartet oder abgeschlossen haben`
    );

    // Kein Bankrott und kein Hunger
    assert.ok(f.treasury > 0, `${factionId} darf nicht bankrott sein (Gold: ${f.treasury})`);
    assert.ok(f.grain > 0, `${factionId} darf nicht verhungern (Getreide: ${f.grain})`);

    // Stadt-Cap im Frieden: max. 2 Land-Einheiten & max. 3 cohortWeight bei 1 Stadt
    const landUnits = unitsModule
      .getAllUnits()
      .filter((u) => u.alive && u.faction === factionId && u.domain === 'land');
    const totalWeight = landUnits.reduce((sum, u) => sum + (u.cohortWeight || 1), 0);

    assert.ok(landUnits.length >= 2, `${factionId} baut auf Friedens-Cap aus (Einheiten: ${landUnits.length})`);
    assert.ok(landUnits.length <= 2, `${factionId} überschreitet Friedens-Einheitenlimit nicht (${landUnits.length})`);
    assert.ok(totalWeight <= 3, `${factionId} überschreitet Friedens-Gewichtslimit nicht (${totalWeight})`);
  }
});

test('KI-Fraktion baut nach Verlust ihrer Truppen über ~1–2 Spieljahre wieder Einheiten auf und verschmilzt bei Heer II', () => {
  const { gameState, unitsModule, advanceDays } = createSimHarness();

  // Erst 90 Tage Wirtschaft aufbauen lassen
  advanceDays(90);

  // Alle Truppen der Etrusker entfernen (simulierter Totalverlust)
  const etruscanUnits = unitsModule
    .getAllUnits()
    .filter((u) => u.alive && u.faction === 'etruscans');
  assert.ok(etruscanUnits.length >= 1);
  for (const u of etruscanUnits) {
    unitsModule.removeUnit(u.id);
  }
  assert.equal(
    unitsModule.getAllUnits().filter((u) => u.alive && u.faction === 'etruscans').length,
    0
  );

  // Über ~1 Spieljahr (365 Tage) wieder aufbauen lassen
  advanceDays(365);

  const rebuilt = unitsModule
    .getAllUnits()
    .filter((u) => u.alive && u.faction === 'etruscans' && u.domain === 'land');
  assert.ok(rebuilt.length >= 1, 'Etrusker müssen nach Verlust neue Einheiten rekrutieren');
  assert.ok(rebuilt.length <= 2, 'Etrusker bleiben im Frieden innerhalb des Stadt-Caps');
  assert.ok(gameState.factions.etruscans.treasury > 0, 'Etrusker bleiben solvent');

  // Test Merge-Verhalten: sobald Heer II erforscht ist und 2 nahe Centurien existieren -> Kohorte
  gameState.factions.samnites.research.levels.army = 2;
  advanceDays(60);
  const samniteUnits = unitsModule
    .getAllUnits()
    .filter((u) => u.alive && u.faction === 'samnites' && u.domain === 'land');
  assert.ok(
    samniteUnits.some((u) => u.landClass === 'cohors'),
    'Samniten müssen bei Heer II Kohorte rekrutieren oder aus 2 Centurien verschmelzen'
  );
});

test('DEV_SPAWN_UNIT spawnt Land- und See-Einheiten sofort ohne Dilectus, Forschung oder Goldkosten', () => {
  const { gameState, mapGrid, dispatcher } = createSimHarness();

  // Rom startet 500 v. Chr. mit gesperrtem Heer (armyUnlocked === false) und Stufe 1 Forschung
  assert.equal(gameState.factions.rome.armyUnlocked, false);
  const goldBefore = gameState.factions.rome.treasury;

  // 1) Land-Einheit (legio) für Rom ohne Dilectus & ohne Heer III
  const landRes = dispatcher.dispatch({
    type: 'DEV_SPAWN_UNIT',
    faction: 'rome',
    unitClass: 'legio',
  });
  assert.equal(landRes.ok, true);
  assert.equal(landRes.unit.faction, 'rome');
  assert.equal(landRes.unit.landClass, 'legio');
  assert.equal(landRes.unit.domain, 'land');
  assert.equal(landRes.unit.fogDirty, true);
  assert.deepEqual(landRes.unit.prevPos, landRes.unit.currPos);
  assert.equal(
    mapGrid.isPassable(landRes.unit.currentTile.col, landRes.unit.currentTile.row, 'land'),
    true
  );
  assert.equal(gameState.factions.rome.treasury, goldBefore, 'DEV_SPAWN_UNIT kostet kein Gold');

  // 2) See-Einheit (quinquereme) für Rom ohne Flotte III
  const seaRes = dispatcher.dispatch({
    type: 'DEV_SPAWN_UNIT',
    faction: 'rome',
    unitClass: 'quinquereme',
  });
  assert.equal(seaRes.ok, true);
  assert.equal(seaRes.unit.faction, 'rome');
  assert.equal(seaRes.unit.shipClass, 'quinquereme');
  assert.equal(seaRes.unit.domain, 'sea');
  assert.equal(seaRes.unit.fogDirty, true);
  assert.deepEqual(seaRes.unit.prevPos, seaRes.unit.currPos);
  assert.equal(
    mapGrid.isPassable(seaRes.unit.currentTile.col, seaRes.unit.currentTile.row, 'sea'),
    true
  );

  // 3) Ziel-Fraktion via targetFaction (z. B. etruscans)
  const rivalRes = dispatcher.dispatch({
    type: 'DEV_SPAWN_UNIT',
    faction: 'rome',
    unitClass: 'cohors',
    targetFaction: 'etruscans',
  });
  assert.equal(rivalRes.ok, true);
  assert.equal(rivalRes.unit.faction, 'etruscans');
  assert.equal(rivalRes.unit.landClass, 'cohors');
  assert.equal(
    mapGrid.isPassable(rivalRes.unit.currentTile.col, rivalRes.unit.currentTile.row, 'land'),
    true
  );

  // 4) Ungültige Klasse wird sauber abgewiesen
  const invalidRes = dispatcher.dispatch({
    type: 'DEV_SPAWN_UNIT',
    faction: 'rome',
    unitClass: /** @type {any} */ ('transport'),
  });
  assert.equal(invalidRes.ok, false);
});
