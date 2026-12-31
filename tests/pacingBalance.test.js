// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';

import { LAND_CLASSES, SHIP_CLASSES } from '../src/units/unitTypes.js';
import { BUILDINGS_CATALOG } from '../src/gameplay/buildingsModule.js';
import {
  CURIA_CONFIG,
  computeMilitaryGrainUpkeep,
  computeMilitaryUpkeep,
} from '../src/gameplay/politicsModule.js';
import { AI_FACTION_CONFIG, computeRomanPressure, processAiFactionsDayTick } from '../src/gameplay/aiFactionModule.js';

/** @param {number} id @param {string} faction @param {string} landClass @param {number} weight */
function landUnit(id, faction, landClass, weight, col = 10, row = 10) {
  return {
    id,
    faction,
    alive: true,
    domain: 'land',
    landClass,
    cohortWeight: weight,
    upkeepPerDay: LAND_CLASSES[/** @type {'legio'} */ (landClass)].upkeepPerDay,
    upkeepGrainPerDay: LAND_CLASSES[/** @type {'legio'} */ (landClass)].upkeepGrainPerDay,
    currPos: { x: col, y: row },
    currentTile: { col, row },
    state: 'idle',
  };
}

/** @param {number} id @param {string} shipClass */
function ship(id, shipClass, faction = 'rome') {
  return {
    id,
    faction,
    alive: true,
    domain: 'sea',
    type: 'fleet',
    shipClass,
    upkeepPerDay: SHIP_CLASSES[/** @type {'trireme'} */ (shipClass)].upkeepPerDay,
  };
}

test('Anti-Goldstau: volle Legion 5/5, Trireme 3, Quinquereme 6 – große Heere belasten den Haushalt', () => {
  assert.equal(LAND_CLASSES.legio.upkeepPerDay, 10);
  assert.equal(LAND_CLASSES.legio.upkeepGrainPerDay, 5);
  assert.equal(SHIP_CLASSES.trireme.upkeepPerDay, 6);
  assert.equal(SHIP_CLASSES.quinquereme.upkeepPerDay, 12);

  /** @type {any[]} */
  const units = [];
  for (let i = 0; i < 20; i++) units.push(landUnit(i + 1, 'rome', 'legio', 4));
  const state = { factions: { rome: { politics: { stance: 'optimates' } } }, units: { entities: units } };
  assert.equal(computeMilitaryUpkeep(state, 'rome'), 200, '20 Legionen = 200 Gold/Tag');
  assert.equal(computeMilitaryGrainUpkeep(state, 'rome'), 100, '20 Legionen = 100 Getreide/Tag');

  /** @type {any[]} */
  const fleet = [];
  for (let i = 0; i < 10; i++) fleet.push(ship(100 + i, i % 2 === 0 ? 'trireme' : 'quinquereme'));
  assert.equal(computeMilitaryUpkeep(state, 'rome', fleet), 5 * 6 + 5 * 12);
});

test('Alt-State: gespeicherte Alt-Schiffe/-Legionen werden auf aktuelle Klassenwerte angehoben, Start-Verbände bleiben', () => {
  const oldQuinq = { ...ship(1, 'quinquereme'), upkeepPerDay: 8 };
  const oldLegio = { ...landUnit(2, 'rome', 'legio', 4), upkeepPerDay: 8 };
  const startLegio = { ...landUnit(3, 'rome', 'legio', 4), upkeepPerDay: 8, startUnit: true };
  const state = { factions: { rome: { politics: { stance: 'optimates' } } } };
  assert.equal(computeMilitaryUpkeep(state, 'rome', [oldQuinq]), 12);
  assert.equal(computeMilitaryUpkeep(state, 'rome', [oldLegio]), 10);
  assert.equal(computeMilitaryUpkeep(state, 'rome', [startLegio]), 8);
});

test('Gebäude-Gold-Sink: Stufe 1/2 bleiben günstig, Stufe 3/4 teurer', () => {
  const ids = /** @type {const} */ (['villa_rustica', 'horreum', 'macellum', 'castra', 'akademie']);
  const old34 = {
    villa_rustica: [260, 650],
    horreum: [290, 720],
    macellum: [310, 780],
    castra: [340, 850],
    akademie: [700, 1400],
  };
  for (const id of ids) {
    const c = BUILDINGS_CATALOG[id].costs;
    assert.ok(c[0] <= 182 && c[1] <= 448, `${id}: Stufe 1/2 bleiben unverändert günstig`);
    assert.ok(c[2] > old34[id][0], `${id}: Stufe 3 angezogen`);
    assert.ok(c[3] > old34[id][1], `${id}: Stufe 4 angezogen`);
  }
});

test('Straf-Sold: Budget-Überschreitung kostet ×2 Aufschlag und höheren Senats-Malus', () => {
  assert.equal(CURIA_CONFIG.BUDGET_EXCESS_PENALTY_MULT, 2);
  assert.ok(CURIA_CONFIG.BUDGET_EXCEEDED_SENATE_PENALTY >= 7);
});

