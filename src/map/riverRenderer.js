// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { smoothstep } from './riverTerrain.js';

/** Überstand des Wasserbands in die Böschung; die Uferlinie entsteht durch den Schnitt mit dem Gelände. */
const OVERLAP = 0.09;
const LANES = [-1, -0.55, 0, 0.55, 1];

/**
 * Wasserflächen aller Flüsse als 1 Mesh (+1 Draw-Call). Bett und Ufer liegen im Terrain-Mesh
 * (RiverTerrain); Farbe, Transparenz und Glanz entsprechen dem Mittelmeer, in das die Flüsse
 * an der Mündung weich überblenden.
 */
export class RiverRenderer {
  /**
   * @param {object} params
   * @param {THREE.Scene} params.scene
   * @param {import('./mapGrid.js').MapGrid} params.mapGrid
   * @param {import('./riverTerrain.js').RiverTerrain} params.riverTerrain
   */
  constructor({ scene, mapGrid, riverTerrain }) {
    this._scene = scene;
    this._seaY = mapGrid.waterSurfaceY;
    this._profiles = riverTerrain.profiles;
    /** @type {THREE.Mesh | null} */
    this._mesh = null;
    this._build();
  }

  /** @returns {THREE.MeshStandardMaterial | null} */
  get material() {
    return /** @type {any} */ (this._mesh?.material ?? null);
  }

  /** @returns {THREE.Mesh | null} */
  get mesh() {
    return this._mesh;
  }

  /** Blendet Zuflüsse und Delta-Arme innerhalb des Elternflusses aus (kein doppeltes Wasser). */
  _junctionAlpha(sample, junction) {
    const parent = junction && this._profiles.get(junction.parentId);
    if (!parent) return 1;
    let edge = Infinity;
    for (const s of parent.samples) edge = Math.min(edge, Math.hypot(sample.x - s.x, sample.z - s.z) - s.halfW);
    return smoothstep((edge + 0.3) / 0.35);
  }

  _build() {
    const positions = [];
    const colors = [];
    const flow = [];
    const cDeep = new THREE.Color('#2d829e');
    const cShallow = new THREE.Color('#4a9fae');

    for (const { river, samples } of this._profiles.values()) {
      const rows = samples.map((s) => {
        const half = s.halfW > 0.004 ? s.halfW + OVERLAP * smoothstep(s.halfW / 0.1) : 0;
        // Sobald der Fluss Meereshöhe erreicht, übernimmt die Meeresfläche
        const sea = river.endJunction ? 1 : smoothstep((s.y - this._seaY - 0.012) / 0.1);
        const fade = sea * this._junctionAlpha(s, river.startJunction) * this._junctionAlpha(s, river.endJunction);
        return LANES.map((u) => ({
          pos: [s.x - s.tz * half * u, s.y, s.z + s.tx * half * u],
          col: cDeep.clone().lerp(cShallow, Math.abs(u)),
          alpha: (0.86 - 0.22 * Math.abs(u)) * fade,
          flow: [s.along, u],
        }));
      });
      for (let i = 0; i < rows.length - 1; i++) {
        for (let k = 0; k < LANES.length - 1; k++) {
          const a = rows[i][k];
          const b = rows[i][k + 1];
          const c = rows[i + 1][k];
          const d = rows[i + 1][k + 1];
          if (a.alpha + b.alpha + c.alpha + d.alpha < 0.01) continue;
          for (const v of [a, b, d, a, d, c]) {
            positions.push(...v.pos);
            colors.push(v.col.r, v.col.g, v.col.b, v.alpha);
            flow.push(...v.flow);
          }
        }
      }
    }
    if (positions.length === 0) return;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
    geo.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 2));
    // Durchgehend nach oben gerichtete Normalen: ruhiger Wasserspiegel wie beim Meer
    const normals = new Float32Array(positions.length);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));

    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        roughness: 0.22,
        metalness: 0.12,
      })
    );
    mesh.name = 'ItalianRivers';
    mesh.receiveShadow = true;
    mesh.renderOrder = 2;
    this._mesh = mesh;
    this._scene.add(mesh);
  }

  /**
   * Ergänzt Strömungsschlieren nach der Kriegsnebel-Injektion.
   * @param {{ value: number }} time Simulationszeit (steht bei Pause)
   */
  injectFlow(time) {
    const material = this.material;
    if (!material) return;
    const fogCompile = material.onBeforeCompile;
    material.customProgramCacheKey = () => 'chronicle-river-flow-v1';
    material.onBeforeCompile = (shader, renderer) => {
      fogCompile.call(material, shader, renderer);
      shader.uniforms.uTime = time;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aFlow;\nvarying vec2 vFlow;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlow = aFlow;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec2 vFlow;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float bend = sin(vFlow.x * 1.7 - uTime * 0.5) * 0.12;
          float streak = sin((vFlow.y + bend) * 13.0) * sin(vFlow.x * 3.1 - uTime * 1.6 + vFlow.y * 2.0);
          diffuseColor.rgb += vec3(0.05, 0.07, 0.07) * smoothstep(0.35, 0.95, streak) * (1.0 - vFlow.y * vFlow.y);`
        );
    };
    material.needsUpdate = true;
  }

  dispose() {
    if (!this._mesh) return;
    this._scene.remove(this._mesh);
    this._mesh.geometry.dispose();
    this.material?.dispose();
    this._mesh = null;
  }
}
