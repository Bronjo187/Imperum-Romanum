// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { ball, buildLeg, ring } from './centuriaModel.js';
import { merge, paint, rod, sheet } from './shipParts.js';

/**
 * Römischer Manipel (mittlerer Verband): zehn schwer gerüstete Legionäre in dichter, versetzter Doppelreihe.
 * Rote Tunika, Kettenhemd mit Schulterdopplung und Gürtel, großes ovales Scutum mit Flügel-Motiv und Umbo,
 * Bronzehelm mit Wangenklappen und dunklem Federbusch, schweres Pilum, geduckte Kampfhaltung.
 * Gleicher Figurenmaßstab wie die Zenturie. Blickrichtung +Z, Boden bei y = 0, rechte Hand auf -X.
 *
 * Geometrien und Material werden je Farbpaar geteilt; die Männer sind instanziert
 * (5 Meshes pro Verband). Freigabe über `disposeManipelKits()`.
 */

/** Wie bei der Zenturie, damit die Figuren gleich groß sind. */
const MODEL_SCALE = 0.62;
const HIP_Y = 0.46;
const SHOULDER_Y = 0.72;
const BASE_TOP = 0.05;

const SKIN = '#c4895c';
const MAIL = '#666f7b';
const MAIL_DARK = '#444b55';
const BRONZE = '#c9953f';
const BRONZE_DARK = '#8a6128';
const LEATHER = '#5a3519';
const WOOD = '#7a5230';
const IRON = '#9aa2ab';
const STEEL = '#c3c9cf';
const SHIELD_FACE = '#ece0c2';
const GOLD = '#e0a92e';
const PLUME = '#2a211d';

/** Standplätze: vordere Reihe (abwechselnd wurfbereit / Pilum aufrecht), hintere Reihe auf Lücke. */
const MEN = [-0.72, -0.36, 0, 0.36, 0.72]
  .map((x, i) => ({ x, z: 0.22, arm: i % 2 ? 'hold' : 'throw' }))
  .concat([-0.6, -0.24, 0.12, 0.48, 0.82].map((x, i) => ({ x, z: -0.28, arm: i % 2 ? 'hold' : 'throw' })))
  .map((m, i) => ({
    ...m,
    yaw: ((i % 3) - 1) * 0.07,
    legL: -0.56 + (i % 2) * 0.08,
    legR: 0.46 - (i % 3) * 0.05,
    lean: 0.13 + (i % 3) * 0.025,
  }));

const ARMS = ['throw', 'hold'];

/** @type {Map<string, any>} */
const kits = new Map();

/** Drehkörper aus [Radius, Höhe]-Paaren, vorn/hinten abgeflacht. */
function body(profile, color) {
  const geo = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 16);
  geo.scale(1, 1, 0.76);
  return paint(geo, color);
}

/** Flaches, spitz zulaufendes Band auf der Schildwölbung entlang einer Bogenkurve. */
function feather(from, via, to, width, bend, color) {
  return sheet(1, 12, (r, c) => {
    const at = (k) => (1 - c) ** 2 * from[k] + 2 * (1 - c) * c * via[k] + c ** 2 * to[k];
    const tx = (1 - c) * (via[0] - from[0]) + c * (to[0] - via[0]);
    const ty = (1 - c) * (via[1] - from[1]) + c * (to[1] - via[1]);
    const len = Math.hypot(tx, ty) || 1;
    const half = width * (r - 0.5) * (0.25 + Math.sin(Math.PI * Math.min(0.92, c * 0.85 + 0.08)));
    const x = at(0) - (ty / len) * half;
    return [x, at(1) + (tx / len) * half, bend(x) + 0.019];
  }, color);
}

