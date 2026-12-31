import test from 'node:test';
import assert from 'node:assert/strict';
import { MapGrid } from '../src/map/mapGrid.js';
import { LandRelief } from '../src/map/landRelief.js';
import { RiverTerrain } from '../src/map/riverTerrain.js';
import { LandCover } from '../src/map/landCover.js';
import { geoToWorld, isDesertAt, nileGreen } from '../src/map/italyGeography.js';

const grid = new MapGrid();
const relief = new LandRelief(grid);
const rivers = new RiverTerrain(grid);
const cover = new LandCover(grid, relief, rivers);
const at = (lon, lat) => geoToWorld(lon, lat);
/** Grünanteil: über 1 grün, darunter strohig */
const green = ([x, z]) => {
  const c = cover.color(x, z, [0, 0, 0]);
  return c[1] / c[0];
};

test('Klima: Galicien, Gallien und Po-Ebene grüner als Meseta, Anatolien und Apulien', () => {
  const wet = [at(-8.2, 42.9), at(0.5, 45.5), at(10.5, 45.3)];
  const dry = [at(-2.9, 39.4), at(33.2, 38.8), at(16.6, 40.9)];
  for (const w of wet) for (const d of dry) assert.ok(cover.dryness(...w) + 0.25 < cover.dryness(...d));
  assert.ok(green(wet[0]) > green(dry[0]) + 0.15);
});

test('Wasser: am Fluss ist der Boden grüner als abseits', () => {
  let near = 0;
  let count = 0;
  for (const { samples } of rivers.profiles.values()) {
    const s = samples[Math.floor(samples.length / 2)];
    if (isDesertAt(s.x, s.z)) continue;
    near += cover.fields[(Math.floor((s.z + grid.originZ) * 2) * cover.width + Math.floor((s.x + grid.originX) * 2)) * 4 + 3];
    count++;
  }
  assert.ok(near / count > 0.6, `Aue ${near / count}`);
});

test('Äcker: vor Rom, aber nicht im Hochgebirge und nicht in der Wüste', () => {
  const rome = grid.getAllCities().find((c) => c.id === 'rome');
  let best = 0;
  for (let a = 0; a < 6.3; a += 0.3) best = Math.max(best, cover.farm(rome.x + Math.cos(a) * 2, rome.z + Math.sin(a) * 2));
  assert.ok(best > 0.8);
  for (let z = -grid.originZ + 1; z < grid.worldHeight - grid.originZ - 1; z += 1.5) {
    for (let x = -grid.originX + 1; x < grid.worldWidth - grid.originX - 1; x += 1.5) {
      if (cover.farm(x, z) < 0.5) continue;
      assert.ok(relief.terrain(x, z).m < 1100, `Acker im Gebirge bei ${x}/${z}`);
      assert.ok(!isDesertAt(x, z + 1) || !isDesertAt(x, z - 1) || nileGreen(x, z) > 0, `Acker in der Wüste bei ${x}/${z}`);
    }
  }
});

test('Schema ist reproduzierbar', () => {
  const again = new LandCover(grid, relief, rivers);
  assert.deepEqual(again.fields, cover.fields);
});

test('Olivenhaine nur im Trockenen und neben den Äckern, Baumweiden nicht in der Steppe', () => {
  let groves = 0;
  let pastures = 0;
  for (let z = -grid.originZ + 1; z < grid.worldHeight - grid.originZ - 1; z += 1.5) {
    for (let x = -grid.originX + 1; x < grid.worldWidth - grid.originX - 1; x += 1.5) {
      if (cover.orchard(x, z) > 0.5) {
        groves++;
        assert.ok(cover.dryness(x, z) > 0.25, `Olivenhain im Feuchten bei ${x}/${z}`);
        assert.ok(cover.farm(x, z) < 0.5, `Olivenhain auf dem Acker bei ${x}/${z}`);
      }
      if (cover.pasture(x, z) > 0.5) pastures++;
    }
  }
  assert.ok(groves > 20, `${groves} Olivenhaine`);
  assert.ok(pastures > 100, `${pastures} Baumweiden`);
  assert.ok(cover.pasture(...at(33.2, 38.8)) < 0.2);
});
