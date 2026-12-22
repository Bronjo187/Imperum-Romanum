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
  PoliticsModule,
  CURIA_CONFIG,
  addCorruption,
  applyBattleVictoryPeopleImpulse,
  computeBudgetVoteChance,
  computeMilitaryUpkeep,
  computePeopleDailyDrift,
  ensureCuriaPolitics,
  evaluateSenateMandateDaily,
  issueSenateMandate,
  processLivingSenateDaily,
} from '../src/gameplay/politicsModule.js';
import { getHeroPoliticalInfluence, unlockHero } from '../src/gameplay/heroesModule.js';

function createHarness() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused: false, initialSpeedLevel: 1 });
  const gameState = new GameState({ timeSystem, eventBus });
  gameState.factions.rome.armyUnlocked = true;
  gameState.factions.rome.research.levels.army = 1;
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  const prng = new SeededPRNG(0x524f4d45, gameState);
  const campaignModule = new CampaignModule({
    gameState, mapGrid, unitsModule, eventBus, prng,
    spawnCaravan: false, spawnPirate: false, spawnBarbarian: false, spawnCarthage: false, spawnItalianRivals: false,
  });
  const politicsModule = new PoliticsModule({ gameState, timeSystem, eventBus, prng, dilemmas: [] });
  const dispatcher = new CommandDispatcher({ unitsModule, politicsModule, campaignModule, eventBus });
  const stepTicks = (n) => {
    const target = timeSystem.getSnapshot().ticks.base + n;
    while (timeSystem.getSnapshot().ticks.base < target) timeSystem.advance(0.1);
  };
  return { eventBus, timeSystem, gameState, unitsModule, politicsModule, dispatcher, stepTicks };
}

test('Mandat: Vergabe im politischen Tick, Erfüllung vor Fristablauf mit Belohnung', () => {
  const h = createHarness();
  const rome = h.gameState.factions.rome;
  const politics = ensureCuriaPolitics(rome);
  assert.equal(politics.activeMandate, null, 'Alt-State-Default: kein Mandat');

  h.stepTicks(70); // erster politischer Tick
  const m = politics.activeMandate;
  assert.ok(m, 'Mandat wurde erteilt');
  assert.equal(m.expiresAtBaseTick, m.issuedAtBaseTick + CURIA_CONFIG.MANDATE_DURATION_TICKS);
  assert.ok(['conquer_italic_city', 'secure_grain', 'keep_budget'].includes(m.type));

  // Erfüllung erzwingen (Typ-unabhängig): Mandat direkt als Getreide-Ziel setzen
  politics.activeMandate = {
    ...m, type: 'secure_grain', targetValue: 150,
    reward: { kind: 'gold', amount: CURIA_CONFIG.MANDATE_REWARD_GOLD },
  };
  rome.grain = 160;
  const gold0 = politics.treasury;
  const res = evaluateSenateMandateDaily(h.gameState, { currentTick: m.issuedAtBaseTick + 10 });
  assert.equal(res, 'completed');
  assert.equal(politics.activeMandate, null);
  assert.equal(politics.treasury, gold0 + CURIA_CONFIG.MANDATE_REWARD_GOLD);
  assert.equal(politics.mandatesCompleted, 1);
  assert.ok(politics.mandateCooldownUntilTick > m.issuedAtBaseTick + 10, 'Cooldown nach Abschluss');
  assert.equal(issueSenateMandate(h.gameState, { currentTick: m.issuedAtBaseTick + 11 }), null, 'Cooldown blockiert neues Mandat');
});

