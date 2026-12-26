// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { applyBlenderTroops } from './troopBlenderModel.js';
import { ball, buildFoot, buildThigh, ring } from './centuriaModel.js';
import { merge, paint, rod, sheet } from './shipParts.js';
import { FigureGround, HIP_Y, looseBounds, toKnee } from './groundFigures.js';

/**
 * Karthagische Phalanx (mittlerer Verband, Gegenstück zum römischen Manipel): zehn Speerträger in
 * geschlossener Doppelreihe. Weißer Linothorax mit gestreiften Pteryges über farbiger Tunika,
 * Beinschienen, konischer Bronzehelm mit Wangenklappen, lange Stoßlanze und großer Rundschild mit
 * Tanit-Zeichen oder Halbmond. Gleicher Figurenmaßstab wie die Römer. Blickrichtung +Z, Boden bei
 * y = 0, rechte Hand auf -X.
 *
 * Geometrien und Material werden je Treuefarbe geteilt; die Männer sind instanziert
 * (10 Meshes pro Verband). Freigabe über `disposeCarthagePhalanxKits()`.
 */

const MODEL_SCALE = 0.62;
const SHOULDER_Y = 0.72;

const SKIN = '#b57a4e';
const LINEN = '#f2ede0';
const LINEN_SHADE = '#d6cdb8';
const PURPLE = '#73265d';
const CRIMSON = '#9c3a2e';
const OCHRE = '#c98a2b';
const WHITE = '#eee7d6';
const BRONZE = '#c9953f';
const BRONZE_DARK = '#8a6128';
const LEATHER = '#5a3519';
const WOOD = '#7a4a2a';
const IRON = '#9aa2ab';
const DARK = '#231d1a';

/** Vordere Reihe mit leicht gesenkter Lanze, hintere (leicht versetzt) mit aufrechter. */
const FRONT = [-0.6, -0.3, 0, 0.3, 0.6].map((x, i) => ({ x, z: 0.21, arm: 'level', shield: i % 3 }));
const BACK = [-0.5, -0.2, 0.1, 0.4, 0.7].map((x, i) => ({ x, z: -0.25, arm: 'upright', shield: (i + 2) % 3 }));
/** Abstände zwischen den Männern: Grundfläche wie die des römischen Manipels. */
const SPREAD = 1.2;
const MEN = [...FRONT, ...BACK].map((m, i) => ({
  ...m,
  x: m.x * SPREAD,
  z: m.z * SPREAD,
  tunic: i % 3 === 1 ? 1 : 0,
  yaw: ((i % 3) - 1) * 0.035,
  legL: -0.4 + (i % 2) * 0.06,
  legR: 0.3 - (i % 3) * 0.04,
  lean: 0.06 + (i % 3) * 0.012,
}));

const ARMS = ['level', 'upright'];
const TUNICS = [PURPLE, CRIMSON];
/** Schildbemalungen: Grund, Rand, Zeichen, Motiv. */
const SHIELDS = [
  { face: WHITE, rim: PURPLE, mark: PURPLE, motif: 'tanit' },
  { face: PURPLE, rim: OCHRE, mark: WHITE, motif: 'crescent' },
  { face: OCHRE, rim: WHITE, mark: '#551b45', motif: 'tanit' },
];

/** @type {Map<string, any>} */
const kits = new Map();

/** Drehkörper aus [Radius, Höhe]-Paaren, vorn/hinten abgeflacht. */
function body(profile, color, squash = 0.76) {
  const geo = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 18);
  geo.scale(1, 1, squash);
  return paint(geo, color);
}

