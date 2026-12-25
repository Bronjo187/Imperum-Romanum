// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Römischer Getreidefrachter (Navis Oneraria Corbita) als Blender-Modell
 * (`tools/blender/build_corbita.py` -> `assets/models/corbita.glb`).
 * Geometrien und Texturatlas werden einmal geladen und von allen Karawanen geteilt.
 * `?blender=0` lässt das einfache Code-Fallback stehen.
 */

export const useBlenderCorbita =
  new URLSearchParams(globalThis.location?.search ?? '').get('blender') !== '0';

// Relativ zu dieser Datei, damit GitHub Pages (Unterpfad) & lokaler Server funktionieren
const MODEL_URL = new URL('../../assets/models/corbita.glb', import.meta.url).href;

/** @type {Promise<any> | null} */
let loading = null;

const load = () =>
  (loading ??= import('../../vendor/three/addons/GLTFLoader.js')
    .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(MODEL_URL))
    .catch((error) => {
      console.warn('Blender-Corbita nicht ladbar, Fallback bleibt:', error);
      return null;
    }));

/**
 * Positioniert Hauptsegel und schräges Bugsegel (Artemon) an den Masten der Corbita.
 * @param {THREE.Object3D | undefined} sail
 * @param {THREE.Object3D | undefined} artemon
 */
export function placeCorbitaSails(sail, artemon) {
  if (sail) {
    sail.position.set(0, 1.78, 0.11);
    sail.rotation.set(0, 0, 0);
  }
  if (artemon) {
    artemon.position.set(0, 1.02, 1.50);
    artemon.rotation.set(0.22, 0, 0);
  }
}

/**
 * Sanftes Wind-Atmen für Hauptsegel und Artemon (Spielzeit -> friert in Pause ein).
 * @param {THREE.Object3D | undefined} sail
 * @param {THREE.Object3D | undefined} artemon
 */
export function corbitaAnimator(sail, artemon) {
  return (t, moving) => {
    const amp = moving ? 0.12 : 0.05;
    const breath = Math.sin(t * 1.65);
    if (sail) {
      sail.scale.z = 1 + breath * amp;
      sail.rotation.y = Math.sin(t * 0.9) * 0.03;
    }
    if (artemon) {
      artemon.scale.z = 1 + Math.sin(t * 1.9 + 0.7) * (amp * 0.9);
    }
  };
}

/** Ersetzt das Fallback-Modell in `ship` durch die geladenen Corbita-Teile. */
function dress(ship, gltf) {
  /** @type {Record<string, any>} */
  const parts = {};
  for (const source of gltf.scene.children) {
    const part = source.clone();
    part.castShadow = true;
    part.receiveShadow = true;
    parts[source.name] = part;
  }
  const { Hull, Sail, Artemon } = parts;
  if (!Hull) return;
  ship.clear();
  ship.add(Hull);
  if (Sail) ship.add(Sail);
  if (Artemon) ship.add(Artemon);
  placeCorbitaSails(Sail, Artemon);
  ship.userData.animate = corbitaAnimator(Sail, Artemon);
}

/**
 * Erzeugt eine Corbita-Gruppe: zeigt sofort `fallbackGroup` und tauscht nahtlos auf
 * das Blender-GLB, sobald geladen.
 *
 * @param {THREE.Group} fallbackGroup
 * @returns {THREE.Group}
 */
export function buildBlenderCorbita(fallbackGroup) {
  const ship = new THREE.Group();
  ship.add(fallbackGroup);
  if (useBlenderCorbita) {
    load().then((gltf) => gltf && dress(ship, gltf));
  }
  return ship;
}

/** Gibt Geometrien, Material und Texturen des geladenen Corbita-Modells frei. */
export function disposeBlenderCorbita() {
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
