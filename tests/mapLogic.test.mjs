import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MapGrid,
  isPassable,
  gridToWorld,
  worldToGrid,
  getTerrainHeight,
} from '../src/map/mapGrid.js';
import { geoToWorld, MAP_BOUNDS, MOUNTAIN_PASSES } from '../src/map/italyGeography.js';
import { TERRAIN_ID } from '../src/map/terrainTypes.js';
import { findPathAStar } from '../src/units/pathfinding.js';

test('2D-Logik-Grid funktioniert rein in Node ohne 3D/Three.js-Abhängigkeit', () => {
  const grid = new MapGrid();
  const summary = grid.getLogicSummary();

  assert.equal(summary.cols, 120);
  assert.equal(summary.rows, 130);
  assert.ok(summary.seaCells > 5000, 'Mittelmeer muss substantiellen Anteil haben');
  assert.ok(summary.landPassableCells > 2000, 'Italien & Sizilien müssen passierbares Land bieten');
  assert.ok(summary.mountainBlockadeCells > 400, 'Alpen & Apennin müssen unpassierbare Gebirgs-Blockaden bilden');
  assert.ok(summary.mountainPassCells > 20, 'Strategische Gebirgspässe müssen als Engpässe ausgeschnitten sein');
});

test('Kernregionen Italien, Po-Ebene, Latium/Rom und Sizilien sind passierbares Land', () => {
  const grid = new MapGrid();

  const landChecks = [
    { name: 'Po-Ebene (Mailand/Parma)', geo: [10.4, 45.05] },
    { name: 'Latium (Rom)', geo: [12.5, 41.9] },
    { name: 'Apulien (Bari)', geo: [16.8, 40.95] },
    { name: 'Sizilien (Zentral-West)', geo: [13.8, 37.65] },
  ];

  for (const check of landChecks) {
    const [wx, wz] = geoToWorld(check.geo[0], check.geo[1]);
    assert.equal(
      grid.isLandPassable(wx, wz),
      true,
      `${check.name} sollte passierbares Land sein`
    );
    assert.equal(grid.isNavalPassable(wx, wz), false);
  }
});

test('Mittelmeer, Adria und die Straße von Messina sind schiffbar und für Land blockiert', () => {
  const grid = new MapGrid();

  const seaChecks = [
    { name: 'Tyrrhenisches Meer', geo: [11.8, 39.8] },
    { name: 'Adriatisches Meer', geo: [15.5, 43.0] },
    { name: 'Straße von Messina', geo: [15.5, 38.12] },
  ];

  for (const check of seaChecks) {
    const [wx, wz] = geoToWorld(check.geo[0], check.geo[1]);
    assert.equal(
      grid.isNavalPassable(wx, wz),
      true,
      `${check.name} sollte schiffbares Meer sein`
    );
    assert.equal(grid.isLandPassable(wx, wz), false);
  }
});

test('Alpenwall und Ätna bilden unpassierbare Hochgebirgs-Blockaden', () => {
  const grid = new MapGrid();

  const blockadeChecks = [
    { name: 'Zentralalpen (Gotthard/Lombardei)', geo: [9.5, 46.4] },
    { name: 'Ostalpen (Dolomiten)', geo: [12.8, 46.6] },
    { name: 'Ätna-Massiv (Sizilien)', geo: [14.86, 37.78] },
  ];

  for (const check of blockadeChecks) {
    const [wx, wz] = geoToWorld(check.geo[0], check.geo[1]);
    assert.equal(
      grid.isBlockedByMountain(wx, wz),
      true,
      `${check.name} muss eine unpassierbare Gebirgs-Blockade sein`
    );
    assert.equal(grid.isLandPassable(wx, wz), false);
    const { gx, gz } = grid.worldToGrid(wx, wz);
    assert.equal(grid.getMovementCost(gx, gz), Infinity);
  }
});

