import test from 'node:test';
import assert from 'node:assert/strict';

import { MapGrid } from '../src/map/mapGrid.js';
import { GameState } from '../src/state/gameState.js';
import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { FogOfWarModule } from '../src/fog/fogOfWar.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import {
  CONQUEST_CLICK_THRESHOLD_PX,
  buildAttackTargetCommands,
  computeCityInfoCardData,
  getConquestArrowStyle,
  isShortRightClick,
  pickConquestTargetAtCell,
  pickOwnCityAtCell,
} from '../src/ui/conquestUiLogic.js';

function createUiTestEnv() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused: false });
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  const fogOfWar = new FogOfWarModule({ gameState, mapGrid, unitsModule, eventBus });
  const dispatcher = new CommandDispatcher({ unitsModule, eventBus });
  return { mapGrid, gameState, eventBus, fogOfWar, unitsModule, dispatcher };
}

test('Kurzer Rechtsklick unterscheidet sauber < 5 px von Kamera-Drag (>= 5 px)', () => {
  assert.equal(CONQUEST_CLICK_THRESHOLD_PX, 5);
  assert.equal(isShortRightClick(0), true);
  assert.equal(isShortRightClick(4.9), true);
  assert.equal(isShortRightClick(5), false);
  assert.equal(isShortRightClick(18), false);
});

test('pickConquestTargetAtCell erkennt nur entdeckte, nicht zerstörte feindliche Städte & Lager', () => {
  const { mapGrid, fogOfWar } = createUiTestEnv();
  const utica = mapGrid.getCity('utica');
  const rome = mapGrid.getCity('rome');
  assert.ok(utica && rome);

  // Unentdeckt im Kriegsnebel (Nordafrika = FOG_UNEXPLORED) -> kein Ziel
  const hiddenPick = pickConquestTargetAtCell(utica.col, utica.row, mapGrid, fogOfWar, false);
  assert.equal(hiddenPick, null);

  // Mit DEV-Fog-Aus (oder nach Aufdeckung) -> Utica erkannt
  const revealedPick = pickConquestTargetAtCell(utica.col, utica.row, mapGrid, fogOfWar, true);
  assert.equal(revealedPick?.id, 'utica');

  // Eigene Stadt (Rom) ist kein Angriffsziel
  const romePick = pickConquestTargetAtCell(rome.col, rome.row, mapGrid, fogOfWar, true);
  assert.equal(romePick, null);

  // Zerstörtes Ziel wird ignoriert
  utica.razed = true;
  const razedPick = pickConquestTargetAtCell(utica.col, utica.row, mapGrid, fogOfWar, true);
  assert.equal(razedPick, null);
});

test('pickOwnCityAtCell erkennt eigene und frisch besetzte römische Städte', () => {
  const { mapGrid, fogOfWar } = createUiTestEnv();
  const rome = mapGrid.getCity('rome');
  const carthage = mapGrid.getCity('carthage');
  assert.ok(rome && carthage);

  assert.equal(pickOwnCityAtCell(rome.col, rome.row, mapGrid, fogOfWar, true)?.id, 'rome');
  assert.equal(pickOwnCityAtCell(carthage.col, carthage.row, mapGrid, fogOfWar, true), null);

  carthage.faction = 'rome';
  carthage.occupied = true;
  assert.equal(pickOwnCityAtCell(carthage.col, carthage.row, mapGrid, fogOfWar, true)?.id, 'carthage');
});

