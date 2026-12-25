// @ts-check

import test from 'node:test';
import assert from 'node:assert/strict';

import { planBatchMerge } from '../src/gameplay/campaignModule.js';

function makeLandUnit(id, { weight = 2, x = 20, y = 20, hp = 80, state = 'idle', combatState = 'none', allegiance = 'senate', heroId = null } = {}) {
  const landClass = weight >= 4 ? 'legio' : weight >= 2 ? 'cohors' : 'centuria';
  return {
    id,
    name: `${landClass}-${id}`,
    faction: 'rome',
    domain: 'land',
    alive: true,
    landClass,
    cohortWeight: weight,
    hp,
    maxHp: weight * 40,
    state,
    combatState,
    allegiance,
    heroId,
    currPos: { x, y },
    currentTile: { col: Math.round(x), row: Math.round(y) },
    formingUntilBaseTick: 0,
  };
}

function makeState(units, { armyLevel = 3, armyUnlocked = true, senateSupport = 60, treasury = 200 } = {}) {
  return {
    factions: {
      rome: {
        id: 'rome',
        armyUnlocked,
        research: { levels: { army: armyLevel } },
        politics: {
          senateMode: 'republic',
          treasury,
          factions: {
            optimates: senateSupport,
            populares: senateSupport,
            militarists: senateSupport,
          },
        },
      },
    },
    units: {
      entities: units,
      baseTicksProcessed: 100,
    },
  };
}

test('4 Kohorten werden zu 2 Legionen geplant', () => {
  const units = [1, 2, 3, 4].map((id) => makeLandUnit(id, { weight: 2 }));
  const state = makeState(units);

  const plan = planBatchMerge(state, [1, 2, 3, 4], 'rome');
  assert.equal(plan.valid, true);
  assert.equal(plan.merges.length, 2);
  assert.equal(plan.remainingUnitIds.length, 0);
  assert.equal(plan.usedUnitCount, 4);
  for (const op of plan.merges) {
    assert.equal(op.totalWeight, 4);
    assert.equal(op.resultingClass, 'legio');
    assert.equal(op.sourceUnitIds.length, 1);
  }
});

test('5 Kohorten werden zu 2 Legionen geplant und 1 Kohorte bleibt übrig', () => {
  const units = [1, 2, 3, 4, 5].map((id) => makeLandUnit(id, { weight: 2 }));
  const state = makeState(units);

  const plan = planBatchMerge(state, [1, 2, 3, 4, 5], 'rome');
  assert.equal(plan.valid, true);
  assert.equal(plan.merges.length, 2);
  assert.deepEqual(plan.remainingUnitIds, [5]);
  assert.equal(plan.usedUnitCount, 4);
  assert.equal(plan.merges[0].resultingClass, 'legio');
  assert.equal(plan.merges[1].resultingClass, 'legio');
});

test('Gemischter Stack [3, 2, 1] bildet 1 Legion (3+1) und lässt Kohorte (2) übrig', () => {
  const units = [
    makeLandUnit(10, { weight: 2 }),
    makeLandUnit(11, { weight: 3 }),
    makeLandUnit(12, { weight: 1 }),
  ];
  const state = makeState(units);

  const plan = planBatchMerge(state, [10, 11, 12], 'rome');
  assert.equal(plan.valid, true);
  assert.equal(plan.merges.length, 1);
  assert.equal(plan.merges[0].targetUnitId, 11);
  assert.deepEqual(plan.merges[0].sourceUnitIds, [12]);
  assert.equal(plan.merges[0].totalWeight, 4);
  assert.equal(plan.merges[0].resultingClass, 'legio');
  assert.deepEqual(plan.remainingUnitIds, [10]);
});

test('Bestehende volle Legion (4/4) im Stack bleibt unberührt, 2 Kohorten werden verschmolzen', () => {
  const units = [
    makeLandUnit(1, { weight: 4 }),
    makeLandUnit(2, { weight: 2 }),
    makeLandUnit(3, { weight: 2 }),
  ];
  const state = makeState(units);

  const plan = planBatchMerge(state, [1, 2, 3], 'rome');
  assert.equal(plan.valid, true);
  assert.equal(plan.merges.length, 1);
  assert.equal(plan.merges[0].targetUnitId, 2);
  assert.deepEqual(plan.merges[0].sourceUnitIds, [3]);
  assert.deepEqual(plan.remainingUnitIds, [1]);
});

test('Heer Stufe 2 begrenzt Zielgröße auf 3/4 (2 Kohorten abgelehnt, 4 Zenturien -> 3/4 + 1 übrig)', () => {
  const cohorts = [makeLandUnit(1, { weight: 2 }), makeLandUnit(2, { weight: 2 })];
  const planCohorts = planBatchMerge(makeState(cohorts, { armyLevel: 2 }), [1, 2], 'rome');
  assert.equal(planCohorts.valid, false);
  assert.match(planCohorts.reason || '', /Heer Stufe 3/);

  const centuriae = [1, 2, 3, 4].map((id) => makeLandUnit(id, { weight: 1 }));
  const planCent = planBatchMerge(makeState(centuriae, { armyLevel: 2 }), [1, 2, 3, 4], 'rome');
  assert.equal(planCent.valid, true);
  assert.equal(planCent.merges.length, 1);
  assert.equal(planCent.merges[0].totalWeight, 3);
  assert.equal(planCent.merges[0].resultingClass, 'cohors');
  assert.deepEqual(planCent.remainingUnitIds, [4]);
});

test('Zwei getrennte Cluster verschmelzen jeweils lokal, fehlende Senatsmehrheit summiert Klientel-Kosten', () => {
  const units = [
    makeLandUnit(1, { weight: 2, x: 10, y: 10 }),
    makeLandUnit(2, { weight: 2, x: 11, y: 10 }),
    makeLandUnit(3, { weight: 2, x: 40, y: 40 }),
    makeLandUnit(4, { weight: 2, x: 41, y: 40 }),
  ];
  const state = makeState(units, { senateSupport: 20, treasury: 100 });

  const plan = planBatchMerge(state, [1, 2, 3, 4], 'rome');
  assert.equal(plan.valid, true);
  assert.equal(plan.merges.length, 2);
  assert.equal(plan.requiresPersonalClient, true);
  assert.equal(plan.totalClientCost, 80);
});
