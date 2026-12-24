// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Weiche, runde Partikel für Rauch, Feuer, Staub und Gischt (instanziert, ein Draw-Call je Feld).
 *
 * Die Bewegung rechnet der Vertex-Shader allein aus der Spielzeit `time`: In der Pause steht alles,
 * pro Bild entstehen keine Objekte. Ohne Rausch-Texturen; die unregelmäßige Form kommt aus
 * wenigen Sinuswellen am Rand. Farbe vormultipliziert: `glow` 0 = deckend, 1 = leuchtend (additiv).
 * Jedes Teilchen blendet ab seiner Sichtweite `far` aus, damit die Übersicht frei bleibt.
 */

const VERTEX = `
  uniform float uTime;
  attribute vec3 aOrigin;
  attribute vec3 aDrift;
  attribute vec4 aTiming; // Lebensdauer, Phase bzw. Geburtszeit, Größe Anfang, Größe Ende
  attribute vec4 aColor;
  attribute vec4 aLook; // glow, far, Art (0 Wolke, 1 Flackerschein, 2 flach auf dem Wasser), Fall
  #ifdef SHROUD
    uniform sampler2D uFogTex;
    uniform vec2 uFogHalfSize;
    uniform vec2 uFogWorldSize;
    uniform float uFogEnabled;
  #endif
  attribute float aCut; // 0 = keiner, sonst Spielzeit, bis zu der das Teilchen vorzeitig verblasst ist
  varying vec2 vUv;
  varying vec4 vColor;
  varying vec3 vLook;

  void main() {
    float life = aTiming.x;
    #ifdef LOOPING
      float age = fract(uTime / life + aTiming.y) * life;
    #else
      float age = uTime - aTiming.y;
    #endif
    float t = age / life;
    float seed = aTiming.y * 37.0 + aOrigin.x * 13.0 + aOrigin.z * 7.0;
    float size = mix(aTiming.z, aTiming.w, t);
    vec3 center = aOrigin + aDrift * age;
    center.y -= aLook.w * age * age;
    float alpha = aColor.a * smoothstep(0.0, 0.14, t) * (1.0 - smoothstep(0.45, 1.0, t));
    if (aLook.z > 0.5 && aLook.z < 1.5) {
      // Flackerschein: ortsfest, atmet leicht
      float flicker = sin(uTime * 9.0 + seed) * sin(uTime * 5.3 + seed * 1.7);
      center = aOrigin;
      size = aTiming.z * (1.0 + 0.1 * flicker);
      alpha = aColor.a * (0.86 + 0.14 * flicker);
    } else {
      // Sanftes Mäandern der aufsteigenden Wolken
      center.x += sin(age * 1.9 + seed) * aTiming.w * 0.22 * t;
      center.z += cos(age * 1.4 + seed * 1.3) * aTiming.w * 0.22 * t;
    }
    if (aCut > 0.0) alpha *= 1.0 - smoothstep(aCut - CUT_FADE, aCut, uTime);
    float eye = distance(cameraPosition, center);
    alpha *= 1.0 - smoothstep(aLook.y * 0.72, aLook.y, eye);
    // Direkt vor der Linse ausblenden, sonst wird aus einem Wölkchen ein Schleier
    alpha *= smoothstep(size * 5.0, size * 14.0, eye);
    #ifdef SHROUD
      // Nur bei freier Sicht: Sonst leuchten alte Spuren im abgedunkelten Gebiet als helle Linie auf
      float sight = texture2D(uFogTex, clamp((center.xz + uFogHalfSize) / uFogWorldSize, 0.002, 0.998)).g;
      alpha *= mix(1.0, smoothstep(0.45, 0.85, sight), uFogEnabled);
    #endif
    if (age < 0.0 || t > 1.0 || alpha <= 0.002) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vUv = position.xy;
    vColor = vec4(aColor.rgb, alpha);
    vLook = vec3(aLook.x, seed, step(1.5, aLook.z));
    if (aLook.z > 1.5) {
      center.xz += position.xy * size;
      gl_Position = projectionMatrix * viewMatrix * vec4(center, 1.0);
    } else {
      vec4 mv = viewMatrix * vec4(center, 1.0);
      mv.xy += position.xy * size;
      gl_Position = projectionMatrix * mv;
    }
  }`;

const FRAGMENT = `
  varying vec2 vUv;
  varying vec4 vColor;
  varying vec3 vLook;

  void main() {
    float angle = atan(vUv.y, vUv.x);
    // Schaum auf dem Wasser (vLook.z) bleibt rund und weich, damit er zu einer Spur verschmilzt
    float r = length(vUv) * (1.0 + (1.0 - vLook.z) * (0.13 * sin(angle * 3.0 + vLook.y) + 0.07 * sin(angle * 5.0 - vLook.y * 2.0)));
    float a = (1.0 - smoothstep(0.2 * (1.0 - vLook.z), 1.0, r)) * vColor.a;
    if (a <= 0.003) discard;
    vec3 color = vColor.rgb * (0.93 + 0.14 * vUv.y * (1.0 - vLook.x));
    gl_FragColor = vec4(color * a, a * (1.0 - vLook.x));
  }`;

