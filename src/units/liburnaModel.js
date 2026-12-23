// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { buildSail, merge, rod, sheet, stem } from './shipParts.js';

/**
 * Liburne (schneller Küstenaufklärer): schmaler, niedriger Plankenrumpf mit Rammsporn, lange Riemen,
 * Gitterreling auf dem Ruderkasten, Rahsegel, Artemon, Tabernaculum und eingerollter Achtersteven.
 * Bug zeigt nach +Z, Wasserlinie bei y = 0.
 *
 * Geometrien und Material werden je Segelfarbe einmal gebaut und von allen Liburnen geteilt
 * (5 Meshes pro Schiff). Freigabe über `disposeLiburnaKits()`.
 */

const HALF_BEAM = 0.2;
const DECK_Y = 0.2;
const RAIL_X = 0.285;
const OARS_PER_SIDE = 20;

/** @type {Map<string, any>} */
const kits = new Map();

/** Halbe Rumpfbreite, Deckskante und Kiel an der Längsposition z. */
function section(z) {
  const t = z > 0 ? z / 1.24 : z / 1.18;
  const a = Math.min(1, Math.abs(t));
  return {
    w: Math.max(0.018, HALF_BEAM * Math.pow(1 - Math.pow(a, 2.4), 0.75)),
    top: DECK_Y + 0.11 * a ** 4,
    keel: -0.09 + 0.12 * a ** 5,
  };
}

function buildHull(accent) {
  const parts = [];
  const zAt = (t) => -1.18 + t * 2.42;

  // Planken: jeder Gang eine eigene Farbbahn, Bergholz dunkel, schmaler Farbstrich in Fraktionsfarbe
  const bands = [
    [0, 0.2, '#3f2717'],
    [0.2, 0.38, '#53341f'],
    [0.38, 0.54, '#47291a'],
    [0.54, 0.7, '#5c3a22'],
    [0.7, 0.77, '#2a180d'],
    [0.77, 0.9, '#63402a'],
    [0.9, 0.95, accent],
    [0.95, 1, '#8a6238'],
  ];
  for (const side of [-1, 1]) {
    for (const [u0, u1, color] of bands) {
      parts.push(
        sheet(28, 1, (t, c) => {
          const z = zAt(side > 0 ? t : 1 - t);
          const s = section(z);
          const u = u0 + (u1 - u0) * c;
          return [
            side * s.w * Math.pow(Math.sin((u * Math.PI) / 2), 0.7),
            s.keel + (s.top - s.keel) * Math.pow(u, 1.35),
            z,
          ];
        }, color)
      );
    }
  }
  // Deck
  parts.push(
    sheet(28, 4, (t, c) => {
      const z = zAt(t);
      const s = section(z);
      const x = (1 - 2 * c) * s.w;
      return [x, s.top - 0.012 + 0.018 * (1 - (2 * c - 1) ** 2), z];
    }, '#9a7248')
  );

  // Ruderkasten: rundlich, zu den Enden in den Rumpf einlaufend
  for (const side of [-1, 1]) {
    parts.push(
      stem(
        [
          [side * 0.09, 0.19, -1.0],
          [side * 0.24, 0.19, -0.82],
          [side * RAIL_X, 0.19, -0.4],
          [side * RAIL_X, 0.19, 0.4],
          [side * 0.24, 0.19, 0.8],
          [side * 0.09, 0.2, 0.98],
        ],
        0.032,
        0.032,
        '#6d4628'
      )
    );
    parts.push(
      sheet(16, 1, (t, c) => {
        const z = -0.82 + t * 1.62;
        const inner = section(z).w - 0.01;
        const outer = RAIL_X - 0.05 * Math.max(0, (Math.abs(z) - 0.4) / 0.42) ** 2;
        const x = side > 0 ? inner + (outer - inner) * c : -(outer + (inner - outer) * c);
        return [x, 0.205, z];
      }, '#805a37')
    );

    // Gitterreling: Pfosten, Handlauf und gekreuzte Streben
    const bays = 14;
    const rail = (i) => {
      const z = -0.82 + (i / bays) * 1.62;
      return [side * (RAIL_X - 0.05 * Math.max(0, (Math.abs(z) - 0.4) / 0.42) ** 2), z];
    };
    for (let i = 0; i <= bays; i++) {
      const [x, z] = rail(i);
      parts.push(rod([x, 0.2, z], [x, 0.325, z], 0.01, '#b08a57', 4));
      if (i === bays) break;
      const [x2, z2] = rail(i + 1);
      parts.push(rod([x, 0.325, z], [x2, 0.325, z2], 0.012, '#c29c66', 5));
      parts.push(rod([x, 0.22, z], [x2, 0.318, z2], 0.006, '#b08a57', 3));
      parts.push(rod([x, 0.318, z], [x2, 0.22, z2], 0.006, '#b08a57', 3));
    }
  }

  // Vorsteven, eingerollter Achtersteven
  parts.push(stem([[0, 0.02, 1.13], [0, 0.24, 1.25], [0, 0.44, 1.3], [0, 0.5, 1.23]], 0.04, 0.02, '#4a2d1a'));
  parts.push(
    stem(
      [[0, 0.08, -1.08], [0, 0.3, -1.25], [0, 0.55, -1.33], [0, 0.73, -1.25], [0, 0.73, -1.11], [0, 0.63, -1.09], [0, 0.61, -1.17]],
      0.065,
      0.018,
      '#5c3a22'
    )
  );

  // Rammsporn (Bronze) mit Manschette
  parts.push(rod([0, 0.02, 1.13], [0, 0.015, 1.52], 0.07, '#b8863b', 10, 0.008));
  parts.push(rod([0, 0.022, 1.11], [0, 0.02, 1.2], 0.085, '#8f6630', 10, 0.062));

  // Tabernaculum: Tonnendach auf vier Pfosten
  for (const x of [-0.13, 0.13]) {
    for (const z of [-0.93, -0.63]) parts.push(rod([x, 0.2, z], [x, 0.36, z], 0.013, '#b08a57'));
  }
  const vault = (t, c, z0, z1, r) => {
    const a = Math.PI * c;
    return [Math.cos(a) * r, 0.355 + Math.sin(a) * r * 0.8, z0 + (z1 - z0) * t];
  };
  parts.push(sheet(1, 12, (t, c) => vault(t, c, -0.96, -0.6, 0.155), accent));
  for (const z of [-0.965, -0.79, -0.615]) {
    parts.push(sheet(1, 12, (t, c) => vault(t, c, z, z + 0.022, 0.163), '#e3cf9f'));
  }

  // Mast, Tauwerk und Vormast für das Artemon
  parts.push(rod([0, 0.18, 0.08], [0, 1.66, 0.08], 0.032, '#8a6238', 8, 0.018));
  parts.push(rod([0, 1.62, 0.08], [0, 0.46, 1.27], 0.004, '#3b2b1c', 3));
  parts.push(rod([0, 1.62, 0.08], [0, 0.7, -1.18], 0.004, '#3b2b1c', 3));
  for (const x of [-RAIL_X, RAIL_X]) parts.push(rod([0, 1.56, 0.08], [x, 0.32, -0.12], 0.004, '#3b2b1c', 3));
  parts.push(rod([0, 0.24, 0.92], [0, 0.78, 1.36], 0.022, '#8a6238', 6, 0.012));

  return merge(parts);
}

