// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Tiefenbasiertes Mittelmeer: Eine einmalig gebackene Textur kennt Wassertiefe und Uferabstand
 * des sichtbaren Geländes; der Shader erzeugt daraus Farbverlauf, feine, unregelmäßige Wellen,
 * Himmelsglanz, Sonnenreflexe und Brandung. Nah an der Kamera kommen feinere Lagen dazu. Alle Bewegungen laufen über die Simulationszeit
 * (stehen bei Pause). Das Rauschen kommt aus einer kleinen Textur (billiger als Rechnen).
 *
 * Ganz nah übernehmen die Wellen- und Schaumbilder aus assets/textures/ (erzeugt mit
 * tools/blender/build_water_textures.py). Laden sie nicht, bleibt das gerechnete Meer.
 */

const HD_TEXTURES = { uSeaWaves: 'wasser_wellen', uSeaCurl: 'wasser_kraeusel', uSeaLace: 'wasser_schaum' };

/** Lädt die Nah-Texturen; erst wenn alle da sind, wird `uSeaHd` eingeschaltet. */
function loadHdTextures(uniforms) {
  const loader = new THREE.TextureLoader();
  Promise.all(
    Object.entries(HD_TEXTURES).map(async ([name, file]) => {
      // relativ zu dieser Datei, damit es auch unter einem Unterpfad (GitHub Pages) klappt
      const texture = await loader.loadAsync(new URL(`../../assets/textures/${file}.png`, import.meta.url).href);
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.flipY = false;
      uniforms[name].value = texture;
    })
  )
    .then(() => {
      uniforms.uSeaHd.value = 1;
    })
    .catch((error) => console.warn('Wasser-Texturen nicht ladbar, einfaches Meer bleibt:', error));
}

/** Texel je Welteinheit. */
const RES = 5;
const DEEP_FLOOR = -2.6;
const INF = 1e12;

/** Exakte quadratische Distanztransformation einer Zeile (Felzenszwalb & Huttenlocher). */
function transformLine(f, n, d, v, z) {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    v[++k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/** Abstand (in Texeln) jedes Texels zum nächsten Texel mit `mask === target`. */
function distanceTo(mask, target, width, height) {
  const out = new Float64Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = mask[i] === target ? 0 : INF;
  const n = Math.max(width, height);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) f[y] = out[y * width + x];
    transformLine(f, height, d, v, z);
    for (let y = 0; y < height; y++) out[y * width + x] = d[y];
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) f[x] = out[y * width + x];
    transformLine(f, width, d, v, z);
    for (let x = 0; x < width; x++) out[y * width + x] = Math.sqrt(d[x]);
  }
  return out;
}

/** Trennbarer Box-Weichzeichner; rundet die 1-Einheiten-Facetten des Geländes ab. */
function blur(data, width, height, radius) {
  const tmp = new Float32Array(data.length);
  const pass = (src, dst, step, count, lines, lineStep) => {
    for (let l = 0; l < lines; l++) {
      const base = l * lineStep;
      for (let i = 0; i < count; i++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) sum += src[base + Math.max(0, Math.min(count - 1, i + k)) * step];
        dst[base + i * step] = sum / (radius * 2 + 1);
      }
    }
  };
  pass(data, tmp, 1, width, height, width);
  pass(tmp, data, width, height, width, 1);
}

/**
 * Backt R = Meeresbodenhöhe, G = vorzeichenbehafteter Uferabstand (+ Wasser, − Land),
 * B = Flussnähe (dort keine Brandung).
 *
 * @param {ArrayLike<number>} positions nicht-indizierte Dreiecke des sichtbaren Geländes
 * @param {import('./mapGrid.js').MapGrid} grid
 * @param {import('./riverTerrain.js').RiverTerrain} rivers
 */
