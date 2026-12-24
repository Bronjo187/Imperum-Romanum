// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { buildCenturia } from './centuriaModel.js';
import { buildManipel } from './manipelModel.js';
import { buildLegion } from './legionModel.js';
import { buildSkirmishers } from './skirmisherModel.js';
import { buildCarthagePhalanx } from './carthagePhalanxModel.js';
import { buildSacredBand } from './sacredBandModel.js';
import { groundParts } from './groundFigures.js';

/**
 * Modulare 3D-Landformationen im stilisierten Low-Poly-Look (Zero-Build).
 *
 * Architektur analog zu `shipModels.js` für gezielte spätere Verfeinerung:
 * - Jede Land-Truppenklasse besitzt eine eigene Builder-Funktion mit eigenständiger Geometrie:
 *   1) buildCenturiaModel(palette) — Späh- & Wachtrupp (römisch: `centuriaModel.js`; übrige: einfacher Keil)
 *   2) buildCohorsModel(palette)   — Mittlerer Kampfverband (römisch: `manipelModel.js`; übrige Völker: Block mit Signum)
 *   3) buildLegioModel(palette)    — Volles Großheer (römisch: `legionModel.js`; übrige Völker: einfaches Doppel-Karree mit Adler)
 *   Karthago nutzt in allen drei Klassen eigene Modelle (`CARTHAGE_MODELS`).
 * - Koordinatensystem: Marschrichtung ist +Z, oben ist +Y, Flanken sind ±X.
 * - Materialien werden über `palette` geteilt (keine neuen Material-Instanzen pro Einheit -> niedrige Draw-Calls).
 * - Alle erzeugten Geometrien sind mit `userData.disposeGeo = true` markiert und werden per `disposeLandModel()`
 *   beim Klassen-/Treuewechsel oder Despawn sauber freigegeben.
 */

/**
 * @typedef {object} LandPalette
 * @property {THREE.Material} base
 * @property {THREE.Material} trim
 * @property {THREE.Material} shield
 * @property {THREE.Material} metal
 * @property {THREE.Material} steel
 * @property {THREE.Material} wood
 * @property {THREE.Material} banner
 * @property {THREE.Material} personalAccent
 * @property {boolean} isPersonal
 * @property {boolean} roman römische Einheit (eigene Zenturien-, Manipel- und Legionsmodelle)
 * @property {boolean} punic karthagische Einheit (Modelle aus `CARTHAGE_MODELS`)
 * @property {string} punicPurple Purpur der karthagischen Heiligen Schar (Hex-Farbe)
 */

/**
 * Erzeugt eine geteilte Material-Palette aus den Shared-Materials des UnitRenderer.
 * @param {Record<string, THREE.Material>} materials
 * @param {'senate' | 'personal' | string} [allegiance='senate']
 * @param {string} [faction='rome']
 * @returns {LandPalette}
 */
export function createLandPalette(materials, allegiance = 'senate', faction = 'rome') {
  const isPersonal = allegiance === 'personal';
  return {
    base: materials.woodDark,
    trim: materials.romanGold,
    shield: materials.romanRed,
    metal: materials.romanGold,
    steel: materials.steel,
    wood: materials.woodWarm || materials.woodDark,
    banner: materials.romanRed,
    personalAccent: materials.imperialPurple || materials.carthagePurple || materials.romanGold,
    isPersonal,
    roman: faction === 'rome',
    punic: faction === 'carthage',
    punicPurple: `#${/** @type {THREE.MeshStandardMaterial} */ (materials.carthagePurple).color.getHexString()}`,
  };
}

/**
 * Hilfsfunktion: erstellt ein Mesh und markiert dessen Geometrie zur späteren Freigabe.
 * @param {THREE.BufferGeometry} geo
 * @param {THREE.Material} mat
 * @param {boolean} [castShadow=true]
 * @returns {THREE.Mesh}
 */
function makePart(geo, mat, castShadow = true) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  mesh.userData.disposeGeo = true;
  return mesh;
}

/** Alle seit `first` hinzugefügten Teile stehen gemeinsam auf dem Boden bei (x, z). */
function anchor(group, first, x, z) {
  for (let i = first; i < group.children.length; i++) group.children[i].userData.anchor = [x, z];
}

