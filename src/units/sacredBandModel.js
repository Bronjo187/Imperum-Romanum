// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { applyBlenderTroops } from './troopBlenderModel.js';
import { merge, paint, rod, sheet } from './shipParts.js';
import { FigureGround, HIP_Y, looseBounds, toAnkle, toKnee } from './groundFigures.js';
import { applyWind } from '../map/windCloth.js';
import { clothTime } from './clothTime.js';

/**
 * Volle karthagische Armee (Stärke 4/4), die Heilige Schar: breites, dichtes Karree aus 34 Elitekriegern
 * mit Bronze-Muskelpanzern und Silber-Schuppenpanzern, hohen Kammhelmen mit Federbusch, purpur-goldenen
 * Umhängen, Rundschilden und Speeren. In der Mitte die hohe punische Standarte mit Mondsichel,
 * Sonnenscheibe und Tanit-Zeichen; sie dreht sich immer zum Betrachter.
 * Gleicher Figurenmaßstab wie die römische Legion. Blickrichtung +Z, Boden bei y = 0, rechte Hand auf -X.
 *
 * Geometrien und Materialien werden je Purpurton geteilt; die Männer sind instanziert
 * (13 Meshes pro Armee). Freigabe über `disposeSacredBandKits()`.
 */

/** Wie bei der römischen Legion, damit die Figuren gleich groß sind. */
const MODEL_SCALE = 0.62;
const SHOULDER_Y = 0.72;

const SKIN = '#b57a4e';
const BEARD = '#2c201a';
const EYE = '#221913';
const BRONZE = '#d29a45';
const BRONZE_LIGHT = '#edbc62';
const BRONZE_DARK = '#8c5f26';
const SILVER = '#dde3ea';
const SILVER_DARK = '#9aa5b2';
const LINEN = '#eee4cd';
const PURPLE_DARK = '#4a163f';
const GOLD = '#f4bd2c';
const GOLD_DARK = '#c58a1b';
const LEATHER = '#59351c';
const WOOD = '#7a5230';
const FEATHER = '#f6efe0';

const COLUMNS = 9;
const SPACING_X = 0.34;
const ROWS = [0.69, 0.23, -0.23, -0.69];

/** Standplätze; die Mitte der beiden inneren Reihen bleibt für den Standartenträger frei. */
const MEN = ROWS.flatMap((z, row) =>
  Array.from({ length: COLUMNS }, (_, c) => ({ x: (c - (COLUMNS - 1) / 2) * SPACING_X, z, row, c }))
)
  .filter((m) => !(m.c === (COLUMNS - 1) / 2 && (m.row === 1 || m.row === 2)))
  .map((m, i) => {
    // Die Flanken drehen ihre Schilde nach außen: Schildwall auch an den Seiten
    const flank = m.c === 0 ? -1 : m.c === COLUMNS - 1 ? 1 : 0;
    return {
      x: m.x,
      z: m.z,
      ready: m.row === 0 && m.c % 2 === 1,
      scale: (m.row + m.c) % 2 === 1,
      yaw: flank * (m.row === 0 ? 0.45 : 0.95) + ((i % 3) - 1) * 0.04,
      legL: -0.3 + (i % 2) * 0.05,
      legR: 0.24 - (i % 3) * 0.03,
      lean: m.row === 0 ? 0.07 : 0.02,
    };
  });

/** Der Standartenträger steht als letzter Mann in den gemeinsamen Instanz-Puffern. */
const BEARER = { bearer: true, x: 0, z: 0, ready: false, scale: false, yaw: 0, legL: -0.2, legR: 0.16, lean: 0 };
const ALL = [...MEN, BEARER];

const READY_COUNT = MEN.filter((m) => m.ready).length;
const SCALE_COUNT = MEN.filter((m) => m.scale).length;

/** @type {Map<string, any>} */
const kits = new Map();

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

