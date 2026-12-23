// @ts-check

import { Vector2 } from '../../vendor/three/three.module.min.js';

/**
 * "Gemalter" Boden: weiche Farbverläufe statt Dreiecks-Schachbrett und großflächige
 * Farbwolken direkt in Weltkoordinaten (keine Textur, keine sichtbare Wiederholung).
 */

/** Nordafrika liegt geschlossen im Südwesten der Karte; dort wird alles weich gerundet. */
export const isDesertAt = (x, z) => x < -8 && z > 43.5;

/**
 * Verteilt die Facettenfarben auf gemeinsame Eckpunkte und liefert zugleich
 * weiche Normalen mit nur noch leichter Facettenwirkung.
 * Land und Meeresboden werden getrennt gemittelt, damit die Küste klar bleibt.
 *
 * @param {Float32Array} positions nicht-indizierte Dreiecke
 * @param {Float32Array} colors eine Farbe je Ecke (wird überschrieben)
 * @param {number} waterY
 * @param {number} [passes]
 */
export function blendVertexColors(positions, colors, waterY, passes = 2) {
  const count = positions.length / 3;
  const ids = new Int32Array(count);
  const lookup = new Map();
  for (let i = 0; i < count; i++) {
    const key = `${positions[i * 3].toFixed(3)},${positions[i * 3 + 2].toFixed(3)}`;
    let id = lookup.get(key);
    if (id === undefined) {
      id = lookup.size;
      lookup.set(key, id);
    }
    ids[i] = id;
  }

  const land = new Uint8Array(count / 3);
  for (let f = 0; f < land.length; f++) {
    const y = (positions[f * 9 + 1] + positions[f * 9 + 4] + positions[f * 9 + 7]) / 3;
    land[f] = y > waterY ? 1 : 0;
  }

  const sum = new Float32Array(lookup.size * 8);
  const original = colors.slice();
  // Sand wird öfter verwischt, damit keine Farbkacheln stehen bleiben
  for (let pass = 0; pass < passes + 4; pass++) {
    sum.fill(0);
    for (let f = 0; f < land.length; f++) {
      const o = f * 9;
      const r = (colors[o] + colors[o + 3] + colors[o + 6]) / 3;
      const g = (colors[o + 1] + colors[o + 4] + colors[o + 7]) / 3;
      const b = (colors[o + 2] + colors[o + 5] + colors[o + 8]) / 3;
      for (let k = 0; k < 3; k++) {
        const s = ids[f * 3 + k] * 8 + land[f] * 4;
        sum[s] += r;
        sum[s + 1] += g;
        sum[s + 2] += b;
        sum[s + 3] += 1;
      }
    }
    for (let i = 0; i < count; i++) {
      const s = ids[i] * 8 + land[(i / 3) | 0] * 4;
      if (pass >= passes && !isDesertAt(positions[i * 3], positions[i * 3 + 2])) continue;
      for (let c = 0; c < 3; c++) colors[i * 3 + c] = sum[s + c] / sum[s + 3];
    }
  }
  // Hochgebirge behält überwiegend seine Facettenfarben, sonst verschwimmen Grate und Schnee zu Nebel
  for (let i = 0; i < count; i++) {
    const keep = 0.8 * highness(positions[i * 3 + 1]);
    if (keep <= 0) continue;
    for (let c = 0; c < 3; c++) colors[i * 3 + c] += (original[i * 3 + c] - colors[i * 3 + c]) * keep;
  }
}

/** 0 im Tief- und Hügelland, 1 im Hochgebirge. */
const highness = (y) => Math.max(0, Math.min(1, (y - 2.3) / 1.1));

/**
 * Mischt Facetten-Normalen mit den gemittelten Normalen der Nachbarn.
 * @param {import('../../vendor/three/three.module.min.js').BufferGeometry} geometry nicht-indiziert, mit Normalen
 * @param {number} [facet] Anteil der harten Facettennormale im Flachland (im Gebirge höher)
 */
