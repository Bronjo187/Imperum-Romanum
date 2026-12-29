// @ts-check

/**
 * Felderliste über eine nur wachsende Punktliste: Statt alle Punkte aller Städte zu prüfen, liefert
 * `nearby` nur die, deren Umkreis das 1×1-Feld berührt. Neue Punkte werden beim Abfragen nachgetragen.
 */

/** @type {readonly any[]} */
const NONE = Object.freeze([]);
/** Schlüssel eindeutig für Koordinaten von -4096 bis 4095. */
const keyOf = (cx, cz) => (cx + 4096) * 8192 + cz + 4096;

/** @type {WeakMap<object, { cells: Map<number, any[]>, count: number }>} */
const indexes = new WeakMap();

/**
 * @template {{ x: number, z: number, r?: number }} T
 * @param {T[]} list wird nur verlängert, Punkte bleiben liegen
 * @param {number} reach Umkreis für Punkte ohne eigenes `r`
 * @returns {readonly T[]} in der Reihenfolge der Liste
 */
export function nearby(list, x, z, reach) {
  let index = indexes.get(list);
  if (!index) indexes.set(list, (index = { cells: new Map(), count: 0 }));
  const { cells } = index;
  for (; index.count < list.length; index.count++) {
    const p = list[index.count];
    const r = p.r ?? reach;
    for (let cx = Math.floor(p.x - r); cx <= Math.floor(p.x + r); cx++) {
      for (let cz = Math.floor(p.z - r); cz <= Math.floor(p.z + r); cz++) {
        const key = keyOf(cx, cz);
        const cell = cells.get(key);
        if (cell) cell.push(p);
        else cells.set(key, [p]);
      }
    }
  }
  return cells.get(keyOf(Math.floor(x), Math.floor(z))) ?? NONE;
}
