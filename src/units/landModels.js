// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { buildCenturia } from './centuriaModel.js';
import { buildManipel } from './manipelModel.js';
import { buildLegion } from './legionModel.js';
import { buildSkirmishers } from './skirmisherModel.js';
import { buildCarthagePhalanx } from './carthagePhalanxModel.js';
import { buildSacredBand } from './sacredBandModel.js';

/**
 * Modulare 3D-Landformationen im stilisierten Low-Poly-Look (Zero-Build).
 *
 * - Rom und alle anderen italischen Staaten: `centuriaModel.js` (Zenturie), `manipelModel.js`
 *   (Kohorte), `legionModel.js` (Legion) – gleiche Modelle, nur die Staatsfarbe wechselt.
 * - Karthago nutzt in allen drei Klassen eigene Modelle (`CARTHAGE_MODELS`).
 * - Barbaren & Piraten laufen nicht über dieses Modul.
 * - Koordinatensystem: Marschrichtung ist +Z, oben ist +Y, Flanken sind ±X.
 */

/**
 * Farben von Tunika, Schild und Wimpel je Staat, wie Stadtbanner auf der Karte
 * (`CITY_FACTION_PALETTE` in `mapRenderer3D.js`). Rom behält sein Römisch-Rot.
 */
const STATE_COLORS = {
  etruscans: '#c98a2e',
  samnites: '#4d7c52',
  magna_graecia: '#3b74a6',
  neutral: '#788496',
};

/** @param {THREE.Material} material */
const hex = (material) => `#${/** @type {THREE.MeshStandardMaterial} */ (material).color.getHexString()}`;

/**
 * @typedef {object} LandPalette
 * @property {string} color Staatsfarbe (Hex)
 * @property {string} accent Treuefarbe (Hex): Senat = Staatsfarbe, Klientel = Purpur
 * @property {boolean} isPersonal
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
  const color = STATE_COLORS[faction] || hex(materials.romanRed);
  return {
    color,
    accent: isPersonal ? hex(materials.imperialPurple) : color,
    isPersonal,
    punic: faction === 'carthage',
    punicPurple: hex(materials.carthagePurple),
  };
}

/**
 * Gemeinsame Kennzeichnung & Größenregeln eines fertigen Trupps.
 * @param {THREE.Group} group
 * @param {string} landClass
 * @param {LandPalette} palette
 * @param {object} size
 */
function finish(group, landClass, palette, size) {
  Object.assign(group.userData, size, { landClass, allegiance: palette.isPersonal ? 'personal' : 'senate' });
  return group;
}

/**
 * 1) Zenturie — Späh- & Wachtrupp (vier leicht gerüstete Bürgerkrieger).
 * Wächst mit dem Kameraabstand mit, damit der kleine Trupp nie verschwindet.
 * @param {LandPalette} palette
 */
export function buildCenturiaModel(palette) {
  return finish(buildCenturia(palette.color, palette.accent), 'centuria', palette, {
    maxGrowth: 2,
    embarkedScale: 0.68,
    embarkedOffsetZ: 0.44,
  });
}

/**
 * 2) Kohorte — Manipel-Doppelreihe (2/4 und 3/4). Gleiches Mitwachsen wie die Zenturie,
 * damit die Figuren stets gleich groß sind.
 * @param {LandPalette} palette
 */
export function buildCohorsModel(palette) {
  return finish(buildManipel(palette.color, palette.accent), 'cohors', palette, {
    maxGrowth: 2,
    embarkedScale: 0.62,
    embarkedOffsetZ: 0.44,
  });
}

/**
 * 3) Legion — geschlossener Block mit Adlerträger (4/4). Wächst wegen der Breite weniger mit;
 * in Städten und an Bord kleiner.
 * @param {LandPalette} palette
 */
export function buildLegioModel(palette) {
  return finish(buildLegion(palette.color, palette.accent), 'legio', palette, {
    maxGrowth: 1.6,
    garrisonScale: 0.32,
    embarkedScale: 0.45,
    embarkedOffsetZ: 0.34,
  });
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
  centuria: {
    build: () => buildSkirmishers(),
    size: { maxGrowth: 2, embarkedScale: 0.68, embarkedOffsetZ: 0.44 },
  },
  cohors: {
    build: (palette) =>
      buildCarthagePhalanx(palette.isPersonal ? palette.accent : undefined),
    size: { maxGrowth: 2, embarkedScale: 0.62, embarkedOffsetZ: 0.44 },
  },
  legio: {
    build: (palette) => buildSacredBand(palette.punicPurple),
    size: { maxGrowth: 1.6, garrisonScale: 0.32, embarkedScale: 0.45, embarkedOffsetZ: 0.34 },
  },
};

/** @param {string} landClass @param {LandPalette} palette @returns {THREE.Group} */
function buildCarthageModel(landClass, palette) {
  const key = landClass === 'centuria' || landClass === 'cohors' ? landClass : 'legio';
  return finish(CARTHAGE_MODELS[key].build(palette), key, palette, CARTHAGE_MODELS[key].size);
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
