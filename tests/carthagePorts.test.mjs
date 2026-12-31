// @ts-check

import test from 'node:test';
import assert from 'node:assert/strict';

import { MapGrid, getTerrainHeight } from '../src/map/mapGrid.js';
import { TERRAIN_ID } from '../src/map/terrainTypes.js';
import { CAMERA_PRESETS, MAP_BOUNDS } from '../src/map/italyGeography.js';
import { CAMERA_LIMITS } from '../src/map/cameraController3D.js';
import { findPathAStar } from '../src/units/pathfinding.js';
import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule } from '../src/gameplay/campaignModule.js';
import { FOG_UNEXPLORED, FOG_VISIBLE, FogOfWarModule } from '../src/fog/fogOfWar.js';
import { spawnStartFleet } from './helpers/startFleet.mjs';

function createCarthageHarness() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused: false });
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  spawnStartFleet(unitsModule, mapGrid);
  const prng = new SeededPRNG(gameState.prngState, gameState);
  const campaignModule = new CampaignModule({
    gameState,
    mapGrid,
    unitsModule,
    eventBus,
    prng,
    spawnCaravan: false,
    spawnPirate: false,
    spawnBarbarian: false,
    spawnCarthage: true,
  });
  const fogOfWar = new FogOfWarModule({ gameState, mapGrid, unitsModule, eventBus });
  campaignModule.setFogOfWar(fogOfWar);

  return { eventBus, timeSystem, gameState, mapGrid, unitsModule, campaignModule, fogOfWar };
}

test('Schritt 6 (1): Nordafrika-Topografie im 2D-Grid (Dünen, Oasen, unpassierbare Steildünen) & Kamera-Clamp', () => {
  const grid = new MapGrid();
  const summary = grid.getLogicSummary();

  assert.ok(summary.northAfricaLandCells > 300, `Nordafrika-Landfläche zu klein: ${summary.northAfricaLandCells}`);
  assert.ok(summary.steepDuneCells > 20, `Steildünen-Blockaden fehlen: ${summary.steepDuneCells}`);

  let desertPlainsCount = 0;
  let dunesCount = 0;
  let oasisCount = 0;
  let steepCount = 0;

  for (let row = 0; row < grid.rows; row++) {
    for (let col = 0; col < grid.cols; col++) {
      const idx = grid.index(col, row);
      const tid = grid.terrain[idx];
      if (tid === TERRAIN_ID.DESERT_PLAINS) desertPlainsCount += 1;
      else if (tid === TERRAIN_ID.DUNES) dunesCount += 1;
      else if (tid === TERRAIN_ID.OASIS) oasisCount += 1;
      else if (tid === TERRAIN_ID.STEEP_DUNES) {
        steepCount += 1;
        assert.equal(grid.isPassable(col, row, 'land'), false, `Steildüne (${col},${row}) darf nicht Land-passierbar sein`);
        assert.equal(grid.isPassable(col, row, 'sea'), false, `Steildüne (${col},${row}) darf nicht See-passierbar sein`);
      }
    }
  }

  assert.ok(desertPlainsCount > 100, `DESERT_PLAINS erwartet > 100, erhalten ${desertPlainsCount}`);
  assert.ok(dunesCount > 80, `DUNES erwartet > 80, erhalten ${dunesCount}`);
  assert.ok(oasisCount > 15, `OASIS erwartet > 15, erhalten ${oasisCount}`);
  assert.equal(steepCount, summary.steepDuneCells);

  // Kamera-Grenzen decken das Karthago-Preset sauber ab
  const carthagePreset = CAMERA_PRESETS.carthage;
  assert.ok(carthagePreset, 'CAMERA_PRESETS.carthage fehlt');
  assert.ok(
    carthagePreset.x >= CAMERA_LIMITS.MIN_X && carthagePreset.x <= CAMERA_LIMITS.MAX_X,
    `Karthago-Preset X=${carthagePreset.x} außerhalb CAMERA_LIMITS`
  );
  assert.ok(
    carthagePreset.z >= CAMERA_LIMITS.MIN_Z && carthagePreset.z <= CAMERA_LIMITS.MAX_Z,
    `Karthago-Preset Z=${carthagePreset.z} außerhalb CAMERA_LIMITS`
  );
});

