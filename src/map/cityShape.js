// @ts-check

/** Unregelmäßiger Mauerring jeder Stadt (zehn Ecken, reine Darstellung). */

import { rand } from './cityDetail.js';

const SIDES = 10;
/**
 * Rom: Eckradien ab Osten im Uhrzeigersinn (Süden = 90°). Nach Westen reicht die Mauer bis an die
 * Tiberbrücke, nach Süden bleibt Platz für die Garnison.
 */
const ROME = [0.74, 0.68, 0.64, 0.7, 0.94, 0.94, 0.86, 0.77, 0.73, 0.8];

/** @param {{ id: string, x: number, z: number }} city @returns {Array<[number, number]>} */
export function wallShape(city, seed) {
  return Array.from({ length: SIDES }, (_, k) => {
    const rome = city.id === 'rome';
    const a = (k / SIDES) * Math.PI * 2 + (rome ? 0 : (rand(seed, k, 201) - 0.5) * 0.22);
    let radius = rome ? ROME[k] : 0.52 + rand(seed, k, 203) * 0.13;
    if (!rome && Math.sin(a) > 0.5) radius = Math.min(radius, 0.57);
    return [city.x + Math.cos(a) * radius, city.z + Math.sin(a) * radius];
  });
}

/** Abstand Mitte → Mauer in Richtung `angle`. */
export function radiusAt(shape, cx, cz, angle) {
  const dx = Math.cos(angle);
  const dz = Math.sin(angle);
  for (let k = 0; k < shape.length; k++) {
    const [ax, az] = shape[k];
    const [bx, bz] = shape[(k + 1) % shape.length];
    const ex = bx - ax;
    const ez = bz - az;
    const det = ex * dz - ez * dx;
    if (Math.abs(det) < 1e-9) continue;
    const t = (ex * (az - cz) - ez * (ax - cx)) / det;
    const u = (dx * (az - cz) - dz * (ax - cx)) / det;
    if (t > 0 && u >= -1e-6 && u <= 1 + 1e-6) return t;
  }
  return 0.55;
}
