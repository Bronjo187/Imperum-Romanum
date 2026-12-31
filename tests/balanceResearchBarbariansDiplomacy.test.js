// @ts-check

import test from 'node:test';
import assert from 'node:assert/strict';

import { DIPLOMACY_CONFIG } from '../src/gameplay/diplomacyModule.js';
import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { LAND_CLASSES } from '../src/units/unitTypes.js';
import { CampaignModule, CAMPAIGN_CONFIG } from '../src/gameplay/campaignModule.js';
import { getRomeGrainEconomy } from '../src/gameplay/buildingsModule.js';
import {
  ResearchModule,
  evaluateResearchRequirements,
  getResearchNodeDetails,
} from '../src/gameplay/researchModule.js';
import {
  canAttackFaction,
  getDiplomacyRelation,
} from '../src/gameplay/diplomacyModule.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import { spawnStartFleet } from './helpers/startFleet.mjs';

function createSetup(opts = {}) {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus });
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  const prng = new SeededPRNG(12345, gameState);
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid, autoSpawn: true });
  spawnStartFleet(unitsModule, mapGrid);
  const campaignModule = new CampaignModule({
    gameState,
    mapGrid,
    unitsModule,
    eventBus,
    prng,
    spawnCaravan: false,
    spawnPirate: opts.spawnPirate ?? false,
    spawnBarbarian: opts.spawnBarbarian ?? true,
    spawnCarthage: false,
    spawnItalianRivals: opts.spawnItalianRivals ?? true,
  });
  const researchModule = new ResearchModule({ gameState, eventBus, mapGrid });
  const dispatcher = new CommandDispatcher({
    unitsModule,
    campaignModule,
    researchModule,
    eventBus,
  });

  return {
    eventBus,
    timeSystem,
    gameState,
    mapGrid,
    unitsModule,
    campaignModule,
    researchModule,
    dispatcher,
  };
}

test('1) Forschungs-Voraussetzungskette Heer: kein Dilectus auf Stufe II–IV, direkte Vorstufen sichtbar vor Dilectus', () => {
  const { gameState, mapGrid } = createSetup({ spawnBarbarian: false, spawnItalianRivals: false });

  assert.equal(gameState.factions.rome.armyUnlocked, false);

  const n1 = getResearchNodeDetails(gameState, 'army', 1, { factionId: 'rome', mapGrid });
  const n2 = getResearchNodeDetails(gameState, 'army', 2, { factionId: 'rome', mapGrid });
  const n3 = getResearchNodeDetails(gameState, 'army', 3, { factionId: 'rome', mapGrid });
  const n4 = getResearchNodeDetails(gameState, 'army', 4, { factionId: 'rome', mapGrid });

  assert.ok(n1 && n2 && n3 && n4);

  // Stufe I: nur Senatsbeschluss Dilectus
  assert.equal(n1.requirements.length, 1);
  assert.equal(n1.requirements[0].id, 'dilectus_decree');
  assert.equal(n1.requirements[0].met, false);

  // Stufe II: schon vor Dilectus sowohl Stufe I abgeschlossen als auch 1 Landkampf-Sieg, KEIN Dilectus
  assert.equal(
    n2.requirements.some((r) => r.id === 'dilectus_decree' || /dilectus/i.test(r.label)),
    false,
    'Stufe II darf kein Dilectus erben'
  );
  assert.equal(
    n2.requirements.some((r) => r.id === 'prev_tier_army_1'),
    true,
    'Stufe II muss Stufe I abgeschlossen als Voraussetzung listen'
  );
  assert.equal(
    n2.requirements.some((r) => r.id === 'land_victories' && r.required === 1),
    true,
    'Stufe II muss 1 Landkampf-Sieg als Voraussetzung listen'
  );

  // Stufe III: Stufe II + Akademie I + 4 Landkampf-Siege, KEIN Dilectus
  assert.equal(
    n3.requirements.some((r) => r.id === 'dilectus_decree' || /dilectus/i.test(r.label)),
    false,
    'Stufe III darf kein Dilectus enthalten'
  );
  assert.equal(n3.requirements.some((r) => r.id === 'prev_tier_army_2'), true);
  assert.equal(n3.requirements.some((r) => r.id === 'academy_level' && r.required === 1), true);
  assert.equal(n3.requirements.some((r) => r.id === 'land_victories' && r.required === 4), true);

  // Stufe IV: Stufe III + Akademie II + 10 Landkampf-Siege, KEIN Dilectus
  const req4 = evaluateResearchRequirements(gameState, 'heer', 4, { factionId: 'rome', mapGrid });
  assert.equal(
    req4.requirements.some((r) => r.id === 'dilectus_decree' || /dilectus/i.test(r.label)),
    false,
    'Stufe IV darf kein Dilectus enthalten'
  );
  assert.equal(n4.requirements.some((r) => r.id === 'prev_tier_army_3'), true);
  assert.equal(n4.requirements.some((r) => r.id === 'academy_level' && r.required === 2), true);
  assert.equal(n4.requirements.some((r) => r.id === 'land_victories' && r.required === 10), true);
});

