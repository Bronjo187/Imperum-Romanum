// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { merge, paint, rod, sheet } from './shipParts.js';
import { FigureGround, HIP_Y, looseBounds, toAnkle, toKnee } from './groundFigures.js';
import { applyWind } from '../map/windCloth.js';
import { clothTime } from './clothTime.js';
import {
  createLegionaryMaterial,
  disposeLegionaryAssets,
  loadLegionaryParts,
  useBlenderTroops,
} from './legionaryBlenderModel.js';

/**
 * Volle römische Legion (Stärke 4/4): breiter, geschlossener Block aus 34 Legionären, in der Mitte der
 * Feldzeichenträger mit dem hohen goldenen Legionsadler (Aquila).
 * Eiserne Schienenpanzerung mit breiten Schulterschienen, roter Waffenrock, Gürtel mit beschlagenen
 * Lederstreifen, Eisenhelm mit Wangenklappen und Nackenschutz, gewölbtes Rechteck-Scutum, schweres Pilum.
 * Gleicher Figurenmaßstab wie Zenturie und Manipel. Blickrichtung +Z, Boden bei y = 0, rechte Hand auf -X.
 *
 * Geometrien und Materialien werden je Farbpaar geteilt; die Männer sind instanziert
 * (12 Meshes pro Legion). Freigabe über `disposeLegionKits()`.
 *
 * TEST: mit `?blender=1` stammen die Männer aus Blender (`legionaryBlenderModel.js`, ein Material,
 * Panzer im Rumpf enthalten); Aufstellung, Bewegung und Adlerträger bleiben dieselben.
 */

/** Wie bei Zenturie und Manipel, damit die Figuren gleich groß sind. */
const MODEL_SCALE = 0.62;
const SHOULDER_Y = 0.72;

const SKIN = '#c4895c';
const PLATE = '#7e8894';
const PLATE_DARK = '#444b55';
const BRONZE = '#c9953f';
const BRONZE_DARK = '#8a6128';
const LEATHER = '#5a3519';
const WOOD = '#7a5230';
const IRON = '#9aa2ab';
const STEEL = '#d2d8de';
const GOLD = '#f2b829';
const GOLD_DARK = '#c98a1c';
const FUR = '#8a6238';
const FUR_DARK = '#5f4125';
const EYE = '#2a211d';

const COLUMNS = 9;
const SPACING_X = 0.35;
const ROWS = [0.7, 0.24, -0.24, -0.7];

/** Standplätze; die Mitte der beiden inneren Reihen bleibt für den Adlerträger frei. */
const MEN = ROWS.flatMap((z, row) =>
  Array.from({ length: COLUMNS }, (_, c) => ({ x: (c - (COLUMNS - 1) / 2) * SPACING_X, z, row, c }))
)
  .filter((m) => !(m.x === 0 && (m.row === 1 || m.row === 2)))
  .map((m, i) => ({
    x: m.x,
    z: m.z,
    ready: m.row === 0 && m.c % 2 === 1,
    yaw: ((i % 3) - 1) * 0.045,
    legL: -0.3 + (i % 2) * 0.05,
    legR: 0.24 - (i % 3) * 0.03,
    lean: m.row === 0 ? 0.08 : 0.03,
  }));

const READY_COUNT = MEN.filter((m) => m.ready).length;

/** @type {Map<string, any>} */
const kits = new Map();

/** Sparsame Kugel: bei so vielen Figuren zählt jedes Dreieck. */
function blob(x, y, z, rx, ry, rz, color, { rotX = 0, rotZ = 0, w = 8, h = 6 } = {}) {
  const geo = new THREE.SphereGeometry(1, w, h);
  geo.scale(rx, ry, rz);
  geo.rotateX(rotX);
  geo.rotateZ(rotZ);
  geo.translate(x, y, z);
  return paint(geo, color);
}

function stud(x, y, z, r, color) {
  return blob(x, y, z, r, r, r * 0.6, color, { w: 5, h: 3 });
}

