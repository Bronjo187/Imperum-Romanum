// @ts-check

/**
 * Höhen der Alpen, vorberechnet mit Fluss-Erosion (scripts/bake-alps.mjs): verzweigte Täler und
 * Grate statt Rauschen. Reine Darstellung.
 */

import { ALPS_BASE64, ALPS_COLS, ALPS_ROWS, ALPS_STEP, ALPS_UNIT_M, ALPS_X0, ALPS_Z0 } from './alpsData.js';

let cache = null;
function heights() {
  if (!cache) {
    const raw = atob(ALPS_BASE64);
    cache = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) cache[i] = raw.charCodeAt(i) * ALPS_UNIT_M;
  }
  return cache;
}

/**
 * Höhe in Metern an (x, z), weich (kubisch) zwischen den Rasterpunkten – so bleiben die
 * 16-m-Stufen der gespeicherten Werte unsichtbar.
 */
export function alpsMeters(x, z) {
  const data = heights();
  const u = Math.max(1, Math.min(ALPS_COLS - 2.001, (x - ALPS_X0) / ALPS_STEP));
  const v = Math.max(1, Math.min(ALPS_ROWS - 2.001, (z - ALPS_Z0) / ALPS_STEP));
  const c = Math.floor(u);
  const r = Math.floor(v);
  const weights = (t) => [
    (1 - t) ** 3 / 6,
    (3 * t ** 3 - 6 * t * t + 4) / 6,
    (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6,
    t ** 3 / 6,
  ];
  const wx = weights(u - c);
  const wz = weights(v - r);
  let sum = 0;
  for (let j = 0; j < 4; j++) {
    const row = (r + j - 1) * ALPS_COLS + c - 1;
    sum += wz[j] * (wx[0] * data[row] + wx[1] * data[row + 1] + wx[2] * data[row + 2] + wx[3] * data[row + 3]);
  }
  return sum;
}
