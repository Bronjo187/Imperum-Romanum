// @ts-check

/**
 * Landschaftsschema: Woher der Boden seine Farbe hat. Reine Darstellung, die 2D-Logik bleibt.
 *
 * Fünf Schritte, jeder mit einem Grund in der Landschaft statt aus Zufallsflecken:
 *  1. Klima   großräumig feucht bis trocken (Galicien saftig, Meseta strohig)
 *  2. Höhe    Tiefland -> Hügel -> Hochland, Täler satter, Rücken blasser
 *  3. Wasser  grüne Aue entlang von Flüssen und Seen, breiter an großen Flüssen
 *  4. Wald    an feuchten Hängen und im Hügelland, dunkler Waldboden unter den Bäumen
 *  5. Mensch  Äcker auf flachem, gutem Boden: um Städte, an Flüssen, in den Kornkammern;
 *             im Trockenen davor Olivenhaine, weiter draußen lichte Baumweiden
 *
 * Rauschen franst nur die Ränder aus, es setzt nie selbst eine Farbe.
 */

import { DataTexture, LinearFilter, RGBAFormat, UnsignedByteType, Color } from '../../vendor/three/three.module.min.js';
import { geoToWorld, isDesertAt, nileGreen } from './italyGeography.js';
import { TERRAIN_ID } from './terrainTypes.js';

/** Bildpunkte je Welteinheit. */
const RES = 2;
/** Klima ändert sich langsam: gröberes Raster. */
const CLIMATE_STEP = 4;

/** Stützpunkte [Länge, Breite, Trockenheit 0..1], dazwischen wird gemittelt. */
const CLIMATE = Object.freeze([
  // Nordeuropa: feucht im Westen, nach Osten etwas trockener
  [-8, 53.3, 0], [-4, 57, 0.02], [-1.5, 52.5, 0.08], [3, 50.5, 0.08], [-2, 48.3, 0.08], [9, 51, 0.1], [12, 54, 0.12], [9.5, 56, 0.08],
  [14, 58, 0.14], [18, 52.5, 0.22], [24, 55, 0.2], [30, 52, 0.28], [33, 56, 0.2],
  // Iberien: grüner Norden, trockene Hochebene, Süden und Osten am trockensten
  [-8.4, 43, 0.05], [-5.5, 43.3, 0.05], [-2.5, 43.1, 0.08], [-8.3, 40.8, 0.25], [-8.6, 38.6, 0.5], [-5, 41.6, 0.62],
  [-3.8, 39.8, 0.78], [-6.2, 39, 0.68], [-5.3, 37.6, 0.72], [-1.5, 38.2, 0.95], [-0.8, 41.4, 0.82], [2, 41.7, 0.42],
  // Gallien und Alpenrand
  [-0.8, 44.6, 0.08], [1.5, 46.5, 0.08], [3, 45.3, 0.12], [1.8, 43.7, 0.28], [4.6, 45.6, 0.12], [4.8, 43.8, 0.5], [6.2, 43.6, 0.45],
  [8, 47, 0.04], [12, 47, 0.04], [15, 46.8, 0.1],
  // Italien und Inseln
  [9, 45.2, 0.15], [11.5, 45.1, 0.15], [11.3, 43.4, 0.38], [12.5, 42, 0.42], [13.8, 42.4, 0.35], [14.8, 41, 0.42], [16.6, 40.9, 0.72],
  [16.4, 39.2, 0.45], [14.2, 37.6, 0.78], [9, 40, 0.62], [9.1, 42.2, 0.35], [3, 39.6, 0.6],
  // Donau, Balkan, Griechenland
  [17, 44.5, 0.14], [20, 46.5, 0.3], [21, 44.3, 0.2], [26, 44.4, 0.42], [28.3, 44.6, 0.6], [24, 42.7, 0.3], [26.5, 41.5, 0.48],
  [20, 41, 0.28], [22.4, 39.6, 0.52], [21.7, 37.6, 0.6], [23.7, 38, 0.78], [25, 35.2, 0.72],
  // Kleinasien, Levante, Schwarzes Meer
  [27.8, 38.5, 0.5], [30, 40.6, 0.25], [33, 41.6, 0.08], [36.5, 41, 0.1], [32.8, 39, 0.85], [34.5, 38, 0.88], [31, 36.9, 0.45],
  [35.3, 37, 0.5], [33.2, 35, 0.75], [36, 34.5, 0.5], [37.5, 35.5, 0.92], [35.2, 32, 0.75], [34, 45.3, 0.6],
  // Maghreb: grüner Küstenstreifen, dahinter trocken
  [-5.5, 35.2, 0.42], [-6.5, 34, 0.62], [-3, 34.6, 0.85], [0, 35.7, 0.7], [4, 36.6, 0.4], [7.5, 36.7, 0.4], [9.8, 36.8, 0.55], [21.8, 32.6, 0.6],
]);

