// @ts-check

/**
 * Sichtbare Flüsse und Seen nach echtem Verlauf (waterData.js). Reine Darstellung: die Flussdaten
 * der 2D-Karte (RIVER_DEFINITIONS) und die Begehbarkeit bleiben unverändert.
 */

import { geoToWorld } from './italyGeography.js';
import { PASS_ROADS } from './passRoutes.js';
import { FRONTIER_RIVERS } from './frontierData.js';
import { LAKES, RIVER_COURSES } from './waterData.js';

/** Seen sind oft nur ein paar Kilometer breit; so viel wird rundum verbreitert, damit man sie sieht. */
export const LAKE_GROW = 0.14;
/**
 * Lage der Seen im Spiel: Größe und Verschiebung (Welt-Einheiten) gegenüber der echten Lage, damit
 * kein begehbares Feld unter Wasser liegt. Der Gardasee rückt dafür ins Gebirge.
 */
const LAKE_PLACE = {
  garda: { scale: 1, dx: 0.3, dz: -5.4 },
  iseo: { scale: 1, dx: -0.4, dz: 0.3 },
  trasimeno: { scale: 0.7, dx: 0.1, dz: -0.2 },
  bolsena: { scale: 0.7, dx: -0.3, dz: 0.1 },
  bracciano: { scale: 1, dx: 0.1, dz: 0.3 },
};
/** Nur diese Flüsse sind kräftig: [Breite an der Quelle, an der Mündung]; die östlichen stehen in frontierData.js. */
const MAJOR = {
  ...Object.fromEntries(FRONTIER_RIVERS.map((r) => [r.id, r.w])),
  po: [0.08, 0.86],
  tiber: [0.06, 0.6],
  adige: [0.05, 0.46],
  arno: [0.05, 0.46],
};
/** Alle anderen beginnen als Rinnsal und bleiben schmal. */
const MINOR_SOURCE = 0.08;
const MINOR_MOUTH = 0.32;
/** Kleine Arme, die das Bild nur unruhig machen. */
const SKIPPED = new Set(['sesia', 'taro', 'secchia', 'panaro', 'trebbia', 'chiana',
  'biferno', 'tavignano', 'flumendosa']);
/** Mündungsarme des Po: Abzweig bei, Ziel. */
const DELTA = [
  ['po-delta-north', [[11.95, 44.98], [12.2, 45.03], [12.42, 45.05]]],
  ['po-delta-south', [[11.8, 44.95], [12.05, 44.84], [12.35, 44.8], [12.5, 44.78]]],
];
/** Ab hier (nach Süden) gilt am Tiber der bisherige Lauf, auf den Rom mit Brücke und Hafen gebaut ist. */
const TIBER_JOIN = [12.489, 42.339];
/**
 * Unnatürliche Ecken [x, z, Umkreis] (Welt-Einheiten): am Po ein Rückschritt in den Kartendaten, am
 * Tiber die Nahtstelle zum Unterlauf. Der Lauf im Umkreis wird durch einen weichen Bogen ersetzt.
 */
const KINKS = { po: [-4.4, -33.6, 1.9], tiber: [-0.7, -6.3, 2.2] };