test('Apennin-Kette entlang Italiens ist eine passierbare Hügellandschaft', () => {
  const grid = new MapGrid();

  const hillChecks = [
    { name: 'Nördlicher Apennin (Emilia/Toskana)', geo: [10.8, 44.02] },
    { name: 'Zentraler Apennin (Umbrien/Abruzzen)', geo: [13.45, 42.45] },
    { name: 'Südlicher Apennin (Lukanien/Kalabrien)', geo: [15.85, 39.85] },
  ];

  for (const check of hillChecks) {
    const [wx, wz] = geoToWorld(check.geo[0], check.geo[1]);
    const cell = grid.getCellAtWorld(wx, wz);
    assert.ok(cell, `${check.name} muss im Grid liegen`);
    assert.equal(
      cell.terrainId,
      TERRAIN_ID.HILLS,
      `${check.name} sollte TERRAIN_ID.HILLS sein (war: ${cell.meta.key})`
    );
    assert.equal(grid.isBlockedByMountain(wx, wz), false);
    assert.equal(grid.isLandPassable(wx, wz), true);
    assert.equal(grid.isPassable(cell.gx, cell.gz, 'land'), true);
    assert.ok(cell.elevation >= 1.25 && cell.elevation <= 2.7, `Hügelhöhe außerhalb Bereich: ${cell.elevation}`);
  }

  // Direkte Überquerung des Apennins von Rom an die Adriaküste (Pescara/Abruzzen) per A*
  const rome = grid.getPoi('rome');
  const [adrX, adrZ] = geoToWorld(14.1, 42.45);
  const adrTile = worldToGrid(grid, adrX, adrZ);
  const route = findPathAStar(grid, rome.col, rome.row, adrTile.col, adrTile.row, 'land');
  assert.equal(route.ok, true, 'Einheiten müssen das Apennin-Hügelland direkt überqueren können');
  assert.ok(route.path.length > 5 && route.path.length < 30, `Direkte Querung erwartet (Länge=${route.path.length})`);
});

test('Alle strategischen Alpen-Gebirgspässe sind passierbare Engpässe', () => {
  const grid = new MapGrid();

  for (const pass of MOUNTAIN_PASSES) {
    const [wx, wz] = pass.center;
    const cell = grid.getCellAtWorld(wx, wz);
    assert.ok(cell, `Pass ${pass.name} muss im Grid liegen`);
    assert.equal(
      cell.terrainId,
      TERRAIN_ID.MOUNTAIN_PASS,
      `${pass.name} sollte TERRAIN_ID.MOUNTAIN_PASS sein (war: ${cell.meta.key})`
    );
    assert.equal(grid.isLandPassable(wx, wz), true);
    assert.equal(grid.isBlockedByMountain(wx, wz), false);
    assert.equal(cell.meta.movementCost, 2.0);
  }
});

test('Schritt 2B: isPassable(col, row, domain) für Land, Pass, Gebirge, Meer & Grenzen', () => {
  const grid = new MapGrid();

  // Land-Tile (Rom)
  const rome = grid.getPoi('rome');
  assert.equal(grid.isPassable(rome.col, rome.row, 'land'), true);
  assert.equal(grid.isPassable(rome.col, rome.row, 'sea'), false);
  assert.equal(isPassable(grid, rome.col, rome.row, 'land'), true);

  // Gebirgspass-Tile (Brennerpass)
  const brenner = MOUNTAIN_PASSES.find((p) => p.id === 'pass-brenner');
  const brennerGrid = worldToGrid(grid, brenner.center[0], brenner.center[1]);
  assert.equal(grid.isPassable(brennerGrid.col, brennerGrid.row, 'land'), true);
  assert.equal(grid.isPassable(brennerGrid.col, brennerGrid.row, 'sea'), false);

  // Gebirgs-Tile (Zentralalpen)
  const [alpX, alpZ] = geoToWorld(9.5, 46.4);
  const alpGrid = worldToGrid(grid, alpX, alpZ);
  assert.equal(grid.isPassable(alpGrid.col, alpGrid.row, 'land'), false);
  assert.equal(grid.isPassable(alpGrid.col, alpGrid.row, 'sea'), false);

  // Meer-Tile (Tyrrhenisches Meer)
  const [seaX, seaZ] = geoToWorld(11.8, 39.8);
  const seaGrid = worldToGrid(grid, seaX, seaZ);
  assert.equal(grid.isPassable(seaGrid.col, seaGrid.row, 'sea'), true);
  assert.equal(grid.isPassable(seaGrid.col, seaGrid.row, 'land'), false);

  // Außerhalb der Karte & ungültige Domain
  assert.equal(grid.isPassable(-1, 10, 'land'), false);
  assert.equal(grid.isPassable(10, -1, 'sea'), false);
  assert.equal(grid.isPassable(grid.cols, 10, 'land'), false);
  assert.equal(grid.isPassable(10, grid.rows, 'sea'), false);
  // @ts-ignore absichtlicher Negativtest für unbekannte Domain
  assert.equal(grid.isPassable(rome.col, rome.row, 'air'), false);
});

