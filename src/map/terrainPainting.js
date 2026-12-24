// @ts-check

import { Vector2 } from '../../vendor/three/three.module.min.js';

/**
 * "Gemalter" Boden: gerundete Form, weiche Farbverläufe statt Dreiecks-Schachbrett und großflächige
 * Farbwolken direkt in Weltkoordinaten (keine Textur, keine sichtbare Wiederholung).
 */

/** Weiches 2D-Rauschen 0..1 für Uferlinie und Farbverläufe. */
function valueNoise(x, z) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  let tx = x - x0;
  let tz = z - z0;
  tx *= tx * (3 - 2 * tx);
  tz *= tz * (3 - 2 * tz);
  const top = hash2(x0, z0) * (1 - tx) + hash2(x0 + 1, z0) * tx;
  const bottom = hash2(x0, z0 + 1) * (1 - tx) + hash2(x0 + 1, z0 + 1) * tx;
  return top * (1 - tz) + bottom * tz;
}

/** Nordafrika liegt geschlossen im Südwesten der Karte; dort wird alles weich gerundet. */
export const isDesertAt = (x, z) => x < -8 && z > 43.5;

const smooth = (a, b, v) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 0 im Tief- und Hügelland, 1 im Hochgebirge. */
const highness = (y) => Math.max(0, Math.min(1, (y - 2.3) / 1.1));

const vertexKey = (p, i) => `${p[i].toFixed(3)},${p[i + 2].toFixed(3)}`;

/** Gemittelte Flächennormale je gemeinsamem Eckpunkt. */
function cornerNormals(positions) {
  const sums = new Map();
  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i + 3] - positions[i];
    const ay = positions[i + 4] - positions[i + 1];
    const az = positions[i + 5] - positions[i + 2];
    const bx = positions[i + 6] - positions[i];
    const by = positions[i + 7] - positions[i + 1];
    const bz = positions[i + 8] - positions[i + 2];
    const n = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
    for (let k = 0; k < 9; k += 3) {
      const id = vertexKey(positions, i + k);
      let s = sums.get(id);
      if (!s) sums.set(id, (s = [0, 0, 0]));
      s[0] += n[0];
      s[1] += n[1];
      s[2] += n[2];
    }
  }
  for (const s of sums.values()) {
    const len = Math.hypot(s[0], s[1], s[2]) || 1;
    s[0] /= len;
    s[1] /= len;
    s[2] /= len;
  }
  return sums;
}

/**
 * Verfeinert Land und Küste und rundet die Form (reine Optik): Phong-Tessellation wölbt die
 * Flächen zwischen den unveränderten Gelände-Ecken, leichtes Rauschen macht die Uferlinie
 * unregelmäßig. Alle Punkte auf gemeinsamen Kanten werden identisch berechnet (keine Risse);
 * tiefer Meeresboden und Kartenrand bleiben exakt.
 *
 * @param {ArrayLike<number>} positions nicht-indizierte Dreiecke
 * @param {number} waterY
 * @param {(x: number, z: number) => number} weight 0..1, z. B. 0 am Kartenrand
 * @returns {number[]}
 */
export function refineTerrain(positions, waterY, weight) {
  const N = 3;
  const normals = cornerNormals(positions);
  const out = [];
  for (let i = 0; i < positions.length; i += 9) {
    if (Math.max(positions[i + 1], positions[i + 4], positions[i + 7]) <= -0.25) {
      for (let k = 0; k < 9; k++) out.push(positions[i + k]);
      continue;
    }
    const corner = [0, 3, 6].map((k) => normals.get(vertexKey(positions, i + k)));
    const point = (u, v) => {
      const w = [(N - u - v) / N, u / N, v / N];
      const mix = (c) => positions[i + c] * w[0] + positions[i + 3 + c] * w[1] + positions[i + 6 + c] * w[2];
      const x = mix(0);
      const y = mix(1);
      const z = mix(2);
      let dx = 0;
      let dy = 0;
      let dz = 0;
      for (let k = 0; k < 3; k++) {
        const n = corner[k];
        const o = i + k * 3;
        const d = (x - positions[o]) * n[0] + (y - positions[o + 1]) * n[1] + (z - positions[o + 2]) * n[2];
        dx -= w[k] * d * n[0];
        dy -= w[k] * d * n[1];
        dz -= w[k] * d * n[2];
      }
      const bend = Math.min(0.85, 0.16 / (Math.hypot(dx, dy, dz) || 1));
      const shore = 1 - smooth(0.12, 0.45, Math.abs(y - waterY));
      const s = smooth(-0.25, 0.1, y) * weight(x, z);
      return [
        x + (dx * bend + (valueNoise(x * 1.9 + 3.1, z * 1.9) - 0.5) * 0.3 * shore) * s,
        y + (dy * bend + (valueNoise(x * 2.7, z * 2.7 + 11.3) - 0.5) * 0.11 * shore) * s,
        z + (dz * bend + (valueNoise(x * 1.9, z * 1.9 + 7.7) - 0.5) * 0.3 * shore) * s,
      ];
    };
    forEachSubTriangle(N, point, (p) => out.push(p[0], p[1], p[2]));
  }
  return out;
}

