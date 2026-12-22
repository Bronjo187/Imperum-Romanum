// @ts-check

import { ALBEDO_NEUTRAL } from './pbrTextureFactory.js';

/**
 * GLSL-Abtastfunktion. Nur die dominante Projektionsebene (3 statt 9 Zugriffe): die Facetten sind
 * flach schattiert, die Wahl ist daher je Facette konstant.
 */
const sampler = (name, params, fn, args) => `
  SurfDetail ${name}(sampler2D aMap, sampler2D nMap, sampler2D oMap, vec3 wn, vec2 uv${params}) {
    vec3 t = ${fn}(nMap, uv${args}).xyz * 2.0 - 1.0;
    t.xy *= uDetailNormalStrength;
    vec3 a = abs(wn);
    SurfDetail d;
    if (a.y >= a.x && a.y >= a.z) d.normal = normalize(vec3(t.x + wn.x, wn.y, t.y + wn.z));
    else if (a.x >= a.z) d.normal = normalize(vec3(wn.x, t.y + wn.y, t.x + wn.z));
    else d.normal = normalize(vec3(t.x + wn.x, t.y + wn.y, wn.z));
    d.albedo = ${fn}(aMap, uv${args}).r;
    d.orm = ${fn}(oMap, uv${args}).rg;
    return d;
  }`;

/**
 * Ergänzt bestehende MeshStandard-/Physical-Materialien um weltraumbasiertes (kastenprojiziertes)
 * PBR-Detail und Wolkenschatten. Die Geometrien brauchen dafür keine UVs.
 *
 * Verkettet ein vorhandenes `onBeforeCompile` (Kriegsnebel, Strömung) statt es zu ersetzen,
 * muss daher NACH diesen Injektionen aufgerufen werden.
 *
 * @param {import('../../vendor/three/three.module.min.js').Material} material
 * @param {object} opts
 * @param {import('./pbrTextureFactory.js').PbrSet} [opts.set] Grund-Textursatz
 * @param {import('./pbrTextureFactory.js').PbrSet} [opts.rock] zweiter Satz für Höhenlagen
 * @param {number} [opts.scale] Kacheln je Welteinheit
 * @param {number} [opts.normalStrength]
 * @param {number} [opts.albedoStrength]
 * @param {{ uCloudMap: { value: any }, uCloudOffset: { value: any } }} [opts.clouds]
 */
export function applySurfaceShading(material, opts) {
  const { set, rock, clouds, scale = 0.35, normalStrength = 0.6, albedoStrength = 1 } = opts;
  const compile = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey();
  const key = `surface-v1:${set ? 'd' : ''}${rock ? 'r' : ''}${clouds ? 'c' : ''}`;

  material.customProgramCacheKey = () => `${baseKey}|${key}`;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSurfPos;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 surfPos = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          surfPos = instanceMatrix * surfPos;
        #endif
        vSurfPos = (modelMatrix * surfPos).xyz;`
      );

    let pars = 'varying vec3 vSurfPos;\n';
    let fragment = shader.fragmentShader;

    if (set) {
      shader.uniforms.uDetailAlbedo = { value: set.albedoMap };
      shader.uniforms.uDetailNormal = { value: set.normalMap };
      shader.uniforms.uDetailOrm = { value: set.roughnessMap };
      shader.uniforms.uDetailScale = { value: scale };
      shader.uniforms.uDetailNormalStrength = { value: normalStrength };
      shader.uniforms.uDetailAlbedoStrength = { value: albedoStrength };
      pars += `
        uniform sampler2D uDetailAlbedo, uDetailNormal, uDetailOrm;
        uniform float uDetailScale, uDetailNormalStrength, uDetailAlbedoStrength;
        struct SurfDetail { float albedo; vec2 orm; vec3 normal; };
        // Nur die dominante Projektionsebene: 3 statt 9 Zugriffe. Die Facetten sind flach
        // schattiert, die Wahl ist daher je Facette konstant (keine Nähte innerhalb).
        ${sampler('surfSample', '', 'texture2D', '')}
        ${sampler('surfSampleGrad', ', vec2 dx, vec2 dy', 'textureGrad', ', dx, dy')}\n`;
      if (rock) {
        shader.uniforms.uRockAlbedo = { value: rock.albedoMap };
        shader.uniforms.uRockNormal = { value: rock.normalMap };
        shader.uniforms.uRockOrm = { value: rock.roughnessMap };
        pars += 'uniform sampler2D uRockAlbedo, uRockNormal, uRockOrm;\n';
      }
      // Fels nur dort abtasten, wo er sichtbar ist (Höhenlagen)
      const rockBlend = rock
        ? `float rockW = smoothstep(1.9, 3.2, vSurfPos.y);
          if (rockW > 0.0) {
            SurfDetail surfRock = surfSampleGrad(uRockAlbedo, uRockNormal, uRockOrm, surfWn, surfUv * 0.7, surfDx * 0.7, surfDy * 0.7);
            surf.albedo = mix(surf.albedo, surfRock.albedo, rockW);
            surf.orm = mix(surf.orm, surfRock.orm, rockW);
            surf.normal = normalize(mix(surf.normal, surfRock.normal, rockW));
          }`
        : '';
      fragment = fragment
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          vec3 surfWn = inverseTransformDirection(normal, viewMatrix);
          vec3 surfA = abs(surfWn);
          vec3 surfP = vSurfPos * uDetailScale;
          vec2 surfUv = surfA.y >= surfA.x && surfA.y >= surfA.z ? surfP.xz : (surfA.x >= surfA.z ? surfP.zy : surfP.xy);
          vec2 surfDx = dFdx(surfUv);
          vec2 surfDy = dFdy(surfUv);
          SurfDetail surf = surfSample(uDetailAlbedo, uDetailNormal, uDetailOrm, surfWn, surfUv);
          ${rockBlend}
          diffuseColor.rgb *= mix(1.0, surf.albedo / ${ALBEDO_NEUTRAL.toFixed(3)}, uDetailAlbedoStrength);
          roughnessFactor = clamp(surf.orm.g, 0.05, 1.0);
          normal = normalize((viewMatrix * vec4(surf.normal, 0.0)).xyz);`
        )
        .replace(
          '#include <aomap_fragment>',
          '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= surf.orm.r;'
        );
    }

    if (clouds) {
      shader.uniforms.uCloudMap = clouds.uCloudMap;
      shader.uniforms.uCloudOffset = clouds.uCloudOffset;
      pars += 'uniform sampler2D uCloudMap;\nuniform vec2 uCloudOffset;\n';
      // Rund 11 % Abdunklung im Wolkenkern; Kachel = 80 Welteinheiten
      fragment = fragment.replace(
        '#include <opaque_fragment>',
        `outgoingLight *= 1.0 - 0.11 * texture2D(uCloudMap, vSurfPos.xz / 80.0 - uCloudOffset).r;
        #include <opaque_fragment>`
      );
    }

    shader.fragmentShader = fragment.replace('#include <common>', `#include <common>\n${pars}`);
  };
  material.needsUpdate = true;
}
