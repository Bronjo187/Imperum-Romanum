// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { buildRostrum, merge, paint, rod, sheet, stem } from './shipParts.js';

/**
 * Piratenschiff (Lembos/Myoparo): flacher, offener Einreiher mit geteertem Rumpf, kurzem Sporn,
 * Auge am Bug, hochgebogenen Steven, bunt gemischten Beuteschilden und Speeren an der Reling,
 * zwei rußbraunen Rahsegeln mit rostroten Flicken und rotem Wimpel.
 * Bug zeigt nach +Z, Wasserlinie bei y = 0.
 *
 * Geometrien und Material werden einmal gebaut und von allen Piratenschiffen geteilt
 * (6 Meshes pro Schiff). Freigabe über `disposePirateKit()`.
 */

const HALF_BEAM = 0.25;
const GUNWALE_Y = 0.24;
const END_Z = 1.22;
const OARS_PER_SIDE = 11;

const WOOD = '#8a5c34';
const WOOD_DARK = '#4a2e1c';
const TAR = '#1d1512';
const IRON = '#8d939c';
const BLOOD = '#c4241a';
const BONE = '#e3d6b4';

/** @type {any} */
let kit = null;

/** Halbe Rumpfbreite, Bordkante und Kiel an der Längsposition z (spitze, hochgezogene Enden). */
function section(z) {
  const a = Math.min(1, Math.abs(z) / END_Z);
  return {
    w: Math.max(0.025, HALF_BEAM * Math.pow(1 - a ** 2.2, 0.8)),
    top: GUNWALE_Y + (z > 0 ? 0.17 : 0.24) * a ** 3,
    keel: -0.09 + 0.14 * a ** 4,
  };
}

/** Punkt auf der Bordwand; u läuft vom Kiel (0) zur Bordkante (1). */
function skin(side, z, u, lift = 0) {
  const s = section(z);
  return [
    side * (s.w * Math.pow(Math.sin((u * Math.PI) / 2), 0.7) + lift),
    s.keel + (s.top - s.keel) * Math.pow(u, 1.35),
    z,
  ];
}

/** Ovaler Farbfleck auf der Bordwand (Auge, Riemenpforten). */
function patch(side, z, u, rz, ru, color, lift) {
  return sheet(3, 16, (t, c) => {
    const a = c * Math.PI * 2;
    return skin(side, z + Math.cos(a) * t * rz, u + Math.sin(a) * t * ru, lift);
  }, color);
}

function ball(x, y, z, sx, sy, sz, color) {
  const geo = new THREE.SphereGeometry(1, 12, 8);
  geo.scale(sx, sy, sz);
  geo.translate(x, y, z);
  return paint(geo, color);
}

function oarZ(i) {
  return 0.68 - i * (1.36 / (OARS_PER_SIDE - 1));
}

