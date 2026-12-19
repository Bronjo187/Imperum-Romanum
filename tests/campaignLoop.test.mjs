import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EventBus } from '../src/core/eventBus.js';
import { Engine } from '../src/core/engine.js';
import { SeededPRNG } from '../src/core/prng.js';
import { CommandDispatcher, dispatchCommand } from '../src/core/commandDispatcher.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { SHIP_CLASSES } from '../src/units/unitTypes.js';
import {
  CampaignModule,
  CAMPAIGN_CONFIG,
  ROMAN_FLEET_RESPAWN_TICKS,
  ROMAN_LEGION_RESPAWN_TICKS,
} from '../src/gameplay/campaignModule.js';
import { FogOfWarModule, isUnitVisibleToFaction, isTileVisible, getFogStats } from '../src/fog/fogOfWar.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function createCampaignHarness({
  seed = 123456,
  startPaused = false,
  initialSpeedLevel = 3,
  spawnCaravan = true,
  spawnPirate = true,
  spawnBarbarian = true,
} = {}) {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused, initialSpeedLevel });
  const engine = new Engine({ timeSystem, eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  gameState.factions.rome.armyUnlocked = true;
  gameState.factions.rome.research.levels.army = 1;
  if (spawnCaravan) {
    gameState.campaign.italyUnified = true;
    gameState.campaign.sicilyCaravanUnlocked = true;
  }
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  const prng = new SeededPRNG(seed, gameState);
  const campaign = new CampaignModule({
    gameState,
    mapGrid,
    unitsModule,
    eventBus,
    prng,
    spawnCaravan,
    spawnPirate,
    spawnBarbarian,
    spawnItalianRivals: false,
  });
  const fogOfWar = new FogOfWarModule({ gameState, mapGrid, unitsModule, eventBus });
  campaign.setFogOfWar(fogOfWar);
  const dispatcher = new CommandDispatcher({ unitsModule, eventBus });

  engine.registerSimulationUpdater((dt) => unitsModule.updateSimulation(dt));

  return {
    eventBus,
    timeSystem,
    engine,
    gameState,
    mapGrid,
    unitsModule,
    prng,
    campaign,
    fogOfWar,
    dispatcher,
  };
}

test('Schritt 5A (1): PRNG-Determinismus (Mulberry32) & kein Math.random() im neuen Simulationscode', async () => {
  const stateA = { prngState: 0 };
  const stateB = { prngState: 0 };
  const prngA = new SeededPRNG(424242, stateA);
  const prngB = new SeededPRNG(424242, stateB);

  for (let i = 0; i < 100; i++) {
    const a = prngA.nextFloat();
    const b = prngB.nextFloat();
    assert.equal(a, b, `Abweichung bei Sample #${i}`);
    assert.ok(a >= 0 && a < 1);
    assert.equal(stateA.prngState, stateB.prngState);
  }

  // Sicherstellen, dass weder prng.js noch campaignModule.js Math.random() nutzen
  const prngSrc = await fs.readFile(path.resolve(__dirname, '../src/core/prng.js'), 'utf8');
  const campSrc = await fs.readFile(path.resolve(__dirname, '../src/gameplay/campaignModule.js'), 'utf8');
  assert.equal(/Math\.random\s*\(/.test(prngSrc), false, 'prng.js darf kein Math.random() enthalten');
  assert.equal(/Math\.random\s*\(/.test(campSrc), false, 'campaignModule.js darf kein Math.random() enthalten');
});

test('Schritt 5A (2): Getreide-Karawane liefert Syrakus -> Ostia, Getreide steigt & Respawn nach Cooldown', () => {
  const { engine, gameState, mapGrid, campaign, eventBus } = createCampaignHarness({
    spawnCaravan: true,
    spawnPirate: false,
    spawnBarbarian: false,
  });

  const rome = gameState.factions.rome;
  const syracuse = mapGrid.getPoi('syracusePort');
  const firstCaravan = campaign.getActiveCaravan();
  assert.ok(firstCaravan);
  assert.equal(firstCaravan.currentTile.col, syracuse.col);
  assert.equal(firstCaravan.currentTile.row, syracuse.row);

  let grainBeforeDelivery = null;
  let deliveryTick = -1;

  eventBus.on('campaign:caravanDelivered', ({ tick }) => {
    deliveryTick = tick;
  });

  // Bis zur Lieferung simulieren (ca. 60-80 Tiles bei 3.5 Tiles/Tag => ~200-260 Basis-Ticks)
  for (let f = 0; f < 100 && deliveryTick === -1; f++) {
    grainBeforeDelivery = rome.grain;
    engine.step(0.1); // 4 Basis-Ticks pro Frame bei 4×
  }

  assert.ok(deliveryTick > 0, 'Karawane hätte Ostia erreichen müssen');
  assert.equal(rome.stats.caravansDelivered, 1);
  assert.ok(
    rome.grain > grainBeforeDelivery,
    `Getreide muss durch Lieferung steigen (${grainBeforeDelivery} -> ${rome.grain})`
  );
  assert.equal(campaign.getActiveCaravan(), null, 'Gelieferte Karawane muss entfernt sein');
  assert.equal(
    campaign.respawns.caravanReadyAtTick,
    deliveryTick + CAMPAIGN_CONFIG.CARAVAN_RESPAWN_TICKS
  );

  // Vor Ablauf des Integer-Cooldowns spawnt noch keine neue Karawane
  for (let f = 0; f < 30; f++) {
    engine.step(0.1); // ~84 Ticks < 120
  }
  assert.equal(campaign.getActiveCaravan(), null);

  // Nach Ablauf des Cooldowns (insgesamt >= 120 Ticks) spawnt die neue Karawane in Syrakus
  for (let f = 0; f < 25; f++) {
    engine.step(0.1);
  }
  const secondCaravan = campaign.getActiveCaravan();
  assert.ok(secondCaravan, 'Neue Karawane hätte nach Cooldown spawnen müssen');
  assert.notEqual(secondCaravan.id, firstCaravan.id);
  assert.equal(secondCaravan.state, 'moving');
});

test('Schritt 5A (3): Flottillen-Abfang aus Patrouillenzone & deterministischer Seekampf', () => {
  const { engine, gameState, mapGrid, unitsModule, campaign, eventBus } = createCampaignHarness({
    spawnCaravan: true,
    spawnPirate: true,
    spawnBarbarian: false,
  });

  const fleet = unitsModule.getUnitById(2);
  const pirate = campaign.getActivePirate();
  const cove = mapGrid.getPoi('pirateCove');
  assert.ok(fleet && pirate && cove);

  // Patrouillenzone direkt an der Piratenbucht setzen -> Flottille fährt hin, fängt den Piraten ab
  const patrolRes = dispatchCommand({
    type: 'SET_PATROL_ZONE',
    faction: 'rome',
    unitId: fleet.id,
    centerCol: cove.col,
    centerRow: cove.row,
  });
  assert.equal(patrolRes.ok, true);

  let sawIntercepting = false;
  let sawFighting = false;
  gameState.factions.rome.grain = 200;
  const startSenate = gameState.factions.rome.senate;
  const startPeople = gameState.factions.rome.people;

  eventBus.on('time:baseTick', () => {
    if (fleet.state === 'intercepting') sawIntercepting = true;
    if (fleet.combatState === 'fighting') sawFighting = true;
  });

  // Bis zu ~360 Basis-Ticks simulieren (bei 4× Tempo und BASE_TIME_SCALE = 0.7)
  for (let f = 0; f < 130; f++) {
    engine.step(0.1);
    if (gameState.factions.rome.stats.piratesDefeated >= 1) {
      break;
    }
  }

  assert.equal(sawIntercepting, true, 'Flottille hätte auf state === "intercepting" wechseln müssen');
  assert.equal(sawFighting, true, 'Flottille & Pirat hätten im Gefecht stehen müssen');
  assert.equal(gameState.factions.rome.stats.piratesDefeated, 1);
  assert.equal(campaign.getActivePirate(), null);
  assert.ok(campaign.respawns.pirateReadyAtTick > 0);
  assert.ok(gameState.factions.rome.senate > startSenate);
  assert.ok(gameState.factions.rome.people > startPeople);

  // Nach Versenkung kehrt die Flottille sauber zu 'patrolling' zurück
  assert.equal(fleet.state, 'patrolling');
  assert.equal(fleet.combatState, 'none');
  assert.equal(fleet.interceptTargetId, null);
});

test('Schritt 5A (4): Landkampf — Legio I Italica besiegt Barbaren am barbarianCamp & Senat steigt', () => {
  const { engine, gameState, mapGrid, unitsModule, campaign, eventBus } = createCampaignHarness({
    spawnCaravan: false,
    spawnPirate: false,
    spawnBarbarian: true,
  });

  const legion = unitsModule.getUnitById(1);
  const camp = mapGrid.getPoi('barbarianCamp');
  const startSenate = gameState.factions.rome.senate;

  const order = dispatchCommand({
    type: 'MOVE_UNIT',
    faction: 'rome',
    unitId: legion.id,
    targetCol: camp.col,
    targetRow: camp.row,
  });
  assert.equal(order.ok, true);

  let sawLandCombat = false;
  eventBus.on('time:baseTick', () => {
    if (legion.combatState === 'fighting') sawLandCombat = true;
  });

  // Bis zu 400 Basis-Ticks simulieren (100 Frames à 0.1s bei 4×)
  for (let f = 0; f < 100; f++) {
    engine.step(0.1);
    if (gameState.factions.rome.stats.barbariansDefeated >= 1) {
      break;
    }
  }

  assert.equal(sawLandCombat, true, 'Legion hätte in Landkampf eintreten müssen');
  assert.equal(gameState.factions.rome.stats.barbariansDefeated, 1);
  assert.equal(campaign.getActiveBarbarian(), null);
  assert.ok(
    gameState.factions.rome.senate > startSenate,
    'Senat (synchronisiert aus Curia Iulia) muss nach Barbaren-Sieg steigen'
  );
  assert.ok(legion.alive && legion.hp > 0);
  assert.equal(legion.combatState, 'none');

  // Außerhalb von Gefechten regeneriert die Legion im Tages-Tick HP
  const hpAfterFight = legion.hp;
  if (hpAfterFight < legion.maxHp) {
    for (let f = 0; f < 5; f++) {
      engine.step(0.1); // 20 Ticks = 2 Spieltage
    }
    assert.ok(legion.hp > hpAfterFight, 'Römische Legion muss nach dem Kampf HP regenerieren');
  }
});

test('Schritt 5A (5): Nebel-Integration — Feinde verborgen im Nebel, sichtbar bei direktem Kontakt', () => {
  const { engine, mapGrid, unitsModule, campaign } = createCampaignHarness({
    spawnCaravan: true,
    spawnPirate: true,
    spawnBarbarian: true,
  });

  const legion = unitsModule.getUnitById(1);
  const pirate = campaign.getActivePirate();
  const barb = campaign.getActiveBarbarian();
  const syracuse = mapGrid.getPoi('syracusePort');
  const camp = mapGrid.getPoi('barbarianCamp');

  // Initial: eigene Karawane erhellt Syrakus; Piraten & Barbaren liegen im Nebel -> false
  assert.equal(isTileVisible('rome', syracuse.col, syracuse.row), true);
  assert.equal(isUnitVisibleToFaction(pirate, 'rome'), false);
  assert.equal(isUnitVisibleToFaction(barb, 'rome'), false);

  // Legion Richtung Barbarenlager marschieren lassen -> bei Sichtkontakt (Radius 6) wird Barbar sichtbar
  assert.equal(
    dispatchCommand({
      type: 'MOVE_UNIT',
      faction: 'rome',
      unitId: legion.id,
      targetCol: camp.col,
      targetRow: camp.row,
    }).ok,
    true
  );

  let spottedBarbarian = false;
  for (let f = 0; f < 80; f++) {
    engine.step(0.1);
    const activeBarb = campaign.getActiveBarbarian();
    if (activeBarb && isUnitVisibleToFaction(activeBarb, 'rome')) {
      spottedBarbarian = true;
      break;
    }
  }

  assert.equal(spottedBarbarian, true, 'Barbaren-Trupp muss bei Sichtkontakt der Legion sichtbar werden');
});

test('Nachtrag 5A/5B (6): Classis Tyrrhena Versenkung -> Verlust, Cleanup & Sofort-Respawn bei Ostia mit gleichem Schiffstyp', () => {
  assert.equal(ROMAN_FLEET_RESPAWN_TICKS, 0);

  const { engine, gameState, mapGrid, unitsModule, campaign, eventBus } = createCampaignHarness({
    spawnCaravan: false,
    spawnPirate: true,
    spawnBarbarian: false,
    initialSpeedLevel: 1, // 1× Tempo: 1 step(0.1) = exakt 1 Basis-Tick
  });

  const ostia = mapGrid.getPoi('ostiaPort');
  const cove = mapGrid.getPoi('pirateCove');
  const pirate = campaign.getActivePirate();
  const fleet = unitsModule.getUnitById(2);
  assert.ok(fleet && pirate && ostia && cove);

  // Classis Tyrrhena auf Quinquereme (3 Schiffe) umstellen, Patrouillenzone setzen & mit 5 HP neben den Piraten stellen
  unitsModule.setFleetConfig(fleet.id, { shipClass: 'quinquereme', shipCount: 3 });
  assert.equal(
    dispatchCommand({
      type: 'SET_PATROL_ZONE',
      faction: 'rome',
      unitId: fleet.id,
      centerCol: cove.col,
      centerRow: cove.row,
    }).ok,
    true
  );

  fleet.currPos.x = pirate.currPos.x;
  fleet.currPos.y = pirate.currPos.y;
  fleet.prevPos.x = pirate.currPos.x;
  fleet.prevPos.y = pirate.currPos.y;
  fleet.currentTile.col = pirate.currentTile.col;
  fleet.currentTile.row = pirate.currentTile.row;
  fleet.hp = 5;

  const startSenate = gameState.factions.rome.senate;
  const startPeople = gameState.factions.rome.people;
  const fogUpdatesBefore = getFogStats('rome').updateCount;

  let defeatedPayload = null;
  eventBus.on('campaign:unitDefeated', (p) => {
    if (p.type === 'fleet') defeatedPayload = p;
  });

  // 10 Basis-Ticks laufen lassen (Kampftick erfolgt nach 5 Ticks)
  for (let t = 0; t < 10; t++) {
    engine.step(0.1);
    if (defeatedPayload) break;
  }

  assert.ok(defeatedPayload, 'Classis Tyrrhena hätte im Gefecht versenkt werden müssen');
  assert.equal(defeatedPayload.respawnedImmediately, true);

  // Verlust & Politik-Abzüge verbucht
  const rome = gameState.factions.rome;
  assert.equal(rome.stats.romanUnitsLost, 1);
  assert.equal(rome.senate, startSenate - CAMPAIGN_CONFIG.ROMAN_UNIT_LOST_SENATE_PENALTY);
  assert.equal(rome.people, startPeople - CAMPAIGN_CONFIG.ROMAN_UNIT_LOST_PEOPLE_PENALTY);

  // Ersatz-Flottille steht sofort mit vollen HP, identischem Typ/Anzahl & prevPos === currPos auf ostiaPort
  const replacement = unitsModule.getUnitById(2);
  assert.ok(replacement, 'Ersatz-Flottille muss sofort wieder existieren');
  assert.notEqual(replacement, fleet, 'Altes versenktes Objekt muss sauber ersetzt worden sein');
  assert.equal(replacement.alive, true);
  assert.equal(replacement.hp, replacement.maxHp);
  assert.equal(replacement.shipClass, 'quinquereme');
  assert.equal(replacement.shipCount, 3);
  assert.equal(replacement.speedTilesPerDay, SHIP_CLASSES.quinquereme.speedTilesPerDay);
  assert.equal(replacement.state, 'idle');
  assert.equal(replacement.combatState, 'none');
  assert.equal(replacement.patrolZone, null);
  assert.equal(replacement.interceptTargetId, null);
  assert.equal(replacement.path.length, 0);
  assert.equal(replacement.currentTile.col, ostia.col);
  assert.equal(replacement.currentTile.row, ostia.row);
  assert.equal(replacement.currPos.x, ostia.col);
  assert.equal(replacement.currPos.y, ostia.row);
  assert.equal(replacement.prevPos.x, replacement.currPos.x);
  assert.equal(replacement.prevPos.y, replacement.currPos.y);

  // Kriegsnebel wurde über fogDirty direkt im selben Tick aktualisiert
  assert.ok(getFogStats('rome').updateCount > fogUpdatesBefore);
});

test('Nachtrag 5A/5B (7): Legio I Italica Niederlage -> keine 0-HP-Geisterlegion, Sofort-Respawn in Rom', () => {
  assert.equal(ROMAN_LEGION_RESPAWN_TICKS, 0);

  const { engine, gameState, mapGrid, unitsModule, campaign, eventBus } = createCampaignHarness({
    spawnCaravan: false,
    spawnPirate: false,
    spawnBarbarian: true,
    initialSpeedLevel: 1,
  });

  const romePoi = mapGrid.getPoi('rome');
  const barb = campaign.getActiveBarbarian();
  const legion = unitsModule.getUnitById(1);
  assert.ok(legion && barb && romePoi);

  // Legion neben Barbaren mit 5 HP stellen
  legion.currPos.x = barb.currPos.x;
  legion.currPos.y = barb.currPos.y;
  legion.prevPos.x = barb.currPos.x;
  legion.prevPos.y = barb.currPos.y;
  legion.currentTile.col = barb.currentTile.col;
  legion.currentTile.row = barb.currentTile.row;
  legion.hp = 5;

  const startSenate = gameState.factions.rome.senate;
  const startPeople = gameState.factions.rome.people;
  let defeatedLegion = false;
  eventBus.on('campaign:unitDefeated', (p) => {
    if (p.type === 'legion') defeatedLegion = true;
  });

  for (let t = 0; t < 10; t++) {
    engine.step(0.1);
    if (defeatedLegion) break;
  }

  assert.equal(defeatedLegion, true);
  assert.equal(gameState.factions.rome.stats.romanUnitsLost, 1);
  assert.equal(gameState.factions.rome.senate, startSenate - CAMPAIGN_CONFIG.ROMAN_UNIT_LOST_SENATE_PENALTY);
  assert.equal(gameState.factions.rome.people, startPeople - CAMPAIGN_CONFIG.ROMAN_UNIT_LOST_PEOPLE_PENALTY);

  const replacement = unitsModule.getUnitById(1);
  assert.ok(replacement);
  assert.equal(replacement.alive, true);
  assert.equal(replacement.hp, replacement.maxHp);
  assert.equal(replacement.state, 'idle');
  assert.equal(replacement.combatState, 'none');
  assert.equal(replacement.path.length, 0);
  assert.equal(replacement.currentTile.col, romePoi.col);
  assert.equal(replacement.currentTile.row, romePoi.row);
  assert.equal(replacement.prevPos.x, replacement.currPos.x);
  assert.equal(replacement.prevPos.y, replacement.currPos.y);
});

test('Nachtrag (8): ATTACK_UNIT — Manuelle Verfolgung eines beweglichen Piraten, 10-Tick-Repath & Kampf', () => {
  const { engine, gameState, mapGrid, unitsModule, campaign, eventBus } = createCampaignHarness({
    spawnCaravan: true,
    spawnPirate: true,
    spawnBarbarian: true,
    initialSpeedLevel: 1, // 1× Tempo: 1 step(0.1) = exakt 1 Basis-Tick
  });

  // Sicht auf beweglichen Piraten offen halten, um die vollständige Verfolgung + Repath zu testen
  gameState.dev.fogDisabled = true;

  const legion = unitsModule.getUnitById(1);
  const fleet = unitsModule.getUnitById(2);
  const pirate = campaign.getActivePirate();
  const barb = campaign.getActiveBarbarian();
  const ostia = mapGrid.getPoi('ostiaPort');
  assert.ok(legion && fleet && pirate && barb && ostia);

  // Domain- & Fraktions-Validierung
  const wrongDomain1 = dispatchCommand({
    type: 'ATTACK_UNIT',
    faction: 'rome',
    unitId: legion.id,
    targetUnitId: pirate.id,
  });
  assert.equal(wrongDomain1.ok, false);
  assert.equal(wrongDomain1.reason, 'domain_mismatch');

  const wrongDomain2 = dispatchCommand({
    type: 'ATTACK_UNIT',
    faction: 'rome',
    unitId: fleet.id,
    targetUnitId: barb.id,
  });
  assert.equal(wrongDomain2.ok, false);
  assert.equal(wrongDomain2.reason, 'domain_mismatch');

  const friendlyAttack = dispatchCommand({
    type: 'ATTACK_UNIT',
    faction: 'rome',
    unitId: fleet.id,
    targetUnitId: campaign.getActiveCaravan().id,
  });
  assert.equal(friendlyAttack.ok, false);
  assert.equal(friendlyAttack.reason, 'not_hostile');

  // Vorher aktive Patrouillenzone muss durch ATTACK_UNIT sauber gelöscht werden
  assert.equal(
    dispatchCommand({
      type: 'SET_PATROL_ZONE',
      faction: 'rome',
      unitId: fleet.id,
      centerCol: ostia.col,
      centerRow: ostia.row,
    }).ok,
    true
  );
  assert.ok(fleet.patrolZone);

  const initialPirateCol = pirate.currentTile.col;
  const initialPirateRow = pirate.currentTile.row;

  const attackRes = dispatchCommand({
    type: 'ATTACK_UNIT',
    faction: 'rome',
    unitId: fleet.id,
    targetUnitId: pirate.id,
  });
  assert.equal(attackRes.ok, true);
  assert.equal(fleet.patrolZone, null, 'ATTACK_UNIT muss eine aktive patrolZone löschen');
  assert.equal(fleet.state, 'intercepting');
  assert.equal(fleet.interceptTargetId, pirate.id);

  let sawRepathToMovedPirate = false;
  let sawCombat = false;

  eventBus.on('time:baseTick', () => {
    if (
      fleet.state === 'intercepting' &&
      (fleet.lastTargetCol !== initialPirateCol || fleet.lastTargetRow !== initialPirateRow)
    ) {
      sawRepathToMovedPirate = true;
    }
    if (fleet.combatState === 'fighting') {
      sawCombat = true;
    }
  });

  // Bis zu 260 Basis-Ticks laufen lassen: Pirat bewegt sich Richtung Karawane, Flottille passt Kurs alle 10 Ticks an & kämpft
  for (let t = 0; t < 260; t++) {
    engine.step(0.1);
    if (gameState.factions.rome.stats.piratesDefeated >= 1) break;
  }

  assert.equal(sawRepathToMovedPirate, true, 'Flottille hätte den Verfolgungskurs nach dem 10-Tick-Cooldown anpassen müssen');
  assert.equal(sawCombat, true, 'Flottille hätte bei Kontakt mit dem Piraten in den Kampf gehen müssen');
  assert.equal(gameState.factions.rome.stats.piratesDefeated, 1);
  // Manuelle Verfolgung ohne patrolZone endet nach dem Sieg sauber in 'idle'
  assert.equal(fleet.state, 'idle');
  assert.equal(fleet.interceptTargetId, null);
});

test('Nachtrag (9): Verfolgung bricht bei Verlust der Sicht im Kriegsnebel sauber auf letzte Position ab', () => {
  const { engine, gameState, unitsModule, campaign } = createCampaignHarness({
    spawnCaravan: false,
    spawnPirate: true,
    spawnBarbarian: false,
    initialSpeedLevel: 1,
  });

  gameState.dev.fogDisabled = false;
  const fleet = unitsModule.getUnitById(2);
  const pirate = campaign.getActivePirate();
  assert.ok(fleet && pirate);

  // Pirat startet im Kriegsnebel (nicht sichtbar für Rom)
  assert.equal(isUnitVisibleToFaction(pirate, 'rome'), false);

  // Simuliere: Befehl wurde erteilt, als Pirat noch sichtbar war, dann verschwindet er im Nebel
  assert.equal(
    dispatchCommand({
      type: 'ATTACK_UNIT',
      faction: 'rome',
      unitId: fleet.id,
      targetUnitId: pirate.id,
    }).ok,
    true
  );
  assert.equal(fleet.state, 'intercepting');

  // Im nächsten Basis-Tick erkennt CampaignModule den Sichtverlust und bricht die aktive Verfolgung ab
  engine.step(0.1);
  engine.step(0.1); // >= 0.1s Spielzeit bei 1× und BASE_TIME_SCALE = 0.7
  assert.equal(fleet.interceptTargetId, null, 'Keine Verfolgung durch den Kriegsnebel erlaubt');
  assert.equal(fleet.state, 'moving', 'Einheit läuft noch die letzte bekannte Position an');
});
