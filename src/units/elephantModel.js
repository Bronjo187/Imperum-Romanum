// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { merge, paint, rod } from './shipParts.js';
import { loadTroopParts, useBlenderTroops } from './troopBlenderModel.js';

/**
 * Hannibals Kriegselefanten: drei Tiere mit purpurner Decke, Turm und Treiber.
 * Blickrichtung +Z, Boden bei y = 0. Eine gemeinsame Geometrie, ein Draw-Call je Tier.
 * Das Netz kommt aus Blender (`tools/blender/build_elephant.py`); die Code-Form darunter steht,
 * bis die Datei geladen ist, sowie bei `?blender=0` oder einem Ladefehler.
 *
 * Gehen: der Vertex-Shader schwingt die Beine (Attribut `_leg` aus Blender). Die Schrittphase folgt der
 * zurückgelegten Strecke, darum stehen die Tiere bei Pause still.
 */
const HIDE = '#a59a92';
const EAR = '#8f837d';
const IVORY = '#efe6cc';
const PURPLE = '#6e2460';
const GOLD = '#d9b05c';
const WOOD = '#8a6036';
const SKIN = '#9a623f';

/** @type {THREE.BufferGeometry | null} */
let geometry = null;

const ball = (color, x, y, z, sx, sy, sz) => {
  const geo = new THREE.SphereGeometry(1, 10, 8);
  geo.scale(sx, sy, sz);
  geo.translate(x, y, z);
  return paint(geo, color);
};

const box = (color, x, y, z, w, h, d) => {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.translate(x, y, z);
  return paint(geo, color);
};

function buildGeometry() {
  const parts = [
    ball(HIDE, 0, 0.66, -0.1, 0.32, 0.34, 0.46),
    ball(HIDE, 0, 0.86, 0.46, 0.25, 0.26, 0.24),
    // Schmale Decke und kleiner offener Turm, damit Rücken und Kopf sichtbar bleiben
    box(PURPLE, 0, 0.84, -0.18, 0.66, 0.2, 0.28),
    box(GOLD, 0, 0.73, -0.18, 0.68, 0.04, 0.3),
    box(WOOD, 0, 1.06, -0.2, 0.26, 0.14, 0.26),
    // Treiber im Nacken
    ball(SKIN, 0, 1.24, 0.3, 0.055, 0.055, 0.055),
    box(PURPLE, 0, 1.13, 0.3, 0.1, 0.14, 0.08),
    // Rüssel
    rod([0, 0.84, 0.64], [0, 0.5, 0.86], 0.11, HIDE, 7, 0.075),
    rod([0, 0.5, 0.86], [0, 0.2, 0.86], 0.075, HIDE, 7, 0.05),
    rod([0, 0.2, 0.86], [0, 0.16, 1.02], 0.05, HIDE, 6, 0.035),
  ];
  for (const side of [-1, 1]) {
    parts.push(
      ball(EAR, side * 0.33, 0.9, 0.38, 0.15, 0.24, 0.05),
      rod([side * 0.11, 0.72, 0.62], [side * 0.2, 0.52, 1.02], 0.042, IVORY, 6, 0.012),
      rod([side * 0.18, 0.55, 0.18], [side * 0.18, 0, 0.2], 0.11, HIDE, 7, 0.095),
      rod([side * 0.18, 0.55, -0.38], [side * 0.18, 0, -0.38], 0.11, HIDE, 7, 0.095)
    );
  }
  return merge(parts).scale(0.8, 0.8, 0.8);
}

// Passend zu den Soldaten daneben: Schulterhöhe knapp doppelte Mannshöhe
const BLENDER_SCALE = 1.2;
/** Figurenmaßstab der Besatzung in Modelleinheiten (im Spiel 0,62 wie bei den Trupps). */
const MAN = 0.62 / BLENDER_SCALE;
/** Weg je vollem Schrittzyklus (bei Modellgröße 1). */
const STRIDE = 0.5;

