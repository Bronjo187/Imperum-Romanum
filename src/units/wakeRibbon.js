// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Kielwasser: je Schiff EINE Spur entlang der gefahrenen Strecke der Schiffsmitte (unter dem Rumpf
 * verdeckt, springt beim Drehen nicht). Kurswechsel und Halt führen sie weiter, nur ein Sprung oder
 * ein nicht mehr gezeichnetes Schiff löst sie ab. Jeder Punkt verblasst mit seinem Alter und mit
 * dem Abstand zum Schiff.
 *
 * Gezeichnet werden viele weiche, überlappende Flecken (ein instanzierter Draw-Call): Es gibt keine
 * Kanten, keine eckigen Enden und in engen Kurven nichts Verdrehtes. Die Schaumflocken stammen aus
 * einem weltfesten Rauschen, laufen also nicht mit. Puffer sind vorab angelegt.
 */

const STRANDS = 32;
/** Merkpunkte je Schnur (Ringpuffer) und deren Abstand bei Maßstab 1. */
const POINTS = 128;
const RECORD = 0.08;
/** Spurlänge in Schiffslängen. */
const LENGTHS = 2.5;
/** Ein Punkt verblasst zwischen diesen Altern (Spielsekunden). */
const FADE_FROM = 0.8;
const FADE_TO = 2.2;
/** Abstand der Flecken bei Maßstab 1. */
const FOAM_STEP = 0.11;
const WAVE_STEP = 0.11;
/** Ausbreitung der Bugwellen nach außen je Spielsekunde (bei Maßstab 1). */
const WAVE_SPEED = 1.5;
const CAPACITY = STRANDS * 240;

const VERTEX = `
  attribute vec4 aPlace; // Mitte xyz, Flockigkeit 0..1
  attribute vec4 aShape; // Richtung xz, halbe Länge, halbe Breite
  attribute float aAlpha;
  varying vec2 vUv;
  varying vec2 vWorld;
  varying vec2 vLook; // Deckkraft, Flockigkeit
  #ifdef SHROUD
    uniform sampler2D uFogTex;
    uniform vec2 uFogHalfSize;
    uniform vec2 uFogWorldSize;
    uniform float uFogEnabled;
  #endif
  void main() {
    vec2 along = aShape.xy;
    vec2 side = vec2(-along.y, along.x);
    vec3 at = aPlace.xyz;
    at.xz += along * position.x * aShape.z + side * position.y * aShape.w;
    float alpha = aAlpha * (1.0 - smoothstep(54.0, 75.0, distance(cameraPosition, at)));
    #ifdef SHROUD
      float sight = texture2D(uFogTex, clamp((at.xz + uFogHalfSize) / uFogWorldSize, 0.002, 0.998)).g;
      alpha *= mix(1.0, smoothstep(0.45, 0.85, sight), uFogEnabled);
    #endif
    vUv = position.xy;
    vWorld = at.xz;
    vLook = vec2(alpha, aPlace.w);
    gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
  }`;

const FRAGMENT = `
  varying vec2 vUv;
  varying vec2 vWorld;
  varying vec2 vLook;
  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
  }
  void main() {
    float a = vLook.x * (1.0 - smoothstep(0.0, 1.0, length(vUv)));
    // Schaumflocken: je weiter hinten, desto stärker aufgelöst
    float n = noise(vWorld * 11.0) * 0.6 + noise(vWorld * 27.0 + 7.3) * 0.4;
    a *= mix(1.0, smoothstep(0.34, 0.7, n) * 1.7, vLook.y);
    if (a <= 0.003) discard;
    gl_FragColor = vec4(vec3(0.88, 0.95, 0.95) + 0.1 * smoothstep(0.55, 0.8, n), min(a, 1.0));
  }`;

const smooth = (from, to, x) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