/** Kornkammern der Antike [Länge, Breite, Halbmesser in Welteinheiten]. */
const GRANARIES = Object.freeze([
  [-0.5, 52, 6], [2.6, 49.3, 7], [11.6, 51.6, 6], [21, 50.3, 7], [31, 50, 9],
  [9.6, 45.1, 7], [11.4, 45, 7], [14.3, 41, 4], [15.6, 41.5, 5], [14.3, 37.4, 5], [-5.4, 37.6, 8], [-0.6, 41.5, 6], [1.3, 43.6, 6],
  [4.7, 44.2, 5], [22.4, 39.6, 5], [26.3, 44.2, 9], [20, 45.8, 8], [35.4, 37, 5], [9.6, 36.6, 6], [-5, 41.7, 7], [28, 38.4, 5],
]);

/** Ölregionen der Antike `[Länge, Breite, Halbmesser]`: Apulien, Baetica, Attika, Ionien. */
const OLIVE_LANDS = Object.freeze([
  [17.2, 40.7, 6], [18.2, 40.2, 5], [-4.7, 37.7, 7], [23.8, 38, 4], [27.5, 38.2, 4],
  // Lakonien, Messenien und Elis, Böotien, Kreta
  [22.6, 37, 3], [21.8, 37.4, 3.5], [23.1, 38.35, 2.5], [25, 35.2, 4],
]);

/** Farben je Zone: [feucht, mittel, trocken]. */
const zone = (...hex) => hex.map((h) => new Color(h).toArray());
const LOWLAND = zone('#829a50', '#a3a75c', '#c6b173');
const UPLAND = zone('#6b8645', '#8c914f', '#b09c62');
const HIGHLAND = zone('#758b51', '#8f905c', '#a3936a');
const MEADOW = zone('#507d40', '#608842', '#75904a');
const WOOD = zone('#526f37', '#62713d', '#757445');
const GROVE = zone('#a89f60', '#c2a66c', '#ceac78');
const TILLED = zone('#94a452', '#b0aa5a', '#c6b068');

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
  tx *= tx * (3 - 2 * tx);
  tz *= tz * (3 - 2 * tz);
  const a = hash(x0, z0) + (hash(x0 + 1, z0) - hash(x0, z0)) * tx;
  const b = hash(x0, z0 + 1) + (hash(x0 + 1, z0 + 1) - hash(x0, z0 + 1)) * tx;
  return a + (b - a) * tz;
}

/** Mischt die drei Klimafarben einer Zone. */
function blend(palette, dry, c) {
  const t = dry * 2;
  return t < 1 ? palette[0][c] + (palette[1][c] - palette[0][c]) * t : palette[1][c] + (palette[2][c] - palette[1][c]) * (t - 1);
}

