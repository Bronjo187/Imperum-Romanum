// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { createFloraGeometry } from './floraModels.js';
import { injectSwap } from './lodSwap.js';
import { injectFoliage } from './foliageTexture.js';

/**
 * Runde Nahmodelle für Bäume, Büsche und Steine. Nur Exemplare im Umkreis des Blickpunkts
 * werden ausgetauscht; in der Fernansicht sind die Nah-Meshes unsichtbar (keine Kosten).
 * Die Schatten wirft weiterhin das leichte Fernmodell.
 */
const KINDS = new Set(['cypress', 'pine', 'olive', 'oak', 'fir', 'palm', 'poplar', 'bush', 'stone', 'rock']);
const NEAR_ON = 8;
const NEAR_OFF = 9.5;
const RADIUS = 7;
const FADE_SECONDS = 0.35;

export class FloraLod {
  /**
   * @param {THREE.Scene} scene
   * @param {THREE.MeshStandardMaterial} source gemeinsames Pflanzen-Material
   */
  constructor(scene, source) {
    this._uniforms = {
      uSwap: { value: 0 },
      uSwapFocus: { value: new THREE.Vector2(1e4, 1e4) },
      uSwapRadius: { value: RADIUS },
    };
    this._source = source;
    this._low = source.clone();
    this._high = source.clone();
    this._near = false;
    /** @type {Array<{ low: THREE.InstancedMesh, high: THREE.InstancedMesh | null, near?: Int32Array, picked?: Int32Array, nearCount?: number, shown?: number }>} */
    this._pairs = scene.children
      .filter((c) => KINDS.has(c.userData.flora?.kind))
      .map((c) => ({ low: /** @type {THREE.InstancedMesh} */ (c), high: null }));
    for (const pair of this._pairs) pair.low.material = this._low;
    this._scene = scene;
    this._sphere = new THREE.Sphere(new THREE.Vector3(), 1.5);
    /** @type {Array<{ material: THREE.Material, mode: 'prop' }>} */
    this.fogTargets = [
      { material: this._low, mode: 'prop' },
      { material: this._high, mode: 'prop' },
    ];
  }

  /** Nach der Kriegsnebel-Injektion aufrufen. */
  finishShaders(time) {
    // Zuerst Blattbeleuchtung und Wind, auch für das gemeinsame Material (Palmen der Städte usw.)
    for (const material of [this._source, this._low, this._high]) injectFoliage(material, time);
    injectSwap(this._low, this._uniforms, { high: false, area: true });
    injectSwap(this._high, this._uniforms, { high: true });
  }

  /** Alle Nah-Meshes beim Start anlegen, damit das erste Heranzoomen nicht stockt. */
  warmUp() {
    for (const pair of this._pairs) if (!pair.high) pair.high = this._createHigh(pair.low);
  }

  /** Nach dem Laden der Blender-Felsen: Fern- und Nahmodelle der Steine austauschen. */
  refreshStones() {
    for (const { low, high } of this._pairs) {
      const { kind, seed } = low.userData.flora;
      if (kind !== 'rock' && kind !== 'stone') continue;
      for (const [mesh, hi] of /** @type {const} */ ([[low, false], [high, true]])) {
        if (!mesh) continue;
        mesh.geometry.dispose();
        mesh.geometry = createFloraGeometry(kind, seed, { hi });
      }
    }
  }

