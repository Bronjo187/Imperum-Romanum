// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule } from '../src/gameplay/campaignModule.js';
import {
  HERO_CATALOG,
  getHeroUsedCommandWeight,
  getUnitHeroBonuses,
} from '../src/gameplay/heroesModule.js';

function createHarness(seed = 123456) {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  gameState.factions.rome.armyUnlocked = true;
  gameState.factions.rome.research.levels.army = 1;
  const mapGrid = new MapGrid();
  gameState.map.cities = mapGrid.cities;
  gameState.map.ports = mapGrid.ports;

  const unitsModule = new UnitsModule({
    gameState,
    eventBus,
    mapGrid,
    autoSpawn: true,
  });

  const prng = new SeededPRNG(seed, gameState);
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
  });

  const dispatcher = new CommandDispatcher({
    unitsModule,
    campaignModule,
    eventBus,
  });

  const advanceBaseTicks = (n) => {
    for (let i = 0; i < n; i++) {
      const nextTick = gameState.units.baseTicksProcessed + 1;
      eventBus.emit('time:baseTick', { tick: nextTick });
    }
  };

  return { eventBus, timeSystem, gameState, mapGrid, unitsModule, prng, campaignModule, dispatcher, advanceBaseTicks };
}

test('1. Meilenstein-Freischaltung: Einnahme oder Zerstörung Karthagos schaltet Scipio exakt einmal frei + ACK_HERO_CARD', () => {
  // 1a) Eroberung ('occupy') von Karthago
  {
    const h = createHarness(101);
    h.gameState.diplomacy.relations['carthage:rome'].status = 'war';
    const carthage = h.mapGrid.getCity('carthage');
    assert.ok(carthage, 'Karthago existiert auf der Karte');
    assert.equal(h.gameState.factions.rome.heroes.scipio_africanus, undefined);
    assert.equal(h.gameState.pendingHeroUnlockId, null);

    // Vorherige Zuweisung ohne Freischaltung muss scheitern
    const earlyAssign = h.dispatcher.dispatch({
      type: 'ASSIGN_HERO',
      faction: 'rome',
      heroId: 'scipio_africanus',
      unitId: 1,
    });
    assert.equal(earlyAssign.ok, false);

    // Römische Legion an Karthago positionieren und Garnison besiegen
    const legion = h.unitsModule.getUnitById(1);
    assert.ok(legion);
    legion.currPos.x = carthage.col;
    legion.currPos.y = carthage.row;
    legion.currentTile.col = carthage.col;
    legion.currentTile.row = carthage.row;
    legion.targetId = 'carthage';
    legion.conquestMode = 'occupy';
    carthage.garrisonHp = 1;

    h.advanceBaseTicks(6);

    assert.equal(carthage.faction, 'rome');
    const hero = h.gameState.factions.rome.heroes.scipio_africanus;
    assert.ok(hero, 'Scipio Africanus nach Eroberung Karthagos freigeschaltet');
    assert.equal(hero.id, 'scipio_africanus');
    assert.equal(hero.cardAcknowledged, false);
    assert.deepEqual(hero.assignedUnitIds, []);
    assert.equal(h.gameState.pendingHeroUnlockId, 'scipio_africanus');
    const unlockedTick = hero.unlockedAtBaseTick;
    assert.ok(unlockedTick > 0);

    // Weitere Ticks dürfen Freischaltung nicht überschreiben
    h.advanceBaseTicks(10);
    assert.equal(h.gameState.factions.rome.heroes.scipio_africanus.unlockedAtBaseTick, unlockedTick);

    // Quittierung der Sammelkarte via ACK_HERO_CARD
    const ack = h.dispatcher.dispatch({
      type: 'ACK_HERO_CARD',
      faction: 'rome',
      heroId: 'scipio_africanus',
    });
    assert.equal(ack.ok, true);
    assert.equal(hero.cardAcknowledged, true);
    assert.equal(h.gameState.pendingHeroUnlockId, null);
  }

  // 1b) Zerstörung ('raze') von Karthago
  {
    const h = createHarness(202);
    h.gameState.diplomacy.relations['carthage:rome'].status = 'war';
    const carthage = h.mapGrid.getCity('carthage');
    assert.ok(carthage);
    const legion = h.unitsModule.getUnitById(1);
    assert.ok(legion);
    legion.currPos.x = carthage.col;
    legion.currPos.y = carthage.row;
    legion.currentTile.col = carthage.col;
    legion.currentTile.row = carthage.row;
    legion.targetId = 'carthage';
    legion.conquestMode = 'occupy';
    carthage.garrisonHp = 1;

    h.advanceBaseTicks(6);
    assert.equal(h.dispatcher.dispatch({ type: 'RAZE_CITY', faction: 'rome', cityId: 'carthage' }).ok, true);

    assert.equal(carthage.razed, true);
    assert.ok(h.gameState.factions.rome.heroes.scipio_africanus);
    assert.equal(h.gameState.pendingHeroUnlockId, 'scipio_africanus');
  }
});

