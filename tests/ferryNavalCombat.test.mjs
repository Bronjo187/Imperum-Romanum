// @ts-check

import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { SHIP_CLASSES, getEffectiveCombatDomain } from '../src/units/unitTypes.js';
import { CampaignModule, getEffectiveAttack } from '../src/gameplay/campaignModule.js';
import { declareWar } from '../src/gameplay/diplomacyModule.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';

function createNavalFerryEnv() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  const prng = new SeededPRNG(42, gameState);
  const unitsModule = new UnitsModule({ mapGrid, gameState, eventBus, prng });
  const campaignModule = new CampaignModule({
    mapGrid,
    unitsModule,
    gameState,
    eventBus,
    prng,
  });
  const dispatcher = new CommandDispatcher({
    unitsModule,
    campaignModule,
    eventBus,
    gameState,
  });

  // Sicherstellen, dass Rom & Karthago genügend Fähren haben und im Krieg sind
  gameState.factions.rome.transports = { total: 4, inUse: 0 };
  gameState.factions.carthage.transports = { total: 4, inUse: 0 };
  declareWar(gameState, { faction: 'rome', targetFaction: 'carthage', currentBaseTick: 0 });

  // Finde ein benachbartes Land-/Wasser-Paar für Einschiffung & Seekampf
  let waterCell = null;
  let coastLandCell = null;
  for (let row = 5; row < mapGrid.rows - 5 && !waterCell; row++) {
    for (let col = 5; col < mapGrid.cols - 5 && !waterCell; col++) {
      if (mapGrid.isPassable(col, row, 'sea') && mapGrid.isPassable(col + 1, row, 'sea')) {
        if (mapGrid.isPassable(col - 1, row, 'land')) {
          coastLandCell = { col: col - 1, row };
          waterCell = { col, row };
        }
      }
    }
  }
  assert.ok(waterCell && coastLandCell, 'Küsten-Land/Wasser-Zellenpaar muss existieren');

  return {
    eventBus,
    gameState,
    mapGrid,
    unitsModule,
    campaignModule,
    dispatcher,
    waterCell,
    coastLandCell,
  };
}

test('Fähren-MaxHP entspricht exakt der leichtesten Schiffsklasse (Liburne = 85 HP)', () => {
  assert.equal(SHIP_CLASSES.transport.maxHp, SHIP_CLASSES.liburna.maxHp);
  assert.equal(SHIP_CLASSES.transport.maxHp, 85);
  assert.equal(SHIP_CLASSES.transport.attack, 0);

  assert.equal(getEffectiveCombatDomain({ domain: 'sea', isEmbarked: false }), 'sea');
  assert.equal(getEffectiveCombatDomain({ domain: 'land', isEmbarked: true }), 'sea');
  assert.equal(getEffectiveCombatDomain({ domain: 'land', isEmbarked: false }), 'land');
});

test('Einschiffung setzt Fähren-HP (85), Ausschiffung stellt ursprüngliche Land-HP wieder her', () => {
  const { unitsModule, coastLandCell, waterCell } = createNavalFerryEnv();

  const legio = unitsModule.spawnUnit({
    name: 'Legio Test',
    faction: 'rome',
    type: 'legion',
    landClass: 'legio',
    col: coastLandCell.col,
    row: coastLandCell.row,
  });
  legio.hp = 150;
  assert.equal(legio.maxHp, 180);

  // Einschiffungs-Countdown direkt aktivieren und über Base-Tick abschließen
  legio.embarkedTransports = 1;
  legio.embarkReadyAtTick = 1;
  legio.state = 'moving';
  legio.path = [{ col: waterCell.col, row: waterCell.row }];
  legio.pathIndex = 0;
  unitsModule._onBaseTick();

  assert.equal(legio.isEmbarked, true);
  assert.equal(legio.maxHp, SHIP_CLASSES.liburna.maxHp);
  assert.equal(legio.hp, SHIP_CLASSES.liburna.maxHp);
  assert.equal(getEffectiveAttack(legio), 0);

  // Ausschiffung stellt ursprüngliche Land-HP wieder her
  unitsModule._disembarkUnit(legio);
  assert.equal(legio.isEmbarked, false);
  assert.equal(legio.maxHp, 180);
  assert.equal(legio.hp, 150);
});

test('Kriegsschiff kann feindliche Fähre angreifen und versenken (inkl. Transport-Verlust)', () => {
  const { gameState, unitsModule, campaignModule, dispatcher, waterCell, coastLandCell } = createNavalFerryEnv();

  const romanFleet = unitsModule.spawnUnit({
    name: 'Classis Test',
    faction: 'rome',
    type: 'fleet',
    shipClass: 'trireme',
    col: waterCell.col,
    row: waterCell.row,
  });

  const enemyFerry = unitsModule.spawnUnit({
    name: 'Karthago-Transporter',
    faction: 'carthage',
    type: 'carthageArmy',
    landClass: 'legio',
    col: coastLandCell.col,
    row: coastLandCell.row,
  });

  // Unausgeschifft: Schiff darf Land-Einheit nicht angreifen
  const landReject = dispatcher.dispatch({
    type: 'ATTACK_UNIT',
    faction: 'rome',
    unitId: romanFleet.id,
    targetUnitId: enemyFerry.id,
  });
  assert.equal(landReject.ok, false);
  assert.equal(landReject.reason, 'domain_mismatch');

  // Feindliche Armee schifft sich auf Fähre ein (85 HP, 1 Transport gebunden) und fährt aufs Wasser
  gameState.factions.carthage.transports.inUse = 1;
  enemyFerry.embarkedTransports = 1;
  enemyFerry.embarkReadyAtTick = 1;
  enemyFerry.state = 'moving';
  enemyFerry.path = [{ col: waterCell.col, row: waterCell.row }];
  enemyFerry.pathIndex = 0;
  unitsModule._onBaseTick();
  enemyFerry.currPos.x = waterCell.col;
  enemyFerry.currPos.y = waterCell.row;
  enemyFerry.currentTile.col = waterCell.col;
  enemyFerry.currentTile.row = waterCell.row;
  assert.equal(enemyFerry.isEmbarked, true);
  assert.equal(enemyFerry.hp, 85);

  // Eingeschifft: Schiff darf Fähre angreifen
  const attackOk = dispatcher.dispatch({
    type: 'ATTACK_UNIT',
    faction: 'rome',
    unitId: romanFleet.id,
    targetUnitId: enemyFerry.id,
  });
  assert.equal(attackOk.ok, true);

  const fleetStartHp = romanFleet.hp;

  // Kampf-Ticks simulieren, bis die Fähre versenkt ist
  for (let t = 2; t <= 60 && enemyFerry.alive; t++) {
    campaignModule._onBaseTick(t);
  }

  assert.equal(enemyFerry.alive, false, 'Fähre muss vom Kriegsschiff versenkt worden sein');
  assert.equal(unitsModule.getUnitById(enemyFerry.id), null, 'Versenkte Fähre muss entfernt worden sein');
  assert.equal(romanFleet.hp, fleetStartHp, 'Unbewaffnete Fähre fügt dem Kriegsschiff keinen Schaden zu');
  assert.equal(gameState.factions.carthage.transports.total, 3, 'Versenkte Fähre wird dauerhaft aus dem Pool entfernt');
  assert.equal(gameState.factions.carthage.transports.inUse, 0);
});