test('KI-Druck: römische Stärke steigert die Druckstufe deterministisch', () => {
  /** @type {any[]} */
  const units = [landUnit(1, 'carthage', 'cohors', 2)];
  assert.equal(computeRomanPressure(units, 'carthage').level, 0);
  units.push(landUnit(2, 'rome', 'legio', 4));
  assert.equal(computeRomanPressure(units, 'carthage').level, 1);
  units.push(landUnit(3, 'rome', 'legio', 4), landUnit(4, 'rome', 'legio', 4), landUnit(5, 'rome', 'legio', 4));
  assert.equal(computeRomanPressure(units, 'carthage').level, 2);
});

/**
 * Minimal-Harness: Karthago mit Hauptstadt, Hafen, Gold; Rom bedroht die Stadt.
 * @param {{ romeLegions: number, extraCarthage?: any[] }} cfg
 */
function createAiScene(cfg) {
  const city = { id: 'carthage', name: 'Karthago', faction: 'carthage', col: 20, row: 20, type: 'city', buildings: {} };
  const port = { id: 'kothon', faction: 'carthage', col: 22, row: 22 };
  /** @type {any[]} */
  const units = [landUnit(1, 'carthage', 'cohors', 2, 20, 21), landUnit(2, 'carthage', 'cohors', 2, 21, 20)];
  for (let i = 0; i < cfg.romeLegions; i++) units.push(landUnit(10 + i, 'rome', 'legio', 4, 28, 20));
  const gameState = {
    units: { baseTicksProcessed: 100, dayTicksProcessed: 0, entities: units },
    map: { cities: { carthage: city } },
    factions: {
      rome: { id: 'rome', isAI: false },
      carthage: {
        id: 'carthage',
        name: 'Karthago',
        isAI: true,
        grain: 200,
        baseGoldPerDay: 4,
        politics: { treasury: 600, senateMode: 'autocracy', stance: 'optimates' },
        ai: { lastRecruitDay: -100 },
      },
    },
  };
  /** @type {any[]} */
  const cmds = [];
  const mapGrid = {
    getAllCities: () => [city],
    getCity: (/** @type {string} */ id) => (id === 'carthage' ? city : null),
    getPortsByFaction: (/** @type {string} */ f) => (f === 'carthage' ? [port] : []),
    isPassable: () => true,
  };
  let nextId = 500;
  const unitsModule = {
    getAllUnits: () => units,
    spawnUnit: (/** @type {any} */ def) => {
      const u = { ...def, id: nextId++, alive: true, domain: 'sea', currPos: { x: def.col, y: def.row }, currentTile: { col: def.col, row: def.row }, state: 'idle' };
      units.push(u);
      return u;
    },
  };
  const dispatch = (/** @type {any} */ cmd) => {
    cmds.push(cmd);
    return { ok: false };
  };
  return { gameState, mapGrid, unitsModule, dispatch, cmds, units };
}

test('KI-Gegenwehr: Karthago bündelt Truppen vor der bedrohten Stadt, stellt den Eindringling & baut Flottillen', () => {
  const s = createAiScene({ romeLegions: 4 });
  // Tag 0 + Index 1 (carthage) -> (day + idx) % 3 === 0 nötig: idx von carthage = 1 => day 2
  processAiFactionsDayTick({ gameState: s.gameState, mapGrid: s.mapGrid, unitsModule: s.unitsModule, dispatch: s.dispatch, day: 2 });

  const ai = s.gameState.factions.carthage.ai;
  assert.equal(ai.pressureLevel, 2, 'Druckstufe 2 bei 16 römischen Gewichtseinheiten');
  assert.equal(ai.defending, true);
  assert.ok(ai.rallyPoint, 'Sammelpunkt gesetzt');

  const attacks = s.cmds.filter((c) => c.type === 'ATTACK_UNIT');
  assert.ok(attacks.length >= 1, 'Gesammelter Verband stellt den römischen Eindringling');
  assert.ok(attacks.every((c) => c.targetUnitId >= 10), 'Ziel ist eine römische Einheit');

  const ships = s.units.filter((u) => u.faction === 'carthage' && u.domain === 'sea');
  assert.equal(ships.length, 1, 'Eine Verteidigungsflottille im Hafen gebaut');
  assert.equal(ships[0].shipClass, 'quinquereme');
  assert.equal(ships[0].aiDefenseFleet, true);
  assert.equal(s.gameState.factions.carthage.politics.treasury, 600 - SHIP_CLASSES.quinquereme.buildCost);
});

test('KI-Gegenwehr: ohne römische Stärke keine Flotte, kein Alarm; Cooldown skaliert mit Druck', () => {
  const calm = createAiScene({ romeLegions: 0 });
  processAiFactionsDayTick({ gameState: calm.gameState, mapGrid: calm.mapGrid, unitsModule: calm.unitsModule, dispatch: calm.dispatch, day: 2 });
  assert.equal(calm.gameState.factions.carthage.ai.pressureLevel, 0);
  assert.equal(calm.gameState.factions.carthage.ai.defending, false);
  assert.equal(calm.units.filter((u) => u.domain === 'sea').length, 0);

  const cd = AI_FACTION_CONFIG.RECRUIT_COOLDOWN_DAYS;
  assert.ok(Math.max(AI_FACTION_CONFIG.MIN_RECRUIT_COOLDOWN_DAYS, cd - AI_FACTION_CONFIG.PRESSURE_COOLDOWN_REDUCTION_PER_LEVEL * 2) < cd);
});
