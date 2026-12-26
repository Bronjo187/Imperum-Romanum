// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { applyBlenderTroops } from './troopBlenderModel.js';
import { merge, paint, rod, sheet } from './shipParts.js';
import { FigureGround, HIP_Y, looseBounds, toAnkle, toKnee } from './groundFigures.js';

/**
 * Römische Zenturie (Späh- & Wachtrupp): vier leicht gerüstete frühe Bürgerkrieger in lockerer Aufstellung.
 * Kurze weiße Tunika, nackte Arme und Beine, Sandalen, kleine Bronze-Brustplatte, ovaler Schild,
 * Bronzehelm mit drei hohen Federn; jeder Mann in eigener Haltung.
 * Blickrichtung +Z, Boden bei y = 0, rechte Hand auf -X. Jeder Mann steht per Bein-IK auf dem Gelände.
 *
 * Geometrien und Material werden je Farbpaar einmal gebaut und von allen Zenturien geteilt
 * (11 Meshes pro Trupp, Beine instanziert). Freigabe über `disposeCenturiaKits()`.
 */

/** Gesamtmaßstab passend zu Städten, Häfen und Schiffen. */
const MODEL_SCALE = 0.62;
const SHOULDER = [-0.115, 0.72, 0];

const SKIN = '#c4895c';
const TUNIC = '#f1ebdc';
const BRONZE = '#c9953f';
const BRONZE_DARK = '#8a6128';
const LEATHER = '#5a3519';
const WOOD = '#7a5230';
const SHIELD_WOOD = '#8d5d2e';
const IRON = '#8d949c';
const BLACK = '#231d1a';

/**
 * Haltungen: Standplatz, Blickwinkel, Beinstellung (negativ = nach vorn), Waffe, Schild, Federfarbe.
 */
const FIGURES = [
  { pose: 'sword', x: 0.4, z: 0.52, yaw: -0.18, legL: -0.5, legR: 0.34, shield: 'red', plume: 'red' },
  { pose: 'throw', x: -0.5, z: 0.26, yaw: 0.3, legL: -0.55, legR: 0.42, shield: 'wood', plume: 'red' },
  { pose: 'guard', x: 0.5, z: -0.38, yaw: 0.12, legL: -0.14, legR: 0.12, shield: 'red', plume: 'red' },
  { pose: 'march', x: -0.28, z: -0.52, yaw: -0.1, legL: -0.4, legR: 0.3, shield: 'red', plume: 'black' },
];

/** @type {Map<string, any>} */
const kits = new Map();

export function ball(x, y, z, rx, ry, rz, color, rotX = 0, rotZ = 0) {
  const geo = new THREE.SphereGeometry(1, 12, 9);
  geo.scale(rx, ry, rz);
  geo.rotateX(rotX);
  geo.rotateZ(rotZ);
  geo.translate(x, y, z);
  return paint(geo, color);
}

export function ring(y, radius, tube, color, squash = 1, x = 0, z = 0) {
  const geo = new THREE.TorusGeometry(radius, tube, 6, 20);
  geo.rotateX(Math.PI / 2);
  geo.scale(1, 1, squash);
  geo.translate(x, y, z);
  return paint(geo, color);
}

/** Oberschenkel samt Knie; Ursprung an der Hüfte. */
export function buildThigh(skin = SKIN, top = 0.02, radius = 0.056) {
  return merge([
    rod([0, top, 0], [0, -0.215, 0.012], radius, skin, 9, 0.038),
    ball(0, -0.215, 0.012, 0.039, 0.042, 0.04, skin),
  ]);
}

/** Unterschenkel mit Wade und Sandalenriemen; Ursprung am Knie. */
export function buildShin(skin = SKIN) {
  return toKnee(merge([
    rod([0, -0.215, 0.012], [0, -0.3, -0.006], 0.036, skin, 9, 0.043),
    rod([0, -0.3, -0.006], [0, -0.425, 0], 0.043, skin, 9, 0.024),
    ring(-0.39, 0.028, 0.007, LEATHER),
    ring(-0.42, 0.029, 0.007, LEATHER),
  ]));
}

