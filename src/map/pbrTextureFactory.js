// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Prozedurale, deterministische und nahtlos kachelbare PBR-Textursätze (0 KB Asset-Last).
 *
 * Kanäle:
 * - albedoMap: Helligkeits-Detail als Faktor (lineare Daten, 0.8 = neutral), tönt die Vertex-Farben
 * - normalMap: Tangenten-Normalen per Sobel aus der Höhenkarte
 * - aoMap / roughnessMap: eine gemeinsame ORM-Textur (R = AO, G = Rauheit, absolut)
 *
 * @typedef {{ albedoMap: THREE.DataTexture, normalMap: THREE.DataTexture,
 *             roughnessMap: THREE.DataTexture, aoMap: THREE.DataTexture }} PbrSet
 */

const SIZE = 256;

/** Neutralwert der Albedo-Faktor-Textur. */
export const ALBEDO_NEUTRAL = 0.8;

function hash(x, y, seed) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/** Kachelbares Value-Noise: `fx`/`fy` ganzzahlige Zellen je Kachel, u/v in [0, 1). */
export function tileNoise(u, v, fx, fy, seed) {
  const x = u * fx;
  const y = v * fy;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  let tx = x - x0;
  let ty = y - y0;
  tx *= tx * (3 - 2 * tx);
  ty *= ty * (3 - 2 * ty);
  const ax = ((x0 % fx) + fx) % fx;
  const ay = ((y0 % fy) + fy) % fy;
  const bx = (ax + 1) % fx;
  const by = (ay + 1) % fy;
  const top = hash(ax, ay, seed) * (1 - tx) + hash(bx, ay, seed) * tx;
  const bottom = hash(ax, by, seed) * (1 - tx) + hash(bx, by, seed) * tx;
  return top * (1 - ty) + bottom * ty;
}

/** Fraktales Rauschen, Ergebnis in [0, 1]. */
function fbm(u, v, fx, fy, seed, octaves = 4) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const s = 1 << o;
    sum += tileNoise(u, v, fx * s, fy * s, seed + o * 17) * amp;
    norm += amp;
    amp *= 0.5;
  }
  return sum / norm;
}

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/**
 * Oberflächen-Rezepte: schreiben je Texel Höhe, Albedo-Faktor, Rauheit und AO in `out`.
 * @type {Record<string, { strength: number, sample: (u: number, v: number, out: any) => void }>}
 */
