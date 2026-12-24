// @ts-check

/**
 * Flache Teile, die dem Gelände folgen: Plattenstraßen, Erdwege und Feldbeete. Sie werden in das
 * Netz ihrer Stadt eingebacken (kein zusätzlicher Draw-Call). Nur glatte Farbflächen und Streifen,
 * keine Körnung.
 */

import * as THREE from '../../vendor/three/three.module.min.js';
import { rand } from './cityDetail.js';

const color = new THREE.Color();

class Builder {
  constructor() {
    this.position = [];
    this.normal = [];
    this.color = [];
    this.index = [];
  }

  /** Ecke mit Normale; `tilt` kippt sie zur Seite (rundet Beete optisch). */
  vertex(x, y, z, hex, tiltX = 0, tiltZ = 0) {
    this.position.push(x, y, z);
    const len = Math.hypot(tiltX, 1, tiltZ);
    this.normal.push(tiltX / len, 1 / len, tiltZ / len);
    color.set(hex);
    this.color.push(color.r, color.g, color.b);
    return this.position.length / 3 - 1;
  }

  /** Dreieck, Vorderseite immer nach oben. */
  tri(a, b, c) {
    const p = this.position;
    const up =
      (p[b * 3 + 2] - p[a * 3 + 2]) * (p[c * 3] - p[a * 3]) - (p[b * 3] - p[a * 3]) * (p[c * 3 + 2] - p[a * 3 + 2]);
    if (up >= 0) this.index.push(a, b, c);
    else this.index.push(a, c, b);
  }

  quad(a, b, c, d) {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /** @returns {import('./cityBlenderModels.js').Part} */
  part() {
    return {
      position: new Float32Array(this.position),
      normal: new Float32Array(this.normal),
      color: new Float32Array(this.color),
      index: Uint32Array.from(this.index),
    };
  }
}

/** Linienzug in Stücke der Länge ≈ `step` zerlegen; jedes Stück kennt seine Querrichtung. */
function resample(points, step) {
  const out = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p = points[i];
    const q = points[i + 1];
    const len = Math.hypot(q.x - p.x, q.z - p.z);
    const n = Math.max(1, Math.round(len / step));
    for (let s = i ? 1 : 0; s <= n; s++) {
      const t = s / n;
      const u = p.u !== undefined && q.u !== undefined ? p.u + (q.u - p.u) * t : t < 0.5 ? p.u : q.u;
      const last = out[out.length - 1];
      const x = p.x + (q.x - p.x) * t;
      const z = p.z + (q.z - p.z) * t;
      if (last && Math.hypot(x - last.x, z - last.z) < step * 0.4) continue;
      out.push({ x, z, u });
    }
  }
  for (let i = 0; i < out.length; i++) {
    const a = out[Math.max(0, i - 1)];
    const b = out[Math.min(out.length - 1, i + 1)];
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    out[i].nx = -(b.z - a.z) / len;
    out[i].nz = (b.x - a.x) / len;
  }
  return out;
}

const SLABS = ['#ddd2b4', '#cfc2a0', '#e8dfc6', '#d6c8a6'];

/**
 * Straße aus hellen Steinplatten.
 * @param {Array<{ x: number, z: number, u?: number }>} points `u` markiert Punkte auf der Brücke
 * @param {(x: number, z: number, u: number | undefined) => number} height
 */
export function pavedRoad(points, width, height, simple) {
  const b = new Builder();
  const line = resample(points, simple ? 0.12 : 0.05);
  const at = (p, side, lift, hex) => {
    const x = p.x + p.nx * side * width;
    const z = p.z + p.nz * side * width;
    return b.vertex(x, height(x, z, p.u) + lift, z, hex);
  };
  const between = (p, q, t) => ({
    x: p.x + (q.x - p.x) * t,
    z: p.z + (q.z - p.z) * t,
    nx: p.nx + (q.nx - p.nx) * t,
    nz: p.nz + (q.nz - p.nz) * t,
    u: p.u !== undefined && q.u !== undefined ? p.u + (q.u - p.u) * t : p.u,
  });
  for (let i = 0; i < line.length - 1; i++) {
    const p = line[i];
    const q = line[i + 1];
    // Fugenbett
    b.quad(at(p, -0.56, 0.012, '#9d8d6c'), at(p, 0.56, 0.012, '#9d8d6c'), at(q, 0.56, 0.012, '#9d8d6c'), at(q, -0.56, 0.012, '#9d8d6c'));
    if (simple) {
      b.quad(at(p, -0.46, 0.018, SLABS[0]), at(p, 0.46, 0.018, SLABS[0]), at(q, 0.46, 0.018, SLABS[0]), at(q, -0.46, 0.018, SLABS[0]));
      continue;
    }
    const s = between(p, q, 0.08);
    const e = between(p, q, 0.92);
    const split = (i % 2 ? 0.14 : -0.14) + (rand(i, 2, 211) - 0.5) * 0.1;
    for (const [from, to, k] of [[-0.48, split - 0.04, 0], [split + 0.04, 0.48, 1]]) {
      const tone = SLABS[(i * 2 + k + ((i / 3) | 0)) % SLABS.length];
      b.quad(at(s, from, 0.019, tone), at(s, to, 0.019, tone), at(e, to, 0.019, tone), at(e, from, 0.019, tone));
    }
  }
  return b.part();
}

