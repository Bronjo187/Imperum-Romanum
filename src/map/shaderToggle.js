// @ts-check

/**
 * Abschaltbare Shader-Zugabe: Ausgeschaltet bleibt der Shader unverändert (kostet nichts).
 * Nach allen anderen Injektionen aufrufen (verkettet deren `onBeforeCompile`).
 */
export class ShaderToggle {
  /**
   * @param {string} name Teil des Programmschlüssels
   * @param {(shader: any) => void} inject
   */
  constructor(name, inject) {
    this._name = name;
    this._inject = inject;
    this.enabled = false;
    /** @type {any[]} */
    this._materials = [];
  }

  /** @param {any} material nur Standard-Materialien, andere werden übergangen */
  patch(material) {
    if (!material?.isMeshStandardMaterial || this._materials.includes(material)) return;
    const compile = material.onBeforeCompile;
    const baseKey = material.customProgramCacheKey;
    material.customProgramCacheKey = () => `${baseKey.call(material)}|${this._name}:${this.enabled ? 1 : 0}`;
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      if (this.enabled) this._inject(shader);
    };
    this._materials.push(material);
    if (this.enabled) material.dispose();
  }

  /** @param {boolean} enabled */
  setEnabled(enabled) {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    // dispose statt nur needsUpdate: sonst behält three beim Zurückschalten die alten Uniforms
    for (const material of this._materials) material.dispose();
  }
}

/** Weltposition je Bildpunkt unter dem Namen `name` bereitstellen (auch für Instanzen). */
export function injectWorldPosition(shader, name) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\nvarying vec3 ${name};`)
    .replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      {
        vec4 p = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          p = instanceMatrix * p;
        #endif
        ${name} = (modelMatrix * p).xyz;
      }`
    );
}