function hoop(y, radius, tube, color, squash = 1) {
  const geo = new THREE.TorusGeometry(radius, tube, 4, 14);
  geo.rotateX(Math.PI / 2);
  geo.scale(1, 1, squash);
  geo.translate(0, y, 0);
  return paint(geo, color);
}

/** Drehkörper aus [Radius, Höhe]-Paaren, vorn/hinten abgeflacht. */
function lathe(profile, color) {
  const geo = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 14);
  geo.scale(1, 1, 0.76);
  return paint(geo, color);
}

/** Beine wie bei den kleineren Trupps, nur mit deutlich weniger Dreiecken (Oberschenkel ab Hüfte). */
function buildThigh() {
  return merge([
    rod([0, 0.02, 0], [0, -0.215, 0.012], 0.056, SKIN, 7, 0.038),
    blob(0, -0.215, 0.012, 0.039, 0.042, 0.04, SKIN, { w: 7, h: 5 }),
  ]);
}

/** Unterschenkel mit Riemen; Ursprung am Knie. */
function buildShin() {
  return toKnee(merge([
    rod([0, -0.215, 0.012], [0, -0.3, -0.006], 0.036, SKIN, 7, 0.043),
    rod([0, -0.3, -0.006], [0, -0.425, 0], 0.043, SKIN, 7, 0.024),
    rod([0, -0.395, 0], [0, -0.382, 0], 0.035, LEATHER, 7),
    rod([0, -0.425, 0], [0, -0.412, 0], 0.033, LEATHER, 7),
  ]));
}

/** Fuß mit Sohle; Ursprung am Knöchel. */
function buildFoot() {
  return toAnkle(merge([
    blob(0, -0.437, 0.03, 0.034, 0.023, 0.066, SKIN, { w: 7, h: 5 }),
    blob(0, -0.453, 0.033, 0.041, 0.011, 0.076, LEATHER, { w: 7, h: 4 }),
  ]));
}

/** Waffenrock, Gürtel mit Lederstreifen, Hals, Gesicht und Schwertscheide. */
function buildTorso(red) {
  const parts = [
    // Weiter Waffenrock bis übers Knie, darunter offen
    lathe([[0.001, 0.36], [0.158, 0.315], [0.148, 0.38], [0.125, 0.45], [0.108, 0.51]], red),
    blob(-0.142, 0.675, 0, 0.05, 0.058, 0.058, red),
    blob(0.142, 0.675, 0, 0.05, 0.058, 0.058, red),
    hoop(0.492, 0.117, 0.017, LEATHER, 0.78),
    rod([0, 0.75, 0], [0, 0.81, 0.005], 0.034, SKIN, 7),
    blob(0, 0.838, 0.008, 0.062, 0.072, 0.064, SKIN, { w: 10, h: 8 }),
    stud(-0.022, 0.846, 0.069, 0.008, EYE),
    stud(0.022, 0.846, 0.069, 0.008, EYE),
    blob(0, 0.828, 0.074, 0.011, 0.018, 0.012, SKIN, { w: 5, h: 4 }),
    // Schwertscheide an der rechten Seite
    rod([-0.142, 0.49, 0.015], [-0.185, 0.27, -0.06], 0.024, LEATHER, 6, 0.014),
    blob(-0.14, 0.505, 0.018, 0.024, 0.02, 0.024, BRONZE, { w: 6, h: 4 }),
  ];
  // Herabhängende Lederstreifen mit runden Beschlägen
  for (const x of [-0.045, -0.015, 0.015, 0.045]) {
    const top = [x, 0.49, 0.1];
    const low = [x * 1.12, 0.325, 0.132];
    parts.push(
      sheet(1, 2, (r, c) => [
        top[0] + (low[0] - top[0]) * r + (c - 0.5) * 0.025,
        top[1] + (low[1] - top[1]) * r,
        top[2] + (low[2] - top[2]) * r + (c === 0.5 ? 0.006 : 0),
      ], LEATHER)
    );
    for (const t of [0.24, 0.48, 0.72, 0.97]) {
      parts.push(stud(top[0] + (low[0] - top[0]) * t, top[1] + (low[1] - top[1]) * t, top[2] + (low[2] - top[2]) * t + 0.008, 0.012, BRONZE));
    }
  }
  return merge(parts);
}

