import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { DIPLOMACY_CONFIG } from '../src/gameplay/diplomacyModule.js';
import { EventBus } from '../src/core/eventBus.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule, getEffectiveAttack } from '../src/gameplay/campaignModule.js';
import {
  ResearchModule,
  RESEARCH_CATALOG,
  checkBuildingResearchUnlock,
  ensureResearchState,
  evaluateResearchRequirements,
  getAllResearchNodeStatuses,
  getCombatVictories,
  getEffectiveResearchDurationTicks,
  getResearchBonuses,
  recordCombatVictory,
} from '../src/gameplay/researchModule.js';
import {
  BUILDINGS_CATALOG,
  getBuildingGoldUpkeep,
  getBuildingIdsByCategory,
  getBuildingLevelTotal,
  getCityRecruitTicks,
  getRomeBuildingGoldIncome,
  getRomeBuildingGoldUpkeep,
  getRomeGrainEconomy,
  getRomeHighestAcademyLevel,
  getRomeMaxGrain,
  getRomeResearchDurationMultiplier,
} from '../src/gameplay/buildingsModule.js';
import { computeMilitaryGrainUpkeep, computePeopleDailyDrift } from '../src/gameplay/politicsModule.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import { SeededPRNG } from '../src/core/prng.js';
import { spawnStartFleet } from './helpers/startFleet.mjs';

function createHarness() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  gameState.factions.rome.armyUnlocked = true;
  gameState.factions.rome.research.levels.army = 1;
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  spawnStartFleet(unitsModule, mapGrid);
  const prng = new SeededPRNG(gameState.prngState, gameState);
  const campaignModule = new CampaignModule({ gameState, mapGrid, unitsModule, eventBus, prng });
  const researchModule = new ResearchModule({ gameState, eventBus, mapGrid });
  const dispatcher = new CommandDispatcher({
    unitsModule,
    campaignModule,
    researchModule,
    eventBus,
  });
  return { eventBus, timeSystem, gameState, mapGrid, unitsModule, campaignModule, researchModule, dispatcher };
}