/**
 * 1) Zenturie — Späh- & Wachtrupp. Rom nutzt vier leicht gerüstete Bürgerkrieger (`centuriaModel.js`),
 *    die übrigen Völker vorerst den einfachen Keil.
 *
 * @param {LandPalette} palette
 * @returns {THREE.Group}
 */
export function buildCenturiaModel(palette) {
  if (!palette.roman) return buildSimpleCenturia(palette);
  const hex = (material) => `#${/** @type {THREE.MeshStandardMaterial} */ (material).color.getHexString()}`;
  const red = hex(palette.shield);
  const group = buildCenturia(red, palette.isPersonal ? hex(palette.personalAccent) : red);
  group.userData.landClass = 'centuria';
  group.userData.allegiance = palette.isPersonal ? 'personal' : 'senate';
  // Mit dem Kameraabstand mitwachsen, damit der kleine Trupp nie verschwindet
  group.userData.maxGrowth = 2;
  return group;
}

/**
 * Einfache Zenturie (nicht-römische Völker):
 *    Lockere Spähformation (4 Krieger mit kleinen Rundschilden & Wurfspeeren),
 *    markantes einzelnes rotes Vexillum-Fähnchen an Querstange (kein Adler).
 *
 * @param {LandPalette} palette
 * @returns {THREE.Group}
 */
function buildSimpleCenturia(palette) {
  const group = new THREE.Group();
  group.userData.landClass = 'centuria';
  group.userData.allegiance = palette.isPersonal ? 'personal' : 'senate';

  // 2) Lockere Spähformation: 4 stilisierte Krieger im Keil (Spitze vorn +Z, Flanken, Nachhut)
  const scoutPositions = [
    { x: 0.0, z: 0.44 },
    { x: -0.34, z: 0.02 },
    { x: 0.34, z: 0.02 },
    { x: -0.06, z: -0.36 },
  ];

  for (let i = 0; i < scoutPositions.length; i++) {
    const p = scoutPositions[i];
    const first = group.children.length;

    // Schlanker Körper + Tunika
    const body = makePart(new THREE.CylinderGeometry(0.11, 0.13, 0.46, 5), palette.steel, true);
    body.position.set(p.x, 0.4, p.z);
    group.add(body);

    const helm = makePart(new THREE.SphereGeometry(0.1, 6, 4), palette.metal, true);
    helm.position.set(p.x, 0.7, p.z);
    group.add(helm);

    // Kleiner Späh-Rundschild (Parma)
    const shieldGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.04, 6);
    shieldGeo.rotateX(Math.PI / 2);
    const shield = makePart(shieldGeo, palette.shield, true);
    shield.position.set(p.x - 0.06, 0.44, p.z + 0.14);
    group.add(shield);

    // Kurzer schräger Späh-Speer
    const spear = makePart(new THREE.CylinderGeometry(0.018, 0.02, 0.95, 4), palette.wood, false);
    spear.position.set(p.x + 0.1, 0.62, p.z + 0.08);
    spear.rotation.x = 0.32;
    group.add(spear);
    anchor(group, first, p.x, p.z);
  }

  // 3) Markantes einzelnes rotes Vexillum-Fähnchen an Querstange (kein Adler)
  const standard = group.children.length;
  const pole = makePart(new THREE.CylinderGeometry(0.028, 0.034, 1.85, 5), palette.wood, true);
  pole.position.set(0.22, 1.06, -0.26);
  pole.userData.standard = true;
  group.add(pole);

  const crossBar = makePart(new THREE.CylinderGeometry(0.02, 0.02, 0.56, 5), palette.metal, false);
  crossBar.rotation.z = Math.PI / 2;
  crossBar.position.set(0.22, 1.86, -0.26);
  crossBar.userData.standard = true;
  group.add(crossBar);

  const flag = makePart(new THREE.BoxGeometry(0.46, 0.42, 0.03), palette.banner, true);
  flag.position.set(0.22, 1.63, -0.24);
  flag.userData.standard = true;
  group.add(flag);

  // Dezenter Klientel-Streifen am Vexillum bei allegiance === 'personal'
  if (palette.isPersonal) {
    const stripe = makePart(new THREE.BoxGeometry(0.48, 0.1, 0.04), palette.personalAccent, false);
    stripe.position.set(0.22, 1.79, -0.24);
    stripe.userData.standard = true;
    group.add(stripe);
  }
  anchor(group, standard, 0.22, -0.26);
  groundParts(group, 0.17);
  group.userData.ringRadius = 0.85;

  return group;
}

