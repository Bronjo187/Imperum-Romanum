// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/** Kantenlänge einer Geländekachel in Welt-Einheiten. */
const SIZE = 45;
/** Größte Höhe des Geländes samt Pergament-Ebene des Nebels (die Shader verschieben die Ecken). */
const MIN_Y = -3.2;
const MAX_Y = 9;

/**
 * Teilt das fertige Gelände in Kacheln, damit außerhalb des Bilds nichts gezeichnet wird, und legt
 * gleiche Ecken zusammen (rund ein Sechstel der Punkte). Aussehen und Dreiecke bleiben gleich.
 *
 * @param {THREE.BufferGeometry} geometry nicht-indiziert, mit position, normal und color
 * @param {THREE.Material} material gemeinsames Material aller Kacheln
 * @param {{ originX: number, originZ: number, worldWidth: number }} grid
 */
export function createTerrainTiles(geometry, material, grid) {
  const sources = ['position', 'normal', 'color'].map((name) => /** @type {Float32Array} */ (geometry.attributes[name].array));
  const pos = sources[0];
  const across = Math.ceil(grid.worldWidth / SIZE);
  /** @type {Map<number, number[]>} Kachel -> erste Ecke jedes Dreiecks */
  const tiles = new Map();
  for (let v = 0; v < pos.length / 3; v += 3) {
    const x = (pos[v * 3] + pos[v * 3 + 3] + pos[v * 3 + 6]) / 3 + grid.originX;
    const z = (pos[v * 3 + 2] + pos[v * 3 + 5] + pos[v * 3 + 8]) / 3 + grid.originZ;
    const key = Math.floor(z / SIZE) * across + Math.floor(x / SIZE);
    const list = tiles.get(key);
    if (list) list.push(v);
    else tiles.set(key, [v]);
  }
  const group = new THREE.Group();
  group.name = 'MediterraneanTerrain';
  for (const [key, triangles] of tiles) {
    const mesh = new THREE.Mesh(weld(sources, triangles), material);
    mesh.name = `Gelaende_${key}`;
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    group.add(mesh);
  }
  return group;
}

/** Baut eine indizierte Kachel; zusammengelegt wird nur, was in allen Werten bitgleich ist. */
function weld(sources, triangles) {
  const bits = sources.map((s) => new Uint32Array(s.buffer, s.byteOffset, s.length));
  const total = triangles.length * 3;
  let size = 1024;
  while (size < total * 2) size *= 2;
  const table = new Int32Array(size).fill(-1);
  const index = new Uint32Array(total);
  /** Quellecke je neuer Ecke */
  const picked = new Uint32Array(total);
  let count = 0;
  for (let n = 0; n < total; n++) {
    const v = triangles[Math.floor(n / 3)] + (n % 3);
    let hash = 2166136261;
    for (const b of bits) for (let c = 0; c < 3; c++) hash = Math.imul(hash ^ b[v * 3 + c], 16777619);
    let slot = (hash ^ (hash >>> 15)) & (size - 1);
    while (table[slot] >= 0) {
      const w = picked[table[slot]];
      if (bits.every((b) => b[v * 3] === b[w * 3] && b[v * 3 + 1] === b[w * 3 + 1] && b[v * 3 + 2] === b[w * 3 + 2])) break;
      slot = (slot + 1) & (size - 1);
    }
    if (table[slot] < 0) {
      picked[count] = v;
      table[slot] = count++;
    }
    index[n] = table[slot];
  }
  const out = new THREE.BufferGeometry();
  ['position', 'normal', 'color'].forEach((name, k) => {
    const data = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < 3; c++) data[i * 3 + c] = sources[k][picked[i] * 3 + c];
    }
    out.setAttribute(name, new THREE.BufferAttribute(data, 3));
  });
  out.setIndex(new THREE.BufferAttribute(count > 65535 ? index : Uint16Array.from(index), 1));
  out.computeBoundingBox();
  out.boundingBox.min.y = Math.min(MIN_Y, out.boundingBox.min.y);
  out.boundingBox.max.y = Math.max(MAX_Y, out.boundingBox.max.y);
  out.boundingSphere = out.boundingBox.getBoundingSphere(new THREE.Sphere());
  return out;
}
