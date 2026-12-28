// @ts-check

import { LAKE_GROW, lakeDistance, lakeShapes, riverCourses } from './waterCourses.js';

/** Übergangsbreite von der Uferböschung ins umliegende Gelände. */
const BLEND = 0.9;
const LIP = 0.07;
/** Wassertiefe an der Uferkante: So läuft das Wasser aus, bevor es das Gelände schneidet. */
const SILL = 0.05;
const BIN = 1;
/** So weit formt ein Fluss sein Tal ins Gebirge. */
const VALLEY = 3;
/** Steiler fällt kein Fluss: Statt über eine Stufe zu stürzen, gräbt er sich oberhalb tiefer ein. */
const MAX_FALL = 0.6;
/** Eine Quelle rückt höchstens um diesen Anteil des Laufs talwärts. */
const SOURCE_TRIM = 0.3;

export function smoothstep(t) {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/** Weiches Rauschen 0..1: Buchten, Sandbänke und bewachsene Ufer im Wechsel. */
export function shoreNoise(x, z) {
  const hash = (a, b) => {
    const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const u = smoothstep(x - xi);
  const v = smoothstep(z - zi);
  const top = hash(xi, zi) + (hash(xi + 1, zi) - hash(xi, zi)) * u;
  const low = hash(xi, zi + 1) + (hash(xi + 1, zi + 1) - hash(xi, zi + 1)) * u;
  return top + (low - top) * v;
}

/**
 * Rein optische Flusstäler: leitet aus den 2D-Splines den sichtbaren Wasserspiegel ab und
 * formt Bett, Böschung und Übergang ins Gelände. Liest MapGrid nur und verändert es nicht.
 */
export class RiverTerrain {
  /**
   * @param {import('./mapGrid.js').MapGrid} grid
   * @param {(x: number, z: number) => number} [heightAt] sichtbare Höhe ohne Flüsse
   * @param {(x: number, z: number) => number} [guard] 0, wo kein Tal eingeschnitten werden darf
   */
  constructor(grid, heightAt = (x, z) => grid.getTerrainHeight(x, z), guard = () => 1) {
    this._grid = grid;
    this._heightAt = heightAt;
    this._guard = guard;
    /** @type {Map<string, { river: any, samples: Array<any> }>} */
    this.profiles = new Map();
    /** @type {Map<number, Array<{ a: any, b: any }>>} */
    this._bins = new Map();
    this._valleyBins = new Map();
    /** Seen liegen auf dem tiefsten Fünftel ihres Ufers */
    this.lakes = lakeShapes().map((lake) => {
      const shore = lake.ring.map(([x, z]) => heightAt(x, z)).sort((a, b) => a - b);
      return { ...lake, level: Math.max(grid.waterSurfaceY + 0.06, shore[Math.floor(shore.length * 0.2)] - 0.04) };
    });

    // Reihenfolge aus riverCourses: Elternflüsse zuerst, damit Zuflüsse deren Wasserspiegel treffen
    const courses = riverCourses(grid);
    for (const river of courses) {
      let samples = this._buildProfile(river);
      const cut = this._sourceCut(river, samples, courses);
      if (cut > 0) {
        this._trimSource(river, cut);
        samples = this._buildProfile(river);
      }
      this.profiles.set(river.id, { river, samples });
      this._binSegments(samples);
    }
  }

  /** See an (x, z) samt Abstand zum (verbreiterten) Ufer, sonst null. */
  _lake(x, z, reach) {
    for (const lake of this.lakes) {
      const [x0, z0, x1, z1] = lake.box;
      const r = reach + LAKE_GROW;
      if (x < x0 - r || x > x1 + r || z < z0 - r || z > z1 + r) continue;
      const edge = lakeDistance(lake.ring, x, z) - LAKE_GROW;
      if (edge < reach) return { lake, edge };
    }
    return null;
  }

  _key(x, z) {
    return Math.floor(x / BIN + 500) * 1000 + Math.floor(z / BIN + 500);
  }

  _parentY(junction) {
    const parent = this.profiles.get(junction.parentId);
    if (!parent) return junction.y;
    let best = parent.samples[0];
    let dist = Infinity;
    for (const s of parent.samples) {
      const d = Math.hypot(s.x - junction.x, s.z - junction.z);
      if (d < dist) {
        dist = d;
        best = s;
      }
    }
    return best.y;
  }

  /**
   * Erster Punkt, an dem der Fluss in einer Senke liegt statt am Steilhang zu hängen.
   * Quellen aus Seen, Abzweige und alles unterhalb eines Zuflusses bleiben, wo sie sind.
   */
  _sourceCut(river, samples, courses) {
    if (river.startJunction || samples[0].lake || samples[0].drawW > 0.004) return 0;
    let last = samples.findIndex((s) => s.along > samples[samples.length - 1].along * SOURCE_TRIM);
    for (const { startJunction, endJunction } of courses) {
      for (const j of [startJunction, endJunction]) {
        if (j?.parentId !== river.id) continue;
        const at = samples.findIndex((s) => Math.hypot(s.x - j.x, s.z - j.z) < 0.01);
        if (at >= 0) last = Math.min(last, at - 12);
      }
    }
    for (let i = 0; i < last; i++) {
      const s = samples[i];
      const low = Math.min(
        this._heightAt(s.x - s.tz, s.z + s.tx),
        this._heightAt(s.x + s.tz, s.z - s.tx)
      );
      const next = samples[i + 3];
      const cutIn = this._heightAt(s.x, s.z) - s.y;
      const fall = (this._heightAt(s.x, s.z) - this._heightAt(next.x, next.z)) / (next.along - s.along || 1);
      if (low > s.y - 0.1 && cutIn < 0.6 && fall < MAX_FALL) return i;
    }
    return Math.max(0, last);
  }

  /** Lässt den Fluss erst bei Punkt `cut` beginnen, wieder als Rinnsal. */
  _trimSource(river, cut) {
    const pts = river.splinePoints.slice(cut);
    let along = 0;
    river.splinePoints = pts.map((p, i) => {
      if (i) along += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
      return { ...p, halfW: p.halfW * Math.min(1, along / 1.4) };
    });
  }

  _buildProfile(river) {
    const grid = this._grid;
    const pts = river.splinePoints;
    const n = pts.length;
    const sea = grid.waterSurfaceY + 0.004;
    let floor = river.endJunction ? this._parentY(river.endJunction) : sea;
    const samples = [];
    let along = 0;

    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(n - 1, i + 1)];
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const tx = (b.x - a.x) / len;
      const tz = (b.z - a.z) / len;
      if (i > 0) along += Math.hypot(p.x - a.x, p.z - a.z);
      const bankW = Math.max(0.16, Math.min(0.28, p.halfW * 0.6));
      const reach = p.halfW + bankW;
      // Tiefster Punkt des Querschnitts: so liegt das Wasser nie höher als eines der Ufer
      const low = Math.min(
        this._heightAt(p.x, p.z),
        this._heightAt(p.x - tz * reach, p.z + tx * reach),
        this._heightAt(p.x + tz * reach, p.z - tx * reach)
      );
      samples.push({ x: p.x, z: p.z, y: Math.max(floor, low - 0.05), halfW: p.halfW, drawW: p.drawW ?? p.halfW, bankW, tx, tz, along, inside: p.inside, bend: p.bend ?? 0, plume: p.plume ?? 0, mouth: p.mouth ?? 0 });
    }

    if (river.startJunction) samples[0].y = Math.max(floor, this._parentY(river.startJunction));
    if (river.endJunction) samples[n - 1].y = floor;
    for (let i = 1; i < n; i++) samples[i].y = Math.min(samples[i].y, samples[i - 1].y);
    // Stufen glätten; der gleitende Mittelwert erhält das monotone Gefälle
    for (let pass = 0; pass < 6; pass++) {
      let prev = samples[0].y;
      for (let i = 1; i < n - 1; i++) {
        const cur = samples[i].y;
        samples[i].y = (prev + cur * 2 + samples[i + 1].y) / 4;
        prev = cur;
      }
    }
    // Durch Seen: oberhalb nie tiefer, darin eben, unterhalb nie höher als der Seespiegel
    const inside = samples.map((s) => this._lake(s.x, s.z, 0.05)?.lake);
    for (let i = 0; i < n; i++) {
      const lake = inside[i];
      if (!lake) continue;
      for (let k = 0; k < i; k++) samples[k].y = Math.max(samples[k].y, lake.level);
      for (let k = i; k < n; k++) samples[k].y = Math.max(floor, Math.min(samples[k].y, lake.level));
      samples[i].lake = true;
    }
    for (let i = n - 2; i >= 0; i--) {
      const run = samples[i + 1].along - samples[i].along;
      samples[i].y = Math.min(samples[i].y, samples[i + 1].y + run * MAX_FALL);
    }
    // Im Bett des Hauptflusses gilt dessen Wasserspiegel
    for (const s of samples) {
      if (s.inside) s.y = this._parentY({ parentId: (river.endJunction ?? river.startJunction).parentId, x: s.x, z: s.z, y: s.y });
    }
    return samples;
  }

  _binSegments(samples) {
    for (let i = 0; i < samples.length - 1; i++) {
      const seg = { a: samples[i], b: samples[i + 1] };
      if (seg.a.inside || seg.b.inside) continue;
      const w = Math.max(seg.a.halfW + seg.a.bankW, seg.b.halfW + seg.b.bankW);
      this._bin(this._bins, seg, w + BLEND);
      this._bin(this._valleyBins, seg, w + VALLEY);
    }
  }

  _bin(bins, seg, r) {
    const x0 = Math.floor((Math.min(seg.a.x, seg.b.x) - r) / BIN);
    const x1 = Math.floor((Math.max(seg.a.x, seg.b.x) + r) / BIN);
    const z0 = Math.floor((Math.min(seg.a.z, seg.b.z) - r) / BIN);
    const z1 = Math.floor((Math.max(seg.a.z, seg.b.z) + r) / BIN);
    for (let bx = x0; bx <= x1; bx++) {
      for (let bz = z0; bz <= z1; bz++) {
        const key = this._key((bx + 0.5) * BIN, (bz + 0.5) * BIN);
        const list = bins.get(key);
        if (list) list.push(seg);
        else bins.set(key, [seg]);
      }
    }
  }

  /**
   * Weites Tal um Flüsse und Seen: begrenzt, wie steil das Gelände daneben ansteigt.
   * @returns {number} neue Höhe, nie höher als `h`
   */
  valley(x, z, h) {
    let cap = Infinity;
    let dist = VALLEY;
    for (const { a, b } of this._valleyBins.get(this._key(x, z)) || []) {
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      const d = Math.max(0, Math.hypot(x - a.x - dx * t, z - a.z - dz * t) - a.drawW - 0.15);
      const top = a.y + (b.y - a.y) * t + 0.14 + d * 0.62 + d * d * 0.16;
      if (top < cap) [cap, dist] = [top, d];
    }
    const lake = this._lake(x, z, VALLEY);
    if (lake) {
      const d = Math.max(0, lake.edge);
      const top = lake.lake.level + 0.08 + d * 0.62 + d * d * 0.16;
      if (top < cap) [cap, dist] = [top, d];
    }
    if (h <= cap) return h;
    return h + (cap - h) * (1 - smoothstep((dist - 1.4) / 1.4)) * this._guard(x, z);
  }

  /** Kann das Rechteck von einem Flusstal berührt werden? */
  touches(minX, minZ, maxX, maxZ) {
    for (let bx = Math.floor(minX / BIN); bx <= Math.floor(maxX / BIN); bx++) {
      for (let bz = Math.floor(minZ / BIN); bz <= Math.floor(maxZ / BIN); bz++) {
        if (this._bins.has(this._key((bx + 0.5) * BIN, (bz + 0.5) * BIN))) return true;
      }
    }
    // So weit, wie query() die Seeufer formt; sonst reißen am Rand Spalten auf
    const r = 0.3 + BLEND + LAKE_GROW;
    return this.lakes.some(({ box: [x0, z0, x1, z1] }) =>
      maxX > x0 - r && minX < x1 + r && maxZ > z0 - r && minZ < z1 + r);
  }

  /**
   * Maßgeblicher Fluss an (x, z). `edge` ist der Abstand zur Wasserkante (negativ = im Wasser).
   * @returns {{ edge: number, dist: number, y: number, halfW: number, bankW: number, strength: number } | null}
   */
  query(x, z) {
    const river = this._queryRiver(x, z);
    const found = this._lake(x, z, 0.3 + BLEND);
    if (!found || (river && river.edge < found.edge)) return river;
    // Kleine Buchten: Das Ufer rückt nur nach innen, begehbare Felder bleiben trocken
    found.edge += shoreNoise(x * 2.6, z * 2.6) * 0.07;
    return { edge: found.edge, dist: 0, halfW: 1, bankW: 0.3, y: found.lake.level, strength: 1, lake: true };
  }

  _queryRiver(x, z) {
    const list = this._bins.get(this._key(x, z));
    if (!list) return null;
    // Läuft beim Laden millionenfach: erst den nächsten Abschnitt suchen, dann ein Ergebnis anlegen
    let edge = Infinity;
    let at = 0;
    let hit = null;
    for (const segment of list) {
      const { a, b } = segment;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      const ox = x - a.x - dx * t;
      const oz = z - a.z - dz * t;
      const e = Math.sqrt(ox * ox + oz * oz) - a.halfW - (b.halfW - a.halfW) * t;
      if (e >= edge) continue;
      edge = e;
      at = t;
      hit = segment;
    }
    if (!hit) return null;
    const { a, b } = hit;
    const bankW = a.bankW + (b.bankW - a.bankW) * at;
    if (edge >= bankW + BLEND) return null;
    const halfW = a.halfW + (b.halfW - a.halfW) * at;
    // Ausgefranste Uferlinie: kleine Buchten und Vorsprünge statt paralleler Kanten
    edge += (shoreNoise(x * 1.9 + 5, z * 1.9) - 0.5) * Math.min(0.15, halfW * 0.7);
    // Kiesbank in der Innenkurve: dort weicht das Wasser zurück
    const side = Math.sign((z - a.z) * (b.x - a.x) - (x - a.x) * (b.z - a.z));
    const bar = Math.max(0, (a.bend + (b.bend - a.bend) * at) * side);
    edge += bar * Math.min(0.13, halfW * 0.9);
    return { bar, edge, dist: Math.max(0, edge + halfW), halfW, y: a.y + (b.y - a.y) * at, bankW, strength: smoothstep(halfW / 0.09) };
  }

  /** Anteil des Flusstals an der Oberfläche; läuft unter dem Meeresspiegel aus. */
  influence(q, base) {
    return q.strength * smoothstep((base - this._grid.waterSurfaceY + 0.3) / 0.3);
  }

  /**
   * Das Geländenetz ist gröber als die schmalen Flüsse: Wo es im Lauf noch über den Wasserspiegel
   * ragt, werden die Ecken des betroffenen Dreiecks gesenkt, damit kein Fluss zerstückelt wird.
   * @param {number[]} positions nicht-indizierte Dreiecke, wird geändert
   * @param {(x: number, z: number) => boolean} keep Ecken, die stehen bleiben (Passwege)
   */
  openChannels(positions, keep) {
    const cell = 0.5;
    const tris = new Map();
    const corners = new Map();
    const vertexKey = (i) => Math.round(positions[i] * 100) * 100000 + Math.round(positions[i + 2] * 100);
    const cellKey = (c, r) => c * 100000 + r;
    for (let i = 0; i < positions.length; i += 9) {
      const xs = [positions[i], positions[i + 3], positions[i + 6]];
      const zs = [positions[i + 2], positions[i + 5], positions[i + 8]];
      if (!this.touches(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs))) continue;
      for (let c = Math.floor(Math.min(...xs) / cell); c <= Math.floor(Math.max(...xs) / cell); c++) {
        for (let r = Math.floor(Math.min(...zs) / cell); r <= Math.floor(Math.max(...zs) / cell); r++) {
          const list = tris.get(cellKey(c, r));
          if (list) list.push(i);
          else tris.set(cellKey(c, r), [i]);
        }
      }
    }
    // Gleiche Ecken benachbarter Dreiecke wandern gemeinsam, sonst klaffen Spalten
    for (let i = 0; i < positions.length; i += 3) {
      const list = corners.get(vertexKey(i));
      if (list) list.push(i);
      else corners.set(vertexKey(i), [i]);
    }
    // Ecke mitten auf der Kante eines ungeteilten Nachbarn: sie muss auf dieser Kante bleiben
    const ties = new Map();
    for (let i = 0; i < positions.length; i += 9) {
      for (let e = 0; e < 3; e++) {
        const a = i + e * 3;
        const b = i + ((e + 1) % 3) * 3;
        const mid = Math.round((positions[a] + positions[b]) * 50) * 100000
          + Math.round((positions[a + 2] + positions[b + 2]) * 50);
        if (corners.has(mid)) ties.set(mid, [a, b]);
      }
    }
    const lower = (i, y) => {
      const key = vertexKey(i);
      if (positions[i + 1] <= y || keep(positions[i], positions[i + 2])) return;
      for (const j of corners.get(key)) positions[j + 1] = y;
      for (const end of ties.get(key) || []) lower(end, y);
    };
    const sea = this._grid.waterSurfaceY;
    const dig = (x, z, y) => {
      for (const i of tris.get(cellKey(Math.floor(x / cell), Math.floor(z / cell))) || []) {
        const ax = positions[i] - positions[i + 6];
        const az = positions[i + 2] - positions[i + 8];
        const bx = positions[i + 3] - positions[i + 6];
        const bz = positions[i + 5] - positions[i + 8];
        const det = ax * bz - bx * az;
        if (Math.abs(det) < 1e-12) continue;
        const px = x - positions[i + 6];
        const pz = z - positions[i + 8];
        const u = (px * bz - bx * pz) / det;
        const v = (ax * pz - px * az) / det;
        if (u < -1e-5 || v < -1e-5 || u + v > 1 + 1e-5) continue;
        const h = u * positions[i + 1] + v * positions[i + 4] + (1 - u - v) * positions[i + 7];
        if (h <= sea || h <= y - 0.02) return;
        for (let k = i; k < i + 9; k += 3) lower(k, y - 0.04);
        return;
      }
    };
    for (const { samples } of this.profiles.values()) {
      for (let n = 0; n < samples.length - 1; n++) {
        const a = samples[n];
        const b = samples[n + 1];
        const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.06) || 1;
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const halfW = a.drawW + (b.drawW - a.drawW) * t;
          if (halfW < 0.012) continue;
          const x = a.x + (b.x - a.x) * t;
          const z = a.z + (b.z - a.z) * t;
          const y = a.y + (b.y - a.y) * t;
          for (const u of [-0.6, 0, 0.6]) dig(x - a.tz * halfW * u, z + a.tx * halfW * u, y);
        }
      }
    }
    // Spalten schließen (die Enden zuerst, falls sie selbst auf einer Kante liegen)
    for (let pass = 0; pass < 3; pass++) {
      for (const [key, [a, b]] of ties) {
        const y = (positions[a + 1] + positions[b + 1]) / 2;
        for (const j of corners.get(key)) positions[j + 1] = y;
      }
    }
  }

  /** Sichtbare Geländehöhe an (x, z) bei ursprünglicher Höhe `base`. */
  shape(x, z, base) {
    const q = this.query(x, z);
    if (!q) return base;
    let h;
    if (q.edge < 0) {
      // Seen bleiben flach, damit Truppen darin nicht versinken
      const t = q.lake ? smoothstep(1 + q.edge / 0.2) : q.dist / q.halfW;
      h = q.y - SILL - 0.12 * (1 - t * t);
    } else if (q.edge < q.bankW) {
      h = q.y - SILL + (LIP + SILL) * (q.edge / q.bankW);
    } else {
      h = q.y + LIP + (base - q.y - LIP) * smoothstep((q.edge - q.bankW) / BLEND);
    }
    // Im Meer nichts aufschütten, sonst entstünden Dämme vor der Mündung
    if (h > base) h = base + (h - base) * smoothstep((base - this._grid.waterSurfaceY + 0.02) / 0.16);
    return base + (h - base) * this.influence(q, base);
  }
}