/** Zerlegt ein Dreieck in N² Teile; `point(u, v)` liefert die Stützpunkte. */
function forEachSubTriangle(N, point, emit) {
  const rows = [];
  for (let u = 0; u <= N; u++) {
    rows.push([]);
    for (let v = 0; v <= N - u; v++) rows[u].push(point(u, v));
  }
  for (let u = 0; u < N; u++) {
    for (let v = 0; v < N - u; v++) {
      emit(rows[u][v]);
      emit(rows[u + 1][v]);
      emit(rows[u][v + 1]);
      if (u + v < N - 1) {
        emit(rows[u + 1][v]);
        emit(rows[u + 1][v + 1]);
        emit(rows[u][v + 1]);
      }
    }
  }
}

/**
 * Gemalte Bodenfarben als weiches Raster: Die Farben der Gelände-Facetten werden getrennt nach
 * Land und Meeresboden gerastert und verwischt, dann mit verzogenen Koordinaten abgetastet.
 * So verlaufen die Übergänge unregelmäßig und unabhängig von den Dreiecken.
 *
 * @param {ArrayLike<number>} positions nicht-indizierte Dreiecke
 * @param {ArrayLike<number>} colors eine Farbe je Ecke (je Facette gleich)
 * @param {{ halfWidth: number, halfHeight: number, waterSurfaceY: number }} map
 * @returns {(x: number, y: number, z: number, out: number[]) => number[]}
 */
