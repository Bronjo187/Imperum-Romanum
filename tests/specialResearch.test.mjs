import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createDefaultResearchState,
  getResearchBonuses,
  getSpecialResearchNodeStatus,
  processResearchProgress,
  startResearch,
} from '../src/gameplay/researchModule.js';

const createState = () => ({
  factions: { rome: { research: createDefaultResearchState(), politics: {}, stats: {} } },
  map: { cities: {} },
});

test('Corvus: erst nach 2 besiegten karthagischen Schiffen einzeln erforschbar', () => {
  const state = createState();
  const params = { faction: 'rome', branch: 'navy', researchId: 'navy_corvus', currentBaseTick: 0 };

  state.factions.rome.research.levels.navy = 3;
  state.factions.rome.stats.carthageShipsDefeated = 1;
  assert.equal(getSpecialResearchNodeStatus(state, 'navy_corvus').status, 'locked');
  assert.equal(startResearch(state, params).ok, false);

  state.factions.rome.stats.carthageShipsDefeated = 2;
  const started = startResearch(state, params);
  assert.equal(started.ok, true);
  processResearchProgress(state, started.research.readyAtBaseTick);
  assert.equal(getResearchBonuses(state, 'rome').warshipAttackMult, 1.2);
  assert.equal(state.factions.rome.research.levels.navy, 3);
});
