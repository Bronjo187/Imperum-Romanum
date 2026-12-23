// @ts-check

/**
 * Weicher Wechsel zwischen Fern- und Nahmodell: Beide Fassungen werden für einen kurzen
 * Moment komplementär gerastert gezeichnet (kein Aufploppen), danach nur noch eine.
 * Nach Kriegsnebel- und Wolken-Injektionen aufrufen.
 */
const BAYER = `
  float swapBayer2(vec2 a) { a = floor(a); return fract(a.x * 0.5 + a.y * a.y * 0.75); }
  float swapDither() {
    return swapBayer2(gl_FragCoord.xy * 0.5) * 0.25 + swapBayer2(gl_FragCoord.xy);
  }`;

/**
 * @param {import('../../vendor/three/three.module.min.js').Material} material
 * @param {object} uniforms `uSwap` (0 = fern, 1 = nah), bei `area` auch `uSwapFocus`, `uSwapRadius`
 * @param {{ high: boolean, area?: boolean }} opts `area`: Fernmodell weicht nur im Umkreis
 */
export function injectSwap(material, uniforms, { high, area = false }) {
  const compile = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${baseKey}|swap-${high}-${area}`;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    if (!high && area) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform vec2 uSwapFocus;\nuniform float uSwapRadius, uSwap;\nvarying float vSwapNear;'
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vSwapNear = step(distance(instanceMatrix[3].xz, uSwapFocus), uSwapRadius);
          // Ganz ersetzt: Dreiecke zusammenfallen lassen, spart die Pixelarbeit
          transformed *= 1.0 - vSwapNear * step(0.999, uSwap);`
        );
    }
    const test = high
      ? 'if (swapDither() >= uSwap) discard;'
      : `if (${area ? 'vSwapNear > 0.5 && ' : ''}swapDither() < uSwap) discard;`;
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `uniform float uSwap;\n${!high && area ? 'varying float vSwapNear;\n' : ''}${BAYER}\nvoid main() {\n  ${test}`);
  };
  material.needsUpdate = true;
}
