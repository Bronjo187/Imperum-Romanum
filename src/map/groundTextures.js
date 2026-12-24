// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { TERRAIN_ID } from './terrainTypes.js';

/**
 * Feinstruktur des Bodens aus Blender (tools/blender/build_ground_textures.py): Wiese, Erde, Fels
 * und Waldboden. Nur Helligkeit und Neigung; die Farben bleiben die gemalten der Karte, Höhen und
 * Formen bleiben unverändert. Die 2D-Karte wird dafür nur gelesen.
 *
 * Gegen sichtbare Wiederholung wird jedes Bild zweimal abgetastet (gedreht, anders groß) und
 * unregelmäßig gemischt. Lädt das Bild nicht, bleibt der bisherige gemalte Boden.
 */

const FILE = new URL('../../assets/textures/boden.png', import.meta.url).href;
const LAYERS = 4; // Wiese, Erde, Fels, Waldboden

function arrayTexture(data, size, depth) {
  const texture = new THREE.DataArrayTexture(data, size, size, depth);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 2;
  texture.needsUpdate = true;
  return texture;
}

/** Je Kachel: R = Wald, G = Hügel/Gebirge, B = Wüste. Weich gefiltert, also ohne Kachelkanten. */
function biomeTexture(grid) {
  const data = new Uint8Array(grid.cols * grid.rows * 4);
  for (let i = 0; i < grid.cols * grid.rows; i++) {
    const t = grid.terrain[i];
    data[i * 4] = t === TERRAIN_ID.FOREST ? 255 : 0;
    data[i * 4 + 1] = t === TERRAIN_ID.HILLS || t === TERRAIN_ID.MOUNTAIN ? 255 : 0;
    data[i * 4 + 2] = t === TERRAIN_ID.DESERT_PLAINS || t === TERRAIN_ID.DUNES || t === TERRAIN_ID.STEEP_DUNES ? 255 : 0;
    data[i * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, grid.cols, grid.rows, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const PARS = `
  uniform highp sampler2DArray uGroundMap;
  uniform sampler2D uGroundBiome;
  uniform vec2 uGroundSize;
  uniform float uGroundOn;

  // x = Helligkeit (-0.5..0.5), yz = Neigung in x/z
  // Ohne textureGrad (deutlich teurer): Sprünge träten nur dort auf, wo der Anteil ohnehin 0 ist
  vec3 groundTap(float layer, vec2 uv) {
    return texture(uGroundMap, vec3(uv, layer)).rgb - 0.5;
  }
  vec3 groundPair(float layer, vec2 p, float scale, float blend) {
    const mat2 turn = mat2(0.79, 0.61, -0.61, 0.79);
    // Wo nur eines der beiden Bilder gilt, wird auch nur dieses gelesen
    vec3 a = blend < 1.0 ? groundTap(layer, p * scale) : vec3(0.0);
    vec3 b = vec3(0.0);
    if (blend > 0.0) {
      float s = scale * 0.71;
      b = groundTap(layer, turn * p * s + vec2(0.37, 0.61));
      b.yz = b.yz * turn; // Neigung zurück ins Weltsystem drehen
    }
    return mix(a, b, blend);
  }`;

const BODY = `
  if (uGroundOn > 0.5) {
    vec2 p = vSurfPos.xz;
    vec3 wn = inverseTransformDirection(normal, viewMatrix);
    vec2 warp = vec2(paintNoise(p * 0.55), paintNoise(p * 0.55 + 17.3)) - 0.5;
    vec3 biome = texture2D(uGroundBiome, (p + warp * 1.2) / uGroundSize + 0.5).rgb;
    float blend = smoothstep(0.4, 0.6, paintNoise(p * 0.47 + warp * 1.4 + 71.0));
    float land = smoothstep(0.1, 0.3, vSurfPos.y);
    float snow = smoothstep(0.45, 0.65, diffuseColor.b);
    float green = smoothstep(1.02, 1.3, diffuseColor.g / max(diffuseColor.r, 0.001));

    float wRock = max(smoothstep(0.88, 0.66, wn.y + warp.x * 0.12) * smoothstep(0.6, 1.3, vSurfPos.y),
      smoothstep(2.5, 3.3, vSurfPos.y));
    wRock = max(wRock, biome.b * smoothstep(0.92, 0.7, wn.y));
    float wForest = biome.r * (1.0 - wRock);
    float wSoil = max(1.0 - green, biome.g * 0.35) * (1.0 - wRock) * (1.0 - wForest);
    float wMeadow = max(0.0, 1.0 - wRock - wForest - wSoil);

    // Geringe Anteile weich auf 0: spart Zugriffe ohne Sprungkante
    vec4 w = max(vec4(wMeadow, wSoil, wForest, wRock) - 0.08, 0.0) / 0.92;
    // In der Ferne ist die Feinstruktur ohnehin weggemittelt
    float near = 1.0 - smoothstep(0.035, 0.08, length(fwidth(p)));
    w *= near;

    vec3 detail = vec3(0.0);
    if (w.x > 0.0) detail += w.x * groundPair(0.0, p, 0.5, blend) * vec3(0.8, 0.65, 0.65);
    if (w.y > 0.0) detail += w.y * groundPair(1.0, p, 0.68, blend) * vec3(mix(0.6, 0.3, biome.b), 0.7, 0.7);
    if (w.z > 0.0) detail += w.z * groundPair(3.0, p, 0.5, blend);
    if (w.w > 0.0) {
      // An Steilwänden die zweite Koordinate aus der Höhe, sonst werden die Platten gestreckt
      float side = smoothstep(0.75, 0.45, wn.y);
      vec2 q = vec2(p.x + p.y * side, mix(p.y, vSurfPos.y * 1.6, side));
      detail += w.w * groundPair(2.0, q, 0.34, blend) * vec3(1.25, 1.1, 1.1);
    }
    // Große Form auch in der weiten Ansicht: Felsrippen im Hügelland, sanfte Wellen in der Ebene
    float hilly = clamp(biome.g + wRock, 0.0, 1.0);
    // Nur ein Zugriff, unregelmäßig verzogen, damit sich bei dieser Größe nichts wiederholt
    vec3 macro = groundTap(2.0, p * 0.085 + warp * 0.11 + blend * 0.04) * mix(vec3(0.22, 0.2, 0.2), vec3(0.5, 0.55, 0.55), hilly);
    float strength = land * (1.0 - snow * 0.75);
    diffuseColor.rgb *= 1.0 + (detail.x * 0.85 + macro.x * 0.6) * strength;
    vec2 tilt = (detail.yz * 0.9 + macro.yz * 0.75) * strength;
    normal = normalize(normal - (viewMatrix * vec4(tilt.x, 0.0, tilt.y, 0.0)).xyz);
  }`;

export class GroundTextures {
  /** @param {{ cols: number, rows: number, terrain: ArrayLike<number>, worldWidth: number, worldHeight: number }} grid */
  constructor(grid) {
    this._uniforms = {
      uGroundMap: { value: arrayTexture(new Uint8Array(LAYERS * 4).fill(128), 1, LAYERS) },
      uGroundBiome: { value: biomeTexture(grid) },
      uGroundSize: { value: new THREE.Vector2(grid.worldWidth, grid.worldHeight) },
      uGroundOn: { value: 0 },
    };
    this._load();
  }

  async _load() {
    try {
      const image = await new THREE.ImageLoader().loadAsync(FILE);
      const size = image.width;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size * LAYERS;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, size, size * LAYERS).data;
      this._uniforms.uGroundMap.value.dispose();
      this._uniforms.uGroundMap.value = arrayTexture(new Uint8Array(pixels.buffer), size, LAYERS);
      this._uniforms.uGroundOn.value = 1;
    } catch (error) {
      console.warn('Bodenbilder nicht geladen, gemalter Boden bleibt.', error);
    }
  }

  /**
   * Nach applyPaintedGround und applyRockDetail aufrufen (nutzt `vSurfPos` und `paintNoise`).
   * @param {THREE.Material} material
   */
  apply(material) {
    const compile = material.onBeforeCompile;
    const baseKey = material.customProgramCacheKey();
    material.customProgramCacheKey = () => `${baseKey}|ground-v1`;
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      Object.assign(shader.uniforms, this._uniforms);
      shader.fragmentShader = shader.fragmentShader
        // paintNoise ist vor main() bereits bekannt (gemalter Boden)
        .replace('void main() {', `${PARS}\nvoid main() {`)
        .replace('#include <lights_physical_fragment>', `${BODY}\n#include <lights_physical_fragment>`);
    };
    material.needsUpdate = true;
  }
}
