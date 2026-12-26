// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { applyBlenderTroops } from './troopBlenderModel.js';
import { applyWind } from '../map/windCloth.js';
import { clothTime } from './clothTime.js';
import { merge, paint, rod, sheet } from './shipParts.js';
import { FigureGround, HIP_Y, looseBounds } from './groundFigures.js';
import { ball, buildFoot, buildShin, buildThigh, ring } from './centuriaModel.js';

/**
 * Karthagisch-numidische Plänkler (kleinster Landtrupp): fünf Männer in offener Formation,
 * kurze weiße oder sandfarbene Tunika, nackte Arme und Beine, kleiner runder Lederschild (Caetra),
 * Wurfspeere und ein schlichter Wimpel in Tyrisch-Purpur und Sandgold.
 * Blickrichtung +Z, Boden bei y = 0, rechte Hand auf -X. Jeder Mann steht per Bein-IK auf dem Gelände.
 *
 * Geometrien und Materialien werden einmal gebaut und von allen Trupps geteilt
 * (14 Meshes pro Trupp, Beine instanziert). Freigabe über `disposeSkirmisherKit()`.
 */

/** Gleicher Figurenmaßstab wie die römische Zenturie. */
const MODEL_SCALE = 0.62;
/** Schulter des Wurfarms relativ zur Hüfte (dort sitzt der Drehpunkt des Rumpfs). */
const SHOULDER = [-0.115, 0.72 - HIP_Y, 0];

const SKIN = '#9a623f';
const SAND = '#dcc391';
const WHITE = '#f3ecdd';
const PURPLE = '#6e2460';
const GOLD = '#d9b05c';
const HIDE = '#96582c';
const LEATHER = '#5a3519';
const WOOD = '#8a6036';
const IRON = '#9aa1a8';
const BRONZE = '#c9953f';
const HAIR = '#1f1611';

/** Abstände zwischen den Männern: Grundfläche wie die der römischen Zenturie. */
const SPREAD = 0.8;

/**
 * Standplatz, Haltung, Rumpfneigung und Aussehen je Mann.
 * `tint` tönt Haut und damit auch die instanzierten Beine leicht unterschiedlich.
 */
const FIGURES = [
  { pose: 'throw', x: -0.1, z: 0.62, yaw: 0.12, legL: -0.62, legR: 0.5, lean: -0.1, tunic: WHITE, hair: 'band', beard: true, tint: 1 },
  { pose: 'run', x: 0.66, z: 0.18, yaw: -0.14, legL: -0.62, legR: 0.55, lift: [0, 0.11], lean: 0.3, tunic: SAND, hair: 'curls', tint: 0.86 },
  { pose: 'kneel', x: 0.14, z: -0.02, yaw: -0.06, legL: -0.4, legR: 0.3, kneel: true, lean: 0.1, tunic: WHITE, hair: 'braids', tint: 1.1 },
  { pose: 'standard', x: 0.24, z: -0.64, yaw: 0.08, legL: -0.22, legR: 0.2, lean: 0, tunic: SAND, hair: 'topknot', beard: true, tint: 0.94 },
  { pose: 'aim', x: -0.66, z: -0.16, yaw: 0.3, legL: -0.46, legR: 0.4, lean: 0.04, tunic: SAND, hair: 'short', tint: 1.05 },
].map((f) => ({ ...f, x: f.x * SPREAD, z: f.z * SPREAD }));

/** @type {any} */
let kit = null;

const skinTone = (tint) => `#${new THREE.Color(SKIN).multiplyScalar(tint).getHexString()}`;

/** Leichter Wurfspeer mit kleiner Eisenspitze. */
function javelin(from, to) {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const neck = a.clone().lerp(b, 0.88).toArray();
  return [rod(from, neck, 0.012, WOOD, 6), rod(neck, to, 0.026, IRON, 5, 0.001)];
}

