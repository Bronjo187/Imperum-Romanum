/**
 * Berechnet alle Gebirge außerhalb der Alpen einmal vor, nach demselben Rezept wie bake-alps.mjs:
 * echte Höhen (assets/karte/hoehenkarte.json) als große Form, darauf Fluss- und Regentropfen-Erosion
 * für verzweigte Täler und Grate. Ergebnis: src/map/mountainData.js. Nur Darstellung.
 * Aufruf: node scripts/bake-gebirge.mjs
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { erodeWater, fbm, noise, riverMountain } from '../prototypes/berg/mountain.js';

const karte = JSON.parse(readFileSync(new URL('../assets/karte/hoehenkarte.json', import.meta.url), 'utf8'));
const { spalten, zeilen, ursprung } = karte;
const STEP = 0.25;
const TOTAL = spalten / STEP, ROWS = zeilen / STEP;
// Zwei Fenster statt einer Riesenfläche: Das rechnet schneller und lässt die Berge
// östlich davon bis auf Feinheiten der Erosion gleich. Im Streifen SEAM gehen beide ineinander über.
// Nordeuropa hat ein eigenes Fenster, damit die Berge südlich davon unverändert bleiben
const SOUTH_Z = -65, SOUTH_ROWS = (135 - SOUTH_Z) / STEP;
const WINDOWS = [{ x0: ursprung.x, z0: SOUTH_Z, cols: 184 / STEP, lines: SOUTH_ROWS }, { x0: -60, z0: SOUTH_Z, cols: 270 / STEP, lines: SOUTH_ROWS }];
const NORTH = { x0: ursprung.x, z0: ursprung.z, cols: TOTAL, lines: (-57 - ursprung.z) / STEP };
const SEAM_Z = [-63, -57];
const SEAM = [-58, -50];
const CELLS_PER_M = 33 / 4000;              // wie in den Alpen, bei doppelter Schrittweite
const UNIT_M = 16;

const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Meer mit der Höhe der nächsten Küste füllen, damit Küstengebirge nicht zum Wasser hin absacken. */
function fillSea(field) {
  let out = field.flat();
  const known = karte.hoehe.flat().map((m) => m > 0);
  for (let pass = 0; pass < 4; pass++) {
    const add = [];
    for (let i = 0; i < out.length; i++) {
      if (known[i]) continue;
      const c = i % spalten;
      const near = [c > 0 && i - 1, c < spalten - 1 && i + 1, i - spalten, i + spalten].filter((n) => n !== false && known[n]);
      if (near.length) add.push([i, near.reduce((s, n) => s + out[n], 0) / near.length]);
    }
    for (const [i, m] of add) { out[i] = m; known[i] = true; }
  }
  return out.map((m, i) => (known[i] ? Math.max(0, m) : 0));
}
const mean = fillSea(karte.hoehe);
const peak = fillSea(karte.gipfel);

/** Kubisch geglättet zwischen den Feldmitten, sonst zeichnet sich das Feldraster als Stufen ab. */
function at(field, x, z) {
  const u = Math.max(1, Math.min(spalten - 2.001, x - ursprung.x - 0.5));
  const v = Math.max(1, Math.min(zeilen - 2.001, z - ursprung.z - 0.5));
  const c = u | 0, r = v | 0;
  const w = (t) => [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6];
  const wx = w(u - c), wz = w(v - r);
  let sum = 0;
  for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) sum += wz[b] * wx[a] * field[(r + b - 1) * spalten + c + a - 1];
  return sum;
}

/** Erodierte Höhen (Meter) eines Fensters der Karte. */
function bake({ x0, z0, cols, lines }) {
  // Der Löser rechnet quadratisch; der Streifen unterhalb bleibt flach und kostet kaum etwas
  const size = Math.max(cols, lines), count = size * size;
  const uplift = new Float32Array(count), limit = new Float32Array(count), base = new Float32Array(count);
  const meters = new Float32Array(cols * lines);
  for (let j = 0; j < lines; j++) {
    for (let i = 0; i < cols; i++) {
      const k = j * size + i;
      const x = x0 + (i + 0.5) * STEP, z = z0 + (j + 0.5) * STEP;
      const wx = x + (fbm(x * 1.07 + 70, z * 1.07 + 70, 3) - 0.44) * 0.9, wz = z + (fbm(x * 1.07 + 111, z * 1.07 + 77, 3) - 0.44) * 0.9;
      const m = at(mean, wx, wz);
      meters[j * cols + i] = m;
      // Zwischen mittlerer Höhe und echtem Gipfel des Feldes: Kämme reichen hinauf, Hänge nicht
      const bend = fbm(x * 0.36 + 25, z * 0.36 + 25, 2) * 3;
      const crest = 1 - Math.abs(noise(x * 0.98 + 60 + bend, z * 0.98 + 70) * 2 - 1);
      const top = m + Math.max(0, at(peak, wx, wz) - m) * crest;
      const cap = Math.max(0, top - 120) * CELLS_PER_M * (0.82 + fbm(x * 0.5 + 40, z * 0.5 + 40, 4) * 0.4);
      limit[k] = cap;
      if (i < 2 || j < 2 || i > cols - 3 || j > lines - 3 || cap < 1) base[k] = cap;
      else uplift[k] = 0.3 + 0.6 * smooth(1.5, 15, cap);
    }
  }
  const map = riverMountain(size, 4, 160, { uplift, limit, base, natural: true });
  erodeWater(map, size, Math.round(90000 * (size / 1080) ** 2));
  return meters.map((m, n) => {
    const eroded = (map[Math.floor(n / cols) * size + (n % cols)] * (size - 1)) / CELLS_PER_M + 120;
    return m < 150 ? m : m + (eroded - m) * smooth(150, 500, m);
  });
}

const [west, east, north] = [...WINDOWS, NORTH].map(bake);
const bytes = Buffer.alloc(TOTAL * ROWS);
for (let k = 0; k < bytes.length; k++) {
  const x = ursprung.x + ((k % TOTAL) + 0.5) * STEP, z = ursprung.z + (Math.floor(k / TOTAL) + 0.5) * STEP;
  const sample = (field, { x0, z0, cols }) => field[Math.floor((z - z0) / STEP) * cols + Math.floor((x - x0) / STEP)];
  const t = smooth(SEAM[0], SEAM[1], x);
  const s = smooth(SEAM_Z[0], SEAM_Z[1], z);
  const south = s > 0 ? (t < 1 ? sample(west, WINDOWS[0]) * (1 - t) : 0) + (t > 0 ? sample(east, WINDOWS[1]) * t : 0) : 0;
  const value = (s < 1 ? sample(north, NORTH) * (1 - s) : 0) + south * s;
  bytes[k] = Math.max(0, Math.min(255, Math.round(value / UNIT_M)));
}
writeFileSync(new URL('../src/map/mountainData.js', import.meta.url), `// Erzeugt von scripts/bake-gebirge.mjs – nicht von Hand ändern.
// Gebirge der ganzen Karte aus assets/karte/hoehenkarte.json (Namensnennung siehe dort), mit Erosion nachgeformt.
export const MOUNTAIN_STEP = ${STEP};
export const MOUNTAIN_COLS = ${TOTAL};
export const MOUNTAIN_ROWS = ${ROWS};
export const MOUNTAIN_UNIT_M = ${UNIT_M};
export const MOUNTAIN_BASE64 = '${bytes.toString('base64')}';
`);
console.log('geschrieben', bytes.length, 'Werte, höchster', bytes.reduce((a, b) => Math.max(a, b)) * UNIT_M, 'm');
