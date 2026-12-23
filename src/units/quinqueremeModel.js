// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { buildSail, merge, paint, rod, sheet, stem } from './shipParts.js';

/**
 * Quinquereme (schweres Großschiff): langer, flacher Holzrumpf mit ocker-roten Zierleisten, Auge,
 * mehrspitziger Rammsporn, drei nach außen gefächerte Riemenreihen, Schildwand, Seesoldaten mit
 * Speeren, gestreiftes Rahsegel, Artemon und eingerolltes Heck. Römische Schiffe tragen Scuta und
 * den Corvus (Enterbrücke mit Eisendorn), alle anderen Rundschilde und keinen Corvus.
 * Bug zeigt nach +Z, Wasserlinie bei y = 0.
 *
 * Geometrien und Material werden je Fraktion einmal gebaut und geteilt (6 Meshes pro Schiff).
 * Freigabe über `disposeQuinqueremeKits()`.
 */

const HALF_BEAM = 0.4;
const DECK_Y = 0.42;
const APOSTIS_X = 0.58;
const END_Z = 1.82;
const OARS_PER_ROW = 18;
const BRONZE = '#d29c45';
const CREAM = '#f3e4bb';
const IRON = '#41474f';
const ROPE = '#4a3620';
const ROMAN_RED = '#e0492e';

/** @type {Map<string, any>} */
const kits = new Map();

/** Halbe Rumpfbreite, Deckskante und Kiel an der Längsposition z. */
function section(z) {
  const a = Math.min(1, Math.abs(z) / END_Z);
  return {
    w: Math.max(0.025, HALF_BEAM * Math.pow(1 - Math.pow(a, 2.8), 0.7)),
    top: DECK_Y + (z > 0 ? 0.08 : 0.17) * a ** 4,
    keel: -0.12 + 0.17 * a ** 5,
  };
}

/** Punkt auf der Bordwand; u läuft vom Kiel (0) zur Deckskante (1). */
function skin(side, z, u, lift = 0) {
  const s = section(z);
  return [
    side * (s.w * Math.pow(Math.sin((u * Math.PI) / 2), 0.6) + lift),
    s.keel + (s.top - s.keel) * Math.pow(u, 1.3),
    z,
  ];
}

/** Ovaler Farbfleck, der sich an die Bordwand schmiegt (Auge, Riemenpforten). */
function patch(side, z, u, rz, ru, color, lift) {
  return sheet(3, 18, (t, c) => {
    const a = c * Math.PI * 2;
    return skin(side, z + Math.cos(a) * t * rz, u + Math.sin(a) * t * ru, lift);
  }, color);
}

/** Außenkante des Ruderkastens, läuft an den Enden zum Rumpf hin ein. */
function apostisX(z) {
  return APOSTIS_X - 0.15 * Math.max(0, (Math.abs(z) - 0.8) / 0.5) ** 2;
}

function ball(x, y, z, r, color, sx = 1, sy = 1, sz = 1) {
  const geo = new THREE.SphereGeometry(r, 8, 6);
  geo.scale(sx, sy, sz);
  geo.translate(x, y, z);
  return paint(geo, color);
}