function createStrand() {
  return {
    /** Einheit, die die Spur zieht; 0 = abgelöst (verblasst) oder frei */
    unitId: 0,
    used: false,
    touched: false,
    /** x, z, Bogenlänge, Entstehungszeit je Punkt; der neueste ist der Kopf an der Schiffsmitte */
    points: new Float64Array(POINTS * 4),
    count: 0,
    newest: 0,
    y: 0,
    yaw: 0,
    scale: 1,
    hull: { bow: 1, stern: -1, beam: 0.3 },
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
    this._written = 0;
    /** Liegende Schiffe dieses Bilds: x, y, z, Drehung, Maßstab, Bug, Breite */
    this._resting = new Float32Array(STRANDS * 7);
    this._restCount = 0;
    // Zwischenablage für `_sample`
    this._spot = { x: 0, z: 0, time: 0 };
    this._cursor = 0;

    this._geometry = new THREE.InstancedBufferGeometry();
    this._geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this._geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this._place = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4);
    this._shape = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4);
    this._alpha = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY), 1);
    for (const attribute of [this._place, this._shape, this._alpha]) attribute.setUsage(THREE.DynamicDrawUsage);
    this._geometry.setAttribute('aPlace', this._place);
    this._geometry.setAttribute('aShape', this._shape);
    this._geometry.setAttribute('aAlpha', this._alpha);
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
    this._restCount = 0;
    for (const strand of this._strands) strand.touched = false;
  }

  /** Liegendes Schiff: leise plätschernder Schaum am Bug, fest am Rumpf (nichts bleibt zurück). */
  rest(x, y, z, yaw, scale, hull) {
    if (this._restCount >= STRANDS) return;
    this._resting.set([x, y + 0.03, z, yaw, scale, hull.bow, hull.beam], this._restCount++ * 7);
  }

  /** Löst die Spur vom Schiff: Sie bleibt liegen und verblasst. */
  detach(unitId) {
    const strand = this._byUnit.get(unitId);
    if (!strand) return;
    this._byUnit.delete(unitId);
    strand.unitId = 0;
  }

  /** Das Schiff wird noch gezeichnet (auch liegend): Spur behalten. */
  touch(unitId, yaw) {
    const strand = this._byUnit.get(unitId);
    if (!strand) return;
    strand.touched = true;
    strand.yaw = yaw;
  }

  /**
   * Das Schiff ist gefahren: Kopf der Spur auf die neue Schiffsmitte (x, z) setzen.
   * @param {number} unitId
   * @param {number} x @param {number} y @param {number} z
   * @param {number} step in diesem Bild zurückgelegte Strecke
   * @param {number} scale Modellmaßstab
   * @param {{ bow: number, stern: number, beam: number }} hull
   * @param {number} yaw Drehung des Modells
   */
  move(unitId, x, y, z, step, scale, hull, yaw) {
    let strand = this._byUnit.get(unitId);
    if (!strand) {
      strand = this._claim(unitId);
      if (!strand) return;
      // Start am vorherigen Ort, damit die Spur sofort eine Richtung hat
      this._push(strand, x - Math.sin(yaw) * step, z - Math.cos(yaw) * step, 0);
      this._push(strand, x, z, step);
    }
    strand.touched = true;
    strand.y = y + 0.035;
    strand.yaw = yaw;
    strand.scale = scale;
    strand.hull = hull;
    const p = strand.points;
    const head = strand.newest * 4;
    const before = ((strand.newest + POINTS - 1) % POINTS) * 4;
    // Der Kopf wandert mit, bis er weit genug vom letzten festen Punkt ist
    if (Math.hypot(p[head] - p[before], p[head + 1] - p[before + 1]) >= RECORD * scale) {
      this._push(strand, x, z, p[head + 2] + Math.hypot(x - p[head], z - p[head + 1]));
      return;
    }
    p[head] = x;
    p[head + 1] = z;
    p[head + 2] = p[before + 2] + Math.hypot(x - p[before], z - p[before + 1]);
    p[head + 3] = this._time;
  }

  _claim(unitId) {
    let free = null;
    for (const strand of this._strands) {
      if (!strand.used) {
        free = strand;
        break;
      }
      if (!strand.unitId && (!free || this._born(strand) < this._born(free))) free = strand;
    }
    if (!free) return null;
    free.used = true;
    free.unitId = unitId;
    free.count = 0;
    free.newest = POINTS - 1;
    this._byUnit.set(unitId, free);
    return free;
  }

  _born(strand) {
    return strand.points[strand.newest * 4 + 3];
  }

  _push(strand, x, z, arc) {
    strand.newest = (strand.newest + 1) % POINTS;
    strand.count = Math.min(POINTS, strand.count + 1);
    const i = strand.newest * 4;
    strand.points[i] = x;
    strand.points[i + 1] = z;
    strand.points[i + 2] = arc;
    strand.points[i + 3] = this._time;
  }

  /** Ort und Alter bei Bogenlänge `s` (Ergebnis in `_spot`). */
  _sample(strand, s) {
    const p = strand.points;
    const at = (back) => ((strand.newest + POINTS - back) % POINTS) * 4;
    let back = this._cursor;
    while (back > 0 && p[at(back) + 2] > s) back--;
    while (back < strand.count - 2 && p[at(back + 1) + 2] > s) back++;
    this._cursor = back;
    const b = at(back);
    const a = at(back + 1);
    const t = Math.min(1, Math.max(0, (s - p[a + 2]) / (p[b + 2] - p[a + 2] || 1)));
    this._spot.x = p[a] + (p[b] - p[a]) * t;
    this._spot.z = p[a + 1] + (p[b + 1] - p[a + 1]) * t;
    this._spot.time = p[a + 3] + (p[b + 3] - p[a + 3]) * t;
  }

  _add(x, y, z, patchy, dirX, dirZ, halfLength, halfWidth, alpha) {
    if (alpha <= 0.003 || this._written >= CAPACITY) return;
    const i = this._written++;
    this._place.setXYZW(i, x, y, z, patchy);
    this._shape.setXYZW(i, dirX, dirZ, halfLength, halfWidth);
    this._alpha.setX(i, alpha);
  }

  /** Schreibt die Flecken aller Spuren neu. */
  end() {
    this._written = 0;
    for (const strand of this._strands) {
      if (!strand.used) continue;
      // Schiff nicht mehr gezeichnet (Nebel, Stapel, versenkt): Spur ablösen
      if (strand.unitId && !strand.touched) this.detach(strand.unitId);
      const age = this._time - this._born(strand);
      if (age >= FADE_TO) {
        if (strand.unitId) this.detach(strand.unitId);
        strand.used = false;
        continue;
      }
      this._paint(strand);
      if (strand.unitId) this._bowFoam(strand, age);
    }
    const r = this._resting;
    for (let i = 0; i < this._restCount * 7; i += 7) {
      const sin = Math.sin(r[i + 3]);
      const cos = Math.cos(r[i + 3]);
      const scale = r[i + 4];
      for (let side = -1; side <= 1; side += 2) {
        const along = (r[i + 5] + 0.1) * scale;
        const out = r[i + 6] * scale * side * 0.55;
        const swell = 0.5 + 0.5 * Math.sin(this._time * 4 + side + i);
        this._add(
          r[i] + sin * along + cos * out, r[i + 1], r[i + 2] + cos * along - sin * out, 0.6,
          sin, cos, (0.16 + 0.06 * swell) * scale, 0.13 * scale, 0.22 + 0.2 * swell
        );
      }
    }
    this._geometry.instanceCount = this._written;
    this.mesh.visible = this._written > 0;
    if (!this._written) return;
    this._place.needsUpdate = true;
    this._shape.needsUpdate = true;
    this._alpha.needsUpdate = true;
  }

  /** Schaumstreifen und die beiden Bugwellen einer Spur. */
  _paint(strand) {
    const { scale, hull, points, y } = strand;
    const headArc = points[strand.newest * 4 + 2];
    const tailArc = points[((strand.newest + POINTS - strand.count + 1) % POINTS) * 4 + 2];
    const length = (hull.bow - hull.stern) * scale * LENGTHS;
    const stern = -hull.stern * scale;
    const end = Math.max(tailArc, headArc - stern - length);
    const spot = this._spot;
    for (let layer = 0; layer < 2; layer++) {
      const step = (layer ? WAVE_STEP : FOAM_STEP) * scale;
      this._cursor = 0;
      // Feste Bogenlängen: Die Flecken liegen in der Welt und wandern nicht mit dem Schiff
      for (let s = Math.floor(headArc / step) * step; s >= end; s -= step) {
        // Weiche Ecken: über die Nachbarschaft mitteln (am Kopf und Ende ohne Versatz)
        const reach = Math.min(0.5 * scale, headArc - s, s - tailArc);
        this._sample(strand, s + reach);
        const ax = spot.x;
        const az = spot.z;
        this._sample(strand, s - reach);
        const bx = spot.x;
        const bz = spot.z;
        this._sample(strand, s);
        const x = (ax + bx + spot.x) / 3;
        const z = (az + bz + spot.z) / 3;
        const dl = Math.hypot(ax - bx, az - bz);
        const dirX = dl > 1e-4 ? (ax - bx) / dl : Math.sin(strand.yaw);
        const dirZ = dl > 1e-4 ? (az - bz) / dl : Math.cos(strand.yaw);
        const age = this._time - spot.time;
        const d = headArc - s;
        const u = Math.min(1, Math.max(0, (d - stern) / length));
        const fade = (1 - smooth(FADE_FROM, FADE_TO, age)) * (1 - smooth(0.2, 1, u));
        if (!layer) {
          const width = (0.22 + 0.34 * u) * scale * (0.3 + 0.7 * (1 - smooth(0.75, 1, u)));
          // Deckkraft je Fleck so, dass die Überlappung zusammen den Zielwert ergibt
          const target = (0.82 - 0.42 * u) * fade * smooth(0, stern * 0.8, d);
          this._add(x, y, z, 0.3 + 0.7 * smooth(0, 0.5, u), dirX, dirZ, width, width, 1 - Math.pow(1 - target, step / width));
          continue;
        }
        const out = hull.beam * scale * 0.8 + age * WAVE_SPEED * scale;
        const wave = 0.24 * fade * smooth(0, stern * 1.4, d);
        for (let side = -1; side <= 1; side += 2) {
          this._add(x - dirZ * out * side, y, z + dirX * out * side, 0, dirX, dirZ, step * 2.4, 0.09 * scale, wave * 0.6);
        }
      }
    }
  }

  /** Dezenter Schaum am Bug, solange das Schiff Fahrt macht. */
  _bowFoam(strand, age) {
    const alpha = 0.4 * (1 - smooth(0.05, 0.5, age));
    const { scale, hull, yaw } = strand;
    const head = strand.newest * 4;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    for (let side = -1; side <= 1; side += 2) {
      const along = (hull.bow - 0.15) * scale;
      const out = hull.beam * scale * side;
      this._add(
        strand.points[head] + sin * along + cos * out, strand.y,
        strand.points[head + 1] + cos * along - sin * out, 0.6,
        sin, cos, 0.45 * scale, 0.16 * scale, alpha
      );
    }
  }

  dispose() {
    this._parent.remove(this.mesh);
    this._geometry.dispose();
    this._material.dispose();
  }
}