const ATTRIBUTES = [
  ['aOrigin', 3],
  ['aDrift', 3],
  ['aTiming', 4],
  ['aColor', 4],
  ['aLook', 4],
  ['aCut', 1],
];

/** Dauer des vorzeitigen Verblassens (Spielsekunden). */
const CUT_FADE = 0.8;

const color = new THREE.Color();

export class ParticleField {
  /**
   * @param {THREE.Object3D} parent
   * @param {object} params
   * @param {number} params.capacity
   * @param {boolean} params.looping `true`: ortsfeste Dauerschleifen, `false`: einmalige Stöße (Ringpuffer)
   * @param {string} [params.name]
   * @param {Record<string, { value: any }> | null} [params.fog] Nebel-Uniforms: Teilchen nur bei freier Sicht
   */
  constructor(parent, { capacity, looping, name = 'Particles', fog = null }) {
    this._parent = parent;
    this._capacity = capacity;
    this._count = 0;
    this._next = 0;
    this._until = 0;
    /** Besitzer der folgenden `add`-Teilchen, siehe `retire` */
    this.owner = 0;
    this._owners = new Int32Array(capacity);
    this.time = { value: 0 };
    this._geometry = new THREE.InstancedBufferGeometry();
    this._geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this._geometry.setIndex([0, 1, 2, 0, 2, 3]);
    for (const [key, size] of ATTRIBUTES) {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity * /** @type {number} */ (size)), Number(size));
      if (!looping) attribute.setUsage(THREE.DynamicDrawUsage);
      this._geometry.setAttribute(String(key), attribute);
    }
    this._geometry.instanceCount = 0;
    this._material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { uTime: this.time, ...fog },
      defines: { CUT_FADE: CUT_FADE.toFixed(2), ...(looping && { LOOPING: '' }), ...(fog && { SHROUD: '' }) },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(this._geometry, this._material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
    parent.add(this.mesh);
  }

  /** Leert das Feld (nur Dauerschleifen). */
  clear() {
    this._count = 0;
    this._geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  /**
   * @param {number} x @param {number} y @param {number} z Ursprung
   * @param {number} vx @param {number} vy @param {number} vz Drift je Sekunde
   * @param {number} life Lebensdauer in Spielsekunden
   * @param {number} phase Schleifen: Versatz 0..1, Stöße: Geburtszeit
   * @param {number} from @param {number} to Radius am Anfang und Ende
   * @param {string} hex Farbe
   * @param {number} alpha
   * @param {number} far Sichtweite der Kamera
   * @param {number} [glow] @param {number} [kind] @param {number} [fall]
   */
  add(x, y, z, vx, vy, vz, life, phase, from, to, hex, alpha, far, glow = 0, kind = 0, fall = 0) {
    const i = this._next;
    this._next = (this._next + 1) % this._capacity;
    this._count = Math.min(this._capacity, this._count + 1);
    const at = this._geometry.attributes;
    at.aOrigin.setXYZ(i, x, y, z);
    at.aDrift.setXYZ(i, vx, vy, vz);
    at.aTiming.setXYZW(i, life, phase, from, to);
    // Der Shader schreibt ohne Farbraum-Wandlung direkt ins Bild
    color.set(hex).convertLinearToSRGB();
    at.aColor.setXYZW(i, color.r, color.g, color.b, alpha);
    at.aLook.setXYZW(i, glow, far, kind, fall);
    at.aCut.setX(i, 0);
    this._owners[i] = this.owner;
    this._until = Math.max(this._until, phase + life);
  }

  /** Lässt alle bisherigen Teilchen eines Besitzers rasch verblassen (danach `commit`). */
  retire(owner) {
    const cut = this._geometry.attributes.aCut;
    const until = this.time.value + CUT_FADE;
    for (let i = 0; i < this._count; i++) {
      if (this._owners[i] === owner && cut.getX(i) === 0) cut.setX(i, until);
    }
  }

  /** Nach einer Reihe von `add` aufrufen. */
  commit() {
    for (const [key] of ATTRIBUTES) this._geometry.attributes[String(key)].needsUpdate = true;
    this._geometry.instanceCount = this._count;
    this.mesh.visible = this._count > 0;
  }

  /** Beginnt eine neue Befüllung (Dauerschleifen). */
  restart() {
    this._next = 0;
    this._count = 0;
  }

  /** Stöße: unsichtbar schalten, sobald das letzte Teilchen verweht ist. */
  settle() {
    this.mesh.visible = this._count > 0 && this.time.value < this._until;
  }

  dispose() {
    this._parent.remove(this.mesh);
    this._geometry.dispose();
    this._material.dispose();
  }
}
