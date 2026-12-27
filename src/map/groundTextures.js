// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { DESERT_GLSL } from './terrainPainting.js';

/**
 * Felsrelief aus Blender (tools/blender/build_ground_textures.py) für Hänge und Hochlagen.
 * Flacher Boden bleibt bewusst ohne Bild und ohne Neigungskarte (keine Körnung); seine
 * Abwechslung malt terrainPainting.js in großen weichen Flächen. Nur Helligkeit und Neigung,
 * Höhen und Farben der Karte bleiben. Lädt das Bild nicht, bleibt der gemalte Fels.
 */

const FILE = new URL('../../assets/textures/fels.png', import.meta.url).href;

const PARS = `
  uniform sampler2D uRockMap;
  uniform float uRockOn;`;

const BODY = `
  if (uRockOn > 0.5) {
    vec3 wn = inverseTransformDirection(normal, viewMatrix);
    float rocky = max(smoothstep(0.88, 0.66, wn.y) * smoothstep(0.6, 1.3, vSurfPos.y),
      smoothstep(2.6, 3.4, vSurfPos.y));
    rocky *= smoothstep(0.1, 0.3, vSurfPos.y) * (1.0 - smoothstep(0.45, 0.65, diffuseColor.b) * 0.75);
    // Nur Nordafrika: an den runden Schrägen der übrigen Berge verzieht sich das Bild zu Ringen
    rocky *= ${DESERT_GLSL('vSurfPos')};
    if (rocky > 0.0) {
      vec2 p = vSurfPos.xz;
      // An Steilwänden die zweite Koordinate aus der Höhe, sonst werden die Platten gestreckt
      float side = smoothstep(0.75, 0.45, wn.y);
      vec2 q = vec2(p.x + p.y * side, mix(p.y, vSurfPos.y * 1.6, side));
      // Zwei Größen, gedreht und unregelmäßig gemischt: keine sichtbare Wiederholung
      const mat2 turn = mat2(0.79, 0.61, -0.61, 0.79);
      float blend = smoothstep(0.4, 0.6, paintNoise(p * 0.47 + 71.0));
      vec3 a = texture2D(uRockMap, q * 0.3).rgb - 0.5;
      vec3 b = texture2D(uRockMap, turn * q * 0.19 + vec2(0.37, 0.61)).rgb - 0.5;
      b.yz = b.yz * turn;
      vec3 rock = mix(a, b, blend) * rocky;
      diffuseColor.rgb *= 1.0 + rock.x * 0.8;
      normal = normalize(normal - (viewMatrix * vec4(rock.y, 0.0, rock.z, 0.0)).xyz);
    }
  }`;

export class GroundTextures {
  constructor() {
    this._uniforms = { uRockMap: { value: null }, uRockOn: { value: 0 } };
    new THREE.TextureLoader().load(
      FILE,
      (texture) => {
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
        texture.flipY = false;
        texture.anisotropy = 2;
        this._uniforms.uRockMap.value = texture;
        this._uniforms.uRockOn.value = 1;
      },
      undefined,
      (error) => console.warn('Felsbild nicht geladen, gemalter Fels bleibt.', error)
    );
  }

  /**
   * Nach applyPaintedGround und applyRockDetail aufrufen (nutzt `vSurfPos` und `paintNoise`).
   * @param {THREE.Material} material
   */
  apply(material) {
    const compile = material.onBeforeCompile;
    const baseKey = material.customProgramCacheKey();
    material.customProgramCacheKey = () => `${baseKey}|ground-v2`;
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