test('2) Early-Game-Gold-Balancing (500 v. Chr.): Start-Basisgold liegt bei +2 Gold/Tag', () => {
  const { gameState, mapGrid, campaignModule } = createSetup({ spawnBarbarian: false, spawnItalianRivals: false });

  assert.equal(CAMPAIGN_CONFIG.DAILY_ROME_BASE_GOLD_INCOME, 2);
  assert.equal(gameState.factions.rome.baseGoldPerDay, 2);
  const econ = getRomeGrainEconomy(gameState, mapGrid);
  assert.equal(econ.baseGoldPerDay, 2);

  // Mit 1 Start-Trireme (6 Gold/Tag Unterhalt) reicht das Basisgold nicht mehr aus
  const startTreasury = gameState.factions.rome.politics.treasury;
  campaignModule._onDayTick();
  assert.equal(gameState.factions.rome.politics.lastDailyBaseGoldIncome, 2);
  assert.equal(gameState.factions.rome.politics.treasury, startTreasury + 2 - 6 + DIPLOMACY_CONFIG.PACT_TRADE_GOLD_PER_DAY);
});

test('3) Barbaren-Schonfrist (45 Tage / Dilectus), Centuria-Stärke & geografische Nord-Zielwahl (Etrusker vor Rom)', () => {
  const { gameState, eventBus, campaignModule, dispatcher } = createSetup({
    spawnBarbarian: true,
    spawnItalianRivals: true,
  });

  // Tag 0..44 (Tick 0..440): kein Barbaren-Spawn
  assert.equal(campaignModule.getActiveBarbarian(), null);
  for (let t = 1; t <= 440; t++) {
    eventBus.emit('time:baseTick', { tick: t });
  }
  assert.equal(campaignModule.getActiveBarbarian(), null, 'Vor Tag 45 dürfen keine Barbaren spawnen');

  // Selbst bei Tick 460: solange armyUnlocked === false, kein Barbaren-Spawn
  for (let t = 441; t <= 460; t++) {
    eventBus.emit('time:baseTick', { tick: t });
  }
  assert.equal(campaignModule.getActiveBarbarian(), null, 'Ohne Dilectus (armyUnlocked=false) keine Barbaren');

  // Dilectus ausrufen (im Krieg gegen Karthago) -> nach nächstem Check-Tick spawnt früher Nord-Plünderer maximal in Centuria-Stärke
  gameState.diplomacy.relations['carthage:rome'].status = 'war';
  const dilectus = dispatcher.dispatch({ type: 'PROCLAIM_DILECTUS', faction: 'rome' });
  assert.equal(dilectus.ok, true);

  for (let t = 461; t <= 480; t++) {
    eventBus.emit('time:baseTick', { tick: t });
  }
  const barb = campaignModule.getActiveBarbarian();
  assert.ok(barb, 'Nach Tag 45 und Dilectus muss ein Nord-Plünderer spawnen');
  assert.ok(
    barb.maxHp <= LAND_CLASSES.centuria.maxHp && barb.attack <= LAND_CLASSES.centuria.attack,
    `Frühe Nord-Plünderer müssen maximal Centuria-Stärke haben (HP=${barb.maxHp}, Atk=${barb.attack})`
  );

  // Geografische Zielwahl: im Norden Italiens sind Etrusker/Veji näher als Rom
  const target = campaignModule._findNearestBarbarianTarget(barb);
  assert.ok(target, 'Barbaren müssen ein geografisches Ziel finden');
  assert.equal(
    target.faction,
    'etruscans',
    `Im Norden müssen Barbaren zuerst die näheren Etrusker statt Rom wählen (gewählt: ${target.faction})`
  );
});