/** Runder, gewölbter Lederschild mit Wulstrand, Bronzebuckel und gemaltem Ring. */
function caetra(x, y, z, yaw, accent) {
  const radius = 0.15;
  const dome = (lift, tone) =>
    sheet(5, 24, (r, c) => {
      const angle = c * Math.PI * 2;
      return [Math.cos(angle) * radius * r, Math.sin(angle) * radius * r, lift + 0.05 * (1 - r * r)];
    }, tone);
  const circle = (r, tube, lift, tone) => paint(new THREE.TorusGeometry(r, tube, 8, 28).translate(0, 0, lift), tone);
  const geo = merge([
    dome(0.008, HIDE),
    dome(-0.008, LEATHER),
    circle(radius, 0.015, 0, LEATHER),
    circle(radius * 0.6, 0.008, 0.042, accent),
    ball(0, 0, 0.058, 0.036, 0.036, 0.026, BRONZE),
  ]);
  geo.rotateY(yaw);
  geo.translate(x, y, z);
  return geo;
}

/** Haare bzw. Stirnband; `y` ist die Kopfmitte. */
function hair(style, y) {
  const parts = [ball(0, y + 0.022, -0.012, 0.068, 0.062, 0.068, HAIR)];
  /** Kranz aus kleinen runden Locken */
  const curls = (count, radius, height, size) => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      parts.push(ball(Math.sin(a) * radius, y + height, Math.cos(a) * radius - 0.008, size, size, size, HAIR));
    }
  };
  if (style === 'curls') {
    curls(11, 0.052, 0.058, 0.026);
    curls(6, 0.028, 0.082, 0.028);
  } else if (style === 'band') {
    curls(9, 0.042, 0.072, 0.027);
    parts.push(ring(y + 0.034, 0.067, 0.011, PURPLE, 1.02, 0, -0.004));
    parts.push(rod([0, y + 0.034, -0.068], [-0.025, y - 0.05, -0.105], 0.012, PURPLE, 6, 0.006));
  } else if (style === 'braids') {
    for (let i = 0; i < 9; i++) {
      const a = Math.PI * (0.5 + i / 8);
      const x = Math.sin(a) * 0.062;
      const z = Math.cos(a) * 0.062 - 0.008;
      parts.push(rod([x, y + 0.03, z], [x * 1.25, y - 0.072, z * 1.15], 0.014, HAIR, 6, 0.009));
    }
    parts.push(ring(y + 0.04, 0.066, 0.009, GOLD, 1.02, 0, -0.008));
  } else if (style === 'topknot') {
    parts.push(ball(0, y + 0.1, -0.022, 0.032, 0.036, 0.032, HAIR));
    parts.push(ring(y + 0.036, 0.067, 0.012, WHITE, 1.02, 0, -0.004));
  } else {
    parts.push(ring(y + 0.038, 0.064, 0.008, LEATHER, 1.04, 0, -0.006));
  }
  return parts;
}

/** Rumpf, Kopf und Schildarm; Ursprung an der Hüfte. */
function buildTorso(f) {
  const skin = skinTone(f.tint);
  const trim = f.tunic === WHITE ? PURPLE : GOLD;
  const tunic = new THREE.LatheGeometry(
    [
      [0.001, 0.345], [0.146, 0.34], [0.118, 0.43], [0.086, 0.505], [0.102, 0.6],
      [0.116, 0.665], [0.1, 0.722], [0.05, 0.756], [0.001, 0.76],
    ].map(([r, y]) => new THREE.Vector2(r, y)),
    16
  );
  tunic.scale(1, 1, 0.84);

  // Linker Schildarm: je nach Haltung vorgestreckt oder an der Seite
  const [elbow, hand, shieldYaw] = {
    throw: [[0.19, 0.64, 0.09], [0.14, 0.62, 0.21], 0.25],
    run: [[0.19, 0.59, 0.01], [0.18, 0.55, 0.14], 0.7],
    kneel: [[0.16, 0.57, 0.07], [0.08, 0.55, 0.18], 0.1],
    standard: [[0.19, 0.58, -0.01], [0.2, 0.47, 0.07], 1],
    aim: [[0.18, 0.62, 0.07], [0.15, 0.58, 0.19], 0.4],
  }[f.pose];

  const parts = [
    paint(tunic, f.tunic),
    ring(0.505, 0.09, 0.015, LEATHER, 0.86),
    ring(0.352, 0.144, 0.008, trim, 0.84),
    // Tunika liegt nur auf der linken Schulter, die rechte bleibt frei
    paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(
      [[0.08, 0.72, 0.064], [0.012, 0.652, 0.103], [-0.082, 0.562, 0.073]].map((p) => new THREE.Vector3(...p))
    ), 12, 0.011, 6), trim),
    ball(0.104, 0.708, 0, 0.049, 0.045, 0.05, f.tunic),
    ball(-0.106, 0.71, 0, 0.044, 0.042, 0.044, skin),
    rod([0, 0.735, 0], [0, 0.81, 0.005], 0.033, skin, 8),
    ball(0, 0.838, 0.008, 0.061, 0.072, 0.063, skin),
    ball(-0.022, 0.846, 0.067, 0.008, 0.007, 0.006, HAIR),
    ball(0.022, 0.846, 0.067, 0.008, 0.007, 0.006, HAIR),
    ball(0, 0.826, 0.072, 0.012, 0.018, 0.012, skin),
    ...hair(f.hair, 0.838),
    // Schildarm
    rod([0.108, 0.71, 0], elbow, 0.034, skin, 8, 0.027),
    ball(elbow[0], elbow[1], elbow[2], 0.028, 0.028, 0.028, skin),
    rod(elbow, hand, 0.027, skin, 8, 0.021),
    ball(hand[0], hand[1], hand[2], 0.027, 0.027, 0.027, skin),
    caetra(hand[0] + 0.035, hand[1], hand[2] + 0.02, shieldYaw, trim),
  ];
  if (f.beard) parts.push(ball(0, 0.793, 0.045, 0.036, 0.034, 0.028, HAIR));
  // Ersatzspeere in der Schildhand
  if (f.pose !== 'standard') {
    const [x, y, z] = hand;
    parts.push(...javelin([x - 0.01, y - 0.24, z - 0.06], [x + 0.03, y + 0.42, z + 0.01]));
    parts.push(...javelin([x + 0.02, y - 0.22, z - 0.09], [x + 0.1, y + 0.39, z - 0.03]));
  }
  return merge(parts).translate(0, -HIP_Y, 0);
}