test('Mandat: Scheitern bei Fristablauf (Volks-Malus & Sold-Aufschlag)', () => {
  const h = createHarness();
  const rome = h.gameState.factions.rome;
  const politics = ensureCuriaPolitics(rome);
  const base = {
    id: 'secure_grain', title: 'Test', type: 'secure_grain', targetValue: 150,
    issuedAtBaseTick: 0, expiresAtBaseTick: 100, violations: 0,
  };

  rome.grain = 50;
  rome.people = 60;
  politics.activeMandate = { ...base, reward: { kind: 'gold', amount: 50 }, penalty: { kind: 'people', amount: 4 } };
  assert.equal(evaluateSenateMandateDaily(h.gameState, { currentTick: 99 }), null, 'vor Ablauf noch offen');
  assert.equal(evaluateSenateMandateDaily(h.gameState, { currentTick: 100 }), 'failed');
  assert.equal(rome.people, 56);
  assert.equal(politics.mandatesFailed, 1);

  // Sold-Aufschlag +15 % für 14 Tage (140 Ticks)
  politics.mandateCooldownUntilTick = 0;
  politics.activeMandate = { ...base, expiresAtBaseTick: 200, reward: { kind: 'gold', amount: 50 }, penalty: { kind: 'surcharge', amount: 140 } };
  const upkeepBefore = computeMilitaryUpkeep(h.gameState, 'rome');
  evaluateSenateMandateDaily(h.gameState, { currentTick: 200 });
  assert.equal(politics.mandateSurchargeUntilTick, 340);
  h.timeSystem.advance(0.1);
  const upkeepAfter = computeMilitaryUpkeep(h.gameState, 'rome');
  assert.ok(upkeepAfter > upkeepBefore, `Aufschlag wirkt (${upkeepBefore} -> ${upkeepAfter})`);
  assert.equal(upkeepAfter, Math.ceil((upkeepBefore * 115) / 100));

  // Sitz-Verschiebung an die Optimaten
  politics.mandateCooldownUntilTick = 0;
  politics.stance = 'populares';
  const opt0 = politics.factions.optimates;
  const pop0 = politics.factions.populares;
  politics.activeMandate = { ...base, expiresAtBaseTick: 300, reward: { kind: 'gold', amount: 50 }, penalty: { kind: 'seats', amount: 20 } };
  evaluateSenateMandateDaily(h.gameState, { currentTick: 300 });
  assert.equal(politics.factions.populares, pop0 - 20);
  assert.equal(politics.factions.optimates, opt0 + CURIA_CONFIG.MANDATE_PENALTY_OPTIMATES_GAIN_PCT);
});

test('Gegenreaktion: ADLECTIO & Klientel-Bindung erhöhen Unmut; >= 40 dämpft Drift & Budget-Abstimmung', () => {
  const h = createHarness();
  const rome = h.gameState.factions.rome;
  const politics = ensureCuriaPolitics(rome);
  politics.treasury = 2000;
  assert.equal(politics.corruption, 0);

  const driftBefore = computePeopleDailyDrift(h.gameState, 'rome');
  const chanceBefore = computeBudgetVoteChance(h.gameState, 'rome').chance;

  const r1 = h.dispatcher.dispatch({ type: 'EXPAND_SENATE_ADLECTIO', faction: 'rome' });
  assert.equal(r1.ok, true);
  assert.equal(politics.corruption, CURIA_CONFIG.CORRUPTION_ADLECTIO);
  const r2 = h.dispatcher.dispatch({ type: 'SUBVERT_SENATE', faction: 'rome' });
  assert.equal(r2.ok, true);
  assert.equal(politics.corruption, CURIA_CONFIG.CORRUPTION_ADLECTIO + CURIA_CONFIG.CORRUPTION_SUBVERT);

  const bind = h.dispatcher.dispatch({ type: 'BIND_UNIT_PERSONAL', faction: 'rome', unitId: 1 });
  assert.equal(bind.ok, true);
  assert.equal(
    politics.corruption,
    CURIA_CONFIG.CORRUPTION_ADLECTIO + CURIA_CONFIG.CORRUPTION_SUBVERT + CURIA_CONFIG.CORRUPTION_BIND_UNIT
  );

  assert.ok(politics.corruption < CURIA_CONFIG.CORRUPTION_THRESHOLD, 'noch unter Schwelle: keine Dämpfung');
  assert.equal(computePeopleDailyDrift(h.gameState, 'rome').breakdown.corruption, 0);

  addCorruption(h.gameState, 30, 'rome');
  assert.ok(politics.corruption >= CURIA_CONFIG.CORRUPTION_THRESHOLD);
  const driftAfter = computePeopleDailyDrift(h.gameState, 'rome');
  assert.equal(driftAfter.breakdown.corruption, CURIA_CONFIG.CORRUPTION_DRIFT_PENALTY);
  assert.ok(driftAfter.totalDrift < driftBefore.totalDrift + 1e-9);
  const voteAfter = computeBudgetVoteChance(h.gameState, 'rome');
  assert.equal(voteAfter.breakdown.optimatesResistance, CURIA_CONFIG.CORRUPTION_VOTE_PENALTY);
  assert.ok(voteAfter.chance <= chanceBefore + 15, 'Chance enthält den Optimaten-Widerstand');

  // Täglicher Abbau
  const c0 = politics.corruption;
  processLivingSenateDaily(h.gameState, { currentTick: 1000 });
  assert.equal(politics.corruption, Math.round((c0 - CURIA_CONFIG.CORRUPTION_DAILY_DECAY) * 100) / 100);
});

