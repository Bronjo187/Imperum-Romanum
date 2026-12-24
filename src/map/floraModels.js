// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { tileUv } from './foliageTexture.js';
import { rockGeometry } from './rockModels.js';

/**
 * Prozedurale, deterministische Pflanzen mit selbst gezeichneten Blattflächen (keine externen Assets).
 * Das Material braucht den Blatt-Atlas (`useFoliage`).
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
 * Nahzoom-Fassung: gleiches Gerüst (Stamm, Äste, Büschelorte) wie das Fernmodell, aber mit
 * runderen Stämmen und vielen kleinen Blattflächen. Nur während `createFloraGeometry` gesetzt.
 */
let HI = false;

/** Deckend weiße Stelle im Atlas für alles, was kein Blatt ist. */
const SOLID = tileUv('solid', 0.5, 0.5);

/** Sammelt Dreiecke mit Position, Normale, Farbe, Atlas-Koordinate und Windanteil. */
class Builder {
  constructor() {
    this.p = [];
    this.n = [];
    this.c = [];
    this.uv = [];
    this.s = [];
  }

  vertex(v, n, col, uv = SOLID, sway = 0) {
    this.p.push(v.x, v.y, v.z);
    this.n.push(n.x, n.y, n.z);
    this.c.push(col.r, col.g, col.b);
    this.uv.push(uv[0], uv[1]);
    this.s.push(sway);
  }

  tri(a, b, c, na, nb, nc, ca, cb, cc) {
    this.vertex(a, na, ca);
    this.vertex(b, nb, cb);
    this.vertex(c, nc, cc);
  }

  /** Dreieck mit fester Normale (Halme; das Material ist beidseitig). */
  leaf(a, b, c, normal, ca, cb, cc) {
    this.tri(a, b, c, normal, normal, normal, ca, cb, cc);
  }

  /** Viereck mit Blattform: Ecken unten links, unten rechts, oben rechts, oben links. */
  quad(corners, uvs, normal, colors, sway) {
    for (const i of [0, 1, 2, 0, 2, 3]) this.vertex(corners[i], normal, colors[i], uvs[i], sway[i]);
  }

  geometry() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('sway', new THREE.Float32BufferAttribute(this.s, 1));
    return geo;
  }
}

/** Verjüngtes Ast-/Stammstück zwischen zwei Punkten. */
function limb(b, from, to, r0, r1, color, sides = 5) {
  if (HI) sides = Math.max(5, sides + 3);
  const axis = to.clone().sub(from).normalize();
  const side = Math.abs(axis.y) < 0.95 ? V(0, 1, 0) : V(1, 0, 0);
  const u = side.cross(axis).normalize();
  const w = axis.clone().cross(u);
  const dir = (i) => {
    const a = (i / sides) * Math.PI * 2;
    return u.clone().multiplyScalar(Math.cos(a)).addScaledVector(w, Math.sin(a));
  };
  // Rindenstreifen: abwechselnd hellere und dunklere Längsbahnen
  const tone = (i) => color.clone().multiplyScalar(i % 2 ? 1.12 : 0.86);
  for (let i = 0; i < sides; i++) {
    const d0 = dir(i);
    const d1 = dir(i + 1);
    const low = tone(i).multiplyScalar(0.8);
    const high = tone(i);
    const a = from.clone().addScaledVector(d0, r0);
    const c = from.clone().addScaledVector(d1, r0);
    const d = to.clone().addScaledVector(d0, r1);
    const e = to.clone().addScaledVector(d1, r1);
    b.tri(a, c, e, d0, d1, d1, low, low, high);
    b.tri(a, e, d, d0, d1, d0, low, high, high);
  }
}

const HIGHLIGHT = new THREE.Color('#d9d27a');
const UP = V(0, 1, 0);

/** Eine Blattfläche: Mitte, Achse nach oben, Normale der Fläche, halbe Breite/Höhe. */
function card(b, tile, at, up, facing, w, h, normal, color, sway) {
  const right = up.clone().cross(facing).normalize();
  if (right.lengthSq() < 0.5) right.set(1, 0, 0);
  const top = facing.clone().cross(right).normalize();
  const corner = (u, v) => at.clone().addScaledVector(right, u * w).addScaledVector(top, v * h);
  const low = color.clone().multiplyScalar(0.9);
  const high = color.clone().multiplyScalar(1.18);
  b.quad(
    [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)],
    [tileUv(tile, 0, 0), tileUv(tile, 1, 0), tileUv(tile, 1, 1), tileUv(tile, 0, 1)],
    normal,
    [low, low, high, high],
    [sway, sway, sway, sway]
  );
}

