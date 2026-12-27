// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { ALPINE_MAX_Z } from './alpineRelief.js';
import { ShaderToggle, injectWorldPosition } from './shaderToggle.js';

/**
 * Talnebel: höhenabhängiger Dunst in den Tälern der Alpen (schwächer im Apennin). Rein optisch.
 *
 * Ein einmal berechnetes Kartenbild:
 *  - R: Nebelspiegel (mittlere Höhe der Umgebung). Was darunter liegt, ist Tal; Grate ragen heraus.
 *  - G: Stärke (nur im Gebirge; an Städten und Passwegen zurückgenommen).
 * Dazu eine kleine Kachel mit sehr weichem Rauschen, die den Dunst langsam treiben lässt.
 * Die Shader lesen es nur ab: kein Raymarching, keine zusätzlichen Draw-Calls oder Dreiecke.
 */

/** Bildpunkte je Welt-Einheit. */
const DENSITY = 3;
/** Höchster darstellbarer Nebelspiegel (Welt-Einheiten). */
const TOP_MAX = 8;
/** Umkreis (Welt-Einheiten), aus dem die mittlere Höhe gebildet wird. */
const RADIUS = 3.6;

const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Gleitender Mittelwert in einer Richtung (laufende Summe). */
function blurLine(src, dst, start, step, length, r) {
  const at = (i) => src[start + Math.min(length - 1, Math.max(0, i)) * step];
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += at(i);
  for (let i = 0; i < length; i++) {
    dst[start + i * step] = sum / (2 * r + 1);
    sum += at(i + r + 1) - at(i - r);
  }
}

/** Zweimal waagrecht und senkrecht mitteln: weich, ohne kantige Kästen. */
function blur(field, w, h, r) {
  const tmp = new Float32Array(field.length);
  const out = field.slice();
  for (let pass = 0; pass < 2; pass++) {
    for (let v = 0; v < h; v++) blurLine(out, tmp, v * w, 1, w, r);
    for (let u = 0; u < w; u++) blurLine(tmp, out, u, w, h, r);
  }
  return out;
}

