// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Modulare 3D-Schiffssilhouetten im stilisierten Low-Poly-Look (Zero-Build).
 *
 * Architektur zum einfachen späteren Verfeinern:
 * - Jede Schiffsklasse besitzt eine eigene, klar strukturierte Builder-Funktion:
 *   1) buildLiburnaModel(palette)     — Schneller Aufklärer (schmal, dreieckiges Lateinersegel)
 *   2) buildTriremeModel(palette)     — Klassisches Allround-Kriegsschiff (breites Rahsegel, Apostis, Aplustre)
 *   3) buildQuinqueremeModel(palette) — Schweres Schlachtschiff (Kampfturm, 2 Masten, Heckkastell + Standarte)
 * - Koordinatensystem: Bug zeigt nach +Z, Heck nach -Z, oben ist +Y, Backbord/Steuerbord sind ±X.
 * - Materialien werden über `palette` geteilt (keine neuen Material-Instanzen pro Schiff -> niedrige Draw-Calls).
 * - Alle erzeugten Geometrien sind mit `userData.disposeGeo = true` markiert und werden per `disposeShipModel()`
 *   beim Klassenwechsel oder Despawn sauber freigegeben.
 */

/**
 * @typedef {object} ShipPalette
 * @property {THREE.Material} hullDark
 * @property {THREE.Material} hullWarm
 * @property {THREE.Material} sail
 * @property {THREE.Material} accent
 * @property {THREE.Material} metal
 * @property {THREE.Material} banner
 */

/**
 * Erzeugt eine Fraktions-Farbpalette aus den bereits geteilten Materialien des UnitRenderer.
 * @param {Record<string, THREE.Material>} materials
 * @param {string} [faction='rome']
 * @returns {ShipPalette}
 */
