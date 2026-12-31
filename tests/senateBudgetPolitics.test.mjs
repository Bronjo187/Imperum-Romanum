import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { CommandDispatcher, dispatchCommand } from '../src/core/commandDispatcher.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule } from '../src/gameplay/campaignModule.js';
import {
  PoliticsModule,
  CURIA_CONFIG,
  computeMilitaryUpkeep,
  computeBudgetVoteChance,
  computeCuriaSeats,
  syncSenateFromCuria,
} from '../src/gameplay/politicsModule.js';
import { DIPLOMACY_CONFIG } from '../src/gameplay/diplomacyModule.js';
import { spawnStartFleet } from './helpers/startFleet.mjs';

function createPoliticsHarness({ seed = 0x524f4d45, startPaused = false } = {}) {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused, initialSpeedLevel: 1 });
  const gameState = new GameState({ timeSystem, eventBus });
  gameState.factions.rome.armyUnlocked = true;
  gameState.factions.rome.research.levels.army = 1;
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  spawnStartFleet(unitsModule, mapGrid);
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
    spawnItalianRivals: false,
  });
  const politicsModule = new PoliticsModule({ gameState, timeSystem, eventBus, prng, dilemmas: [] });
  const dispatcher = new CommandDispatcher({ unitsModule, politicsModule, campaignModule, eventBus });

  function stepBaseTicks(count) {
    const target = timeSystem.getSnapshot().ticks.base + count;
    let guard = 0;
    while (timeSystem.getSnapshot().ticks.base < target && guard < count * 10 + 50) {
      timeSystem.advance(0.1);
      guard += 1;
    }
    assert.equal(timeSystem.getSnapshot().ticks.base, target);
  }

  function stepDays(days) {
    stepBaseTicks(days * 10);
  }

  return {
    eventBus,
    timeSystem,
    gameState,
    mapGrid,
    unitsModule,
    prng,
    campaignModule,
    politicsModule,
    dispatcher,
    stepBaseTicks,
    stepDays,
  };
}

test('Phase 2 Politik (1): computeMilitaryUpkeep + Straf-Sold bei Überschreitung vs. freier Goldtopf nach Senats-Entmachtung', () => {
  const { gameState, mapGrid, unitsModule, stepDays } = createPoliticsHarness();
  const rome = gameState.factions.rome;
  const politics = rome.politics;

  assert.equal(politics.militaryBudgetCap, 24, 'Start-Budgetlimit muss 24 Gold/Tag sein');

  // Starttruppen (Early-Game-Schutz, alter Unterhalt): 1 Legion (8) + 1 Trireme (6) = 14 Gold/Tag
  assert.equal(computeMilitaryUpkeep(gameState, 'rome'), 14);

  // Zusätzliche Einheiten spawnen -> Budget (24) überschreiten:
  // +2 Legionen (je 10) + 1 Quinquereme (12) => 14 + 20 + 12 = 46 Gold/Tag (22 Punkte über Limit 24)
  const romePoi = mapGrid.getPoi('rome');
  const ostiaPoi = mapGrid.getPoi('ostiaPort');
  unitsModule.spawnUnit({
    name: 'Legio II',
    faction: 'rome',
    type: 'legion',
    col: romePoi.col,
    row: romePoi.row,
  });
  unitsModule.spawnUnit({
    name: 'Legio III',
    faction: 'rome',
    type: 'legion',
    col: romePoi.col,
    row: romePoi.row,
  });
  unitsModule.spawnUnit({
    name: 'Classis Quinqua',
    faction: 'rome',
    type: 'fleet',
    shipClass: 'quinquereme',
    col: ostiaPoi.col,
    row: ostiaPoi.row,
  });

  assert.equal(computeMilitaryUpkeep(gameState, 'rome'), 46);

  // 1) Solange Senat aktiv: 46 Unterhalt + Überschreitung 22 × BUDGET_EXCESS_PENALTY_MULT (2) = 90 Gold/Tag
  assert.equal(CURIA_CONFIG.BUDGET_EXCESS_PENALTY_MULT, 2);
  politics.treasury = 300;
  stepDays(1);
  assert.equal(politics.treasury, 300 + rome.baseGoldPerDay + DIPLOMACY_CONFIG.PACT_TRADE_GOLD_PER_DAY - 90, 'Überschreitung um 22 muss 46 + 22*2 = 90 Gold/Tag kosten');
  assert.equal(politics.budgetExceeded, true);
  assert.equal(politics.lastDailyMilitaryUpkeep, 46);
  assert.equal(politics.lastDailyPenaltyUpkeep, 44);

  // Politischer Tick (nach weiteren 6 Tagen = Tag 7) drückt Senatszustimmung um mindestens -5
  const senateBeforePolTick = rome.senate;
  stepDays(6);
  assert.ok(
    rome.senate <= senateBeforePolTick - CURIA_CONFIG.BUDGET_EXCEEDED_SENATE_PENALTY,
    `Budget-Überschreitung muss Senat im politischen Tick um mind. -5 drücken (${senateBeforePolTick} -> ${rome.senate})`
  );

  // 2) Senats-Entmachtung (Prinzipat) -> Freier Goldtopf: kein Cap, kein Straf-Sold, kein Senats-Malus
  politics.treasury = 400;
  rome.grain = 150;
  const bindRes = dispatchCommand({ type: 'BIND_UNIT_PERSONAL', faction: 'rome', unitId: 1 });
  assert.equal(bindRes.ok, true);
  const abolishRes = dispatchCommand({ type: 'ABOLISH_SENATE_AUTHORITY', faction: 'rome' });
  assert.equal(abolishRes.ok, true);
  assert.equal(politics.senateMode, 'autocracy');

  const treasuryBeforeAutocracyDay = politics.treasury;
  const senateBeforeAutocracyWeek = rome.senate;
  stepDays(1);
  assert.equal(
    politics.treasury,
    treasuryBeforeAutocracyDay + rome.baseGoldPerDay + DIPLOMACY_CONFIG.PACT_TRADE_GOLD_PER_DAY - 46,
    'Im Prinzipat (freier Goldtopf) werden alle Truppen 1:1 (46 Gold) ohne Straf-Sold bezahlt'
  );
  assert.equal(politics.budgetExceeded, false);
  assert.equal(politics.lastDailyPenaltyUpkeep, 0);

  // Auch nach einem weiteren politischen Tick kein Budget-Senatsmalus mehr
  rome.grain = 150;
  stepDays(6);
  assert.ok(rome.senate >= senateBeforeAutocracyWeek, 'Kein Senats-Malus mehr im Prinzipat');
});