/** Fuß mit Sohle; Ursprung am Knöchel. */
export function buildFoot(skin = SKIN) {
  return toAnkle(merge([
    ball(0, -0.437, 0.03, 0.034, 0.023, 0.066, skin),
    ball(0, -0.453, 0.033, 0.041, 0.011, 0.076, LEATHER),
  ]));
}

/** Ovaler, leicht gewölbter Schild mit Rand, Mittelrippe und Buckel. */
function shield(color) {
  const a = 0.145;
  const b = 0.29;
  const bend = (x) => -1.9 * x * x;
  const face = (lift, tone) =>
    sheet(6, 24, (r, c) => {
      const angle = c * Math.PI * 2;
      const x = Math.cos(angle) * a * r;
      return [x, Math.sin(angle) * b * r, bend(x) + lift];
    }, tone);
  const points = [];
  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2;
    const x = Math.cos(angle) * a;
    points.push(new THREE.Vector3(x, Math.sin(angle) * b, bend(x) + 0.006));
  }
  const rim = paint(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, true), 40, 0.014, 6, true),
    BRONZE_DARK
  );
  const parts = [
    face(0.012, color),
    face(-0.006, LEATHER),
    rim,
    ball(0, 0, 0.022, 0.017, 0.24, 0.016, BRONZE),
    ball(0, 0, 0.03, 0.048, 0.06, 0.036, BRONZE),
  ];
  const geo = merge(parts);
  geo.rotateY(0.56);
  geo.translate(0.21, 0.5, 0.11);
  return geo;
}

/** Rumpf, Kopf, Helm, Schwertscheide und linker Schildarm (unbewegt zueinander). */
function buildTorso(figure, red, accent) {
  const tunic = new THREE.LatheGeometry(
    [
      [0.001, 0.36], [0.138, 0.355], [0.118, 0.43], [0.09, 0.505], [0.11, 0.6],
      [0.124, 0.67], [0.108, 0.725], [0.055, 0.76], [0.001, 0.765],
    ].map(([r, y]) => new THREE.Vector2(r, y)),
    16
  );
  tunic.scale(1, 1, 0.74);

  // Eckig-runde Brustplatte (Cardiophylax), leicht gewölbt
  const plate = sheet(3, 24, (r, c) => {
    const angle = c * Math.PI * 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const round = (cos ** 4 + sin ** 4) ** -0.25;
    return [cos * round * 0.066 * r, 0.64 + sin * round * 0.062 * r, 0.112 - 0.024 * r * r];
  }, BRONZE);

  const parts = [
    paint(tunic, TUNIC),
    plate,
    ball(0, 0.64, 0.112, 0.022, 0.022, 0.01, BRONZE_DARK),
    ring(0.505, 0.094, 0.014, LEATHER, 0.76),
    // Riemen der Brustplatte über die Schultern
    rod([-0.05, 0.69, 0.096], [-0.07, 0.752, 0.02], 0.011, LEATHER, 5),
    rod([0.05, 0.69, 0.096], [0.07, 0.752, 0.02], 0.011, LEATHER, 5),
    rod([-0.062, 0.63, 0.095], [-0.112, 0.625, 0], 0.009, LEATHER, 5),
    rod([0.062, 0.63, 0.095], [0.112, 0.625, 0], 0.009, LEATHER, 5),
    // Ärmelansätze, Hals und Gesicht
    ball(-0.108, 0.712, 0, 0.05, 0.048, 0.052, TUNIC),
    ball(0.108, 0.712, 0, 0.05, 0.048, 0.052, TUNIC),
    rod([0, 0.74, 0], [0, 0.81, 0.005], 0.034, SKIN, 8),
    ball(0, 0.838, 0.008, 0.062, 0.072, 0.064, SKIN),
    ball(-0.022, 0.846, 0.068, 0.008, 0.007, 0.006, BLACK),
    ball(0.022, 0.846, 0.068, 0.008, 0.007, 0.006, BLACK),
    ball(0, 0.828, 0.074, 0.011, 0.018, 0.012, SKIN),
    // Bronzehelm mit Rand, Wangenklappen und Federhalter
    paint(new THREE.SphereGeometry(0.079, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.866, 0), BRONZE),
    ring(0.868, 0.079, 0.01, BRONZE_DARK),
    ball(-0.062, 0.828, 0.028, 0.012, 0.04, 0.028, BRONZE),
    ball(0.062, 0.828, 0.028, 0.012, 0.04, 0.028, BRONZE),
    ball(0, 0.95, 0, 0.022, 0.022, 0.022, BRONZE_DARK),
    // Schwertscheide an der rechten Seite
    rod([-0.125, 0.51, 0.01], [-0.165, 0.27, -0.06], 0.022, LEATHER, 7, 0.012),
    ball(-0.122, 0.525, 0.012, 0.022, 0.018, 0.022, BRONZE),
    // Schildarm
    rod([0.115, 0.71, 0], [0.165, 0.57, 0.01], 0.036, SKIN, 8, 0.028),
    rod([0.165, 0.57, 0.01], [0.16, 0.51, 0.095], 0.029, SKIN, 8, 0.022),
    shield(figure.shield === 'red' ? red : SHIELD_WOOD),
  ];

  // Drei hohe Federn, fächerförmig
  const plume = accent !== red ? accent : figure.plume === 'red' ? red : BLACK;
  // Klientel-Trupps tragen ihre Farbe im Helmschmuck
  for (const tilt of [-0.36, 0, 0.36]) {
    const reach = tilt ? 0.08 : 0.095;
    parts.push(ball(-Math.sin(tilt) * reach, 0.955 + Math.cos(tilt) * reach, 0, 0.022, reach + 0.015, 0.034, plume, 0, tilt));
  }
  return merge(parts);
}

