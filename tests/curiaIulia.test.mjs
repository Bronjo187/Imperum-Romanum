import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DIPLOMACY_CONFIG } from '../src/gameplay/diplomacyModule.js';
import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { CommandDispatcher, dispatchCommand } from '../src/core/commandDispatcher.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule, getEffectiveAttack } from '../src/gameplay/campaignModule.js';
import {
  PoliticsModule,
  CURIA_CONFIG,
  computeCuriaSeats,
  computeMilitaryUpkeep,
  syncSenateFromCuria,
  isSenateSupplyBlockaded,
} from '../src/gameplay/politicsModule.js';
import { spawnStartFleet } from './helpers/startFleet.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function createCuriaHarness({ startPaused = false } = {}) {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused, initialSpeedLevel: 1 });
  const gameState = new GameState({ timeSystem, eventBus });
  gameState.factions.rome.armyUnlocked = true;
  gameState.factions.rome.research.levels.army = 1;
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  spawnStartFleet(unitsModule, mapGrid);
  const prng = new SeededPRNG(gameState.prngState, gameState);
  const campaignModule = new CampaignModule({
    gameState,
    mapGrid,
    unitsModule,
    eventBus,
    prng,
    spawnCaravan: false,
    spawnPirate: false,
    spawnBarbarian: false,
  });
  const politicsModule = new PoliticsModule({ gameState, timeSystem, eventBus });
  const dispatcher = new CommandDispatcher({ unitsModule, politicsModule, eventBus });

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

