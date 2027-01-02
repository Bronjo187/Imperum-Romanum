import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/eventBus.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import {
  DIPLOMACY_CONFIG as CFG,
  declareWar,
  getDiplomacyRelation,
  processDiplomacyDailyTick,
} from '../src/gameplay/diplomacyModule.js';
import { ensureCuriaPolitics } from '../src/gameplay/politicsModule.js';
import { PUNIC_CONFIG, updatePunicPeace } from '../src/gameplay/punicPeace.js';
import { geoToWorld } from '../src/map/italyGeography.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';

function setup() {
  const eventBus = new EventBus();
  const gameState = new GameState({ timeSystem: new TimeSystem(eventBus), eventBus });
  const mapGrid = new MapGrid();
  gameState.map.cities = mapGrid.cities;
  const unitsModule = new UnitsModule({ gameState, mapGrid, eventBus, spawnDefaults: false });
  const dispatcher = new CommandDispatcher({ unitsModule, eventBus });
  const politics = ensureCuriaPolitics(gameState.factions.rome);
  politics.treasury = 500;
  const rel = () => getDiplomacyRelation(gameState, 'rome', 'carthage');
  const campaign = { _setCityOwnership: (city, faction) => { city.faction = faction; } };
  const day = (tick) => updatePunicPeace({ state: gameState, mapGrid, unitsModule, eventBus, campaign, tick });
  const war = (tick = 0) => declareWar(gameState, { targetFaction: 'carthage', currentBaseTick: tick });
  const peace = (terms) => dispatcher.dispatch({ type: 'OFFER_PEACE', faction: 'rome', targetFaction: 'carthage', terms });
  return { gameState, mapGrid, unitsModule, dispatcher, politics, rel, day, war, peace };
}

test('Erster Krieg: Heere in Afrika verlieren Stärke, bis der Senat den Feldzug beschließt', () => {
  const { mapGrid, unitsModule, dispatcher, politics, rel, day, war } = setup();
  war();
  const tile = mapGrid.worldToGrid(...geoToWorld(10.0, 36.5));
  const army = unitsModule.spawnUnit({ name: 'Legio', faction: 'rome', type: 'carthageArmy', col: tile.col, row: tile.row });
  day(10);
  assert.ok(army.hp < army.maxHp && army.unsupplied);
  for (let i = 0; i < 40; i++) day(20 + i * 10);
  assert.equal(army.hp, Math.ceil(army.maxHp * PUNIC_CONFIG.AFRICA_MIN_HP_RATIO));

  politics.senateMode = 'autocracy';
  assert.equal(dispatcher.dispatch({ type: 'AFRICA_DECREE', faction: 'rome' }).ok, true);
  assert.equal(rel().africaDecree, true);
  const before = army.hp;
  day(500);
  assert.equal(army.hp, before);
  assert.equal(army.unsupplied, false);
});

test('Friede mit Karthago: zehn Jahre Waffenruhe, Reparationen ein Jahr, keine Unterwerfung im Ersten Krieg', () => {
  const { gameState, rel, war, peace } = setup();
  war();
  rel().warScore = 100;
  assert.equal(peace('subjugate').ok, false);
  assert.equal(peace('tribute').ok, true);
  assert.equal(rel().truceUntilBaseTick, CFG.PUNIC_TRUCE_TICKS);
  assert.equal(war(100).reason, 'truce_active');
  processDiplomacyDailyTick(gameState, CFG.REPARATION_TICKS);
  assert.equal(rel().tributePerDay, 0);
  assert.equal(rel().status, 'truce');
});

test('Zwischenkriege im Waffenstillstand, danach will Karthago Revanche', () => {
  const { gameState, mapGrid, unitsModule, rel, day, war, peace } = setup();
  war();
  assert.equal(peace('white_peace').ok, true);
  for (const step of PUNIC_CONFIG.INTERLUDE) day(step.after);
  assert.equal(unitsModule.getAllUnits().filter((u) => u.faction === 'pirates').length, 2);
  assert.ok(unitsModule.getAllUnits().some((u) => u.poInvader));
  assert.equal(mapGrid.getCity('gades').faction, 'carthage');
  assert.equal(getDiplomacyRelation(gameState, 'rome', 'macedon').status, 'war');

  processDiplomacyDailyTick(gameState, CFG.PUNIC_TRUCE_TICKS);
  day(CFG.PUNIC_TRUCE_TICKS);
  assert.equal(rel().status, 'neutral');
  assert.equal(rel().relation, PUNIC_CONFIG.REVENGE_RELATION);
});

test('Nach langem Krieg: neuer Krieg kostet Volk und Senat und meldet Kriegsmüdigkeit', () => {
  const { gameState, politics, rel, war, peace } = setup();
  war(0);
  gameState.units.baseTicksProcessed = CFG.WEARINESS_MIN_WAR_TICKS;
  gameState.getTimeSnapshot = () => ({ ticks: { base: CFG.WEARINESS_MIN_WAR_TICKS } });
  assert.equal(peace('white_peace').ok, true);
  assert.equal(rel().wearinessUntilBaseTick, CFG.WEARINESS_MIN_WAR_TICKS + CFG.WEARINESS_TICKS);
  const people = gameState.factions.rome.people;
  const optimates = politics.factions.optimates;
  const result = declareWar(gameState, { targetFaction: 'samnites', casusBelli: 'Test', currentBaseTick: CFG.WEARINESS_MIN_WAR_TICKS + 10 });
  assert.equal(result.ok, true);
  assert.equal(gameState.factions.rome.people, people + CFG.WEARY_WAR_PEOPLE_PENALTY);
  assert.equal(politics.factions.optimates, optimates + CFG.WEARY_WAR_SENATE_PENALTY);
});