/**
 * 2) Kohorte — Mittlerer Kampfverband (2/4 und 3/4). Rom nutzt die schwer gerüstete Manipel-Doppelreihe
 *    (`manipelModel.js`), die übrigen Völker vorerst den einfachen Block.
 *
 * @param {LandPalette} palette
 * @returns {THREE.Group}
 */
export function buildCohorsModel(palette) {
  if (!palette.roman) return buildSimpleCohors(palette);
  const hex = (material) => `#${/** @type {THREE.MeshStandardMaterial} */ (material).color.getHexString()}`;
  const red = hex(palette.shield);
  const group = buildManipel(red, palette.isPersonal ? hex(palette.personalAccent) : red);
  group.userData.landClass = 'cohors';
  group.userData.allegiance = palette.isPersonal ? 'personal' : 'senate';
  // Gleiches Mitwachsen wie die Zenturie, damit die Figuren stets gleich groß sind
  group.userData.maxGrowth = 2;
  return group;
}

/**
 * Einfache Kohorte (nicht-römische Völker):
 *    Dichte Doppelreihe aus römischen Scuta (#a82020)
 *    mit Bronze-Schildbuckel und schrägen Speeren, markante Signum-Standarte (gestapelte Phalerae).
 *
 * @param {LandPalette} palette
 * @returns {THREE.Group}
 */
function buildSimpleCohors(palette) {
  const group = new THREE.Group();
  group.userData.landClass = 'cohors';
  group.userData.allegiance = palette.isPersonal ? 'personal' : 'senate';

  // Klientel-Streifen an der Standarte
  if (palette.isPersonal) {
    const stripe = makePart(new THREE.BoxGeometry(0.34, 0.09, 0.05), palette.personalAccent, false);
    stripe.position.set(0.42, 1.24, -0.274);
    stripe.userData.standard = true;
    stripe.userData.anchor = [0.42, -0.34];
    group.add(stripe);
  }

  // 2) Kompakte Doppelreihe gepanzerter Legionäre + dichte Front-Scuta mit Bronze-Buckel
  const cols = [-0.46, -0.15, 0.15, 0.46];
  const rows = [0.24, -0.22];

  // Zusammengefasster Rüstungsblock pro Reihe (hält Draw-Calls extrem niedrig)
  for (let r = 0; r < rows.length; r++) {
    const rz = rows[r];
    const rankTorso = makePart(new THREE.BoxGeometry(1.18, 0.46, 0.26, 4, 1, 1), palette.steel, true);
    rankTorso.userData.drape = true;
    rankTorso.position.set(0, 0.46, rz);
    group.add(rankTorso);

    for (let c = 0; c < cols.length; c++) {
      const cx = cols[c];
      const helm = makePart(new THREE.SphereGeometry(0.11, 6, 4), palette.metal, true);
      helm.position.set(cx, 0.78, rz);
      group.add(helm);

      // Schräge Speere (Pila) nach vorn (+Z)
      const spear = makePart(new THREE.CylinderGeometry(0.018, 0.022, 1.15, 4), palette.wood, false);
      spear.position.set(cx + 0.06, 0.84, rz + 0.16);
      spear.rotation.x = r === 0 ? 0.46 : 0.26;
      group.add(spear);
    }
  }

  // Dichte vordere Scuta-Reihe (4 große Schilde) + schmalere zweite Schildreihe seitlich/dahinter
  for (let c = 0; c < cols.length; c++) {
    const cx = cols[c];
    const scutum = makePart(new THREE.BoxGeometry(0.27, 0.56, 0.06), palette.shield, true);
    scutum.position.set(cx, 0.52, 0.5);
    group.add(scutum);

    const boss = makePart(new THREE.OctahedronGeometry(0.055, 0), palette.metal, false);
    boss.position.set(cx, 0.52, 0.545);
    group.add(boss);

    // Zweite Scuta-Reihe in der hinteren Linie leicht versetzt sichtbar
    const rearScutum = makePart(new THREE.BoxGeometry(0.26, 0.52, 0.055), palette.shield, false);
    rearScutum.position.set(cx, 0.5, 0.04);
    group.add(rearScutum);
  }

  // 3) Markante Signum-Standarte (hohe Bronzestange + 3 gestapelte Phalerae-Scheiben + Spitze)
  const standard = group.children.length;
  const sigX = 0.42;
  const sigZ = -0.34;
  const pole = makePart(new THREE.CylinderGeometry(0.036, 0.044, 2.25, 6), palette.metal, true);
  pole.position.set(sigX, 1.28, sigZ);
  pole.userData.standard = true;
  group.add(pole);

  const discYs = [1.58, 1.84, 2.1];
  for (let i = 0; i < discYs.length; i++) {
    const discGeo = new THREE.CylinderGeometry(0.14 - i * 0.015, 0.14 - i * 0.015, 0.05, 8);
    discGeo.rotateX(Math.PI / 2);
    const disc = makePart(discGeo, palette.metal, true);
    disc.position.set(sigX, discYs[i], sigZ);
    disc.userData.standard = true;
    group.add(disc);
  }

  // Kleiner roter Querbalken / Wimpel unter den Scheiben
  const tassel = makePart(new THREE.BoxGeometry(0.32, 0.12, 0.04), palette.banner, false);
  // Vor der Stange befestigt, nicht mitten durch
  tassel.position.set(sigX, 1.38, sigZ + 0.066);
  tassel.userData.standard = true;
  group.add(tassel);

  const finial = makePart(new THREE.OctahedronGeometry(0.11, 0), palette.metal, true);
  finial.position.set(sigX, 2.42, sigZ);
  finial.userData.standard = true;
  group.add(finial);
  anchor(group, standard, sigX, sigZ);
  groundParts(group, 0.23);
  group.userData.ringRadius = 1.05;

  return group;
}