export function createSoftColors(positions, colors, map) {
  const RES = 3;
  const width = Math.ceil(map.halfWidth * 2 * RES);
  const height = Math.ceil(map.halfHeight * 2 * RES);
  // Je Schicht (Meer, Land): r, g, b, Deckung
  const layers = [new Float32Array(width * height * 4), new Float32Array(width * height * 4)];
  for (let i = 0; i < positions.length; i += 9) {
    const ax = (positions[i] + map.halfWidth) * RES - 0.5;
    const az = (positions[i + 2] + map.halfHeight) * RES - 0.5;
    const bx = (positions[i + 3] + map.halfWidth) * RES - 0.5;
    const bz = (positions[i + 5] + map.halfHeight) * RES - 0.5;
    const cx = (positions[i + 6] + map.halfWidth) * RES - 0.5;
    const cz = (positions[i + 8] + map.halfHeight) * RES - 0.5;
    const det = (ax - cx) * (bz - cz) - (bx - cx) * (az - cz);
    if (Math.abs(det) < 1e-9) continue;
    const land = (positions[i + 1] + positions[i + 4] + positions[i + 7]) / 3 > map.waterSurfaceY;
    const layer = layers[land ? 1 : 0];
    const x1 = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx)));
    const z1 = Math.min(height - 1, Math.floor(Math.max(az, bz, cz)));
    for (let z = Math.max(0, Math.ceil(Math.min(az, bz, cz))); z <= z1; z++) {
      for (let x = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); x <= x1; x++) {
        const u = ((x - cx) * (bz - cz) - (bx - cx) * (z - cz)) / det;
        const v = ((ax - cx) * (z - cz) - (x - cx) * (az - cz)) / det;
        if (u < -1e-4 || v < -1e-4 || u + v > 1 + 1e-4) continue;
        const o = (z * width + x) * 4;
        layer[o] = colors[i];
        layer[o + 1] = colors[i + 1];
        layer[o + 2] = colors[i + 2];
        layer[o + 3] = 1;
      }
    }
  }
  // Zweimal Box-Weichzeichner; die Deckung wandert mit, so greift die Farbe über den Rand hinaus
  for (const layer of layers) {
    const tmp = new Float32Array(layer.length);
    const pass = (src, dst, step, count, lines, lineStep) => {
      for (let l = 0; l < lines; l++) {
        for (let i = 0; i < count; i++) {
          for (let c = 0; c < 4; c++) {
            let sum = 0;
            for (let k = -2; k <= 2; k++) {
              sum += src[(l * lineStep + Math.max(0, Math.min(count - 1, i + k)) * step) * 4 + c];
            }
            dst[(l * lineStep + i * step) * 4 + c] = sum / 5;
          }
        }
      }
    };
    for (let r = 0; r < 2; r++) {
      pass(layer, tmp, 1, width, height, width);
      pass(tmp, layer, width, height, width, 1);
    }
  }

  const read = (layer, fx, fz, out) => {
    const x = Math.max(0, Math.min(width - 1.001, fx));
    const z = Math.max(0, Math.min(height - 1.001, fz));
    const x0 = Math.floor(x);
    const z0 = Math.floor(z);
    const tx = x - x0;
    const tz = z - z0;
    const o = (z0 * width + x0) * 4;
    for (let c = 0; c < 4; c++) {
      const top = layer[o + c] * (1 - tx) + layer[o + 4 + c] * tx;
      const bottom = layer[o + width * 4 + c] * (1 - tx) + layer[o + width * 4 + 4 + c] * tx;
      out[c] = top * (1 - tz) + bottom * tz;
    }
    return out;
  };
  const sea = [0, 0, 0, 0];
  const ground = [0, 0, 0, 0];

  return (x, y, z, out) => {
    const wx = x + (valueNoise(x * 0.9, z * 0.9) - 0.5) * 1.1 + (valueNoise(x * 2.6, z * 2.6) - 0.5) * 0.3;
    const wz = z + (valueNoise(x * 0.9 + 19, z * 0.9 + 7) - 0.5) * 1.1 + (valueNoise(x * 2.6 + 5, z * 2.6 + 13) - 0.5) * 0.3;
    const fx = (wx + map.halfWidth) * RES - 0.5;
    const fz = (wz + map.halfHeight) * RES - 0.5;
    read(layers[0], fx, fz, sea);
    read(layers[1], fx, fz, ground);
    let t = smooth(map.waterSurfaceY - 0.3, map.waterSurfaceY - 0.05, y);
    if (ground[3] < 1e-4) t = 0;
    else if (sea[3] < 1e-4) t = 1;
    for (let c = 0; c < 3; c++) {
      out[c] = (sea[c] / (sea[3] || 1)) * (1 - t) + (ground[c] / (ground[3] || 1)) * t;
    }
    return out;
  };
}

/**
 * Glättet die Normalen über gemeinsame Ecken; nur im Hochgebirge bleibt ein Hauch Kantigkeit.
 * @param {import('../../vendor/three/three.module.min.js').BufferGeometry} geometry nicht-indiziert, mit Normalen
 */
export function softenNormals(geometry) {
  const pos = geometry.attributes.position.array;
  const nor = geometry.attributes.normal.array;
  const sums = new Map();
  const keys = [];
  for (let i = 0; i < pos.length; i += 3) {
    const key = vertexKey(pos, i);
    keys.push(key);
    let s = sums.get(key);
    if (!s) sums.set(key, (s = [0, 0, 0]));
    s[0] += nor[i];
    s[1] += nor[i + 1];
    s[2] += nor[i + 2];
  }
  for (let i = 0; i < pos.length; i += 3) {
    const s = sums.get(keys[i / 3]);
    const len = Math.hypot(s[0], s[1], s[2]) || 1;
    // In den Alpen brechen die Felsflächen hart an ihren Kanten, unten bleibt es weich
    const f = pos[i + 2] < -18 ? 0.28 * smooth(1.9, 2.9, pos[i + 1]) : 0.35 * highness(pos[i + 1]);
    for (let c = 0; c < 3; c++) nor[i + c] = nor[i + c] * f + (s[c] / len) * (1 - f);
  }
  geometry.attributes.normal.needsUpdate = true;
}

const hash2 = (x, z) => {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
};

