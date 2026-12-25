// @ts-check

import { ShaderToggle, injectWorldPosition } from './shaderToggle.js';

/**
 * Gegenlicht in Baumkronen: Blätter leuchten warm, wenn die Sonne hinter ihnen steht.
 * Günstige Nachahmung des Durchscheinens im Pflanzen-Shader, rein optisch.
 * Nur Blattflächen: Stämme, Äste und Steine liegen auf der deckenden Atlas-Kachel unten rechts.
 */
export class LeafGlow extends ShaderToggle {
  /** @param {import('../../vendor/three/three.module.min.js').Vector3} sunDirection */
  constructor(sunDirection) {
    super('glow', (shader) => {
      shader.uniforms.uGlowSun = { value: sunDirection };
      injectWorldPosition(shader, 'vGlowPos');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGlowPos;\nuniform vec3 uGlowSun;')
        .replace(
          '#include <opaque_fragment>',
          `#ifdef USE_MAP
          if (vMapUv.x < 0.75 || vMapUv.y < 0.5) {
            vec3 glowNormal = inverseTransformDirection(normal, viewMatrix);
            vec3 toEye = normalize(cameraPosition - vGlowPos);
            // Von der Sonne abgewandte Seite, stärker beim Blick Richtung Sonne
            float back = smoothstep(0.45, -0.55, dot(glowNormal, uGlowSun));
            float toward = smoothstep(-0.35, 0.95, dot(normalize(-toEye.xz + 1e-5), normalize(uGlowSun.xz)));
            float rim = 1.0 - abs(dot(glowNormal, toEye));
            float glow = back * (0.2 + 0.8 * toward) + rim * rim * toward * 0.3;
            // Die Kronenunterseite zeigt zum Boden, dort scheint kaum Sonne durch
            glow *= 0.45 + 0.55 * smoothstep(-0.65, 0.15, glowNormal.y);
            outgoingLight += diffuseColor.rgb * vec3(0.9, 0.6, 0.1) * glow;
          }
          #endif
          #include <opaque_fragment>`
        );
    });
  }
}
