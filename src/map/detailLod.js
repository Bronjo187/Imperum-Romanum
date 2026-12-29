// @ts-check

import { coastRockiness } from './coastRock.js';
import * as THREE from '../../vendor/three/three.module.min.js';
import { TERRAIN_ID } from './terrainTypes.js';
import { isInCove } from './pirateCove.js';
import { createFloraGeometry } from './floraModels.js';
import { injectFoliage, useFoliage } from './foliageTexture.js';
import { createFish, createBlossoms, createFoamRing, createGrassBladeTuft, createGull } from './detailModels.js';
import { createSchoolMesh } from './fishSchool.js';
import { PAINT_GLSL } from './terrainPainting.js';
import { applySurfaceShading } from './surfaceShading.js';

/**
 * Nahzoom-Details (Gras, Macchia, Schilf, Uferfelsen, Kiesel, Gischt, Fische, Möwen).
 *
 * Rein optisch. Die Landschaft wird in Kacheln erst dann berechnet, wenn die Kamera nah
 * herankommt, und in feste InstancedMesh-Puffer rund um den Blickpunkt kopiert. In der
 * Fernansicht sind alle Meshes unsichtbar (keine Draw-Calls, keine Dreiecke).
 * Sichtbarkeit läuft über die Echtzeit-Kamera, Bewegung über die Simulationszeit.
 */

/** Ab FAR beginnen die Details zu wachsen, ab NEAR sind sie voll da. */
const LOD_FAR = 18;
const LOD_NEAR = 8;
const CHUNK = 4;
const MAX_RADIUS = 18;
/** Rechenzeit je Bild für neue Kacheln; angefangene Kacheln rechnen im nächsten Bild weiter. */
const CHUNK_BUDGET_MS = 2;
/** Spielraum um eine Kachel beim Sichttest (Pflanzenhöhe, Schatten der Felsen). */
const VIEW_PAD = 1.5;

/** Obergrenze je Ebene (Instanzen im Umkreis). */
const CAPACITY = Object.freeze({ grass: 26000, shrub: 5000, flower: 2200, rock0: 900, rock1: 900, rock2: 900, pebble: 4200, foam: 700 });
/** Drei Felsgruppen-Formen, damit nicht überall derselbe Stein liegt. */
const ROCKS = /** @type {const} */ (['rock0', 'rock1', 'rock2']);

function hash(a, b, seed) {
  let n = Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Glattes Wertrauschen 0..1 für unregelmäßig geformte Wiesenflecken. */
function noise(x, z, seed) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const tx = (x - x0) * (x - x0) * (3 - 2 * (x - x0));
  const tz = (z - z0) * (z - z0) * (3 - 2 * (z - z0));
  const top = hash(x0, z0, seed) * (1 - tx) + hash(x0 + 1, z0, seed) * tx;
  const bottom = hash(x0, z0 + 1, seed) * (1 - tx) + hash(x0 + 1, z0 + 1, seed) * tx;
  return top * (1 - tz) + bottom * tz;
}

/** Gras-Instanzen bekommen exakt denselben Bewuchs und dieselbe Feldereinteilung wie der Boden darunter. */
function paintLikeGround(shader) {
  shader.vertexShader = shader.vertexShader.replace(
    '#include <color_vertex>',
    `#include <color_vertex>
          {
            vec3 o = instanceMatrix[3].xyz;
            vec2 p = o.xz;
            vec2 warp = vec2(paintNoise(p * 0.55), paintNoise(p * 0.55 + 17.3)) - 0.5;
            vec4 cover = paintLand(p + warp * 0.35);
            vec3 meadow = paintMeadow(instanceColor, p, cover, smoothstep(0.12, 0.35, o.y));
            vec3 sown = paintFields(meadow, p, warp, cover, o.y, 1.0, 0.0);
            detailCrop = smoothstep(0.02, 0.08, distance(sown, meadow));
            vec3 ground = paintNatural(sown);
            // Jedes Büschel eine Spur trockener oder frischer, nie dunkler als der Boden
            float mood = paintNoise(p * 2.7 + 13.0);
            // Im Trockenen helles Stroh, in der Aue frisches Grün
            vec3 fresh = mix(vec3(0.9, 1.06, 0.92), vec3(1.14, 1.18, 0.98), mood);
            vec3 straw = mix(vec3(1.06, 1.04, 0.98), vec3(1.42, 1.32, 1.16), mood);
            ground *= mix(fresh, straw, smoothstep(0.35, 0.8, cover.z) * (1.0 - cover.w)) * (0.94 + 0.12 * paintHash(p));
            vColor.rgb = ground * color.rgb;
          }`
  );
}

/**
 * Halme von beiden Seiten wie den Boden beleuchten (keine dunklen Rückseiten) und im Schatten
 * leicht aufhellen, damit sie nie als schwarze Striche stehen.
 */
function softGrassLight(shader) {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.1;');
}

/** Wachsen/Schrumpfen je Instanz (kein Aufploppen) und optional Wind. */
const GROW_PARS = `
  uniform vec2 uFocus;
  uniform float uDetail, uRadius, uTime;
  float detailGrow(vec3 origin) {
    return uDetail * (1.0 - smoothstep(uRadius * 0.68, uRadius, distance(origin.xz, uFocus)));
  }`;

