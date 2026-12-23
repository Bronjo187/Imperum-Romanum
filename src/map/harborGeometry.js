// @ts-check

/**
 * Baukasten für Hafenanlagen: geschwungene Mauern als Profilzüge, abgefaste Steinblöcke,
 * Uferfelsen, Pfähle und gedrechselte Formen. Alles landet in EINER Geometrie je Hafen
 * (ein Draw-Call), Struktur entsteht durch Form und Farbwechsel statt durch Texturen.
 */

import * as THREE from '../../vendor/three/three.module.min.js';

/** Deterministisches Rauschen 0..1 (rein optisch). */
export function jitter(a, b = 0) {
  const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

export class HarborGeometry {
  /** @param {number} originX @param {number} originZ Ursprung der fertigen Geometrie */
  constructor(originX, originZ) {
    this._x = originX;
    this._z = originZ;
    /** @type {number[]} */
    this._pos = [];
    /** @type {number[]} */
    this._col = [];
    this._color = new THREE.Color();
    this._seed = 1;
  }

  /** Leicht hellere oder dunklere Variante, damit kein Stein dem anderen gleicht. */
  shade(hex, amount = 0.14) {
    this._seed++;
    return this._color.set(hex).multiplyScalar(1 + (jitter(this._seed, 7.3) - 0.5) * amount).getHex();
  }

  tri(a, b, c, color) {
    this._color.set(color);
    for (const p of [a, b, c]) {
      this._pos.push(p[0] - this._x, p[1], p[2] - this._z);
      this._col.push(this._color.r, this._color.g, this._color.b);
    }
  }

  quad(a, b, c, d, color) {
    this.tri(a, b, c, color);
    this.tri(a, c, d, color);
  }

  /**
   * Verbindet Querschnitte zu einer durchgehenden Fläche; die Enden werden geschlossen.
   * @param {Array<Array<{ p: number[], c: number | string }>>} rows
   * @param {number} [mottle] Helligkeitswechsel zwischen den Feldern
   */
  sweep(rows, mottle = 0.08) {
    for (let i = 0; i < rows.length - 1; i++) {
      for (let k = 0; k < rows[i].length - 1; k++) {
        this.quad(rows[i][k].p, rows[i + 1][k].p, rows[i + 1][k + 1].p, rows[i][k + 1].p, this.shade(rows[i][k].c, mottle));
      }
    }
    for (const row of [rows[0], rows[rows.length - 1]]) {
      for (let k = 1; k < row.length - 1; k++) this.tri(row[0].p, row[k].p, row[k + 1].p, row[0].c);
    }
  }

  /** Stein mit gebrochenen Kanten: achteckiger Grundriss, abgefaste Oberseite. */
  stone(x, y, z, w, h, d, rot, color) {
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const ring = (s, yy) =>
      [[-0.5, -0.28], [-0.28, -0.5], [0.28, -0.5], [0.5, -0.28], [0.5, 0.28], [0.28, 0.5], [-0.28, 0.5], [-0.5, 0.28]].map(
        ([u, v]) => [x + cos * u * w * s + sin * v * d * s, yy, z - sin * u * w * s + cos * v * d * s]
      );
    const low = ring(1, y);
    const mid = ring(1, y + h * 0.66);
    const top = ring(0.74, y + h);
    const tone = this.shade(color);
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      this.quad(low[i], low[j], mid[j], mid[i], tone);
      this.quad(mid[i], mid[j], top[j], top[i], tone);
    }
    for (let i = 1; i < 7; i++) this.tri(top[0], top[i], top[i + 1], tone);
  }

  /**
   * Gedrechselte Form (Turm, Poller, Amphore, Pfahl).
   * @param {Array<[number, number, (number | string)]>} profile [Radius, Höhe, Farbe] von unten nach oben
   */
  lathe(x, z, profile, segments = 10) {
    const at = (r, y, i) => {
      const a = (i / segments) * Math.PI * 2;
      return [x + Math.cos(a) * r, y, z + Math.sin(a) * r];
    };
    for (let k = 0; k < profile.length - 1; k++) {
      const [r0, y0, c] = profile[k];
      const [r1, y1] = profile[k + 1];
      for (let i = 0; i < segments; i++) this.quad(at(r0, y0, i), at(r0, y0, i + 1), at(r1, y1, i + 1), at(r1, y1, i), c);
    }
    const [r, y, c] = profile[profile.length - 1];
    for (let i = 1; i < segments - 1; i++) this.tri(at(r, y, 0), at(r, y, i), at(r, y, i + 1), c);
  }

  /** Rund geschliffener Uferfelsen (verbeulter, flacher Ikosaeder). */
  rock(x, y, z, radius, color) {
    this._seed++;
    const seed = this._seed;
    const base = new THREE.IcosahedronGeometry(1, 0);
    const p = base.attributes.position;
    const tone = this.shade(color, 0.22);
    const spin = jitter(seed, 2) * 6.28;
    const points = [];
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i);
      const vy = p.getY(i);
      const vz = p.getZ(i);
      // Gleiche Ecken bekommen dieselbe Beule, sonst reißt der Stein auf
      const bump = 0.72 + 0.55 * jitter(Math.round(vx * 40) + seed, Math.round(vy * 40) * 3 + Math.round(vz * 40));
      const rx = vx * Math.cos(spin) + vz * Math.sin(spin);
      const rz = -vx * Math.sin(spin) + vz * Math.cos(spin);
      points.push([x + rx * radius * bump, y + vy * radius * bump * 0.68, z + rz * radius * bump]);
    }
    for (let i = 0; i < points.length; i += 3) this.tri(points[i], points[i + 1], points[i + 2], tone);
    base.dispose();
  }

  build() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this._pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this._col, 3));
    geo.computeVertexNormals();
    return geo;
  }
}

