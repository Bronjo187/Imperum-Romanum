// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Prozedurale, deterministische Low-Poly-Pflanzen (keine externen Assets).
 * Jedes Modell ist EINE zusammengeführte Geometrie mit Vertex-Farben (Stamm + Krone),
 * steht mit dem Fuß auf y = 0 und wird per InstancedMesh vervielfältigt.
 */

/** Kleiner eigener Zufall je Modellvariante (Mulberry32), unabhängig von der Simulation. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/**
 * Nahzoom-Fassung: gleiche Form und gleiche Zufallsfolge wie das Fernmodell, aber rund,
 * mit weichen Normalen und vielen kleinen Laubbüscheln. Nur während `createFloraGeometry` gesetzt.
 */
let HI = false;

/** Sammelt Dreiecke mit Position, Normale und Farbe. */
class Builder {
  constructor() {
    this.p = [];
    this.n = [];
    this.c = [];
  }

  tri(a, b, c, na, nb, nc, ca, cb, cc) {
    for (const [v, n, col] of [[a, na, ca], [b, nb, cb], [c, nc, cc]]) {
      this.p.push(v.x, v.y, v.z);
      this.n.push(n.x, n.y, n.z);
      this.c.push(col.r, col.g, col.b);
    }
  }

  /** Dreieck mit fester Normale, von beiden Seiten sichtbar (Blätter, Halme). */
  leaf(a, b, c, normal, ca, cb, cc) {
    this.tri(a, b, c, normal, normal, normal, ca, cb, cc);
    this.tri(a, c, b, normal, normal, normal, ca, cc, cb);
  }

  geometry() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    return geo;
  }
}

/** Verjüngtes Ast-/Stammstück zwischen zwei Punkten. */
function limb(b, from, to, r0, r1, color, sides = 5) {
  if (HI) sides = 9;
  const axis = to.clone().sub(from).normalize();
  const side = Math.abs(axis.y) < 0.95 ? V(0, 1, 0) : V(1, 0, 0);
  const u = side.cross(axis).normalize();
  const w = axis.clone().cross(u);
  const dir = (i) => {
    const a = (i / sides) * Math.PI * 2;
    return u.clone().multiplyScalar(Math.cos(a)).addScaledVector(w, Math.sin(a));
  };
  const dark = color.clone().multiplyScalar(0.72);
  for (let i = 0; i < sides; i++) {
    const d0 = dir(i);
    const d1 = dir(i + 1);
    const a = from.clone().addScaledVector(d0, r0);
    const c = from.clone().addScaledVector(d1, r0);
    const d = to.clone().addScaledVector(d0, r1);
    const e = to.clone().addScaledVector(d1, r1);
    b.tri(a, c, e, d0, d1, d1, dark, dark, color);
    b.tri(a, e, d, d0, d1, d0, dark, color, color);
  }
}

/**
 * Unregelmäßiger Laubballen. Weiche, nach außen zeigende Normalen (leicht mit der
 * Facette gemischt) und Verlauf dunkle Unterseite -> helle Oberseite.
 */
function blob(b, random, center, rx, ry, rz, color, { jitter = 0.42, detail = 1 } = {}) {
  if (HI) {
    // Gleich viele Zufallszahlen verbrauchen wie das Fernmodell, damit die Äste gleich bleiben
    let seed = 0;
    for (let i = 0; i < (detail === 0 ? 12 : 42); i++) seed = (seed * 31 + Math.floor(random() * 1e6)) | 0;
    leafCrown(b, rng(seed), center, rx, ry, rz, color);
    return;
  }
  const ico = new THREE.IcosahedronGeometry(1, detail);
  const pos = ico.attributes.position;
  const moved = new Map();
  const point = (i) => {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    let v = moved.get(key);
    if (!v) {
      const k = 1 - jitter * 0.5 + random() * jitter;
      v = V(pos.getX(i) * rx * k, pos.getY(i) * ry * k, pos.getZ(i) * rz * k);
      moved.set(key, v);
    }
    return v;
  };
  const low = color.clone().multiplyScalar(0.55);
  const high = color.clone().lerp(new THREE.Color('#d9d27a'), 0.16);
  const shade = (v) => {
    const t = Math.max(0, Math.min(1, v.y / ry / 2 + 0.55));
    return t < 0.55 ? low.clone().lerp(color, t / 0.55) : color.clone().lerp(high, (t - 0.55) / 0.45);
  };
  for (let i = 0; i < pos.count; i += 3) {
    const a = point(i);
    const c = point(i + 1);
    const d = point(i + 2);
    const face = c.clone().sub(a).cross(d.clone().sub(a)).normalize();
    const soft = (v) => V(v.x / (rx * rx), v.y / (ry * ry), v.z / (rz * rz)).normalize().lerp(face, 0.45).normalize();
    b.tri(
      a.clone().add(center), c.clone().add(center), d.clone().add(center),
      soft(a), soft(c), soft(d),
      shade(a), shade(c), shade(d)
    );
  }
  ico.dispose();
}

