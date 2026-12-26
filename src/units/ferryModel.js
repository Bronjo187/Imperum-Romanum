// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { merge, paint, rod, sheet, stem } from './shipParts.js';

/**
 * Römischer Truppentransporter (Navis Actuaria / Fähre) nach orthografischer Referenz:
 * - Bauchiger, breiter Rumpf (Länge:Breite ≈ 4,1 : 1) — klar unterscheidbar von schmalen Kriegsschiffen
 * - Kurzer, flacher Bug-Vorsteven / Wellenbrecher (kein schwerer Bronze-Rammsporn, kein Kampfturm)
 * - Offenes hölzernes Mitteldeck mit Lukengittern, Ruder-/Truppenbänken, Fracht und Schildreihe
 * - Ein Mast mit mittelgroßem, leicht geblähtem Creme-Rahsegel & schmalem Fraktionsstreifen
 * - Eine einzelne Ruderreihe pro Seite (12 Riemen/Seite) + zwei Steuerruder (Gubernacula) am geschwungenen Heck
 *
 * Bug zeigt nach +Z, Wasserlinie bei y = 0.
 * Geometrien und Material werden je Akzentfarbe einmal gebaut und geteilt (4 Meshes pro Fähre).
 */

const STERN_Z = -1.95;
const BOW_Z = 2.1;
const HALF_BEAM = 0.58; // Breite 1.16, Länge 4.05 -> Verhältnis ~3.5 : 1 (bauchiger Truppentransporter)
const DECK_Y = 0.22; // Offenes Mitteldeck (Truppen stehen direkt darauf)
const GUNWALE_Y = 0.38; // Bordwand-Oberkante über dem offenen Deck
const OARS_PER_SIDE = 12;

/** @type {Map<string, any>} */
const kits = new Map();

/**
 * Querschnitt (halbe Breite, Bordwandhöhe, Kiel) an Längsposition z.
 * Bauchige Mitte mit harmonisch zulaufendem Bug (+Z) und leicht höherem Heck (-Z).
 * @param {number} z
 */
function section(z) {
  const t = (z - STERN_Z) / (BOW_Z - STERN_Z); // 0 = Heck, 1 = Bug
  // Bauchiges Breitenprofil: voll im Mittelteil, sanft verjüngt an Bug und Heck
  const s = Math.sin(Math.max(0, Math.min(1, t)) * Math.PI);
  const w = HALF_BEAM * Math.pow(s, 0.58);
  const riseStern = Math.pow(Math.max(0, 1 - t * 2.2), 2.1) * 0.2;
  const riseBow = Math.pow(Math.max(0, (t - 0.55) / 0.45), 2.0) * 0.16;
  const sheer = riseStern + riseBow;
  const keel = -0.14 + (riseStern * 0.45 + riseBow * 0.55);
  return {
    w,
    top: GUNWALE_Y + sheer,
    deck: DECK_Y + sheer * 0.25,
    keel,
  };
}

/**
 * Erzeugt einen einfachen Quader an Position (x, y, z) mit gegebener Größe und Farbe.
 */
function box(w, h, d, x, y, z, color) {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.translate(x, y, z);
  return paint(geo, color);
}

/**
 * Baut den kompletten Rumpf, das offene Truppendeck, Vorsteven, Heckzier,
 * Steuerruder (Gubernacula), Schildreihe, Mast, Rah und Takelage.
 * @param {string} accent
 */
