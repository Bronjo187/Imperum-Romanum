// @ts-check

/**
 * Übersetzt Shader von Dingen, die erst im Spiel dazukommen (nachgeladene Modelle, neue Truppen),
 * schon im Hintergrund, solange sie noch nicht im Bild sind. Der Browser darf das parallel tun
 * (KHR_parallel_shader_compile); sonst stockt das Bild, in dem sie zum ersten Mal auftauchen.
 */

/** Nur gelegentlich nachsehen. */
const EVERY_FRAMES = 20;

export class ShaderWarmer {
  /**
   * @param {import('../../vendor/three/three.module.min.js').WebGLRenderer} renderer
   * @param {import('../../vendor/three/three.module.min.js').Scene} scene
   */
  constructor(renderer, scene) {
    this._renderer = renderer;
    this._scene = scene;
    this._frame = 0;
    /** @type {WeakSet<object>} */
    this._seen = new WeakSet();
    /** @type {Set<string>} */
    this._variants = new Set();
    /** @type {any[]} */
    this._fresh = [];
    this._visit = this._visit.bind(this);
  }

  _visit(object) {
    if (this._seen.has(object)) return;
    this._seen.add(object);
    if (!object.material) return;
    const color = object.geometry?.attributes.color?.itemSize ?? 0;
    for (const material of [object.material].flat()) {
      const variant = `${material.id}|${object.isInstancedMesh ? (object.instanceColor ? 2 : 1) : 0}|${color}`;
      if (this._variants.has(variant)) continue;
      this._variants.add(variant);
      if (!this._fresh.includes(object)) this._fresh.push(object);
    }
  }

  /** Alles Vorhandene gilt als übersetzt (nach dem Aufwärmen beim Start). */
  markAll() {
    this._scene.traverse(this._visit);
    this._fresh.length = 0;
  }

  /** Einmal je Bild, vor dem Rendern. */
  update(camera) {
    if (++this._frame % EVERY_FRAMES !== 0) return;
    this._scene.traverse(this._visit);
    if (this._fresh.length === 0) return;
    // Nur die Netze selbst, ohne Kinder: Die stehen bei Bedarf selbst in der Liste
    const list = { traverse: (visit) => this._fresh.forEach(visit), traverseVisible: () => {} };
    this._renderer.compile(/** @type {any} */ (list), camera, this._scene);
    this._fresh.length = 0;
  }
}