export class LandCover {
  /**
   * @param {import('./mapGrid.js').MapGrid} grid
   * @param {{ terrain: (x: number, z: number) => { m: number, local: number } }} relief
   * @param {{ profiles: Map<string, { samples: Array<{ x: number, z: number, halfW: number }> }>, lakes: Array<{ ring: number[][] }> }} rivers
   */
  constructor(grid, relief, rivers) {
    this._grid = grid;
    this.width = Math.ceil(grid.worldWidth * RES);
    this.height = Math.ceil(grid.worldHeight * RES);
    const total = this.width * this.height;
    /** Farbe r, g, b (linear) */
    this.colors = new Float32Array(total * 3);
    /** Äcker, Wald, Trockenheit, Aue (0..1) */
    this.fields = new Float32Array(total * 4);
    /** Olivenhaine und Baumweiden (0..1); nur für die Pflanzen, nicht im Shader */
    this.orchards = new Float32Array(total);
    this.pastures = new Float32Array(total);
    this._climate();
    this._paint(relief, this._waterDistance(rivers));
  }

  /** Schritt 1: Trockenheit auf grobem Raster, nach Abstand gewichtet. */
  _climate() {
    const g = this._grid;
    const points = CLIMATE.map(([lon, lat, dry]) => [...geoToWorld(lon, lat), dry]);
    this._cw = Math.ceil(g.worldWidth / CLIMATE_STEP) + 2;
    this._ch = Math.ceil(g.worldHeight / CLIMATE_STEP) + 2;
    this._dry = new Float32Array(this._cw * this._ch);
    for (let r = 0; r < this._ch; r++) {
      for (let c = 0; c < this._cw; c++) {
        const x = c * CLIMATE_STEP - g.originX;
        const z = r * CLIMATE_STEP - g.originZ;
        let sum = 0;
        let weight = 0;
        for (const [px, pz, dry] of points) {
          const w = 1 / ((x - px) ** 2 + (z - pz) ** 2 + 30) ** 2;
          sum += dry * w;
          weight += w;
        }
        this._dry[r * this._cw + c] = sum / weight;
      }
    }
  }

  /** Trockenheit 0..1 an (x, z). */
  dryness(x, z) {
    const u = Math.max(0, Math.min(this._cw - 1.001, (x + this._grid.originX) / CLIMATE_STEP));
    const v = Math.max(0, Math.min(this._ch - 1.001, (z + this._grid.originZ) / CLIMATE_STEP));
    return bilinear(this._dry, this._cw, 1, 0, u, v);
  }

  /** Abstand zum nächsten Fluss oder See; große Flüsse wirken weiter (Zwei-Durchlauf-Näherung). */
  _waterDistance(rivers) {
    const { width, height } = this;
    const g = this._grid;
    const d = new Float32Array(width * height).fill(99);
    const seed = (x, z, value) => {
      const c = Math.floor((x + g.originX) * RES);
      const r = Math.floor((z + g.originZ) * RES);
      if (c < 0 || r < 0 || c >= width || r >= height) return;
      const i = r * width + c;
      if (value < d[i]) d[i] = value;
    };
    for (const { samples } of rivers.profiles.values()) {
      // Kleine Flüsse beginnen mit Rückstand, breite mit Vorsprung
      for (const s of samples) seed(s.x, s.z, 0.9 - Math.min(1.6, s.halfW * 6));
    }
    for (const lake of rivers.lakes) for (const [x, z] of lake.ring) seed(x, z, 0.2);
    const step = 1 / RES;
    const diagonal = step * Math.SQRT2;
    for (const dir of [1, -1]) {
      for (let n = 0; n < d.length; n++) {
        const i = dir > 0 ? n : d.length - 1 - n;
        const c = i % width;
        const r = (i - c) / width;
        const back = r - dir >= 0 && r - dir < height;
        const left = c - dir >= 0 && c - dir < width;
        const right = c + dir >= 0 && c + dir < width;
        let best = d[i];
        if (left) best = Math.min(best, d[i - dir] + step);
        if (back) best = Math.min(best, d[i - dir * width] + step);
        if (back && left) best = Math.min(best, d[i - dir * width - dir] + diagonal);
        if (back && right) best = Math.min(best, d[i - dir * width + dir] + diagonal);
        d[i] = best;
      }
    }
    return d;
  }