const HIGHLIGHT = new THREE.Color('#d9d27a');

/** Weich schattierte, leicht verbeulte Kugel (gemeinsame Normalen, keine Facetten). */
function puff(b, center, rx, ry, rz, color, detail, phase, hub = center) {
  const ico = new THREE.IcosahedronGeometry(1, detail);
  const pos = ico.attributes.position;
  const low = color.clone().multiplyScalar(0.62);
  const high = color.clone().lerp(HIGHLIGHT, 0.18);
  const points = [];
  const normals = [];
  const colors = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const k = 1 + 0.2 * Math.sin(3.7 * x + phase) * Math.sin(4.3 * y + phase * 2) * Math.sin(3.1 * z - phase);
    const v = V(x * rx * k, y * ry * k, z * rz * k).add(center);
    points.push(v);
    // Mischung aus Büschel- und Kronennormale: die Krone wirkt als ein weicher Körper
    normals.push(V(x / rx, y / ry, z / rz).normalize().lerp(v.clone().sub(hub).normalize(), 0.7).normalize());
    const t = Math.max(0, Math.min(1, y * 0.5 + 0.5));
    colors.push(t < 0.55 ? low.clone().lerp(color, t / 0.55) : color.clone().lerp(high, (t - 0.55) / 0.45));
  }
  for (let i = 0; i < points.length; i += 3) {
    b.tri(points[i], points[i + 1], points[i + 2], normals[i], normals[i + 1], normals[i + 2], colors[i], colors[i + 1], colors[i + 2]);
  }
  ico.dispose();
}

/** Unregelmäßige Krone: Kern, ineinander verschmolzene Büschel und ein zerzauster Blattrand. */
function leafCrown(b, random, center, rx, ry, rz, color) {
  puff(b, center, rx * 0.82, ry * 0.82, rz * 0.82, color, 1, random() * 6);
  const count = 11;
  for (let i = 0; i < count; i++) {
    const y = 1 - ((i + 0.5) / count) * 1.75;
    const a = i * 2.4 + random() * 0.9;
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const reach = 0.56 + random() * 0.24;
    const at = V(center.x + Math.cos(a) * ring * rx * reach, center.y + y * ry * reach, center.z + Math.sin(a) * ring * rz * reach);
    const s = 0.34 + random() * 0.16;
    const tone = color.clone().offsetHSL((random() - 0.5) * 0.025, 0, (random() - 0.5) * 0.035);
    puff(b, at, rx * s, ry * s, rz * s, tone, 1, random() * 6, center);
    leafFringe(b, random, at, rx * s, ry * s, rz * s, tone, center, 9);
  }
}

