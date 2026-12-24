// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Selbst gezeichnete Blattformen (Atlas, keine fremden Bilder): 4 × 2 Kacheln.
 * Farbe = Helligkeit je Blatt (die eigentliche Farbe kommt aus den Vertices), Alpha = Blattumriss.
 */

const TILE = 256;
const COLS = 4;
const ROWS = 2;
/** Kachel je Blattart: [Spalte, Zeile]. `solid` ist deckend weiß (Stämme, Äste, Steine, Gras). */
export const TILES = Object.freeze({
  broad: [0, 0],
  olive: [1, 0],
  needle: [2, 0],
  cypress: [3, 0],
  fir: [0, 1],
  macchia: [1, 1],
  frond: [2, 1],
  solid: [3, 1],
});
export const ALPHA_TEST = 0.45;

/** Atlas-Koordinaten zu Kachel-Koordinaten (u, v in 0..1, mit etwas Rand). */
export function tileUv(tile, u, v) {
  const [c, r] = TILES[tile];
  return [(c + 0.01 + u * 0.98) / COLS, (r + 0.01 + v * 0.98) / ROWS];
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Zeichenfläche einer Kachel in Kachel-Koordinaten 0..1. */
function painter(data, width, [col, row]) {
  const x0 = col * TILE;
  const y0 = row * TILE;
  /** Spitz zulaufendes Blatt mit heller Mittelrippe von (x, y) in Richtung `angle`. */
  return (x, y, angle, length, half, shade) => {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const reach = (length + half) * TILE;
    const px = x * TILE;
    const py = y * TILE;
    const lo = (v) => Math.max(0, Math.floor(v - reach));
    const hi = (v) => Math.min(TILE - 1, Math.ceil(v + reach));
    for (let j = lo(py); j <= hi(py); j++) {
      for (let i = lo(px); i <= hi(px); i++) {
        const ax = (i + 0.5 - px) / TILE;
        const ay = (j + 0.5 - py) / TILE;
        const along = (ax * dx + ay * dy) / length;
        if (along < 0 || along > 1) continue;
        const across = ay * dx - ax * dy;
        const w = half * Math.pow(Math.sin(Math.PI * Math.min(0.999, along * 0.9 + 0.05)), 0.75);
        const cover = Math.min(1, (w - Math.abs(across)) * TILE + 0.5);
        if (cover <= 0) continue;
        const o = ((y0 + j) * width + x0 + i) * 4;
        // Zwei Blatthälften unterschiedlich hell, Mittelrippe als feiner Strich
        const rib = Math.abs(across) * TILE < 0.9 ? 1.16 : across > 0 ? 1.04 : 0.92;
        const value = Math.min(255, shade * rib * (0.9 + along * 0.14) * 255);
        const k = data[o + 3] === 0 ? 1 : cover;
        data[o] += (value - data[o]) * k;
        data[o + 1] += (value - data[o + 1]) * k;
        data[o + 2] += (value - data[o + 2]) * k;
        data[o + 3] = Math.max(data[o + 3], cover * 255);
      }
    }
  };
}

/** Zweig mit Blättern ringsum: ergibt einen lockeren, rundlichen Büschel. */
function cluster(leaf, random, { count, length, half, radius, twigs }) {
  for (let t = 0; t < twigs; t++) {
    const a = (t / twigs) * Math.PI * 2 + random() * 0.6;
    leaf(0.5, 0.5, a, radius * (0.7 + random() * 0.25), 0.008, 0.52);
  }
  for (let i = 0; i < count; i++) {
    const a = i * 2.4 + random() * 0.6;
    const d = Math.sqrt((i + 0.5) / count) * (radius - length * 0.95) * (0.85 + random() * 0.3);
    const out = a + (random() - 0.5) * 1.5;
    const size = 0.8 + random() * 0.4;
    // Außen liegende (später gemalte) Blätter heller
    leaf(0.5 + Math.cos(a) * d, 0.5 + Math.sin(a) * d, out, length * size, half * size, 0.62 + random() * 0.26 + (i / count) * 0.14);
  }
}

/** Nadelbüschel: feine Nadeln von mehreren kurzen Trieben aus. */
function needles(leaf, random) {
  for (let t = 0; t < 26; t++) {
    const a = t * 2.4 + random();
    const d = Math.sqrt((t + 0.5) / 26) * 0.29;
    const x = 0.5 + Math.cos(a) * d;
    const y = 0.5 + Math.sin(a) * d;
    const shade = 0.62 + random() * 0.24 + (t / 26) * 0.16;
    for (let n = 0; n < 17; n++) leaf(x, y, (n / 17) * Math.PI * 2 + random() * 0.4, 0.11 + random() * 0.07, 0.0085, shade * (0.9 + random() * 0.2));
  }
}

/** Zypressenzweig: nach oben (v = 1) strebende, schuppige Triebe in einer länglichen Fahne. */
function sprigs(leaf, random) {
  leaf(0.5, 0.02, Math.PI / 2, 0.8, 0.02, 0.5);
  for (let i = 0; i < 130; i++) {
    const t = random();
    const wide = 0.3 * Math.sin(Math.PI * (t * 0.82 + 0.13));
    const x = 0.5 + (random() - 0.5) * 2 * wide;
    const y = 0.04 + t * 0.74;
    const lean = Math.PI / 2 - (x - 0.5) * 1.3 + (random() - 0.5) * 0.4;
    leaf(x, y, lean, 0.11 + random() * 0.09, 0.019, 0.58 + random() * 0.3 + t * 0.14);
  }
}

/** Tannenzweig von der Basis (v = 0) zur Spitze: Mittelast mit dicht benadelten Seitentrieben. */
function firSpray(leaf, random) {
  leaf(0.5, 0, Math.PI / 2, 0.98, 0.022, 0.5);
  for (let i = 0; i < 13; i++) {
    const t = 0.04 + (i / 13) * 0.82;
    for (const side of [-1, 1]) {
      const angle = Math.PI / 2 - side * (1.05 - t * 0.35);
      const length = 0.44 * (1 - t * 0.68);
      const shade = 0.6 + random() * 0.2 + t * 0.2;
      leaf(0.5, t, angle, length, 0.02, shade);
      for (let n = 1; n < 8; n++) {
        const f = (n / 8) * length;
        for (const s of [-1, 1]) leaf(0.5 + Math.cos(angle) * f, t + Math.sin(angle) * f, angle + s * 0.85, 0.065, 0.011, shade * (0.92 + random() * 0.2));
      }
    }
  }
  for (const s of [-0.6, -0.3, 0, 0.3, 0.6]) leaf(0.5, 0.85, Math.PI / 2 + s, 0.13, 0.014, 0.95);
}

/** Palmwedel: Mittelrippe in v-Richtung mit schmalen, schräg gestellten Fiedern. */
function frond(leaf, random) {
  leaf(0.5, 0, Math.PI / 2, 0.99, 0.018, 0.75);
  for (let i = 0; i < 24; i++) {
    const t = 0.04 + (i / 24) * 0.88;
    const length = 0.5 * Math.sin(Math.PI * (t * 0.82 + 0.14));
    for (const side of [-1, 1]) {
      const angle = Math.PI / 2 - side * (1.08 - t * 0.55) + (random() - 0.5) * 0.14;
      leaf(0.5, t, angle, length, 0.021, 0.68 + random() * 0.3);
    }
  }
}

/** Mittelwert der deckenden Texel in die durchsichtigen schreiben (keine dunklen Säume). */
function dilate(data, width, [col, row]) {
  let sum = 0;
  let n = 0;
  for (let j = 0; j < TILE; j++) {
    for (let i = 0; i < TILE; i++) {
      const o = ((row * TILE + j) * width + col * TILE + i) * 4;
      if (data[o + 3] > 127) {
        sum += data[o];
        n++;
      }
    }
  }
  const mean = n ? sum / n : 255;
  for (let j = 0; j < TILE; j++) {
    for (let i = 0; i < TILE; i++) {
      const o = ((row * TILE + j) * width + col * TILE + i) * 4;
      if (data[o + 3] === 0) data[o] = data[o + 1] = data[o + 2] = mean;
    }
  }
}

/**
 * Mipmap-Kette, bei der jede Kachel ihren Deckungsanteil behält: Sonst würden die Kronen
 * in der Ferne durchsichtig und dünn.
 */
function mipmaps(base, width, height) {
  const coverage = (level, w, x0, y0, size, scale) => {
    let n = 0;
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) if (level[((y0 + j) * w + x0 + i) * 4 + 3] * scale >= ALPHA_TEST * 255) n++;
    }
    return n / (size * size);
  };
  const tiles = Object.values(TILES).map(([c, r]) => ({ c, r, target: coverage(base, width, c * TILE, r * TILE, TILE, 1) }));
  const levels = [{ data: base, width, height }];
  let raw = base;
  let w = width;
  let h = height;
  while (w > 1 || h > 1) {
    const nw = Math.max(1, w >> 1);
    const nh = Math.max(1, h >> 1);
    const next = new Uint8Array(nw * nh * 4);
    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        for (let k = 0; k < 4; k++) {
          let v = 0;
          for (let j = 0; j < 2; j++) {
            for (let i = 0; i < 2; i++) v += raw[(Math.min(h - 1, y * 2 + j) * w + Math.min(w - 1, x * 2 + i)) * 4 + k];
          }
          next[(y * nw + x) * 4 + k] = v / 4;
        }
      }
    }
    raw = next;
    w = nw;
    h = nh;
    const data = next.slice();
    const size = TILE >> (levels.length);
    if (size >= 4) {
      for (const tile of tiles) {
        let lo = 0.5;
        let hi = 4;
        for (let step = 0; step < 10; step++) {
          const mid = (lo + hi) / 2;
          if (coverage(next, w, tile.c * size, tile.r * size, size, mid) < tile.target) lo = mid;
          else hi = mid;
        }
        for (let j = 0; j < size; j++) {
          for (let i = 0; i < size; i++) {
            const o = ((tile.r * size + j) * w + tile.c * size + i) * 4 + 3;
            data[o] = Math.min(255, next[o] * hi);
          }
        }
      }
    }
    levels.push({ data, width: w, height: h });
  }
  return levels;
}