function buildHull() {
  const parts = [];
  const zAt = (t) => -END_Z + t * 2 * END_Z;

  // Geteerte Planken, ein heller Plankengang und eine griffige Holzkante zeichnen die Form
  const bands = [
    [0, 0.3, '#140e0c'],
    [0.3, 0.52, TAR],
    [0.52, 0.58, '#5a3c25'],
    [0.58, 0.8, '#2a1d17'],
    [0.8, 0.86, '#130d0a'],
    [0.86, 0.93, '#30211a'],
    [0.93, 1, WOOD],
  ];
  for (const side of [-1, 1]) {
    for (const [u0, u1, color] of bands) {
      parts.push(sheet(32, 1, (t, c) => skin(side, zAt(side > 0 ? t : 1 - t), u0 + (u1 - u0) * c), color));
    }
    parts.push(
      stem([-1.14, -0.8, -0.4, 0, 0.4, 0.8, 1.14].map((z) => skin(side, z, 1, 0.002)), 0.016, 0.016, WOOD)
    );

    // Aufgemaltes Auge (Oculus) mit roter Braue
    parts.push(patch(side, 0.89, 0.7, 0.15, 0.24, BLOOD, 0.004));
    parts.push(patch(side, 0.89, 0.7, 0.122, 0.19, '#f6efda', 0.009));
    parts.push(patch(side, 0.91, 0.7, 0.055, 0.14, '#17323f', 0.013));
    parts.push(patch(side, 0.915, 0.7, 0.026, 0.07, '#050403', 0.016));
    parts.push(
      stem([skin(side, 0.7, 0.82, 0.015), skin(side, 0.89, 0.97, 0.018), skin(side, 1.07, 0.84, 0.015)], 0.016, 0.008, BLOOD)
    );

    // Riemenpforten der einen Ruderreihe
    for (let i = 0; i < OARS_PER_SIDE; i++) parts.push(patch(side, oarZ(i), 0.68, 0.028, 0.055, '#070504', 0.006));

    // Steuerruder
    parts.push(rod([side * 0.16, 0.4, -0.9], [side * 0.3, 0.08, -1.14], 0.015, WOOD));
    parts.push(rod([side * 0.3, 0.08, -1.14], [side * 0.36, -0.1, -1.26], 0.036, '#a0744a', 6, 0.018));
  }

  // Offener Rumpf: tief liegender Boden statt Volldeck, Ruderbänke, Mittelgang
  parts.push(
    sheet(28, 4, (t, c) => {
      const z = -1.08 + t * 2.16;
      const s = section(z);
      return [(1 - 2 * c) * s.w * 0.82, s.top - 0.13, z];
    }, '#5d3f28')
  );
  for (let i = 0; i < OARS_PER_SIDE; i++) {
    const z = oarZ(i) - 0.04;
    const s = section(z);
    parts.push(rod([-s.w + 0.015, s.top - 0.05, z], [s.w - 0.015, s.top - 0.05, z], 0.017, '#a87c4e', 5));
  }
  parts.push(rod([0, 0.19, -0.74], [0, 0.19, 0.7], 0.03, WOOD_DARK, 6));

  // Kleine Plattformen an Bug und Heck
  for (const [z0, z1] of [[-1.12, -0.78], [0.8, 1.1]]) {
    parts.push(
      sheet(6, 2, (t, c) => {
        const z = z0 + t * (z1 - z0);
        const s = section(z);
        return [(1 - 2 * c) * s.w * 0.94, s.top - 0.025, z];
      }, '#80592f')
    );
  }

  // Beute und Vorräte: Säcke, Amphoren, Truhe mit Gold
  parts.push(ball(0.07, 0.18, -0.62, 0.075, 0.065, 0.085, '#b9975f'));
  parts.push(ball(-0.08, 0.17, -0.7, 0.065, 0.055, 0.07, '#9d7d4c'));
  parts.push(ball(-0.07, 0.2, 0.55, 0.05, 0.095, 0.05, '#b4603a'));
  parts.push(ball(0.06, 0.19, 0.62, 0.045, 0.085, 0.045, '#9c4f30'));
  parts.push(rod([-0.11, 0.3, -0.9], [0.11, 0.3, -0.9], 0.06, '#6b3f22', 8));
  for (const x of [-0.06, 0, 0.05]) parts.push(ball(x, 0.37, -0.9 + x * 0.3, 0.035, 0.022, 0.035, '#f0bc3c'));

  // Bunt gemischte Rundschilde außen an der Reling: ungleich groß, ungleich hoch, mit Lücken
  const shields = [
    [0.66, 0.098, '#c9922e', IRON],
    [0.45, 0.086, '#2f6f68', BONE],
    [0.27, 0.105, BLOOD, '#d8a548'],
    [0.01, 0.09, BONE, '#7a2a1c'],
    [-0.19, 0.102, '#355b8c', '#d8a548'],
    [-0.43, 0.082, '#5d7a2e', IRON],
    [-0.62, 0.096, '#a4501f', BONE],
  ];
  for (const side of [-1, 1]) {
    shields.forEach(([z, r, color, boss], i) => {
      // Steuerbord in anderer Reihenfolge, damit keine einheitliche Wand entsteht
      const [, r2, color2, boss2] = side > 0 ? shields[i] : shields[(i + 3) % shields.length];
      const zz = Number(z) + (side > 0 ? 0 : 0.05);
      const s = section(zz);
      const x = side * (s.w + 0.014);
      const y = s.top + (i % 3) * 0.012 - 0.005;
      parts.push(ball(x, y, zz, 0.024, Number(r2), Number(r2), String(color2)));
      parts.push(ball(x + side * 0.024, y, zz, 0.016, 0.028, 0.028, String(boss2)));
    });

    // Speere: schräg hinter der Reling, jeder etwas anders
    [
      [0.56, 0.16, 0.09, 0.66],
      [0.36, -0.08, 0.14, 0.74],
      [0.13, 0.05, 0.07, 0.6],
      [-0.09, -0.17, 0.12, 0.72],
      [-0.33, 0.1, 0.16, 0.62],
      [-0.72, -0.13, 0.1, 0.78],
    ].forEach(([z, lean, out, top]) => {
      const zz = z + (side > 0 ? 0 : -0.06);
      const s = section(zz);
      const from = [side * (s.w - 0.06), s.top - 0.1, zz];
      const to = [side * (s.w + out), top, zz + lean * side];
      const tip = to.map((v, k) => v + (v - from[k]) * 0.17);
      parts.push(rod(from, to, 0.008, '#b08a57', 4));
      parts.push(rod(to, tip, 0.024, '#cfd6de', 5, 0.002));
    });
  }

  // Vorsteven: hoch nach oben und zurück gebogen
  parts.push(
    stem([[0, -0.02, 1.12], [0, 0.26, 1.27], [0, 0.52, 1.35], [0, 0.76, 1.3], [0, 0.84, 1.17], [0, 0.77, 1.1]], 0.062, 0.02, '#3a2619')
  );
  parts.push(ball(0, 0.77, 1.1, 0.034, 0.034, 0.034, BLOOD));

  // Kurzer eiserner Rammsporn, aus Kiel und Steven herauswachsend
  parts.push(...buildRostrum({
    bow: 1.13,
    tip: 1.42,
    r: 0.066,
    colors: ['#6f757e', '#8b929c', '#474b53'],
    wale: (side, z) => {
      const s = section(z);
      const u = Math.max(0, (0.065 - s.keel) / (s.top - s.keel)) ** (1 / 1.35);
      return skin(side, z, u, 0.007);
    },
  }));

  // Heck: hochgezogener Steven, der sich in Federn fächert (Aplustre)
  parts.push(stem([[0, -0.02, -1.12], [0, 0.3, -1.3], [0, 0.62, -1.4], [0, 0.88, -1.4]], 0.072, 0.05, '#3a2619'));
  const plumes = [
    { x: 0, color: WOOD, r: 0.042, path: [[-1.4, 0.86], [-1.36, 1.14], [-1.21, 1.31], [-1.02, 1.31], [-0.95, 1.2]] },
    { x: 0.075, color: BLOOD, r: 0.032, path: [[-1.4, 0.82], [-1.31, 1.03], [-1.16, 1.12], [-1.01, 1.08], [-0.98, 0.99]] },
    { x: -0.075, color: BLOOD, r: 0.032, path: [[-1.4, 0.82], [-1.31, 1.03], [-1.16, 1.12], [-1.01, 1.08], [-0.98, 0.99]] },
    { x: 0, color: '#3a2619', r: 0.032, path: [[-1.39, 0.74], [-1.27, 0.87], [-1.14, 0.9], [-1.06, 0.83]] },
  ];
  for (const plume of plumes) {
    const points = plume.path.map(([z, y], i) => [plume.x * Math.min(1, i / 2), y, z]);
    parts.push(stem(points, plume.r, 0.012, plume.color));
  }

  // Haupt- und Vormast mit Tauwerk
  parts.push(rod([0, 0.1, -0.08], [0, 1.98, -0.08], 0.036, WOOD, 8, 0.02));
  parts.push(rod([0, 0.14, 0.78], [0, 1.34, 0.86], 0.027, WOOD, 7, 0.015));
  parts.push(rod([0, 1.9, -0.08], [0, 1.3, 0.86], 0.005, '#2b1f14', 3));
  parts.push(rod([0, 1.28, 0.86], [0, 0.76, 1.3], 0.005, '#2b1f14', 3));
  parts.push(rod([0, 1.9, -0.08], [0, 0.88, -1.39], 0.005, '#2b1f14', 3));
  for (const x of [-0.24, 0.24]) parts.push(rod([0, 1.82, -0.08], [x, 0.29, -0.3], 0.005, '#2b1f14', 3));

  return merge(parts);
}

