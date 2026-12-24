// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Kielwasser als Schnur: je Schiff EIN durchgehendes Band entlang der gefahrenen Strecke.
 * Die Punkte bleiben liegen, wo sie entstanden sind; nur der Kopf folgt dem Heck, das Ende wird von
 * hinten kürzer. Nach Halt, Sprung oder Kehrtwende blendet die Schnur aus, eine neue beginnt leer.
 * Alle Schnüre teilen sich ein Mesh (ein Draw-Call), Puffer sind vorab angelegt.
 */

const STRANDS = 32;
/** Merkpunkte je Schnur (Ringpuffer). */
const POINTS = 64;
/** Punkte plus Kopf und die beiden interpolierten Bandenden. */
const SAMPLES = POINTS + 3;
/** Bandlänge in Schiffslängen. */
const LENGTHS = 2.5;
/** Ausblenden nach dem Halt (Spielsekunden). */
const FADE = 0.8;
const ALPHA = 0.68;
/** Halbe Breite am Heck und am Ende (bei Maßstab 1). */
const HEAD_WIDTH = 0.19;
const TAIL_WIDTH = 0.6;

const VERTEX = `
  attribute vec2 aData; // Deckkraft, Querlage -1..1
  varying vec2 vData;
  #ifdef SHROUD
    uniform sampler2D uFogTex;
    uniform vec2 uFogHalfSize;
    uniform vec2 uFogWorldSize;
    uniform float uFogEnabled;
  #endif
  void main() {
    vData = aData;
    vData.x *= 1.0 - smoothstep(54.0, 75.0, distance(cameraPosition, position));
    #ifdef SHROUD
      float sight = texture2D(uFogTex, clamp((position.xz + uFogHalfSize) / uFogWorldSize, 0.002, 0.998)).g;
      vData.x *= mix(1.0, smoothstep(0.45, 0.85, sight), uFogEnabled);
    #endif
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }`;

const FRAGMENT = `
  varying vec2 vData;
  void main() {
    float a = vData.x * (1.0 - smoothstep(0.3, 1.0, abs(vData.y)));
    if (a <= 0.003) discard;
    gl_FragColor = vec4(0.86, 0.94, 0.94, a);
  }`;

function createStrand() {
  return {
    /** Einheit, deren Heck den Kopf zieht; 0 = niemand (blendet aus oder frei) */
    unitId: 0,
    used: false,
    touched: false,
    /** Spielzeit des Halts, -1 solange die Schnur wächst */
    stopped: -1,
    points: new Float32Array(POINTS * 2),
    count: 0,
    next: 0,
    headX: 0,
    headZ: 0,
    y: 0,
    dirX: 0,
    dirZ: 0,
    scale: 1,
    /** Abstand Schiffsmitte–Heck und Bandlänge */
    offset: 0,
    length: 0,
  };
}