/** Rechter Arm samt Speer oder Wimpelstange; Ursprung an der Schulter (dort wird animiert). */
function buildArm(f) {
  const skin = skinTone(f.tint);
  const [elbow, hand] = {
    throw: [[-0.15, 0.04, -0.1], [-0.15, 0.2, -0.13]],
    run: [[-0.1, -0.08, -0.08], [-0.13, -0.05, 0.06]],
    kneel: [[-0.09, -0.11, -0.01], [-0.09, -0.04, 0.11]],
    standard: [[-0.08, -0.12, 0.02], [-0.09, -0.05, 0.13]],
    aim: [[-0.16, 0.05, -0.05], [-0.17, 0.2, 0.01]],
  }[f.pose];
  const parts = [
    rod([0, 0, 0], elbow, 0.034, skin, 8, 0.027),
    ball(elbow[0], elbow[1], elbow[2], 0.028, 0.028, 0.028, skin),
    rod(elbow, hand, 0.027, skin, 8, 0.021),
    ball(hand[0], hand[1], hand[2], 0.027, 0.027, 0.027, skin),
  ];
  const [x, y, z] = hand;
  if (f.pose === 'throw') {
    parts.push(...javelin([x, y - 0.07, z - 0.36], [x, y + 0.11, z + 0.54]));
  } else if (f.pose === 'run') {
    parts.push(...javelin([x, y - 0.06, z - 0.42], [x, y + 0.1, z + 0.46]));
  } else if (f.pose === 'kneel') {
    parts.push(...javelin([x, y - 0.22, z - 0.2], [x, y + 0.45, z + 0.4]));
  } else if (f.pose === 'aim') {
    parts.push(...javelin([x, y + 0.03, z - 0.44], [x, y - 0.04, z + 0.5]));
  } else {
    parts.push(rod([x, y - 0.38, z], [x, y + 0.72, z], 0.016, WOOD, 7));
    parts.push(ball(x, y + 0.73, z, 0.028, 0.034, 0.028, GOLD));
    parts.push(rod([x, y + 0.69, z], [x + 0.03, y + 0.69, z], 0.009, BRONZE, 6));
  }
  return merge(parts);
}

/** Zweifarbiger, spitz zulaufender Wimpel; Ursprung an der Stange. */
function buildPennant() {
  const strip = (from, to, color) =>
    sheet(2, 14, (r, c) => {
      const half = 0.13 * (1 - 0.8 * c);
      return [c * 0.44, half * (1 - 2 * (from + (to - from) * r)), 0];
    }, color);
  return merge([strip(0, 0.32, PURPLE), strip(0.32, 0.68, GOLD), strip(0.68, 1, PURPLE)]);
}