test('4) Diplomatie-Basis: DECLARE_WAR, OFFER_PEACE (white_peace / tribute / subjugate) & Angriffsschutz', () => {
  const { gameState, mapGrid, unitsModule, dispatcher } = createSetup({
    spawnBarbarian: false,
    spawnPirate: true,
    spawnItalianRivals: true,
  });

  // Dilectus ausrufen (im Krieg gegen Karthago, italische Nachbarn bleiben neutral), damit Rom eine Land-Einheit hat
  gameState.diplomacy.relations['carthage:rome'].status = 'war';
  const dil = dispatcher.dispatch({ type: 'PROCLAIM_DILECTUS', faction: 'rome' });
  assert.equal(dil.ok, true);
  const romanUnit = dil.spawnedUnit;
  assert.ok(romanUnit);

  const etruscanUnit = unitsModule.getAllUnits().find((u) => u.alive && u.faction === 'etruscans');
  assert.ok(etruscanUnit);

  // Bei Neutralität (Frieden): Angriff auf Etrusker-Einheit & Veji blockiert
  assert.equal(canAttackFaction(gameState, 'rome', 'etruscans'), false);
  const blockedUnitAtk = dispatcher.dispatch({
    type: 'ATTACK_UNIT',
    faction: 'rome',
    unitId: romanUnit.id,
    targetUnitId: etruscanUnit.id,
  });
  assert.equal(blockedUnitAtk.ok, false);
  assert.equal(blockedUnitAtk.reason, 'diplomacy_peace_protected');

  const blockedCityAtk = dispatcher.dispatch({
    type: 'ATTACK_TARGET',
    faction: 'rome',
    unitId: romanUnit.id,
    targetId: 'veii',
    mode: 'occupy',
  });
  assert.equal(blockedCityAtk.ok, false);
  assert.equal(blockedCityAtk.reason, 'diplomacy_peace_protected');

  // Piraten & Barbaren bleiben frei angreifbar
  assert.equal(canAttackFaction(gameState, 'rome', 'pirates'), true);
  assert.equal(canAttackFaction(gameState, 'rome', 'barbarians'), true);

  // DECLARE_WAR mit Casus Belli -> status === 'war', Angriff jetzt erlaubt
  const warRes = dispatcher.dispatch({
    type: 'DECLARE_WAR',
    faction: 'rome',
    targetFaction: 'etruscans',
    casusBelli: 'Grenzkonflikt am Tiber',
  });
  assert.equal(warRes.ok, true);
  assert.equal(getDiplomacyRelation(gameState, 'rome', 'etruscans')?.status, 'war');
  assert.equal(canAttackFaction(gameState, 'rome', 'etruscans'), true);

  // OFFER_PEACE mit 'tribute' ohne WarScore abgelehnt, mit WarScore >= 25 akzeptiert
  const failTribute = dispatcher.dispatch({
    type: 'OFFER_PEACE',
    faction: 'rome',
    targetFaction: 'etruscans',
    terms: 'tribute',
  });
  assert.equal(failTribute.ok, false);
  assert.equal(failTribute.reason, 'insufficient_war_score');

  const rel = getDiplomacyRelation(gameState, 'rome', 'etruscans');
  rel.warScore = 30;
  const okTribute = dispatcher.dispatch({
    type: 'OFFER_PEACE',
    faction: 'rome',
    targetFaction: 'etruscans',
    terms: 'tribute',
  });
  assert.equal(okTribute.ok, true);
  assert.equal(rel.status, 'truce');
  assert.ok(rel.tributePerDay > 0);
  assert.ok(rel.truceUntilBaseTick > 0);

  // Während Waffenstillstand: Angriff & erneute Kriegserklärung blockiert
  assert.equal(canAttackFaction(gameState, 'rome', 'etruscans'), false);
  const blockedDuringTruce = dispatcher.dispatch({
    type: 'DECLARE_WAR',
    faction: 'rome',
    targetFaction: 'etruscans',
  });
  assert.equal(blockedDuringTruce.ok, false);
  assert.equal(blockedDuringTruce.reason, 'truce_active');

  // OFFER_PEACE 'white_peace' und 'subjugate' (gegen Samniten)
  const warSamnites = dispatcher.dispatch({
    type: 'DECLARE_WAR',
    faction: 'rome',
    targetFaction: 'samnites',
  });
  assert.equal(warSamnites.ok, true);
  const samRel = getDiplomacyRelation(gameState, 'rome', 'samnites');
  samRel.warScore = 65;
  const subj = dispatcher.dispatch({
    type: 'OFFER_PEACE',
    faction: 'rome',
    targetFaction: 'samnites',
    terms: 'subjugate',
  });
  assert.equal(subj.ok, true);
  assert.equal(samRel.status, 'client');
  assert.ok(samRel.tributePerDay >= 6);
  assert.ok(mapGrid.getCity('veii'));
});