function buildHull(parts, accent) {
  const zAt = (t) => -END_Z + t * 2 * END_Z;
  const bands = [
    [0, 0.24, '#3d2416'],
    [0.24, 0.38, '#5d3420'],
    [0.38, 0.44, CREAM],
    [0.44, 0.6, '#7a4527'],
    [0.6, 0.73, accent],
    [0.73, 0.76, '#2f1b0f'],
    [0.76, 0.86, '#8a5130'],
    [0.86, 0.9, CREAM],
    [0.9, 0.97, accent],
    [0.97, 1, '#c08c50'],
  ];
  for (const side of [-1, 1]) {
    for (const [u0, u1, color] of bands) {
      parts.push(sheet(40, 1, (t, c) => skin(side, zAt(side > 0 ? t : 1 - t), u0 + (u1 - u0) * c), color));
    }

    // Gemaltes Auge am Bug
    parts.push(patch(side, 1.46, 0.68, 0.22, 0.22, '#1d3b5c', 0.004));
    parts.push(patch(side, 1.47, 0.68, 0.16, 0.15, '#fbf5e2', 0.009));
    parts.push(patch(side, 1.49, 0.68, 0.072, 0.115, '#14100d', 0.013));
    parts.push(patch(side, 1.515, 0.73, 0.02, 0.032, '#ffffff', 0.017));
    parts.push(
      stem([skin(side, 1.24, 0.8, 0.014), skin(side, 1.46, 0.93, 0.016), skin(side, 1.68, 0.8, 0.014)], 0.018, 0.009, BRONZE)
    );

    // Pforten der beiden unteren Riemenreihen
    for (let row = 1; row < 3; row++) {
      for (let i = 0; i < OARS_PER_ROW; i++) {
        const { z, y } = oarSeat(row, i);
        parts.push(patch(side, z, heightToU(z, y), 0.025, 0.04, '#1b0e07', 0.005));
      }
    }

    // Ruderkasten: Boden, Außenplanke, Zierleisten und Stützen
    const za = (t) => -1.3 + t * 2.56;
    parts.push(
      sheet(24, 1, (t, c) => {
        const z = za(t);
        const inner = section(z).w - 0.015;
        return [side * (inner + (apostisX(z) - inner) * c), 0.385, z];
      }, '#9a6b40')
    );
    parts.push(sheet(24, 1, (t, c) => [side * apostisX(za(t)), 0.31 + c * 0.085, za(t)], accent));
    for (const [y, r, color] of [[0.31, 0.018, '#5a3620'], [0.398, 0.02, CREAM]]) {
      parts.push(
        stem([-1.3, -0.85, -0.4, 0, 0.4, 0.85, 1.26].map((z) => [side * apostisX(z), y, z]), r, r, color)
      );
    }
    for (let i = 0; i <= 10; i++) {
      const z = za(i / 10);
      parts.push(rod([side * (section(z).w - 0.02), 0.22, z], [side * apostisX(z), 0.315, z], 0.014, '#6b4428'));
      parts.push(rod([side * apostisX(z), 0.315, z], [side * apostisX(z), 0.397, z], 0.016, BRONZE, 4));
    }
    for (const z of [-1.3, 1.26]) {
      parts.push(rod([side * (section(z).w - 0.03), 0.355, z], [side * apostisX(z), 0.355, z], 0.04, '#6b4428', 6));
    }

    // Heckwangen, die in das eingerollte Heck übergehen
    parts.push(
      stem(
        [[side * 0.35, 0.47, -1.15], [side * 0.26, 0.57, -1.55], [side * 0.11, 0.72, -1.82], [0, 0.86, -1.95]],
        0.048,
        0.042,
        accent
      )
    );

    // Steuerruder
    parts.push(rod([side * 0.3, 0.62, -1.34], [side * 0.55, 0.1, -1.66], 0.022, '#d0ab72'));
    parts.push(rod([side * 0.55, 0.1, -1.66], [side * 0.63, -0.12, -1.8], 0.06, '#e0be82', 6, 0.028));
  }

  // Durchgehendes Oberdeck mit Plankenfugen
  parts.push(
    sheet(40, 4, (t, c) => {
      const z = zAt(t);
      const s = section(z);
      return [(1 - 2 * c) * s.w, s.top - 0.012 + 0.02 * (1 - (2 * c - 1) ** 2), z];
    }, '#c79c66')
  );
  for (const x of [-0.14, 0, 0.14]) {
    parts.push(rod([x, DECK_Y + 0.006, -1.3], [x, DECK_Y + 0.006, 1.3], 0.005, '#8a6238', 3));
  }

  // Vorsteven
  parts.push(stem([[0, 0.02, 1.7], [0, 0.36, 1.84], [0, 0.64, 1.88], [0, 0.8, 1.76], [0, 0.74, 1.66]], 0.07, 0.035, accent));
  parts.push(ball(0, 0.74, 1.66, 0.052, BRONZE));

  // Rammsporn: Manschette und drei Spitzen übereinander, dazu ein kleiner Obersporn
  parts.push(rod([0, 0.035, 1.62], [0, 0.035, 1.87], 0.135, '#a87632', 12, 0.095));
  parts.push(rod([0, 0.035, 1.84], [0, 0.035, 2.4], 0.058, BRONZE, 8, 0.008));
  for (const y of [-0.055, 0.125]) parts.push(rod([0, y, 1.82], [0, y, 2.28], 0.04, '#e3b45c', 6, 0.006));
  parts.push(rod([0, 0.08, 1.9], [0, -0.02, 1.9], 0.05, '#e3b45c', 8));
  parts.push(rod([0, 0.27, 1.8], [0, 0.26, 2.08], 0.045, BRONZE, 8, 0.01));

  // Hochgezogenes, nach vorn eingerolltes Heck
  parts.push(stem([[0, 0.05, -1.72], [0, 0.4, -1.92], [0, 0.78, -2.0], [0, 1.08, -2.0]], 0.12, 0.095, accent));
  const curl = [];
  for (let i = 0; i <= 14; i++) {
    const a = Math.PI - (i / 14) * Math.PI * 2.3;
    const r = 0.29 - (i / 14) * 0.19;
    curl.push([0, 1.08 + Math.sin(a) * r, -1.71 + Math.cos(a) * r]);
  }
  parts.push(stem(curl, 0.095, 0.03, accent));
  parts.push(stem(curl.map(([x, y, z]) => [x + 0.075, y, z]), 0.028, 0.012, BRONZE));
  parts.push(stem(curl.map(([x, y, z]) => [x - 0.075, y, z]), 0.028, 0.012, BRONZE));
  for (const y of [0.98, 1.06]) parts.push(rod([-0.11, y, -2], [0.11, y, -2], 0.028, CREAM, 8));

  // Kommandozelt am Heck
  for (const x of [-0.22, 0.22]) {
    for (const z of [-1.46, -1.08]) parts.push(rod([x, 0.42, z], [x, 0.74, z], 0.02, '#c79c66'));
  }
  const vault = (c, z, r) => [Math.cos(Math.PI * c) * r, 0.735 + Math.sin(Math.PI * c) * r * 0.65, z];
  parts.push(sheet(1, 14, (t, c) => vault(c, -1.5 + t * 0.46, 0.26), accent));
  for (const z of [-1.505, -1.285, -1.065]) {
    parts.push(sheet(1, 14, (t, c) => vault(c, z + t * 0.03, 0.27), CREAM));
  }
}