export function softenNormals(geometry, facet = 0.28) {
  const pos = geometry.attributes.position.array;
  const nor = geometry.attributes.normal.array;
  const sums = new Map();
  const keys = [];
  for (let i = 0; i < pos.length; i += 3) {
    const key = `${pos[i].toFixed(3)},${pos[i + 2].toFixed(3)}`;
    keys.push(key);
    let s = sums.get(key);
    if (!s) sums.set(key, (s = [0, 0, 0]));
    s[0] += nor[i];
    s[1] += nor[i + 1];
    s[2] += nor[i + 2];
  }
  for (let i = 0; i < pos.length; i += 3) {
    const s = sums.get(keys[i / 3]);
    const len = Math.hypot(s[0], s[1], s[2]) || 1;
    const f = isDesertAt(pos[i], pos[i + 2]) ? 0 : facet + (0.9 - facet) * highness(pos[i + 1]);
    for (let c = 0; c < 3; c++) nor[i + c] = nor[i + c] * f + (s[c] / len) * (1 - f);
  }
  geometry.attributes.normal.needsUpdate = true;
}

const hash2 = (x, z) => {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
};

/** Scharfkantige Grate: 1 auf dem Kamm, 0 in der Rinne. */
function crag(x, z) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const tx = x - x0;
  const tz = z - z0;
  const top = hash2(x0, z0) * (1 - tx) + hash2(x0 + 1, z0) * tx;
  const bottom = hash2(x0, z0 + 1) * (1 - tx) + hash2(x0 + 1, z0 + 1) * tx;
  return 1 - Math.abs((top * (1 - tz) + bottom * tz) * 2 - 1);
}

/**
 * Unterteilt nur die Hochgebirgs-Facetten und bricht sie zu Graten und Rinnen auf (reine Optik).
 * Unterhalb von y = 2.5 bleibt alles exakt, damit keine Risse zu Nachbarfacetten entstehen.
 *
 * @param {Float32Array | number[]} positions nicht-indizierte Dreiecke
 * @param {Float32Array | number[]} colors
 * @param {(x: number, z: number) => number} weight 0..1, z. B. 0 an Gebirgspässen
 */
export function roughenPeaks(positions, colors, weight) {
  const N = 4;
  const outPos = [];
  const outCol = [];
  for (let i = 0; i < positions.length; i += 9) {
    // Wüste nie hier unterteilen (rundet roundDunes): sonst passen die Kanten nicht zusammen
    if (Math.max(positions[i + 1], positions[i + 4], positions[i + 7]) <= 2.5 || isDesertAt(positions[i], positions[i + 2])) {
      for (let k = 0; k < 9; k++) {
        outPos.push(positions[i + k]);
        outCol.push(colors[i + k]);
      }
      continue;
    }
    const point = (u, v) => {
      const w = N - u - v;
      const mix = (a, k) => (a[i + k] * w + a[i + 3 + k] * u + a[i + 6 + k] * v) / N;
      const x = mix(positions, 0);
      let y = mix(positions, 1);
      const z = mix(positions, 2);
      const amount = Math.max(0, Math.min(1, (y - 2.5) / 1.2)) * weight(x, z);
      if (amount > 0) {
        const ridge = crag(x * 1.3 + z * 0.4, z * 1.3 - x * 0.4) * 0.7 + crag(x * 3.1 + 17, z * 3.1 + 5) * 0.3;
        y += (ridge - 0.62) * 1.25 * amount;
      }
      return [x, y, z, mix(colors, 0), mix(colors, 1), mix(colors, 2)];
    };
    const emit = (...tri) => {
      for (const p of tri) {
        outPos.push(p[0], p[1], p[2]);
        outCol.push(p[3], p[4], p[5]);
      }
    };
    for (let u = 0; u < N; u++) {
      for (let v = 0; v < N - u; v++) {
        emit(point(u, v), point(u + 1, v), point(u, v + 1));
        if (u + v < N - 1) emit(point(u + 1, v), point(u + 1, v + 1), point(u, v + 1));
      }
    }
  }
  return { positions: outPos, colors: outCol };
}

/**
 * Rundet die Dünen (reine Optik): unterteilt die Wüstenfacetten und hebt die neuen Punkte
 * auf eine gewölbte Fläche (Phong-Tessellation, nur in y). Am Wasser und am Kartenrand
 * bleibt alles exakt, damit weder Risse noch Spalten zum Sockel entstehen.
 *
 * @param {ArrayLike<number>} positions nicht-indizierte Dreiecke
 * @param {ArrayLike<number>} colors
 * @param {(x: number, z: number) => number} weight 0..1, z. B. 0 am Kartenrand
 */
