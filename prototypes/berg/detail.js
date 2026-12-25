// Schritt 3: feine Felsstruktur auf einem 4x feineren Raster. Sie verändert die Geometrie
// nicht, sondern nur Beleuchtung (Normalenbild) und Farbgrenzen.
import { noise, fbm } from './mountain.js';

const clamp = (v) => Math.max(0, Math.min(1, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Weiches (kubisches) Hochrechnen, damit die groben Rasterkanten verschwinden. */
function upsample(map, size, out) {
  const cubic = (a, b, c, d, t) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  const at = (i, j) => map[Math.max(0, Math.min(size - 1, j)) * size + Math.max(0, Math.min(size - 1, i))];
  const result = new Float32Array(out * out);
  for (let y = 0; y < out; y++) {
    const fy = (y / (out - 1)) * (size - 1), j = fy | 0;
    for (let x = 0; x < out; x++) {
      const fx = (x / (out - 1)) * (size - 1), i = fx | 0, t = fx - i;
      const row = (o) => cubic(at(i - 1, j + o), at(i, j + o), at(i + 1, j + o), at(i + 2, j + o), t);
      result[y * out + x] = cubic(row(-1), row(0), row(1), row(2), fy - j);
    }
  }
  return result;
}

// feste Zufallspunkte je Zelle für die Rinnen
const points = new Float32Array(256 * 256 * 2);
for (let k = 0; k < points.length; k++) {
  const s = Math.sin(k * 127.1 + 311.7) * 43758.5453;
  points[k] = s - Math.floor(s);
}

/** Streifen, die bergab laufen (dx,dy = Fallrichtung). Ergebnis -1..1. */
function gullies(x, y, dx, dy) {
  const xi = Math.floor(x), yi = Math.floor(y);
  let sum = 0, total = 0;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = xi + ox, cy = yi + oy;
      const k = ((cy & 255) * 256 + (cx & 255)) * 2;
      const rx = x - cx - points[k], ry = y - cy - points[k + 1];
      const w = Math.exp(-(rx * rx + ry * ry) * 2) - 0.011;
      if (w <= 0) continue;
      sum += Math.cos((ry * dx - rx * dy) * Math.PI * 2) * w; // quer zur Fallrichtung
      total += w;
    }
  }
  return total > 0 ? sum / total : 0;
}

/**
 * Liefert die feine Höhenkarte (out x out) und die hochgerechnete Wassermenge.
 */
export function detailMap(map, area, size, out) {
  const fine = upsample(map, size, out);
  const water = upsample(area, size, out);
  let peak = 0;
  for (const h of map) peak = Math.max(peak, h);
  const result = fine.slice();
  const scale = Math.min(1, Math.sqrt(peak / 0.21)); // flacheres Gelände, feinere Kanten
  const step = Math.round(out / size) * 2;
  for (let y = step; y < out - step; y++) {
    for (let x = step; x < out - step; x++) {
      const k = y * out + x;
      const gx = (fine[k + step] - fine[k - step]) / (2 * step) * (out - 1);
      const gy = (fine[k + step * out] - fine[k - step * out]) / (2 * step) * (out - 1);
      const slope = Math.hypot(gx, gy);
      // Fels nur wo steil oder hoch, die Ebene und der Bergfuß bleiben ruhig
      const rock = Math.max(smooth(0.5, 1.3, slope), smooth(0.55, 0.8, fine[k] / peak)) * smooth(0.02, 0.1, fine[k] / peak);
      if (rock <= 0) continue;
      const u = x / (out - 1), v = y / (out - 1);
      const dx = gx / (slope + 1e-6), dy = gy / (slope + 1e-6);
      const wu = u + (fbm(u * 40, v * 40, 3) - 0.44) * 0.025;
      const wv = v + (fbm(u * 40 + 17, v * 40 + 5, 3) - 0.44) * 0.025;
      // Rinnen in zwei Größen, dazwischen scharfe Rippen
      const big = 1 - Math.abs(gullies(wu * 46, wv * 46, dx, dy));
      const small = 1 - Math.abs(gullies(wu * 105, wv * 105, dx, dy));
      // brüchiger Fels: kleine Grate aus verzerrtem Rauschen
      const crag = 1 - Math.abs(noise(wu * 120, wv * 120) * 2 - 1);
      const crumb = fbm(wu * 210, wv * 210, 2) - 0.37;
      // oben deckt der Schnee die Kanten zu
      const patch = (0.45 + noise(u * 22, v * 22) * 1.1) * (1 - smooth(0.55, 0.75, fine[k] / peak) * 0.55);
      result[k] += rock * patch * scale * ((big - 0.6) * 0.0022 + (small - 0.6) * 0.0012 + (crag * crag - 0.4) * 0.0028 + crumb * 0.0022);
    }
  }
  return { height: result, water };
}

/** Normalenbild (RGBA, Zeile 0 = Süden) im Koordinatensystem des Geländes. */
export function normalPixels(height, out) {
  const data = new Uint8Array(out * out * 4);
  for (let y = 0; y < out; y++) {
    for (let x = 0; x < out; x++) {
      const l = height[y * out + Math.max(0, x - 1)], r = height[y * out + Math.min(out - 1, x + 1)];
      const t = height[Math.max(0, y - 1) * out + x], b = height[Math.min(out - 1, y + 1) * out + x];
      const nx = -(r - l) / 2 * (out - 1), nz = -(b - t) / 2 * (out - 1);
      const len = Math.hypot(nx, 1, nz);
      const k = ((out - 1 - y) * out + x) * 4;
      data[k] = (nx / len * 0.5 + 0.5) * 255;
      data[k + 1] = (1 / len * 0.5 + 0.5) * 255;
      data[k + 2] = (nz / len * 0.5 + 0.5) * 255;
      data[k + 3] = 255;
    }
  }
  return data;
}
