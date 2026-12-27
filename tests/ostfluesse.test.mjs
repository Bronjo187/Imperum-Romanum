import test from 'node:test';
import assert from 'node:assert/strict';
import { MapGrid } from '../src/map/mapGrid.js';
import { riverCourses } from '../src/map/waterCourses.js';

const grid = new MapGrid();
const rivers = new Map(riverCourses(grid).map((r) => [r.id, r]));

test('Donau und Nil kommen in voller Breite vom Kartenrand', () => {
  for (const id of ['danube', 'nile']) {
    const [first, ...rest] = rivers.get(id).splinePoints;
    assert.ok(Math.abs(grid.edgeDistance(first.x, first.z)) < 0.01, `${id} beginnt am Rand`);
    assert.ok(first.halfW > 0.2, `${id} beginnt breit`);
    assert.ok(rest.every((p) => grid.edgeDistance(p.x, p.z) > 0), `${id} bleibt auf der Karte`);
  }
});

test('Der Damiette-Arm zweigt vom Nil ab', () => {
  const arm = rivers.get('nile-damietta');
  assert.equal(arm.startJunction?.parentId, 'nile');
  assert.equal(arm.kind, 'delta');
});

test('Quellen im Inland beginnen weiter als Rinnsal', () => {
  for (const id of ['halys', 'sangarius', 'hebrus', 'axius', 'tiber']) assert.ok(rivers.get(id).splinePoints[0].halfW < 0.01, id);
});

test('Drau, Theiß und Save münden in dieser Reihenfolge in die Donau', () => {
  const danube = rivers.get('danube').splinePoints;
  const at = ['drava', 'tisza', 'sava'].map((id) => {
    const { endJunction, splinePoints } = rivers.get(id);
    assert.equal(endJunction?.parentId, 'danube', id);
    assert.ok(splinePoints.some((p) => p.inside), `${id} biegt in die Strömung ein`);
    assert.ok(splinePoints.every((p) => grid.getCellAtWorld(p.x, p.z)?.coastDistance > 0 || grid.edgeDistance(p.x, p.z) < 0.1), `${id} bleibt an Land`);
    return danube.findIndex((p) => p.x === endJunction.x && p.z === endJunction.z);
  });
  assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2], String(at));
});
