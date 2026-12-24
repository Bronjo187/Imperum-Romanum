import test from 'node:test';
import assert from 'node:assert/strict';
import { getQueueProgress } from '../src/gameplay/queueProgress.js';

// Zwei Schiffe nacheinander, je 140 Ticks, das zweite startet bei Tick 140
const first = { readyAtBaseTick: 140, buildTicks: 140 };
const second = { readyAtBaseTick: 280, buildTicks: 140 };

test('wartender Auftrag steht bei 0 %', () => {
  assert.equal(getQueueProgress(first, 70).pct, 50);
  assert.deepEqual(getQueueProgress(second, 70), { startedAtBaseTick: 140, isActive: false, pct: 0 });
});

test('nach dem Baubeginn zählt nur die Bauzeit, nicht die Wartezeit', () => {
  assert.deepEqual(getQueueProgress(second, 210), { startedAtBaseTick: 140, isActive: true, pct: 50 });
});
