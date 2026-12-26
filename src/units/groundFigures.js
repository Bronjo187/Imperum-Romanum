// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Bodenhaftung der Landtruppen: Jede Figur steht einzeln auf dem sichtbaren Gelände, die Beine
 * (Oberschenkel, Unterschenkel, Fuß) werden per Zwei-Knochen-IK an die Höhe unter den Füßen angepasst.
 * Reine Darstellung – die Spiellogik kennt nur die Truppenposition.
 *
 * Alle Maße sind Figuren-Einheiten (Hüfte bei 0.46), Blickrichtung +Z.
 */

/**
 * @typedef {object} Ground
 * @property {(x: number, z: number) => number} height sichtbare Geländehöhe (Welt)
 * @property {number} waterY Meeresspiegel (Welt)
 * @property {number} dt Spielzeit seit dem letzten Bild (0 in der Pause)
 * @property {Column | null} [column] Marschkolonne auf einem Passweg
 * @property {boolean} [flat] ebener Untergrund (Schiffsdeck): kein Gelände abtasten
 * @property {number} [deck] 0 = Formation an Land, 1 = Aufstellung auf dem Fährdeck
 */

/**
 * @typedef {object} Column
 * @property {import('./passColumn.js').PassColumn} path
 * @property {number} road
 * @property {number} s Wegstrecke der Truppenmitte
 * @property {number} dir Marschrichtung entlang des Weges (1 oder -1)
 * @property {number} weight 0 = Block, 1 = Kolonne
 */

/** Kolonne zu dritt: Abstände quer und längs in Figuren-Einheiten. */
export const COLUMN_FILE = 0.3;
export const COLUMN_RANK = 0.42;

/**
 * Aufstellung auf dem Fährdeck: vier Rotten, je zwei beidseits von Mast und Mittelgang, der
 * Fahnenträger vorn am Bug. Maße passend zum freien Deck in `tools/blender/build_ferry.py`.
 */
const DECK_FILES = [-0.21, 0.21, -0.53, 0.53];
const DECK_LENGTH = 3.3;
const DECK_RANK = 0.9;
const DECK_BEARER_Z = 2.12;

/**
 * Plätze an Deck in Figuren-Einheiten. Wer an Land vorn steht, steht auch an Bord vorn, und
 * innerhalb eines Glieds bleibt die Reihenfolge von links nach rechts – so kreuzt sich niemand.
 * @param {ReadonlyArray<{ x: number, z: number, bearer?: boolean }>} figures
 * @returns {Array<{ x: number, z: number }>}
 */
export function deckSeats(figures) {
  const seats = figures.map(() => ({ x: 0, z: DECK_BEARER_Z }));
  const men = figures.map((_, i) => i).filter((i) => !figures[i].bearer);
  men.sort((a, b) => figures[b].z - figures[a].z || a - b);
  const files = Math.min(DECK_FILES.length, men.length > 5 ? 4 : 2);
  const ranks = Math.ceil(men.length / files);
  const step = ranks > 1 ? Math.min(DECK_RANK, DECK_LENGTH / (ranks - 1)) : 0;
  for (let r = 0; r < ranks; r++) {
    const row = men.slice(r * files, (r + 1) * files).sort((a, b) => figures[a].x - figures[b].x);
    const xs = row.length === 1 ? [DECK_FILES[1]] : DECK_FILES.slice(0, row.length).sort((a, b) => a - b);
    row.forEach((i, k) => {
      seats[i].x = xs[k];
      seats[i].z = ((ranks - 1) / 2 - r) * step;
    });
  }
  return seats;
}

