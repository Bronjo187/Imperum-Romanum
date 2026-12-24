// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { buildRostrum, buildSail, merge, paint, rod, sheet, stem } from './shipParts.js';

/**
 * Trireme (Allround-Kriegsschiff): hochbordiger Rumpf in Fraktionsfarbe mit dunklem Unterwasserteil,
 * Bronze-Rostrum, Auge am Bug, Apostis mit drei gestaffelten Riemenreihen, gefächertes Aplustre,
 * Steuerruder, Heckunterstand, Reling mit Schilden, Rahsegel und Artemon.
 * Bug zeigt nach +Z, Wasserlinie bei y = 0.
 *
 * Geometrien und Material werden je Fraktionsfarbe einmal gebaut und geteilt (5 Meshes pro Schiff).
 * Freigabe über `disposeTriremeKits()`.
 */

const HALF_BEAM = 0.28;
const DECK_Y = 0.36;
const APOSTIS_X = 0.45;
const OARS_PER_ROW = 10;
const BRONZE = '#b8863b';
const CREAM = '#e8d9b0';

/** @type {Map<string, any>} */
const kits = new Map();

/** Halbe Rumpfbreite, Deckskante und Kiel an der Längsposition z. */
function section(z) {
  const a = Math.min(1, Math.abs(z) / 1.46);
  return {
    w: Math.max(0.022, HALF_BEAM * Math.pow(1 - Math.pow(a, 2.4), 0.75)),
    top: DECK_Y + (z > 0 ? 0.1 : 0.17) * a ** 4,
    keel: -0.11 + 0.15 * a ** 5,
  };
}

