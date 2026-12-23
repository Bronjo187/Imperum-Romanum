// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Tiefenbasiertes Mittelmeer: Eine einmalig gebackene Textur kennt Wassertiefe und Uferabstand
 * des sichtbaren Geländes; der Shader erzeugt daraus Farbverlauf, Fresnel-Glanz, Wellen,
 * Glitzern und Brandung. Alle Bewegungen laufen über die Simulationszeit (stehen bei Pause).
 */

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
    shore[i] = Math.max(-4, Math.min(8, d / RES));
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
  uniform sampler2D uSeaDepth;
  uniform vec2 uSeaSize;
  uniform float uSeaLevel, uTime, uTide;
  uniform vec3 uShallow, uShelf, uOpen, uAbyss, uSand, uSky, uFoam;
  varying vec3 vSeaPos;

  float seaHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float seaNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(seaHash(i), seaHash(i + vec2(1.0, 0.0)), f.x),
               mix(seaHash(i + vec2(0.0, 1.0)), seaHash(i + vec2(1.0, 1.0)), f.x), f.y);
  }

  // Steigung einer Welle; kurze Wellen verschwinden, sobald sie kleiner als wenige Pixel werden
  vec2 seaWave(vec2 p, vec2 dir, float len, float amp, float speed, float px) {
    float k = 6.2831853 / len;
    float fade = 1.0 - smoothstep(0.011, 0.042, px / len);
    return dir * cos(dot(p, dir) * k - uTime * speed) * amp * fade;
  }
`;

const COLOR = `
  vec2 seaXZ = vSeaPos.xz;
  vec3 seaData = texture2D(uSeaDepth, seaXZ / uSeaSize + 0.5).rgb;
  float seaPx = max(length(dFdx(seaXZ)), length(dFdy(seaXZ)));
  float seaDepth = max(0.0, uSeaLevel + uTide - seaData.r);

  vec3 seaCol = mix(uShallow, uShelf, smoothstep(0.22, 0.85, seaDepth));
  seaCol = mix(seaCol, uOpen, smoothstep(0.65, 1.7, seaDepth));
  seaCol = mix(seaCol, uAbyss, smoothstep(1.5, 2.6, seaDepth));
  // Sandiger Grund schimmert im seichten Saum durch
  seaCol = mix(seaCol, uSand, (1.0 - smoothstep(0.04, 0.34, seaDepth)) * 0.7);
  // Große, weiche Windfelder brechen die Fläche auf
  float seaPatch = seaNoise(seaXZ * 0.085 + vec2(uTime * 0.012, uTime * 0.008)) * 0.65
                 + seaNoise(seaXZ * 0.23 - vec2(uTime * 0.02, 0.0)) * 0.35;
  seaCol *= 0.9 + seaPatch * 0.2;
  diffuseColor.rgb = seaCol;
  diffuseColor.a = mix(0.5, 1.0, smoothstep(0.02, 0.36, seaDepth));
`;

const NORMAL = `
  vec2 seaWarp = vec2(seaNoise(seaXZ * 0.55), seaNoise(seaXZ * 0.55 + 17.3)) * 1.6;
  vec2 seaP = seaXZ + seaWarp;
  vec2 seaSlope = seaWave(seaP, vec2(0.83, 0.56), 3.1, 0.022, 1.15, seaPx)
                + seaWave(seaP, vec2(-0.45, 0.89), 1.9, 0.02, 1.45, seaPx)
                + seaWave(seaP, vec2(0.97, -0.24), 1.15, 0.018, 1.9, seaPx)
                + seaWave(seaP, vec2(0.2, -0.98), 0.62, 0.016, 2.4, seaPx);
  seaSlope *= 0.55 + 0.9 * seaNoise(seaXZ * 0.31 + vec2(uTime * 0.05, -uTime * 0.03));
  vec3 seaN = normalize(vec3(-seaSlope.x, 1.0, -seaSlope.y));
  normal = normalize((viewMatrix * vec4(seaN, 0.0)).xyz);
`;

const LIGHT = `
  vec3 seaV = normalize(cameraPosition - vSeaPos);
  float fresnel = pow(1.0 - max(dot(seaN, seaV), 0.0), 4.0);
  outgoingLight = mix(outgoingLight, uSky, clamp(fresnel * 0.9, 0.0, 0.3));
  diffuseColor.a = min(1.0, diffuseColor.a + fresnel * 0.4);

  // Dezentes Sonnenglitzern: kleine Lichtpunkte, in der Ferne ausgeblendet
  float seaCalm = 1.0 - smoothstep(0.012, 0.05, seaPx);
  float glint = pow(max(dot(reflect(-seaV, seaN), normalize(vec3(-0.22, 0.8, -0.56))), 0.0), 220.0);
  float spark = smoothstep(0.6, 0.8, seaNoise(seaXZ * 17.0 + vec2(uTime * 1.3, -uTime))
                                     * seaNoise(seaXZ * 14.0 - vec2(uTime * 0.9, uTime * 1.2)));
  outgoingLight += vec3(1.0, 0.93, 0.78) * glint * (spark * 0.28 * seaCalm + 0.03);

  // Brandung: heller Saum am Ufer und ein auslaufender Wellenstreifen
  float shoreD = seaData.g + uTide * 2.4;
  float ragged = seaNoise(seaXZ * 2.6 + vec2(uTime * 0.16, -uTime * 0.11)) - 0.5;
  float line = 1.0 - smoothstep(0.07, 0.2 + seaPx, shoreD + ragged * 0.14);
  float phase = fract(shoreD * 1.25 + uTime * 0.2 + seaNoise(seaXZ * 0.4) * 1.7);
  float surf = smoothstep(0.55, 0.82, phase) * (1.0 - smoothstep(0.82, 0.98, phase))
             * (1.0 - smoothstep(0.25, 0.95, shoreD)) * smoothstep(0.3, 0.75, seaNoise(seaXZ * 1.3 - uTime * 0.07));
  surf *= 1.0 - smoothstep(0.05, 0.16, seaPx);
  float thin = clamp(0.11 / max(seaPx, 1e-4), 0.45, 1.0);
  float foam = clamp(line * (0.72 + ragged * 0.4) * thin + surf * 0.45, 0.0, 0.9) * (1.0 - smoothstep(0.05, 0.5, seaData.b));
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
  const uniforms = {
    uSeaDepth: { value: depth },
    uSeaSize: { value: new THREE.Vector2(grid.worldWidth, grid.worldHeight) },
    uSeaLevel: { value: grid.waterSurfaceY },
    uTime: time,
    uTide: tide,
    uShallow: color('#3f97a0'),
    uShelf: color('#2b7b93'),
    uOpen: color('#1b5878'),
    uAbyss: color('#143f60'),
    uSand: color('#9db59a'),
    uSky: color('#8fb0bd'),
    uFoam: color('#dfe9e4'),
  };

  material.customProgramCacheKey = () => `${baseKey}|sea-v1`;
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
