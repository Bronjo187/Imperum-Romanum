// @ts-check

/**
 * Felsen aus Blender (`tools/blender/build_rocks.py`), Standard wie die Städte; `?blender=0` zeigt
 * die alten runden Steine. Bis die .glb geladen ist – und wenn das Laden scheitert – stehen die
 * alten Steine da. Rein optisch.
 *
 * Die Datei liefert nur eine Tönung je Ecke (Alpha = Moosanteil); die Steinfarbe kommt je Instanz.
 */

import * as THREE from '../../vendor/three/three.module.min.js';

/** @typedef {{ position: Float32Array, normal: Float32Array, tone: Float32Array }} RockPart */

/** @type {Map<string, RockPart> | null} */
let parts = null;
/** @type {Promise<Map<string, RockPart>> | null} */
let loading = null;

export function loadRockModels() {
  return (loading ??= (async () => {
    const { GLTFLoader } = await import('../../vendor/three/addons/GLTFLoader.js');
    const url = new URL('../../assets/models/rocks.glb', import.meta.url).href;
    const gltf = await new GLTFLoader().loadAsync(url);
    /** @type {Map<string, RockPart>} */
    const found = new Map();
    for (const node of gltf.scene.children) {
      const source = /** @type {any} */ (node).geometry;
      const geo = source.index ? source.toNonIndexed() : source;
      const count = geo.attributes.position.count;
      const color = geo.attributes.color;
      const tone = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        tone.set([color.getX(i), color.getY(i), color.getZ(i), color.itemSize > 3 ? color.getW(i) : 0], i * 4);
      }
      found.set(node.userData.name ?? node.name, {
        position: new Float32Array(geo.attributes.position.array),
        normal: new Float32Array(geo.attributes.normal.array),
        tone,
      });
      source.dispose();
    }
    // Fehlt ein Baustein, soll das ganz scheitern (dann bleiben die alten Steine)
    for (const [kind, total] of [['block', 4], ['group', 3], ['pebble', 3]]) {
      for (let i = 0; i < total; i++) {
        if (!found.has(`${kind}${i}`) || !found.has(`${kind}${i}~lo`)) {
          throw new Error(`Baustein fehlt in rocks.glb: ${kind}${i}`);
        }
      }
    }
    return (parts = found);
  })());
}

/**
 * Geometrie mit Position, Normale und Farbe, oder null, solange nichts geladen ist.
 * @param {string} name z. B. `group1` oder `block2~lo`
 * @param {{ moss?: boolean }} [opts]
 */
export function rockGeometry(name, { moss = false } = {}) {
  const part = parts?.get(name);
  if (!part) return null;
  const count = part.position.length / 3;
  const color = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const m = moss ? part.tone[i * 4 + 3] : 0;
    color[i * 3] = part.tone[i * 4] * (1 - 0.42 * m);
    color[i * 3 + 1] = part.tone[i * 4 + 1] * (1 - 0.06 * m);
    color[i * 3 + 2] = part.tone[i * 4 + 2] * (1 - 0.6 * m);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(part.position.slice(), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(part.normal.slice(), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
  return geo;
}