export const HIP_Y = 0.46;
const KNEE = { y: -0.215, z: 0.012 };
const ANKLE = { y: -0.425, z: 0 };
const L1 = Math.hypot(KNEE.y, KNEE.z);
const L2 = Math.hypot(ANKLE.y - KNEE.y, ANKLE.z - KNEE.z);
const REST_THIGH = Math.atan2(KNEE.z, -KNEE.y);
const REST_SHIN = Math.atan2(ANKLE.z - KNEE.z, -(ANKLE.y - KNEE.y));
/** Höhe des Knöchels über der Sohle. */
const ANKLE_H = 0.039;
const REACH = L1 + L2;
/** Stärkste Beugung: kürzester Abstand Hüfte–Knöchel. */
const MIN_REACH = 0.17;
const HIP_X = 0.062;
/** Höhe der Kniemitte und der Hüfte über dem Boden beim Knien. */
const KNEE_H = 0.045;
const KNEEL_HIP = KNEE_H + L1 * 0.98;

/** Zulässige Abstände zur Truppenmitte, falls der eigene Standplatz im Wasser oder an einer Klippe liegt. */
const PULL = [1, 0.82, 0.64, 0.46, 0.28, 0.12];
const DRY = 0.07;
const MAX_STEP = 0.45;
const MIN_GAP = 0.2;

const dummy = new THREE.Object3D();
const manMatrix = new THREE.Matrix4();
const partMatrix = new THREE.Matrix4();

function compose(x, y, z, rotX = 0, rotY = 0, stretch = 1) {
  dummy.position.set(x, y, z);
  dummy.rotation.set(rotX, rotY, 0);
  dummy.scale.set(1, stretch, 1);
  dummy.updateMatrix();
  return dummy.matrix;
}

/** Trennt die Beinbauteile (Ursprung Hüfte) an Knie und Knöchel; Ursprung ist danach das jeweilige Gelenk. */
export function toKnee(geo) {
  return geo.translate(0, -KNEE.y, -KNEE.z);
}
export function toAnkle(geo) {
  return geo.translate(0, -ANKLE.y, -ANKLE.z);
}

export class FigureGround {
  /**
   * @param {Array<{ x: number, z: number, yaw: number, legL: number, legR: number,
   *   lift?: number[], kneel?: boolean, file?: number, rank?: number, bearer?: boolean }>} figures
   *   Standplätze; `legL`/`legR` sind die Schrittstellung als Hüftwinkel (negativ = Fuß vorn).
   *   `bearer` markiert den Fahnenträger (an Bord vorn in der Mitte).
   *   `lift` hebt im Stand je Fuß an (Laufschritt), `kneel` setzt das rechte Knie auf den Boden.
   */
  constructor(figures) {
    this._figures = figures.map((f) => ({
      ...f,
      stance: [-Math.sin(f.legL) * REACH, -Math.sin(f.legR) * REACH],
      spotX: f.x,
      spotZ: f.z,
      face: f.yaw,
      placed: false,
      spread: 1,
      // Zwischengespeichert, bis sich die Truppe bewegt: je Fuß Vorlage, Sohlenhöhe und Neigung
      footZ: [0, 0],
      sole: [0, 0],
      pitch: [0, 0],
    }));
    this._last = new Float64Array(16);
    this._grounded = false;
    this._unsettled = false;
    this._ground = /** @type {Ground | null} */ (null);
    this._m = this._last;
    this._time = 0;
    this._marching = false;
    this._wasMarching = false;
    this._resample = true;
    /** Ergebnis von `pose`: Standort der Figur (y = Versatz gegenüber der ebenen Standhaltung). */
    this.man = { x: 0, y: 0, z: 0, yaw: 0 };
    this._ranks = Math.max(0, ...figures.map((f) => f.rank ?? 0));
    this._column = new Float64Array(5);
    this._seats = deckSeats(figures);
  }

  /** Geländehöhe unter dem Figuren-Punkt (x, z), ausgedrückt in Figuren-Einheiten. */
  _at(x, z) {
    const g = this._ground;
    if (!g || g.flat) return 0;
    const m = this._m;
    return (g.height(m[0] * x + m[8] * z + m[12], m[2] * x + m[10] * z + m[14]) - m[13]) / m[5];
  }

