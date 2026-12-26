// @ts-check

/**
 * Piratenversteck in einer natürlichen Kerbe der Küste: `carveCove` formt nur das sichtbare Gelände
 * zur Bucht (Brandung und Flachwasser folgen von selbst), darauf liegen flache Uferfelsen, Steg,
 * Zelte, Feuerstelle, Bewuchs und Wimpel. Rein optisch, die Spiellogik kennt weiterhin die alte Küste.
 *
 * Koordinaten relativ zur Start-Kachel (offenes Wasser vor der Einfahrt, Land im Westen).
 */

import { createFloraGroup } from './floraModels.js';
import { rockGeometry } from './rockModels.js';
import * as THREE from '../../vendor/three/three.module.min.js';
import { HarborGeometry, jitter } from './harborGeometry.js';
import { applyWind } from './windCloth.js';
import { merge } from '../units/shipParts.js';

/**
 * Neue Höhen je Gelände-Ecke, Schlüssel "Spalte,Zeile" relativ zur Start-Kachel
 * (Ecke 0,0 liegt eine halbe Kachel nordwestlich ihrer Mitte).
 */
const CARVE = new Map([
  // Wasserbecken
  ['0,0', -0.45], ['0,1', -0.45], ['-1,0', -0.45], ['-1,1', -0.45],
  // Strand hinten und an den Seiten
  ['-2,0', 0.34], ['-2,1', 0.34], ['-1,-1', 0.3], ['-1,2', 0.3], ['-2,2', 0.42],
  // Steilwand dahinter etwas zurückgenommen
  ['-3,0', 1.15], ['-3,1', 1.15],
]);

/** Liegt hinter dem Lager in Wahrheit Wasser, entsteht eine flache Felsinsel statt eines Lochs. */
const ISLET = new Map([
  ['-3,-1', 0.2], ['-3,0', 0.42], ['-3,1', 0.34], ['-3,2', 0.18],
  ['-2,-1', 0.32], ['-2,0', 0.4], ['-2,1', 0.36], ['-2,2', 0.3],
  ['-1,-1', 0.22], ['-1,0', 0.06], ['-1,1', 0.06], ['-1,2', 0.2],
]);

/**
 * Dreht einen lokalen Offset `(lx, lz)` (Referenz: Land im Westen, Meer im Osten)
 * in die Welt-Offsets der tatsächlichen Küstenrichtung (`'W' | 'S' | 'E' | 'N'`).
 * @param {{ x: number, z: number, coastDir?: string } | null | undefined} cove
 * @param {number} lx
 * @param {number} lz
 * @returns {[number, number]}
 */
export function coveLocalToWorld(cove, lx, lz) {
  if (!cove) return [lx, lz];
  switch (cove.coastDir) {
    case 'S':
      return [cove.x + lz, cove.z - lx];
    case 'E':
      return [cove.x - lx, cove.z - lz];
    case 'N':
      return [cove.x - lz, cove.z + lx];
    default:
      return [cove.x + lx, cove.z + lz];
  }
}

/**
 * Inverse Drehung: Welt-Offset `(dx, dz)` zurück in lokale Bucht-Koordinaten `(lx, lz)`.
 * @param {string | undefined} coastDir
 * @param {number} dx
 * @param {number} dz
 * @returns {[number, number]}
 */
function worldOffsetToLocal(coastDir, dx, dz) {
  switch (coastDir) {
    case 'S':
      return [-dz, dx];
    case 'E':
      return [-dx, -dz];
    case 'N':
      return [dz, -dx];
    default:
      return [dx, dz];
  }
}

/**
 * @param {{ col: number, row: number, coastDir?: string } | null | undefined} cove
 * @param {number} ix
 * @param {number} iz
 * @param {number} y ursprüngliche Höhe
 * @param {(ix: number, iz: number) => number} heightAt ursprüngliche Höhe anderer Ecken
 */
export function carveCove(cove, ix, iz, y, heightAt) {
  if (!cove) return y;
  const vx = ix - (cove.col + 0.5);
  const vz = iz - (cove.row + 0.5);
  const [lx, lz] = worldOffsetToLocal(cove.coastDir, vx, vz);
  const key = `${Math.round(lx + 0.5)},${Math.round(lz + 0.5)}`;
  if (!CARVE.has(key) && !ISLET.has(key)) return y;
  const [bx, bz] = coveLocalToWorld(cove, -2, 0);
  const [ox, oz] = coveLocalToWorld(cove, 0, 0);
  const back = heightAt(Math.round(cove.col + 0.5 + bx - ox), Math.round(cove.row + 0.5 + bz - oz));
  if (back > 0.2) return CARVE.get(key) ?? y;
  return Math.max(y, ISLET.get(key) ?? y);
}

/** Liegt der Weltpunkt im Lager (dort wächst keine Landschafts-Vegetation)? */
export function isInCove(cove, x, z) {
  if (!cove) return false;
  const [lx, lz] = worldOffsetToLocal(cove.coastDir, x - cove.x, z - cove.z);
  return Math.hypot((lx + 1.9) / 1.3, lz / 1.6) < 1;
}