/** Schildwand an der Reling: römische Scuta (gewölbtes Rechteck) oder Rundschilde. */
function buildShields(parts, accent, roman) {
  const count = 21;
  for (const side of [-1, 1]) {
    for (let i = 0; i < count; i++) {
      const z = 1.18 - i * 0.118;
      const s = section(z);
      const x = side * (s.w - 0.004);
      const y = s.top + 0.085;
      const color = i % 2 ? accent : roman ? '#c23a24' : '#e6cf9a';
      if (roman) {
        const arc = (c) => (c - 0.5) * 1.9;
        const face = (lift, y0, y1, col) =>
          sheet(1, 6, (t, c) => [
            x + side * (Math.cos(arc(c)) * 0.045 + lift),
            y + y0 + (y1 - y0) * t,
            z + Math.sin(arc(c)) * 0.058,
          ], col);
        parts.push(face(0, -0.095, 0.095, color));
        parts.push(face(0.004, 0.072, 0.095, BRONZE));
        parts.push(face(0.004, -0.095, -0.072, BRONZE));
        parts.push(ball(x + side * 0.052, y, z, 0.02, '#f2c65c'));
      } else {
        parts.push(ball(x + side * 0.018, y, z, 0.075, color, 0.35, 1, 0.82));
        parts.push(ball(x + side * 0.045, y, z, 0.022, BRONZE));
      }
    }
  }
}

