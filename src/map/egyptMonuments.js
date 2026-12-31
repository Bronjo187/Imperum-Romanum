// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { merge, paint, rod } from '../units/shipParts.js';
import { GIZA, SAQQARA } from './italyGeography.js';

/**
 * Pyramiden von Gizeh, Sphinx und die Stufenpyramide von Sakkara als eine einzige Geometrie
 * (ein Draw-Call). Die Höhe des Bodens liefert `height(x, z)`. Nur Darstellung.
 */

const STONE = ['#d8bc85', '#cfae74', '#e0c794'];
const CAP = '#f2ead8';

/** Vierseitige Pyramide bzw. ihr Stumpf; `half` ist die halbe Kantenlänge unten. */
function frustum(x, y, z, half, top, h, color) {
  const geo = new THREE.CylinderGeometry(top * Math.SQRT2, half * Math.SQRT2, h, 4, 1, false);
  const flat = geo.toNonIndexed();
  geo.dispose();
  flat.rotateY(Math.PI / 4);
  flat.computeVertexNormals();
  flat.translate(x, y + h / 2, z);
  return paint(flat, color);
}

function box(x, y, z, w, h, d, color) {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.translate(x, y + h / 2, z);
  return paint(geo, color);
}

/** Gestufte Schichten lassen die Kanten der Steinlagen lesen; obenauf der helle Rest der Verkleidung. */
function pyramid(parts, x, y, z, half, h, tone, cap) {
  const layers = 9;
  for (let k = 0; k < layers; k++) {
    const a = half * (1 - k / layers);
    const b = half * (1 - (k + 1) / layers) + half / layers * 0.4;
    parts.push(frustum(x, y + (h * k) / layers, z, a, Math.max(0.01, b), h / layers, cap && k >= layers - 2 ? CAP : STONE[(tone + (k % 2)) % 3]));
  }
}

/** Sphinx mit Blick nach Osten (+x). */
function sphinx(parts, x, y, z) {
  const c = STONE[1];
  parts.push(box(x - 0.1, y, z, 0.62, 0.18, 0.24, c));
  parts.push(box(x + 0.34, y, z - 0.08, 0.3, 0.07, 0.07, c));
  parts.push(box(x + 0.34, y, z + 0.08, 0.3, 0.07, 0.07, c));
  parts.push(rod([x + 0.17, y + 0.12, z], [x + 0.2, y + 0.3, z], 0.09, c, 8, 0.07));
  parts.push(box(x + 0.21, y + 0.27, z, 0.13, 0.15, 0.2, '#c99f63'));
  parts.push(box(x + 0.27, y + 0.27, z, 0.04, 0.1, 0.1, STONE[2]));
}

/**
 * @param {(x: number, z: number) => number} height Geländehöhe
 * @returns {THREE.BufferGeometry}
 */
export function createEgyptMonumentGeometry(height) {
  const parts = [];
  const put = (dx, dz, half, h, tone, cap = false, at = GIZA) => {
    const x = at[0] + dx;
    const z = at[1] + dz;
    pyramid(parts, x, height(x, z) - 0.06, z, half, h, tone, cap);
  };
  // Cheops, Chephren (mit Kappe), Mykerinos und die Königinnenpyramiden
  put(0.75, -1.05, 0.82, 1.15, 0);
  put(-0.5, 0.15, 0.78, 1.08, 2, true);
  put(-1.55, 1.3, 0.42, 0.55, 1);
  for (let k = 0; k < 3; k++) put(-2.2 + k * 0.42, 2.05, 0.15, 0.19, k);
  for (let k = 0; k < 3; k++) put(1.95, -1.55 + k * 0.42, 0.15, 0.19, k + 1);
  const sx = GIZA[0] + 1.35;
  const sz = GIZA[1] + 0.55;
  sphinx(parts, sx, height(sx, sz) - 0.02, sz);
  // Sakkara: Stufenmastaba des Djoser mit Umfassungsmauer
  const [qx, qz] = SAQQARA;
  const base = height(qx, qz) - 0.04;
  for (let k = 0; k < 5; k++) parts.push(box(qx, base + k * 0.14, qz, 0.95 - k * 0.16, 0.15, 0.8 - k * 0.14, STONE[k % 3]));
  for (const [dx, dz, w, d] of [[0, -0.7, 1.7, 0.05], [0, 0.7, 1.7, 0.05], [-0.85, 0, 0.05, 1.45], [0.85, 0, 0.05, 1.45]]) {
    parts.push(box(qx + dx, height(qx + dx, qz + dz) - 0.04, qz + dz, w, 0.14, d, STONE[2]));
  }
  return merge(parts);
}

/** Bereich, den Palmen und Steine freilassen. */
export const nearEgyptMonument = (x, z) =>
  Math.hypot(x - GIZA[0], z - GIZA[1]) < 2.9 || Math.hypot(x - SAQQARA[0], z - SAQQARA[1]) < 1.2;
