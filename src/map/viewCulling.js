// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Unsichtbares weglassen, ohne mehr Draw-Calls: Jedes InstancedMesh bleibt ein einziges Mesh,
 * aber in seinen Puffer wandern nur die Instanzen aus den Kacheln (bzw. Städten), die im Bild
 * liegen. Die Schatten zeichnet der ShadowCache unabhängig davon; nur Bewegtes (Hafenboote) bleibt
 * hier so lange im Puffer, wie sein Schatten ins Bild reicht. Rein optisch.
 */

/** Kantenlänge der Kartenkacheln in Welt-Einheiten. */
export const TILE = 8;

/** Sonne aus Südwesten, 32° hoch: Je Höhenmeter wandert der Schatten so weit nach +X und -Z. */
const SHADOW_REACH = 1.15;

export class ViewCuller {
  /** @param {number} floorY tiefste Fläche, auf die Schatten fallen (Meeresspiegel) */
  constructor(floorY) {
    this._floorY = floorY - 0.3;
    /**
     * box = Ausdehnung, view = mit etwas Luft, cast = samt Schatten; casts = wirft gerade Schatten,
     * rect = Platz in der Schattenkarte (vom ShadowCache gemerkt).
     * @type {Map<string, { key: string, box: THREE.Box3, view: THREE.Box3, cast: THREE.Box3, seen: boolean, near: boolean, casts: boolean, rect: any }>}
     */
    this._cells = new Map();
    /** @type {Array<ReturnType<ViewCuller['_createEntry']>>} */
    this._entries = [];
    this._frustum = new THREE.Frustum();
    this._matrix = new THREE.Matrix4();
    this._dirty = true;
    /** Orte, an denen Schattenwerfer hinzukamen oder verschwanden; der ShadowCache leert die Liste.
     * @type {THREE.Box3[]} */
    this.castChanges = [];
  }

  /** Alle angemeldeten Meshes (nur lesen). */
  get entries() {
    return this._entries;
  }