test('Curia Iulia (1): Deterministische 30-Sitze-Berechnung summiert immer auf exakt 30 & synchronisiert rome.senate', async () => {
  const curiaModalSrc = await fs.readFile(path.resolve(__dirname, '../src/ui/curiaModal.js'), 'utf8');
  assert.equal(/Math\.random\s*\(/.test(curiaModalSrc), false, 'curiaModal.js darf kein Math.random() enthalten');

  const cases = [
    { factions: { optimates: 65, populares: 65, militarists: 70 }, seatBonus: 0, senateMode: 'republic' },
    { factions: { optimates: 0, populares: 0, militarists: 0 }, seatBonus: 0, senateMode: 'republic' },
    { factions: { optimates: 100, populares: 100, militarists: 100 }, seatBonus: 15, senateMode: 'republic' },
    { factions: { optimates: 20, populares: 35, militarists: 40 }, seatBonus: 5, senateMode: 'republic' },
    { factions: { optimates: 10, populares: 50, militarists: 85 }, seatBonus: 12, senateMode: 'autocracy' },
  ];

  for (const cfg of cases) {
    const res = computeCuriaSeats(cfg);
    assert.equal(res.totalSeats, 30);
    assert.equal(res.seats.length, 30);
    assert.equal(res.loyalSeats + res.undecidedSeats + res.oppositionSeats, 30);
    for (const key of ['optimates', 'populares', 'militarists']) {
      const blk = res.blocks[key];
      assert.equal(blk.loyal + blk.undecided + blk.opposition, 10);
      assert.equal(blk.seats.length, 10);
    }

    // Identische Eingabe -> identisches deterministisches Ergebnis
    const res2 = computeCuriaSeats(cfg);
    assert.deepEqual(res, res2);
  }

  // Synchronisation mit state.factions.rome.senate
  const { gameState } = createCuriaHarness();
  const rome = gameState.factions.rome;
  rome.politics.factions.optimates = 30;
  rome.politics.factions.populares = 40;
  rome.politics.factions.militarists = 50;
  rome.politics.seatBonus = 0;

  const synced = syncSenateFromCuria(rome);
  assert.equal(synced.loyalSeats, 12);
  assert.equal(rome.senate, Math.round((12 / 30) * 100));
  assert.equal(isSenateSupplyBlockaded(rome), true);
});

test('Curia Iulia (2): Senatsblockade (<16 Sitze) sperrt Regen & -25% Angriff für Senats-Truppen; BIND_UNIT_PERSONAL schützt Klientel-Armee (+ Unterhalt)', () => {
  const { timeSystem, gameState, unitsModule } = createCuriaHarness({ startPaused: false });
  const rome = gameState.factions.rome;
  const legion = unitsModule.getUnitById(1);
  const fleet = unitsModule.getUnitById(2);
  assert.ok(legion && fleet);
  assert.equal(legion.allegiance, 'senate');
  assert.equal(fleet.allegiance, 'senate');

  // Senatsblockade herbeiführen: 3 + 3 + 4 = 10 loyale Sitze (< 16)
  rome.politics.factions.optimates = 30;
  rome.politics.factions.populares = 30;
  rome.politics.factions.militarists = 40;
  rome.politics.seatBonus = 0;
  rome.politics.treasury = 150;
  syncSenateFromCuria(rome);
  assert.equal(isSenateSupplyBlockaded(rome), true);

  // Beide Einheiten auf 80 HP setzen und 1 Tag simulieren
  legion.hp = 80;
  fleet.hp = 80;

  // Senats-Angriff unter Blockade: -25 % Malus
  assert.equal(getEffectiveAttack(legion, rome), legion.attack * CURIA_CONFIG.SENATE_BLOCKADE_ATTACK_MULT);

  // Legion über CommandDispatcher persönlich an den Feldherrn binden (60 Gold)
  const bindRes = dispatchCommand({
    type: 'BIND_UNIT_PERSONAL',
    faction: 'rome',
    unitId: legion.id,
  });
  assert.equal(bindRes.ok, true);
  assert.equal(legion.allegiance, 'personal');
  assert.equal(rome.politics.treasury, 150 - CURIA_CONFIG.BIND_UNIT_COST);
  assert.equal(rome.politics.factions.optimates, 30 + CURIA_CONFIG.BIND_UNIT_OPTIMATES_DELTA);
  assert.equal(rome.politics.factions.militarists, 40 + CURIA_CONFIG.BIND_UNIT_MILITARISTS_DELTA);

  // Klientel-Armee behält vollen Angriff, Senats-Flottille bleibt bei -25 % Malus
  assert.equal(getEffectiveAttack(legion, rome), legion.attack);
  assert.equal(getEffectiveAttack(fleet, rome), fleet.attack * CURIA_CONFIG.SENATE_BLOCKADE_ATTACK_MULT);

  // 1 echten Spieltag (10 Basis-Ticks) über TimeSystem simulieren ->
  // Klientel-Legion regeneriert +5 HP und kostet 3 Gold; Senats-Flotte regeneriert NICHT
  const treasuryBeforeDay = rome.politics.treasury;
  let guard = 0;
  while (timeSystem.getSnapshot().ticks.day < 1 && guard < 200) {
    timeSystem.advance(0.1);
    guard += 1;
  }
  assert.equal(timeSystem.getSnapshot().ticks.day, 1);
  assert.equal(legion.hp, 85, 'Klientel-Legion muss trotz Senatsblockade +5 HP/Tag regenerieren');
  assert.equal(fleet.hp, 80, 'Senats-Flottille darf unter Senatsblockade nicht regenerieren');
  const expectedDailyUpkeep = computeMilitaryUpkeep(gameState, 'rome');
  assert.equal(
    rome.politics.treasury,
    treasuryBeforeDay + rome.baseGoldPerDay + DIPLOMACY_CONFIG.PACT_TRADE_GOLD_PER_DAY - expectedDailyUpkeep,
    'Aktive römische Truppen müssen täglichen Militär-Unterhalt aus Treasury kosten'
  );

  // Bei leerer Kriegskasse (treasury === 0) sinkt der Angriff der Klientel-Armee
  rome.politics.treasury = 0;
  assert.equal(getEffectiveAttack(legion, rome), legion.attack * CURIA_CONFIG.TREASURY_EMPTY_ATTACK_MULT);
});

test('Curia Iulia (3): SUBVERT_SENATE erhöht seatBonus dauerhaft; ABOLISH_SENATE_AUTHORITY beendet Senatsblockade & löst Gegenangriff aus', () => {
  const { gameState, unitsModule } = createCuriaHarness({ startPaused: false });
  const rome = gameState.factions.rome;
  const legion = unitsModule.getUnitById(1);
  assert.ok(legion);

  // Blockade-Lage herstellen (12 loyale Sitze) & ausreichend Gold für Unterwanderung + Bindung
  rome.politics.factions.optimates = 40;
  rome.politics.factions.populares = 40;
  rome.politics.factions.militarists = 40;
  rome.politics.seatBonus = 0;
  rome.politics.treasury = 300;
  syncSenateFromCuria(rome);
  assert.equal(isSenateSupplyBlockaded(rome), true);

  // 1) SUBVERT_SENATE: -80 Gold, seatBonus +1, optimates -8
  const subRes = dispatchCommand({ type: 'SUBVERT_SENATE', faction: 'rome' });
  assert.equal(subRes.ok, true);
  assert.equal(rome.politics.seatBonus, 1);
  assert.equal(rome.politics.treasury, 300 - CURIA_CONFIG.SUBVERT_SENATE_COST);
  assert.equal(rome.politics.factions.optimates, 40 + CURIA_CONFIG.SUBVERT_SENATE_OPTIMATES_DELTA);

  // 2) ABOLISH_SENATE_AUTHORITY ohne Klientel-Armee wird abgelehnt
  const rejectNoPersonal = dispatchCommand({ type: 'ABOLISH_SENATE_AUTHORITY', faction: 'rome' });
  assert.equal(rejectNoPersonal.ok, false);
  assert.equal(rejectNoPersonal.reason, 'no_personal_unit');

  // 3) Legion binden (-60 Gold -> 160 Gold >= 120 Gold) und Prinzipat ausrufen
  const bindRes = dispatchCommand({ type: 'BIND_UNIT_PERSONAL', faction: 'rome', unitId: legion.id });
  assert.equal(bindRes.ok, true);
  assert.ok(rome.politics.treasury >= CURIA_CONFIG.ABOLISH_MIN_TREASURY);

  const unitCountBefore = unitsModule.getAllUnits().length;
  const abolishRes = dispatchCommand({ type: 'ABOLISH_SENATE_AUTHORITY', faction: 'rome' });
  assert.equal(abolishRes.ok, true);
  assert.equal(rome.politics.senateMode, 'autocracy');
  assert.equal(rome.politics.factions.optimates, CURIA_CONFIG.ABOLISH_OPTIMATES_TARGET);

  // Senatsblockade ist im Prinzipat dauerhaft aufgehoben (auch für noch-senatstreue Classis Tyrrhena)
  assert.equal(isSenateSupplyBlockaded(rome), false);
  const fleet = unitsModule.getUnitById(2);
  assert.ok(fleet);
  assert.equal(fleet.allegiance, 'senate');
  assert.equal(getEffectiveAttack(fleet, rome), fleet.attack);

  // Gegenangriff wurde gespawnt und marschiert los
  const unitsAfter = unitsModule.getAllUnits();
  assert.equal(unitsAfter.length, unitCountBefore + 1, 'Prinzipat muss republikanische Gegenarmee spawnen');
  const rebel = unitsAfter.find((u) => u.name === 'Republikanische Gegenarmee');
  assert.ok(rebel, 'Republikanische Gegenarmee muss aktiv sein');
  assert.equal(rebel.state, 'moving');
  assert.equal(rebel.maxHp, 150);
});