/** Runder Wulst entlang von Punkten. */
function tube(points, r, color, segments = 16, closed = false) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), closed);
  return paint(new THREE.TubeGeometry(curve, segments, r, 6, closed), color);
}

/** Oberschenkel; Ursprung an der Hüfte. */
function buildThigh() {
  return merge([
    rod([0, 0.02, 0], [0, -0.215, 0.012], 0.058, SKIN, 7, 0.039),
    blob(0, -0.215, 0.012, 0.04, 0.043, 0.041, BRONZE_LIGHT, { w: 7, h: 5 }),
  ]);
}

/** Unterschenkel mit bronzener Beinschiene; Ursprung am Knie. */
function buildShin() {
  return toKnee(merge([
    rod([0, -0.215, 0.012], [0, -0.3, -0.004], 0.04, BRONZE_LIGHT, 8, 0.046),
    rod([0, -0.3, -0.004], [0, -0.42, 0], 0.046, BRONZE, 8, 0.028),
    rod([0, -0.245, 0.02], [0, -0.39, 0.014], 0.026, BRONZE_LIGHT, 5, 0.014),
    rod([0, -0.425, 0], [0, -0.41, 0], 0.034, BRONZE_DARK, 7),
  ]));
}

/** Fuß mit Sandale; Ursprung am Knöchel. */
function buildFoot() {
  return toAnkle(merge([
    blob(0, -0.437, 0.03, 0.035, 0.023, 0.066, SKIN, { w: 7, h: 5 }),
    blob(0, -0.453, 0.033, 0.042, 0.011, 0.077, LEATHER, { w: 7, h: 4 }),
  ]));
}

/** Untergewand, Lederstreifen, bärtiges Gesicht, Helmbusch und Schwert. */
function buildTorso(purple) {
  const parts = [
    lathe([[0.001, 0.37], [0.152, 0.33], [0.143, 0.39], [0.122, 0.45], [0.108, 0.51]], LINEN),
    hoop(0.338, 0.15, 0.011, purple, 0.76),
    blob(-0.14, 0.675, 0, 0.05, 0.058, 0.058, LINEN),
    blob(0.14, 0.675, 0, 0.05, 0.058, 0.058, LINEN),
    hoop(0.492, 0.12, 0.019, purple, 0.78),
    stud(0, 0.492, 0.108, 0.022, GOLD),
    rod([0, 0.75, 0], [0, 0.81, 0.005], 0.034, SKIN, 7),
    blob(0, 0.838, 0.008, 0.062, 0.072, 0.064, SKIN, { w: 10, h: 8 }),
    stud(-0.022, 0.848, 0.069, 0.008, EYE),
    stud(0.022, 0.848, 0.069, 0.008, EYE),
    blob(0, 0.83, 0.075, 0.012, 0.019, 0.013, SKIN, { w: 5, h: 4 }),
    // Voller, runder Bart
    blob(0, 0.79, 0.044, 0.046, 0.042, 0.034, BEARD),
    blob(0, 0.766, 0.052, 0.028, 0.03, 0.022, BEARD, { w: 6, h: 5 }),
    // Schwert an der linken Hüfte
    rod([0.14, 0.49, -0.02], [0.19, 0.29, -0.09], 0.022, LEATHER, 6, 0.013),
    blob(0.137, 0.51, -0.015, 0.022, 0.02, 0.022, GOLD, { w: 6, h: 4 }),
  ];
  // Pteryges: breite Leinenstreifen mit purpurner Spitze rundum
  for (let i = 0; i < 12; i++) {
    const angle = ((i + 0.5) / 12) * Math.PI * 2;
    const at = (r, y) => [Math.sin(angle) * r, y, Math.cos(angle) * r * 0.78];
    parts.push(
      rod(at(0.122, 0.49), at(0.155, 0.385), 0.024, i % 2 ? LINEN : '#d9cdb0', 4, 0.022),
      rod(at(0.155, 0.385), at(0.165, 0.35), 0.022, purple, 4, 0.019),
      blob(...at(0.168, 0.345), 0.012, 0.012, 0.012, GOLD, { w: 5, h: 3 })
    );
  }
  // Federbusch: hoher Kamm von der Stirn bis in den Nacken, unten Purpur, oben weiß
  const crest = (side, from, to, color) =>
    sheet(2, 12, (r, c) => {
      const angle = -1.05 + c * 2.75;
      const height = 0.088 + from * 0.1 + (to - from) * 0.1 * r;
      const scallop = 1 + 0.035 * Math.abs(Math.sin(c * Math.PI * 7)) * r * to;
      const thick = side * 0.03 * Math.sin(Math.PI * (0.12 + 0.76 * (from + (to - from) * r))) * Math.sin(Math.PI * (0.06 + c * 0.88));
      return [thick, 0.868 + Math.cos(angle) * height * scallop * 1.08, -Math.sin(angle) * height * scallop];
    }, color);
  for (const side of [-1, 1]) {
    parts.push(crest(side, 0, 0.5, purple), crest(side, 0.5, 1, FEATHER));
    // Seitliche Federn
    parts.push(
      blob(side * 0.086, 0.945, -0.02, 0.011, 0.075, 0.022, FEATHER, { rotZ: -side * 0.45, rotX: -0.35, w: 6, h: 5 }),
      blob(side * 0.112, 1.0, -0.045, 0.01, 0.028, 0.014, purple, { rotZ: -side * 0.45, rotX: -0.35, w: 5, h: 4 })
    );
  }
  return merge(parts);
}