/** Punkt auf der Bordwand; u läuft vom Kiel (0) zur Deckskante (1). */
function skin(side, z, u, lift = 0) {
  const s = section(z);
  return [
    side * (s.w * Math.pow(Math.sin((u * Math.PI) / 2), 0.7) + lift),
    s.keel + (s.top - s.keel) * Math.pow(u, 1.35),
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

/** Außenkante des Ruderauslegers, läuft an den Enden zum Rumpf hin ein. */
function apostisX(z) {
  return APOSTIS_X - 0.09 * Math.max(0, (Math.abs(z) - 0.5) / 0.45) ** 2;
}

function buildHull(accent) {
  const parts = [];
  const zAt = (t) => -1.42 + t * 2.84;
  const shade = (f) => new THREE.Color(accent).multiplyScalar(f);

  // Planken: unter Wasser dunkel, darüber Fraktionsfarbe mit Bergholz und hellen Zierstreifen
  const bands = [
    [0, 0.22, '#26170f'],
    [0.22, 0.39, '#382319'],
    [0.39, 0.45, CREAM],
    [0.45, 0.62, shade(0.82)],
    [0.62, 0.65, shade(0.45)],
    [0.65, 0.8, shade(1)],
    [0.8, 0.85, '#2a180d'],
    [0.85, 0.93, shade(1.1)],
    [0.93, 0.96, CREAM],
    [0.96, 1, '#8a6238'],
  ];
  for (const side of [-1, 1]) {
    for (const [u0, u1, color] of bands) {
      parts.push(
        sheet(34, 1, (t, c) => skin(side, zAt(side > 0 ? t : 1 - t), u0 + (u1 - u0) * c), color)
      );
    }

    // Auge (Oculus): dunkles Feld, helles Auge, Iris, Lichtpunkt und Braue
    parts.push(patch(side, 1.08, 0.69, 0.2, 0.2, '#1c2f45', 0.004));
    parts.push(patch(side, 1.09, 0.69, 0.135, 0.135, '#f4eedc', 0.008));
    parts.push(patch(side, 1.11, 0.69, 0.06, 0.1, '#14100d', 0.012));
    parts.push(patch(side, 1.13, 0.73, 0.018, 0.03, '#ffffff', 0.015));
    parts.push(
      stem([skin(side, 0.9, 0.79, 0.012), skin(side, 1.09, 0.9, 0.014), skin(side, 1.27, 0.8, 0.012)], 0.014, 0.008, BRONZE)
    );

    // Pforten der beiden unteren Riemenreihen
    for (let row = 1; row < 3; row++) {
      for (let i = 0; i < OARS_PER_ROW; i++) {
        const { z, y } = oarSeat(row, i);
        parts.push(patch(side, z, heightToU(z, y), 0.028, 0.045, '#160d07', 0.005));
      }
    }

    // Apostis: Boden, Außenplanke, Zierleisten und Stützen
    const za = (t) => -0.95 + t * 1.88;
    parts.push(
      sheet(20, 1, (t, c) => {
        const z = za(t);
        const inner = section(z).w - 0.015;
        return [side * (inner + (apostisX(z) - inner) * c), 0.335, z];
      }, '#7a5332')
    );
    parts.push(sheet(20, 1, (t, c) => [side * apostisX(za(t)), 0.268 + c * 0.075, za(t)], shade(0.92)));
    for (const [y, r, color] of [[0.268, 0.015, '#4a2d1a'], [0.345, 0.016, CREAM]]) {
      parts.push(
        stem(
          [-0.95, -0.6, -0.2, 0.2, 0.6, 0.93].map((z) => [side * apostisX(z), y, z]),
          r,
          r,
          color
        )
      );
    }
    for (let i = 0; i <= 6; i++) {
      const z = za(i / 6);
      parts.push(rod([side * (section(z).w - 0.02), 0.19, z], [side * apostisX(z), 0.272, z], 0.014, '#5c3a22'));
    }
    for (const z of [-0.95, 0.93]) {
      parts.push(rod([side * (section(z).w - 0.03), 0.31, z], [side * apostisX(z), 0.31, z], 0.03, '#5c3a22', 6));
    }

    // Reling an der Deckskante
    const posts = 14;
    const rail = (i) => {
      const z = -0.9 + (i / posts) * 1.92;
      const s = section(z);
      return [side * (s.w - 0.012), s.top, z];
    };
    for (let i = 0; i <= posts; i++) {
      const [x, y, z] = rail(i);
      parts.push(rod([x, y - 0.01, z], [x, y + 0.125, z], 0.009, '#b08a57', 4));
      if (i === posts) break;
      const [x2, y2, z2] = rail(i + 1);
      parts.push(rod([x, y + 0.125, z], [x2, y2 + 0.125, z2], 0.012, '#c29c66'));
    }

    // Gewölbte Schilde an der Reling, abwechselnd Fraktionsfarbe und Hell
    for (let i = 0; i < 6; i++) {
      const z = 0.62 - i * 0.23;
      const s = section(z);
      const x = side * (s.w + 0.006);
      const shield = new THREE.SphereGeometry(0.084, 12, 8);
      shield.scale(0.3, 1, 0.92);
      shield.translate(x, s.top + 0.07, z);
      parts.push(paint(shield, i % 2 ? CREAM : accent));
      const boss = new THREE.SphereGeometry(0.024, 8, 6);
      boss.translate(x + side * 0.028, s.top + 0.07, z);
      parts.push(paint(boss, BRONZE));
    }

    // Hochgezogene Heckwangen, die ins Aplustre übergehen
    parts.push(
      stem(
        [[side * 0.25, 0.39, -0.85], [side * 0.19, 0.48, -1.18], [side * 0.08, 0.6, -1.42], [0, 0.72, -1.54]],
        0.034,
        0.03,
        shade(0.9)
      )
    );

    // Steuerruder
    parts.push(rod([side * 0.19, 0.5, -1.04], [side * 0.34, 0.08, -1.3], 0.017, '#b8945f'));
    parts.push(rod([side * 0.34, 0.08, -1.3], [side * 0.4, -0.1, -1.41], 0.042, '#cbab75', 6, 0.02));
  }

  // Deck mit Laufsteg in der Mitte
  parts.push(
    sheet(34, 4, (t, c) => {
      const z = zAt(t);
      const s = section(z);
      return [(1 - 2 * c) * s.w, s.top - 0.012 + 0.018 * (1 - (2 * c - 1) ** 2), z];
    }, '#a57c50')
  );
  parts.push(sheet(16, 1, (t, c) => {
    const z = -0.78 + t * 1.7;
    return [0.065 - c * 0.13, section(z).top + 0.014, z];
  }, '#6d4628'));

  // Vorsteven mit Bronzekappe
  parts.push(stem([[0, 0.092, 1.378], [0, 0.32, 1.47], [0, 0.57, 1.5], [0, 0.69, 1.4], [0, 0.65, 1.31]], 0.055, 0.028, shade(0.8)));
  const knob = new THREE.SphereGeometry(0.042, 10, 8);
  knob.translate(0, 0.65, 1.31);
  parts.push(paint(knob, BRONZE));

  // Rammsporn, der aus Kiel und Vordersteven herauswächst, darüber der kleine Obersporn
  parts.push(...buildRostrum({ bow: 1.4, tip: 1.59, r: 0.082 }));
  parts.push(rod([0, 0.21, 1.41], [0, 0.205, 1.54], 0.038, '#76562c', 8, 0.016));

  // Aplustre: kräftiger Steven, der sich in drei nach innen geschwungene Federn fächert
  parts.push(stem([[0, 0.06, -1.33], [0, 0.34, -1.5], [0, 0.62, -1.58], [0, 0.86, -1.59]], 0.092, 0.072, shade(0.9)));
  const plumes = [
    { x: 0, color: shade(1.05), r: 0.058, path: [[-1.59, 0.86], [-1.55, 1.15], [-1.38, 1.31], [-1.18, 1.3], [-1.1, 1.16], [-1.18, 1.08]] },
    { x: 0.07, color: BRONZE, r: 0.042, path: [[-1.58, 0.82], [-1.47, 1.04], [-1.3, 1.11], [-1.17, 1.02], [-1.19, 0.93]] },
    { x: -0.07, color: BRONZE, r: 0.042, path: [[-1.58, 0.82], [-1.47, 1.04], [-1.3, 1.11], [-1.17, 1.02], [-1.19, 0.93]] },
  ];
  for (const plume of plumes) {
    const points = plume.path.map(([z, y], i) => [plume.x * Math.min(1, i / 2), y, z]);
    parts.push(stem(points, plume.r, 0.016, plume.color));
  }
  for (const y of [0.83, 0.9]) {
    parts.push(rod([-0.095, y, -1.58], [0.095, y, -1.58], 0.024, CREAM, 8));
  }

  // Heckunterstand: gewölbtes Dach auf vier Pfosten
  for (const x of [-0.16, 0.16]) {
    for (const z of [-1.14, -0.8]) parts.push(rod([x, 0.36, z], [x, 0.6, z], 0.015, '#b08a57'));
  }
  const vault = (c, z, r) => {
    const a = Math.PI * c;
    return [Math.cos(a) * r, 0.595 + Math.sin(a) * r * 0.7, z];
  };
  parts.push(sheet(1, 14, (t, c) => vault(c, -1.18 + t * 0.42, 0.19), accent));
  for (const z of [-1.185, -0.98, -0.775]) {
    parts.push(sheet(1, 14, (t, c) => vault(c, z + t * 0.025, 0.198), CREAM));
  }

  // Hauptmast, Wimpel, Tauwerk und Vormast
  parts.push(rod([0, 0.34, 0.06], [0, 2.22, 0.06], 0.042, '#8a6238', 8, 0.022));
  parts.push(
    sheet(6, 1, (t, c) => [Math.sin(t * 6) * 0.025, 2.21 - t * 0.04 - c * 0.13 * (1 - t), 0.06 - t * 0.36], accent)
  );
  parts.push(rod([0, 2.13, 0.06], [0, 0.66, 1.48], 0.005, '#3b2b1c', 3));
  parts.push(rod([0, 2.13, 0.06], [0, 1.22, -1.4], 0.005, '#3b2b1c', 3));
  for (const x of [-0.27, 0.27]) parts.push(rod([0, 2.05, 0.06], [x, 0.48, -0.16], 0.005, '#3b2b1c', 3));
  parts.push(rod([0, 0.4, 1.08], [0, 1.08, 1.64], 0.028, '#8a6238', 6, 0.015));

  return merge(parts);
}

/** Position der Riemendurchführung: Reihe 0 am Ausleger, 1 und 2 darunter im Rumpf, jeweils versetzt. */
function oarSeat(row, i) {
  return {
    z: 0.84 - i * 0.162 - row * 0.054,
    y: [0.29, 0.215, 0.13][row],
  };
}

function heightToU(z, y) {
  const s = section(z);
  return Math.pow(Math.max(0, (y - s.keel) / (s.top - s.keel)), 1 / 1.35);
}

/**
 * Alle drei Riemenreihen einer Seite als eine Geometrie. Unterschiedliche Reichweite und
 * Blattfarbe (mittlere Reihe in Fraktionsfarbe) halten die Staffelung lesbar.
 */
function buildOars(side, accent) {
  const parts = [];
  const rows = [
    { reach: 1.12, sweep: 0.2, shaft: '#d9bb83', blade: '#f0dcae' },
    { reach: 0.87, sweep: 0.14, shaft: '#b8945f', blade: accent },
    { reach: 0.63, sweep: 0.08, shaft: '#8f6d45', blade: '#d09a4c' },
  ];
  rows.forEach((row, r) => {
    for (let i = 0; i < OARS_PER_ROW; i++) {
      const { z, y } = oarSeat(r, i);
      const x = r === 0 ? apostisX(z) - 0.015 : Math.abs(skin(1, z, heightToU(z, y))[0]) - 0.01;
      const tip = [side * row.reach, -0.02, z - row.sweep];
      const neck = [side * (row.reach - 0.15), -0.02 + (y + 0.02) * (0.15 / (row.reach - x)), z - row.sweep * 0.78];
      parts.push(rod([side * x, y, z], neck, 0.009, row.shaft, 4));
      parts.push(rod(neck, tip, 0.028, row.blade, 4, 0.02));
    }
  });
  return merge(parts);
}

/** @param {string} accent */
function getKit(accent) {
  let kit = kits.get(accent);
  if (!kit) {
    const stripe = (i) => i === 1 || (i >= 5 && i <= 8) || i === 12;
    kit = {
      material: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.8,
        metalness: 0.06,
        side: THREE.DoubleSide,
      }),
      hull: buildHull(accent),
      sail: buildSail(1.56, 1.16, 0.3, accent, 0.027, stripe),
      artemon: buildSail(0.58, 0.4, 0.13, accent, 0.014, stripe),
      oarsLeft: buildOars(-1, accent),
      oarsRight: buildOars(1, accent),
    };
    kits.set(accent, kit);
  }
  return kit;
}