test('Schritt 2B: Roundtrip gridToWorld <-> worldToGrid und getTerrainHeight(x, z)', () => {
  const grid = new MapGrid();

  const sampleCells = [
    [0, 0],
    [grid.cols - 1, 0],
    [0, grid.rows - 1],
    [grid.cols - 1, grid.rows - 1],
    [60, 65],
    [33, 91],
    [88, 22],
  ];

  for (const [col, row] of sampleCells) {
    const world = gridToWorld(grid, col, row);
    const back = worldToGrid(grid, world.x, world.z);
    assert.equal(back.col, col, `Roundtrip col fehlgeschlagen für (${col}, ${row})`);
    assert.equal(back.row, row, `Roundtrip row fehlgeschlagen für (${col}, ${row})`);
    assert.equal(world.x, world.wx);
    assert.equal(world.z, world.wz);
  }

  // Meer-Höhe muss exakt der Wasseroberfläche entsprechen
  const [seaX, seaZ] = geoToWorld(11.8, 39.8);
  const seaH = getTerrainHeight(grid, seaX, seaZ);
  assert.equal(seaH, MAP_BOUNDS.WATER_SURFACE_Y);

  // Land-Höhe (Rom) und Gebirgs-Höhe (Alpen) müssen gültig & größer als Wasseroberfläche sein
  const rome = grid.getPoi('rome');
  const romeH = getTerrainHeight(grid, rome.x, rome.z);
  assert.ok(Number.isFinite(romeH) && romeH > MAP_BOUNDS.WATER_SURFACE_Y, `Rom-Höhe ungültig: ${romeH}`);

  const [alpX, alpZ] = geoToWorld(9.5, 46.4);
  const alpH = getTerrainHeight(grid, alpX, alpZ);
  assert.ok(Number.isFinite(alpH) && alpH > romeH + 1.5, `Alpen müssen deutlich höher als Rom sein (${alpH} vs ${romeH})`);

  // NaN / Extremwerte bleiben robust und liefern gültige Zahlen
  assert.equal(getTerrainHeight(grid, Number.NaN, 0), MAP_BOUNDS.WATER_SURFACE_Y);
  assert.ok(Number.isFinite(getTerrainHeight(grid, 9999, -9999)));
});

test('Schritt 2B: Alle 5 POIs liegen strikt auf gültigen Tiles ihrer Domain', () => {
  const grid = new MapGrid();
  const validation = grid.validatePois();
  assert.equal(validation.valid, true, validation.errors.join('; '));

  const expectedPois = [
    { id: 'rome', domain: 'land' },
    { id: 'ostiaPort', domain: 'sea' },
    { id: 'syracusePort', domain: 'sea' },
    { id: 'pirateCove', domain: 'sea' },
    { id: 'barbarianCamp', domain: 'land' },
  ];

  for (const spec of expectedPois) {
    const poi = grid.getPoi(spec.id);
    assert.ok(poi, `POI "${spec.id}" fehlt`);
    assert.equal(poi.domain, spec.domain);
    assert.equal(
      grid.isPassable(poi.col, poi.row, spec.domain),
      true,
      `POI "${spec.id}" muss für ${spec.domain} passierbar sein (Terrain: ${poi.terrainKey})`
    );
    const opposite = spec.domain === 'land' ? 'sea' : 'land';
    assert.equal(
      grid.isPassable(poi.col, poi.row, opposite),
      false,
      `POI "${spec.id}" darf nicht für ${opposite} passierbar sein`
    );
    assert.ok(Number.isFinite(poi.y) && poi.y >= MAP_BOUNDS.WATER_SURFACE_Y);
  }

  // Ostia-Hafen muss direkt nahe Rom auf Küstengewässer liegen
  const rome = grid.getPoi('rome');
  const ostia = grid.getPoi('ostiaPort');
  const syracuse = grid.getPoi('syracusePort');
  const romeToOstiaDist = Math.hypot(rome.col - ostia.col, rome.row - ostia.row);
  assert.ok(romeToOstiaDist <= 6.5, `Ostia (${ostia.col},${ostia.row}) sollte nahe Rom (${rome.col},${rome.row}) liegen, Distanz=${romeToOstiaDist}`);
  assert.equal(ostia.terrainId, TERRAIN_ID.COASTAL_SEA, 'Ostia muss ein Küsten-Tile sein');
  assert.equal(syracuse.terrainId, TERRAIN_ID.COASTAL_SEA, 'Syrakus muss ein Küsten-Tile sein');
});

