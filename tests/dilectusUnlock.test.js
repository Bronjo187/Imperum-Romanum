// @ts-check

import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule, getTileOwnerFaction } from '../src/gameplay/campaignModule.js';
import { PoliticsModule } from '../src/gameplay/politicsModule.js';
import {
  ResearchModule,
  checkBuildingResearchUnlock,
  checkLandUnitResearchUnlock,
  checkMergeResearchUnlock,
  getResearchLevel,
  getResearchNodeStatus,
  isArmyUnlocked,
} from '../src/gameplay/researchModule.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';

function createSetup() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  const prng = new SeededPRNG(42, gameState);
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
  const researchModule = new ResearchModule({ gameState, eventBus, mapGrid });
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
    researchModule,
    eventBus,
  });

  return {
    eventBus,
    timeSystem,
    gameState,
    mapGrid,
    unitsModule,
    campaignModule,
    researchModule,
    politicsModule,
    dispatcher,
  };
}

test('1) 500-v.-Chr.-Start: Rom startet ohne Feldarmee (armyUnlocked=false), Rivalen haben kleine Verbände auf gültigen Land-Tiles', () => {
  const { gameState, mapGrid, unitsModule } = createSetup();

  assert.equal(gameState.factions.rome.armyUnlocked, false);
  assert.equal(isArmyUnlocked(gameState, 'rome'), false);
  assert.equal(getResearchLevel(gameState, 'army', 'rome'), 0);
  assert.equal(getResearchLevel(gameState, 'heer', 'rome'), 0);

  const romeLandUnits = unitsModule.getAllUnits().filter((u) => u.alive && u.faction === 'rome' && u.domain === 'land');
  assert.equal(romeLandUnits.length, 0, 'Rom darf 500 v. Chr. keine aktive Start-Feldarmee besitzen');

  for (const rivalFaction of ['etruscans', 'samnites', 'magna_graecia']) {
    const rivalUnits = unitsModule
      .getAllUnits()
      .filter((u) => u.alive && u.faction === rivalFaction && u.domain === 'land');
    assert.ok(
      rivalUnits.length >= 1 && rivalUnits.length <= 2,
      `${rivalFaction} soll 1–2 kleine Start-Verbände besitzen (ist: ${rivalUnits.length})`
    );
    for (const u of rivalUnits) {
      assert.ok(
        u.landClass === 'centuria' || u.landClass === 'cohors',
        `Rivalen-Verband ${u.name} muss centuria oder cohors sein (ist: ${u.landClass})`
      );
      assert.equal(
        mapGrid.isPassable(u.currentTile.col, u.currentTile.row, 'land'),
        true,
        `Spawn-Tile (${u.currentTile.col},${u.currentTile.row}) von ${u.name} muss passierbares Land sein`
      );
      const owner = getTileOwnerFaction(gameState, u.currentTile.col, u.currentTile.row);
      assert.ok(
        owner === rivalFaction || owner === null,
        `Spawn-Tile von ${u.name} muss im eigenen Gebiet liegen (owner: ${owner})`
      );
    }
  }

  // Alt-State-Fallback: true, falls italyUnified !== false und armyUnlocked === undefined
  const legacyState = { campaign: { italyUnified: true }, factions: { rome: { research: { levels: { economy: 1, army: 1, navy: 1 } } } } };
  assert.equal(isArmyUnlocked(legacyState, 'rome'), true);
});

test('2) Vor Dilectus sind Rekrutierung, Verschmelzen, Kaserne Stufe 1 und Heer-Forschung blockiert', () => {
  const { gameState, dispatcher } = createSetup();

  assert.equal(checkLandUnitResearchUnlock(gameState, 'centuria', 'rome').ok, false);
  assert.equal(checkBuildingResearchUnlock(gameState, 'castra', 1, 'rome').ok, false);
  assert.equal(checkMergeResearchUnlock(gameState, 2, 'rome').ok, false);

  const armyL1 = getResearchNodeStatus(gameState, 'army', 1, { factionId: 'rome' });
  assert.equal(armyL1?.status, 'locked');

  const recruitRes = dispatcher.dispatch({
    type: 'RECRUIT_LAND_UNIT',
    faction: 'rome',
    cityId: 'rome',
    landClass: 'centuria',
  });
  assert.equal(recruitRes.ok, false);

  const castraRes = dispatcher.dispatch({
    type: 'CONSTRUCT_BUILDING',
    faction: 'rome',
    cityId: 'rome',
    buildingId: 'castra',
  });
  assert.equal(castraRes.ok, false);

  const mergeRes = dispatcher.dispatch({
    type: 'MERGE_UNITS',
    faction: 'rome',
    targetUnitId: 99,
    sourceUnitIds: [100],
  });
  assert.equal(mergeRes.ok, false);

  const researchRes = dispatcher.dispatch({
    type: 'START_RESEARCH',
    faction: 'rome',
    branch: 'army',
  });
  assert.equal(researchRes.ok, false);

  const researchHeerAliasRes = dispatcher.dispatch({
    type: 'START_RESEARCH',
    faction: 'rome',
    branch: 'heer',
  });
  assert.equal(researchHeerAliasRes.ok, false);
});