const SAND = new THREE.Color('#d9c496');
const SHORE_ROCK = new THREE.Color('#9a8a6c');

/** Sandboden in der Bucht, warmer Fels an ihren Flanken. */
export function coveGroundColor(cove, x, z, y, color) {
  if (!cove) return;
  // Die Felsinsel liegt auf Meereskacheln: was aus dem Wasser ragt, darf nicht Meeresgrund-blau sein
  const [lx, lz] = worldOffsetToLocal(cove.coastDir, x - cove.x, z - cove.z);
  const dry = y > 0.02 && color.b > color.r && Math.hypot((lx + 1.8) / 2.4, lz / 2.8) < 1;
  if (!dry && !isInCove(cove, x, z)) return;
  color.copy(SAND).lerp(SHORE_ROCK, THREE.MathUtils.smoothstep(y, 0.3, 0.75));
}

/**
 * Flache Uferfelsen: [x, z, Radius x, Höhe, Radius z]. Keiner ragt östlich über x = −0.2,
 * damit vorbeifahrende Schiffe frei bleiben.
 */
const ROCKS = [
  // Nördliche Landzunge
  [-0.8, -1.35, 0.42, 0.42, 0.34], [-0.48, -1.62, 0.26, 0.24, 0.24], [-1.4, -1.45, 0.36, 0.5, 0.36],
  [-0.4, -1.02, 0.13, 0.11, 0.12],
  // Südliche Landzunge
  [-0.85, 1.4, 0.4, 0.34, 0.34], [-0.52, 1.72, 0.27, 0.22, 0.25], [-1.45, 1.5, 0.34, 0.44, 0.38],
  [-0.38, 1.08, 0.12, 0.1, 0.12],
  // Rückwand
  [-3.25, -0.9, 0.22, 0.26, 0.26], [-3.4, 0.25, 0.24, 0.3, 0.28],
  // Klippen am Wasser
  [-0.3, -1.3, 0.1, 0.09, 0.11], [-1.05, -0.98, 0.15, 0.14, 0.13], [-1.1, 1.05, 0.17, 0.16, 0.14],
];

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
};

function rockTint(y, up, x, z, out) {
  const band = lump(y * 4.6, y * 6.5, x * 0.4 + z * 0.3, 4.2) * 1.3;
  out.copy(C.stone).lerp(band > 0 ? C.light : C.warm, Math.min(1, Math.abs(band)));
  const green = THREE.MathUtils.smoothstep(up + lump(x * 2, y, z * 2, 9) * 0.22, 0.8, 0.98);
  if (green > 0 && y > 0.3) out.lerp(lump(x * 3, 0, z * 3, 2) > 0 ? C.grass : C.moss, green);
  out.lerp(C.wet, 1 - THREE.MathUtils.smoothstep(y, 0.06, 0.2));
}

