// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';

import { MapGrid } from '../src/map/mapGrid.js';
import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule } from '../src/gameplay/campaignModule.js';
import { getDiplomacyRelation } from '../src/gameplay/diplomacyModule.js';
import { spawnStartFleet } from './helpers/startFleet.mjs';

function setup() {
  const eventBus = new EventBus();
  const gameState = new GameState({ timeSystem: new TimeSystem({ eventBus, startPaused: false }), eventBus });
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  spawnStartFleet(unitsModule, mapGrid);
  const campaign = new CampaignModule({
    gameState,
    mapGrid,
    unitsModule,
    eventBus,
    prng: new SeededPRNG(gameState.prngState, gameState),
    spawnCaravan: false,
    spawnPirate: false,
    spawnBarbarian: false,
    spawnCarthage: false,
    spawnItalianRivals: false,
  });
  getDiplomacyRelation(gameState, 'rome', 'carthage').status = 'war';
  const fleet = (faction, portId = 'portusOstiae') => {
    const port = mapGrid.getPort(portId);
    return unitsModule.spawnUnit({ name: 'F', faction, type: 'fleet', shipClass: 'trireme', col: port.col, row: port.row });
  };
  return { gameState, mapGrid, unitsModule, campaign, fleet };
}

test('Versenkte KI-Flotte (Typ fleet) bleibt versenkt und kostet Rom nichts', () => {
  const { gameState, unitsModule, campaign, fleet } = setup();
  const punic = fleet('carthage', 'kothon');
  const senate = gameState.factions.rome.senate;
  punic.hp = 0;
  punic.alive = false;
  campaign._handleUnitDefeated(punic, 1);
  assert.equal(unitsModule.getUnitById(punic.id), null);
  assert.equal(gameState.factions.rome.stats.romanUnitsLost, 0);
  assert.ok(gameState.factions.rome.senate >= senate);
});

test('Stapelkampf im Hafen: Feinde sinken endgültig', () => {
  const { unitsModule, campaign, fleet } = setup();
  for (let i = 0; i < 6; i++) fleet('rome');
  const punic = [fleet('carthage'), fleet('carthage'), fleet('carthage')].map((u) => u.id);
  for (let t = 1; t <= 500; t++) campaign._updateCombat(t);
  for (const id of punic) assert.equal(unitsModule.getUnitById(id), null);
});

test('Eine Versenkung zählt auch gegen mehrere Feinde nur einmal', () => {
  const { gameState, campaign, fleet, unitsModule } = setup();
  const roman = unitsModule.getUnitById(2);
  const enemies = [fleet('carthage'), fleet('carthage')];
  roman.hp = 1;
  roman.nextCombatAtTick = 1;
  for (const e of enemies) e.nextCombatAtTick = 1;
  campaign._updateCombat(1);
  assert.equal(gameState.factions.rome.stats.romanUnitsLost, 1);
});

test('Keine Reparatur für Feinde in Roms Hafengebiet', () => {
  const { campaign, fleet } = setup();
  const punic = fleet('carthage');
  punic.hp = 10;
  campaign._onDayTick();
  assert.equal(punic.hp, 10);
});

test('Werftauftrag spawnt nicht im verlorenen Hafen', () => {
  const { mapGrid, unitsModule, campaign, gameState } = setup();
  const port = mapGrid.getPort('portusOstiae');
  assert.equal(campaign.enqueueShipBuild({ shipClass: 'liburna' }).ok, true);
  port.faction = 'carthage';
  const before = unitsModule.getAllUnits().length;
  campaign._processShipyardQueue(100000);
  assert.equal(gameState.factions.rome.shipyardQueue.length, 0);
  for (const u of unitsModule.getAllUnits().slice(before)) {
    assert.ok(mapGrid.getPortsByFaction('rome').some((p) => p.col === u.currentTile.col && p.row === u.currentTile.row));
  }
});
