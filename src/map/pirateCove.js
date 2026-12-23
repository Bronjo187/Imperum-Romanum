// @ts-check

/**
 * Piratenversteck: runde, abgestufte Felsen um eine kleine Bucht mit Strand, Holzsteg, Zelten,
 * Feuerstelle, Bewuchs, Wimpel und Brandungssaum. Rein optisch.
 *
 * Die Start-Kachel der Piraten (Ursprung der Gruppe) bleibt offenes Wasser vor der Buchtöffnung
 * (nach Osten); westlich wächst die Bucht an Sardiniens Ostküste an. `coveKeepOut` führt Schiffe außen herum.
 */

import * as THREE from '../../vendor/three/three.module.min.js';
import { HarborGeometry, jitter } from './harborGeometry.js';
import { applyWind } from './windCloth.js';
import { merge } from '../units/shipParts.js';

/** Mitte der Bucht relativ zur Start-Kachel. */
const ISLE_X = -1.6;
const ISLE_Z = -0.35;

/**
 * Schiebt die Darstellung eines Schiffs nach Osten aus der Halbinsel heraus (stetig; im Westen
 * liegt Sardinien, dorthin gibt es kein Ausweichen). Die Spiellogik bleibt unberührt.
 *
 * @param {{ x: number, z: number }} cove Weltposition der Start-Kachel
 * @param {number} x
 * @param {number} z
 * @param {number} scale aktueller Schiffsmaßstab
 * @param {{ x: number, z: number }} out
 */
export function coveKeepOut(cove, x, z, scale, out) {
  out.x = x;
  out.z = z;
  const cx = cove.x + ISLE_X;
  const dz = Math.abs(z - (cove.z + ISLE_Z));
  if (dz >= 3.4 || x < cx - 4) return out;
  // Vor der Buchteinfahrt liegt das Schiff genau auf seiner Kachel; große Schiffe halten sonst mehr Abstand
  const reach = -ISLE_X + (0.4 + Math.max(0, scale - 0.46) * 1.3) * THREE.MathUtils.smoothstep(dz, 0.5, 1.2);
  const edge = cx + THREE.MathUtils.lerp(reach, -4, THREE.MathUtils.smoothstep(dz, 2.3, 3.4));
  if (x < edge) out.x = edge;
  return out;
}

/** Felsen: [x, z, Radius x, Höhe, Radius z] relativ zur Inselmitte. Hinten hoch, vorn niedrig. */
const ROCKS = [
  [-1.45, -0.15, 0.62, 1.3, 0.72],
  [-1.05, -0.95, 0.68, 1.55, 0.58],
  [-0.3, -1.3, 0.62, 1.0, 0.5],
  [0.4, -1.22, 0.48, 0.66, 0.44],
  [0.86, -0.98, 0.3, 0.36, 0.3],
  [-1.3, 0.68, 0.56, 0.82, 0.54],
  [-0.66, 1.18, 0.56, 0.52, 0.46],
  [0.08, 1.3, 0.44, 0.38, 0.38],
  [0.6, 1.18, 0.28, 0.25, 0.26],
  [-1.82, -0.78, 0.36, 0.5, 0.38],
  [-1.78, 0.34, 0.34, 0.38, 0.34],
  [-0.62, -1.02, 0.4, 0.62, 0.36],
  [-1.45, -1.5, 0.2, 0.2, 0.2],
  [1.02, 1.42, 0.14, 0.14, 0.13],
  [-2.15, 0.85, 0.17, 0.16, 0.16],
  // Felsenhals, mit dem die Bucht an Sardiniens Küste hängt
  [-2.2, -0.45, 0.66, 1.15, 0.7],
  [-2.3, 0.5, 0.62, 0.95, 0.66],
  [-2.0, -1.2, 0.52, 0.8, 0.46],
  [-1.95, 1.2, 0.48, 0.6, 0.44],
  [-2.8, 0.0, 0.6, 1.1, 0.85],
];

/** Sandflächen: [x, z, Radius x, Radius z, Höhe] */
const SANDS = [
  [-0.72, -0.05, 0.72, 0.95, 0.17],
  [-0.2, -0.78, 0.55, 0.36, 0.13],
  [-0.3, 0.78, 0.52, 0.34, 0.12],
];

