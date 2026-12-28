// @ts-check

/**
 * Sichtbares Relief der Alpen samt Passtälern und Passwegen. Reine Darstellung: liest das MapGrid,
 * verändert weder Höhenfeld noch Begehbarkeit.
 *
 * Statt einzelner aufgesetzter Gipfel entsteht eine Höhenfunktion für das ganze Gebirge:
 * sanfter Anstieg vom begehbaren Land, Hauptkamm mit wechselnder Höhe, quer abzweigende Grate
 * mit Tälern dazwischen und je Pass ein Einschnitt, durch den der Weg führt.
 */

import { alpsMeters } from './alpsRelief.js';
import { MAP_BOUNDS, geoToWorld } from './italyGeography.js';
import { PASS_ROADS } from './passRoutes.js';
import { TERRAIN_ID, TERRAIN_META } from './terrainTypes.js';

/** Nördlich davon liegt nur der Alpenbogen (Ätna und Sardinien bleiben, wie sie sind). */
export const ALPINE_MAX_Z = -18;

/** Maßstab der Alpen, Vorbild für jedes Gebirge der Karte: Karteneinheiten je Meter über dem Fuß. */
export const FOOT_M = 300;
export const UNITS_PER_M = 0.0022;
/** Grate und Täler betonen: Abweichung von der näheren Umgebung (Meter -> Karteneinheiten). */
export const ridgeRelief = (local, m) => Math.max(-1.1, Math.min(1.1, local * 0.0042)) * smooth(400, 1100, m);