test('3) PROCLAIM_DILECTUS & kausales Dilectus-Ereignis schalten Bürgeraufgebot, Zenturie und Forschungsleiter frei', () => {
  const { gameState, timeSystem, unitsModule, politicsModule, dispatcher } = createSetup();

  // Kriegslage herstellen (Voraussetzung für Dilectus)
  gameState.diplomacy.relations['etruscans:rome'].status = 'war';

  // Ohne Senatsmehrheit in Republik muss direkter PROCLAIM_DILECTUS abgelehnt werden
  gameState.factions.rome.politics.factions.optimates = 30;
  gameState.factions.rome.politics.factions.populares = 30;
  gameState.factions.rome.politics.factions.militarists = 30;
  const denied = dispatcher.dispatch({ type: 'PROCLAIM_DILECTUS', faction: 'rome' });
  assert.equal(denied.ok, false);
  assert.equal(denied.reason, 'senate_majority_required');
  assert.equal(gameState.factions.rome.armyUnlocked, false);

  // Kausales Ereignis bei Casus Belli -> Auto-Pause aktiv, Option B vertagt
  const ev = politicsModule.onCasusBelliFabricated('etruscans', 'rome');
  assert.equal(ev?.id, 'dilectus_first_levy');
  assert.equal(timeSystem.pauseStack.modalPauseCount, 1);

  const postpone = dispatcher.dispatch({
    type: 'RESOLVE_CRISIS_STATEMENT',
    faction: 'rome',
    eventId: 'dilectus_first_levy',
    choiceIndex: 1,
  });
  assert.equal(postpone.ok, true);
  assert.equal(timeSystem.pauseStack.modalPauseCount, 0);
  assert.equal(gameState.factions.rome.armyUnlocked, false);

  // Mit Senatsmehrheit (>= 16 Sitze) schaltet PROCLAIM_DILECTUS Heer Stufe 1 + Zenturie frei
  gameState.factions.rome.politics.factions.optimates = 70;
  gameState.factions.rome.politics.factions.populares = 65;
  gameState.factions.rome.politics.factions.militarists = 75;

  const res = dispatcher.dispatch({ type: 'PROCLAIM_DILECTUS', faction: 'rome' });
  assert.equal(res.ok, true);
  assert.equal(gameState.factions.rome.armyUnlocked, true);
  assert.equal(getResearchLevel(gameState, 'army', 'rome'), 1);
  assert.equal(res.spawnedUnit?.landClass, 'centuria');

  const romeLandUnits = unitsModule.getAllUnits().filter((u) => u.alive && u.faction === 'rome' && u.domain === 'land');
  assert.equal(romeLandUnits.length, 1);
  assert.equal(romeLandUnits[0].landClass, 'centuria');

  // Zenturie & Kaserne Stufe 1 jetzt erlaubt; Kohorte (Stufe 2) & Legion (Stufe 3) weiter gestaffelt gesperrt
  assert.equal(checkLandUnitResearchUnlock(gameState, 'centuria', 'rome').ok, true);
  assert.equal(checkBuildingResearchUnlock(gameState, 'castra', 1, 'rome').ok, true);
  assert.equal(checkLandUnitResearchUnlock(gameState, 'cohors', 'rome').ok, false);
  assert.equal(checkLandUnitResearchUnlock(gameState, 'legio', 'rome').ok, false);

  const recruitCenturia = dispatcher.dispatch({
    type: 'RECRUIT_LAND_UNIT',
    faction: 'rome',
    cityId: 'rome',
    landClass: 'centuria',
  });
  assert.equal(recruitCenturia.ok, true);

  // Nach 1 Landsieg ist Stufe 2 (Kohortentaktik) erforschbar
  gameState.factions.rome.stats.landVictories = 1;
  const startArmyL2 = dispatcher.dispatch({
    type: 'START_RESEARCH',
    faction: 'rome',
    branch: 'army',
  });
  assert.equal(startArmyL2.ok, true);
  assert.equal(startArmyL2.research.targetLevel, 2);
});