/** Großes, gewölbtes ovales Scutum mit Flügel-Motiv und rundem Umbo. */
function scutum(red) {
  const a = 0.175;
  const b = 0.315;
  const bend = (x) => -1.7 * x * x;
  const face = (lift, tone) =>
    sheet(6, 28, (r, c) => {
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
  const rim = paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, true), 40, 0.017, 6, true), red);
  const parts = [face(0.012, SHIELD_FACE), face(-0.008, LEATHER), rim];
  // Flügelpaare oberhalb und unterhalb des Buckels: außen rot, innen gold
  for (const up of [1, -1]) {
    for (const side of [1, -1]) {
      parts.push(
        feather([0.012 * side, 0.07 * up], [0.15 * side, 0.08 * up], [0.085 * side, 0.255 * up], 0.04, bend, red),
        feather([0.01 * side, 0.085 * up], [0.095 * side, 0.11 * up], [0.04 * side, 0.245 * up], 0.03, bend, GOLD),
        feather([0.04 * side, 0.045 * up], [0.135 * side, 0.03 * up], [0.14 * side, 0.135 * up], 0.028, bend, GOLD)
      );
    }
  }
  parts.push(
    ball(0, 0, 0.022, 0.062, 0.062, 0.016, BRONZE_DARK),
    ball(0, 0, 0.032, 0.046, 0.046, 0.036, STEEL)
  );
  const geo = merge(parts);
  geo.rotateY(0.46);
  geo.translate(0.19, 0.5, 0.15);
  return geo;
}

/** Rumpf im Kettenhemd, Kopf, Helm, Schwert und linker Schildarm. */
function buildTorso(red) {
  const parts = [
    body([[0.001, 0.34], [0.145, 0.335], [0.12, 0.43], [0.1, 0.5], [0.001, 0.52]], red),
    // Kettenhemd mit Saum
    body([[0.14, 0.41], [0.125, 0.45], [0.105, 0.51], [0.124, 0.6], [0.14, 0.68], [0.118, 0.735], [0.055, 0.768], [0.001, 0.772]], MAIL),
    ring(0.412, 0.139, 0.009, MAIL_DARK, 0.76),
    // Gürtel mit Beschlägen
    ring(0.505, 0.11, 0.018, LEATHER, 0.76),
    ball(0, 0.505, 0.096, 0.024, 0.022, 0.01, BRONZE),
    ball(-0.055, 0.505, 0.085, 0.014, 0.018, 0.01, BRONZE),
    ball(0.055, 0.505, 0.085, 0.014, 0.018, 0.01, BRONZE),
    // Querriegel der Schulterdopplung mit Haken
    rod([-0.062, 0.668, 0.108], [0.062, 0.668, 0.108], 0.009, BRONZE, 5),
    ball(-0.052, 0.668, 0.112, 0.016, 0.016, 0.01, BRONZE),
    ball(0.052, 0.668, 0.112, 0.016, 0.016, 0.01, BRONZE),
    // Kurze Ärmel, Hals und Gesicht
    ball(-0.128, 0.708, 0, 0.048, 0.046, 0.052, red),
    ball(0.128, 0.708, 0, 0.048, 0.046, 0.052, red),
    rod([0, 0.74, 0], [0, 0.81, 0.005], 0.034, SKIN, 8),
    ball(0, 0.838, 0.008, 0.062, 0.072, 0.064, SKIN),
    ball(-0.022, 0.846, 0.068, 0.008, 0.007, 0.006, PLUME),
    ball(0.022, 0.846, 0.068, 0.008, 0.007, 0.006, PLUME),
    ball(0, 0.828, 0.074, 0.011, 0.018, 0.012, SKIN),
    // Bronzehelm mit Rand, Nackenschutz, Wangenklappen und kleinem Federbusch
    paint(new THREE.SphereGeometry(0.08, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.866, 0), BRONZE),
    ring(0.868, 0.08, 0.011, BRONZE_DARK),
    ball(0, 0.852, -0.068, 0.062, 0.012, 0.038, BRONZE, -0.5),
    ball(-0.063, 0.822, 0.032, 0.012, 0.046, 0.03, BRONZE),
    ball(0.063, 0.822, 0.032, 0.012, 0.046, 0.03, BRONZE),
    ball(0, 0.952, 0, 0.018, 0.022, 0.018, BRONZE_DARK),
    ball(0, 1.005, -0.008, 0.026, 0.05, 0.03, PLUME, -0.25),
    // Schwertscheide an der rechten Seite
    rod([-0.14, 0.5, 0.01], [-0.18, 0.27, -0.07], 0.024, LEATHER, 7, 0.014),
    ball(-0.137, 0.515, 0.012, 0.024, 0.02, 0.024, BRONZE),
    // Schildarm
    rod([0.13, 0.705, 0], [0.175, 0.57, 0.02], 0.036, SKIN, 8, 0.028),
    rod([0.175, 0.57, 0.02], [0.175, 0.515, 0.12], 0.029, SKIN, 8, 0.022),
    scutum(red),
  ];
  // Schulterdopplung: zwei breite Klappen von hinten über die Schultern auf die Brust
  for (const x of [-0.078, 0.078]) {
    parts.push(
      rod([x * 0.9, 0.668, 0.103], [x, 0.742, 0.062], 0.024, MAIL_DARK, 7),
      rod([x, 0.742, 0.062], [x, 0.766, -0.01], 0.024, MAIL_DARK, 7),
      rod([x, 0.766, -0.01], [x * 0.9, 0.7, -0.096], 0.024, MAIL_DARK, 7),
      ball(x, 0.742, 0.062, 0.024, 0.024, 0.024, MAIL_DARK),
      ball(x, 0.766, -0.01, 0.024, 0.024, 0.024, MAIL_DARK)
    );
  }
  return merge(parts);
}

