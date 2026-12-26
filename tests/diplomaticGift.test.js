// @ts-check

import test from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../src/core/eventBus.js';
import { TimeSystem } from '../src/time/timeSystem.js';
import { GameState } from '../src/state/gameState.js';
import { CommandDispatcher } from '../src/core/commandDispatcher.js';
import { getDiplomacyRelation, sendDiplomaticGift } from '../src/gameplay/diplomacyModule.js';

function setup() {
  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus });
  const state = new GameState({ timeSystem, eventBus });
  const rome = state.factions.rome;
  rome.politics.treasury = 200;
  rome.grain = 120;
  return { eventBus, state, rome, rel: getDiplomacyRelation(state, 'rome', 'etruscans') };
}
const gift = (state, gold, grain, currentBaseTick = 0) =>
  sendDiplomaticGift(state, { targetFaction: 'etruscans', gold, grain, currentBaseTick });

test('Geschenk zieht Gold und Getreide ab und hebt die Beziehung', () => {
  const { state, rome, rel } = setup();
  assert.equal(rel.relation, -15);
  const res = gift(state, 40, 20);
  assert.equal(res.ok, true);
  assert.equal(rel.relation, 0); // 12 + 3
  assert.equal(rome.politics.treasury, 160);
  assert.equal(rome.grain, 100);
});

test('Obergrenze +25 je Geschenk und 100 insgesamt', () => {
  const { state, rel } = setup();
  assert.equal(gift(state, 200, 100).relationDelta, 25);
  rel.relation = 95;
  rel.giftCooldownUntilBaseTick = 0;
  state.factions.rome.politics.treasury = 200;
  assert.equal(gift(state, 100, 0).relation, 100);
  rel.giftCooldownUntilBaseTick = 0;
  assert.equal(gift(state, 50, 0).reason, 'gift_without_effect');
});

test('Pause von 100 Ticks je Reich', () => {
  const { state } = setup();
  assert.equal(gift(state, 10, 0, 5).ok, true);
  assert.equal(gift(state, 10, 0, 104).reason, 'gift_cooldown');
  assert.equal(sendDiplomaticGift(state, { targetFaction: 'samnites', gold: 10, currentBaseTick: 6 }).ok, true);
  assert.equal(gift(state, 10, 0, 105).ok, true);
});

test('Abgelehnte Geschenke verändern nichts', () => {
  const { state, rome, rel } = setup();
  assert.equal(gift(state, 0, 0).reason, 'gift_without_effect');
  assert.equal(gift(state, -10, 0).reason, 'invalid_gift');
  assert.equal(gift(state, 10.5, 0).reason, 'invalid_gift');
  assert.equal(gift(state, 201, 0).reason, 'insufficient_treasury');
  assert.equal(gift(state, 10, 121).reason, 'insufficient_grain');
  rel.status = 'war';
  assert.equal(gift(state, 10, 0).reason, 'already_at_war');
  rel.status = 'neutral';
  state.factions.etruscans.dissolved = true;
  assert.equal(gift(state, 10, 0).reason, 'faction_dissolved');
  assert.deepEqual([rome.politics.treasury, rome.grain, rel.relation], [200, 120, -15]);
});

test('Befehl SEND_DIPLOMATIC_GIFT läuft über den Dispatcher', () => {
  const { eventBus, state } = setup();
  let sent = null;
  eventBus.on('diplomacy:giftSent', (p) => (sent = p));
  const dispatcher = new CommandDispatcher({ unitsModule: { _gameState: state }, politicsModule: null, campaignModule: null, eventBus });
  const res = dispatcher.dispatch({ type: 'SEND_DIPLOMATIC_GIFT', faction: 'rome', targetFaction: 'etruscans', gold: 20, grain: 0 });
  assert.equal(res.ok, true, res.reason);
  assert.equal(sent.relationDelta, 6);
  assert.equal(dispatcher.dispatch({ type: 'SEND_DIPLOMATIC_GIFT', faction: 'rome', gold: 20 }).ok, false);
});
