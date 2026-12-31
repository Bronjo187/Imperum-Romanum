// @ts-check

import { COAST_ROCK_GLSL } from './coastRock.js';
import { ATLAS_X, nileGlsl, MOUNTAIN_RANGES, atlasEdgeGlsl } from './italyGeography.js';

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

/** Gleiche Fläche wie `isDesertAt` (italyGeography.js), mit weichem Übergang für die Shader. */
export const DESERT_GLSL = (p) =>
  `(${p}.x < ${ATLAS_X.toFixed(1)} ? smoothstep(-2.5, 2.5, ${p}.z - ${atlasEdgeGlsl(`${p}.x`)})`
  + ` : max(step(${p}.x, -8.0) * smoothstep(43.5, 45.5, ${p}.z), smoothstep(81.5, 86.5, ${p}.z)))`;

/** 0 in Italien, 1 auf der erweiterten Karte (wie `outer` in landRelief.js). */
const OUTER_GLSL = (x, z) => `max(max(smoothstep(48.0, 66.0, ${x}), 1.0 - smoothstep(-78.0, -60.0, ${x})), smoothstep(62.0, 70.0, -${z}))`;

const smooth = (a, b, v) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Zahl statt Text: bei einer halben Million Ecken spürbar schneller. */
const vertexKey = (p, i) => Math.round(p[i] * 1000) * 1e6 + Math.round(p[i + 2] * 1000);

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
 * @param {(x: number, z: number) => boolean} [nearShore] hier auch tiefen Boden verfeinern
 * @returns {number[]}
 */