/** Schweres Pilum: Holzschaft, Beschwerungsblock, langer Eisenhals, kleine Spitze. */
function pilum(from, to) {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const at = (t) => a.clone().lerp(b, t).toArray();
  const weight = at(0.6);
  return [
    rod(from, weight, 0.019, WOOD, 6),
    ball(weight[0], weight[1], weight[2], 0.034, 0.038, 0.034, BRONZE_DARK),
    rod(weight, at(0.94), 0.011, IRON, 5),
    rod(at(0.92), to, 0.028, STEEL, 4, 0.001),
  ];
}

/** Rechter Arm samt Pilum; Ursprung an der Schulter (dort wird animiert). */
function buildArm(pose) {
  const [elbow, hand] = pose === 'throw'
    ? [[-0.15, -0.01, -0.09], [-0.17, 0.15, -0.09]]
    : [[-0.075, -0.15, -0.03], [-0.09, -0.11, 0.07]];
  const [x, y, z] = hand;
  return merge([
    rod([-0.015, 0, 0], elbow, 0.037, SKIN, 8, 0.028),
    ball(elbow[0], elbow[1], elbow[2], 0.029, 0.029, 0.029, SKIN),
    rod(elbow, hand, 0.029, SKIN, 8, 0.022),
    ball(x, y, z, 0.029, 0.029, 0.029, SKIN),
    ...(pose === 'throw'
      ? pilum([x - 0.02, y - 0.13, z - 0.4], [x + 0.03, y + 0.2, z + 0.6])
      : pilum([x, y - 0.42, z - 0.02], [x - 0.01, y + 0.6, z - 0.03])),
  ]);
}

/** Gemeinsame, rund auslaufende Standfläche mit Band in Treuefarbe. */
function buildBase(rimColor) {
  const edge = (angle, grow, y) => {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const k = (cos ** 4 + sin ** 4) ** -0.25;
    return [cos * k * (0.98 + grow) + 0.03, y, -sin * k * (0.57 + grow)];
  };
  const top = sheet(1, 48, (r, c) => {
    const [x, y, z] = edge(c * Math.PI * 2, 0, BASE_TOP);
    return [0.03 + (x - 0.03) * r, y, z * r];
  }, '#5d4a2e');
  const side = sheet(1, 48, (r, c) => edge(c * Math.PI * 2, r * 0.04, BASE_TOP * (1 - r)), '#4a3a24');
  const points = [];
  for (let i = 0; i < 48; i++) points.push(new THREE.Vector3(...edge((i / 48) * Math.PI * 2, 0.012, BASE_TOP - 0.006)));
  const band = paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, true), 96, 0.022, 6, true), rimColor);
  return merge([top, side, band]);
}

function getKit(red, rim) {
  const key = `${red}|${rim}`;
  let kit = kits.get(key);
  if (!kit) {
    kit = {
      material: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.66,
        metalness: 0.14,
        side: THREE.DoubleSide,
      }),
      base: buildBase(rim),
      leg: buildLeg(),
      torso: buildTorso(red),
      throw: buildArm('throw'),
      hold: buildArm('hold'),
    };
    kits.set(key, kit);
  }
  return kit;
}