/** Kleine Blätter, die aus einem Büschel herausstehen und die Kontur auflösen. */
function leafFringe(b, random, at, rx, ry, rz, color, hub, count) {
  for (let i = 0; i < count; i++) {
    const y = random() * 1.8 - 0.8;
    const a = random() * Math.PI * 2;
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const out = V(Math.cos(a) * ring, y, Math.sin(a) * ring);
    const p = V(at.x + out.x * rx, at.y + out.y * ry, at.z + out.z * rz);
    const normal = p.clone().sub(hub).normalize();
    const side = V(-out.z, random() - 0.5, out.x).normalize();
    const up = V(0, 1, 0).addScaledVector(out, -out.y).normalize();
    const lean = (random() - 0.5) * 1.6;
    const along = up.clone().addScaledVector(side, lean).normalize();
    const across = side.clone().addScaledVector(up, -lean).normalize();
    const mid = p.clone().addScaledVector(out, 0.012);
    const size = 0.016 + random() * 0.01;
    const tone = color.clone().lerp(HIGHLIGHT, Math.max(0, y) * 0.3 * random()).multiplyScalar(0.92 + Math.max(0, y + 0.4) * 0.28);
    // Rundliches Blatt, von beiden Seiten sichtbar
    const [r0, r1, r2, r3] = [[0, 1.25], [0.95, 0], [0, -1.05], [-0.95, 0]].map(([u, v]) =>
      mid.clone().addScaledVector(across, u * size).addScaledVector(along, v * size)
    );
    for (const [a1, a2, a3] of [[r0, r1, r2], [r0, r2, r3]]) {
      b.tri(a1, a2, a3, normal, normal, normal, tone, tone, tone);
      b.tri(a1, a3, a2, normal, normal, normal, tone, tone, tone);
    }
  }
}

/**
 * Abgerundeter, verwitterter Stein: sanfte Beulen statt Zacken, durchgehend weich schattiert.
 */
function boulder(b, random, center, rx, ry, rz, color, detail) {
  if (HI && detail < 3) detail = 3;
  const ico = new THREE.IcosahedronGeometry(1, detail);
  const pos = ico.attributes.position;
  const a = random() * 6;
  const c = random() * 6;
  const points = [];
  const sums = new Map();
  const keys = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const k = 1 + 0.16 * Math.sin(2.3 * x + a) * Math.sin(2.7 * z + c) + 0.1 * Math.sin(3.1 * y + a + c);
    points.push(V(x * rx * k, y * ry * k, z * rz * k));
    keys.push(`${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`);
  }
  for (let i = 0; i < points.length; i += 3) {
    const face = points[i + 1].clone().sub(points[i]).cross(points[i + 2].clone().sub(points[i]));
    for (let k = i; k < i + 3; k++) {
      if (!sums.has(keys[k])) sums.set(keys[k], V(0, 0, 0));
      sums.get(keys[k]).add(face);
    }
  }
  const low = color.clone().multiplyScalar(0.68);
  const shade = (v) => low.clone().lerp(color, Math.max(0, Math.min(1, v.y / ry / 1.4 + 0.6)));
  const normal = (k) => sums.get(keys[k]).clone().normalize();
  for (let i = 0; i < points.length; i += 3) {
    const [p, q, r] = [points[i], points[i + 1], points[i + 2]];
    b.tri(
      p.clone().add(center), q.clone().add(center), r.clone().add(center),
      normal(i), normal(i + 1), normal(i + 2),
      shade(p), shade(q), shade(r)
    );
  }
  ico.dispose();
}

const BARK = new THREE.Color('#5e4430');

/** Säulenzypresse: geschlossene, leicht zerzauste Flammenform auf kurzem Stamm. */
function cypress(seed) {
  const random = rng(seed);
  const b = new Builder();
  const green = new THREE.Color('#2c5434');
  limb(b, V(0, 0, 0), V(0, 0.22, 0), 0.05, 0.035, BARK);
  const rings = 9;
  const sides = 8;
  const height = 1.35 + random() * 0.25;
  const radius = 0.17 + random() * 0.04;
  const lean = (random() - 0.5) * 0.09;
  if (HI) {
    spindle(b, random, height, radius, lean, green);
    return b.geometry();
  }
  const grid = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const profile = Math.pow(Math.sin(Math.PI * Math.min(0.97, 0.13 + t * 0.87)), 0.8) * (1 - t * 0.3);
    const ring = [];
    for (let k = 0; k < sides; k++) {
      const a = ((k + (i % 2) * 0.5) / sides) * Math.PI * 2;
      const r = i === rings ? 0 : radius * profile * (0.74 + random() * 0.5);
      ring.push(V(Math.cos(a) * r + lean * t * t, 0.14 + t * height + (random() - 0.5) * 0.06, Math.sin(a) * r));
    }
    grid.push(ring);
  }
  const normal = (v) => V(v.x, 0.09, v.z).normalize();
  const tone = (i) => green.clone().multiplyScalar(0.6 + (i / rings) * 0.65 + random() * 0.14);
  for (let i = 0; i < rings; i++) {
    for (let k = 0; k < sides; k++) {
      const a = grid[i][k];
      const c = grid[i][(k + 1) % sides];
      const d = grid[i + 1][k];
      const e = grid[i + 1][(k + 1) % sides];
      const low = tone(i);
      const high = tone(i + 1);
      b.tri(a, e, c, normal(a), normal(e), normal(c), low, high, low);
      b.tri(a, d, e, normal(a), normal(d), normal(e), low, high, high);
    }
  }
  return b.geometry();
}