test('2. HOI4-Zuweisung & Kommando-Limit 16: 4× Legio, gemischte Verbände, Ablehnungen & UNASSIGN_HERO', () => {
  const h = createHarness(303);
  const romePoi = h.mapGrid.getPoi('rome');
  assert.ok(romePoi);

  // Per DEV_UNLOCK_HERO freischalten
  const unlockRes = h.dispatcher.dispatch({
    type: 'DEV_UNLOCK_HERO',
    faction: 'rome',
    heroId: 'scipio_africanus',
  });
  assert.equal(unlockRes.ok, true);
  assert.equal(HERO_CATALOG.scipio_africanus.maxCommandWeight, 16);

  // See-Einheit (Classis Tyrrhena, id=2) muss abgelehnt werden
  const seaRes = h.dispatcher.dispatch({
    type: 'ASSIGN_HERO',
    faction: 'rome',
    heroId: 'scipio_africanus',
    unitId: 2,
  });
  assert.equal(seaRes.ok, false);

  // 4 volle Legionen (id=1 + 3 neue) = 16/16
  const leg2 = h.unitsModule.spawnUnit({ name: 'Legio II', faction: 'rome', type: 'legion', landClass: 'legio', col: romePoi.col, row: romePoi.row });
  const leg3 = h.unitsModule.spawnUnit({ name: 'Legio III', faction: 'rome', type: 'legion', landClass: 'legio', col: romePoi.col, row: romePoi.row });
  const leg4 = h.unitsModule.spawnUnit({ name: 'Legio IV', faction: 'rome', type: 'legion', landClass: 'legio', col: romePoi.col, row: romePoi.row });
  const extraCent = h.unitsModule.spawnUnit({ name: 'Centuria Extra', faction: 'rome', type: 'legion', landClass: 'centuria', col: romePoi.col, row: romePoi.row });

  for (const uid of [1, leg2.id, leg3.id, leg4.id]) {
    const res = h.dispatcher.dispatch({ type: 'ASSIGN_HERO', faction: 'rome', heroId: 'scipio_africanus', unitId: uid });
    assert.equal(res.ok, true);
  }
  assert.equal(getHeroUsedCommandWeight(h.gameState, 'scipio_africanus'), 16);

  // 5. Einheit überschreitet Kommando-Limit 16 -> sauber ablehnen
  const overRes = h.dispatcher.dispatch({
    type: 'ASSIGN_HERO',
    faction: 'rome',
    heroId: 'scipio_africanus',
    unitId: extraCent.id,
  });
  assert.equal(overRes.ok, false);
  assert.equal(overRes.reason, 'Kommando-Limit (16) überschritten');
  assert.equal(extraCent.heroId, null);

  // UNASSIGN_HERO auf 2 Legionen -> Gewicht sinkt sofort auf 8
  assert.equal(
    h.dispatcher.dispatch({ type: 'UNASSIGN_HERO', faction: 'rome', heroId: 'scipio_africanus', unitId: leg3.id }).ok,
    true
  );
  assert.equal(
    h.dispatcher.dispatch({ type: 'UNASSIGN_HERO', faction: 'rome', heroId: 'scipio_africanus', unitId: leg4.id }).ok,
    true
  );
  assert.equal(leg3.heroId, null);
  assert.equal(leg4.heroId, null);
  assert.equal(getHeroUsedCommandWeight(h.gameState, 'scipio_africanus'), 8);

  // Gemischte Verbände auffüllen: 2× Legio (8) + 3× Cohors (6) + 2× Centuria (2) = 16/16
  const coh1 = h.unitsModule.spawnUnit({ name: 'Cohors I', faction: 'rome', type: 'legion', landClass: 'cohors', col: romePoi.col, row: romePoi.row });
  const coh2 = h.unitsModule.spawnUnit({ name: 'Cohors II', faction: 'rome', type: 'legion', landClass: 'cohors', col: romePoi.col, row: romePoi.row });
  const coh3 = h.unitsModule.spawnUnit({ name: 'Cohors III', faction: 'rome', type: 'legion', landClass: 'cohors', col: romePoi.col, row: romePoi.row });
  const cent2 = h.unitsModule.spawnUnit({ name: 'Centuria II', faction: 'rome', type: 'legion', landClass: 'centuria', col: romePoi.col, row: romePoi.row });
  const cent3 = h.unitsModule.spawnUnit({ name: 'Centuria III', faction: 'rome', type: 'legion', landClass: 'centuria', col: romePoi.col, row: romePoi.row });

  for (const u of [coh1, coh2, coh3, extraCent, cent2]) {
    const res = h.dispatcher.dispatch({ type: 'ASSIGN_HERO', faction: 'rome', heroId: 'scipio_africanus', unitId: u.id });
    assert.equal(res.ok, true);
  }
  assert.equal(getHeroUsedCommandWeight(h.gameState, 'scipio_africanus'), 16);

  // Weitere Centuria überschreitet 16/16
  const overMixed = h.dispatcher.dispatch({
    type: 'ASSIGN_HERO',
    faction: 'rome',
    heroId: 'scipio_africanus',
    unitId: cent3.id,
  });
  assert.equal(overMixed.ok, false);
  assert.equal(overMixed.reason, 'Kommando-Limit (16) überschritten');
});