/** Schmaler Erdweg mit weich dunkleren Rändern. */
export function dirtPath(points, width, height, simple) {
  const b = new Builder();
  const line = resample(points, simple ? 0.14 : 0.07);
  let prev = null;
  for (let i = 0; i < line.length; i++) {
    const p = line[i];
    const row = [[-0.5, '#9a8450'], [0, '#cdb07a'], [0.5, '#9a8450']].map(([side, hex]) => {
      const x = p.x + p.nx * side * width;
      const z = p.z + p.nz * side * width;
      return b.vertex(x, height(x, z) + (side ? 0.008 : 0.012), z, hex);
    });
    if (prev) for (let k = 0; k < 2; k++) b.quad(prev[k], prev[k + 1], row[k + 1], row[k]);
    prev = row;
  }
  return b.part();
}

/**
 * Rechteckiges Feld in Reihen: jede Reihe ein flacher Wall mit dunkler Furche daneben.
 * @param {{ x: number, z: number, angle: number, w: number, d: number }} plot
 * @param {{ crest: string[], furrow: string, pitch: number, rise: number }} look
 */
export function fieldBed(plot, look, height, simple) {
  const b = new Builder();
  const cos = Math.cos(plot.angle);
  const sin = Math.sin(plot.angle);
  const rows = Math.max(2, Math.round(plot.d / look.pitch));
  const segments = Math.max(1, Math.round(plot.w / (simple ? 0.2 : 0.075)));
  const vx = -sin;
  const vz = cos;
  for (let row = 0; row < rows; row++) {
    const v0 = -plot.d / 2 + (row / rows) * plot.d;
    const v1 = -plot.d / 2 + ((row + 1) / rows) * plot.d;
    const crest = look.crest[row % look.crest.length];
    const lanes = simple
      ? [[v0, 0.01, crest, 0], [v1, 0.01, crest, 0]]
      : [
          [v0, 0.009, look.furrow, -0.55],
          [v0 + (v1 - v0) * 0.3, 0.009 + look.rise, crest, -0.2],
          [v0 + (v1 - v0) * 0.72, 0.009 + look.rise, crest, 0.25],
          [v1, 0.009, look.furrow, 0.55],
        ];
    let prev = null;
    for (let s = 0; s <= segments; s++) {
      const u = -plot.w / 2 + (s / segments) * plot.w;
      const line = lanes.map(([v, lift, hex, tilt]) => {
        const x = plot.x + cos * u + vx * v;
        const z = plot.z + sin * u + vz * v;
        return b.vertex(x, height(x, z) + lift, z, hex, vx * tilt, vz * tilt);
      });
      if (prev) for (let k = 0; k < line.length - 1; k++) b.quad(prev[k], prev[k + 1], line[k + 1], line[k]);
      prev = line;
    }
  }
  return b.part();
}

/** Gestampfter Boden innerhalb eines Mauerrings, in Ringen dem Gelände folgend. */
export function townFloor(cx, cz, shape, height, hex, simple) {
  const b = new Builder();
  const perSide = simple ? 1 : 3;
  const rings = simple ? 3 : 7;
  const rim = [];
  for (let k = 0; k < shape.length; k++) {
    const [ax, az] = shape[k];
    const [bx, bz] = shape[(k + 1) % shape.length];
    for (let i = 0; i < perSide; i++) rim.push([ax + ((bx - ax) * i) / perSide, az + ((bz - az) * i) / perSide]);
  }
  let inner = rim.map(() => b.vertex(cx, height(cx, cz) + 0.008, cz, hex));
  for (let r = 1; r <= rings; r++) {
    const t = r / rings;
    const ring = rim.map(([px, pz]) => {
      const x = cx + (px - cx) * t;
      const z = cz + (pz - cz) * t;
      return b.vertex(x, height(x, z) + 0.008, z, hex);
    });
    for (let i = 0; i < rim.length; i++) {
      const j = (i + 1) % rim.length;
      b.quad(inner[i], ring[i], ring[j], inner[j]);
    }
    inner = ring;
  }
  return b.part();
}