test('Schritt 6 (2): Getrenntes cities & ports Datenmodell — Land-Städte, angrenzende Seehäfen & bidirektionale Verknüpfung', () => {
  const grid = new MapGrid();
  const validation = grid.validateCitiesAndPorts();
  assert.equal(validation.valid, true, validation.errors.join('; '));

  const expectedCities = [
    { id: 'rome', faction: 'rome', type: 'capital', portId: 'portusOstiae' },
    { id: 'syracuse', faction: 'neutral', type: 'city', portId: 'portusSyracusae' },
    { id: 'barbarianCamp', faction: 'barbarians', type: 'camp', portId: null },
    { id: 'carthage', faction: 'carthage', type: 'capital', portId: 'kothon' },
    { id: 'utica', faction: 'carthage', type: 'city', portId: 'uticaPort' },
    { id: 'capBonCamp', faction: 'carthage', type: 'camp', portId: null },
    { id: 'numidianCamp', faction: 'carthage', type: 'camp', portId: null },
  ];

  for (const spec of expectedCities) {
    const city = grid.getCity(spec.id);
    assert.ok(city, `Stadt "${spec.id}" fehlt`);
    assert.equal(city.faction, spec.faction);
    assert.equal(city.type, spec.type);
    assert.equal(city.portId, spec.portId);
    assert.equal(grid.isPassable(city.col, city.row, 'land'), true, `${city.id} muss auf Land liegen`);
    assert.equal(grid.isPassable(city.col, city.row, 'sea'), false, `${city.id} darf nicht auf Meer liegen`);
    assert.ok(
      getTerrainHeight(grid, city.x, city.z) > MAP_BOUNDS.WATER_SURFACE_Y,
      `${city.id} muss über dem Meeresspiegel liegen`
    );
  }

  const expectedPorts = [
    { id: 'portusOstiae', cityId: 'rome', faction: 'rome', waterType: 'river', harborStyle: 'standard' },
    { id: 'portusSyracusae', cityId: 'syracuse', faction: 'neutral', waterType: 'mediterranean', harborStyle: 'standard' },
    { id: 'kothon', cityId: 'carthage', faction: 'carthage', waterType: 'mediterranean', harborStyle: 'cothon' },
    { id: 'uticaPort', cityId: 'utica', faction: 'carthage', waterType: 'mediterranean', harborStyle: 'standard' },
  ];

  for (const spec of expectedPorts) {
    const port = grid.getPort(spec.id);
    assert.ok(port, `Seehafen "${spec.id}" fehlt`);
    assert.equal(port.cityId, spec.cityId);
    assert.equal(port.faction, spec.faction);
    assert.equal(port.waterType, spec.waterType);
    assert.equal(port.harborStyle, spec.harborStyle);
    assert.equal(grid.isPassable(port.col, port.row, 'sea'), true, `${port.id} muss auf Wasser liegen`);
    assert.equal(grid.isPassable(port.col, port.row, 'land'), false, `${port.id} darf nicht auf Land liegen`);
    assert.equal(
      grid.hasAdjacentPassableDomain(port.col, port.row, 'land'),
      true,
      `${port.id} muss direkt an ein passierbares Land-Tile angrenzen`
    );
  }
});