/** Exakte Höhenabfrage auf dem sichtbaren, facettierten Terrain-Mesh (Dreiecke in Kacheln sortiert). */
export class TerrainSurface {
  /**
   * @param {ArrayLike<number>} positions nicht-indizierte Dreiecke
   * @param {import('./mapGrid.js').MapGrid} grid
   */
  constructor(positions, grid) {
    this._pos = positions;
    this._grid = grid;
    /** @type {Array<number[] | undefined>} */
    this._bins = new Array(grid.cols * grid.rows);
    this._minY = Infinity;
    this._maxY = -Infinity;
    for (let i = 1; i < positions.length; i += 3) {
      if (positions[i] < this._minY) this._minY = positions[i];
      if (positions[i] > this._maxY) this._maxY = positions[i];
    }
    for (let i = 0; i < positions.length; i += 9) {
      const c0 = this._col(Math.min(positions[i], positions[i + 3], positions[i + 6]));
      const c1 = this._col(Math.max(positions[i], positions[i + 3], positions[i + 6]));
      const r0 = this._row(Math.min(positions[i + 2], positions[i + 5], positions[i + 8]));
      const r1 = this._row(Math.max(positions[i + 2], positions[i + 5], positions[i + 8]));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          (this._bins[r * grid.cols + c] ||= []).push(i);
        }
      }
    }
  }

  _col(x) {
    return Math.max(0, Math.min(this._grid.cols - 1, Math.floor((x + this._grid.originX) / this._grid.cellSize)));
  }

  _row(z) {
    return Math.max(0, Math.min(this._grid.rows - 1, Math.floor((z + this._grid.originZ) / this._grid.cellSize)));
  }

  /** Nächster Punkt innerhalb der Karte. */
  clampToMap(x, z) {
    const g = this._grid;
    return [
      Math.max(-g.originX, Math.min(g.worldWidth - g.originX, x)),
      Math.max(-g.originZ, Math.min(g.worldHeight - g.originZ, z)),
    ];
  }

  /**
   * Erster Treffer eines Strahls auf dem Gelände (nur Vorderseiten, wie der Mesh-Raycast).
   * Läuft die Kacheln entlang des Strahls ab und prüft nur deren Dreiecke statt aller.
   * @param {{ x: number, y: number, z: number }} o Ursprung
   * @param {{ x: number, y: number, z: number }} d Richtung (normiert)
   * @returns {number} Abstand entlang des Strahls, Infinity ohne Treffer
   */
  raycast(o, d) {
    const { cols, rows, cellSize, originX, originZ } = this._grid;
    // Strahl auf den Quader um das Gelände zuschneiden
    let enter = 0;
    let exit = Infinity;
    const clip = (from, dir, lo, hi) => {
      if (dir === 0) {
        if (from < lo || from > hi) exit = -1;
        return;
      }
      const a = (lo - from) / dir;
      const b = (hi - from) / dir;
      enter = Math.max(enter, Math.min(a, b));
      exit = Math.min(exit, Math.max(a, b));
    };
    clip(o.x, d.x, -originX - 0.01, cols * cellSize - originX + 0.01);
    clip(o.y, d.y, this._minY - 0.01, this._maxY + 0.01);
    clip(o.z, d.z, -originZ - 0.01, rows * cellSize - originZ + 0.01);
    if (enter > exit) return Infinity;

    let col = this._col(o.x + d.x * enter);
    let row = this._row(o.z + d.z * enter);
    const stepC = d.x > 0 ? 1 : -1;
    const stepR = d.z > 0 ? 1 : -1;
    const deltaC = d.x === 0 ? Infinity : cellSize / Math.abs(d.x);
    const deltaR = d.z === 0 ? Infinity : cellSize / Math.abs(d.z);
    let nextC = d.x === 0 ? Infinity : ((col + (stepC > 0 ? 1 : 0)) * cellSize - originX - o.x) / d.x;
    let nextR = d.z === 0 ? Infinity : ((row + (stepR > 0 ? 1 : 0)) * cellSize - originZ - o.z) / d.z;

    let best = Infinity;
    while (col >= 0 && col < cols && row >= 0 && row < rows) {
      const list = this._bins[row * cols + col];
      if (list) {
        for (const i of list) {
          const t = this._hit(i, o, d);
          if (t < best) best = t;
        }
      }
      const leave = Math.min(nextC, nextR);
      // Ein Treffer innerhalb dieser Kachel kann von späteren nicht unterboten werden
      if (best <= leave || leave > exit) break;
      if (nextC < nextR) {
        col += stepC;
        nextC += deltaC;
      } else {
        row += stepR;
        nextR += deltaR;
      }
    }
    return best;
  }

  /** Möller-Trumbore für das Dreieck ab Index `i`, Rückseiten zählen nicht. */
  _hit(i, o, d) {
    const p = this._pos;
    const e1x = p[i + 3] - p[i];
    const e1y = p[i + 4] - p[i + 1];
    const e1z = p[i + 5] - p[i + 2];
    const e2x = p[i + 6] - p[i];
    const e2y = p[i + 7] - p[i + 1];
    const e2z = p[i + 8] - p[i + 2];
    const hx = d.y * e2z - d.z * e2y;
    const hy = d.z * e2x - d.x * e2z;
    const hz = d.x * e2y - d.y * e2x;
    const det = e1x * hx + e1y * hy + e1z * hz;
    if (det <= 1e-12) return Infinity;
    const sx = o.x - p[i];
    const sy = o.y - p[i + 1];
    const sz = o.z - p[i + 2];
    const u = (sx * hx + sy * hy + sz * hz) / det;
    if (u < -1e-6 || u > 1 + 1e-6) return Infinity;
    const qx = sy * e1z - sz * e1y;
    const qy = sz * e1x - sx * e1z;
    const qz = sx * e1y - sy * e1x;
    const v = (d.x * qx + d.y * qy + d.z * qz) / det;
    if (v < -1e-6 || u + v > 1 + 1e-6) return Infinity;
    const t = (e2x * qx + e2y * qy + e2z * qz) / det;
    return t >= 0 ? t : Infinity;
  }

  /** Geländehöhe, mindestens der Meeresspiegel. */
  heightAt(x, z) {
    const p = this._pos;
    const list = this._bins[this._row(z) * this._grid.cols + this._col(x)];
    if (list) {
      for (const i of list) {
        const ax = p[i] - p[i + 6];
        const az = p[i + 2] - p[i + 8];
        const bx = p[i + 3] - p[i + 6];
        const bz = p[i + 5] - p[i + 8];
        const det = ax * bz - bx * az;
        if (Math.abs(det) < 1e-12) continue;
        const px = x - p[i + 6];
        const pz = z - p[i + 8];
        const u = (px * bz - bx * pz) / det;
        const v = (ax * pz - px * az) / det;
        if (u < -1e-5 || v < -1e-5 || u + v > 1 + 1e-5) continue;
        return Math.max(this._grid.waterSurfaceY, u * p[i + 1] + v * p[i + 4] + (1 - u - v) * p[i + 7]);
      }
    }
    return this._grid.getTerrainHeight(x, z);
  }
}
