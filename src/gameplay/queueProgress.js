// @ts-check

/**
 * Baufortschritt eines Auftrags in einer nacheinander abgearbeiteten Warteschlange.
 * Gezählt wird ab Baubeginn (`readyAtBaseTick - buildTicks`), nicht ab der Bestellung:
 * Wartezeit ist keine Bauzeit.
 *
 * @param {{ readyAtBaseTick: number, buildTicks: number }} order
 * @param {number} currentTick
 * @returns {{ startedAtBaseTick: number, isActive: boolean, pct: number }}
 */
export function getQueueProgress({ readyAtBaseTick, buildTicks }, currentTick) {
  const total = Math.max(1, buildTicks);
  const startedAtBaseTick = readyAtBaseTick - total;
  const elapsed = currentTick - startedAtBaseTick;
  return {
    startedAtBaseTick,
    isActive: elapsed >= 0,
    pct: Math.min(100, Math.max(0, Math.round((elapsed / total) * 100))),
  };
}