describe('Forschungssystem (0-Gold, Meilensteine, Akademie & Early-Game-Ökonomie)', () => {
  it('Alt-State-Kompatibilität, 0-Gold-Forschung, 14/100/210-Tage-Dauer & max. 1 laufende Forschung', () => {
    const { eventBus, gameState, mapGrid, unitsModule, dispatcher } = createHarness();

    // Alt-State ohne research und ohne landVictories/seaVictories simulieren
    delete gameState.factions.rome.research;
    delete gameState.factions.rome.stats.landVictories;
    delete gameState.factions.rome.stats.seaVictories;
    gameState.factions.rome.stats.barbariansDefeated = 2;
    gameState.factions.rome.stats.piratesDefeated = 1;

    const ensured = ensureResearchState(gameState.factions.rome);
    assert.deepEqual(ensured.levels, { economy: 1, army: 1, navy: 1 });
    assert.equal(ensured.active, null);
    assert.deepEqual(getCombatVictories(gameState, 'rome'), { landVictories: 2, seaVictories: 1 });

    // Start-Einheiten bleiben intakt
    const romanUnits = unitsModule.getAllUnits().filter((u) => u.faction === 'rome' && u.alive);
    assert.ok(romanUnits.length >= 2);

    // Katalog-Eckdaten: 0 Gold überall, Basisdauer 0 / 28 / 200 / 420 Tage
    for (const branch of ['economy', 'army', 'navy']) {
      assert.deepEqual(
        RESEARCH_CATALOG[branch].levels.map((l) => [l.costGold, l.durationDays]),
        [[0, 0], [0, 28], [0, 200], [0, 420]]
      );
    }

    // Wirtschaft Stufe II benötigt min. 2 Wirtschaftsgebäude -> ohne Gebäude gesperrt
    gameState.factions.rome.politics.treasury = 0;
    const ecoBlocked = dispatcher.dispatch({ type: 'START_RESEARCH', faction: 'rome', branch: 'economy' });
    assert.equal(ecoBlocked.ok, false);
    assert.match(ecoBlocked.reason, /Voraussetzungen nicht erfüllt/i);

    // Nach 2 gebauten Wirtschaftsgebäuden startet Wirtschaft II mit 0 Gold (auch bei treasury === 0!)
    const romeCity = mapGrid.getCity('rome');
    romeCity.buildings = { villa_rustica: 1, macellum: 1, horreum: 0, castra: 0, akademie: 0 };
    const startRes = dispatcher.dispatch({ type: 'START_RESEARCH', faction: 'rome', branch: 'economy' });
    assert.equal(startRes.ok, true);
    assert.equal(startRes.research.costGold, 0);
    assert.equal(startRes.research.targetLevel, 2);
    assert.equal(startRes.research.readyAtBaseTick, 280);
    assert.equal(gameState.factions.rome.politics.treasury, 0);

    // Zweite parallele Forschung muss scheitern
    const secondRes = dispatcher.dispatch({ type: 'START_RESEARCH', faction: 'rome', branch: 'army' });
    assert.equal(secondRes.ok, false);
    assert.match(secondRes.reason, /läuft bereits/i);

    // 1 Tick vor Abschluss noch Stufe 1
    eventBus.emit('time:baseTick', { tick: 279 });
    assert.equal(gameState.factions.rome.research.levels.economy, 1);
    assert.ok(gameState.factions.rome.research.active !== null);

    // Exakt bei Tick 140 abgeschlossen
    eventBus.emit('time:baseTick', { tick: 280 });
    assert.equal(gameState.factions.rome.research.levels.economy, 2);
    assert.equal(gameState.factions.rome.research.active, null);
  });

  it('Meilenstein-Voraussetzungen (Stufe II–IV) & strukturierte Statusdaten für UI', () => {
    const { gameState, mapGrid, dispatcher } = createHarness();
    const romeCity = mapGrid.getCity('rome');
    const syracuse = mapGrid.getCity('syracuse');

    // Stufe II: Heer braucht 1 Landkampf-Sieg, Flotte 1 Seesieg
    assert.equal(dispatcher.dispatch({ type: 'START_RESEARCH', faction: 'rome', branch: 'army' }).ok, false);
    assert.equal(dispatcher.dispatch({ type: 'START_RESEARCH', faction: 'rome', branch: 'navy' }).ok, false);

    recordCombatVictory(gameState, 'land', 'rome');
    recordCombatVictory(gameState, 'sea', 'rome');
    assert.equal(evaluateResearchRequirements(gameState, 'army', 2, { mapGrid }).met, true);
    assert.equal(evaluateResearchRequirements(gameState, 'navy', 2, { mapGrid }).met, true);

    // Stufe III: alle Zweige brauchen Akademie Stufe I + spezifische Meilensteine
    // castra & akademie dürfen niemals als Wirtschaftsgebäude zählen!
    romeCity.buildings = { villa_rustica: 2, macellum: 2, horreum: 0, castra: 2, akademie: 0 };
    const eco3NoAkad = evaluateResearchRequirements(gameState, 'economy', 3, { mapGrid });
    assert.equal(eco3NoAkad.met, false);
    assert.equal(eco3NoAkad.requirements[0].progressText, '0/1');
    assert.equal(eco3NoAkad.requirements[1].label, '3 Wirtschaftsgebäude auf Stufe II');
    assert.equal(eco3NoAkad.requirements[1].progressText, '2/3');

    // Akademie I + alle 3 Wirtschaftsgebäude in Rom auf Stufe II -> Wirtschaft III ohne Eroberungszwang!
    romeCity.buildings.akademie = 1;
    romeCity.buildings.horreum = 2;
    const eco3RomeOnly = evaluateResearchRequirements(gameState, 'economy', 3, { mapGrid });
    assert.equal(eco3RomeOnly.met, true);
    assert.equal(eco3RomeOnly.requirements[1].progressText, '3/3');

    // Heer III (Stufe II + Akademie I + 4 Landsiege) & Flotte III (3 Seesiege)
    gameState.factions.rome.research.levels.army = 2;
    assert.equal(evaluateResearchRequirements(gameState, 'army', 3, { mapGrid }).met, false);
    assert.equal(evaluateResearchRequirements(gameState, 'navy', 3, { mapGrid }).met, false);
    gameState.factions.rome.stats.landVictories = 4;
    gameState.factions.rome.stats.seaVictories = 3;
    assert.equal(evaluateResearchRequirements(gameState, 'army', 3, { mapGrid }).met, true);
    assert.equal(evaluateResearchRequirements(gameState, 'navy', 3, { mapGrid }).met, true);

    // Stufe IV: Akademie II + 3 kontrollierte Städte (Wirtschaft) / 10 Landsiege (Heer) / 7 Seesiege (Flotte)
    syracuse.faction = 'rome';
    const eco4Missing = evaluateResearchRequirements(gameState, 'economy', 4, { mapGrid });
    assert.equal(eco4Missing.met, false);
    assert.equal(eco4Missing.requirements[0].progressText, '1/2'); // Akademie
    assert.equal(eco4Missing.requirements[1].progressText, '2/3'); // Rom + Syrakus

    romeCity.buildings.akademie = 2;
    const carthage = mapGrid.getCity('carthage');
    carthage.faction = 'rome';
    gameState.factions.rome.research.levels.army = 3;
    carthage.razed = false;
    gameState.factions.rome.stats.landVictories = 10;
    gameState.factions.rome.stats.seaVictories = 7;

    assert.equal(evaluateResearchRequirements(gameState, 'economy', 4, { mapGrid }).met, true);
    assert.equal(evaluateResearchRequirements(gameState, 'army', 4, { mapGrid }).met, true);
    assert.equal(evaluateResearchRequirements(gameState, 'navy', 4, { mapGrid }).met, true);

    // Strukturierte Knoten-Statusdaten für UI prüfen (4 Stufen + 4 Sonderknoten)
    const statuses = getAllResearchNodeStatuses(gameState, { mapGrid });
    assert.equal(statuses.economy.length, 8);
    assert.equal(statuses.economy[0].status, 'done');
    assert.equal(statuses.economy[1].status, 'available');
    assert.equal(statuses.economy[2].effectiveDurationDays, 100); // 200 Tage × (1 - 0.50 Akademie II)
  });

  it('5. Gebäude akademie: Kosten, Unterhalt, Dauer-Reduktion (30/50/65/78 %) & Wissensstadt-Hook', () => {
    const { eventBus, gameState, mapGrid, dispatcher } = createHarness();
    const rome = gameState.factions.rome;
    const romeCity = mapGrid.getCity('rome');

    assert.deepEqual(BUILDINGS_CATALOG.akademie.costs, [182, 448, 1134, 2296]);
    assert.deepEqual(BUILDINGS_CATALOG.akademie.upkeepGoldByLevel, [2, 5, 10, 18]);
    assert.deepEqual(BUILDINGS_CATALOG.akademie.totalsByLevel, [0.3, 0.5, 0.65, 0.78]);
    assert.deepEqual([1, 2, 3, 4].map((l) => getBuildingGoldUpkeep('akademie', l)), [2, 5, 10, 18]);

    // Akademie bauen über CONSTRUCT_BUILDING (keine Forschungs-Sperre)
    rome.politics.treasury = 500;
    const buildAkad = dispatcher.dispatch({
      type: 'CONSTRUCT_BUILDING',
      faction: 'rome',
      cityId: 'rome',
      buildingId: 'akademie',
    });
    assert.equal(buildAkad.ok, true);
    assert.equal(rome.politics.treasury, 318);

    // Höchste Akademie bestimmt Reduktion; Unterhalt summiert über Städte
    romeCity.buildings.akademie = 1;
    assert.equal(getRomeHighestAcademyLevel(gameState, mapGrid), 1);
    assert.equal(getRomeBuildingGoldUpkeep(gameState, mapGrid), 2);
    assert.equal(getEffectiveResearchDurationTicks(gameState, 1000, { mapGrid }).effectiveTicks, 700); // -30%

    romeCity.buildings.akademie = 2;
    assert.equal(getEffectiveResearchDurationTicks(gameState, 1000, { mapGrid }).effectiveTicks, 500); // -50%

    romeCity.buildings.akademie = 3;
    assert.equal(getEffectiveResearchDurationTicks(gameState, 1000, { mapGrid }).effectiveTicks, 350); // -65%

    romeCity.buildings.akademie = 4;
    assert.equal(getRomeBuildingGoldUpkeep(gameState, mapGrid), 18);
    assert.equal(getEffectiveResearchDurationTicks(gameState, 1000, { mapGrid }).effectiveTicks, 220); // -78%

    // Erweiterbarer Multiplikator-Hook (z. B. künftige Wissensstadt Athen/Alexandria)
    const syracuse = mapGrid.getCity('syracuse');
    syracuse.faction = 'rome';
    syracuse.researchDurationMult = 0.8;
    const multInfo = getRomeResearchDurationMultiplier(gameState, mapGrid);
    assert.ok(Math.abs(multInfo.totalMultiplier - 0.22 * 0.8) < 1e-6);

    // Tages-Tick zieht Akademie-Unterhalt (18 Gold) sauber von Treasury ab (+10 Basis-Gold - 18 = -8 netto)
    for (const u of gameState.units.entities) u.alive = false;
    rome.politics.treasury = 200;
    eventBus.emit('time:dayTick', { dayTick: 1, date: { formatted: 'Tag 2' } });
    assert.equal(rome.politics.lastDailyBuildingGoldUpkeep, 18);
    assert.equal(rome.politics.treasury, 200 + rome.baseGoldPerDay + DIPLOMACY_CONFIG.PACT_TRADE_GOLD_PER_DAY - 18);
  });

  it('Sperren in commandDispatcher.js, Early-Game-Grundumsatz & alle Forschungs-Effekte', () => {
    const { gameState, mapGrid, unitsModule, campaignModule, dispatcher } = createHarness();
    const romeCity = mapGrid.getCity('rome');
    gameState.factions.rome.politics.treasury = 2000;

    // Early-Game-Grundumsatz & neue Kosten prüfen
    assert.deepEqual([1, 2, 3, 4].map((l) => getBuildingLevelTotal('villa_rustica', l)), [4, 9, 18, 34]);
    assert.deepEqual([1, 2, 3, 4].map((l) => getBuildingLevelTotal('macellum', l)), [5, 12, 24, 45]);
    assert.deepEqual([1, 2, 3, 4].map((l) => getBuildingLevelTotal('horreum', l)), [80, 220, 460, 860]);
    assert.deepEqual([1, 2, 3, 4].map((l) => getBuildingLevelTotal('castra', l)), [0.12, 0.24, 0.38, 0.55]);
    assert.ok(BUILDINGS_CATALOG.villa_rustica.costs[0] >= 56 && BUILDINGS_CATALOG.villa_rustica.costs[0] <= 77);
    assert.ok(BUILDINGS_CATALOG.macellum.costs[1] >= 105 && BUILDINGS_CATALOG.macellum.costs[1] <= 133);

    // Gebäude-Sperre ab Stufe 2, Einheiten/Schiffe & 4/4-Merge
    assert.equal(
      dispatcher.dispatch({ type: 'CONSTRUCT_BUILDING', faction: 'rome', cityId: 'rome', buildingId: 'villa_rustica' }).ok,
      true
    );
    assert.equal(
      dispatcher.dispatch({ type: 'CONSTRUCT_BUILDING', faction: 'rome', cityId: 'rome', buildingId: 'villa_rustica' }).ok,
      false
    );
    assert.equal(
      dispatcher.dispatch({ type: 'RECRUIT_LAND_UNIT', faction: 'rome', cityId: 'rome', landClass: 'cohors' }).ok,
      false
    );
    assert.equal(
      dispatcher.dispatch({ type: 'BUILD_SHIP', faction: 'rome', shipClass: 'trireme' }).ok,
      false
    );

    const c1 = unitsModule.spawnUnit({ name: 'Cohors I', faction: 'rome', type: 'legion', landClass: 'cohors', cohortWeight: 2, col: romeCity.col, row: romeCity.row });
    const c2 = unitsModule.spawnUnit({ name: 'Cohors II', faction: 'rome', type: 'legion', landClass: 'cohors', cohortWeight: 2, col: romeCity.col, row: romeCity.row });
    assert.equal(
      dispatcher.dispatch({ type: 'MERGE_UNITS', faction: 'rome', targetUnitId: c1.id, sourceUnitIds: [c2.id] }).ok,
      false
    );

    gameState.factions.rome.research.levels.army = 3;
    assert.equal(
      dispatcher.dispatch({ type: 'MERGE_UNITS', faction: 'rome', targetUnitId: c1.id, sourceUnitIds: [c2.id], allegiance: 'personal' }).ok,
      true
    );

    // Gebäude Stufe 4 + Forschungs-Effekte
    romeCity.buildings = { villa_rustica: 4, macellum: 4, horreum: 4, castra: 4, akademie: 0 };
    assert.equal(getRomeGrainEconomy(gameState, mapGrid).buildingProduction, 34);
    assert.equal(getRomeBuildingGoldIncome(gameState, mapGrid), 45);
    assert.equal(getRomeMaxGrain(gameState, mapGrid), 200 + 860);
    assert.equal(getCityRecruitTicks(gameState, 'rome', 100, mapGrid), 45);

    const driftBefore = computePeopleDailyDrift(gameState, 'rome').totalDrift;
    gameState.factions.rome.research.levels.economy = 4;
    assert.equal(getResearchBonuses(gameState, 'rome').occupiedTaxMult, 1.25);
    assert.equal(getRomeMaxGrain(gameState, mapGrid), 200 + 860 + 100);
    assert.ok(computePeopleDailyDrift(gameState, 'rome').totalDrift > driftBefore);

    const legion = unitsModule.getAllUnits().find((u) => u.faction === 'rome' && u.domain === 'land');
    gameState.factions.rome.research.levels.army = 1;
    const baseAtk = getEffectiveAttack(legion, gameState.factions.rome);
    const baseGrainUpkeep = computeMilitaryGrainUpkeep(gameState, 'rome');
    gameState.factions.rome.research.levels.army = 4;
    assert.ok(Math.abs(getEffectiveAttack(legion, gameState.factions.rome) - baseAtk * 1.3) < 1e-6);
    assert.equal(computeMilitaryGrainUpkeep(gameState, 'rome'), Math.round(baseGrainUpkeep * 0.75 * 100) / 100);

    const fleet = unitsModule.getAllUnits().find((u) => u.faction === 'rome' && u.domain === 'sea');
    const baseBudget = unitsModule.setFleetConfig(fleet.id, { shipClass: 'quinquereme', shipCount: 1 }).tileBudget;
    const baseQuinqAtk = getEffectiveAttack(fleet, gameState.factions.rome);
    gameState.factions.rome.research.levels.navy = 3;
    assert.ok(Math.abs(getEffectiveAttack(fleet, gameState.factions.rome) - baseQuinqAtk * 1.25) < 1e-6);
    unitsModule.setFleetConfig(fleet.id, { shipClass: 'trireme', shipCount: 1 });
    assert.ok(Math.abs(getEffectiveAttack(fleet, gameState.factions.rome) - 16 * 1.25) < 1e-6);
    unitsModule.setFleetConfig(fleet.id, { shipClass: 'liburna', shipCount: 1 });
    assert.equal(getEffectiveAttack(fleet, gameState.factions.rome), 12);

    gameState.factions.rome.research.levels.navy = 4;
    const l4Budget = unitsModule.setFleetConfig(fleet.id, { shipClass: 'quinquereme', shipCount: 1 }).tileBudget;
    assert.equal(l4Budget, Math.round(baseBudget * 1.35));
    const shipOrder = campaignModule.enqueueShipBuild({ faction: 'rome', shipClass: 'quinquereme' });
    assert.equal(shipOrder.ok, true);
    assert.equal(shipOrder.order.buildCost, Math.round(130 * 0.8));
    assert.equal(shipOrder.order.buildTicks, Math.round(140 * 0.75));
  });

  it('Gebäude-Kategorien (economy/army/academy) & Castra Stufe 1 nach Heer I sofort baubar', () => {
    const { gameState, dispatcher } = createHarness();
    const rome = gameState.factions.rome;
    rome.politics.treasury = 500;

    // Explizite Kategorien im Katalog prüfen
    assert.equal(BUILDINGS_CATALOG.villa_rustica.category, 'economy');
    assert.equal(BUILDINGS_CATALOG.horreum.category, 'economy');
    assert.equal(BUILDINGS_CATALOG.macellum.category, 'economy');
    assert.equal(BUILDINGS_CATALOG.castra.category, 'army');
    assert.equal(BUILDINGS_CATALOG.akademie.category, 'academy');
    assert.deepEqual(getBuildingIdsByCategory('economy').sort(), ['horreum', 'macellum', 'villa_rustica']);
    assert.deepEqual(getBuildingIdsByCategory('army'), ['castra']);
    assert.deepEqual(getBuildingIdsByCategory('academy'), ['akademie']);

    // Vor Dilectus / Heer I ist castra Stufe 1 gesperrt
    rome.armyUnlocked = false;
    rome.research.levels.army = 0;
    assert.equal(checkBuildingResearchUnlock(gameState, 'castra', 1, 'rome').ok, false);
    assert.equal(
      dispatcher.dispatch({ type: 'CONSTRUCT_BUILDING', faction: 'rome', cityId: 'rome', buildingId: 'castra' }).ok,
      false
    );

    // Nach Heer I (Bürgeraufgebot / Dilectus) ist castra Stufe 1 sofort baubar, Stufe 2 braucht Heer II
    rome.armyUnlocked = true;
    rome.research.levels.army = 1;
    assert.equal(checkBuildingResearchUnlock(gameState, 'castra', 1, 'rome').ok, true);
    assert.equal(checkBuildingResearchUnlock(gameState, 'castra', 2, 'rome').ok, false);

    const buildCastra1 = dispatcher.dispatch({
      type: 'CONSTRUCT_BUILDING',
      faction: 'rome',
      cityId: 'rome',
      buildingId: 'castra',
    });
    assert.equal(buildCastra1.ok, true);

    const buildCastra2Blocked = dispatcher.dispatch({
      type: 'CONSTRUCT_BUILDING',
      faction: 'rome',
      cityId: 'rome',
      buildingId: 'castra',
    });
    assert.equal(buildCastra2Blocked.ok, false);
  });
});