/** Dicht stehende Seesoldaten mit aufgerichteten Speeren. */
function buildCrew(parts, accent, roman) {
  const files = [-0.25, -0.09, 0.09, 0.25];
  files.forEach((fx, f) => {
    for (let i = 0; i < 13; i++) {
      const z = 0.82 - i * 0.14 - (f % 2) * 0.065;
      // Platz für den Hauptmast
      if (Math.abs(z + 0.25) < 0.1 && Math.abs(fx) < 0.15) continue;
      const jitter = Math.sin(i * 7.3 + f * 2.9);
      const x = Math.sign(fx) * Math.min(Math.abs(fx), section(z).w - 0.07) + jitter * 0.012;
      const y = section(z).top;
      const tunic = (i + f) % 3 === 0 ? CREAM : accent;
      parts.push(rod([x, y, z], [x, y + 0.14, z], 0.038, tunic, 6, 0.046));
      parts.push(rod([x, y + 0.13, z], [x, y + 0.19, z], 0.05, roman ? '#a9adb3' : '#8d6b3c', 6, 0.028));
      parts.push(ball(x, y + 0.22, z, 0.032, '#d9a57a'));
      parts.push(ball(x, y + 0.245, z, 0.035, BRONZE, 1, 0.65, 1));
      if (roman && i % 2 === 0) parts.push(ball(x, y + 0.275, z, 0.024, '#d93a22', 0.5, 0.8, 1.3));
      const sx = x + Math.sign(fx) * 0.045;
      const tip = [sx + jitter * 0.03, y + 0.5 + jitter * 0.03, z + 0.035];
      parts.push(rod([sx, y + 0.04, z + 0.02], tip, 0.006, '#8a6238', 3));
      parts.push(rod(tip, [tip[0], tip[1] + 0.065, tip[2] + 0.004], 0.017, '#dfe3e8', 4, 0.002));
    }
  });
}

/** Corvus: Drehmast hinter dem Bug, hochgezogene Enterbrücke mit Geländer, Winde und Eisendorn. */
function buildCorvus(parts) {
  const angle = 0.8;
  const length = 2.25;
  const foot = [0, 0.56, 1.2];
  const up = [0, Math.sin(angle), Math.cos(angle)];
  const normal = [0, Math.cos(angle), -Math.sin(angle)];
  /** Punkt auf der Brücke: quer x, längs d, senkrecht dazu h. */
  const at = (x, d, h = 0) => [x, foot[1] + up[1] * d + normal[1] * h, foot[2] + up[2] * d + normal[2] * h];
  const half = 0.19;

  // Drehmast
  parts.push(rod([0, 0.4, 1.05], [0, 2.62, 1.05], 0.075, '#b9854d', 10, 0.055));
  for (const y of [0.5, 1.35, 2.5]) parts.push(rod([0, y, 1.05], [0, y + 0.06, 1.05], 0.09, IRON, 10, 0.09));
  parts.push(ball(0, 2.67, 1.05, 0.07, BRONZE));

  // Laufplanken abwechselnd hell, damit die Brücke von oben lesbar ist
  const planks = 14;
  for (let i = 0; i < planks; i++) {
    const d0 = (i / planks) * length;
    const d1 = ((i + 0.93) / planks) * length;
    parts.push(sheet(1, 1, (t, c) => at((c - 0.5) * 2 * half, d0 + (d1 - d0) * t), i % 2 ? '#dcb67c' : '#c9a066'));
  }
  for (const x of [-half, half]) {
    parts.push(rod(at(x, 0), at(x, length), 0.032, '#8a5a32', 6));
    const posts = 8;
    for (let i = 0; i <= posts; i++) {
      const d = 0.08 + (i / posts) * (length - 0.1);
      parts.push(rod(at(x, d), at(x, d, 0.17), 0.015, '#8a5a32', 4));
    }
    parts.push(rod(at(x, 0.08, 0.17), at(x, length - 0.02, 0.17), 0.022, '#e9cf98', 5));
    parts.push(rod(at(x, 0.08, 0.09), at(x, length - 0.02, 0.09), 0.012, '#b98a50', 4));
  }
  parts.push(rod(at(-half, length), at(half, length), 0.038, IRON, 8));

  // Der „Rabe“: kräftiger, gekrümmter Eisendorn unter dem Brückenende
  const root = at(0, length - 0.14, -0.01);
  parts.push(rod(at(-half, length - 0.14), at(half, length - 0.14), 0.028, IRON, 6));
  parts.push(ball(root[0], root[1] - 0.02, root[2], 0.085, IRON));
  parts.push(
    stem(
      [root, [0, root[1] - 0.18, root[2] + 0.05], [0, root[1] - 0.34, root[2] + 0.02], [0, root[1] - 0.46, root[2] - 0.08]],
      0.07,
      0.004,
      IRON
    )
  );

  // Seil von der Brückenspitze zum Mastkopf und weiter zur Winde
  parts.push(rod(at(0, length - 0.1, 0.02), [0, 2.55, 1.08], 0.012, ROPE, 4));
  parts.push(rod([0, 2.55, 1.02], [0, 0.63, 0.92], 0.012, ROPE, 4));
  for (const x of [-0.19, 0.19]) {
    parts.push(rod([x, 0.42, 0.92], [x, 0.66, 0.92], 0.035, '#8a5a32', 6));
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI;
      const dy = Math.sin(a) * 0.11;
      const dz = Math.cos(a) * 0.11;
      parts.push(rod([x * 1.3, 0.62 - dy, 0.92 - dz], [x * 1.3, 0.62 + dy, 0.92 + dz], 0.012, '#5a3620', 4));
    }
  }
  parts.push(rod([-0.25, 0.62, 0.92], [0.25, 0.62, 0.92], 0.028, '#8a5a32', 8));
  parts.push(rod([-0.11, 0.62, 0.92], [0.11, 0.62, 0.92], 0.065, '#c9a866', 10));
}