export function roundDunes(positions, colors, weight) {
  const N = 4;
  const key = (i) => `${positions[i].toFixed(3)},${positions[i + 2].toFixed(3)}`;
  const normals = new Map();
  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i + 3] - positions[i];
    const ay = positions[i + 4] - positions[i + 1];
    const az = positions[i + 5] - positions[i + 2];
    const bx = positions[i + 6] - positions[i];
    const by = positions[i + 7] - positions[i + 1];
    const bz = positions[i + 8] - positions[i + 2];
    const n = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
    for (let k = 0; k < 9; k += 3) {
      const id = key(i + k);
      let s = normals.get(id);
      if (!s) normals.set(id, (s = [0, 0, 0]));
      s[0] += n[0];
      s[1] += n[1];
      s[2] += n[2];
    }
  }

  const outPos = [];
  const outCol = [];
  for (let i = 0; i < positions.length; i += 9) {
    const top = Math.max(positions[i + 1], positions[i + 4], positions[i + 7]);
    if (top <= 0.3 || !isDesertAt(positions[i], positions[i + 2])) {
      for (let k = 0; k < 9; k++) {
        outPos.push(positions[i + k]);
        outCol.push(colors[i + k]);
      }
      continue;
    }
    const corner = [0, 3, 6].map((k) => normals.get(key(i + k)));
    const point = (u, v) => {
      const w = [(N - u - v) / N, u / N, v / N];
      const mix = (a, c) => a[i + c] * w[0] + a[i + 3 + c] * w[1] + a[i + 6 + c] * w[2];
      const x = mix(positions, 0);
      let y = mix(positions, 1);
      const z = mix(positions, 2);
      let lift = 0;
      for (let k = 0; k < 3; k++) {
        const n = corner[k];
        if (Math.abs(n[1]) < 1e-6) continue;
        // Abstand zur Tangentialebene der Ecke, in y-Richtung gemessen
        const o = i + k * 3;
        const plane = positions[o + 1] - (n[0] * (x - positions[o]) + n[2] * (z - positions[o + 2])) / n[1];
        lift += w[k] * (plane - y);
      }
      const amount = Math.max(0, Math.min(1, (y - 0.3) / 0.5)) * weight(x, z);
      y += Math.max(-0.3, Math.min(0.3, lift * 0.75)) * amount;
      return [x, y, z, mix(colors, 0), mix(colors, 1), mix(colors, 2)];
    };
    const emit = (...tri) => {
      for (const p of tri) {
        outPos.push(p[0], p[1], p[2]);
        outCol.push(p[3], p[4], p[5]);
      }
    };
    for (let u = 0; u < N; u++) {
      for (let v = 0; v < N - u; v++) {
        emit(point(u, v), point(u + 1, v), point(u, v + 1));
        if (u + v < N - 1) emit(point(u + 1, v), point(u + 1, v + 1), point(u, v + 1));
      }
    }
  }
  return { positions: outPos, colors: outCol };
}

/**
 * Farbfunktionen des gemalten Bodens. Gelände (Fragment-Shader) und Nahzoom-Gras
 * (Vertex-Shader) teilen sie, damit jeder Halm die Farbe seines Untergrunds trägt.
 * Braucht `uniform vec2 uTowns[townCount]`.
 * @param {number} townCount
 */
