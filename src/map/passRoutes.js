// @ts-check

/**
 * Verlauf der drei Alpenpässe: eine Quelle für Begehbarkeit (mapGrid.js) und Darstellung
 * (alpineRelief.js). Koordinaten in Kacheln, ganze Zahlen sind Kachelmitten.
 */

import { MAP_BOUNDS } from './italyGeography.js';

/** Wegpunkte jeweils von der italienischen Seite nach außen, Spalten und Zeilen ab der Nordwestecke des Kernraums. */
const PASS_WAYPOINTS = [
  // Mont-Cenis: von Osten (Po-Ebene) nach Westen
  [[19.5, 30.8], [17, 29.6], [15, 30.4], [13, 29.2], [11.8, 29.6], [11, 29], [10.2, 28.4], [8.6, 29.2], [7, 28.6], [5.4, 29.4]],
  // Brenner: von Süden nach Norden
  [[52.6, 24.6], [51.6, 22.4], [53, 20.6], [51, 18.6], [52.2, 16.4], [50.6, 15], [50.4, 13.5], [50.2, 12.6], [51.2, 11], [49.8, 9.6], [50.8, 8], [50.4, 6.6]],
  // Isonzo: von Südwesten nach Nordosten
  [[68, 23.3], [69.8, 22.8], [70, 21.6], [72.4, 20.4], [73, 19.4], [73.2, 18.4], [75, 17], [74.2, 15], [76.4, 13.6], [75.8, 11.8], [77.6, 10.4], [78, 8.6]],
];

const hash = (x, z) => {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
};

/** Weicher Catmull-Rom-Verlauf durch die Wegpunkte, etwa alle 0,2 Kacheln ein Punkt. */
function spline(points) {
  const out = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const steps = Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 0.2);
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const at = (k) =>
        0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t
          + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t * t);
      out.push([at(0), at(1)]);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

/** Nimmt enge Zickzacks heraus, solange die berührten Kacheln dieselben bleiben. */
function calm(road) {
  const tilesOf = (r) => roadTiles(r).map(([c, t]) => `${c},${t}`).sort().join(';');
  const wanted = tilesOf(road);
  const out = road.map(([x, y]) => /** @type {[number, number]} */ ([x, y]));
  for (let pass = 0; pass < 8; pass++) {
    // In kleinen Abschnitten, damit eine enge Stelle nicht den ganzen Weg festhält
    for (let start = 1 + (pass % 6); start < out.length - 1; start += 6) {
      const end = Math.min(out.length - 1, start + 6);
      const before = out.slice(start, end);
      for (let i = start; i < end; i++) {
        out[i] = [(out[i - 1][0] + 2 * out[i][0] + out[i + 1][0]) / 4, (out[i - 1][1] + 2 * out[i][1] + out[i + 1][1]) / 4];
      }
      if (tilesOf(out) !== wanted) out.splice(start, before.length, ...before);
    }
  }
  return out;
}

/** Weite und Länge der zusätzlichen Kehren (in Kacheln). */
const BEND = 0.28;
const BEND_LENGTH = 2.0;

/**
 * Lässt den Weg in Kehren schlängeln, ohne eine Kachel zu verlassen oder neu zu berühren:
 * Begehbarkeit und Wegfolge bleiben exakt wie beim ruhigen Verlauf.
 * @param {Array<[number, number]>} road
 */
function meander(input) {
  const road = calm(input);
  const tilesOf = (r) => roadTiles(r).map(([c, t]) => `${c},${t}`).sort().join(';');
  const wanted = tilesOf(road);
  let length = 0;
  const bends = road.map(([x, y], i) => {
    const [ax, ay] = road[Math.max(0, i - 1)];
    const [bx, by] = road[Math.min(road.length - 1, i + 1)];
    if (i > 0) length += Math.hypot(x - ax, y - ay);
    const len = Math.hypot(bx - ax, by - ay) || 1;
    // An den Enden ruhig, unterwegs wechselnd weit
    const ease = Math.min(1, Math.min(i, road.length - 1 - i) / 8);
    const phase = (length / BEND_LENGTH) * Math.PI * 2 + Math.sin(length * 0.9) * 1.3;
    return {
      x: (-(by - ay) / len) * Math.sin(phase) * BEND * ease,
      y: ((bx - ax) / len) * Math.sin(phase) * BEND * ease,
      wave: Math.floor(phase / Math.PI),
    };
  });
  const out = road.map(([x, y]) => /** @type {[number, number]} */ ([x, y]));
  // Jede Kehre einzeln so weit ausschwingen, wie es ihre Kacheln erlauben
  for (let start = 0; start < road.length;) {
    let end = start;
    while (end < road.length && bends[end].wave === bends[start].wave) end++;
    for (let scale = 1; scale > 0.1; scale *= 0.85) {
      for (let i = start; i < end; i++) out[i] = [road[i][0] + bends[i].x * scale, road[i][1] + bends[i].y * scale];
      if (tilesOf(out) === wanted) break;
      for (let i = start; i < end; i++) out[i] = [road[i][0], road[i][1]];
    }
    start = end;
  }
  // In den Kehren wachsen die Abstände: wieder dicht (höchstens 0,2) unterteilen
  const dense = [out[0]];
  for (let i = 1; i < out.length; i++) {
    const [ax, ay] = out[i - 1];
    const [bx, by] = out[i];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.2 - 1e-6));
    for (let k = 1; k <= steps; k++) dense.push([ax + ((bx - ax) * k) / steps, ay + ((by - ay) * k) / steps]);
  }
  return dense;
}

/** @type {ReadonlyArray<ReadonlyArray<[number, number]>>} [col, row] je Wegpunkt */
export const PASS_ROADS = Object.freeze(
  PASS_WAYPOINTS.map((route) =>
    meander(spline(route.map(([c, r], i) => {
      // Leichtes Schlängeln, die Enden bleiben ruhig
      const bend = i === 0 || i === route.length - 1 ? 0 : (hash(Math.round(c * 7), Math.round(r * 7)) - 0.5) * 0.5;
      return [c + bend, r - bend * 0.5];
    }))).map(([c, r]) => /** @type {[number, number]} */ ([c + MAP_BOUNDS.CORE_COL_0, r + MAP_BOUNDS.CORE_ROW_0]))
  )
);

/**
 * Kacheln, die ein Weg berührt, lückenlos über Kanten verbunden (kein Ecken-Schritt).
 * @param {ReadonlyArray<[number, number]>} road
 * @returns {Array<[number, number]>}
 */
export function roadTiles(road) {
  /** @type {Array<[number, number]>} */
  const tiles = [];
  let col = Math.round(road[0][0]);
  let row = Math.round(road[0][1]);
  tiles.push([col, row]);
  for (let i = 1; i < road.length; i++) {
    const [ax, ay] = road[i - 1];
    const [bx, by] = road[i];
    for (let s = 1; s <= 8; s++) {
      const x = ax + ((bx - ax) * s) / 8;
      const y = ay + ((by - ay) * s) / 8;
      const c = Math.round(x);
      const r = Math.round(y);
      if (c === col && r === row) continue;
      if (c !== col && r !== row) {
        // Schräger Übergang: die Nachbarkachel ergänzen, die näher am Weg liegt
        tiles.push(Math.hypot(c - x, row - y) <= Math.hypot(col - x, r - y) ? [c, row] : [col, r]);
      }
      col = c;
      row = r;
      tiles.push([c, r]);
    }
  }
  return tiles;
}
