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

test('Gemischter Stack [2, 1, 1] bildet 1 Legion (4/4), während [2, 1] keine 3/4-Zwischenstufe erzeugt', () => {
  const unitsFull = [
    makeLandUnit(10, { weight: 2 }),
    makeLandUnit(11, { weight: 1 }),
    makeLandUnit(12, { weight: 1 }),
  ];
  const planFull = planBatchMerge(makeState(unitsFull), [10, 11, 12], 'rome');
  assert.equal(planFull.valid, true);
  assert.equal(planFull.merges.length, 1);
  assert.equal(planFull.merges[0].targetUnitId, 10);
  assert.deepEqual(planFull.merges[0].sourceUnitIds, [11, 12]);
  assert.equal(planFull.merges[0].totalWeight, 4);
  assert.equal(planFull.merges[0].resultingClass, 'legio');
  assert.deepEqual(planFull.remainingUnitIds, []);

  // 1 Kohorte + 1 Zenturie (Gewicht 3) darf NICHT verschmolzen werden
  const unitsThree = [
    makeLandUnit(20, { weight: 2 }),
    makeLandUnit(21, { weight: 1 }),
  ];
  const planThree = planBatchMerge(makeState(unitsThree), [20, 21], 'rome');
  assert.equal(planThree.valid, false);
  assert.match(planThree.reason || '', /vollwertige Einheiten/);

  // 3 Zenturien -> 1 volle Kohorte (2/4) + 1 Zenturie bleibt übrig (keine 3/4-Kohorte!)
  const threeCent = [1, 2, 3].map((id) => makeLandUnit(id, { weight: 1 }));
  const planThreeCent = planBatchMerge(makeState(threeCent), [1, 2, 3], 'rome');
  assert.equal(planThreeCent.valid, true);
  assert.equal(planThreeCent.merges.length, 1);
  assert.equal(planThreeCent.merges[0].totalWeight, 2);
  assert.equal(planThreeCent.merges[0].resultingClass, 'cohors');
  assert.deepEqual(planThreeCent.remainingUnitIds, [3]);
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

test('Heer Stufe 2 begrenzt Zielgröße auf 2/4 (2 Kohorten abgelehnt, 5 Zenturien -> 2 Kohorten + 1 übrig)', () => {
  const cohorts = [makeLandUnit(1, { weight: 2 }), makeLandUnit(2, { weight: 2 })];
  const planCohorts = planBatchMerge(makeState(cohorts, { armyLevel: 2 }), [1, 2], 'rome');
  assert.equal(planCohorts.valid, false);
  assert.match(planCohorts.reason || '', /Heer Stufe 3/);

  const centuriae = [1, 2, 3, 4, 5].map((id) => makeLandUnit(id, { weight: 1 }));
  const planCent = planBatchMerge(makeState(centuriae, { armyLevel: 2 }), [1, 2, 3, 4, 5], 'rome');
  assert.equal(planCent.valid, true);
  assert.equal(planCent.merges.length, 2);
  assert.equal(planCent.merges[0].totalWeight, 2);
  assert.equal(planCent.merges[0].resultingClass, 'cohors');
  assert.equal(planCent.merges[1].totalWeight, 2);
  assert.equal(planCent.merges[1].resultingClass, 'cohors');
  assert.deepEqual(planCent.remainingUnitIds, [5]);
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