const WALK_SHADER = `
  if (_leg > 0.5) {
    float leg = floor(_leg);
    float weight = fract(_leg) / 0.9;
    // Viertaktiger Passgang: hinten links, vorn links, hinten rechts, vorn rechts
    float phase = walk.x + (leg - 1.0) * 1.5707963;
    float angle = sin(phase) * 0.34 * walk.y * weight;
    float lift = max(0.0, -cos(phase)) * 0.07 * walk.y * weight;
    vec2 hip = vec2(${(0.46 * BLENDER_SCALE).toFixed(3)}, transformed.z);
    hip.y = (mod(leg, 2.0) > 0.5 ? ${((-0.368) * BLENDER_SCALE).toFixed(3)} : ${(0.176 * BLENDER_SCALE).toFixed(3)});
    vec2 rel = transformed.yz - hip;
    transformed.y = hip.x + rel.x * cos(angle) - rel.y * sin(angle) + lift;
    transformed.z = hip.y + rel.x * sin(angle) + rel.y * cos(angle);
  }
`;

/** Material samt Schattenmaterial mit eigener Schrittphase je Tier (Programm wird geteilt). */
function walkingMaterials(walk) {
  const animate = (mat) => {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.walk = walk;
      shader.vertexShader = `attribute float _leg;\nuniform vec2 walk;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\n${WALK_SHADER}`
      );
    };
    mat.customProgramCacheKey = () => 'elephant-walk';
    return mat;
  };
  return {
    body: animate(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })),
    depth: animate(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })),
  };
}
/** @type {Promise<THREE.BufferGeometry> | null} */
let loading = null;

function loadBlenderElephant() {
  return (loading ??= (async () => {
    const { GLTFLoader } = await import('../../vendor/three/addons/GLTFLoader.js');
    const gltf = await new GLTFLoader().loadAsync(new URL('../../assets/models/elephant.glb', import.meta.url).href);
    const mesh = /** @type {THREE.Mesh} */ (gltf.scene.children[0]);
    return mesh.geometry.scale(BLENDER_SCALE, BLENDER_SCALE, BLENDER_SCALE);
  })());
}

/** Fügt gleich aufgebaute Netze (position, normal, uv, color) mit je eigener Lage zusammen. */
function mergePlaced(placed) {
  const sizes = { position: 3, normal: 3, uv: 2, color: 3 };
  const data = { position: [], normal: [], uv: [], color: [] };
  const index = [];
  for (const [source, matrix] of placed) {
    const geo = source.clone().applyMatrix4(matrix);
    const base = data.position.length / 3;
    for (const [name, size] of Object.entries(sizes)) {
      const attribute = geo.attributes[name];
      for (let i = 0; i < attribute.count; i++) {
        for (let k = 0; k < size; k++) data[name].push(attribute.getComponent(i, k));
      }
    }
    for (const i of geo.index.array) index.push(base + i);
    geo.dispose();
  }
  const merged = new THREE.BufferGeometry();
  for (const [name, size] of Object.entries(sizes)) {
    merged.setAttribute(name, new THREE.Float32BufferAttribute(data[name], size));
  }
  merged.setIndex(index);
  return merged.scale(BLENDER_SCALE, BLENDER_SCALE, BLENDER_SCALE);
}

/** @type {Map<string, Promise<{ geometry: THREE.BufferGeometry, material: THREE.Material }>>} */
const crews = new Map();

