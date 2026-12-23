// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

const SEGMENTS = 64;
const LIFT = 0.07;

/** Flacher Ring, der sich dem Gelände anschmiegt (Auswahl, Feldherr, Gefecht, Formierung, Ziel). */
export function createGroundRing() {
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array((SEGMENTS + 1) * 6), 3);
  position.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  const index = [];
  for (let i = 0; i < SEGMENTS; i++) {
    const v = i * 2;
    index.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
  }
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry);
  mesh.frustumCulled = false;
  mesh.visible = false;
  let lastX = NaN;
  let lastZ = NaN;
  let lastRadius = NaN;
  let lastWidth = NaN;

  return {
    mesh,
    geometry,
    /**
     * Die Höhen werden nur neu berechnet, wenn sich Ort oder Größe ändern.
     * @param {THREE.Material} material
     * @param {number} x
     * @param {number} z
     * @param {number} radius Außenradius
     * @param {number} width
     * @param {(x: number, z: number) => number} height sichtbare Geländehöhe
     */
    show(material, x, z, radius, width, height) {
      mesh.material = material;
      mesh.visible = true;
      if (x === lastX && z === lastZ && radius === lastRadius && width === lastWidth) return;
      lastX = x;
      lastZ = z;
      lastRadius = radius;
      lastWidth = width;
      mesh.position.set(x, 0, z);
      for (let i = 0; i <= SEGMENTS; i++) {
        const angle = (i / SEGMENTS) * Math.PI * 2;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        for (let k = 0; k < 2; k++) {
          const r = radius - k * width;
          position.setXYZ(i * 2 + k, cos * r, height(x + cos * r, z + sin * r) + LIFT, sin * r);
        }
      }
      position.needsUpdate = true;
    },
  };
}