/** @type {THREE.DataTexture | null} */
let cached = null;

/** Gemeinsamer Blatt-Atlas (einmal erzeugt). */
export function foliageTexture() {
  if (cached) return cached;
  const width = TILE * COLS;
  const height = TILE * ROWS;
  const data = new Uint8Array(width * height * 4);
  const draw = (tile, paint) => {
    paint(painter(data, width, TILES[tile]), rng(911 + TILES[tile][0] * 7 + TILES[tile][1] * 31));
    dilate(data, width, TILES[tile]);
  };
  draw('broad', (leaf, r) => cluster(leaf, r, { count: 70, length: 0.17, half: 0.05, radius: 0.49, twigs: 5 }));
  draw('olive', (leaf, r) => cluster(leaf, r, { count: 100, length: 0.17, half: 0.024, radius: 0.49, twigs: 8 }));
  draw('needle', needles);
  draw('cypress', sprigs);
  draw('fir', firSpray);
  draw('macchia', (leaf, r) => cluster(leaf, r, { count: 110, length: 0.115, half: 0.036, radius: 0.48, twigs: 6 }));
  draw('frond', frond);
  const [sc, sr] = TILES.solid;
  for (let j = 0; j < TILE; j++) data.fill(255, ((sr * TILE + j) * width + sc * TILE) * 4, ((sr * TILE + j) * width + (sc + 1) * TILE) * 4);

  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.mipmaps = mipmaps(data, width, height);
  texture.generateMipmaps = false;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  cached = texture;
  return texture;
}

