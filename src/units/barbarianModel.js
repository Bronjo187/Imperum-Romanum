// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { applyBlenderTroops } from './troopBlenderModel.js';
import { merge, paint, rod as beam } from './shipParts.js';
import { FigureGround, HIP_Y, looseBounds } from './groundFigures.js';
import { ball, buildFoot, buildShin, buildThigh, ring } from './centuriaModel.js';

/**
 * Barbaren-Plünderer: fünf zerlumpte Männer, jeder mit eigenem Werkzeug (Knüppel, Holzfällerbeil,
 * Signalhorn, Fackel, geraubte Amphore). Im Stand lungern sie um Feuer und Beutekiste, im Marsch
 * ziehen sie als lockerer Haufen. Blickrichtung +Z, Boden bei y = 0, rechte Hand auf -X.
 *
 * Geometrien und Material werden einmal gebaut und von allen Trupps geteilt.
 * Freigabe über `disposeBarbarianKit()`.
 */

const MODEL_SCALE = 0.66;
const SHOULDER = [-0.115, 0.72 - HIP_Y, 0];

const SKIN = '#a8744f';
const EARTH = '#5c432c';
const DARK = '#3b2d21';
const GREY = '#6d685e';
const MOSS = '#4b5632';
const OCHRE = '#7d6236';
const FUR = '#8a7358';
const LEATHER = '#3f2815';
const WOOD = '#7d5630';
const WOOD_LIGHT = '#a98455';
const IRON = '#8d949b';
const HORN = '#d8c497';
const CLAY = '#a5603a';
const ASH = '#3a332e';

/** Aussehen je Mann; `camp` = Platz am Feuer, `march` = Platz im Zug. */
const FIGURES = [
  { pose: 'club', tunic: EARTH, cape: MOSS, head: 'wild', hair: '#3a2414', camp: [-0.68, 0.34, 2.2], march: [-0.46, 0.34, 0.08], legs: [-0.34, 0.3] },
  { pose: 'axe', tunic: MOSS, cape: DARK, head: 'hood', hair: '#5a4632', camp: [0.66, 0.44, -0.7], march: [0.42, 0.5, -0.06], legs: [-0.3, 0.34] },
  { pose: 'horn', tunic: GREY, cape: EARTH, head: 'bald', hair: '#8d877c', camp: [0.06, -0.74, 3.0], march: [0.02, -0.12, 0.02], legs: [-0.2, 0.2] },
  { pose: 'torch', tunic: DARK, cape: GREY, head: 'hood', hair: '#22160d', camp: [-0.6, -0.42, 0.55], march: [-0.34, -0.6, -0.04], legs: [-0.42, 0.34] },
  { pose: 'loot', tunic: OCHRE, cape: MOSS, head: 'wild', hair: '#8a4f22', camp: [0.72, -0.28, 1.9], march: [0.48, -0.52, 0.1], legs: [-0.5, 0.42] },
];

/** Rechter Arm je Pose: Ellbogen und Hand relativ zur Schulter. */
const RIGHT_ARM = {
  club: [[-0.09, -0.11, 0.0], [-0.12, -0.19, 0.12]],
  axe: [[-0.09, -0.08, 0.08], [-0.03, -0.04, 0.17]],
  horn: [[-0.08, -0.03, 0.1], [0.07, 0.06, 0.15]],
  torch: [[-0.12, -0.01, 0.05], [-0.15, 0.13, 0.12]],
  loot: [[-0.1, -0.11, 0.0], [-0.11, -0.22, 0.07]],
};
/** Linker Arm je Pose (absolute Figurenmaße). */
const LEFT_ARM = {
  club: [[0.19, 0.59, 0.02], [0.2, 0.47, 0.1]],
  axe: [[0.17, 0.6, 0.07], [0.02, 0.6, 0.17]],
  horn: [[0.15, 0.66, 0.13], [0.05, 0.77, 0.2]],
  torch: [[0.19, 0.6, 0.04], [0.22, 0.52, 0.16]],
  loot: [[0.2, 0.74, 0.07], [0.15, 0.85, 0.02]],
};

/** @type {any} */
let kit = null;

/** Runder Stab; feiner unterteilt als im Schiffsbau, damit die Figuren nicht kantig wirken. */
const rod = (a, b, r, color, sides = 8, rEnd = r) => beam(a, b, r, color, sides * 2, rEnd);