  _isDry(y) {
    const g = /** @type {Ground} */ (this._ground);
    return y * this._m[5] + this._m[13] > g.waterY + DRY;
  }

  /** Sucht für jede Figur einen trockenen, nicht zu steilen Platz möglichst nah an ihrem Stammplatz. */
  _findSpots() {
    const figures = this._figures;
    const terrain = Boolean(this._ground) && !this._ground?.flat;
    const deck = this._ground?.deck || 0;
    const center = this._at(0, 0);
    this._unsettled = false;
    for (let i = 0; i < figures.length; i++) {
      const f = figures[i];
      let x = f.x;
      let z = f.z;
      f.face = f.yaw;
      const column = f.rank === undefined ? null : this._ground?.column;
      const weight = column ? column.weight : 0;
      if (terrain && weight < 1 && deck < 1) {
        let bestScore = -Infinity;
        for (let k = 0; k < PULL.length; k++) {
          const px = f.x * PULL[k];
          const pz = f.z * PULL[k];
          const y = this._at(px, pz);
          let score = -k;
          // Auch vorn und hinten, wo die Füße stehen, muss es trocken sein
          const front = this._at(px, pz + 0.24);
          const back = this._at(px, pz - 0.24);
          if (!this._isDry(y) || !this._isDry(front) || !this._isDry(back)) score -= 1000;
          const step = Math.abs(front - back);
          if (step > MAX_STEP || Math.abs(y - center) > 2.2) score -= 100;
          for (let j = 0; j < i; j++) {
            if (Math.hypot(figures[j].spotX - px, figures[j].spotZ - pz) < MIN_GAP) {
              score -= 10;
              break;
            }
          }
          if (score > bestScore) {
            bestScore = score;
            x = px;
            z = pz;
          }
          if (score === -k) break;
        }
        // Auch die Truppenmitte liegt im Wasser (ausgefranste Küste): nächstes Ufer suchen
        if (bestScore <= -900) {
          search: for (let r = 0.3; r <= 3; r += 0.3) {
            for (let a = 0; a < 8; a++) {
              const px = f.x * 0.2 + Math.cos(a * 0.785) * r;
              const pz = f.z * 0.2 + Math.sin(a * 0.785) * r;
              if (this._isDry(this._at(px, pz)) && this._isDry(this._at(px, pz + 0.24)) && this._isDry(this._at(px, pz - 0.24))) {
                x = px;
                z = pz;
                break search;
              }
            }
          }
        }
      }
      if (column && weight > 0) {
        // Platz in der Kolonne entlang des Weges, zurückgerechnet in den Raum der Truppe
        const m = this._m;
        const scale = Math.hypot(m[0], m[2]);
        const back = (f.rank - this._ranks / 2) * COLUMN_RANK * scale;
        const spot = column.path.point(column.road, column.s - column.dir * back, f.file * COLUMN_FILE * scale);
        const dx = spot.x - m[12];
        const dz = spot.z - m[14];
        const det = m[0] * m[10] - m[8] * m[2];
        x += ((m[10] * dx - m[8] * dz) / det - x) * weight;
        z += ((m[0] * dz - m[2] * dx) / det - z) * weight;
        const turn = Math.atan2(spot.tx * column.dir, spot.tz * column.dir) - Math.atan2(m[8], m[10]) - f.yaw;
        f.face = f.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * weight;
      }
      if (deck > 0) {
        // Beim Ein- und Ausschiffen gehen alle zu ihrem Platz an Deck und blicken zum Bug
        const seat = this._seats[i];
        x += (seat.x - x) * deck;
        z += (seat.z - z) * deck;
        f.face *= 1 - deck;
      }
      // Beim Marschieren weich umsetzen statt springen
      const dt = this._ground?.dt || 0;
      if (f.placed && dt > 0) {
        const k = Math.min(1, dt * 6);
        f.spotX += (x - f.spotX) * k;
        f.spotZ += (z - f.spotZ) * k;
        if (Math.hypot(x - f.spotX, z - f.spotZ) > 0.01) this._unsettled = true;
      } else {
        f.spotX = x;
        f.spotZ = z;
      }
      f.placed = true;
    }
  }