/**
 * Lockerer Laubballen aus Blattbüscheln. `hub` ist die Kronenmitte: Von ihr weg zeigen die
 * Normalen, so wirkt die ganze Krone als ein weicher Körper; innen und unten ist es dunkler.
 */
function foliage(b, random, tile, center, rx, ry, rz, color, count, size, hub = center, flat = 0) {
  for (let i = 0; i < count; i++) {
    const y = 1 - ((i + 0.5) / count) * 2;
    const a = i * 2.4 + random() * 1.2;
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const reach = 0.45 + random() * 0.45;
    const out = V(Math.cos(a) * ring, y, Math.sin(a) * ring);
    const at = V(center.x + out.x * rx * reach, center.y + out.y * ry * (0.55 + reach * 0.4), center.z + out.z * rz * reach);
    const normal = at.clone().sub(hub).normalize().addScaledVector(UP, 0.55).normalize();
    const facing = out
      .clone()
      .addScaledVector(UP, 0.45 + flat)
      .add(V(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(1.1))
      .normalize();
    const up = V(random() - 0.5, random() * (1 - flat), random() - 0.5).normalize();
    const light = 0.74 + Math.max(0, y + 0.6) * 0.3 + (reach - 0.7) * 0.25;
    const tone = color
      .clone()
      .offsetHSL((random() - 0.5) * 0.035, (random() - 0.5) * 0.08, (random() - 0.5) * 0.04)
      .multiplyScalar(light)
      .lerp(HIGHLIGHT, Math.max(0, y) * random() * 0.12);
    const s = size * (0.75 + random() * 0.5);
    // Wind wächst gleichmäßig mit der Höhe: Nachbarblätter bewegen sich gemeinsam
    card(b, tile, at, up, facing, s, s, normal, tone, Math.min(1.1, 0.35 + Math.max(0, at.y) * 0.7));
    random();
  }
}

/** Zufall nur für die Blätter: Fern- und Nahfassung teilen sich so dasselbe Gerüst. */
const leafRandom = (seed, part) => rng(seed * 131 + part * 977 + (HI ? 5 : 1));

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

const BARK = new THREE.Color('#554d44');

/** Säulenzypresse: schmale, dichte Säule aus aufstrebenden Zweigfahnen um einen dunklen Kern. */
function cypress(seed) {
  const random = rng(seed);
  const b = new Builder();
  const green = new THREE.Color('#3d6038');
  const height = 1.38 + random() * 0.24;
  const radius = 0.155 + random() * 0.035;
  const lean = (random() - 0.5) * 0.08;
  limb(b, V(0, -0.06, 0), V(0, 0.22, 0), 0.07, 0.045, BARK);
  const profile = (t) => Math.pow(Math.sin(Math.PI * (0.22 + t * 0.75)), 0.75) * (1 - t * 0.38);
  const at = (t, a, r) => V(lean * t * t + Math.cos(a) * r, 0.06 + t * height, Math.sin(a) * r);
  // Schlanker Kern, damit die Säule nie durchsichtig wird
  const sides = HI ? 8 : 5;
  const rings = HI ? 8 : 4;
  const core = green.clone().multiplyScalar(0.5);
  for (let i = 0; i < rings; i++) {
    const t0 = i / rings;
    const t1 = (i + 1) / rings;
    const r0 = radius * profile(t0) * 0.66;
    const r1 = i === rings - 1 ? 0 : radius * profile(t1) * 0.66;
    for (let k = 0; k < sides; k++) {
      const a0 = (k / sides) * Math.PI * 2;
      const a1 = ((k + 1) / sides) * Math.PI * 2;
      const n0 = V(Math.cos(a0), 0.2, Math.sin(a0)).normalize();
      const n1 = V(Math.cos(a1), 0.2, Math.sin(a1)).normalize();
      b.tri(at(t0, a0, r0), at(t1, a1, r1), at(t0, a1, r0), n0, n1, n1, core, core, core);
      b.tri(at(t0, a0, r0), at(t1, a0, r1), at(t1, a1, r1), n0, n0, n1, core, core, core);
    }
  }
  const leaves = leafRandom(seed, 1);
  const count = HI ? 210 : 60;
  const size = HI ? 0.075 : 0.125;
  for (let i = 0; i < count; i++) {
    const t = Math.pow((i + 0.5) / count, 1.05) * 0.95;
    const a = i * 2.4 + leaves() * 0.7;
    const r = radius * profile(t) * (0.62 + leaves() * 0.28);
    const out = V(Math.cos(a), 0, Math.sin(a));
    const up = V(out.x * 0.2 + (leaves() - 0.5) * 0.25, 1, out.z * 0.2 + (leaves() - 0.5) * 0.25).normalize();
    const facing = out.clone().add(V((leaves() - 0.5) * 0.9, 0.35, (leaves() - 0.5) * 0.9)).normalize();
    const tone = green
      .clone()
      .offsetHSL((leaves() - 0.5) * 0.03, 0, (leaves() - 0.5) * 0.04)
      .multiplyScalar(0.82 + t * 0.4 + leaves() * 0.16);
    const s = size * (1 - t * 0.35) * (0.8 + leaves() * 0.4);
    card(b, 'cypress', at(t, a, r).setY(0.06 + t * height + s * 0.55), up, facing, s * 0.8, s * 1.35,
      V(out.x, 0.45, out.z).normalize(), tone, 0.25 + t * 0.9);
  }
  card(b, 'cypress', at(1, 0, 0).setY(0.06 + height), UP, V(0, 0, 1), size * 0.5, size * 1.1, V(0, 1, 0), green, 1.2);
  card(b, 'cypress', at(1, 0, 0).setY(0.06 + height), UP, V(1, 0, 0), size * 0.5, size * 1.1, V(0, 1, 0), green, 1.2);
  return b.geometry();
}

/** Schirmpinie: hoher, gebogener Stamm, aufstrebende Äste und eine breite, flache Krone. */
function umbrellaPine(seed) {
  const random = rng(seed);
  const b = new Builder();
  const green = new THREE.Color('#587a36');
  const bark = new THREE.Color('#6f5b4e');
  const bend = (random() - 0.5) * 0.24;
  const mid = V(bend * 0.25, 0.45, (random() - 0.5) * 0.08);
  const top = V(bend, 0.8, (random() - 0.5) * 0.1);
  limb(b, V(0, -0.06, 0), mid, 0.072, 0.05, bark);
  limb(b, mid, top, 0.05, 0.038, bark);
  const clumps = 5 + Math.floor(random() * 2);
  const spots = [{ c: V(top.x, 1.1, top.z), r: 0.27 }];
  limb(b, top, spots[0].c, 0.03, 0.01, bark, 3);
  for (let i = 0; i < clumps; i++) {
    const a = (i / clumps) * Math.PI * 2 + random() * 0.7;
    const d = 0.29 + random() * 0.15;
    const c = V(top.x + Math.cos(a) * d, 0.99 + random() * 0.1, top.z + Math.sin(a) * d);
    const elbow = top.clone().lerp(c, 0.55);
    elbow.y -= 0.02;
    limb(b, top, elbow, 0.026, 0.017, bark, 3);
    limb(b, elbow, c, 0.017, 0.008, bark, 3);
    spots.push({ c, r: 0.19 + random() * 0.06 });
  }
  spots.forEach(({ c, r }, i) => {
    foliage(b, leafRandom(seed, i), 'needle', c, r, r * 0.42, r, green, HI ? 38 : 15, HI ? r * 0.38 : r * 0.55, V(top.x, 0.82, top.z), 0.55);
  });
  return b.geometry();
}

/** Olivenbaum: knorriger, geteilter Stamm und eine silbrig-grüne, luftige Krone. */
function olive(seed) {
  const random = rng(seed);
  const b = new Builder();
  const green = new THREE.Color('#93a37c');
  const bark = new THREE.Color('#7a6a55');
  const knee = V((random() - 0.5) * 0.12, 0.13, (random() - 0.5) * 0.12);
  const fork = V((random() - 0.5) * 0.08, 0.24, (random() - 0.5) * 0.08);
  limb(b, V(0, -0.05, 0), knee, 0.095, 0.064, bark);
  limb(b, knee, fork, 0.064, 0.048, bark);
  const clumps = 4 + Math.floor(random() * 2);
  const hub = V(0, 0.42, 0);
  for (let i = 0; i < clumps; i++) {
    const a = (i / clumps) * Math.PI * 2 + random() * 0.9;
    const d = 0.15 + random() * 0.1;
    const c = V(Math.cos(a) * d, 0.42 + random() * 0.18, Math.sin(a) * d);
    const elbow = fork.clone().lerp(c, 0.5);
    elbow.x += (random() - 0.5) * 0.08;
    limb(b, fork, elbow, 0.033, 0.021, bark, 3);
    limb(b, elbow, c, 0.021, 0.008, bark, 3);
    const s = 0.15 + random() * 0.05;
    foliage(b, leafRandom(seed, i), 'olive', c, s, s * 0.82, s, green, HI ? 36 : 11, HI ? s * 0.45 : s * 0.72, hub);
  }
  return b.geometry();
}

/** Eiche: kurzer, kräftiger Stamm, ausladende Äste und eine unregelmäßige Krone aus Büscheln. */
function broadleaf(seed) {
  const random = rng(seed);
  const b = new Builder();
  const green = new THREE.Color('#668536');
  const fork = V((random() - 0.5) * 0.06, 0.3, (random() - 0.5) * 0.06);
  limb(b, V(0, -0.05, 0), fork, 0.085, 0.056, BARK);
  const hub = V(fork.x, 0.66, fork.z);
  const spots = [{ c: V(fork.x + (random() - 0.5) * 0.1, 0.86, fork.z + (random() - 0.5) * 0.1), s: 0.22 }];
  const clumps = 5 + Math.floor(random() * 2);
  for (let i = 0; i < clumps; i++) {
    const a = (i / clumps) * Math.PI * 2 + random() * 0.8;
    const d = 0.21 + random() * 0.11;
    spots.push({ c: V(fork.x + Math.cos(a) * d, 0.54 + random() * 0.26, fork.z + Math.sin(a) * d), s: 0.16 + random() * 0.07 });
  }
  spots.forEach(({ c, s }, i) => {
    {
      const elbow = fork.clone().lerp(c, 0.5);
      elbow.y += 0.04;
      limb(b, fork, elbow, 0.036, 0.022, BARK, 3);
      if (HI) limb(b, elbow, c, 0.022, 0.008, BARK, 3);
    }
    const tone = green.clone().offsetHSL((random() - 0.5) * 0.03, 0, (random() - 0.5) * 0.06);
    foliage(b, leafRandom(seed, i), 'broad', c, s, s * 0.85, s, tone, HI ? 36 : 10, HI ? s * 0.42 : s * 0.7, hub);
  });
  return b.geometry();
}

/** Ein Tannenzweig vom Stamm nach außen, hängend, mit leicht angehobener Spitze. */
function firBranch(b, y, angle, length, width, color, sway) {
  const out = V(Math.cos(angle), 0, Math.sin(angle));
  const across = V(-out.z, 0, out.x);
  const normal = V(out.x * 0.55, 0.85, out.z * 0.55).normalize();
  const inner = color.clone().multiplyScalar(0.62);
  const point = (t, side) =>
    out.clone().multiplyScalar(length * t).addScaledVector(across, side * width).setY(y + length * (0.28 - 0.66 * t + 0.2 * t * t));
  b.quad(
    [point(0, -1), point(0, 1), point(1, 1), point(1, -1)],
    [tileUv('fir', 0, 0), tileUv('fir', 1, 0), tileUv('fir', 1, 1), tileUv('fir', 0, 1)],
    normal,
    [inner, inner, color, color],
    [0, 0, sway, sway]
  );
}

/** Tanne: durchgehender Stamm, Kränze hängender Zweige, spitzer Wipfel. */
function fir(seed) {
  const random = rng(seed);
  const b = new Builder();
  const green = new THREE.Color('#3f654c');
  const height = 1.3 + random() * 0.14;
  limb(b, V(0, -0.05, 0), V(0, height - 0.24, 0), 0.062, 0.012, BARK);
  const leaves = leafRandom(seed, 1);
  const tiers = HI ? 12 : 6;
  const branches = HI ? 9 : 7;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const y = 0.32 + t * (height - 0.56);
    const r = 0.43 * (1 - t * 0.7);
    const turn = leaves() * Math.PI * 2;
    for (let k = 0; k < branches; k++) {
      const tone = green.clone().multiplyScalar(0.78 + t * 0.4 + leaves() * 0.18);
      firBranch(b, y + (leaves() - 0.5) * 0.06, turn + (k / branches) * Math.PI * 2 + leaves() * 0.3,
        r * (0.82 + leaves() * 0.36), r * (HI ? 0.34 : 0.45), tone, 0.3 + t * 0.6);
    }
  }
  const tip = green.clone().multiplyScalar(1.2);
  for (let i = 0; i < 3; i++) {
    const facing = V(Math.sin(i * 1.05), 0, Math.cos(i * 1.05));
    card(b, 'cypress', V(0, height - 0.14, 0), UP, facing, 0.12, 0.2, V(facing.x, 0.7, facing.z).normalize(), tip, 0.9);
  }
  return b.geometry();
}