test('Schritt 6 (3): A*-Wegfindung im Karthago-Sektor (Land-Korridore, Steildünen-Blockade & Seewege zwischen allen Häfen)', () => {
  const grid = new MapGrid();
  const carthage = grid.getCity('carthage');
  const utica = grid.getCity('utica');
  const capBonCamp = grid.getCity('capBonCamp');
  const numidianCamp = grid.getCity('numidianCamp');

  const kothon = grid.getPort('kothon');
  const uticaPort = grid.getPort('uticaPort');
  const ostia = grid.getPort('portusOstiae');
  const syracusePort = grid.getPort('portusSyracusae');

  assert.ok(carthage && utica && capBonCamp && numidianCamp);
  assert.ok(kothon && uticaPort && ostia && syracusePort);

  // Land-Routen in Nordafrika
  const landPairs = [
    [carthage, utica],
    [carthage, capBonCamp],
    [carthage, numidianCamp],
    [capBonCamp, numidianCamp],
  ];
  for (const [from, to] of landPairs) {
    const res = findPathAStar(grid, from.col, from.row, to.col, to.row, 'land');
    assert.equal(res.ok, true, `Land-Pfad ${from.id} -> ${to.id} fehlgeschlagen (${res.reason})`);
    assert.ok(res.path && res.path.length > 0);
    for (const step of res.path) {
      assert.equal(grid.isPassable(step.col, step.row, 'land'), true);
      assert.notEqual(grid.terrain[grid.index(step.col, step.row)], TERRAIN_ID.STEEP_DUNES);
    }
  }

  // Ziel auf einer Steildüne muss von A* sauber abgelehnt werden
  let steepTile = null;
  for (let r = 0; r < grid.rows && !steepTile; r++) {
    for (let c = 0; c < grid.cols; c++) {
      if (grid.terrain[grid.index(c, r)] === TERRAIN_ID.STEEP_DUNES) {
        steepTile = { col: c, row: r };
        break;
      }
    }
  }
  assert.ok(steepTile, 'Kein STEEP_DUNES-Tile gefunden');
  const steepRes = findPathAStar(grid, carthage.col, carthage.row, steepTile.col, steepTile.row, 'land');
  assert.equal(steepRes.ok, false);
  assert.equal(steepRes.path, null);

  // See-Routen zwischen allen Seehäfen (inkl. Straße von Sizilien & Golf von Tunis)
  const seaPairs = [
    [ostia, kothon],
    [syracusePort, kothon],
    [kothon, uticaPort],
  ];
  for (const [from, to] of seaPairs) {
    const res = findPathAStar(grid, from.col, from.row, to.col, to.row, 'sea');
    assert.equal(res.ok, true, `See-Pfad ${from.id} -> ${to.id} fehlgeschlagen (${res.reason})`);
    assert.ok(res.path && res.path.length > 0);
    for (const step of res.path) {
      assert.equal(grid.isPassable(step.col, step.row, 'sea'), true);
    }
  }
});

test('Schritt 6 (4): Fraktion Karthago, stationierte/patrouillierende Einheiten & strikte Kriegsnebel-Integration', () => {
  const { gameState, mapGrid, unitsModule, campaignModule, fogOfWar, timeSystem } = createCarthageHarness();

  assert.ok(gameState.factions.carthage, 'state.factions.carthage fehlt');
  assert.ok(gameState.factions.carthage.fogOfWar, 'Karthago-FogOfWar wurde nicht initialisiert');

  const carthageUnits = campaignModule.getCarthageUnits();
  assert.ok(carthageUnits.length >= 3, `Erwartete mind. 3 karthagische Einheiten, erhalten ${carthageUnits.length}`);

  const kothon = mapGrid.getPort('kothon');
  const carthage = mapGrid.getCity('carthage');
  assert.ok(kothon && carthage);

  // 1) Im Startzustand liegen Karthago, Kothon & alle karthagischen Einheiten strikt im unerforschten Nebel für Rom
  assert.equal(fogOfWar.getFogState('rome', carthage.col, carthage.row), FOG_UNEXPLORED);
  assert.equal(fogOfWar.getFogState('rome', kothon.col, kothon.row), FOG_UNEXPLORED);
  assert.equal(fogOfWar.isTileExplored('rome', carthage.col, carthage.row), false);

  for (const u of carthageUnits) {
    assert.equal(mapGrid.isPassable(u.currentTile.col, u.currentTile.row, u.domain), true);
    assert.equal(
      fogOfWar.isUnitVisibleToFaction(u, 'rome'),
      false,
      `Karthagische Einheit "${u.name}" darf im unerkundeten Nebel nicht sichtbar sein`
    );
  }

  // 2) Patrouillen-KI setzt karthagische Einheiten nach einigen Basis-Ticks deterministisch in Bewegung
  for (let i = 0; i < 60; i++) {
    timeSystem.advance(0.1);
  }
  const movedAny = carthageUnits.some((u) => u.state === 'moving' || u.path.length > 0);
  assert.equal(movedAny, true, 'Karthagische Patrouillen sollten sich nach 60 Updates bewegen');

  // 3) Aufklärung: Römische Flotte an den Kothon bringen -> Kothon, Karthago & nahe punische Flotte werden sichtbar
  const romanFleet = unitsModule.getUnitById(2);
  assert.ok(romanFleet);
  romanFleet.currentTile.col = kothon.col;
  romanFleet.currentTile.row = kothon.row;
  romanFleet.currPos.x = kothon.col;
  romanFleet.currPos.y = kothon.row;
  romanFleet.prevPos.x = kothon.col;
  romanFleet.prevPos.y = kothon.row;
  fogOfWar.markFogDirty('rome');
  fogOfWar.recomputeFog('rome');

  assert.equal(fogOfWar.getFogState('rome', kothon.col, kothon.row), FOG_VISIBLE);
  assert.equal(fogOfWar.getFogState('rome', carthage.col, carthage.row), FOG_VISIBLE);
  assert.equal(fogOfWar.isTileExplored('rome', carthage.col, carthage.row), true);
  assert.equal(fogOfWar.isTileVisible('rome', kothon.col, kothon.row), true);
});