/** Glänzende Teile: Schienenpanzer, Schulterschienen und Helm. */
function buildArmor() {
  const parts = [];
  // Umlaufende Leibschienen: jede überlappt die nächste und wölbt sich leicht
  for (let i = 0; i < 5; i++) {
    const y = 0.5 + i * 0.037;
    const r = 0.113 + i * 0.0055;
    parts.push(lathe([[r + 0.003, y], [r + 0.012, y + 0.01], [r + 0.009, y + 0.028], [r - 0.002, y + 0.044]], i % 2 ? '#6f7985' : PLATE));
    parts.push(hoop(y + 0.001, r + 0.001, 0.0045, PLATE_DARK, 0.76));
  }
  // Brust- und Rückenplatte mit Kragen
  parts.push(
    lathe([[0.138, 0.672], [0.145, 0.69], [0.135, 0.73], [0.1, 0.765], [0.052, 0.785]], PLATE),
    hoop(0.782, 0.052, 0.009, BRONZE_DARK, 0.9),
    rod([0, 0.68, 0.112], [0, 0.752, 0.084], 0.006, PLATE_DARK, 4)
  );
  for (const y of [0.52, 0.557, 0.594, 0.631]) {
    parts.push(stud(-0.013, y + 0.012, 0.102 + (y - 0.52) * 0.12, 0.009, BRONZE), stud(0.013, y + 0.012, 0.102 + (y - 0.52) * 0.12, 0.009, BRONZE));
  }
  // Breite Schulterschienen: je Seite vier Bögen von der Brust über die Schulter zum Rücken
  for (const side of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      const x0 = 0.052 + k * 0.036;
      const rise = 0.112 - k * k * 0.0055;
      const depth = 0.122 - k * 0.007;
      parts.push(
        sheet(3, 10, (r, c) => {
          const angle = -0.22 + c * (Math.PI + 0.44);
          const lift = 1 + 0.1 * Math.sin(Math.PI * Math.min(1, r * 0.8 + 0.2)) - r * 0.08;
          return [side * (x0 + r * 0.044), 0.682 + Math.sin(angle) * rise * lift, Math.cos(angle) * depth * lift];
        }, k % 2 ? '#7e8894' : '#939daa')
      );
    }
    parts.push(stud(side * 0.074, 0.69, 0.13, 0.012, BRONZE), stud(side * 0.112, 0.69, 0.124, 0.01, BRONZE));
  }
  // Helm: Kalotte, Stirnbügel, Wangenklappen, Ohrschutz, breiter Nackenschirm, Knauf
  parts.push(
    paint(new THREE.SphereGeometry(0.083, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.864, 0), PLATE),
    hoop(0.866, 0.083, 0.009, BRONZE),
    sheet(2, 8, (r, c) => {
      const angle = (c - 0.5) * 2;
      return [Math.sin(angle) * (0.082 + r * 0.03), 0.888 - r * 0.012, Math.cos(angle) * (0.082 + r * 0.03)];
    }, BRONZE),
    sheet(3, 12, (r, c) => {
      const angle = Math.PI + (c - 0.5) * 2.7;
      const reach = 0.079 + r * 0.062 * Math.cos((c - 0.5) * 2.2);
      return [Math.sin(angle) * reach * 1.05, 0.862 - 0.055 * Math.sin(r * 1.5), Math.cos(angle) * reach];
    }, PLATE),
    blob(-0.066, 0.818, 0.03, 0.012, 0.052, 0.034, PLATE),
    blob(0.066, 0.818, 0.03, 0.012, 0.052, 0.034, PLATE),
    stud(-0.079, 0.812, 0.034, 0.01, BRONZE),
    stud(0.079, 0.812, 0.034, 0.01, BRONZE),
    blob(0, 0.952, 0, 0.018, 0.018, 0.018, BRONZE, { w: 6, h: 4 })
  );
  return merge(parts);
}