/** Rotationskörper aus [Radius, Höhe]-Paaren. */
function lathe(profile, color, segments = 24) {
  return paint(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments), color);
}

function box(w, h, d, x, y, z, color, rotZ = 0, rotY = 0) {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.rotateZ(rotZ);
  geo.rotateY(rotY);
  geo.translate(x, y, z);
  return paint(geo, color);
}

function amphora(x, y, z, size, rotZ = 0, rotX = 0) {
  const geo = merge([
    lathe(
      [[0.001, -0.17], [0.025, -0.16], [0.08, -0.05], [0.09, 0.04], [0.065, 0.11], [0.03, 0.13], [0.028, 0.19], [0.042, 0.21], [0.001, 0.212]],
      CLAY
    ),
    rod([0.03, 0.18, 0], [0.075, 0.13, 0], 0.011, CLAY, 5),
    rod([0.075, 0.13, 0], [0.07, 0.07, 0], 0.011, CLAY, 5),
    rod([-0.03, 0.18, 0], [-0.075, 0.13, 0], 0.011, CLAY, 5),
    rod([-0.075, 0.13, 0], [-0.07, 0.07, 0], 0.011, CLAY, 5),
  ]);
  geo.scale(size, size, size);
  geo.rotateZ(rotZ);
  geo.rotateX(rotX);
  geo.translate(x, y, z);
  return geo;
}

function head(f) {
  const parts = [
    rod([0, 0.735, 0], [0, 0.81, 0.005], 0.035, SKIN, 8),
    ball(0, 0.838, 0.008, 0.062, 0.07, 0.064, SKIN),
    ball(-0.022, 0.846, 0.068, 0.009, 0.008, 0.006, LEATHER),
    ball(0.022, 0.846, 0.068, 0.009, 0.008, 0.006, LEATHER),
    // Schmaler Nasenrücken, der zur Spitze hin breiter wird
    rod([0, 0.851, 0.066], [0, 0.819, 0.08], 0.0045, SKIN, 6, 0.0085),
    // Struppiger Bart
    ball(0, 0.79, 0.046, 0.046, 0.046, 0.032, f.hair),
    ball(0, 0.752, 0.064, 0.026, 0.036, 0.022, f.hair),
  ];
  if (f.head === 'hood') {
    parts.push(
      ball(0, 0.862, -0.018, 0.083, 0.078, 0.08, f.cape),
      ball(0, 0.91, -0.05, 0.042, 0.03, 0.052, f.cape, 0.5),
      ball(-0.064, 0.82, -0.005, 0.03, 0.062, 0.052, f.cape),
      ball(0.064, 0.82, -0.005, 0.03, 0.062, 0.052, f.cape)
    );
  } else if (f.head === 'wild') {
    parts.push(ball(0, 0.875, -0.012, 0.072, 0.052, 0.074, f.hair), ball(0, 0.81, -0.04, 0.07, 0.078, 0.046, f.hair));
    for (let i = 0; i < 7; i++) {
      const a = Math.PI * (0.45 + i * 0.185);
      parts.push(rod(
        [Math.sin(a) * 0.052, 0.875, Math.cos(a) * 0.052],
        [Math.sin(a) * 0.095, 0.79 + (i % 3) * 0.02, Math.cos(a) * 0.09],
        0.022, f.hair, 5, 0.004
      ));
    }
  } else {
    parts.push(ring(0.866, 0.062, 0.012, LEATHER), ball(-0.064, 0.83, -0.01, 0.018, 0.03, 0.022, f.hair), ball(0.064, 0.83, -0.01, 0.018, 0.03, 0.022, f.hair));
  }
  return parts;
}

/** Arm mit Ärmel, Lederstulpe und Faust. */
function limb(shoulder, elbow, hand, cloth) {
  const wrist = new THREE.Vector3(...elbow).lerp(new THREE.Vector3(...hand), 0.6).toArray();
  return [
    rod(shoulder, elbow, 0.046, cloth, 7, 0.034),
    ball(elbow[0], elbow[1], elbow[2], 0.034, 0.034, 0.034, cloth),
    rod(elbow, wrist, 0.033, cloth, 7, 0.03),
    rod(wrist, hand, 0.028, LEATHER, 7, 0.023),
    ball(hand[0], hand[1], hand[2], 0.032, 0.032, 0.032, SKIN),
  ];
}

