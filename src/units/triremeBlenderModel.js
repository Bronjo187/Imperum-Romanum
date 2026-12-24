// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { buildTrireme, placeTriremeSails, triremeAnimator } from './triremeModel.js';

/**
 * Roms Trireme als Blender-Modell (`tools/blender/build_trireme.py`); `?blender=0` zeigt zum
 * Vergleich das Code-Modell. Bis die .glb geladen ist – und wenn das Laden scheitert – steht
 * das Code-Modell da. Geometrien und Material werden einmal geladen und von allen Schiffen geteilt.
 */

export const useBlenderTrireme =
  new URLSearchParams(globalThis.location?.search ?? '').get('blender') !== '0';

// relativ zu dieser Datei, damit es auch unter einem Unterpfad (GitHub Pages) klappt
const MODEL_URL = new URL('../../assets/models/trireme.glb', import.meta.url).href;

/** @type {Promise<any> | null} */
let loading = null;

const load = () =>
  (loading ??= import('../../vendor/three/addons/GLTFLoader.js')
    .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(MODEL_URL))
    .catch((error) => {
      console.warn('Blender-Trireme nicht ladbar, Code-Modell bleibt:', error);
      return null;
    }));

/** Ersetzt das Code-Modell in `ship` durch die geladenen Teile. */
function dress(ship, gltf) {
  /** @type {Record<string, any>} */
  const parts = {};
  for (const source of gltf.scene.children) {
    const part = source.clone();
    part.castShadow = !source.name.startsWith('Oars');
    part.receiveShadow = true;
    parts[source.name] = part;
  }
  const { Hull, OarsLeft, OarsRight, Sail, Artemon } = parts;
  ship.clear();
  ship.add(Hull, OarsLeft, OarsRight, Sail, Artemon);
  placeTriremeSails(Sail, Artemon);
  ship.userData.animate = triremeAnimator(OarsLeft, OarsRight, Sail, Artemon);
}

/**
 * @param {string} accent Farbe des Code-Modells (das Blender-Modell ist fest römisch rot)
 * @returns {THREE.Group}
 */
export function buildBlenderTrireme(accent) {
  const ship = buildTrireme(accent);
  load().then((gltf) => gltf && dress(ship, gltf));
  return ship;
}

/** Gibt Geometrien, Material und Texturen des geladenen Modells frei. */
export function disposeBlenderTrireme() {
  loading?.then((gltf) => {
    gltf?.scene.traverse((/** @type {any} */ mesh) => {
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      for (const key of ['map', 'roughnessMap', 'metalnessMap']) mesh.material[key]?.dispose();
      mesh.material.dispose();
    });
  });
  loading = null;
}