/** Großes, rechteckiges, stark gewölbtes Scutum mit Metallrand, Blitz-Motiv und Buckel, samt Schildarm. */
function buildShield(red, accent) {
  const a = 0.19;
  const b = 0.3;
  const radius = 0.2;
  const onCurve = (u, y, lift) => {
    const t = u / radius;
    return [Math.sin(t) * (radius + lift), y, Math.cos(t) * (radius + lift) - radius];
  };
  const outline = (angle, r) => {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const k = (Math.abs(cos) ** 7 + Math.abs(sin) ** 7) ** (-1 / 7);
    return [cos * k * a * r, sin * k * b * r];
  };
  const face = (lift, tone) =>
    sheet(4, 28, (r, c) => {
      const [u, y] = outline(c * Math.PI * 2, r);
      return onCurve(u, y, lift);
    }, tone);
  const points = [];
  for (let i = 0; i < 28; i++) {
    const [u, y] = outline((i / 28) * Math.PI * 2, 1);
    points.push(new THREE.Vector3(...onCurve(u, y, 0.002)));
  }
  /** Schmales, spitz zulaufendes Band auf der Wölbung. */
  const dart = (u0, y0, u1, y1, width) =>
    sheet(1, 4, (r, c) => {
      const len = Math.hypot(u1 - u0, y1 - y0);
      const half = width * (r - 0.5) * (1 - c * 0.85);
      return onCurve(u0 + (u1 - u0) * c - ((y1 - y0) / len) * half, y0 + (y1 - y0) * c + ((u1 - u0) / len) * half, 0.014);
    }, GOLD);

  const parts = [
    face(0.01, red),
    face(-0.008, LEATHER),
    paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, true), 36, 0.012, 5, true), accent === red ? BRONZE : accent),
    // Metallbuckel auf Grundplatte
    sheet(1, 6, (r, c) => onCurve((c - 0.5) * 0.13, (r - 0.5) * 0.14, 0.018), BRONZE_DARK),
    blob(0, 0, 0.022, 0.05, 0.052, 0.042, STEEL, { w: 10, h: 8 }),
  ];
  for (const up of [1, -1]) {
    parts.push(dart(0, 0.075 * up, 0, 0.27 * up, 0.04));
    for (const side of [1, -1]) {
      parts.push(
        dart(0.05 * side, 0.08 * up, 0.15 * side, 0.255 * up, 0.036),
        dart(0.075 * side, 0.03 * up, 0.165 * side, 0.11 * up, 0.03)
      );
    }
  }
  const scutum = merge(parts);
  scutum.rotateY(0.2);
  scutum.translate(0.15, 0.49, 0.205);
  return merge([
    scutum,
    rod([0.15, 0.68, 0], [0.185, 0.55, 0.03], 0.036, SKIN, 7, 0.028),
    rod([0.185, 0.55, 0.03], [0.155, 0.5, 0.17], 0.029, SKIN, 7, 0.022),
  ]);
}

/** Schweres Pilum: Holzschaft, Eisenkugel als Gewicht, langer Eisenhals, Spitze. */
function pilum(from, to) {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const at = (t) => a.clone().lerp(b, t).toArray();
  const [x, y, z] = at(0.58);
  return [
    rod(from, at(0.62), 0.019, WOOD, 6),
    blob(x, y, z, 0.038, 0.038, 0.038, PLATE_DARK),
    rod(at(0.62), at(0.93), 0.011, IRON, 5),
    rod(at(0.91), to, 0.028, STEEL, 4, 0.001),
  ];
}