function buildRigging(parts, accent) {
  const z = -0.25;
  parts.push(rod([0, 0.4, z], [0, 2.72, z], 0.055, '#a57444', 8, 0.028));
  parts.push(sheet(6, 1, (t, c) => [Math.sin(t * 6) * 0.03, 2.71 - t * 0.05 - c * 0.17 * (1 - t), z - t * 0.48], accent));
  parts.push(rod([0, 2.6, z], [0, 0.82, 1.82], 0.006, ROPE, 3));
  parts.push(rod([0, 2.6, z], [0, 1.3, -1.72], 0.006, ROPE, 3));
  for (const x of [-0.38, 0.38]) parts.push(rod([0, 2.52, z], [x, 0.55, z - 0.3], 0.006, ROPE, 3));
  // Schräger Bugmast für das Artemon
  parts.push(rod([0, 0.46, 1.5], [0, 1.04, 2.0], 0.032, '#a57444', 6, 0.018));
}

/** Riemendurchführung: Reihe 0 am Kasten, 1 und 2 darunter im Rumpf, jeweils versetzt. */
function oarSeat(row, i) {
  return {
    z: 1.16 - i * 0.138 - row * 0.046,
    y: [0.34, 0.25, 0.155][row],
  };
}

function heightToU(z, y) {
  const s = section(z);
  return Math.pow(Math.max(0, (y - s.keel) / (s.top - s.keel)), 1 / 1.3);
}

/**
 * Eine Riemenreihe (beide Seiten). Jede Reihe reicht unterschiedlich weit und hat eigene
 * Blattfarbe, damit auch von oben drei Blattbänder sichtbar bleiben.
 */
function buildOarRow(r, accent) {
  const row = [
    { reach: 1.82, shaft: '#f0d59c', blade: '#fff0c4' },
    { reach: 1.42, shaft: '#dcb474', blade: new THREE.Color(accent).offsetHSL(0, 0, 0.09) },
    { reach: 1.02, shaft: '#b98f58', blade: '#f6a93a' },
  ][r];
  const parts = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < OARS_PER_ROW; i++) {
      const { z, y } = oarSeat(r, i);
      const x = r === 0 ? apostisX(z) - 0.015 : Math.abs(skin(1, z, heightToU(z, y))[0]) - 0.01;
      // Fächer: vorn nach vorn, hinten nach hinten gespreizt
      const tipZ = z - 0.09 + z * 0.17;
      const k = 0.27 / (row.reach - x);
      const tip = [side * row.reach, 0.012, tipZ];
      const neck = [side * (row.reach - 0.27), 0.012 + (y - 0.012) * k, tipZ + (z - tipZ) * k];
      parts.push(rod([side * x, y, z], neck, 0.011, row.shaft, 4));
      parts.push(rod(neck, tip, 0.028, row.blade, 4, 0.058));
    }
  }
  return merge(parts);
}