/** Zwei Krieger der Heiligen Schar im Turm und der Treiber im Nacken, als ein Netz. */
function loadCrew(purple) {
  let crew = crews.get(purple);
  if (crew) return crew;
  const names = ['torso', 'muscle', 'shield', 'ready', 'hold', 'thigh', 'shin'].map((n) => `sacred.${n}`);
  crew = loadTroopParts(names, { main: purple, accent: '#f4bd2c' }).then(({ geometries, material }) => {
    const [torso, muscle, shield, ready, hold, thigh, shin] = geometries;
    const place = (x, y, z, rx = 0, ry = 0, rz = 0, s = 1) =>
      new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
        new THREE.Vector3(s, s, s)
      );
    const placed = [];
    const man = (at, parts) => {
      for (const [geo, local] of parts) placed.push([geo, at.clone().multiply(local || new THREE.Matrix4())]);
    };
    const arm = place(-0.13, 0.72, 0);
    // Im Turm: vorn mit gefälltem Speer, hinten zur Seite gewandt
    man(place(0.02, 0.96, -0.06, 0, 0, 0, MAN), [[torso], [muscle], [shield], [ready, arm]]);
    man(place(-0.02, 0.96, -0.3, 0, -1.3, 0, MAN), [[torso], [muscle], [shield], [hold, arm]]);
    // Treiber rittlings im Nacken (Hüfte 0,46 über dem Figurenfuß)
    const legs = [-1, 1].flatMap((side) => [
      [thigh, place(side * 0.09, 0.46, 0, -1.0, 0, side * 0.55)],
      [shin, place(side * 0.2, 0.36, 0.16, -0.15, 0, side * 0.3)],
    ]);
    man(place(0, 0.73, 0.35, 0, 0, 0, MAN), [[torso], [muscle], [hold, arm], ...legs]);
    return { geometry: mergePlaced(placed), material };
  });
  crews.set(purple, crew);
  return crew;
}

/**
 * @param {(x: number, z: number) => number} heightAt Geländehöhe in Weltkoordinaten
 * @param {string} [purple] Fraktionsfarbe der Besatzung
 * @returns {THREE.Group}
 */
export function buildElephants(heightAt, purple = '#6e2460') {
  geometry ||= buildGeometry();
  const group = new THREE.Group();
  for (const [x, z] of [[0, 2.2], [-1.35, 1.6], [1.35, 1.6]]) {
    const walk = { value: new THREE.Vector2() }; // x = Phase, y = Ausschlag
    const materials = walkingMaterials(walk);
    const elephant = new THREE.Mesh(geometry, materials.body);
    elephant.customDepthMaterial = materials.depth;
    elephant.position.set(x, 0, z);
    elephant.castShadow = true;
    let lastX = NaN;
    let lastZ = NaN;
    let lastFrame = -1;
    elephant.onBeforeRender = (renderer) => {
      // Mehrere Durchgänge je Bild zählen nur einmal
      if (renderer.info.render.frame === lastFrame) return;
      lastFrame = renderer.info.render.frame;
      const m = elephant.matrixWorld.elements;
      const scale = m[5] || 1;
      const moved = Number.isNaN(lastX) ? 0 : Math.hypot(m[12] - lastX, m[14] - lastZ) / scale;
      lastX = m[12];
      lastZ = m[14];
      // Sprünge (z. B. Versetzen) sind kein Schritt
      const walking = moved > 0.0005 && moved < 1;
      if (walking) walk.value.x = (walk.value.x + (moved / STRIDE) * Math.PI * 2) % (Math.PI * 2);
      walk.value.y += ((walking ? 1 : 0) - walk.value.y) * 0.12;
      // Jedes Tier steht auf seinem eigenen Geländepunkt (wirkt ab dem nächsten Bild)
      const dy = (heightAt(m[12], m[14]) - m[13]) / scale;
      if (Math.abs(dy) > 0.01) elephant.position.y += dy;
    };
    elephant.userData.walk = walk;
    group.add(elephant);
  }
  if (useBlenderTroops && globalThis.document) {
    loadBlenderElephant()
      .then((blender) => {
        for (const elephant of group.children) /** @type {THREE.Mesh} */ (elephant).geometry = blender;
        return loadCrew(purple);
      })
      .then((crew) => {
        for (const elephant of group.children) {
          const riders = new THREE.Mesh(crew.geometry, crew.material);
          riders.castShadow = true;
          elephant.add(riders);
        }
      })
      .catch((error) => console.error('Blender-Elefant nicht ladbar, Code-Form bleibt:', error));
  }
  return group;
}