export class WakeRibbon {
  /**
   * @param {THREE.Object3D} parent
   * @param {Record<string, { value: any }> | null} [fog] Nebel-Uniforms des FogRenderer
   */
  constructor(parent, fog = null) {
    this._parent = parent;
    this._time = 0;
    this._strands = Array.from({ length: STRANDS }, createStrand);
    /** @type {Map<number, ReturnType<typeof createStrand>>} */
    this._byUnit = new Map();
    // Arbeitspuffer: Punkte einer Schnur ab dem Kopf und deren Bogenlänge
    this._line = new Float32Array(SAMPLES * 2);
    this._arc = new Float32Array(SAMPLES);

    this._geometry = new THREE.BufferGeometry();
    this._position = new THREE.BufferAttribute(new Float32Array(STRANDS * SAMPLES * 6), 3);
    this._data = new THREE.BufferAttribute(new Float32Array(STRANDS * SAMPLES * 4), 2);
    this._index = new THREE.BufferAttribute(new Uint16Array(STRANDS * SAMPLES * 6), 1);
    for (const attribute of [this._position, this._data, this._index]) attribute.setUsage(THREE.DynamicDrawUsage);
    this._geometry.setAttribute('position', this._position);
    this._geometry.setAttribute('aData', this._data);
    this._geometry.setIndex(this._index);
    this._material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { ...fog },
      defines: fog ? { SHROUD: '' } : {},
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this._geometry, this._material);
    this.mesh.name = 'WakeRibbon';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
    parent.add(this.mesh);
  }

  /** @param {number} time Spielzeit */
  begin(time) {
    this._time = time;
    for (const strand of this._strands) strand.touched = false;
  }

  /** Lässt die Schnur eines Schiffs liegen und ausblenden. */
  stop(unitId) {
    const strand = this._byUnit.get(unitId);
    if (!strand) return;
    this._byUnit.delete(unitId);
    strand.unitId = 0;
    strand.stopped = this._time;
  }

  /**
   * Zieht den Kopf der Schnur zur Schiffsmitte (x, z); gezeichnet wird erst ab dem Heck.
   * @param {number} unitId
   * @param {number} x @param {number} y @param {number} z
   * @param {number} dirX @param {number} dirZ Fahrtrichtung (normiert)
   * @param {number} step in diesem Bild zurückgelegte Strecke
   * @param {number} scale Modellmaßstab
   * @param {{ bow: number, stern: number }} hull
   */
  move(unitId, x, y, z, dirX, dirZ, step, scale, hull) {
    let strand = this._byUnit.get(unitId);
    // Kehrtwende: nicht verbinden, sonst läuft das Band durch das Schiff zurück
    if (strand && step > 1e-5 && dirX * strand.dirX + dirZ * strand.dirZ < 0.5) {
      this.stop(unitId);
      strand = undefined;
    }
    if (!strand) {
      if (step <= 1e-5) return;
      strand = this._claim(unitId);
      if (!strand) return;
      this._push(strand, x - dirX * step, z - dirZ * step);
    }
    strand.touched = true;
    strand.y = y + 0.035;
    strand.scale = scale;
    strand.offset = -hull.stern * scale * 0.8;
    strand.length = (hull.bow - hull.stern) * scale * LENGTHS;
    if (step <= 1e-5) return;
    strand.dirX = dirX;
    strand.dirZ = dirZ;
    strand.headX = x;
    strand.headZ = z;
    const last = ((strand.next + POINTS - 1) % POINTS) * 2;
    const spacing = (strand.offset + strand.length) / (POINTS - 4);
    if (Math.hypot(x - strand.points[last], z - strand.points[last + 1]) >= spacing) this._push(strand, x, z);
  }

  _claim(unitId) {
    let free = null;
    for (const strand of this._strands) {
      if (!strand.used) {
        free = strand;
        break;
      }
      if (strand.stopped >= 0 && (!free || strand.stopped < free.stopped)) free = strand;
    }
    if (!free) return null;
    free.used = true;
    free.unitId = unitId;
    free.stopped = -1;
    free.count = 0;
    free.next = 0;
    free.dirX = 0;
    free.dirZ = 0;
    this._byUnit.set(unitId, free);
    return free;
  }

  _push(strand, x, z) {
    strand.points[strand.next * 2] = x;
    strand.points[strand.next * 2 + 1] = z;
    strand.next = (strand.next + 1) % POINTS;
    strand.count = Math.min(POINTS, strand.count + 1);
    strand.headX = x;
    strand.headZ = z;
  }

  /** Baut das Band aller Schnüre neu auf. */
  end() {
    let vertex = 0;
    let index = 0;
    for (const strand of this._strands) {
      if (!strand.used) continue;
      // Schiff nicht mehr gezeichnet (Nebel, Stapel, versenkt): Schnur loslassen
      if (strand.stopped < 0 && !strand.touched) this.stop(strand.unitId);
      const fade = strand.stopped < 0 ? 1 : 1 - (this._time - strand.stopped) / FADE;
      if (fade <= 0) {
        strand.used = false;
        continue;
      }
      const written = this._write(strand, fade, vertex);
      for (let i = 0; i < written - 1; i++) {
        const v = vertex + i * 2;
        this._index.array.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], index);
        index += 6;
      }
      vertex += written * 2;
    }
    this._geometry.setDrawRange(0, index);
    this.mesh.visible = index > 0;
    if (!index) return;
    this._position.needsUpdate = true;
    this._data.needsUpdate = true;
    this._index.needsUpdate = true;
  }

  /**
   * Schreibt eine Schnur ab dem Heck bis zum Ende in die Puffer.
   * @returns {number} Anzahl Querschnitte
   */
  _write(strand, fade, vertex) {
    const line = this._line;
    const arc = this._arc;
    line[0] = strand.headX;
    line[1] = strand.headZ;
    arc[0] = 0;
    let n = 1;
    for (let k = 1; k <= strand.count; k++) {
      const p = ((strand.next + POINTS - k) % POINTS) * 2;
      const d = Math.hypot(strand.points[p] - line[n * 2 - 2], strand.points[p + 1] - line[n * 2 - 1]);
      if (d < 1e-4) continue;
      line[n * 2] = strand.points[p];
      line[n * 2 + 1] = strand.points[p + 1];
      arc[n] = arc[n - 1] + d;
      n++;
    }
    const from = strand.offset;
    const to = Math.min(arc[n - 1], from + strand.length);
    if (to - from < 1e-3) return 0;

    let written = 0;
    for (let i = 0; i < n - 1; i++) {
      const a = arc[i];
      const b = arc[i + 1];
      if (b <= from || a >= to) continue;
      // Richtung am Punkt aus beiden Nachbarn, damit Kurven ohne Lücke bleiben
      if (written === 0) this._section(strand, fade, vertex, written++, i, i + 1, n, from);
      const d = Math.min(b, to);
      this._section(strand, fade, vertex, written++, i, i + 1, n, d);
    }
    return written;
  }

  /** Ein Querschnitt (zwei Ecken) bei Bogenlänge `d` auf dem Segment i–j. */
  _section(strand, fade, vertex, at, i, j, n, d) {
    const line = this._line;
    const arc = this._arc;
    const t = (d - arc[i]) / (arc[j] - arc[i]);
    const x = line[i * 2] + (line[j * 2] - line[i * 2]) * t;
    const z = line[i * 2 + 1] + (line[j * 2 + 1] - line[i * 2 + 1]) * t;
    const before = t < 1e-3 ? Math.max(0, i - 1) : i;
    const after = t > 0.999 ? Math.min(n - 1, j + 1) : j;
    const dx = line[after * 2] - line[before * 2];
    const dz = line[after * 2 + 1] - line[before * 2 + 1];
    const length = Math.hypot(dx, dz) || 1;
    const u = Math.min(1, (d - strand.offset) / strand.length);
    const width = (HEAD_WIDTH + (TAIL_WIDTH - HEAD_WIDTH) * u) * strand.scale;
    const ox = (-dz / length) * width;
    const oz = (dx / length) * width;
    const alpha = ALPHA * fade * Math.min(1, 0.4 + u * 6) * Math.pow(1 - u, 0.9);
    const v = vertex + at * 2;
    this._position.setXYZ(v, x + ox, strand.y, z + oz);
    this._position.setXYZ(v + 1, x - ox, strand.y, z - oz);
    this._data.setXY(v, alpha, -1);
    this._data.setXY(v + 1, alpha, 1);
  }

  dispose() {
    this._parent.remove(this.mesh);
    this._geometry.dispose();
    this._material.dispose();
  }
}