/** Rechter Arm samt Pilum; Ursprung an der Schulter (dort wird animiert). */
function buildArm(ready) {
  const [elbow, hand] = ready
    ? [[-0.085, -0.13, -0.07], [-0.09, -0.07, 0.07]]
    : [[-0.07, -0.16, -0.02], [-0.075, -0.12, 0.09]];
  const [x, y, z] = hand;
  return merge([
    rod([-0.03, -0.03, 0], elbow, 0.037, SKIN, 7, 0.028),
    blob(elbow[0], elbow[1], elbow[2], 0.029, 0.029, 0.029, SKIN, { w: 6, h: 5 }),
    rod(elbow, hand, 0.029, SKIN, 7, 0.022),
    blob(x, y, z, 0.029, 0.029, 0.029, SKIN, { w: 6, h: 5 }),
    ...(ready
      ? pilum([x, y - 0.24, z - 0.38], [x + 0.01, y + 0.44, z + 0.64])
      : pilum([x, y - 0.58, z], [x - 0.005, y + 0.72, z - 0.02])),
  ]);
}

const POLE_X = -0.03;
const POLE_Z = 0.17;
const EAGLE_Y = 2.5;

/** Adlerträger: Fell über Helm und Schultern, beide Hände an der Stange, Tuch in Fraktionsfarbe. */
function buildBearer(red) {
  const parts = [
    // Tierfell als Haube mit Ohren, Schnauze und Umhang über den Rücken
    paint(new THREE.SphereGeometry(0.096, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.872, -0.006), FUR),
    blob(0, 0.925, 0.07, 0.045, 0.034, 0.06, FUR),
    blob(0, 0.922, 0.125, 0.018, 0.014, 0.014, FUR_DARK, { w: 6, h: 4 }),
    blob(-0.062, 0.955, 0.01, 0.022, 0.028, 0.014, FUR_DARK, { w: 6, h: 4 }),
    blob(0.062, 0.955, 0.01, 0.022, 0.028, 0.014, FUR_DARK, { w: 6, h: 4 }),
    sheet(6, 10, (r, c) => {
      const angle = Math.PI + (c - 0.5) * 2.6;
      const reach = 0.1 + 0.085 * Math.sin(Math.min(1, r * 2.2) * 1.5);
      return [Math.sin(angle) * reach, 0.88 - r * 0.52 - 0.05 * r * Math.cos((c - 0.5) * 9), Math.cos(angle) * reach * 0.86];
    }, FUR),
    rod([-0.1, 0.74, 0.1], [0.03, 0.7, 0.135], 0.02, FUR_DARK, 6),
    rod([0.1, 0.74, 0.1], [-0.03, 0.7, 0.135], 0.02, FUR_DARK, 6),
    // Beide Arme greifen die Stange
    rod([-0.15, 0.68, 0], [-0.18, 0.57, 0.08], 0.036, SKIN, 7, 0.028),
    rod([-0.18, 0.57, 0.08], [POLE_X, 0.6, POLE_Z], 0.029, SKIN, 7, 0.022),
    rod([0.15, 0.68, 0], [0.17, 0.62, 0.1], 0.036, SKIN, 7, 0.028),
    rod([0.17, 0.62, 0.1], [POLE_X, 0.76, POLE_Z], 0.029, SKIN, 7, 0.022),
    blob(POLE_X, 0.6, POLE_Z, 0.032, 0.03, 0.032, SKIN, { w: 6, h: 5 }),
    blob(POLE_X, 0.76, POLE_Z, 0.032, 0.03, 0.032, SKIN, { w: 6, h: 5 }),
    rod([POLE_X, 0.02, POLE_Z], [POLE_X, EAGLE_Y - 0.12, POLE_Z], 0.026, WOOD, 8, 0.022),
  ];
  return merge(parts);
}