/** Weiche, leicht zerzauste Spindel: eine durchgehende, glatte Oberfläche mit senkrechten Zweigsträngen. */
function spindle(b, random, height, radius, lean, green) {
  const rings = 30;
  const sides = 28;
  const phase = random() * 6;
  const grid = [];
  const colors = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const profile = i === rings ? 0 : Math.pow(Math.sin(Math.PI * (0.11 + t * 0.89)), 0.8) * (1 - t * 0.28);
    grid.push([]);
    colors.push([]);
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      // Steigende Zweigstränge: leicht schräg gewunden, außen heller als in den Furchen
      const strand = Math.sin(a * 7 + t * 9 + phase) * Math.sin(t * 34 + a * 3 + phase * 2);
      const wobble = 0.5 * Math.sin(a * 3 - t * 17 + phase);
      const r = radius * profile * (1 + strand * 0.13 + wobble * 0.08);
      grid[i].push(V(lean * t * t + Math.cos(a) * r, 0.14 + t * height + strand * 0.014, Math.sin(a) * r));
      colors[i].push(green.clone().multiplyScalar(0.8 + t * 0.45 + strand * 0.36).lerp(HIGHLIGHT, Math.max(0, strand) * 0.14));
    }
  }
  const normal = (i, s) => {
    const up = grid[Math.min(rings, i + 1)][s].clone().sub(grid[Math.max(0, i - 1)][s]);
    const round = grid[i][(s + 1) % sides].clone().sub(grid[i][(s + sides - 1) % sides]);
    const n = up.cross(round);
    return n.lengthSq() < 1e-12 ? V(0, 1, 0) : n.normalize();
  };
  const normals = grid.map((ring, i) => ring.map((_, s) => normal(i, s)));
  for (let i = 0; i < rings; i++) {
    for (let s = 0; s < sides; s++) {
      const n = (s + 1) % sides;
      b.tri(grid[i][s], grid[i + 1][s], grid[i + 1][n], normals[i][s], normals[i + 1][s], normals[i + 1][n], colors[i][s], colors[i + 1][s], colors[i + 1][n]);
      b.tri(grid[i][s], grid[i + 1][n], grid[i][n], normals[i][s], normals[i + 1][n], normals[i][n], colors[i][s], colors[i + 1][n], colors[i][n]);
    }
  }
}

/** Schirmpinie: hoher, gebogener Stamm mit Astgabeln und breiter, flacher Krone. */
function umbrellaPine(seed) {
  const random = rng(seed);
  const b = new Builder();
  const green = new THREE.Color('#47702f');
  const bend = (random() - 0.5) * 0.24;
  const bark = new THREE.Color('#7a5238');
  const mid = V(bend * 0.3, 0.42, (random() - 0.5) * 0.08);
  const top = V(bend, 0.82, (random() - 0.5) * 0.1);
  limb(b, V(0, 0, 0), mid, 0.075, 0.055, bark);
  limb(b, mid, top, 0.055, 0.042, bark);
  const clumps = 5 + Math.floor(random() * 2);
  for (let i = 0; i < clumps; i++) {
    const a = (i / clumps) * Math.PI * 2 + random() * 0.7;
    const d = 0.25 + random() * 0.14;
    const c = V(top.x + Math.cos(a) * d, 1.02 + random() * 0.09, top.z + Math.sin(a) * d);
    limb(b, top, c.clone().setY(c.y - 0.03), 0.03, 0.014, bark, 4);
    blob(b, random, c, 0.27, 0.13, 0.27, green.clone().offsetHSL(0, 0, (random() - 0.5) * 0.05), { detail: 0 });
  }
  blob(b, random, V(top.x, 1.15, top.z), 0.34, 0.16, 0.34, green);
  return b.geometry();
}

