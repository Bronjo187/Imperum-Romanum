/**
 * Berechnet den Apennin einmal vor: ein durchgehender Rücken entlang der echten Kammlinie, den die
 * Fluss-Erosion in Grate und Seitentäler zerschneidet. Ergebnis: src/map/apennineData.js.
 * Nur Darstellung. Aufruf: node scripts/bake-apennine.mjs
 */

import { writeFileSync } from 'node:fs';
import { geoToWorld } from '../src/map/italyGeography.js';
import { fbm, riverMountain } from '../prototypes/berg/mountain.js';

const X0 = -38, Z0 = -34, STEP = 0.2, SIZE = 380;
const PEAK_M = 1600;                 // mittlere Kammhöhe
const CELLS_PER_M = 16 / PEAK_M;
const UNIT_M = 10;
const HALF_WIDTH = 2.1;              // Welt-Einheiten

/** Kammlinie von Ligurien bis zur Stiefelspitze [Länge, Breite]. */
const SPINE = [
  [8.45, 44.42], [9.2, 44.55], [9.95, 44.38], [10.65, 44.15], [11.35, 44.08], [11.95, 43.78], [12.4, 43.55],
  [12.85, 43.1], [13.2, 42.7], [13.55, 42.42], [13.95, 42.0], [14.35, 41.55], [15.05, 41.1], [15.6, 40.6],
  [15.95, 40.15], [16.2, 39.75], [16.45, 39.2], [16.25, 38.6], [15.9, 38.15],
].map(([lon, lat]) => geoToWorld(lon, lat));
const GRAN_SASSO = geoToWorld(13.57, 42.47);

function spineDistance(x, z) {
  let best = Infinity, along = 0, length = 0;
  for (let i = 0; i < SPINE.length - 1; i++) {
    const [ax, az] = SPINE[i], [bx, bz] = SPINE[i + 1];
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (len * len)));
    const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
    if (d < best) { best = d; along = length + len * t; }
    length += len;
  }
  return [best, along];
}

const count = SIZE * SIZE;
const uplift = new Float32Array(count), limit = new Float32Array(count), base = new Float32Array(count);
for (let j = 0; j < SIZE; j++) {
  for (let i = 0; i < SIZE; i++) {
    const k = j * SIZE + i;
    const x = X0 + i * STEP, z = Z0 + j * STEP, u = i / SIZE, v = j / SIZE;
    const [d, along] = spineDistance(x + (fbm(u * 14, v * 14, 4) - 0.47) * 2.4, z + (fbm(u * 14 + 9, v * 14 + 4, 4) - 0.47) * 2.4);
    if (d > HALF_WIDTH) continue;
    // Gipfelgruppen und Sättel entlang des Kamms
    const groups = 0.6 + fbm(along * 0.45, 7.3, 3) * 0.85;
    const sasso = Math.exp(-(((x - GRAN_SASSO[0]) ** 2 + (z - GRAN_SASSO[1]) ** 2) / 3)) * 0.5;
    const cross = 1 - (d / HALF_WIDTH) ** 2;
    limit[k] = PEAK_M * CELLS_PER_M * (groups + sasso) * cross * (0.75 + fbm(u * 45, v * 45, 3) * 0.55);
    if (limit[k] > 0.6) uplift[k] = 0.3 + 0.5 * cross;
  }
}
const map = riverMountain(SIZE, 9, 160, { uplift, limit, base, natural: true });

const bytes = Buffer.alloc(count);
for (let k = 0; k < count; k++) {
  bytes[k] = Math.max(0, Math.min(255, Math.round((map[k] * (SIZE - 1)) / CELLS_PER_M / UNIT_M)));
}
writeFileSync(new URL('../src/map/apennineData.js', import.meta.url), `// Erzeugt von scripts/bake-apennine.mjs – nicht von Hand ändern.
export const APENNINE_X0 = ${X0};
export const APENNINE_Z0 = ${Z0};
export const APENNINE_STEP = ${STEP};
export const APENNINE_SIZE = ${SIZE};
export const APENNINE_UNIT_M = ${UNIT_M};
export const APENNINE_BASE64 = '${bytes.toString('base64')}';
`);
console.log('geschrieben', bytes.length, 'größter Wert', bytes.reduce((a, b) => Math.max(a, b), 0) * UNIT_M, 'm');