/** Scharfkantige Grate: 1 auf dem Kamm, 0 in der Rinne. */
function crag(x, z) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const tx = x - x0;
  const tz = z - z0;
  const top = hash2(x0, z0) * (1 - tx) + hash2(x0 + 1, z0) * tx;
  const bottom = hash2(x0, z0 + 1) * (1 - tx) + hash2(x0 + 1, z0 + 1) * tx;
  return 1 - Math.abs((top * (1 - tz) + bottom * tz) * 2 - 1);
}

/**
 * Unterteilt nur die Hochgebirgs-Facetten und bricht sie zu Graten und Rinnen auf (reine Optik).
 * Unterhalb von y = 2.5 bleibt alles exakt, damit keine Risse zu Nachbarfacetten entstehen.
 *
 * @param {Float32Array | number[]} positions nicht-indizierte Dreiecke
 * @param {Float32Array | number[]} colors
 * @param {(x: number, z: number) => number} weight 0..1, z. B. 0 an Gebirgspässen
 */
export function roughenPeaks(positions, colors, weight) {
  const N = 2;
  const outPos = [];
  const outCol = [];
  for (let i = 0; i < positions.length; i += 9) {
    // Die Wüste bekommt keine Grate
    if (positions[i + 2] < -18 || Math.max(positions[i + 1], positions[i + 4], positions[i + 7]) <= 2.5 || isDesertAt(positions[i], positions[i + 2])) {
      for (let k = 0; k < 9; k++) {
        outPos.push(positions[i + k]);
        outCol.push(colors[i + k]);
      }
      continue;
    }
    const point = (u, v) => {
      const w = N - u - v;
      const mix = (a, k) => (a[i + k] * w + a[i + 3 + k] * u + a[i + 6 + k] * v) / N;
      const x = mix(positions, 0);
      let y = mix(positions, 1);
      const z = mix(positions, 2);
      const amount = Math.max(0, Math.min(1, (y - 2.5) / 1.2)) * weight(x, z);
      if (amount > 0) {
        const ridge = crag(x * 1.3 + z * 0.4, z * 1.3 - x * 0.4) * 0.7 + crag(x * 3.1 + 17, z * 3.1 + 5) * 0.3;
        y += (ridge - 0.62) * 1.25 * amount;
      }
      return [x, y, z, mix(colors, 0), mix(colors, 1), mix(colors, 2)];
    };
    const emit = (...tri) => {
      for (const p of tri) {
        outPos.push(p[0], p[1], p[2]);
        outCol.push(p[3], p[4], p[5]);
      }
    };
    for (let u = 0; u < N; u++) {
      for (let v = 0; v < N - u; v++) {
        emit(point(u, v), point(u + 1, v), point(u, v + 1));
        if (u + v < N - 1) emit(point(u + 1, v), point(u + 1, v + 1), point(u, v + 1));
      }
    }
  }
  return { positions: outPos, colors: outCol };
}

/**
 * Farbfunktionen des gemalten Bodens. Gelände (Fragment-Shader) und Nahzoom-Gras
 * (Vertex-Shader) teilen sie, damit jeder Halm die Farbe seines Untergrunds trägt.
 * Braucht `uniform vec2 uTowns[townCount]`.
 * @param {number} townCount
 */
