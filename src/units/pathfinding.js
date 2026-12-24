// @ts-check

import { TERRAIN_ID, TERRAIN_META } from '../map/terrainTypes.js';

/**
 * Reine 2D-A*-Wegfindung auf dem MapGrid (keine 3D-/DOM-Abhängigkeiten).
 *
 * Eigenschaften:
 * - 8-Wege-Bewegung (orthogonal 1.0, diagonal Math.SQRT2 ≈ 1.4142)
 * - Strikt KEIN Corner-Cutting: diagonaler Schritt (c,r) -> (c+dc,r+dr) ist nur erlaubt,
 *   wenn sowohl (c+dc,r) als auch (c,r+dr) für dieselbe Domain passierbar sind.
 * - Gebirgspässe (TERRAIN_ID.MOUNTAIN_PASS) sind für 'land' passierbar, jedoch mit
 *   erhöhtem Kostenfaktor (wie TERRAIN_META, dort auch halbes Marschtempo), sodass realistische Routen gewählt werden.
 * - Zulässige Oktil-Heuristik + binärer Min-Heap über flache TypedArrays.
 */

const SQRT2 = Math.SQRT2;
const PASS_COST_MULTIPLIER = TERRAIN_META[TERRAIN_ID.MOUNTAIN_PASS].movementCost;
const HILLS_COST_MULTIPLIER = 1.15;

// 8 Richtungen: [dc, dr, baseStepCost, isDiagonal]
const DIRECTIONS = [
  [1, 0, 1.0, false],
  [-1, 0, 1.0, false],
  [0, 1, 1.0, false],
  [0, -1, 1.0, false],
  [1, 1, SQRT2, true],
  [1, -1, SQRT2, true],
  [-1, 1, SQRT2, true],
  [-1, -1, SQRT2, true],
];

/**
 * Zulässige 8-Wege-Oktil-Heuristik (unterschätzt niemals die echten Wegkosten).
 * @param {number} c1
 * @param {number} r1
 * @param {number} c2
 * @param {number} r2
 */
function octileHeuristic(c1, r1, c2, r2) {
  const dx = Math.abs(c2 - c1);
  const dy = Math.abs(r2 - r1);
  return dx + dy + (SQRT2 - 2) * (dx < dy ? dx : dy);
}

/**
 * Schlanker binärer Min-Heap für A*-Open-Set (arbeitet auf Integer-Zellindizes + fScore).
 */
class MinHeap {
  /** @param {number} capacity */
  constructor(capacity) {
    this._nodes = new Int32Array(capacity);
    this._priorities = new Float32Array(capacity);
    this.size = 0;
  }

  /**
   * @param {number} node
   * @param {number} priority
   */
  push(node, priority) {
    let i = this.size++;
    this._nodes[i] = node;
    this._priorities[i] = priority;

    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this._priorities[parent] <= priority) break;
      this._nodes[i] = this._nodes[parent];
      this._priorities[i] = this._priorities[parent];
      i = parent;
    }
    this._nodes[i] = node;
    this._priorities[i] = priority;
  }

  /** @returns {number} */
  pop() {
    const top = this._nodes[0];
    const lastIdx = --this.size;
    if (lastIdx > 0) {
      const lastNode = this._nodes[lastIdx];
      const lastPrio = this._priorities[lastIdx];
      let i = 0;
      const half = lastIdx >> 1;

      while (i < half) {
        let left = (i << 1) + 1;
        let right = left + 1;
        let smallest = left;
        if (right < lastIdx && this._priorities[right] < this._priorities[left]) {
          smallest = right;
        }
        if (lastPrio <= this._priorities[smallest]) break;
        this._nodes[i] = this._nodes[smallest];
        this._priorities[i] = this._priorities[smallest];
        i = smallest;
      }
      this._nodes[i] = lastNode;
      this._priorities[i] = lastPrio;
    }
    return top;
  }
}

/**
 * Berechnet einen optimalen 2D-A*-Pfad auf dem MapGrid.
 *
 * @param {import('../map/mapGrid.js').MapGrid} mapGrid
 * @param {number} startCol
 * @param {number} startRow
 * @param {number} targetCol
 * @param {number} targetRow
 * @param {'land' | 'sea' | 'amphibious'} domain
 * @returns {{ ok: true, path: Array<{ col: number, row: number }>, cost: number } | { ok: false, reason: 'impassable' | 'unreachable', path: null }}
 */