function getKit() {
  if (kit) return kit;
  const material = () =>
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.08, side: THREE.DoubleSide });
  kit = {
    material: material(),
    wind: applyWind(material(), clothTime, { anchor: 'left', start: 0, size: 0.44, amplitude: 0.05 }),
    // Schmaler und tiefer angesetzt, damit der Schenkel nicht durch die Tunika drückt
    thigh: buildThigh(SKIN, -0.07, 0.044),
    shin: buildShin(SKIN),
    foot: buildFoot(SKIN),
    pennant: buildPennant(),
  };
  FIGURES.forEach((f) => {
    kit[`torso_${f.pose}`] = buildTorso(f);
    kit[`arm_${f.pose}`] = buildArm(f);
  });
  return kit;
}

/** Gibt die geteilten Plänkler-Geometrien und -Materialien frei. */
export function disposeSkirmisherKit() {
  if (!kit) return;
  for (const value of Object.values(kit)) /** @type {any} */ (value).dispose();
  kit = null;
}

/** @returns {THREE.Group} */
export function buildSkirmishers() {
  const parts = getKit();
  const group = new THREE.Group();
  const squad = new THREE.Group();
  squad.scale.setScalar(MODEL_SCALE);
  group.add(squad);

  const add = (parent, geo, material = parts.material) => {
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const tone = new THREE.Color();
  const [thighs, shins, feet] = [parts.thigh, parts.shin, parts.foot].map((geo) => {
    const mesh = new THREE.InstancedMesh(geo, parts.material, FIGURES.length * 2);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < FIGURES.length * 2; i++) mesh.setColorAt(i, tone.setScalar(FIGURES[i >> 1].tint));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    looseBounds(mesh);
    squad.add(mesh);
    return mesh;
  });

  const men = FIGURES.map((f) => {
    const man = new THREE.Group();
    man.rotation.y = f.yaw;
    squad.add(man);

    const body = new THREE.Group();
    body.position.y = HIP_Y;
    body.rotation.x = f.lean;
    man.add(body);
    add(body, parts[`torso_${f.pose}`]);
    const arm = add(body, parts[`arm_${f.pose}`]);
    arm.position.fromArray(SHOULDER);
    if (f.pose === 'standard') {
      // Hängt an der Stange und macht die Armbewegung mit
      add(arm, parts.pennant, parts.wind).position.set(-0.09, 0.51, 0.13);
    }
    return { f, man, body, arm };
  });
  const stand = new FigureGround(FIGURES);
  let lastTime = NaN;

  /**
   * Laufen bzw. lauerndes Stehen; `time` ist Spielzeit und steht in der Pause.
   * @param {number} time
   * @param {boolean} marching
   * @param {import('./groundFigures.js').Ground | null} [ground]
   */
  const animate = (time, marching, ground) => {
    const moved = stand.begin(squad, ground, time, marching);
    if (!moved && time === lastTime) return;
    lastTime = time;
    for (let i = 0; i < men.length; i++) {
      const m = men[i];
      const phase = time * (marching ? 6 : 1.8) + i * 1.7;
      const wave = Math.sin(phase);
      const step = Math.sin(time * 6 + (i % 2) * 0.3);
      const at = stand.pose(i, marching ? -0.025 * Math.abs(step) : (wave - 1) * 0.004, thighs, shins, feet);
      m.man.position.set(at.x, at.y, at.z);
      m.man.rotation.y = at.yaw;
      // Im Lauf beugen sich alle leicht vor
      m.body.rotation.x = marching ? 0.2 : m.f.lean;
      m.body.rotation.y = marching ? wave * 0.07 : Math.sin(phase * 0.6) * 0.09;
      const reach = marching ? 0.12 : m.f.pose === 'throw' ? 0.26 : m.f.pose === 'aim' ? 0.14 : 0.03;
      m.arm.rotation.x = Math.sin(marching ? phase : phase * 0.9) * reach;
    }
  };

  animate(0, false, null);
  group.userData.animate = animate;
  applyBlenderTroops(group, 'skirmisher', parts);
  group.userData.ringRadius = 0.6;
  return group;
}