/** Dattelpalme: gebogener, geringelter Stamm und hängende, gefiederte Wedel. */
function palm(seed) {
  const random = rng(seed);
  const b = new Builder();
  const bark = new THREE.Color('#8d714e');
  const green = new THREE.Color('#6d8a3a');
  const curve = 0.14 + random() * 0.2;
  const height = 0.95 + random() * 0.3;
  const at = (t) => V(curve * t * t, height * t - 0.04 * (1 - t), 0);
  const steps = HI ? 11 : 6;
  for (let i = 0; i < steps; i++) {
    const r = 0.066 - (i / steps) * 0.026;
    limb(b, at(i / steps), at((i + 1) / steps), r * 1.14, r * 0.9, bark, 5);
  }
  const top = at(1);
  const fronds = 11;
  const parts = HI ? 8 : 4;
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * Math.PI * 2 + random() * 0.5;
    const out = V(Math.cos(a), 0, Math.sin(a));
    const across = V(-out.z, 0, out.x);
    const reach = 0.54 + random() * 0.18;
    const rise = i % 3 === 0 ? 0.42 : i % 3 === 1 ? 0.24 : 0.1;
    const spine = (t) =>
      top.clone().addScaledVector(out, reach * t).setY(top.y + rise * Math.sin(t * Math.PI * 0.8) - 0.3 * t * t);
    const tone = green.clone().offsetHSL((random() - 0.5) * 0.03, 0, (random() - 0.5) * 0.08);
    // Die untersten Wedel sind trockener
    if (i % 3 === 2) tone.lerp(HIGHLIGHT, 0.2);
    for (let k = 0; k < parts; k++) {
      const t0 = k / parts;
      const t1 = (k + 1) / parts;
      const p = spine(t0);
      const q = spine(t1);
      for (const side of [-1, 1]) {
        const edge = (c) => c.clone().addScaledVector(across, side * 0.17).setY(c.y - 0.065);
        const u = 0.5 + side * 0.5;
        b.quad(
          [p, edge(p), edge(q), q],
          [tileUv('frond', 0.5, t0), tileUv('frond', u, t0), tileUv('frond', u, t1), tileUv('frond', 0.5, t1)],
          V(out.x * 0.3 + across.x * side * 0.3, 0.9, out.z * 0.3 + across.z * side * 0.3).normalize(),
          [tone, tone, tone, tone],
          [t0, t0, t1, t1]
        );
      }
    }
  }
  const dates = new THREE.Color('#9a6a2c');
  for (let i = 0; i < 4; i++) {
    const a = i * 1.9;
    boulder(b, random, V(top.x + Math.cos(a) * 0.05, top.y - 0.07, Math.sin(a) * 0.05), 0.035, 0.05, 0.035, dates, 0);
  }
  return b.geometry();
}

