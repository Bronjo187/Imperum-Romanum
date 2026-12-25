// @ts-check

/**
 * Feine Oberfläche für steile Hänge und Gipfel im Nahzoom: sanfte Buckel unter den Felsbrocken-Modellen,
 * triplanar (von drei Seiten) projiziert, damit an Steilwänden nichts gestreckt wirkt.
 * Kein Körnungsrauschen; in der Ferne kostet der Zweig nichts.
 *
 * Nach applySurfaceShading und applyPaintedGround aufrufen (nutzt `vSurfPos` und `paintNoise`).
 *
 * @param {import('../../vendor/three/three.module.min.js').Material} material
 * @param {{ value: number }} detail Zoom-Faktor 0..1
 */
export function applyRockDetail(material, detail) {
  const compile = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${baseKey}|rock-v1`;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uRockDetail = detail;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        // Vor main(), damit paintNoise aus dem gemalten Boden schon bekannt ist
        'void main() {',
        `uniform float uRockDetail;
        // Flache, gerundete Buckel ohne harte Fugen
        float rockForm(vec2 q) {
          vec2 w = vec2(paintNoise(q * 1.7), paintNoise(q * 1.7 + 5.2)) - 0.5;
          float wide = paintNoise(q * vec2(2.0, 3.2) + w * 1.2);
          float small = paintNoise(q * vec2(4.6, 6.0) - w * 1.6 + 9.1);
          return wide * 0.7 + small * 0.3;
        }
        void main() {`
      )
      .replace(
        '#include <lights_physical_fragment>',
        `if (uRockDetail > 0.2) {
          vec3 wn = inverseTransformDirection(normal, viewMatrix);
          float steep = smoothstep(0.86, 0.6, wn.y) * smoothstep(2.2, 3.0, vSurfPos.y);
          float mask = max(steep, smoothstep(2.6, 3.4, vSurfPos.y)) * smoothstep(0.2, 0.75, uRockDetail)
            * (1.0 - smoothstep(0.035, 0.1, length(fwidth(vSurfPos))));
          // Schnee bleibt glatt
          mask *= 1.0 - smoothstep(0.45, 0.65, diffuseColor.b);
          vec3 weight = pow(abs(wn), vec3(4.0));
          weight /= weight.x + weight.y + weight.z;
          float h = rockForm(vSurfPos.zy) * weight.x + rockForm(vSurfPos.xz * 0.8) * weight.y
            + rockForm(vSurfPos.xy) * weight.z;
          vec3 dpx = dFdx(vSurfPos);
          vec3 dpy = dFdy(vSurfPos);
          float hx = dFdx(h) * mask * 0.11;
          float hy = dFdy(h) * mask * 0.11;
          vec3 r1 = cross(dpy, wn);
          vec3 r2 = cross(wn, dpx);
          float det = dot(dpx, r1);
          if (abs(det) > 1e-9) {
            vec3 bumped = normalize(abs(det) * wn - sign(det) * (hx * r1 + hy * r2));
            normal = normalize((viewMatrix * vec4(bumped, 0.0)).xyz);
          }
          diffuseColor.rgb *= 1.0 + (h - 0.5) * 0.36 * mask;
        }
        #include <lights_physical_fragment>`
      );
  };
  material.needsUpdate = true;
}
