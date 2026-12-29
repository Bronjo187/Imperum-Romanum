import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { SeededPRNG } from '../src/core/prng.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { MapGrid } from '../src/map/mapGrid.js';
import { UnitsModule } from '../src/units/unitsModule.js';
import { CampaignModule } from '../src/gameplay/campaignModule.js';
import { declareWar, canAttackFaction } from '../src/gameplay/diplomacyModule.js';
import { getTileOwnerFaction, isItalyCoreTile } from '../src/map/territoryModule.js';

const CAPITALS = ['veii', 'bovianum', 'tarentum'];
const ITALICS = ['etruscans', 'samnites', 'magna_graecia'];

function harness() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus, startPaused: false });
  const gameState = new GameState({ timeSystem, eventBus });
  const mapGrid = new MapGrid();
  const unitsModule = new UnitsModule({ gameState, eventBus, mapGrid });
  const campaign = new CampaignModule({
    gameState,
    mapGrid,
    unitsModule,
    eventBus,
    prng: new SeededPRNG(1, gameState),
    spawnCaravan: false,
    spawnPirate: false,
    spawnBarbarian: false,
    spawnCarthage: false,
  });
  let events = 0;
  eventBus.on('campaign:italyUnified', () => (events += 1));
  const city = (id) => mapGrid.getCity(id);
  const conquer = (id, mode = 'occupy') => campaign._resolveCityConquest(city(id), mode, 10);
  return { eventBus, gameState, mapGrid, unitsModule, campaign, city, conquer, events: () => events };
}

const italicUnits = (h) => h.unitsModule.getAllUnits().filter((u) => ITALICS.includes(u.faction));

test('Zwei von drei Hauptstädten einigen Italien nicht', () => {
  const h = harness();
  h.conquer('veii');
  h.conquer('bovianum');
  assert.equal(h.gameState.campaign.italyIntegrated, false);
  assert.equal(h.city('veii').occupied, true);
  assert.equal(italicUnits(h).length, 3);
});

test('Einigung: Staaten aufgelöst, Kernstädte frei, Ereignis genau einmal', () => {
  const h = harness();
  declareWar(h.gameState, { targetFaction: 'samnites', currentBaseTick: 0 });
  h.conquer('veii');
  h.conquer('bovianum');
  assert.equal(h.campaign.razeCity('bovianum').ok, true);
  h.conquer('tarentum');
  h.campaign._checkItalyUnification(11);

  assert.equal(h.events(), 1);
  assert.equal(italicUnits(h).length, 0);
  for (const id of CAPITALS) {
    const c = h.city(id);
    assert.equal(c.faction, 'rome');
    assert.equal(c.occupied, false);
    assert.equal(c.razed, false);
    assert.equal(c.italianCore, true);
    assert.equal(c.loyalty, 100);
    assert.equal(c.upkeepGoldPerDay + c.upkeepGrainPerDay, 0);
  }
  for (const id of ITALICS) {
    assert.equal(h.gameState.factions[id].isAI, false);
    assert.equal(canAttackFaction(h.gameState, id, 'rome'), false);
    assert.equal(declareWar(h.gameState, { targetFaction: id }).reason, 'faction_dissolved');
  }
  assert.equal(h.gameState.diplomacy.relations['rome:samnites'].status, 'neutral');
});

test('Kernstädte liefern volle Steuern ohne Unruhe', () => {
  const h = harness();
  CAPITALS.forEach((id) => h.conquer(id));
  const rome = h.gameState.factions.rome;
  const before = rome.politics.treasury;
  rome.grain = 0;
  h.campaign._updateOccupiedCitiesDaily(rome, rome.politics, h.unitsModule.getAllUnits());
  const tax = rome.politics.treasury - before;
  assert.ok(tax >= 10 + 9 + 14, `Steuern ${tax}`);
  for (const id of CAPITALS) assert.equal(h.city(id).loyalty, 100);
});

test('Gemeinsame Grenze: ganze Halbinsel römisch, Norden und Barbarenlager nicht', () => {
  const h = harness();
  CAPITALS.forEach((id) => h.conquer(id));
  const g = h.mapGrid;
  let core = 0;
  for (let row = 0; row < g.rows; row++) {
    for (let col = 0; col < g.cols; col++) {
      if (!isItalyCoreTile(g, col, row)) continue;
      core += 1;
      assert.equal(getTileOwnerFaction(h.gameState, col, row), 'rome', `${col},${row}`);
    }
  }
  assert.ok(core > 500);
  const camp = h.city('barbarianCamp');
  assert.equal(isItalyCoreTile(g, camp.col, camp.row), false);
  assert.equal(getTileOwnerFaction(h.gameState, camp.col, camp.row), 'barbarians');
});

test('Bestehender Spielstand (italyUnified ohne Auflösung) wird nachgeholt', () => {
  const h = harness();
  h.gameState.campaign.italyUnified = true;
  delete h.gameState.campaign.italyIntegrated;
  for (const id of CAPITALS) {
    h.campaign._setCityOwnership(h.city(id), 'rome');
    h.city(id).occupied = true;
  }
  h.campaign._onBaseTick(1);
  assert.equal(h.gameState.campaign.italyIntegrated, true);
  assert.equal(h.city('veii').occupied, false);
  assert.equal(italicUnits(h).length, 0);
});

test('Belagerung als letzter Schritt: Auflösung im selben Tick ohne Fehler', () => {
  const h = harness();
  h.conquer('veii');
  h.conquer('bovianum');
  h.gameState.diplomacy.relations['magna_graecia:rome'].status = 'war';
  const c = h.city('tarentum');
  c.garrisonHp = 1;
  h.unitsModule.spawnUnit({ name: 'L', faction: 'rome', type: 'legion', col: c.col, row: c.row });
  for (let tick = 1; tick <= 40 && !h.gameState.campaign.italyIntegrated; tick++) h.campaign._onBaseTick(tick);
  assert.equal(h.gameState.campaign.italyIntegrated, true);
  assert.equal(italicUnits(h).length, 0);
});

test('Verlorene Kernstadt kehrt bei Rückeroberung ohne Besatzung zurück', () => {
  const h = harness();
  CAPITALS.forEach((id) => h.conquer(id));
  h.campaign._setCityOwnership(h.city('veii'), 'carthage');
  h.conquer('veii');
  assert.equal(h.city('veii').occupied, false);
  assert.equal(h.city('veii').loyalty, 100);
});
