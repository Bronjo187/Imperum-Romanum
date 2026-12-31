// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { merge, paint, rod } from '../units/shipParts.js';
import { GREEK_SITES } from './italyGeography.js';

/**
 * Akropolis, Delphi, Olympia und der Koloss von Rhodos. Je Ort eine Geometrie um den Ursprung
 * (Boden bei y = 0), damit je ein Draw-Call reicht. Nur Darstellung.
 */

const MARBLE = '#efe8d8';
const SHADE = '#d9cfbb';
const ROOF = '#b5603f';
const ROCK = '#a99a80';
const BRONZE = '#8d6a35';

function box(x, y, z, w, h, d, color) {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.translate(x, y + h / 2, z);
  return paint(geo, color);
}

/** Satteldach längs der x-Achse: ein flachgedrückter dreiseitiger Zylinder. */
function gable(x, y, z, w, h, d, color) {
  const geo = new THREE.CylinderGeometry(1, 1, w, 3, 1, false);
  geo.rotateZ(Math.PI / 2);
  geo.rotateX(-Math.PI / 2);
  geo.scale(1, h / 1.5, d / Math.sqrt(3));
  geo.translate(x, y + h / 3, z);
  return paint(geo, color);
}

/** Ringtempel mit `nx` mal `nz` Säulen auf dreistufigem Sockel. */
function temple(parts, x, y, z, w, d, h, nx, nz) {
  for (let k = 0; k < 3; k++) parts.push(box(x, y + k * 0.035, z, w + 0.18 - k * 0.06, 0.036, d + 0.18 - k * 0.06, SHADE));
  const floor = y + 0.1;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      if (i > 0 && i < nx - 1 && j > 0 && j < nz - 1) continue;
      const px = x - w / 2 + (w * i) / (nx - 1);
      const pz = z - d / 2 + (d * j) / (nz - 1);
      parts.push(rod([px, floor, pz], [px, floor + h, pz], 0.04, MARBLE, 8, 0.032));
    }
  }
  parts.push(box(x, floor, z, w * 0.66, h, d * 0.55, SHADE));
  parts.push(box(x, floor + h, z, w + 0.1, 0.08, d + 0.1, MARBLE));
  parts.push(gable(x, floor + h + 0.08, z, w + 0.12, d * 0.28, d + 0.12, ROOF));
}

const SITES = {
  acropolis(parts) {
    parts.push(rod([0, -0.1, 0], [0, 0.42, 0], 1.15, ROCK, 9, 0.92));
    temple(parts, -0.1, 0.42, -0.12, 1.15, 0.52, 0.34, 8, 5);
    // Erechtheion, Propyläen und die Statue der Athena
    temple(parts, 0.1, 0.42, 0.52, 0.34, 0.22, 0.2, 4, 3);
    temple(parts, -0.74, 0.42, 0.3, 0.2, 0.34, 0.2, 3, 4);
    parts.push(rod([0.62, 0.42, 0.2], [0.62, 0.78, 0.2], 0.05, BRONZE, 8, 0.02));
  },
  delphi(parts) {
    temple(parts, -0.15, 0.02, 0, 0.8, 0.4, 0.28, 6, 4);
    // Tholos: runder Säulenkranz mit Kegeldach
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const px = 0.62 + Math.cos(a) * 0.2;
      const pz = 0.42 + Math.sin(a) * 0.2;
      parts.push(rod([px, 0, pz], [px, 0.26, pz], 0.027, MARBLE, 6));
    }
    parts.push(rod([0.62, 0.26, 0.42], [0.62, 0.44, 0.42], 0.27, ROOF, 12, 0.02));
    // Theater als halbrunde Stufen
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i <= 8; i++) {
        const a = Math.PI + (i / 8) * Math.PI;
        const r = 0.24 + k * 0.1;
        parts.push(box(-0.3 + Math.cos(a) * r, 0, -0.5 + Math.sin(a) * r * 0.8, 0.12, 0.05 + k * 0.05, 0.09, SHADE));
      }
    }
  },
  olympia(parts) {
    temple(parts, -0.2, 0, -0.1, 0.9, 0.44, 0.3, 7, 4);
    // Stadion mit Wällen und heiliger Hain aus Säulenstümpfen
    parts.push(box(0.15, 0, 0.55, 1.3, 0.02, 0.26, '#d3b47f'));
    for (const dz of [0.36, 0.74]) parts.push(box(0.15, 0, dz, 1.36, 0.1, 0.1, '#8c9a56'));
    for (let i = 0; i < 4; i++) parts.push(rod([0.55, 0, -0.35 + i * 0.14], [0.55, 0.22 - i * 0.03, -0.35 + i * 0.14], 0.04, MARBLE, 8));
  },
  colossus(parts) {
    parts.push(box(0, -0.05, 0, 0.5, 0.3, 0.5, SHADE));
    for (const dx of [-0.08, 0.08]) parts.push(rod([dx, 0.25, 0], [dx * 0.6, 0.75, 0], 0.06, BRONZE, 8, 0.075));
    parts.push(rod([0, 0.72, 0], [0, 1.18, 0], 0.11, BRONZE, 8, 0.13));
    parts.push(rod([0, 1.18, 0], [0, 1.38, 0], 0.08, BRONZE, 8, 0.075));
    // Erhobene Fackel und die Strahlenkrone des Helios
    parts.push(rod([0.1, 1.12, 0], [0.3, 1.52, 0], 0.045, BRONZE, 7, 0.035));
    parts.push(rod([0.3, 1.52, 0], [0.32, 1.66, 0], 0.02, '#ffc247', 7, 0.07));
    for (let i = 0; i < 7; i++) {
      const a = (i / 6) * Math.PI;
      parts.push(rod([0, 1.33, 0], [Math.cos(a) * 0.19, 1.33 + Math.sin(a) * 0.19, 0], 0.016, '#e0b04a', 5, 0.004));
    }
  },
};

/** @param {string} site Schlüssel aus GREEK_SITES */
export function createGreekMonumentGeometry(site) {
  const parts = [];
  SITES[site](parts);
  return merge(parts);
}

/** Bereich, den Bäume und Steine freilassen. */
export const nearGreekMonument = (x, z) =>
  Object.values(GREEK_SITES).some(([sx, sz]) => Math.hypot(x - sx, z - sz) < 1.3);