export function createShipPalette(materials, faction = 'rome') {
  if (faction === 'carthage') {
    return {
      hullDark: materials.woodWarm || materials.woodDark,
      hullWarm: materials.woodDark || materials.woodWarm,
      sail: materials.carthageCloth || materials.sailWhite,
      accent: materials.carthagePurple || materials.romanRed,
      metal: materials.carthageBronze || materials.romanGold,
      banner: materials.carthagePurple || materials.romanRed,
    };
  }
  if (faction === 'pirates') {
    return {
      hullDark: materials.pirateHull || materials.woodDark,
      hullWarm: materials.woodDark,
      sail: materials.pirateSail || materials.sailWhite,
      accent: materials.pirateCrimson || materials.romanRed,
      metal: materials.ironDark || materials.romanGold,
      banner: materials.pirateCrimson || materials.romanRed,
    };
  }
  return {
    hullDark: materials.woodDark,
    hullWarm: materials.woodWarm,
    sail: materials.sailWhite,
    accent: materials.romanRed,
    metal: materials.romanGold,
    banner: materials.romanRed,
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

/**
 * Erzeugt ein leicht nach vorn (+Z) geblähtes rechteckiges Rahsegel.
 * @param {number} width
 * @param {number} height
 * @param {number} bulgeDepth
 * @returns {THREE.PlaneGeometry}
 */
function createBillowedSquareSailGeo(width, height, bulgeDepth) {
  const geo = new THREE.PlaneGeometry(width, height, 4, 4);
  const pos = geo.attributes.position;
  const halfH = height * 0.5;
  const halfW = width * 0.5;
  for (let i = 0; i < pos.count; i++) {
    const sy = pos.getY(i);
    const sx = pos.getX(i);
    const bulge =
      Math.cos((sy / halfH) * (Math.PI * 0.48)) *
      Math.cos((sx / halfW) * (Math.PI * 0.25)) *
      bulgeDepth;
    pos.setZ(i, bulge);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Erzeugt ein klar erkennbares, leicht gewölbtes dreieckiges Lateinersegel (Liburne).
 * @param {number} lengthZ
 * @param {number} heightY
 * @returns {THREE.BufferGeometry}
 */
function createLateenTriangleSailGeo(lengthZ, heightY) {
  // 3 Eckpunkte + 1 leicht nach außen gewölbter Mittelpunkt für plastische Low-Poly-Segelform
  const bowZ = lengthZ * 0.54;
  const sternZ = -lengthZ * 0.46;
  const peakZ = -lengthZ * 0.32;
  const footY = 0.0;
  const peakY = heightY;
  const midZ = (bowZ + sternZ + peakZ) / 3;
  const midY = (footY + footY + peakY) / 3;
  const bellyX = 0.22;

  const positions = new Float32Array([
    // Dreieck 1: Bug -> Heck -> Mitte
    0, footY, bowZ,
    0, footY, sternZ,
    bellyX, midY, midZ,
    // Dreieck 2: Heck -> Spitze -> Mitte
    0, footY, sternZ,
    0, peakY, peakZ,
    bellyX, midY, midZ,
    // Dreieck 3: Spitze -> Bug -> Mitte
    0, peakY, peakZ,
    0, footY, bowZ,
    bellyX, midY, midZ,
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Erzeugt Ruderreihen als einzelnes InstancedMesh (1 Draw-Call für alle Ruder).
 * @param {object} cfg
 * @param {number} cfg.perSide
 * @param {number} cfg.startZ
 * @param {number} cfg.spacingZ
 * @param {number} cfg.offsetX
 * @param {number} cfg.y
 * @param {number} cfg.length
 * @param {number} [cfg.thickness=0.04]
 * @param {number} [cfg.rows=1]
 * @param {THREE.Material} cfg.mat
 * @returns {THREE.InstancedMesh}
 */
function createOarBank({ perSide, startZ, spacingZ, offsetX, y, length, thickness = 0.04, rows = 1, mat }) {
  const total = perSide * 2 * rows;
  const geo = new THREE.BoxGeometry(length, thickness, thickness * 1.1);
  const inst = new THREE.InstancedMesh(geo, mat, total);
  inst.userData.disposeGeo = true;
  inst.castShadow = false;
  inst.receiveShadow = false;

  const dummy = new THREE.Object3D();
  let idx = 0;
  for (let r = 0; r < rows; r++) {
    const yPos = y - r * 0.09;
    const zShift = r * (spacingZ * 0.5);
    for (let i = 0; i < perSide; i++) {
      const z = startZ - i * spacingZ - zShift;
      // Backbord (-X)
      dummy.position.set(-offsetX, yPos, z);
      dummy.rotation.set(0, 0.22, 0.34);
      dummy.updateMatrix();
      inst.setMatrixAt(idx++, dummy.matrix);
      // Steuerbord (+X)
      dummy.position.set(offsetX, yPos, z);
      dummy.rotation.set(0, -0.22, -0.34);
      dummy.updateMatrix();
      inst.setMatrixAt(idx++, dummy.matrix);
    }
  }
  inst.instanceMatrix.needsUpdate = true;
  return inst;
}

/**
 * Erzeugt seitliche Schildreihen an der Bordwand als einzelnes InstancedMesh (1 Draw-Call).
 * @param {object} cfg
 * @param {number} cfg.perSide
 * @param {number} cfg.startZ
 * @param {number} cfg.spacingZ
 * @param {number} cfg.offsetX
 * @param {number} cfg.y
 * @param {number} cfg.radius
 * @param {THREE.Material} cfg.mat
 * @returns {THREE.InstancedMesh}
 */
function createShieldRow({ perSide, startZ, spacingZ, offsetX, y, radius, mat }) {
  const geo = new THREE.CylinderGeometry(radius, radius, 0.045, 7);
  geo.rotateZ(Math.PI / 2);
  const inst = new THREE.InstancedMesh(geo, mat, perSide * 2);
  inst.userData.disposeGeo = true;
  inst.castShadow = false;

  const dummy = new THREE.Object3D();
  let idx = 0;
  for (let i = 0; i < perSide; i++) {
    const z = startZ - i * spacingZ;
    dummy.position.set(-offsetX, y, z);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    inst.setMatrixAt(idx++, dummy.matrix);

    dummy.position.set(offsetX, y, z);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    inst.setMatrixAt(idx++, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;
  return inst;
}

/**
 * 1) LIBURNE — Schneller Aufklärer & Piratenjäger:
 * - Sehr schmaler, gestreckter, flacher Rumpf mit spitzem Bug & kurzem Sporn
 * - Markantestes Merkmal: leicht schräger Mast mit dreieckigem Lateinersegel + dünnem roten Saum
 * - Offenes niedriges Deck ohne Türme, kurze feine Ruderreihe, schlankes niedriges Heck
 *
 * @param {ShipPalette} palette
 * @returns {THREE.Group}
 */
export function buildLiburnaModel(palette) {
  const ship = new THREE.Group();
  ship.name = 'ShipModel_Liburna';
  ship.userData.shipClass = 'liburna';

  // Schmaler, gestreckter, flacher Rumpf
  const hull = makePart(new THREE.BoxGeometry(0.54, 0.22, 1.92), palette.hullDark);
  hull.position.set(0, 0.11, 0);
  ship.add(hull);

  // Offenes, niedriges Deck
  const deck = makePart(new THREE.BoxGeometry(0.44, 0.05, 1.72), palette.hullWarm, false);
  deck.position.set(0, 0.24, -0.02);
  ship.add(deck);

  // Feiner roter Akzentstreifen entlang der flachen Bordwand
  const trim = makePart(new THREE.BoxGeometry(0.58, 0.055, 1.8), palette.accent, false);
  trim.position.set(0, 0.2, 0.02);
  ship.add(trim);

  // Spitzer Bug (+Z)
  const bowGeo = new THREE.ConeGeometry(0.31, 0.9, 4);
  bowGeo.rotateX(Math.PI / 2);
  bowGeo.rotateZ(Math.PI / 4);
  const bow = makePart(bowGeo, palette.hullDark);
  bow.position.set(0, 0.12, 1.38);
  ship.add(bow);

  // Kurzer, spitzer Bronze-/Gold-Sporn
  const ramGeo = new THREE.ConeGeometry(0.09, 0.48, 4);
  ramGeo.rotateX(Math.PI / 2);
  const ram = makePart(ramGeo, palette.metal);
  ram.position.set(0, 0.1, 1.82);
  ship.add(ram);

  // Schlankes, niedriges Heck (-Z)
  const stern = makePart(new THREE.BoxGeometry(0.32, 0.24, 0.36), palette.hullWarm);
  stern.position.set(0, 0.22, -1.04);
  stern.rotation.x = -0.22;
  ship.add(stern);

  // Einzelner, leicht schräger Mast
  const mast = makePart(new THREE.CylinderGeometry(0.04, 0.055, 1.95, 6), palette.hullWarm);
  mast.position.set(0, 1.15, 0.12);
  mast.rotation.x = 0.12;
  ship.add(mast);

  // Schräge Lateiner-Spier (Rah) für das Dreieckssegel
  const spar = makePart(new THREE.CylinderGeometry(0.03, 0.032, 2.35, 5), palette.hullWarm, false);
  spar.position.set(0, 1.46, 0.18);
  spar.rotation.x = 0.92;
  ship.add(spar);

  // Markantes dreieckiges Lateinersegel (längs zum Rumpf ausgerichtet, sofort erkennbar)
  const lateenSail = makePart(createLateenTriangleSailGeo(2.05, 1.72), palette.sail);
  lateenSail.position.set(0, 0.62, 0.12);
  ship.add(lateenSail);

  // Dünner roter Saum an der Unterkante des Dreieckssegels
  const hem = makePart(new THREE.BoxGeometry(0.06, 0.09, 1.96), palette.accent, false);
  hem.position.set(0.03, 0.64, 0.18);
  ship.add(hem);

  // Kurze, feine Ruderreihe je Seite (5 Ruder)
  ship.add(
    createOarBank({
      perSide: 5,
      startZ: 0.56,
      spacingZ: 0.28,
      offsetX: 0.52,
      y: 0.14,
      length: 0.56,
      thickness: 0.032,
      rows: 1,
      mat: palette.hullWarm,
    })
  );

  return ship;
}

/**
 * 2) TRIREME — Klassisches Allround-Kriegsschiff:
 * - Ausgewogene mittlere Kriegsgaleere mit markantem bronzenem Rammsporn (Rostrum) & geschwungenem Heck (Aplustre)
 * - Markantestes Merkmal: zentraler Hauptmast mit breitem quadratischem Rahsegel (Creme + rotes Band)
 * - Seitlicher Ruder-Ausleger (Apostis), sichtbare Ruder, Reihe kleiner Schilde & flacher Steuerstand
 *
 * @param {ShipPalette} palette
 * @returns {THREE.Group}
 */
export function buildTriremeModel(palette) {
  const ship = new THREE.Group();
  ship.name = 'ShipModel_Trireme';
  ship.userData.shipClass = 'trireme';

  // Ausgewogener Rumpf
  const hull = makePart(new THREE.BoxGeometry(0.86, 0.34, 1.82), palette.hullDark);
  hull.position.set(0, 0.17, 0);
  ship.add(hull);

  // Deck
  const deck = makePart(new THREE.BoxGeometry(0.74, 0.08, 1.62), palette.hullWarm, false);
  deck.position.set(0, 0.36, -0.02);
  ship.add(deck);

  // Deutlicher seitlicher Ruder-Ausleger (Apostis) links & rechts
  const apostis = makePart(new THREE.BoxGeometry(1.06, 0.1, 1.54), palette.hullWarm);
  apostis.position.set(0, 0.3, -0.02);
  ship.add(apostis);

  // Römisch-rote Bordwand-Akzentstreifen
  const trim = makePart(new THREE.BoxGeometry(0.92, 0.09, 1.68), palette.accent, false);
  trim.position.set(0, 0.35, 0);
  ship.add(trim);

  // Spitzer Bug (+Z)
  const bowGeo = new THREE.ConeGeometry(0.48, 0.86, 4);
  bowGeo.rotateX(Math.PI / 2);
  bowGeo.rotateZ(Math.PI / 4);
  const bow = makePart(bowGeo, palette.hullDark);
  bow.position.set(0, 0.18, 1.28);
  ship.add(bow);

  // Markanter bronzener/goldener Rammsporn (Rostrum)
  const ramGeo = new THREE.ConeGeometry(0.16, 0.74, 5);
  ramGeo.rotateX(Math.PI / 2);
  const ram = makePart(ramGeo, palette.metal);
  ram.position.set(0, 0.14, 1.84);
  ship.add(ram);

  // Flacher Steuerstand achtern + geschwungenes Heck (Aplustre)
  const helmDeck = makePart(new THREE.BoxGeometry(0.62, 0.14, 0.42), palette.hullWarm, false);
  helmDeck.position.set(0, 0.44, -0.74);
  ship.add(helmDeck);

  const aplustre = makePart(new THREE.BoxGeometry(0.36, 0.56, 0.32), palette.hullWarm);
  aplustre.position.set(0, 0.56, -1.02);
  aplustre.rotation.x = -0.44;
  ship.add(aplustre);

  const aplustreTip = makePart(new THREE.BoxGeometry(0.42, 0.14, 0.16), palette.metal, false);
  aplustreTip.position.set(0, 0.84, -1.14);
  ship.add(aplustreTip);

  // Zentraler Hauptmast & Rah
  const mast = makePart(new THREE.CylinderGeometry(0.055, 0.075, 2.28, 6), palette.hullWarm);
  mast.position.set(0, 1.4, 0.08);
  ship.add(mast);

  const yard = makePart(new THREE.CylinderGeometry(0.04, 0.04, 1.78, 6), palette.hullWarm, false);
  yard.rotation.z = Math.PI / 2;
  yard.position.set(0, 2.26, 0.14);
  ship.add(yard);

  // Breites quadratisches Rahsegel (Creme + klares rotes Mittelband)
  const sail = makePart(createBillowedSquareSailGeo(1.62, 1.32, 0.34), palette.sail);
  sail.position.set(0, 1.56, 0.2);
  ship.add(sail);

  const stripe = makePart(createBillowedSquareSailGeo(0.44, 1.28, 0.35), palette.accent, false);
  stripe.position.set(0, 1.56, 0.22);
  ship.add(stripe);

  // Sichtbare Ruder (7 je Seite)
  ship.add(
    createOarBank({
      perSide: 7,
      startZ: 0.68,
      spacingZ: 0.22,
      offsetX: 0.72,
      y: 0.22,
      length: 0.74,
      thickness: 0.038,
      rows: 1,
      mat: palette.hullWarm,
    })
  );

  // Reihe kleiner Schilde entlang der Bordwand (6 je Seite)
  ship.add(
    createShieldRow({
      perSide: 6,
      startZ: 0.56,
      spacingZ: 0.22,
      offsetX: 0.54,
      y: 0.42,
      radius: 0.095,
      mat: palette.accent,
    })
  );

  return ship;
}

/**
 * 3) QUINQUEREME — Schweres Schlachtschiff / Flaggschiff:
 * - Spürbar breiterer, hochbordiger Rumpf mit geschlossenem Voll-Deck (Kataphrakt) & massivem Rammsporn
 * - Hölzerner Kampfturm (Turris) mit Brüstung auf dem Vorderdeck
 * - Erhöhtes Heckkastell / Kommandodeck achtern mit Baldachin & aufrechter Purpur-Gold-Standarte
 * - Zwei Masten mit Rahsegeln (großes Haupt-Rahsegel mit Doppelstreifen + vorderes Bugsegel / Artemon)
 * - Durchgehende Schildreihe links/rechts & wuchtige Doppel-Ruderreihen
 *
 * @param {ShipPalette} palette
 * @returns {THREE.Group}
 */
export function buildQuinqueremeModel(palette) {
  const ship = new THREE.Group();
  ship.name = 'ShipModel_Quinquereme';
  ship.userData.shipClass = 'quinquereme';

  // Breiter, hochbordiger Rumpf + geschlossenes Voll-Deck (Kataphrakt)
  const hull = makePart(new THREE.BoxGeometry(1.22, 0.48, 2.18), palette.hullDark);
  hull.position.set(0, 0.24, -0.02);
  ship.add(hull);

  const kataphrakt = makePart(new THREE.BoxGeometry(1.14, 0.12, 2.02), palette.hullWarm);
  kataphrakt.position.set(0, 0.52, -0.02);
  ship.add(kataphrakt);

  // Kräftiger Bordwand-Akzent
  const trim = makePart(new THREE.BoxGeometry(1.28, 0.12, 2.06), palette.accent, false);
  trim.position.set(0, 0.44, -0.02);
  ship.add(trim);

  // Massiver Bug (+Z)
  const bowGeo = new THREE.ConeGeometry(0.68, 0.96, 4);
  bowGeo.rotateX(Math.PI / 2);
  bowGeo.rotateZ(Math.PI / 4);
  const bow = makePart(bowGeo, palette.hullDark);
  bow.position.set(0, 0.24, 1.48);
  ship.add(bow);

  // Massiver, tief sitzender Bronze-/Gold-Rammsporn
  const ramGeo = new THREE.ConeGeometry(0.22, 0.86, 5);
  ramGeo.rotateX(Math.PI / 2);
  const ram = makePart(ramGeo, palette.metal);
  ram.position.set(0, 0.16, 2.12);
  ship.add(ram);

  // MARKANT 1: Hölzerner Kampfturm (Turris) mit Brüstung auf dem Vorderdeck
  const turretBody = makePart(new THREE.BoxGeometry(0.72, 0.62, 0.62), palette.hullWarm);
  turretBody.position.set(0, 0.88, 0.72);
  ship.add(turretBody);

  const turretParapet = makePart(new THREE.BoxGeometry(0.82, 0.16, 0.72), palette.hullDark);
  turretParapet.position.set(0, 1.24, 0.72);
  ship.add(turretParapet);

  const turretTrim = makePart(new THREE.BoxGeometry(0.84, 0.08, 0.74), palette.accent, false);
  turretTrim.position.set(0, 1.16, 0.72);
  ship.add(turretTrim);

  // MARKANT 2: Erhöhtes Heckkastell / Kommandodeck + Baldachin + aufrechte Standarte
  const sternCastle = makePart(new THREE.BoxGeometry(0.96, 0.46, 0.64), palette.hullWarm);
  sternCastle.position.set(0, 0.76, -0.96);
  ship.add(sternCastle);

  const canopyRoof = makePart(new THREE.BoxGeometry(0.78, 0.1, 0.48), palette.accent);
  canopyRoof.position.set(0, 1.26, -0.98);
  ship.add(canopyRoof);

  const canopyGoldTrim = makePart(new THREE.BoxGeometry(0.82, 0.05, 0.52), palette.metal, false);
  canopyGoldTrim.position.set(0, 1.32, -0.98);
  ship.add(canopyGoldTrim);

  // Aufrechte Standarte / Wimpel am Heck
  const bannerPole = makePart(new THREE.CylinderGeometry(0.03, 0.035, 1.35, 5), palette.metal, false);
  bannerPole.position.set(0, 1.62, -1.24);
  ship.add(bannerPole);

  const bannerFlag = makePart(new THREE.BoxGeometry(0.04, 0.64, 0.46), palette.banner, false);
  bannerFlag.position.set(0, 1.96, -1.42);
  ship.add(bannerFlag);

  const bannerGoldBand = makePart(new THREE.BoxGeometry(0.05, 0.14, 0.48), palette.metal, false);
  bannerGoldBand.position.set(0, 1.96, -1.42);
  ship.add(bannerGoldBand);

  // MARKANT 3A: Großer Hauptmast + großes Haupt-Rahsegel mit Doppelstreifen
  const mainMast = makePart(new THREE.CylinderGeometry(0.07, 0.095, 2.62, 6), palette.hullWarm);
  mainMast.position.set(0, 1.62, -0.06);
  ship.add(mainMast);

  const mainYard = makePart(new THREE.CylinderGeometry(0.048, 0.048, 2.02, 6), palette.hullWarm, false);
  mainYard.rotation.z = Math.PI / 2;
  mainYard.position.set(0, 2.66, 0.02);
  ship.add(mainYard);

  const mainSail = makePart(createBillowedSquareSailGeo(1.86, 1.48, 0.4), palette.sail);
  mainSail.position.set(0, 1.88, 0.08);
  ship.add(mainSail);

  // Kräftiger roter + goldener Doppelstreifen auf dem Hauptsegel
  const mainStripeRed = makePart(createBillowedSquareSailGeo(0.56, 1.44, 0.41), palette.accent, false);
  mainStripeRed.position.set(0, 1.88, 0.1);
  ship.add(mainStripeRed);

  const mainStripeGold = makePart(createBillowedSquareSailGeo(0.18, 1.42, 0.42), palette.metal, false);
  mainStripeGold.position.set(0, 1.88, 0.12);
  ship.add(mainStripeGold);

  // MARKANT 3B: Zweiter, kleinerer Vormast + Bugsegel (Artemon)
  const foreMast = makePart(new THREE.CylinderGeometry(0.045, 0.058, 1.56, 6), palette.hullWarm);
  foreMast.position.set(0, 1.24, 1.24);
  foreMast.rotation.x = 0.28;
  ship.add(foreMast);

  const foreYard = makePart(new THREE.CylinderGeometry(0.034, 0.034, 1.18, 5), palette.hullWarm, false);
  foreYard.rotation.z = Math.PI / 2;
  foreYard.position.set(0, 1.84, 1.42);
  ship.add(foreYard);

  const foreSail = makePart(createBillowedSquareSailGeo(1.04, 0.78, 0.24), palette.sail);
  foreSail.position.set(0, 1.44, 1.48);
  foreSail.rotation.x = 0.16;
  ship.add(foreSail);

  const foreStripe = makePart(createBillowedSquareSailGeo(0.28, 0.74, 0.25), palette.accent, false);
  foreStripe.position.set(0, 1.44, 1.5);
  foreStripe.rotation.x = 0.16;
  ship.add(foreStripe);

  // Wuchtige Ruder (2 versetzte Reihen, je 8 pro Seite)
  ship.add(
    createOarBank({
      perSide: 8,
      startZ: 0.78,
      spacingZ: 0.22,
      offsetX: 0.92,
      y: 0.28,
      length: 0.88,
      thickness: 0.045,
      rows: 2,
      mat: palette.hullWarm,
    })
  );

  // Durchgehende Schildreihe links & rechts (8 je Seite)
  ship.add(
    createShieldRow({
      perSide: 8,
      startZ: 0.78,
      spacingZ: 0.23,
      offsetX: 0.66,
      y: 0.56,
      radius: 0.105,
      mat: palette.metal,
    })
  );

  return ship;
}

/**
 * Wählt anhand der `shipClass` automatisch den passenden 3D-Schiffs-Builder (Fallback: 'trireme').
 * @param {string | null | undefined} shipClass
 * @param {ShipPalette} palette
 * @returns {THREE.Group}
 */
export function buildShipModel(shipClass, palette) {
  if (shipClass === 'liburna') {
    return buildLiburnaModel(palette);
  }
  if (shipClass === 'quinquereme') {
    return buildQuinqueremeModel(palette);
  }
  return buildTriremeModel(palette);
}

/**
 * Gibt alle nicht-geteilten Geometrien eines Schiffs-Submodells sauber frei (GPU-Speicherhygiene).
 * Gemeinsame Fraktions-Materialien bleiben erhalten.
 * @param {THREE.Object3D | null | undefined} shipGroup
 */
export function disposeShipModel(shipGroup) {
  if (!shipGroup) return;
  shipGroup.traverse((child) => {
    const anyChild = /** @type {any} */ (child);
    if (anyChild.userData?.disposeGeo && anyChild.geometry && typeof anyChild.geometry.dispose === 'function') {
      anyChild.geometry.dispose();
    }
  });
}