/** Speer von `from` nach `to` mit eiserner Spitze. */
function spear(from, to) {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const neck = a.clone().lerp(b, 0.82).toArray();
  const blade = a.clone().lerp(b, 0.91).toArray();
  return [
    rod(from, neck, 0.014, WOOD, 6),
    rod(neck, blade, 0.008, IRON, 5),
    rod(blade, to, 0.028, IRON, 4, 0.001),
  ];
}

/** Rechter Arm samt Waffe; Ursprung an der Schulter (dort wird animiert). */
function buildArm(pose) {
  const [elbow, hand] = {
    guard: [[-0.055, -0.145, 0.005], [-0.085, -0.2, 0.11]],
    march: [[-0.05, -0.15, -0.015], [-0.07, -0.27, 0.06]],
    throw: [[-0.17, 0.02, -0.08], [-0.19, 0.18, -0.1]],
    sword: [[-0.065, -0.13, -0.01], [-0.055, -0.14, 0.13]],
  }[pose];
  const parts = [
    rod([0, 0, 0], elbow, 0.036, SKIN, 8, 0.028),
    ball(elbow[0], elbow[1], elbow[2], 0.029, 0.029, 0.029, SKIN),
    rod(elbow, hand, 0.029, SKIN, 8, 0.022),
    ball(hand[0], hand[1], hand[2], 0.028, 0.028, 0.028, SKIN),
  ];
  const [x, y, z] = hand;
  if (pose === 'guard') {
    parts.push(...spear([x, -0.7, z], [x - 0.02, 0.6, z]));
    parts.push(...spear([x + 0.01, -0.7, z - 0.035], [x - 0.11, 0.53, z - 0.07]));
  } else if (pose === 'march') {
    parts.push(...spear([x, y - 0.3, z - 0.4], [x, y + 0.45, z + 0.55]));
    parts.push(...spear([x - 0.035, y - 0.27, z - 0.42], [x - 0.035, y + 0.53, z + 0.46]));
  } else if (pose === 'throw') {
    parts.push(...spear([x - 0.03, y - 0.22, z - 0.4], [x + 0.02, y + 0.26, z + 0.56]));
  } else {
    parts.push(rod([x, y, z - 0.045], [x, y, z + 0.02], 0.014, LEATHER, 6));
    parts.push(ball(x, y, z + 0.028, 0.038, 0.016, 0.012, BRONZE));
    parts.push(rod([x, y, z + 0.03], [x, y + 0.035, z + 0.2], 0.022, IRON, 4, 0.018));
    parts.push(rod([x, y + 0.035, z + 0.2], [x, y + 0.05, z + 0.27], 0.018, IRON, 4, 0.001));
  }
  return merge(parts);
}

