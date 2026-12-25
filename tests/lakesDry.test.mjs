import test from 'node:test';
import assert from 'node:assert/strict';
import { MapGrid } from '../src/map/mapGrid.js';
import { LAKE_GROW, lakeDistance, lakeShapes } from '../src/map/waterCourses.js';

test('Kein begehbares Feld liegt unter einem See', () => {
  const grid = new MapGrid();
  const lakes = lakeShapes();
  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) {
      if (!grid.isPassable(c, r, 'land')) continue;
      const { x, z } = grid.gridToWorld(c, r);
      for (const lake of lakes) {
        assert.ok(lakeDistance(lake.ring, x, z) >= LAKE_GROW, `${lake.id}: Feld ${c},${r} unter Wasser`);
      }
    }
  }
});