/** Rumpf, Kopf und linker Arm; Ursprung an der Hüfte. */
function buildTorso(f) {
  const [elbow, hand] = LEFT_ARM[f.pose];
  const parts = [
    // Knielanger, ausgefranster Kittel
    // Unterseite als eigene Fläche, damit der Saum eine klare Kante behält statt bauchig zu wirken
    lathe([[0.001, 0.33], [0.158, 0.31]], f.tunic).scale(1, 1, 0.82),
    lathe([[0.158, 0.31], [0.122, 0.43], [0.1, 0.5], [0.116, 0.6], [0.126, 0.67], [0.104, 0.724], [0.05, 0.758], [0.001, 0.762]], f.tunic).scale(1, 1, 0.82),
    ring(0.5, 0.104, 0.017, LEATHER, 0.82),
    box(0.055, 0.075, 0.04, 0.105, 0.46, 0.055, LEATHER, 0.1, 0.5),
    // Schulterumhang
    lathe([[0.172, 0.625], [0.15, 0.69], [0.096, 0.744], [0.046, 0.775]], f.cape).scale(1, 1, 0.84),
    lathe([[0.046, 0.772], [0.093, 0.74], [0.147, 0.687], [0.169, 0.625]], f.cape).scale(1, 1, 0.84),
    ...head(f),
    ...limb([0.108, 0.71, 0], elbow, hand, f.tunic),
  ];
  if (f.head === 'wild') {
    // Dichter Fellwulst mit drei Lagen kurzer, unterschiedlich langer Zotteln
    parts.push(ring(0.748, 0.088, 0.022, '#75614a', 0.84));
    for (let i = 0; i < 96; i++) {
      const layer = i % 3;
      const a = (i / 96) * Math.PI * 2;
      const r = 0.078 + layer * 0.018;
      const y = 0.775 - layer * 0.017;
      const long = 0.022 + ((i * 7) % 5) * 0.004;
      const x = Math.sin(a);
      const z = Math.cos(a) * 0.84;
      parts.push(rod(
        [x * r, y, z * r],
        [x * (r + long) + z * 0.008, y - long * 0.75, z * (r + long) - x * 0.008],
        0.012, ['#88725a', '#75614a', '#65523e'][(i * 5) % 3], 3, 0.002
      ));
    }
  }
  if (f.pose === 'horn') {
    // Gebogenes Signalhorn vom Mund nach oben
    const curve = [[0, 0.805, 0.085], [0.015, 0.775, 0.17], [0.02, 0.78, 0.26], [0.012, 0.83, 0.33], [0, 0.91, 0.36]];
    for (let i = 0; i < curve.length - 1; i++) parts.push(rod(curve[i], curve[i + 1], 0.012 + i * 0.012, HORN, 8, 0.012 + (i + 1) * 0.012));
    parts.push(ball(0, 0.912, 0.36, 0.052, 0.012, 0.052, LEATHER));
  }
  if (f.pose === 'loot') parts.push(amphora(0.16, 0.89, -0.02, 1.05, 1.25));
  return merge(parts).translate(0, -HIP_Y, 0);
}

/** Rechter Arm samt Werkzeug; Ursprung an der Schulter (dort wird animiert). */
function buildArm(f) {
  const [elbow, hand] = RIGHT_ARM[f.pose];
  const [x, y, z] = hand;
  const parts = limb([0, 0, 0], elbow, hand, f.tunic);
  if (f.pose === 'club') {
    const tip = [x - 0.07, y - 0.02, z + 0.3];
    parts.push(rod([x + 0.015, y + 0.01, z - 0.07], tip, 0.02, WOOD, 7, 0.056));
    parts.push(ball(tip[0], tip[1], tip[2], 0.062, 0.055, 0.062, WOOD));
    for (const [dx, dy] of [[-0.05, 0.02], [0.03, 0.045], [0.02, -0.045]]) {
      parts.push(ball(tip[0] + dx, tip[1] + dy, tip[2] - 0.035, 0.022, 0.022, 0.022, WOOD_LIGHT));
    }
  } else if (f.pose === 'axe') {
    // Holzfällerbeil geschultert, Blatt hinter der rechten Schulter
    const top = [x - 0.09, y + 0.25, z - 0.33];
    parts.push(rod([x + 0.05, y - 0.09, z + 0.07], top, 0.02, WOOD_LIGHT, 7));
    parts.push(box(0.05, 0.17, 0.09, top[0], top[1] + 0.015, top[2], IRON, -0.2));
    parts.push(box(0.022, 0.23, 0.05, top[0] - 0.012, top[1] + 0.02, top[2] - 0.06, '#c3c9ce', -0.2));
  } else if (f.pose === 'torch') {
    const tip = [x - 0.03, y + 0.27, z + 0.05];
    parts.push(rod([x + 0.015, y - 0.13, z - 0.025], tip, 0.017, WOOD, 7, 0.024));
    parts.push(ball(tip[0], tip[1], tip[2], 0.043, 0.055, 0.043, ASH), ring(tip[1] - 0.03, 0.034, 0.012, FUR, 1, tip[0], tip[2]));
    parts.push(ball(tip[0], tip[1] + 0.045, tip[2], 0.028, 0.04, 0.028, '#ff9b2f'));
  } else if (f.pose === 'loot') {
    // Erbeuteter Sack in der freien Hand
    parts.push(rod(hand, [x, y - 0.06, z], 0.012, LEATHER, 5), ball(x - 0.01, y - 0.13, z, 0.08, 0.09, 0.075, FUR));
  }
  return merge(parts);
}