function buildHull(accent) {
  const parts = [];
  const zAt = (t) => STERN_Z + t * (BOW_Z - STERN_Z);

  // 1) Außenplanken in warmen Eichen-/Zedernholztönen + dunkles Bergholz + schmaler Akzentstreifen
  const bands = [
    [0.0, 0.22, '#4a2815'],
    [0.22, 0.42, '#6b3b20'],
    [0.42, 0.62, '#7d4929'],
    [0.62, 0.72, '#2f190d'], // Dunkles Bergholz (Wale)
    [0.72, 0.88, '#8a5733'],
    [0.88, 0.94, accent],
    [0.94, 1.0, '#9f6e43'], // Schandeckel / Gunwale
  ];

  for (const side of [-1, 1]) {
    for (const [u0, u1, color] of bands) {
      parts.push(
        sheet(
          26,
          1,
          (t, c) => {
            const z = zAt(side > 0 ? t : 1 - t);
            const sec = section(z);
            const u = u0 + (u1 - u0) * c;
            const belly = Math.pow(Math.sin((u * Math.PI) / 2), 0.62);
            return [
              side * sec.w * belly,
              sec.keel + (sec.top - sec.keel) * Math.pow(u, 1.25),
              z,
            ];
          },
          color
        )
      );
    }

    // Innenwand der Bordwand (über dem offenen Deck sichtbar in der Vogelperspektive)
    parts.push(
      sheet(
        22,
        1,
        (t, c) => {
          const z = zAt(side > 0 ? 1 - t : t);
          const sec = section(z);
          const y = sec.deck + (sec.top - sec.deck) * c;
          const x = side * Math.max(0.02, sec.w - 0.035);
          return [x, y, z];
        },
        '#6e4526'
      )
    );
  }

  // 2) Offenes hölzernes Mitteldeck (klar sichtbar aus der Vogelperspektive)
  parts.push(
    sheet(
      24,
      2,
      (t, c) => {
        const z = zAt(t);
        const sec = section(z);
        const x = (c * 2 - 1) * Math.max(0.01, sec.w - 0.03);
        return [x, sec.deck, z];
      },
      '#b38454'
    )
  );

  // Deck-Längsplanken / Mittelgang (subtile Kontrastlinie)
  parts.push(box(0.12, 0.015, 2.35, 0, DECK_Y + 0.01, 0.04, '#9b6d3f'));

  // Zwei hölzerne Lukengitter (Grating Hatches wie in der Draufsicht-Referenz)
  for (const gz of [-0.62, 0.54]) {
    parts.push(box(0.32, 0.024, 0.44, 0, DECK_Y + 0.016, gz, '#5d391e'));
    // Gitterstreben
    for (let k = -1; k <= 1; k++) {
      parts.push(box(0.025, 0.028, 0.4, k * 0.09, DECK_Y + 0.019, gz, '#8f6239'));
    }
    for (let k = -2; k <= 2; k++) {
      parts.push(box(0.28, 0.028, 0.022, 0, DECK_Y + 0.019, gz + k * 0.085, '#8f6239'));
    }
  }

  // Truppen-/Ruderbänke entlang der freien Deckseiten
  for (let i = 0; i < 6; i++) {
    const bz = -0.92 + i * 0.38;
    const sec = section(bz);
    if (sec.w < 0.24) continue;
    for (const side of [-1, 1]) {
      parts.push(box(0.14, 0.03, 0.11, side * (sec.w - 0.13), sec.deck + 0.05, bz, '#8b5d34'));
    }
  }

  // Kleine Frachtkisten & Amphoren achtern (sofort als Transporter erkennbar)
  parts.push(box(0.16, 0.12, 0.16, -0.11, DECK_Y + 0.08, -1.06, '#7a4d28'));
  parts.push(box(0.13, 0.1, 0.14, 0.09, DECK_Y + 0.07, -1.09, '#8c5c32'));
  parts.push(rod([0.16, DECK_Y + 0.02, -0.95], [0.16, DECK_Y + 0.16, -0.95], 0.035, '#a85a32', 6, 0.022));

  // 3) Kurzer, flacher Bug-Vorsteven / Wellenbrecher (KEIN schwerer Bronze-Rammsporn!)
  parts.push(
    stem(
      [
        [0, 0.02, BOW_Z - 0.22],
        [0, 0.2, BOW_Z - 0.02],
        [0, 0.56, BOW_Z + 0.08],
        [0, 0.72, BOW_Z + 0.02],
      ],
      0.048,
      0.026,
      '#6d3e21'
    )
  );
  // Flacher, kurzer Bronze-Wellenbrecher an der Wasserlinie
  parts.push(
    sheet(
      4,
      1,
      (t, c) => {
        const z = BOW_Z - 0.08 + t * 0.26;
        const w = (1 - t) * 0.055;
        const y = -0.04 + c * (0.12 * (1 - t * 0.65));
        return [w, y, z];
      },
      '#b79147'
    )
  );
  parts.push(
    sheet(
      4,
      1,
      (t, c) => {
        const z = BOW_Z - 0.08 + t * 0.26;
        const w = -(1 - t) * 0.055;
        const y = -0.04 + c * (0.12 * (1 - t * 0.65));
        return [w, y, z];
      },
      '#b79147'
    )
  );

  // 4) Geschwungener Hecksteven (Curved Stern / Aplustre) + kleine Heckreling
  parts.push(
    stem(
      [
        [0, 0.04, STERN_Z + 0.2],
        [0, 0.26, STERN_Z - 0.02],
        [0, 0.64, STERN_Z - 0.12],
        [0, 0.86, STERN_Z - 0.04],
        [0, 0.92, STERN_Z + 0.08],
      ],
      0.052,
      0.024,
      '#6d3e21'
    )
  );
  // Heck-Zierkamm (Aplustre-Blatt)
  parts.push(rod([0, 0.84, STERN_Z - 0.04], [0, 0.95, STERN_Z + 0.11], 0.032, '#9a6838', 5, 0.015));

  // Kleine Heck-Reling beidseitig
  for (const side of [-1, 1]) {
    const z0 = STERN_Z + 0.22;
    const z1 = STERN_Z + 0.62;
    const s0 = section(z0);
    const s1 = section(z1);
    parts.push(
      rod(
        [side * (s0.w - 0.02), s0.top + 0.11, z0],
        [side * (s1.w - 0.02), s1.top + 0.09, z1],
        0.014,
        '#8b5d34',
        4
      )
    );
    for (let p = 0; p <= 3; p++) {
      const zp = z0 + (z1 - z0) * (p / 3);
      const sp = section(zp);
      parts.push(
        rod(
          [side * (sp.w - 0.02), sp.top, zp],
          [side * (sp.w - 0.02), sp.top + 0.1, zp],
          0.011,
          '#6d3e21',
          4
        )
      );
    }
  }

  // 5) Zwei Steuerruder (Gubernacula) schräg am Heck
  for (const side of [-1, 1]) {
    const zPivot = STERN_Z + 0.44;
    const sp = section(zPivot);
    const top = [side * (sp.w - 0.02), sp.top + 0.16, zPivot + 0.06];
    const bladeTop = [side * (sp.w + 0.08), 0.04, zPivot - 0.24];
    const bladeTip = [side * (sp.w + 0.11), -0.14, zPivot - 0.42];
    parts.push(rod(top, bladeTop, 0.016, '#5c371c', 5));
    parts.push(rod(bladeTop, bladeTip, 0.044, '#7d4f2a', 4, 0.026));
  }

  // 6) Schildreihe entlang der mittleren Bordwand (Scuta in Fraktionsfarbe + Goldbuckel)
  for (let i = 0; i < 8; i++) {
    const sz = -0.68 + i * 0.21;
    const sec = section(sz);
    for (const side of [-1, 1]) {
      const sx = side * (sec.w + 0.018);
      const sy = sec.top + 0.055;
      parts.push(box(0.024, 0.14, 0.12, sx, sy, sz, accent));
      parts.push(box(0.032, 0.04, 0.04, sx + side * 0.008, sy, sz, '#d4af37'));
    }
  }

  // 7) Einzelner Mast + Stehendes Gut (leicht achtern, damit das vordere Truppendeck frei bleibt)
  const mastZ = -0.46;
  const mastTopY = 2.08;
  parts.push(rod([0, DECK_Y, mastZ], [0, mastTopY, mastZ], 0.048, '#6e4526', 6, 0.026));
  // Mast-Topp-Kappe
  parts.push(rod([0, mastTopY - 0.04, mastZ], [0, mastTopY + 0.06, mastZ], 0.028, '#b79147', 6, 0.014));

  // Vorstag zum Bug, Achterstag zum Heck, Wanten zu beiden Bordwänden
  parts.push(rod([0, mastTopY - 0.06, mastZ], [0, 0.56, BOW_Z - 0.05], 0.009, '#7a6850', 4));
  parts.push(rod([0, mastTopY - 0.08, mastZ], [0, 0.62, STERN_Z + 0.1], 0.009, '#7a6850', 4));
  for (const side of [-1, 1]) {
    for (const dz of [-0.22, 0.04, 0.24]) {
      const zW = mastZ + dz;
      const sW = section(zW);
      parts.push(rod([0, mastTopY - 0.14, mastZ], [side * (sW.w - 0.02), sW.top, zW], 0.008, '#7a6850', 4));
    }
  }

  return merge(parts);
}

