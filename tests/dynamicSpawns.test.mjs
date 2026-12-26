// @ts-check

import test from 'node:test';
import assert from 'node:assert/strict';
import { MapGrid } from '../src/map/mapGrid.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TERRAIN_ID } from '../src/map/terrainTypes.js';
import {
  COVE_COAST_DIRS,
  DYNAMIC_SPAWN_CONFIG,
  findBarbarianCampCandidates,
  findPirateCoveCandidates,
  getCoastDirMeta,
  pickDynamicBarbarianCamp,
} from '../src/map/dynamicSpawns.js';

const baseGrid = new MapGrid();

test('Piraten-Kandidaten liegen immer direkt an einer Küste und abseits von Städten/Häfen', () => {
  const candidates = findPirateCoveCandidates(baseGrid);
  assert.ok(candidates.length >= 10, `Erwarte mindestens 10 Küsten-Kandidaten, erhalten: ${candidates.length}`);

  const anchors = [
    ...Object.values(baseGrid.cities).filter((c) => c.id !== 'barbarianCamp'),
    ...Object.values(baseGrid.ports),
  ];

  for (const cand of candidates) {
    assert.equal(baseGrid.isPassable(cand.col, cand.row, 'sea'), true);
    const meta = getCoastDirMeta(cand.coastDir);
    assert.ok(COVE_COAST_DIRS.some((d) => d.dir === cand.coastDir));

    // Direkt angrenzende Land-Kachel (immer an der Küste!)
    const landTerrain = baseGrid.terrain[(cand.row + meta.landDz) * baseGrid.cols + (cand.col + meta.landDx)];
    assert.notEqual(landTerrain, TERRAIN_ID.DEEP_SEA);
    assert.notEqual(landTerrain, TERRAIN_ID.SHALLOW_SEA);

    // Freies Meer gegenüber der Küste
    assert.equal(baseGrid.isPassable(cand.col - meta.landDx, cand.row - meta.landDz, 'sea'), true);

    // Mindestabstand zu Städten und Seehäfen
    for (const a of anchors) {
      const dist = Math.hypot(cand.col - a.col, cand.row - a.row);
      assert.ok(
        dist >= DYNAMIC_SPAWN_CONFIG.PIRATE_MIN_DIST_FALLBACK,
        `Kandidat (${cand.col},${cand.row}) zu nah an ${a.id} (${dist.toFixed(2)})`
      );
    }
  }
});

test('Barbaren-Kandidaten decken Nord- und Süd-Zone ab und wahren Stadt-Abstand', () => {
  const { north, south } = findBarbarianCampCandidates(baseGrid);
  assert.ok(north.length >= 10, `Erwarte >= 10 Nord-Kandidaten, erhalten: ${north.length}`);
  assert.ok(south.length >= 5, `Erwarte >= 5 Süd-Kandidaten, erhalten: ${south.length}`);

  const cities = Object.values(baseGrid.cities).filter((c) => c.id !== 'barbarianCamp');
  for (const cand of [...north, ...south]) {
    assert.equal(baseGrid.isPassable(cand.col, cand.row, 'land'), true);
    const idx = cand.row * baseGrid.cols + cand.col;
    assert.notEqual(baseGrid.terrain[idx], TERRAIN_ID.MOUNTAIN_PASS);
    assert.equal(baseGrid.isNorthAfrica[idx], 0);
    for (const city of cities) {
      const dist = Math.hypot(cand.col - city.col, cand.row - city.row);
      assert.ok(
        dist >= DYNAMIC_SPAWN_CONFIG.BARBARIAN_MIN_CITY_DIST_FALLBACK,
        `Barbaren-Kandidat (${cand.col},${cand.row}) zu nah an ${city.id}`
      );
    }
  }
});

test('MapGrid mit dynamicSpawns ist deterministisch pro Seed und variiert zwischen Seeds', () => {
  const g1 = new MapGrid({ prng: new SeededPRNG(123456), dynamicSpawns: true });
  const g2 = new MapGrid({ prng: new SeededPRNG(123456), dynamicSpawns: true });

  assert.deepEqual(
    { col: g1.getPoi('pirateCove').col, row: g1.getPoi('pirateCove').row, dir: g1.getPoi('pirateCove').coastDir },
    { col: g2.getPoi('pirateCove').col, row: g2.getPoi('pirateCove').row, dir: g2.getPoi('pirateCove').coastDir }
  );
  assert.deepEqual(
    { col: g1.getPoi('barbarianCamp').col, row: g1.getPoi('barbarianCamp').row },
    { col: g2.getPoi('barbarianCamp').col, row: g2.getPoi('barbarianCamp').row }
  );
  assert.equal(g1.getCity('barbarianCamp').col, g1.getPoi('barbarianCamp').col);
  assert.equal(g1.getCity('barbarianCamp').row, g1.getPoi('barbarianCamp').row);

  // Stichprobe über 30 Seeds: unterschiedliche Küsten-Positionen & Nord/Süd-Verteilung (~70/30)
  const coveKeys = new Set();
  let northCount = 0;
  let southCount = 0;
  for (let s = 1; s <= 30; s++) {
    const prng = new SeededPRNG(s * 97531);
    const camp = pickDynamicBarbarianCamp(baseGrid, prng);
    assert.ok(camp);
    if (camp.zone === 'north') northCount++;
    else southCount++;
  }
  for (let s = 1; s <= 8; s++) {
    const g = new MapGrid({ prng: new SeededPRNG(s * 31337), dynamicSpawns: true });
    const c = g.getPoi('pirateCove');
    coveKeys.add(`${c.col},${c.row}`);
  }
  assert.ok(coveKeys.size >= 4, `Erwarte verschiedene Piraten-Küstenorte, erhalten: ${coveKeys.size}`);
  assert.ok(northCount > southCount && southCount >= 3, `Erwarte ~70/30 Nord/Süd, erhalten: ${northCount}/${southCount}`);
});

test('relocateBarbarianCamp versetzt POI und City-Objekt an einen neuen Ort', () => {
  const g = new MapGrid({ prng: new SeededPRNG(424242), dynamicSpawns: true });
  const oldCamp = g.getPoi('barbarianCamp');
  const nextSpot = pickDynamicBarbarianCamp(g, new SeededPRNG(999999), {
    excludePos: { col: oldCamp.col, row: oldCamp.row },
  });
  assert.ok(nextSpot);
  assert.ok(
    Math.hypot(nextSpot.col - oldCamp.col, nextSpot.row - oldCamp.row) >=
      DYNAMIC_SPAWN_CONFIG.BARBARIAN_RELOCATE_MIN_OLD_DIST
  );

  const ok = g.relocateBarbarianCamp(nextSpot.col, nextSpot.row, nextSpot.zone);
  assert.equal(ok, true);
  assert.equal(g.getPoi('barbarianCamp').col, nextSpot.col);
  assert.equal(g.getPoi('barbarianCamp').row, nextSpot.row);
  assert.equal(g.getCity('barbarianCamp').col, nextSpot.col);
  assert.equal(g.getCity('barbarianCamp').row, nextSpot.row);
});
