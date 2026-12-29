// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Was ganz unter dem Pergament liegt, wird nicht gezeichnet: Gelände, Flüsse und Meer bekommen je
 * Nebelstand eine Dreiecksliste nur für entdecktes Land. Statt verborgener Berge zeichnet das
 * Gelände je Feld ein paar große Pergament-Dreiecke (Höhe und Farbe rechnet der Nebel-Shader).
 * Rein optisch: Spiellogik, Wegfindung und Städte wissen davon nichts.
 */

/** Kantenlänge eines Felds in Welt-Einheiten. */
export const FIELD = 5;
/** So weit ragen Pergament-Flächen über ihr Feld hinaus, damit am Rand keine Lücke bleibt. */
const OVERLAP = 1;
/** So weit um ein Feld muss alles verborgen sein (Überstand und halb hineinragende Dreiecke). */
const MARGIN = 1.5;
/** Unterteilung einer Pergament-Fläche je Richtung. */
const STEPS = 2;
/** Ebene der Netze, die nur für die Schattenkarte da sind. */
export const SHADOW_LAYER = 1;

const fieldKey = (cx, cz) => (cx + 2048) * 4096 + cz + 2048;

export class KnownGround {
  constructor() {
    /** @type {Array<{ mesh: THREE.Mesh, full: Uint16Array | Uint32Array, order: Uint16Array, fields: Array<{ key: number, plate: number }>, shown: string }>} */
    this._parts = [];
    /** @type {Map<number, { x: number, z: number, known: boolean }>} */
    this._fields = new Map();
  }

  /**
   * Netz anmelden; seine Dreiecke behalten ihre Reihenfolge.
   * @param {THREE.Mesh} mesh
   * @param {{ plates?: THREE.Box3 | null }} [options] plates: Grenzen, in denen verborgene Felder als Pergament erscheinen
   */
  add(mesh, { plates = null } = {}) {
    const source = mesh.geometry;
    const position = source.attributes.position;
    const count = source.index ? source.index.count : position.count;
    const triangles = count / 3;
    const at = (i) => (source.index ? source.index.getX(i) : i);
    /** @type {Map<number, number>} */
    const local = new Map();
    /** @type {Array<{ key: number, plate: number }>} */
    const fields = [];
    const order = new Uint16Array(triangles);
    for (let t = 0; t < triangles; t++) {
      let x = mesh.position.x;
      let z = mesh.position.z;
      for (let k = 0; k < 3; k++) {
        x += position.getX(at(t * 3 + k)) / 3;
        z += position.getZ(at(t * 3 + k)) / 3;
      }
      const cx = Math.floor(x / FIELD);
      const cz = Math.floor(z / FIELD);
      const key = fieldKey(cx, cz);
      let n = local.get(key);
      if (n === undefined) {
        local.set(key, (n = fields.length));
        fields.push({ key, plate: -1 });
        if (!this._fields.has(key)) this._fields.set(key, { x: cx * FIELD, z: cz * FIELD, known: true });
      }
      order[t] = n;
    }

    const geometry = new THREE.BufferGeometry();
    for (const name of Object.keys(source.attributes)) geometry.setAttribute(name, source.attributes[name]);
    if (plates) this._addPlates(geometry, fields, plates);
    const total = geometry.attributes.position.count;
    const Type = total > 65535 ? Uint32Array : Uint16Array;
    const full = new Type(count);
    for (let i = 0; i < count; i++) full[i] = at(i);
    const index = new Type(Math.max(count, plates ? fields.length * STEPS * STEPS * 6 : 0));
    index.set(full);
    geometry.setIndex(new THREE.BufferAttribute(index, 1).setUsage(THREE.DynamicDrawUsage));
    geometry.setDrawRange(0, count);
    geometry.boundingBox = source.boundingBox;
    if (!source.boundingSphere) source.computeBoundingSphere();
    geometry.boundingSphere = source.boundingSphere;
    mesh.geometry = geometry;

    if (mesh.castShadow) {
      // Die Schattenkarte braucht weiter das ganze Gelände: Berge schatten auch aus dem Verborgenen
      const shadow = new THREE.Mesh(source, mesh.material);
      shadow.name = `${mesh.name}_Schatten`;
      shadow.position.copy(mesh.position);
      shadow.layers.set(SHADOW_LAYER);
      shadow.castShadow = true;
      mesh.castShadow = false;
      mesh.parent?.add(shadow);
    }
    this._parts.push({ mesh, full, order, fields, shown: '' });
  }