test('buildAttackTargetCommands baut JSON-fähige ATTACK_TARGET-Befehle nur für Landeinheiten & Pfeil-Stile stimmen', () => {
  const { mapGrid, unitsModule, dispatcher } = createUiTestEnv();
  const rome = mapGrid.getCity('rome');
  const camp = mapGrid.getCity('barbarianCamp');

  const legion = unitsModule.spawnUnit({
    type: 'legion',
    faction: 'rome',
    col: rome.col,
    row: rome.row,
    name: 'Legio I',
  });
  const port = mapGrid.getPoi('ostiaPort');
  const fleet = unitsModule.spawnUnit({
    type: 'fleet',
    faction: 'rome',
    col: port.col,
    row: port.row,
    name: 'Classis I',
  });

  const cmdsRaze = buildAttackTargetCommands({
    unitIds: [legion.id, fleet.id],
    unitsModule,
    targetId: camp.id,
    mode: 'raze',
  });

  assert.equal(cmdsRaze.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(cmdsRaze[0])), {
    type: 'ATTACK_TARGET',
    faction: 'rome',
    unitId: legion.id,
    targetId: 'barbarianCamp',
    mode: 'raze',
  });

  const resRaze = dispatcher.dispatch(cmdsRaze[0]);
  assert.equal(resRaze.ok, true);
  assert.equal(getConquestArrowStyle(legion), 'raze');

  const cmdsOccupy = buildAttackTargetCommands({
    unitIds: [legion.id],
    unitsModule,
    targetId: camp.id,
    mode: 'occupy',
  });
  const resOccupy = dispatcher.dispatch(cmdsOccupy[0]);
  assert.equal(resOccupy.ok, true);
  assert.equal(getConquestArrowStyle(legion), 'occupy');
  assert.equal(getConquestArrowStyle({ state: 'intercepting' }), 'intercept');
  assert.equal(getConquestArrowStyle({ state: 'moving' }), 'default');
});

test('computeCityInfoCardData berechnet Steuern, Pflichten, Loyalitäts-Trend und Warnungen korrekt', () => {
  const { mapGrid, gameState, unitsModule } = createUiTestEnv();
  const carthage = mapGrid.getCity('carthage');
  carthage.faction = 'rome';
  carthage.occupied = true;
  carthage.loyalty = 40;

  // Fall 1: Getreide vorhanden, aber keine Legion in der Nähe -> Trend fällt + Warnung "Ungeschützt"
  gameState.factions.rome.grain = 80;
  const unguarded = computeCityInfoCardData({
    city: carthage,
    romeFaction: gameState.factions.rome,
    units: unitsModule.getAllUnits(),
  });
  assert.ok(unguarded);
  assert.equal(unguarded.taxIncomePerDay, carthage.taxIncomePerDay);
  assert.equal(unguarded.upkeepGrainPerDay, carthage.upkeepGrainPerDay);
  assert.equal(unguarded.loyalty, 40);
  assert.equal(unguarded.loyaltyTrend, 'down');
  assert.equal(unguarded.trendSymbol, '▼');
  assert.equal(unguarded.hasGarrison, false);
  assert.ok(unguarded.warnings.some((w) => w.includes('Ungeschützt')));

  // Fall 2: Legion steht direkt bei Karthago + Getreide > 0 -> Trend steigt, keine Warnungen
  unitsModule.spawnUnit({
    type: 'legion',
    faction: 'rome',
    col: carthage.col,
    row: carthage.row,
    name: 'Garnison Karthago',
  });
  const guarded = computeCityInfoCardData({
    city: carthage,
    romeFaction: gameState.factions.rome,
    units: unitsModule.getAllUnits(),
  });
  assert.ok(guarded);
  assert.equal(guarded.hasGarrison, true);
  assert.equal(guarded.loyaltyTrend, 'up');
  assert.equal(guarded.trendSymbol, '▲');
  assert.equal(guarded.warnings.length, 0);

  // Fall 3: Getreidemangel + Loyalität < 20 -> Trend fällt + Hunger- und Aufstandswarnung
  gameState.factions.rome.grain = 0;
  carthage.loyalty = 15;
  const starving = computeCityInfoCardData({
    city: carthage,
    romeFaction: gameState.factions.rome,
    units: unitsModule.getAllUnits(),
  });
  assert.ok(starving);
  assert.equal(starving.loyaltyTrend, 'down');
  assert.ok(starving.warnings.some((w) => w.includes('Getreidemangel')));
  assert.ok(starving.warnings.some((w) => w.includes('Aufstandsgefahr')));
});