const WATER_Y = 0;
/** Gemeinsamer Höhenfaktor der Felsen samt allem, was darauf steht. */
const TALL = 0.74;

/** Weiches, nahtloses Formrauschen −1..1. */
function lump(x, y, z, seed) {
  return (
    Math.sin(x * 2.3 + seed) * Math.sin(y * 2.9 + seed * 1.7) * 0.6 +
    Math.sin(z * 3.1 + x * 1.9 + seed * 0.6) * 0.4 +
    Math.sin(x * 5.3 - z * 4.7 + y * 3.9 + seed * 2.3) * 0.22
  );
}

/**
 * Rund verwitterter Körper mit weichen Normalen; `tint` färbt je Ecke.
 * @param {(y: number, up: number, x: number, z: number, out: THREE.Color) => void} tint
 */
function blob(x, y, z, rx, ry, rz, seed, roughness, ledge, tint) {
  const geo = new THREE.IcosahedronGeometry(1, 4);
  geo.deleteAttribute('uv');
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const vx = p.getX(i);
    const vy = p.getY(i);
    const vz = p.getZ(i);
    const k = 1 + lump(vx, vy, vz, seed) * roughness;
    let h = vy * ry * k;
    // Gesteinsbänke: Höhen leicht auf Stufen ziehen
    if (ledge > 0) h += (Math.round(h / ledge) * ledge - h) * 0.75;
    p.setXYZ(i, x + vx * rx * k, y + h, z + vz * rz * k);
  }
  // Gleiche Orte teilen sich eine Normale, damit die Rundung weich bleibt
  geo.computeVertexNormals();
  const n = geo.attributes.normal;
  const sums = new Map();
  const keys = [];
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    keys.push(key);
    const s = sums.get(key) || [0, 0, 0];
    s[0] += n.getX(i);
    s[1] += n.getY(i);
    s[2] += n.getZ(i);
    sums.set(key, s);
  }
  const colors = new Float32Array(p.count * 3);
  const color = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const s = sums.get(keys[i]);
    const len = Math.hypot(s[0], s[1], s[2]) || 1;
    // Halb weich: Kanten der Bänke bleiben lesbar
    const nx = n.getX(i) * 0.55 + (s[0] / len) * 0.45;
    const ny = n.getY(i) * 0.55 + (s[1] / len) * 0.45;
    const nz = n.getZ(i) * 0.55 + (s[2] / len) * 0.45;
    n.setXYZ(i, nx, ny, nz);
    tint(p.getY(i), s[1] / len, p.getX(i), p.getZ(i), color);
    color.toArray(colors, i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

const C = {
  wet: new THREE.Color('#4a453c'),
  stone: new THREE.Color('#9a8a70'),
  light: new THREE.Color('#bfae8c'),
  warm: new THREE.Color('#8e7356'),
  moss: new THREE.Color('#5f7f35'),
  grass: new THREE.Color('#86a046'),
  leaf: new THREE.Color('#3f6b30'),
  leafLight: new THREE.Color('#6b9140'),
};

function rockTint(y, up, x, z, out) {
  const band = lump(y * 4.6, y * 6.5, x * 0.4 + z * 0.3, 4.2) * 1.3;
  out.copy(C.stone).lerp(band > 0 ? C.light : C.warm, Math.min(1, Math.abs(band)));
  const green = THREE.MathUtils.smoothstep(up + lump(x * 2, y, z * 2, 9) * 0.22, 0.62, 0.86);
  if (green > 0 && y > 0.3) out.lerp(lump(x * 3, 0, z * 3, 2) > 0 ? C.grass : C.moss, green);
  out.lerp(C.wet, 1 - THREE.MathUtils.smoothstep(y, 0.06, 0.2));
}

function leafTint(y, up, x, z, out) {
  out.copy(C.leaf).lerp(C.leafLight, THREE.MathUtils.clamp(up * 0.7 + lump(x * 6, y * 6, z * 6, 1) * 0.3, 0, 1));
}

/** Flacher, unregelmäßiger Sandrücken mit nassem Rand. */
function sandPatch(g, x, z, rx, rz, height, seed) {
  const n = 22;
  const ring = (t, y) =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2;
      const k = t * (1 + lump(Math.cos(a), Math.sin(a), 0.3, seed) * 0.14);
      return [x + Math.cos(a) * rx * k, y, z + Math.sin(a) * rz * k];
    });
  const rings = [ring(1.12, -0.12), ring(1, WATER_Y + 0.04), ring(0.82, height * 0.85), ring(0.45, height)];
  const tones = ['#8d7a55', '#c2a876', '#dcc592'];
  for (let k = 0; k < rings.length - 1; k++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      g.quad(rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i], g.shade(tones[k], 0.05));
    }
  }
  const top = rings[rings.length - 1];
  for (let i = 0; i < n; i++) g.tri([x, height, z], top[i], top[(i + 1) % n], g.shade(tones[2], 0.05));
}