/** Kleines Fahnentuch unter dem Adler: trägt die Fraktionsfarbe über die Köpfe und weht. */
function buildCloth(red) {
  return sheet(8, 10, (r, c) => [
    POLE_X + (c - 0.5) * 0.44,
    EAGLE_Y - 0.3 - r * 0.42,
    POLE_Z + 0.035 + Math.sin(c * 9 + r * 2) * 0.018 * r,
  ], red);
}

/** Goldener Adler mit erhobenen Schwingen, Kranz und Beschlägen der Stange. */
function buildEagle() {
  const y = EAGLE_Y;
  const o = { w: 12, h: 9 };
  const parts = [
    // Sockel, Querstange mit Endknäufen, Fransen
    blob(0, y - 0.1, 0, 0.1, 0.035, 0.08, GOLD_DARK, o),
    blob(0, y - 0.055, 0, 0.075, 0.03, 0.06, GOLD, o),
    rod([-0.27, y - 0.28, 0.03], [0.27, y - 0.28, 0.03], 0.018, GOLD, 7),
    blob(-0.28, y - 0.28, 0.03, 0.03, 0.03, 0.03, GOLD_DARK),
    blob(0.28, y - 0.28, 0.03, 0.03, 0.03, 0.03, GOLD_DARK),
    rod([-0.22, y - 0.725, 0.035], [0.22, y - 0.725, 0.035], 0.016, GOLD, 6),
    // Rumpf, Hals, Kopf, Schnabel, Fänge, Schwanz
    blob(0, y + 0.1, 0.01, 0.085, 0.14, 0.09, GOLD, { ...o, rotX: 0.25 }),
    blob(0, y + 0.235, 0.05, 0.05, 0.07, 0.052, GOLD, { ...o, rotX: 0.2 }),
    blob(0, y + 0.3, 0.075, 0.046, 0.044, 0.056, GOLD, o),
    rod([0, y + 0.3, 0.115], [0, y + 0.275, 0.175], 0.024, GOLD_DARK, 6, 0.003),
    rod([-0.04, y + 0.02, 0.02], [-0.045, y - 0.04, 0.035], 0.022, GOLD_DARK, 6),
    rod([0.04, y + 0.02, 0.02], [0.045, y - 0.04, 0.035], 0.022, GOLD_DARK, 6),
    sheet(3, 6, (r, c) => [(c - 0.5) * (0.08 + r * 0.12), y + 0.02 - r * 0.07, -0.06 - r * 0.15 + 0.02 * Math.cos((c - 0.5) * 3)], GOLD),
  ];
  for (const side of [-1, 1]) {
    // Schwinge: gewölbte Deckfläche, leicht nach hinten geneigt und so auch von oben breit sichtbar
    parts.push(
      sheet(5, 14, (r, c) => {
        const x = 0.05 + c * 0.47;
        const front = 0.16 + 0.27 * Math.sin(c * 1.75);
        const chord = (0.2 + 0.13 * Math.sin(c * 2.4)) * (1 - 0.45 * c ** 4);
        const scallop = 1 + 0.12 * Math.abs(Math.sin(c * Math.PI * 4)) * r;
        return [side * x, y + front - r * chord * scallop, -0.01 - r * chord * 0.8 + 0.03 * Math.sin(r * 3.1)];
      }, GOLD)
    );
    // Runde Vorderkante und Federkiele
    const edge = [0, 0.25, 0.5, 0.75, 1].map((c) => new THREE.Vector3(side * (0.05 + c * 0.47), y + 0.16 + 0.27 * Math.sin(c * 1.75), -0.01));
    parts.push(paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(edge), 12, 0.022, 6), GOLD));
    for (const c of [0.3, 0.5, 0.7, 0.9]) {
      const x = side * (0.05 + c * 0.47);
      const top = y + 0.16 + 0.27 * Math.sin(c * 1.75);
      parts.push(rod([x, top - 0.03, -0.02], [x * 1.03, top - 0.23, -0.17], 0.011, GOLD_DARK, 5, 0.006));
    }
  }
  const geo = merge(parts);
  geo.translate(POLE_X, 0, POLE_Z);
  return geo;
}

