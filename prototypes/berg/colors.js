// Schritt 2: Farbe aus der Form. Steilheit, Höhe, Mulde oder Grat und die Wasserläufe
// entscheiden, was wo liegt. Keine waagerechten Bänder: jede Grenze wird verrauscht.
import { noise, fbm } from './mountain.js';

const clamp = (v) => Math.max(0, Math.min(1, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (c, d, t) => { c[0] += (d[0] - c[0]) * t; c[1] += (d[1] - c[1]) * t; c[2] += (d[2] - c[2]) * t; };

const PLAIN = [124, 134, 72], PLAIN_DRY = [152, 146, 92];
const FOREST = [46, 68, 40], FOREST_LIGHT = [72, 92, 48];
const MEADOW = [116, 122, 66], ALPINE = [134, 118, 82];
const ROCK = [154, 148, 140], ROCK_DARK = [118, 112, 108], ROCK_WARM = [170, 154, 132];
const SCREE = [164, 154, 136], SNOW = [222, 228, 236], WATER = [72, 112, 128], ROAD = [188, 164, 118], SEA = [52, 96, 122];

function blur(map, size, radius) {
  const tmp = new Float32Array(map.length), out = new Float32Array(map.length);
  const pass = (src, dst, step, line) => {
    for (let a = 0; a < size; a++) {
      for (let b = 0; b < size; b++) {
        let sum = 0;
        for (let o = -radius; o <= radius; o++) {
          sum += src[a * line + Math.max(0, Math.min(size - 1, b + o)) * step];
        }
        dst[a * line + b * step] = sum / (2 * radius + 1);
      }
    }
  };
  pass(map, tmp, 1, size);
  pass(tmp, out, size, 1);
  return out;
}

/** RGB (0..255) je Rasterpunkt. map: Höhen 0..~0.21, area: Wassermenge je Punkt. */
/** Anteil Wasser an dieser Stelle, weich zwischen den Rasterpunkten. */
function coverage({ mask, size }, u, v) {
  const x = Math.min(size - 1.001, u * (size - 1)), y = Math.min(size - 1.001, v * (size - 1));
  const a = (y | 0) * size + (x | 0), fx = x % 1, fy = y % 1;
  return (mask[a] * (1 - fx) + mask[a + 1] * fx) * (1 - fy) + (mask[a + size] * (1 - fx) + mask[a + size + 1] * fx) * fy;
}

/** natural: echtes Gelände mit höherer Schneegrenze und früher sichtbarem Fels. */
export function mountainColors(map, area, size, road = null, water = null, natural = false) {
  const snowUp = natural ? 0.1 : 0, rockDown = natural ? 0.14 : 0;
  const around = blur(map, size, Math.round((5 * size) / 384));
  let peak = 0;
  for (const h of map) peak = Math.max(peak, h);
  const out = new Float32Array(size * size * 3);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const k = j * size + i;
      const l = map[j * size + Math.max(0, i - 1)], r = map[j * size + Math.min(size - 1, i + 1)];
      const t = map[Math.max(0, j - 1) * size + i], b = map[Math.min(size - 1, j + 1) * size + i];
      const gx = ((r - l) / 2) * (size - 1), gz = ((b - t) / 2) * (size - 1);
      const slope = Math.hypot(gx, gz);            // 1 = 45 Grad
      const hollow = (around[k] - map[k]) * 160;   // >0 Mulde, <0 Grat
      const u = i / (size - 1), v = j / (size - 1);
      const big = fbm(u * 9, v * 9, 4) - 0.47;
      const fine = fbm(u * 70 + 3, v * 70 + 9, 3) - 0.44;
      const height = map[k] / peak + big * 0.22 + fine * 0.08;

      const c = PLAIN.slice();
      mix(c, PLAIN_DRY, smooth(-0.06, 0.14, big + fine * 0.3));
      // Bergfuß und Hänge: Wald, vor allem in Mulden
      const wooded = smooth(0.03, 0.14, height + slope * 0.08) * (1 - smooth(0.46 - rockDown, 0.62 - rockDown, height - hollow * 0.08));
      const forest = FOREST.slice();
      mix(forest, FOREST_LIGHT, smooth(0.3, 0.6, fbm(u * 130 + v * 37, v * 130 - u * 37, 3)));
      mix(c, forest, wooded * smooth(-0.25, 0.2, hollow + big * 1.6 + fine));
      const high = smooth(0.4 - rockDown, 0.58 - rockDown, height);
      const meadow = MEADOW.slice();
      mix(meadow, ALPINE, smooth(0.5, 0.7, height));
      mix(c, meadow, high);
      // Fels: an steilen Stellen und ganz oben
      const rock = ROCK.slice();
      mix(rock, ROCK_DARK, smooth(0.45, 0.75, noise(u * 34 + big * 6, v * 34)));
      mix(rock, ROCK_WARM, smooth(0.0, 0.2, big));
      const bare = Math.max(
        smooth(1.12, 1.5, slope + fine * 0.9 + height * 0.45),
        smooth(0.62 - rockDown, 0.8 - rockDown, height),
      ) * smooth(0.04, 0.12, height);
      mix(c, rock, bare);
      // Schutt in Rinnen unterhalb der Felsen
      mix(c, SCREE, smooth(0.15, 0.6, hollow) * smooth(0.38, 0.55, height) * (1 - smooth(1.0, 1.4, slope)) * 0.8);
      // Bäche in den Talgründen
      mix(c, WATER, smooth(350, 900, area[k]) * (1 - smooth(0.3, 0.55, height)) * 0.75);
      // Schnee: hoch oben, liegt in Rinnen, rutscht von Steilwänden, hält sich im Norden
      const north = clamp(gz * 0.5 + 0.5);
      const snow = smooth(0.47, 0.6, height - snowUp + hollow * 0.14 + (north - 0.5) * 0.14 + fine * 0.2)
        * (1 - smooth(1.6, 2.4, slope + fine * 2.2 - hollow * 0.5) * 0.75);
      mix(c, SNOW, snow);

      const grit = (noise(u * 260, v * 260) - 0.5) * bare * 0.2;
      if (road) {
        // Straße: Daten liegen auf dem groben Raster
        const x = Math.min(road.size - 1.001, u * (road.size - 1)), y = Math.min(road.size - 1.001, v * (road.size - 1));
        const a = (y | 0) * road.size + (x | 0), fx = x % 1, fy = y % 1;
        const d = (road.distance[a] * (1 - fx) + road.distance[a + 1] * fx) * (1 - fy)
          + (road.distance[a + road.size] * (1 - fx) + road.distance[a + road.size + 1] * fx) * fy;
        mix(c, ROAD, (1 - smooth(0.7, 1.5, d)) * 0.95);
      }

      if (water && coverage(water, u, v) > 0.5 + fine * 0.4) {
        for (let n = 0; n < 3; n++) out[k * 3 + n] = SEA[n] + fine * 20;
        continue;
      }

      const shade = 1 - clamp(hollow) * 0.18 * (1 - snow) + (fine * 0.22 + grit) * (1 - snow);
      for (let n = 0; n < 3; n++) out[k * 3 + n] = Math.max(0, Math.min(255, c[n] * shade));
    }
  }
  return out;
}