/** Zelt aus zwei Stoffbahnen; `rot` dreht den First. */
function tent(g, x, y, z, length, width, height, rot, cloth) {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const at = (u, v, h) => [x + c * u - s * v, y + h, z + s * u + c * v];
  const l = length / 2;
  const w = width / 2;
  for (const side of [-1, 1]) {
    g.quad(at(-l, side * w, 0), at(l, side * w, 0), at(l, 0, height), at(-l, 0, height), g.shade(cloth, 0.12));
  }
  g.tri(at(-l, -w, 0), at(-l, 0, height), at(-l, w, 0), '#5a4330');
  g.tri(at(l, -w, 0), at(l, 0, height), at(l, -w * 0.25, 0), g.shade(cloth, 0.3));
  g.tri(at(l, w, 0), at(l, 0, height), at(l, w * 0.25, 0), g.shade(cloth, 0.3));
  g.tri(at(l - 0.02, -w * 0.25, 0), at(l - 0.02, 0, height), at(l - 0.02, w * 0.25, 0), '#231a14');
}

/** Schirmkiefer: gebeugter Stamm mit flachen, runden Kronen. */
function pine(g, parts, x, y, z, height, lean, seed) {
  const steps = 4;
  let px = x;
  for (let i = 0; i < steps; i++) {
    const h0 = y + (height * i) / steps;
    g.lathe(px, z, [[0.045 - i * 0.006, h0, '#6a4a30'], [0.039 - i * 0.006, h0 + height / steps, '#6a4a30']], 6);
    px += (lean * (i + 1)) / 10;
  }
  const top = y + height;
  parts.push(blob(px, top, z, 0.25, 0.085, 0.23, seed, 0.22, 0, leafTint));
  parts.push(blob(px - 0.15, top - 0.06, z + 0.09, 0.15, 0.06, 0.14, seed + 3, 0.22, 0, leafTint));
  parts.push(blob(px + 0.13, top + 0.05, z - 0.08, 0.14, 0.055, 0.13, seed + 6, 0.22, 0, leafTint));
}

