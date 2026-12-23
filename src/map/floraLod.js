// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { createFloraGeometry } from './floraModels.js';
import { injectSwap } from './lodSwap.js';

/**
 * Runde Nahmodelle für Bäume, Büsche und Steine. Nur Exemplare im Umkreis des Blickpunkts
 * werden ausgetauscht; in der Fernansicht sind die Nah-Meshes unsichtbar (keine Kosten).
 * Die Schatten wirft weiterhin das leichte Fernmodell.
 */
const KINDS = new Set(['cypress', 'pine', 'olive', 'oak', 'fir', 'poplar', 'bush', 'stone', 'rock']);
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
    this._low = source.clone();
    this._high = source.clone();
    this._near = false;
    /** @type {Array<{ low: THREE.InstancedMesh, high: THREE.InstancedMesh | null }>} */
    this._pairs = scene.children
      .filter((c) => KINDS.has(c.userData.flora?.kind))
      .map((c) => ({ low: /** @type {THREE.InstancedMesh} */ (c), high: null }));
    for (const pair of this._pairs) pair.low.material = this._low;
    this._scene = scene;
    /** @type {Array<{ material: THREE.Material, mode: 'prop' }>} */
    this.fogTargets = [
      { material: this._low, mode: 'prop' },
      { material: this._high, mode: 'prop' },
    ];
  }

  /** Nach der Kriegsnebel-Injektion aufrufen. */
  finishShaders() {
    injectSwap(this._low, this._uniforms, { high: false, area: true });
    injectSwap(this._high, this._uniforms, { high: true });
  }

  /** Nah-Meshes erst beim ersten Heranzoomen bauen. */
  _createHigh(low) {
    const { kind, seed } = low.userData.flora;
    const mesh = new THREE.InstancedMesh(createFloraGeometry(kind, seed, { hi: true }), this._high, low.count);
    mesh.name = `FloraNah_${kind}`;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(low.count * 3), 3);
    mesh.frustumCulled = false;
    mesh.receiveShadow = false;
    mesh.count = 0;
    this._scene.add(mesh);
    return mesh;
  }

  _fill(x, z) {
    this._uniforms.uSwapFocus.value.set(x, z);
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    for (const pair of this._pairs) {
      const { low } = pair;
      const source = low.instanceMatrix.array;
      let count = 0;
      for (let i = 0; i < low.count; i++) {
        if (Math.hypot(source[i * 16 + 12] - x, source[i * 16 + 14] - z) > RADIUS) continue;
        if (!pair.high) pair.high = this._createHigh(low);
        low.getMatrixAt(i, matrix);
        pair.high.setMatrixAt(count, matrix);
        if (low.instanceColor) low.getColorAt(i, color);
        pair.high.setColorAt(count, color);
        count++;
      }
      if (!pair.high) continue;
      pair.high.count = count;
      pair.high.instanceMatrix.needsUpdate = true;
      pair.high.instanceColor.needsUpdate = true;
    }
  }

  /**
   * @param {number} distance Kameraabstand
   * @param {number} x Blickpunkt
   * @param {number} z
   * @param {number} realDeltaTime
   */
  update(distance, x, z, realDeltaTime) {
    this._near = distance < (this._near ? NEAR_OFF : NEAR_ON);
    const swap = this._uniforms.uSwap;
    const step = realDeltaTime / FADE_SECONDS;
    swap.value = this._near ? Math.min(1, swap.value + step) : Math.max(0, swap.value - step);
    const active = swap.value > 0;
    const focus = this._uniforms.uSwapFocus.value;
    if (this._near && Math.hypot(x - focus.x, z - focus.y) > 1.2) this._fill(x, z);
    for (const pair of this._pairs) {
      if (pair.high) pair.high.visible = active && pair.high.count > 0;
    }
  }
}