/**
 * Ruderschlag und Segelatmen; `time` ist Spielzeit und steht in der Pause.
 * @param {THREE.Object3D} oarsLeft
 * @param {THREE.Object3D} oarsRight
 * @param {THREE.Object3D} sail
 * @param {THREE.Object3D} artemon
 */
export function triremeAnimator(oarsLeft, oarsRight, sail, artemon) {
  return (/** @type {number} */ time, /** @type {boolean} */ rowing) => {
    const reach = rowing ? 1 : 0.2;
    const phase = time * 3.8;
    const sweep = Math.sin(phase) * 0.045 * reach;
    const lift = Math.max(0, Math.cos(phase)) * 0.03 * reach;
    oarsLeft.position.set(0, lift, sweep);
    oarsRight.position.set(0, lift, sweep);
    sail.scale.z = 1 + Math.sin(time * 1.5) * 0.09;
    artemon.scale.z = 1 + Math.sin(time * 2.0 + 1) * 0.11;
  };
}

/**
 * Stellt Rah und Vormarssegel wie am Schiff.
 * @param {THREE.Object3D} sail
 * @param {THREE.Object3D} artemon
 */
export function placeTriremeSails(sail, artemon) {
  // Rah leicht angebrasst, damit die Wölbung auch von der Seite sichtbar ist
  sail.position.set(0, 1.93, 0.085);
  sail.rotation.y = 0.68;
  artemon.position.set(0, 1.05, 1.625);
  artemon.rotation.set(-0.38, 0.6, 0, 'YXZ');
}

/** Gibt alle geteilten Triremen-Geometrien und -Materialien frei. */
export function disposeTriremeKits() {
  for (const kit of kits.values()) {
    for (const value of Object.values(kit)) value.dispose();
  }
  kits.clear();
}

/**
 * @param {string} accent Fraktionsfarbe als Hex-Text
 * @returns {THREE.Group}
 */
export function buildTrireme(accent) {
  const kit = getKit(accent);
  const ship = new THREE.Group();
  ship.name = 'ShipModel_Trireme';
  ship.userData.shipClass = 'trireme';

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

  const sail = add(kit.sail);
  const artemon = add(kit.artemon);
  placeTriremeSails(sail, artemon);

  ship.userData.animate = triremeAnimator(oarsLeft, oarsRight, sail, artemon);

  return ship;
}