export function paintColorGlsl(townCount) {
  return `
  float paintHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float paintNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(paintHash(i), paintHash(i + vec2(1.0, 0.0)), f.x),
               mix(paintHash(i + vec2(0.0, 1.0)), paintHash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  vec3 paintTone(vec3 color, float wide, float dab, float patchy, float land) {
    vec3 tone = mix(vec3(0.82, 0.94, 0.96), vec3(1.2, 1.07, 0.8), smoothstep(0.26, 0.74, wide));
    tone *= mix(vec3(0.9, 0.93, 0.94), vec3(1.07, 1.05, 1.0), patchy);
    return color * mix(vec3(1.0), tone * (0.94 + 0.12 * dab), land);
  }
  // Flickenteppich aus Feldern im flachen, grünen Tiefland
  vec3 paintFields(vec3 color, vec2 p, vec2 warp, float y, float up) {
    vec2 q = mat2(0.88, 0.47, -0.47, 0.88) * (p + warp * 0.7);
    vec2 cell = q * vec2(0.95, 1.5);
    // Je Ackerreihe versetzt und ungleich breit, damit kein Schachbrett entsteht
    float row = floor(cell.y);
    cell.x = cell.x * (0.7 + 0.6 * paintHash(vec2(row, 9.0))) + paintHash(vec2(row, 4.0)) * 7.0;
    float pick = paintHash(floor(cell) + 3.7);
    vec2 inset = min(fract(cell), 1.0 - fract(cell));
    float townDist = 1e3;
    for (int i = 0; i < ${townCount}; i++) townDist = min(townDist, distance(p, uTowns[i]));
    // Felderring um jede Stadt, dazu einzelne Äcker im Umland
    float farmed = max(smoothstep(0.6, 0.66, paintNoise(p * 0.19 + 41.0)),
      1.0 - smoothstep(2.8, 4.6, townDist + warp.x * 2.0));
    float field = farmed * smoothstep(0.03, 0.09, min(inset.x, inset.y))
      * smoothstep(0.96, 0.99, up) * smoothstep(0.3, 0.45, y) * (1.0 - smoothstep(1.1, 1.4, y))
      * smoothstep(1.1, 1.35, color.g / max(color.r, 0.001)) * step(0.16, pick);
    vec3 crop = pick < 0.5 ? vec3(0.44, 0.34, 0.09) : pick < 0.72 ? vec3(0.09, 0.19, 0.035)
      : pick < 0.86 ? vec3(0.24, 0.15, 0.065) : vec3(0.23, 0.33, 0.07);
    float furrow = 1.0 + 0.09 * sin((pick > 0.6 ? q.x : q.y) * 38.0);
    return mix(color, crop * furrow, field * 0.75);
  }
  // Naturnahe, leicht gedämpfte Töne: Grün Richtung Oliv, weniger Sättigung
  vec3 paintNatural(vec3 color) {
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    return mix(color, vec3(luma), 0.16) * vec3(1.04, 0.91, 0.86);
  }`;
}

/**
 * Ergänzt das Gelände-Material um Farbwolken, Hang- und Höhentönung.
 * Verkettet vorhandene Injektionen (Kriegsnebel); braucht `vSurfPos` aus applySurfaceShading
 * und muss daher DANACH aufgerufen werden.
 *
 * @param {import('../../vendor/three/three.module.min.js').Material} material
 * @param {Array<{ x: number, z: number }>} towns Städte, um die sich die Felder sammeln
 */
