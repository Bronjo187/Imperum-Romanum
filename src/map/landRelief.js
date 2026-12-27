// @ts-check

/**
 * Sichtbares Gebirge nach echten Höhendaten (reliefData.js). Reine Darstellung: liest das MapGrid,
 * verändert weder Höhenfeld noch Begehbarkeit. Die Zuordnung ist die Umkehrung von geoToWorld,
 * also ohne Verzerrung; wo die vereinfachte Spielküste von der echten abweicht, läuft das Relief aus.
 */

import { APENNINE_BASE64, APENNINE_SIZE, APENNINE_STEP, APENNINE_UNIT_M, APENNINE_X0, APENNINE_Z0 } from './apennineData.js';
import { RELIEF_BASE64, RELIEF_COLS, RELIEF_ROWS, RELIEF_STEP, RELIEF_UNIT_M } from './reliefData.js';
import { FRONTIER_COLS, FRONTIER_RELIEF_BASE64, FRONTIER_ROWS, FRONTIER_STEP, FRONTIER_UNIT_M } from './frontierData.js';
import { MOUNTAIN_RANGES, isDesertAt } from './italyGeography.js';
import { PASS_ROADS } from './passRoutes.js';
import { TERRAIN_ID } from './terrainTypes.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

const hash = (x, z) => {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
};

function noise(x, z) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  let tx = x - x0;
  let tz = z - z0;
  tx = tx * tx * (3 - 2 * tx);
  tz = tz * tz * (3 - 2 * tz);
  const a = hash(x0, z0) + (hash(x0 + 1, z0) - hash(x0, z0)) * tx;
  const b = hash(x0, z0 + 1) + (hash(x0 + 1, z0 + 1) - hash(x0, z0 + 1)) * tx;
  return a + (b - a) * tz;
}

/** Leicht gerundete Kämme (1 oben, 0 in der Rinne), zwei Größen gegeneinander gedreht. */
export function ridgeNoise(x, z) {
  const one = (u, v) => 1 - Math.sqrt((noise(u, v) * 2 - 1) ** 2 + 0.02);
  const a = one(x, z) ** 2;
  return a * 0.7 + one(x * 1.7 - z * 1.3 + 9.2, x * 1.3 + z * 1.7 + 4.1) ** 2 * 0.3 * (0.4 + a);
}