  /**
   * Einmal pro Bild vor `pose`. Das Gelände wird nur neu abgetastet, wenn sich die Truppe bewegt
   * (oder ihr Maßstab ändert).
   * @param {THREE.Object3D} squad Knoten, in dessen Raum die Figuren stehen
   * @param {Ground | null | undefined} ground `null` = ebener Untergrund
   * @param {number} time Spielzeit
   * @param {boolean} marching
   * @returns {boolean} true, wenn sich die Standplätze geändert haben können
   */
  begin(squad, ground, time, marching) {
    squad.updateWorldMatrix(true, false);
    const m = squad.matrixWorld.elements;
    const terrain = Boolean(ground) && !ground?.flat;
    const deck = ground?.deck || 0;
    let moved = terrain !== this._grounded;
    const column = ground?.column;
    const last = this._column;
    const road = column ? column.road : -1;
    const s = column ? column.s : 0;
    const dir = column ? column.dir : 0;
    const weight = column ? column.weight : 0;
    if (road !== last[0] || s !== last[1] || dir !== last[2] || weight !== last[3] || deck !== last[4]) {
      last[0] = road;
      last[1] = s;
      last[2] = dir;
      last[3] = weight;
      last[4] = deck;
      moved = true;
    }
    for (let i = 0; !moved && terrain && i < 16; i++) moved = Math.abs(m[i] - this._last[i]) > 1e-5;
    this._ground = ground || null;
    this._grounded = terrain;
    this._m = m;
    this._time = time;
    this._marching = marching;
    const changed = moved || this._unsettled;
    if (changed) {
      this._last.set(m);
      this._findSpots();
    }
    // Im Marsch wandern die Füße, sonst gilt der Zwischenspeicher
    this._resample = changed || marching || this._wasMarching;
    this._wasMarching = marching;
    return this._resample;
  }

