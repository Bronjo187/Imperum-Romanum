// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * TEST: der mit Blender gebaute Legionär der vollen Legion (`tools/blender/build_legionary.py`),
 * nur mit `?blender=1`. Geometrien und Texturen werden einmal geladen und von allen Legionen geteilt;
 * je Farbpaar gibt es nur ein Material, das die markierten Atlasflächen einfärbt.
 */

export const useBlenderTroops =
  new URLSearchParams(globalThis.location?.search ?? '').get('blender') === '1';

const asset = (name) => new URL(`../../assets/models/${name}`, import.meta.url).href;

/** @type {Promise<Record<string, THREE.BufferGeometry>> | null} */
let loading = null;
/** @type {THREE.Texture[] | null} */
let textures = null;

// Lader erst bei Bedarf holen: ohne ?blender=1 wird nichts zusätzlich heruntergeladen
export function loadLegionaryParts() {
  return (loading ??= import('../../vendor/three/addons/GLTFLoader.js')
    .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(asset('legionary.glb')))
    .then((gltf) => {
      /** @type {Record<string, THREE.BufferGeometry>} */
      const parts = {};
      for (const node of gltf.scene.children) parts[node.name] = /** @type {THREE.Mesh} */ (node).geometry;
      return parts;
    }));
}

function getTextures() {
  if (!textures) {
    const loader = new THREE.TextureLoader();
    textures = ['legionary.png', 'legionary-orm.png'].map((name) => {
      const texture = loader.load(asset(name));
      texture.flipY = false; // Koordinaten wie im glTF
      texture.anisotropy = 4;
      return texture;
    });
    textures[0].colorSpace = THREE.SRGBColorSpace;
  }
  return textures;
}

/**
 * @param {string} main Fraktionsfarbe (Tunika, Schildfläche)
 * @param {string} rim Farbe des Schildrands
 */
export function createLegionaryMaterial(main, rim) {
  const [map, orm] = getTextures();
  const material = new THREE.MeshStandardMaterial({
    map,
    roughnessMap: orm,
    metalnessMap: orm,
    roughness: 1,
    metalness: 1,
    vertexColors: true, // gebackene Verschattung
    side: THREE.DoubleSide,
  });
  const uniforms = { uMain: { value: new THREE.Color(main) }, uRim: { value: new THREE.Color(rim) } };
  material.customProgramCacheKey = () => 'legionary';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    // Alpha < 1 im Atlas = einfärben; die Kachel unten rechts ist der Schildrand
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uMain;\nuniform vec3 uRim;')
      .replace(
        '#include <map_fragment>',
        `vec4 texel = texture2D(map, vMapUv);
        float tint = clamp((1.0 - texel.a) / 0.75, 0.0, 1.0);
        vec3 faction = (vMapUv.x > 0.75 && vMapUv.y > 0.75) ? uRim : uMain;
        diffuseColor.rgb *= texel.rgb * mix(vec3(1.0), faction, tint);`
      );
  };
  return material;
}

/** Gibt die geteilten Geometrien und Texturen frei. */
export function disposeLegionaryAssets() {
  loading?.then((parts) => Object.values(parts).forEach((geo) => geo.dispose())).catch(() => {});
  textures?.forEach((texture) => texture.dispose());
  loading = null;
  textures = null;
}
