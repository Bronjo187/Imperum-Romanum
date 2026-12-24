// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * TEST: die mit Blender gebaute Trireme (`tools/blender/build_trireme.py`), nur mit `?blender=1`.
 * Geometrien und Texturen werden einmal geladen und geteilt; je Fraktionsfarbe gibt es eigene
 * Materialien für Anstrich und Segelstreifen.
 */

export const useBlenderTrireme =
  new URLSearchParams(globalThis.location?.search ?? '').get('blender') === '1';

const MODEL_URL = new URL('../../assets/models/trireme.glb', import.meta.url).href;
const ACCENT_MATERIALS = new Set(['Accent', 'ClothAccent']);

/** @type {Promise<any> | null} */
let loading = null;
/** @type {Map<string, any>} Fraktionsfarbe + Material → Material */
const tinted = new Map();

// Lader erst bei Bedarf holen: ohne ?blender=1 wird nichts zusätzlich heruntergeladen
const load = () =>
  (loading ??= import('../../vendor/three/addons/GLTFLoader.js').then(({ GLTFLoader }) =>
    new GLTFLoader().loadAsync(MODEL_URL)
  ));

function tint(material, accent) {
  if (!ACCENT_MATERIALS.has(material.name)) return material;
  const key = `${material.name}|${accent}`;
  let copy = tinted.get(key);
  if (!copy) {
    copy = material.clone();
    copy.color.set(accent);
    tinted.set(key, copy);
  }
  return copy;
}

/**
 * @param {string} accent Fraktionsfarbe als Hex-Text
 * @returns {THREE.Group}
 */
export function buildBlenderTrireme(accent) {
  const ship = new THREE.Group();
  ship.name = 'ShipModel_TriremeBlender';
  ship.userData.shipClass = 'trireme';
  /** @type {Record<string, THREE.Object3D>} */
  const parts = {};

  load().then((gltf) => {
    for (const source of gltf.scene.children) {
      const part = source.clone(true);
      part.traverse((node) => {
        const mesh = /** @type {any} */ (node);
        if (!mesh.isMesh) return;
        mesh.material = tint(mesh.material, accent);
        mesh.castShadow = !source.name.startsWith('Oars');
        mesh.receiveShadow = true;
      });
      parts[source.name] = part;
      ship.add(part);
    }
    // Segelstellung wie beim Code-Modell
    parts.Sail.position.set(0, 1.93, 0.085);
    parts.Sail.rotation.y = 0.68;
    parts.Artemon.position.set(0, 1.05, 1.625);
    parts.Artemon.rotation.set(-0.38, 0.6, 0, 'YXZ');
  }).catch((error) => console.error('Blender-Trireme nicht ladbar:', error));

  ship.userData.animate = (time, rowing) => {
    if (!parts.Sail) return;
    const reach = rowing ? 1 : 0.2;
    const phase = time * 3.8;
    const sweep = Math.sin(phase) * 0.045 * reach;
    const lift = Math.max(0, Math.cos(phase)) * 0.03 * reach;
    parts.OarsLeft.position.set(0, lift, sweep);
    parts.OarsRight.position.set(0, lift, sweep);
    parts.Sail.scale.z = 1 + Math.sin(time * 1.5) * 0.09;
    parts.Artemon.scale.z = 1 + Math.sin(time * 2.0 + 1) * 0.11;
  };

  return ship;
}