/** Großer, flach gewölbter Rundschild mit Zeichen. Ursprung am Rumpf wie die übrigen Oberkörperteile. */
function buildShield({ face, rim, mark, motif }) {
  const R = 0.182;
  const dome = (x, y) => 0.05 * (1 - (x * x + y * y) / (R * R));
  const disc = (cx, cy, r, color, lift) =>
    sheet(2, 20, (a, c) => {
      const angle = c * Math.PI * 2;
      const x = cx + Math.cos(angle) * r * a;
      const y = cy + Math.sin(angle) * r * a;
      return [x, y, dome(x, y) + lift];
    }, color);
  /** Band zwischen zwei Kanten, beide als Funktion von t ∈ [0, 1]. */
  const band = (from, to, color) =>
    sheet(3, 24, (a, t) => {
      const [x0, y0] = from(t);
      const [x1, y1] = to(t);
      const x = x0 + (x1 - x0) * a;
      const y = y0 + (y1 - y0) * a;
      return [x, y, dome(x, y) + 0.007];
    }, color);

  const rimGeo = new THREE.TorusGeometry(R, 0.015, 7, 32);
  const parts = [
    sheet(5, 28, (a, c) => {
      const angle = c * Math.PI * 2;
      const x = Math.cos(angle) * R * a;
      const y = Math.sin(angle) * R * a;
      return [x, y, dome(x, y)];
    }, face),
    disc(0, 0, R, LEATHER, -0.014),
    paint(rimGeo, rim),
    paint(new THREE.TorusGeometry(R * 0.82, 0.006, 5, 32).translate(0, 0, dome(R * 0.82, 0) + 0.003), rim),
  ];
  if (motif === 'tanit') {
    parts.push(
      // Dreieckiger Leib, Querbalken mit erhobenen Enden, runder Kopf
      band((t) => [(t - 0.5) * 0.15, -0.095], (t) => [(t - 0.5) * 0.012, 0.022], mark),
      band((t) => [(t - 0.5) * 0.15, 0.018], (t) => [(t - 0.5) * 0.15, 0.04], mark),
      band((t) => [-0.075, 0.018 + t * 0.06], (t) => [-0.056, 0.018 + t * 0.06], mark),
      band((t) => [0.075, 0.018 + t * 0.06], (t) => [0.056, 0.018 + t * 0.06], mark),
      disc(0, 0.074, 0.031, mark, 0.008)
    );
  } else {
    // Halbmond mit Spitzen nach oben, darin die Scheibe
    const arc = (depth) => (t) => {
      const angle = Math.PI * (1 + t);
      return [Math.cos(angle) * 0.105, 0.015 + Math.sin(angle) * depth];
    };
    parts.push(band(arc(0.11), arc(0.045), mark), disc(0, 0.052, 0.033, mark, 0.008));
  }
  const geo = merge(parts);
  geo.rotateY(0.28);
  geo.translate(0.13, 0.535, 0.175);
  return geo;
}

/** Rumpf im Linothorax mit Pteryges, Kopf, konischer Helm, Schwert und linker Arm. */
function buildTorso(tunic, accent) {
  const parts = [
    // Tunika, die unter den Laschen hervorschaut
    body([[0.001, 0.335], [0.142, 0.33], [0.12, 0.42], [0.1, 0.5], [0.001, 0.52]], tunic),
    // Linothorax mit farbigen Borten und Gürtel
    body([[0.108, 0.49], [0.11, 0.53], [0.126, 0.61], [0.138, 0.68], [0.118, 0.735], [0.055, 0.766], [0.001, 0.77]], LINEN),
    ring(0.508, 0.112, 0.014, LEATHER, 0.76),
    ring(0.536, 0.113, 0.006, accent, 0.76),
    ring(0.652, 0.135, 0.007, accent, 0.76),
    ball(0, 0.508, 0.096, 0.022, 0.02, 0.01, BRONZE),
    // Ärmel, Hals und Gesicht
    ball(-0.128, 0.706, 0, 0.048, 0.046, 0.052, tunic),
    ball(0.128, 0.706, 0, 0.048, 0.046, 0.052, tunic),
    rod([0, 0.74, 0], [0, 0.81, 0.005], 0.034, SKIN, 8),
    ball(0, 0.838, 0.008, 0.062, 0.072, 0.064, SKIN),
    ball(0, 0.806, 0.034, 0.045, 0.034, 0.042, DARK),
    ball(-0.022, 0.848, 0.068, 0.008, 0.007, 0.006, DARK),
    ball(0.022, 0.848, 0.068, 0.008, 0.007, 0.006, DARK),
    ball(0, 0.828, 0.074, 0.011, 0.018, 0.012, SKIN),
    // Konischer Bronzehelm mit Rand, Knauf, Nackenschutz und Wangenklappen
    body([[0.08, 0.866], [0.076, 0.905], [0.058, 0.945], [0.032, 0.982], [0.012, 1.002], [0.001, 1.006]], BRONZE, 1),
    ring(0.868, 0.081, 0.011, BRONZE_DARK),
    ball(0, 1.013, 0, 0.017, 0.02, 0.017, BRONZE_DARK),
    ball(0, 0.85, -0.068, 0.06, 0.012, 0.036, BRONZE, -0.5),
    ball(-0.064, 0.822, 0.03, 0.012, 0.047, 0.03, BRONZE),
    ball(0.064, 0.822, 0.03, 0.012, 0.047, 0.03, BRONZE),
    // Schwertscheide an der rechten Seite
    rod([-0.14, 0.5, 0.01], [-0.175, 0.29, -0.07], 0.022, LEATHER, 7, 0.013),
    // Schildarm
    rod([0.13, 0.705, 0], [0.17, 0.57, 0.03], 0.036, SKIN, 8, 0.028),
    rod([0.17, 0.57, 0.03], [0.135, 0.54, 0.15], 0.029, SKIN, 8, 0.022),
  ];
  // Schulterklappen von hinten über die Schultern auf die Brust
  for (const x of [-0.076, 0.076]) {
    parts.push(
      rod([x * 0.9, 0.66, 0.104], [x, 0.744, 0.062], 0.023, LINEN_SHADE, 7),
      rod([x, 0.744, 0.062], [x, 0.766, -0.01], 0.023, LINEN_SHADE, 7),
      rod([x, 0.766, -0.01], [x * 0.9, 0.7, -0.096], 0.023, LINEN_SHADE, 7),
      ball(x, 0.744, 0.062, 0.023, 0.023, 0.023, LINEN_SHADE),
      ball(x, 0.766, -0.01, 0.023, 0.023, 0.023, LINEN_SHADE),
      ball(x * 0.9, 0.66, 0.104, 0.024, 0.014, 0.014, accent)
    );
  }
  // Pteryges: runde Laschen ringsum mit farbigem Saum
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2;
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    const at = (r, y) => [sin * r, y, cos * r * 0.76];
    parts.push(
      rod(at(0.116, 0.502), at(0.137, 0.43), 0.02, i % 2 ? LINEN : LINEN_SHADE, 6, 0.022),
      rod(at(0.137, 0.43), at(0.145, 0.405), 0.022, accent, 6, 0.018)
    );
  }
  return merge(parts);
}