/** Rußbraunes, geflicktes Rahsegel samt Rah; Ursprung an der Rah. */
function buildPatchedSail(width, height, belly, yardRadius, patches) {
  const at = (u, v, lift = 0) => {
    const x = (u - 0.5) * width * (1 - 0.14 * v);
    const z = belly * Math.sin(Math.PI * Math.min(1, v * 0.9 + 0.03)) * (0.35 + 0.65 * Math.sin(Math.PI * u));
    const hem = v ** 3 * Math.sin(Math.PI * u) * height * 0.11;
    return [x, -v * height + hem, z + yardRadius + lift];
  };
  const parts = [];
  const columns = 8;
  for (let i = 0; i < columns; i++) {
    parts.push(sheet(10, 2, (r, c) => at((i + c) / columns, r), i % 2 ? '#6a2a1a' : '#542317'));
  }
  // Flicken liegen auf beiden Seiten knapp über dem Tuch
  for (const [u, v, du, dv, color] of patches) {
    for (const lift of [-0.007, 0.007]) {
      parts.push(sheet(3, 3, (r, c) => at(u + du * c, v + dv * r, lift), color));
    }
  }
  const half = width / 2 + 0.07;
  parts.push(rod([-half, -0.01, 0], [0, 0.012, 0], yardRadius * 0.6, WOOD, 6, yardRadius));
  parts.push(rod([0, 0.012, 0], [half, -0.01, 0], yardRadius, WOOD, 6, yardRadius * 0.6));
  return merge(parts);
}

