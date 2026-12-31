// @ts-check

import { HarborGeometry, createBoatHull, createBoatSail, jitter } from './harborGeometry.js';
import { seaSwell } from './seaShading.js';
import { createFloraGeometry } from './floraModels.js';
import * as THREE from '../../vendor/three/three.module.min.js';
import { findPathAStar } from '../units/pathfinding.js';
import {
  CityDetail,
  cropGeometry,
  deriveDetail,
  gateDetail,
  houseFront,
  layoutForum,
  layoutQuarter,
  layoutTempleDetail,
  towerDetail,
  wallStretch,
  rand,
} from './cityDetail.js';
import { loadCityKit, useBlenderCities } from './cityBlenderModels.js';
import * as models from './cityBlenderLayout.js';
import { radiusAt, wallShape } from './cityShape.js';
import { planCountryside, plotCount } from './cityCountryside.js';
import { EAST_X, NORTH_Z, WEST_X } from './italyGeography.js';
import { GroundPaint, paintRoad } from './cityGroundPaint.js';
import { nearby } from './spatialIndex.js';

/** Keine wilde Vegetation innerhalb dieses Radius (Tiles) um eine Stadt. */
export const CITY_CLEAR_RADIUS = 1.15;

const WALL_RADIUS = 0.52;
const WALL_SIDES = 10;
/** Tiefe des Steinsockels unter jedem Mauer-, Turm- und Gebäudeteil. */
const SOCKET = 0.25;
/** Häfen mit Leuchtfeuer: Ostia (bei Rom), Tarent und Syrakus; Karthago im Kothon. */
const BEACON_CITIES = new Set(['rome', 'tarentum', 'syracuse', 'athens', 'alexandria', 'rhodos', 'massilia', 'gades']);
const ROOFS = ['#b84a32', '#c85a3a', '#9e3b26'];
const CROPS = ['#c8a54e', '#bb9743', '#d2b260'];

function hashId(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0;
  return h;
}

/** Einheits-Satteldach: Grundfläche 1×1, First entlang X bei y = 1. */
function createGableGeometry() {
  const a = [-0.5, 0, -0.5];
  const b = [0.5, 0, -0.5];
  const c = [0.5, 0, 0.5];
  const d = [-0.5, 0, 0.5];
  const e = [-0.5, 1, 0];
  const f = [0.5, 1, 0];
  const tris = [a, e, f, a, f, b, d, c, f, d, f, e, a, d, e, b, f, c];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
  geo.computeVertexNormals();
  return geo;
}

/** Pflanzenmodell der Karte auf Grundfläche 1×1 und Höhe 1 gebracht (mit eigenem Stamm). */
function unitTree(kind, seed) {
  const geo = createFloraGeometry(kind, seed);
  geo.computeBoundingBox();
  const box = geo.boundingBox;
  const width = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
  geo.scale(1 / width, 1 / box.max.y, 1 / width);
  return geo;
}

/** Alle Einheits-Geometrien: Grundfläche 1×1, Unterkante bei y = 0, Höhe 1. */
function createGeometries() {
  return {
    box: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
    gable: createGableGeometry(),
    pyramid: new THREE.ConeGeometry(Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4).translate(0, 0.5, 0),
    cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10).translate(0, 0.5, 0),
    cone: new THREE.ConeGeometry(0.5, 1, 7).translate(0, 0.5, 0),
    crown: new THREE.IcosahedronGeometry(0.5, 0).translate(0, 0.5, 0),
    cypress: unitTree('cypress', 101),
    olive: unitTree('olive', 138),
    crop: cropGeometry(),
    dome: new THREE.SphereGeometry(0.5, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 2, 1),
    hull: createBoatHull(),
    sail: createBoatSail(),
  };
}

