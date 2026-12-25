/**
 * Berechnet die Alpen einmal vor: Höhendaten (reliefData.js) als große Form, darauf Fluss- und
 * Regentropfen-Erosion für verzweigte Täler und Grate. Ergebnis: src/map/alpsData.js.
 * Nur Darstellung. Aufruf: node scripts/bake-alps.mjs
 */

import { writeFileSync } from 'node:fs';
import { RELIEF_BASE64, RELIEF_COLS, RELIEF_ROWS, RELIEF_STEP, RELIEF_UNIT_M } from '../src/map/reliefData.js';
import { erodeWater, fbm, noise, riverMountain } from '../prototypes/berg/mountain.js';

const X0 = -62, Z0 = -64, STEP = 0.125;
const COLS = 736, ROWS = 400;               // bis x = 30, z = -14
const CELLS_PER_M = 66 / 4000;              // Höhe in Rasterzellen während der Erosion
const UNIT_M = 16;

const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const data = Buffer.from(RELIEF_BASE64, 'base64');

function metersAt(x, z) {
  const u = Math.max(0, Math.min(RELIEF_COLS - 1.001, (x + 60) / RELIEF_STEP - 0.5));
  const v = Math.max(0, Math.min(RELIEF_ROWS - 1.001, (z + 65) / RELIEF_STEP - 0.5));
  const c = u | 0, r = v | 0, i = r * RELIEF_COLS + c, tx = u - c, ty = v - r;
  return ((data[i] * (1 - tx) + data[i + 1] * tx) * (1 - ty)
    + (data[i + RELIEF_COLS] * (1 - tx) + data[i + RELIEF_COLS + 1] * tx) * ty) * RELIEF_UNIT_M;
}

// Der Löser rechnet quadratisch; der Streifen unterhalb bleibt flach und kostet kaum etwas
const size = COLS, count = size * size;
const uplift = new Float32Array(count), limit = new Float32Array(count), base = new Float32Array(count);
const meters = new Float32Array(COLS * ROWS);
for (let j = 0; j < ROWS; j++) {
  for (let i = 0; i < COLS; i++) {
    const k = j * size + i;
    const x = X0 + i * STEP, z = Z0 + j * STEP;
    const u = x / 56, v = z / 56;
    const wx = x + (fbm(u * 60, v * 60, 3) - 0.44) * 0.7, wz = z + (fbm(u * 60 + 41, v * 60 + 7, 3) - 0.44) * 0.7;
    const m = metersAt(wx, wz);
    meters[k] = m;
    const high = smooth(400, 1600, m);
    const crest = 1 - Math.abs(noise(u * 55 + fbm(u * 20, v * 20, 2) * 3, v * 55) * 2 - 1);
    const cap = Math.max(0, Math.max(0, m - 120) * CELLS_PER_M * (0.82 + fbm(u * 28, v * 28, 4) * 0.4) + (crest - 0.5) * 7 * high);
    limit[k] = cap;
    if (i < 2 || j < 2 || i > COLS - 3 || j > ROWS - 3 || cap < 1.5) base[k] = cap;
    else uplift[k] = 0.35 + 0.75 * smooth(3, 30, cap);
  }
}
const map = riverMountain(size, 4, 220, { uplift, limit, base, natural: true });
erodeWater(map, size, 60000);

const bytes = Buffer.alloc(COLS * ROWS);
for (let j = 0; j < ROWS; j++) {
  for (let i = 0; i < COLS; i++) {
    const cells = map[j * size + i] * (size - 1);
    // Tiefland unverändert aus den Höhendaten, darüber die geformte Höhe
    const eroded = cells / CELLS_PER_M + 120;
    const m = meters[j * COLS + i];
    const value = m < 250 ? m : m + (eroded - m) * smooth(250, 600, m);
    bytes[j * COLS + i] = Math.max(0, Math.min(255, Math.round(value / UNIT_M)));
  }
}
writeFileSync(new URL('../src/map/alpsData.js', import.meta.url), `// Erzeugt von scripts/bake-alps.mjs – nicht von Hand ändern.
// Alpen: Höhendaten aus reliefData.js (siehe dort zur Namensnennung), mit Erosion nachgeformt.
export const ALPS_X0 = ${X0};
export const ALPS_Z0 = ${Z0};
export const ALPS_STEP = ${STEP};
export const ALPS_COLS = ${COLS};
export const ALPS_ROWS = ${ROWS};
export const ALPS_UNIT_M = ${UNIT_M};
export const ALPS_BASE64 = '${bytes.toString('base64')}';
`);
console.log('geschrieben', bytes.length, 'Werte');
