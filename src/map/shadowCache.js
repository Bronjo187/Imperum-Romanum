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
    this._key = NaN;
    this._stale = true;
    this._changed = false;
    this._tick = 0;
    /** Zahl der Neuzeichnungen (zum Messen). */
    this.redraws = 0;
    /** @type {Map<number, { hash: number, x: number, y: number, z: number, tick: number }>} Stand der gezeichneten Karte */
    this._drawn = new Map();
    this._frustum = new THREE.Frustum();
    this._matrix = new THREE.Matrix4();
    this._sphere = new THREE.Sphere(new THREE.Vector3(), CASTER_RADIUS);
    this._bits = new Float32Array(1);
    this._ints = new Int32Array(this._bits.buffer);
    this._compare = this._compare.bind(this);
    this._record = this._record.bind(this);
    this._onRestored = () => (this._stale = true);
    this._canvas = renderer.domElement;
    this._canvas.addEventListener('webglcontextrestored', this._onRestored);
  }

  _mix(value) {
    this._bits[0] = value;
    this._hash = (Math.imul(this._hash, 16777619) ^ this._ints[0]) | 0;
  }

  /** Fingerabdruck eines Schattenwerfers. */
  _fingerprint(mesh) {
    const e = mesh.matrixWorld.elements;
    this._hash = 0;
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
    // Ausgetauschte Formen (nachgeladene Modelle) zählen ebenfalls
    this._mix(mesh.geometry.id);
    this._mix(mesh.geometry.attributes.position.version ?? 0);
    if (mesh.isInstancedMesh) {
      this._mix(mesh.count);
      this._mix(mesh.instanceMatrix.version);
    }
    return this._hash;
  }

  /** Ohne eigene Position (Instanzen über die ganze Karte) zählt immer. */
  _inView(x, y, z) {
    if (x === 0 && z === 0) return true;
    this._sphere.center.set(x, y, z);
    return this._frustum.intersectsSphere(this._sphere);
  }

  /** Hat sich an etwas Sichtbarem seit der letzten Zeichnung etwas geändert? */
  _compare(object) {
    const mesh = /** @type {any} */ (object);
    if (!mesh.castShadow || !mesh.isMesh) return;
    const drawn = this._drawn.get(mesh.id);
    if (drawn) drawn.tick = this._tick;
    if (this._changed) return;
    const e = mesh.matrixWorld.elements;
    if (!this._inView(e[12], e[13], e[14]) && !(drawn && this._inView(drawn.x, drawn.y, drawn.z))) return;
    if (!drawn || drawn.hash !== this._fingerprint(mesh)) this._changed = true;
  }

  /** Merkt sich, was in die neue Karte wandert. */
  _record(object) {
    const mesh = /** @type {any} */ (object);
    if (!mesh.castShadow || !mesh.isMesh) return;
    let drawn = this._drawn.get(mesh.id);
    if (!drawn) this._drawn.set(mesh.id, (drawn = { hash: 0, x: 0, y: 0, z: 0, tick: 0 }));
    const e = mesh.matrixWorld.elements;
    drawn.hash = this._fingerprint(mesh);
    drawn.x = e[12];
    drawn.y = e[13];
    drawn.z = e[14];
    drawn.tick = this._tick;
  }

  /** Beim nächsten Bild auf jeden Fall neu zeichnen. */
  invalidate() {
    this._stale = true;
  }

  /**
   * Vor dem Rendern aufrufen. Dinge, die nur aus dem Bild wandern, lösen keine Neuzeichnung aus:
   * Ihr Schatten steht schon richtig in der Karte.
   * @param {THREE.Camera} camera
   * @param {number} key Schattenrelevantes, das nur im Shader steckt (wachsende Nah-Felsen)
   */
  update(camera, key) {
    this._scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    this._frustum.setFromProjectionMatrix(this._matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this._tick++;
    this._changed = this._stale || key !== this._key;
    this._scene.traverseVisible(this._compare);
    // Ausgeblendetes oder Entferntes, dessen Schatten noch im Bild läge
    if (!this._changed) {
      for (const drawn of this._drawn.values()) {
        if (drawn.tick !== this._tick && this._inView(drawn.x, drawn.y, drawn.z)) {
          this._changed = true;
          break;
        }
      }
    }
    if (!this._changed) return;
    this._key = key;
    this._stale = false;
    this._drawn.clear();
    this._scene.traverseVisible(this._record);
    this._map.needsUpdate = true;
    this.redraws++;
  }

  dispose() {
    this._canvas.removeEventListener('webglcontextrestored', this._onRestored);
    this._map.autoUpdate = true;
  }
}