/** Purpurner Umhang mit goldener Borte, hängt von den Schultern bis zur Wade. */
function buildCloak(purple) {
  const point = (from, to) => (r, c) => {
    const t = from + (to - from) * r;
    const angle = Math.PI + (c - 0.5) * (2.2 - t * 0.35);
    const reach = 0.12 + 0.11 * Math.sin(Math.min(1, t * 1.6) * 1.35) + 0.012 * Math.sin(c * 16) * t;
    return [Math.sin(angle) * reach * 1.08, 0.758 - t * 0.49, Math.cos(angle) * reach * 0.9 - 0.012];
  };
  // Etwas leuchtender als die Fraktionsfarbe, damit das Purpur auch klein noch wirkt
  const bright = `#${new THREE.Color(purple).offsetHSL(0, 0.08, 0.05).getHexString()}`;
  return merge([
    sheet(6, 12, point(0, 0.82), bright),
    sheet(1, 12, point(0.82, 0.93), GOLD),
    sheet(1, 12, point(0.93, 1), PURPLE_DARK),
    blob(-0.105, 0.738, 0.06, 0.024, 0.024, 0.016, GOLD, { w: 6, h: 4 }),
    blob(0.105, 0.738, 0.06, 0.024, 0.024, 0.016, GOLD, { w: 6, h: 4 }),
  ]);
}

/** Hoher Helm mit Stirnband, Wangenklappen, Nackenschutz und Kammträger. */
function helmet(metal, trim) {
  return [
    paint(new THREE.SphereGeometry(0.083, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1.14, 1.04).translate(0, 0.864, 0), metal),
    hoop(0.868, 0.084, 0.01, trim),
    sheet(2, 10, (r, c) => {
      const angle = Math.PI + (c - 0.5) * 2.6;
      const reach = 0.08 + r * 0.04 * Math.cos((c - 0.5) * 2.2);
      return [Math.sin(angle) * reach, 0.866 - 0.058 * r, Math.cos(angle) * reach];
    }, metal),
    blob(-0.068, 0.818, 0.032, 0.012, 0.05, 0.032, metal),
    blob(0.068, 0.818, 0.032, 0.012, 0.05, 0.032, metal),
    rod([0, 0.945, 0], [0, 0.975, 0], 0.016, trim, 6),
  ];
}

