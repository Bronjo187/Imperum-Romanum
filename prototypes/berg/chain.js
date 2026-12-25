// Schritt 4: Gebirgskette. Zwei Kämme, dazwischen ein Haupttal, quer dazu eine Passstraße.
// Tal und Straße sind als Höchsthöhe vorgegeben; die Flüsse formen den Rest darum herum.
import { fbm } from './mountain.js';

const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

// [u, v, Höhe in Rasterzellen]: Ebene -> erster Sattel -> Haupttal -> zweiter Sattel -> Ebene
const ROAD = [
  [0.40, 0.98, 0], [0.45, 0.86, 3], [0.42, 0.76, 13], [0.46, 0.68, 22], [0.44, 0.60, 18],
  [0.51, 0.52, 11], [0.57, 0.47, 12], [0.54, 0.39, 18], [0.58, 0.30, 26], [0.54, 0.22, 19],
  [0.58, 0.11, 4], [0.56, 0.02, 0],
];
const VALLEY = [
  [0.02, 0.56, 0], [0.18, 0.51, 3], [0.33, 0.55, 7], [0.51, 0.51, 11], [0.68, 0.46, 8],
  [0.83, 0.49, 4], [0.98, 0.44, 0],
];

function along(line, x, y) {
  let best = Infinity, height = 0;
  for (let n = 0; n < line.length - 1; n++) {
    const [ax, ay, ah] = line[n], [bx, by, bh] = line[n + 1];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    const d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
    if (d < best) { best = d; height = ah + (bh - ah) * t; }
  }
  return [best, height];
}

export function chainSetup(size) {
  const count = size * size;
  const uplift = new Float32Array(count), limit = new Float32Array(count).fill(Infinity);
  const road = new Float32Array(count);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const k = j * size + i, u = i / (size - 1), v = j / (size - 1);
      const x = u + (fbm(u * 4 + 2, v * 4, 4) - 0.47) * 0.16;
      const y = v + (fbm(u * 4 + 31, v * 4 + 2, 4) - 0.47) * 0.16;
      const ridge = (center, width) => Math.exp(-(((y - center - Math.sin(x * 5) * 0.035) / width) ** 2));
      // Gipfelgruppen entlang der Kämme
      const north = ridge(0.33, 0.13) * (0.5 + fbm(x * 9, 3, 3) * 0.95);
      const south = ridge(0.67, 0.11) * (0.2 + fbm(x * 7, 11, 3) * 1.25);
      const edge = smooth(0.02, 0.2, Math.min(u, 1 - u)) * smooth(0.02, 0.14, Math.min(v, 1 - v));
      uplift[k] = Math.max(0, Math.max(north, south) * (0.65 + fbm(u * 9, v * 9, 3) * 0.75) - 0.06) * edge;

      // Höchsthöhe: Straße (schmal, steile Wände) und Haupttal (breiter, sanfter)
      const wobble = (fbm(u * 22, v * 22, 3) - 0.44) * 0.03;
      const [dr, hr] = along(ROAD, u + wobble, v - wobble);
      const [dv, hv] = along(VALLEY, u + wobble, v + wobble);
      const roadCells = dr * (size - 1), valleyCells = dv * (size - 1);
      limit[k] = Math.min(hr + Math.max(0, roadCells - 4) * 0.6, hv + Math.max(0, valleyCells - 7) * 0.6);
      road[k] = along(ROAD, u + wobble * 0.5, v - wobble * 0.5)[0] * (size - 1);
    }
  }
  return { uplift, limit, road };
}
