// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { merge, paint, rod } from './shipParts.js';
import { useBlenderTroops } from './troopBlenderModel.js';

/**
 * Hannibals Kriegselefanten: drei Tiere mit purpurner Decke, Turm und Treiber.
 * Blickrichtung +Z, Boden bei y = 0. Eine gemeinsame Geometrie, ein Draw-Call je Tier.
 * Das Netz kommt aus Blender (`tools/blender/build_elephant.py`); die Code-Form darunter steht,
 * bis die Datei geladen ist, sowie bei `?blender=0` oder einem Ladefehler.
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
/** @type {THREE.MeshStandardMaterial | null} */
let material = null;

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

const BLENDER_SCALE = 0.85;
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

/**
 * @param {(x: number, z: number) => number} heightAt Geländehöhe in Weltkoordinaten
 * @returns {THREE.Group}
 */
export function buildElephants(heightAt) {
  geometry ||= buildGeometry();
  material ||= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  const group = new THREE.Group();
  for (const [x, z] of [[0, 1.8], [-1.1, 1.35], [1.1, 1.35]]) {
    const elephant = new THREE.Mesh(geometry, material);
    elephant.position.set(x, 0, z);
    elephant.castShadow = true;
    // Jedes Tier steht auf seinem eigenen Geländepunkt (wirkt ab dem nächsten Frame)
    elephant.onBeforeRender = () => {
      const m = elephant.matrixWorld.elements;
      const dy = (heightAt(m[12], m[14]) - m[13]) / (m[5] || 1);
      if (Math.abs(dy) > 0.01) elephant.position.y += dy;
    };
    group.add(elephant);
  }
  if (useBlenderTroops && globalThis.document) {
    loadBlenderElephant()
      .then((blender) => {
        for (const elephant of group.children) /** @type {THREE.Mesh} */ (elephant).geometry = blender;
      })
      .catch((error) => console.error('Blender-Elefant nicht ladbar, Code-Form bleibt:', error));
  }
  return group;
}
