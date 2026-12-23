// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { merge, paint, rod } from '../units/shipParts.js';

/**
 * Ruinenfeld einer zerstörten Stadt: rund gewitterte Steine, umgestürzte Säulentrommeln,
 * Mauerstümpfe, verkohlte Balken, Scherben und ein weich auslaufender Brandfleck.
 * Ein Ursprung in Stadtmitte, Boden bei y = 0; die Geometrien werden von allen Orten geteilt.
 */

const STONES = ['#8d8478', '#a2978a', '#6f675e', '#948674'];
const CHAR = '#2b231e';

function hash(n) {
  const v = Math.sin(n * 91.3 + 47.9) * 43758.5453;
  return v - Math.floor(v);
}

/** Unregelmäßiger, runder Brocken mit weichen Kanten. */
function boulder(x, z, rx, ry, rz, seed, color) {
  const geo = new THREE.SphereGeometry(1, 10, 7);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const bump = 1 + 0.17 * Math.sin(v.x * 3.1 + seed) * Math.sin(v.y * 2.7 + seed * 2) + 0.12 * Math.sin(v.z * 4.3 + seed * 3);
    pos.setXYZ(i, v.x * bump, v.y * bump, v.z * bump);
  }
  geo.scale(rx, ry, rz);
  geo.rotateY(seed);
  geo.computeVertexNormals();
  geo.translate(x, ry * 0.55, z);
  return paint(geo, color);
}

/** Steine, Säulenreste, Mauerstümpfe, Balken und Scherben als eine Geometrie. */
export function createRubbleGeometry() {
  const parts = [];
  // Schutthaufen aus großen Brocken mit kleinen drumherum
  const heaps = [[-0.46, -0.3], [0.44, -0.2], [-0.16, 0.46], [0.3, 0.38]];
  heaps.forEach(([hx, hz], h) => {
    for (let k = 0; k < 9; k++) {
      const seed = h * 17 + k;
      const size = k === 0 ? 0.17 : 0.05 + hash(seed) * 0.07;
      const a = hash(seed + 3) * Math.PI * 2;
      const r = k === 0 ? 0 : 0.11 + hash(seed + 5) * 0.17;
      parts.push(boulder(hx + Math.cos(a) * r, hz + Math.sin(a) * r, size * 1.15, size * 0.75, size, seed, STONES[seed % 4]));
    }
  });
  // Säulen: ein stehender Stumpf, liegende Trommeln
  parts.push(rod([0.06, 0, -0.5], [0.06, 0.34, -0.5], 0.09, '#c9bda8', 12, 0.082));
  parts.push(rod([0.06, 0.34, -0.5], [0.07, 0.39, -0.49], 0.082, '#b5a994', 9, 0.02));
  parts.push(rod([-0.62, 0.075, 0.12], [-0.42, 0.075, 0.2], 0.078, '#c9bda8', 12));
  parts.push(rod([-0.38, 0.07, 0.23], [-0.22, 0.07, 0.2], 0.072, '#bdb19d', 12));
  // Verkohlte Dachbalken, schräg an den Haufen lehnend
  parts.push(rod([-0.1, 0.03, -0.12], [-0.46, 0.3, -0.27], 0.033, CHAR, 7, 0.022));
  parts.push(rod([0.12, 0.03, 0.04], [0.42, 0.25, -0.17], 0.03, CHAR, 7, 0.018));
  parts.push(rod([-0.05, 0.035, 0.1], [0.5, 0.035, 0.12], 0.028, '#3a2d24', 7, 0.02));
  parts.push(rod([0.02, 0.03, -0.24], [-0.24, 0.03, 0.14], 0.026, CHAR, 6, 0.016));
  // Ziegelscherben
  for (let k = 0; k < 16; k++) {
    const a = hash(k + 70) * Math.PI * 2;
    const r = 0.18 + hash(k + 90) * 0.62;
    parts.push(boulder(Math.cos(a) * r, Math.sin(a) * r, 0.05, 0.014, 0.035, k + 100, k % 3 ? '#9a553a' : '#7c4430'));
  }
  return merge(parts);
}

/** Brandfleck mit ausgefransten, durchsichtig auslaufenden Rändern (Farbe mit Alpha je Ecke). */
export function createScorchGeometry() {
  const sides = 48;
  const rings = [[0, 0.8], [0.62, 0.68], [1.25, 0]];
  const position = [];
  const color = [];
  const index = [];
  const tint = new THREE.Color('#1c1612');
  for (const [radius, alpha] of rings) {
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const r = radius * (1 + 0.16 * Math.sin(a * 3 + 1) + 0.09 * Math.sin(a * 7 + 4));
      position.push(Math.cos(a) * r, 0, Math.sin(a) * r);
      color.push(tint.r, tint.g, tint.b, alpha);
    }
  }
  for (let ring = 0; ring < rings.length - 1; ring++) {
    for (let i = 0; i < sides; i++) {
      const a = ring * sides + i;
      const b = ring * sides + ((i + 1) % sides);
      index.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 4));
  geo.setIndex(index);
  return geo;
}