/** Weicher, atmender Schaumsaum um ein im Wasser stehendes Bauteil (Instanz-Skalierung = Außenmaß). */
function createFoamMaterial(time) {
  const material = new THREE.MeshBasicMaterial({ color: '#dfe9e4', transparent: true, depthWrite: false });
  material.customProgramCacheKey = () => 'chronicle-mole-foam-v1';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFoamLocal, vFoamSize, vFoamWorld;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vFoamSize = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[2].xyz));
        vFoamLocal = position.xz * vFoamSize;
        vFoamWorld = (instanceMatrix * vec4(position, 1.0)).xz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec2 vFoamLocal, vFoamSize, vFoamWorld;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Abgerundetes Rechteck um das Bauteil, nach außen auslaufend
        vec2 q = abs(vFoamLocal) - (vFoamSize * 0.5 - 0.08);
        float out_ = length(max(q, 0.0));
        float ripple = sin(vFoamWorld.x * 23.0 + uTime * 1.7) * sin(vFoamWorld.y * 19.0 - uTime * 1.3);
        diffuseColor.a *= (1.0 - smoothstep(0.015, 0.075 + ripple * 0.012, out_)) * (0.55 + ripple * 0.15);`
      );
  };
  return material;
}

/** Städte im Osten: überall griechisch geprägt, nur Tyros und Pelusion aus Sandstein. */
const EASTERN_CULTURE = Object.freeze({ tyros: 'punic', pelusion: 'punic', memphis: 'punic', sais: 'punic', arsinoe: 'punic' });
/** Im Westen Pflanzstädte der Griechen und Phönizier an der Küste, im Binnenland Bergstädte der Stämme. */
const WESTERN_CULTURE = Object.freeze({
  massilia: 'greek', emporion: 'greek', saguntum: 'greek', gades: 'punic', mastia: 'punic', tingis: 'punic', iol: 'punic',
});

/** Rom-besetzte Städte erhalten die römische Architektur. */
function cultureOf(city) {
  if (city.id === 'rome' || ((city.occupied || city.italianCore) && city.faction === 'rome')) return 'rome';
  if (city.id === 'veii') return 'etruscan';
  if (city.id === 'tarentum' || city.id === 'syracuse' || city.id === 'messana') return 'greek';
  if (city.id === 'carthage' || city.id === 'utica') return 'punic';
  if (city.id === 'bovianum') return 'samnite';
  if (city.z < NORTH_Z) return 'samnite';
  if (city.x < WEST_X) return WESTERN_CULTURE[city.id] || 'samnite';
  if (city.x > EAST_X) return EASTERN_CULTURE[city.id] || 'greek';
  return 'etruscan';
}

const CULTURES = Object.freeze({
  rome: { wall: '#e3d6b6', tower: '#d3c29c', house: ['#f3ead6', '#e8d6b4'] },
  etruscan: { wall: '#cbb799', tower: '#b8a27f', house: ['#e6d3ae', '#d9c196'] },
  greek: { wall: '#e9e2cf', tower: '#ddd3bb', house: ['#f7f3e8', '#ece3cc'] },
  punic: { wall: '#d2ac74', tower: '#c59a62', house: ['#d8be8e', '#e4ce9f'] },
  // Bergvolk: grauer Polygonalkalk, dunkle Holzdächer
  samnite: { wall: '#b4b0a2', tower: '#9d998c', house: ['#d3cbb6', '#bfb7a1'] },
});

/** Hafenbaustoffe: römischer Travertin, heller griechischer Kalk, punischer Sandstein. */
const HARBOR_STYLES = Object.freeze({
  rome: { wall: '#b6a37f', cap: '#d8cbaa', pave: '#bfae8a', tower: '#eee6d4', accent: '#9e3b26' },
  greek: { wall: '#c2bca8', cap: '#e4decb', pave: '#c9c2ac', tower: '#f4f0e4', accent: '#3f5f7a' },
  punic: { wall: '#bd945f', cap: '#dcbf8c', pave: '#c8a674', tower: '#e4ce9f', accent: '#6e2c4a' },
  etruscan: { wall: '#a39275', cap: '#c4b594', pave: '#ad9d7d', tower: '#e6d9bd', accent: '#9e3b26' },
  samnite: { wall: '#97948a', cap: '#b8b5a8', pave: '#a5a194', tower: '#d8d3c4', accent: '#80573a' },
});
for (const style of Object.values(HARBOR_STYLES)) {
  Object.assign(style, { wet: '#57533f', ledge: '#7c7a5c', rock: '#8d8471', sand: '#b9a478' });
}

const SAMNITE_ROOFS = ['#6e4a35', '#5c5140', '#80573a'];

const CAMPS = Object.freeze({
  barbarianCamp: { tents: ['#4f6b3a', '#7a5c3a', '#66502f'], chief: '#395936', banner: '#3f6b35', stake: '#6b4a2c' },
  capBonCamp: { tents: ['#e4ce9f', '#d2ac74', '#c9bb9d'], chief: '#7e2262', banner: '#7e2262', stake: '#7a5230' },
  numidianCamp: { tents: ['#c99a5b', '#a8703c', '#e0c48c'], chief: '#8c3b26', banner: '#c27c1f', stake: '#8a6a42' },
});

function densityOf(city) {
  const b = city.buildings;
  return b ? (b.macellum || 0) + (b.horreum || 0) + (b.castra || 0) + (b.akademie || 0) : 0;
}

/** Zahl, die sich nur ändert, wenn die Stadt neu gebaut werden muss (Zero-GC-Vergleich). */
function signatureOf(city) {
  const villa = city.buildings?.villa_rustica || 0;
  return ((city.occupied || city.italianCore) && city.faction === 'rome' ? 1 : 0) + 2 * villa + 64 * densityOf(city);
}

/** Unter diesem Kameraabstand (bzw. wieder darüber) steht die feine Fassung der Blender-Modelle. */
const MODEL_NEAR_ON = 10;
const MODEL_NEAR_OFF = 11.5;
const MODEL_NEAR_RADIUS = 7;

/** Rechenzeit je Bild für den Neubau geänderter Städte. */
const REBUILD_BUDGET_MS = 3;

/**
 * Zusammenhängende Low-Poly-Stadtdioramen (Forum/Akropolis, Insulae, 10-Eck-Mauer, Umland)
 * und Küstenhäfen. Alle Städte teilen sich 7 InstancedMeshes; die Sichtbarkeit je Stadt
 * wird über Null-Skalierung ihrer Instanzen geschaltet.
 */
export class CityEnsembleRenderer {
  /**
   * @param {object} params
   * @param {THREE.Scene} params.scene
   * @param {import('./mapGrid.js').MapGrid} params.mapGrid
   * @param {import('./riverTerrain.js').TerrainSurface} params.surface sichtbare Geländeoberfläche
   * @param {import('./riverTerrain.js').RiverTerrain} params.riverTerrain
   */
  constructor({ scene, mapGrid, surface, riverTerrain, seaTime, culler, foliage }) {
    this._foliageMaterial = foliage;
    this._culler = culler;
    /** Darf ein Block gezeichnet werden? Städte im Nebel fallen weg, Kartenkacheln nie. */
    this.isKeyShown = (key) => !key.startsWith('o:') || this._visible.has(key.slice(2));
    this._seaTime = seaTime;
    this._surface = surface;
    this._rivers = riverTerrain;
    this._scene = scene;
    this._grid = mapGrid;
    this._dummy = new THREE.Object3D();
    this._tmp = new THREE.Matrix4();
    this._geometries = createGeometries();
    this._geometries.foam = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this._foamMaterial = createFoamMaterial(seaTime);
    /** Nahzoom-Schmuck: eigene Meshes, nur beim Heranzoomen sichtbar. */
    this._detail = new CityDetail(scene, this._geometries, seaTime);
    this._cropMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    this._nearMode = false;
    this._material = new THREE.MeshStandardMaterial({
      flatShading: true,
      roughness: 0.62,
      side: THREE.DoubleSide,
    });
    // Eigene Materialien für Säulen (Marmor) und Dächer; Draw-Calls bleiben gleich (ein Mesh je Form)
    this._marbleMaterial = new THREE.MeshPhysicalMaterial({
      flatShading: true,
      roughness: 0.62,
      clearcoat: 0.2,
      clearcoatRoughness: 0.35,
      side: THREE.DoubleSide,
    });
    this._roofMaterial = new THREE.MeshStandardMaterial({
      flatShading: true,
      roughness: 0.75,
      side: THREE.DoubleSide,
    });
    this._quayMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.82,
      side: THREE.DoubleSide,
    });
    // Blender-Modelle: ein Material, je Stadt/Hafen/Lager ein Netz fein und eines einfach
    this._modelMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, side: THREE.DoubleSide });
    /** @type {import('./cityBlenderModels.js').CityKit | null} */
    this._kit = null;
    /** @type {import('./cityBlenderModels.js').Placement[]} Bausteine des laufenden Schritts */
    this._items = [];
    /** @type {Array<{ owner: string, x: number, z: number, hi: THREE.Mesh, lo: THREE.Mesh, near: boolean }>} */
    this._models = [];
    this._view = { distance: Infinity, x: 0, z: 0 };
    this._swell = { h: 0, sx: 0, sz: 0 };
    /** @type {Set<string>} */
    this._visible = new Set(['rome', 'portusOstiae']);
    /** Ankerpunkte für Rauch, Feuer und Lichter (siehe cityEffects.js). */
    this.effects = [];
    /** Zählt hoch, sobald sich Anker oder Sichtbarkeit ändern. */
    this.effectVersion = 0;
    this._cities = mapGrid.getAllCities().filter((c) => c.type !== 'camp');
    this._camps = mapGrid.getAllCities().filter((c) => c.type === 'camp');
    this._signatures = new Int32Array(this._cities.length);
    this._aqueductUnlocked = false;
    /** @type {THREE.InstancedMesh[]} */
    this._meshes = [];
    /** @type {Generator | null} laufender Neubau */
    this._job = null;
    /** Hafenanlagen (auch für die Baum-Freihaltung). */
    this.harbors = this._findHarbors();
    /** Landwege zu den Nachbarstädten: danach richten sich Tore und Feldwege. */
    this._routes = this._planRoutes();
    /** Gezeichnete Feldwege (für die Vegetations-Freihaltung). */
    this._trails = [];
    /** Unregelmäßiger Mauerring je Stadt. */
    this._shapes = new Map(this._cities.map((c) => [c.id, wallShape(c, hashId(c.id))]));
    /** Stützpunkte der Straße Roma–Hafen (auch für die Vegetations-Freihaltung). */
    this.road = this._planRomaRoad();
    if (this.road) {
      this._geometries.bridge = this._createBridgeGeometry(this.road.bridge, false);
      this._geometries.parapet = this._createBridgeGeometry(this.road.bridge, true);
      this._geometries.road = this._createRoadGeometry(this.road);
    }
    /** Feste Umland-Pläne: Parzellen und (Rom) Wasserleitungen. */
    this._plans = this._planLand();
    /** In den Boden gemalte Felder und Landstraßen (nur mit Blender-Modellen sichtbar). */
    this.groundPaint = new GroundPaint(this._cities);
    /** Belegte Kreise im Umland (Felder, Garnisonsplatz) für die Vegetations-Freihaltung. */
    this._occupied = [];
    this._build();
    if (useBlenderCities && globalThis.document) this._loadModels();
  }

  /** Lädt den Blender-Bausatz und baut damit neu; scheitert etwas, bleibt die alte Darstellung. */
  async _loadModels() {
    try {
      this._kit = await loadCityKit();
      this._job = null;
      this._build();
    } catch (error) {
      console.error('Blender-Städte nicht ladbar, alte Darstellung bleibt:', error);
      this._kit = null;
      this._job = null;
      this._build();
    }
  }

  /** Materialien für PBR-Detail (werden bei Neuaufbau der Städte wiederverwendet). */
  get materials() {
    return { stone: this._material, marble: this._marbleMaterial, roof: this._roofMaterial, model: this._modelMaterial };
  }

  /**
   * @param {string} ownerId Stadt- oder Hafen-ID
   * @param {boolean} visible
   */
  setVisible(ownerId, visible) {
    if (this._visible.has(ownerId) === visible) return;
    if (visible) this._visible.add(ownerId);
    else this._visible.delete(ownerId);
    this.effectVersion++;
    this._detail.invalidate();
    this._culler.invalidate();
    this._showModels();
  }

  /** Baut Städte- & Lager-Geometrien neu auf (z. B. nach Verlegung des Barbarenlagers). */
  rebuild() {
    this._job = null;
    this._build();
  }

  /** Sichtbarkeit und Detailstufe der Blender-Netze. */
  _showModels() {
    const { distance, x, z } = this._view;
    for (let i = 0; i < this._models.length; i++) {
      const m = this._models[i];
      m.near =
        distance < (m.near ? MODEL_NEAR_OFF : MODEL_NEAR_ON) && Math.hypot(m.x - x, m.z - z) < MODEL_NEAR_RADIUS;
      const shown = this._visible.has(m.owner);
      m.hi.visible = shown && m.near;
      m.lo.visible = shown && !m.near;
    }
    for (let i = 0; i < this._cities.length; i++) {
      this.groundPaint.show(i, this._kit !== null && this._visible.has(this._cities[i].id));
    }
  }

  /** Vor dem ersten Bild aufrufen. */
  warmUp() {
    this._detail.warmUp();
  }

  isShown(ownerId) {
    return this._visible.has(ownerId);
  }

  _effect(kind, owner, x, y, z) {
    this.effects.push({ kind, owner, x, y, z });
  }

  /**
   * Baut die Dioramen neu, sobald sich Ausbaustufen, Besitzer oder Äquadukt-Status geändert haben. Der Neubau
   * ist auf mehrere Bilder verteilt; bis er fertig ist, bleiben die alten Städte stehen.
   * @param {boolean} [aqueductUnlocked]
   */
  sync(aqueductUnlocked = this._aqueductUnlocked) {
    const nextAqueduct = Boolean(aqueductUnlocked);
    const aqueductChanged = nextAqueduct !== this._aqueductUnlocked;
    if (aqueductChanged) {
      this._aqueductUnlocked = nextAqueduct;
      this._job = this._rebuildSteps();
      return;
    }
    if (this._job) {
      const start = performance.now();
      do {
        if (this._job.next().done) {
          this._job = null;
          return;
        }
      } while (performance.now() - start < REBUILD_BUDGET_MS);
      return;
    }
    for (let i = 0; i < this._cities.length; i++) {
      if (this._signatures[i] !== signatureOf(this._cities[i])) {
        this._job = this._rebuildSteps();
        return;
      }
    }
  }

  /** Echtzeit (auch in Pause): Nah-Details passend zum Kameraabstand einblenden. */
  updateDetail(distance, x, z, realDeltaTime) {
    this._detail.update(distance, x, z, realDeltaTime, this._visible);
    this._view.distance = distance;
    this._view.x = x;
    this._view.z = z;
    this._showModels();
  }

  /** Alles, was `build` anlegt, gehört zum Nahzoom. */
  _nearOnly(build) {
    const before = this._nearMode;
    this._nearMode = true;
    build();
    this._nearMode = before;
  }

  /** Sanftes Wippen der Hafenschiffe (nur Instanz-Matrizen, keine Allokationen). */
  updateBoats(simTime, waterOffset) {
    for (let i = 0; i < this._floating.length; i++) {
      const f = this._floating[i];
      if (!this._visible.has(f.owner)) continue;
      this._tmp.copy(f.item.matrix);
      // Auf derselben Dünung wippen, die das Meer zeichnet
      const swell = seaSwell(this._tmp.elements[12], this._tmp.elements[14], simTime, this._swell);
      this._tmp.elements[13] += waterOffset + swell.h * 0.016 + Math.sin(simTime * 2.4 + f.phase) * 0.003;
      const { entry, range, index } = f.item;
      this._tmp.toArray(entry.matrix, index * 16);
      // Nur Schiffe im Bild in den Grafikpuffer schreiben
      if (range.slot < 0) continue;
      entry.mesh.setMatrixAt(range.slot + index - range.start, this._tmp);
      entry.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** Alles in einem Zug (nur beim Spielstart). */
  _build() {
    const job = this._rebuildSteps();
    while (!job.next().done);
  }

  /**
   * Neubau in kleinen Schritten (je eine Stadt, ein Lager, ein Hafen). Er sammelt alles in
   * einem Zwischenstand, der nur während eines Schritts eingehängt ist, und tauscht am Ende.
   */
  *_rebuildSteps() {
    const geometries = Object.fromEntries(Object.entries(this._geometries).filter(([k]) => !k.startsWith('quay:')));
    const stage = {
      geometries,
      parts: Object.fromEntries(Object.keys(geometries).map((k) => [k, []])),
      occupied: [],
      trails: [],
      effects: [],
      signatures: new Int32Array(this._cities.length),
      detailParts: new Map(),
      detailSites: new Map(),
      models: [],
      items: [],
    };
    const steps = [
      ...this._cities.map((city, i) => () => {
        this._signatures[i] = signatureOf(city);
        this._layoutCity(city);
        this._bakeModels(city.id, city.x, city.z);
      }),
      ...this._camps.map((camp) => () => {
        this._layoutCamp(camp);
        this._bakeModels(camp.id, camp.x, camp.z);
      }),
      ...this.harbors.map((harbor) => () => {
        if (harbor.cothon) this._layoutCothon(harbor);
        else this._layoutQuay(harbor);
        this._bakeModels(harbor.owner, harbor.x, harbor.z);
      }),
      () => this.road && this._layoutRomaRoad(this.road),
    ];
    for (let i = 0; i < steps.length; i++) {
      this._swapStage(stage);
      try {
        steps[i]();
      } finally {
        this._swapStage(stage);
      }
      yield;
    }

    this._swapStage(stage);
    // `stage` hält jetzt den alten Stand
    this._culler.remove(this._meshes);
    this._culler.forget('o:');
    for (const mesh of this._meshes) {
      this._scene.remove(mesh);
      mesh.dispose();
    }
    this._meshes = [];
    for (const [type, geometry] of Object.entries(stage.geometries)) {
      if (type.startsWith('quay:')) geometry.dispose();
    }
    for (const m of stage.models) {
      this._scene.remove(m.hi, m.lo);
      m.hi.geometry.dispose();
      m.lo.geometry.dispose();
    }
    for (const m of this._models) this._scene.add(m.hi, m.lo);
    this._showModels();
    this.effectVersion++;
    this._detail.invalidate();
    this._buildMeshes();
  }

  /** Verschmilzt die im Schritt gesammelten Blender-Bausteine (leer ohne Bausatz). */
  _bakeModels(owner, x, z) {
    if (!this._kit || this._items.length === 0) return;
    const [hi, lo] = [false, true].map((simple) => {
      const mesh = new THREE.Mesh(this._kit.bake(this._items, x, z, simple), this._modelMaterial);
      mesh.name = `CityModel_${owner}${simple ? '_lo' : ''}`;
      mesh.position.set(x, 0, z);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.visible = false;
      return mesh;
    });
    this._models.push({ owner, x, z, hi, lo, near: false });
    this._items.length = 0;
  }

  _swapStage(stage) {
    const swap = (target, key, other) => {
      const value = target[key];
      target[key] = stage[other];
      stage[other] = value;
    };
    swap(this, '_geometries', 'geometries');
    swap(this, '_parts', 'parts');
    swap(this, '_occupied', 'occupied');
    swap(this, '_trails', 'trails');
    swap(this, 'effects', 'effects');
    swap(this, '_signatures', 'signatures');
    swap(this, '_models', 'models');
    swap(this, '_items', 'items');
    swap(this._detail, '_parts', 'detailParts');
    swap(this._detail, '_sites', 'detailSites');
  }

  /** Abstand eines Punkts zur Straße Roma–Hafen oder zu einem Feldweg (genau nur unter 1, sonst „weit weg“). */
  roadDistance(x, z) {
    let best = Infinity;
    // Läuft je Pflanze und Halm: nur Wegpunkte im Umkreis ansehen
    for (const t of nearby(this._trails, x, z, 1)) {
      const dx = x - t.x;
      const dz = z - t.z;
      if (dx < 1 && dx > -1 && dz < 1 && dz > -1) best = Math.min(best, Math.hypot(dx, dz));
    }
    if (!this.road) return best;
    const p = this.road.points;
    for (let i = 0; i < p.length - 1; i++) {
      const dx = p[i + 1].x - p[i].x;
      const dz = p[i + 1].z - p[i].z;
      const t = Math.max(0, Math.min(1, ((x - p[i].x) * dx + (z - p[i].z) * dz) / (dx * dx + dz * dz || 1)));
      best = Math.min(best, Math.hypot(x - p[i].x - dx * t, z - p[i].z - dz * t));
    }
    return best;
  }

  /** Felder und Garnisonsplätze der Städte. */
  isOccupied(x, z) {
    return nearby(this._occupied, x, z, 0).some((o) => Math.abs(x - o.x) < o.r && Math.hypot(x - o.x, z - o.z) < o.r);
  }

  /** Vom Westtor quer über den Tiber zum Kai, als weich geschwungener Linienzug. */
  _planRomaRoad() {
    const city = this._cities.find((c) => c.id === 'rome');
    const harbor = this.harbors.find((h) => h.cityId === 'rome');
    const samples = this._rivers.profiles.get('tiber')?.samples;
    if (!city || !harbor || !samples) return null;

    const end = { x: harbor.x - harbor.sx * 0.09, z: harbor.z - harbor.sz * 0.09 };
    let at = samples[0];
    let best = Infinity;
    for (const s of samples) {
      const d = Math.hypot(s.x - city.x, s.z - city.z) + Math.hypot(s.x - end.x, s.z - end.z);
      if (d < best) {
        best = d;
        at = s;
      }
    }
    // Brückenachse quer zur Strömung, zum Hafen gerichtet
    let ax = -at.tz;
    let az = at.tx;
    if ((end.x - at.x) * ax + (end.z - at.z) * az < 0) {
      ax = -ax;
      az = -az;
    }
    const half = at.halfW + at.bankW + 0.06;
    const near = { x: at.x - ax * half, z: at.z - az * half };
    const far = { x: at.x + ax * half, z: at.z + az * half };
    const bridge = {
      x: at.x,
      z: at.z,
      half,
      length: (half + 0.03) * 2,
      rot: -Math.atan2(az, ax),
      waterY: at.y,
      nearY: this._height(near.x, near.z) + 0.02,
      farY: this._height(far.x, far.z) + 0.02,
    };

    const turn = (Math.atan2(near.z - city.z, near.x - city.x) / (Math.PI * 2) + 1) % 1;
    const gateIndex = Math.floor(turn * WALL_SIDES);
    const ang = ((gateIndex + 0.5) / WALL_SIDES) * Math.PI * 2;
    const shape = this._shapes.get(city.id);
    const [a0, a1] = [shape[gateIndex], shape[(gateIndex + 1) % WALL_SIDES]];
    const gate = { x: (a0[0] + a1[0]) / 2, z: (a0[1] + a1[1]) / 2 };

    const points = [];
    const curve = (p, px, pz, q, qx, qz) => {
      const k = Math.hypot(q.x - p.x, q.z - p.z) * 0.4;
      const steps = Math.ceil((k / 0.4) / 0.05);
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const w = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
        points.push({
          x: w[0] * p.x + w[1] * (p.x + px * k) + w[2] * (q.x - qx * k) + w[3] * q.x,
          z: w[0] * p.z + w[1] * (p.z + pz * k) + w[2] * (q.z - qz * k) + w[3] * q.z,
        });
      }
    };
    curve(gate, Math.cos(ang), Math.sin(ang), near, ax, az);
    for (let i = 1; i < 20; i++) {
      const t = i / 20;
      points.push({ x: near.x + (far.x - near.x) * t, z: near.z + (far.z - near.z) * t, bridgeU: ((t * 2 - 1) * half) / (half + 0.03) });
    }
    curve(far, ax, az, end, harbor.sx, harbor.sz);
    return { points, gateIndex, bridge, quayTop: this._quayTop(harbor) };
  }

  /** Fahrbahnhöhe der gewölbten Brücke; u läuft von -1 (Stadt) bis +1 (Hafen). */
  _deckY(bridge, u) {
    const base = bridge.nearY + (bridge.farY - bridge.nearY) * (u + 1) * 0.5;
    return base + 0.15 * (1 - u * u);
  }

  /** Dreibogige Steinbrücke bzw. ihre beiden Brüstungen (lokal: X = Brückenachse, Y absolut). */
  _createBridgeGeometry(bridge, parapet) {
    const L = bridge.length / 2;
    const top = [];
    for (let i = 0; i <= 20; i++) {
      const u = (i / 20) * 2 - 1;
      top.push([u * L, this._deckY(bridge, u)]);
    }
    const shape = new THREE.Shape();
    const extrude = (width, z) => {
      const geo = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false, curveSegments: 10 });
      return geo.translate(0, 0, z);
    };

    if (parapet) {
      shape.moveTo(top[0][0], top[0][1] - 0.01);
      for (const [x, y] of top) shape.lineTo(x, y + 0.035);
      for (let i = top.length - 1; i > 0; i--) shape.lineTo(top[i][0], top[i][1] - 0.01);
      // Etwas vor der Brückenwand: liegen beide Flächen aufeinander, flimmert die Fahrbahnkante
      const left = extrude(0.019, -0.069);
      const right = extrude(0.019, 0.05);
      const geo = new THREE.BufferGeometry();
      for (const name of ['position', 'normal']) {
        geo.setAttribute(
          name,
          new THREE.Float32BufferAttribute([...left.attributes[name].array, ...right.attributes[name].array], 3)
        );
      }
      left.dispose();
      right.dispose();
      return geo;
    }

    const base = bridge.waterY - 0.4;
    shape.moveTo(-L, base);
    for (const [x, y] of top) shape.lineTo(x, y);
    shape.lineTo(L, base);
    const water = L * 0.72;
    const pier = 0.05;
    const mid = water * 0.42;
    const side = water - mid / 2 - pier;
    for (const [cx, w] of [
      [-(mid / 2 + pier + (side - pier) / 2), side - pier],
      [0, mid],
      [mid / 2 + pier + (side - pier) / 2, side - pier],
    ]) {
      const crown = this._deckY(bridge, (Math.abs(cx) + w * 0.25) / L) - 0.055;
      const spring = bridge.waterY + 0.015;
      const hole = new THREE.Path();
      hole.moveTo(cx - w / 2, base + 0.05);
      hole.lineTo(cx + w / 2, base + 0.05);
      for (let i = 0; i <= 12; i++) {
        const a = (i / 12) * Math.PI;
        hole.lineTo(cx + (Math.cos(a) * w) / 2, spring + Math.sin(a) * Math.max(0.03, crown - spring));
      }
      shape.holes.push(hole);
    }
    return extrude(0.128, -0.064);
  }

  /** Gelände folgendes Wegband inkl. Brückenfahrbahn (lokal zur Brückenmitte). */
  _createRoadGeometry(road) {
    const { points, bridge } = road;
    const last = points[points.length - 1];
    const rows = points.map((p, i) => {
      const a = points[Math.max(0, i - 1)];
      const b = points[Math.min(points.length - 1, i + 1)];
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const nx = -(b.z - a.z) / len;
      const nz = (b.x - a.x) / len;
      const wobble = p.bridgeU === undefined ? (rand(i, 3, 41) - 0.5) * 0.012 : 0;
      return [-1, 0, 1].map((side) => {
        const x = p.x + nx * side * (0.055 + wobble);
        const z = p.z + nz * side * (0.055 + wobble);
        if (p.bridgeU !== undefined) return [x, this._deckY(bridge, p.bridgeU) + 0.012, z];
        let y = this._height(x, z);
        for (const [ox, oz] of [[0.03, 0], [-0.03, 0], [0, 0.03], [0, -0.03]]) y = Math.max(y, this._height(x + ox, z + oz));
        y += side === 0 ? 0.032 : 0.022;
        // Rampen: hinauf auf den Kai und auf die Brückenköpfe
        const toQuay = Math.max(0, 1 - Math.hypot(p.x - last.x, p.z - last.z) / 0.22);
        return [x, Math.max(y, y + (road.quayTop + 0.014 - y) * toQuay), z];
      });
    });
    const verts = [];
    for (let i = 0; i < rows.length - 1; i++) {
      for (let k = 0; k < 2; k++) {
        const quad = [rows[i][k], rows[i + 1][k + 1], rows[i + 1][k], rows[i][k], rows[i][k + 1], rows[i + 1][k + 1]];
        for (const [x, y, z] of quad) verts.push(x - bridge.x, y, z - bridge.z);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.computeVertexNormals();
    // Umlaufsinn hängt von der Wegrichtung ab: Normalen immer nach oben
    const n = geo.attributes.normal;
    for (let i = 0; i < n.count; i++) {
      if (n.getY(i) < 0) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
    }
    return geo;
  }

  _layoutRomaRoad({ bridge }) {
    const id = 'rome';
    if (!this._kit) this._add('road', id, bridge.x, 0, bridge.z, 1, 1, 1, '#9d9482');
    this._add('bridge', id, bridge.x, 0, bridge.z, 1, 1, 1, '#c9bb9d', bridge.rot);
    this._add('parapet', id, bridge.x, 0, bridge.z, 1, 1, 1, '#e3d9c2', bridge.rot);
    const cos = Math.cos(-bridge.rot);
    const sin = Math.sin(-bridge.rot);
    const put = (along, across) => [bridge.x + cos * along - sin * across, bridge.z + sin * along + cos * across];
    // Eisbrecher vor den Strompfeilern, Pfosten an den Brückenköpfen
    const pierX = (bridge.length / 2) * 0.72 * 0.21 + 0.025;
    for (const along of [-pierX, pierX]) {
      for (const across of [-0.064, 0.064]) {
        const [x, z] = put(along, across);
        this._add('box', id, x, bridge.waterY - 0.3, z, 0.04, 0.36, 0.04, '#b3a585', bridge.rot + Math.PI / 4);
      }
    }
    for (const u of [-1, 1]) {
      for (const across of [-0.058, 0.058]) {
        const [x, z] = put(u * bridge.half, across);
        const y = this._deckY(bridge, u);
        this._add('box', id, x, y - 0.12, z, 0.036, 0.19, 0.036, '#e3d9c2', bridge.rot);
        this._add('pyramid', id, x, y + 0.07, z, 0.042, 0.025, 0.042, '#d3c6a8', bridge.rot);
      }
    }
  }

  /** Quader/Zylinder/Dach mit Unterkante bei y. */
  _add(type, owner, x, y, z, sx, sy, sz, color, rotY = 0, float = false) {
    const d = this._dummy;
    d.position.set(x, y, z);
    d.rotation.set(0, rotY, 0);
    d.scale.set(sx, sy, sz);
    d.updateMatrix();
    const matrix = d.matrix.clone();
    if (!float) {
      deriveDetail(
        (kind, ax, ay, az, bx, by, bz, tint, turn) => this._nearOnly(() => this._add(kind, owner, ax, ay, az, bx, by, bz, tint, turn)),
        type, x, y, z, sx, sy, sz, color, rotY
      );
    }
    if (this._nearMode) {
      this._detail.add(type, owner, matrix, color);
      return;
    }
    (this._parts[type] ||= []).push({ owner, matrix, color, float });
    // Molen, Kaimauern und Hafenbecken, die im Wasser stehen, erhalten einen Schaumsaum
    const waterY = this._grid.waterSurfaceY;
    if (!float && (type === 'box' || type === 'cyl') && y < waterY - 0.05 && y + sy > waterY && Math.max(sx, sz) >= 0.07) {
      this._add('foam', owner, x, waterY + 0.012, z, sx + 0.16, 1, sz + 0.16, '#ffffff', rotY, true);
      this._parts.foam[this._parts.foam.length - 1].phase = 0;
    }
  }

  /** Höhe der sichtbaren Oberfläche. */
  _height(x, z) {
    return this._surface.heightAt(x, z);
  }

  /** Teil mit nach unten verlängertem Steinsockel: Oberkante = Bodenhöhe + h. */
  _footed(type, owner, x, z, w, h, d, color, rotY = 0) {
    const y = this._height(x, z);
    this._add(type, owner, x, y - SOCKET, z, w, h + SOCKET, d, color, rotY);
    return y + h;
  }

  _onWater(x, z) {
    return this._height(x, z) <= this._grid.waterSurfaceY + 0.03;
  }

  _nearRiver(x, z, margin) {
    const q = this._rivers.query(x, z);
    return q !== null && q.edge < margin + 0.08;
  }

  // ------------------------------------------------------------------ Stadt

  _layoutCity(city) {
    const id = city.id;
    const seed = hashId(id);
    const culture = cultureOf(city);
    const style = CULTURES[culture];
    const cx = city.x;
    const cz = city.z;

    const gates = this._gatesOf(city);
    // Winkel des Haupttors bestimmt die Ausrichtung von Tempel, Theater & Co.
    const front = ((gates[0] + 0.5) / WALL_SIDES) * Math.PI * 2;
    this._detail.site(id, cx, cz);

    this._layoutWall(id, cx, cz, culture, style, gates);
    this._layoutTrails(city, gates);
    // Parzellen bleiben für Bäume und Gras gesperrt, auch solange sie noch nicht bestellt sind
    for (const p of this._plans.plots.get(id)) this._occupied.push({ x: p.x, z: p.z, r: Math.hypot(p.width, p.depth) * 0.45 });
    if (id === 'rome') {
      for (const line of this._plans.aqueducts) {
        for (let d = 0; d <= line.count * 0.12 + 0.2; d += 0.25) {
          this._occupied.push({ x: line.x + Math.cos(line.angle) * d, z: line.z + Math.sin(line.angle) * d, r: 0.3 });
        }
      }
    }
    if (this._kit) {
      this._layoutTown(city, { seed, culture, gates, front });
      return;
    }

    // Zone A: leicht erhöhte Travertin-Terrasse
    let high = -Infinity;
    let low = Infinity;
    for (let i = 0; i < 9; i++) {
      const r = i === 0 ? 0 : 0.21;
      const h = this._height(cx + Math.cos(i * 0.785) * r, cz + Math.sin(i * 0.785) * r);
      high = Math.max(high, h);
      low = Math.min(low, h);
    }
    const top = high + 0.03;
    this._add('cyl', id, cx, low - SOCKET, cz, 0.44, top - low + SOCKET, 0.44, '#e6dcc8');

    // Lokales Koordinatensystem: +f zeigt zum Haupttor, +s quer dazu
    const fx = Math.cos(front);
    const fz = Math.sin(front);
    const rot = Math.PI / 2 - front;
    const at = (s, f) => [cx + fx * f - fz * s, cz + fz * f + fx * s];
    const put = (type, s, f, y, w, h, d, color, turn = 0) => {
      const [x, z] = at(s, f);
      this._add(type, id, x, y, z, w, h, d, color, rot + turn);
    };

    this._layoutTemple(culture, put, top);
    for (const side of [-0.075, 0.075]) {
      put('cyl', side, 0.15, top, 0.016, 0.034, 0.016, '#8a6a3c');
      const [x, z] = at(side, 0.15);
      this._effect('torch', id, x, top + 0.044, z);
    }
    this._nearOnly(() => {
      layoutTempleDetail(culture, put, top);
      layoutForum(this, id, put, top, seed);
    });

    // Nebengebäude (Basilika / Stoa), max. 0.16 hoch
    const sides = city.type === 'capital' || densityOf(city) > 0 ? 2 : 1;
    for (let i = 0; i < sides; i++) {
      const s = i ? -0.145 : 0.145;
      put('box', s, -0.02, top, 0.065, 0.1, 0.15, style.house[0]);
      if (culture === 'punic') {
        put('box', s, -0.02, top + 0.1, 0.075, 0.015, 0.16, '#6e2c4a');
      } else {
        const roof = culture === 'samnite' ? SAMNITE_ROOFS[i + 1] : ROOFS[i + 1];
        put('gable', s, -0.02, top + 0.1, 0.17, 0.05, 0.085, roof, Math.PI / 2);
      }
      for (let k = -1; k <= 1; k++) {
        put('cyl', s - Math.sign(s) * 0.045, -0.02 + k * 0.05, top, 0.014, 0.095, 0.014, '#fffaf0');
      }
    }

    const theatre = culture === 'greek';
    const arena = culture === 'rome' && densityOf(city) >= 4;
    const aqueduct = culture === 'rome' && this._aqueductUnlocked;
    const monumentAngle = front + Math.PI * 0.72;

    if (theatre) this._layoutTheatre(id, cx, cz, monumentAngle);
    if (arena) this._layoutArena(id, cx, cz, monumentAngle);
    if (aqueduct) this._layoutAqueduct(id, cx, cz, front - Math.PI * 0.72);

    const monument = theatre || arena ? monumentAngle : null;
    const houses = this._layoutHouses(city, seed, culture, style, front, monument);
    this._nearOnly(() =>
      layoutQuarter(this, city, {
        seed,
        culture,
        style,
        front,
        gates,
        gateAngles: gates.map((k) => ((k + 0.5) / WALL_SIDES) * Math.PI * 2),
        monumentAngle: monument,
        houses,
        roofs: culture === 'samnite' ? SAMNITE_ROOFS : ROOFS,
      })
    );
    this._layoutCountryside(city, seed, gates);
  }

  /** Blender-Fassung: Forum bzw. Akropolis, Straßen, dicht gedrängte Häuser und das Umland. */
  _layoutTown(city, { seed, culture, gates, front }) {
    const id = city.id;
    const cx = city.x;
    const cz = city.z;
    const rome = id === 'rome';
    const shape = this._shapes.get(id);
    const density = densityOf(city);
    // Freie Flächen: Kreise [x, z, r] und Straßen als Strecken
    const circles = [];
    const streets = [];
    models.floor(this, culture, cx, cz, shape);

    if (rome) {
      const top = models.forum(this, city);
      for (const side of [-0.17, 0.17]) this._effect('torch', id, cx + side, top + 0.05, cz + 0.13);
    } else {
      let high = -Infinity;
      let low = Infinity;
      for (let i = 0; i < 9; i++) {
        const r = i === 0 ? 0 : 0.21;
        const h = this._height(cx + Math.cos(i * 0.785) * r, cz + Math.sin(i * 0.785) * r);
        high = Math.max(high, h);
        low = Math.min(low, h);
      }
      const top = high + 0.03;
      models.center(this, culture, cx, cz, low - SOCKET, top, Math.PI / 2 - front);
      circles.push([cx, cz, 0.215]);
      for (const side of [-0.075, 0.075]) {
        const x = cx + Math.cos(front) * 0.15 - Math.sin(front) * side;
        const z = cz + Math.sin(front) * 0.15 + Math.cos(front) * side;
        this._effect('torch', id, x, top + 0.044, z);
      }
    }

    for (const k of gates) {
      const a = ((k + 0.5) / WALL_SIDES) * Math.PI * 2;
      const from = rome ? 0.18 : 0.23;
      const to = radiusAt(shape, cx, cz, a) + 0.02;
      const line = [from, to].map((d) => [cx + Math.cos(a) * d, cz + Math.sin(a) * d]);
      streets.push(line);
      models.paved(this, line.map(([x, z]) => ({ x, z })), 0.045);
    }

    const monument = culture === 'greek' ? 'theatre' : culture === 'rome' && density >= 4 ? 'circus' : null;
    if (monument) {
      const a = rome ? 0.35 : front + Math.PI * 0.72;
      const d = rome ? 0.49 : 0.35;
      const x = cx + Math.cos(a) * d;
      const z = cz + Math.sin(a) * d;
      models.monument(this, monument, x, z, monument === 'theatre' ? -a : 0.15);
      circles.push([x, z, monument === 'theatre' ? 0.13 : 0.19]);
    }
    if (culture === 'rome' && this._aqueductUnlocked) {
      this._plans.aqueducts.forEach((line, i) => {
        // Äquadukt erscheint erst nach Erforschung; die zweite Leitung folgt mit dem Ausbau
        if (rome && (i === 0 || density >= 6)) models.aqueduct(this, line);
      });
    }

    const blocked = (x, z, size) =>
      (rome && Math.abs(x - cx) < 0.27 + size && z - cz > -0.2 - size && z - cz < 0.19 + size) ||
      circles.some(([px, pz, pr]) => Math.hypot(x - px, z - pz) < pr + size) ||
      streets.some(([[ax, az], [bx, bz]]) => {
        const dx = bx - ax;
        const dz = bz - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        return Math.hypot(x - ax - dx * t, z - az - dz * t) < 0.028 + size;
      });
    const fill = 0.92 + 0.02 * density;
    const placed = models.houses(this, { seed, culture, cx, cz, shape, fill, blocked });
    const developed = city.type === 'capital' || density > 0;
    for (let n = 0; n < placed.length; n++) {
      const h = placed[n];
      if (developed && n % 7 === 3 && n < 56) this._effect('hearth', id, h.x, h.y + 0.13, h.z);
      // Fensterlicht auf der Südseite
      if (n % 6 === 0 && n < 60) this._effect('window', id, h.x, h.y + 0.04, h.z + h.r);
    }

    if (rome && this.road) this._layoutFarBank(city, seed);
    if (rome && this.road) {
      // Nur die Brücke als Körper, der Rest ist in den Boden gemalt
      const road = this.road;
      const deck = road.points.filter((p) => p.bridgeU !== undefined);
      if (deck.length > 1) {
        models.paved(this, deck.map((p) => ({ x: p.x, z: p.z, u: p.bridgeU })), 0.075, (x, z, u) =>
          this._deckY(road.bridge, u));
      }
    }
    this._paintTown(city, gates);
    models.countryside(this, city, this._plans.plots.get(id), culture, seed);
    this._occupied.push({ x: cx, z: cz + 0.95, r: 0.46 });
  }

  /** Roms Viertel jenseits des Tibers am Brückenkopf, zur Landseite ummauert. */
  _layoutFarBank(city, seed) {
    const { bridge, points } = this.road;
    const ax = Math.cos(bridge.rot);
    const az = -Math.sin(bridge.rot);
    const cx = bridge.x + ax * (bridge.half + 0.2);
    const cz = bridge.z + az * (bridge.half + 0.2);
    const toRoad = (x, z) => points.reduce((best, p) => Math.min(best, Math.hypot(x - p.x, z - p.z)), Infinity);
    const dry = (x, z) => !this._onWater(x, z) && !this._nearRiver(x, z, 0.02);
    const harbor = this.harbors.find((h) => h.cityId === 'rome');
    const clear = (x, z) => dry(x, z) && Math.hypot(x - harbor.x, z - harbor.z) > 0.42;

    const shape = Array.from({ length: 10 }, (_, k) => {
      const a = (k / 10) * Math.PI * 2;
      const r = 0.31 + rand(seed, k, 291) * 0.05;
      return [cx + Math.cos(a) * r, cz + Math.sin(a) * r];
    });
    models.houses(this, {
      seed: seed + 7,
      culture: 'rome',
      cx,
      cz,
      shape,
      fill: 1,
      blocked: (x, z, size) => toRoad(x, z) < 0.06 + size || !clear(x, z),
    });
    for (let k = 0; k < 10; k++) {
      const [px, pz] = shape[k];
      const [qx, qz] = shape[(k + 1) % 10];
      // Zum Fluss hin offen
      if (((px + qx) / 2 - cx) * ax + ((pz + qz) / 2 - cz) * az < -0.05) continue;
      const open = (t) => {
        const x = px + (qx - px) * t;
        const z = pz + (qz - pz) * t;
        return clear(x, z) && toRoad(x, z) > 0.11;
      };
      if (![0, 0.25, 0.5, 0.75, 1].every(open)) continue;
      models.wall(this, 'rome', px, pz, qx, qz);
      models.tower(this, 'rome', px, pz, -Math.atan2(qz - pz, qx - px), 0.85);
      models.tower(this, 'rome', qx, qz, -Math.atan2(qz - pz, qx - px), 0.85);
    }
  }

  /** Wegpunkte zu den nächsten per Land erreichbaren Städten & Lagern. */
  _planRoutes() {
    const grid = this._grid;
    const all = [...this._cities, ...this._camps];
    const routes = new Map();
    for (const city of this._cities) {
      const near = all
        .filter((o) => o !== city)
        .sort((a, b) => Math.hypot(a.col - city.col, a.row - city.row) - Math.hypot(b.col - city.col, b.row - city.row))
        .slice(0, 4);
      const list = [];
      for (const other of near) {
        const found = findPathAStar(grid, city.col, city.row, other.col, other.row, 'land');
        if (!found.ok || found.path.length < 2) continue;
        const points = found.path.slice(0, 3).map((p) => grid.gridToWorld(p.col, p.row));
        const aim = points[points.length - 1];
        const angle = (Math.atan2(aim.z - city.z, aim.x - city.x) + Math.PI * 2) % (Math.PI * 2);
        list.push({ points, gate: Math.floor((angle / (Math.PI * 2)) * WALL_SIDES) % WALL_SIDES });
      }
      routes.set(city.id, list);
    }
    return routes;
  }

  /** 2–3 Tore: zuerst an den Wegen zu Nachbarstädten, sonst zu passierbaren Land-Tiles. */
  _pickGates(city) {
    const grid = this._grid;
    const scored = [];
    for (let k = 0; k < WALL_SIDES; k++) {
      const ang = ((k + 0.5) / WALL_SIDES) * Math.PI * 2;
      let score = Math.sin(ang) * 0.6;
      for (let d = 1; d <= 2; d++) {
        const x = city.x + Math.cos(ang) * d;
        const z = city.z + Math.sin(ang) * d;
        const { col, row } = grid.worldToGrid(x, z);
        if (grid.isPassable(col, row, 'land')) score += 1;
      }
      scored.push({ k, score });
    }
    scored.sort((a, b) => b.score - a.score || a.k - b.k);
    const gates = [];
    const wanted = city.type === 'capital' ? 3 : 2;
    const candidates = [...this._routes.get(city.id).map((r) => r.gate), ...scored.map((s) => s.k)];
    for (let i = 0; i < candidates.length && gates.length < wanted; i++) {
      const k = candidates[i];
      const tooClose = gates.some((g) => {
        const d = Math.abs(g - k);
        return Math.min(d, WALL_SIDES - d) < 3;
      });
      if (!tooClose) gates.push(k);
    }
    return gates;
  }

  /** Verlauf der Wege von den Toren in Richtung Nachbarstadt. */
  _trailLines(city, gates) {
    const routes = this._routes.get(city.id);
    const shape = this._shapes.get(city.id);
    const lines = [];
    for (const k of gates) {
      if (city.id === 'rome' && this.road && k === this.road.gateIndex) continue;
      const a = ((k + 0.5) / WALL_SIDES) * Math.PI * 2;
      const from = radiusAt(shape, city.x, city.z, a) - 0.02;
      const points = [from, from + 0.32].map((d) => ({ x: city.x + Math.cos(a) * d, z: city.z + Math.sin(a) * d }));
      const route = routes.find((r) => r.gate === k);
      if (route) {
        for (const p of route.points) {
          if (Math.hypot(p.x - city.x, p.z - city.z) > 1.2) points.push({ x: p.x, z: p.z });
        }
      }
      if (points.length === 2) points.push({ x: city.x + Math.cos(a) * 1.7, z: city.z + Math.sin(a) * 1.7 });
      lines.push(points);
    }
    return lines;
  }

  /** Feldweg von jedem Tor (endet vor Wasser und Flüssen). */
  _layoutTrails(city, gates) {
    for (const points of this._trailLines(city, gates)) this._ribbon(city, points);
  }

  /** Tore einer Stadt samt dem zusätzlichen Tor zur Straße (ohne die Ausrichtung gates[0] zu ändern). */
  _gatesOf(city) {
    const gates = this._pickGates(city);
    if (city.id === 'rome' && this.road && !gates.includes(this.road.gateIndex)) gates.push(this.road.gateIndex);
    return gates;
  }

  _ribbon(city, points) {
    const owner = city.id;
    for (let i = 0; i < points.length - 1; i++) {
      const p = points[i];
      const q = points[i + 1];
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      if (len < 1e-3) continue;
      const rot = -Math.atan2(q.z - p.z, q.x - p.x);
      const steps = Math.ceil(len / 0.09);
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        const x = p.x + (q.x - p.x) * t;
        const z = p.z + (q.z - p.z) * t;
        if (this._onWater(x, z) || this._nearRiver(x, z, 0.02)) return;
        const half = len / steps / 2;
        const ux = ((q.x - p.x) / len) * half;
        const uz = ((q.z - p.z) / len) * half;
        this._trails.push({ x, z });
        if (this._kit) continue;
        const y = Math.max(this._height(x - ux, z - uz), this._height(x, z), this._height(x + ux, z + uz));
        this._add('box', owner, x, y - 0.04, z, len / steps + 0.02, 0.052, 0.085, s % 2 ? '#bda47a' : '#b39a72', rot);
      }
    }
  }

  /** Trockener Teil eines Weges, höchstens `reach` Einheiten lang. */
  _dryLine(points, reach) {
    const line = [[points[0].x, points[0].z]];
    let total = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const p = points[i];
      const q = points[i + 1];
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      const steps = Math.ceil(len / 0.09);
      for (let s = 1; s <= steps; s++) {
        const x = p.x + ((q.x - p.x) * s) / steps;
        const z = p.z + ((q.z - p.z) * s) / steps;
        total += len / steps;
        if (total > reach || this._onWater(x, z) || this._nearRiver(x, z, 0.02)) return line;
        line.push([x, z]);
      }
    }
    return line;
  }

  /** Felder, Feldwege und Landstraßen einer Stadt in den Boden malen. */
  _paintTown(city, gates) {
    const plots = this._plans.plots.get(city.id);
    const rome = city.id === 'rome';
    const active = Math.min(plots.length, plotCount(city));
    this.groundPaint.draw(this._cities.indexOf(city), `${active}`, (ctx) => {
      models.paintCountryside(ctx, plots, active);
      for (const points of this._trailLines(city, gates)) {
        const line = this._dryLine(points, 2.7);
        if (line.length > 1) {
          const length = (line.length - 1) * 0.09;
          paintRoad(ctx, line, { width: rome ? 0.085 : 0.065, paved: rome, fade: Math.min(1.2, length * 0.45) });
        }
      }
      if (rome && this.road) {
        // Die Straße zum Hafen, beiderseits der Brücke
        const sides = [[], []];
        let side = 0;
        for (const p of this.road.points) {
          if (p.bridgeU === undefined) sides[side].push([p.x, p.z]);
          else side = 1;
        }
        for (const line of sides) if (line.length > 1) paintRoad(ctx, line, { width: 0.085, paved: true });
      }
    });
  }

  /** Parzellen und Wasserleitungen aller Städte, unabhängig von den Ausbaustufen. */
  _planLand() {
    const lines = [];
    if (this.road) lines.push(this.road.points);
    for (const city of this._cities) lines.push(...this._trailLines(city, this._gatesOf(city)));
    const aqueducts = [];
    const rome = this._cities.find((c) => c.id === 'rome');
    if (rome) {
      // Von den Ecken 324° und 0° zu den Hügeln im Nordosten und Osten
      for (const [corner, angle] of [[9, -0.68], [0, -0.02]]) {
        const [x, z] = this._shapes.get('rome')[corner];
        const line = models.aqueductLine(this, x, z, angle);
        aqueducts.push(line);
        lines.push([{ x, z }, { x: line.tip[0], z: line.tip[1] }]);
      }
    }
    const avoid = (x, z) => {
      let best = Infinity;
      for (const p of lines) {
        for (let i = 0; i < p.length - 1; i++) {
          const dx = p[i + 1].x - p[i].x;
          const dz = p[i + 1].z - p[i].z;
          const t = Math.max(0, Math.min(1, ((x - p[i].x) * dx + (z - p[i].z) * dz) / (dx * dx + dz * dz || 1)));
          best = Math.min(best, Math.hypot(x - p[i].x - dx * t, z - p[i].z - dz * t));
        }
      }
      return best;
    };
    const plots = new Map(
      this._cities.map((city) => [
        city.id,
        planCountryside(this, city, { seed: hashId(city.id), culture: cultureOf(city), shape: this._shapes.get(city.id), avoid }),
      ])
    );
    return { plots, aqueducts };
  }

  /** Feldlager: Palisade mit einem Tor, Zelte, Feuerstelle und Standarte. */
  _layoutCamp(camp) {
    const id = camp.id;
    const style = CAMPS[id] || CAMPS.numidianCamp;
    const seed = hashId(id);
    const cx = camp.x;
    const cz = camp.z;
    if (this._kit) {
      models.camp(this, camp, style, seed);
      return;
    }
    for (let i = 0; i < 40; i++) {
      // Tor nach Süden
      if (i >= 8 && i <= 11) continue;
      const a = (i / 40) * Math.PI * 2;
      const x = cx + Math.cos(a) * 0.42;
      const z = cz + Math.sin(a) * 0.42;
      if (this._onWater(x, z)) continue;
      const top = this._footed('cyl', id, x, z, 0.036, 0.085, 0.036, style.stake);
      this._add('cone', id, x, top, z, 0.036, 0.03, 0.036, style.stake);
    }
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.25;
      const x = cx + Math.cos(a) * 0.26;
      const z = cz + Math.sin(a) * 0.26;
      if (this._onWater(x, z)) continue;
      const size = 0.12 + rand(seed, i, 3) * 0.03;
      this._add('pyramid', id, x, this._height(x, z) - 0.01, z, size, size * 0.75, size, style.tents[i % 3], -a);
    }
    const y = this._height(cx, cz - 0.07);
    this._add('cyl', id, cx, y - 0.02, cz - 0.07, 0.15, 0.085, 0.15, style.tents[0]);
    this._add('cone', id, cx, y + 0.065, cz - 0.07, 0.2, 0.11, 0.2, style.chief);
    const fy = this._height(cx, cz + 0.11);
    this._add('cyl', id, cx, fy - 0.02, cz + 0.11, 0.07, 0.032, 0.07, '#4a4038');
    this._add('cone', id, cx, fy + 0.012, cz + 0.11, 0.035, 0.055, 0.035, '#ff9b2f');
    this._effect('campfire', id, cx, fy + 0.045, cz + 0.11);
    const px = cx + 0.11;
    const py = this._height(px, cz + 0.05);
    this._add('cyl', id, px, py, cz + 0.05, 0.012, 0.3, 0.012, '#5d4129');
    this._add('box', id, px + 0.048, py + 0.21, cz + 0.05, 0.085, 0.07, 0.008, style.banner);
  }

  /** Zone B: geschlossenes 10-Eck mit Zinnenkranz, Ecktürmen und überdachten Toren. */
  _layoutWall(id, cx, cz, culture, style, gates) {
    const shape = this._shapes.get(id);
    const corner = (k) => shape[k % WALL_SIDES];
    for (let k = 0; k < WALL_SIDES; k++) {
      const [ax, az] = corner(k);
      const [bx, bz] = corner(k + 1);
      const len = Math.hypot(bx - ax, bz - az);
      const rot = -Math.atan2(bz - az, bx - ax);
      const lerp = (t) => [ax + (bx - ax) * t, az + (bz - az) * t];

      /** Mauerstück zwischen den Parametern t0 und t1, folgt dem Gelände. */
      const stretch = (t0, t1) => {
        const [px, pz] = lerp(t0);
        const [qx, qz] = lerp(t1);
        const [mx, mz] = lerp((t0 + t1) / 2);
        const h0 = this._height(px, pz);
        const h1 = this._height(qx, qz);
        const low = Math.min(h0, h1) - SOCKET;
        const top = Math.max(h0, h1) + 0.07;
        const w = len * (t1 - t0);
        if (this._kit) {
          models.wall(this, culture, px, pz, qx, qz);
          return;
        }
        this._add('box', id, mx, low, mz, w + 0.008, top - low, 0.036, style.wall, rot);
        this._nearOnly(() => wallStretch(this, id, lerp, t0, t1, len, low, top, rot, style.wall));
        if (culture === 'samnite') {
          // Polygonalmauerwerk: versetzte, vorspringende Großquader
          for (let m = 0; m < 3; m++) {
            const [x, z] = lerp(t0 + (t1 - t0) * (0.2 + m * 0.3));
            const color = m % 2 ? '#a5a193' : '#c3bfb2';
            this._add('box', id, x, top - 0.065 + (m % 2) * 0.022, z, w * 0.27, 0.03, 0.05, color, rot);
          }
        }
        for (let m = 0; m < 2; m++) {
          const [x, z] = lerp(t0 + (t1 - t0) * (0.28 + m * 0.44));
          this._add('box', id, x, top, z, w * 0.22, 0.02, 0.036, style.wall, rot);
        }
      };

      if (gates.includes(k)) {
        // Das Tor ist immer gleich breit, egal wie lang die Mauerseite ist
        const gap = this._kit ? 0.064 / len : 0.2;
        stretch(0, 0.5 - gap);
        stretch(0.5 + gap, 1);
        let base = 0;
        for (const t of [0.5 - gap, 0.5 + gap]) {
          const [x, z] = lerp(t);
          const pillar = this._kit
            ? this._height(x, z) + 0.115
            : this._footed('box', id, x, z, 0.05, 0.115, 0.065, style.tower, rot);
          base = Math.max(base, pillar - 0.115);
          const out = 0.045 / (Math.hypot(x - cx, z - cz) || 1);
          this._effect('torch', id, x + (x - cx) * out, pillar - 0.035, z + (z - cz) * out);
        }
        const [mx, mz] = lerp(0.5);
        if (this._kit) this._items.push([`${culture}.gate`, mx, base, mz, rot, 1, 1, 1, null]);
        else this._gateTop(id, mx, mz, base, len, rot, culture, style);
      } else if (this._kit) {
        stretch(0, 1);
        // Lange Seiten bekommen einen Zwischenturm
        if (len > 0.46) models.tower(this, culture, ...lerp(0.5), rot, 0.9);
      } else {
        stretch(0, 0.5);
        stretch(0.5, 1);
      }

      // Eck-Wachturm
      if (this._kit) {
        models.tower(this, culture, ax, az, rot);
        continue;
      }
      const top = this._footed('box', id, ax, az, 0.08, 0.125, 0.08, style.tower, rot);
      this._nearOnly(() => towerDetail(this, id, ax, az, top, (k / WALL_SIDES) * Math.PI * 2, rot));
      if (culture === 'punic') {
        for (let m = 0; m < 4; m++) {
          const ox = (m & 1 ? 0.028 : -0.028);
          const oz = (m & 2 ? 0.028 : -0.028);
          this._add('box', id, ax + ox, top, az + oz, 0.022, 0.022, 0.022, style.wall);
        }
      } else if (culture === 'samnite') {
        this._add('box', id, ax, top, az, 0.105, 0.028, 0.105, '#7a5a3c', rot);
        this._add('pyramid', id, ax, top + 0.028, az, 0.112, 0.028, 0.112, SAMNITE_ROOFS[k % 3], rot);
      } else {
        this._add('pyramid', id, ax, top, az, 0.1, 0.045, 0.1, ROOFS[k % 3], rot);
      }
    }
  }

  /** Sturz und Dach eines Tors (alte Darstellung). */
  _gateTop(id, mx, mz, base, len, rot, culture, style) {
    this._nearOnly(() => gateDetail(this, id, mx, mz, base, len * 0.4, rot, style.tower));
    this._add('box', id, mx, base + 0.075, mz, len * 0.4 + 0.05, 0.04, 0.065, style.tower, rot);
    if (culture === 'punic') {
      this._add('box', id, mx, base + 0.115, mz, len * 0.4 + 0.06, 0.012, 0.075, '#6e2c4a', rot);
    } else {
      const roof = culture === 'samnite' ? SAMNITE_ROOFS[0] : ROOFS[0];
      this._add('gable', id, mx, base + 0.115, mz, len * 0.4 + 0.07, 0.035, 0.085, roof, rot);
    }
  }

  /** Haupttempel, Gesamthöhe über der Terrasse höchstens 0.21. */
  _layoutTemple(culture, put, top) {
    const columns = (f, y, h, color, count, width) => {
      for (let i = 0; i < count; i++) {
        put('cyl', (i / (count - 1) - 0.5) * width, f, y, 0.018, h, 0.018, color);
      }
    };
    // Satteldach mit First in Blickrichtung (Giebel zeigt zum Haupttor)
    const roof = (y, width, h, depth, color, f = 0) => put('gable', 0, f, y, depth, h, width, color, Math.PI / 2);

    if (culture === 'rome') {
      put('box', 0, 0, top, 0.15, 0.04, 0.22, '#d9ccae');
      for (let i = 0; i < 2; i++) put('box', 0, 0.125 + i * 0.022, top, 0.09, 0.027 - i * 0.013, 0.022, '#e6dcc8');
      put('box', 0, -0.035, top + 0.04, 0.12, 0.09, 0.12, '#f3ede0');
      columns(0.095, top + 0.04, 0.09, '#fffaf0', 4, 0.12);
      columns(0.055, top + 0.04, 0.09, '#fffaf0', 2, 0.12);
      put('box', 0, 0, top + 0.13, 0.15, 0.015, 0.22, '#e0ad48');
      roof(top + 0.145, 0.165, 0.06, 0.23, ROOFS[0]);
    } else if (culture === 'etruscan') {
      put('box', 0, 0, top, 0.17, 0.045, 0.22, '#cbb799');
      put('box', 0, -0.055, top + 0.045, 0.13, 0.075, 0.09, '#d9c7a6');
      columns(0.095, top + 0.045, 0.075, '#e8dcc0', 4, 0.13);
      columns(0.045, top + 0.045, 0.075, '#e8dcc0', 4, 0.13);
      put('box', 0, 0, top + 0.12, 0.165, 0.012, 0.22, '#8a6a48');
      roof(top + 0.132, 0.19, 0.078, 0.235, '#8c4a27');
    } else if (culture === 'samnite') {
      // Italischer Höhentempel auf hohem Profilpodium mit zwei Altären
      put('box', 0, 0, top, 0.18, 0.018, 0.22, '#8f8b7e');
      put('box', 0, 0, top + 0.018, 0.155, 0.03, 0.2, '#b4b0a2');
      put('box', 0, 0, top + 0.048, 0.175, 0.016, 0.215, '#c3bfb2');
      for (let i = 0; i < 3; i++) put('box', 0, 0.12 + i * 0.018, top, 0.06, 0.05 - i * 0.017, 0.018, '#c3bfb2');
      put('box', 0, -0.04, top + 0.064, 0.13, 0.07, 0.11, '#d3cbb6');
      columns(0.082, top + 0.064, 0.07, '#e2dccb', 4, 0.13);
      put('box', 0, 0, top + 0.134, 0.165, 0.016, 0.215, '#b07a2e');
      roof(top + 0.15, 0.19, 0.048, 0.235, '#6e4a35');
      for (const side of [-0.075, 0.075]) put('box', side, 0.145, top, 0.028, 0.03, 0.028, '#a5a193');
    } else if (culture === 'greek') {
      put('box', 0, 0, top, 0.17, 0.018, 0.24, '#f2ede2');
      put('box', 0, 0, top + 0.018, 0.15, 0.018, 0.22, '#f2ede2');
      put('box', 0, 0, top + 0.036, 0.08, 0.09, 0.13, '#e9e2cf');
      columns(0.09, top + 0.036, 0.09, '#fffaf0', 4, 0.12);
      columns(-0.09, top + 0.036, 0.09, '#fffaf0', 4, 0.12);
      for (const f of [-0.045, 0, 0.045]) columns(f, top + 0.036, 0.09, '#fffaf0', 2, 0.12);
      put('box', 0, 0, top + 0.126, 0.15, 0.022, 0.21, '#3d6b8e');
      roof(top + 0.148, 0.16, 0.048, 0.22, '#f2ede2');
    } else {
      // Punisch: Flachbau mit Purpur-Fries und Kuppel
      put('box', 0, 0, top, 0.18, 0.02, 0.2, '#c59a62');
      put('box', 0, -0.01, top + 0.02, 0.14, 0.085, 0.14, '#e4ce9f');
      put('box', 0, -0.01, top + 0.105, 0.155, 0.018, 0.155, '#6e2c4a');
      put('dome', 0, -0.01, top + 0.123, 0.11, 0.07, 0.11, '#d8be8e');
      put('cone', 0, -0.01, top + 0.19, 0.016, 0.02, 0.016, '#e2b24a');
      columns(0.085, top + 0.02, 0.08, '#6e2c4a', 2, 0.1);
    }
  }

  /** Halbrundes Theater: drei ansteigende Sitzreihen um eine Bühne. */
  _layoutTheatre(id, cx, cz, angle) {
    const ox = cx + Math.cos(angle) * 0.3;
    const oz = cz + Math.sin(angle) * 0.3;
    for (let tier = 0; tier < 3; tier++) {
      const r = 0.045 + tier * 0.033;
      for (let i = 0; i <= 6; i++) {
        const a = angle - Math.PI / 2 + (i / 6) * Math.PI;
        this._footed('box', id, ox + Math.cos(a) * r, oz + Math.sin(a) * r, 0.034, 0.03 + tier * 0.028,
          r * 0.56, tier % 2 ? '#e9e2cf' : '#f2ede2', -a);
      }
    }
    const sx = cx + Math.cos(angle) * 0.265;
    const sz = cz + Math.sin(angle) * 0.265;
    this._footed('box', id, sx, sz, 0.02, 0.05, 0.14, '#3d6b8e', -angle);
  }

  _layoutArena(id, cx, cz, angle) {
    const ox = cx + Math.cos(angle) * 0.33;
    const oz = cz + Math.sin(angle) * 0.33;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const x = ox + Math.cos(a) * 0.09;
      const z = oz + Math.sin(a) * 0.075;
      this._footed('box', id, x, z, 0.022, 0.09, 0.05, i % 2 ? '#e3d6b6' : '#d3c29c', -a);
    }
    this._footed('cyl', id, ox, oz, 0.12, 0.012, 0.1, '#d4b46e');
  }

  _layoutAqueduct(id, cx, cz, angle) {
    const rot = -angle;
    let top = -Infinity;
    const points = [];
    for (let i = 0; i < 4; i++) {
      const r = 0.56 + i * 0.09;
      points.push([cx + Math.cos(angle) * r, cz + Math.sin(angle) * r]);
      top = Math.max(top, this._height(points[i][0], points[i][1]) + 0.12);
    }
    for (const [x, z] of points) {
      const low = this._height(x, z) - SOCKET;
      this._add('box', id, x, low, z, 0.028, top - low, 0.04, '#d9cbab', rot);
    }
    const r = 0.56 + 0.135;
    this._add('box', id, cx + Math.cos(angle) * r, top, cz + Math.sin(angle) * r, 0.31, 0.028, 0.05, '#e3d6b6', rot);
  }

  /** 10–18 dicht gruppierte Insulae (0.11–0.14 hoch). */
  _layoutHouses(city, seed, culture, style, front, monumentAngle) {
    const id = city.id;
    const slots = [];
    for (let i = 0; i < 28; i++) {
      const inner = i < 11;
      const a = inner ? (i / 11) * Math.PI * 2 + 0.2 : ((i - 11) / 17) * Math.PI * 2;
      const r = (inner ? 0.285 : 0.405) + (rand(seed, i, 3) - 0.5) * 0.02;
      // Gasse zum Haupttor freihalten
      const dFront = Math.abs(Math.atan2(Math.sin(a - front), Math.cos(a - front)));
      if (dFront < 0.2) continue;
      if (monumentAngle !== null) {
        const dm = Math.abs(Math.atan2(Math.sin(a - monumentAngle), Math.cos(a - monumentAngle)));
        if (dm < 0.52) continue;
      }
      const x = city.x + Math.cos(a) * r;
      const z = city.z + Math.sin(a) * r;
      if (this._onWater(x, z) || this._nearRiver(x, z, 0.03)) continue;
      slots.push({ i, a, x, z, order: rand(seed, i, 5) });
    }
    slots.sort((p, q) => p.order - q.order);

    const count = Math.min(18, slots.length, 10 + densityOf(city));
    const houses = [];
    for (let n = 0; n < count; n++) {
      const { i, a, x, z } = slots[n];
      const w = 0.072 + rand(seed, i, 7) * 0.022;
      const d = 0.052 + rand(seed, i, 11) * 0.012;
      const body = 0.075 + rand(seed, i, 13) * 0.015;
      const rot = -a + Math.PI / 2 + (rand(seed, i, 17) - 0.5) * 0.9;
      const y = this._footed('box', id, x, z, w, body, d, style.house[i % 2], rot);
      houses.push({ x, z, w, d });
      const developed = city.type === 'capital' || densityOf(city) > 0;
      if (developed && n % 4 === 1) this._effect('hearth', id, x, y + 0.045, z);
      if (n % 3 === 0) {
        // Fensterchen auf der zur Stadtmitte gewandten Seite
        const nx = Math.sin(rot);
        const nz = Math.cos(rot);
        const face = nx * (city.x - x) + nz * (city.z - z) < 0 ? -1 : 1;
        const out = face * (d / 2 + 0.008);
        this._effect('window', id, x + nx * out, y - body * 0.45, z + nz * out);
      }
      this._nearOnly(() => houseFront(this, id, x, y - body, z, w, body, d, rot, seed + i));
      if (culture === 'punic') {
        this._add('box', id, x, y, z, w + 0.008, 0.012, d + 0.008, '#c59a62', rot);
        this._add('box', id, x, y + 0.012, z, w * 0.45, 0.028, d * 0.55, style.house[(i + 1) % 2], rot);
      } else {
        const palette = culture === 'samnite' ? SAMNITE_ROOFS : ROOFS;
        const roof = culture === 'greek' && i % 6 === 0 ? '#3d6b8e' : palette[i % 3];
        this._add('gable', id, x, y, z, w + 0.014, 0.036 + rand(seed, i, 19) * 0.012, d + 0.018, roof, rot);
      }
    }
    return houses;
  }

  // ------------------------------------------------------------------ Umland

  /** Zone außerhalb der Mauer: Torzypressen, Haine, Felder, ggf. Gehöft. */
  _layoutCountryside(city, seed, gates) {
    const id = city.id;
    const cx = city.x;
    const cz = city.z;
    const angleOf = (k) => ((k + 0.5) / WALL_SIDES) * Math.PI * 2;
    // Garnisonen stehen südlich vor der Mauer (UnitRenderer: standZ = 0.95)
    const garrison = { x: cx, z: cz + 0.95, r: 0.46 };
    this._occupied.push(garrison);
    const free = (x, z, r = 0) =>
      !this._onWater(x, z) &&
      !this._nearRiver(x, z, 0.04 + r) &&
      this.roadDistance(x, z) > 0.07 + r &&
      !this.harbors.some((h) => Math.hypot(x - h.x, z - h.z) < 0.6 + r) &&
      Math.hypot(x - garrison.x, z - garrison.z) > garrison.r + r;

    // Paarweise Zypressen an den Haupttoren (2–4 Stück)
    const pairs = city.type === 'capital' ? 2 : 1;
    for (let p = 0; p < pairs; p++) {
      // Haupttor, außer dort steht die Garnison
      const gate = gates.find((g) => free(cx + Math.cos(angleOf(g)) * 0.95, cz + Math.sin(angleOf(g)) * 0.95, 0.1));
      if (gate === undefined) break;
      const a = angleOf(gate);
      const r = radiusAt(this._shapes.get(id), cx, cz, a) + 0.11 + p * 0.13;
      for (const side of [-0.13, 0.13]) {
        const x = cx + Math.cos(a) * r - Math.sin(a) * side;
        const z = cz + Math.sin(a) * r + Math.cos(a) * side;
        if (!free(x, z)) continue;
        const y = this._height(x, z);
        this._add('cypress', id, x, y - 0.012, z, 0.07, 0.23, 0.07, p ? '#f4f8ee' : '#d8e0d4');
      }
    }

    // Felder und Olivenhaine wachsen mit der Villa Rustica
    const villa = city.buildings?.villa_rustica || 0;
    const plots = Math.min(7, 3 + villa);
    let placed = 0;
    for (let s = 0; s < 14 && placed < plots; s++) {
      const a = rand(seed, 2, 23) * Math.PI * 2 + s * 2.39996;
      if (gates.some((g) => Math.abs(Math.atan2(Math.sin(a - angleOf(g)), Math.cos(a - angleOf(g)))) < 0.34)) continue;
      if (this._usedAngle(seed, s, a, gates)) continue;
      // Felder rücken mit der Mauer nach außen
      const out = Math.max(0, radiusAt(this._shapes.get(id), cx, cz, a) - 0.6);
      const x = cx + Math.cos(a) * (0.86 + out);
      const z = cz + Math.sin(a) * (0.86 + out);
      if (!free(x, z, 0.12)) continue;
      this._occupied.push({ x, z, r: 0.3 });

      if (placed % 2 === 0) {
        this._layoutGrainField(id, cx, cz, a, seed + s, free, out);
      } else {
        for (let t = 0; t < 6; t++) {
          const r = 0.79 + out + (t % 2) * 0.14;
          const b = a + (Math.floor(t / 2) - 1) * 0.13;
          const px = cx + Math.cos(b) * r;
          const pz = cz + Math.sin(b) * r;
          if (!free(px, pz)) continue;
          const y = this._height(px, pz);
          this._add('olive', id, px, y - 0.008, pz, 0.11, 0.1, 0.11, t % 3 ? '#ffffff' : '#d6dccb', t);
        }
      }
      placed++;
    }

    // Binnenstädte: Vorstadt-Gehöft mit Fuhrwerk vor dem Haupttor
    if (!this.harbors.some((h) => h.cityId === id)) {
      const a = angleOf(gates[0]);
      const spot = (side, r) => [
        cx + Math.cos(a) * r - Math.sin(a) * side,
        cz + Math.sin(a) * r + Math.cos(a) * side,
      ];
      const rot = -a;
      const [hx, hz] = spot(0.22, 0.82);
      let y;
      y = this._footed('box', id, hx, hz, 0.09, 0.07, 0.12, '#dcc9a0', rot);
      this._nearOnly(() => houseFront(this, id, hx, y - 0.07, hz, 0.09, 0.07, 0.12, rot, seed + 5));
      this._add('gable', id, hx, y, hz, 0.14, 0.04, 0.11, '#9e3b26', rot + Math.PI / 2);
      const [bx, bz] = spot(0.33, 0.73);
      y = this._footed('box', id, bx, bz, 0.06, 0.055, 0.07, '#a9855a', rot);
      this._add('pyramid', id, bx, y, bz, 0.085, 0.05, 0.095, '#c9a44e', rot);
      const [wx, wz] = spot(-0.19, 0.74);
      const wy = this._height(wx, wz);
      this._add('box', id, wx, wy + 0.022, wz, 0.085, 0.03, 0.05, '#8a5f36', rot);
      this._add('crown', id, wx, wy + 0.045, wz, 0.05, 0.035, 0.045, '#e0bc4f');
      for (let k = 0; k < 4; k++) {
        const along = k & 1 ? 0.028 : -0.028;
        const across = k & 2 ? 0.032 : -0.032;
        const px = wx + Math.cos(a) * along - Math.sin(a) * across;
        const pz = wz + Math.sin(a) * along + Math.cos(a) * across;
        this._add('box', id, px, wy, pz, 0.028, 0.032, 0.01, '#4a3320', rot);
      }
    }
  }

  /**
   * Kornfeld aus vielen weichen Polstern in Saatreihen, die dem Gelände folgen; nah stehen
   * darauf Halme mit Ähren und am Rand ein paar Garben.
   */
  _layoutGrainField(id, cx, cz, a, seed, free, out = 0) {
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const at = (radial, across) => [
      cx + cos * (0.86 + out + radial) - sin * across,
      cz + sin * (0.86 + out + radial) + cos * across,
    ];
    for (let f = -2; f <= 2; f++) {
      for (let g = -3; g <= 3; g++) {
        const k = (f + 2) * 7 + g + 3;
        // Leicht ausgefranste Ecken
        if (Math.abs(f) === 2 && Math.abs(g) === 3 && rand(seed, k, 79) < 0.7) continue;
        const [px, pz] = at(f * 0.052, g * 0.047 + (rand(seed, k, 83) - 0.5) * 0.006);
        if (!free(px, pz)) continue;
        const y = this._height(px, pz);
        const turn = -a + (rand(seed, k, 87) < 0.5 ? Math.PI : 0);
        // Stoppelboden unter den Reihen grenzt das Feld klar ab
        this._add('box', id, px, y - 0.03, pz, 0.053, 0.033, 0.049, '#8c7138', -a);
        this._add('crop', id, px, y, pz, 0.038, 0.013 + rand(seed, k, 89) * 0.003, 0.056, CROPS[(f + 2) % 3], turn);
        this._nearOnly(() => {
          // Drei Büschel entlang der Saatreihe
          for (let n = -1; n <= 1; n++) {
            const shift = (rand(seed, k * 3 + n, 91) - 0.5) * 0.01;
            const x = px + shift * cos - n * 0.016 * sin;
            const z = pz + shift * sin + n * 0.016 * cos;
            this._add('wheat', id, x, this._height(x, z) + 0.005, z, 0.044, 0.032 + rand(seed, k + n, 95) * 0.008, 0.044,
              CROPS[(f + 2) % 3], rand(seed, k * 3 + n, 97) * 6.28);
          }
        });
      }
    }
    this._nearOnly(() => {
      for (let n = 0; n < 4; n++) {
        const [x, z] = at(-0.08 + n * 0.052, (n % 2 ? 0.188 : 0.2) * (seed % 2 ? 1 : -1));
        if (!free(x, z)) continue;
        const y = this._height(x, z) - 0.002;
        this._add('sheaf', id, x, y, z, 0.03, 0.046, 0.03, '#c39f4c', n);
        this._add('wheat', id, x, y + 0.034, z, 0.032, 0.022, 0.032, '#d2b260', n * 2);
      }
    });
  }

  /** Verhindert überlappende Parzellen (Winkelabstand zu früheren Kandidaten). */
  _usedAngle(seed, s, a, gates) {
    const start = rand(seed, 2, 23) * Math.PI * 2;
    for (let p = 0; p < s; p++) {
      const b = start + p * 2.39996;
      const blocked = gates.some((g) => {
        const ga = ((g + 0.5) / WALL_SIDES) * Math.PI * 2;
        return Math.abs(Math.atan2(Math.sin(b - ga), Math.cos(b - ga))) < 0.34;
      });
      if (!blocked && Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < 0.42) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ Häfen

  /** Sucht für jede Küstenstadt die echte Uferlinie (Höhenfeld trifft Wasserspiegel). */
  _findHarbors() {
    const grid = this._grid;
    const harbors = [];
    for (const city of this._cities) {
      const port = city.portId ? grid.getPort(city.portId) : null;
      const anchor = port || city;

      // Nächstes Meeres-Tile zum Anker
      let sea = null;
      let best = port ? 2 : 3.5;
      for (let dr = -4; dr <= 4; dr++) {
        for (let dc = -4; dc <= 4; dc++) {
          const col = anchor.col + dc;
          const row = anchor.row + dr;
          const d = Math.hypot(dc, dr);
          if (d < best && grid.isPassable(col, row, 'sea')) {
            best = d;
            sea = { col, row };
          }
        }
      }
      if (!sea) continue;

      // Mittlere Richtung zum Land
      let lx = 0;
      let lz = 0;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          if (!grid.isPassable(sea.col + dc, sea.row + dr, 'land')) continue;
          const d2 = dc * dc + dr * dr;
          lx += dc / d2;
          lz += dr / d2;
        }
      }
      const len = Math.hypot(lx, lz);
      if (len < 1e-6) continue;
      lx /= len;
      lz /= len;

      const s = grid.gridToWorld(sea.col, sea.row);
      let shore = this._march(s.x, s.z, lx, lz);
      if (!shore) continue;
      if (port?.harborStyle === 'cothon') shore = this._besidePort(shore, port, -lx, -lz);
      harbors.push({
        cityId: city.id,
        owner: port ? port.id : city.id,
        cothon: port?.harborStyle === 'cothon',
        punic: city.faction === 'carthage',
        x: shore.x,
        z: shore.z,
        // Richtung seewärts
        sx: -lx,
        sz: -lz,
      });
    }
    return harbors;
  }

  /** Versetzt den Kothon entlang der Küste, damit die angelegte Flotte frei daneben liegt. */
  _besidePort(shore, port, sx, sz) {
    for (let d = 1.2; d <= 2.6; d += 0.2) {
      for (const sign of [1, -1]) {
        const x = shore.x - sz * d * sign + sx * 0.8;
        const z = shore.z + sx * d * sign + sz * 0.8;
        const hit = this._march(x, z, -sx, -sz);
        if (!hit) continue;
        const cx = hit.x + sx * 0.94;
        const cz = hit.z + sz * 0.94;
        const clear =
          this._onWater(cx, cz) &&
          Math.hypot(cx - port.x, cz - port.z) > 1.35 &&
          Math.hypot(hit.x + sx * 0.26 - port.x, hit.z + sz * 0.26 - port.z) > 1.1 &&
          this._cities.every((c) => Math.hypot(cx - c.x, cz - c.z) > 1.3);
        if (clear) return hit;
      }
    }
    return shore;
  }

  _march(x, z, dx, dz) {
    for (let t = 0; t < 3; t += 0.04) {
      // Erst deutlich über dem wippenden Wasserspiegel gilt der Boden als Ufer
      const h = this._height(x + dx * t, z + dz * t);
      if (h > this._grid.waterSurfaceY + 0.09) return { x: x + dx * t, z: z + dz * t };
    }
    return null;
  }

  /** Kaihöhe: über dem Wasser und nie unter dem dahinterliegenden Strand. */
  _quayTop(h) {
    let top = this._grid.waterSurfaceY + 0.16;
    for (let o = -0.5; o <= 0.5; o += 0.1) {
      for (const inland of [0, 0.06, 0.12]) {
        const y = this._height(h.x - h.sz * o - h.sx * inland, h.z + h.sx * o - h.sz * inland);
        top = Math.max(top, Math.min(y + 0.025, this._grid.waterSurfaceY + 0.24));
      }
    }
    return top;
  }

  /** Baustoffe des Hafens nach Kultur der Stadt. */
  _harborStyle(h) {
    const city = this._cities.find((c) => c.id === h.cityId);
    const culture = h.punic ? 'punic' : city ? cultureOf(city) : 'etruscan';
    return HARBOR_STYLES[culture] || HARBOR_STYLES.etruscan;
  }

  /**
   * Gewachsener Kai: geschwungene, gestufte Mauer entlang der Uferlinie, deren Enden in den
   * Strand auslaufen, mit Deckplatten, Uferfelsen, Plankensteg, Leuchtfeuer, Weg und Booten.
   */
  _layoutQuay(h) {
    const id = h.owner;
    const style = this._harborStyle(h);
    const waterY = this._grid.waterSurfaceY;
    const tx = -h.sz;
    const tz = h.sx;
    const quayTop = this._quayTop(h);
    const low = waterY - SOCKET;
    const g = new HarborGeometry(h.x, h.z);
    const world = (a, o) => [h.x + tx * a + h.sx * o, h.z + tz * a + h.sz * o];
    const point = (a, o, y, c) => {
      const [x, z] = world(a, o);
      return { p: [x, y, z], c };
    };

    // Uferverlauf abtasten, damit die Mauer der Küste folgt
    const half = 0.62;
    const bends = [-half, -half / 2, 0, half / 2, half].map((a) => {
      const [x, z] = world(a, 0.45);
      const hit = this._march(x, z, -h.sx, -h.sz);
      const depth = hit ? (hit.x - h.x) * h.sx + (hit.z - h.z) * h.sz : 0;
      return Math.max(-0.12, Math.min(0.12, depth));
    });
    const front = (a) => {
      const f = Math.max(0, Math.min(3.999, (a / half + 1) * 2));
      const i = Math.floor(f);
      const t = (f - i) * (f - i) * (3 - 2 * (f - i));
      return bends[i] + (bends[i + 1] - bends[i]) * t + 0.075 - 0.19 * Math.pow(Math.abs(a / half), 4);
    };
    const taper = (a) => {
      const t = Math.max(0, Math.min(1, (Math.abs(a / half) - 0.66) / 0.34));
      return 1 - t * t * (3 - 2 * t);
    };
    const topAt = (a) => waterY + 0.035 + (quayTop - waterY - 0.035) * taper(a);
    const depthAt = (a) => 0.05 + 0.11 * taper(a);

    const rows = [];
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * 2 * half - half;
      const f = front(a);
      const top = topAt(a);
      const ledge = Math.min(waterY + 0.04, top - 0.012);
      const step = Math.min(waterY + 0.098, top - 0.012);
      const back = f - depthAt(a);
      const [gx, gz] = world(a, back - 0.07);
      const ground = Math.min(this._height(gx, gz), top + 0.05);
      const [ex, ez] = world(a, back - 0.17);
      rows.push([
        point(a, f + 0.1, low, style.wet),
        point(a, f + 0.082, ledge, style.ledge),
        point(a, f + 0.038, ledge + 0.003, style.wall),
        point(a, f + 0.032, step, style.cap),
        point(a, f + 0.004, step, style.wall),
        point(a, f, top - 0.012, style.cap),
        point(a, f - 0.035, top, style.pave),
        point(a, back, top - 0.002, style.sand),
        point(a, back - 0.07, Math.max(ground + 0.008, waterY + 0.012), style.sand),
        point(a, back - 0.17, Math.min(this._height(ex, ez), ground) - 0.02, style.sand),
      ]);
    }
    g.sweep(rows, 0.1);

    const along = (a) => {
      const slope = (front(a + 0.02) - front(a - 0.02)) / 0.04;
      return -Math.atan2(tz + h.sz * slope, tx + h.sx * slope);
    };
    const city = this._cities.find((c) => c.id === h.cityId);
    if (this._kit) {
      const beacon = BEACON_CITIES.has(h.cityId);
      const culture = h.punic ? 'punic' : city ? cultureOf(city) : 'etruscan';
      const big = h.cityId === 'rome' || h.cityId === 'tarentum';
      models.harbor(this, h, { culture, g, front, topAt, along, world, quayTop, half, city, beacon, big });
      this._harborBoats(h, world, front);
      return;
    }

    // Mauerwerk: versetzte Quaderlagen, Deckplatten und ein paar Pflastersteine
    const block = (a, o, y, w, height, d, color) => {
      const [x, z] = world(a, o);
      g.stone(x, y, z, w, height, d, along(a), color);
    };
    for (let a = -0.5; a <= 0.5; a += 0.058) {
      const top = topAt(a);
      block(a, front(a) - 0.012, top - 0.012, 0.055, 0.018, 0.04, style.cap);
      // Zwei Stufen: Fußquader am Wasser, darüber die zurückgesetzte Mauer
      if (top > waterY + 0.1) block(a + 0.029, front(a) + 0.024, waterY + 0.044, 0.053, 0.047, 0.028, style.wall);
      let row = 0;
      for (let y = waterY + 0.1; y + 0.02 < top - 0.01; y += 0.033, row++) {
        block(a + (row % 2) * 0.029, front(a) - 0.001, y, 0.053, 0.029, 0.026, style.wall);
      }
    }
    for (let i = 0; i < 26; i++) {
      const a = (jitter(i, 3) - 0.5) * 0.9;
      block(a, front(a) - 0.05 - jitter(i, 5) * 0.08, topAt(a) - 0.008, 0.04 + jitter(i, 9) * 0.02, 0.011, 0.035, style.pave);
    }
    // Poller
    for (const a of [-0.42, -0.22, -0.07, 0.11, 0.27]) {
      const [x, z] = world(a, front(a) - 0.022);
      const y = topAt(a);
      g.lathe(x, z, [[0.012, y, '#4a3826'], [0.01, y + 0.026, '#4a3826'], [0.015, y + 0.032, '#5d4a34'], [0.009, y + 0.04, '#5d4a34']], 7);
    }
    // Uferfelsen: dicht an den auslaufenden Enden, vereinzelt am Mauerfuß
    for (let i = 0; i < 46; i++) {
      const end = i < 34;
      const a = end
        ? (i % 2 ? 1 : -1) * (half - 0.11 + jitter(i, 11) * 0.22)
        : (jitter(i, 13) - 0.5) * 1.1;
      const o = front(Math.max(-half, Math.min(half, a))) + (end ? 0.09 - jitter(i, 17) * 0.19 : 0.085 + jitter(i, 17) * 0.035);
      const [x, z] = world(a, o);
      const r = 0.016 + jitter(i, 19) * jitter(i, 19) * (end ? 0.05 : 0.025);
      const y = Math.max(waterY - 0.006, Math.min(this._height(x, z), waterY + 0.1));
      g.rock(x, y, z, r, i % 3 ? style.rock : style.ledge);
      if (i % 4 === 0 && this._onWater(x, z)) {
        this._add('foam', id, x, waterY + 0.014, z, r * 2 + 0.12, 1, r * 2 + 0.12, '#ffffff', i, true);
        this._parts.foam[this._parts.foam.length - 1].phase = i;
      }
    }

    // Holzsteg: einzelne Planken auf runden Pfählen
    const o0 = front(0) - 0.01;
    const deck = waterY + 0.082;
    const plankRot = -Math.atan2(tz, tx);
    for (let k = 0; k < 14; k++) {
      const [x, z] = world((jitter(k, 23) - 0.5) * 0.007, o0 + 0.03 + k * 0.031);
      g.stone(x, deck + jitter(k, 29) * 0.003, z, 0.11 + jitter(k, 31) * 0.014, 0.014, 0.028, plankRot, '#8c6440');
    }
    for (let k = 0; k < 4; k++) {
      for (const side of [-0.052, 0.052]) {
        const [x, z] = world(side, o0 + 0.06 + k * 0.13);
        const top = deck + 0.024 + jitter(k, side * 100) * 0.018;
        g.lathe(x, z, [[0.012, low, '#3f2f20'], [0.012, top, '#5d4129'], [0.008, top + 0.007, '#6e5034']], 7);
      }
    }
    // Trittstufen zum Wasser
    for (let k = 0; k < 3; k++) {
      const [x, z] = world(-0.17, front(-0.17) + 0.05 + k * 0.024);
      g.stone(x, waterY - 0.02, z, 0.08, 0.085 - k * 0.022, 0.028, plankRot, style.cap);
    }

    // Amphoren und Ballen auf dem Kai
    for (let k = 0; k < 7; k++) {
      const a = -0.34 + (k % 4) * 0.043 + (k > 3 ? 0.021 : 0);
      const [x, z] = world(a, front(a) - (k > 3 ? 0.085 : 0.115));
      const y = topAt(a);
      g.lathe(x, z, [[0.006, y, '#8f4a26'], [0.021, y + 0.022, '#b9663a'], [0.019, y + 0.04, '#c4703f'], [0.007, y + 0.052, '#a9542c'], [0.009, y + 0.064, '#a9542c']], 8);
    }
    for (let k = 0; k < 4; k++) {
      const a = 0.16 + (k % 2) * 0.05 + (k > 1 ? 0.012 : 0);
      block(a, front(a) - 0.09 - (k > 1 ? 0.042 : 0), topAt(a), 0.044, 0.03, 0.035, k % 2 ? '#b59a6b' : '#93774e');
    }

    // Leuchtfeuer auf rundem Steinsockel
    const lightA = 0.43;
    const [lx, lz] = world(lightA, front(lightA) - 0.035);
    g.lathe(lx, lz, [
      [0.1, low, style.wet],
      [0.082, waterY + 0.05, style.wall],
      [0.074, quayTop + 0.012, style.cap],
      [0.058, quayTop + 0.026, style.tower],
      [0.048, quayTop + 0.038, style.tower],
      [0.035, quayTop + 0.135, style.accent],
      [0.052, quayTop + 0.145, style.accent],
      [0.049, quayTop + 0.163, '#3f3428'],
    ]);
    for (let i = 0; i < 9; i++) {
      const a = i * 0.7;
      g.stone(lx + Math.cos(a) * 0.078, quayTop - 0.012, lz + Math.sin(a) * 0.078, 0.042, 0.03, 0.028, -a + Math.PI / 2, style.wall);
    }
    this._add('cone', id, lx, quayTop + 0.162, lz, 0.05, 0.065, 0.05, '#ffb627');
    if (BEACON_CITIES.has(h.cityId)) this._effect('beacon', id, lx, quayTop + 0.2, lz);

    // Sandiger Weg vom Kai in Richtung Stadt (Rom hat bereits die Straße mit Brücke)
    if (city && !(h.cityId === 'rome' && this.road)) this._harborPath(g, h, city, world(0, front(0) - 0.15), quayTop);

    this._addHarborMesh(id, h, g);
    this._harborBoats(h, world, front);
  }

  /** 1–2 vor Anker liegende Boote, längs zum Steg. */
  _harborBoats(h, world, front) {
    const id = h.owner;
    const tx = -h.sz;
    const tz = h.sx;
    const [mx, mz] = world(0, front(0) - 0.03);
    const boats = h.cityId === 'syracuse' ? 1 : 2;
    for (let b = 0; b < boats; b++) {
      const side = b ? -0.21 : 0.21;
      const d = b ? 0.43 : 0.34;
      this._boat(id, mx + h.sx * d + tx * side, mz + h.sz * d + tz * side, h.sx, h.sz, h.punic, b * 2.1);
    }
  }

  /** Geschwungener Trampelpfad, der dem Gelände folgt und zur Stadt hin schmaler wird. */
  _harborPath(g, h, city, start, quayTop) {
    const [x0, z0] = start;
    const dist = Math.hypot(city.x - x0, city.z - z0);
    const reach = Math.min(0.9, Math.max(0, dist - 0.55));
    if (reach < 0.15) return;
    const bx = x0 - h.sx * reach * 0.5;
    const bz = z0 - h.sz * reach * 0.5;
    const ex = x0 + ((city.x - x0) / dist) * reach;
    const ez = z0 + ((city.z - z0) / dist) * reach;
    const rows = [];
    let px = x0;
    let pz = z0;
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const x = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * bx + t * t * ex;
      const z = (1 - t) * (1 - t) * z0 + 2 * (1 - t) * t * bz + t * t * ez;
      if (i > 0 && this._onWater(x, z)) break;
      const dx = i ? x - px : -h.sx;
      const dz = i ? z - pz : -h.sz;
      const len = Math.hypot(dx, dz) || 1;
      const width = (0.055 - 0.035 * t) * (0.85 + jitter(i, 41) * 0.3);
      rows.push(
        [-1, 0, 1].map((side) => {
          const qx = x - (dz / len) * width * side;
          const qz = z + (dx / len) * width * side;
          const lift = side ? 0.006 : 0.012;
          const y = this._height(qx, qz) + lift;
          return { p: [qx, i === 0 ? Math.max(y, quayTop - 0.006) : y, qz], c: '#b8a075' };
        })
      );
      px = x;
      pz = z;
    }
    if (rows.length > 1) g.sweep(rows, 0.1);
  }

  /** Meldet die fertige Hafen-Geometrie als eigenes Teil (Sichtbarkeit je Hafen wie alles andere). */
  _addHarborMesh(owner, h, builder) {
    const type = `quay:${owner}`;
    this._geometries[type] = builder.build();
    this._add(type, owner, h.x, 0, h.z, 1, 1, 1, '#ffffff', 0, true);
    this._parts[type][this._parts[type].length - 1].float = false;
  }

  _boat(id, x, z, dx, dz, punic, phase) {
    const y = this._grid.waterSurfaceY + 0.002;
    const rot = Math.atan2(dx, dz);
    const part = (type, along, lift, w, h, d, color, turn = 0) => {
      this._add(type, id, x + dx * along, y + lift, z + dz * along, w, h, d, color, rot + turn, true);
      this._parts[type][this._parts[type].length - 1].phase = phase;
    };
    part('hull', 0, -0.014, 0.14, 0.075, 0.4, '#6e4526');
    part('hull', 0, 0.026, 0.146, 0.022, 0.39, punic ? '#6e2c4a' : '#8c5a32');
    part('hull', 0, 0.022, 0.105, 0.022, 0.34, '#b3855a');
    part('cyl', 0.02, 0.03, 0.014, 0.21, 0.014, '#5d4129');
    part('cyl', 0.022, 0.225, 0.19, 0.011, 0.011, '#5d4129');
    part('sail', 0.028, 0.1, 0.17, 0.125, 0.04, punic ? '#8a3a6c' : '#efe4c8');
    part('sail', 0.031, 0.15, 0.172, 0.028, 0.041, punic ? '#e2b24a' : '#a52a22');
  }

  /** Karthagos Doppelhafen: rechteckiges Handelsbecken + runder Kriegshafen mit Admiralitätsinsel. */
  _layoutCothon(h) {
    const id = h.owner;
    const style = HARBOR_STYLES.punic;
    const waterY = this._grid.waterSurfaceY;
    const low = waterY - SOCKET;
    const top = waterY + 0.1;
    const tx = -h.sz;
    const tz = h.sx;
    const rot = -Math.atan2(tz, tx);
    const at = (side, out) => [h.x + tx * side + h.sx * out, h.z + tz * side + h.sz * out];
    const g = new HarborGeometry(h.x, h.z);

    const boats = () => {
      for (let b = 0; b < 2; b++) {
        const [x, z] = at(b ? -0.27 : 0.27, 0.94);
        this._boat(id, x, z, h.sx, h.sz, true, b * 2.6);
      }
      const [mx, mz] = at(0, 0.27);
      this._boat(id, mx, mz, tx, tz, true, 1.3);
    };
    if (this._kit) {
      models.cothon(this, h);
      const [x, z] = at(-0.31, 0.49);
      this._effect('beacon', id, x, top + 0.235, z);
      boats();
      return;
    }

    /** Steinmauer mit Fußstufe und runden Köpfen entlang eines Linienzugs. */
    const wall = (points, width) => {
      const normals = points.map((p, i) => {
        const a = points[Math.max(0, i - 1)];
        const b = points[Math.min(points.length - 1, i + 1)];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
      });
      g.sweep(
        points.map(([x, z], i) => {
          const [nx, nz] = normals[i];
          const p = (o, y, c) => ({ p: [x + nx * o, y, z + nz * o], c });
          const w = width / 2;
          return [
            p(-w - 0.022, low, style.wet),
            p(-w - 0.012, waterY + 0.035, style.ledge),
            p(-w, waterY + 0.04, style.wall),
            p(-w, top - 0.012, style.cap),
            p(-w * 0.6, top, style.pave),
            p(w * 0.6, top, style.cap),
            p(w, top - 0.012, style.wall),
            p(w, waterY + 0.04, style.ledge),
            p(w + 0.012, waterY + 0.035, style.wet),
            p(w + 0.022, low, style.wet),
          ];
        })
      );
      for (let i = 1; i < points.length; i++) {
        const [ax, az] = points[i - 1];
        const [bx, bz] = points[i];
        const length = Math.hypot(bx - ax, bz - az);
        const count = Math.max(1, Math.round(length / 0.06));
        for (let k = 0; k < count; k++) {
          const t = (k + 0.5) / count;
          for (const side of [-1, 1]) {
            const [nx, nz] = normals[i];
            g.stone(
              ax + (bx - ax) * t + nx * side * (width / 2 - 0.012), top - 0.008, az + (bz - az) * t + nz * side * (width / 2 - 0.012),
              (length / count) * 0.92, 0.016, 0.026, -Math.atan2(bz - az, bx - ax), style.cap
            );
          }
        }
      }
      for (const [x, z] of [points[0], points[points.length - 1]]) {
        g.lathe(x, z, [[width / 2 + 0.03, low, style.wet], [width / 2 + 0.012, waterY + 0.045, style.wall], [width / 2 + 0.006, top, style.cap], [width / 2 - 0.012, top + 0.008, style.cap]]);
      }
    };

    // Handelsbecken: eine Mauer mit gerundeten Ecken, vorne mit Einfahrt
    const basin = [];
    const corner = (cs, co, r, from) => {
      for (let i = 0; i <= 5; i++) {
        const a = from + (i / 5) * (Math.PI / 2);
        basin.push(at(cs + Math.cos(a) * r, co + Math.sin(a) * r));
      }
    };
    basin.push(at(-0.075, 0.49));
    corner(-0.22, 0.4, 0.09, Math.PI / 2);
    corner(-0.22, 0.12, 0.09, Math.PI);
    corner(0.22, 0.12, 0.09, Math.PI * 1.5);
    corner(0.22, 0.4, 0.09, 0);
    basin.push(at(0.075, 0.49));
    wall(basin, 0.075);

    for (let i = -2; i <= 2; i++) {
      const [x, z] = at(i * 0.11, 0.03);
      this._add('box', id, x, top, z, 0.08, 0.06, 0.055, '#e4ce9f', rot);
      this._add('gable', id, x, top + 0.06, z, 0.092, 0.03, 0.066, '#9e4a34', rot);
    }

    // Runder Kriegshafen mit Säulenhalle
    const [ox, oz] = at(0, 0.94);
    const back = Math.atan2(-h.sz, -h.sx);
    const gap = (Math.PI * 2 * 1.5) / 22;
    const arc = (radius, i, n) => {
      const a = back + gap + (i / n) * (Math.PI * 2 - gap * 2);
      return [ox + Math.cos(a) * radius, oz + Math.sin(a) * radius];
    };
    wall(Array.from({ length: 41 }, (_, i) => arc(0.44, i, 40)), 0.115);
    for (let i = 0; i <= 18; i++) {
      const [x, z] = arc(0.405, i, 18);
      this._add('cyl', id, x, top, z, 0.02, 0.08, 0.02, '#f2e6c8');
    }
    g.sweep(
      Array.from({ length: 41 }, (_, i) =>
        [[0.388, top + 0.08], [0.392, top + 0.089], [0.423, top + 0.102], [0.454, top + 0.089], [0.458, top + 0.08]].map(([r, y]) => {
          const [x, z] = arc(r, i, 40);
          return { p: [x, y, z], c: '#7d3b52' };
        })
      ),
      0.16
    );
    g.lathe(ox, oz, [
      [0.19, low, style.wet],
      [0.165, waterY + 0.04, style.ledge],
      [0.15, waterY + 0.045, style.wall],
      [0.145, top - 0.012, style.cap],
      [0.125, top, style.pave],
    ], 20);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      g.stone(ox + Math.cos(a) * 0.137, top - 0.01, oz + Math.sin(a) * 0.137, 0.048, 0.018, 0.026, -a + Math.PI / 2, style.cap);
    }
    this._add('cyl', id, ox, top, oz, 0.14, 0.09, 0.14, '#e4ce9f');
    this._add('cyl', id, ox, top + 0.09, oz, 0.17, 0.015, 0.17, '#6e2c4a');
    this._add('dome', id, ox, top + 0.105, oz, 0.11, 0.055, 0.11, '#e2b24a');

    // Leuchtturm an der Hafeneinfahrt
    const [lx, lz] = at(-0.31, 0.49);
    g.lathe(lx, lz, [
      [0.095, low, style.wet],
      [0.072, waterY + 0.05, style.wall],
      [0.066, top + 0.012, style.cap],
      [0.052, top + 0.025, style.tower],
      [0.038, top + 0.165, style.accent],
      [0.056, top + 0.175, style.accent],
      [0.052, top + 0.19, '#3f3428'],
    ]);
    this._add('cone', id, lx, top + 0.189, lz, 0.05, 0.06, 0.05, '#ffb627');
    this._effect('beacon', id, lx, top + 0.235, lz);

    // Felsen rund um die Außenkante nehmen der Anlage die harte Linie
    for (let i = 0; i < 30; i++) {
      const [x, z] = i < 20 ? arc(0.515 + jitter(i, 51) * 0.035, jitter(i, 53) * 20, 20) : at((i % 2 ? 1 : -1) * (0.36 + jitter(i, 55) * 0.04), jitter(i, 57) * 0.5);
      g.rock(x, Math.max(waterY - 0.004, Math.min(this._height(x, z), waterY + 0.08)), z, 0.016 + jitter(i, 59) * 0.03, style.rock);
    }
    this._addHarborMesh(id, h, g);
    boats();
  }

  // ------------------------------------------------------------------ Meshes

  /** @param {boolean} enabled Sonnenschatten für die schaukelnden Deko-Boote. */
  setFloatingShadows(enabled) {
    this._floatingShadows = enabled;
    for (const mesh of this._meshes) if (mesh.userData.floating) mesh.castShadow = enabled;
  }

  _buildMeshes() {
    this._floating = [];
    const color = new THREE.Color();

    // Schaukelnde Teile (Deko-Boote) bekommen eigene Netze ohne Sonnenschatten: sonst
    // würde die ganze Schattenkarte in jedem Bild neu gezeichnet.
    const groups = Object.keys(this._geometries).flatMap((type) => [[type, false], [type, true]]);
    for (const [type, floating] of groups) {
      const list = this._parts[type]?.filter((part) => Boolean(part.float) === floating);
      if (!list || list.length === 0) continue;
      const mesh = new THREE.InstancedMesh(
        this._geometries[type],
        type === 'cypress' || type === 'olive' ? this._foliageMaterial : type.startsWith('quay:') ? this._quayMaterial : type === 'foam' ? this._foamMaterial : type === 'crop' ? this._cropMaterial : type === 'gable' || type === 'pyramid' ? this._roofMaterial : type === 'cyl' ? this._marbleMaterial : this._material,
        list.length
      );
      mesh.name = `CityEnsemble_${type.replace(':', '_')}${floating ? '_float' : ''}`;
      mesh.userData.floating = floating;
      mesh.castShadow = (!floating || this._floatingShadows) && type !== 'foam' && type !== 'crop';
      mesh.receiveShadow = type !== 'foam' && type !== 'cypress' && type !== 'olive';

      // Je Stadt ein zusammenhängender Block, damit der Culler ganze Städte weglassen kann
      const matrices = new Float32Array(list.length * 16);
      const colors = new Float32Array(list.length * 3);
      const ranges = [];
      for (let index = 0; index < list.length; index++) {
        const part = list[index];
        const key = `o:${part.owner}`;
        const last = ranges[ranges.length - 1];
        if (last && last.key === key) last.length++;
        else ranges.push({ key, start: index, length: 1 });
        part.matrix.toArray(matrices, index * 16);
        color.set(part.color).toArray(colors, index * 3);
        mesh.setMatrixAt(index, part.matrix);
        mesh.setColorAt(index, color);
      }
      const entry = this._culler.add(mesh, ranges, matrices, colors);
      for (let index = 0, r = 0; index < list.length; index++) {
        const part = list[index];
        if (!part.float) continue;
        entry.moving = true;
        while (index >= entry.ranges[r].start + entry.ranges[r].length) r++;
        const item = { entry, range: entry.ranges[r], index, matrix: part.matrix };
        this._floating.push({ owner: part.owner, item, phase: part.phase });
      }
      this._scene.add(mesh);
      this._meshes.push(mesh);
    }
    this._parts = null;
  }
}
