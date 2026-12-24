// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/** Gemeinsame Bauteile der organischen Schiffsmodelle (Liburne, Trireme). */

const UP = new THREE.Vector3(0, 1, 0);

/** Färbt eine Geometrie einheitlich und bringt sie in das gemeinsame Attribut-Format. */
export function paint(geo, color) {
  const flat = geo.index ? geo.toNonIndexed() : geo;
  if (flat !== geo) geo.dispose();
  flat.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const colors = new Float32Array(flat.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i);
  flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return flat;
}

export function merge(parts) {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color']) {
    const data = new Float32Array(parts.reduce((n, p) => n + p.attributes[name].array.length, 0));
    let offset = 0;
    for (const part of parts) {
      data.set(part.attributes[name].array, offset);
      offset += part.attributes[name].array.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(data, 3));
  }
  for (const part of parts) part.dispose();
  out.computeBoundingSphere();
  return out;
}

/** Runder Stab zwischen zwei Punkten. */
export function rod(a, b, r, color, sides = 5, rEnd = r) {
  const from = new THREE.Vector3(...a);
  const dir = new THREE.Vector3(...b).sub(from);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(rEnd, r, len, sides, 1);
  geo.translate(0, len / 2, 0);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()));
  geo.translate(from.x, from.y, from.z);
  return paint(geo, color);
}

/** Glatte Fläche aus Punktreihen (rows × cols). */
export function sheet(rows, cols, point, color) {
  const pos = [];
  const index = [];
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= cols; c++) pos.push(...point(r / rows, c / cols));
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * (cols + 1) + c;
      index.push(i, i + cols + 1, i + 1, i + 1, i + cols + 1, i + cols + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return paint(geo, color);
}

/** Geschwungener, sich verjüngender Balken entlang einer Kurve. */
export function stem(points, r0, r1, color) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const at = new THREE.Vector3();
  const geo = new THREE.TubeGeometry(curve, 20, 1, 7, false);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i <= 20; i++) {
    curve.getPointAt(i / 20, at);
    const r = r0 + (r1 - r0) * (i / 20);
    for (let k = 0; k <= 7; k++) {
      const n = i * 8 + k;
      v.fromBufferAttribute(pos, n).sub(at).multiplyScalar(r).add(at);
      pos.setXYZ(n, v.x, v.y, v.z);
    }
  }
  return paint(geo, color);
}

/**
 * Gewölbtes Rahsegel mit Farbstreifen samt Rah; Ursprung an der Rah.
 * `isStripe` wählt die farbigen Bahnen (0–13).
 */
export function buildSail(width, height, belly, accent, yardRadius, isStripe = (i) => i === 3 || i === 4 || i === 9 || i === 10) {
  const columns = 14;
  const point = (from) => (r, c) => {
    const x = ((from + c) / columns - 0.5) * width * (1 - 0.1 * r);
    const u = (from + c) / columns;
    const z = belly * Math.sin(Math.PI * Math.min(1, r * 0.92 + 0.02)) * (0.35 + 0.65 * Math.sin(Math.PI * u));
    const lift = r ** 3 * Math.sin(Math.PI * u) * height * 0.08;
    return [x, -r * height + lift, z + yardRadius];
  };
  const parts = [];
  for (let i = 0; i < columns; i++) {
    const color = isStripe(i) ? accent : i % 2 ? '#efe5cc' : '#e7dbbd';
    parts.push(sheet(10, 1, point(i), color));
  }
  const half = width / 2 + 0.06;
  parts.push(rod([-half, 0, 0], [0, 0.012, 0], yardRadius * 0.6, '#7a5230', 6, yardRadius));
  parts.push(rod([0, 0.012, 0], [half, 0, 0], yardRadius, '#7a5230', 6, yardRadius * 0.6));
  return merge(parts);
}

/**
 * Halber Querschnitt des Rammsporns von der Unter- zur Oberkante: [Breite, Höhe, Rille, Farbe des
 * folgenden Streifens]. Die drei Schneiden stehen auf voller Breite, dazwischen liegen zwei Rillen.
 */
const RAM_PROFILE = [
  [0, -1, 0, 'body'],
  [0.6, -0.92, 0, 'body'],
  [1, -0.74, 0, 'blade'],
  [1, -0.48, 0, 'body'],
  [1, -0.38, 1, 'groove'],
  [1, -0.24, 1, 'body'],
  [1.05, -0.15, 0, 'blade'],
  [1.05, 0.15, 0, 'body'],
  [1, 0.24, 1, 'groove'],
  [1, 0.38, 1, 'body'],
  [1, 0.48, 0, 'blade'],
  [1, 0.74, 0, 'body'],
  [0.6, 0.92, 0, 'body'],
  [0, 1, 0, 'body'],
];

/**
 * Römischer Rammsporn als ein geschlossenes Stück: ein kurzer Bronzekeil, der den Kiel nach vorn
 * verlängert. Die drei Schneiden sind in seine Flanken eingeformt und enden bündig an der stumpfen
 * Stirn; ein dunkler Randbund schließt ihn zum Holz hin ab. Er liegt an der
 * Wasserlinie (y = 0). Den Schaum davor zeichnet `UnitEffects` auf die Wasserfläche.
 *
 * @param {object} o
 * @param {number} o.bow z, an dem der Rumpf vorn endet
 * @param {number} o.tip z der Stirn
 * @param {number} o.r halbe Höhe des Keils
 * @param {string[]} [o.colors] [Körper, Schneiden, Rillen und Bund]
 * @returns {THREE.BufferGeometry[]}
 */
export function buildRostrum({ bow, tip, r, colors = ['#76562c', '#ab8445', '#3d2d18'] }) {
  const [body, blade, groove] = colors;
  const tones = { body, blade, groove };
  const parts = [];
  // Querschnitte [z, Höhe der Mitte, halbe Breite, halbe Höhe, Rillentiefe]; der Anfang steckt im Rumpf
  const stations = [
    [bow - 0.32, 0.01, 0.004, r * 0.3, 0],
    [bow - 0.18, 0.01, r * 0.55, r * 0.85, 0],
    [bow - 0.06, 0.007, r * 0.92, r * 1.2, 0],
    [bow - 0.005, 0.006, r * 0.95, r * 1.2, 0],
    [bow + 0.025, 0.004, r * 0.84, r * 1.08, 1],
    [bow + (tip - bow) * 0.5, -0.002, r * 0.72, r * 0.9, 1],
    [tip, -0.008, r * 0.55, r * 0.7, 1],
    [tip, -0.008, 0, r * 0.7, 1], // Stirnfläche
  ];
  // Getrennte Abschnitte geben scharfe Kanten: Anlauf, Randbund, Keil, Stirn
  for (const [from, to, tone] of [[0, 2], [2, 3, groove], [3, 6], [6, 7]]) {
    for (const side of [-1, 1]) {
      for (let i = 0; i + 1 < RAM_PROFILE.length; i++) {
        parts.push(sheet(to - from, 1, (t, c) => {
          const [z, y, w, h, depth] = stations[from + Math.round(t * (to - from))];
          const [x, up, notch] = RAM_PROFILE[i + c];
          return [side * w * (x - 0.34 * notch * depth), y + h * up, z];
        }, tone || tones[RAM_PROFILE[i][3]]));
      }
    }
  }

  return parts;
}