export function findPathAStar(mapGrid, startCol, startRow, targetCol, targetRow, domain) {
  const sCol = Math.round(startCol);
  const sRow = Math.round(startRow);
  const tCol = Math.round(targetCol);
  const tRow = Math.round(targetRow);

  const isAmphibious = domain === 'amphibious';
  const canEnter = (c, r) =>
    isAmphibious
      ? mapGrid.isPassable(c, r, 'land') || mapGrid.isPassable(c, r, 'sea')
      : mapGrid.isPassable(c, r, domain);

  // Ziel-Validierung über strikte 2D-Schnittstelle isPassable()
  if (!canEnter(tCol, tRow)) {
    return { ok: false, reason: 'impassable', path: null };
  }

  // Start-Validierung
  if (!canEnter(sCol, sRow)) {
    return { ok: false, reason: 'impassable', path: null };
  }

  // Bereits am Ziel
  if (sCol === tCol && sRow === tRow) {
    return { ok: true, path: [], cost: 0 };
  }

  const cols = mapGrid.cols;
  const rows = mapGrid.rows;
  const total = cols * rows;
  const startIdx = sRow * cols + sCol;
  const targetIdx = tRow * cols + tCol;

  const gScore = new Float32Array(total);
  gScore.fill(Infinity);
  const cameFrom = new Int32Array(total);
  cameFrom.fill(-1);
  const closed = new Uint8Array(total);

  // Heap-Kapazität großzügig wählen (lazy duplicates möglich)
  const open = new MinHeap(total * 4);
  gScore[startIdx] = 0;
  open.push(startIdx, octileHeuristic(sCol, sRow, tCol, tRow));

  while (open.size > 0) {
    const currentIdx = open.pop();
    if (closed[currentIdx]) continue;
    closed[currentIdx] = 1;

    if (currentIdx === targetIdx) {
      // Pfad rückwärts rekonstruieren (Start-Tile wird ausgelassen, Ziel-Tile ist letzter Eintrag)
      /** @type {Array<{ col: number, row: number }>} */
      const reversed = [];
      let trace = targetIdx;
      while (trace !== startIdx && trace !== -1) {
        const col = trace % cols;
        const row = (trace - col) / cols;
        reversed.push({ col, row });
        trace = cameFrom[trace];
      }
      reversed.reverse();
      return { ok: true, path: reversed, cost: gScore[targetIdx] };
    }

    const curCol = currentIdx % cols;
    const curRow = (currentIdx - curCol) / cols;
    const curG = gScore[currentIdx];
    const curIsSea = isAmphibious ? mapGrid.isPassable(curCol, curRow, 'sea') : false;

    for (let d = 0; d < 8; d++) {
      const dir = DIRECTIONS[d];
      const dc = /** @type {number} */ (dir[0]);
      const dr = /** @type {number} */ (dir[1]);
      const stepCost = /** @type {number} */ (dir[2]);
      const isDiagonal = /** @type {boolean} */ (dir[3]);

      const nextCol = curCol + dc;
      const nextRow = curRow + dr;

      if (!canEnter(nextCol, nextRow)) continue;

      // STRIKT KEIN Corner-Cutting über Gebirgskämme, Steildünen oder Landzungen
      if (isDiagonal) {
        if (!canEnter(curCol + dc, curRow) || !canEnter(curCol, curRow + dr)) {
          continue;
        }
      }

      const nextIdx = nextRow * cols + nextCol;
      if (closed[nextIdx]) continue;

      // Gebirgspässe (2×), Hügelland (1.15×) und Einschiffungs-Übergänge realistisch gewichten
      let terrainMultiplier = 1.0;
      let transitionPenalty = 0;
      if (domain === 'land' || isAmphibious) {
        const nextTerrain = mapGrid.terrain[nextIdx];
        if (nextTerrain === TERRAIN_ID.MOUNTAIN_PASS) {
          terrainMultiplier = PASS_COST_MULTIPLIER;
        } else if (nextTerrain === TERRAIN_ID.HILLS || nextTerrain === TERRAIN_ID.DUNES) {
          terrainMultiplier = HILLS_COST_MULTIPLIER;
        } else if (isAmphibious) {
          const nextIsSea = mapGrid.isPassable(nextCol, nextRow, 'sea');
          if (nextIsSea) {
            terrainMultiplier = 1.12;
          }
          if (nextIsSea !== curIsSea) {
            // Einschiffen/Ausschiffen am Seehafen ist deutlich schneller & günstiger als an wilder Küste
            const atPort =
              typeof mapGrid.isPortTile === 'function' &&
              (mapGrid.isPortTile(nextCol, nextRow) || mapGrid.isPortTile(curCol, curRow));
            transitionPenalty = atPort ? 0.6 : 5.5;
          }
        }
      }

      const tentativeG = curG + stepCost * terrainMultiplier + transitionPenalty;
      if (tentativeG < gScore[nextIdx]) {
        cameFrom[nextIdx] = currentIdx;
        gScore[nextIdx] = tentativeG;
        const f = tentativeG + octileHeuristic(nextCol, nextRow, tCol, tRow);
        open.push(nextIdx, f);
      }
    }
  }

  return { ok: false, reason: 'unreachable', path: null };
}
