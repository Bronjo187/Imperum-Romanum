import test from 'node:test';
import assert from 'node:assert/strict';
import { refineShoreline } from '../src/map/terrainPainting.js';

test('Uferlinie: nur geschnittene Dreiecke werden geteilt, Fläche bleibt lückenlos', () => {
  // Zwei Dreiecke am Ufer, eins an Land, eins fern der Küste
  const mesh = [
    0, 0, 0, 0, 0, 1, 1, 0, 0,
    1, 0, 0, 0, 0, 1, 1, 0, 1,
    5, 0, 0, 5, 0, 1, 6, 0, 0,
    -9, 0, 0, -9, 0, 1, -8, 0, 0,
  ];
  const level = (x, z) => (x < -1 ? NaN : x + z * 0.3 - 0.55);
  const out = refineShoreline(mesh, level);
  assert.ok(out.length / 9 > 6 && out.length / 9 <= 2 + 2 * 9);
  let area = 0;
  const edges = new Map();
  for (let i = 0; i < out.length; i += 9) {
    const p = [0, 3, 6].map((k) => [out[i + k], out[i + k + 2]]);
    area += Math.abs((p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1])) / 2;
    for (let k = 0; k < 3; k++) {
      const key = [p[k], p[(k + 1) % 3]].map((v) => v.map((n) => n.toFixed(4)).join()).sort().join('|');
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  assert.ok(Math.abs(area - 2) < 1e-9);
  // Kein Riss: Jede einzelne Kante liegt am Außenrand
  for (const [key, count] of edges) {
    if (count === 2) continue;
    const [[ax, az], [bx, bz]] = key.split('|').map((v) => v.split(',').map(Number));
    if (ax < -1 || ax > 4) continue;
    assert.ok((ax === bx && (ax === 0 || ax === 1)) || (az === bz && (az === 0 || az === 1)), `Riss bei ${key}`);
  }
});