export class DetailLod {
  /**
   * @param {object} params
   * @param {THREE.Scene} params.scene
   * @param {import('./mapGrid.js').MapGrid} params.grid
   * @param {(x: number, z: number) => number} params.surfaceHeight mind. Meeresspiegel
   * @param {(x: number, z: number, out: THREE.Color) => THREE.Color} params.groundColor
   * @param {import('./riverTerrain.js').RiverTerrain} params.rivers
   * @param {import('./cityEnsembleRenderer.js').CityEnsembleRenderer} params.cities
   * @param {{ value: number }} params.time Simulationszeit (steht bei Pause)
   * @param {{ value: number }} params.tide
   * @param {{ uLand: { value: any }, uLandMap: { value: any } }} params.landUniforms Landschaftsschema
   * @param {import('./landCover.js').LandCover} params.landCover bestimmt, was wo wächst
   * @param {(x0: number, z0: number, x1: number, z1: number) => boolean} params.isKnown unter dem Pergament wächst nichts
   */
  constructor({ scene, grid, surfaceHeight, groundColor, rivers, cities, time, tide, landUniforms, landCover, isKnown }) {
    this._isKnown = isKnown;
    /** @type {Map<number, boolean>} Kachel schon entdeckt? Gilt für einen Nebelstand. */
    this._known = new Map();
    this._grid = grid;
    this._height = surfaceHeight;
    this._groundColor = groundColor;
    this._rivers = rivers;
    this._cities = cities;
    this._cover = landCover;
    this._towns = grid.getAllCities();
    this._uniforms = {
      uFocus: { value: new THREE.Vector2() },
      uDetail: { value: 0 },
      /** Nur ganz nah: 0..1 für die Fische. */
      uNearView: { value: 0 },
      uRadius: { value: MAX_RADIUS },
      uTime: time,
      uTide: tide,
      ...landUniforms,
    };
    /** Blend-Faktor 0 (Übersicht) .. 1 (Nahzoom). */
    this.factor = 0;
    /** @type {Map<number, Record<string, { matrix: Float32Array, color: Float32Array, count: number }>>} */
    this._chunks = new Map();
    this._signature = '';
    this._wanted = [];
    /** Fehlende Kacheln dieses Bildes und die gerade berechnete. */
    this._missing = [];
    /** @type {{ key: number, steps: Generator<void, any, void> } | null} */
    this._job = null;
    this._box = new THREE.Box3();
    this._scratch = {
      dummy: new THREE.Object3D(),
      color: new THREE.Color(),
      cover: { farm: 0, wood: 0, dry: 0, meadow: 0 },
      up: new THREE.Vector3(0, 1, 0),
      normal: new THREE.Vector3(),
      slope: new THREE.Quaternion(),
    };
    /** @type {Array<{ material: THREE.Material, mode: 'prop' | 'water' }>} */
    this.fogTargets = [];
    this._layers = this._createLayers(scene);
    this._animals = [this._createFishSchools(scene), this._createGulls(scene)].filter(Boolean);
    /** Fische als Blender-Modell; bis (und falls nicht) geladen schwimmen die flachen Schatten. */
    this._school = createSchoolMesh(this._schools, { ...this._uniforms, uLevel: { value: grid.waterSurfaceY } });
    if (this._school) {
      scene.add(this._school.mesh);
      this.fogTargets.push({ material: this._school.material, mode: 'water' });
    }
  }