function buildIsland() {
  // Gebaut relativ zur Inselmitte, ausgegeben relativ zur Start-Kachel
  const g = new HarborGeometry(-ISLE_X, -ISLE_Z);
  /** @type {THREE.BufferGeometry[]} */
  const round = [];

  for (let i = 0; i < ROCKS.length; i++) {
    const [x, z, rx, full, rz] = ROCKS[i];
    const h = full * TALL;
    round.push(blob(x, h * 0.3, z, rx, h * 0.7, rz, i * 2.7 + 1, 0.23, full > 0.45 ? 0.19 : 0, rockTint));
    if (full > 0.45) {
      // Vorgelagerte Schulter als zweite Stufe
      const out = Math.hypot(x, z) || 1;
      const sx = x + (x / out) * rx * 0.62 + (jitter(i, 1) - 0.5) * 0.3;
      const sz = z + (z / out) * rz * 0.62 + (jitter(i, 2) - 0.5) * 0.3;
      round.push(blob(sx, h * 0.1, sz, rx * 0.56, h * 0.34, rz * 0.56, i * 5.1, 0.2, 0.14, rockTint));
    }
    if (full > 0.6) {
      const tx = x + (jitter(i, 3) - 0.5) * rx * 0.5;
      round.push(blob(tx, h * 0.9, z, rx * 0.52, h * 0.2, rz * 0.5, i * 3.3, 0.2, 0.12, rockTint));
    }
  }

  SANDS.forEach(([x, z, rx, rz, h], i) => sandPatch(g, x, z, rx, rz, h - i * 0.006, i * 4 + 2));

  // Büsche auf den Schultern und am Strandrand
  const bushes = [
    [-1.2, -0.48, 0.19], [-0.86, -0.82, 0.15], [-0.34, -1.06, 0.13], [-1.18, 0.82, 0.17],
    [-0.8, 0.98, 0.12], [-1.62, 0.1, 0.16], [0.38, -1.05, 0.11], [-1.6, -1.05, 0.13],
    [-0.05, 1.2, 0.09], [-1.28, 0.28, 0.14],
  ];
  const tops = [0.68, 0.98, 0.86, 0.68, 0.48, 0.7, 0.62, 0.5, 0.36, 0.4];
  bushes.forEach(([x, z, r], i) => round.push(blob(x, tops[i] * TALL, z, r, r * 0.7, r, i * 1.9, 0.28, 0, leafTint)));
  pine(g, round, -1.4, 1.15 * TALL, -0.2, 0.6, 0.14, 11);
  pine(g, round, -0.55, 0.92 * TALL, -1.22, 0.5, -0.1, 23);
  pine(g, round, -1.28, 0.74 * TALL, 0.66, 0.46, -0.12, 37);
  for (let i = 0; i < 26; i++) {
    const x = -1.15 + jitter(i, 4) * 0.5;
    const z = -0.7 + jitter(i, 5) * 1.5;
    g.tri([x - 0.035, 0.14, z], [x + 0.035, 0.14, z], [x + (jitter(i, 6) - 0.5) * 0.08, 0.27, z], g.shade('#7d9a42', 0.3));
  }

  // Schlichter Holzsteg vom Strand in die Bucht
  for (let i = 0; i < 11; i++) {
    const x = -0.36 + i * 0.096;
    g.stone(x, 0.19, 0.24, 0.084, 0.032, 0.3 + jitter(i, 8) * 0.03, (jitter(i, 9) - 0.5) * 0.08, '#8a6440');
  }
  for (const x of [-0.04, 0.3, 0.63]) {
    for (const z of [0.09, 0.39]) {
      g.lathe(x, z, [[0.026, -0.2, '#4a3422'], [0.024, 0.27, '#5c412a'], [0.012, 0.29, '#6d4e32']], 7);
    }
  }

  tent(g, -0.6, 0.16, -0.42, 0.46, 0.36, 0.29, 0.35, '#b0432f');
  tent(g, -0.68, 0.15, 0.4, 0.4, 0.33, 0.26, -0.3, '#d8c398');

  // Feuerstelle
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    g.stone(-0.3 + Math.cos(a) * 0.1, 0.15, -0.08 + Math.sin(a) * 0.1, 0.055, 0.045, 0.05, -a, '#77706a');
  }
  g.stone(-0.3, 0.17, -0.08, 0.15, 0.022, 0.028, 0.6, '#3a271a');
  g.stone(-0.3, 0.176, -0.08, 0.15, 0.022, 0.028, -0.7, '#2e1f15');

  // Beute: Fässer, Kisten, ein Baumstamm zum Sitzen
  for (const [x, z] of [[-0.22, -0.56], [-0.11, -0.5], [-0.34, 0.55]]) {
    g.lathe(x, z, [[0.042, 0.13, '#5a3b24'], [0.056, 0.19, '#7a5232'], [0.042, 0.26, '#5a3b24']], 9);
  }
  g.stone(-0.66, 0.15, 0.6, 0.13, 0.1, 0.11, 0.4, '#8a6a44');
  g.stone(-0.56, 0.14, 0.68, 0.1, 0.08, 0.1, -0.2, '#75593a');
  g.stone(-0.5, 0.15, -0.05, 0.05, 0.05, 0.22, 0.3, '#66482c');

  // Wimpelmast auf dem höchsten Felsen
  g.lathe(-1.05, -0.95, [[0.028, 1.0, '#4a3422'], [0.018, 2.05, '#6d4e32'], [0.03, 2.08, '#c9a24a']], 7);

  const faceted = g.build();
  const geo = merge([faceted, ...round.map((b) => (b.translate(ISLE_X, 0, ISLE_Z), b))]);
  return geo;
}