const hash = (a, b) => {
  const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

const catmull = (a, b, c, d, t) =>
  0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

/** Weicher Verlauf mit leichtem Schlängeln, etwa alle 0,3 Einheiten ein Punkt. */
function course(points, seed) {
  const out = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [points[i - 1] || points[i], points[i], points[i + 1], points[i + 2] || points[i + 1]];
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const steps = Math.max(1, Math.ceil(len / 0.3));
    const wave = Math.min(0.2, len * 0.09) * (hash(seed, i) < 0.5 ? -1 : 1);
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const bend = Math.sin(t * Math.PI * 2) * wave;
      out.push([
        catmull(p0[0], p1[0], p2[0], p3[0], t) - ((p2[1] - p1[1]) / (len || 1)) * bend,
        catmull(p0[1], p1[1], p2[1], p3[1], t) + ((p2[0] - p1[0]) / (len || 1)) * bend,
      ]);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

/** Glättet den Lauf, die beiden Enden bleiben stehen. */
function relax(line, passes) {
  const out = line.slice();
  for (let pass = 0; pass < passes; pass++) {
    for (let i = 1; i < out.length - 1; i++) {
      out[i] = [0, 1].map((k) => (out[i - 1][k] + out[i][k] * 2 + out[i + 1][k]) / 4);
    }
  }
  return out;
}

/** Rauschen -1..1 entlang eines Laufs, weich zwischen den Stützstellen. */
const wobble = (seed, at) => {
  const i = Math.floor(at);
  const f = at - i;
  return (hash(seed, i) + (hash(seed, i + 1) - hash(seed, i)) * f * f * (3 - 2 * f)) * 2 - 1;
};

/** Unregelmäßige Schleifen; an Quelle und Mündung läuft die Auslenkung aus. */
function meander(line, seed) {
  let total = 0;
  const along = line.map((p, i) => (total += i ? Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) : 0));
  return line.map(([x, z], i) => {
    const a = line[Math.max(0, i - 2)];
    const b = line[Math.min(line.length - 1, i + 2)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const fade = Math.min(1, along[i] / 2.5, (total - along[i]) / 2.5);
    const off = fade * (wobble(seed + 0.5, along[i] / 1.7) * 0.34 + wobble(seed + 7.5, along[i] / 0.75) * 0.1);
    return /** @type {[number, number]} */ ([x - ((b[1] - a[1]) / len) * off, z + ((b[0] - a[0]) / len) * off]);
  });
}

/** Ersetzt den Lauf im Umkreis einer Ecke durch einen Bogen, der an beiden Enden anschließt. */
function straighten(line, [cx, cz, radius]) {
  const near = line.map(([x, z]) => Math.hypot(x - cx, z - cz) < radius);
  const i = near.indexOf(true);
  const j = near.lastIndexOf(true);
  if (i < 1 || j > line.length - 2) return line;
  const [a, b] = [line[i], line[j]];
  const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const slope = (p, q) => {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [((q[0] - p[0]) / len) * span, ((q[1] - p[1]) / len) * span];
  };
  const [m0, m1] = [slope(line[i - 1], a), slope(b, line[j + 1])];
  const steps = Math.ceil(span / 0.25);
  const arc = [];
  for (let n = 0; n <= steps; n++) {
    const t = n / steps;
    const h = [(1 + 2 * t) * (1 - t) ** 2, t * (1 - t) ** 2, t * t * (3 - 2 * t), t * t * (t - 1)];
    arc.push([0, 1].map((k) => h[0] * a[k] + h[1] * m0[k] + h[2] * b[k] + h[3] * m1[k]));
  }
  return [...line.slice(0, i), ...arc, ...line.slice(j + 1)];
}

/** Abstand zum Uferpolygon, im See negativ. */
export function lakeDistance(ring, x, z) {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i];
    const [bx, bz] = ring[j];
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
    const vx = bx - ax;
    const vz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz || 1)));
    const [ox, oz] = [x - ax - vx * t, z - az - vz * t];
    best = Math.min(best, ox * ox + oz * oz);
  }
  return inside ? -Math.sqrt(best) : Math.sqrt(best);
}

/** Rundet die Ecken des grob gezeichneten Uferpolygons ab. */
function roundRing(ring) {
  let out = ring;
  for (let pass = 0; pass < 2; pass++) {
    out = out.flatMap((a, i) => {
      const b = out[(i + 1) % out.length];
      return [0.25, 0.75].map((t) => /** @type {[number, number]} */ ([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]));
    });
  }
  return out;
}

/** Nächster Punkt auf einer Punktfolge samt Lauflänge, Richtung und Breite. */
function project(points, x, z) {
  let best = null;
  let along = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1e-6;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (len * len)));
    const dist = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
    if (!best || dist < best.dist) best = { dist, along: along + len * t };
    along += len;
  }
  return { ...best, total: along };
}

