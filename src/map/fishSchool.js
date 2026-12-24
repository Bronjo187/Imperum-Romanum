// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Fischschwärme für den Nahzoom: ein sparsames Blender-Modell (`tools/blender/build_fish.py`),
 * alle Fische in einem InstancedMesh. Jeder Fisch folgt der Bahn seines Schwarms mit etwas
 * Rückstand, so ziehen und wenden sie gemeinsam. Bewegung und Schwanzschlag entstehen allein im
 * Vertex-Shader über die Simulationszeit.
 */

const PER_SCHOOL = 18;
const MODEL_URL = new URL('../../assets/models/fish.glb', import.meta.url).href;

/** Deterministischer Zufallswert 0..1. */
const random = (a, b) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const VERTEX_PARS = `
  attribute vec4 aSchool, aFish;
  uniform float uTime, uTide, uLevel;
  varying vec3 vFishLocal, vFishNormal, vFishWorld;
  varying float vFishDeep;`;

// Bahn des Schwarms: eine geschwungene, geschlossene Schleife mit echten Wendungen
const HEADING = `
  float swimS = uTime * aSchool.w * 2.4 + 0.45 * sin(uTime * 0.31 + aSchool.z * 2.3) - aFish.x * sign(aSchool.w);
  float swimK = aSchool.z;
  vec2 swimP = vec2(0.29 * cos(swimS) + 0.07 * cos(3.0 * swimS + swimK), 0.2 * sin(swimS) + 0.08 * sin(2.0 * swimS + swimK * 1.7));
  vec2 swimT = vec2(-0.29 * sin(swimS) - 0.21 * sin(3.0 * swimS + swimK), 0.2 * cos(swimS) + 0.16 * cos(2.0 * swimS + swimK * 1.7));
  vec2 swimDir = normalize(swimT) * sign(aSchool.w);
  vec2 swimSide = vec2(-swimDir.y, swimDir.x);
  mat3 swimRot = mat3(swimDir.x, 0.0, swimDir.y, 0.0, 1.0, 0.0, swimSide.x, 0.0, swimSide.y);
  objectNormal = swimRot * objectNormal;
  vFishNormal = objectNormal;`;

const POSITION = `
  vFishLocal = transformed;
  // 0 = dicht unter der Oberfläche, 1 = tief
  vFishDeep = clamp(0.25 + 0.45 * aFish.z + 0.3 * sin(uTime * 0.35 + aFish.z * 40.0), 0.0, 1.0);
  // Schwanzschlag: nach hinten immer weiter ausschwingend
  float tail = 0.56 - transformed.x;
  transformed.z += sin(uTime * (8.0 + aFish.z * 3.0) + aFish.z * 40.0 + transformed.x * 6.5) * tail * tail * 0.11;
  // Etwas breiter und flacher: liest sich von oben als Fisch und bleibt knapp über der Fläche
  transformed.yz *= vec2(0.62, 1.3);
  transformed = swimRot * (transformed * aFish.w);
  vec2 swimAt = aSchool.xy + swimP
    + swimSide * (aFish.y * 0.19 + 0.014 * sin(uTime * 1.3 + aFish.z * 20.0))
    + swimDir * (0.018 * sin(uTime * 0.9 + aFish.z * 31.0));
  transformed.xz += swimAt;
  transformed.y += uLevel + uTide + 0.026;
  // Die Wellen darüber brechen das Bild: der Umriss wabert leicht
  transformed.xz += vec2(sin(transformed.z * 29.0 + uTime * 1.9), sin(transformed.x * 23.0 - uTime * 1.6))
    * 0.0035 * (0.5 + vFishDeep);
  vFishWorld = transformed;`;