/** Bronzener Muskelpanzer mit silbernen Schulterklappen. */
function buildMuscleArmor() {
  const parts = [
    lathe([[0.114, 0.502], [0.127, 0.515], [0.114, 0.56], [0.12, 0.61], [0.14, 0.675], [0.137, 0.72], [0.1, 0.765], [0.052, 0.785]], BRONZE),
    blob(-0.052, 0.678, 0.076, 0.056, 0.044, 0.038, BRONZE_LIGHT),
    blob(0.052, 0.678, 0.076, 0.056, 0.044, 0.038, BRONZE_LIGHT),
    hoop(0.508, 0.125, 0.01, BRONZE_DARK, 0.77),
    hoop(0.782, 0.052, 0.01, SILVER, 0.9),
    ...helmet(BRONZE, SILVER),
  ];
  for (const y of [0.548, 0.585, 0.622]) {
    for (const side of [-1, 1]) parts.push(blob(side * 0.026, y, 0.084, 0.026, 0.019, 0.016, BRONZE_LIGHT, { w: 7, h: 5 }));
  }
  for (const side of [-1, 1]) {
    parts.push(
      blob(side * 0.126, 0.73, 0, 0.062, 0.034, 0.078, SILVER, { rotZ: -side * 0.35, w: 10, h: 6 }),
      blob(side * 0.156, 0.705, 0, 0.042, 0.026, 0.066, SILVER_DARK, { rotZ: -side * 0.65, w: 10, h: 6 })
    );
  }
  return merge(parts);
}

/** Schuppenpanzer: überlappende Bogenreihen in Silber und Bronze. */
function buildScaleArmor() {
  const parts = [];
  for (let i = 0; i < 6; i++) {
    const y = 0.505 + i * 0.039;
    const r = 0.118 + Math.sin((i / 6) * 2.6) * 0.022;
    parts.push(
      sheet(2, 36, (row, c) => {
        const angle = c * Math.PI * 2;
        const scallop = Math.abs(Math.sin(angle * 9 + (i % 2) * (Math.PI / 2)));
        const reach = r + row * 0.012 - (1 - row) * 0.004;
        return [Math.sin(angle) * reach, y + 0.044 - row * (0.038 + 0.018 * scallop), Math.cos(angle) * reach * 0.78];
      }, i === 2 ? BRONZE_LIGHT : i % 2 ? SILVER : SILVER_DARK)
    );
  }
  parts.push(
    lathe([[0.136, 0.71], [0.13, 0.735], [0.098, 0.766], [0.052, 0.785]], SILVER),
    hoop(0.782, 0.052, 0.01, BRONZE, 0.9),
    stud(0, 0.7, 0.112, 0.024, GOLD),
    ...helmet(SILVER, BRONZE_LIGHT)
  );
  for (const side of [-1, 1]) {
    parts.push(
      blob(side * 0.128, 0.73, 0, 0.064, 0.034, 0.078, BRONZE_LIGHT, { rotZ: -side * 0.35, w: 10, h: 6 }),
      blob(side * 0.158, 0.702, 0, 0.04, 0.026, 0.066, BRONZE, { rotZ: -side * 0.65, w: 10, h: 6 })
    );
  }
  return merge(parts);
}

