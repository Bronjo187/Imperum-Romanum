// @ts-check

/**
 * Verlauf der drei Alpenpässe: eine Quelle für Begehbarkeit (mapGrid.js) und Darstellung
 * (alpineRelief.js). Koordinaten in Kacheln, ganze Zahlen sind Kachelmitten.
 */

/** Wegpunkte jeweils von der italienischen Seite nach außen. */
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

/** @type {ReadonlyArray<ReadonlyArray<[number, number]>>} [col, row] je Wegpunkt */
export const PASS_ROADS = Object.freeze(
  PASS_WAYPOINTS.map((route) =>
    spline(route.map(([c, r], i) => {
      // Leichtes Schlängeln, die Enden bleiben ruhig
      const bend = i === 0 || i === route.length - 1 ? 0 : (hash(Math.round(c * 7), Math.round(r * 7)) - 0.5) * 0.5;
      return [c + bend, r - bend * 0.5];
    }))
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
