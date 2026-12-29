// @ts-check

import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule } from '../src/gameplay/campaignModule.js';
import {
  DISABLED_RANDOM_DILEMMA_IDS,
  PoliticsModule,
  computeDilectusChance,
  computePeopleDailyDrift,
} from '../src/gameplay/politicsModule.js';
import {
  getDiplomacyRelation,
  getWorldTension,
  hasValidCasusBelli,
} from '../src/gameplay/diplomacyModule.js';
import { getResearchLevel } from '../src/gameplay/researchModule.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';

function createSetup() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  const prng = new SeededPRNG(98765, gameState);
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid, autoSpawn: true });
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
  const politicsModule = new PoliticsModule({
    gameState,
    timeSystem,
    eventBus,
    prng,
    unitsModule,
    mapGrid,
  });
  const dispatcher = new CommandDispatcher({
    unitsModule,
    politicsModule,
    campaignModule,
    eventBus,
  });

  return {
    eventBus,
    timeSystem,
    gameState,
    mapGrid,
    unitsModule,
    campaignModule,
    politicsModule,
    dispatcher,
  };
}

test('1) Rivalen-Start-Armeen (500 v. Chr.) sind in state.units registriert, Rom startet ohne Feldarmee', () => {
  const { gameState, mapGrid } = createSetup();

  const entities = gameState.units.entities;
  const romeLand = entities.filter((u) => u.alive && u.faction === 'rome' && u.domain === 'land');
  assert.equal(romeLand.length, 0);

  for (const faction of ['etruscans', 'samnites', 'magna_graecia']) {
    const rivalUnits = entities.filter((u) => u.alive && u.faction === faction && u.domain === 'land');
    assert.ok(rivalUnits.length >= 1 && rivalUnits.length <= 2, `${faction} braucht 1–2 Start-Verbände`);
    for (const u of rivalUnits) {
      assert.ok(u.landClass === 'centuria' || u.landClass === 'cohors');
      assert.equal(mapGrid.isPassable(u.currentTile.col, u.currentTile.row, 'land'), true);
    }
  }
});

test('2) PROVOKE_BORDER_INCIDENT & FABRICATE_CASUS_BELLI ermöglichen DECLARE_WAR mit 0 Abzug auf people/optimates', () => {
  const { gameState, campaignModule, dispatcher } = createSetup();

  const rome = gameState.factions.rome;
  const startTreasury = rome.politics.treasury;

  // PROVOKE_BORDER_INCIDENT: -20 Gold, -25 Beziehung, +8 worldTension, Cooldown 100 Ticks
  const prov = dispatcher.dispatch({
    type: 'PROVOKE_BORDER_INCIDENT',
    faction: 'rome',
    targetFaction: 'etruscans',
  });
  assert.equal(prov.ok, true);
  assert.equal(rome.politics.treasury, startTreasury - 20);
  assert.equal(getDiplomacyRelation(gameState, 'rome', 'etruscans').relation, -40);
  assert.equal(getWorldTension(gameState), 8);

  // Cooldown aktiv
  const provCd = dispatcher.dispatch({
    type: 'PROVOKE_BORDER_INCIDENT',
    faction: 'rome',
    targetFaction: 'etruscans',
  });
  assert.equal(provCd.ok, false);
  assert.equal(provCd.reason, 'provoke_cooldown');

  // FABRICATE_CASUS_BELLI: 100 + Beziehung (-40) = 60 Gold, 100 Ticks Dauer (10 Tage)
  const fab = dispatcher.dispatch({
    type: 'FABRICATE_CASUS_BELLI',
    faction: 'rome',
    targetFaction: 'etruscans',
  });
  assert.equal(fab.ok, true);
  assert.equal(rome.politics.treasury, startTreasury - 80);
  const rel = getDiplomacyRelation(gameState, 'rome', 'etruscans');
  assert.equal(rel.fabricatingUntilBaseTick, 100);
  assert.equal(rel.hasCasusBelli, false);

  // Nach 100 Basis-Ticks + Tages-Tick ist Casus Belli fertig
  campaignModule._currentBaseTick = 100;
  gameState.units.baseTicksProcessed = 100;
  campaignModule._onDayTick();
  assert.equal(rel.hasCasusBelli, true);
  assert.equal(hasValidCasusBelli(gameState, 'rome', 'etruscans', 100), true);

  // DECLARE_WAR MIT Casus Belli -> 0 Abzug auf people, optimates und Nachbar-Beziehungen
  const peopleBeforeCbWar = rome.people;
  const optBeforeCbWar = rome.politics.factions.optimates;
  const samRelBeforeCbWar = getDiplomacyRelation(gameState, 'rome', 'samnites').relation;

  const warWithCb = dispatcher.dispatch({
    type: 'DECLARE_WAR',
    faction: 'rome',
    targetFaction: 'etruscans',
  });
  assert.equal(warWithCb.ok, true);
  assert.equal(warWithCb.hasCasusBelli, true);
  assert.equal(rome.people, peopleBeforeCbWar);
  assert.equal(rome.politics.factions.optimates, optBeforeCbWar);
  assert.equal(getDiplomacyRelation(gameState, 'rome', 'samnites').relation, samRelBeforeCbWar);

  // DECLARE_WAR OHNE Casus Belli (gegen Samniten) -> -6 people, -5 optimates, -12 bei übrigen Nachbarn
  const mgRelBeforeNoCb = getDiplomacyRelation(gameState, 'rome', 'magna_graecia').relation;
  const warNoCb = dispatcher.dispatch({
    type: 'DECLARE_WAR',
    faction: 'rome',
    targetFaction: 'samnites',
  });
  assert.equal(warNoCb.ok, true);
  assert.equal(warNoCb.hasCasusBelli, false);
  assert.equal(rome.people, Math.round((peopleBeforeCbWar - 6) * 100) / 100);
  assert.equal(rome.politics.factions.optimates, optBeforeCbWar - 5);
  assert.equal(getDiplomacyRelation(gameState, 'rome', 'magna_graecia').relation, mgRelBeforeNoCb - 12);
});