  /** Ein Nah-Mesh je Fern-Mesh, groß genug für den ganzen Bestand. */
  _createHigh(low) {
    const { kind, seed } = low.userData.flora;
    const total = low.userData.instances.count;
    const mesh = new THREE.InstancedMesh(createFloraGeometry(kind, seed, { hi: true }), this._high, total);
    mesh.name = `FloraNah_${kind}`;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(total * 3), 3);
    mesh.frustumCulled = false;
    mesh.receiveShadow = false;
    mesh.count = 0;
    mesh.visible = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this._scene.add(mesh);
    return mesh;
  }

  /** Sammelt je Art die Exemplare im Umkreis des Blickpunkts. */
  _collect(x, z) {
    this._uniforms.uSwapFocus.value.set(x, z);
    for (let p = 0; p < this._pairs.length; p++) {
      const pair = this._pairs[p];
      const { matrix, count: total } = pair.low.userData.instances;
      if (!pair.near) {
        pair.near = new Int32Array(total);
        pair.picked = new Int32Array(total);
      }
      let count = 0;
      for (let i = 0; i < total; i++) {
        const dx = matrix[i * 16 + 12] - x;
        const dz = matrix[i * 16 + 14] - z;
        if (dx * dx + dz * dz <= RADIUS * RADIUS) pair.near[count++] = i;
      }
      pair.nearCount = count;
      pair.shown = -1;
    }
  }

  /**
   * Schreibt davon nur die Exemplare im Bild ins Nah-Mesh (kein Schatten, daher genau am Bildrand).
   * Hochgeladen wird nur, wenn sich die Auswahl ändert.
   * @param {THREE.Frustum | null} frustum
   */
  _show(frustum) {
    for (let p = 0; p < this._pairs.length; p++) {
      const pair = this._pairs[p];
      if (!pair.near) continue;
      // Vollständiger Bestand; im Fern-Mesh selbst liegt nur, was gerade im Bild ist
      const { matrix, color } = pair.low.userData.instances;
      let count = 0;
      let hash = 0;
      for (let n = 0; n < pair.nearCount; n++) {
        const i = pair.near[n];
        if (frustum) {
          this._sphere.center.set(matrix[i * 16 + 12], matrix[i * 16 + 13] + 0.5, matrix[i * 16 + 14]);
          if (!frustum.intersectsSphere(this._sphere)) continue;
        }
        pair.picked[count++] = i;
        hash = (Math.imul(hash, 31) + i + 1) | 0;
      }
      const signature = hash * 65536 + count;
      if (signature === pair.shown) continue;
      pair.shown = signature;
      if (!pair.high) {
        if (count === 0) continue;
        pair.high = this._createHigh(pair.low);
      }
      const high = pair.high;
      const matrices = /** @type {Float32Array} */ (high.instanceMatrix.array);
      const colors = /** @type {Float32Array} */ (high.instanceColor.array);
      for (let n = 0; n < count; n++) {
        const i = pair.picked[n];
        for (let k = 0; k < 16; k++) matrices[n * 16 + k] = matrix[i * 16 + k];
        for (let k = 0; k < 3; k++) colors[n * 3 + k] = color ? color[i * 3 + k] : 1;
      }
      high.count = count;
      high.instanceMatrix.clearUpdateRanges();
      high.instanceColor.clearUpdateRanges();
      if (count === 0) continue;
      high.instanceMatrix.addUpdateRange(0, count * 16);
      high.instanceColor.addUpdateRange(0, count * 3);
      high.instanceMatrix.needsUpdate = true;
      high.instanceColor.needsUpdate = true;
    }
  }

  /**
   * @param {number} distance Kameraabstand
   * @param {number} x Blickpunkt
   * @param {number} z
   * @param {number} realDeltaTime
   * @param {THREE.Frustum | null} [frustum]
   */
  update(distance, x, z, realDeltaTime, frustum = null) {
    this._near = distance < (this._near ? NEAR_OFF : NEAR_ON);
    const swap = this._uniforms.uSwap;
    const step = realDeltaTime / FADE_SECONDS;
    swap.value = this._near ? Math.min(1, swap.value + step) : Math.max(0, swap.value - step);
    const active = swap.value > 0;
    const focus = this._uniforms.uSwapFocus.value;
    if (this._near && Math.hypot(x - focus.x, z - focus.y) > 1.2) this._collect(x, z);
    if (active) this._show(frustum);
    for (const pair of this._pairs) {
      if (pair.high) pair.high.visible = active && pair.high.count > 0;
    }
  }
}
