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

test('Spanien, Südgallien und der Maghreb sind echtes Land, ringsum Atlantik und Mittelmeer', () => {
  for (const [name, lon, lat] of [['Madrid', -3.7, 40.4], ['Coimbra', -8.3, 40.2], ['Toulouse', 1.4, 43.5], ['Lyon', 4.6, 45.8],
    ['Fès', -5.0, 34.0], ['Marrakesch', -7.8, 31.9], ['Mallorca', 3.0, 39.6]]) {
    const [c, r] = tile(lon, lat);
    assert.ok(grid.isPassable(c, r, 'land'), `${name} ist begehbar`);
    assert.equal(grid.isFrontier[grid.index(c, r)], 1, `${name} gehört zur erweiterten Karte`);
  }
  for (const [lon, lat] of [[-10, 37], [-3, 45], [-5.6, 35.96], [-3, 36], [4, 41.5]]) assert.ok(grid.isPassable(...tile(lon, lat), 'sea'));
  // Südspanien ist grün, Wüste beginnt erst hinter dem Atlas
  assert.equal(grid.isNorthAfrica[grid.index(...tile(-4.7, 37.0))], 0);
  assert.equal(grid.isNorthAfrica[grid.index(...tile(2.5, 32.0))], 1);
});

test('Der Kernraum schließt ohne Loch an den Westen an', () => {
  const rome = grid.getPoi('rome');
  assert.ok(findPathAStar(grid, rome.col, rome.row, ...tile(-4.0, 39.6), 'land').path?.length > 100);
  // Kein Küstensprung über mehr als zwei Felder an der alten Kartenkante
  const c = MAP_BOUNDS.CORE_COL_0;
  for (let r = 0; r < grid.rows; r++) {
    if (grid.isPassable(c - 1, r, 'sea') === grid.isPassable(c, r, 'sea')) continue;
    assert.ok([-2, -1, 1, 2].some((d) => grid.isPassable(c - 1, r + d, 'sea') === grid.isPassable(c, r, 'sea')), `Zeile ${r}`);
  }
});

test('Schiffe erreichen von Ostia aus den Atlantik, Alexandria, Tyros und das Schwarze Meer', () => {
  const ostia = grid.getPoi('ostiaPort');
  for (const [lon, lat] of [[-10, 37], [29.8, 31.6], [34.9, 33.2], [32, 43]]) {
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
      assert.ok(poi.col >= MAP_BOUNDS.CORE_COL_0 && poi.col < MAP_BOUNDS.CORE_COL_0 + MAP_BOUNDS.CORE_COLS && poi.row >= MAP_BOUNDS.CORE_ROW_0 && poi.row < MAP_BOUNDS.CORE_ROW_0 + MAP_BOUNDS.CORE_ROWS, `${id} bei Saat ${seed}`);
      assert.equal(g.isFrontier[g.index(poi.col, poi.row)], 0);
    }
  }
});
