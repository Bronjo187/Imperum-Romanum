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
  let lastShape = NaN;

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
     * @param {import('./groundFigures.js').Column | null} [column] Marschkolonne: Ring längs um den Weg
     * @param {number} [halfLength] halbe Kolonnenlänge (Welt)
     * @param {number} [halfWidth] halbe Kolonnenbreite (Welt)
     */
    show(material, x, z, radius, width, height, column = null, halfLength = 0, halfWidth = 0) {
      mesh.material = material;
      mesh.visible = true;
      const shape = column ? column.weight + column.s * 7 + halfLength * 131 : 0;
      if (x === lastX && z === lastZ && radius === lastRadius && width === lastWidth && shape === lastShape) return;
      lastShape = shape;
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
          let px = x + cos * r;
          let pz = z + sin * r;
          if (column && column.weight > 0) {
            // Langgezogener Ring, der den Kurven des Weges folgt
            const inset = k * width;
            const along = (halfLength - inset) * Math.sign(cos) * Math.abs(cos) ** 0.3;
            const side = (halfWidth - inset) * Math.sign(sin) * Math.abs(sin) ** 0.5;
            const spot = column.path.point(column.road, column.s + along, side);
            px += (spot.x - px) * column.weight;
            pz += (spot.z - pz) * column.weight;
          }
          position.setXYZ(i * 2 + k, px - x, height(px, pz) + LIFT, pz - z);
        }
      }
      position.needsUpdate = true;
    },
  };
}