/** Unterschenkel mit Bronze-Beinschiene; Ursprung am Knie. */
function buildGreaveShin() {
  return toKnee(merge([
    rod([0, -0.215, 0.012], [0, -0.3, -0.006], 0.036, SKIN, 9, 0.043),
    rod([0, -0.3, -0.006], [0, -0.425, 0], 0.043, SKIN, 9, 0.024),
    ball(0, -0.222, 0.026, 0.037, 0.036, 0.032, BRONZE),
    rod([0, -0.225, 0.02], [0, -0.3, 0.004], 0.039, BRONZE, 10, 0.045),
    rod([0, -0.3, 0.004], [0, -0.405, 0.005], 0.045, BRONZE, 10, 0.029),
    ring(-0.405, 0.029, 0.007, BRONZE_DARK),
  ]));
}

/** Lange Stoßlanze mit blattförmiger Eisenspitze und Bronze-Lanzenschuh. */
function lance(from, to) {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const at = (t) => a.clone().lerp(b, t).toArray();
  return [
    rod(from, at(0.91), 0.014, WOOD, 6),
    rod(from, at(0.045), 0.006, BRONZE, 6, 0.018),
    rod(at(0.9), at(0.945), 0.012, IRON, 6, 0.028),
    rod(at(0.945), to, 0.028, IRON, 6, 0.001),
  ];
}

/** Rechter Arm samt Lanze; Ursprung an der Schulter (dort wird animiert). */
function buildArm(pose) {
  const [elbow, hand] = pose === 'level'
    ? [[-0.135, -0.02, -0.075], [-0.1, 0.11, 0.02]]
    : [[-0.075, -0.15, -0.02], [-0.095, -0.1, 0.085]];
  const [x, y, z] = hand;
  return merge([
    rod([-0.015, 0, 0], elbow, 0.037, SKIN, 8, 0.028),
    ball(elbow[0], elbow[1], elbow[2], 0.029, 0.029, 0.029, SKIN),
    rod(elbow, hand, 0.029, SKIN, 8, 0.022),
    ball(x, y, z, 0.029, 0.029, 0.029, SKIN),
    ...(pose === 'level'
      ? lance([x, y + 0.04, z - 0.56], [x, y + 0.01, z + 0.8])
      : lance([x, y - 0.54, z], [x, y + 1.0, z - 0.02])),
  ]);
}

