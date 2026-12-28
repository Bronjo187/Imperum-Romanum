import test from 'node:test';
import assert from 'node:assert/strict';
import { MapGrid } from '../src/map/mapGrid.js';
import { NORTH_Z, geoToWorld } from '../src/map/italyGeography.js';
import { riverCourses } from '../src/map/waterCourses.js';
import { findPathAStar } from '../src/units/pathfinding.js';

const grid = new MapGrid();
const tile = (lon, lat) => {
  const t = grid.worldToGrid(...geoToWorld(lon, lat));
  return [t.col, t.row];
};

test('Nordeuropa ist echtes Land und Meer', () => {
  for (const [name, lon, lat] of [['London', -0.3, 51.7], ['Edinburgh', -3.4, 55.7], ['Dublin', -6.8, 53.3],
    ['Berlin', 13.4, 52.5], ['Warschau', 21.0, 52.2], ['Småland', 15.0, 57.2], ['Kiew', 30.5, 50.4]]) {
    assert.ok(grid.isPassable(...tile(lon, lat), 'land'), name);
  }
  for (const [lon, lat] of [[3, 56], [19, 56], [-9, 56], [-4.8, 53.9]]) assert.ok(grid.isPassable(...tile(lon, lat), 'sea'), `${lon}/${lat}`);
});

test('Alle Häfen des Nordens sind von Ostia aus erreichbar, Germanien von Rom aus zu Fuß', () => {
  const ostia = grid.getPoi('ostiaPort');
  const north = grid.getAllCities().filter((c) => c.z < NORTH_Z);
  assert.equal(north.length, 15);
  for (const c of north.filter((city) => city.portId)) {
    const port = grid.getPort(c.portId);
    assert.ok(findPathAStar(grid, ostia.col, ostia.row, port.col, port.row, 'sea').path?.length > 100, port.name);
  }
  const rome = grid.getPoi('rome');
  assert.ok(findPathAStar(grid, rome.col, rome.row, ...tile(10.0, 51.5), 'land').path?.length > 50);
});

test('Die Flüsse des Nordens erreichen das Meer', () => {
  const rivers = new Map(riverCourses(grid).map((r) => [r.id, r]));
  for (const id of ['seine', 'rhine', 'maas', 'weser', 'elbe', 'oder', 'vistula', 'neman', 'daugava', 'dnieper', 'dniester', 'thames', 'severn', 'trent', 'shannon']) {
    const last = rivers.get(id).splinePoints.at(-1);
    assert.ok(grid.getCellAtWorld(last.x, last.z).coastDistance < 0.5, `${id} endet im Meer`);
  }
});
