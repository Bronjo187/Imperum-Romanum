import test from 'node:test';
import assert from 'node:assert/strict';
import { MapGrid } from '../src/map/mapGrid.js';
import { PASS_ROADS, roadTiles } from '../src/map/passRoutes.js';
import { TERRAIN_ID } from '../src/map/terrainTypes.js';
import { computeTerritoryMap } from '../src/map/territoryModule.js';
import { findPathAStar } from '../src/units/pathfinding.js';

const grid = new MapGrid();

test('Jeder Alpenpass ist ein durchgehender, schmaler Weg auf der gezeichneten Route', () => {
  PASS_ROADS.forEach((road, n) => {
    const tiles = roadTiles(road);
    tiles.forEach(([c, r], i) => {
      assert.ok(grid.isPassable(c, r, 'land'), `Pass ${n + 1}: Feld ${c},${r} gesperrt`);
      if (i > 0) assert.equal(Math.abs(c - tiles[i - 1][0]) + Math.abs(r - tiles[i - 1][1]), 1);
    });
    const [start, end] = [tiles[0], tiles[tiles.length - 1]];
    const res = findPathAStar(grid, ...start, ...end, 'land');
    assert.ok(res.ok);
    // Der kurze Weg führt über diesen Pass, nicht außen herum
    assert.ok(res.path.some((p) => grid.passRoadId[grid.index(p.col, p.row)] === n + 1));
  });
});

test('Passfelder liegen nur auf den Wegen, sonst bleibt das Gebirge gesperrt', () => {
  for (let i = 0; i < grid.terrain.length; i++) {
    assert.equal(grid.terrain[i] === TERRAIN_ID.MOUNTAIN_PASS, grid.passRoadId[i] > 0);
  }
});

test('Darstellung rückt Passfelder auf den Weg, Reichsgebiete enden am Gebirge', () => {
  const out = { col: 0, row: 0 };
  const territory = computeTerritoryMap(grid);
  for (let i = 0; i < grid.terrain.length; i++) {
    if (!grid.passRoadId[i]) continue;
    assert.equal(territory.ownerGrid[i], 0);
    const { col, row } = grid.toPassRoad(i % grid.cols, Math.floor(i / grid.cols), out);
    const near = Math.min(...PASS_ROADS[grid.passRoadId[i] - 1].map(([x, y]) => Math.hypot(x - col, y - row)));
    assert.ok(near < 0.15); // Wegpunkte liegen 0,2 auseinander
  }
});
