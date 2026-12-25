// @ts-check

/**
 * Umland der Städte: aneinandergrenzende Parzellen verschiedener Form und Größe. Der Plan steht fest
 * (nur aus Gelände und Stadt-ID), damit Bäume und Gras ihn von Anfang an freihalten; Ausbaustufen
 * bestellen nur mehr davon.
 */

import { rand } from './cityDetail.js';
import { radiusAt } from './cityShape.js';
import { TERRAIN_META } from './terrainTypes.js';

const KINDS = {
  rome: ['vine', 'grain', 'meadow', 'villa', 'plowed', 'olive', 'grain', 'vine', 'olive', 'grain', 'meadow', 'villa', 'plowed', 'vine', 'grain'],
  greek: ['olive', 'vine', 'villa', 'meadow', 'olive', 'grain', 'vine', 'olive', 'plowed'],
  punic: ['grain', 'olive', 'plowed', 'grain', 'villa', 'meadow', 'olive', 'grain', 'vine'],
  etruscan: ['vine', 'grain', 'villa', 'meadow', 'vine', 'olive', 'plowed', 'grain'],
  samnite: ['plowed', 'meadow', 'olive', 'grain', 'villa', 'meadow', 'plowed', 'olive'],
};

/** Zufällig breite Streifen beiderseits der Mitte. */
function lines(seed, salt, reach, min, max) {
  const out = [-(min + max) / 4];
  for (let i = 0; out[out.length - 1] < reach; i++) out.push(out[out.length - 1] + min + rand(seed, i, salt) * (max - min));
  for (let i = 0; out[0] > -reach; i++) out.unshift(out[0] - min - rand(seed, i, salt + 1) * (max - min));
  return out;
}

/**
 * @param {any} r CityEnsembleRenderer
 * @param {any} city
 */
export function planCountryside(r, city, { seed, culture, shape, avoid }) {
  const grid = r._grid;
  const rome = city.id === 'rome';
  const reach = rome ? 2.6 : 1.9;
  const theta = rome ? 0.28 : (rand(seed, 1, 221) - 0.5) * 1.2;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const others = [...r._cities, ...r._camps].filter((o) => o !== city);

  const free = ([x, z]) => {
    const col = Math.floor((x + grid.halfWidth) / grid.cellSize);
    const row = Math.floor((z + grid.halfHeight) / grid.cellSize);
    const angle = Math.atan2(z - city.z, x - city.x);
    return (
      TERRAIN_META[grid.reliefTerrain[grid.index(col, row)]]?.landPassable &&
      r._height(x, z) > grid.waterSurfaceY + 0.09 &&
      !((r._rivers.query(x, z)?.edge ?? 1) < 0.14) &&
      Math.hypot(x - city.x, z - city.z) > radiusAt(shape, city.x, city.z, angle) + 0.12 &&
      // Garnisonsplatz vor der Mauer
      Math.hypot(x - city.x, z - city.z - 0.95) > 0.4 &&
      others.every((o) => Math.hypot(x - o.x, z - o.z) > (o.type === 'camp' ? 0.85 : 1.15)) &&
      r.harbors.every((h) => Math.hypot(x - h.x, z - h.z) > (h.cothon ? 2.4 : 0.75)) &&
      avoid(x, z) > 0.07
    );
  };

  // Gemeinsame, leicht verschobene Eckpunkte: Nachbarn teilen sich ihre Grenzen
  const us = lines(seed, 223, reach, 0.3, 0.54);
  const vs = lines(seed, 227, reach, 0.22, 0.42);
  const corner = (i, j) => {
    const k = i * 37 + j;
    const u = us[i] + (rand(seed, k, 229) - 0.5) * 0.12;
    const v = vs[j] + (rand(seed, k, 233) - 0.5) * 0.1;
    return /** @type {[number, number]} */ ([city.x + cos * u - sin * v, city.z + sin * u + cos * v]);
  };

  const found = [];
  for (let j = 0; j < vs.length - 1; j++) {
    for (let i = 0; i < us.length - 1; i++) {
      const k = i * 41 + j * 3;
      // Manche Parzellen reichen über zwei Spalten
      const span = i < us.length - 2 && rand(seed, k, 235) < 0.22 ? 2 : 1;
      const top = Array.from({ length: span + 1 }, (_, n) => corner(i + n, j));
      const bottom = Array.from({ length: span + 1 }, (_, n) => corner(i + n, j + 1)).reverse();
      i += span - 1;
      const polygon = [...top, ...bottom];
      const x = polygon.reduce((sum, p) => sum + p[0], 0) / polygon.length;
      const z = polygon.reduce((sum, p) => sum + p[1], 0) / polygon.length;
      // Schmaler Rain zwischen den Nachbarn
      const inner = polygon.map(([px, pz]) => {
        const len = Math.hypot(px - x, pz - z) || 1;
        return /** @type {[number, number]} */ ([px - ((px - x) / len) * 0.022, pz - ((pz - z) / len) * 0.022]);
      });
      const dist = Math.hypot(x - city.x, z - city.z);
      if (dist > reach) continue;
      const samples = [[x, z], ...inner, ...inner.map(([px, pz], n) => {
        const [qx, qz] = inner[(n + 1) % inner.length];
        return [(px + qx) / 2, (pz + qz) / 2];
      })];
      if (!samples.every(free)) continue;
      const heights = samples.map(([px, pz]) => r._height(px, pz));
      const high = Math.max(...heights);
      if (high - Math.min(...heights) > 0.3) continue;
      const width = us[i + 1] - us[i - span + 1];
      const depth = vs[j + 1] - vs[j];
      found.push({
        x,
        z,
        polygon: inner,
        width,
        depth,
        high,
        angle: theta + (width >= depth === rand(seed, k, 237) < 0.8 ? 0 : Math.PI / 2),
        order: dist + rand(seed, k, 239) * 0.6,
      });
    }
  }
  found.sort((a, b) => a.order - b.order);
  const kinds = KINDS[culture] || KINDS.etruscan;
  return found.slice(0, rome ? 64 : 34).map((p, n) => {
    let kind = kinds[(n + (seed & 3)) % kinds.length];
    if (kind === 'villa' && (Math.min(p.width, p.depth) < 0.27 || r._nearRiver(p.x, p.z, 0.2))) kind = 'meadow';
    return { ...p, kind, n };
  });
}

/** Wie viele Parzellen bei dieser Ausbaustufe bewirtschaftet sind. */
export function plotCount(city) {
  const base = city.id === 'rome' ? 46 : city.type === 'capital' ? 22 : 16;
  return base + 5 * (city.buildings?.villa_rustica || 0);
}

/** Liegt der Punkt mit Abstand `inset` im Vieleck? (Ecken im Umlaufsinn) */
export function inside(polygon, x, z, inset = 0) {
  let sign = 0;
  for (let i = 0; i < polygon.length; i++) {
    const [ax, az] = polygon[i];
    const [bx, bz] = polygon[(i + 1) % polygon.length];
    const side = ((bx - ax) * (z - az) - (bz - az) * (x - ax)) / (Math.hypot(bx - ax, bz - az) || 1);
    if (Math.abs(side) < inset) return false;
    if (sign && side * sign < 0) return false;
    sign = Math.sign(side) || sign;
  }
  return true;
}