/** Kachelbares Wertrauschen (4 Zellen je Kachel), Ergebnis 0..1. */
function tileNoise(u, v) {
  const hash = (x, y) => {
    let n = Math.imul((x % 4) + 1, 374761393) + Math.imul((y % 4) + 1, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const x = u * 4;
  const y = v * 4;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = smooth(0, 1, x - x0);
  const ty = smooth(0, 1, y - y0);
  const top = hash(x0, y0) * (1 - tx) + hash(x0 + 1, y0) * tx;
  const bottom = hash(x0, y0 + 1) * (1 - tx) + hash(x0 + 1, y0 + 1) * tx;
  return top * (1 - ty) + bottom * ty;
}

export class ValleyHaze extends ShaderToggle {
  /**
   * @param {object} params
   * @param {import('./mapGrid.js').MapGrid} params.mapGrid
   * @param {(x: number, z: number) => number} params.surfaceHeight sichtbare Geländehöhe
   * @param {(x: number, z: number) => number} params.roadDistance Abstand zum nächsten Passweg
   * @param {THREE.Vector3} params.sunDirection
   * @param {{ value: number }} params.time Simulationszeit (steht bei Pause)
   */
  constructor({ mapGrid, surfaceHeight, roadDistance, sunDirection, time }) {
    super('haze', (shader) => this._injectHaze(shader));
    this._grid = mapGrid;
    this._surfaceHeight = surfaceHeight;
    this._roadDistance = roadDistance;
    this._uniforms = {
      uHazeMap: { value: /** @type {THREE.DataTexture | null} */ (null) },
      uHazeNoise: { value: /** @type {THREE.DataTexture | null} */ (null) },
      uHazeScale: { value: new THREE.Vector2(1 / mapGrid.worldWidth, 1 / mapGrid.worldHeight) },
      uHazeOrigin: { value: new THREE.Vector2(mapGrid.originX, mapGrid.originZ) },
      uHazeSun: { value: sunDirection },
      uHazeTime: time,
    };
  }

  /** @param {boolean} enabled */
  setEnabled(enabled) {
    if (enabled && !this._uniforms.uHazeMap.value) this._bake();
    super.setEnabled(enabled);
  }

  _bake() {
    const grid = this._grid;
    const w = Math.round(grid.worldWidth * DENSITY);
    const h = Math.round(grid.worldHeight * DENSITY);
    const worldX = (u) => (u + 0.5) / DENSITY - grid.originX;
    const worldZ = (v) => (v + 0.5) / DENSITY - grid.originZ;
    const heights = new Float32Array(w * h);
    for (let v = 0; v < h; v++) {
      for (let u = 0; u < w; u++) {
        const y = this._surfaceHeight(worldX(u), worldZ(v));
        heights[v * w + u] = Number.isFinite(y) ? Math.max(0.12, y) : 0.12;
      }
    }
    const mean = blur(heights, w, h, Math.round((RADIUS / 2) * DENSITY));

    const cities = grid.getAllCities().filter((c) => c.type !== 'camp');
    let strength = new Float32Array(w * h);
    for (let v = 0; v < h; v++) {
      const z = worldZ(v);
      const alps = 1 - smooth(ALPINE_MAX_Z - 3, ALPINE_MAX_Z + 3, z);
      for (let u = 0; u < w; u++) {
        const x = worldX(u);
        const i = v * w + u;
        // Nur wo die Umgebung wirklich bergig ist; der Apennin (östlich Korsikas) nur leicht
        const inAlps = smooth(0.75, 1.7, mean[i]) * alps;
        const inHills = smooth(0.5, 1.1, mean[i]) * (1 - alps) * smooth(-26, -22, x) * (1 - smooth(26, 32, z)) * 0.3;
        let s = inAlps + inHills;
        if (s <= 0) continue;
        for (const city of cities) s *= 0.15 + 0.85 * smooth(0.8, 2.2, Math.hypot(x - city.x, z - city.z));
        if (alps > 0) s *= 0.55 + 0.45 * smooth(0.3, 1.3, this._roadDistance(x, z));
        strength[i] = s;
      }
    }
    strength = blur(strength, w, h, 1);

    const data = new Uint8Array(w * h * 4);
    for (let v = 0; v < h; v++) {
      for (let u = 0; u < w; u++) {
        const i = v * w + u;
        // Der Apennin ist flach gezeichnet: dort den Spiegel etwas anheben, sonst bleibt in den Tälern nichts
        const lift = 0.22 * smooth(ALPINE_MAX_Z - 3, ALPINE_MAX_Z + 3, worldZ(v));
        data[i * 4] = Math.round((Math.min(TOP_MAX, mean[i] + lift) / TOP_MAX) * 255);
        data[i * 4 + 1] = Math.round(Math.min(1, strength[i]) * 255);
        data[i * 4 + 3] = 255;
      }
    }
    const map = new THREE.DataTexture(data, w, h);
    map.magFilter = THREE.LinearFilter;
    map.minFilter = THREE.LinearFilter;
    map.needsUpdate = true;
    this._uniforms.uHazeMap.value = map;

    // Das Rauschen braucht eine eigene, wiederholbare Kachel
    const noiseSize = 64;
    const tile = new Uint8Array(noiseSize * noiseSize * 4);
    for (let v = 0; v < noiseSize; v++) {
      for (let u = 0; u < noiseSize; u++) tile[(v * noiseSize + u) * 4] = Math.round(tileNoise(u / noiseSize, v / noiseSize) * 255);
    }
    const noise = new THREE.DataTexture(tile, noiseSize, noiseSize);
    noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
    noise.magFilter = THREE.LinearFilter;
    noise.minFilter = THREE.LinearFilter;
    noise.needsUpdate = true;
    this._uniforms.uHazeNoise.value = noise;
  }

  _injectHaze(shader) {
    Object.assign(shader.uniforms, this._uniforms);
    injectWorldPosition(shader, 'vHazePos');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vHazePos;
        uniform sampler2D uHazeMap, uHazeNoise;
        uniform vec2 uHazeScale, uHazeOrigin;
        uniform vec3 uHazeSun;
        uniform float uHazeTime;`
      )
      .replace(
        '#include <opaque_fragment>',
        `{
          vec2 haze = texture2D(uHazeMap, (vHazePos.xz + uHazeOrigin) * uHazeScale).rg;
          if (haze.g > 0.004) {
            float drift = texture2D(uHazeNoise, vHazePos.xz / 17.0 + vec2(0.006, 0.0023) * uHazeTime).r;
            float depth = haze.r * ${TOP_MAX.toFixed(1)} - 0.2 + (drift - 0.5) * 0.14 - vHazePos.y;
            vec3 toEye = normalize(cameraPosition - vHazePos);
            // Flacher Blick geht länger durch die Dunstschicht
            float amount = haze.g * smoothstep(-0.25, 1.35, depth) * (0.92 + 0.16 * drift) * (1.3 - 0.4 * toEye.y);
            float facing = max(0.0, dot(normalize(-toEye.xz + 1e-5), normalize(uHazeSun.xz)));
            vec3 hazeColor = mix(vec3(0.42, 0.56, 0.74), vec3(0.72, 0.62, 0.50), facing * facing * 0.7);
            outgoingLight = mix(outgoingLight, hazeColor, clamp(amount, 0.0, 1.0) * 0.6);
          }
        }
        #include <opaque_fragment>`
      );
  }
}