/** Olivenbaum: kurzer, gegabelter Stamm, silbrig-grüne lockere Krone. */
function olive(seed) {
  const random = rng(seed);
  const b = new Builder();
  const green = new THREE.Color('#7d9268');
  const bark = new THREE.Color('#6d5a45');
  const fork = V((random() - 0.5) * 0.09, 0.2, (random() - 0.5) * 0.09);
  limb(b, V(0, 0, 0), fork, 0.085, 0.06, bark);
  const clumps = 4 + Math.floor(random() * 2);
  for (let i = 0; i < clumps; i++) {
    const a = (i / clumps) * Math.PI * 2 + random() * 0.9;
    const d = 0.14 + random() * 0.12;
    const c = V(Math.cos(a) * d, 0.42 + random() * 0.2, Math.sin(a) * d);
    if (i < 2) limb(b, fork, c, 0.038, 0.015, bark, 4);
    const s = 0.16 + random() * 0.06;
    blob(b, random, c, s, s * 0.78, s, green.clone().offsetHSL(0, 0, (random() - 0.5) * 0.08), { jitter: 0.6, detail: 0 });
  }
  return b.geometry();
}

/** Laubbaum (Eiche): rundliche, dichte Krone aus mehreren Ballen. */
function broadleaf(seed) {
  const random = rng(seed);
  const b = new Builder();
  const green = new THREE.Color('#4c7a2e');
  const fork = V((random() - 0.5) * 0.06, 0.34, (random() - 0.5) * 0.06);
  limb(b, V(0, 0, 0), fork, 0.08, 0.055, BARK);
  blob(b, random, V(fork.x, 0.74, fork.z), 0.3, 0.29, 0.3, green);
  const clumps = 4 + Math.floor(random() * 2);
  for (let i = 0; i < clumps; i++) {
    const a = (i / clumps) * Math.PI * 2 + random() * 0.8;
    const d = 0.2 + random() * 0.09;
    const c = V(fork.x + Math.cos(a) * d, 0.54 + random() * 0.26, fork.z + Math.sin(a) * d);
    const s = 0.18 + random() * 0.07;
    blob(b, random, c, s, s * 0.86, s, green.clone().offsetHSL((random() - 0.5) * 0.03, 0, (random() - 0.5) * 0.07), { detail: 0 });
  }
  return b.geometry();
}

/** Tanne: sichtbarer Stammfuß und gezackte, hängende Astkränze. */
function fir(seed) {
  const random = rng(seed);
  const b = new Builder();
  const green = new THREE.Color('#2e5540');
  limb(b, V(0, 0, 0), V(0, 0.42, 0), 0.065, 0.04, BARK);
  const tiers = HI ? 8 : 4;
  const spikes = HI ? 13 : 7;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const y = 0.3 + i * (HI ? 0.81 / (tiers - 1) : 0.27);
    const r = 0.4 * (1 - t * 0.66);
    const apex = V(0, y + (HI ? 0.32 : 0.4), 0);
    const turn = random() * Math.PI * 2;
    const rim = [];
    for (let k = 0; k < spikes * 2; k++) {
      const a = turn + (k / (spikes * 2)) * Math.PI * 2;
      const tip = k % 2 === 0;
      const rr = r * (tip ? 0.92 + random() * 0.26 : HI ? 0.8 : 0.58);
      rim.push(V(Math.cos(a) * rr, y + (tip ? -0.04 : 0.07) + random() * 0.02, Math.sin(a) * rr));
    }
    const base = green.clone().multiplyScalar(0.72 + t * 0.4);
    const edge = base.clone().lerp(new THREE.Color('#a8b98a'), 0.2);
    const core = base.clone().multiplyScalar(0.62);
    const normal = (v) => V(v.x, r * 0.75, v.z).normalize();
    const under = V(0, y + 0.08, 0);
    for (let k = 0; k < rim.length; k++) {
      const p = rim[k];
      const q = rim[(k + 1) % rim.length];
      b.tri(apex, q, p, normal(p.clone().add(q)), normal(q), normal(p), base, k % 2 ? edge : base, k % 2 ? base : edge);
      const down = V(0, -1, 0);
      b.tri(under, p, q, down, down, down, core, core, core);
    }
  }
  return b.geometry();
}