export function applyPaintedGround(material, towns) {
  const uTowns = { value: towns.map((t) => new Vector2(t.x, t.z)) };
  const compile = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${baseKey}|painted-v13`;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uTowns = uTowns;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <clipping_planes_pars_fragment>',
        `#include <clipping_planes_pars_fragment>
        uniform vec2 uTowns[${towns.length}];
        ${paintColorGlsl(towns.length)}
        float paintRidge(vec2 p) {
          float a = 1.0 - abs(paintNoise(p) * 2.0 - 1.0);
          float b = 1.0 - abs(paintNoise(p * 2.3 + 7.7) * 2.0 - 1.0);
          return a * a * 0.7 + b * 0.3;
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec2 p = vSurfPos.xz;
          // Verzogene Koordinaten ergeben unregelmäßige "Pinselflecken" statt Rauschen
          vec2 warp = vec2(paintNoise(p * 0.55), paintNoise(p * 0.55 + 17.3)) - 0.5;
          float wide = paintNoise(p * 0.16 + warp * 0.9);
          float dab = smoothstep(0.38, 0.62, paintNoise(p * 0.8 + warp * 2.2 + 5.1));
          float patchy = smoothstep(0.44, 0.58, paintNoise(p * 0.33 + warp * 1.6 + 31.7));
          float land = smoothstep(0.12, 0.35, vSurfPos.y);
          diffuseColor.rgb = paintTone(diffuseColor.rgb, wide, dab, patchy, land);
          // Hänge: warmer, blasser Stein mit weicher Schichtung
          float up = inverseTransformDirection(normal, viewMatrix).y;
          float slope = smoothstep(0.82, 0.55, up + warp.x * 0.12) * smoothstep(0.7, 1.4, vSurfPos.y);
          float snow = smoothstep(0.45, 0.65, diffuseColor.b);
          float strata = smoothstep(0.35, 0.65, paintNoise(vec2(p.x * 0.5, vSurfPos.y * 2.6 + warp.y)));
          vec3 stone = mix(vec3(0.21, 0.17, 0.125), vec3(0.34, 0.29, 0.215), strata);
          diffuseColor.rgb = mix(diffuseColor.rgb, stone, slope * 0.55 * (1.0 - snow));

          diffuseColor.rgb = paintFields(diffuseColor.rgb, p, warp, vSurfPos.y, up);

          // Naturnahe, leicht gedämpfte Töne: Grün Richtung Oliv, weniger Sättigung
          vec3 natural = paintNatural(diffuseColor.rgb);
          // Nordafrika (im Südwesten der Karte) behält seine warmen Töne
          float desert = step(vSurfPos.x, -8.0) * smoothstep(43.5, 45.5, vSurfPos.z);
          diffuseColor.rgb = mix(diffuseColor.rgb, natural, land * (1.0 - desert));

          if (desert > 0.0) {
            float oasis = smoothstep(1.0, 1.25, diffuseColor.g / max(diffuseColor.r, 0.001));
            float sandy = desert * land * (1.0 - oasis);
            vec3 sand = mix(vec3(0.68, 0.25, 0.05), vec3(0.82, 0.45, 0.13), smoothstep(0.3, 0.72, wide));
            sand *= 0.93 + 0.14 * dab;
            diffuseColor.rgb = mix(diffuseColor.rgb, sand, sandy * 0.82);
            // Windrippen; verschwinden in der Ferne, bevor sie flimmern
            float fine = 1.0 - smoothstep(0.025, 0.07, length(fwidth(p)));
            float ripple = sin(dot(p, vec2(5.0, 12.0)) + paintNoise(p * 0.9) * 9.0);
            float drift = smoothstep(0.35, 0.65, paintNoise(p * 0.45 + 63.0));
            diffuseColor.rgb *= 1.0 + 0.08 * ripple * drift * fine * sandy;
            // Verwitterter brauner Fels an den Steilhängen
            vec3 cliff = mix(vec3(0.12, 0.062, 0.035), vec3(0.34, 0.17, 0.075), strata) * (0.8 + 0.4 * paintRidge(p * 2.4));
            diffuseColor.rgb = mix(diffuseColor.rgb, cliff, desert * smoothstep(0.9, 0.62, up) * smoothstep(0.6, 1.2, vSurfPos.y));
          }

          // Hochgebirge: Grate, Rinnen und unregelmäßige Schneegrenze je Pixel statt je Dreieck
          float high = smoothstep(2.5, 3.5, vSurfPos.y);
          if (high > 0.0) {
            float h0 = paintRidge(p * 1.9 + warp * 1.6);
            vec3 wn = inverseTransformDirection(normal, viewMatrix);
            vec3 rock = mix(vec3(0.105, 0.088, 0.075), vec3(0.27, 0.225, 0.175), smoothstep(0.15, 0.9, h0));
            rock *= (0.88 + 0.24 * strata) * (0.9 + 0.2 * paintNoise(p * 4.0));
            // Schnee nur in den Alpen (Norden)
            float line = vSurfPos.y + (h0 - 0.5) * 0.8 + (wide - 0.5) * 0.8 + (paintNoise(p * 3.1) - 0.5) * 0.4 - (1.0 - wn.y) * 1.2;
            float cap = smoothstep(4.85, 5.05, line) * step(vSurfPos.z, -28.0);
            vec3 alpine = mix(rock, vec3(0.78, 0.81, 0.86), cap);
            diffuseColor.rgb = mix(diffuseColor.rgb, alpine, high * 0.9);
          }
        }`
      );
  };
  material.needsUpdate = true;
}