/** Punkt bei Lauflänge `at`, um `offset(halbe Breite)` quer versetzt. */
function pointAt(points, at, offset) {
  let along = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1e-6;
    if (along + len >= at || i === points.length - 2) {
      const t = Math.max(0, Math.min(1, (at - along) / len));
      // Richtung über die Nachbarn gemittelt, damit der versetzte Lauf nicht knickt
      const p = points[Math.max(0, i - 1)];
      const q = points[Math.min(points.length - 1, i + 2)];
      const run = Math.hypot(q.x - p.x, q.z - p.z) || 1e-6;
      const tx = (q.x - p.x) / run;
      const tz = (q.z - p.z) / run;
      const off = offset(a.halfW + (b.halfW - a.halfW) * t);
      return { x: a.x + (b.x - a.x) * t - tz * off, z: a.z + (b.z - a.z) * t + tx * off, tx, tz };
    }
    along += len;
  }
  return null;
}

/** So weit vor der Mündung beginnt ein Zufluss, in die Strömung des Hauptflusses einzubiegen. */
const TURN = 2;
/** So weit unterhalb trifft er ihn, und so lang bleibt sein Wasser dort als Fahne sichtbar. */
const DRIFT = 1.1;
const PLUME = 2.6;

/**
 * Lässt einen Zufluss (oder rückwärts gelesen einen Abzweig) schräg in Fließrichtung einmünden,
 * statt quer auf den Hauptfluss zu stoßen.
 * @param {number[][]} line endet am Hauptfluss
 * @param {Array<{ x: number, z: number, halfW: number }>} parent in Leserichtung der Linie
 * @returns {{ line: number[][], merge: number }} `merge`: ab diesem Punkt liegt der Lauf im Hauptfluss
 */
function sweepInto(line, parent, halfW, plume) {
  const end = line[line.length - 1];
  const hit = project(parent, end[0], end[1]);
  let back = line.length - 1;
  for (let run = 0; back > 1 && run < TURN; back--) {
    run += Math.hypot(line[back][0] - line[back - 1][0], line[back][1] - line[back - 1][1]);
  }
  const [qx, qz] = line[back];
  const from = line[back - 1];
  const len = Math.hypot(qx - from[0], qz - from[1]) || 1;
  const foot = pointAt(parent, project(parent, qx, qz).along, () => 0);
  const side = Math.sign((qx - foot.x) * -foot.tz + (qz - foot.z) * foot.tx) || 1;
  const offset = (w) => side * Math.max(w * 0.3, w - halfW * 1.15);
  const at = Math.min(hit.total - 0.3, hit.along + DRIFT);
  const to = pointAt(parent, at, offset);
  const reach = Math.hypot(to.x - qx, to.z - qz);
  const c1 = [qx + ((qx - from[0]) / len) * reach * 0.4, qz + ((qz - from[1]) / len) * reach * 0.4];
  const c2 = [to.x - to.tx * reach * 0.45, to.z - to.tz * reach * 0.45];
  const out = line.slice(0, back);
  const steps = Math.max(6, Math.ceil(reach / 0.12));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const k = 1 - t;
    out.push([[qx, c1[0], c2[0], to.x], [qz, c1[1], c2[1], to.z]].map((v) =>
      k * k * k * v[0] + 3 * k * k * t * v[1] + 3 * k * t * t * v[2] + t * t * t * v[3]));
  }
  const merge = out.length - 1;
  for (let d = 0.12; d <= plume && at + d < hit.total - 0.1; d += 0.12) {
    const p = pointAt(parent, at + d, offset);
    out.push([p.x, p.z]);
  }
  return { line: out, merge };
}

