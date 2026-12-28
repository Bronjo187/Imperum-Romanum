// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { smoothstep } from './riverTerrain.js';
import { LAKE_GROW, lakeDistance } from './waterCourses.js';

/** Überstand des Wasserbands in die Böschung; die Uferlinie entsteht durch den Schnitt mit dem Gelände. */
const OVERLAP = 0.09;
const LANES = [-1, -0.7, -0.35, 0, 0.35, 0.7, 1];

const QUAD = [[0, 0], [0, 1], [1, 1], [0, 0], [1, 1], [1, 0]];
const QUAD_FLIPPED = [[0, 0], [0, 1], [1, 0], [0, 1], [1, 1], [1, 0]];

const FULL = 0.86;
/** Halbe Breite des Wasserbands samt Überstand. */
const reach = (w) => (w > 0.004 ? w + OVERLAP * smoothstep(w / 0.1) : 0);
/** Zum Ufer hin klar auslaufend statt mit harter Kante (u = Querposition, 1 = Rand). */
const opacity = (u) => FULL * (1 - smoothstep((u - 0.4) / 0.6));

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
   * @param {import('./riverTerrain.js').TerrainSurface} params.surface fertiges Gelände
   */
  constructor({ scene, mapGrid, riverTerrain, surface }) {
    this._scene = scene;
    this._surface = surface;
    this._grid = mapGrid;
    this._seaY = mapGrid.waterSurfaceY;
    this._profiles = riverTerrain.profiles;
    this._lakes = riverTerrain.lakes;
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

  /** Deckkraft, die der Hauptfluss an (x, z) schon hat. */
  _coverage(samples, x, z) {
    let best = Infinity;
    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i];
      const b = samples[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      const w = a.drawW + (b.drawW - a.drawW) * t;
      best = Math.min(best, Math.hypot(x - a.x - dx * t, z - a.z - dz * t) / (reach(w) || 1e-6));
    }
    return opacity(best);
  }

  /** Küstenabstand, weich zwischen den Feldmitten: 1 im Uferfeld, unter 0 im Meer. */
  _coastAt(x, z) {
    const g = this._grid;
    const u = Math.max(0, Math.min(g.cols - 1.001, x + g.originX - 0.5));
    const v = Math.max(0, Math.min(g.rows - 1.001, z + g.originZ - 0.5));
    const [c, r] = [Math.floor(u), Math.floor(v)];
    const at = (dc, dr) => g.coastDistance[g.index(c + dc, r + dr)];
    const top = at(0, 0) + (at(1, 0) - at(0, 0)) * (u - c);
    return top + (at(0, 1) + (at(1, 1) - at(0, 1)) * (u - c) - top) * (v - r);
  }

  /** Im See übernimmt die Seefläche; der Fluss blendet erst ein Stück hinter dem Ufer aus. */
  _outsideLake(x, z) {
    let edge = Infinity;
    for (const { ring, box } of this._lakes) {
      if (x < box[0] - 1 || x > box[2] + 1 || z < box[1] - 1 || z > box[3] + 1) continue;
      edge = Math.min(edge, lakeDistance(ring, x, z) - LAKE_GROW);
    }
    return smoothstep((edge + 0.3) / 0.3);
  }

  /**
   * Schwemmfahne an jeder Mündung: trübes, helles Flusswasser fächert ins Meer auf und verliert sich.
   * Liegt im selben Mesh wie die Flüsse (kein weiterer Draw-Call).
   */
  _addPlumes(positions, colors, flow) {
    const silt = new THREE.Color('#a9b98a');
    const clear = new THREE.Color('#4aa9a8');
    const atSea = (s) => this._surface.heightAt(s.x, s.z) <= this._seaY + 0.002;
    const [ROWS, COLS] = [16, 12];
    const mouths = [];
    for (const { river, samples } of this._profiles.values()) {
      if (river.endJunction) continue;
      let shore = samples.length;
      while (shore > 0 && atSea(samples[shore - 1])) shore--;
      if (shore < 4 || shore >= samples.length) continue;
      const mouth = samples[shore];
      const back = samples[Math.max(0, shore - 6)];
      const len = Math.hypot(mouth.x - back.x, mouth.z - back.z) || 1;
      const [tx, tz] = [(mouth.x - back.x) / len, (mouth.z - back.z) / len];
      const width = Math.max(0.1, mouth.drawW);
      // Liegen Mündungen dicht beieinander (Delta), teilen sie sich die Deckkraft, sonst entsteht ein Schleier
      const near = mouths.filter((m) => Math.hypot(m.x - mouth.x, m.z - mouth.z) < 3).length;
      mouths.push(mouth);
      const share = 1 / (1 + near * 0.8);
      const reachOut = 1.3 + width * 3;
      const point = (i, k) => {
        const t = i / ROWS;
        const u = (k / COLS) * 2 - 1;
        // Beginnt knapp vor der Uferlinie und wird nach draußen breit, mit ausgefranstem Rand
        const d = -0.3 + t * (reachOut + 0.3);
        const ragged = 1 + 0.1 * Math.sin(i * 1.9 + u * 4.3 + mouth.x * 7);
        const half = (width * 0.9 + t * (0.45 + width * 1.5)) * ragged;
        const [x, z] = this._surface.clampToMap(mouth.x + tx * d - tz * half * u, mouth.z + tz * d + tx * half * u);
        const sea = this._surface.heightAt(x, z) <= this._seaY + 0.002;
        const col = silt.clone().lerp(clear, smoothstep(t * 1.2 + Math.abs(u) * 0.3));
        return {
          pos: [x, this._seaY + 0.008, z],
          col,
          alpha: sea ? 0.7 * share * smoothstep(t / 0.14) * (1 - smoothstep(t)) * (1 - u * u) ** 2 : 0,
          // Querlage 1: ohne Strömungsschlieren, die hier wie Schaumflecken wirken
          flow: [mouth.along + d, 1, 0],
        };
      };
      for (let i = 0; i < ROWS; i++) {
        for (let k = 0; k < COLS; k++) {
          const [a, b, c, d] = [point(i, k), point(i, k + 1), point(i + 1, k), point(i + 1, k + 1)];
          if (a.alpha + b.alpha + c.alpha + d.alpha < 0.01) continue;
          for (const v of [a, b, d, a, d, c]) {
            positions.push(...v.pos);
            colors.push(v.col.r, v.col.g, v.col.b, v.alpha);
            flow.push(...v.flow);
          }
        }
      }
    }
  }

  _build() {
    const positions = [];
    const colors = [];
    const flow = [];
    const cDeep = new THREE.Color('#2585a0');
    const cShallow = new THREE.Color('#5fb8b4');
    /** Helleres Wasser des Zuflusses, das sich erst stromab vermischt */
    const cSilt = new THREE.Color('#7cc3b4');

    // Geht ein Zufluss an der Quelle in den Hauptfluss über, teilen beide die Querrichtung: keine Naht
    const heads = new Map();
    for (const { river, samples } of this._profiles.values()) {
      if (!river.endJunction?.head) continue;
      const a = samples[samples.length - 1];
      const b = this._profiles.get(river.endJunction.parentId).samples[0];
      const len = Math.hypot(a.tx + b.tx, a.tz + b.tz) || 1;
      const turn = { tx: (a.tx + b.tx) / len, tz: (a.tz + b.tz) / len };
      heads.set(a, turn).set(b, turn);
    }

    for (const { river, samples } of this._profiles.values()) {
      const end = samples[samples.length - 1].along;
      const junction = river.endJunction?.head ? null : river.endJunction ?? river.startJunction;
      const parent = junction && this._profiles.get(junction.parentId)?.samples;
      const rows = samples.map((s) => {
        const half = reach(s.drawW);
        // Sobald der Fluss Meereshöhe erreicht, übernimmt die Meeresfläche
        const sea = river.endJunction ? 1 : smoothstep((s.y - this._seaY - 0.012) / 0.1) *
          // und auf dem letzten Stück ab der Uferlinie verschwindet sein dunkleres Wasser
          (end - s.along < 3 ? smoothstep((this._coastAt(s.x, s.z) + 0.7) / 1.2) : 1);
        const { tx, tz } = heads.get(s) ?? s;
        return LANES.map((u) => {
          // Schräg vom Kartenrand kommende Flüsse ragen nicht über die Kante
          const [x, z] = this._surface.clampToMap(s.x - tz * half * u, s.z + tx * half * u);
          // Nichts schwebt: Wo der Boden unter dem Wasserspiegel wegfällt, liegt das Wasser auf ihm
          const ground = this._surface.heightAt(x, z);
          const drop = Math.abs(u) === 1 ? 0.004 : 0.24;
          // Zusammen decken beide Flüsse genau so stark wie einer: keine Naht und kein doppeltes Wasser
          const own = opacity(Math.abs(u));
          const mix = s.mouth * (1 - s.plume);
          let alpha = own;
          if (parent) {
            const there = this._coverage(parent, x, z);
            const both = FULL * (1 - (1 - own / FULL) * (1 - there / FULL));
            alpha = Math.max(1 - (1 - both) / (1 - there), own * 0.55 * mix);
          }
          return {
            pos: [x, ground < s.y - drop ? ground + (drop > 0.1 ? 0.03 : 0.004) : s.y, z],
            col: cDeep.clone().lerp(cShallow, Math.abs(u)).lerp(cSilt, 0.4 * mix),
            alpha: alpha * sea * this._outsideLake(x, z),
            flow: [s.along, u, mix],
          };
        });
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
    this._addPlumes(positions, colors, flow);
    // Seen als flache Kacheln bis knapp ins Ufer; die Uferlinie entsteht wie bei den Flüssen am Gelände
    const STEP = 0.1;
    for (const { ring, box, level } of this._lakes) {
      for (let x = box[0] - LAKE_GROW - STEP; x < box[2] + LAKE_GROW + STEP; x += STEP) {
        for (let z = box[1] - LAKE_GROW - STEP; z < box[3] + LAKE_GROW + STEP; z += STEP) {
          if (lakeDistance(ring, x + STEP / 2, z + STEP / 2) - LAKE_GROW > STEP * 0.8) continue;
          // Diagonale entlang der Uferlinie, sonst wirkt der Rand geriffelt
          const at = (u, v) => lakeDistance(ring, x + u * STEP, z + v * STEP);
          const flip = Math.abs(at(0, 0) - at(1, 1)) > Math.abs(at(0, 1) - at(1, 0));
          for (const [u, v] of flip ? QUAD_FLIPPED : QUAD) {
            const px = x + u * STEP;
            const pz = z + v * STEP;
            const edge = lakeDistance(ring, px, pz) - LAKE_GROW;
            const depth = smoothstep(-edge / 0.35);
            const col = cShallow.clone().lerp(cDeep, depth);
            // Außerhalb des Ufers taucht die Fläche unter tieferes Gelände, statt darüber zu schweben
            const ground = this._surface.heightAt(px, pz);
            const spill = edge > 0.2 || (edge > 0.06 && ground < level - 0.03);
            positions.push(px, spill ? Math.min(ground, level) - 0.02 : level, pz);
            // Seichtes Wasser läuft klar aus; Mulden abseits des Sees bleiben trocken
            const shallow = smoothstep((level - ground + 0.005) / 0.055) * (1 - smoothstep((edge + 0.02) / 0.1));
            colors.push(col.r, col.g, col.b, (0.74 + 0.18 * depth) * shallow);
            flow.push(px * 0.5, 0.5, 0);
          }
        }
      }
    }
    if (positions.length === 0) return;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
    geo.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 3));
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
        roughness: 0.42,
        metalness: 0,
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
    material.customProgramCacheKey = () => 'chronicle-river-flow-v4';
    material.onBeforeCompile = (shader, renderer) => {
      fogCompile.call(material, shader, renderer);
      shader.uniforms.uTime = time;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aFlow;\nvarying vec3 vFlow;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlow = aFlow;');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          varying vec3 vFlow;
          float flowNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            vec4 h = fract(sin(vec4(dot(i, vec2(127.1, 311.7)), dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7)),
              dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7)), dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7)))) * 43758.5453);
            return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y);
          }`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          // Lange, stromab wandernde Strömungslinien (x = Lauflänge, y = Querposition)
          float bend = sin(vFlow.x * 1.3 - uTime * 0.4) * 0.14;
          float lane = (vFlow.y + bend) * 4.2;
          // In der Mitte fließt es schneller: Alle Muster wölben sich pfeilförmig stromab
          float run = vFlow.x + 0.3 * vFlow.y * vFlow.y;
          float streak = smoothstep(0.58, 0.86, flowNoise(vec2(run * 1.5 - uTime * 1.5, lane)))
                       + 0.6 * smoothstep(0.62, 0.9, flowNoise(vec2(run * 2.6 - uTime * 2.1, lane * 1.7 + 9.0)));
          float calm = 1.0 - smoothstep(0.08, 0.3, fwidth(vFlow.x));
          // Feine Kräuselwellen: helle und dunkle Querrippen, die schneller als die Schlieren treiben
          float ripple = flowNoise(vec2(run * 7.0 - uTime * 3.2, vFlow.y * 2.0 + bend * 3.0)) - 0.5;
          ripple *= 1.0 - smoothstep(0.02, 0.09, fwidth(vFlow.x));
          diffuseColor.rgb *= 1.0 + ripple * 0.3;
          diffuseColor.rgb += vec3(0.11, 0.14, 0.13) * streak * calm * (1.0 - vFlow.y * vFlow.y) * (1.0 + 0.8 * vFlow.z);
          diffuseColor.a = min(1.0, diffuseColor.a * (1.0 + 0.5 * vFlow.z * streak * calm));`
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