/** Pappel: schlanke, luftige Laubsäule. */
function poplar(seed) {
  const random = rng(seed);
  const b = new Builder();
  const green = new THREE.Color('#739a3f');
  const lean = (random() - 0.5) * 0.06;
  limb(b, V(0, -0.05, 0), V(0, 0.6, 0), 0.045, 0.022, BARK);
  limb(b, V(0, 0.6, 0), V(lean, 1.04, 0), 0.022, 0.006, BARK);
  // Überlappende Ballen übereinander: keine Lücken, die Spitze sitzt auf dem Stamm
  const tiers = [[0.36, 0.11], [0.54, 0.15], [0.72, 0.15], [0.89, 0.125], [1.03, 0.08]];
  tiers.forEach(([y, r], i) => {
    const count = Math.round((HI ? 1150 : 300) * r * r) + (HI ? 8 : 4);
    foliage(b, leafRandom(seed, i + 1), 'broad', V(lean * y, y, 0), r, r * 1.25, r, green, count, HI ? 0.06 : 0.085, V(0, 0.68, 0));
  });
  return b.geometry();
}

/** Macchia-Busch: mehrere Triebe mit dichten kleinen Blättern, Farbe kommt aus der Instanz. */
function bush(seed) {
  const random = rng(seed);
  const b = new Builder();
  const leafGreen = new THREE.Color(1.3, 1.32, 1.18);
  const wood = new THREE.Color(0.75, 0.55, 0.45);
  const hub = V(0, 0.02, 0);
  const spots = [{ c: V(0, 0.13, 0), s: 0.14 }];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + random();
    const s = 0.08 + random() * 0.05;
    spots.push({ c: V(Math.cos(a) * 0.15, s * 0.8, Math.sin(a) * 0.15), s });
  }
  spots.forEach(({ c, s }, i) => {
    // Die Triebe stecken im Laub und sind erst ganz nah zu erahnen
    if (HI) limb(b, V(0, -0.02, 0), c, 0.012, 0.005, wood, 3);
    const share = i === 0 ? 2 : 1;
    foliage(b, leafRandom(seed, i), 'macchia', c, s, s * 0.85, s, leafGreen, (HI ? 26 : 8) * share, HI ? s * 0.42 : s * 0.68, hub);
  });
  return b.geometry();
}