export function lakeShapes() {
  return LAKES.map((lake) => {
    let ring = lake.pts.map(([lon, lat]) => geoToWorld(lon, lat));
    const place = LAKE_PLACE[lake.id];
    if (place) {
      const mid = [0, 1].map((k) => (Math.min(...ring.map((p) => p[k])) + Math.max(...ring.map((p) => p[k]))) / 2);
      ring = ring.map(([x, z]) => /** @type {[number, number]} */ ([
        mid[0] + (x - mid[0]) * place.scale + place.dx,
        mid[1] + (z - mid[1]) * place.scale + place.dz,
      ]));
    }
    ring = roundRing(ring);
    const xs = ring.map((p) => p[0]);
    const zs = ring.map((p) => p[1]);
    return { id: lake.id, ring, box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] };
  });
}

/**
 * Flüsse im Format, das RiverTerrain und RiverRenderer erwarten.
 * @param {import('./mapGrid.js').MapGrid} grid
 */
export function riverCourses(grid) {
  const towns = grid.getAllCities();
  const roads = PASS_ROADS.flat().map(([c, r]) => [c - grid.originX + 0.5, r - grid.originZ + 0.5]);
  const coast = (x, z) => grid.getCellAtWorld(x, z)?.coastDistance ?? -9;

  /** Meer, das mit der offenen See zusammenhängt (kleine Lagunen im Flusslauf zählen nicht). */
  const openSea = (x, z) => {
    if (coast(x, z) > 0) return false;
    const seen = new Set();
    const todo = [[Math.floor(x + grid.originX), Math.floor(z + grid.originZ)]];
    while (todo.length && seen.size < 200) {
      const [c, r] = todo.pop();
      if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows) continue;
      const key = grid.index(c, r);
      if (seen.has(key) || grid.coastDistance[key] > 0) continue;
      seen.add(key);
      todo.push([c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]);
    }
    return seen.size >= 200;
  };

  /** Städte und Passwege bleiben trocken. */
  const push = ([x, z]) => {
    for (const [list, keep] of [[towns, 1.6], [roads, 0.6]]) {
      for (const o of list) {
        const ox = o.x ?? o[0];
        const oz = o.z ?? o[1];
        const d = Math.hypot(x - ox, z - oz);
        if (d < keep && d > 1e-3) {
          x = ox + ((x - ox) / d) * keep;
          z = oz + ((z - oz) / d) * keep;
        }
      }
    }
    return [x, z];
  };
  /** Ecken runden, schlängeln, ausweichen und noch einmal glätten, damit keine Haken entstehen. */
  const dodge = (line, seed) => relax(meander(relax(line.map(push), 22), seed).map(push), 5);

  const done = new Map();
  const nearest = (points, [x, z]) => {
    let best = points[0];
    let dist = Infinity;
    for (const p of points) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < dist) [dist, best] = [d, p];
    }
    return { point: best, dist };
  };

  /** Kommt der Fluss von außerhalb der Karte, beginnt er genau am Kartenrand. */
  const clip = (line) => {
    const i = line.findIndex((p) => grid.edgeDistance(p[0], p[1]) > 0);
    if (i < 1) return line;
    const [a, b] = [line[i - 1], line[i]];
    const [da, db] = [a, b].map((p) => grid.edgeDistance(p[0], p[1]));
    const t = da / (da - db);
    return [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], ...line.slice(i)];
  };

  const add = (id, w0, w1, line, parentId, fork) => {
    const length = line.length;
    line = clip(line);
    const fromEdge = line.length < length || grid.edgeDistance(line[0][0], line[0][1]) < 0.05;
    let startJunction = null;
    let endJunction = null;
    let merge = Infinity;
    let leave = -1;
    if (fork) {
      const parent = done.get(fork).splinePoints;
      const { point } = nearest(parent, line[0]);
      line[0] = [point.x, point.z];
      const swept = sweepInto([...line].reverse(), [...parent].reverse(), w0 * 0.45, 0.6);
      line = swept.line.reverse();
      leave = line.length - 1 - swept.merge;
      startJunction = { x: point.x, z: point.z, y: 0, parentId: fork };
    }
    if (parentId) {
      const parent = done.get(parentId).splinePoints;
      // Beim ersten Kontakt münden, sonst an die nächste Stelle anschließen
      const hit = line.findIndex((p) => nearest(parent, p).dist < 0.3);
      if (hit > 0) line.length = hit + 1;
      let { point } = nearest(parent, line[line.length - 1]);
      line[line.length - 1] = [point.x, point.z];
      if (parent.indexOf(point) > 0) {
        ({ line, merge } = sweepInto(line, parent, w1 * 0.45, PLUME));
        ({ point } = nearest(parent, line[merge]));
      }
      endJunction = { x: point.x, z: point.z, y: 0, parentId };
    } else {
      // Mündung an die Spielküste anpassen: kürzen oder geradeaus verlängern
      const sea = line.findIndex((p) => coast(p[0], p[1]) < -1.2);
      if (sea > 1) line.length = sea + 1;
      else {
        const [a, b] = [line[Math.max(0, line.length - 4)], line[line.length - 1]];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        let [x, z] = b;
        for (let s = 0; s < 14 && coast(x, z) > -1.2; s++) {
          x += ((b[0] - a[0]) / len) * 0.4;
          z += ((b[1] - a[1]) / len) * 0.4;
          line.push([x, z]);
        }
      }
      // Schmale Bucht: Läuft der Fluss vom offenen Meer wieder an Land, endet er schon in der Bucht
      const bay = line.findIndex((p) => openSea(p[0], p[1]));
      const shore = bay < 0 ? -1 : line.findIndex((p, i) => i > bay && coast(p[0], p[1]) > 0);
      if (shore > 0) line.length = Math.min(shore, bay + 4);
    }
    const fromLake = lakeShapes().some((l) => lakeDistance(l.ring, line[0][0], line[0][1]) < LAKE_GROW);
    // Echte Quellen beginnen schmaler; was von außerhalb oder aus einem See kommt, ist schon breit
    if (!fork && !fromEdge && !fromLake) w0 *= 0.65;
    let total = 0;
    const along = line.map((p, i) => (total += i ? Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) : 0));
    // Uferlinie am Ende des Laufs: dorthin öffnet sich die Mündung wie ein Trichter
    let shore = -1;
    if (!parentId) {
      for (let i = line.length - 1; i >= 0 && coast(line[i][0], line[i][1]) <= 0; i--) shore = i;
    }
    const splinePoints = line.map(([x, z], i) => {
      const p = along[i] / (total || 1);
      // Abflüsse aus Seen und Flüsse vom Kartenrand beginnen in voller Breite, sonst klafft eine Lücke
      const taper = startJunction || fromLake || fromEdge ? 1 : Math.min(1, along[i] / 1.4);
      let flare = 1;
      // Trichter: Die Mündung öffnet sich zum Hauptfluss hin
      if (merge < Infinity) flare = 1 + 0.45 * Math.max(0, 1 - Math.abs(along[merge] - 0.5 - along[i]) / 1.1);
      const rest = total - along[Math.min(merge, line.length - 1)] || 1;
      let halfW = (w0 + (w1 - w0) * p ** 1.15) * 0.45 * taper * flare;
      // Mal schmaler, mal breiter; zum Meer hin höchstens 0,3 Einheiten je Seite zusätzlich
      halfW *= 1 + 0.34 * wobble(line.length + 0.5, along[i] / 1.3) + 0.14 * wobble(line.length + 9.5, along[i] / 0.5);
      if (shore >= 0) {
        const near = Math.max(0, Math.min(1, 1 - (along[shore] - along[i]) / 3.2));
        halfW += Math.min(0.45, halfW * 2.2) * near * near;
      }
      // Krümmung -1..1 (Vorzeichen: Innenseite der Kurve), dort liegen die Kiesbänke
      const [a, b] = [line[Math.max(0, i - 3)], line[Math.min(line.length - 1, i + 3)]];
      const [ux, uz, vx, vz] = [x - a[0], z - a[1], b[0] - x, b[1] - z];
      const run = Math.hypot(ux, uz) + Math.hypot(vx, vz) || 1;
      const bend = Math.max(-1, Math.min(1, (Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz) / run) * 3.6));
      return {
        x,
        z,
        bend,
        progress: p,
        halfW,
        /** Lauf im Bett des Hauptflusses, dort gräbt er kein eigenes */
        inside: i > merge || i < leave,
        /** 0 bis zur Einmündung, dann bis 1 am Ende der Fahne */
        plume: i > merge ? (along[i] - along[merge]) / rest : 0,
        /** Nähe zur Einmündung: 0 weit oben, 1 ab der Mündung */
        mouth: merge < Infinity ? Math.max(0, 1 - Math.max(0, along[merge] - along[i]) / 1.6) : 0,
      };
    });
    done.set(id, { id, kind: parentId ? 'tributary' : fork ? 'delta' : 'main', splinePoints, startJunction, endJunction });
  };

  // Der Mincio entspringt am Südende des (verschobenen) Gardasees
  const garda = lakeShapes().find((l) => l.id === 'garda').ring;
  const outlet = garda.reduce((a, b) => (b[1] > a[1] ? b : a));

  [...RIVER_COURSES, ...FRONTIER_RIVERS].forEach((river, seed) => {
    if (SKIPPED.has(river.id)) return;
    let points = river.pts.map(([lon, lat]) => geoToWorld(lon, lat));
    if (river.id === 'mincio') points = [[outlet[0], outlet[1] - 0.2], ...points];
    let line = dodge(course(points, seed), seed);
    if (river.id === 'tiber') {
      const [, joinZ] = geoToWorld(TIBER_JOIN[0], TIBER_JOIN[1]);
      const lower = grid.getRiverById('tiber').splinePoints.filter((p) => p.z > joinZ);
      line = line.slice(0, Math.max(1, line.findIndex((p) => p[1] > joinZ - 0.8)));
      line.push(...lower.map((p) => /** @type {[number, number]} */ ([p.x, p.z])));
    }
    if (KINKS[river.id]) line = straighten(line, KINKS[river.id]);
    // Ein Oberlauf, der einen Passweg kreuzt, beginnt erst darunter: die Pässe bleiben trocken
    let cut = 0;
    line.forEach(([x, z], i) => {
      if (i < line.length * 0.45 && roads.some(([rx, rz]) => Math.hypot(x - rx, z - rz) < 0.55)) cut = i + 2;
    });
    line = line.slice(cut);
    const [w0, w1] = MAJOR[river.id] ?? [MINOR_SOURCE, Math.min(MINOR_MOUTH, river.w[1] * 1.3)];
    // Flüsse wachsen stromab sichtbar: oben schmaler, unten etwas breiter
    add(river.id, w0, w1 * 1.08, line, river.parent, river.fork ?? null);
  });
  DELTA.forEach(([id, pts], n) => {
    add(id, 0.36, 0.3, course(pts.map(([lon, lat]) => geoToWorld(lon, lat)), 90 + n), null, 'po');
  });
  // Mündet ein Zufluss an der Quelle ein (Dora Riparia in den Po), läuft der Fluss so breit weiter
  for (const { endJunction, splinePoints } of done.values()) {
    if (!endJunction) continue;
    const parent = done.get(endJunction.parentId).splinePoints;
    const at = parent.indexOf(nearest(parent, [endJunction.x, endJunction.z]).point);
    if (at > 4) continue;
    endJunction.head = at === 0;
    const width = splinePoints[splinePoints.length - 1].halfW;
    // Nur das gezeichnete Wasser: Tal und Ufer (und damit die Passwege daneben) bleiben, wie sie sind
    for (let i = at; i < parent.length; i++) parent[i].drawW = Math.max(parent[i].halfW, width);
  }
  return [...done.values()];
}