/** Rumpf eines Hafenboots: Länge 1 (Bug +z), Breite 1, Bordwand mit hochgezogenen Enden. */
export function createBoatHull() {
  const stations = 12;
  const rows = [];
  for (let i = 0; i <= stations; i++) {
    const t = (i / stations) * 2 - 1;
    const half = 0.5 * Math.pow(Math.max(0, 1 - t * t), 0.62) + 0.015;
    const sheer = 0.74 + 0.5 * t * t * t * t;
    const keel = 0.42 * t * t * t * t;
    const z = t * 0.5;
    rows.push([
      [-half, sheer, z],
      [-half * 0.86, keel + 0.24, z],
      [0, keel, z],
      [half * 0.86, keel + 0.24, z],
      [half, sheer, z],
      [half * 0.78, sheer - 0.14, z],
      [-half * 0.78, sheer - 0.14, z],
    ]);
  }
  const position = [];
  const tri = (a, b, c) => position.push(...a, ...b, ...c);
  for (let i = 0; i < stations; i++) {
    for (let k = 0; k < rows[i].length; k++) {
      const j = (k + 1) % rows[i].length;
      tri(rows[i][k], rows[i + 1][k], rows[i + 1][j]);
      tri(rows[i][k], rows[i + 1][j], rows[i][j]);
    }
  }
  for (const row of [rows[0], rows[stations]]) {
    for (let k = 1; k < row.length - 1; k++) tri(row[0], row[k], row[k + 1]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Vom Wind gewölbtes Rahsegel: Breite 1, Höhe 1, Bauch 1 nach +z. */
export function createBoatSail() {
  const geo = new THREE.PlaneGeometry(1, 1, 6, 4).translate(0, 0.5, 0);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    p.setZ(i, Math.cos(p.getX(i) * Math.PI) * Math.sin((p.getY(i) * 0.8 + 0.1) * Math.PI));
  }
  geo.computeVertexNormals();
  return geo;
}