const RECIPES = {
  // Mediterraner Boden: feine organische Körnung
  soil: {
    strength: 2.2,
    sample(u, v, out) {
      const clumps = fbm(u, v, 6, 6, 11);
      const grain = fbm(u, v, 48, 48, 23, 3);
      out.h = clumps * 0.55 + grain * 0.45;
      out.albedo = 0.8 + (clumps - 0.5) * 0.28 + (grain - 0.5) * 0.3;
      out.rough = 0.88 + (grain - 0.5) * 0.12;
      out.ao = 0.82 + smooth(0.3, 0.6, out.h) * 0.18;
    },
  },
  // Alpen-/Apennin-Fels: scharfe Grate (Ridged Noise) + glatte Quarz-Sprenkel
  rock: {
    strength: 4.5,
    sample(u, v, out) {
      const ridge = 1 - Math.abs(fbm(u, v, 5, 5, 41) * 2 - 1);
      const strata = 1 - Math.abs(fbm(u, v, 3, 12, 43, 3) * 2 - 1);
      const quartz = tileNoise(u, v, 96, 96, 47) > 0.86 ? 1 : 0;
      out.h = ridge * ridge * 0.65 + strata * 0.35 + quartz * 0.04;
      out.albedo = 0.8 + (out.h - 0.55) * 0.34 + quartz * 0.16;
      out.rough = quartz ? 0.3 : 0.8;
      out.ao = 0.7 + smooth(0.2, 0.75, out.h) * 0.3;
    },
  },
  // Travertin-Quader: versetzte Fugen + verwitterte Poren
  travertine: {
    strength: 3.0,
    sample(u, v, out) {
      const rows = 8;
      const row = Math.floor(v * rows);
      const bu = (u * 4 + (row % 2) * 0.5) % 1;
      const bv = (v * rows) % 1;
      const joint = 1 - smooth(0.02, 0.07, Math.min(bu, 1 - bu) * 2) * smooth(0.04, 0.14, Math.min(bv, 1 - bv));
      const block = hash(Math.floor(u * 4 + (row % 2) * 0.5) % 4, row, 61);
      const pores = fbm(u, v, 24, 48, 67, 3);
      out.h = (1 - joint) * 0.7 + pores * 0.3;
      out.albedo = 0.8 + (block - 0.5) * 0.12 + (pores - 0.5) * 0.2 - joint * 0.16;
      out.rough = 0.62 + (pores - 0.5) * 0.16 + joint * 0.2;
      out.ao = 1 - joint * 0.35;
    },
  },
  // Terrakotta: gerippte Dachziegel (Mönch/Nonne) mit Reihenkanten
  terracotta: {
    strength: 3.4,
    sample(u, v, out) {
      const col = Math.floor(u * 8);
      const rib = Math.sin(((u * 8) % 1) * Math.PI);
      const course = (v * 6) % 1;
      const tone = hash(col, Math.floor(v * 6), 71);
      const grain = fbm(u, v, 32, 32, 73, 3);
      out.h = rib * 0.7 + course * 0.25 + grain * 0.05;
      out.albedo = 0.8 + (tone - 0.5) * 0.22 + (rib - 0.6) * 0.14 + (grain - 0.5) * 0.12;
      out.rough = 0.75 + (grain - 0.5) * 0.12;
      out.ao = 0.68 + rib * 0.24 + smooth(0, 0.18, course) * 0.08;
    },
  },
  // Geöltes Walnussholz: verzerrte Jahresringe entlang u
  walnut: {
    strength: 1.2,
    sample(u, v, out) {
      const warp = fbm(u, v, 3, 3, 83, 3);
      const rings = 0.5 + 0.5 * Math.sin((v * 14 + warp * 3) * Math.PI * 2);
      const fibre = tileNoise(u, v, 6, 128, 89);
      out.h = rings * 0.4 + fibre * 0.6;
      out.albedo = 0.8 + (rings - 0.5) * 0.3 + (fibre - 0.5) * 0.24;
      out.rough = 0.48 + (fibre - 0.5) * 0.14;
      out.ao = 0.9 + fibre * 0.1;
    },
  },
  // Gebürstetes, patiniertes Messing
  brass: {
    strength: 0.8,
    sample(u, v, out) {
      const brush = tileNoise(u, v, 4, 128, 97) * 0.6 + tileNoise(u, v, 8, 256, 101) * 0.4;
      const patina = smooth(0.52, 0.78, fbm(u, v, 5, 5, 103));
      out.h = brush;
      out.albedo = 0.8 + (brush - 0.5) * 0.18 - patina * 0.14;
      out.rough = 0.32 + (brush - 0.5) * 0.1 + patina * 0.28;
      out.ao = 1;
    },
  },
};

function makeTexture(data, anisotropy) {
  const tex = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * @param {keyof typeof RECIPES} name
 * @param {THREE.WebGLRenderer} renderer
 * @returns {PbrSet}
 */
export function createPbrSet(name, renderer) {
  const recipe = RECIPES[name];
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const count = SIZE * SIZE;
  const height = new Float32Array(count);
  const albedo = new Uint8Array(count * 4);
  const orm = new Uint8Array(count * 4);
  const normal = new Uint8Array(count * 4);
  const out = { h: 0, albedo: 0, rough: 0, ao: 0 };

  for (let y = 0, i = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++, i++) {
      recipe.sample(x / SIZE, y / SIZE, out);
      height[i] = out.h;
      const a = Math.round(clamp01(out.albedo) * 255);
      albedo.set([a, a, a, 255], i * 4);
      orm.set([Math.round(clamp01(out.ao) * 255), Math.round(clamp01(out.rough) * 255), 0, 255], i * 4);
    }
  }

  const at = (x, y) => height[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)];
  for (let y = 0, i = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++, i++) {
      // Sobel mit Umbruch an den Rändern (bleibt kachelbar)
      const dx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const dy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      const nx = -dx * recipe.strength * 0.5;
      const ny = -dy * recipe.strength * 0.5;
      const len = Math.hypot(nx, ny, 1);
      normal.set(
        [Math.round((nx / len) * 127 + 128), Math.round((ny / len) * 127 + 128), Math.round((1 / len) * 127 + 128), 255],
        i * 4
      );
    }
  }

  const ormMap = makeTexture(orm, anisotropy);
  return {
    albedoMap: makeTexture(albedo, anisotropy),
    normalMap: makeTexture(normal, anisotropy),
    roughnessMap: ormMap,
    aoMap: ormMap,
  };
}

/**
 * Weiches, kachelbares Wolkenfeld für die wandernden Wolkenschatten (R = Bedeckung).
 */
export function createCloudTexture() {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0, i = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++, i++) {
      const cover = smooth(0.46, 0.68, fbm(x / SIZE, y / SIZE, 4, 4, 131, 4));
      data.set([Math.round(cover * 255), 0, 0, 255], i * 4);
    }
  }
  return makeTexture(data, 1);
}