/** Kleiner Nahzoom-Strauch (bis zu 2600 Stück): wenige Blattflächen. */
function shrub(seed) {
  const random = rng(seed);
  const b = new Builder();
  const green = new THREE.Color(1.55, 1.58, 1.4);
  const hub = V(0, -0.04, 0);
  // Flach und geschlossen auf dem Boden: lose Seitenbüschel sahen wie schwebende Blätter aus
  foliage(b, random, 'macchia', V(0, 0.05, 0), 0.11, 0.085, 0.11, green, 22, 0.066, hub);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + random();
    foliage(b, random, 'macchia', V(Math.cos(a) * 0.075, 0.025, Math.sin(a) * 0.075), 0.055, 0.045, 0.055, green, 6, 0.048, hub);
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
  // Von weitem nur ein paar Pixel groß: ein Viertel der Dreiecke reicht
  boulder(b, random, V(0, 0.018, 0), 0.075, 0.046, 0.062, new THREE.Color('#ffffff'), HI ? 1 : 0);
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

/** Blender-Felsen im Format der übrigen Modelle; null, solange sie nicht geladen sind. */
function blenderStone(kind, seed, hi, moss) {
  if (kind !== 'rock' && kind !== 'stone') return null;
  const name = `${kind === 'rock' ? 'group' : 'pebble'}${Math.round((seed - 101) / 37) % VARIANTS}`;
  const geo = rockGeometry(hi ? name : `${name}~lo`, { moss });
  if (!geo) return null;
  const count = geo.attributes.position.count;
  const uv = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) uv.set(SOLID, i * 2);
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('sway', new THREE.BufferAttribute(new Float32Array(count), 1));
  return geo;
}

