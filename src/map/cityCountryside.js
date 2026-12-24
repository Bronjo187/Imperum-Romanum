// @ts-check

/**
 * Umland der Städte: rechteckige Felder, Rebzeilen, Olivenhaine, Landgüter und die Wege dazwischen.
 * Der Plan steht fest (nur aus Gelände und Stadt-ID), damit Bäume und Gras ihn von Anfang an
 * freihalten; Ausbaustufen blenden nur mehr davon ein.
 */

import { rand } from './cityDetail.js';
import { radiusAt } from './cityShape.js';
import { TERRAIN_META } from './terrainTypes.js';

const KINDS = {
  rome: ['vine', 'grain', 'villa', 'plowed', 'olive', 'grain', 'vine', 'olive', 'grain', 'villa', 'plowed', 'vine'],
  greek: ['olive', 'vine', 'villa', 'olive', 'grain', 'vine', 'olive', 'plowed'],
  punic: ['grain', 'olive', 'plowed', 'grain', 'villa', 'olive', 'grain', 'vine'],
  etruscan: ['vine', 'grain', 'villa', 'vine', 'olive', 'plowed', 'grain'],
  samnite: ['plowed', 'olive', 'grain', 'villa', 'plowed', 'olive'],
};

/**
 * @param {any} r CityEnsembleRenderer
 * @param {any} city
 */
export function planCountryside(r, city, { seed, culture, shape, avoid }) {
  const grid = r._grid;
  const rome = city.id === 'rome';
  const reach = rome ? 2.6 : 1.8;
  const theta = rome ? 0.28 : (rand(seed, 1, 221) - 0.5) * 1.2;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const others = [...r._cities, ...r._camps].filter((o) => o !== city);

  const free = (x, z) => {
    const col = Math.floor((x + grid.halfWidth) / grid.cellSize);
    const row = Math.floor((z + grid.halfHeight) / grid.cellSize);
    return (
      TERRAIN_META[grid.reliefTerrain[grid.index(col, row)]]?.landPassable &&
      r._height(x, z) > grid.waterSurfaceY + 0.09 &&
      !((r._rivers.query(x, z)?.edge ?? 1) < 0.16) &&
      // Garnisonsplatz vor der Mauer
      Math.hypot(x - city.x, z - city.z - 0.95) > 0.46 &&
      others.every((o) => Math.hypot(x - o.x, z - o.z) > (o.type === 'camp' ? 0.85 : 1.15)) &&
      r.harbors.every((h) => Math.hypot(x - h.x, z - h.z) > (h.cothon ? 2.4 : 0.8)) &&
      avoid(x, z) > 0.085
    );
  };

  const found = [];
  for (let i = -7; i <= 7; i++) {
    for (let j = -8; j <= 8; j++) {
      const k = (i + 8) * 31 + j + 9;
      const gu = i * 0.46 + (j & 1) * 0.11 + (rand(seed, k, 223) - 0.5) * 0.05;
      const gv = j * 0.34 + (rand(seed, k, 227) - 0.5) * 0.04;
      const x = city.x + cos * gu - sin * gv;
      const z = city.z + sin * gu + cos * gv;
      const w = 0.33 + rand(seed, k, 229) * 0.08;
      const d = 0.22 + rand(seed, k, 233) * 0.06;
      const dist = Math.hypot(x - city.x, z - city.z);
      if (dist > reach || dist < radiusAt(shape, city.x, city.z, Math.atan2(z - city.z, x - city.x)) + 0.22) continue;
      let ok = true;
      let low = Infinity;
      let high = -Infinity;
      for (let a = 0; a <= 4 && ok; a++) {
        for (let b = 0; b <= 3 && ok; b++) {
          const u = (a / 4 - 0.5) * w;
          const v = (b / 3 - 0.5) * d;
          const px = x + cos * u - sin * v;
          const pz = z + sin * u + cos * v;
          ok = free(px, pz);
          const h = r._height(px, pz);
          low = Math.min(low, h);
          high = Math.max(high, h);
        }
      }
      if (ok && high - low < 0.14) found.push({ x, z, w, d, angle: theta, high, order: dist + rand(seed, k, 239) * 0.7 });
    }
  }
  found.sort((a, b) => a.order - b.order);
  const kinds = KINDS[culture] || KINDS.etruscan;
  return found.slice(0, rome ? 40 : 20).map((p, n) => ({ ...p, kind: kinds[(n + (seed & 1)) % kinds.length], n }));
}

/** Wie viele Parzellen bei dieser Ausbaustufe bewirtschaftet sind. */
export function plotCount(city) {
  const base = city.id === 'rome' ? 30 : city.type === 'capital' ? 13 : 10;
  return base + 3 * (city.buildings?.villa_rustica || 0);
}