/** Gibt alle geteilten Manipel-Geometrien und -Materialien frei. */
export function disposeManipelKits() {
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
 * @param {string} red Fraktionsfarbe (Tunika, Schildrand, Motiv) als Hex-Text
 * @param {string} rim Bandfarbe der Standfläche (Senat: Fraktionsfarbe, Klientel: eigene Farbe)
 * @returns {THREE.Group}
 */
export function buildManipel(red, rim) {
  const kit = getKit(red, rim);
  const group = new THREE.Group();
  const squad = new THREE.Group();
  squad.scale.setScalar(MODEL_SCALE);
  group.add(squad);

  const base = new THREE.Mesh(kit.base, kit.material);
  base.receiveShadow = true;
  squad.add(base);

  const instanced = (geo, count) => {
    const mesh = new THREE.InstancedMesh(geo, kit.material, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    squad.add(mesh);
    return mesh;
  };
  const legs = instanced(kit.leg, MEN.length * 2);
  const torsos = instanced(kit.torso, MEN.length);
  const arms = ARMS.map((pose) => instanced(kit[pose], MEN.filter((m) => m.arm === pose).length));

  let lastTime = NaN;
  let lastMarching = false;

  /**
   * Marschieren bzw. ruhige Kampfbereitschaft; `time` ist Spielzeit und steht in der Pause.
   * @param {number} time
   * @param {boolean} marching
   */
  const animate = (time, marching) => {
    if (time === lastTime && marching === lastMarching) return;
    lastTime = time;
    lastMarching = marching;
    let throwIndex = 0;
    let holdIndex = 0;
    for (let i = 0; i < MEN.length; i++) {
      const m = MEN[i];
      const phase = time * (marching ? 6 : 1.8) + i * 1.3;
      const wave = Math.sin(phase);
      const drop = HIP_Y * (1 - Math.cos((Math.abs(m.legL) + Math.abs(m.legR)) / 2));
      // Im Gleichschritt marschieren, im Stand jeder mit eigenem Atem
      const step = Math.sin(time * 6 + (i % 2) * 0.35);
      const y = BASE_TOP + (marching ? -0.035 * Math.abs(step) : -drop + wave * 0.006);
      manMatrix.copy(compose(m.x, y, m.z, 0, m.yaw + (marching ? 0 : Math.sin(phase * 0.6) * 0.05)));

      for (let side = 0; side < 2; side++) {
        const stand = side ? m.legR : m.legL;
        const angle = marching ? step * (side ? -0.48 : 0.48) : stand;
        partMatrix.multiplyMatrices(manMatrix, compose(side ? -0.062 : 0.062, HIP_Y, 0, angle));
        legs.setMatrixAt(i * 2 + side, partMatrix);
      }

      // Oberkörper neigt sich um die Hüfte nach vorn
      const lean = marching ? 0.07 : m.lean;
      torsoMatrix.multiplyMatrices(manMatrix, compose(0, HIP_Y, 0, lean));
      torsoMatrix.multiply(compose(0, -HIP_Y, 0));
      torsos.setMatrixAt(i, torsoMatrix);

      const swing = marching ? wave * 0.05 : Math.sin(phase * 0.9) * (m.arm === 'throw' ? 0.14 : 0.07);
      partMatrix.multiplyMatrices(torsoMatrix, compose(-0.115, SHOULDER_Y, 0, swing - lean * 0.5));
      if (m.arm === 'throw') arms[0].setMatrixAt(throwIndex++, partMatrix);
      else arms[1].setMatrixAt(holdIndex++, partMatrix);
    }
    legs.instanceMatrix.needsUpdate = true;
    torsos.instanceMatrix.needsUpdate = true;
    arms[0].instanceMatrix.needsUpdate = true;
    arms[1].instanceMatrix.needsUpdate = true;
  };

  animate(0, false);
  for (const mesh of [legs, torsos, ...arms]) mesh.computeBoundingSphere();
  group.userData.animate = animate;
  return group;
}
