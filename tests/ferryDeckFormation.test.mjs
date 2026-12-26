import test from 'node:test';
import assert from 'node:assert/strict';
import { FigureGround, deckSeats } from '../src/units/groundFigures.js';
import * as THREE from '../vendor/three/three.module.min.js';

/** Freies Fährdeck in Figuren-Einheiten (Schiffsmaße / 0.62), siehe tools/blender/build_ferry.py. */
const DECK = { halfWidth: 0.7, back: -1.9, front: 2.3 };

const block = (columns, rows) =>
  Array.from({ length: columns * rows }, (_, i) => ({
    x: ((i % columns) - (columns - 1) / 2) * 0.35,
    z: 0.7 - Math.floor(i / columns) * 0.47,
    yaw: 0.2,
    legL: -0.3,
    legR: 0.24,
  }));

test('Deckformation: jede Truppengröße passt ohne Verkleinerung aufs Deck, niemand steht im anderen oder im Mast', () => {
  for (const men of [block(4, 1), block(5, 1), block(5, 2), [...block(9, 4).slice(0, 34), { ...block(1, 1)[0], bearer: true }]]) {
    const seats = deckSeats(men);
    assert.equal(seats.length, men.length);
    seats.forEach((a, i) => {
      assert.ok(Math.abs(a.x) <= DECK.halfWidth && a.z >= DECK.back && a.z <= DECK.front, `Platz ${i} an Deck`);
      if (!men[i].bearer) assert.ok(Math.abs(a.x) >= 0.2, `Platz ${i} lässt Mittelgang und Mast frei`);
      for (let j = 0; j < i; j++) {
        assert.ok(Math.hypot(a.x - seats[j].x, a.z - seats[j].z) >= 0.3, `Abstand ${i}/${j} bei ${men.length} Mann`);
      }
    });
  }
});

test('Deckformation: Truppe geht gleitend zwischen Landblock und Deck über', () => {
  const men = block(9, 4).slice(0, 34);
  const seats = deckSeats(men);
  const legs = () => new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), men.length * 2);
  const [a, b, c] = [legs(), legs(), legs()];
  const stand = new FigureGround(men);
  const squad = new THREE.Group();
  const at = (deck, flat) => {
    stand.begin(squad, { height: () => 0, waterY: -5, dt: 0, column: null, flat, deck }, 0, false);
    const { x, z, yaw } = stand.pose(20, 0, a, b, c);
    return { x, z, yaw };
  };
  const land = at(0, false);
  const half = at(0.5, true);
  const aboard = at(1, true);
  assert.ok(Math.abs(land.x - men[20].x) < 1e-6 && Math.abs(land.yaw - 0.2) < 1e-6);
  assert.ok(Math.abs(aboard.x - seats[20].x) < 1e-6 && Math.abs(aboard.z - seats[20].z) < 1e-6 && aboard.yaw === 0);
  assert.ok(Math.abs(half.x - (land.x + aboard.x) / 2) < 1e-6);
  assert.deepEqual(at(0, false), land);
});
