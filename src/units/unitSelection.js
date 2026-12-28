// @ts-check

/**
 * Reine, browserfreie Logik für Rechteck-Auswahl (Marquee / Box-Select)
 * und Gruppen-Befehle (Schritt 8: HOI4-inspirierte Mehrfachauswahl).
 *
 * Alle Spieler-Befehle laufen strikt über den CommandDispatcher (JSON-Commands).
 */

/**
 * Normalisiert beliebige Start-/Endpunkte eines Auswahl-Rechtecks in ein
 * geordnetes Box-Objekt.
 *
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @returns {{ left: number, top: number, right: number, bottom: number, width: number, height: number }}
 */
export function normalizeSelectionBox(x1, y1, x2, y2) {
  const left = Math.min(x1, x2);
  const right = Math.max(x1, x2);
  const top = Math.min(y1, y2);
  const bottom = Math.max(y1, y2);
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  };
}

/**
 * Wählt alle sichtbaren eigenen Einheiten aus, deren projizierte Bildschirmposition
 * innerhalb des Rechtecks liegt. Bei `additive: true` (Shift) wird die bestehende
 * Auswahl erweitert. Das Ergebnis ist deterministisch aufsteigend nach ID sortiert.
 *
 * @param {Array<{ unitId: number, x: number, y: number, inView: boolean }>} projectedUnits
 * @param {{ left: number, top: number, right: number, bottom: number }} box
 * @param {{ additive?: boolean, currentIds?: number[] }} [options]
 * @returns {number[]}
 */
export function selectUnitsInScreenBox(projectedUnits, box, { additive = false, currentIds = [] } = {}) {
  /** @type {Set<number>} */
  const selected = new Set(additive ? currentIds : []);

  for (let i = 0; i < projectedUnits.length; i++) {
    const entry = projectedUnits[i];
    if (!entry || !entry.inView) continue;
    if (
      entry.x >= box.left &&
      entry.x <= box.right &&
      entry.y >= box.top &&
      entry.y <= box.bottom
    ) {
      selected.add(entry.unitId);
    }
  }

  return Array.from(selected).sort((a, b) => a - b);
}

/**
 * Sendet für alle ausgewählten lebenden Einheiten der Fraktion deterministisch
 * einzelne MOVE_UNIT-Befehle über den CommandDispatcher.
 *
 * @param {object} params
 * @param {number[]} params.unitIds
 * @param {import('./unitsModule.js').UnitsModule} params.unitsModule
 * @param {import('../core/commandDispatcher.js').CommandDispatcher} params.dispatcher
 * @param {number} params.targetCol
 * @param {number} params.targetRow
 * @param {string} [params.faction='rome']
 */
export function dispatchGroupMoveOrder({
  unitIds,
  unitsModule,
  dispatcher,
  targetCol,
  targetRow,
  faction = 'rome',
}) {
  /** @type {number[]} */
  const movedIds = [];
  /** @type {Array<{ unitId: number, reason: string, needsTransport?: boolean }>} */
  const failed = [];
  let needsTransportCount = 0;
  let availableTransports = 0;
  let totalTransports = 0;
  let totalEligible = 0;

  const sortedIds = Array.from(new Set(unitIds)).sort((a, b) => a - b);

  for (let i = 0; i < sortedIds.length; i++) {
    const id = sortedIds[i];
    const unit = unitsModule.getUnitById(id);
    if (!unit || !unit.alive || unit.faction !== faction) continue;

    totalEligible += 1;
    const res = dispatcher.dispatch({
      type: 'MOVE_UNIT',
      faction,
      unitId: id,
      targetCol,
      targetRow,
    });

    if (res && res.ok) {
      movedIds.push(id);
    } else {
      const reason = (res && res.reason) || 'rejected';
      const needsTransport = Boolean(res && res.needsTransport);
      if (needsTransport) {
        needsTransportCount += 1;
        availableTransports = res.availableTransports ?? 0;
        totalTransports = res.totalTransports ?? 0;
      }
      failed.push({ unitId: id, reason, needsTransport });
    }
  }

  // Gemeinsam losgeschickte Schiffe/Fähren reisen als Verband
  unitsModule.formConvoy(movedIds);

  return {
    ok: movedIds.length > 0,
    total: totalEligible,
    movedIds,
    failed,
    needsTransportCount,
    availableTransports,
    totalTransports,
  };
}

/**
 * Sendet für alle ausgewählten Einheiten mit passender Domain einen ATTACK_UNIT-Befehl
 * über den CommandDispatcher.
 *
 * @param {object} params
 * @param {number[]} params.unitIds
 * @param {import('./unitsModule.js').UnitsModule} params.unitsModule
 * @param {import('../core/commandDispatcher.js').CommandDispatcher} params.dispatcher
 * @param {number} params.targetUnitId
 * @param {string} [params.faction='rome']
 */
export function dispatchGroupAttackOrder({
  unitIds,
  unitsModule,
  dispatcher,
  targetUnitId,
  faction = 'rome',
}) {
  /** @type {number[]} */
  const attackingIds = [];
  /** @type {Array<{ unitId: number, reason: string, needsTransport?: boolean }>} */
  const failed = [];
  let needsTransportCount = 0;
  let availableTransports = 0;
  let totalTransports = 0;
  let totalEligible = 0;

  const target = unitsModule.getUnitById(targetUnitId);
  if (!target || !target.alive) {
    return {
      ok: false,
      total: 0,
      attackingIds,
      failed,
      needsTransportCount,
      availableTransports,
      totalTransports,
    };
  }

  const sortedIds = Array.from(new Set(unitIds)).sort((a, b) => a - b);

  for (let i = 0; i < sortedIds.length; i++) {
    const id = sortedIds[i];
    const unit = unitsModule.getUnitById(id);
    if (!unit || !unit.alive || unit.faction !== faction) continue;

    totalEligible += 1;
    const res = dispatcher.dispatch({
      type: 'ATTACK_UNIT',
      faction,
      unitId: id,
      targetUnitId,
    });

    if (res && res.ok) {
      attackingIds.push(id);
    } else {
      const reason = (res && res.reason) || 'rejected';
      const needsTransport = Boolean(res && res.needsTransport);
      if (needsTransport) {
        needsTransportCount += 1;
        availableTransports = res.availableTransports ?? 0;
        totalTransports = res.totalTransports ?? 0;
      }
      failed.push({ unitId: id, reason, needsTransport });
    }
  }

  return {
    ok: attackingIds.length > 0,
    total: totalEligible,
    attackingIds,
    failed,
    needsTransportCount,
    availableTransports,
    totalTransports,
  };
}

/**
 * Bricht laufende Befehle für alle ausgewählten Einheiten über CommandDispatcher ab.
 *
 * @param {object} params
 * @param {number[]} params.unitIds
 * @param {import('../core/commandDispatcher.js').CommandDispatcher} params.dispatcher
 * @param {string} [params.faction='rome']
 * @returns {number} Anzahl gestoppter Einheiten
 */
export function dispatchGroupCancelOrder({ unitIds, dispatcher, faction = 'rome' }) {
  let cancelledCount = 0;
  const sortedIds = Array.from(new Set(unitIds)).sort((a, b) => a - b);
  for (let i = 0; i < sortedIds.length; i++) {
    const res = dispatcher.dispatch({
      type: 'CANCEL_ORDER',
      faction,
      unitId: sortedIds[i],
    });
    if (res && res.ok) {
      cancelledCount += 1;
    }
  }
  return cancelledCount;
}