function getKit(red, rim) {
  const key = `${red}|${rim}`;
  let kit = kits.get(key);
  if (!kit) {
    const material = (options) => new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, ...options });
    // Mit ?blender=1 kommen die Figurenteile aus der geladenen Datei (bis dahin leere Platzhalter)
    const figure = (build) => (useBlenderTroops ? new THREE.BufferGeometry() : build());
    kit = {
      ...(useBlenderTroops ? { man: createLegionaryMaterial(red, rim === red ? BRONZE : rim) } : {}),
      soft: material({ roughness: 0.66, metalness: 0.12 }),
      iron: material({ roughness: 0.3, metalness: 0.55 }),
      gold: material({ roughness: 0.3, metalness: 0.35, emissive: '#7a4a08', emissiveIntensity: 0.55 }),
      thigh: figure(buildThigh),
      shin: figure(buildShin),
      foot: figure(buildFoot),
      torso: figure(() => buildTorso(red)),
      armor: figure(buildArmor),
      shield: figure(() => buildShield(red, rim)),
      hold: figure(() => buildArm(false)),
      ready: figure(() => buildArm(true)),
      bearer: buildBearer(red),
      cloth: buildCloth(rim),
      wind: applyWind(material({ roughness: 0.66, metalness: 0.12 }), clothTime, {
        anchor: 'span',
        start: EAGLE_Y - 0.3,
        size: 0.42,
        amplitude: 0.05,
      }),
      eagle: buildEagle(),
    };
    kits.set(key, kit);
  }
  return kit;
}

/** Gibt alle geteilten Legions-Geometrien und -Materialien frei. */
export function disposeLegionKits() {
  for (const kit of kits.values()) {
    for (const value of Object.values(kit)) value.dispose();
  }
  kits.clear();
  disposeLegionaryAssets();
}

// Wiederverwendete Rechenobjekte (keine Allokationen pro Bild)
const dummy = new THREE.Object3D();
const manMatrix = new THREE.Matrix4();
const torsoMatrix = new THREE.Matrix4();
const partMatrix = new THREE.Matrix4();

function compose(x, y, z, rotX = 0, rotY = 0) {
  dummy.position.set(x, y, z);
  dummy.rotation.set(rotX, rotY, 0);
  dummy.updateMatrix();
  return dummy.matrix;
}

/** Der Adlerträger steht als letzter Mann in den gemeinsamen Instanz-Puffern. */
const BEARER = { x: 0, z: 0, ready: false, yaw: 0, legL: -0.2, legR: 0.16, lean: 0 };
const ALL = [...MEN, BEARER];

/**
 * @param {string} red Fraktionsfarbe (Waffenrock, Schilde, Fahnentuch) als Hex-Text
 * @param {string} rim Treuefarbe (Senat: Fraktionsfarbe, Klientel: eigene Farbe an Fahnentuch und Schildrand)
 * @returns {THREE.Group}
 */