/** Setzt Blatt-Atlas, Ausschnitt-Schwelle und Beidseitigkeit auf ein Pflanzen-Material. */
export function useFoliage(material) {
  material.map = foliageTexture();
  material.alphaTest = ALPHA_TEST;
  // Weiche Blattkanten über die Kantenglättung: flimmert beim Schwenken weniger
  material.alphaToCoverage = !new URLSearchParams(globalThis.location?.search ?? '').has('hartekanten');
  material.side = THREE.DoubleSide;
  return material;
}

/**
 * Blattflächen behalten von hinten dieselbe (nach außen zeigende) Normale und wiegen sich im
 * Wind (Attribut `sway`, Simulationszeit: steht bei Pause). Nach Kriegsnebel-Injektion aufrufen.
 * @param {THREE.Material} material
 * @param {{ value: number } | null} time null: ohne eigenen Wind
 */
export function injectFoliage(material, time) {
  const compile = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${baseKey}|foliage-${!!time}`;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal = normalize(vNormal);'
    );
    if (!time) return;
    shader.uniforms.uWindTime = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float sway;\nuniform float uWindTime;')
      .replace(
        '#include <project_vertex>',
        `{
          vec3 windAt = position;
          #ifdef USE_INSTANCING
            windAt += instanceMatrix[3].xyz;
          #endif
          float gust = sin(uWindTime * 1.5 + windAt.x * 1.3 + windAt.z * 0.9);
          float flutter = sin(uWindTime * 3.7 + windAt.x * 11.0 + windAt.y * 13.0 + windAt.z * 7.0);
          transformed.x += sway * (0.014 * gust + 0.005 * flutter);
          transformed.z += sway * (0.008 * gust - 0.004 * flutter);
        }
        #include <project_vertex>`
      );
  };
  material.needsUpdate = true;
}