test('Phase 2 Politik (2): SET_POLITICAL_STANCE inkl. 140-Tick-Cooldown, Militaristen-Unterhaltsrabatt & Populares-Bonus', () => {
  const { gameState, mapGrid, unitsModule, stepBaseTicks, stepDays } = createPoliticsHarness();
  const rome = gameState.factions.rome;
  const politics = rome.politics;
  gameState.config.autoPauseOnModal = false;

  assert.equal(politics.stance, 'optimates', 'Standard-Ausrichtung muss optimates sein');

  // Start-Legion (8) + Legio II (10) + Trireme (6) + Quinquereme (12) = 36 Basis-Unterhalt
  const romePoi = mapGrid.getPoi('rome');
  const ostiaPoi = mapGrid.getPoi('ostiaPort');
  unitsModule.spawnUnit({ name: 'Legio II', faction: 'rome', type: 'legion', col: romePoi.col, row: romePoi.row });
  unitsModule.spawnUnit({
    name: 'Classis Schwer',
    faction: 'rome',
    type: 'fleet',
    shipClass: 'quinquereme',
    col: ostiaPoi.col,
    row: ostiaPoi.row,
  });
  assert.equal(computeMilitaryUpkeep(gameState, 'rome'), 36);

  // Wechsel zu 'militarists' -> -15 % Unterhalt: Math.round(36 * 0.85) = 31
  const switchMil = dispatchCommand({ type: 'SET_POLITICAL_STANCE', faction: 'rome', stance: 'militarists' });
  assert.equal(switchMil.ok, true);
  assert.equal(politics.stance, 'militarists');
  assert.equal(politics.stanceCooldownUntilTick, CURIA_CONFIG.STANCE_COOLDOWN_TICKS);
  assert.equal(computeMilitaryUpkeep(gameState, 'rome'), 31, 'Militaristen-Rabatt muss 36 -> 31 reduzieren');

  // Erneuter Wechsel während Cooldown wird abgelehnt
  rome.grain = 200;
  stepBaseTicks(70);
  const blockedSwitch = dispatchCommand({ type: 'SET_POLITICAL_STANCE', faction: 'rome', stance: 'populares' });
  assert.equal(blockedSwitch.ok, false);
  assert.equal(blockedSwitch.reason, 'cooldown_active');
  assert.equal(politics.stance, 'militarists');

  // Nach Ablauf von 140 Ticks ist Wechsel zu 'populares' möglich
  rome.grain = 200;
  stepBaseTicks(70);
  const switchPop = dispatchCommand({ type: 'SET_POLITICAL_STANCE', faction: 'rome', stance: 'populares' });
  assert.equal(switchPop.ok, true);
  assert.equal(politics.stance, 'populares');
  assert.equal(computeMilitaryUpkeep(gameState, 'rome'), 36, 'Ohne Militaristen wieder voller Unterhalt');

  // Populares-Bonus: positive Volkszufriedenheit über 7 Tage (politischer Tick)
  rome.people = 60;
  rome.grain = 200;
  stepDays(7);
  assert.ok(rome.people >= 62, 'Populares-Ausrichtung muss Volkszufriedenheit deutlich steigern');
});