export function buildLegion(red, rim) {
  const kit = getKit(red, rim);
  const group = new THREE.Group();
  const squad = new THREE.Group();
  squad.scale.setScalar(MODEL_SCALE);
  group.add(squad);

  const instanced = (geo, material, count) => {
    const mesh = new THREE.InstancedMesh(geo, material, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    looseBounds(mesh);
    squad.add(mesh);
    return mesh;
  };
  const man = kit.man || kit.soft;
  const [thighs, shins, feet] = [kit.thigh, kit.shin, kit.foot].map((geo) => instanced(geo, man, ALL.length * 2));
  const torsos = instanced(kit.torso, man, ALL.length);
  // Beim Blender-Legionär steckt der Panzer im Rumpf
  const armor = useBlenderTroops ? null : instanced(kit.armor, kit.iron, ALL.length);
  const shields = instanced(kit.shield, man, MEN.length);
  const holds = instanced(kit.hold, man, MEN.length - READY_COUNT);
  const readies = instanced(kit.ready, man, READY_COUNT);
  const moving = [torsos, armor, shields, holds, readies].filter((mesh) => mesh !== null);

  if (useBlenderTroops) {
    const slots = { Thigh: thighs, Shin: shins, Foot: feet, Torso: torsos, Shield: shields, ArmHold: holds, ArmReady: readies };
    for (const mesh of Object.values(slots)) mesh.visible = false;
    loadLegionaryParts().then((parts) => {
      for (const [name, mesh] of Object.entries(slots)) {
        mesh.geometry = parts[name];
        mesh.visible = true;
      }
    }).catch((error) => console.error('Blender-Legionär nicht ladbar:', error));
  }

  const bearer = new THREE.Group();
  for (const [geo, material] of [[kit.bearer, kit.soft], [kit.cloth, kit.wind], [kit.eagle, kit.gold]]) {
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    bearer.add(mesh);
  }
  squad.add(bearer);

  const stand = new FigureGround(ALL);
  let lastTime = NaN;
  let lastMarching = false;

  /**
   * Marschieren bzw. ruhiges Stehen; `time` ist Spielzeit und steht in der Pause.
   * @param {number} time
   * @param {boolean} marching
   * @param {import('./groundFigures.js').Ground | null} [ground]
   */
  const animate = (time, marching, ground) => {
    const moved = stand.begin(squad, ground, time, marching);
    if (!moved && time === lastTime && marching === lastMarching) return;
    lastTime = time;
    lastMarching = marching;
    let holdIndex = 0;
    let readyIndex = 0;
    for (let i = 0; i < ALL.length; i++) {
      const m = ALL[i];
      const isBearer = i === MEN.length;
      const phase = time * (marching ? 6 : 1.8) + i * 1.3;
      const wave = Math.sin(phase);
      // Gleichschritt im Marsch, im Stand atmet jeder für sich
      const step = Math.sin(time * 6 + (i % 2) * 0.2);
      const at = stand.pose(i, marching ? -0.018 * Math.abs(step) : (wave - 1) * 0.003, thighs, shins, feet);
      manMatrix.copy(compose(at.x, at.y, at.z, 0, m.yaw + (marching || isBearer ? 0 : Math.sin(phase * 0.6) * 0.035)));

      const lean = isBearer ? 0 : marching ? 0.05 : m.lean;
      torsoMatrix.multiplyMatrices(manMatrix, compose(0, HIP_Y, 0, lean));
      torsoMatrix.multiply(compose(0, -HIP_Y, 0));
      torsos.setMatrixAt(i, torsoMatrix);
      armor?.setMatrixAt(i, torsoMatrix);

      if (isBearer) {
        // Der Adler schwankt sanft um den Stand des Trägers
        bearer.position.set(at.x, at.y, at.z);
        bearer.rotation.set(
          Math.sin(time * (marching ? 6 : 1.1)) * 0.012,
          0,
          Math.sin(time * (marching ? 3 : 0.8)) * (marching ? 0.022 : 0.014)
        );
        continue;
      }
      shields.setMatrixAt(i, torsoMatrix);
      const swing = marching ? wave * 0.035 : Math.sin(phase * 0.9) * (m.ready ? 0.08 : 0.025);
      partMatrix.multiplyMatrices(torsoMatrix, compose(-0.13, SHOULDER_Y, 0, swing - lean));
      if (m.ready) readies.setMatrixAt(readyIndex++, partMatrix);
      else holds.setMatrixAt(holdIndex++, partMatrix);
    }
    for (let i = 0; i < moving.length; i++) moving[i].instanceMatrix.needsUpdate = true;
  };

  animate(0, false, null);
  group.userData.animate = animate;
  group.userData.ringRadius = 1.25;
  return group;
}