test('3. Merge- & Tod-Sync: assignedUnitIds & Gewicht konsistent, Limit-Schutz bei Merge, Held überlebt Tod', () => {
  const h = createHarness(404);
  const romePoi = h.mapGrid.getPoi('rome');
  assert.ok(romePoi);

  h.gameState.factions.rome.research.levels.army = 3;
  h.dispatcher.dispatch({ type: 'DEV_UNLOCK_HERO', faction: 'rome', heroId: 'scipio_africanus' });

  // 3× Legio (12) + 1× Centuria (1) = 13/16
  const leg2 = h.unitsModule.spawnUnit({ name: 'Legio II', faction: 'rome', type: 'legion', landClass: 'legio', col: romePoi.col, row: romePoi.row });
  const leg3 = h.unitsModule.spawnUnit({ name: 'Legio III', faction: 'rome', type: 'legion', landClass: 'legio', col: romePoi.col, row: romePoi.row });
  const centHero = h.unitsModule.spawnUnit({ name: 'Centuria Scipionis', faction: 'rome', type: 'legion', landClass: 'centuria', col: romePoi.col, row: romePoi.row });
  const centFree1 = h.unitsModule.spawnUnit({ name: 'Centuria Frei I', faction: 'rome', type: 'legion', landClass: 'centuria', col: romePoi.col, row: romePoi.row });
  const centFree2 = h.unitsModule.spawnUnit({ name: 'Centuria Frei II', faction: 'rome', type: 'legion', landClass: 'centuria', col: romePoi.col, row: romePoi.row });
  const cohFree = h.unitsModule.spawnUnit({ name: 'Cohors Frei', faction: 'rome', type: 'legion', landClass: 'cohors', col: romePoi.col, row: romePoi.row });

  for (const uid of [1, leg2.id, leg3.id, centHero.id]) {
    assert.equal(h.dispatcher.dispatch({ type: 'ASSIGN_HERO', faction: 'rome', heroId: 'scipio_africanus', unitId: uid }).ok, true);
  }
  assert.equal(getHeroUsedCommandWeight(h.gameState, 'scipio_africanus'), 13);

  // Merge: centFree1 (ohne Held, 1) + centHero (mit Scipio, 1) -> Kohorte (2/4), Gesamtgewicht 14/16 (erlaubt!)
  const mergeOk = h.dispatcher.dispatch({
    type: 'MERGE_UNITS',
    faction: 'rome',
    targetUnitId: centFree1.id,
    sourceUnitIds: [centHero.id],
  });
  assert.equal(mergeOk.ok, true);
  assert.equal(centFree1.heroId, 'scipio_africanus');
  assert.equal(centFree1.cohortWeight, 2);
  assert.equal(getHeroUsedCommandWeight(h.gameState, 'scipio_africanus'), 14);

  const heroRecord = h.gameState.factions.rome.heroes.scipio_africanus;
  assert.equal(heroRecord.assignedUnitIds.includes(centHero.id), false);
  assert.equal(heroRecord.assignedUnitIds.filter((id) => id === centFree1.id).length, 1);

  // Formierung abschließen
  h.advanceBaseTicks(25);

  // Kommando-Limit 16 exakt erreichen: 1× Cohors (2, mit Scipio -> 16/16) und Merge mit cohFree (2, ohne Held -> 18/16 -> ABGELEHNT!)
  const cohScipio = h.unitsModule.spawnUnit({ name: 'Cohors Scipionis', faction: 'rome', type: 'legion', landClass: 'cohors', col: romePoi.col, row: romePoi.row });
  assert.equal(h.dispatcher.dispatch({ type: 'ASSIGN_HERO', faction: 'rome', heroId: 'scipio_africanus', unitId: cohScipio.id }).ok, true);
  assert.equal(getHeroUsedCommandWeight(h.gameState, 'scipio_africanus'), 16);

  const mergeOver = h.dispatcher.dispatch({
    type: 'MERGE_UNITS',
    faction: 'rome',
    targetUnitId: cohScipio.id,
    sourceUnitIds: [cohFree.id],
  });
  assert.equal(mergeOver.ok, false);
  assert.equal(mergeOver.reason, 'Kommando-Limit (16) überschritten');
  assert.equal(getHeroUsedCommandWeight(h.gameState, 'scipio_africanus'), 16);

  // Einheiten-Tod: cohScipio stirbt (removeUnit) -> ID sofort aus assignedUnitIds entfernt, Held bleibt erhalten
  assert.equal(h.unitsModule.removeUnit(cohScipio.id), true);
  assert.equal(heroRecord.assignedUnitIds.includes(cohScipio.id), false);
  assert.equal(getHeroUsedCommandWeight(h.gameState, 'scipio_africanus'), 14);
  assert.ok(h.gameState.factions.rome.heroes.scipio_africanus, 'Held bleibt nach Einheiten-Tod dauerhaft erhalten');
  // Unbenutzte Variable zur Sauberkeit prüfen
  assert.ok(cohFree.alive);
});

