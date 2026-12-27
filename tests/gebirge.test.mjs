import test from 'node:test';
import assert from 'node:assert/strict';
import { MapGrid } from '../src/map/mapGrid.js';
import { dryness, LandRelief } from '../src/map/landRelief.js';
import { isDesertAt } from '../src/map/italyGeography.js';
import { AlpineRelief } from '../src/map/alpineRelief.js';

const grid = new MapGrid();
const land = new LandRelief(grid);
const alps = new AlpineRelief(grid, land);
const cellY = (x, z) => grid.reliefElevation[Math.floor(z + grid.originZ) * grid.cols + Math.floor(x + grid.originX)];
const height = (x, z) => alps.height(x, z, land.height(x, z, cellY(x, z)));
const highest = (x0, x1, z0, z1) => {
  let top = 0;
  for (let x = x0; x <= x1; x += 0.5) for (let z = z0; z <= z1; z += 0.5) top = Math.max(top, height(x, z));
  return top;
};

test('Gebirge: Rangfolge wie in echt, Alpen bleiben am höchsten', () => {
  const alpine = highest(-55, 10, -60, -36);
  const taurus = highest(165, 200, 30, 52);
  const apennine = highest(0, 22, -14, 10);
  assert.ok(alpine > taurus, `Alpen ${alpine} > Taurus ${taurus}`);
  assert.ok(taurus > apennine, `Taurus ${taurus} > Apennin ${apennine}`);
  assert.ok(apennine > 2.5, `Apennin ${apennine}`);
});

test('Gebirge: Städte stehen auf ebenem Grund', () => {
  for (const city of grid.getAllCities()) {
    const y = height(city.x, city.z);
    assert.ok(Number.isFinite(y) && y > 0.12, `${city.id}: ${y}`);
    for (const [dx, dz] of [[0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]]) {
      // An der Küste fällt der Boden zum Wasser ab
      if (land.coast(city.x + dx, city.z + dz) < 1.2 || land.foreland(city.x, city.z) > 0) continue;
      assert.ok(Math.abs(height(city.x + dx, city.z + dz) - y) < 0.35, `${city.id} steht schief`);
    }
  }
});

test('Gebirge: keine Stufe am Wüstenrand', () => {
  for (let x = 186; x < 206; x += 1) {
    const step = Math.abs(land.height(x, 83.45, 0.8) - land.height(x, 83.55, 0.8));
    assert.ok(step < 0.25, `x=${x}: ${step}`);
  }
});

test('Küste: hinter dem Strand flach, keine Bergwand am Wasser', () => {
  let checked = 0;
  for (let row = 2; row < grid.rows - 2; row++) {
    for (let col = 2; col < grid.cols - 2; col++) {
      const x = col + 0.5 - grid.originX;
      const z = row + 0.5 - grid.originZ;
      const coast = grid.coastDistance[row * grid.cols + col];
      if (coast < 0.3 || coast > 1 || isDesertAt(x, z) || land.etna(x, z) > 0) continue;
      checked++;
      // Auch wenn die 2D-Karte hier schon einen Berg (2,5) meldet
      if (dryness(x, z) < 0.5) assert.ok(land.height(x, z, 2.5) < 0.9, `Bergwand am Wasser bei ${x}/${z}`);
    }
  }
  assert.ok(checked > 200);
});

test('Küste: Landfelder bleiben trocken, Meeresfelder nass', () => {
  let checked = 0;
  for (let row = 2; row < grid.rows - 2; row++) {
    for (let col = 2; col < grid.cols - 2; col++) {
      const coast = grid.coastDistance[row * grid.cols + col];
      if (Math.abs(coast) > 1.2) continue;
      const x = col + 0.5 - grid.originX;
      const z = row + 0.5 - grid.originZ;
      checked++;
      // Selbst wenn die Mittelung über Nachbarfelder das Gegenteil ergibt
      if (coast <= 0) assert.ok(land.height(x, z, 0.4) < grid.waterSurfaceY, `Meer trocken bei ${x}/${z}`);
      else assert.ok(land.height(x, z, -0.3) > grid.waterSurfaceY + 0.1, `Land unter Wasser bei ${x}/${z}`);
    }
  }
  assert.ok(checked > 1000);
});

test('Küste: Kerben von einem Feld bleiben mit dem Meer verbunden', () => {
  // Die Kerbe südlich des Bosporus endete als Loch im Sand
  for (const [x, z] of [[138.5, 12], [138, 12.5], [139, 12.5]]) {
    const wet = land.height(x, z, 0.4) < grid.waterSurfaceY;
    if (grid.coastDistance[grid.index(Math.floor(x + grid.originX), Math.floor(z + grid.originZ))] <= 0) {
      assert.ok(wet, `Durchgang trocken bei ${x}/${z}`);
    }
  }
});

test('Golf bei Athen: die Ein-Feld-Kerbe ist Land und begehbar', () => {
  const i = grid.index(280, 98);
  assert.ok(grid.coastDistance[i] > 0);
  assert.ok(grid.isLandPassable(84.5, 33.5));
});
