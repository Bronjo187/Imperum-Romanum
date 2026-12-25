import test from 'node:test';
import assert from 'node:assert/strict';

import {
  RESEARCH_EFFECTS,
  createDefaultResearchState,
  getAllResearchNodeStatuses,
  getResearchBonuses,
  isAqueductResearched,
  processResearchProgress,
  startResearch,
} from '../src/gameplay/researchModule.js';
import { getRomeGrainEconomy } from '../src/gameplay/buildingsModule.js';
import { computePeopleDailyDrift } from '../src/gameplay/politicsModule.js';

function createMockState() {
  return {
    factions: {
      rome: {
        grain: 120,
        maxGrain: 200,
        people: 60,
        baseGoldPerDay: 2,
        research: createDefaultResearchState(),
        politics: {
          treasury: 100,
          stance: 'balanced',
          corruption: 0,
          victoryMomentumUntilTick: 0,
          veteranDemand: false,
        },
        stats: {},
      },
    },
    map: { cities: {} },
    units: { list: [], baseTicksProcessed: 0 },
    campaign: { italyUnified: true, sicilyCaravanUnlocked: false },
  };
}

test('Äquadukt: vor Erforschung ausgeblendet & ohne Boni, nach Erforschung aktiv mit Produktions- & Zufriedenheitsbonus', () => {
  const state = createMockState();

  assert.equal(isAqueductResearched(state, 'rome'), false);
  const bonusesBefore = getResearchBonuses(state, 'rome');
  assert.equal(bonusesBefore.aqueductUnlocked, false);
  assert.equal(bonusesBefore.aqueductGrainBonus, 0);
  assert.equal(bonusesBefore.aqueductGoldBonus, 0);
  assert.equal(bonusesBefore.peopleDailyDriftBonus, 0);

  const grainBefore = getRomeGrainEconomy(state);
  const driftBefore = computePeopleDailyDrift(state, 'rome');

  // Im Wirtschaftszweig als verfügbarer Sonderknoten gelistet
  const statuses = getAllResearchNodeStatuses(state, { factionId: 'rome' });
  const aqNode = statuses.economy.find((n) => n.id === 'economy_aqueduct');
  assert.ok(aqNode);
  assert.equal(aqNode.isSpecial, true);
  assert.equal(aqNode.status, 'available');

  // Forschung starten
  const events = [];
  const bus = { emit: (name, payload) => events.push({ name, payload }) };
  const started = startResearch(state, {
    faction: 'rome',
    branch: 'economy',
    researchId: 'economy_aqueduct',
    currentBaseTick: 100,
    eventBus: bus,
  });
  assert.equal(started.ok, true);
  assert.equal(started.research.id, 'economy_aqueduct');
  assert.equal(started.research.isSpecial, true);
  assert.equal(started.research.readyAtBaseTick, 100 + 250);

  // Vor Ziel-Tick noch nicht abgeschlossen
  assert.equal(processResearchProgress(state, 349, bus), false);
  assert.equal(isAqueductResearched(state, 'rome'), false);

  // Bei Ziel-Tick abgeschlossen
  assert.equal(processResearchProgress(state, 350, bus), true);
  assert.equal(isAqueductResearched(state, 'rome'), true);
  assert.equal(state.factions.rome.research.levels.economy, 1);

  const completedEv = events.find((e) => e.name === 'research:completed');
  assert.ok(completedEv);
  assert.equal(completedEv.payload.researchId, 'economy_aqueduct');
  assert.equal(completedEv.payload.isSpecial, true);

  // Boni aktiv
  const bonusesAfter = getResearchBonuses(state, 'rome');
  assert.equal(bonusesAfter.aqueductUnlocked, true);
  assert.equal(bonusesAfter.aqueductGrainBonus, RESEARCH_EFFECTS.AQUEDUCT_GRAIN_BONUS);
  assert.equal(bonusesAfter.aqueductGoldBonus, RESEARCH_EFFECTS.AQUEDUCT_GOLD_BONUS);
  assert.equal(bonusesAfter.peopleDailyDriftBonus, RESEARCH_EFFECTS.AQUEDUCT_PEOPLE_DAILY_DRIFT_BONUS);

  const grainAfter = getRomeGrainEconomy(state);
  assert.equal(grainAfter.researchGrainBonus, RESEARCH_EFFECTS.AQUEDUCT_GRAIN_BONUS);
  assert.equal(grainAfter.netPerDay, grainBefore.netPerDay + RESEARCH_EFFECTS.AQUEDUCT_GRAIN_BONUS);

  const driftAfter = computePeopleDailyDrift(state, 'rome');
  assert.equal(driftAfter.breakdown.research, RESEARCH_EFFECTS.AQUEDUCT_PEOPLE_DAILY_DRIFT_BONUS);
  assert.ok(driftAfter.totalDrift > driftBefore.totalDrift);

  // Zweiter Start wird abgelehnt
  const retry = startResearch(state, {
    faction: 'rome',
    branch: 'economy',
    researchId: 'economy_aqueduct',
    currentBaseTick: 400,
  });
  assert.equal(retry.ok, false);
});