/**
 * 3) Legion — Volles Großheer (4/4). Rom nutzt den geschlossenen Block mit Adlerträger (`legionModel.js`),
 *    die übrigen Völker vorerst das einfache Doppel-Karree.
 *
 * @param {LandPalette} palette
 * @returns {THREE.Group}
 */
export function buildLegioModel(palette) {
  if (!palette.roman) return buildSimpleLegio(palette);
  const hex = (material) => `#${/** @type {THREE.MeshStandardMaterial} */ (material).color.getHexString()}`;
  const red = hex(palette.shield);
  const group = buildLegion(red, palette.isPersonal ? hex(palette.personalAccent) : red);
  group.userData.landClass = 'legio';
  group.userData.allegiance = palette.isPersonal ? 'personal' : 'senate';
  // Wächst wie die kleineren Trupps mit, wegen der Breite aber weniger; in Städten und an Bord kleiner
  group.userData.maxGrowth = 1.6;
  group.userData.garrisonScale = 0.32;
  group.userData.embarkedScale = 0.7;
  return group;
}

/**
 * Einfache Legion (nicht-römische Völker):
 *    Breites, wuchtiges Doppel-Karree mit rundum sichtbarem Schildwall (Scuta & Pila),
 *    hoch erhobenem goldenen Legionsadler (Aquila) im Zentrum + zweiter Begleit-Standarte.
 *    Dezent purpur-goldener Streifen am Vexillum bei Klientel-Truppen (`allegiance === 'personal'`).
 *
 * @param {LandPalette} palette
 * @returns {THREE.Group}
 */
