// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Kleine, runde Modelle für den Nahzoom (Grasbüschel, Fisch, Möwe, Gischtsaum).
 * Deterministisch, ohne externe Assets.
 */

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function toGeometry(positions, normals, colors) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

/** Büschel aus gebogenen, spitz zulaufenden Halmen; Normalen nach oben (leuchtet wie der Boden). */
export function createGrassBladeTuft(seed = 7) {
  const random = rng(seed);
  const p = [];
  const n = [];
  const c = [];
  const push = (v, shade) => {
    p.push(v[0], v[1], v[2]);
    n.push(0, 1, 0);
    c.push(shade, shade, shade * 0.9);
  };
  const tri = (a, b, d, sa, sb, sd) => {
    push(a, sa), push(b, sb), push(d, sd);
    push(a, sa), push(d, sd), push(b, sb);
  };
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + random() * 0.9;
    const d = 0.006 + random() * 0.05;
    const bx = Math.cos(a) * d;
    const bz = Math.sin(a) * d;
    const sx = -Math.sin(a) * 0.0065;
    const sz = Math.cos(a) * 0.0065;
    const h = 0.05 + random() * 0.06;
    const lean = 0.025 + random() * 0.05;
    // Bogen: unten steil, oben nach außen geneigt
    const mid = [bx + Math.cos(a) * lean * 0.3, h * 0.72, bz + Math.sin(a) * lean * 0.3];
    const tip = [bx + Math.cos(a) * lean, h * (0.86 + random() * 0.14), bz + Math.sin(a) * lean];
    const l = [bx - sx, 0, bz - sz];
    const r = [bx + sx, 0, bz + sz];
    const ml = [mid[0] - sx * 0.7, mid[1], mid[2] - sz * 0.7];
    const mr = [mid[0] + sx * 0.7, mid[1], mid[2] + sz * 0.7];
    tri(l, r, ml, 0.9, 0.9, 1.12);
    tri(ml, r, mr, 1.12, 0.9, 1.12);
    tri(ml, mr, tip, 1.12, 1.12, 1.3);
  }
  return toGeometry(p, n, c);
}

/** Macchia-Strauch: mehrere weiche, runde Laubkuppeln, unten dunkler als oben. Farbe kommt aus der Instanz. */
export function createShrub(seed = 23) {
  const random = rng(seed);
  const lists = { p: [], n: [], c: [] };
  // Viele kleine Laubbüschel auf einer flachen Kuppel ergeben eine lebendige, runde Silhouette
  const clumps = [[0, 0.045, 0, 0.095]];
  for (let i = 0; i < 16; i++) {
    const a = i * 2.4 + random() * 0.5;
    const t = (i + 0.5) / 16;
    const d = 0.155 * Math.sqrt(t);
    const s = 0.036 + random() * 0.028;
    clumps.push([Math.cos(a) * d, 0.035 + (1 - t) * 0.1 + random() * 0.03, Math.sin(a) * d, s]);
  }
  for (const [x, y, z, r] of clumps) {
    const ball = new THREE.SphereGeometry(r, 7, 5);
    ball.scale(1, 0.85, 1);
    ball.translate(x, y, z);
    const tone = 0.86 + random() * 0.28;
    append(lists, ball, (vx, vy, vz, out) => {
      const light = (0.72 + Math.max(0, Math.min(1, (vy - y) / r + 0.5)) * 0.55) * tone;
      out.setRGB(light, light, light * 0.94);
    });
  }
  return toGeometry(lists.p, lists.n, lists.c);
}

/** Hängt eine (nicht-indizierte Kopie einer) Geometrie mit Farbverlauf an die Listen an. */
function append(lists, geometry, colorAt) {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const color = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    lists.p.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    lists.n.push(nor.getX(i), nor.getY(i), nor.getZ(i));
    colorAt(pos.getX(i), pos.getY(i), pos.getZ(i), color);
    lists.c.push(color.r, color.g, color.b);
  }
  if (geo !== geometry) geo.dispose();
  geometry.dispose();
}

