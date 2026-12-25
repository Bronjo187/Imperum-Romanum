// Schritt 5: echte Alpen. Die Höhendaten des Spiels geben die große Form vor, die Flüsse
// formen die Einzelheiten. Ausschnitt in Spiel-Koordinaten (Westalpen bis Brenner).
import { RELIEF_BASE64, RELIEF_COLS, RELIEF_ROWS, RELIEF_STEP, RELIEF_UNIT_M } from '../../src/map/reliefData.js';
import { LAKES } from '../../src/map/waterData.js';
import { PASS_ROADS } from '../../src/map/passRoutes.js';
import { fbm, noise } from './mountain.js';

const X0 = -58, Z0 = -66, SPAN = 56;       // Ausschnitt in Welteinheiten (1 = ca. 10 km)
const HALF_W = 60, HALF_H = 65;            // halbe Kartengröße des Spiels
const CELLS_PER_M = 66 / 4000;             // Höhe in Rasterzellen (bei 512er Raster)
const PASSES = [0, 1];                     // Mont-Cenis und Brenner

const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

function metersAt(data, x, z) {
  const u = Math.max(0, Math.min(RELIEF_COLS - 1.001, (x + HALF_W) / RELIEF_STEP - 0.5));
  const v = Math.max(0, Math.min(RELIEF_ROWS - 1.001, (z + HALF_H) / RELIEF_STEP - 0.5));
  const c = u | 0, r = v | 0, i = r * RELIEF_COLS + c, tx = u - c, ty = v - r;
  return ((data.charCodeAt(i) * (1 - tx) + data.charCodeAt(i + 1) * tx) * (1 - ty)
    + (data.charCodeAt(i + RELIEF_COLS) * (1 - tx) + data.charCodeAt(i + RELIEF_COLS + 1) * tx) * ty) * RELIEF_UNIT_M;
}

function inside(poly, x, y) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[j];
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}

export function alpsSetup(size) {
  const data = atob(RELIEF_BASE64);
  const count = size * size;
  const uplift = new Float32Array(count), limit = new Float32Array(count), base = new Float32Array(count);
  const water = new Uint8Array(count), meters = new Float32Array(count);
  // Seen: [lon, lat] -> Spiel-Welt
  const lakes = LAKES.map((l) => l.pts.map(([lon, lat]) => [((lon - 12.6) / 12.6) * 108, ((41.7 - lat) / 11.4) * 116]));
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const k = j * size + i, u = i / (size - 1), v = j / (size - 1);
      const x = X0 + u * SPAN, z = Z0 + v * SPAN;
      // leicht verzerren, damit das grobe Datenraster nicht durchscheint
      const wx = x + (fbm(u * 60, v * 60, 3) - 0.44) * 0.7, wz = z + (fbm(u * 60 + 41, v * 60 + 7, 3) - 0.44) * 0.7;
      const m = metersAt(data, wx, wz);
      const high = smooth(400, 1600, m);
      const crest = 1 - Math.abs(noise(u * 55 + fbm(u * 20, v * 20, 2) * 3, v * 55) * 2 - 1);
      let cap = Math.max(0, m - 120) * CELLS_PER_M * (0.82 + fbm(u * 28, v * 28, 4) * 0.4) + (crest - 0.5) * 7 * high;
      cap = Math.max(0, cap);
      if (lakes.some((l) => inside(l, x, z))) { water[k] = 1; cap = Math.max(0, m - 200) * CELLS_PER_M * 0.2; }
      limit[k] = cap;
      meters[k] = m;
    }
  }
  // Meer: alles Flache, das von Süden oder Osten her zusammenhängt
  const sea = new Uint8Array(count);
  const todo = [];
  const flood = (k) => { if (!sea[k] && meters[k] < 8) { sea[k] = 1; todo.push(k); } };
  for (let a = 0; a < size; a++) {
    flood((size - 1) * size + a);
    if (a > size * 0.55) flood(a * size + size - 1);
  }
  while (todo.length) {
    const k = todo.pop(), i = k % size;
    if (i > 0) flood(k - 1);
    if (i < size - 1) flood(k + 1);
    if (k >= size) flood(k - size);
    if (k < count - size) flood(k + size);
  }
  for (let k = 0; k < count; k++) {
    const i = k % size, j = (k / size) | 0, cap = limit[k];
    if (sea[k]) water[k] = 1;
    const edge = i < 2 || j < 2 || i > size - 3 || j > size - 3;
    if (edge || water[k] || cap < 1.5) base[k] = water[k] ? 0 : cap;
    else uplift[k] = 0.35 + 0.75 * smooth(3, 30, cap);
  }
  return { uplift, limit, base, water, natural: true, sea };
}

/** Die Pässe des Spiels als Start, Ziel und erlaubter Streifen für die Wegsuche (u, v: 0..1). */
export function alpsRoads() {
  return PASSES.map((index) => {
    const line = PASS_ROADS[index].map(([c, r]) => [(c - HALF_W + 0.5 - X0) / SPAN, (r - HALF_H + 0.5 - Z0) / SPAN]);
    const reach = 1.3 / SPAN;               // höchstens ca. 13 km neben dem Spielpass
    return {
      start: line[0],
      goal: line[line.length - 1],
      allowed: (u, v) => line.some(([a, b]) => (a - u) ** 2 + (b - v) ** 2 < reach * reach),
    };
  });
}