/** Alle Riemen einer Seite als eine Geometrie (eine Reihe). */
function buildOars(side) {
  const parts = [];
  for (let i = 0; i < OARS_PER_SIDE; i++) {
    const z = oarZ(i);
    const s = section(z);
    const from = [side * (s.w * 0.75), 0.15, z + 0.02];
    const tip = [side * 0.8, -0.035, z - 0.22];
    const neck = from.map((v, k) => v + (tip[k] - v) * 0.8);
    parts.push(rod(from, neck, 0.012, '#a87c4e', 4));
    parts.push(rod(neck, tip, 0.028, '#c49a63', 4, 0.018));
  }
  return merge(parts);
}

function getKit() {
  if (!kit) {
    kit = {
      material: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.82,
        metalness: 0.05,
        side: THREE.DoubleSide,
      }),
      hull: buildHull(),
      sail: buildPatchedSail(1.42, 0.98, 0.3, 0.025, [
        [0.14, 0.2, 0.2, 0.22, '#b53520'],
        [0.6, 0.55, 0.25, 0.24, '#a32e1c'],
        [0.68, 0.13, 0.13, 0.16, '#9a7248'],
      ]),
      foresail: buildPatchedSail(0.8, 0.54, 0.16, 0.017, [[0.5, 0.35, 0.28, 0.32, '#b53520']]),
      // Wimpel, Ursprung am Mast, weht nach achtern
      pennant: sheet(8, 1, (t, c) => [Math.sin(t * 7) * 0.03, -t * 0.05 - c * 0.15 * (1 - t), -t * 0.5], '#e0291c'),
      oarsLeft: buildOars(-1),
      oarsRight: buildOars(1),
    };
  }
  return kit;
}

/** Gibt die geteilten Geometrien und das Material der Piratenschiffe frei. */
export function disposePirateKit() {
  if (!kit) return;
  for (const value of Object.values(kit)) /** @type {any} */ (value).dispose();
  kit = null;
}

/** @returns {THREE.Group} */
export function buildPirateShip() {
  const parts = getKit();
  const ship = new THREE.Group();
  ship.name = 'ShipModel_Pirate';
  ship.userData.shipClass = 'pirate';

  const add = (geo, shadow = true) => {
    const mesh = new THREE.Mesh(geo, parts.material);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    ship.add(mesh);
    return mesh;
  };

  add(parts.hull);
  const oarsLeft = add(parts.oarsLeft, false);
  const oarsRight = add(parts.oarsRight, false);

  // Rahen angebrasst, damit die Segel auch von der Seite lesbar sind
  const sail = add(parts.sail);
  sail.position.set(0, 1.79, -0.06);
  sail.rotation.y = 0.68;

  const foresail = add(parts.foresail);
  foresail.position.set(0, 1.22, 0.87);
  foresail.rotation.y = 0.62;

  const pennant = add(parts.pennant, false);
  pennant.position.set(0, 1.99, -0.08);

  /**
   * Ruderschlag, Segelatmen und Wimpel; `time` ist Spielzeit und steht in der Pause.
   * @param {number} time
   * @param {boolean} rowing
   */
  ship.userData.animate = (time, rowing) => {
    const reach = rowing ? 1 : 0.2;
    const phase = time * 4.6;
    const sweep = Math.sin(phase) * 0.05 * reach;
    const lift = Math.max(0, Math.cos(phase)) * 0.032 * reach;
    oarsLeft.position.set(0, lift, sweep);
    oarsRight.position.set(0, lift, sweep);
    sail.scale.z = 1 + Math.sin(time * 1.7) * 0.1;
    foresail.scale.z = 1 + Math.sin(time * 2.2 + 1) * 0.12;
    pennant.rotation.y = Math.sin(time * 3.4) * 0.25;
  };

  return ship;
}