/** Großer, gewölbter Rundschild mit Sonne und Mondsichel, samt Schildarm. */
function buildShield(purple, accent) {
  const radius = 0.182;
  const dome = (r) => 0.055 * (1 - r * r);
  const disc = (from, to, color, lift = 0, rows = 2) =>
    sheet(rows, 28, (r, c) => {
      const d = from + (to - from) * r;
      const angle = c * Math.PI * 2;
      return [Math.cos(angle) * d * radius, Math.sin(angle) * d * radius, dome(d) + lift];
    }, color);
  const on = (x, y, lift) => [x, y, dome(Math.hypot(x, y) / radius) + lift];
  const rim = Array.from({ length: 24 }, (_, i) => {
    const angle = (i / 24) * Math.PI * 2;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius, 0];
  });
  const crescent = Array.from({ length: 9 }, (_, i) => {
    const angle = Math.PI * (1.12 + (i / 8) * 0.76);
    return on(Math.cos(angle) * 0.085, Math.sin(angle) * 0.085 + 0.012, 0.012);
  });
  const shield = merge([
    disc(0.001, 0.5, purple, 0, 3),
    disc(0.5, 0.63, SILVER),
    disc(0.63, 1, BRONZE_LIGHT),
    disc(0.001, 1, LEATHER, -0.016, 3),
    tube(rim, 0.014, accent, 32, true),
    tube(crescent, 0.012, GOLD, 12),
    blob(...on(0, 0.028, 0.004), 0.033, 0.033, 0.016, GOLD),
    ...Array.from({ length: 8 }, (_, i) => {
      const angle = (i / 8) * Math.PI * 2;
      return stud(...on(Math.cos(angle) * 0.148, Math.sin(angle) * 0.148, 0.004), 0.011, SILVER);
    }),
  ]);
  shield.rotateX(-0.08);
  shield.rotateY(0.16);
  shield.translate(0.115, 0.55, 0.185);
  return merge([
    shield,
    rod([0.15, 0.68, 0], [0.18, 0.56, 0.035], 0.036, SKIN, 7, 0.028),
    rod([0.18, 0.56, 0.035], [0.12, 0.55, 0.16], 0.029, SKIN, 7, 0.022),
  ]);
}

/** Langer Speer: Holzschaft, blattförmige Spitze, Fuß aus Bronze. */
function spear(from, to) {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const at = (t) => a.clone().lerp(b, t).toArray();
  return [
    rod(from, at(0.9), 0.014, WOOD, 6),
    rod(at(0.88), at(0.93), 0.012, SILVER, 6, 0.032),
    rod(at(0.93), to, 0.032, SILVER, 6, 0.001),
    rod(at(0), at(0.07), 0.002, BRONZE, 5, 0.019),
  ];
}

/** Rechter Arm samt Speer; Ursprung an der Schulter (dort wird animiert). */
function buildArm(ready) {
  const [elbow, hand] = ready
    ? [[-0.085, -0.11, -0.07], [-0.09, -0.02, 0.06]]
    : [[-0.07, -0.16, -0.02], [-0.075, -0.13, 0.09]];
  const [x, y, z] = hand;
  return merge([
    rod([-0.03, -0.03, 0], elbow, 0.037, SKIN, 7, 0.028),
    blob(elbow[0], elbow[1], elbow[2], 0.029, 0.029, 0.029, SKIN, { w: 6, h: 5 }),
    rod(elbow, hand, 0.029, SKIN, 7, 0.022),
    rod([x, y + (elbow[1] - y) * 0.45, z + (elbow[2] - z) * 0.45], hand, 0.031, BRONZE, 7, 0.027),
    blob(x, y, z, 0.029, 0.029, 0.029, SKIN, { w: 6, h: 5 }),
    ...(ready
      ? spear([x, y - 0.2, z - 0.5], [x + 0.01, y + 0.24, z + 0.85])
      : spear([x, y - 0.55, z], [x - 0.008, y + 0.92, z - 0.05])),
  ]);
}

const POLE_X = -0.02;
const POLE_Z = 0.17;
/** Drehpunkt des Feldzeichens am oberen Ende der Stange. */
const HEAD_Y = 2.1;
/** Abstand des Tuchs vor der Stange samt Ringen. */
const CLOTH_Z = 0.058;

