// @ts-check

/**
 * Sichtbares Gebirge nach echten Höhendaten. Reine Darstellung: liest das MapGrid, verändert weder
 * Höhenfeld noch Begehbarkeit. Wo die vereinfachte Spielküste von der echten abweicht, läuft es aus.
 *
 * Alle Gebirge folgen dem Maßstab der Alpen (alpineRelief.js) und kommen erodiert aus mountainData.js
 * (assets/karte/hoehenkarte.json). Nur das Vorland der Alpen behält sein eigenes, abgestimmtes Relief
 * (reliefData.js, apennineData.js), damit Alpen und Pässe unverändert bleiben.
 */

import { APENNINE_BASE64, APENNINE_SIZE, APENNINE_STEP, APENNINE_UNIT_M, APENNINE_X0, APENNINE_Z0 } from './apennineData.js';
import { RELIEF_BASE64, RELIEF_COLS, RELIEF_ROWS, RELIEF_STEP, RELIEF_UNIT_M } from './reliefData.js';
import { ALPINE_MAX_Z, FOOT_M, UNITS_PER_M, peakFactor, ridgeRelief } from './alpineRelief.js';
import { MOUNTAIN_BASE64, MOUNTAIN_COLS, MOUNTAIN_ROWS, MOUNTAIN_STEP, MOUNTAIN_UNIT_M } from './mountainData.js';
import { ATLAS_X, MAP_BOUNDS, MOUNTAIN_RANGES, desertEdge, isDesertAt } from './italyGeography.js';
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

/** 0 in Italien, 1 auf der erweiterten Karte: Dort stehen die Berge in voller Höhe (wie OUTER_GLSL im Boden-Shader). */
const outer = (x, z) => Math.max(smooth(48, 66, x), 1 - smooth(-78, -60, x), smooth(62, 70, -z));

/** Um so viel höher als in den Alpen liegen Wald-, Fels- und Schneegrenze (wie im Boden-Shader). */
export const warmShift = (x, z) => 0.55 + 0.5 * outer(x, z);