/** Lagerfeuer und gestohlene Vorräte (nur im Stand sichtbar). */
function buildCamp() {
  const parts = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    parts.push(ball(-0.14 + Math.cos(a) * 0.14, 0.02, 0.06 + Math.sin(a) * 0.14, 0.045, 0.035, 0.045, i % 2 ? GREY : '#8b857a'));
  }
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    parts.push(rod([-0.14 + Math.cos(a) * 0.13, 0.02, 0.06 + Math.sin(a) * 0.13], [-0.14 - Math.cos(a) * 0.04, 0.13, 0.06 - Math.sin(a) * 0.04], 0.028, DARK, 6, 0.02));
  }
  parts.push(ball(-0.14, 0.05, 0.06, 0.08, 0.04, 0.08, '#ff7a22'));
  // Getreidekiste mit Sack und zwei Amphoren
  parts.push(box(0.27, 0.18, 0.21, 0.23, 0.09, -0.13, WOOD, 0, 0.35));
  parts.push(box(0.285, 0.03, 0.225, 0.23, 0.15, -0.13, LEATHER, 0, 0.35));
  parts.push(ball(0.23, 0.2, -0.13, 0.11, 0.055, 0.08, '#d9b45c'));
  parts.push(amphora(0.3, 0.17, 0.1, 1, -0.12));
  parts.push(amphora(0.05, 0.075, -0.3, 0.95, 1.5));
  return merge(parts);
}

function getKit() {
  if (kit) return kit;
  kit = {
    material: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.06, side: THREE.DoubleSide }),
    thigh: buildThigh('#4a3b2c', -0.05, 0.052),
    shin: buildShin('#55493a'),
    foot: buildFoot(LEATHER),
    camp: buildCamp(),
  };
  FIGURES.forEach((f) => {
    kit[`torso_${f.pose}`] = buildTorso(f);
    kit[`arm_${f.pose}`] = buildArm(f);
  });
  return kit;
}

/** Gibt die geteilten Barbaren-Geometrien und -Materialien frei. */
export function disposeBarbarianKit() {
  if (!kit) return;
  for (const value of Object.values(kit)) /** @type {any} */ (value).dispose();
  kit = null;
}

const spot = new THREE.Vector3();
const scale = new THREE.Vector3();

/** Flackernde Flamme mit Schein und Rauch an einem Knoten (Teilchen rechnen in Weltmaßen). */
function flame(field, node, size, smoke) {
  node.getWorldPosition(spot);
  node.getWorldScale(scale);
  const s = size * scale.x;
  const { x, y, z } = spot;
  for (let k = 0; k < 5; k++) {
    field.add(x, y, z, 0, s * 3.4, 0, 0.45 + k * 0.05, k / 5, s, s * 0.2, k % 2 ? '#ff7a1f' : '#ffc45a', 0.95, 60, 0.55);
  }
  field.add(x, y + s * 0.6, z, 0, 0, 0, 1, 0.3, s * 3.4, s * 3.4, '#ff9b3d', 0.3, 60, 1, 1);
  for (let k = 0; k < smoke; k++) {
    field.add(x, y + s, z, s * 0.8, s * 2.6, -s * 0.5, 2.6, k / smoke, s * 0.6, s * 2.4, '#8d857c', 0.3, 45);
  }
}

