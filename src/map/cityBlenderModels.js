// @ts-check

/**
 * Stadt- und Hafenbausatz aus Blender (`tools/blender/build_cities.py`), Standard; `?blender=0`
 * zeigt die alte Darstellung. Bis die .glb geladen ist – und wenn das Laden scheitert – steht die
 * alte Darstellung da. Alle Bausteine einer Stadt bzw. eines Hafens werden zu EINEM Netz
 * verschmolzen (ein Draw-Call), einmal fein und einmal einfach für die Ferne.
 */

import * as THREE from '../../vendor/three/three.module.min.js';
import { loadRockModels, rockGeometry } from './rockModels.js';

export const useBlenderCities =
  new URLSearchParams(globalThis.location?.search ?? '').get('blender') !== '0';

/** Wertebereich der ganzzahligen Positionen in der Datei (wie `SCALE` im Blender-Skript). */
const SCALE = 2;
const CREASE = (40 * Math.PI) / 180;

/** @typedef {{ position: Float32Array, normal: Float32Array, color: Float32Array, index: ArrayLike<number> }} Part */
/** @typedef {[string | Part | { hi: Part, lo: Part }, number, number, number, number, number, number, number, THREE.Color | null]} Placement */

/** @type {Promise<CityKit> | null} */
let loading = null;

// Lader erst bei Bedarf holen: mit ?blender=0 wird nichts zusätzlich heruntergeladen
export function loadCityKit() {
  return (loading ??= (async () => {
    const [{ GLTFLoader }, { toCreasedNormals }] = await Promise.all([
      import('../../vendor/three/addons/GLTFLoader.js'),
      import('../../vendor/three/addons/BufferGeometryUtils.js'),
    ]);
    const url = new URL('../../assets/models/cities.glb', import.meta.url).href;
    const gltf = await new GLTFLoader().loadAsync(url);
    /** @type {Map<string, Part>} */
    const parts = new Map();
    for (const node of gltf.scene.children) {
      const geometry = /** @type {any} */ (node).geometry;
      const read = (name, convert) => {
        const from = geometry.attributes[name];
        const out = new Float32Array(from.count * 3);
        for (let i = 0; i < from.count; i++) {
          out[i * 3] = convert(from.getX(i));
          out[i * 3 + 1] = convert(from.getY(i));
          out[i * 3 + 2] = convert(from.getZ(i));
        }
        return out;
      };
      // Der Lader entfernt Punkte aus Namen, der ursprüngliche steht in userData.name
      parts.set(node.userData.name ?? node.name, {
        position: read('position', (v) => v * SCALE),
        normal: read('normal', (v) => v),
        color: read('color', (v) => v * v),
        index: geometry.index.array,
      });
      geometry.dispose();
    }
    try {
      await loadRockModels();
      for (let i = 0; i < 3; i++) {
        parts.set(`rock${i}`, harborRock(`block${i}`));
        parts.set(`rock${i}~lo`, harborRock(`block${i}~lo`));
      }
    } catch (error) {
      console.error('Blender-Felsen nicht ladbar, Uferfelsen der Häfen bleiben rund:', error);
    }
    return new CityKit(parts, toCreasedNormals);
  })());
}

/** Kantiger Uferfels als Hafen-Baustein, grau-ocker und am Fuß nass-dunkel. */
function harborRock(name) {
  const geo = /** @type {THREE.BufferGeometry} */ (rockGeometry(name, { moss: true }));
  const position = /** @type {Float32Array} */ (geo.attributes.position.array);
  const color = /** @type {Float32Array} */ (geo.attributes.color.array);
  const stone = new THREE.Color('#b8ad96');
  for (let i = 0; i < color.length; i += 3) {
    const wet = position[i + 1] < 0.12 ? 0.5 : 1;
    color[i] *= stone.r * wet;
    color[i + 1] *= stone.g * wet;
    color[i + 2] *= stone.b * wet;
  }
  const part = {
    position,
    normal: /** @type {Float32Array} */ (geo.attributes.normal.array),
    color,
    index: Uint32Array.from({ length: position.length / 3 }, (_, i) => i),
  };
  geo.dispose();
  return part;
}

export class CityKit {
  constructor(parts, toCreasedNormals) {
    this._parts = parts;
    this._crease = toCreasedNormals;
  }

  /** Im Skript fehlende Namen sollen sofort auffallen (dann bleibt die alte Darstellung). */
  part(name, simple) {
    const part = this._parts.get(simple ? `${name}~lo` : name);
    if (!part) throw new Error(`Baustein fehlt in cities.glb: ${name}`);
    return part;
  }

  /** Im Spiel erzeugte Geometrie (z. B. Kaiböschung) als Baustein übernehmen, mit weichen Kanten. */
  adopt(geometry) {
    const smooth = this._crease(geometry, CREASE);
    const count = smooth.attributes.position.count;
    const part = {
      position: /** @type {Float32Array} */ (smooth.attributes.position.array),
      normal: /** @type {Float32Array} */ (smooth.attributes.normal.array),
      color: /** @type {Float32Array} */ (smooth.attributes.color.array),
      index: Uint32Array.from({ length: count }, (_, i) => i),
    };
    geometry.dispose();
    return part;
  }

  /**
   * Verschmilzt Bausteine zu einer Geometrie relativ zum Ursprung (ox, 0, oz).
   * @param {Placement[]} list
   * @param {boolean} simple Fassung für die Ferne
   */
  bake(list, ox, oz, simple) {
    const parts = list.map(([what]) => {
      if (typeof what === 'string') return this.part(what, simple);
      return 'hi' in what ? (simple ? what.lo : what.hi) : what;
    });
    let vertices = 0;
    let indices = 0;
    for (const p of parts) {
      vertices += p.position.length / 3;
      indices += p.index.length;
    }
    const position = new Float32Array(vertices * 3);
    const normal = new Int8Array(vertices * 3);
    const color = new Uint16Array(vertices * 3);
    const index = new Uint32Array(indices);
    let v = 0;
    let n = 0;
    for (let k = 0; k < list.length; k++) {
      const [, x, y, z, rot, sx, sy, sz, tint] = list[k];
      const p = parts[k];
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const r = tint ? tint.r : 1;
      const g = tint ? tint.g : 1;
      const b = tint ? tint.b : 1;
      for (let i = 0; i < p.index.length; i++) index[n++] = p.index[i] + v;
      for (let i = 0; i < p.position.length; i += 3, v++) {
        const px = p.position[i] * sx;
        const pz = p.position[i + 2] * sz;
        position[v * 3] = x - ox + px * cos + pz * sin;
        position[v * 3 + 1] = y + p.position[i + 1] * sy;
        position[v * 3 + 2] = z - oz - px * sin + pz * cos;
        const nx = p.normal[i] / sx;
        const ny = p.normal[i + 1] / sy;
        const nz = p.normal[i + 2] / sz;
        const len = 127 / (Math.hypot(nx, ny, nz) || 1);
        normal[v * 3] = (nx * cos + nz * sin) * len;
        normal[v * 3 + 1] = ny * len;
        normal[v * 3 + 2] = (nz * cos - nx * sin) * len;
        color[v * 3] = Math.min(1, p.color[i] * r) * 65535;
        color[v * 3 + 1] = Math.min(1, p.color[i + 1] * g) * 65535;
        color[v * 3 + 2] = Math.min(1, p.color[i + 2] * b) * 65535;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3, true));
    geo.setAttribute('color', new THREE.BufferAttribute(color, 3, true));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.computeBoundingSphere();
    return geo;
  }
}