/** Dattelpalme: gebogener, geringelter Stamm und hängende, gefiederte Wedel. */
function palm(seed) {
  const random = rng(seed);
  const b = new Builder();
  const bark = new THREE.Color('#8a6a45');
  const green = new THREE.Color('#57822f');
  const curve = 0.14 + random() * 0.2;
  const height = 0.95 + random() * 0.3;
  const at = (t) => V(curve * t * t, height * t, 0);
  const steps = 7;
  for (let i = 0; i < steps; i++) {
    const r = 0.075 - (i / steps) * 0.03;
    limb(b, at(i / steps), at((i + 1) / steps), r * 0.92, r, bark, 5);
  }
  const top = at(1);
  const fronds = 9;
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * Math.PI * 2 + random() * 0.5;
    const out = V(Math.cos(a), 0, Math.sin(a));
    const across = V(-out.z, 0, out.x);
    const reach = 0.52 + random() * 0.18;
    const rise = i % 2 ? 0.3 : 0.14;
    const spine = (t) =>
      top.clone().addScaledVector(out, reach * t).setY(top.y + rise * Math.sin(t * Math.PI * 0.8) - 0.26 * t * t);
    const tone = green.clone().offsetHSL(0, 0, (random() - 0.5) * 0.08);
    const pale = tone.clone().lerp(new THREE.Color('#c9c56a'), 0.28);
    const leaflets = 7;
    for (let k = 0; k < leaflets; k++) {
      const t0 = k / leaflets;
      const t1 = (k + 1) / leaflets;
      const p = spine(t0);
      const q = spine(t1);
      const width = 0.14 * Math.sin(Math.PI * (t0 * 0.85 + 0.12));
      for (const side of [-1, 1]) {
        const tip = q.clone().addScaledVector(across, side * width);
        tip.y -= width * 0.45;
        b.leaf(p, tip, q, V(out.x * 0.3 + across.x * side * 0.3, 0.9, out.z * 0.3 + across.z * side * 0.3).normalize(), tone, pale, tone);
      }
    }
  }
  blob(b, random, V(top.x, top.y - 0.04, top.z), 0.09, 0.08, 0.09, new THREE.Color('#9a6a2c'), { detail: 0 });
  return b.geometry();
}

/** Pappel: schlanke Laubsäule aus gestapelten Ballen. */
function poplar(seed) {
  const random = rng(seed);
  const b = new Builder();
  const green = new THREE.Color('#628c35');
  limb(b, V(0, 0, 0), V(0, 0.3, 0), 0.045, 0.03, BARK);
  for (let i = 0; i < 4; i++) {
    const r = 0.16 - Math.abs(i - 1.2) * 0.03;
    const c = V((random() - 0.5) * 0.06, 0.34 + i * 0.2, (random() - 0.5) * 0.06);
    blob(b, random, c, r, 0.19, r, green, { detail: 0 });
  }
  return b.geometry();
}

/** Macchia-Busch: flache Gruppe kleiner Ballen, Farbe kommt aus der Instanz. */
function bush(seed) {
  const random = rng(seed);
  const b = new Builder();
  const white = new THREE.Color('#ffffff');
  blob(b, random, V(0, 0.09, 0), 0.17, 0.13, 0.17, white, { jitter: 0.6 });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + random();
    const s = 0.07 + random() * 0.05;
    blob(b, random, V(Math.cos(a) * 0.16, s * 0.55, Math.sin(a) * 0.16), s, s * 0.8, s, white, { jitter: 0.6, detail: 0 });
  }
  return b.geometry();
}

