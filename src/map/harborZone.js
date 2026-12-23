// @ts-check

/**
 * Hafengebiet (reine 2D-Logik): ein Kreis um jeden Seehafen. Nebeneinanderliegende Kreise
 * ergeben zusammen ein gemeinsames Gebiet. Nur dort reparieren Flotten.
 */

import { getDiplomacyRelation } from '../gameplay/diplomacyModule.js';

/** Radius des Hafengebiets in Tiles. */
export const HARBOR_ZONE_RADIUS = 3;

/**
 * Darf `factionId` diesen Hafen nutzen (eigener, verbündeter oder Klientel-Hafen)?
 * @param {any} gameState
 * @param {string} factionId
 * @param {{ faction: string }} port
 */
export function canUsePort(gameState, factionId, port) {
  if (port.faction === factionId) return true;
  const status = gameState ? getDiplomacyRelation(gameState, factionId, port.faction)?.status : null;
  return status === 'alliance' || status === 'client';
}

/**
 * Nächster nutzbarer Hafen (oder `null`).
 * @param {any} mapGrid
 * @param {any} gameState
 * @param {string} factionId
 * @param {number} col
 * @param {number} row
 */
export function findNearestUsablePort(mapGrid, gameState, factionId, col, row) {
  const ports = mapGrid?.getAllPorts?.();
  if (!ports) return null;
  let best = null;
  let bestSq = Infinity;
  for (let i = 0; i < ports.length; i++) {
    const dx = col - ports[i].col;
    const dy = row - ports[i].row;
    const sq = dx * dx + dy * dy;
    if (sq < bestSq && canUsePort(gameState, factionId, ports[i])) {
      bestSq = sq;
      best = ports[i];
    }
  }
  return best;
}

/**
 * Liegt die Einheit im Hafengebiet eines nutzbaren Hafens?
 * @param {any} mapGrid
 * @param {any} gameState
 * @param {{ faction: string, currPos: { x: number, y: number } }} unit
 */
export function isInHarborZone(mapGrid, gameState, unit) {
  const port = findNearestUsablePort(mapGrid, gameState, unit.faction, unit.currPos.x, unit.currPos.y);
  if (!port) return false;
  return Math.hypot(unit.currPos.x - port.col, unit.currPos.y - port.row) <= HARBOR_ZONE_RADIUS;
}