export function paintColorGlsl(townCount) {
  return `
  float paintHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float paintNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(paintHash(i), paintHash(i + vec2(1.0, 0.0)), f.x),
               mix(paintHash(i + vec2(0.0, 1.0)), paintHash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  vec3 paintTone(vec3 color, float wide, float dab, float patchy, float land) {
    vec3 tone = mix(vec3(0.82, 0.94, 0.96), vec3(1.2, 1.07, 0.8), smoothstep(0.26, 0.74, wide));
    tone *= mix(vec3(0.9, 0.93, 0.94), vec3(1.07, 1.05, 1.0), patchy);
    return color * mix(vec3(1.0), tone * (0.94 + 0.12 * dab), land);
  }
  // Weiches Rauschen in zwei Stufen, gedreht: keine Kästchen, keine Körnung
  float paintSoft(vec2 p) {
    p = mat2(0.8, 0.6, -0.6, 0.8) * p;
    return paintNoise(p) * 0.68 + paintNoise(p * 2.17 + 7.3) * 0.32;
  }
  // Scharfe Rippen aus zwei Lagen: 1 auf der Kante, 0 in der Rinne
  float paintRib(vec2 p) {
    float a = 1.0 - abs(paintNoise(p) * 2.0 - 1.0);
    float b = 1.0 - abs(paintNoise(p * 2.3 + 13.0) * 2.0 - 1.0);
    return a * a * 0.68 + b * b * 0.32;
  }
  // Waldkronen von oben: je Zelle eine versetzte Kuppel. x = Helligkeit, y = Deckung
  vec2 paintCrowns(vec2 p) {
    vec2 cell = floor(p);
    float best = 9.0;
    vec2 to = vec2(0.0);
    float seed = 0.0;
    for (int i = -1; i <= 1; i++) {
      for (int j = -1; j <= 1; j++) {
        vec2 c = cell + vec2(float(i), float(j));
        float h = paintHash(c);
        vec2 d = p - c - 0.2 - 0.6 * vec2(h, paintHash(c + 17.0));
        float r = length(d) / (0.55 + 0.3 * paintHash(c + 5.0));
        if (r < best) {
          best = r;
          to = d;
          seed = h;
        }
      }
    }
    // Sonnenseite (Südwest) hell, Gegenseite dunkel
    float lit = clamp(dot(to, vec2(-0.7, 0.7)) * 1.7 + 0.5, 0.0, 1.0);
    return vec2((0.45 + 1.1 * lit) * (0.8 + 0.4 * seed), 1.0 - smoothstep(0.75, 1.0, best));
  }
  // Große, organisch ausfransende Flächen: sattes Gras, trockenes Gras und offene Erde
  vec3 paintMeadow(vec3 color, vec2 p, float land) {
    if (land <= 0.0) return color;
    float green = smoothstep(1.02, 1.3, color.g / max(color.r, 0.001)) * land;
    vec2 q = p + (vec2(paintNoise(p * 0.9 + 3.0), paintNoise(p * 0.9 + 29.0)) - 0.5) * 1.2;
    float lush = smoothstep(0.46, 0.66, paintSoft(q * 0.42 + 11.0));
    float dry = smoothstep(0.48, 0.66, paintSoft(q * 0.27 + 47.0));
    float soil = smoothstep(0.63, 0.77, paintSoft(q * 0.55 + 83.0));
    float tuft = paintNoise(mat2(0.8, 0.6, -0.6, 0.8) * q * 1.5 + 61.0);
    vec3 c = color * mix(vec3(1.0), vec3(0.6, 0.74, 0.72), lush * green);
    c = mix(c, vec3(color.g * 1.08, color.g * 0.84, color.b * 1.1), dry * green * 0.85);
    c = mix(c, vec3(0.23, 0.155, 0.075), soil * (0.35 + 0.5 * dry) * green);
    return c * mix(1.0, 0.86 + 0.28 * smoothstep(0.3, 0.7, tuft), land);
  }
  // Bewachsene Äcker im flachen, grünen Tiefland: weiche Ränder, fleckiger Bewuchs, dezente Furchen.
  // color entscheidet, wo Felder liegen; back ist die Wiese darunter; fine = 0 ohne Furchen.
  vec3 paintFields(vec3 color, vec3 back, vec2 p, vec2 warp, float y, float up, float fine) {
    vec2 wobble = vec2(paintNoise(p * 1.3), paintNoise(p * 1.3 + 19.0)) - 0.5;
    vec2 q = mat2(0.88, 0.47, -0.47, 0.88) * (p + warp * 0.7 + wobble * 0.3);
    vec2 cell = q * vec2(0.95, 1.5);
    // Je Ackerreihe versetzt und ungleich breit, damit kein Schachbrett entsteht
    float row = floor(cell.y);
    cell.x = cell.x * (0.7 + 0.6 * paintHash(vec2(row, 9.0))) + paintHash(vec2(row, 4.0)) * 7.0;
    float pick = paintHash(floor(cell) + 3.7);
    vec2 inset = min(fract(cell), 1.0 - fract(cell));
    float townDist = 1e3;
    for (int i = 0; i < ${townCount}; i++) townDist = min(townDist, distance(p, uTowns[i]));
    // Felderring um jede Stadt, dazu einzelne Äcker im Umland
    float farmed = max(smoothstep(0.6, 0.66, paintNoise(p * 0.19 + 41.0)),
      1.0 - smoothstep(2.8, 4.6, townDist + warp.x * 2.0));
    float field = farmed * smoothstep(0.025, 0.11, min(inset.x, inset.y * 0.8))
      * smoothstep(0.96, 0.99, up) * smoothstep(0.3, 0.45, y) * (1.0 - smoothstep(1.1, 1.4, y))
      * smoothstep(1.1, 1.35, color.g / max(color.r, 0.001)) * step(0.16, pick);
    if (field <= 0.0) return back;
    vec3 crop = pick < 0.5 ? vec3(0.34, 0.29, 0.075) : pick < 0.72 ? vec3(0.085, 0.17, 0.035)
      : pick < 0.86 ? vec3(0.2, 0.135, 0.06) : vec3(0.19, 0.25, 0.06);
    // Ungleicher Wuchs: Wiese scheint fleckig durch
    crop = mix(crop * (0.8 + 0.4 * paintSoft(p * 2.0 + 5.0)), back, 0.3 * smoothstep(0.48, 0.72, paintSoft(p * 1.1 + 31.0)));
    float furrow = 1.0 + 0.13 * fine * sin((pick > 0.6 ? q.x : q.y) * 30.0);
    return mix(back, crop * furrow, field * 0.9);
  }
  // Naturnahe, leicht gedämpfte Töne: Grün Richtung Oliv, weniger Sättigung
  vec3 paintNatural(vec3 color) {
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    return mix(color, vec3(luma), 0.16) * vec3(1.04, 0.91, 0.86);
  }`;
}

