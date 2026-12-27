import test from 'node:test';
import assert from 'node:assert/strict';
import { MapGrid } from '../src/map/mapGrid.js';
import { MAP_BOUNDS, geoToWorld } from '../src/map/italyGeography.js';
import { SeededPRNG } from '../src/core/prng.js';
import { findPathAStar } from '../src/units/pathfinding.js';

const grid = new MapGrid();
const tile = (lon, lat) => {
  const t = grid.worldToGrid(...geoToWorld(lon, lat));
  return [t.col, t.row];
};

test('Der Osten und Süden sind echtes Land und Meer', () => {
  for (const [name, lon, lat] of [['Athen', 23.6, 38.2], ['Ankara', 32.8, 39.9], ['Kreta', 24.9, 35.2],
    ['Zypern', 33.2, 35.0], ['Kairo', 31.1, 30.7], ['Kyrene', 21.8, 32.5], ['Tripolis', 13.2, 32.4], ['Belgrad', 20.6, 44.4]]) {
    const [c, r] = tile(lon, lat);
    assert.ok(grid.isPassable(c, r, 'land'), `${name} ist begehbar`);
    assert.equal(grid.isFrontier[grid.index(c, r)], 1, `${name} gehört zur erweiterten Karte`);
  }
  for (const [lon, lat] of [[32, 43], [28, 34], [18, 33.5], [25.2, 37.9]]) assert.ok(grid.isPassable(...tile(lon, lat), 'sea'));
});

test('Schiffe erreichen von Ostia aus Alexandria, Tyros und das Schwarze Meer', () => {
  const ostia = grid.getPoi('ostiaPort');
  for (const [lon, lat] of [[29.8, 31.6], [34.9, 33.2], [32, 43]]) {
    assert.ok(findPathAStar(grid, ostia.col, ostia.row, ...tile(lon, lat), 'sea').path?.length > 50);
  }
});

test('Heere kommen von Griechenland nach Norditalien und von Kleinasien in die Levante', () => {
  assert.ok(findPathAStar(grid, ...tile(22.0, 39.4), ...tile(13.2, 46.0), 'land').path?.length > 50);
  assert.ok(findPathAStar(grid, ...tile(32.8, 39.9), ...tile(35.8, 32.0), 'land').path?.length > 20);
});

test('Lager entstehen weiter nur im Kernraum', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const g = new MapGrid({ prng: new SeededPRNG(seed), dynamicSpawns: true });
    for (const id of ['pirateCove', 'barbarianCamp']) {
      const poi = g.getPoi(id);
      if (!poi) continue;
      assert.ok(poi.col < MAP_BOUNDS.CORE_COLS && poi.row < MAP_BOUNDS.CORE_ROWS, `${id} bei Saat ${seed}`);
      assert.equal(g.isFrontier[g.index(poi.col, poi.row)], 0);
    }
  }
});