/**
 * Mittelgroßes rechteckiges Rahsegel: Creme mit schmalem horizontalem Fraktionsstreifen (wie Referenz 1),
 * leicht nach vorn (+Z) gebläht (8×8 Subdivisions für sanfte Wölbung).
 * @param {string} accent
 */
function buildSail(accent) {
  const width = 1.48;
  const height = 1.02;
  const belly = 0.24;
  const parts = [];

  // Rah (Querbalken oben am Segel)
  parts.push(rod([-width * 0.54, height * 0.5 + 0.02, 0], [width * 0.54, height * 0.5 + 0.02, 0], 0.024, '#6e4526', 6));

  // Segelbahnen: oberer Creme-Rand, schmaler römisch-roter Streifen, unteres Creme-Tuch
  const strips = [
    [0.0, 0.72, '#efe3c6'],
    [0.72, 0.85, accent],
    [0.85, 1.0, '#f3e8cf'],
  ];

  for (const [v0, v1, color] of strips) {
    parts.push(
      sheet(
        10,
        4,
        (u, c) => {
          const v = v0 + (v1 - v0) * c;
          const x = (u - 0.5) * width * (0.94 + 0.06 * v);
          const y = (v - 0.5) * height;
          const curveX = Math.sin(u * Math.PI);
          const curveY = Math.sin(v * Math.PI);
          const z = belly * curveX * (0.28 + 0.72 * curveY);
          return [x, y, z];
        },
        color
      )
    );
  }

  return merge(parts);
}