/** Halbe Breite des ebenen Talbodens um den Weg. */
const FLOOR_HALF = 0.32;
/** Höhe der Passmitte und Auf und Ab des Weges davor und danach. */
const SUMMIT = 3.05;
const ROLL = 0.75;
/** So weit vom Weg entfernt reichen die Kuppen. */
const HILL_REACH = 9;
/** Auflösung der vorberechneten Felder (Welt-Einheiten). */
const STEP = 0.25;
/** So weit (Felder) reichen die Alpenfelder über den Westrand des Kernraums hinaus. */
const WEST_MARGIN = 8;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => {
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

/** Berühmte Gipfel: ragen aus dem Kamm heraus [Länge, Breite, Zuschlag]. */
const PEAKS = [
  [6.86, 45.83, 0.42], [7.87, 45.94, 0.38], [7.66, 45.98, 0.3], [9.9, 46.38, 0.34], [10.54, 46.51, 0.36],
  [12.69, 47.07, 0.36], [7.09, 44.67, 0.32], [7.27, 45.52, 0.26], [8.12, 46.54, 0.3], [11.83, 46.43, 0.24],
].map(([lon, lat, boost]) => [...geoToWorld(lon, lat), boost]);

/** Höhenfaktor: Gipfelgruppen und Sättel statt überall gleich hoch. */
export function peakFactor(x, z) {
  let f = 0.78 + noise(x * 0.23 + 4, z * 0.23) * 0.42 + (noise(x * 0.55, z * 0.55 + 8) - 0.5) * 0.18;
  for (const [px, pz, boost] of PEAKS) f += boost * Math.exp(-((x - px) ** 2 + (z - pz) ** 2) / 1.4);
  return f;
}

/** Eine Lage gerundeter Kämme: 1 auf dem Rücken, 0 in der Rinne. */
function rounded(x, z) {
  const r = 1.18 - Math.sqrt((noise(x, z) * 2 - 1) ** 2 + 0.035);
  return r * r;
}

export class AlpineRelief {
  /**
   * @param {import('./mapGrid.js').MapGrid} grid
   * @param {import('./landRelief.js').LandRelief} land echte Höhen (Alpenform und Vorland)
   */
  constructor(grid, land) {
    this._grid = grid;
    this._land = land;
    this._walk = this._spreadWalkableHeights();
    // Unpassierbares Gebirge und Passwege gibt es nur im Kernraum; westlich ein Streifen offenes Land dazu
    this._x0 = MAP_BOUNDS.CORE_X_0 - WEST_MARGIN;
    this._cols = Math.ceil((MAP_BOUNDS.CORE_COLS + WEST_MARGIN) / STEP);
    this._rows = Math.ceil((ALPINE_MAX_Z - MAP_BOUNDS.CORE_Z_0) / STEP) + 8;
    this._edge = this._distanceToOpenLand();
    /** @type {Array<Array<[number, number]>>} Passwege in Weltkoordinaten */
    this.roads = PASS_ROADS.map((road) =>
      road.map(([c, r]) => /** @type {[number, number]} */ ([c - grid.originX + 0.5, r - grid.originZ + 0.5]))
    );
    this._road = new Float32Array(this._cols * this._rows).fill(99);
    this._floor = new Float32Array(this._cols * this._rows);
    /** 1 im Gebirgsteil des Weges, 0 an den Enden (dort bleibt das Land ruhig) */
    this._inner = new Float32Array(this._cols * this._rows);
    /** 1 südlich des Weges (zur Kamera hin), 0 nördlich und längs */
    this._south = new Float32Array(this._cols * this._rows);
    for (const road of this.roads) this._stampRoad(road);
  }

  /** Höhen des begehbaren Landes weich ins Gebirge hinein fortgesetzt (Ausgangsfläche der Berge). */
  _spreadWalkableHeights() {
    const g = this._grid;
    const top = MAP_BOUNDS.CORE_ROW_0;
    const rows = Math.min(g.rows - top, 60);
    const h = new Float32Array(g.cols * rows);
    const fixed = new Uint8Array(g.cols * rows);
    for (let i = 0; i < h.length; i++) {
      const k = i + top * g.cols;
      const t = g.reliefTerrain[k];
      const land = TERRAIN_META[t].landPassable;
      fixed[i] = t === TERRAIN_ID.MOUNTAIN ? 0 : 1;
      const w = g.gridToWorld(i % g.cols, top + Math.floor(i / g.cols));
      h[i] = land ? this._land.height(w.x, w.z, g.reliefElevation[k]) : t === TERRAIN_ID.MOUNTAIN ? 1.6 : 0.2;
    }
    for (let pass = 0; pass < 60; pass++) {
      for (let r = 1; r < rows - 1; r++) {
        for (let c = 1; c < g.cols - 1; c++) {
          const i = r * g.cols + c;
          if (!fixed[i]) h[i] = (h[i - 1] + h[i + 1] + h[i - g.cols] + h[i + g.cols]) / 4;
        }
      }
    }
    this._walkRows = rows;
    return h;
  }

  _walkHeight(x, z) {
    const g = this._grid;
    const u = Math.max(0, Math.min(g.cols - 1.001, x + g.originX - 0.5));
    const v = Math.max(0, Math.min(this._walkRows - 1.001, z - MAP_BOUNDS.CORE_Z_0 - 0.5));
    const c = Math.floor(u);
    const r = Math.floor(v);
    const i = r * g.cols + c;
    const tx = u - c;
    const top = this._walk[i] * (1 - tx) + this._walk[i + 1] * tx;
    const bottom = this._walk[i + g.cols] * (1 - tx) + this._walk[i + g.cols + 1] * tx;
    return top * (1 - (v - r)) + bottom * (v - r);
  }

  /** Abstand jedes Punktes zum nächsten Feld, das kein Gebirge ist (Zwei-Durchlauf-Näherung). */
  _distanceToOpenLand() {
    const g = this._grid;
    const w = this._cols;
    const h = this._rows;
    const d = new Float32Array(w * h);
    for (let j = 0; j < h; j++) {
      const r = Math.min(g.rows - 1, MAP_BOUNDS.CORE_ROW_0 + Math.floor((j + 0.5) * STEP));
      for (let i = 0; i < w; i++) {
        d[j * w + i] = g.reliefTerrain[r * g.cols + Math.floor((i + 0.5) * STEP + this._x0 + g.originX)] === TERRAIN_ID.MOUNTAIN ? 99 : 0;
      }
    }
    const relax = (k, n, cost) => {
      if (d[n] + cost < d[k]) d[k] = d[n] + cost;
    };
    const diag = STEP * Math.SQRT2;
    for (let j = 1; j < h; j++) {
      for (let i = 1; i < w - 1; i++) {
        const k = j * w + i;
        relax(k, k - 1, STEP);
        relax(k, k - w, STEP);
        relax(k, k - w - 1, diag);
        relax(k, k - w + 1, diag);
      }
    }
    for (let j = h - 2; j >= 0; j--) {
      for (let i = w - 2; i >= 1; i--) {
        const k = j * w + i;
        relax(k, k + 1, STEP);
        relax(k, k + w, STEP);
        relax(k, k + w + 1, diag);
        relax(k, k + w - 1, diag);
      }
    }
    return d;
  }

  /** Bilinear aus einem der vorberechneten Felder. */
  _sample(field, x, z) {
    const u = Math.max(0, Math.min(this._cols - 1.001, (x - this._x0) / STEP - 0.5));
    const v = Math.max(0, Math.min(this._rows - 1.001, (z - MAP_BOUNDS.CORE_Z_0) / STEP - 0.5));
    const c = Math.floor(u);
    const r = Math.floor(v);
    const i = r * this._cols + c;
    const tx = u - c;
    const top = field[i] * (1 - tx) + field[i + 1] * tx;
    const bottom = field[i + this._cols] * (1 - tx) + field[i + this._cols + 1] * tx;
    return top * (1 - (v - r)) + bottom * (v - r);
  }

  /** Trägt Abstand und Talboden-Höhe eines Weges ins Raster ein. */
  _stampRoad(road) {
    const [sx, sz] = road[0];
    const [ex, ez] = road[road.length - 1];
    const from = this._walkHeight(sx, sz);
    const to = this._walkHeight(ex, ez);
    const g = this._grid;
    const reach = Math.ceil(HILL_REACH / STEP);
    let length = 0;
    road.forEach(([x, z], n) => {
      const t = n / (road.length - 1);
      if (n > 0) length += Math.hypot(x - road[n - 1][0], z - road[n - 1][1]);
      // Anstieg zur Passhöhe und wieder hinab, unterwegs kleine Kuppen und Senken
      const inner = smooth(0, 0.14, t) * smooth(0, 0.14, 1 - t);
      const floor = from + (to - from) * t + Math.sin(Math.PI * t) * Math.max(0, SUMMIT - (from + to) / 2)
        + (noise(length * 0.42 + sx, 4.2) - 0.5) * ROLL * inner;
      const ci = Math.floor((x - this._x0) / STEP);
      const cj = Math.floor((z - MAP_BOUNDS.CORE_Z_0) / STEP);
      for (let j = Math.max(0, cj - reach); j <= Math.min(this._rows - 1, cj + reach); j++) {
        for (let i = Math.max(0, ci - reach); i <= Math.min(this._cols - 1, ci + reach); i++) {
          const dist = Math.hypot((i + 0.5) * STEP + this._x0 - x, (j + 0.5) * STEP + MAP_BOUNDS.CORE_Z_0 - z);
          const k = j * this._cols + i;
          if (dist < this._road[k]) {
            this._road[k] = dist;
            this._floor[k] = floor;
            this._inner[k] = inner;
            this._south[k] = clamp01(((j + 0.5) * STEP + MAP_BOUNDS.CORE_Z_0 - z) / (dist || 1) * 1.6);
          }
        }
      }
    });
  }

  /** Abstand zum nächsten Passweg (99 = weit weg). */
  roadDistance(x, z) {
    return z > ALPINE_MAX_Z ? 99 : this._sample(this._road, x, z);
  }

  /** Höhe über dem begehbaren Land, die das Gebirge an dieser Stelle hätte. */
  _rise(x, z, edge) {
    // Gipfel, Täler und Grate kommen fertig geformt aus den erodierten Höhendaten
    const m = alpsMeters(x, z);
    // Grate und Täler betonen: Abweichung von der näheren Umgebung verstärken
    const around = (alpsMeters(x - 0.6, z) + alpsMeters(x + 0.6, z) + alpsMeters(x, z - 0.6) + alpsMeters(x, z + 0.6)) / 4;
    const body = 1 + Math.max(0, m - FOOT_M) * UNITS_PER_M * peakFactor(x, z) + ridgeRelief(m - around, m);
    // Gesperrtes Land bleibt auch dort hügelig, wo die echte Karte flach ist
    const hill = 0.2 + noise(x * 0.8 + 3, z * 0.8) * 0.45;
    const rise = Math.max(hill, body - this._walkHeight(x, z));
    return rise * smooth(0.05, 2.4, edge + (noise(x * 1.1, z * 1.1 + 9) - 0.5));
  }

  /**
   * Sichtbare Höhe an (x, z). `y` ist die Höhe aus der 2D-Karte.
   * @returns {number}
   */
  height(x, z, y) {
    if (z > ALPINE_MAX_Z || y <= 0.12) return y;
    const edge = this._sample(this._edge, x, z);
    const road = this._sample(this._road, x, z);
    // Am Weg ganz formen, sonst bleiben auf den Passfeldern alte Buckel stehen
    const near = edge > 0.01 ? 1 : Math.max(this._nearMountain(x, z), 1 - smooth(1.2, 2.2, road));
    if (near <= 0) return y;
    let h = this._walkHeight(x, z) + (edge > 0.01 ? this._rise(x, z, edge) : 0);
    if (road < 5) {
      const floor = this._sample(this._floor, x, z);
      // Talboden flach, daneben steigen die Hänge unregelmäßig an
      const out = Math.max(0, road - FLOOR_HALF);
      const wall = floor + out * (1.1 + noise(x * 0.9, z * 0.9) * 0.9) + out * out * 0.12;
      h = Math.min(h, wall);
      // Auch wo das Gebirge niedrig ist, fassen Böschungen den Weg ein
      const inner = this._sample(this._inner, x, z);
      const bank = floor + (0.4 + noise(x * 1.1 + 31, z * 1.1) * 0.6) * smooth(FLOOR_HALF, 1.1, road);
      h += Math.max(0, bank - h) * (1 - smooth(1.4, 2.8, road)) * inner;
      h += (floor - h) * (1 - smooth(FLOOR_HALF, FLOOR_HALF + 0.45, road));
    }
    if (road < HILL_REACH) {
      h += this._knolls(x, z, road, h) * 0.45 * this._sample(this._inner, x, z) * smooth(0, 1.2, edge);
      // Zur Kamera hin niedrig halten, damit die Hänge Weg und Truppen nicht verdecken
      const front = this._sample(this._south, x, z) * (1 - smooth(3, 5.5, road));
      const limit = this._sample(this._floor, x, z) + 0.12 + road * 0.26 + noise(x * 1.3, z * 1.3) * 0.45;
      if (front > 0 && h > limit) h += (limit - h) * front;
    }
    // Zur Küste hin auslaufen
    const coast = smooth(0.12, 0.7, y);
    return y + (Math.max(0.2, h) - y) * near * coast;
  }

  /**
   * Nimmt den Graten die Sägezähne und Nadelspitzen: Hohe Ecken rücken zum Mittel ihrer Nachbarn.
   * Nur tief im Gebirge (dort ist alles fein geteilt, es klafft nichts) und abseits der Wege.
   */
  _smoothCrests(pos) {
    const ids = new Map();
    const of = new Int32Array(pos.length / 3);
    const spots = [];
    for (let i = 0; i < pos.length; i += 3) {
      const key = Math.round(pos[i] * 100) * 100000 + Math.round(pos[i + 2] * 100);
      let id = ids.get(key);
      if (id === undefined) {
        ids.set(key, (id = spots.length));
        spots.push({ x: pos[i], y: pos[i + 1], z: pos[i + 2], sum: 0, count: 0, top: -9, weight: 0 });
      }
      of[i / 3] = id;
    }
    for (const s of spots) {
      if (s.z > ALPINE_MAX_Z) continue;
      s.weight = smooth(3.2, 4.2, s.y) * smooth(1, 1.6, this._sample(this._edge, s.x, s.z))
        * smooth(1.2, 2, this._sample(this._road, s.x, s.z));
    }
    // Nur die Dreiecke an zu glättenden Ecken durchgehen (kürzere Ladezeit)
    const near = [];
    for (let t = 0; t < of.length; t += 3) {
      if (spots[of[t]].weight || spots[of[t + 1]].weight || spots[of[t + 2]].weight) near.push(t);
    }
    for (let pass = 0; pass < 4; pass++) {
      for (const s of spots) {
        s.sum = s.count = 0;
        s.top = -9;
      }
      for (const t of near) {
        for (let k = 0; k < 3; k++) {
          const s = spots[of[t + k]];
          for (const n of [spots[of[t + ((k + 1) % 3)]], spots[of[t + ((k + 2) % 3)]]]) {
            s.sum += n.y;
            s.count++;
            s.top = Math.max(s.top, n.y);
          }
        }
      }
      for (const s of spots) {
        if (!s.weight || !s.count) continue;
        s.y += (s.sum / s.count - s.y) * 0.55 * s.weight;
        // Keine Nadel überragt ihre Nachbarschaft
        s.y += (Math.min(s.y, s.top + 0.08) - s.y) * s.weight;
      }
    }
    for (let i = 0; i < of.length; i++) pos[i * 3 + 1] = spots[of[i]].y;
  }

  /** Kuppen, Mulden und Felsrippen bis weit neben den Weg; auf dem Weg selbst 0. */
  _knolls(x, z, road, h) {
    const beside = smooth(0.55, 1.5, road) * (1 - smooth(HILL_REACH - 2.5, HILL_REACH, road));
    if (beside <= 0) return 0;
    // Verzogene Koordinaten: Grate verzweigen sich, statt als runde Buckel dazustehen
    const wx = x + (noise(x * 0.9 + 61, z * 0.9) - 0.5) * 1.3;
    const wz = z + (noise(x * 0.9, z * 0.9 + 47) - 0.5) * 1.3;
    const crest = rounded(wx * 0.62 + 7, wz * 0.62 + 23);
    const spur = rounded(wx * 1.35 + 31, wz * 1.35 + 5);
    // Seitenrücken sitzen vor allem an den Kämmen, die Rinnen bleiben ruhig
    const add = (crest * 1.15 + spur * (0.2 + crest) * 0.4 - 0.5) * beside;
    // Unter der Schneegrenze bleiben
    return add > 0 ? add * (1 - smooth(3.6, 4.9, h)) : add;
  }

  /** 1 direkt am Gebirge, 0 ab 1,5 Einheiten Abstand. */
  _nearMountain(x, z) {
    const g = this._grid;
    let best = 1.5;
    const col = Math.floor(x + g.originX);
    const row = Math.floor(z + g.originZ);
    for (let r = row - 2; r <= row + 2; r++) {
      for (let c = col - 2; c <= col + 2; c++) {
        if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) continue;
        if (g.reliefTerrain[r * g.cols + c] !== TERRAIN_ID.MOUNTAIN) continue;
        const dx = Math.max(0, Math.abs(x + g.originX - c - 0.5) - 0.5);
        const dz = Math.max(0, Math.abs(z + g.originZ - r - 0.5) - 0.5);
        best = Math.min(best, Math.hypot(dx, dz));
      }
    }
    return 1 - smooth(0, 1.5, best);
  }

  /**
   * Teilt die Dreiecke am Gebirge nochmals in vier (feinere Grate, kein Kanten-Look) und hebt sie.
   * @param {ArrayLike<number>} positions nicht-indizierte Dreiecke
   * @param {ArrayLike<number>} colors eine Farbe je Ecke
   * @param {(x: number, z: number, y: number) => number} [after] letzte Formung je Punkt (Flusstäler)
   * @returns {{ positions: number[], colors: number[] }}
   */
  shape(positions, colors, after = (x, z, y) => y) {
    const outPos = [];
    const outCol = [];
    // Gemeinsame Ecken nur einmal rechnen
    const seen = new Map();
    const heightAt = (x, y, z) => {
      const key = Math.round(x * 100) * 100000 + Math.round(z * 100);
      let h = seen.get(key);
      if (h === undefined) seen.set(key, (h = after(x, z, this.height(x, z, y))));
      return h;
    };
    const emit = (p) => {
      outPos.push(p[0], p[1], p[2]);
      outCol.push(p[3], p[4], p[5]);
    };
    // Fein wird nur im Berg und am Weg. Die Regel hängt allein an der Kantenmitte, damit beide
    // Nachbarn gleich entscheiden und keine Spalten klaffen.
    const fine = (p) => p[2] <= ALPINE_MAX_Z
      && (this._sample(this._edge, p[0], p[2]) > 0.9 || this._sample(this._road, p[0], p[2]) < 3.2);
    const raised = (p) => [p[0], heightAt(p[0], p[1], p[2]), p[2], p[3], p[4], p[5]];
    const mid = (p, q) => p.map((v, n) => (v + q[n]) / 2);
    for (let i = 0; i < positions.length; i += 9) {
      const tri = [0, 3, 6].map((k) => [0, 1, 2, 3, 4, 5].map((c) => (c < 3 ? positions : colors)[i + k + (c % 3)]));
      const [a, b, c] = tri;
      const [A, B, C] = tri.map(raised);
      if (a[2] > ALPINE_MAX_Z) {
        [A, B, C].forEach(emit);
        continue;
      }
      const mids = [mid(a, b), mid(b, c), mid(c, a)];
      const split = mids.map(fine);
      if (!split.some(Boolean)) {
        [A, B, C].forEach(emit);
        continue;
      }
      // Ungeteilte Kanten bleiben gerade
      const [AB, BC, CA] = [[A, B], [B, C], [C, A]].map(([P, Q], n) => (split[n] ? raised(mids[n]) : mid(P, Q)));
      for (const p of [A, AB, CA, AB, B, BC, CA, BC, C, AB, BC, CA]) emit(p);
    }
    this._smoothCrests(outPos);
    return { positions: outPos, colors: outCol };
  }
}