/** Kantiger Blender-Fels in den Farben der Bucht; null, solange er nicht geladen ist. */
function rockBlock(x, y, z, rx, ry, rz, i) {
  const geo = rockGeometry(`block${i % 4}`);
  if (!geo) return null;
  geo.rotateY(i % 2 ? Math.PI : 0).scale(rx, ry, rz).translate(x, y, z);
  geo.computeVertexNormals();
  const p = geo.attributes.position;
  const n = geo.attributes.normal;
  const colors = geo.attributes.color;
  const color = new THREE.Color();
  for (let v = 0; v < p.count; v++) {
    // Weniger Grün: die ebenen Deckflächen würden sonst ganz zuwachsen
    rockTint(p.getY(v), n.getY(v) * 0.86, p.getX(v), p.getZ(v), color);
    colors.setXYZ(v, color.r * colors.getX(v) * 1.2, color.g * colors.getY(v) * 1.2, color.b * colors.getZ(v) * 1.2);
  }
  return geo;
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

/** Büsche und Schirmpinien der Bucht (gleiche Modelle wie auf der Karte). */
function buildPlants(ground) {
  const tint = new THREE.Color('#5f7a38');
  const plants = BUSHES.map(([x, z, r], i) => ({ kind: 'bush', seed: 101 + (i % 3) * 37, x, z, y: ground(x, z) - 0.01, scale: r * 4.6, tint }));
  for (const [x, z, scale, seed] of PINES) plants.push({ kind: 'pine', seed, x, z, y: ground(x, z) - 0.02, scale, tint: null });
  return createFloraGroup(/** @type {any} */ (plants));
}

const BUSHES = [
  [-1.05, -1.7, 0.17], [-1.75, -1.25, 0.14], [-1.1, 1.75, 0.16], [-1.9, 1.45, 0.13],
  [-3.45, -0.4, 0.19], [-3.3, 1.1, 0.15], [-3.2, -1.2, 0.14], [-0.75, -1.3, 0.09],
];
/** x, z, Größe, Formvariante */
const PINES = [[-1.9, -1.6, 0.6, 101], [-3.35, 0.9, 0.66, 138], [-1.95, 1.75, 0.5, 175]];

/** @param {(x: number, z: number) => number} ground Geländehöhe relativ zum Wasserspiegel */
function buildCamp(ground) {
  const g = new HarborGeometry(0, 0);
  /** @type {THREE.BufferGeometry[]} */
  const round = [];

  ROCKS.forEach(([x, z, rx, h, rz], i) => {
    const base = ground(x, z);
    const block = rockBlock(x, base + h * 0.14, z, rx, h * 0.66, rz, i);
    if (block) {
      round.push(block);
      return;
    }
    round.push(blob(x, base + h * 0.2, z, rx, h * 0.6, rz, i * 2.7 + 1, 0.23, h > 0.35 ? 0.17 : 0, rockTint));
  });

  // Schlichter Holzsteg vom Strand in die Bucht
  for (let i = 0; i < 11; i++) {
    const x = -2.12 + i * 0.1;
    g.stone(x, 0.12, 0.22, 0.088, 0.032, 0.3 + jitter(i, 8) * 0.03, (jitter(i, 9) - 0.5) * 0.08, '#b88a58');
  }
  for (const x of [-1.78, -1.45, -1.13]) {
    for (const z of [0.07, 0.37]) {
      g.lathe(x, z, [[0.026, -0.3, '#4a3422'], [0.024, 0.2, '#5c412a'], [0.012, 0.22, '#6d4e32']], 7);
    }
  }

  tent(g, -2.42, ground(-2.42, -0.55), -0.55, 0.46, 0.36, 0.29, 0.35, '#b0432f');
  tent(g, -2.45, ground(-2.45, 0.8), 0.8, 0.4, 0.33, 0.26, -0.3, '#d8c398');

  // Feuerstelle
  const fire = ground(FIRE_X, FIRE_Z);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    g.stone(FIRE_X + Math.cos(a) * 0.1, fire, FIRE_Z + Math.sin(a) * 0.1, 0.055, 0.045, 0.05, -a, '#77706a');
  }
  g.stone(FIRE_X, fire + 0.02, FIRE_Z, 0.15, 0.022, 0.028, 0.6, '#3a271a');
  g.stone(FIRE_X, fire + 0.026, FIRE_Z, 0.15, 0.022, 0.028, -0.7, '#2e1f15');

  // Beute: Fässer und Kisten
  for (const [x, z] of [[-2.0, -0.82], [-1.87, -0.9], [-2.3, 0.45]]) {
    const y = ground(x, z);
    g.lathe(x, z, [[0.042, y, '#5a3b24'], [0.056, y + 0.06, '#7a5232'], [0.042, y + 0.13, '#5a3b24']], 9);
  }
  g.stone(-1.9, ground(-1.9, 0.98), 0.98, 0.13, 0.1, 0.11, 0.4, '#8a6a44');

  // Wimpelmast auf der nördlichen Landzunge
  const mast = ground(MAST_X, MAST_Z);
  g.lathe(MAST_X, MAST_Z, [[0.028, mast, '#4a3422'], [0.018, mast + 1.35, '#6d4e32'], [0.03, mast + 1.38, '#c9a24a']], 7);

  return merge([g.build(), ...round]);
}

const FIRE_X = -2.3;
const FIRE_Z = -0.2;
const MAST_X = -1.4;
const MAST_Z = -1.45;

/**
 * @param {{ value: number }} time Simulationszeit (Wimpel steht bei Pause)
 * @param {(x: number, z: number) => number} ground Geländehöhe relativ zum Wasserspiegel
 */
export function createPirateCove(time, ground, foliage) {
  const group = new THREE.Group();
  group.name = 'PirateCove';

  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, side: THREE.DoubleSide });
  const camp = new THREE.Mesh(buildCamp(ground), material);
  camp.castShadow = true;
  camp.receiveShadow = true;

  const plants = new THREE.Mesh(buildPlants(ground), foliage);
  plants.castShadow = true;

  const flameMaterial = new THREE.MeshBasicMaterial({ color: '#ffa630' });
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.13, 7).translate(0, 0.065, 0), flameMaterial);
  flame.position.set(FIRE_X, ground(FIRE_X, FIRE_Z) + 0.02, FIRE_Z);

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
  flag.position.set(MAST_X + 0.01, ground(MAST_X, MAST_Z) + 1.18, MAST_Z);
  // Kein Schatten: Der Wind bewegt das Tuch nur im Shader, die gepufferte Schattenkarte bliebe stehen

  group.add(camp, plants, flame, flag);

  return {
    group,
    /** Nach dem Laden der Blender-Felsen neu zusammensetzen. */
    refreshStones() {
      camp.geometry.dispose();
      camp.geometry = buildCamp(ground);
    },
    /** Materialien, die der Kriegsnebel abdunkeln muss. */
    fogMaterials: [material],
    /** @param {number} t Simulationszeit */
    update(t) {
      flame.scale.set(1, 0.85 + Math.sin(t * 9.0) * 0.12 + Math.sin(t * 14.3) * 0.08, 1);
    },
    dispose() {
      // Das Pflanzen-Material gehört der Karte, nur die Geometrie freigeben
      plants.geometry.dispose();
      for (const mesh of [camp, flame, flag]) {
        mesh.geometry.dispose();
        /** @type {THREE.Material} */ (mesh.material).dispose();
      }
    },
  };
}