/**
 * Eine einzige Ruderreihe pro Seite (12 Low-Poly-Riemen) als eine zusammengeführte Geometrie.
 * @param {-1 | 1} side
 */
function buildOars(side) {
  const parts = [];
  for (let i = 0; i < OARS_PER_SIDE; i++) {
    const z = 1.12 - i * (2.24 / (OARS_PER_SIDE - 1));
    const sec = section(z);
    const from = [side * (sec.w - 0.01), sec.top - 0.05, z];
    const tip = [side * (sec.w + 0.56), -0.04, z - 0.22];
    const neck = from.map((v, k) => v + (tip[k] - v) * 0.8);
    parts.push(rod(from, neck, 0.012, '#5c3a1f', 4));
    parts.push(rod(neck, tip, 0.028, '#805734', 4, 0.016));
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
      sail: buildSail(accent),
      oarsLeft: buildOars(-1),
      oarsRight: buildOars(1),
    };
    kits.set(accent, kit);
  }
  return kit;
}

/** Gibt alle geteilten Fähren-Geometrien und -Materialien frei. */
export function disposeFerryKits() {
  for (const kit of kits.values()) {
    for (const value of Object.values(kit)) value.dispose();
  }
  kits.clear();
}

/**
 * Ruderschlag & Segelatmen über Spielzeit (friert bei Pause ein).
 * @param {THREE.Object3D} oarsLeft
 * @param {THREE.Object3D} oarsRight
 * @param {THREE.Object3D} sail
 * @returns {(time: number, rowing: boolean) => void}
 */
export function ferryAnimator(oarsLeft, oarsRight, sail) {
  return (time, rowing) => {
    const reach = rowing ? 1 : 0.18;
    const phase = time * 3.6;
    const sweep = Math.sin(phase) * 0.04 * reach;
    const lift = Math.max(0, Math.cos(phase)) * 0.025 * reach;
    oarsLeft.position.set(0, lift, sweep);
    oarsRight.position.set(0, lift, sweep);
    sail.scale.z = 1 + Math.sin(time * 1.5) * 0.1;
    sail.rotation.y = Math.sin(time * 1.1) * 0.06;
  };
}

/**
 * Erstellt eine römische Transportfähre (Navis Actuaria) mit geteilter Kit-Geometrie.
 * @param {string} [accent='#9b2226'] Fraktionsfarbe als Hex-Text
 * @returns {THREE.Group}
 */
export function buildFerry(accent = '#9b2226') {
  const kit = getKit(accent);
  const ship = new THREE.Group();
  ship.name = 'ShipModel_Ferry';
  ship.userData.shipClass = 'transport';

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
  sail.position.set(0, 1.32, -0.39);

  ship.userData.animate = ferryAnimator(oarsLeft, oarsRight, sail);
  return ship;
}