test('Flüsse (Tiber & Nord-Flussdelta): Strukturierte 2D-Daten, keine Hochgebirgs-Gipfel, kein Einfluss auf isPassable/A*', () => {
  const grid = new MapGrid();
  const rivers = grid.getRivers();
  assert.ok(rivers.length >= 8, `Erwartete vollständiges Flussnetz, erhalten: ${rivers.length}`);

  const tiber = grid.getRiverById('tiber');
  const po = grid.getRiverById('po-main');
  const veniceDelta = grid.getRiverById('po-delta-venice');
  const poNorth = grid.getRiverById('po-delta-north');
  const poSouth = grid.getRiverById('po-delta-south');

  assert.ok(tiber && po && veniceDelta && poNorth && poSouth, 'Tiber und Nord-Delta-Arme müssen existieren');
  assert.equal(tiber.name, 'Tiber');
  assert.equal(po.name, 'Po');

  // 1) Kein Fluss darf über unpassierbare Hochgebirgs-Gipfel (MOUNTAIN) klettern
  for (const river of rivers) {
    assert.ok(river.tiles.length >= 3, `Fluss "${river.id}" muss gültige 2D-Tiles enthalten`);
    for (const tile of river.tiles) {
      assert.equal(grid.inBounds(tile.col, tile.row), true);
      const cell = grid.getCell(tile.col, tile.row);
      assert.ok(cell);
      assert.notEqual(
        cell.terrainId,
        TERRAIN_ID.MOUNTAIN,
        `Fluss "${river.id}" darf nicht über Hochgebirge laufen: (${tile.col}, ${tile.row})`
      );
      // 2) Land-Tiles mit Fluss bleiben unverändert für Landeinheiten passierbar
      if (cell.terrainId !== TERRAIN_ID.COASTAL_SEA && cell.terrainId !== TERRAIN_ID.DEEP_SEA) {
        assert.equal(
          grid.isPassable(tile.col, tile.row, 'land'),
          true,
          `Fluss-Tile (${tile.col}, ${tile.row}) darf isPassable(..., 'land') nicht blockieren`
        );
      }
    }
  }

  // 3) Tiber läuft bei Rom vorbei und mündet ins Meer bei Ostia
  const rome = grid.getPoi('rome');
  const tiberNearRome = tiber.tiles.some((t) => Math.hypot(t.col - rome.col, t.row - rome.row) <= 2.5);
  assert.equal(tiberNearRome, true, 'Tiber muss im Bereich Rom verlaufen');
  const tiberMouth = tiber.tiles[tiber.tiles.length - 1];
  assert.equal(
    grid.isPassable(tiberMouth.col, tiberMouth.row, 'sea'),
    true,
    'Tiber-Mündung muss sauber ins Meer bei Ostia übergehen'
  );

  // 4) Nord-Delta-Arme münden sauber in die Adria
  for (const arm of [po, veniceDelta, poNorth, poSouth]) {
    const mouth = arm.tiles[arm.tiles.length - 1];
    assert.equal(
      grid.isPassable(mouth.col, mouth.row, 'sea'),
      true,
      `Delta-Arm "${arm.id}" muss nahtlos in die Adria münden`
    );
  }

  // 5) Streng monotones Gefälle (Fluss fließt niemals bergauf!) & spitze Quellen (halfW === 0 an i=0)
  for (const river of rivers) {
    const pts = river.splinePoints;
    assert.ok(Array.isArray(pts) && pts.length >= 8, `Fluss "${river.id}" braucht feine Spline-Punkte`);
    if (!river.startJunction) {
      assert.equal(pts[0].halfW, 0, `Quelle von "${river.id}" muss spitz bei Breite 0 beginnen`);
    }
    for (let i = 1; i < pts.length; i++) {
      assert.ok(
        pts[i].y <= pts[i - 1].y + 1e-6,
        `Fluss "${river.id}" darf niemals bergauf fließen: i=${i} (${pts[i].y} > ${pts[i - 1].y})`
      );
    }
  }

  // 6) Realistische Höhenproportionen: Alpen deutlich höher als Ätna, Ätna höher als Sardinien/Korsika
  const [alpX, alpZ] = geoToWorld(9.5, 46.4);
  const [etnaX, etnaZ] = geoToWorld(14.86, 37.78);
  const [sardX, sardZ] = geoToWorld(9.18, 39.94);
  const [corsX, corsZ] = geoToWorld(9.1, 42.12);
  const alpH = getTerrainHeight(grid, alpX, alpZ);
  const etnaH = getTerrainHeight(grid, etnaX, etnaZ);
  const sardH = getTerrainHeight(grid, sardX, sardZ);
  const corsH = getTerrainHeight(grid, corsX, corsZ);
  assert.ok(alpH > etnaH + 1.0, `Alpen (${alpH.toFixed(2)}) müssen deutlich höher als Ätna (${etnaH.toFixed(2)}) sein`);
  assert.ok(etnaH > sardH, `Ätna (${etnaH.toFixed(2)}) muss höher als Sardinien-Mittelgebirge (${sardH.toFixed(2)}) sein`);
  assert.ok(corsH < 2.8, `Korsika (${corsH.toFixed(2)}) muss ein niedriges Mittelgebirge bleiben`);
});