test('Phase 2 Politik (3): computeBudgetVoteChance, GIVE_SENATE_SPEECH (passende Tonart > unpassende) & deterministische CALL_BUDGET_VOTE', () => {
  // Vergleich 1: Unpassende vs. passende Tonart der Rede
  const h1 = createPoliticsHarness({ seed: 42 });
  const h2 = createPoliticsHarness({ seed: 42 });

  h1.gameState.factions.rome.politics.treasury = 200;
  h2.gameState.factions.rome.politics.treasury = 200;
  // Beide haben Standard-Stance 'optimates'

  const baseEval = computeBudgetVoteChance(h1.gameState, 'rome');
  assert.ok(baseEval.chance >= 5 && baseEval.chance <= 95);
  assert.equal(typeof baseEval.breakdown.senateBase, 'number');
  assert.equal(typeof baseEval.breakdown.worldTension, 'number');
  assert.equal(typeof baseEval.breakdown.stanceBonus, 'number');
  assert.equal(typeof baseEval.breakdown.speechBonus, 'number');
  assert.equal(typeof baseEval.breakdown.domesticPenalty, 'number');

  // Unpassende Tonart ('populares' bei Stance 'optimates') -> +12 %
  const speechMismatch = h1.dispatcher.dispatch({
    type: 'GIVE_SENATE_SPEECH',
    faction: 'rome',
    tone: 'populares',
  });
  assert.equal(speechMismatch.ok, true);
  assert.equal(speechMismatch.speechBonus, 12);
  assert.equal(speechMismatch.matchedStance, false);
  assert.equal(h1.gameState.factions.rome.politics.treasury, 185);
  assert.equal(h1.gameState.factions.rome.politics.factions.populares, 69);

  // Passende Tonart ('optimates' bei Stance 'optimates') -> +18 %
  const speechMatch = h2.dispatcher.dispatch({
    type: 'GIVE_SENATE_SPEECH',
    faction: 'rome',
    tone: 'optimates',
  });
  assert.equal(speechMatch.ok, true);
  assert.equal(speechMatch.speechBonus, 18);
  assert.equal(speechMatch.matchedStance, true);
  assert.equal(h2.gameState.factions.rome.politics.factions.optimates, 69);

  const evalMismatch = computeBudgetVoteChance(h1.gameState, 'rome');
  const evalMatch = computeBudgetVoteChance(h2.gameState, 'rome');
  assert.ok(
    evalMatch.chance > evalMismatch.chance,
    `Passende Rede (${evalMatch.chance}%) muss höhere Chance ergeben als unpassende (${evalMismatch.chance}%)`
  );

  // Deterministische CALL_BUDGET_VOTE bei hoher Chance + Weltspannung (Erfolg, geclampt auf 95%) + speechBonus-Verbrauch
  h2.gameState.factions.rome.politics.factions = { optimates: 95, populares: 95, militarists: 95 };
  syncSenateFromCuria(h2.gameState.factions.rome);
  const carthagePoi = h2.mapGrid.getCity('carthage');
  h2.unitsModule.spawnUnit({
    name: 'Karthago Heer I',
    faction: 'carthage',
    type: 'carthageArmy',
    col: carthagePoi.col,
    row: carthagePoi.row,
  });
  h2.unitsModule.spawnUnit({
    name: 'Karthago Heer II',
    faction: 'carthage',
    type: 'carthageArmy',
    col: carthagePoi.col,
    row: carthagePoi.row,
  });
  const highEval = computeBudgetVoteChance(h2.gameState, 'rome');
  assert.ok(highEval.breakdown.worldTension >= 12, 'Feindliche Truppen müssen worldTension erhöhen');
  assert.equal(highEval.chance, 95, 'Maximale Chance muss auf 95% geclampt sein');

  const capBefore = h2.gameState.factions.rome.politics.militaryBudgetCap;
  const voteRes = h2.dispatcher.dispatch({ type: 'CALL_BUDGET_VOTE', faction: 'rome', increment: 6 });
  assert.equal(voteRes.ok, true);
  assert.equal(voteRes.passed, true);
  assert.equal(voteRes.newCap, capBefore + 6);
  assert.equal(h2.gameState.factions.rome.politics.militaryBudgetCap, capBefore + 6);
  assert.equal(h2.gameState.factions.rome.politics.speechBonus, 0, 'speechBonus muss nach Abstimmung verbraucht sein');

  // Cooldown 70 Ticks blockiert sofortige zweite Abstimmung
  const voteBlocked = h2.dispatcher.dispatch({ type: 'CALL_BUDGET_VOTE', faction: 'rome', increment: 6 });
  assert.equal(voteBlocked.ok, false);
  assert.equal(voteBlocked.reason, 'cooldown_active');

  // Deterministische Ablehnung bei sehr niedriger Chance (5%) senkt Senat um -4 & erhöht Cap nicht
  const hFail = createPoliticsHarness({ seed: 99999 });
  hFail.gameState.map.cities = {};
  const failRome = hFail.gameState.factions.rome;
  failRome.politics.factions = { optimates: 5, populares: 5, militarists: 5 };
  failRome.politics.treasury = 10;
  failRome.grain = 10;
  syncSenateFromCuria(failRome);
  const senateBeforeFail = failRome.senate;
  const lowEval = computeBudgetVoteChance(hFail.gameState, 'rome');
  assert.equal(lowEval.chance, 5, 'Minimale Chance muss auf 5% geclampt sein');
  assert.ok(lowEval.breakdown.domesticPenalty < 0, 'Knappes Gold & Getreide müssen domesticPenalty auslösen');

  const failVote = hFail.dispatcher.dispatch({ type: 'CALL_BUDGET_VOTE', faction: 'rome', increment: 6 });
  assert.equal(failVote.ok, true);
  assert.equal(failVote.passed, false);
  assert.equal(failVote.newCap, 24);
  assert.ok(
    failRome.senate <= senateBeforeFail - CURIA_CONFIG.VOTE_FAIL_SENATE_PENALTY,
    `Abgelehnte Abstimmung muss Senatszufriedenheit um mind. -4 senken (${senateBeforeFail} -> ${failRome.senate})`
  );
});