const FRAGMENT = `
  // Zeichnung: dunkle Wellenstreifen auf dem Rücken, helle Seitenlinie
  float back = smoothstep(0.012, 0.06, vFishLocal.y) * step(-0.34, vFishLocal.x) * step(vFishLocal.x, 0.3);
  float bars = smoothstep(-0.1, 0.7, sin(vFishLocal.x * 46.0 + sin(vFishLocal.y * 55.0 + vFishLocal.z * 40.0) * 1.4));
  vec3 skin = diffuseColor.rgb * (1.0 - 0.7 * back * bars);
  float side = smoothstep(0.02, 0.06, abs(vFishLocal.z));
  skin += vec3(0.1, 0.15, 0.13) * side * (1.0 - smoothstep(0.004, 0.02, abs(vFishLocal.y - 0.012)));
  vec3 fishN = normalize(vFishNormal);
  skin *= 0.7 + 1.0 * max(dot(fishN, normalize(vec3(-0.3, 0.85, -0.45))), 0.0);
  // Lichtkringel der Wellen laufen über die Rücken
  skin *= 1.0 + 0.3 * max(fishN.y, 0.0) * sin(vFishWorld.x * 41.0 + uTime * 2.1) * sin(vFishWorld.z * 37.0 - uTime * 1.7);
  // Mit der Tiefe verschluckt das Wasser Farbe und Umriss
  outgoingLight = mix(skin, vec3(0.012, 0.13, 0.2), 0.06 + 0.46 * vFishDeep);
  float facing = abs(dot(fishN, normalize(cameraPosition - vFishWorld)));
  diffuseColor.a = (1.0 - 0.4 * vFishDeep) * mix(0.72, 1.0, smoothstep(0.0, 0.6, facing)) * uNearView;
  #include <opaque_fragment>`;

/**
 * @param {Array<{ x: number, z: number, seed: number, speed: number }>} schools
 * @param {Record<string, { value: any }>} uniforms uTime, uTide, uLevel, uNearView
 */
export function createSchoolMesh(schools, uniforms) {
  if (!schools.length) return null;
  const school = new Float32Array(schools.length * PER_SCHOOL * 4);
  const fish = new Float32Array(school.length);
  let i = 0;
  for (const s of schools) {
    for (let k = 0; k < PER_SCHOOL; k++, i += 4) {
      school.set([s.x, s.z, s.seed, s.speed], i);
      // Rückstand auf der Bahn (zur Mitte dichter), seitlicher Versatz, Zufall, Länge
      fish.set([
        (random(s.seed, k) + random(s.seed, k + 40) - 1) * 1.15,
        random(s.seed, k + 80) + random(s.seed, k + 120) - 1,
        random(s.seed, k + 160),
        0.11 + random(s.seed, k + 200) * 0.055,
      ], i);
    }
  }
  const dress = (geometry) => {
    geometry.setAttribute('aSchool', new THREE.InstancedBufferAttribute(school, 4));
    geometry.setAttribute('aFish', new THREE.InstancedBufferAttribute(fish, 4));
    return geometry;
  };
  // Platzhalter mit denselben Attributen, damit der Shader schon vor dem Laden passt
  const empty = new THREE.BufferGeometry();
  empty.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
  empty.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(9), 3));
  empty.setAttribute('color', new THREE.BufferAttribute(new Float32Array(12), 4));

  const material = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, roughness: 1, metalness: 0 });
  const count = i / 4;
  const mesh = new THREE.InstancedMesh(dress(empty), material, count);
  const identity = new THREE.Matrix4();
  for (let k = 0; k < count; k++) mesh.setMatrixAt(k, identity);
  mesh.name = 'Detail_fishSchool';
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;

  const result = {
    mesh,
    material,
    ready: false,
    /** Nach der Kriegsnebel-Injektion aufrufen. */
    injectMotion() {
      const compile = material.onBeforeCompile;
      const baseKey = material.customProgramCacheKey();
      material.customProgramCacheKey = () => `${baseKey}|school-v1`;
      material.onBeforeCompile = (shader, renderer) => {
        compile.call(material, shader, renderer);
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
          .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${HEADING}`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>\n${POSITION}`);
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform float uNearView, uTime;
            varying vec3 vFishLocal, vFishNormal, vFishWorld;
            varying float vFishDeep;`
          )
          .replace('#include <opaque_fragment>', FRAGMENT);
      };
    },
  };

  import('../../vendor/three/addons/GLTFLoader.js')
    .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(MODEL_URL))
    .then((gltf) => {
      let source;
      gltf.scene.traverse((o) => {
        if (/** @type {any} */ (o).isMesh) source = /** @type {any} */ (o).geometry;
      });
      mesh.geometry = dress(source);
      empty.dispose();
      result.ready = true;
    })
    .catch((error) => console.warn('Fisch-Modell nicht ladbar, Schatten-Fische bleiben:', error));
  return result;
}