  /**
   * Instanzen eines Meshes nach Kacheln sortiert übernehmen.
   * @param {THREE.InstancedMesh} mesh fertig befüllt
   */
  addTiled(mesh) {
    const matrices = /** @type {Float32Array} */ (mesh.instanceMatrix.array);
    const colors = /** @type {Float32Array | undefined} */ (mesh.instanceColor?.array);
    const count = mesh.count;
    const keys = new Array(count);
    for (let i = 0; i < count; i++) {
      keys[i] = `t${Math.floor(matrices[i * 16 + 12] / TILE)},${Math.floor(matrices[i * 16 + 14] / TILE)}`;
    }
    const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => (keys[a] < keys[b] ? -1 : keys[a] > keys[b] ? 1 : a - b));
    const srcMatrix = new Float32Array(count * 16);
    const srcColor = colors ? new Float32Array(count * 3) : null;
    for (let n = 0; n < count; n++) {
      const i = order[n];
      srcMatrix.set(matrices.subarray(i * 16, i * 16 + 16), n * 16);
      if (colors) srcColor.set(colors.subarray(i * 3, i * 3 + 3), n * 3);
    }
    const ranges = [];
    for (let n = 0; n < count; n++) {
      const key = keys[order[n]];
      const last = ranges[ranges.length - 1];
      if (last && last.key === key) last.length++;
      else ranges.push({ key, start: n, length: 1 });
    }
    mesh.userData.instances = { matrix: srcMatrix, color: srcColor, count };
    this.add(mesh, ranges, srcMatrix, srcColor);
  }

  /**
   * @param {THREE.InstancedMesh} mesh
   * @param {Array<{ key: string, start: number, length: number }>} ranges zusammenhängende Blöcke
   * @param {Float32Array} matrix vollständige Quelle
   * @param {Float32Array | null} color
   */
  add(mesh, ranges, matrix, color) {
    const entry = this._createEntry(mesh, ranges, matrix, color);
    // Hüllkugel über alles: bleibt für jede Teilmenge gültig
    mesh.boundingSphere = null;
    mesh.computeBoundingSphere();
    this._grow(entry);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor?.setUsage(THREE.DynamicDrawUsage);
    mesh.userData.cullEntry = entry;
    this._entries.push(entry);
    this._dirty = true;
    return entry;
  }

  _createEntry(mesh, ranges, matrix, color) {
    return { mesh, matrix, color, ranges: ranges.map((r) => ({ ...r, cell: null, slot: -1 })), shown: '', moving: false };
  }

  /** Kacheln um die Ausdehnung aller ihrer Instanzen erweitern. */
  _grow(entry) {
    const geometry = entry.mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const local = geometry.boundingBox;
    const box = new THREE.Box3();
    const matrix = new THREE.Matrix4();
    for (const range of entry.ranges) {
      let cell = this._cells.get(range.key);
      if (!cell) this._cells.set(range.key, (cell = this._createCell(range.key)));
      for (let i = range.start; i < range.start + range.length; i++) {
        const m = entry.matrix;
        // Ausgeblendete Instanzen (Maßstab 0) zählen nicht zur Ausdehnung
        if (m[i * 16] === 0 && m[i * 16 + 1] === 0 && m[i * 16 + 2] === 0) continue;
        cell.box.union(box.copy(local).applyMatrix4(matrix.fromArray(m, i * 16)));
      }
      range.cell = cell;
      cell.rect = null;
      if (cell.box.isEmpty()) continue;
      // Etwas Luft (Wind, Wippen)
      cell.view.copy(cell.box).expandByScalar(0.4);
      cell.cast.copy(cell.box);
      const reach = Math.max(0, cell.box.max.y - this._floorY) * SHADOW_REACH;
      cell.cast.max.x += reach;
      cell.cast.min.z -= reach;
      cell.cast.min.y = Math.min(cell.cast.min.y, this._floorY);
      cell.cast.expandByScalar(0.4);
    }
  }

  _createCell(key) {
    return { key, box: new THREE.Box3(), view: new THREE.Box3(), cast: new THREE.Box3(), seen: false, near: false, casts: false, rect: null };
  }

  /** Alles von einem Mesh-Neubau entfernen (Städte werden neu angelegt). */
  remove(meshes) {
    this._entries = this._entries.filter((e) => !meshes.includes(e.mesh));
    this._dirty = true;
  }

  /** Kacheln mit diesem Präfix vergessen (vor einem Neubau). */
  forget(prefix) {
    for (const [key, cell] of this._cells) {
      if (!key.startsWith(prefix)) continue;
      if (cell.casts && !cell.box.isEmpty()) this.castChanges.push(cell.box);
      this._cells.delete(key);
    }
  }

  /** `allowed` hat sich geändert: beim nächsten Bild neu prüfen. */
  refresh() {
    this._dirty = true;
  }

  /** Puffer beim nächsten Bild neu füllen (Sichtbarkeit eines Besitzers geändert). */
  invalidate() {
    this._dirty = true;
    for (let i = 0; i < this._entries.length; i++) this._entries[i].shown = '';
  }

  /**
   * @param {THREE.Camera} camera
   * @param {(key: string) => boolean} [allowed] z. B. „Stadt im Nebel verborgen“
   */
  update(camera, allowed) {
    camera.updateMatrixWorld();
    this._frustum.setFromProjectionMatrix(this._matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    let changed = this._dirty;
    // Freigabe (Nebel, verborgene Städte) nur prüfen, wenn sie sich geändert haben kann
    const check = this._dirty;
    this._dirty = false;
    for (const cell of this._cells.values()) {
      if (check) {
        const casts = !allowed || allowed(cell.key);
        if (casts !== cell.casts) {
          cell.casts = casts;
          if (!cell.box.isEmpty()) this.castChanges.push(cell.box);
        }
      }
      const near = !cell.cast.isEmpty() && this._frustum.intersectsBox(cell.cast);
      const seen = near && this._frustum.intersectsBox(cell.view);
      if (seen !== cell.seen || near !== cell.near) {
        cell.seen = seen;
        cell.near = near;
        changed = true;
      }
    }
    if (!changed) return;
    for (let i = 0; i < this._entries.length; i++) this._fill(this._entries[i]);
  }

  _fill(entry) {
    const { mesh, ranges } = entry;
    // Nur neu hochladen, wenn sich für dieses Mesh wirklich etwas ändert
    let signature = 'v';
    for (let i = 0; i < ranges.length; i++) {
      const r = ranges[i];
      signature += (entry.moving ? r.cell.near : r.cell.seen) && r.cell.casts ? '1' : '0';
    }
    if (signature === entry.shown) return;
    entry.shown = signature;

    const matrices = /** @type {Float32Array} */ (mesh.instanceMatrix.array);
    const colors = /** @type {Float32Array | undefined} */ (mesh.instanceColor?.array);
    let count = 0;
    for (let i = 0; i < ranges.length; i++) {
      const r = ranges[i];
      if (signature[i + 1] !== '1') {
        r.slot = -1;
        continue;
      }
      r.slot = count;
      for (let k = 0, from = r.start * 16, to = count * 16; k < r.length * 16; k++) matrices[to + k] = entry.matrix[from + k];
      if (colors && entry.color) {
        for (let k = 0, from = r.start * 3, to = count * 3; k < r.length * 3; k++) colors[to + k] = entry.color[from + k];
      }
      count += r.length;
    }
    mesh.count = count;
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceColor?.clearUpdateRanges();
    if (count === 0) return;
    mesh.instanceMatrix.addUpdateRange(0, count * 16);
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.addUpdateRange(0, count * 3);
      mesh.instanceColor.needsUpdate = true;
    }
  }
}