/** Flache Flosse bzw. Flügelfläche aus einem Fächer, von beiden Seiten sichtbar. */
function fan(lists, points, normal, colorAt) {
  const color = new THREE.Color();
  const push = (v) => {
    lists.p.push(...v);
    lists.n.push(...normal);
    colorAt(v[0], v[1], v[2], color);
    lists.c.push(color.r, color.g, color.b);
  };
  for (let i = 1; i < points.length - 1; i++) {
    push(points[0]), push(points[i]), push(points[i + 1]);
    push(points[0]), push(points[i + 1]), push(points[i]);
  }
}

/** Silbrig-blauer Mittelmeerfisch, Kopf in +x, Länge ca. 1. */
export function createFish() {
  const lists = { p: [], n: [], c: [] };
  const back = new THREE.Color('#1f5578');
  const belly = new THREE.Color('#bfe0ee');
  const shade = (x, y, z, out) => out.copy(belly).lerp(back, Math.max(0, Math.min(1, 1 - Math.abs(z) / 0.12)));
  const body = new THREE.SphereGeometry(0.5, 10, 6);
  body.scale(0.85, 0.22, 0.26);
  body.translate(0.06, 0, 0);
  append(lists, body, shade);
  const up = [0, 1, 0];
  fan(lists, [[-0.3, 0, 0], [-0.52, 0, 0.14], [-0.46, 0, 0.03], [-0.44, 0, 0], [-0.46, 0, -0.03], [-0.52, 0, -0.14]], up, shade);
  fan(lists, [[0.14, -0.02, 0.1], [0.0, -0.02, 0.21], [0.02, -0.02, 0.09]], up, shade);
  fan(lists, [[0.14, -0.02, -0.1], [0.02, -0.02, -0.09], [0.0, -0.02, -0.21]], up, shade);
  return toGeometry(lists.p, lists.n, lists.c);
}

/** Möwe mit geschwungenen, runden Schwingen (Kopf in +x, Spannweite ca. 1). */
export function createGull() {
  const lists = { p: [], n: [], c: [] };
  const white = new THREE.Color('#f1efe8');
  const grey = new THREE.Color('#9aa3a8');
  const dark = new THREE.Color('#2f3336');
  const body = new THREE.SphereGeometry(0.5, 10, 6);
  body.scale(0.42, 0.13, 0.13);
  append(lists, body, (x, y, z, out) => out.copy(white));
  const wing = (x, y, z, out) => {
    const t = Math.abs(z) * 2;
    return t > 0.82 ? out.copy(dark) : out.copy(white).lerp(grey, Math.min(1, t * 1.4));
  };
  for (const s of [1, -1]) {
    fan(lists, [[0.08, 0, 0], [0.11, 0.02, 0.2 * s], [0.05, 0.02, 0.38 * s], [-0.07, 0.01, 0.5 * s],
      [-0.08, 0.01, 0.4 * s], [-0.07, 0.01, 0.22 * s], [-0.09, 0, 0]], [0, 1, 0], wing);
  }
  fan(lists, [[-0.16, 0, 0], [-0.3, 0, 0.07], [-0.32, 0, 0], [-0.3, 0, -0.07]], [0, 1, 0], (x, y, z, out) => out.copy(white));
  return toGeometry(lists.p, lists.n, lists.c);
}

/** Unregelmäßiger, weich auslaufender Gischtring (Radius ca. 1) für Felsen im Wasser. */
export function createFoamRing(seed = 11) {
  const random = rng(seed);
  const segments = 18;
  const radii = [0.55, 0.85, 1.3];
  const alphas = [0.75, 0.55, 0];
  const wobble = Array.from({ length: segments }, () => 0.82 + random() * 0.36);
  const p = [];
  const c = [];
  const push = (ring, k) => {
    const a = (k / segments) * Math.PI * 2;
    const r = radii[ring] * wobble[k % segments];
    p.push(Math.cos(a) * r, 0, Math.sin(a) * r);
    c.push(1, 1, 1, alphas[ring]);
  };
  for (let ring = 0; ring < 2; ring++) {
    for (let k = 0; k < segments; k++) {
      push(ring, k), push(ring + 1, k + 1), push(ring + 1, k);
      push(ring, k), push(ring, k + 1), push(ring + 1, k + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(c, 4));
  return geo;
}