  /** Entfernt einzelne Parzellen: Ackerflächen unter `least` Bildpunkten verschwinden ganz. */
  _dropStrayFarms(farm, least) {
    const { width } = this;
    const seen = new Uint8Array(farm.length);
    for (let start = 0; start < farm.length; start++) {
      if (seen[start] || farm[start] <= 0) continue;
      const patch = [start];
      seen[start] = 1;
      let core = 0;
      for (let k = 0; k < patch.length; k++) {
        const i = patch[k];
        if (farm[i] > 0.5) core++;
        for (const n of [i - 1, i + 1, i - width, i + width]) {
          if (n < 0 || n >= farm.length || seen[n] || farm[n] <= 0) continue;
          seen[n] = 1;
          patch.push(n);
        }
      }
      if (core < least) for (const i of patch) farm[i] = 0;
    }
  }

  /** Schritte 2 bis 5 je Bildpunkt. */
  _paint(relief, water) {
    const g = this._grid;
    const { width, height, colors, fields } = this;
    const sites = g.getAllCities().map((c) => [c.x, c.z]);
    const farms = new Float32Array(width * height);
    const towns = new Float32Array(width * height);
    const toWorld = ([lon, lat, r]) => [...geoToWorld(lon, lat), r];
    const granaries = GRANARIES.map(toWorld);
    const oliveLands = OLIVE_LANDS.map(toWorld);
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const i = row * width + col;
        const x = (col + 0.5) / RES - g.originX;
        const z = (row + 0.5) / RES - g.originZ;
        const cell = Math.min(g.rows - 1, Math.floor(row / RES)) * g.cols + Math.min(g.cols - 1, Math.floor(col / RES));
        const coast = g.coastDistance[cell];
        // Offenes Meer braucht keine Farbe; ein Saum bleibt für die weiche Küste
        if (coast < -2) continue;
        // Ausfransen der Zonengrenzen
        const fray = noise(x * 0.8 + 3, z * 0.8) * 0.6 + noise(x * 2.1, z * 2.1 + 9) * 0.4 - 0.5;
        const { m, local } = relief.terrain(x, z);
        const steep = Math.max(Math.abs(relief.terrain(x + 0.5, z).m - m), Math.abs(relief.terrain(x, z + 0.5).m - m));
        const desert = isDesertAt(x, z);

        const flat = (1 - smooth(45, 130, steep)) * (1 - smooth(650, 950, m));
        let town = 99;
        for (const [tx, tz] of sites) {
          const t = (x - tx) ** 2 + (z - tz) ** 2;
          if (t < town * town) town = Math.sqrt(t);
        }
        // Unregelmäßiger Umriss statt Kreis
        const rough = (noise(x * 0.32 + 7, z * 0.32 + 13) - 0.5) * 0.9;
        let granary = 0;
        for (const [px, pz, r] of granaries) {
          granary = Math.max(granary, 1 - smooth(0.5, 1.15, Math.sqrt((x - px) ** 2 + (z - pz) ** 2) / r + rough));
        }
        // Äcker: am dichtesten vor der Stadt, dann den Flüssen entlang; nie im Gebirge oder am Strand
        const near = 1 - smooth(2.6, 4.4, town);
        const valleyFarms = (1 - smooth(1.2, 2.8, water[i])) * (1 - smooth(6, 13, town));
        const soil = Math.max(near * 1.1, valleyFarms, granary * (1 - smooth(1.6, 4.2, water[i])) * 0.95);
        towns[i] = town;
        // Olivenhaine: Gürtel um das Ackerland, nur im Trockenen, auch auf sanften Hängen
        let oil = 0;
        for (const [gx, gz, r] of oliveLands) oil = Math.max(oil, 1 - smooth(r * 0.75, r * 1.05, Math.hypot(x - gx, z - gz)));
        const belt = smooth(0.06, 0.16, Math.max(oil, 1 - smooth(3.2, 5.4, town), valleyFarms * 0.9, granary * (1 - smooth(2.4, 5, water[i]))));
        this.orchards[i] = desert ? 0 : belt * smooth(0.32, 0.45, this.dryness(x, z)) * (1 - smooth(90 + 110 * oil, 150 + 170 * oil, steep)) * (1 - smooth(600, 850, m))
          * smooth(0.44, 0.5, noise(x * 0.3 + 91, z * 0.3 + 37) + oil * 0.1) * smooth(1.4 - oil, 2.2 - 1.4 * oil, coast) * smooth(1.7, 2.3, town);
        farms[i] = desert ? 0 : smooth(0.36, 0.52, soil * (0.25 + 0.75 * flat) * Math.sign(flat) + fray * 0.12) * smooth(0.8, 1.6, coast);
        // Am Nil ist fast alles Feld; nur schmale Raine und Sumpfflecken bleiben offen
        const nile = nileGreen(x, z);
        if (nile > 0) farms[i] = nile * smooth(0.22, 0.34, noise(x * 0.9 + 5, z * 0.9 + 31)) * smooth(0.6, 1.2, coast);
      }
    }
    this._dropStrayFarms(farms, 24);
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const i = row * width + col;
        const x = (col + 0.5) / RES - g.originX;
        const z = (row + 0.5) / RES - g.originZ;
        const cell = Math.min(g.rows - 1, Math.floor(row / RES)) * g.cols + Math.min(g.cols - 1, Math.floor(col / RES));
        const coast = g.coastDistance[cell];
        // Offenes Meer braucht keine Farbe; ein Saum bleibt für die weiche Küste
        if (coast < -2) continue;
        // Ausfransen der Zonengrenzen
        const fray = noise(x * 0.8 + 3, z * 0.8) * 0.6 + noise(x * 2.1, z * 2.1 + 9) * 0.4 - 0.5;
        const { m, local } = relief.terrain(x, z);
        const steep = Math.max(Math.abs(relief.terrain(x + 0.5, z).m - m), Math.abs(relief.terrain(x, z + 0.5).m - m));
        // Nilland ist grün, trägt aber keinen Wald wie das Mittelmeer
        const desert = isDesertAt(x, z);

        const upland = smooth(260, 900, m + fray * 220);
        const highland = smooth(1150, 1850, m + fray * 300);
        const ridge = smooth(20, 260, local);
        const valley = smooth(-20, -220, local);
        const flat = (1 - smooth(45, 130, steep)) * (1 - smooth(650, 950, m));
        // Aue: im Flachen breit, in engen Tälern schmal
        const reach = 1.3 + 1.9 * flat;
        const meadow = 1 - smooth(0.2 * reach, reach, water[i] + fray * 0.9);
        // Täler sind feuchter, Rücken und Küstensäume trockener
        const dry = clamp01(this.dryness(x, z) + 0.14 * ridge - 0.2 * valley + 0.07 * (1 - smooth(0.5, 3, coast)));

        const farm = farms[i];
        const orchard = (this.orchards[i] *= 1 - smooth(0.05, 0.3, farm));
        const town = towns[i];
        // Wald: feuchte Hänge und Hügelland zuerst; Auen, Äcker und Trockenes bleiben offen
        const grove = noise(x / 5.5 + 41, z / 5.5 + 17) * 0.7 + noise(x / 2.1 + 5, z / 2.1 + 3) * 0.3;
        const logicForest = g.reliefTerrain[cell] === TERRAIN_ID.FOREST ? 0.3 : 0;
        // In offenen Ebenen kleine Feldgehölze statt leerer Wiese
        const copse = 0.2 * smooth(0.7, 0.86, noise(x / 1.7 + 71, z / 1.7 + 29)) * (1 - upland);
        const suited = 0.03 + copse + 0.15 * upland + 0.2 * smooth(40, 150, steep) + 0.13 * (0.62 - dry) + logicForest - 0.16 * meadow
          - 0.55 * Math.max(farm, orchard) - 0.4 * (1 - smooth(1.6, 3.4, town)) - 0.3 * highland * dry;
        const wood = desert ? 0 : smooth(0.5, 0.72, suited + grove * 0.75 + fray * 0.06) * smooth(0.7, 1.6, coast);

        // Baumweide: weite, halbtrockene Ebenen; die echte Steppe bleibt baumlos
        this.pastures[i] = desert ? 0 : smooth(0.24, 0.38, dry) * (1 - smooth(0.76, 0.86, dry)) * (1 - smooth(800, 1050, m)) * (1 - wood)
          * (1 - Math.max(farm, orchard)) * (1 - meadow) * smooth(0.38, 0.52, noise(x * 0.2 + 23, z * 0.17 + 67)) * smooth(1.8, 2.8, coast);

        const o = i * 4;
        fields[o] = farm;
        fields[o + 1] = wood;
        fields[o + 2] = dry;
        fields[o + 3] = meadow;
        // Hang und Rücken geben Form: Täler etwas dunkler, Kämme heller
        // Waldboden erst, wo auch Bäume stehen, mit schmalem Saum davor
        const floor = smooth(0.25, 0.7, wood);
        const swell = local / (Math.abs(local) + 45);
        const shade = 1 + 0.07 * ridge - 0.08 * valley + 0.08 * swell;
        for (let c = 0; c < 3; c++) {
          let v = blend(LOWLAND, dry, c);
          v += (blend(UPLAND, dry, c) - v) * upland;
          v += (blend(HIGHLAND, dry, c) - v) * highland;
          v += (blend(TILLED, dry, c) - v) * farm * 0.8;
          v += (blend(GROVE, dry, c) - v) * orchard;
          v += (blend(MEADOW, dry, c) - v) * meadow * 0.92 * (1 - farm * 0.55);
          v += (blend(WOOD, dry, c) - v) * floor * 0.85;
          colors[i * 3 + c] = v * shade;
        }
      }
    }
  }

  /** Bodenfarbe an (x, z), weich zwischen den Bildpunkten. */
  color(x, z, out) {
    const [u, v] = this._at(x, z);
    for (let c = 0; c < 3; c++) out[c] = bilinear(this.colors, this.width, 3, c, u, v);
    return out;
  }

  /** Bewaldung 0..1. */
  wood(x, z) {
    const [u, v] = this._at(x, z);
    return bilinear(this.fields, this.width, 4, 1, u, v);
  }

  /** Olivenhain 0..1. */
  orchard(x, z) {
    const [u, v] = this._at(x, z);
    return bilinear(this.orchards, this.width, 1, 0, u, v);
  }

  /** Baumweide 0..1. */
  pasture(x, z) {
    const [u, v] = this._at(x, z);
    return bilinear(this.pastures, this.width, 1, 0, u, v);
  }

  /** Alles auf einmal für die Nahdetails. */
  at(x, z, out) {
    const [u, v] = this._at(x, z);
    out.farm = bilinear(this.fields, this.width, 4, 0, u, v);
    out.wood = bilinear(this.fields, this.width, 4, 1, u, v);
    out.dry = bilinear(this.fields, this.width, 4, 2, u, v);
    out.meadow = bilinear(this.fields, this.width, 4, 3, u, v);
    return out;
  }

  /** Ackerland 0..1. */
  farm(x, z) {
    const [u, v] = this._at(x, z);
    return bilinear(this.fields, this.width, 4, 0, u, v);
  }

  _at(x, z) {
    return [
      Math.max(0, Math.min(this.width - 1.001, (x + this._grid.originX) * RES - 0.5)),
      Math.max(0, Math.min(this.height - 1.001, (z + this._grid.originZ) * RES - 0.5)),
    ];
  }

  /** Für die Shader: Äcker, Wald, Trockenheit, Aue. */
  createTexture() {
    const texture = new DataTexture(Uint8Array.from(this.fields, (v) => Math.round(v * 255)), this.width, this.height, RGBAFormat, UnsignedByteType);
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearFilter;
    texture.needsUpdate = true;
    return texture;
  }
}

function bilinear(field, width, size, channel, u, v) {
  const c = Math.floor(u);
  const r = Math.floor(v);
  const i = (r * width + c) * size + channel;
  const down = width * size;
  const top = field[i] + (field[i + size] - field[i]) * (u - c);
  const bottom = field[i + down] + (field[i + down + size] - field[i + down]) * (u - c);
  return top + (bottom - top) * (v - r);
}