/** Beide Arme des Trägers und die Stange mit Ringen. */
function buildPole(purple) {
  const parts = [
    rod([-0.15, 0.68, 0], [-0.18, 0.57, 0.08], 0.036, SKIN, 7, 0.028),
    rod([-0.18, 0.57, 0.08], [POLE_X, 0.6, POLE_Z], 0.029, SKIN, 7, 0.022),
    rod([0.15, 0.68, 0], [0.17, 0.62, 0.1], 0.036, SKIN, 7, 0.028),
    rod([0.17, 0.62, 0.1], [POLE_X, 0.76, POLE_Z], 0.029, SKIN, 7, 0.022),
    blob(POLE_X, 0.6, POLE_Z, 0.032, 0.03, 0.032, SKIN, { w: 6, h: 5 }),
    blob(POLE_X, 0.76, POLE_Z, 0.032, 0.03, 0.032, SKIN, { w: 6, h: 5 }),
    rod([POLE_X, 0.02, POLE_Z], [POLE_X, HEAD_Y, POLE_Z], 0.028, WOOD, 8, 0.024),
  ];
  for (const [y, color] of [[1.15, BRONZE_LIGHT], [1.4, purple], [1.5, GOLD]]) {
    parts.push(blob(POLE_X, y, POLE_Z, 0.042, 0.03, 0.042, color));
  }
  return merge(parts);
}

/** Purpurnes Fahnentuch unter den Himmelszeichen (Koordinaten um den Drehpunkt). */
function buildBanner(purple) {
  const point = (from, to) => (r, c) => {
    const t = from + (to - from) * r;
    return [(c - 0.5) * 0.52, -0.1 - t * 0.52 - 0.035 * Math.abs(Math.sin(c * Math.PI * 4)) * t ** 6, CLOTH_Z + Math.sin(c * 9 + t * 2) * 0.012 * t];
  };
  return merge([
    sheet(6, 16, point(0, 0.86), purple),
    sheet(1, 16, point(0.86, 1), GOLD),
  ]);
}

/**
 * Feldzeichen: Tanit-Zeichen auf dem Tuch (vorn und hinten), darüber Sonnenscheibe und Mondsichel.
 * Ursprung am Drehpunkt.
 */
function buildEmblem() {
  const parts = [
    rod([-0.31, -0.08, 0.035], [0.31, -0.08, 0.035], 0.022, GOLD, 8),
    blob(-0.32, -0.08, 0.035, 0.038, 0.038, 0.038, GOLD),
    blob(0.32, -0.08, 0.035, 0.038, 0.038, 0.038, GOLD),
    rod([0, -0.1, 0], [0, 0.55, 0], 0.024, GOLD_DARK, 8),
    // Quasten
    ...[-1, 1].flatMap((side) => [
      rod([side * 0.31, -0.1, 0.035], [side * 0.33, -0.34, 0.035], 0.01, GOLD_DARK, 5),
      blob(side * 0.333, -0.38, 0.035, 0.026, 0.055, 0.026, FEATHER),
    ]),
    // Sonnenscheibe mit Reif
    blob(0, 0.17, 0, 0.165, 0.165, 0.042, GOLD, { w: 20, h: 10 }),
    paint(new THREE.TorusGeometry(0.17, 0.018, 6, 28).translate(0, 0.17, 0), GOLD_DARK),
    blob(0, 0.17, 0, 0.055, 0.055, 0.058, BRONZE_LIGHT),
  ];
  // Liegende Mondsichel: breit in der Mitte, spitze Hörner nach oben
  for (const z of [0.022, -0.022]) {
    parts.push(
      sheet(3, 28, (r, c) => {
        const angle = Math.PI * (0.94 + c * 1.12);
        const width = 0.125 * Math.sin(Math.PI * c) ** 0.8;
        const reach = 0.3 - r * width;
        return [Math.cos(angle) * reach, 0.56 + Math.sin(angle) * reach, z * Math.sin(Math.PI * c) * (0.4 + Math.sin(Math.PI * r))];
      }, SILVER)
    );
  }
  parts.push(blob(0, 0.57, 0, 0.042, 0.042, 0.042, GOLD));
  // Tanit: Dreieck, waagrechter Balken mit hochgebogenen Enden, Kopfscheibe
  for (const z of [CLOTH_Z + 0.022, CLOTH_Z - 0.022]) {
    const bar = 0.017;
    parts.push(
      tube([[-0.14, -0.55, z], [0, -0.55, z], [0.14, -0.55, z]], bar, GOLD, 2),
      rod([-0.14, -0.55, z], [0, -0.33, z], bar, GOLD, 6),
      rod([0.14, -0.55, z], [0, -0.33, z], bar, GOLD, 6),
      sheet(1, 1, (r, c) => [(c - 0.5) * 0.25 * r, -0.34 - r * 0.2, CLOTH_Z + (z - CLOTH_Z) * 0.8], GOLD_DARK),
      tube([[-0.165, -0.265, z], [-0.15, -0.33, z], [0, -0.33, z], [0.15, -0.33, z], [0.165, -0.265, z]], bar, GOLD, 20),
      blob(0, -0.245, z, 0.063, 0.063, 0.018, GOLD, { w: 14, h: 8 })
    );
  }
  return merge(parts);
}