test('Schritt 6 (5): Nordafrika-Südrand ohne Wasserstreifen (echtes Dünenland bis zur Kante) & durchgehender oberer Rahmen-SVG-Pfad', async () => {
  const { buildTopFramePaths } = await import('../src/ui/topFrameSvg.js');
  const grid = new MapGrid();
  const lastRow = grid.rows - 1;

  // 1) Jede Spalte, die im nordafrikanischen Hinterland (z. B. row 124) Land besitzt, muss bis zur Südkante (row 129)
  //    ohne einen einzigen Wasser-Tile durchgehend echtes, passierbares Dünen-/Wüstenland sein.
  let southBorderLandCols = 0;
  let minElev = Infinity;
  let maxElev = -Infinity;

  for (let col = 0; col < grid.cols; col++) {
    const northAfricaAbove = grid.isNorthAfrica[grid.index(col, lastRow - 5)] === 1;
    if (!northAfricaAbove) continue;
    // Am Atlantik erreicht die echte Küste den Kartenrand
    if (grid.coastDistance[grid.index(col, lastRow - 5)] < 5) continue;

    // Von row 125 bis zum südlichen Kartenrand darf kein Wasserstreifen dazwischen liegen
    for (let r = lastRow - 4; r <= lastRow; r++) {
      const idx = grid.index(col, r);
      assert.equal(
        grid.isNorthAfrica[idx],
        1,
        `Spalte ${col}, Zeile ${r} im Nordafrika-Südrand darf kein Wasserstreifen sein`
      );
      assert.ok(
        grid.elevation[idx] > grid.waterSurfaceY + 0.3,
        `Südrand (${col}, ${r}) muss deutlich über Meeresspiegel liegen (ist ${grid.elevation[idx]})`
      );
    }

    // Der äußerste Südrand (lastRow) muss vollständig passierbares Land sein
    assert.equal(
      grid.isPassable(col, lastRow, 'land'),
      true,
      `Nordafrika-Südrand-Tile (${col}, ${lastRow}) muss Land-passierbar sein`
    );
    assert.equal(grid.isPassable(col, lastRow, 'sea'), false);

    // Auch die äußerste Vertex-Kante (vz = grid.rows) liegt klar über dem Meeresspiegel
    const edgeVertexY = grid.getVertexElevation(col, grid.rows);
    assert.ok(
      edgeVertexY > grid.waterSurfaceY + 0.3,
      `Südkanten-Vertex (${col}, ${grid.rows}) liegt zu tief: ${edgeVertexY}`
    );

    const e = grid.elevation[grid.index(col, lastRow)];
    if (e < minElev) minElev = e;
    if (e > maxElev) maxElev = e;
    southBorderLandCols += 1;
  }

  assert.ok(southBorderLandCols >= 40, `Erwartete >= 40 Südrand-Landspalten, erhalten ${southBorderLandCols}`);
  assert.ok(
    maxElev - minElev >= 0.35,
    `Südrand-Dünen brauchen plastische Höhenvariation (min=${minElev.toFixed(2)}, max=${maxElev.toFixed(2)})`
  );

  // Alle Städte und Häfen bleiben nach der Südrand-Erweiterung zu 100 % gültig
  const validation = grid.validateCitiesAndPorts();
  assert.equal(validation.valid, true, validation.errors.join('; '));

  // 2) Durchgehendes oberes Rahmen-SVG: exakt ein einziger kontinuierlicher Gold- & Innenpfad
  const paths = buildTopFramePaths(1280, 448, 436);
  assert.equal(paths.width, 1280);
  assert.equal((paths.gold.match(/M /g) || []).length, 1, 'Goldlinie muss genau ein durchgehender Pfad sein');
  assert.equal((paths.inner.match(/M /g) || []).length, 1, 'Innenlinie muss genau ein durchgehender Pfad sein');
  assert.equal((paths.gold.match(/ C /g) || []).length, 2, 'Goldlinie muss genau 2 glatte S-Kurven besitzen');
  assert.ok(paths.gold.startsWith('M 0,54') && paths.gold.endsWith('L 1280,54'));
  assert.ok(paths.inner.startsWith('M 0,50') && paths.inner.endsWith('L 1280,50'));
});