export function refineTerrain(positions, waterY, weight, nearShore = () => false) {
  const N = 3;
  const normals = cornerNormals(positions);
  const out = [];
  for (let i = 0; i < positions.length; i += 9) {
    if (Math.max(positions[i + 1], positions[i + 4], positions[i + 7]) <= -0.25
      && ![0, 3, 6].some((k) => nearShore(positions[i + k], positions[i + k + 2]))) {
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

/**
 * Teilt nur die Dreiecke an der Wasserlinie feiner, damit Ufer rund statt eckig verlaufen. Ob eine
 * Kante geteilt wird, hängt allein an ihren Enden: beide Nachbarn entscheiden gleich, keine Risse.
 *
 * @param {number[]} positions nicht-indizierte Dreiecke
 * @param {(x: number, z: number, y: number) => number} level Höhe über dem Wasser, NaN fern der Küste
 * @returns {number[]}
 */
export function refineShoreline(positions, level) {
  const point = (x, y, z) => [x, y, z, level(x, z, y)];
  const between = (p, q, t) => point(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t);
  // Erst halbieren, im letzten Durchgang genau auf die Wasserlinie legen: glatt statt gezackt
  const cut = (p, q, pass) => {
    if (pass > 1) return between(p, q, 0.5);
    // Feste Reihenfolge der Enden, damit beide Nachbarn denselben Punkt finden
    if (p[0] > q[0] || (p[0] === q[0] && p[2] > q[2])) [p, q] = [q, p];
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 6; i++) {
      const t = (lo + hi) / 2;
      if (between(p, q, t)[3] * p[3] > 0) lo = t;
      else hi = t;
    }
    // Nicht ganz an die Enden, sonst entstehen Splitter
    return between(p, q, Math.max(0.12, Math.min(0.88, (lo + hi) / 2)));
  };
  // Zwei feste Durchgänge: Schneidet die Wasserlinie ein Dreieck, trifft sie genau zwei Kanten
  const divide = (a, b, c, pass, out) => {
    if (pass === 0 || !(a[3] * b[3] < 0 || b[3] * c[3] < 0 || c[3] * a[3] < 0)) {
      for (const p of [a, b, c]) out.push(p[0], p[1], p[2]);
      return;
    }
    const ab = a[3] * b[3] < 0;
    const bc = b[3] * c[3] < 0;
    if (ab && bc) {
      const [m, n] = [cut(a, b, pass), cut(b, c, pass)];
      divide(m, b, n, pass - 1, out);
      divide(a, m, n, pass - 1, out);
      divide(a, n, c, pass - 1, out);
    } else if (ab && !(c[3] * a[3] < 0)) {
      const m = cut(a, b, pass);
      divide(a, m, c, pass - 1, out);
      divide(m, b, c, pass - 1, out);
    } else divide(b, c, a, pass, out);
  };
  const out = [];
  for (let i = 0; i < positions.length; i += 9) {
    const [a, b, c] = [0, 3, 6].map((k) => point(positions[i + k], positions[i + k + 1], positions[i + k + 2]));
    divide(a, b, c, 2, out);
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
 * @param {{ originX: number, originZ: number, worldWidth: number, worldHeight: number, waterSurfaceY: number }} map
 * @returns {(x: number, y: number, z: number, out: number[]) => number[]}
 */
export function createSoftColors(positions, colors, map) {
  const RES = 3;
  const width = Math.ceil(map.worldWidth * RES);
  const height = Math.ceil(map.worldHeight * RES);
  // Je Schicht (Meer, Land): r, g, b, Deckung
  const layers = [new Float32Array(width * height * 4), new Float32Array(width * height * 4)];
  for (let i = 0; i < positions.length; i += 9) {
    const ax = (positions[i] + map.originX) * RES - 0.5;
    const az = (positions[i + 2] + map.originZ) * RES - 0.5;
    const bx = (positions[i + 3] + map.originX) * RES - 0.5;
    const bz = (positions[i + 5] + map.originZ) * RES - 0.5;
    const cx = (positions[i + 6] + map.originX) * RES - 0.5;
    const cz = (positions[i + 8] + map.originZ) * RES - 0.5;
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
    const fx = (wx + map.originX) * RES - 0.5;
    const fz = (wz + map.originZ) * RES - 0.5;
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
    // Alle Berge glatt: Grate kommen aus der Form, nicht aus Facetten
    for (let c = 0; c < 3; c++) nor[i + c] = s[c] / len;
  }
  geometry.attributes.normal.needsUpdate = true;
}

const hash2 = (x, z) => {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
};

/**
 * Farbfunktionen des gemalten Bodens. Gelände (Fragment-Shader) und Nahzoom-Gras
 * (Vertex-Shader) teilen sie, damit jeder Halm die Farbe seines Untergrunds trägt.
 * Die Grundfarbe (Eckfarben) und `uLand` kommen aus dem Landschaftsschema (landCover.js);
 * Rauschen ist hier nur feiner Bewuchs, nie eine eigene Farbfläche.
 */
export const PAINT_GLSL = `
  uniform sampler2D uLand;
  uniform vec4 uLandMap;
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
  // Weiches Rauschen in zwei Stufen, gedreht: keine Kästchen, keine Körnung
  float paintSoft(vec2 p) {
    p = mat2(0.8, 0.6, -0.6, 0.8) * p;
    return paintNoise(p) * 0.68 + paintNoise(p * 2.17 + 7.3) * 0.32;
  }
  // Landschaftsschema an p: x = Äcker, y = Wald, z = Trockenheit, w = Aue
  vec4 paintLand(vec2 p) {
    return texture2D(uLand, (p + uLandMap.xy) * uLandMap.zw);
  }
  // Bewuchs: feine Büschel, im Trockenen schaut Erde durch, im Wald liegt dunkles Laub
  vec3 paintMeadow(vec3 color, vec2 p, vec4 cover, float land) {
    if (land <= 0.0) return color;
    float tuft = paintSoft(p * 2.3 + 61.0);
    vec3 c = color * (0.94 + 0.12 * tuft);
    float bare = smoothstep(0.56, 0.76, paintSoft(p * 1.7 + 83.0));
    c = mix(c, vec3(0.36, 0.25, 0.12), bare * 0.3 * smoothstep(0.35, 0.95, cover.z) * (1.0 - cover.w) * (1.0 - cover.y));
    c *= 1.0 - 0.14 * cover.y * smoothstep(0.45, 0.7, paintNoise(p * 3.1 + 17.0));
    return mix(color, c, land);
  }
  // Äcker, wo das Schema sie vorsieht: Streifenfluren mit weichen Rändern und dezenten Furchen.
  // back ist die Wiese darunter; fine = 0 ohne Furchen.
  vec3 paintFields(vec3 back, vec2 p, vec2 warp, vec4 cover, float y, float up, float fine) {
    // Schmale Schwelle: eine Parzelle ist da oder nicht, keine blassen Reste
    float farmed = smoothstep(0.42, 0.54, cover.x) * smoothstep(0.945, 0.96, up) * smoothstep(0.3, 0.45, y);
    if (farmed <= 0.0) return back;
    vec2 wobble = vec2(paintNoise(p * 1.3), paintNoise(p * 1.3 + 19.0)) - 0.5;
    vec2 q = mat2(0.88, 0.47, -0.47, 0.88) * (p + warp * 0.7 + wobble * 0.3);
    vec2 cell = q * vec2(0.95, 1.5);
    // Je Ackerreihe versetzt und ungleich breit, damit kein Schachbrett entsteht
    float row = floor(cell.y);
    cell.x = cell.x * (0.7 + 0.6 * paintHash(vec2(row, 9.0))) + paintHash(vec2(row, 4.0)) * 7.0;
    float pick = paintHash(floor(cell) + 3.7);
    vec2 inset = min(fract(cell), 1.0 - fract(cell));
    float field = farmed * smoothstep(0.03, mix(0.09, 0.055, fine), min(inset.x, inset.y * 0.8)) * step(0.1, pick);
    if (field <= 0.0) return back;
    // Getreide überwiegt; im Trockenen reifer und goldener, im Feuchten grüner
    vec3 grain = mix(vec3(0.34, 0.36, 0.09), vec3(0.52, 0.39, 0.13), cover.z);
    vec3 crop = pick < 0.52 ? grain : pick < 0.74 ? mix(vec3(0.13, 0.24, 0.05), vec3(0.2, 0.25, 0.08), cover.z)
      : pick < 0.86 ? vec3(0.27, 0.18, 0.09) : mix(vec3(0.22, 0.32, 0.07), vec3(0.36, 0.34, 0.11), cover.z);
    crop *= 0.9 + 0.2 * paintSoft(p * 2.0 + 5.0);
    // Saatreihen: aus der Nähe klare Zeilen mit dunkler Erde dazwischen
    float line = sin((pick > 0.6 ? q.x : q.y) * 44.0);
    float furrow = 1.0 + fine * (0.2 * smoothstep(-0.5, 0.5, line) - 0.12);
    return mix(back, crop * furrow, field * 0.9);
  }
  // Sonnige Töne, leicht wärmer als die Grundfarben
  vec3 paintNatural(vec3 color) {
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    return mix(color, vec3(luma), 0.06) * vec3(1.04, 1.0, 0.92);
  }`;

/**
 * Ergänzt das Gelände-Material um Farbwolken, Hang- und Höhentönung.
 * Verkettet vorhandene Injektionen (Kriegsnebel); braucht `vSurfPos` aus applySurfaceShading
 * und muss daher DANACH aufgerufen werden.
 *
 * @param {import('../../vendor/three/three.module.min.js').Material} material
 * @param {{ uLand: { value: any }, uLandMap: { value: any } }} landUniforms Landschaftsschema
 */
export function applyPaintedGround(material, landUniforms) {
  const [ea, eb] = MOUNTAIN_RANGES.find((r) => r.id === 'etna').points;
  const etna = `vec2(${((ea[0] + eb[0]) / 2).toFixed(2)}, ${((ea[1] + eb[1]) / 2).toFixed(2)})`;
  const compile = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${baseKey}|painted-v42`;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    Object.assign(shader.uniforms, landUniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <clipping_planes_pars_fragment>',
        `#include <clipping_planes_pars_fragment>
        ${PAINT_GLSL}
        ${COAST_ROCK_GLSL}
        float paintRidge(vec2 p) {
          float a = 1.0 - abs(paintNoise(p) * 2.0 - 1.0);
          float b = 1.0 - abs(paintNoise(p * 2.3 + 7.7) * 2.0 - 1.0);
          return a * a * 0.7 + b * 0.3;
        }
        // Rinnen und Rippen, die bergab laufen (d = Fallrichtung), -1..1
        float paintGully(vec2 p, vec2 d) {
          vec2 i = floor(p);
          float sum = 0.0;
          float total = 1e-4;
          for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
              vec2 cell = i + vec2(float(x), float(y));
              vec2 r = p - cell - vec2(paintHash(cell + 11.0), paintHash(cell + 47.0));
              float w = max(0.0, exp(-dot(r, r) * 2.0) - 0.011);
              sum += cos(dot(r, vec2(-d.y, d.x)) * 6.2832) * w;
              total += w;
            }
          }
          return sum / total;
        }
        // Höhe der Felsstruktur: x = große Rinnen, y = feine Rippen und Brocken
        vec2 paintRock(vec2 p, vec2 fall) {
          vec2 bent = p + (vec2(paintNoise(p * 1.7), paintNoise(p * 1.7 + 31.0)) - 0.5) * 0.9
            + (vec2(paintNoise(p * 5.0 + 3.0), paintNoise(p * 5.0 + 13.0)) - 0.5) * 0.22;
          float patches = smoothstep(0.3, 0.75, paintSoft(p * 1.3 + 91.0));
          float gully = ((1.0 - abs(paintGully(bent * 1.7, fall))) - 0.6) * (0.35 + 0.65 * patches);
          float rib = ((1.0 - abs(paintGully(bent * 3.9, fall))) - 0.6) * (1.0 - patches * 0.7);
          return vec2(gully, rib * 0.25 + (paintRidge(bent * 4.5) - 0.4));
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
          float land = smoothstep(0.12, 0.35, vSurfPos.y);
          // Nordafrika behält seine warmen Töne
          float desert = ${DESERT_GLSL('vSurfPos')} * (1.0 - ${nileGlsl('vSurfPos')});
          vec4 cover = paintLand(p + warp * 0.35) * (1.0 - desert);
          // Hänge: warmer, blasser Stein mit weicher Schichtung
          float up = inverseTransformDirection(normal, viewMatrix).y;
          float slope = smoothstep(0.82, 0.55, up + warp.x * 0.12) * smoothstep(0.7, 1.4, vSurfPos.y);
          float snow = smoothstep(0.45, 0.65, diffuseColor.b);
          float strata = smoothstep(0.35, 0.65, paintNoise(vec2(p.x * 0.5, vSurfPos.y * 2.6 + warp.y)));
          // Fleckig statt nach Höhe geschichtet, sonst zeichnen sich Ringe um die Kuppen
          vec3 stone = mix(vec3(0.21, 0.17, 0.125), vec3(0.34, 0.29, 0.215), smoothstep(0.35, 0.65, paintNoise(p * 1.7 + warp * 2.0)));
          diffuseColor.rgb = mix(diffuseColor.rgb, stone, slope * 0.4 * (1.0 - snow));

          float furrowFine = 1.0 - smoothstep(0.025, 0.06, length(fwidth(p)));
          vec3 ground = paintMeadow(diffuseColor.rgb, p, cover, land * (1.0 - desert));
          // Ganz nah: kurze Halme und Erdkrümel, verschwinden, bevor sie flimmern
          if (desert < 1.0) {
            float close = 1.0 - smoothstep(0.014, 0.045, length(fwidth(p)));
            if (close > 0.0) {
              float soft = close * land * (1.0 - desert);
              // Grasnarbe in Polstern, dazwischen feine Halme; im Trockenen offene Krume
              float clump = smoothstep(0.32, 0.68, paintSoft(p * 6.5 + warp * 2.0));
              float grain = paintNoise(p * 31.0 + 7.0);
              ground *= 1.0 + ((clump - 0.5) * 0.17 + (grain - 0.5) * 0.16) * soft;
              float arid = smoothstep(0.35, 0.85, cover.z) * (1.0 - cover.w) * (1.0 - cover.y);
              ground = mix(ground, vec3(0.42, 0.31, 0.17) * (0.8 + 0.4 * grain), (1.0 - clump) * 0.34 * arid * soft);
            }
          }
          diffuseColor.rgb = paintFields(ground, p, warp, cover,
            vSurfPos.y, up, furrowFine);

          // Sonnige Töne: frisches Gelbgrün
          vec3 natural = paintNatural(diffuseColor.rgb);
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

          // Sandsaum je Pixel nach Höhe über dem Wasser: unregelmäßig statt entlang der Dreiecke.
          // Reicht unter Wasser, sonst scheint am steilen Ufer blauer Grund durch
          float shore = vSurfPos.y + (paintSoft(p * 1.1 + 3.3) - 0.5) * 0.15 + (paintNoise(p * 4.6) - 0.5) * 0.022 + (paintNoise(p * 13.0) - 0.5) * 0.012
            + (paintSoft(p * 0.42 + 77.0) - 0.5) * 0.07;
          float beach = (1.0 - smoothstep(0.2, 0.275, shore)) * smoothstep(-0.5, -0.22, vSurfPos.y);
          // Auf der Schattenseite wärmer, sonst macht das Himmelslicht den Sand milchig grau
          float beachSun = dot(inverseTransformDirection(normal, viewMatrix), vec3(-0.754, 0.559, -0.34));
          vec3 sandTone = mix(vec3(0.74, 0.51, 0.22), vec3(0.88, 0.65, 0.31), smoothstep(0.3, 0.7, wide));
          diffuseColor.rgb = mix(diffuseColor.rgb, sandTone * (0.94 + 0.12 * dab) * mix(vec3(0.94, 0.8, 0.6), vec3(1.0), smoothstep(0.25, 0.55, beachSun)), beach);
          // Zwischen Sand und Wiese ein Saum aus trockenem Gras mit offenen Sandflecken
          float fringe = (1.0 - smoothstep(0.24, 0.32, shore + (paintNoise(p * 7.0 + 9.0) - 0.5) * 0.09)) * smoothstep(-0.5, -0.22, vSurfPos.y);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.39, 0.15), fringe * (1.0 - beach) * 0.55 * (1.0 - desert));
          // Felsige Abschnitte: warmgraue Platten statt Sand, bis knapp über den Strand
          float crag = coastRockiness(p) * (1.0 - smoothstep(0.3, 0.46, shore)) * smoothstep(-0.5, -0.22, vSurfPos.y);
          if (crag > 0.0) {
            float slab = paintRidge(p * 2.1 + warp * 2.0);
            vec3 shoreRock = mix(vec3(0.3, 0.22, 0.12), vec3(0.58, 0.45, 0.27), smoothstep(0.15, 0.85, slab));
            diffuseColor.rgb = mix(diffuseColor.rgb, shoreRock, crag * 0.6);
          }
          // Nasser, dunkler Saum am Wasser
          float soak = vSurfPos.y + (paintNoise(p * 1.9 + 41.0) - 0.5) * 0.06;
          float wetSand = (1.0 - smoothstep(0.14, 0.2, soak)) * smoothstep(-0.5, -0.22, vSurfPos.y);
          diffuseColor.rgb *= mix(vec3(1.0), vec3(0.88, 0.83, 0.74), wetSand);

          // Hochgebirge: nach oben Wiese -> Bergwald -> Fels -> Schnee, alle Grenzen weich und fleckig
          // Alpenbogen: im Norden, im Westen weiter nach Süden
          float alps = smoothstep(27.0, 33.0, -vSurfPos.z + 14.0 * smoothstep(36.0, 46.0, -vSurfPos.x)) * smoothstep(-78.0, -60.0, vSurfPos.x) * (1.0 - smoothstep(64.0, 72.0, -vSurfPos.z));
          vec2 rockSlope = vec2(0.0);
          // Alle Gebirge tragen die Höhenstufen der Alpen; im wärmeren Süden liegen sie höher.
          // Wüste und Ätna (Basalt) behalten ihren eigenen Fels.
          float stages = (1.0 - desert) * smoothstep(2.6, 3.8, distance(p, ${etna}));
          float climb = vSurfPos.y - (1.0 - alps) * mix(0.55, 1.05, ${OUTER_GLSL('p.x', 'p.y')});
          float high = smoothstep(3.0, 4.2, vSurfPos.y) * (1.0 - stages);
          float mount = smoothstep(1.5, 2.3, climb) * stages;
          if (high + mount > 0.0) {
            // Höhe fließt mit ein, damit an Steilwänden keine senkrechten Schlieren entstehen
            // Außerhalb der Alpen ohne Höhenanteil, sonst entstehen Ringe wie Höhenlinien
            float h0 = paintRidge(p * 1.3 + warp * 1.6 + vec2(0.7, -0.45) * vSurfPos.y * alps);
            vec3 wn = inverseTransformDirection(normal, viewMatrix);
            // Alpen hellgrau, übrige Gipfel warmbraun
            vec3 rock = mix(mix(vec3(0.15, 0.128, 0.1), vec3(0.34, 0.29, 0.22), smoothstep(0.1, 0.9, h0)),
              mix(vec3(0.115, 0.108, 0.1), vec3(0.3, 0.275, 0.245), smoothstep(0.1, 0.9, h0)), alps);
            rock *= mix(1.0, 0.9 + 0.2 * strata, alps) * (0.9 + 0.2 * paintNoise(p * 3.0));
            if (mount > 0.0) {
              float ragged = (paintSoft(p * 0.75) - 0.5) * 0.8 + (paintNoise(p * 2.6) - 0.5) * 0.55;
              float level = climb + ragged;
              float steep = 1.0 - wn.y;
              vec3 wood = mix(vec3(0.042, 0.088, 0.022), vec3(0.11, 0.17, 0.04), smoothstep(0.25, 0.75, paintSoft(p * 2.3 + 9.0)));
              // Matten: frisch im feuchten Norden, strohig im Süden; Bergwald nur, wo auch Bäume stehen
              vec3 alm = mix(vec3(0.2, 0.27, 0.07), vec3(0.37, 0.31, 0.14), cover.z) * (0.92 + 0.16 * paintSoft(p * 1.9 + 21.0));
              vec3 slopes = mix(alm, mix(wood, diffuseColor.rgb, 0.4), cover.y);
              vec3 land = mix(diffuseColor.rgb, slopes, smoothstep(1.9, 2.9, level));
              land = mix(land, alm, smoothstep(3.0, 3.9, level));
              // Fels bricht zuerst an steilen Stellen durch, darüber überall
              float grain = (paintSoft(p * 3.1 + 77.0) - 0.5) * 0.9;
              float bare = max(smoothstep(3.7, 4.2, level + grain), smoothstep(0.2, 0.3, steep + (ragged + grain) * 0.08) * smoothstep(2.2, 3.0, level));
              // Felsrinnen: Schattierung der Oberfläche, verschwinden in der Ferne
              float near = 1.0 - smoothstep(0.05, 0.14, length(fwidth(p)));
              vec2 fall = wn.xz / max(length(wn.xz), 0.001);
              float rough = max(bare, smoothstep(0.18, 0.4, steep) * smoothstep(1.9, 3.0, level)) * mount;
              float gully = 0.0;
              float fine = 0.0;
              if (rough > 0.01) {
                // Neigung aus Nachbarwerten im Gelände (weich, ohne Pixelkorn)
                vec2 h = paintRock(p, fall);
                vec2 hx = paintRock(p + vec2(0.04, 0.0), fall);
                vec2 hz = paintRock(p + vec2(0.0, 0.04), fall);
                vec2 weight = vec2(0.032, 0.055 * near) * rough;
                rockSlope = vec2(dot(hx - h, weight), dot(hz - h, weight)) / 0.04;
                gully = h.x;
                fine = h.y * near;
              }
              land = mix(land, rock * (1.0 + gully * 0.18 + fine * 0.22), bare);
              // Schnee liegt zuerst in Rinnen und auf flachen Stellen, ganz oben flächig
              float line = climb + ragged * 0.6 + grain * 0.5 + (0.55 - h0) * 0.25 - gully * 0.15 - steep * 0.85;
              float cap = smoothstep(3.75, 4.5, line);
              // Schnee deckt die Rinnen weich zu
              rockSlope *= 1.0 - cap * 0.95;
              land = mix(land, vec3(0.86, 0.89, 0.93), cap);
              diffuseColor.rgb = mix(diffuseColor.rgb, land, mount);
            } else {
              diffuseColor.rgb = mix(diffuseColor.rgb, rock, high * 0.7);
            }
          }
          if (mount > 0.0) {
            vec3 tilted = inverseTransformDirection(normal, viewMatrix) - vec3(rockSlope.x, 0.0, rockSlope.y);
            normal = normalize((viewMatrix * vec4(tilted, 0.0)).xyz);
          }
        }`
      );
  };
  material.needsUpdate = true;
}