export class LandRelief {
  /** @param {import('./mapGrid.js').MapGrid} grid */
  constructor(grid) {
    this._grid = grid;
    const [a, b] = MOUNTAIN_RANGES.find((r) => r.id === 'etna').points;
    this._etna = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const raw = atob(RELIEF_BASE64);
    this._m = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) this._m[i] = raw.charCodeAt(i) * RELIEF_UNIT_M;
    const chain = atob(APENNINE_BASE64);
    this._chain = new Float32Array(chain.length);
    for (let i = 0; i < chain.length; i++) this._chain[i] = chain.charCodeAt(i) * APENNINE_UNIT_M;
    // Weichzeichnen: ein sanfter Rücken statt spitzer Grate
    this._chain = this._blur(this._chain, 3, APENNINE_SIZE, APENNINE_SIZE);
    /** Leicht gerundet: das Netz ist zu grob für jede einzelne Spitze */
    this._soft = this._blur(this._m, 1);
    /** Mittlere Umgebungshöhe: Unterschied dazu = Rücken (+) oder Tal (−). */
    this._avg = this._blur(this._m, 4);
    // Erweiterte Karte: gröberes Raster über die ganze Fläche, gilt außerhalb des Kernraums
    const far = Float32Array.from(atob(FRONTIER_RELIEF_BASE64), (c) => c.charCodeAt(0) * FRONTIER_UNIT_M);
    this._far = new Map([
      [this._m, far],
      [this._soft, far],
      [this._avg, this._blur(far, 2, FRONTIER_COLS, FRONTIER_ROWS)],
    ]);
    this._roads = PASS_ROADS.flat().map(([c, r]) => [c - grid.originX + 0.5, r - grid.originZ + 0.5]);
    this._flat = grid.getAllCities().map((c) => [c.x, c.z]);
    for (const p of grid.getAllPorts()) this._flat.push([p.x, p.z]);
  }

  /** Gleitendes Mittel in beide Richtungen (Radius in Rasterpunkten). */
  _blur(src, r, w = RELIEF_COLS, h = RELIEF_ROWS) {
    const tmp = new Float32Array(src.length);
    const out = new Float32Array(src.length);
    const pass = (from, to, count, lines, step, lineStep) => {
      for (let l = 0; l < lines; l++) {
        for (let i = 0; i < count; i++) {
          let sum = 0;
          for (let k = -r; k <= r; k++) sum += from[l * lineStep + Math.max(0, Math.min(count - 1, i + k)) * step];
          to[l * lineStep + i * step] = sum / (r * 2 + 1);
        }
      }
    };
    pass(src, tmp, w, h, 1, w);
    pass(tmp, out, h, w, w, 1);
    return out;
  }

  _sample(core, x, z) {
    const east = (x + this._grid.originX) / RELIEF_STEP - 0.5;
    const south = (z + this._grid.originZ) / RELIEF_STEP - 0.5;
    const far = this._far && (east > RELIEF_COLS - 1.001 || south > RELIEF_ROWS - 1.001);
    const field = far ? this._far.get(core) : core;
    const cols = far ? FRONTIER_COLS : RELIEF_COLS;
    const rows = far ? FRONTIER_ROWS : RELIEF_ROWS;
    const step = far ? FRONTIER_STEP : RELIEF_STEP;
    const u = Math.max(0, Math.min(cols - 1.001, (x + this._grid.originX) / step - 0.5));
    const v = Math.max(0, Math.min(rows - 1.001, (z + this._grid.originZ) / step - 0.5));
    const c = Math.floor(u);
    const r = Math.floor(v);
    const i = r * cols + c;
    const tx = u - c;
    const top = field[i] * (1 - tx) + field[i + 1] * tx;
    const bottom = field[i + cols] * (1 - tx) + field[i + cols + 1] * tx;
    return top * (1 - (v - r)) + bottom * (v - r);
  }

  /** Echte Höhe in Metern und Abweichung von der Umgebung. */
  meters(x, z, field = this._m) {
    // Leicht verzogen, damit das 2,5-km-Raster nicht als glatte Flecken durchscheint
    const wx = x + (noise(x * 2.1, z * 2.1 + 5) - 0.5) * 0.3;
    const wz = z + (noise(x * 2.1 + 17, z * 2.1) - 0.5) * 0.3;
    const e = this._sample(field, wx, wz);
    return { e, local: e - this._sample(this._avg, wx, wz) };
  }

  /** Zusätzliche Höhe des Apennin-Kamms in Metern (vorberechnet, scripts/bake-apennine.mjs). */
  apennine(x, z) {
    const u = (x - APENNINE_X0) / APENNINE_STEP;
    const v = (z - APENNINE_Z0) / APENNINE_STEP;
    if (u < 0 || v < 0 || u >= APENNINE_SIZE - 1 || v >= APENNINE_SIZE - 1) return 0;
    const c = Math.floor(u);
    const r = Math.floor(v);
    const i = r * APENNINE_SIZE + c;
    const f = this._chain;
    const top = f[i] + (f[i + 1] - f[i]) * (u - c);
    const bottom = f[i + APENNINE_SIZE] + (f[i + APENNINE_SIZE + 1] - f[i + APENNINE_SIZE]) * (u - c);
    return top + (bottom - top) * (v - r);
  }

  /** 0 an Küste, Kartenrand, Städten und Pässen, 1 wo das Relief voll wirkt. */
  weight(x, z) {
    const g = this._grid;
    if (isDesertAt(x, z)) return 0;
    let w = smooth(0.6, 3.2, g.edgeDistance(x, z));
    if (w <= 0) return 0;
    w *= smooth(0.15, 1.7, this._coast(x, z));
    for (const [cx, cz] of this._flat) {
      const d = (x - cx) ** 2 + (z - cz) ** 2;
      if (d < 16) w *= 0.12 + 0.88 * smooth(1.5, 4, Math.sqrt(d));
    }
    if (w <= 0) return 0;
    // Passwege gibt es nur in den Alpen
    if (z < -18 && x < 60) {
      let road = 25;
      for (const [rx, rz] of this._roads) road = Math.min(road, (x - rx) ** 2 + (z - rz) ** 2);
      w *= smooth(1.2, 3.5, Math.sqrt(road));
    }
    return w;
  }

  /** Küstenabstand, weich zwischen den Kachelmitten. */
  _coast(x, z) {
    const g = this._grid;
    const u = Math.max(0, Math.min(g.cols - 1.001, x + g.originX - 0.5));
    const v = Math.max(0, Math.min(g.rows - 1.001, z + g.originZ - 0.5));
    const c = Math.floor(u);
    const r = Math.floor(v);
    const i = r * g.cols + c;
    const f = g.coastDistance;
    const top = f[i] + (f[i + 1] - f[i]) * (u - c);
    const bottom = f[i + g.cols] + (f[i + g.cols + 1] - f[i + g.cols]) * (u - c);
    return top + (bottom - top) * (v - r);
  }

  /**
   * Sichtbare Höhe an (x, z) außerhalb des Alpenblocks; `y` ist die Höhe aus der 2D-Karte.
   * @returns {number}
   */
  height(x, z, y) {
    if (y <= 0.12) return y;
    const w = this.weight(x, z);
    if (w <= 0) return y;
    // Südlich der Alpen sanfte Hügel: flacher, breiter, ohne Spitzen (1 = Apennin und Inseln)
    // Balkan und Kleinasien sind schroffer als der Apennin
    const south = (1 - smooth(27, 33, -z + 14 * smooth(36, 46, -x))) * (1 - 0.6 * smooth(48, 66, x));
    const { e: sharp, local } = this.meters(x, z, this._soft);
    const e = south > 0 ? sharp + (this.meters(x, z, this._avg).e - sharp) * south : sharp;
    const high = smooth(220, 1100, e);
    // Grundfläche ohne die alten runden Hügelflecken der 2D-Karte
    let h = Math.min(y, 0.55 + Math.min(y, 1.5) * (0.25 - 0.13 * south)) + Math.max(0, e - 120) * (0.0013 - 0.0007 * south);
    // Rücken und Täler herausarbeiten
    h += Math.max(-0.4, Math.min(0.45, local * 0.001)) * smooth(100, 500, e) * (1 - 0.8 * south);
    h += (ridgeNoise(x * 0.7 + 3, z * 0.7) - 0.45) * 0.45 * high * (1 - 0.9 * south);
    // Gesperrte Berge (Ätna, Gennargentu) bleiben auch sichtbar Berge
    const g = this._grid;
    const i = Math.floor(z + g.originZ) * g.cols + Math.floor(x + g.originX);
    if (g.reliefTerrain[i] === TERRAIN_ID.MOUNTAIN && z > -18) h = Math.max(h, 1.5 + (y - 1.5) * 0.5);
    // Apennin: durchgehender, bewusst flacher Kamm mit Seitentälern
    h += this.apennine(x, z) * (0.0015 - 0.0007 * south);
    h = y + (Math.max(0.3, h) - y) * w;
    // Ätna: ein großer, einzeln stehender Kegel (ohne Krater), knapp an der Ostküste
    const cone = this.etna(x, z);
    if (cone > 0) h = Math.max(h, 0.7 + 3.9 * cone ** 1.5 * smooth(-0.2, 1.1, this._coast(x, z)));
    return h;
  }

  /** 1 am Ätna-Gipfel, 0 ab 3,2 Einheiten Abstand. */
  etna(x, z) {
    const d = Math.hypot(x - this._etna[0], z - this._etna[1]);
    return d < 3.2 ? 1 - d / 3.2 : 0;
  }
}
