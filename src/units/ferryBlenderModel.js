// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { buildFerry, ferryAnimator } from './ferryModel.js';

/**
 * Truppentransporter (Navis Actuaria) als Blender-Modell (`tools/blender/build_ferry.py`);
 * `?blender=0` zeigt das Code-Modell. Bis die .glb geladen ist – und wenn das Laden scheitert –
 * steht das Code-Modell da. Geometrien und Texturen teilen sich alle Fähren, je Staatsfarbe
 * kommt nur ein eingefärbtes Material hinzu.
 */

const useBlenderFerry =
  new URLSearchParams(globalThis.location?.search ?? '').get('blender') !== '0';

// relativ zu dieser Datei, damit es auch unter einem Unterpfad (GitHub Pages) klappt
const MODEL_URL = new URL('../../assets/models/ferry.glb', import.meta.url).href;

/** @type {Promise<any> | null} */
let loading = null;
/** @type {Map<string, THREE.Material>} */
const tinted = new Map();

const load = () =>
  (loading ??= import('../../vendor/three/addons/GLTFLoader.js')
    .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(MODEL_URL))
    .then((gltf) => {
      // Plankenfugen bleiben auch im flachen Kamerawinkel scharf
      const map = gltf.scene.children[0]?.material?.map;
      if (map) map.anisotropy = 4;
      return gltf;
    })
    .catch((error) => {
      console.warn('Blender-Fähre nicht ladbar, Code-Modell bleibt:', error);
      return null;
    }));

/** Teile mit „Accent“ im Namen sind weiß modelliert und bekommen hier die Staatsfarbe. */
function tint(material, accent) {
  let copy = tinted.get(accent);
  if (!copy) {
    copy = material.clone();
    /** @type {THREE.MeshStandardMaterial} */ (copy).color.set(accent);
    tinted.set(accent, copy);
  }
  return copy;
}

/** Ersetzt das Code-Modell in `ship` durch die geladenen Teile. */
function dress(ship, gltf, accent) {
  /** @type {Record<string, any>} */
  const parts = {};
  for (const source of gltf.scene.children) {
    const part = source.clone();
    part.castShadow = !source.name.startsWith('Oars');
    part.receiveShadow = true;
    if (source.name.includes('Accent')) part.material = tint(source.material, accent);
    parts[source.name] = part;
  }
  const { Hull, HullAccent, OarsLeft, OarsRight, Sail, SailAccent } = parts;
  // Farbstreifen und Tuch bewegen sich gemeinsam
  const sail = new THREE.Group();
  sail.position.copy(Sail.position);
  Sail.position.set(0, 0, 0);
  SailAccent.position.set(0, 0, 0);
  sail.add(Sail, SailAccent);
  ship.clear();
  ship.add(Hull, HullAccent, OarsLeft, OarsRight, sail);
  ship.userData.animate = ferryAnimator(OarsLeft, OarsRight, sail);
}

/**
 * @param {string} accent Staatsfarbe (Schilde, Streifen, Segelband) als Hex-Text
 * @returns {THREE.Group}
 */
export function buildBlenderFerry(accent) {
  const ship = buildFerry(accent);
  if (useBlenderFerry) load().then((gltf) => gltf && dress(ship, gltf, accent));
  return ship;
}

/** Gibt Geometrien, Materialien und Texturen des geladenen Modells frei. */
export function disposeBlenderFerry() {
  for (const material of tinted.values()) material.dispose();
  tinted.clear();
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