function buildSimpleLegio(palette) {
  const group = new THREE.Group();
  group.userData.landClass = 'legio';
  group.userData.allegiance = palette.isPersonal ? 'personal' : 'senate';

  // 2) Geschlossener Kern aus zwei wuchtigen Kohorten-Blöcken + Helmen & Helmbüschen
  const blockPositions = [-0.42, 0.42];
  for (let b = 0; b < blockPositions.length; b++) {
    const bz = blockPositions[b];
    const block = makePart(new THREE.BoxGeometry(1.56, 0.56, 0.54, 6, 1, 2), palette.steel, true);
    block.position.set(0, 0.54, bz);
    block.userData.drape = true;
    group.add(block);

    // Rote Tunika-Kante & Helmbusch-Leiste für klare Lesbarkeit aus der Vogelperspektive
    const crestRow = makePart(new THREE.BoxGeometry(1.42, 0.14, 0.14, 6, 1, 1), palette.shield, false);
    crestRow.position.set(0, 0.94, bz);
    crestRow.userData.drape = true;
    group.add(crestRow);

    const helmRow = makePart(new THREE.BoxGeometry(1.48, 0.14, 0.28, 6, 1, 1), palette.metal, false);
    helmRow.position.set(0, 0.84, bz);
    helmRow.userData.drape = true;
    group.add(helmRow);
  }

  // 3) Rundum sichtbarer Scuta-Schildwall (Front, Rückseite & beide Flanken)
  const frontWall = makePart(new THREE.BoxGeometry(1.74, 0.62, 0.09, 6, 1, 1), palette.shield, true);
  frontWall.position.set(0, 0.56, 0.82);
  frontWall.userData.drape = true;
  group.add(frontWall);

  const rearWall = makePart(new THREE.BoxGeometry(1.74, 0.58, 0.08, 6, 1, 1), palette.shield, true);
  rearWall.position.set(0, 0.54, -0.82);
  rearWall.userData.drape = true;
  group.add(rearWall);

  const leftWall = makePart(new THREE.BoxGeometry(0.09, 0.58, 1.54, 1, 1, 6), palette.shield, true);
  leftWall.position.set(-0.9, 0.54, 0);
  leftWall.userData.drape = true;
  group.add(leftWall);

  const rightWall = makePart(new THREE.BoxGeometry(0.09, 0.58, 1.54, 1, 1, 6), palette.shield, true);
  rightWall.position.set(0.9, 0.54, 0);
  rightWall.userData.drape = true;
  group.add(rightWall);

  // Goldene Schildbuckel-Akzente entlang der Front (5 Buckel)
  const bossXs = [-0.66, -0.33, 0, 0.33, 0.66];
  for (let i = 0; i < bossXs.length; i++) {
    const boss = makePart(new THREE.OctahedronGeometry(0.065, 0), palette.metal, false);
    boss.position.set(bossXs[i], 0.56, 0.89);
    group.add(boss);

    // Pila-Spitzen über dem Front-Schildwall
    const pilum = makePart(new THREE.CylinderGeometry(0.02, 0.024, 1.35, 4), palette.wood, false);
    pilum.position.set(bossXs[i], 1.05, 0.52);
    pilum.rotation.x = 0.42;
    group.add(pilum);
  }

  const aquila = group.children.length;
  // 4) Markantestes Merkmal: Hoch über dem Zentrum erhobener goldener Legionsadler (Aquila)
  const aquilaPole = makePart(new THREE.CylinderGeometry(0.048, 0.06, 2.75, 6), palette.metal, true);
  aquilaPole.position.set(0.18, 1.62, 0.0);
  aquilaPole.userData.standard = true;
  group.add(aquilaPole);

  const aquilaPerch = makePart(new THREE.BoxGeometry(0.62, 0.09, 0.09), palette.metal, false);
  aquilaPerch.position.set(0.18, 2.62, 0.0);
  aquilaPerch.userData.standard = true;
  group.add(aquilaPerch);

  const eagleBody = makePart(new THREE.OctahedronGeometry(0.19, 0), palette.metal, true);
  eagleBody.position.set(0.18, 2.94, 0.0);
  eagleBody.userData.standard = true;
  group.add(eagleBody);

  // Ausgebreitete Adlerschwingen (leicht V-förmig angewinkelt für ikonische Silhouette)
  const wingLeft = makePart(new THREE.BoxGeometry(0.56, 0.16, 0.09), palette.metal, true);
  wingLeft.position.set(-0.1, 3.04, 0.0);
  wingLeft.rotation.z = -0.28;
  wingLeft.userData.standard = true;
  group.add(wingLeft);

  const wingRight = makePart(new THREE.BoxGeometry(0.56, 0.16, 0.09), palette.metal, true);
  wingRight.position.set(0.46, 3.04, 0.0);
  wingRight.rotation.z = 0.28;
  wingRight.userData.standard = true;
  group.add(wingRight);

  anchor(group, aquila, 0.18, 0);
  const vexillum = group.children.length;
  // 5) Zweite Begleit-Standarte (Vexillum) auf der linken Flanke
  const sidePole = makePart(new THREE.CylinderGeometry(0.032, 0.04, 2.15, 5), palette.wood, true);
  sidePole.position.set(-0.56, 1.32, -0.15);
  sidePole.userData.standard = true;
  group.add(sidePole);

  const sideBar = makePart(new THREE.CylinderGeometry(0.022, 0.022, 0.52, 5), palette.metal, false);
  sideBar.rotation.z = Math.PI / 2;
  sideBar.position.set(-0.56, 2.28, -0.15);
  sideBar.userData.standard = true;
  group.add(sideBar);

  const sideBanner = makePart(new THREE.BoxGeometry(0.46, 0.5, 0.04), palette.banner, true);
  sideBanner.position.set(-0.56, 2.0, -0.13);
  sideBanner.userData.standard = true;
  group.add(sideBanner);

  if (palette.isPersonal) {
    const personalBannerStripe = makePart(
      new THREE.BoxGeometry(0.48, 0.14, 0.05),
      palette.personalAccent,
      false
    );
    personalBannerStripe.position.set(-0.56, 2.18, -0.13);
    personalBannerStripe.userData.standard = true;
    group.add(personalBannerStripe);
  }
  anchor(group, vexillum, -0.56, -0.15);
  groundParts(group, 0.26);
  group.userData.ringRadius = 1.35;

  return group;
}