/**
 * Ergänzt das Gelände-Material um Farbwolken, Hang- und Höhentönung.
 * Verkettet vorhandene Injektionen (Kriegsnebel); braucht `vSurfPos` aus applySurfaceShading
 * und muss daher DANACH aufgerufen werden.
 *
 * @param {import('../../vendor/three/three.module.min.js').Material} material
 * @param {Array<{ x: number, z: number }>} towns Städte, um die sich die Felder sammeln
 */
export function applyPaintedGround(material, towns) {
  const uTowns = { value: towns.map((t) => new Vector2(t.x, t.z)) };
  const compile = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${baseKey}|painted-v16`;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uTowns = uTowns;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <clipping_planes_pars_fragment>',
        `#include <clipping_planes_pars_fragment>
        uniform vec2 uTowns[${towns.length}];
        ${paintColorGlsl(towns.length)}
        float paintRidge(vec2 p) {
          float a = 1.0 - abs(paintNoise(p) * 2.0 - 1.0);
          float b = 1.0 - abs(paintNoise(p * 2.3 + 7.7) * 2.0 - 1.0);
          return a * a * 0.7 + b * 0.3;
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec2 p = vSurfPos.xz;
          // Verzogene Koordinaten ergeben unregelmäßige "Pinselflecken" statt Rauschen
          vec2 warp = vec2(paintNoise(p * 0.55), paintNoise(p * 0.55 + 17.3)) - 0.5;
          float wide = paintNoise(p * 0.16 + warp * 0.9);
          float dab = smoothstep(0.38, 0.62, paintNoise(p * 0.8 + warp * 2.2 + 5.1));
          float patchy = smoothstep(0.44, 0.58, paintNoise(p * 0.33 + warp * 1.6 + 31.7));
          float land = smoothstep(0.12, 0.35, vSurfPos.y);
          diffuseColor.rgb = paintTone(diffuseColor.rgb, wide, dab, patchy, land);
          // Hänge: warmer, blasser Stein mit weicher Schichtung
          float up = inverseTransformDirection(normal, viewMatrix).y;
          float slope = smoothstep(0.82, 0.55, up + warp.x * 0.12) * smoothstep(0.7, 1.4, vSurfPos.y);
          float snow = smoothstep(0.45, 0.65, diffuseColor.b);
          float strata = smoothstep(0.35, 0.65, paintNoise(vec2(p.x * 0.5, vSurfPos.y * 2.6 + warp.y)));
          vec3 stone = mix(vec3(0.21, 0.17, 0.125), vec3(0.34, 0.29, 0.215), strata);
          diffuseColor.rgb = mix(diffuseColor.rgb, stone, slope * 0.55 * (1.0 - snow));

          float furrowFine = 1.0 - smoothstep(0.025, 0.06, length(fwidth(p)));
          diffuseColor.rgb = paintFields(diffuseColor.rgb, paintMeadow(diffuseColor.rgb, p, land), p, warp,
            vSurfPos.y, up, furrowFine);

          // Naturnahe, leicht gedämpfte Töne: Grün Richtung Oliv, weniger Sättigung
          vec3 natural = paintNatural(diffuseColor.rgb);
          // Nordafrika (im Südwesten der Karte) behält seine warmen Töne
          float desert = step(vSurfPos.x, -8.0) * smoothstep(43.5, 45.5, vSurfPos.z);
          diffuseColor.rgb = mix(diffuseColor.rgb, natural, land * (1.0 - desert));

          if (desert > 0.0) {
            float oasis = smoothstep(1.0, 1.25, diffuseColor.g / max(diffuseColor.r, 0.001));
            float sandy = desert * land * (1.0 - oasis);
            vec3 sand = mix(vec3(0.68, 0.25, 0.05), vec3(0.82, 0.45, 0.13), smoothstep(0.3, 0.72, wide));
            sand *= 0.93 + 0.14 * dab;
            diffuseColor.rgb = mix(diffuseColor.rgb, sand, sandy * 0.82);
            // Windrippen; verschwinden in der Ferne, bevor sie flimmern
            float fine = 1.0 - smoothstep(0.025, 0.07, length(fwidth(p)));
            float ripple = sin(dot(p, vec2(5.0, 12.0)) + paintNoise(p * 0.9) * 9.0);
            float drift = smoothstep(0.35, 0.65, paintNoise(p * 0.45 + 63.0));
            diffuseColor.rgb *= 1.0 + 0.08 * ripple * drift * fine * sandy;
            // Verwitterter brauner Fels an den Steilhängen
            vec3 cliff = mix(vec3(0.12, 0.062, 0.035), vec3(0.34, 0.17, 0.075), strata) * (0.8 + 0.4 * paintRidge(p * 2.4));
            diffuseColor.rgb = mix(diffuseColor.rgb, cliff, desert * smoothstep(0.9, 0.62, up) * smoothstep(0.6, 1.2, vSurfPos.y));
          }

          // Sandsaum je Pixel nach Höhe über dem Wasser: unregelmäßig statt entlang der Dreiecke
          float shore = vSurfPos.y + (paintNoise(p * 1.4 + 3.3) - 0.5) * 0.16 + (paintNoise(p * 4.6) - 0.5) * 0.05;
          float beach = (1.0 - smoothstep(0.17, 0.27, shore)) * smoothstep(-0.12, 0.04, vSurfPos.y);
          vec3 sandTone = mix(vec3(0.50, 0.40, 0.22), vec3(0.64, 0.52, 0.30), smoothstep(0.3, 0.7, wide));
          diffuseColor.rgb = mix(diffuseColor.rgb, sandTone * (0.94 + 0.12 * dab), beach);

          // Hochgebirge: nach oben Wiese -> Bergwald -> Fels -> Schnee, alle Grenzen weich und fleckig
          float alps = step(vSurfPos.z, -18.0);
          float high = smoothstep(2.5, 3.5, vSurfPos.y) * (1.0 - alps);
          float mount = smoothstep(1.5, 2.3, vSurfPos.y) * alps;
          if (high + mount > 0.0) {
            // Höhe fließt mit ein, damit an Steilwänden keine senkrechten Schlieren entstehen
            float h0 = paintRidge(p * 1.3 + warp * 1.6 + vec2(0.7, -0.45) * vSurfPos.y);
            vec3 wn = inverseTransformDirection(normal, viewMatrix);
            vec3 rock = mix(vec3(0.105, 0.092, 0.078), vec3(0.255, 0.222, 0.178), smoothstep(0.1, 0.9, h0));
            rock *= (0.9 + 0.2 * strata) * (0.9 + 0.2 * paintNoise(p * 3.0));
            if (mount > 0.0) {
              // Klar getrennte Zonen: Fels an Steilem, Wald an Hängen, Wiese auf Flachem
              float ragged = (paintSoft(p * 0.75) - 0.5) * 1.1 + (paintNoise(p * 2.6) - 0.5) * 0.45;
              float level = vSurfPos.y + ragged;
              float steep = 1.0 - wn.y;
              float near = 1.0 - smoothstep(0.035, 0.11, length(fwidth(p)));

              vec3 meadow = mix(vec3(0.085, 0.15, 0.035), vec3(0.17, 0.2, 0.06), smoothstep(0.44, 0.56, paintSoft(p * 0.9 + 21.0)));
              meadow = mix(meadow, vec3(0.23, 0.19, 0.085), smoothstep(2.9, 3.7, level));
              meadow *= 1.0 + (paintNoise(p * 5.0 + 3.0) - 0.5) * 0.3 * near;
              vec3 land = mix(diffuseColor.rgb, meadow, smoothstep(1.7, 2.2, level));

              float wood = smoothstep(0.47, 0.53, paintSoft(p * 0.55 + 57.0) + (steep - 0.15) * 0.35)
                * smoothstep(1.8, 2.2, level) * (1.0 - smoothstep(3.3, 3.6, level));
              if (wood > 0.0) {
                vec2 crown = paintCrowns(p * 3.4);
                vec3 floorTone = vec3(0.022, 0.045, 0.018);
                vec3 leaves = vec3(0.045, 0.098, 0.032) * crown.x;
                vec3 forest = mix(vec3(0.036, 0.078, 0.027), mix(floorTone, leaves, crown.y), near);
                land = mix(land, forest, wood);
              }

              float rockHeight = 0.0;
              // Fels: kantige Rippen mit Sonnenseite; die Grenze zur Wiese bleibt knapp
              float bare = max(smoothstep(3.6, 4.1, level), smoothstep(0.24, 0.32, steep + ragged * 0.1) * smoothstep(1.9, 2.5, level));
              if (bare > 0.0) {
                // Verzogen und in die Höhe gekippt, damit weder Raster noch Streifen entstehen
                vec2 q = p + warp * 0.9 + vec2(0.35, -0.55) * vSurfPos.y + (paintNoise(p * 3.1) - 0.5) * 0.3;
                vec3 stone2 = mix(vec3(0.185, 0.155, 0.12), vec3(0.3, 0.262, 0.2), smoothstep(0.35, 0.65, paintSoft(q * 0.9 + 5.0)));
                // Felsrippen und Rinnen: an Steilwänden senkrecht gezogen, oben unregelmäßig
                vec3 face = pow(abs(wn), vec3(4.0));
                face /= face.x + face.y + face.z;
                float y = vSurfPos.y;
                float flute = paintRib(vec2(p.y * 2.6, y * 0.7) + warp) * face.x
                  + paintRib(vec2(p.x * 2.6, y * 0.7) + warp.yx) * face.z
                  + paintRib(p * 1.9 + warp * 2.5) * face.y;
                stone2 *= mix(1.0, 0.62 + 0.6 * flute, near);
                land = mix(land, stone2, bare);
                rockHeight = flute * bare * near;
              }
              // Schnee liegt zuerst in Rinnen und auf flachen Stellen, ganz oben flächig
              float line = vSurfPos.y + ragged * 0.75 + (0.55 - h0) * 1.1 - steep * 1.9;
              float cap = smoothstep(4.55, 5.2, line);
              land = mix(land, vec3(0.74, 0.78, 0.84), cap);
              // Gemalte Licht- und Schattenseiten (Sonne aus Südwest), damit Kuppen auch von oben lesbar sind
              land *= 1.0 + clamp(dot(wn.xz, vec2(-0.7, 0.7)) * 0.65, -0.2, 0.42) * (1.0 - cap);
              diffuseColor.rgb = mix(diffuseColor.rgb, land, mount);
              // Felskanten etwas schärfer als die geglätteten Normalen
              vec3 facet = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
              // Die Rippen auch im Licht: Neigung aus dem Höhenmuster
              vec3 dpx = dFdx(vSurfPos);
              vec3 dpy = dFdy(vSurfPos);
              float hx = dFdx(rockHeight) * 0.16 * mount * (1.0 - cap);
              float hy = dFdy(rockHeight) * 0.16 * mount * (1.0 - cap);
              vec3 r1 = cross(dpy, wn);
              vec3 r2 = cross(wn, dpx);
              float det = dot(dpx, r1);
              if (abs(det) > 1e-9) {
                vec3 bump = normalize(abs(det) * wn - sign(det) * (hx * r1 + hy * r2)) - wn;
                normal = normalize(normal + (viewMatrix * vec4(bump, 0.0)).xyz);
              }
            } else {
              diffuseColor.rgb = mix(diffuseColor.rgb, rock, high * 0.9);
            }
          }
        }`
      );
  };
  material.needsUpdate = true;
}
