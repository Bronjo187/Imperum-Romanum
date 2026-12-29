// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { buildLiburna } from './liburnaModel.js';
import { buildTrireme } from './triremeModel.js';
import { buildBlenderTrireme, useBlenderTrireme } from './triremeBlenderModel.js';
import { buildQuinquereme } from './quinqueremeModel.js';
import { FACTION_BORDER_STYLES } from '../map/territoryBorderRenderer.js';

/**
 * Modulare 3D-Schiffssilhouetten im stilisierten Low-Poly-Look (Zero-Build).
 *
 * Architektur zum einfachen späteren Verfeinern:
 * - Jede Schiffsklasse besitzt eine eigene, klar strukturierte Builder-Funktion:
 *   1) buildLiburnaModel(palette)     — Schneller Aufklärer (siehe liburnaModel.js)
 *   2) buildTriremeModel(palette)     — Klassisches Allround-Kriegsschiff (siehe triremeModel.js)
 *   3) buildQuinqueremeModel(palette) — Schweres Großschiff (siehe quinqueremeModel.js)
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
 * @property {string} [factionColor] eigene Farbe weiterer Reiche (wie auf der Karte)
 * @property {boolean} [roman] römisches Schiff (Scuta)
 * @property {boolean} [corvus] Corvus erforscht (nur Rom)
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
    roman: faction === 'rome',
    factionColor: faction === 'rome' ? undefined : FACTION_BORDER_STYLES[faction]?.color,
  };
}

/**
 * 1) LIBURNE — Schneller Küstenaufklärer, Aufbau in `liburnaModel.js`.
 * Nur die Segel-/Streifenfarbe hängt von der Fraktion ab.
 *
 * @param {ShipPalette} palette
 * @returns {THREE.Group}
 */
export function buildLiburnaModel(palette) {
  const accent = /** @type {THREE.MeshStandardMaterial} */ (palette.accent);
  return buildLiburna(`#${accent.color.getHexString()}`);
}

/**
 * 2) TRIREME — Klassisches Allround-Kriegsschiff, Aufbau in `triremeModel.js`.
 * Rumpf, Segelstreifen und Schilde tragen die Fraktionsfarbe.
 * Roms Trireme ist das Blender-Modell (`triremeBlenderModel.js`, abschaltbar mit `?blender=0`).
 *
 * @param {ShipPalette} palette
 * @returns {THREE.Group}
 */
export function buildTriremeModel(palette) {
  const accent = /** @type {THREE.MeshStandardMaterial} */ (palette.accent);
  const color = palette.factionColor || `#${accent.color.getHexString()}`;
  return palette.roman && useBlenderTrireme ? buildBlenderTrireme(color) : buildTrireme(color);
}

/**
 * 3) QUINQUEREME — Schweres Großschiff, Aufbau in `quinqueremeModel.js`.
 * Nur römische Schiffe tragen Scuta; den Corvus erst nach der Forschung.
 *
 * @param {ShipPalette} palette
 * @returns {THREE.Group}
 */
export function buildQuinqueremeModel(palette) {
  const accent = /** @type {THREE.MeshStandardMaterial} */ (palette.accent);
  return buildQuinquereme(palette.factionColor || `#${accent.color.getHexString()}`, !!palette.roman, !!(palette.roman && palette.corvus));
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