function getKit(purple, accent) {
  const key = `${purple}|${accent}`;
  let kit = kits.get(key);
  if (!kit) {
    const material = (options) => new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, ...options });
    const cloth = { roughness: 0.66, metalness: 0.1 };
    const windy = (anchor, start, size, amplitude) => applyWind(material(cloth), clothTime, { anchor, start, size, amplitude });
    kit = {
      soft: material(cloth),
      polish: material({ roughness: 0.34, metalness: 0.38, emissive: '#2a1c08', emissiveIntensity: 0.4 }),
      shine: material({ roughness: 0.26, metalness: 0.52, emissive: '#3a2c14', emissiveIntensity: 0.45 }),
      gold: material({ roughness: 0.3, metalness: 0.35, emissive: '#7a5a20', emissiveIntensity: 0.55 }),
      cloakWind: windy('top', 0.74, 0.47, 0.018),
      bannerWind: windy('top', -0.1, 0.52, 0.012),
      thigh: buildThigh(),
      shin: buildShin(),
      foot: buildFoot(),
      torso: buildTorso(purple),
      cloak: buildCloak(purple),
      muscle: buildMuscleArmor(),
      scales: buildScaleArmor(),
      shield: buildShield(purple, accent),
      hold: buildArm(false),
      ready: buildArm(true),
      pole: buildPole(purple),
      banner: buildBanner(purple),
      emblem: buildEmblem(),
    };
    kits.set(key, kit);
  }
  return kit;
}