/** @param {string} accent @param {boolean} roman */
function getKit(accent, roman) {
  const key = `${accent}|${roman}`;
  let kit = kits.get(key);
  if (!kit) {
    const stripe = (i) => Math.floor(i / 2) % 2 === 0;
    const parts = [];
    buildHull(parts, accent);
    buildShields(parts, accent, roman);
    buildCrew(parts, accent, roman);
    buildRigging(parts, accent);
    if (roman) buildCorvus(parts);
    kit = {
      material: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.78,
        metalness: 0.06,
        side: THREE.DoubleSide,
      }),
      hull: merge(parts),
      sail: buildSail(2.05, 1.32, 0.36, accent, 0.034, stripe),
      artemon: buildSail(0.64, 0.38, 0.13, accent, 0.016, stripe),
      oars0: buildOarRow(0, accent),
      oars1: buildOarRow(1, accent),
      oars2: buildOarRow(2, accent),
    };
    kits.set(key, kit);
  }
  return kit;
}

/** Gibt alle geteilten Quinqueremen-Geometrien und -Materialien frei. */
export function disposeQuinqueremeKits() {
  for (const kit of kits.values()) {
    for (const value of Object.values(kit)) value.dispose();
  }
  kits.clear();
}

/**
 * @param {string} accent Fraktionsfarbe als Hex-Text
 * @param {boolean} roman Römisches Schiff: Scuta und Corvus
 * @returns {THREE.Group}
 */
export function buildQuinquereme(accent, roman) {
  // Dunkle Fraktionsfarben (Karthago-Purpur) aufhellen, damit sie aus der Ferne wirken
  const bright = new THREE.Color(accent);
  const hsl = bright.getHSL({ h: 0, s: 0, l: 0 });
  bright.setHSL((hsl.h + 0.94) % 1, hsl.s * 0.78, Math.max(hsl.l, 0.29));
  const kit = getKit(roman ? ROMAN_RED : `#${bright.getHexString()}`, roman);
  const ship = new THREE.Group();
  ship.name = 'ShipModel_Quinquereme';
  ship.userData.shipClass = 'quinquereme';

  const add = (geo, shadow = true) => {
    const mesh = new THREE.Mesh(geo, kit.material);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    ship.add(mesh);
    return mesh;
  };

  add(kit.hull);
  const oars = [add(kit.oars0, false), add(kit.oars1, false), add(kit.oars2, false)];

  // Rah leicht angebrasst, damit die Wölbung auch von der Seite sichtbar ist
  const sail = add(kit.sail);
  sail.position.set(0, 2.45, -0.21);
  sail.rotation.y = 0.55;

  const artemon = add(kit.artemon);
  artemon.position.set(0, 1.0, 2.0);
  artemon.rotation.set(-0.3, 0.35, 0, 'YXZ');

  /**
   * Ruderschlag (Reihen leicht versetzt) und Segelatmen; `time` ist Spielzeit und steht in der Pause.
   * @param {number} time
   * @param {boolean} rowing
   */
  ship.userData.animate = (time, rowing) => {
    const reach = rowing ? 1 : 0.2;
    for (let r = 0; r < oars.length; r++) {
      const phase = time * 3.4 - r * 0.55;
      oars[r].position.set(0, Math.max(0, Math.cos(phase)) * 0.035 * reach, Math.sin(phase) * 0.055 * reach);
    }
    sail.scale.z = 1 + Math.sin(time * 1.4) * 0.09;
    artemon.scale.z = 1 + Math.sin(time * 1.9 + 1) * 0.11;
  };

  return ship;
}