function getKit(accent) {
  let kit = kits.get(accent);
  if (!kit) {
    kit = {
      material: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.66,
        metalness: 0.14,
        side: THREE.DoubleSide,
      }),
      thigh: buildThigh(),
      shin: buildGreaveShin(),
      foot: buildFoot(),
      torso0: buildTorso(TUNICS[0], accent),
      torso1: buildTorso(TUNICS[1], accent),
      shield0: buildShield(SHIELDS[0]),
      shield1: buildShield(SHIELDS[1]),
      shield2: buildShield(SHIELDS[2]),
      level: buildArm('level'),
      upright: buildArm('upright'),
    };
    kits.set(accent, kit);
  }
  return kit;
}

/** Gibt alle geteilten Phalanx-Geometrien und -Materialien frei. */
export function disposeCarthagePhalanxKits() {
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
 * @param {string} [accent] Borten & Laschensaum als Hex-Text (Klientel-Truppen: eigene Farbe)
 * @returns {THREE.Group}
 */
export function buildCarthagePhalanx(accent = PURPLE) {
  const kit = getKit(accent);
  const group = new THREE.Group();
  const squad = new THREE.Group();
  squad.scale.setScalar(MODEL_SCALE);
  group.add(squad);

  const instanced = (geo, count) => {
    const mesh = new THREE.InstancedMesh(geo, kit.material, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    looseBounds(mesh);
    squad.add(mesh);
    return mesh;
  };
  const [thighs, shins, feet] = [kit.thigh, kit.shin, kit.foot].map((geo) => instanced(geo, MEN.length * 2));
  const torsos = TUNICS.map((_, v) => instanced(kit[`torso${v}`], MEN.filter((m) => m.tunic === v).length));
  const shields = SHIELDS.map((_, v) => instanced(kit[`shield${v}`], MEN.filter((m) => m.shield === v).length));
  const arms = ARMS.map((pose) => instanced(kit[pose], MEN.filter((m) => m.arm === pose).length));

  // Instanz-Plätze je Mann einmal festlegen
  const next = new Map();
  const claim = (mesh) => {
    const n = next.get(mesh) || 0;
    next.set(mesh, n + 1);
    return { mesh, n };
  };
  const slots = MEN.map((m) => ({
    torso: claim(torsos[m.tunic]),
    shield: claim(shields[m.shield]),
    arm: claim(arms[ARMS.indexOf(m.arm)]),
  }));
  const upper = [...torsos, ...shields, ...arms];

  const stand = new FigureGround(MEN);
  let lastTime = NaN;
  let lastMarching = false;

  /**
   * Marschieren bzw. ruhige Bereitschaft; `time` ist Spielzeit und steht in der Pause.
   * @param {number} time
   * @param {boolean} marching
   * @param {import('./groundFigures.js').Ground | null} [ground]
   */
  const animate = (time, marching, ground) => {
    const moved = stand.begin(squad, ground, time, marching);
    if (!moved && time === lastTime && marching === lastMarching) return;
    lastTime = time;
    lastMarching = marching;
    for (let i = 0; i < MEN.length; i++) {
      const m = MEN[i];
      const slot = slots[i];
      const phase = time * (marching ? 6 : 1.8) + i * 1.3;
      const wave = Math.sin(phase);
      const step = Math.sin(time * 6 + (i % 2) * 0.35);
      const at = stand.pose(i, marching ? -0.02 * Math.abs(step) : (wave - 1) * 0.004, thighs, shins, feet);
      manMatrix.copy(compose(at.x, at.y, at.z, 0, at.yaw + (marching ? 0 : Math.sin(phase * 0.6) * 0.025)));

      // Oberkörper neigt sich um die Hüfte nach vorn
      const lean = marching ? 0.05 : m.lean;
      torsoMatrix.multiplyMatrices(manMatrix, compose(0, HIP_Y, 0, lean));
      torsoMatrix.multiply(compose(0, -HIP_Y, 0));
      slot.torso.mesh.setMatrixAt(slot.torso.n, torsoMatrix);
      slot.shield.mesh.setMatrixAt(slot.shield.n, torsoMatrix);

      const swing = marching ? wave * 0.025 : Math.sin(phase * 0.9) * (m.arm === 'level' ? 0.04 : 0.025);
      partMatrix.multiplyMatrices(torsoMatrix, compose(-0.115, SHOULDER_Y, 0, swing - lean * 0.5));
      slot.arm.mesh.setMatrixAt(slot.arm.n, partMatrix);
    }
    for (let i = 0; i < upper.length; i++) upper[i].instanceMatrix.needsUpdate = true;
  };

  animate(0, false, null);
  group.userData.animate = animate;
  applyBlenderTroops(group, 'phalanx', kit, { accent });
  group.userData.ringRadius = 0.85;
  return group;
}