/** Gibt alle geteilten Geometrien und Materialien der Heiligen Schar frei. */
export function disposeSacredBandKits() {
  for (const kit of kits.values()) {
    for (const value of Object.values(kit)) value.dispose();
  }
  kits.clear();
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

/**
 * @param {string} purple Fraktionsfarbe (Umhänge, Federbusch, Standarte) als Hex-Text
 * @param {string} [accent] Schildrand (Senat/Rat: Gold)
 * @returns {THREE.Group}
 */
export function buildSacredBand(purple, accent = GOLD) {
  const kit = getKit(purple, accent);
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
  const [thighs, shins, feet] = [kit.thigh, kit.shin, kit.foot].map((geo) => instanced(geo, kit.soft, ALL.length * 2));
  // Beinschienen glänzen wie die Panzer
  shins.material = kit.polish;
  const torsos = instanced(kit.torso, kit.soft, ALL.length);
  const cloaks = instanced(kit.cloak, kit.cloakWind, ALL.length);
  const muscles = instanced(kit.muscle, kit.shine, ALL.length - SCALE_COUNT);
  const scales = instanced(kit.scales, kit.shine, SCALE_COUNT);
  const shields = instanced(kit.shield, kit.polish, MEN.length);
  const holds = instanced(kit.hold, kit.soft, MEN.length - READY_COUNT);
  const readies = instanced(kit.ready, kit.soft, READY_COUNT);
  const moving = [torsos, cloaks, muscles, scales, shields, holds, readies];

  const single = (geo, material, parent) => {
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const bearer = new THREE.Group();
  single(kit.pole, kit.soft, bearer);
  const head = new THREE.Group();
  head.position.set(POLE_X, HEAD_Y, POLE_Z);
  head.rotation.order = 'YXZ';
  single(kit.banner, kit.bannerWind, head);
  const emblem = single(kit.emblem, kit.gold, head);
  bearer.add(head);
  squad.add(bearer);

  // Blickrichtung zur Kamera merken (ohne Allokation); gilt ab dem nächsten Bild
  let viewYaw = 0;
  let viewPitch = 0.8;
  emblem.onBeforeRender = (_renderer, _scene, camera) => {
    const e = camera.matrixWorld.elements;
    viewYaw = Math.atan2(e[8], e[10]);
    viewPitch = Math.asin(Math.max(-1, Math.min(1, e[9])));
  };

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
    // Feldzeichen zum Betrachter drehen und nach hinten neigen (läuft auch in der Pause)
    const m = squad.matrixWorld.elements;
    head.rotation.y = viewYaw - Math.atan2(m[8], m[10]);
    head.rotation.x = -viewPitch * 0.55;
    if (!moved && time === lastTime && marching === lastMarching) return;
    lastTime = time;
    lastMarching = marching;
    let holdIndex = 0;
    let readyIndex = 0;
    let muscleIndex = 0;
    let scaleIndex = 0;
    for (let i = 0; i < ALL.length; i++) {
      const man = ALL[i];
      const isBearer = i === MEN.length;
      const phase = time * (marching ? 6 : 1.8) + i * 1.3;
      const wave = Math.sin(phase);
      // Gleichschritt im Marsch, im Stand atmet jeder für sich
      const step = Math.sin(time * 6 + (i % 2) * 0.2);
      const at = stand.pose(i, marching ? -0.018 * Math.abs(step) : (wave - 1) * 0.003, thighs, shins, feet);
      manMatrix.copy(compose(at.x, at.y, at.z, 0, at.yaw + (marching || isBearer ? 0 : Math.sin(phase * 0.6) * 0.03)));

      const lean = isBearer ? 0 : marching ? 0.05 : man.lean;
      torsoMatrix.multiplyMatrices(manMatrix, compose(0, HIP_Y, 0, lean));
      torsoMatrix.multiply(compose(0, -HIP_Y, 0));
      torsos.setMatrixAt(i, torsoMatrix);
      cloaks.setMatrixAt(i, torsoMatrix);
      if (man.scale) scales.setMatrixAt(scaleIndex++, torsoMatrix);
      else muscles.setMatrixAt(muscleIndex++, torsoMatrix);

      if (isBearer) {
        bearer.position.set(at.x, at.y, at.z);
        bearer.rotation.set(
          Math.sin(time * (marching ? 6 : 1.1)) * 0.01,
          0,
          Math.sin(time * (marching ? 3 : 0.8)) * (marching ? 0.018 : 0.012)
        );
        continue;
      }
      shields.setMatrixAt(i, torsoMatrix);
      const swing = marching ? wave * 0.03 : Math.sin(phase * 0.9) * (man.ready ? 0.06 : 0.02);
      partMatrix.multiplyMatrices(torsoMatrix, compose(-0.13, SHOULDER_Y, 0, swing - lean));
      if (man.ready) readies.setMatrixAt(readyIndex++, partMatrix);
      else holds.setMatrixAt(holdIndex++, partMatrix);
    }
    for (let i = 0; i < moving.length; i++) moving[i].instanceMatrix.needsUpdate = true;
  };

  animate(0, false, null);
  group.userData.animate = animate;
  applyBlenderTroops(group, 'sacred', kit, { main: purple, accent });
  group.userData.ringRadius = 1.25;
  return group;
}