const BUILDERS = { stone, rock, cypress, pine: umbrellaPine, olive, oak: broadleaf, fir, palm, poplar, bush, shrub, grass: grassTuft };

/** @typedef {keyof typeof BUILDERS} FloraKind */

const VARIANTS = 3;

/**
 * Mehrere Pflanzen als eine einzige Geometrie (feste Kulissen wie die Piratenbucht).
 * @param {Array<{ kind: FloraKind, seed: number, x: number, y: number, z: number, scale: number, tint?: THREE.Color }>} plants
 */
export function createFloraGroup(plants) {
  const merged = new Builder();
  for (const { kind, seed, x, y, z, scale, tint } of plants) {
    const geo = createFloraGeometry(kind, seed);
    geo.scale(scale, scale, scale).translate(x, y, z);
    if (tint) {
      const color = geo.attributes.color;
      for (let i = 0; i < color.count; i++) color.setXYZ(i, color.getX(i) * tint.r, color.getY(i) * tint.g, color.getZ(i) * tint.b);
    }
    for (const [list, name] of [[merged.p, 'position'], [merged.n, 'normal'], [merged.c, 'color'], [merged.uv, 'uv'], [merged.s, 'sway']]) {
      const array = geo.attributes[name].array;
      for (let i = 0; i < array.length; i++) list.push(array[i]);
    }
    geo.dispose();
  }
  return merged.geometry();
}

/**
 * Einzelnes Pflanzen-/Stein-Modell (für die Nahzoom-Ebenen).
 * @param {FloraKind} kind
 * @param {number} [seed]
 */
export function createFloraGeometry(kind, seed = 101, { hi = false, moss = false } = {}) {
  const loaded = blenderStone(kind, seed, hi, moss);
  if (loaded) return loaded;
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
    const mesh = new THREE.InstancedMesh(createFloraGeometry(kind, 101 + v * 37), material, items.length);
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