test('4. Reine Boni: Scipio-Einheit macht +20% Schaden, nimmt -15% Schaden und marschiert +10% schneller', () => {
  // 4a) Kampf-Vergleich mit identischem Mulberry32-Seed (ohne vs. mit Scipio)
  function runSingleCombatRound(withScipio) {
    const h = createHarness(77777);
    const romePoi = h.mapGrid.getPoi('rome');
    assert.ok(romePoi);

    const roman = h.unitsModule.getUnitById(1);
    assert.ok(roman);
    roman.maxHp = 1000;
    roman.hp = 1000;
    roman.attack = 100;

    if (withScipio) {
      h.dispatcher.dispatch({ type: 'DEV_UNLOCK_HERO', faction: 'rome', heroId: 'scipio_africanus' });
      h.dispatcher.dispatch({ type: 'ASSIGN_HERO', faction: 'rome', heroId: 'scipio_africanus', unitId: roman.id });
      const b = getUnitHeroBonuses(h.gameState, roman);
      assert.equal(b.attackMult, 1.2);
      assert.equal(b.damageTakenMult, 0.85);
      assert.equal(b.speedMult, 1.1);
    } else {
      const b = getUnitHeroBonuses(h.gameState, roman);
      assert.equal(b.attackMult, 1.0);
      assert.equal(b.damageTakenMult, 1.0);
      assert.equal(b.speedMult, 1.0);
    }

    const enemy = h.unitsModule.spawnUnit({
      name: 'Test-Gegner',
      faction: 'barbarians',
      type: 'barbarian',
      col: romePoi.col,
      row: romePoi.row,
    });
    enemy.maxHp = 1000;
    enemy.hp = 1000;
    enemy.attack = 100;

    // 6 Basis-Ticks lösen genau 1 Kampfrunde (COMBAT_INTERVAL_TICKS = 5) aus
    h.advanceBaseTicks(6);

    return {
      dealtToEnemy: 1000 - enemy.hp,
      takenByRoman: 1000 - roman.hp,
    };
  }

  const baseCombat = runSingleCombatRound(false);
  const heroCombat = runSingleCombatRound(true);

  assert.ok(baseCombat.dealtToEnemy > 0 && baseCombat.takenByRoman > 0);
  // Mit identischem PRNG-Roll gilt exakt: round(base * 1.20) und round(base * 0.85) (±1 Rundung)
  assert.ok(
    Math.abs(heroCombat.dealtToEnemy - baseCombat.dealtToEnemy * 1.2) <= 1,
    `Erwartet +20% Schaden: base=${baseCombat.dealtToEnemy}, hero=${heroCombat.dealtToEnemy}`
  );
  assert.ok(
    Math.abs(heroCombat.takenByRoman - baseCombat.takenByRoman * 0.85) <= 1,
    `Erwartet -15% erlittenen Schaden: base=${baseCombat.takenByRoman}, hero=${heroCombat.takenByRoman}`
  );

  // 4b) Marschgeschwindigkeits-Vergleich (+10% schneller im Basis-Tick)
  const hMove = createHarness(88888);
  const romePoi = hMove.mapGrid.getPoi('rome');
  assert.ok(romePoi);
  hMove.dispatcher.dispatch({ type: 'DEV_UNLOCK_HERO', faction: 'rome', heroId: 'scipio_africanus' });

  const uBase = hMove.unitsModule.getUnitById(1);
  assert.ok(uBase);
  const uHero = hMove.unitsModule.spawnUnit({
    name: 'Legio Scipionis',
    faction: 'rome',
    type: 'legion',
    landClass: 'legio',
    col: romePoi.col,
    row: romePoi.row,
  });
  hMove.dispatcher.dispatch({ type: 'ASSIGN_HERO', faction: 'rome', heroId: 'scipio_africanus', unitId: uHero.id });

  // Synthetischer gerader Pfad nach Osten (5 Tiles), um exakte Distanz pro Basis-Tick zu messen
  const makePath = () => [
    { col: romePoi.col + 1, row: romePoi.row },
    { col: romePoi.col + 2, row: romePoi.row },
    { col: romePoi.col + 3, row: romePoi.row },
    { col: romePoi.col + 4, row: romePoi.row },
    { col: romePoi.col + 5, row: romePoi.row },
  ];
  uBase.path = makePath();
  uBase.pathIndex = 0;
  uBase.state = 'moving';

  uHero.path = makePath();
  uHero.pathIndex = 0;
  uHero.state = 'moving';

  const startX = uBase.currPos.x;
  hMove.advanceBaseTicks(5);

  const distBase = uBase.currPos.x - startX;
  const distHero = uHero.currPos.x - startX;
  assert.ok(distBase > 0);
  assert.ok(
    Math.abs(distHero / distBase - 1.1) < 1e-9,
    `Erwartet exakt +10% Marschtempo: distBase=${distBase}, distHero=${distHero}, ratio=${distHero / distBase}`
  );
});