function getKit(red, rim) {
  const key = `${red}|${rim}`;
  let kit = kits.get(key);
  if (!kit) {
    kit = {
      material: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.68,
        metalness: 0.12,
        side: THREE.DoubleSide,
      }),
      thigh: buildThigh(),
      shin: buildShin(),
      foot: buildFoot(),
    };
    FIGURES.forEach((f) => {
      kit[`torso_${f.pose}`] = buildTorso(f, red, rim);
      kit[`arm_${f.pose}`] = buildArm(f.pose);
    });
    kits.set(key, kit);
  }
  return kit;
}

/** Gibt alle geteilten Zenturien-Geometrien und -Materialien frei. */
export function disposeCenturiaKits() {
  for (const kit of kits.values()) {
    for (const value of Object.values(kit)) value.dispose();
  }
  kits.clear();
}

/**
 * @param {string} red Fraktionsfarbe (Schilde, Federn) als Hex-Text
 * @param {string} rim Treuefarbe (Senat: Fraktionsfarbe, Klientel: eigene Farbe am Helmschmuck)
 * @returns {THREE.Group}
 */
export function buildCenturia(red, rim) {
  const kit = getKit(red, rim);
  const group = new THREE.Group();
  const squad = new THREE.Group();
  squad.scale.setScalar(MODEL_SCALE);
  group.add(squad);

  const add = (parent, geo, shadow = true) => {
    const mesh = new THREE.Mesh(geo, kit.material);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const [thighs, shins, feet] = [kit.thigh, kit.shin, kit.foot].map((geo) => {
    const mesh = new THREE.InstancedMesh(geo, kit.material, FIGURES.length * 2);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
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
    man.add(body);
    add(body, kit[`torso_${f.pose}`]);
    const arm = add(body, kit[`arm_${f.pose}`]);
    arm.position.fromArray(SHOULDER);

    return { f, man, body, arm };
  });
  const stand = new FigureGround(FIGURES);
  let lastTime = NaN;

  /**
   * Marschieren bzw. ruhiges Stehen; `time` ist Spielzeit und steht in der Pause.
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
      const at = stand.pose(i, marching ? -0.02 * Math.abs(step) : (wave - 1) * 0.004, thighs, shins, feet);
      m.man.position.set(at.x, at.y, at.z);
      m.man.rotation.y = at.yaw;
      if (marching) {
        m.body.rotation.y = wave * 0.05;
        m.arm.rotation.x = wave * (m.f.pose === 'march' ? 0.18 : 0.07);
      } else {
        m.body.rotation.y = Math.sin(phase * 0.6) * 0.09;
        const reach = m.f.pose === 'throw' ? 0.22 : m.f.pose === 'sword' ? 0.16 : 0.04;
        m.arm.rotation.x = Math.sin(phase * 0.9) * reach;
      }
    }
  };

  animate(0, false, null);
  group.userData.animate = animate;
  applyBlenderTroops(group, 'centuria', kit, { main: red, accent: rim, alt: rim === red ? BLACK : rim });
  group.userData.ringRadius = 0.6;
  return group;
}
