// @ts-check

/**
 * Marschkolonne auf den Passwegen (reine Darstellung): Wo auf welchem Weg steht eine Truppe,
 * und wo liegt ein Punkt ein Stück davor oder dahinter. Ohne Objekte pro Bild.
 */

/** Nur im Gebirgsteil: so weit von beiden Weg-Enden entfernt (Welt-Einheiten). */
const END_MARGIN = 2.5;
/** Größter Abstand zum Weg, bei dem die Truppe noch als „im Pass“ gilt. */
const ON_ROAD = 0.6;

export class PassColumn {
  /** @param {ReadonlyArray<ReadonlyArray<[number, number]>>} roads Wege in Weltkoordinaten */
  constructor(roads) {
    this._roads = roads.map((points) => {
      const arc = new Float32Array(points.length);
      for (let i = 1; i < points.length; i++) {
        arc[i] = arc[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
      }
      return { points, arc };
    });
    /** Ergebnis von `point`: Ort und Laufrichtung des Weges. */
    this.spot = { x: 0, z: 0, tx: 0, tz: 1 };
  }

  /**
   * @param {{ road: number, s: number }} out erhält Weg und Wegstrecke, wenn die Truppe im Pass steht
   * @returns {boolean}
   */
  locate(x, z, out) {
    let best = ON_ROAD * ON_ROAD;
    let found = false;
    for (let r = 0; r < this._roads.length; r++) {
      const { points, arc } = this._roads[r];
      for (let i = 1; i < points.length; i++) {
        const ax = points[i - 1][0];
        const az = points[i - 1][1];
        const vx = points[i][0] - ax;
        const vz = points[i][1] - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz || 1)));
        const d = (ax + vx * t - x) ** 2 + (az + vz * t - z) ** 2;
        if (d >= best) continue;
        const s = arc[i - 1] + (arc[i] - arc[i - 1]) * t;
        if (s < END_MARGIN || s > arc[arc.length - 1] - END_MARGIN) continue;
        best = d;
        found = true;
        out.road = r;
        out.s = s;
      }
    }
    return found;
  }

  /** Punkt bei Wegstrecke `s`, um `side` quer zum Weg versetzt (Ergebnis in `spot`). */
  point(road, s, side) {
    const { points, arc } = this._roads[road];
    let lo = 1;
    let hi = points.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arc[mid] < s) lo = mid + 1;
      else hi = mid;
    }
    const a = points[lo - 1];
    const b = points[lo];
    const len = arc[lo] - arc[lo - 1] || 1;
    const t = Math.max(0, Math.min(1, (s - arc[lo - 1]) / len));
    const tx = (b[0] - a[0]) / len;
    const tz = (b[1] - a[1]) / len;
    const spot = this.spot;
    spot.x = a[0] + (b[0] - a[0]) * t - tz * side;
    spot.z = a[1] + (b[1] - a[1]) * t + tx * side;
    spot.tx = tx;
    spot.tz = tz;
    return spot;
  }
}