test('3) PROCLAIM_DILECTUS scheitert im Frieden bei niedriger Spannung und gelingt im Krieg', () => {
  const { gameState, dispatcher } = createSetup();

  // Im Frieden bei worldTension === 0: nicht zulässig (Chance 0)
  const evalPeace = computeDilectusChance(gameState, 'rome');
  assert.equal(evalPeace.eligible, false);
  assert.equal(evalPeace.chance, 0);

  const deniedPeace = dispatcher.dispatch({ type: 'PROCLAIM_DILECTUS', faction: 'rome' });
  assert.equal(deniedPeace.ok, false);
  assert.equal(deniedPeace.reason, 'dilectus_requires_war_or_tension');
  assert.equal(gameState.factions.rome.armyUnlocked, false);

  // Bei worldTension >= 35 wird Dilectus zulässig
  gameState.diplomacy.worldTension = 35;
  const evalTension = computeDilectusChance(gameState, 'rome');
  assert.equal(evalTension.eligible, true);
  assert.ok(evalTension.chance > 0);
  gameState.diplomacy.worldTension = 0;

  // Im Krieg gegen Etrusker (mit Senatsmehrheit) -> deterministischer Erfolg, Heer Stufe I frei
  assert.equal(
    dispatcher.dispatch({
      type: 'DECLARE_WAR',
      faction: 'rome',
      targetFaction: 'etruscans',
      casusBelli: 'Grenzschutz',
    }).ok,
    true
  );

  const evalWar = computeDilectusChance(gameState, 'rome');
  assert.equal(evalWar.eligible, true);
  assert.equal(evalWar.chance, 100);

  const okWar = dispatcher.dispatch({ type: 'PROCLAIM_DILECTUS', faction: 'rome' });
  assert.equal(okWar.ok, true);
  assert.equal(gameState.factions.rome.armyUnlocked, true);
  assert.equal(getResearchLevel(gameState, 'army', 'rome'), 1);
});

test('4) Volkszufriedenheit (people) ändert sich kontinuierlich über HOI4-peopleDailyDrift ohne -12-Dilemma-Spam', () => {
  const { gameState, campaignModule, politicsModule } = createSetup();

  assert.deepEqual(DISABLED_RANDOM_DILEMMA_IDS, [
    'grain_crisis_pirates',
    'senate_demands_north',
    'triumph_or_bread',
  ]);

  const rome = gameState.factions.rome;
  const startPeople = rome.people;

  // Drift liegt strikt innerhalb [-0.5, +0.5] %/Tag
  const driftInfo = computePeopleDailyDrift(gameState, 'rome');
  assert.ok(driftInfo.totalDrift >= -0.5 && driftInfo.totalDrift <= 0.5);
  assert.ok(driftInfo.totalDrift > 0, 'Bei voller Getreideversorgung soll positiver Drift vorliegen');

  // 28 Tage simulieren inkl. 4 politische Wochen-Ticks -> kein altes Random-Dilemma feuert
  for (let day = 1; day <= 28; day++) {
    campaignModule._onDayTick();
    if (day % 7 === 0) {
      politicsModule.evaluatePoliticalTick(day, 'rome');
      assert.equal(
        rome.politics.activeDilemma,
        null,
        'Kein altes -12-Random-Dilemma darf im politischen Tick feuern'
      );
    }
  }

  assert.ok(rome.people > startPeople, 'Volkszufriedenheit muss sanft über peopleDailyDrift gestiegen sein');
  assert.ok(rome.peopleDailyDrift >= -0.5 && rome.peopleDailyDrift <= 0.5);
});