/** @returns {THREE.Group} */
export function buildBarbarians() {
  const parts = getKit();
  const group = new THREE.Group();
  const squad = new THREE.Group();
  squad.scale.setScalar(MODEL_SCALE);
  group.add(squad);

  const add = (parent, geo) => {
    const mesh = new THREE.Mesh(geo, parts.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const [thighs, shins, feet] = [parts.thigh, parts.shin, parts.foot].map((geo) => {
    const mesh = new THREE.InstancedMesh(geo, parts.material, FIGURES.length * 2);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    looseBounds(mesh);
    squad.add(mesh);
    return mesh;
  });

  let torchTip = /** @type {THREE.Object3D | null} */ (null);
  const men = FIGURES.map((f) => {
    const man = new THREE.Group();
    squad.add(man);
    const body = new THREE.Group();
    body.position.y = HIP_Y;
    man.add(body);
    add(body, parts[`torso_${f.pose}`]);
    const arm = add(body, parts[`arm_${f.pose}`]);
    arm.position.fromArray(SHOULDER);
    if (f.pose === 'torch') {
      const [x, y, z] = RIGHT_ARM.torch[1];
      torchTip = new THREE.Object3D();
      torchTip.position.set(x - 0.03, y + 0.31, z + 0.05);
      arm.add(torchTip);
    }
    return { f, man, body, arm };
  });

  const camp = add(squad, parts.camp);
  const fire = new THREE.Object3D();
  fire.position.set(-0.14, 0.09, 0.06);
  camp.add(fire);

  const standing = (key) =>
    new FigureGround(FIGURES.map((f) => ({ x: f[key][0], z: f[key][1], yaw: f[key][2], legL: f.legs[0], legR: f.legs[1] })));
  const atFire = standing('camp');
  const onMarch = standing('march');
  let lastTime = NaN;
  let wasMarching = false;

  /**
   * Lungern am Feuer bzw. Marschieren; `time` ist Spielzeit und steht in der Pause.
   * @param {number} time
   * @param {boolean} marching
   * @param {import('./groundFigures.js').Ground | null} [ground]
   */
  const animate = (time, marching, ground) => {
    const stand = marching ? onMarch : atFire;
    const moved = stand.begin(squad, ground, time, marching);
    if (!moved && time === lastTime && marching === wasMarching) return;
    lastTime = time;
    wasMarching = marching;
    camp.visible = !marching;
    if (camp.visible) {
      const m = squad.matrixWorld.elements;
      camp.position.y = ground ? (ground.height(m[12], m[14]) - m[13]) / m[5] : 0;
    }
    const key = marching ? 'march' : 'camp';
    for (let i = 0; i < men.length; i++) {
      const man = men[i];
      const phase = time * (marching ? 6 : 1.6) + i * 1.7;
      const wave = Math.sin(phase);
      const step = Math.sin(time * 6 + (i % 2) * 0.3);
      const at = stand.pose(i, marching ? -0.025 * Math.abs(step) : (wave - 1) * 0.005, thighs, shins, feet);
      man.man.position.set(at.x, at.y, at.z);
      man.man.rotation.y = man.f[key][2];
      man.body.rotation.x = marching ? 0.16 : man.f.pose === 'torch' ? 0.02 : 0.08;
      man.body.rotation.y = marching ? wave * 0.07 : Math.sin(phase * 0.55) * 0.14;
      const reach = marching ? 0.1 : man.f.pose === 'club' ? 0.22 : man.f.pose === 'torch' ? 0.12 : 0.03;
      man.arm.rotation.x = Math.sin(marching ? phase : phase * 0.9) * reach;
    }
  };

  animate(0, false, null);
  group.userData.animate = animate;
  applyBlenderTroops(group, 'barbarian', parts);
  /** Feuer und Fackel ins gemeinsame Partikelfeld schreiben (nach `animate`). */
  group.userData.emit = (field) => {
    group.updateWorldMatrix(true, true);
    if (torchTip) flame(field, torchTip, 0.05, 3);
    if (camp.visible) flame(field, fire, 0.085, 5);
  };
  group.userData.ringRadius = 0.74;
  group.userData.maxGrowth = 2.2;
  return group;
}