  _createLayers(scene) {
    const standard = (extra = {}) =>
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, ...extra });
    const layer = (name, geometry, material, { castShadow = false, mode = 'prop' } = {}) => {
      const mesh = new THREE.InstancedMesh(geometry, material, CAPACITY[name]);
      mesh.name = `Detail_${name}`;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY[name] * 3), 3);
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = mode === 'prop';
      scene.add(mesh);
      this.fogTargets.push({ material, mode: /** @type {'prop' | 'water'} */ (mode) });
      return mesh;
    };

    const foam = new THREE.MeshBasicMaterial({
      color: '#dfe9e4',
      vertexColors: true,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
    });
    const meshes = {
      grass: layer('grass', createGrassBladeTuft(), standard({ side: THREE.DoubleSide })),
      shrub: layer('shrub', createFloraGeometry('shrub', 23), useFoliage(standard())),
      ...Object.fromEntries(
        ROCKS.map((name, v) => [
          name,
          layer(name, createFloraGeometry('rock', 101 + v * 37), standard({ roughness: 0.86 }), { castShadow: true }),
        ])
      ),
      flower: layer('flower', createBlossoms(), standard({ side: THREE.DoubleSide })),
      pebble: layer('pebble', createFloraGeometry('stone', 175), standard({ roughness: 0.84 })),
      foam: layer('foam', createFoamRing(), foam, { mode: 'water' }),
    };
    meshes.foam.renderOrder = 2;
    // Felsen markieren ihre Pixel: die halbdurchsichtige Gebietsgrenze legt sich nicht darüber
    for (const name of [...ROCKS, 'pebble']) {
      Object.assign(meshes[name].material, { stencilWrite: true, stencilRef: 1, stencilZPass: THREE.ReplaceStencilOp });
    }
    // Der Schatten der Felsen schrumpft mit ihnen
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    this._injectGrow(depth, {});
    /** Umkreis der Nah-Felsen für den ShadowCache. */
    this._rockBounds = new THREE.Sphere();
    for (const name of ROCKS) {
      meshes[name].customDepthMaterial = depth;
      Object.assign(meshes[name].userData, { shadowMoves: true, shadowBounds: this._rockBounds });
    }
    return meshes;
  }

  /**
   * @param {THREE.Material} material
   * @param {{ wind?: number, paint?: boolean, foam?: boolean }} opts
   */
  _injectGrow(material, { wind = 0, paint = false, foam = false }) {
    const compile = material.onBeforeCompile;
    const baseKey = material.customProgramCacheKey();
    material.customProgramCacheKey = () => `${baseKey}|detail-${wind}-${paint}-${foam}`;
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      Object.assign(shader.uniforms, this._uniforms);
      let pars = GROW_PARS;
      if (paint) pars += `\nfloat detailCrop = 0.0;\n${PAINT_GLSL}`;
      if (foam) pars += '\nuniform float uTide;';
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${pars}`)
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec3 detailOrigin = instanceMatrix[3].xyz;
          ${foam ? 'transformed.xz *= 1.0 + 0.16 * sin(uTime * 1.7 + detailOrigin.x * 5.0 + detailOrigin.z * 3.0);' : ''}
          ${
            wind
              ? `float sway = sin(uTime * 2.1 + detailOrigin.x * 1.7 + detailOrigin.z * 1.3)
                   + 0.5 * sin(uTime * 3.4 + detailOrigin.x * 4.1 - detailOrigin.z * 2.2);
                 transformed.x += sway * ${wind.toFixed(2)} * transformed.y * transformed.y * 8.0;`
              : ''
          }
          ${paint ? '// Auf Äckern niedrigerer Wuchs\n          transformed *= 1.0 - 0.5 * detailCrop;' : ''}
          transformed *= detailGrow(detailOrigin);
          ${foam ? 'transformed.y += uTide / max(length(instanceMatrix[1].xyz), 0.001);' : ''}`
        );
      if (paint) paintLikeGround(shader);
    };
  }

  /** Steine sind an der Wasserlinie dunkel und glänzend nass (läuft mit der Brandung mit). */
  _injectWet(material) {
    const compile = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    material.customProgramCacheKey = () => `${key}|wet`;
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      shader.uniforms.uTide = this._uniforms.uTide;
      shader.uniforms.uWetLevel = { value: this._grid.waterSurfaceY };
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uTide, uWetLevel;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float wet = 1.0 - smoothstep(0.014, 0.05, vSurfPos.y - uWetLevel - uTide);
          diffuseColor.rgb *= mix(vec3(1.0), vec3(0.46, 0.47, 0.45), wet);`
        )
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.38, wet);');
    };
  }

  /** Fasst zusammen, was die Schatten der Nah-Felsen allein im Shader verändert. */
  get shadowKey() {
    if (!ROCKS.some((name) => this._layers[name].visible)) return 0;
    const { uDetail, uFocus, uRadius } = this._uniforms;
    return Math.fround(uDetail.value * 1000 + uFocus.value.x * 13 + uFocus.value.y * 7 + uRadius.value);
  }

  /** Nach dem Laden der Blender-Felsen: Formen austauschen (Küste und Hänge mit Moos). */
  refreshStones() {
    const swap = (mesh, kind, seed) => {
      const geo = createFloraGeometry(kind, seed, { hi: true, moss: true });
      mesh.geometry.dispose();
      mesh.geometry = geo;
    };
    ROCKS.forEach((name, v) => swap(this._layers[name], 'rock', 101 + v * 37));
    swap(this._layers.pebble, 'stone', 101);
  }

  /** Uniform mit dem Blend-Faktor (für das Felsdetail des Geländes). */
  get detailUniform() {
    return this._uniforms.uDetail;
  }

  /**
   * Nach der Kriegsnebel-Injektion aufrufen.
   * @param {{ uCloudMap: { value: any }, uCloudOffset: { value: any } }} clouds
   */
  finishShaders(clouds) {
    const { grass, shrub, flower, pebble, foam } = this._layers;
    const rocks = ROCKS.map((name) => this._layers[name]);
    this._injectGrow(grass.material, { wind: 0.16, paint: true });
    const compile = grass.material.onBeforeCompile;
    grass.material.onBeforeCompile = (shader, renderer) => {
      compile.call(grass.material, shader, renderer);
      softGrassLight(shader);
    };
    this._injectGrow(shrub.material, { wind: 0.035 });
    injectFoliage(shrub.material, null);
    this._injectGrow(flower.material, { wind: 0.16 });
    for (const rock of rocks) this._injectGrow(rock.material, {});
    this._injectGrow(pebble.material, {});
    this._injectGrow(foam.material, { foam: true });
    for (const mesh of [grass, shrub, flower, ...rocks, pebble]) applySurfaceShading(mesh.material, { clouds });
    for (const mesh of [...rocks, pebble]) this._injectWet(mesh.material);
    const far = this._distantGrass;
    if (far) {
      const base = far.onBeforeCompile;
      const key = far.customProgramCacheKey();
      far.customProgramCacheKey = () => `${key}|distant-grass`;
      far.onBeforeCompile = (shader, renderer) => {
        base.call(far, shader, renderer);
        Object.assign(shader.uniforms, this._uniforms);
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>\n${GROW_PARS}\nfloat detailCrop = 0.0;\n${PAINT_GLSL}`)
          .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed *= 1.0 - detailGrow(instanceMatrix[3].xyz);');
        paintLikeGround(shader);
        softGrassLight(shader);
      };
      applySurfaceShading(far, { clouds });
    }
    // Erst nach dem Nebel einhängen, damit er die endgültige Position der Tiere sieht
    for (const mesh of this._animals) {
      const material = /** @type {THREE.Material} */ (mesh.material);
      material.userData.injectMotion();
      applySurfaceShading(material, { clouds });
    }
    if (this._school) {
      this._school.injectMotion();
      applySurfaceShading(this._school.material, { clouds });
    }
  }

  /**
   * Material für die großen, immer sichtbaren Büschel der Fernansicht: Sie weichen im
   * Nahbereich der feinen Wiese. Nach der Kriegsnebel-Injektion `finishShaders` aufrufen.
   * @param {THREE.MeshStandardMaterial} source
   */
  adoptDistantGrass(source) {
    this._distantGrass = source.clone();
    // Ohne die Laub-Abdunklung: Grasbüschel tragen die Bodenfarbe
    this._distantGrass.color.set(0xffffff);
    this.fogTargets.push({ material: this._distantGrass, mode: 'prop' });
    return this._distantGrass;
  }

  /**
   * Echtzeit-Update (auch in Pause). Ohne Allokationen, solange sich die Kachelmenge nicht ändert.
   * @param {number} distance Kameraabstand zum Blickpunkt
   * @param {number} x Blickpunkt
   * @param {number} z
   * @param {number} yaw
   * @param {THREE.Frustum | null} [frustum] nur Kacheln im Bild werden gezeichnet
   */
  update(distance, x, z, yaw, frustum = null) {
    const factor = 1 - smooth(LOD_NEAR, LOD_FAR, distance);
    this.factor = factor;
    this._uniforms.uDetail.value = factor;
    this._uniforms.uNearView.value = 1 - smooth(5, 10, distance);
    const active = factor > 0.001;
    for (const mesh of this._animals) mesh.visible = active;
    const school = this._school;
    if (school) {
      // Fische sind erst ganz nah zu sehen: sonst gar nicht zeichnen
      const near = this._uniforms.uNearView.value > 0.001;
      school.mesh.visible = near && school.ready;
      for (const mesh of this._animals) if (mesh.name === 'Detail_fish') mesh.visible = near && !school.ready;
    }
    const layers = this._layers;
    if (!active) {
      for (const name in layers) layers[name].visible = false;
      return;
    }

    // Blickpunkt etwas nach hinten verschieben: dort reicht das Bild weiter
    const radius = Math.min(MAX_RADIUS, 8 + distance * 0.7);
    const fx = x - Math.sin(yaw) * distance * 0.35;
    const fz = z - Math.cos(yaw) * distance * 0.35;
    this._uniforms.uFocus.value.set(fx, fz);
    this._uniforms.uRadius.value = radius;
    // Jenseits des Radius ist alles auf 0 geschrumpft; dazu Felsgröße und Höhe der Berge
    this._rockBounds.center.set(fx, 2, fz);
    this._rockBounds.radius = Math.hypot(radius + 2, 8);

    const grid = this._grid;
    const reach = radius + CHUNK * 0.75;
    const c0 = Math.max(0, Math.floor((fx - reach + grid.originX) / CHUNK));
    const c1 = Math.min(Math.ceil(grid.worldWidth / CHUNK) - 1, Math.floor((fx + reach + grid.originX) / CHUNK));
    const r0 = Math.max(0, Math.floor((fz - reach + grid.originZ) / CHUNK));
    const r1 = Math.min(Math.ceil(grid.worldHeight / CHUNK) - 1, Math.floor((fz + reach + grid.originZ) / CHUNK));
    const wanted = this._wanted;
    wanted.length = 0;
    const missing = this._missing;
    missing.length = 0;
    let checksum = 0;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const dx = (c + 0.5) * CHUNK - grid.originX - fx;
        const dz = (r + 0.5) * CHUNK - grid.originZ - fz;
        if (dx * dx + dz * dz > reach * reach) continue;
        const key = r * 1000 + c;
        if (!this._isChunkKnown(key, c, r)) continue;
        const ready = this._chunks.has(key);
        let seen = true;
        if (frustum) {
          const x0 = c * CHUNK - grid.originX;
          const z0 = r * CHUNK - grid.originZ;
          this._box.min.set(x0 - VIEW_PAD, -1, z0 - VIEW_PAD);
          this._box.max.set(x0 + CHUNK + VIEW_PAD, 5, z0 + CHUNK + VIEW_PAD);
          seen = frustum.intersectsBox(this._box);
        }
        if (!ready) {
          // Auch Kacheln knapp neben dem Bild vorbereiten: beim Schwenken liegen sie bereit
          missing.push({ key, c, r, rank: dx * dx + dz * dz + (seen ? 0 : 1e6) });
          continue;
        }
        if (!seen) continue;
        wanted.push(key);
        checksum = (Math.imul(checksum, 31) + key) | 0;
      }
    }
    const signature = wanted.length * 4294967296 + checksum;
    if (signature !== this._signature) {
      this._signature = signature;
      this._fill(wanted);
    }
    for (const name in layers) layers[name].visible = layers[name].count > 0;
    if (missing.length > 0 || this._job) this._buildMissing();
  }

  /** Der Nebel hat sich geändert. */
  forgetKnown() {
    this._known.clear();
  }

  _isChunkKnown(key, c, r) {
    let known = this._known.get(key);
    if (known === undefined) {
      const x = c * CHUNK - this._grid.originX;
      const z = r * CHUNK - this._grid.originZ;
      this._known.set(key, (known = this._isKnown(x - 1, z - 1, x + CHUNK + 1, z + CHUNK + 1)));
    }
    return known;
  }

  /** Rechnet im Zeitbudget an fehlenden Kacheln, Sichtbares und Nahes zuerst. */
  _buildMissing() {
    const start = performance.now();
    do {
      if (!this._job) {
        let next = null;
        for (const m of this._missing) if (!this._chunks.has(m.key) && (!next || m.rank < next.rank)) next = m;
        if (!next) return;
        this._job = { key: next.key, steps: this._chunkSteps(next.c, next.r) };
      }
      const step = this._job.steps.next();
      if (!step.done) continue;
      this._chunks.set(this._job.key, step.value);
      this._job = null;
    } while (performance.now() - start < CHUNK_BUDGET_MS);
  }

  _fill(keys) {
    for (const name in this._layers) {
      const mesh = this._layers[name];
      const matrices = /** @type {Float32Array} */ (mesh.instanceMatrix.array);
      const colors = /** @type {Float32Array} */ (mesh.instanceColor.array);
      let count = 0;
      for (let i = 0; i < keys.length; i++) {
        const part = this._chunks.get(keys[i])[name];
        const n = Math.min(part.count, CAPACITY[name] - count);
        if (n <= 0) continue;
        matrices.set(n === part.count ? part.matrix : part.matrix.subarray(0, n * 16), count * 16);
        colors.set(n === part.count ? part.color : part.color.subarray(0, n * 3), count * 3);
        count += n;
      }
      mesh.count = count;
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceColor.clearUpdateRanges();
      if (count === 0) continue;
      mesh.instanceMatrix.addUpdateRange(0, count * 16);
      mesh.instanceColor.addUpdateRange(0, count * 3);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
    }
  }

  /** In Nordafrika sind die Steine wärmer, passend zum Sand. */
  _warmInAfrica(x, z, color) {
    const grid = this._grid;
    const gx = Math.floor((x + grid.originX) / grid.cellSize);
    const gz = Math.floor((z + grid.originZ) / grid.cellSize);
    if (gx >= 0 && gz >= 0 && gx < grid.cols && gz < grid.rows && grid.isNorthAfrica[grid.index(gx, gz)]) {
      color.r *= 1.06;
      color.g *= 0.92;
      color.b *= 0.74;
    }
  }

  _isWater(x, z) {
    return this._height(x, z) <= this._grid.waterSurfaceY + 0.002;
  }

  _nearHarbor(x, z, pad) {
    const harbors = this._cities.harbors;
    for (let i = 0; i < harbors.length; i++) {
      const h = harbors[i];
      if (Math.hypot(x - h.x, z - h.z) < (h.cothon ? 2.4 : 0.9) + pad) return true;
    }
    return false;
  }

  _townDistance(x, z) {
    let best = Infinity;
    for (let i = 0; i < this._towns.length; i++) {
      best = Math.min(best, Math.hypot(x - this._towns[i].x, z - this._towns[i].z));
    }
    return best;
  }

  /** Frei von Mauern, Häusern, Wegen und Häfen? */
  _isFree(x, z) {
    return (
      this._townDistance(x, z) > 0.74 &&
      !this._cities.isOccupied(x, z) &&
      this._cities.roadDistance(x, z) > 0.13 &&
      !this._nearHarbor(x, z, 0) &&
      // Das Piratenlager bleibt frei von Gras und Geröll
      !isInCove(this._grid.getPoi('pirateCove'), x, z)
    );
  }

  /** Berechnet alle Details einer Kachel (einmalig, deterministisch), Reihe für Reihe unterbrechbar. */
  *_chunkSteps(col, row) {
    const grid = this._grid;
    const lists = {};
    for (const name in CAPACITY) lists[name] = { matrix: [], color: [], count: 0 };
    const { dummy, color, cover, up, normal, slope } = this._scratch;
    // `tilt` legt die Instanz an den Hang an, damit nichts darüber schwebt
    const add = (name, x, y, z, sx, sy, rot, tint, tilt = false, sz = sx, lean = 0) => {
      dummy.position.set(x, y, z);
      dummy.rotation.set(lean, rot, lean * 0.7, 'YXZ');
      if (tilt) {
        normal.set(this._height(x - 0.12, z) - this._height(x + 0.12, z), 0.24, this._height(x, z - 0.12) - this._height(x, z + 0.12));
        dummy.quaternion.premultiply(slope.setFromUnitVectors(up, normal.normalize()));
      }
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      const list = lists[name];
      for (let i = 0; i < 16; i++) list.matrix.push(dummy.matrix.elements[i]);
      list.color.push(tint.r, tint.g, tint.b);
      list.count++;
    };
    const x0 = col * CHUNK - grid.originX;
    const z0 = row * CHUNK - grid.originZ;
    const level = grid.waterSurfaceY;

    // Gras, Schilf und Macchia auf einem leicht verwürfelten Raster
    const STEP = 0.17;
    const n = Math.round(CHUNK / STEP);
    const step = CHUNK / n;
    for (let i = 0; i < n; i++) {
      yield;
      for (let j = 0; j < n; j++) {
        const a = col * n + i;
        const b = row * n + j;
        const x = x0 + (i + 0.1 + hash(a, b, 5) * 0.8) * step;
        const z = z0 + (j + 0.1 + hash(a, b, 7) * 0.8) * step;
        const gx = Math.floor((x + grid.originX) / grid.cellSize);
        const gz = Math.floor((z + grid.originZ) / grid.cellSize);
        if (gx < 0 || gz < 0 || gx >= grid.cols || gz >= grid.rows) continue;
        const idx = grid.index(gx, gz);
        const tid = grid.reliefTerrain[idx];
        const green =
          tid === TERRAIN_ID.PLAINS || tid === TERRAIN_ID.HILLS || tid === TERRAIN_ID.FOREST || tid === TERRAIN_ID.OASIS;
        if (!green) continue;
        const coast = grid.coastDistance[idx];
        const river = this._rivers.query(x, z);
        const edge = river ? river.edge : 9;
        const reed = edge > 0.01 && edge < 0.14 && hash(a, b, 11) < 0.55;
        // Das Landschaftsschema sagt, was wächst: satte Wiese in der Aue, Horste im Trockenen,
        // Unterwuchs im Wald, auf dem Acker nur Raine
        this._cover.at(x, z, cover);
        const patch = noise(x * 0.9, z * 0.9, 13) * 0.68 + noise(x * 2.4, z * 2.4, 14) * 0.32;
        const tussock = noise(x * 3.4, z * 3.4, 15);
        const open = 1 - smooth(0.4, 0.7, cover.farm);
        const arid = smooth(0.4, 0.85, cover.dry) * (1 - cover.meadow);
        const lush = smooth(0.42 - 0.16 * cover.meadow, 0.64, patch);
        const meadow = (lush + (smooth(0.5, 0.72, tussock) * 0.8 - lush) * arid) * (0.25 + 0.75 * open) * (1 - 0.2 * cover.wood);
        const wantsGrass = reed || (edge > 0.14 && meadow > 0.03 && hash(a, b, 17) < meadow * 1.4);
        // Büsche in Gruppen: Waldsaum, Macchia an der Küste, Garrigue auf trockenem Boden
        const thicket = smooth(0.56, 0.72, noise(x * 0.8 + 31, z * 0.8, 16) * 0.6 + noise(x * 2, z * 2, 18) * 0.4);
        const fringe = smooth(0.04, 0.3, cover.wood) * (1 - smooth(0.6, 0.95, cover.wood));
        const brush = open * (0.0008 + 0.35 * thicket * (0.04 + 0.12 * arid + (coast >= 0.7 && coast < 2.6 ? 0.16 : 0)) + fringe * 0.1 + 0.03 * cover.wood);
        const wantsShrub = edge > 0.2 && hash(a, b, 19) < brush;
        // Blüten: Mohn am Ackerrain, Weiß und Gelb in feuchten Wiesen
        const rain = smooth(0.05, 0.25, cover.farm);
        const fallow = 1 - smooth(0.36, 0.44, cover.farm);
        const bloom = smooth(0.6, 0.74, noise(x * 1.3, z * 1.3 + 50, 21)) * (1 - cover.wood) * fallow * (0.05 + 0.1 * cover.meadow + 0.2 * rain) * (1 - 0.6 * arid * (1 - rain));
        const wantsFlower = !reed && edge > 0.16 && hash(a, b, 25) < bloom;
        // Kalkschotter auf kahlem, trockenem Grund
        const stony = edge > 0.3 && hash(a, b, 27) < arid * open * (0.006 + 0.07 * smooth(0.6, 0.78, noise(x * 1.1 + 9, z * 1.1, 28)));
        if (!wantsGrass && !wantsShrub && !wantsFlower && !stony) continue;
        const y = this._height(x, z);
        if (y < level + 0.07 || y > 2.7) continue;
        if (Math.abs(this._height(x + 0.2, z) - y) > 0.2 || Math.abs(this._height(x, z + 0.2) - y) > 0.2) continue;
        if (!this._isFree(x, z)) continue;
        const rot = hash(a, b, 23) * Math.PI * 2;
        this._groundColor(x, z, color);
        // Sandstrand bleibt kahl bis auf einzelne Büschel
        if (color.r > color.g * (1.12 + 0.2 * arid) && !reed && hash(a, b, 29) < 0.85) continue;
        if (wantsShrub) {
          const size = 0.36 + hash(a, b, 31) ** 2 * 0.6;
          // Feucht dunkelgrün, trocken graugrün bis oliv
          color.setHSL(0.24 - 0.07 * arid + hash(a, b, 37) * 0.05, 0.36 - 0.12 * arid, 0.33 + 0.1 * arid + hash(a, b, 41) * 0.12, THREE.SRGBColorSpace);
          add('shrub', x, y - 0.012, z, size, size * (0.8 + hash(a, b, 43) * 0.5), rot, color);
          // Zum großen Busch gehören kleinere daneben
          const mates = 1 + Math.floor(hash(a, b, 201) * 4);
          for (let k = 0; k < mates; k++) {
            const angle = rot + k * 2.1 + hash(a, b, 203 + k);
            const reach = 0.13 + hash(a, b, 211 + k) * 0.2;
            const px = x + Math.cos(angle) * reach;
            const pz = z + Math.sin(angle) * reach;
            const py = this._height(px, pz);
            if (Math.abs(py - y) > 0.15 || !this._isFree(px, pz) || (this._rivers.query(px, pz)?.edge ?? 9) < 0.14) continue;
            const part = size * (0.4 + hash(a, b, 219 + k) * 0.45);
            add('shrub', px, py - 0.012, pz, part, part * (0.75 + hash(a, b, 227 + k) * 0.4), angle, color);
          }
        } else if (stony) {
          const part = 0.4 + hash(a, b, 33) ** 2 * 1.1;
          color.set('#c9bd9d').multiplyScalar(0.82 + hash(a, b, 35) * 0.3);
          add('pebble', x, y - 0.016 * part, z, part, part * 0.8, rot, color, true);
        } else if (wantsFlower) {
          const tint = hash(a, b, 39);
          color.set(rain > 0.3 && tint < 0.75 ? '#b84a35' : tint < 0.5 ? '#ddd8c2' : tint < 0.85 ? '#d0b45a' : '#a08bb0');
          const size = 0.8 + hash(a, b, 45) * 0.5;
          add('flower', x, y - 0.006, z, size, size, rot, color);
        } else {
          // Zum Fleckenrand hin kürzer: so läuft die Wiese weich aus
          const size = (0.75 + hash(a, b, 47) * 0.45) * (reed ? 0.8 : 0.6 + meadow * 0.55);
          add('grass', x, y - 0.006, z, size, reed ? size * 2 : size * (0.7 + meadow * 0.45), rot, color);
        }
      }
    }

    // Kantige Felsen, die aus steilen Hängen hervortreten
    const CRAG = 0.55;
    const q = Math.round(CHUNK / CRAG);
    const crag = CHUNK / q;
    for (let i = 0; i < q; i++) {
      yield;
      for (let j = 0; j < q; j++) {
        const a = col * q + i;
        const b = row * q + j;
        const x = x0 + (i + hash(a, b, 111)) * crag;
        const z = z0 + (j + hash(a, b, 113)) * crag;
        const y = this._height(x, z);
        if (y < 0.9) continue;
        const gx = this._height(x + 0.3, z) - this._height(x - 0.3, z);
        const gz = this._height(x, z + 0.3) - this._height(x, z - 0.3);
        const steep = smooth(0.14, 0.55, Math.hypot(gx, gz));
        // Felsige Bänder statt gleichmäßiger Streuung
        const band = hash(Math.floor(x / 1.8 + 200), Math.floor(z / 1.8 + 200), 117);
        if (hash(a, b, 119) > steep * (band > 0.55 ? 0.46 : 0.05) || !this._isFree(x, z)) continue;
        const size = 0.22 + hash(a, b, 121) ** 2 * 0.62;
        color.set(hash(a, b, 123) < 0.4 ? '#bcae92' : '#a6a193').multiplyScalar(0.85 + hash(a, b, 127) * 0.3);
        this._warmInAfrica(x, z, color);
        const rock = ROCKS[Math.floor(hash(a, b, 125) * 3) % 3];
        const tall = size * (0.7 + hash(a, b, 129) * 0.55);
        add(rock, x, y - size * 0.07, z, size, tall, hash(a, b, 131) * 6.28, color, true, size * (0.8 + hash(a, b, 133) * 0.4));
        // Geröll darunter: hangabwärts verstreut
        const down = Math.hypot(gx, gz) || 1;
        for (let k = 0; k < 3; k++) {
          const reach = size * (0.35 + hash(a, b, 135 + k) * 0.6);
          const px = x - (gx / down) * reach + (hash(a, b, 138 + k) - 0.5) * size * 0.6;
          const pz = z - (gz / down) * reach + (hash(a, b, 141 + k) - 0.5) * size * 0.6;
          if (!this._isFree(px, pz)) continue;
          const part = 0.35 + hash(a, b, 144 + k) * 0.7;
          add('pebble', px, this._height(px, pz) - 0.014 * part, pz, part, part, hash(a, b, 147 + k) * 6.28, color, true);
        }
      }
    }

    // Uferfelsen, Geröll und Gischt entlang der Küstenlinie
    const SHORE = 0.34;
    const m = Math.round(CHUNK / SHORE);
    const shore = CHUNK / m;
    for (let i = 0; i < m; i++) {
      yield;
      for (let j = 0; j < m; j++) {
        const a = col * m + i;
        const b = row * m + j;
        const x = x0 + (i + hash(a, b, 53)) * shore;
        const z = z0 + (j + hash(a, b, 59)) * shore;
        const wet = this._isWater(x, z);
        const r = 0.28;
        const sides =
          Number(this._isWater(x + r, z)) + Number(this._isWater(x - r, z)) +
          Number(this._isWater(x, z + r)) + Number(this._isWater(x, z - r));
        if (wet && sides === 4) {
          this._addOffshoreRock(add, a, b, x, z);
          continue;
        }
        if (!wet && sides === 0) continue;
        if ((this._rivers.query(x, z)?.edge ?? 9) < 0.35) continue;
        if (this._nearHarbor(x, z, 0.35) || this._townDistance(x, z) < 0.9) continue;
        if (isInCove(this._grid.getPoi('pirateCove'), x, z)) continue;
        if (this._cities.roadDistance(x, z) < 0.2) continue;
        const rise = Math.max(
          this._height(x + 1.1, z), this._height(x - 1.1, z),
          this._height(x, z + 1.1), this._height(x, z - 1.1)
        ) - level;
        const cliff = smooth(0.35, 1.1, rise);
        // Felsige Abschnitte wechseln mit offenen Stränden, darin liegen die Steine in Haufen
        const rocky = coastRockiness(x, z);
        const heap = smooth(0.42, 0.72, noise(x * 1.5, z * 1.5, 63));
        const rot = hash(a, b, 67) * Math.PI * 2;
        const light = 0.84 + hash(a, b, 71) * 0.3;
        const tone = hash(a, b, 75);
        const stone = tone < 0.4 ? '#bdb29a' : tone < 0.75 ? '#a9a699' : '#c6b28c';
        if (hash(a, b, 73) < (cliff * 0.55 + rocky * 0.42 + 0.02) * (0.15 + heap * 1.25 + rocky * 0.3)) {
          // Wenige große, viele kleine Blöcke
          const size = 0.17 + hash(a, b, 79) ** 2.2 * 0.48 + (cliff * 0.24 + rocky * 0.2) * hash(a, b, 83);
          const ground = wet ? level : this._height(x, z);
          this._warmInAfrica(x, z, color.set(stone).multiplyScalar(light));
          const rock = ROCKS[Math.floor(hash(a, b, 77) * 3) % 3];
          add(
            rock, x, ground - size * (0.035 + hash(a, b, 81) * 0.06), z,
            size, size * (0.6 + hash(a, b, 85) * 0.4 + cliff * 0.4 + rocky * 0.45), rot, color, false,
            size * (0.8 + hash(a, b, 87) * 0.4), (hash(a, b, 91) - 0.5) * 0.3
          );
          if (wet) add('foam', x, level + 0.008, z, size * 0.4, 1, rot, color.set('#ffffff'));
          // Geröll, das sich um den Block sammelt
          for (let k = 0; k < 4; k++) {
            const angle = hash(a, b, 151 + k) * Math.PI * 2;
            const reach = size * (0.35 + hash(a, b, 155 + k) * 0.5);
            const px = x + Math.cos(angle) * reach;
            const pz = z + Math.sin(angle) * reach;
            const part = 0.3 + hash(a, b, 159 + k) * 0.55;
            const bed = this._isWater(px, pz) ? level - 0.012 : this._height(px, pz) - 0.016 * part;
            this._warmInAfrica(px, pz, color.set(stone).multiplyScalar(light * (0.85 + hash(a, b, 163 + k) * 0.25)));
            add('pebble', px, bed, pz, part, part, angle * 3, color);
          }
        }
        // Vereinzelte Kiesel auf dem Strand
        if (hash(a, b, 89) < 0.1 + heap * 0.12) {
          const px = x + (hash(a, b, 97) - 0.5) * 0.4;
          const pz = z + (hash(a, b, 101) - 0.5) * 0.4;
          if (this._isWater(px, pz)) continue;
          const part = 0.22 + hash(a, b, 107) * 0.4;
          this._warmInAfrica(px, pz, color.set(stone).multiplyScalar(light));
          add('pebble', px, this._height(px, pz) - 0.014 * part, pz, part, part, rot, color);
        }
      }
    }

    const out = {};
    for (const name in lists) {
      out[name] = {
        matrix: new Float32Array(lists[name].matrix),
        color: new Float32Array(lists[name].color),
        count: lists[name].count,
      };
    }
    return out;
  }

  /** Einzelne kleine Felsen im flachen Wasser, ein Stück vor dem Ufer. */
  _addOffshoreRock(add, a, b, x, z) {
    const rocky = coastRockiness(x, z);
    if (hash(a, b, 171) > 0.025 + rocky * 0.11) return;
    const r = 0.65;
    if (this._isWater(x + r, z) && this._isWater(x - r, z) && this._isWater(x, z + r) && this._isWater(x, z - r)) return;
    if ((this._rivers.query(x, z)?.edge ?? 9) < 0.6) return;
    if (this._nearHarbor(x, z, 1.2) || this._townDistance(x, z) < 1.2) return;
    if (isInCove(this._grid.getPoi('pirateCove'), x, z)) return;
    const level = this._grid.waterSurfaceY;
    const size = 0.1 + hash(a, b, 173) ** 2 * 0.2;
    const rot = hash(a, b, 175) * Math.PI * 2;
    const { color } = this._scratch;
    this._warmInAfrica(x, z, color.set('#a69d87').multiplyScalar(0.85 + hash(a, b, 177) * 0.3));
    add(ROCKS[Math.floor(hash(a, b, 179) * 3) % 3], x, level - size * 0.12, z, size, size * 0.85, rot, color);
    add('foam', x, level + 0.008, z, size * 0.5, 1, rot, color.set('#ffffff'));
  }

  /** Freie Wasserkreise nahe einem Ankerpunkt (spiralförmig gesucht). */
  _findPools(anchor, count, orbit) {
    const pools = [];
    for (let ring = 0.6; ring < 7 && pools.length < count; ring += 0.35) {
      const steps = Math.ceil(ring * 9);
      for (let k = 0; k < steps && pools.length < count; k++) {
        const a = (k / steps) * Math.PI * 2 + ring;
        const x = anchor.x + Math.cos(a) * ring;
        const z = anchor.z + Math.sin(a) * ring;
        if (this._grid.edgeDistance(x, z) < 1.5) continue;
        if (pools.some((p) => Math.hypot(p.x - x, p.z - z) < orbit * 3)) continue;
        let free = this._isWater(x, z) && !this._nearHarbor(x, z, 0);
        for (let s = 0; s < 12 && free; s++) {
          const t = (s / 12) * Math.PI * 2;
          free = this._isWater(x + Math.cos(t) * (orbit + 0.22), z + Math.sin(t) * (orbit + 0.22));
        }
        if (free) pools.push({ x, z });
      }
    }
    return pools;
  }

  _anchor(cityId) {
    return this._cities.harbors.find((h) => h.cityId === cityId) || this._towns.find((t) => t.id === cityId);
  }

  /**
   * Fische sollen eine Entdeckung sein: wenige kleine Schwärme abseits der Häfen, als gedeckte,
   * verschwommene Schatten unter der Oberfläche. Erst ganz nah sichtbar.
   */
  _createFishSchools(scene) {
    const campania = { x: 9, z: 10 };
    const anchors = [this._anchor('rome'), campania, this._anchor('syracuse'), this._anchor('carthage'), this._anchor('tarentum')];
    const orbit = [];
    const fish = [];
    let seed = 0;
    /** @type {Array<{ x: number, z: number, seed: number, speed: number }>} */
    this._schools = [];
    for (const anchor of anchors) {
      if (!anchor) continue;
      const pools = this._findPools(anchor, 8, 0.42).filter((p) => !this._nearHarbor(p.x, p.z, 1.3));
      for (const pool of pools.slice(0, 2)) {
        seed++;
        const speed = (0.2 + hash(seed, 1, 201) * 0.12) * (seed % 2 ? 1 : -1);
        this._schools.push({ x: pool.x, z: pool.z, seed, speed });
        for (let i = 0; i < 26; i++) {
          // Zur Schwarmmitte hin dichter (zwei Zufallswerte gemittelt)
          const along = (hash(seed, i, 207) + hash(seed, i, 208) - 1) * 0.95;
          const across = hash(seed, i, 209) + hash(seed, i, 210) - 1;
          orbit.push(pool.x, pool.z, 0.3, speed);
          fish.push(seed * 2.1 + along, across, hash(seed, i, 211), 0.055 + hash(seed, i, 213) * 0.035);
        }
      }
    }
    return this._createSwimmers(scene, 'fish', createFish(), orbit, fish, {
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      roughness: 1,
      metalness: 0,
    });
  }

  _createGulls(scene) {
    const orbit = [];
    const birds = [];
    ['rome', 'syracuse', 'carthage', 'tarentum'].forEach((id, h) => {
      const anchor = this._anchor(id);
      if (!anchor) return;
      // Vor dem Kai über dem Wasser kreisen, nicht mitten über den Dächern
      const x = anchor.x + (anchor.sx || 0) * 0.9;
      const z = anchor.z + (anchor.sz || 0) * 0.9;
      for (let i = 0; i < 3; i++) {
        orbit.push(x, z, 0.45 + hash(h, i, 301) * 0.75, (0.28 + hash(h, i, 303) * 0.2) * (i % 2 ? 1 : -1));
        birds.push(hash(h, i, 307) * 6.28, hash(h, i, 309) - 0.5, hash(h, i, 311), 0.095 + hash(h, i, 313) * 0.025);
      }
    });
    const mesh = this._createSwimmers(scene, 'gull', createGull(), orbit, birds, { roughness: 0.78, metalness: 0 });
    const useBlender = new URLSearchParams(globalThis.location?.search ?? '').get('blender') !== '0';
    if (mesh && useBlender) {
      const url = new URL('../../assets/models/gull.glb', import.meta.url).href;
      import('../../vendor/three/addons/GLTFLoader.js')
        .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(url))
        .then((gltf) => {
          let source = null;
          gltf.scene.traverse((o) => {
            if (/** @type {any} */ (o).isMesh && !source) source = /** @type {any} */ (o).geometry;
          });
          if (!source) return;
          // Auf RGB (itemSize 3) angleichen, damit der bereits kompilierte Shader direkt passt
          const colAttr = source.attributes.color;
          if (colAttr && colAttr.itemSize > 3) {
            const rgb = new Float32Array(colAttr.count * 3);
            for (let i = 0; i < colAttr.count; i++) {
              rgb[i * 3] = colAttr.getX(i);
              rgb[i * 3 + 1] = colAttr.getY(i);
              rgb[i * 3 + 2] = colAttr.getZ(i);
            }
            source.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
          }
          const prev = mesh.geometry;
          source.setAttribute('aOrbit', prev.getAttribute('aOrbit'));
          source.setAttribute('aTrait', prev.getAttribute('aTrait'));
          mesh.geometry = source;
          prev.dispose();
        })
        .catch((error) => console.warn('Möwen-Modell nicht ladbar, prozedurale Möwen bleiben:', error));
    }
    return mesh;
  }

  /** Kreisende Tiere: die Bewegung entsteht vollständig im Vertex-Shader. */
  _createSwimmers(scene, kind, geometry, orbit, traits, params) {
    const count = orbit.length / 4;
    if (count === 0) return null;
    geometry.setAttribute('aOrbit', new THREE.InstancedBufferAttribute(new Float32Array(orbit), 4));
    geometry.setAttribute('aTrait', new THREE.InstancedBufferAttribute(new Float32Array(traits), 4));
    const material = new THREE.MeshStandardMaterial({ vertexColors: kind === 'gull', ...params });
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    const identity = new THREE.Matrix4();
    for (let i = 0; i < count; i++) mesh.setMatrixAt(i, identity);
    mesh.name = `Detail_${kind}`;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    scene.add(mesh);
    this.fogTargets.push({ material, mode: 'water' });

    const bird = kind === 'gull';
    const uniforms = { ...this._uniforms, uLevel: { value: this._grid.waterSurfaceY } };
    material.userData.injectMotion = () => {
      const compile = material.onBeforeCompile;
      const baseKey = material.customProgramCacheKey();
      material.customProgramCacheKey = () => `${baseKey}|swim2-${kind}`;
      material.onBeforeCompile = (shader, renderer) => {
        compile.call(material, shader, renderer);
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            '#include <common>\nattribute vec4 aOrbit, aTrait;\nuniform float uTime, uTide, uDetail, uLevel;'
          )
          .replace(
            '#include <beginnormal_vertex>',
            `#include <beginnormal_vertex>
            float swimA = aTrait.x + uTime * aOrbit.w${bird ? '' : ' * 0.8'};
            float swimR = aOrbit.z + aTrait.y * ${bird ? '0.3' : '0.17'} + sin(uTime * 0.7 + aTrait.z * 9.0) * 0.035;
            ${bird ? '' : '// Der Schwarm zieht keine saubere Kreisbahn\n            swimR *= 1.0 + 0.28 * sin(swimA * 2.0 + aOrbit.x);'}
            vec2 swimDir = vec2(-sin(swimA), cos(swimA)) * sign(aOrbit.w);
            mat3 swimRot = mat3(swimDir.x, 0.0, swimDir.y, 0.0, 1.0, 0.0, -swimDir.y, 0.0, swimDir.x);
            objectNormal = swimRot * objectNormal;`
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            ${
              bird
                ? `// Schultern schlagen, die Spitzen laufen nach; dazwischen lange Gleitphasen
            float beat = smoothstep(-0.1, 0.55, sin(uTime * 0.8 + aTrait.z * 6.0));
            float phase = uTime * 7.0 + aTrait.x * 3.0;
            float span = abs(transformed.z);
            float inner = clamp(span - 0.04, 0.0, 0.21);
            float outer = max(span - 0.25, 0.0);
            transformed.y += inner * mix(0.22, 0.2 + 0.55 * sin(phase), beat)
              + outer * mix(-0.22, 0.75 * sin(phase - 1.0), beat);
            // In die Kurve legen
            transformed.y -= transformed.z * 0.28 * sign(aOrbit.w);`
                : ''
            }
            ${
              bird
                ? ''
                : `// Jeder Fisch steigt und sinkt langsam (0 = dicht unter der Oberfläche, 1 = tief)
            float deep = 0.5 + 0.5 * sin(uTime * 0.35 + aTrait.z * 40.0);
            vFish = vec4(transformed.x, transformed.z, deep, aTrait.x * 5.0 + aTrait.z * 11.0);`
            }
            transformed = swimRot * (transformed * aTrait.w * ${bird ? 'uDetail' : '1.0'});
            transformed.xz += aOrbit.xy + vec2(cos(swimA), sin(swimA)) * swimR;
            ${bird ? '' : 'vFishWorld = transformed.xz;'}
            transformed.y += ${bird ? '1.15 + aTrait.z * 0.6 + sin(uTime * 0.6 + aTrait.x) * 0.1' : 'uLevel + uTide + 0.012'};`
          );
        if (bird) return;
        shader.vertexShader = shader.vertexShader.replace(
          '#include <common>',
          '#include <common>\nvarying vec4 vFish;\nvarying vec2 vFishWorld;'
        );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            '#include <common>\nuniform float uNearView, uTime;\nvarying vec4 vFish;\nvarying vec2 vFishWorld;'
          )
          .replace(
            '#include <opaque_fragment>',
            `// Wellen an der Oberfläche brechen das Bild: die Umrisse wabern leicht
            vec2 warp = vec2(sin(vFishWorld.y * 23.0 + uTime * 1.9), sin(vFishWorld.x * 19.0 - uTime * 1.6));
            vec2 q = vFish.xy + warp * (0.014 + 0.022 * vFish.z);
            // Schwanzschlag
            q.y += sin(uTime * 5.0 + vFish.w + q.x * 5.0) * max(0.0, 0.2 - q.x) * 0.13;
            float blur = 0.022 + 0.07 * vFish.z;
            // Spindelförmiger Rumpf und gegabelte Schwanzflosse als Abstandsfelder
            float u = clamp((q.x + 0.34) / 0.8, 0.0, 1.0);
            float half_ = 0.125 * pow(sin(3.14159 * pow(u, 0.75)), 0.8) + 0.012;
            float body = max(abs(q.y) - half_, max(-0.34 - q.x, q.x - 0.46));
            float tailX = -0.3 - q.x;
            float tail = max(max(abs(q.y) - tailX * 0.75 - 0.015, -tailX), max(tailX - 0.22, (tailX - 0.09) * 0.8 - abs(q.y)));
            float mask = 1.0 - smoothstep(-blur, blur, min(body, tail));
            // Gedeckte Farbe, mit der Tiefe immer mehr vom Wasser verschluckt
            vec3 tone = mix(vec3(0.004, 0.028, 0.038), vec3(0.012, 0.14, 0.2), vFish.z * 0.6);
            tone += vec3(0.012, 0.035, 0.04) * (1.0 - smoothstep(0.0, 0.07, abs(q.y))) * (1.0 - vFish.z);
            float swell = sin(dot(vFishWorld, vec2(0.36, 0.933)) * 7.5 - uTime * 3.0);
            outgoingLight = tone * (1.0 + 0.22 * swell);
            diffuseColor.a = opacity * mask * (1.0 - 0.45 * vFish.z) * (0.92 + 0.08 * swell) * uNearView;
            #include <opaque_fragment>`
          );
      };
    };
    return mesh;
  }
}