/** Seichter, türkiser Saum und Brandungsschaum rund um Felsen und Strand (ein Gitter, keine Überlappung). */
function buildSurf() {
  const size = 6;
  const geo = new THREE.PlaneGeometry(size, size, 96, 96).rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  const colors = new Float32Array(p.count * 4);
  const shallow = new THREE.Color('#4fb3b0');
  const foam = new THREE.Color('#eef6f2');
  const color = new THREE.Color();
  const shapes = [...ROCKS.map(([x, z, rx, , rz]) => [x, z, rx, rz]), ...SANDS];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    let dist = 9;
    for (const [sx, sz, rx, rz] of shapes) {
      dist = Math.min(dist, (Math.hypot((x - sx) / rx, (z - sz) / rz) - 1) * Math.min(rx, rz));
    }
    const ragged = lump(x * 2.4, 0.5, z * 2.4, 3);
    const d = dist + ragged * 0.05;
    const line = 1 - THREE.MathUtils.smoothstep(d, 0.05, 0.17);
    // Zweite, gebrochene Wellenlinie etwas weiter draußen
    const second = Math.max(0, 1 - Math.abs(d - 0.3) / 0.07) * THREE.MathUtils.smoothstep(lump(x, 1, z, 7), -0.1, 0.5);
    const tint = 1 - THREE.MathUtils.smoothstep(d, 0.05, 0.75);
    const white = Math.min(1, line * (0.75 + ragged * 0.25) + second * 0.5);
    color.copy(shallow).lerp(foam, white);
    color.toArray(colors, i * 4);
    colors[i * 4 + 3] = Math.max(tint * 0.5, white * 0.85);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  geo.translate(ISLE_X, 0, ISLE_Z);
  return geo;
}

/**
 * @param {{ value: number }} time Simulationszeit (Wimpel steht bei Pause)
 */
export function createPirateCove(time) {
  const group = new THREE.Group();
  group.name = 'PirateCove';

  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, side: THREE.DoubleSide });
  const island = new THREE.Mesh(buildIsland(), material);
  island.castShadow = true;
  island.receiveShadow = true;

  const surfMaterial = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    color: '#cfdcda',
  });
  const surf = new THREE.Mesh(buildSurf(), surfMaterial);
  surf.position.y = 0.05;
  surf.renderOrder = 2;

  const flameMaterial = new THREE.MeshBasicMaterial({ color: '#ffa630' });
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.13, 7).translate(0, 0.065, 0), flameMaterial);
  flame.position.set(ISLE_X - 0.3, 0.17, ISLE_Z - 0.08);

  // Spitz zulaufender Wimpel mit dunklem Streifen
  const flagGeo = new THREE.PlaneGeometry(0.66, 0.3, 14, 3).translate(0.33, 0, 0);
  const fp = flagGeo.attributes.position;
  const flagColors = new Float32Array(fp.count * 3);
  const red = new THREE.Color('#9b1f1a');
  const dark = new THREE.Color('#231416');
  for (let i = 0; i < fp.count; i++) {
    (Math.abs(fp.getY(i)) < 0.06 ? dark : red).toArray(flagColors, i * 3);
    fp.setY(i, fp.getY(i) * (1 - (fp.getX(i) / 0.66) * 0.85));
  }
  flagGeo.setAttribute('color', new THREE.BufferAttribute(flagColors, 3));
  flagGeo.computeVertexNormals();
  const flagMaterial = applyWind(
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide }),
    time,
    { anchor: 'left', start: 0, size: 0.66, amplitude: 0.05 }
  );
  const flag = new THREE.Mesh(flagGeo, flagMaterial);
  flag.position.set(ISLE_X - 1.04, 1.88, ISLE_Z - 0.95);
  flag.castShadow = true;

  group.add(island, surf, flame, flag);

  return {
    group,
    /** Materialien, die der Kriegsnebel abdunkeln muss. */
    fogMaterials: [material, surfMaterial],
    /** @param {number} t Simulationszeit @param {number} waterOffset */
    update(t, waterOffset) {
      surf.position.y = 0.05 + waterOffset;
      surfMaterial.opacity = 0.9 + Math.sin(t * 1.15) * 0.1;
      flame.scale.set(1, 0.85 + Math.sin(t * 9.0) * 0.12 + Math.sin(t * 14.3) * 0.08, 1);
    },
    dispose() {
      for (const mesh of [island, surf, flame, flag]) {
        mesh.geometry.dispose();
        /** @type {THREE.Material} */ (mesh.material).dispose();
      }
    },
  };
}
