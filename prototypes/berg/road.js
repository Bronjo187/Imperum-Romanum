// Passstraße: sucht sich im fertigen Gelände selbst den Weg. Steigung ist teuer, deshalb
// folgt sie den Tälern und läuft am Hang in Kehren. Danach wird eine Trasse eingeschnitten.

const STEP = 2;          // Wegsuche auf jedem zweiten Rasterpunkt
const GRADE = 0.17;      // angenehme Steigung (Höhe je Strecke)

const MOVES = [[1, 0], [2, 1], [1, 1], [1, 2], [0, 1], [-1, 2], [-1, 1], [-2, 1],
  [-1, 0], [-2, -1], [-1, -1], [-1, -2], [0, -1], [1, -2], [1, -1], [2, -1]];

function smoothed(map, size, passes) {
  const a = Float32Array.from(map), b = new Float32Array(map.length);
  for (let p = 0; p < passes; p++) {
    b.set(a);
    for (let k = size + 1; k < a.length - size - 1; k++) {
      a[k] = (b[k] * 2 + b[k - 1] + b[k + 1] + b[k - size] + b[k + size]) / 6;
    }
  }
  return a;
}

/** Günstigster Weg (mit Kurvenkosten) von start nach goal, als Rasterpunkte. */
function search(height, size, start, goal, allowed) {
  const n = Math.floor((size - 1) / STEP) + 1, dirs = MOVES.length;
  const at = (x, y) => height[y * STEP * size + x * STEP] * (size - 1); // Höhe in Zellen
  const cost = new Float32Array(n * n * dirs).fill(Infinity);
  const from = new Int32Array(n * n * dirs).fill(-1);
  const heap = [];
  const push = (c, s) => {
    let i = heap.push([c, s]) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (heap[up][0] <= c) break;
      heap[i] = heap[up]; i = up;
    }
    heap[i] = [c, s];
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
        if (heap[c][0] >= last[0]) break;
        heap[i] = heap[c]; i = c;
      }
      heap[i] = last;
    }
    return top;
  };
  const point = ([u, v]) => [Math.round(u * (n - 1)), Math.round(v * (n - 1))];
  const [sx, sy] = point(start), [gx, gy] = point(goal);
  for (let d = 0; d < dirs; d++) { cost[(sy * n + sx) * dirs + d] = 0; push(0, (sy * n + sx) * dirs + d); }
  while (heap.length) {
    const [c, s] = pop();
    if (c > cost[s]) continue;
    const cell = (s / dirs) | 0, x = cell % n, y = (cell / n) | 0, dir = s % dirs;
    if (x === gx && y === gy) {
      const path = [];
      for (let k = s; k >= 0; k = from[k]) {
        const q = (k / dirs) | 0;
        path.push([(q % n) * STEP, ((q / n) | 0) * STEP]);
      }
      return path.reverse();
    }
    const h = at(x, y);
    for (let d = 0; d < dirs; d++) {
      const nx = x + MOVES[d][0], ny = y + MOVES[d][1];
      if (nx < 1 || ny < 1 || nx >= n - 1 || ny >= n - 1) continue;
      // Die Straße bleibt in ihrem Streifen (durchs Gebirge, nicht außen herum)
      if (!allowed(nx / (n - 1), ny / (n - 1))) continue;
      let turn = Math.abs(d - dir);
      if (turn > dirs / 2) turn = dirs - turn;
      const length = Math.hypot(MOVES[d][0], MOVES[d][1]) * STEP;
      const to = at(nx, ny);
      const grade = Math.abs(to - h) / length;
      const next = c + length * (1 + Math.min(60, (grade / GRADE) ** 4 * 0.6) + to * 0.02) + turn * turn * 0.5;
      const state = (ny * n + nx) * dirs + d;
      if (next < cost[state]) { cost[state] = next; from[state] = s; push(next, state); }
    }
  }
  return [];
}

/** Ecken abrunden (Chaikin). */
function round(points, times) {
  for (let t = 0; t < times; t++) {
    const out = [points[0]];
    for (let i = 0; i < points.length - 1; i++) {
      const [ax, ay] = points[i], [bx, by] = points[i + 1];
      out.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
    }
    out.push(points[points.length - 1]);
    points = out;
  }
  return points;
}

/** Schneidet die Straße ins Gelände (ändert map) und liefert den Abstand zur Straße in Zellen. */
export function buildRoad(map, size, {
  start = [0.4, 0.985], goal = [0.6, 0.015], allowed = (u) => u > 0.28 && u < 0.72,
} = {}) {
  const ground = smoothed(map, size, 6);
  const path = round(search(ground, size, start, goal, allowed), 3);
  const sample = ([x, y]) => ground[Math.round(y) * size + Math.round(x)];
  let heights = path.map(sample);
  for (let p = 0; p < 40; p++) {
    heights = heights.map((h, i) => (heights[Math.max(0, i - 1)] + h + heights[Math.min(heights.length - 1, i + 1)]) / 3);
  }

  const distance = new Float32Array(size * size).fill(1e9), level = new Float32Array(size * size);
  const reach = 6;
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, ay] = path[i], [bx, by] = path[i + 1];
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy || 1;
    for (let y = Math.max(0, Math.floor(Math.min(ay, by) - reach)); y <= Math.min(size - 1, Math.ceil(Math.max(ay, by) + reach)); y++) {
      for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - reach)); x <= Math.min(size - 1, Math.ceil(Math.max(ax, bx) + reach)); x++) {
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len));
        const d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
        const k = y * size + x;
        if (d < distance[k]) { distance[k] = d; level[k] = heights[i] + (heights[i + 1] - heights[i]) * t; }
      }
    }
  }
  // flache Fahrbahn mit kurzer Böschung
  for (let k = 0; k < map.length; k++) {
    if (distance[k] > reach) continue;
    const w = Math.max(0, Math.min(1, (reach - distance[k]) / (reach - 1.6)));
    map[k] += (level[k] - map[k]) * w * w * (3 - 2 * w);
  }
  return distance;
}