/** Weicher Wüstenrand (0..1) zu isDesertAt, damit das Gelände dort keine Stufe bekommt. */
export const dryness = (x, z) => (x < ATLAS_X
  ? smooth(-3.5, 3.5, z - desertEdge(x))
  : Math.max(smooth(40, 47, z) * (1 - smooth(-11, -5, x)), smooth(80, 87, z)));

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
    const peaks = Float32Array.from(atob(MOUNTAIN_BASE64), (c) => c.charCodeAt(0) * MOUNTAIN_UNIT_M);
    /** Leicht gerundet, damit die 16-m-Stufen und einzelne Spitzen verschwinden */
    this._peaks = this._blur(peaks, 1, MOUNTAIN_COLS, MOUNTAIN_ROWS);
    this._around = this._blur(peaks, 3, MOUNTAIN_COLS, MOUNTAIN_ROWS);
    this._region = this._blur(this._around, 6, MOUNTAIN_COLS, MOUNTAIN_ROWS);
    this._alps = this._distanceToAlps();
    this._roads = PASS_ROADS.flat().map(([c, r]) => [c - grid.originX + 0.5, r - grid.originZ + 0.5]);
    this._flat = grid.getAllCities().map((c) => [c.x, c.z]);
    for (const p of grid.getAllPorts()) this._flat.push([p.x, p.z]);
    /** Bauplatz je Stadt: eben auf der Höhe des Umlands statt in einem Loch */
    this._sites = grid.getAllCities().map((c) => ({
      x: c.x,
      z: c.z,
      y: 0.75 + this._lift(this._sampleMap(this._region, c.x, c.z), c.x, c.z) * smooth(0.6, 3, this.coast(c.x, c.z)),
    }));
  }

  /** Abstand jedes Feldes zum gesperrten Alpenblock (Zwei-Durchlauf-Näherung). */
  _distanceToAlps() {
    const g = this._grid;
    const d = new Float32Array(g.cols * g.rows).fill(999);
    const lastRow = ALPINE_MAX_Z + g.originZ;
    for (let i = 0; i < g.cols * lastRow; i++) if (g.reliefTerrain[i] === TERRAIN_ID.MOUNTAIN) d[i] = 0;
    const relax = (i, n, cost) => {
      if (d[n] + cost < d[i]) d[i] = d[n] + cost;
    };
    for (const dir of [1, -1]) {
      for (let n = 0; n < d.length; n++) {
        const i = dir > 0 ? n : d.length - 1 - n;
        const c = i % g.cols;
        const r = (i - c) / g.cols;
        const side = c - dir;
        const back = r - dir;
        const hasSide = side >= 0 && side < g.cols;
        if (hasSide) relax(i, i - dir, 1);
        if (back < 0 || back >= g.rows) continue;
        relax(i, i - dir * g.cols, 1);
        if (hasSide) relax(i, i - dir * g.cols - dir, Math.SQRT2);
        if (c + dir >= 0 && c + dir < g.cols) relax(i, i - dir * g.cols + dir, Math.SQRT2);
      }
    }
    return d;
  }

  /** 1 im Vorland der Alpen (altes Relief, endet am Westrand des Kernraums), 0 überall sonst (Höhenkarte). */
  foreland(x, z) {
    return (1 - smooth(4, 13, this._sampleCells(this._alps, x, z))) * smooth(MAP_BOUNDS.CORE_X_0, MAP_BOUNDS.CORE_X_0 + 5, x);
  }

  /** Höhe über dem Fuß im Maßstab der Alpen; Italien gedämpfter, damit es gut bespielbar bleibt. */
  _lift(m, x, z) {
    const green = 0.6 + 0.4 * outer(x, z);
    const scale = green + (0.5 - green) * dryness(x, z);
    // Sanfter Einstieg statt Kante am Fuß
    const over = Math.max(0, m - 80);
    return ((over * over) / (over + (FOOT_M - 80))) * UNITS_PER_M * scale;
  }

  /** Bilinear aus einem Feld der Gebirgskarte (Meter). */
  _sampleMap(field, x, z) {
    const u = Math.max(0, Math.min(MOUNTAIN_COLS - 1.001, (x + this._grid.originX) / MOUNTAIN_STEP - 0.5));
    const v = Math.max(0, Math.min(MOUNTAIN_ROWS - 1.001, (z + this._grid.originZ) / MOUNTAIN_STEP - 0.5));
    const c = Math.floor(u);
    const r = Math.floor(v);
    const i = r * MOUNTAIN_COLS + c;
    const top = field[i] + (field[i + 1] - field[i]) * (u - c);
    const bottom = field[i + MOUNTAIN_COLS] + (field[i + MOUNTAIN_COLS + 1] - field[i + MOUNTAIN_COLS]) * (u - c);
    return top + (bottom - top) * (v - r);
  }

  /** Echte Höhe und Lage zur Umgebung (Rücken +, Tal −) in Metern, außerhalb des Alpenvorlands. */
  terrain(x, z) {
    const m = this._sampleMap(this._peaks, x, z);
    return { m, local: m - this._sampleMap(this._around, x, z) };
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

  _sample(field, x, z) {
    const east = (x - MAP_BOUNDS.CORE_X_0) / RELIEF_STEP - 0.5;
    const south = (z - MAP_BOUNDS.CORE_Z_0) / RELIEF_STEP - 0.5;
    const u = Math.max(0, Math.min(RELIEF_COLS - 1.001, east));
    const v = Math.max(0, Math.min(RELIEF_ROWS - 1.001, south));
    const c = Math.floor(u);
    const r = Math.floor(v);
    const i = r * RELIEF_COLS + c;
    const tx = u - c;
    const top = field[i] * (1 - tx) + field[i + 1] * tx;
    const bottom = field[i + RELIEF_COLS] * (1 - tx) + field[i + RELIEF_COLS + 1] * tx;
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
    w *= smooth(0.2, 2.6, this.coast(x, z));
    for (const [cx, cz] of this._flat) {
      const d = (x - cx) ** 2 + (z - cz) ** 2;
      if (d < 16) w *= 0.12 + 0.88 * smooth(1.5, 4, Math.sqrt(d));
    }
    if (w <= 0) return 0;
    // Passwege gibt es nur in den Alpen
    if (z < -18 && x < 60 && x > MAP_BOUNDS.CORE_X_0 - 4) {
      let road = 25;
      for (const [rx, rz] of this._roads) road = Math.min(road, (x - rx) ** 2 + (z - rz) ** 2);
      w *= smooth(1.2, 3.5, Math.sqrt(road));
    }
    return w;
  }

  /** Küstenabstand, weich zwischen den Kachelmitten. */
  coast(x, z) {
    return this._sampleCells(this._grid.coastDistance, x, z);
  }

  /** Bilinear zwischen den Feldmitten der Karte. */
  _sampleCells(f, x, z) {
    const g = this._grid;
    const u = Math.max(0, Math.min(g.cols - 1.001, x + g.originX - 0.5));
    const v = Math.max(0, Math.min(g.rows - 1.001, z + g.originZ - 0.5));
    const c = Math.floor(u);
    const r = Math.floor(v);
    const i = r * g.cols + c;
    const top = f[i] + (f[i + 1] - f[i]) * (u - c);
    const bottom = f[i + g.cols] + (f[i + g.cols + 1] - f[i + g.cols]) * (u - c);
    return top + (bottom - top) * (v - r);
  }

  /**
   * Sichtbare Höhe an (x, z) außerhalb des Alpenblocks; `y` ist die Höhe aus der 2D-Karte.
   * @returns {number}
   */
  height(x, z, y) {
    if (y < 0.8) y = this._shoreline(x, z, y);
    if (y <= 0.12) return y;
    const old = this.foreland(x, z);
    if (old >= 1) return this._shoreCap(x, z, this._forelandHeight(x, z, y));
    const own = this._mountainHeight(x, z, y);
    return this._shoreCap(x, z, old > 0 ? own + (this._forelandHeight(x, z, y) - own) * old : own);
  }

  /**
   * Uferlinie: aus geraden Feldkanten werden kleine Buchten und Landzungen. Die Feldmitten halten
   * sich an die 2D-Karte: Land bleibt trocken (auch einzelne Inselfelder), Meer bleibt Meer.
   */
  _shoreline(x, z, y) {
    const coast = this.coast(x, z);
    if (coast < -1.5 || coast > 1.5) return y;
    const g = this._grid;
    let keep = smooth(-0.9, -0.2, coast) * (1 - smooth(0.7, 1.3, coast)) * smooth(1, 2, g.edgeDistance(x, z));
    // Städte und Häfen behalten ihr Ufer
    for (const [cx, cz] of this._flat) {
      const d = (x - cx) ** 2 + (z - cz) ** 2;
      if (d < 9) keep *= smooth(1.8, 3, Math.sqrt(d));
    }
    y += keep * ((noise(x * 0.45 + 5.3, z * 0.45 + 2.9) - 0.5) * 0.7 + (noise(x * 1.1 + 40.7, z * 1.1 + 13.1) - 0.5) * 0.4);
    const u = x + g.originX;
    const v = z + g.originZ;
    const c = Math.max(0, Math.min(g.cols - 1, Math.floor(u)));
    const r = Math.max(0, Math.min(g.rows - 1, Math.floor(v)));
    // Land (+1) und Meer (−1) gleichberechtigt gemischt: Null ist eine runde Linie zwischen den
    // Feldern. So bleibt auch eine Kerbe von einem Feld offen, statt als Loch im Sand zu enden.
    let sum = 0;
    let total = 0;
    for (let j = Math.max(0, r - 1); j <= Math.min(g.rows - 1, r + 1); j++) {
      for (let i = Math.max(0, c - 1); i <= Math.min(g.cols - 1, c + 1); i++) {
        const k = 1 - smooth(0, 1.2, Math.hypot(u - i - 0.5, v - j - 0.5));
        sum += g.coastDistance[j * g.cols + i] > 0 ? k : -k;
        total += k;
      }
    }
    const side = sum / total;
    // Um diese Linie bleibt etwas Spiel für Buchten und Landzungen
    const low = g.waterSurfaceY - 0.1 + 0.42 * side;
    // Am Ufer erst flach, dahinter steiler: so läuft der Strand auch um Ecken durch
    const high = g.waterSurfaceY + 0.08 + 0.3 * side + 0.64 * Math.max(0, side) ** 3;
    return Math.max(low, Math.min(high, y));
  }

  /** Hinter dem Strand erst ein flacher Uferstreifen, dann begrenzter Anstieg. */
  _shoreCap(x, z, h) {
    const coast = this.coast(x, z);
    if (coast > 6 || h < 0.3) return h;
    const cap = 0.33 + 0.13 * Math.max(0, coast) + 0.75 * Math.max(0, coast - 0.9) + 0.35 * Math.max(0, coast - 1.7);
    // Weiches Minimum, damit keine Kante entsteht
    const mix = Math.max(0, 0.5 - Math.abs(h - cap));
    const soft = Math.min(h, cap) - mix * mix * 0.5;
    // Wüstenklippen und Ätna erst hinter dem Strand, sonst stürzt er steil ins Meer
    const free = Math.max(smooth(0.6, 1, dryness(x, z)), smooth(0, 0.35, this.etna(x, z))) * smooth(0.9, 2.4, coast);
    return h + (Math.max(0.3, soft) - h) * (1 - free);
  }

  /** Gebirge aus der Höhenkarte im Maßstab der Alpen. */
  _mountainHeight(x, z, y) {
    const coast = this.coast(x, z);
    const w = smooth(0.6, 3.2, this._grid.edgeDistance(x, z)) * smooth(0.2, 3.4, coast);
    if (w <= 0) return y;
    const { m, local } = this.terrain(x, z);
    const dry = dryness(x, z);
    const rise = this._lift(m, x, z) * (0.35 + 0.65 * peakFactor(x, z)) + ridgeRelief(local * 1.4, m) * (1 - 0.6 * dry);
    // In der Wüste tragen die Dünen und Klippen der 2D-Karte das Relief, sonst nur eine ruhige Grundfläche
    const ground = Math.min(y, 0.55 + Math.min(y, 1.5) * 0.18);
    let h = Math.max(0.3, ground + (y - ground) * dry + rise);
    // Gesperrte Berge (Gennargentu) bleiben auch sichtbar Berge
    const g = this._grid;
    const i = Math.floor(z + g.originZ) * g.cols + Math.floor(x + g.originX);
    if (g.reliefTerrain[i] === TERRAIN_ID.MOUNTAIN && z > ALPINE_MAX_Z) h = Math.max(h, 1.5 + (y - 1.5) * 0.5);
    h = y + (h - y) * w;
    for (const s of this._sites) {
      const d = (x - s.x) ** 2 + (z - s.z) ** 2;
      if (d < 20) h += (s.y - h) * (1 - smooth(1.4, 4.4, Math.sqrt(d))) * 0.94 * smooth(0.1, 1.2, coast);
    }
    // Ätna: ein großer, einzeln stehender Kegel (ohne Krater), knapp an der Ostküste
    const cone = this.etna(x, z);
    return cone > 0 ? Math.max(h, 0.7 + 3.9 * cone ** 1.5 * smooth(-0.2, 1.1, coast)) : h;
  }

  /** Bisheriges Relief, abgestimmt auf Fuß und Pässe der Alpen. */
  _forelandHeight(x, z, y) {
    const w = this.weight(x, z);
    if (w <= 0) return y;
    // Südlich der Alpen sanfte Hügel: flacher, breiter, ohne Spitzen (1 = Apennin und Inseln)
    const south = 1 - smooth(27, 33, -z + 14 * smooth(36, 46, -x));
    const { e: sharp, local } = this.meters(x, z, this._soft);
    const e = south > 0 ? sharp + (this.meters(x, z, this._avg).e - sharp) * south : sharp;
    const high = smooth(220, 1100, e);
    // Grundfläche ohne die alten runden Hügelflecken der 2D-Karte
    let h = Math.min(y, 0.55 + Math.min(y, 1.5) * (0.25 - 0.13 * south)) + Math.max(0, e - 120) * (0.0013 - 0.0007 * south);
    // Rücken und Täler herausarbeiten
    h += Math.max(-0.4, Math.min(0.45, local * 0.001)) * smooth(100, 500, e) * (1 - 0.8 * south);
    h += (ridgeNoise(x * 0.7 + 3, z * 0.7) - 0.45) * 0.45 * high * (1 - 0.9 * south);
    // Apennin: durchgehender, bewusst flacher Kamm mit Seitentälern
    h += this.apennine(x, z) * (0.0015 - 0.0007 * south);
    return y + (Math.max(0.3, h) - y) * w;
  }

  /** 1 am Ätna-Gipfel, 0 ab 3,2 Einheiten Abstand. */
  etna(x, z) {
    const d = Math.hypot(x - this._etna[0], z - this._etna[1]);
    return d < 3.2 ? 1 - d / 3.2 : 0;
  }
}
