// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Die Schattenkarte wird nur dann neu gezeichnet, wenn sich an einem sichtbaren Schattenwerfer
 * etwas geändert hat (Ort, Drehung, Größe, Instanzdaten, Sichtbarkeit). Bleibt alles gleich,
 * z. B. beim Schwenken in der Pause, ist das vorhandene Bild exakt dasselbe.
 */

/** Weiter entfernte bewegte Dinge (mit eigener Position) können nicht ins Bild schatten. */
const CASTER_RADIUS = 8;

export class ShadowCache {
  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {THREE.Scene} scene
   */
  constructor(renderer, scene) {
    this._map = renderer.shadowMap;
    this._map.autoUpdate = false;
    this._scene = scene;
    this._hash = 0;
    this._key = -1;
    this._stale = true;
    this._frustum = new THREE.Frustum();
    this._matrix = new THREE.Matrix4();
    this._sphere = new THREE.Sphere(new THREE.Vector3(), CASTER_RADIUS);
    this._bits = new Float32Array(1);
    this._ints = new Int32Array(this._bits.buffer);
    this._visit = this._visit.bind(this);
    this._onRestored = () => (this._stale = true);
    this._canvas = renderer.domElement;
    this._canvas.addEventListener('webglcontextrestored', this._onRestored);
  }

  _mix(value) {
    this._bits[0] = value;
    this._hash = (Math.imul(this._hash, 16777619) ^ this._ints[0]) | 0;
  }

  _visit(object) {
    const mesh = /** @type {any} */ (object);
    if (!mesh.castShadow || !mesh.isMesh) return;
    const e = mesh.matrixWorld.elements;
    if (e[12] !== 0 || e[14] !== 0) {
      this._sphere.center.set(e[12], e[13], e[14]);
      if (!this._frustum.intersectsSphere(this._sphere)) return;
    }
    this._mix(mesh.id);
    this._mix(e[0]);
    this._mix(e[1]);
    this._mix(e[2]);
    this._mix(e[5]);
    this._mix(e[6]);
    this._mix(e[9]);
    this._mix(e[10]);
    this._mix(e[12]);
    this._mix(e[13]);
    this._mix(e[14]);
    const position = mesh.geometry.attributes.position;
    this._mix(position.version ?? 0);
    if (mesh.isInstancedMesh) {
      this._mix(mesh.count);
      this._mix(mesh.instanceMatrix.version);
    }
  }

  /** Beim nächsten Bild auf jeden Fall neu zeichnen. */
  invalidate() {
    this._stale = true;
  }

  /**
   * Vor dem Rendern aufrufen.
   * @param {THREE.Camera} camera
   * @param {number} key Schattenrelevantes, das nur im Shader steckt (wachsende Nah-Felsen)
   */
  update(camera, key) {
    this._scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    this._frustum.setFromProjectionMatrix(this._matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this._hash = 0;
    this._scene.traverseVisible(this._visit);
    this._mix(key);
    if (this._stale || this._hash !== this._key) {
      this._key = this._hash;
      this._stale = false;
      this._map.needsUpdate = true;
    }
  }

  dispose() {
    this._canvas.removeEventListener('webglcontextrestored', this._onRestored);
    this._map.autoUpdate = true;
  }
}