  /** Hängt je Feld die Ecken einer Pergament-Fläche an die Attribute an. */
  _addPlates(geometry, fields, bounds) {
    const side = STEPS + 1;
    const start = geometry.attributes.position.count;
    const extra = fields.length * side * side;
    const grown = {};
    for (const name of Object.keys(geometry.attributes)) {
      const { array, itemSize } = geometry.attributes[name];
      grown[name] = new Float32Array((start + extra) * itemSize);
      grown[name].set(array);
      geometry.setAttribute(name, new THREE.BufferAttribute(grown[name], itemSize));
    }
    let v = start;
    for (const field of fields) {
      field.plate = v;
      const { x, z } = /** @type {any} */ (this._fields.get(field.key));
      const x0 = Math.max(bounds.min.x, x - OVERLAP);
      const x1 = Math.min(bounds.max.x, x + FIELD + OVERLAP);
      const z0 = Math.max(bounds.min.z, z - OVERLAP);
      const z1 = Math.min(bounds.max.z, z + FIELD + OVERLAP);
      for (let r = 0; r < side; r++) {
        for (let c = 0; c < side; c++, v++) {
          grown.position[v * 3] = x0 + ((x1 - x0) * c) / STEPS;
          grown.position[v * 3 + 2] = z0 + ((z1 - z0) * r) / STEPS;
          grown.normal[v * 3 + 1] = 1;
          grown.color.fill(1, v * 3, v * 3 + 3);
        }
      }
    }
  }

  /**
   * Nach jeder Änderung des Nebels aufrufen.
   * @param {(x0: number, z0: number, x1: number, z1: number) => boolean} isKnown
   */
  update(isKnown) {
    for (const f of this._fields.values()) {
      f.known = isKnown(f.x - MARGIN, f.z - MARGIN, f.x + FIELD + MARGIN, f.z + FIELD + MARGIN);
    }
    for (const part of this._parts) this._fill(part);
  }

  _fill(part) {
    const { mesh, full, order, fields } = part;
    const known = fields.map((f) => /** @type {any} */ (this._fields.get(f.key)).known);
    const shown = known.map((k) => (k ? '1' : '0')).join('');
    if (shown === part.shown) return;
    part.shown = shown;
    const index = /** @type {THREE.BufferAttribute} */ (mesh.geometry.index);
    const out = index.array;
    let n = 0;
    for (let t = 0; t < order.length; t++) {
      if (!known[order[t]]) continue;
      out[n++] = full[t * 3];
      out[n++] = full[t * 3 + 1];
      out[n++] = full[t * 3 + 2];
    }
    const side = STEPS + 1;
    for (let f = 0; f < fields.length; f++) {
      const { plate } = fields[f];
      if (known[f] || plate < 0) continue;
      for (let r = 0; r < STEPS; r++) {
        for (let c = 0; c < STEPS; c++) {
          const a = plate + r * side + c;
          out[n++] = a;
          out[n++] = a + side;
          out[n++] = a + 1;
          out[n++] = a + 1;
          out[n++] = a + side;
          out[n++] = a + side + 1;
        }
      }
    }
    mesh.geometry.setDrawRange(0, n);
    mesh.visible = n > 0;
    index.clearUpdateRanges();
    index.addUpdateRange(0, n);
    index.needsUpdate = true;
  }
}
