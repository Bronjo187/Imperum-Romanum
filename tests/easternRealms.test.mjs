import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import { CampaignModule } from '../src/gameplay/campaignModule.js';
import { DIPLOMACY_FACTIONS, FRONTIER_FACTIONS, getDiplomacyRelation } from '../src/gameplay/diplomacyModule.js';
import { ResearchModule } from '../src/gameplay/researchModule.js';
import { EAST_X, NORTH_Z, WEST_X } from '../src/map/italyGeography.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { computeTerritoryMap } from '../src/map/territoryModule.js';
import { GameState } from '../src/state/gameState.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { findPathAStar } from '../src/units/pathfinding.js';
import { landArmyTypeOf } from '../src/units/unitTypes.js';
import { UnitsModule } from '../src/units/unitsModule.js';

function world() {
  const eventBus = new EventBus();
  const gameState = new GameState({ timeSystem: new TimeSystem(eventBus), eventBus });
  const mapGrid = new MapGrid();
  gameState.map.cities = mapGrid.cities;
  gameState.map.ports = mapGrid.ports;
  const unitsModule = new UnitsModule({ gameState, mapGrid, eventBus, spawnDefaults: false });
  const researchModule = new ResearchModule({ gameState, eventBus, mapGrid });
  const campaign = new CampaignModule({ gameState, mapGrid, unitsModule, eventBus, prng: new SeededPRNG(7) });
  const dispatcher = new CommandDispatcher({ unitsModule, campaignModule: campaign, researchModule, eventBus });
  let tick = 0;
  const advanceDays = (days) => {
    for (let d = 0; d < days * 10; d++) {
      eventBus.emit('time:baseTick', { tick: ++tick });
      gameState.units.baseTicksProcessed = tick;
      if (tick % 10 === 0) {
        gameState.units.dayTicksProcessed = tick / 10;
        eventBus.emit('time:dayTick', { day: tick / 10, tick, date: { formatted: `Tag ${tick / 10}` } });
      }
    }
  };
  return { gameState, mapGrid, unitsModule, campaign, dispatcher, advanceDays };
}

test('Jede Stadt der erweiterten Karte steht auf Land, ihr Hafen im Meer und ist von Ostia erreichbar', () => {
  const { mapGrid: grid } = world();
  const cities = grid.getAllCities();
  const outer = cities.filter((c) => grid.isFrontier[grid.index(c.col, c.row)] === 1);
  assert.equal(outer.length, 68);
  // Der Bodenshader teilt die Städteliste nach Kartenteilen: erst Kernraum, dann Osten, dann Westen
  const part = (c) => (c.z < NORTH_Z ? 3 : c.x > EAST_X ? 1 : c.x < WEST_X ? 2 : 0);
  assert.deepEqual(cities.map(part), cities.map(part).sort());
  assert.ok(cities.every((c) => part(c) > 0 === outer.includes(c)));

  const ostia = grid.getPoi('ostiaPort');
  for (const c of outer) {
    assert.ok(grid.isPassable(c.col, c.row, 'land'), c.name);
    if (!c.portId) continue;
    const port = grid.getPort(c.portId);
    assert.ok(Math.hypot(port.col - c.col, port.row - c.row) < 5, `${port.name} liegt bei ${c.name}`);
    assert.ok(findPathAStar(grid, ostia.col, ostia.row, port.col, port.row, 'sea').path?.length > 20, port.name);
  }
});

test('Die Reiche sind in Zustand, Diplomatie und Gebiet angemeldet und starten friedlich', () => {
  const { gameState, mapGrid, unitsModule } = world();
  const territory = computeTerritoryMap(mapGrid, mapGrid.getAllCities());
  for (const id of FRONTIER_FACTIONS) {
    const f = gameState.factions[id];
    assert.equal(f.isAI, true);
    assert.ok(DIPLOMACY_FACTIONS.includes(id));
    for (const cityId of f.cities) assert.equal(mapGrid.getCity(cityId).faction, id);
    for (const portId of f.ports) assert.equal(mapGrid.getPort(portId).faction, id);
    assert.equal(getDiplomacyRelation(gameState, 'rome', id).status, 'neutral');
    assert.ok(unitsModule.getAllUnits().some((u) => u.faction === id && u.type === landArmyTypeOf(id)));
    assert.ok(territory.tileCounts[id] > 50, `${id} hat Gebiet`);
  }
});

test('Krieg, Eroberung und Rückfall funktionieren auf der erweiterten Karte', () => {
  const { gameState, mapGrid, campaign, dispatcher } = world();
  getDiplomacyRelation(gameState, 'rome', 'egypt').hasCasusBelli = true;
  assert.equal(dispatcher.dispatch({ type: 'DECLARE_WAR', faction: 'rome', targetFaction: 'egypt' }).ok, true);
  const city = mapGrid.getCity('alexandria');
  campaign._resolveCityConquest(city, 'occupy', 10);
  assert.equal(city.faction, 'rome');
  assert.equal(mapGrid.getPort('pharosPort').faction, 'rome');
  assert.equal(gameState.campaign.italyUnified, false);
  city.loyalty = 0;
  campaign._triggerCityRevolt(city, gameState.factions.rome, gameState.factions.rome.politics);
  assert.equal(city.faction, 'egypt');
  assert.match(JSON.stringify(gameState), /fällt an Ptolemäer zurück/);
});

test('Hundertfünfzig Tage KI: niemand geht bankrott, Heere wachsen begrenzt, alle Städte bleiben', () => {
  const { gameState, mapGrid, unitsModule, advanceDays } = world();
  advanceDays(150);
  for (const id of FRONTIER_FACTIONS) {
    const f = gameState.factions[id];
    const units = unitsModule.getAllUnits().filter((u) => u.alive && u.faction === id && u.domain === 'land');
    assert.ok(f.politics.treasury > 0 && f.grain > 0, `${id}: ${f.politics.treasury} Gold, ${f.grain} Getreide`);
    assert.ok(units.length >= 1 && units.length <= f.cities.length * 6, `${id}: ${units.length} Heere`);
    for (const cityId of f.cities) assert.equal(mapGrid.getCity(cityId).faction, id);
  }
});
