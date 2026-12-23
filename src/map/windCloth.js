// @ts-check

/**
 * Lässt Tuch im Wind wehen (Vertex-Shader, Spielzeit; steht in der Pause).
 * `anchor` legt fest, wo das Tuch befestigt ist:
 *  - 'left'  : an der Stange links, das freie Ende flattert
 *  - 'span'  : zwischen zwei Querstangen gespannt, nur die Mitte bauscht sich
 *  - 'top'   : hängt von oben herab
 *
 * @param {import('../../vendor/three/three.module.min.js').Material} material
 * @param {{ value: number }} time
 * @param {object} shape
 * @param {'left' | 'span' | 'top'} shape.anchor
 * @param {number} shape.start linke Kante (x) bzw. Oberkante (y) in Modellkoordinaten
 * @param {number} shape.size Breite bzw. Höhe des Tuchs
 * @param {number} shape.amplitude
 */
export function applyWind(material, time, { anchor, start, size, amplitude }) {
  const f = (n) => n.toFixed(4);
  const weight =
    anchor === 'left'
      ? `clamp((position.x - (${f(start)})) / ${f(size)}, 0.0, 1.0)`
      : `clamp((${f(start)} - position.y) / ${f(size)}, 0.0, 1.0)`;
  const shaped = anchor === 'span' ? `sin(3.14159 * ${weight})` : weight;
  const along = anchor === 'left' ? 'position.x' : 'position.y';
  material.customProgramCacheKey = () => `wind-${anchor}-${start}-${size}-${amplitude}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWind = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWind;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float wave = uWind * 3.4 - ${along} * ${f(5.5 / size)};
        transformed.z += (sin(wave) + 0.35 * sin(wave * 1.9 + position.y * 7.0)) * ${f(amplitude)} * ${shaped};`
      );
  };
  return material;
}
