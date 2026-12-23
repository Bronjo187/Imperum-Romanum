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
 * Rundkörper durch elliptische Querschnitte [z, Höhe der Mitte, halbe Breite, halbe Höhe],
 * auf der Mittellinie des Schiffs.
 */
function loft(stations, color, sides = 10) {
  return sheet(stations.length - 1, sides, (t, c) => {
    const [z, y, w, h] = stations[Math.round(t * (stations.length - 1))];
    const a = c * Math.PI * 2;
    return [Math.cos(a) * w, y + Math.sin(a) * h, z];
  }, color);
}

/**
 * Römischer Rammsporn samt Bugwelle: eine Bronzehülse, die Kiel und Vordersteven umschließt und
 * nach vorn in drei flache, gerundete Schneiden übergeht; die Bergholzleisten beider Bordwände
 * laufen hinein. Der Sporn liegt knapp an der Wasserlinie (y = 0).
 *
 * @param {object} o
 * @param {number} o.bow z, an dem der Rumpf vorn endet
 * @param {number} o.tip z der mittleren Spitze
 * @param {number} o.r halbe Höhe der Hülse
 * @param {(side: number, z: number) => number[]} o.wale Punkt auf der Bordwand knapp über Wasser
 * @param {string[]} [o.colors] [Körper, helle Schneiden, dunkle Ränder]
 * @returns {THREE.BufferGeometry[]}
 */
export function buildRostrum({ bow, tip, r, wale, colors = ['#b8863b', '#d6a95a', '#7d5a2a'] }) {
  const [body, light, dark] = colors;
  const parts = [];
  const y = 0.022;

  // Hülse: beginnt im Rumpf (unsichtbar) und tritt ohne Lücke aus Kiel und Steven heraus
  parts.push(loft([
    [bow - 0.34, y, 0.004, r * 0.3],
    [bow - 0.2, y, r * 0.55, r * 0.8],
    [bow - 0.05, y, r * 0.95, r * 1.12],
    [bow + 0.06, y, r * 0.9, r * 1.05],
    [bow + 0.15, y, r * 0.6, r * 0.82],
    [bow + 0.21, y, r * 0.3, r * 0.6],
    [bow + 0.23, y, 0.002, r * 0.4],
  ], body, 12));
  // Gerundeter Randwulst am Übergang zum Holz
  parts.push(loft([
    [bow - 0.09, y, r * 0.84, r * 1.02],
    [bow - 0.065, y, r * 1.08, r * 1.27],
    [bow - 0.035, y, r * 1.1, r * 1.29],
    [bow - 0.01, y, r * 0.9, r * 1.08],
  ], dark, 12));

  // Dreizack: flache Schneiden übereinander, die mittlere am längsten, alle vorn abgerundet
  const from = bow + 0.08;
  for (const [dy, end, wide] of [[0.6, tip - 0.07, 0.72], [0, tip, 0.9], [-0.6, tip - 0.035, 0.78]]) {
    const at = (f) => from + (end - from) * f;
    parts.push(loft(
      [[0, 1, 1], [0.4, 0.95, 1], [0.75, 0.86, 0.95], [0.92, 0.66, 0.8], [1, 0.05, 0.15]].map(([f, w, h]) => [
        at(f), y + r * dy, r * wide * w, r * 0.27 * h,
      ]),
      dy ? body : light,
      8
    ));
  }
  // Senkrechter Steg, der die Schneiden verbindet
  parts.push(loft([
    [from, y, r * 0.42, r * 0.8],
    [tip - 0.11, y, r * 0.3, r * 0.74],
    [tip - 0.06, y, 0.002, r * 0.55],
  ], body, 8));

  for (const side of [-1, 1]) {
    // Bergholz der Bordwand läuft als Bronzeschiene in die Hülse
    const rail = [0.62, 0.45, 0.3, 0.17].map((back) => wale(side, bow - back));
    rail.push([side * r * 0.85, y + r * 0.45, bow - 0.02]);
    parts.push(stem(rail, r * 0.16, r * 0.3, dark));

    // Kleine Bugwelle: eine Schaumzunge, die am Sporn aufsteigt und nach achtern ausläuft
    parts.push(sheet(12, 2, (t, c) => {
      const out = side * (r * 0.55 + t * r * 2.9 - t * t * r * 0.8);
      const width = r * 0.6 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.88));
      return [
        out + side * (c - 0.5) * width,
        0.004 + Math.sin(Math.PI * c) * 0.028 * (1 - t),
        bow + 0.17 - t * 0.6 + Math.sin(t * 17 + c * 2) * 0.016,
      ];
    }, '#9fc6cc'));
  }
  return parts;
}