export function createSeaDepthTexture(positions, grid, rivers) {
  const width = Math.round(grid.worldWidth * RES);
  const height = Math.round(grid.worldHeight * RES);
  const floor = new Float32Array(width * height).fill(DEEP_FLOOR);
  const p = positions;

  // Gelände von oben in das Höhenraster zeichnen
  for (let i = 0; i < p.length; i += 9) {
    const ax = (p[i] + grid.halfWidth) * RES - 0.5;
    const az = (p[i + 2] + grid.halfHeight) * RES - 0.5;
    const bx = (p[i + 3] + grid.halfWidth) * RES - 0.5;
    const bz = (p[i + 5] + grid.halfHeight) * RES - 0.5;
    const cx = (p[i + 6] + grid.halfWidth) * RES - 0.5;
    const cz = (p[i + 8] + grid.halfHeight) * RES - 0.5;
    const det = (ax - cx) * (bz - cz) - (bx - cx) * (az - cz);
    if (Math.abs(det) < 1e-9) continue;
    const x1 = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx)));
    const z1 = Math.min(height - 1, Math.floor(Math.max(az, bz, cz)));
    for (let z = Math.max(0, Math.ceil(Math.min(az, bz, cz))); z <= z1; z++) {
      for (let x = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); x <= x1; x++) {
        const u = ((x - cx) * (bz - cz) - (bx - cx) * (z - cz)) / det;
        const v = ((ax - cx) * (z - cz) - (x - cx) * (az - cz)) / det;
        if (u < -1e-4 || v < -1e-4 || u + v > 1 + 1e-4) continue;
        floor[z * width + x] = u * p[i + 1] + v * p[i + 4] + (1 - u - v) * p[i + 7];
      }
    }
  }

  const level = grid.waterSurfaceY;
  const land = new Uint8Array(width * height);
  const river = new Float32Array(width * height);
  for (let z = 0, i = 0; z < height; z++) {
    for (let x = 0; x < width; x++, i++) {
      land[i] = floor[i] > level ? 1 : 0;
      const q = rivers.query((x + 0.5) / RES - grid.halfWidth, (z + 0.5) / RES - grid.halfHeight);
      if (q && q.edge < q.bankW + 0.25 && q.strength > 0.5) river[i] = 1;
    }
  }

  const toLand = distanceTo(land, 1, width, height);
  const toWater = distanceTo(land, 0, width, height);
  const shore = new Float32Array(width * height);
  for (let i = 0; i < shore.length; i++) {
    const d = land[i] ? -(toWater[i] - 0.5) : toLand[i] - 0.5;
    shore[i] = Math.max(-4, Math.min(14, d / RES));
  }
  blur(shore, width, height, 1);
  blur(floor, width, height, 3);
  blur(river, width, height, 3);

  const data = new Uint16Array(width * height * 4);
  const half = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < shore.length; i++) {
    data[i * 4] = half(floor[i]);
    data[i * 4 + 1] = half(shore[i]);
    data[i * 4 + 2] = half(river[i]);
    data[i * 4 + 3] = half(1);
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** Lange, sanfte Dünung, auf der die Schiffe wippen: [Länge, Richtung x, Richtung z]. */
const CARRY = [
  [3.7, 0.36, 0.933],
  [2.2, 0.71, -0.704],
  [1.35, 0.52, 0.854],
];

/**
 * Höhe (−1..1) und Neigung der Dünung an einem Punkt. Rein optisch (Wippen der Schiffe);
 * schreibt in `out`, ohne Speicher anzulegen.
 *
 * @param {number} x
 * @param {number} z
 * @param {number} time Simulationszeit
 * @param {{ h: number, sx: number, sz: number }} out
 */
export function seaSwell(x, z, time, out) {
  let h = 0;
  let sx = 0;
  let sz = 0;
  for (let i = 0; i < CARRY.length; i++) {
    const [len, dx, dz] = CARRY[i];
    const k = 6.2831853 / len;
    const phase = (x * dx + z * dz) * k - time * Math.sqrt(k) * 1.25;
    h += Math.sin(phase) / CARRY.length;
    const c = Math.cos(phase) / CARRY.length;
    sx += dx * c;
    sz += dz * c;
  }
  out.h = h;
  out.sx = sx;
  out.sz = sz;
  return out;
}

/**
 * Kachelbares Feld kleiner Wellen: viele kurze Züge in alle Richtungen, mit ganzzahligen
 * Wellenzahlen (nahtlos). RG = Neigung, B = Höhe. In der Ferne mitteln die Mipmaps die
 * Neigungen weg, das Meer wird dort von selbst ruhig.
 */
function createRippleTexture() {
  const size = 256;
  let n = 0x51f3a7;
  const rand = () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return n / 4294967296;
  };
  const slopeX = new Float32Array(size * size);
  const slopeZ = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  const sin = new Float32Array(size);
  for (let i = 0; i < size; i++) sin[i] = Math.sin((i / size) * Math.PI * 2);
  for (let w = 0; w < 72; w++) {
    const angle = rand() * Math.PI * 2;
    const cycles = 4 + rand() * 13;
    const kx = Math.round(Math.cos(angle) * cycles);
    const kz = Math.round(Math.sin(angle) * cycles);
    const k = Math.hypot(kx, kz);
    const phase = Math.floor(rand() * size);
    const amp = 1 / k;
    for (let z = 0, i = 0; z < size; z++) {
      for (let x = 0; x < size; x++, i++) {
        const at = (kx * x + kz * z + phase + size * 64) & (size - 1);
        const cos = sin[(at + size / 4) & (size - 1)];
        slopeX[i] += cos * amp * kx;
        slopeZ[i] += cos * amp * kz;
        height[i] += sin[at] * amp;
      }
    }
  }
  let peakS = 0;
  let peakH = 0;
  for (let i = 0; i < height.length; i++) {
    peakS = Math.max(peakS, Math.abs(slopeX[i]), Math.abs(slopeZ[i]));
    peakH = Math.max(peakH, Math.abs(height[i]));
  }
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < height.length; i++) {
    data[i * 4] = 128 + (slopeX[i] / peakS) * 127;
    data[i * 4 + 1] = 128 + (slopeZ[i] / peakS) * 127;
    data[i * 4 + 2] = 128 + (height[i] / peakH) * 127;
    data[i * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/** Kachelbares Zufallsmuster (deterministisch), 256×256 mit vier unabhängigen Kanälen. */
function createNoiseTexture() {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  let n = 0x2f6e2b1;
  for (let i = 0; i < data.length; i++) {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    data[i] = n >>> 24;
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** Ebene, glatte Wasserfläche; minimal eingerückt, damit sie nicht durch die Querschnittswand flimmert. */
export function createSeaMesh(grid) {
  const geo = new THREE.PlaneGeometry(grid.worldWidth - 0.04, grid.worldHeight - 0.04, 48, 52);
  geo.rotateX(-Math.PI / 2);
  const material = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    transparent: true,
    roughness: 0.55,
    metalness: 0,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.y = grid.waterSurfaceY;
  mesh.receiveShadow = true;
  mesh.name = 'MediterraneanWater';
  return mesh;
}

const PARS = `
  uniform sampler2D uSeaDepth, uSeaNoise, uSeaRipple, uSeaWaves, uSeaCurl, uSeaLace;
  uniform float uSeaHd;
  uniform vec2 uSeaSize;
  uniform float uSeaLevel, uTime, uTide;
  uniform vec3 uShallow, uShelf, uOpen, uAbyss, uSand, uSky, uFoam;
  varying vec3 vSeaPos;

  // Weiches Wertrauschen aus der Textur (eine Zelle = 1 Einheit von p)
  vec4 seaNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return texture2D(uSeaNoise, (i + f + 0.5) / 256.0);
  }

  // Eine Lage kleiner Wellen, gedreht (rot), gestreckt (scale) und treibend (drift)
  vec3 seaRipple(vec2 p, mat2 rot, float scale, vec2 drift) {
    vec3 t = texture2D(uSeaRipple, (rot * p) * scale + drift * uTime) .rgb * 2.0 - 1.0;
    return vec3(t.xy * rot, t.z); // Neigung in Weltrichtung zurückgedreht
  }

  // Mip-Stufe einer 256er-Nah-Textur bei "density" Kacheln je Welteinheit. Selbst gerechnet, weil
  // nur in einem Zweig abgetastet wird (und das billiger ist als textureGrad)
  float seaLod(float px, float density) {
    return max(0.0, log2(px * density * 256.0));
  }

  // Wie oben, aber aus den Nah-Texturen (size = Kachelgröße in Welteinheiten)
  vec3 seaWave(sampler2D map, vec2 p, mat2 rot, float size, vec2 drift, float px) {
    vec3 t = textureLod(map, (rot * p) / size + drift * uTime, seaLod(px, 1.0 / size)).rgb * 2.0 - 1.0;
    return vec3(t.xy * rot, t.z);
  }
`;

const COLOR = `
  vec2 seaXZ = vSeaPos.xz;
  vec3 seaData = texture2D(uSeaDepth, seaXZ / uSeaSize + 0.5).rgb;
  float seaPx = max(length(dFdx(seaXZ)), length(dFdy(seaXZ)));
  float seaDepth = max(0.0, uSeaLevel + uTide - seaData.r);

  // Drei Lagen kleiner Wellen in verschiedenen Richtungen und Größen, leicht verbogen
  vec4 seaBend = seaNoise(seaXZ * 0.34 + vec2(uTime * 0.03, -uTime * 0.021)) - 0.5;
  vec4 seaPatch = seaNoise(seaXZ * 0.075 + vec2(uTime * 0.014, uTime * 0.009));
  vec2 seaP = seaXZ + seaBend.rg * 0.9 + (seaPatch.ba - 0.5) * 3.0;
  vec3 seaA = seaRipple(seaP, mat2(0.980, 0.199, -0.199, 0.980), 0.233, vec2(0.031, 0.012));
  vec3 seaB = seaRipple(seaP, mat2(-0.505, 0.863, -0.863, -0.505), 0.371, vec2(-0.024, 0.043));
  vec3 seaC = seaRipple(seaXZ + seaBend.ba * 2.0, mat2(0.454, 0.891, -0.891, 0.454), 0.083, vec2(0.011, -0.006));
  float seaGroup = 0.55 + 0.9 * seaNoise(seaXZ * 0.27 - vec2(uTime * 0.07, uTime * 0.03) + 31.7).r;
  // Flach am Ufer, aus der Höhe fast ruhig
  float seaRough = (0.45 + 0.55 * smoothstep(0.05, 0.9, seaData.g))
                 * (1.0 - 0.75 * smoothstep(0.008, 0.06, seaPx)) * seaGroup;
  // Nahsicht: zwei feine Wellenlagen, weich nach Abstand zur Kamera eingeblendet; die großen
  // Züge treten dabei zurück, sonst stehen sie als verwaschene Flecken im Bild
  float seaNear = 1.0 - smoothstep(4.5, 11.0, distance(cameraPosition, vSeaPos));
  vec3 seaD = seaRipple(seaXZ + seaBend.rg * 0.3, mat2(0.829, 0.559, -0.559, 0.829), 0.71, vec2(0.052, 0.021));
  vec3 seaE = seaRipple(seaXZ + seaBend.ba * 0.18, mat2(-0.259, 0.966, -0.966, -0.259), 1.53, vec2(-0.047, 0.083));
  float seaFine = seaNear * (0.5 + 0.5 * smoothstep(0.05, 0.9, seaData.g)) * (0.6 + 0.4 * seaGroup);
  float seaCrest = (seaD.z * 0.6 + seaE.z * 0.4) * seaFine;
  float seaBig = 1.0 - 0.62 * seaNear;
  vec2 seaSlope = (seaA.xy * 0.135 + seaB.xy * 0.1 + seaC.xy * 0.06) * seaRough * seaBig
                + (seaD.xy * 0.125 + seaE.xy * 0.085) * seaFine;
  float seaH = (seaA.z * 0.55 + seaB.z * 0.45) * seaRough * seaBig;

  // Ganz nah: drei Lagen klarer kleiner Wellen, verschieden groß, gedreht und treibend
  float seaHd = uSeaHd * (1.0 - smoothstep(3.6, 7.5, distance(cameraPosition, vSeaPos)));
  // Mittlere Pixelgröße: schärfer als der größte Wert, ohne zu flimmern
  float seaTexel = sqrt(length(dFdx(seaXZ)) * length(dFdy(seaXZ)));
  float seaCaustic = 0.0;
  if (seaHd > 0.001) {
    vec2 q = seaXZ + seaBend.rg * 0.34 + seaBend.ba * 0.12;
    vec3 w1 = seaWave(uSeaWaves, q, mat2(0.921, 0.389, -0.389, 0.921), 1.93, vec2(0.043, 0.019), seaTexel);
    vec3 w2 = seaWave(uSeaWaves, q, mat2(-0.211, 0.978, -0.978, -0.211), 1.07, vec2(-0.071, 0.052), seaTexel);
    vec3 w3 = seaWave(uSeaCurl, q + w1.xy * 0.03, mat2(-0.801, -0.599, 0.599, -0.801), 0.89, vec2(0.093, -0.067), seaTexel);
    // Windflecken: mal kräuselt es stärker, mal ist es glatter
    float calm = (0.55 + 0.45 * smoothstep(0.04, 0.8, seaData.g)) * (0.62 + 0.42 * seaGroup);
    seaSlope = mix(seaSlope, (w1.xy * 0.115 + w2.xy * 0.085 + w3.xy * 0.055) * calm, seaHd);
    seaH = mix(seaH, 0.0, seaHd);
    seaCrest = mix(seaCrest, (w1.z * 0.5 + w2.z * 0.32 + w3.z * 0.18) * calm, seaHd);
    // Lichtnetz auf dem Grund des seichten Wassers
    if (seaDepth < 0.7) {
      float c1 = textureLod(uSeaLace, q * 0.82 + w1.xy * 0.03 + uTime * vec2(0.017, 0.011), seaLod(seaTexel, 0.82)).r;
      float c2 = textureLod(uSeaLace, q.yx * 1.19 + w2.xy * 0.03 - uTime * vec2(0.013, 0.019), seaLod(seaTexel, 1.19)).r;
      seaCaustic = c1 * c2 * (1.0 - smoothstep(0.15, 0.7, seaDepth)) * smoothstep(0.02, 0.12, seaDepth) * seaHd;
    }
  }

  vec3 seaCol = mix(uShallow, uShelf, smoothstep(0.22, 0.85, seaDepth));
  seaCol = mix(seaCol, uOpen, smoothstep(0.65, 1.7, seaDepth));
  // Tiefenverlauf auch weit draußen: mit dem Uferabstand wird das Meer dunkler
  seaCol = mix(seaCol, uAbyss, smoothstep(1.4, 12.0, seaData.g + (seaPatch.g - 0.5) * 5.0) * 0.9);
  // Heller türkiser Saum nach Uferabstand, auch wo der Grund steil abfällt
  seaCol = mix(seaCol, uShallow, (1.0 - smoothstep(0.1, 2.3, seaData.g)) * 0.5);
  // Sandiger Grund schimmert im seichten Saum durch
  seaCol = mix(seaCol, uSand, (1.0 - smoothstep(0.04, 0.34, seaDepth)) * 0.7);
  // Weiche Windfelder, ohne Streifen
  seaCol *= 0.93 + seaPatch.r * 0.14;
  // Sonnenzugewandte Flanken etwas heller, Täler etwas dunkler
  float seaShade = clamp(dot(seaSlope, vec2(0.37, 0.93)) * 0.9 + seaH * 0.07, -0.11, 0.13);
  seaCol = mix(seaCol * (1.0 + min(seaShade, 0.0)), uShallow * 1.18, max(seaShade, 0.0) * 0.8);
  // Aus der Nähe satteres Wasser mit dunklen Tälern und hellen Rücken
  seaCol *= mix(vec3(1.0), vec3(0.74, 0.87, 0.93), seaNear);
  seaCol *= 1.0 + clamp(seaCrest * mix(0.55, 0.2, seaHd), -0.2, 0.2);
  seaCol += vec3(0.32, 0.4, 0.3) * seaCaustic;
  diffuseColor.rgb = seaCol;
  // Nah sieht man an der Küste weiter auf den Grund
  diffuseColor.a = mix(mix(0.5, 1.0, smoothstep(0.02, 0.36, seaDepth)),
                       mix(0.24, 0.97, smoothstep(0.02, 1.0, seaDepth)), seaHd);
`;

const NORMAL = `
  vec3 seaN = normalize(vec3(-seaSlope.x * 0.6, 1.0, -seaSlope.y * 0.6));
  normal = normalize((viewMatrix * vec4(seaN, 0.0)).xyz);
`;

const LIGHT = `
  vec3 seaV = normalize(cameraPosition - vSeaPos);
  // Für die Spiegelung steiler gerechnet, damit die Wellen auch von oben lesbar bleiben
  float seaSteep = mix(1.6, 1.55, seaHd);
  vec3 seaM = normalize(vec3(-seaSlope.x * seaSteep, 1.0, -seaSlope.y * seaSteep));
  float fresnel = pow(1.0 - clamp(dot(seaM, seaV), 0.0, 1.0), 3.0);
  vec3 seaSkyCol = uSky * mix(vec3(1.0), vec3(0.72, 0.93, 1.04), seaNear);
  outgoingLight = mix(outgoingLight, seaSkyCol, clamp(fresnel * mix(0.7, 0.55, seaHd), 0.0, 0.3 - 0.06 * seaNear - 0.05 * seaHd));
  diffuseColor.a = min(1.0, diffuseColor.a + fresnel * 0.35);

  // Sonnenreflexe: weiche, quer liegende Lichtstriche auf den passend geneigten Flanken
  float seaCalm = 1.0 - smoothstep(0.007, 0.018, seaPx);
  float glint = pow(max(dot(reflect(-seaV, seaM), normalize(vec3(-0.22, 0.8, -0.56))), 0.0), 110.0);
  float spark = smoothstep(0.62, 0.86, seaNoise(vec2(seaXZ.x * 9.0 + uTime * 1.1, seaXZ.y * 26.0 - uTime * 1.8)).g);
  // Die gestreckten Lichtstriche nur aus der Ferne; nah wären es weiße Schmierer
  outgoingLight += vec3(1.0, 0.92, 0.74) * glint * (0.02 + 0.02 * seaCalm + spark * 0.22 * seaCalm * (1.0 - seaNear));
  // Nah: kleine Glanzlichter auf den Wellenrücken
  float twinkle = smoothstep(0.52, 0.74, seaNoise(seaXZ * 13.0 + vec2(uTime * 0.5, -uTime * 0.35)).b);
  float ridge = smoothstep(0.2, 0.42, seaCrest);
  outgoingLight += vec3(1.0, 0.93, 0.78) * seaNear * (1.0 - seaHd) * (ridge * twinkle * 0.045 + glint * 0.018);
  // Ganz nah: schmale Sonnenfunken auf den zur Sonne geneigten Flanken; bei zu grobem Raster aus
  float sun = max(dot(reflect(-seaV, seaM), normalize(vec3(-0.12, 0.66, -0.74))), 0.0);
  outgoingLight += vec3(1.0, 0.93, 0.77) * (pow(sun, 260.0) * 0.24 + pow(sun, 24.0) * 0.016)
                 * seaHd * (1.0 - smoothstep(0.007, 0.018, seaPx));

  // Brandung: unruhiger, vor- und zurücklaufender Saum plus anrollende Wellenlinien
  float shoreD = seaData.g + uTide * 2.4;
  float ragged = seaNoise(seaXZ * 2.6 + vec2(uTime * 0.16, -uTime * 0.11)).r - 0.5;
  float swash = sin(uTime * 1.15 + seaPatch.b * 14.0);
  float reach = shoreD - swash * 0.07;
  float line = 1.0 - smoothstep(0.04, 0.17 + seaPx, reach + ragged * 0.14);
  float band = fract(shoreD * 1.35 + uTime * 0.27 + seaNoise(seaXZ * 0.42).g * 1.8);
  float roll = smoothstep(0.0, 0.07, band) * (1.0 - smoothstep(0.07, 0.5, band));
  float lace = seaNoise(seaXZ * 5.5 + vec2(-uTime * 0.2, uTime * 0.26)).a;
  float surf = roll * (1.0 - smoothstep(0.3, 1.1, shoreD))
             * smoothstep(0.22, 0.62, seaNoise(seaXZ * 1.25 - uTime * 0.08).b)
             * (0.45 + 0.75 * smoothstep(0.3, 0.7, lace));
  surf *= 1.0 - smoothstep(0.06, 0.15, seaPx);
  float thin = clamp(0.11 / max(seaPx, 1e-4), 0.4, 1.0);
  float open_ = 1.0 - smoothstep(0.05, 0.5, seaData.b);
  float foam = clamp((line * (0.82 + ragged * 0.4 + lace * 0.25) * thin + surf * 0.45) * open_, 0.0, 0.9);
  // Nah zerfällt der Ufersaum in ein feines Netz statt in milchige Flächen
  vec2 seaFroth = seaXZ + vec2(seaD.x, seaE.y) * 0.06;
  float froth = seaNoise(seaFroth * 9.0 + vec2(uTime * 0.25, -uTime * 0.18)).r * 0.6
              + seaNoise(seaFroth * 19.0 - vec2(uTime * 0.2, uTime * 0.3)).g * 0.4;
  foam *= mix(1.0, smoothstep(0.28, 0.68, froth) * 1.15, seaNear * (1.0 - seaHd));
  if (seaHd > 0.001 && foam > 0.001) {
    float l1 = textureLod(uSeaLace, seaFroth * 1.7 + vec2(uTime * 0.05, -uTime * 0.035), seaLod(seaTexel, 1.7)).r;
    float l2 = textureLod(uSeaLace, seaFroth.yx * 3.9 - uTime * vec2(0.04, 0.07), seaLod(seaTexel, 3.9)).r;
    foam = mix(foam, min(0.95, foam * smoothstep(0.12, 0.85, l1 * 0.7 + l2 * 0.5) * 1.5), seaHd);
  }
  outgoingLight = mix(outgoingLight, uFoam, foam);
  diffuseColor.a = max(diffuseColor.a, foam);
  #include <opaque_fragment>
`;

/**
 * Ergänzt das Meer-Material um Tiefe, Wellen, Glanz und Brandung.
 * Verkettet die Kriegsnebel-Injektion, muss also nach dieser aufgerufen werden.
 *
 * @param {THREE.Material} material
 * @param {object} opts
 * @param {THREE.Texture} opts.depth
 * @param {import('./mapGrid.js').MapGrid} opts.grid
 * @param {{ value: number }} opts.time Simulationszeit (steht bei Pause)
 * @param {{ value: number }} opts.tide aktueller Tidenhub
 */
export function injectSeaShader(material, { depth, grid, time, tide }) {
  const compile = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey();
  const color = (hex) => ({ value: new THREE.Color(hex) });
  const noise = createNoiseTexture();
  const ripple = createRippleTexture();
  material.addEventListener('dispose', () => {
    noise.dispose();
    ripple.dispose();
    depth.dispose();
  });
  const uniforms = {
    uSeaDepth: { value: depth },
    uSeaNoise: { value: noise },
    uSeaRipple: { value: ripple },
    uSeaWaves: { value: null },
    uSeaCurl: { value: null },
    uSeaLace: { value: null },
    uSeaHd: { value: 0 },
    uSeaSize: { value: new THREE.Vector2(grid.worldWidth, grid.worldHeight) },
    uSeaLevel: { value: grid.waterSurfaceY },
    uTime: time,
    uTide: tide,
    uShallow: color('#52cfc2'),
    uShelf: color('#2a9fb0'),
    uOpen: color('#1b74a4'),
    uAbyss: color('#14558a'),
    uSand: color('#c9dca6'),
    uSky: color('#b6dbe8'),
    uFoam: color('#fbfdf8'),
  };

  loadHdTextures(uniforms);
  material.addEventListener('dispose', () => {
    for (const name in HD_TEXTURES) uniforms[name].value?.dispose();
  });

  material.customProgramCacheKey = () => `${baseKey}|sea-v6`;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTide;\nuniform vec2 uSeaSize;\nvarying vec3 vSeaPos;')
      .replace(
        '#include <project_vertex>',
        `// Am Kartenrand ohne Tidenhub, damit die Fläche bündig auf der Querschnittswand liegt
        vec2 rim = uSeaSize * 0.5 - abs(position.xz);
        transformed.y -= uTide * (1.0 - smoothstep(0.0, 2.6, min(rim.x, rim.y)));
        vSeaPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #include <project_vertex>`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${COLOR}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${NORMAL}`)
      .replace('#include <opaque_fragment>', LIGHT);
  };
  material.needsUpdate = true;
}