/** Alle Riemen einer Seite als eine Geometrie (Dolle am Ruderkasten, Blatt im Wasser). */
function buildOars(side) {
  const parts = [];
  for (let i = 0; i < OARS_PER_SIDE; i++) {
    const z = 0.76 - i * (1.48 / (OARS_PER_SIDE - 1));
    const tip = [side * 0.64, -0.025, z - 0.13];
    const neck = [side * 0.56, 0.026, z - 0.1];
    parts.push(rod([side * 0.25, 0.19, z], neck, 0.0085, '#b8945f', 4));
    parts.push(rod(neck, tip, 0.02, '#cbab75', 4, 0.012));
  }
  return merge(parts);
}

/** @param {string} accent */
function getKit(accent) {
  let kit = kits.get(accent);
  if (!kit) {
    kit = {
      material: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.82,
        metalness: 0.04,
        side: THREE.DoubleSide,
      }),
      hull: buildHull(accent),
      sail: buildSail(1.24, 0.94, 0.25, accent, 0.022),
      artemon: buildSail(0.46, 0.32, 0.11, accent, 0.012),
      oarsLeft: buildOars(-1),
      oarsRight: buildOars(1),
    };
    kits.set(accent, kit);
  }
  return kit;
}

/** Gibt alle geteilten Liburnen-Geometrien und -Materialien frei. */
export function disposeLiburnaKits() {
  for (const kit of kits.values()) {
    for (const value of Object.values(kit)) value.dispose();
  }
  kits.clear();
}

/**
 * @param {string} accent Fraktionsfarbe als Hex-Text
 * @returns {THREE.Group}
 */
export function buildLiburna(accent) {
  const kit = getKit(accent);
  const ship = new THREE.Group();
  ship.name = 'ShipModel_Liburna';
  ship.userData.shipClass = 'liburna';

  const add = (geo, shadow = true) => {
    const mesh = new THREE.Mesh(geo, kit.material);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    ship.add(mesh);
    return mesh;
  };

  add(kit.hull);
  const oarsLeft = add(kit.oarsLeft, false);
  const oarsRight = add(kit.oarsRight, false);

  // Rah leicht angebrasst, damit die Wölbung auch von der Seite sichtbar ist
  const sail = add(kit.sail);
  sail.position.set(0, 1.52, 0.1);
  sail.rotation.y = 0.72;

  const artemon = add(kit.artemon);
  artemon.position.set(0, 0.76, 1.345);
  artemon.rotation.set(-0.38, 0.6, 0, 'YXZ');

  /**
   * Ruderschlag und Segelatmen; `time` ist Spielzeit und steht in der Pause.
   * @param {number} time
   * @param {boolean} rowing
   */
  ship.userData.animate = (time, rowing) => {
    const reach = rowing ? 1 : 0.2;
    const phase = time * 4.2;
    const sweep = Math.sin(phase) * 0.042 * reach;
    const lift = Math.max(0, Math.cos(phase)) * 0.028 * reach;
    oarsLeft.position.set(0, lift, sweep);
    oarsRight.position.set(0, lift, sweep);
    sail.scale.z = 1 + Math.sin(time * 1.6) * 0.09;
    artemon.scale.z = 1 + Math.sin(time * 2.1 + 1) * 0.11;
  };

  return ship;
}
