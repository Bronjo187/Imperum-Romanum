import test from 'node:test';
import assert from 'node:assert/strict';
import { MapGrid } from '../src/map/mapGrid.js';
import { RiverTerrain } from '../src/map/riverTerrain.js';

const grid = new MapGrid();
const rivers = new RiverTerrain(grid);

/** Meeresfelder, die zusammenhängen; kleine Lagunen im Flusslauf (Tajo) zählen nicht. */
const openSea = (() => {
  const area = new Int32Array(grid.cols * grid.rows);
  const size = [0];
  for (let i = 0; i < area.length; i++) {
    if (area[i] || grid.coastDistance[i] > 0) continue;
    const id = size.push(0) - 1;
    const todo = [i];
    area[i] = id;
    while (todo.length) {
      const k = todo.pop();
      size[id]++;
      const col = k % grid.cols;
      for (const [n, ok] of [[k - 1, col > 0], [k + 1, col < grid.cols - 1], [k - grid.cols, true], [k + grid.cols, true]]) {
        if (ok && n >= 0 && n < area.length && !area[n] && grid.coastDistance[n] <= 0) {
          area[n] = id;
          todo.push(n);
        }
      }
    }
  }
  return (i) => size[area[i]] >= 200;
})();

test('Mündungen: kein Fluss läuft vom offenen Meer zurück an Land', () => {
  let mouths = 0;
  for (const [id, { samples }] of rivers.profiles) {
    let sea = false;
    for (const s of samples) {
      const i = grid.index(Math.floor(s.x + grid.originX), Math.floor(s.z + grid.originZ));
      if (grid.coastDistance[i] > 0) assert.ok(!sea, `${id} gräbt bei ${s.x.toFixed(1)}/${s.z.toFixed(1)} wieder im Land`);
      else sea ||= openSea(i);
    }
    if (sea) mouths++;
  }
  assert.ok(mouths > 30, `${mouths} Mündungen`);
});
