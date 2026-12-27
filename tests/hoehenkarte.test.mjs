import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MapGrid } from '../src/map/mapGrid.js';
import { geoToWorld } from '../src/map/italyGeography.js';

const karte = JSON.parse(readFileSync(new URL('../assets/karte/hoehenkarte.json', import.meta.url), 'utf8'));
const grid = new MapGrid();
const at = (feld, lon, lat) => {
  const { col, row } = grid.worldToGrid(...geoToWorld(lon, lat));
  return karte[feld][row][col];
};

test('Höhenkarte hat genau das Raster der Spielkarte', () => {
  for (const feld of ['hoehe', 'gipfel']) {
    assert.equal(karte[feld].length, grid.rows);
    assert.ok(karte[feld].every((zeile) => zeile.length === grid.cols && zeile.every(Number.isInteger)));
  }
  assert.deepEqual([karte.ursprung.x, karte.ursprung.z], [-grid.originX, -grid.originZ]);
});

test('Bekannte Orte haben ihre echte Höhe', () => {
  const nahe = (feld, name, lon, lat, soll, spiel) =>
    assert.ok(Math.abs(at(feld, lon, lat) - soll) <= spiel, `${name}: ${at(feld, lon, lat)} statt ${soll} m`);
  nahe('gipfel', 'Mont Blanc', 6.865, 45.833, 4808, 250);
  nahe('gipfel', 'Ätna', 14.995, 37.751, 3340, 250);
  nahe('gipfel', 'Olymp', 22.35, 40.085, 2917, 250);
  nahe('gipfel', 'Gran Sasso', 13.566, 42.469, 2912, 250);
  nahe('hoehe', 'Ankara', 32.85, 39.93, 950, 200);
  nahe('hoehe', 'Po-Ebene', 10.8, 45.1, 25, 25);
  nahe('hoehe', 'Totes Meer', 35.5, 31.5, -420, 60);
  // Fehlpunkte der Quelle: Kreta (6411 m), Belgrad (2020 m), Bizerta (2652 m)
  assert.ok(at('gipfel', 23.86, 35.26) < 2500);
  assert.ok(at('gipfel', 20.59, 44.8) < 600);
  assert.ok(at('gipfel', 9.86, 37.13) < 600);
  assert.ok(karte.bereich.gipfelMax <= 4808);
  assert.ok(at('hoehe', 21.1, 36.5) < -3500, 'Calypsotief');
});