/**
 * Factory: wählt die passende modulare 3D-Landformation anhand `landClass`.
 * @param {string | null | undefined} landClass
 * @param {LandPalette} palette
 * @returns {THREE.Group}
 */
export function buildLandModel(landClass, palette) {
  if (palette.punic) {
    return buildCarthageModel(landClass, palette);
  }
  if (landClass === 'centuria') {
    return buildCenturiaModel(palette);
  }
  if (landClass === 'cohors') {
    return buildCohorsModel(palette);
  }
  return buildLegioModel(palette);
}

/**
 * Karthagische Modelle je Truppenklasse samt Größenregeln (gleiche Regeln wie bei Rom):
 * numidische Plänkler (1/4), Phalanx-Doppelreihe (2/4 und 3/4), Heilige Schar (4/4).
 */
const CARTHAGE_MODELS = {
  centuria: { build: () => buildSkirmishers(), size: { maxGrowth: 2 } },
  cohors: {
    build: (palette) =>
      buildCarthagePhalanx(
        palette.isPersonal
          ? `#${/** @type {THREE.MeshStandardMaterial} */ (palette.personalAccent).color.getHexString()}`
          : undefined
      ),
    size: { maxGrowth: 2 },
  },
  legio: {
    build: (palette) => buildSacredBand(palette.punicPurple),
    size: { maxGrowth: 1.6, garrisonScale: 0.32, embarkedScale: 0.7 },
  },
};

/** @param {string} landClass @param {LandPalette} palette @returns {THREE.Group} */
function buildCarthageModel(landClass, palette) {
  const key = landClass === 'centuria' || landClass === 'cohors' ? landClass : 'legio';
  const group = CARTHAGE_MODELS[key].build(palette);
  Object.assign(group.userData, CARTHAGE_MODELS[key].size, {
    landClass: key,
    allegiance: palette.isPersonal ? 'personal' : 'senate',
  });
  return group;
}

/**
 * Gibt alle nicht-geteilten Geometrien eines modularen Land-Submodells sauber für die GPU frei.
 * Geteilte Materialien aus der Palette werden NICHT verworfen.
 * @param {THREE.Object3D | null | undefined} modelGroup
 */
export function disposeLandModel(modelGroup) {
  if (!modelGroup) return;
  modelGroup.traverse((child) => {
    const mesh = /** @type {THREE.InstancedMesh} */ (child);
    // Eigene Instanz-Puffer freigeben (Geometrie und Material bleiben geteilt)
    if (mesh.isInstancedMesh) mesh.dispose();
    if (mesh.isMesh && mesh.userData && mesh.userData.disposeGeo && mesh.geometry) {
      mesh.geometry.dispose();
    }
  });
}