  /**
   * Stellt Figur `i` auf den Boden und schreibt ihre Beine in die drei Instanz-Meshes.
   * @param {number} i
   * @param {number} bob Heben/Senken der Hüfte (Atmen)
   * @param {THREE.InstancedMesh} thighs
   * @param {THREE.InstancedMesh} shins
   * @param {THREE.InstancedMesh} feet
   */
  pose(i, bob, thighs, shins, feet) {
    const f = this._figures[i];
    const cos = Math.cos(f.face);
    const sin = Math.sin(f.face);
    const phase = this._time * 6 + (i % 2) * 0.3;

    // An Deck stehen alle aufrecht mit engem Schritt
    const stride = 1 - 0.6 * (this._ground?.deck || 0);
    const kneeling = Boolean(f.kneel) && !this._marching;
    if (this._resample) f.spread = 1;
    for (let attempt = 0; attempt < 2; attempt++) {
      for (let side = 0; side < 2; side++) {
        let fz = f.stance[side] * f.spread * stride;
        let lift = f.lift?.[side] || 0;
        if (kneeling) fz = side ? -0.21 : 0.17;
        if (this._marching) {
          const p = phase + side * Math.PI;
          lift = 0;
          fz = Math.sin(p) * 0.13;
          lift = Math.max(0, Math.cos(p)) * 0.07;
        }
        f.footZ[side] = fz;
        if (this._resample) {
          const fx = side ? HIP_X : -HIP_X;
          const x = f.spotX + fx * cos + fz * sin;
          const z = f.spotZ - fx * sin + fz * cos;
          const y = this._at(x, z);
          const toe = this._at(x + sin * 0.08, z + cos * 0.08);
          f.sole[side] = y + lift;
          f.pitch[side] = Math.max(-0.6, Math.min(0.6, -Math.atan((toe - y) / 0.08)));
          // Kniend ruht der hintere Fuß aufgestellt auf den Zehen
          if (kneeling && side) {
            f.sole[side] = y + 0.025;
            f.pitch[side] = 1.05;
          }
        }
      }
      // Am steilen Hang stellt die Figur die Füße enger
      if (!this._resample || Math.abs(f.sole[0] - f.sole[1]) <= REACH - MIN_REACH - 0.02) break;
      f.spread = 0.35;
    }

    // Die Hüfte folgt dem tiefer stehenden Fuß, das höhere Bein beugt das Knie
    let hip = Infinity;
    let highest = -Infinity;
    for (let side = 0; side < 2; side++) {
      const ankle = f.sole[side] + ANKLE_H;
      const dz = Math.min(REACH - 0.02, Math.abs(f.footZ[side]));
      hip = Math.min(hip, ankle + Math.sqrt(REACH * REACH - dz * dz));
      highest = Math.max(highest, ankle);
    }
    hip = Math.max(hip + Math.min(0, bob), highest + MIN_REACH);
    // Kniend: Die Hüfte sitzt eine Oberschenkellänge über dem aufgesetzten Knie
    if (kneeling) hip = Math.max(f.sole[1] + KNEEL_HIP, f.sole[0] + ANKLE_H + MIN_REACH) + Math.min(0, bob);

    const man = this.man;
    man.x = f.spotX;
    man.y = hip - HIP_Y;
    man.z = f.spotZ;
    man.yaw = f.face;
    manMatrix.copy(compose(man.x, man.y, man.z, 0, f.face));

    for (let side = 0; side < 2; side++) {
      const n = i * 2 + side;
      const x = side ? HIP_X : -HIP_X;
      const dy = f.sole[side] + ANKLE_H - hip;
      const dz = f.footZ[side];
      const dist = Math.max(MIN_REACH, Math.hypot(dy, dz));
      // Reicht das Bein an einer Kante nicht, wird es leicht gestreckt (kein schwebender Fuß)
      const stretch = Math.max(1, dist / REACH);
      const l1 = L1 * stretch;
      const l2 = L2 * stretch;
      const d = Math.min(dist, l1 + l2 - 1e-4);
      const bend = Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))));
      let thigh = Math.atan2(dz, -dy) + bend;
      // Aufgesetztes Knie: Oberschenkel fast senkrecht, Unterschenkel liegt nach hinten
      if (kneeling && side) thigh = Math.acos(Math.max(-1, Math.min(1, (hip - f.sole[side] - KNEE_H) / l1)));
      const kneeY = HIP_Y - Math.cos(thigh) * l1;
      const kneeZ = Math.sin(thigh) * l1;
      const ankleY = f.sole[side] + ANKLE_H - man.y;
      const shin = Math.atan2(dz - kneeZ, -(ankleY - kneeY));

      partMatrix.multiplyMatrices(manMatrix, compose(x, HIP_Y, 0, REST_THIGH - thigh, 0, stretch));
      thighs.setMatrixAt(n, partMatrix);
      partMatrix.multiplyMatrices(manMatrix, compose(x, kneeY, kneeZ, REST_SHIN - shin, 0, stretch));
      shins.setMatrixAt(n, partMatrix);
      partMatrix.multiplyMatrices(manMatrix, compose(x, ankleY, dz, f.pitch[side]));
      feet.setMatrixAt(n, partMatrix);
    }
    thighs.instanceMatrix.needsUpdate = true;
    shins.instanceMatrix.needsUpdate = true;
    feet.instanceMatrix.needsUpdate = true;
    return man;
  }
}

/** Großzügige feste Hülle, da die Figuren je nach Gelände wandern. */
export function looseBounds(mesh) {
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.6, 0), 5);
}