test('Veteranen-Forderung nach Friedensschluss: einmalig, Drift-Abzug, lösbar per RESOLVE_VETERAN_DEMAND', () => {
  const h = createHarness();
  const rome = h.gameState.factions.rome;
  const politics = ensureCuriaPolitics(rome);
  const rels = (h.gameState.diplomacy = h.gameState.diplomacy || { relations: {} });
  rels.relations = { 'etruscans|rome': { factionA: 'etruscans', factionB: 'rome', status: 'war' } };

  processLivingSenateDaily(h.gameState, { currentTick: 10 });
  assert.equal(politics.hadActiveWar, true);
  assert.equal(politics.veteranDemand, null, 'Während des Krieges keine Forderung');

  rels.relations['etruscans|rome'].status = 'peace';
  processLivingSenateDaily(h.gameState, { currentTick: 20 });
  assert.ok(politics.veteranDemand, 'Forderung nach Friedensschluss');
  const issuedAt = politics.veteranDemand.issuedAtBaseTick;
  processLivingSenateDaily(h.gameState, { currentTick: 30 });
  assert.equal(politics.veteranDemand.issuedAtBaseTick, issuedAt, 'nur einmalig');

  const drift = computePeopleDailyDrift(h.gameState, 'rome').breakdown.veterans;
  assert.equal(drift, CURIA_CONFIG.VETERAN_DEMAND_DRIFT_PENALTY);

  const gold0 = politics.treasury;
  const res = h.dispatcher.dispatch({ type: 'RESOLVE_VETERAN_DEMAND', faction: 'rome', choice: 'gold' });
  assert.equal(res.ok, true);
  assert.equal(politics.treasury, gold0 - CURIA_CONFIG.VETERAN_DEMAND_GOLD);
  assert.equal(politics.veteranDemand, null);
  assert.equal(computePeopleDailyDrift(h.gameState, 'rome').breakdown.veterans, 0);
  assert.equal(h.dispatcher.dispatch({ type: 'RESOLVE_VETERAN_DEMAND', faction: 'rome', choice: 'grain' }).ok, false);
});

test('Scipio: politicalInfluence steigt mit Siegen, Optimaten reagieren ab Schwelle 60', () => {
  const h = createHarness();
  const rome = h.gameState.factions.rome;
  const politics = ensureCuriaPolitics(rome);
  unlockHero(h.gameState, 'scipio_africanus', 0, 'rome', null);
  assert.equal(getHeroPoliticalInfluence(h.gameState, 'scipio_africanus'), 0);

  const hero = { heroId: 'scipio_africanus' };
  const pop0 = politics.factions.populares;
  const mil0 = politics.factions.militarists;
  const r1 = applyBattleVictoryPeopleImpulse(h.gameState, { enemyMaxHp: 100, victorUnit: hero, currentTick: 10 });
  assert.equal(r1.heroBonusApplied, true);
  assert.ok(r1.heroInfluence > 0);
  assert.equal(politics.factions.populares, pop0 + CURIA_CONFIG.HERO_VICTORY_BLOCK_BOOST);
  assert.equal(politics.factions.militarists, mil0 + CURIA_CONFIG.HERO_VICTORY_BLOCK_BOOST);

  // Sieg ohne Held: kein Einfluss
  const before = getHeroPoliticalInfluence(h.gameState, 'scipio_africanus');
  applyBattleVictoryPeopleImpulse(h.gameState, { enemyMaxHp: 100, victorUnit: null, currentTick: 11 });
  assert.equal(getHeroPoliticalInfluence(h.gameState, 'scipio_africanus'), before);

  let guard = 0;
  while (getHeroPoliticalInfluence(h.gameState, 'scipio_africanus') < CURIA_CONFIG.HERO_JEALOUSY_THRESHOLD && guard++ < 40) {
    applyBattleVictoryPeopleImpulse(h.gameState, { enemyMaxHp: 100, victorUnit: hero, currentTick: 12 + guard });
  }
  assert.ok(getHeroPoliticalInfluence(h.gameState, 'scipio_africanus') >= 60);

  // Optimaten-Eifersucht im politischen Tick + Budget-Widerstand
  politics.factions.optimates = 65;
  h.politicsModule.evaluatePoliticalTick(7);
  assert.equal(politics.factions.optimates, 65 - CURIA_CONFIG.HERO_JEALOUSY_OPTIMATES_DRIFT);
  assert.equal(
    computeBudgetVoteChance(h.gameState, 'rome').breakdown.optimatesResistance,
    CURIA_CONFIG.HERO_JEALOUSY_VOTE_PENALTY
  );
});
