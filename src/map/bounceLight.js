// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { TERRAIN_ID } from './terrainTypes.js';

/**
 * Nachgeahmtes Umgebungslicht (keine echte globale Beleuchtung), rein optisch.
 *
 * Ein einmal berechnetes Kartenbild:
 *  - RGB: was der Boden zurückwirft (Sand warm, Wiese grünlich, Wasser kühl), weich zwischen den Kacheln.
 *  - A: Verdeckung, also weiche Abdunklung am Boden unter Bäumen und an Stadtmauern.
 * Die Shader lesen es nur ab: keine zusätzlichen Draw-Calls oder Dreiecke.
 * Ausgeschaltet bleibt der Shader unverändert und nichts wird berechnet.
 */

/** Faktoren auf das Umgebungslicht; im Mittel etwa gleich hell, damit nichts absäuft. */
const TINT = {
  sand: [1.22, 1.05, 0.8],
  meadow: [0.96, 1.12, 0.86],
  hills: [1.08, 1.07, 0.86],
  water: [0.84, 1.0, 1.2],
  rock: [1.0, 1.0, 1.02],
};

/** Kronenradius je Art (bei Größe 1) und Stärke der Abdunklung darunter. */
const PLANTS = {
  fir: [0.62, 0.5],
  cypress: [0.42, 0.45],
  pine: [0.78, 0.48],
  olive: [0.6, 0.44],
  oak: [0.72, 0.5],
  palm: [0.6, 0.38],
  poplar: [0.4, 0.4],
  bush: [0.36, 0.3],
};

const WALL_RADIUS = 0.52;
/** Bildpunkte je Welt-Einheit im Kartenbild. */
const DENSITY = 8;