test('Phase 2 Politik (4): EXPAND_SENATE_ADLECTIO erhöht Sitze & loyale Sitze, skaliert Kosten, senkt Optimaten (-12) & respektiert Cap 45', () => {
  const { gameState, stepBaseTicks } = createPoliticsHarness();
  const rome = gameState.factions.rome;
  const politics = rome.politics;

  politics.treasury = 3000;
  politics.factions.optimates = 80;
  gameState.config.autoPauseOnModal = false;
  syncSenateFromCuria(rome);

  const before = computeCuriaSeats(politics);
  assert.equal(before.totalSeats, 30);

  // 1. Adlectio: Kosten 110 Gold, +3 Sitze (30 -> 33), Optimaten 80 -> 68, Cooldown 140 Ticks
  const res1 = dispatchCommand({ type: 'EXPAND_SENATE_ADLECTIO', faction: 'rome' });
  assert.equal(res1.ok, true);
  assert.equal(res1.cost, 110);
  assert.equal(res1.nextCost, 155);
  assert.equal(res1.addedSeats, 3);
  assert.equal(res1.totalSeats, 33);
  assert.equal(politics.adlectioCount, 1);
  assert.equal(politics.adlectioSeats, 3);
  assert.equal(politics.treasury, 3000 - 110);
  assert.equal(politics.factions.optimates, 68);
  assert.equal(res1.curia.seats.length, 33);
  assert.equal(res1.curia.loyalSeats + res1.curia.undecidedSeats + res1.curia.oppositionSeats, 33);

  // Cooldown aktiv
  const blocked = dispatchCommand({ type: 'EXPAND_SENATE_ADLECTIO', faction: 'rome' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'cooldown_active');

  // 2. Adlectio nach 140 Ticks: Kosten 155 Gold (110 + 1*45), 33 -> 36 Sitze, Optimaten 68 -> 56
  rome.grain = 200;
  stepBaseTicks(140);
  const res2 = dispatchCommand({ type: 'EXPAND_SENATE_ADLECTIO', faction: 'rome' });
  assert.equal(res2.ok, true);
  assert.equal(res2.cost, 155);
  assert.equal(res2.totalSeats, 36);
  assert.equal(politics.factions.optimates, 56);

  // 3., 4., 5. Adlectio bis Cap 45
  const expectedCosts = [200, 245, 290];
  for (let i = 0; i < expectedCosts.length; i++) {
    rome.grain = 200;
    stepBaseTicks(140);
    const res = dispatchCommand({ type: 'EXPAND_SENATE_ADLECTIO', faction: 'rome' });
    assert.equal(res.ok, true);
    assert.equal(res.cost, expectedCosts[i]);
    assert.equal(res.totalSeats, 39 + i * 3);
  }

  assert.equal(computeCuriaSeats(politics).totalSeats, 45);

  // 6. Adlectio über Cap 45 hinaus wird abgelehnt
  rome.grain = 200;
  stepBaseTicks(140);
  const capped = dispatchCommand({ type: 'EXPAND_SENATE_ADLECTIO', faction: 'rome' });
  assert.equal(capped.ok, false);
  assert.equal(capped.reason, 'max_senate_seats');
});
