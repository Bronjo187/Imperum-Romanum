/** Römische Flotte für Tests – das Spiel selbst startet ohne Schiff. */
export function spawnStartFleet(unitsModule, mapGrid) {
  const poi = mapGrid.getPoi('ostiaPort');
  return unitsModule.spawnUnit({
    id: 2,
    name: 'Classis Tyrrhena',
    faction: 'rome',
    type: 'fleet',
    shipClass: 'trireme',
    shipCount: 1,
    col: poi.col,
    row: poi.row,
  });
}