const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class BounceLight {
  /**
   * @param {object} params
   * @param {import('./mapGrid.js').MapGrid} params.mapGrid
   * @param {THREE.Scene} params.scene
   */
  constructor({ mapGrid, scene }) {
    this._grid = mapGrid;
    this._scene = scene;
    this.enabled = false;
    /** @type {THREE.Material[]} */
    this._materials = [];
    /** @type {Array<{ kind: string, x: number, z: number, scale: number }>} */
    this._plants = [];
    this._uniforms = {
      uGiMap: { value: /** @type {THREE.DataTexture | null} */ (null) },
      uGiScale: { value: new THREE.Vector2(1 / mapGrid.worldWidth, 1 / mapGrid.worldHeight) },
      uGiOrigin: { value: new THREE.Vector2(mapGrid.originX, mapGrid.originZ) },
    };
    this._collectPlants();
  }

  /** Standorte merken, solange noch alle Exemplare in den Puffern liegen (vor dem Culling). */
  _collectPlants() {
    for (const child of this._scene.children) {
      const mesh = /** @type {THREE.InstancedMesh} */ (child);
      const kind = mesh.userData.flora?.kind;
      if (!mesh.isInstancedMesh || !PLANTS[kind]) continue;
      const m = mesh.instanceMatrix.array;
      for (let i = 0; i < mesh.count; i++) {
        const o = i * 16;
        this._plants.push({ kind, x: m[o + 12], z: m[o + 14], scale: Math.hypot(m[o], m[o + 2]) });
      }
    }
  }

  _bake() {
    const grid = this._grid;
    const { cols, rows } = grid;
    const tint = new Uint8Array(cols * rows * 4);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const i = grid.index(col, row);
        const id = grid.reliefTerrain[i];
        let color;
        if (id === TERRAIN_ID.DEEP_SEA || id === TERRAIN_ID.COASTAL_SEA) color = TINT.water;
        else if (id === TERRAIN_ID.DESERT_PLAINS || id === TERRAIN_ID.DUNES || id === TERRAIN_ID.STEEP_DUNES) color = TINT.sand;
        else if (id === TERRAIN_ID.HILLS) color = TINT.hills;
        else if (id === TERRAIN_ID.MOUNTAIN || id === TERRAIN_ID.MOUNTAIN_PASS) color = TINT.rock;
        else color = TINT.meadow;
        // Uferstreifen bekommen kühles Licht vom Wasser ab
        const shore = color === TINT.water ? 0 : 1 - smooth(0.6, 2.4, grid.coastDistance[i]);
        for (let k = 0; k < 3; k++) {
          tint[i * 4 + k] = Math.round((color[k] + (TINT.water[k] - color[k]) * shore * 0.55) * 127.5);
        }
        tint[i * 4 + 3] = 255;
      }
    }

    const w = Math.round(grid.worldWidth * DENSITY);
    const h = Math.round(grid.worldHeight * DENSITY);
    const occ = new Uint8Array(w * h);
    // `strength(d)` je Bildpunkt im Umkreis; der stärkste Wert gewinnt, Wälder werden so nicht schwarz
    const stamp = (x, z, radius, strength) => {
      const cx = (x + grid.originX) * DENSITY;
      const cz = (z + grid.originZ) * DENSITY;
      const r = radius * DENSITY;
      for (let v = Math.max(0, Math.floor(cz - r)); v < Math.min(h, cz + r); v++) {
        for (let u = Math.max(0, Math.floor(cx - r)); u < Math.min(w, cx + r); u++) {
          const value = strength(Math.hypot(u + 0.5 - cx, v + 0.5 - cz) / DENSITY) * 255;
          if (value > occ[v * w + u]) occ[v * w + u] = value;
        }
      }
    };
    for (const p of this._plants) {
      const [radius, strength] = PLANTS[p.kind];
      const r = radius * p.scale + 0.08;
      stamp(p.x, p.z, r, (d) => strength * (1 - smooth(r * 0.3, r, d)));
    }
    for (const city of grid.getAllCities()) {
      if (city.type === 'camp') continue;
      // Saum an der Mauer (außen und innen) und etwas Enge in den Gassen
      stamp(city.x, city.z, WALL_RADIUS + 0.32, (d) =>
        Math.max(0.52 * (1 - smooth(0.02, 0.3, Math.abs(d - WALL_RADIUS))), d < WALL_RADIUS ? 0.22 : 0)
      );
    }

    // Farbe weich auf die Bildpunkte hochrechnen und mit der Verdeckung in ein Bild packen
    const data = new Uint8Array(w * h * 4);
    for (let v = 0; v < h; v++) {
      const fy = Math.min(rows - 1, Math.max(0, ((v + 0.5) / h) * rows - 0.5));
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const y1 = Math.min(rows - 1, y0 + 1);
      for (let u = 0; u < w; u++) {
        const fx = Math.min(cols - 1, Math.max(0, ((u + 0.5) / w) * cols - 0.5));
        const x0 = Math.floor(fx);
        const tx = fx - x0;
        const x1 = Math.min(cols - 1, x0 + 1);
        const o = (v * w + u) * 4;
        for (let k = 0; k < 3; k++) {
          const top = tint[(y0 * cols + x0) * 4 + k] * (1 - tx) + tint[(y0 * cols + x1) * 4 + k] * tx;
          const bottom = tint[(y1 * cols + x0) * 4 + k] * (1 - tx) + tint[(y1 * cols + x1) * 4 + k] * tx;
          data[o + k] = top * (1 - ty) + bottom * ty;
        }
        data[o + 3] = occ[v * w + u];
      }
    }
    const map = new THREE.DataTexture(data, w, h);
    map.magFilter = THREE.LinearFilter;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.needsUpdate = true;
    this._uniforms.uGiMap.value = map;
  }

  /**
   * Nach allen anderen Shader-Injektionen aufrufen.
   * @param {THREE.Material | null | undefined} material
   * @param {'ground' | 'prop'} mode Boden mit Verdeckung; Dinge darauf nur mit Bodenfarbe
   */
  patch(material, mode) {
    if (!material) return;
    const compile = material.onBeforeCompile;
    const baseKey = material.customProgramCacheKey;
    material.customProgramCacheKey = () => `${baseKey.call(material)}|gi:${this.enabled ? mode : ''}`;
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      if (this.enabled) this._inject(shader, mode);
    };
    this._materials.push(material);
    if (this.enabled) material.dispose();
  }

  _inject(shader, mode) {
    Object.assign(shader.uniforms, this._uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGiPos;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 giPos = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          giPos = instanceMatrix * giPos;
        #endif
        vGiPos = (modelMatrix * giPos).xyz;`
      );
    const ground = mode === 'ground';
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGiPos;
        uniform sampler2D uGiMap;
        uniform vec2 uGiScale, uGiOrigin;`
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
        {
          vec4 giSample = texture2D(uGiMap, (vGiPos.xz + uGiOrigin) * uGiScale);
          vec3 giTint = giSample.rgb * 2.0;
          ${
            ground
              ? 'float giDown = 0.0;'
              : `// Nach unten und zur Seite gewandte Flächen fangen mehr vom Boden ein
          float giDown = 0.5 - 0.5 * inverseTransformDirection(normal, viewMatrix).y;`
          }
          reflectedLight.indirectDiffuse *= max(vec3(0.0), 1.0 + (giTint - 1.0) * (${ground ? '1.9' : '1.3'} + giDown)) * 1.06;
          reflectedLight.directDiffuse *= 1.0 + (giTint - 1.0) * ${ground ? '0.55' : '0.25'};
          ${
            ground
              ? `float giOcc = giSample.a;
          reflectedLight.indirectDiffuse *= 1.0 - 0.95 * giOcc;
          reflectedLight.directDiffuse *= 1.0 - 0.8 * giOcc;`
              : ''
          }
        }`
      );
  }

  /** @param {boolean} enabled */
  setEnabled(enabled) {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (enabled && !this._uniforms.uGiMap.value) this._bake();
    // dispose statt nur needsUpdate: sonst behält three beim Zurückschalten die alten Uniforms
    for (const material of this._materials) material.dispose();
  }
}