/** Grasbüschel: viele dünne, gebogene Halme; Normalen nach oben, damit es wie der Boden leuchtet. */
function grassTuft(seed) {
  const random = rng(seed);
  const b = new Builder();
  const root = new THREE.Color(0.82, 0.82, 0.82);
  const tip = new THREE.Color(1.45, 1.4, 1.1);
  const up = V(0, 1, 0);
  for (let i = 0; i < 11; i++) {
    const a = random() * Math.PI * 2;
    const d = random() * 0.14;
    const base = V(Math.cos(a) * d, 0, Math.sin(a) * d);
    const lean = V(Math.cos(a), 0, Math.sin(a)).multiplyScalar(0.03 + random() * 0.08);
    const side = V(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(0.018);
    const h = 0.13 + random() * 0.12;
    b.leaf(base.clone().sub(side), base.clone().add(side), base.clone().add(lean).setY(h), up, root, root, tip);
  }
  return b.geometry();
}

/** Einzelner dunkler Wüstenstein. */
function stone(seed) {
  const random = rng(seed);
  const b = new Builder();
  boulder(b, random, V(0, 0.018, 0), 0.075, 0.046, 0.062, new THREE.Color('#ffffff'), 1);
  return b.geometry();
}

/** Verwitterte Felsgruppe. */
function rock(seed) {
  const random = rng(seed);
  const b = new Builder();
  const white = new THREE.Color('#ffffff');
  boulder(b, random, V(0, 0.08, 0), 0.36, 0.22, 0.27, white, 3);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + random() * 1.4;
    const s = 0.1 + random() * 0.09;
    boulder(b, random, V(Math.cos(a) * 0.36, s * 0.3, Math.sin(a) * 0.28), s, s * 0.7, s, white, 2);
  }
  return b.geometry();
}

const BUILDERS = { stone, rock, cypress, pine: umbrellaPine, olive, oak: broadleaf, fir, palm, poplar, bush, grass: grassTuft };

/** @typedef {keyof typeof BUILDERS} FloraKind */

const VARIANTS = 3;

/**
 * Einzelnes Pflanzen-/Stein-Modell (für die Nahzoom-Ebenen).
 * @param {FloraKind} kind
 * @param {number} [seed]
 */
export function createFloraGeometry(kind, seed = 101, { hi = false } = {}) {
  HI = hi;
  try {
    return BUILDERS[kind](seed);
  } finally {
    HI = false;
  }
}

/**
 * Setzt je Art bis zu drei Formvarianten als InstancedMesh in die Szene.
 *
 * @param {THREE.Scene} scene
 * @param {FloraKind} kind
 * @param {THREE.Material} material
 * @param {Array<{ x: number, y: number, z: number, scale: number, rot: number, color: THREE.Color }>} list
 * @param {{ castShadow?: boolean }} [opts]
 */
export function addFlora(scene, kind, material, list, { castShadow = true } = {}) {
  const dummy = new THREE.Object3D();
  for (let v = 0; v < VARIANTS; v++) {
    // Feste, ortsabhängige Variantenwahl (deterministisch)
    const items = list.filter((p) => Math.abs(Math.floor(p.x * 97.3) + Math.floor(p.z * 61.7)) % VARIANTS === v);
    if (items.length === 0) continue;
    const mesh = new THREE.InstancedMesh(BUILDERS[kind](101 + v * 37), material, items.length);
    mesh.name = `Flora_${kind}_${v}`;
    mesh.userData.flora = { kind, seed: 101 + v * 37 };
    mesh.castShadow = castShadow;
    mesh.receiveShadow = !castShadow;
    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.rot, 0);
      // Leichte Streckung je Exemplar, damit keine zwei gleich wirken
      const stretch = 0.9 + (Math.abs(Math.floor(p.x * 53.1 + p.z * 29.9)) % 21) / 100;
      dummy.scale.set(p.scale, p.scale * stretch, p.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, p.color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    scene.add(mesh);
  }
}
