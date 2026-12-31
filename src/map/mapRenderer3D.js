// @ts-check

import { TEST_AUS } from '../core/testSchalter.js';
import { northern } from '../data/northernRealms.js';
import * as THREE from '../../vendor/three/three.module.min.js';
import { TERRAIN_ID, TERRAIN_META } from './terrainTypes.js';
import { ALPINE_MAX_Z, AlpineRelief } from './alpineRelief.js';
import { LandRelief, dryness, smooth, warmShift } from './landRelief.js';
import { createPassRoads } from './passRoads.js';
import { CityEnsembleRenderer, CITY_CLEAR_RADIUS } from './cityEnsembleRenderer.js';
import { CityEffects } from './cityEffects.js';
import { applyWind } from './windCloth.js';
import { createRubbleGeometry, createScorchGeometry } from './ruins.js';
import { RiverRenderer } from './riverRenderer.js';
import { RiverTerrain, shoreNoise, smoothstep, TerrainSurface } from './riverTerrain.js';
import { TerritoryBorderRenderer } from './territoryBorderRenderer.js';
import { createPbrSet, createCloudTexture } from './pbrTextureFactory.js';
import { applySurfaceShading } from './surfaceShading.js';
import { createSeaDepthTexture, createSeaMesh, injectSeaShader } from './seaShading.js';
import { createTable } from './tableRenderer.js';
import { createDioramaFrame, createDioramaWall } from './dioramaPlinth.js';
import { createSkyEnvironment } from './skyEnvironment.js';
import { TabletopPost } from './tabletopPost.js';
import { addFlora } from './floraModels.js';
import { FloraLod } from './floraLod.js';
import { loadRockModels } from './rockModels.js';
import { useBlenderCities } from './cityBlenderModels.js';
import { useFoliage } from './foliageTexture.js';
import { GroundTextures } from './groundTextures.js';
import { DetailLod } from './detailLod.js';
import { applyRockDetail } from './rockDetail.js';
import { carveCove, coveGroundColor, coveLocalToWorld, createPirateCove, isInCove } from './pirateCove.js';
import { createTerrainTiles } from './terrainTiles.js';
import { KnownGround } from './knownGround.js';
import { TILE, ViewCuller } from './viewCulling.js';
import { isAqueductResearched } from '../gameplay/researchModule.js';
import { ShadowCache } from './shadowCache.js';
import { ShaderWarmer } from './shaderWarmer.js';
import { BounceLight } from './bounceLight.js';
import { LeafGlow } from './leafGlow.js';
import { ValleyHaze } from './valleyHaze.js';
import { GIZA, GREEK_SITES, isDesertAt, nileGreen } from './italyGeography.js';
import { createGreekMonumentGeometry, nearGreekMonument } from './greekMonuments.js';
import { createEgyptMonumentGeometry, nearEgyptMonument } from './egyptMonuments.js';
import { LandCover } from './landCover.js';
import { applyPaintedGround, createSoftColors, refineShoreline, refineTerrain, softenNormals } from './terrainPainting.js';

/** Kompakte Fraktions-Farben für Stadt-Banner & Ortsnamen-Labels */
const CITY_FACTION_PALETTE = Object.freeze({
  rome: Object.freeze({ banner: '#b91c1c', border: '#e5a93c' }),
  etruscans: Object.freeze({ banner: '#c98a2e', border: '#e0a952' }),
  samnites: Object.freeze({ banner: '#4d7c52', border: '#7eb683' }),
  magna_graecia: Object.freeze({ banner: '#3b74a6', border: '#6ba8db' }),
  carthage: Object.freeze({ banner: '#7e2262', border: '#c062a6' }),
  macedon: Object.freeze({ banner: '#5a3f9a', border: '#9c84d8' }),
  hellas: Object.freeze({ banner: '#2f8f8a', border: '#6fcac4' }),
  egypt: Object.freeze({ banner: '#a8861c', border: '#ecc95a' }),
  seleucids: Object.freeze({ banner: '#a8452c', border: '#e58a68' }),
  gauls: Object.freeze({ banner: '#6f8a1e', border: '#b4d055' }),
  celtiberians: Object.freeze({ banner: '#8a5a2e', border: '#cf9a62' }),
  iberians: Object.freeze({ banner: '#46549a', border: '#8f9ee6' }),
  lusitanians: Object.freeze({ banner: '#a8436a', border: '#ea8fb0' }),
  ...northern((r) => Object.freeze({ banner: r.color, border: r.light })),
  barbarians: Object.freeze({ banner: '#6b645c', border: '#a8a29e' }),
  neutral: Object.freeze({ banner: '#788496', border: '#cbd5e1' }),
});

/**
 * Deterministischer Pseudo-Zufallswert [0..1] für reproduzierbare Low-Poly-Details.
 */
function seededRand(a, b, seed = 1) {
  let n = Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/** Kantenlängen, ab denen das Gelände an der Wasserlinie bzw. in Bett und Böschung geteilt wird. */
const SHORE_EDGE = 0.17;
const BANK_EDGE = 0.55;

/**
 * Civ-6-inspirierter Low-Poly-3D-Diorama-Renderer.
 *
 * Konsumiert ausschließlich die 2D-Logikdaten aus MapGrid und erzeugt daraus:
 * - Prozedurales, organisch facettiertes Low-Poly-Gelände in kräftigen mediterranen Farben
 * - Plastische Gebirgszüge (Alpen, Apennin, Ätna) mit Schneegipfeln als klare Engpässe
 * - Mediterrane Zypressen- & Pinienhaine (InstancedMesh)
 * - Animiertes, türkis-saphirfarbenes Mittelmeer
 * - Diorama-Sockel (Holz-/Kalksteinrahmen) + zuschaltbares 2D-Logik-Overlay
 */
export class MapRenderer3D {
  /**
   * @param {object} params
   * @param {HTMLCanvasElement} params.canvas
   * @param {import('./mapGrid.js').MapGrid} params.mapGrid
   * @param {any} [params.gameState=null]
   */
  constructor({ canvas, mapGrid, gameState = null }) {
    this._canvas = canvas;
    this._mapGrid = mapGrid;
    this._gameState = gameState;

    this._renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      // Gebietsgrenzen werden hinter Uferfelsen ausgespart
      stencil: true,
      powerPreference: 'high-performance',
    });
    this._renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this._renderer.shadowMap.enabled = true;
    this._renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this._renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this._renderer.toneMappingExposure = 1.08;
    this._renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Zähler umfassen den ganzen Frame (Schatten, Szene, Post-Processing)
    this._renderer.info.autoReset = false;
    this._post = new TabletopPost(this._renderer);
    this._pbr = {
      walnut: createPbrSet('walnut', this._renderer),
      brass: createPbrSet('brass', this._renderer),
    };
    /** Wolkenschatten; der Versatz wächst ausschließlich über gameDeltaTime. */
    this._clouds = {
      uCloudMap: { value: createCloudTexture() },
      uCloudOffset: { value: new THREE.Vector2() },
    };

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#1d120b');
    this.scene.fog = new THREE.FogExp2('#5a4634', 0.0012);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.5, 620);

    this._raycaster = new THREE.Raycaster();
    this._pickPoint = new THREE.Vector3();
    this._frustum = new THREE.Frustum();
    this._viewProjection = new THREE.Matrix4();
    this._pointerNdc = new THREE.Vector2();
    this._waterSimTime = 0;
    this._waterOffset = 0;
    /** Simulationszeit & Tidenhub für alle Wasser-Shader. */
    this._seaTime = { value: 0 };
    this._seaTide = { value: 0 };

    /** @type {THREE.Mesh | null} */
    this._terrainMaterial = null;
    /** @type {THREE.Mesh | null} */
    this._waterMesh = null;
    /** @type {THREE.Group | null} */
    this._logicOverlayGroup = null;
    /** @type {THREE.Mesh | null} */
    this._hoverCursor = null;

    this._logicOverlayVisible = false;
    this._lastRenderStats = { drawCalls: 0, triangles: 0 };
    /** @type {Array<{ material: THREE.Material, mode: 'terrain' | 'water' | 'river' | 'prop' | 'skirt' }>} */
    this._fogMaterialTargets = [];
    /** @type {Array<{ id: string, group: THREE.Group, col: number, row: number, baseY: number, isSea: boolean }>} */
    this._poiLandmarks = [];
    /** @type {Map<string, { romanBannerGroup: THREE.Group, razedGroup: THREE.Group }>} */
    this._cityStatusMarkers = new Map();
    /** @type {Map<string, { group: THREE.Group, bannerMesh: THREE.Mesh | null, labelSprite: THREE.Sprite | null, labelY: number, labelScale: [number, number], fontSize: number, renderedFaction: string }>} */
    this._cityVisuals = new Map();
    this._mapLabels = [];
    /** @type {Map<string, THREE.MeshStandardMaterial>} */
    this._cityBannerMaterials = new Map();
    /** Wiederverwendbarer Projektionsvektor (Zero-GC) */
    this._scratchProj = new THREE.Vector3();
    /** @type {RiverRenderer | null} */
    this._riverRenderer = null;
    /** @type {TerritoryBorderRenderer | null} */
    this._territoryBorderRenderer = null;
  }

  /**
   * Baut die Karte in Schritten auf. Jedes `yield [Prozent, Text]` steht vor der Arbeit,
   * die es beschreibt, damit der Ladebildschirm dazwischen zeichnen kann.
   * @returns {Generator<[number, string], void, void>}
   */
  *build() {
    yield [2, 'Himmel und Kartentisch werden aufgestellt …'];
    this._setupLighting();
    this._buildDioramaPlinth();
    yield* this._buildTerrainMesh();
    yield [63, 'Meer und Flüsse werden gefüllt …'];
    this._buildDioramaSkirts();
    this._buildWaterMesh();
    this._buildRivers();
    /** @type {import('../fog/fogRenderer.js').FogRenderer | null} */
    this._fog = null;
    this._fogRevision = -1;
    /** @type {Map<string, boolean>} */
    this._knownTiles = new Map();
    this._isKeyShown = (key) => (key.startsWith('t') ? this._isTileKnown(key) : this._cityEnsembles.isKeyShown(key));
    this._culler = new ViewCuller(this._mapGrid.waterSurfaceY);
    yield [64, 'Städte und Straßen werden gebaut …'];
    this._cityEnsembles = new CityEnsembleRenderer({
      culler: this._culler,
      scene: this.scene,
      mapGrid: this._mapGrid,
      surface: this._surface,
      riverTerrain: this._riverTerrain,
      seaTime: this._seaTime,
      foliage: this._getFloraMaterial(),
    });
    this._isCityRevealed = (city) =>
      this._fogOff || !this._fogView || this._fogView.isTileExplored('rome', city.col, city.row);
    this._cityEffects = new CityEffects(this.scene, this._cityEnsembles, this._mapGrid.getAllCities(), (x, z) =>
      this._surfaceHeight(x, z)
    );
    yield [69, 'Wälder und Wiesen werden gepflanzt …'];
    this._buildMediterraneanTrees();
    this._buildMediterraneanGrasses();
    this._buildNorthAfricaPalms();
    this._buildDesertStones();
    this._buildEgyptMonuments();
    this._buildGreekMonuments();
    yield [75, 'Häfen, Felsen und Grenzen werden gesetzt …'];
    this._buildPassRoads();
    this._buildRomaMarker();
    this._buildCitiesAndPorts();
    this._buildRegionalFlora();
    this._buildOutcrops();
    this._buildSecondaryPoiMarkers();
    this._buildCityConquestStatusMarkers();
    this._territoryBorderRenderer = new TerritoryBorderRenderer({
      mapGrid: this._mapGrid,
      scene: this.scene,
      surfaceHeight: (x, z) => this._surfaceHeight(x, z),
    });
    this._buildLogicOverlay();
    this._buildHoverCursor();
    yield [79, 'Licht und Dunst werden berechnet …'];
    this._buildDetailLod();
    this._bounce = new BounceLight({ mapGrid: this._mapGrid, scene: this.scene });
    this._leafGlow = new LeafGlow(this._sunDirection);
    this._haze = new ValleyHaze({
      mapGrid: this._mapGrid,
      surfaceHeight: (x, z) => this._surfaceHeight(x, z),
      roadDistance: (x, z) => this._relief.roadDistance(x, z),
      sunDirection: this._sunDirection,
      time: this._seaTime,
    });
    this._registerCulling();
    this._shadows = new ShadowCache({ renderer: this._renderer, scene: this.scene, sun: this._sun, culler: this._culler });
    this._ground = new KnownGround();
    const bounds = new THREE.Box3();
    const tiles = /** @type {THREE.Mesh[]} */ ([...this._terrainTiles.children]);
    for (const tile of tiles) bounds.union(/** @type {THREE.Box3} */ (tile.geometry.boundingBox));
    for (const tile of tiles) this._ground.add(tile, { plates: bounds });
    this._ground.add(/** @type {THREE.Mesh} */ (this._waterMesh));
    if (this._riverRenderer?.mesh) this._ground.add(this._riverRenderer.mesh);
    const roads = this.scene.getObjectByName('PassRoads');
    if (roads) this._ground.add(/** @type {THREE.Mesh} */ (roads));
    this._warmer = new ShaderWarmer(this._renderer, this.scene);
    // Die Matrizen frischt der ShadowCache vor jedem Bild auf; three.js muss es nicht noch einmal tun
    this.scene.matrixWorldAutoUpdate = false;
    if (useBlenderCities) this._loadRocks();

    this.resize();
  }

  /** Tauscht die runden Steine gegen die Blender-Felsen; scheitert das Laden, bleiben sie. */
  async _loadRocks() {
    try {
      await loadRockModels();
    } catch (error) {
      console.error('Blender-Felsen nicht ladbar, alte Steine bleiben:', error);
      return;
    }
    this._floraLod.refreshStones();
    this._details.refreshStones();
    this._pirateCove?.refreshStones();
    this.scene.getObjectByName('PassStations')?.userData.refreshStones();
    this._shadows.invalidate();
  }

  /** Alle festen InstancedMeshes (Pflanzen, Steine, Gipfel) beim Kachel-Culling anmelden. */
  /** Nebel-Kachel („t<x>,<z>“) schon entdeckt? Je Nebelstand einmal gerechnet. */
  _isTileKnown(key) {
    let known = this._knownTiles.get(key);
    if (known === undefined) {
      const [x, z] = key.slice(1).split(',').map(Number);
      known = !this._fog || this._fog.isAreaKnown(x * TILE, z * TILE, (x + 1) * TILE, (z + 1) * TILE);
      this._knownTiles.set(key, known);
    }
    return known;
  }

  _registerCulling() {
    for (const child of this.scene.children) {
      const mesh = /** @type {THREE.InstancedMesh} */ (child);
      if (mesh.isInstancedMesh && (mesh.userData.flora || mesh.userData.tiled)) this._culler.addTiled(mesh);
    }
  }

  _setupLighting() {
    // IBL: Schattenseiten erhalten Himmelsblau von oben und warmen Bounce von unten
    this.scene.environment = createSkyEnvironment(this._renderer);
    this.scene.environmentIntensity = 0.34;

    const hemi = new THREE.HemisphereLight('#bfdcf8', '#a08660', 0.58);
    hemi.position.set(0, 80, 0);
    this.scene.add(hemi);

    // Warme Nachmittagssonne von oben links (West-Nordwest), 34° Elevation
    const sun = new THREE.DirectionalLight('#ffdfa8', 2.35);
    const elevation = THREE.MathUtils.degToRad(34);
    const horizontal = Math.cos(elevation) * 110;
    sun.position.set(-0.91 * horizontal, Math.sin(elevation) * 110, -0.41 * horizontal);
    sun.castShadow = true;
    this._sun = sun;
    // Die große Karte braucht mehr Schattenpunkte; schwache Grafikchips (z. B. Raspberry Pi) bleiben bei 2048
    const shadowSize = this._renderer.capabilities.maxTextureSize >= 16384 ? 4096 : 2048;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    sun.shadow.bias = -0.00035;
    sun.shadow.normalBias = 0.022;
    this._sunDirection = sun.position.clone().normalize();
    // Die Kartenmitte liegt nicht im Nullpunkt: Sonne und Ziel wandern gemeinsam, die Richtung bleibt
    const { centerX, centerZ } = this._mapGrid;
    sun.target.position.set(centerX, 0, centerZ);
    sun.position.addScaledVector(this._sunDirection, 130).add(sun.target.position);
    this._fitShadowFrustum(sun);
    this.scene.add(sun, sun.target);

    // Kühles Gegenlicht aus Südosten, damit Schattenseiten luftig statt schwarz wirken
    const rim = new THREE.DirectionalLight('#b4d4f8', 0.34);
    rim.position.set(52, 45, 58);
    this.scene.add(rim);
  }

  /** Legt das Schatten-Frustum eng um das Diorama (gemessen im Lichtraum). */
  _fitShadowFrustum(sun) {
    const halfX = this._mapGrid.worldWidth * 0.5 + 1.8;
    const halfZ = this._mapGrid.worldHeight * 0.5 + 1.8;
    const toLight = new THREE.Matrix4()
      .lookAt(sun.position, sun.target.position, sun.up)
      .setPosition(sun.position)
      .invert();
    const box = new THREE.Box3();
    const corner = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      corner.set(this._mapGrid.centerX + (i & 1 ? halfX : -halfX), i & 2 ? 8 : -3.1, this._mapGrid.centerZ + (i & 4 ? halfZ : -halfZ));
      box.expandByPoint(corner.applyMatrix4(toLight));
    }
    const cam = sun.shadow.camera;
    cam.left = box.min.x;
    cam.right = box.max.x;
    cam.bottom = box.min.y;
    cam.top = box.max.y;
    cam.near = Math.max(0.5, -box.max.z - 2);
    cam.far = -box.min.z + 2;
    cam.updateProjectionMatrix();
  }

  _buildDioramaPlinth() {
    this.scene.add(createDioramaFrame({ grid: this._mapGrid, walnut: this._pbr.walnut, brass: this._pbr.brass }));
    this.scene.add(createTable(this._mapGrid));
  }

  *_buildTerrainMesh() {
    const grid = this._mapGrid;
    yield [3, 'Gebirge und Flusstäler werden vermessen …'];
    this._buildRelief();
    const cols = grid.cols;
    const rows = grid.rows;

    const segX = cols;
    const segZ = rows;
    const plane = new THREE.PlaneGeometry(grid.worldWidth, grid.worldHeight, segX, segZ);
    plane.rotateX(-Math.PI / 2).translate(grid.centerX, 0, grid.centerZ);

    const pos = plane.attributes.position;
    const vCount = pos.count;

    // 1) Vertices anhand der 2D-Logik-Höhendaten anheben + dezenter organischer Low-Poly-Jitter
    for (let i = 0; i < vCount; i++) {
      const ix = i % (segX + 1);
      const iz = Math.floor(i / (segX + 1));

      let vx = pos.getX(i);
      let vz = pos.getZ(i);

      const isBorder = ix === 0 || ix === segX || iz === 0 || iz === segZ;
      if (!isBorder) {
        vx += (seededRand(ix, iz, 11) - 0.5) * 0.42;
        vz += (seededRand(ix, iz, 23) - 0.5) * 0.42;
      }

      // Höhe wie MapGrid.getTerrainHeight(x, z); nur die Piratenbucht ist sichtbar eingekerbt
      const finalY = carveCove(grid.getPoi('pirateCove'), ix, iz, grid.getVertexElevation(ix, iz, grid.reliefElevation),
        (i, j) => grid.getVertexElevation(i, j, grid.reliefElevation));
      pos.setXYZ(i, vx, finalY, vz);
    }

    // 2) Nicht-indiziertes Mesh: je Facette eine Grundfarbe, die gleich weich verwischt wird
    const faceted = plane.toNonIndexed();
    plane.dispose();
    faceted.computeVertexNormals();

    const fPos = faceted.attributes.position;
    const fNorm = faceted.attributes.normal;
    const colors = new Float32Array(fPos.count * 3);
    const color = new THREE.Color();
    const rgb = [0, 0, 0];
    // Meer und Wüste; das übrige Land färbt das Landschaftsschema
    const cDeepSeaBed = new THREE.Color('#174c6e');
    const cShallowSand = new THREE.Color('#2d829e');
    // Nordafrika / Karthago Palette (gemäß Referenzbildern: warme Terrakotta-Ebene, helle Dünen, Sandsteinklippen, Oasen)
    const cDesertCoast = new THREE.Color('#e6cc93');
    const cDesertPlainWarm = new THREE.Color('#cc8452');
    const cDesertPlainOchre = new THREE.Color('#dba66b');
    const cDuneLight = new THREE.Color('#ead7ad');
    const cDuneMid = new THREE.Color('#ddbe86');
    const cDuneShadow = new THREE.Color('#c5985b');
    const cSteepCliff = new THREE.Color('#b05e39');
    const cSteepCliffDark = new THREE.Color('#8c4629');
    const cOasisGreen = new THREE.Color('#52893e');
    const cOasisLush = new THREE.Color('#7ca34b');

    for (let i = 0; i < fPos.count; i += 3) {
      const cx = (fPos.getX(i) + fPos.getX(i + 1) + fPos.getX(i + 2)) / 3;
      const cy = (fPos.getY(i) + fPos.getY(i + 1) + fPos.getY(i + 2)) / 3;
      const cz = (fPos.getZ(i) + fPos.getZ(i + 1) + fPos.getZ(i + 2)) / 3;
      const ny = (fNorm.getY(i) + fNorm.getY(i + 1) + fNorm.getY(i + 2)) / 3;

      const cell = grid.getCellAtWorld(cx, cz);
      const tid = cell ? cell.terrainId : TERRAIN_ID.DEEP_SEA;
      const coastDist = cell ? cell.coastDistance : -5;
      const moisture = cell ? cell.moisture : 0.5;
      const shadeJitter = (seededRand(Math.round(cx * 3), Math.round(cz * 3), 71) - 0.5) * 0.06;

      if (cy < 0.08 || tid === TERRAIN_ID.DEEP_SEA || tid === TERRAIN_ID.COASTAL_SEA) {
        const shallowT = Math.max(0, Math.min(1, 1 + cy / 1.8));
        color.copy(cDeepSeaBed).lerp(cShallowSand, shallowT * 0.85);
      } else if (tid === TERRAIN_ID.STEEP_DUNES) {
        // Warme ocker-rötliche Sandsteinklippen & Steildünen (ohne Alpen-Schnee)
        const cliffH = Math.max(0, Math.min(1, (cy - 1.45) / 1.3));
        color.copy(cSteepCliff).lerp(cSteepCliffDark, ny < 0.82 ? 0.55 : cliffH * 0.35);
        if (ny > 0.88 && cy > 2.05) {
          color.lerp(cDuneMid, 0.38);
        }
      } else if (tid === TERRAIN_ID.DUNES) {
        // Sanfte geschwungene beige-goldene Sanddünen mit Licht-/Schattenseite
        const crestT = Math.max(0, Math.min(1, (cy - 0.72) / 1.15));
        color.copy(cDuneMid).lerp(cDuneLight, crestT * 0.72);
        if (ny < 0.9) {
          color.lerp(cDuneShadow, Math.min(0.55, (0.9 - ny) * 2.4));
        }
      } else if (tid === TERRAIN_ID.OASIS) {
        // Grüne Oasen- & Olivenstreifen in Nordafrika
        color.copy(cOasisGreen).lerp(cOasisLush, 0.28 + moisture * 0.45);
        if (coastDist < 1.2) {
          color.lerp(cDesertCoast, 0.35);
        }
      } else if (tid === TERRAIN_ID.DESERT_PLAINS) {
        // Warme rötliche Terrakotta-/Ocker-Küstenebene (wie Referenzbild 4)
        if (coastDist < 1.05 && cy < 0.75) {
          color.copy(cDesertCoast).lerp(cDesertPlainOchre, Math.max(0, (cy - 0.25) / 0.45));
        } else {
          const dryT = Math.max(0, Math.min(1, (cy - 0.5) / 0.95));
          color.copy(cDesertPlainWarm).lerp(cDesertPlainOchre, 0.32 + dryT * 0.52);
          if (ny < 0.82) {
            color.lerp(cSteepCliff, Math.min(0.45, (0.82 - ny) * 1.8));
          }
        }
      } else {
        // Übriges Land: Farbe aus dem Landschaftsschema (landCover.js)
        color.setRGB(...this._landCover.color(cx, cz, rgb));
      }

      // Meer und Wüste mit leichter Unruhe je Facette
      if (cy < 0.08 || isDesertAt(cx, cz)) color.offsetHSL(0, 0.03, shadeJitter);

      for (let k = 0; k < 3; k++) {
        colors[(i + k) * 3] = color.r;
        colors[(i + k) * 3 + 1] = color.g;
        colors[(i + k) * 3 + 2] = color.b;
      }
    }

    const geometry = yield* this._shapeTerrain(fPos.array, colors);
    faceted.dispose();
    this._surface = new TerrainSurface(geometry.attributes.position.array, grid);

    yield [50, 'Gelände wird geglättet …'];
    this._seaDepth = createSeaDepthTexture(geometry.attributes.position.array, grid, this._riverTerrain);
    softenNormals(geometry);
    this._groundColors = this._indexGroundColors(geometry);

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.93,
      metalness: 0.0,
    });
    this._fogMaterialTargets.push({ material: terrainMat, mode: 'terrain' });

    this._terrainMaterial = terrainMat;
    this._terrainTiles = createTerrainTiles(geometry, terrainMat, grid);
    this.scene.add(this._terrainTiles);
    geometry.dispose();
  }

  /** Echtes Gebirge (Daten), darauf die Flusstäler; alles nur Darstellung. */
  _buildRelief() {
    const grid = this._mapGrid;
    this._landRelief = new LandRelief(grid);
    this._relief = new AlpineRelief(grid, this._landRelief);
    const natural = (x, z) => {
      const y = this._reliefHeight(x, z);
      return this._relief.height(x, z, this._landRelief.height(x, z, y));
    };
    // An den Pässen und Städten schneidet kein Tal ein
    this._riverTerrain = new RiverTerrain(grid, natural, (x, z) =>
      smooth(0.7, 2.2, this._relief.roadDistance(x, z)));
    this._landCover = new LandCover(grid, this._landRelief, this._riverTerrain);
    this._landUniforms = {
      uLand: { value: this._landCover.createTexture() },
      uLandMap: { value: new THREE.Vector4(grid.originX, grid.originZ, 1 / grid.worldWidth, 1 / grid.worldHeight) },
    };
  }

  /** Wie MapGrid.getTerrainHeight, aber ohne die Flussbetten der 2D-Karte. */
  _reliefHeight(x, z) {
    const g = this._mapGrid;
    const u = Math.max(0, Math.min(g.cols - 0.001, x + g.originX));
    const v = Math.max(0, Math.min(g.rows - 0.001, z + g.originZ));
    const c = Math.floor(u);
    const r = Math.floor(v);
    const h = (i, j) => g.getVertexElevation(i, j, g.reliefElevation);
    const top = h(c, r) + (h(c + 1, r) - h(c, r)) * (u - c);
    const bottom = h(c, r + 1) + (h(c + 1, r + 1) - h(c, r + 1)) * (u - c);
    return Math.max(g.waterSurfaceY, top + (bottom - top) * (v - r));
  }

  /**
   * Hebt das Land auf die echten Höhen; nur der Ätna bekommt dabei seine eigene Farbe.
   * @param {number[]} positions
   * @param {Float32Array} colors
   */
  _raiseLand(positions, colors) {
    const land = this._landRelief;
    const basalt = new THREE.Color('#5c5148');
    const ash = new THREE.Color('#8d847c');
    const color = new THREE.Color();
    const ground = new THREE.Color();
    const rgb = [0, 0, 0];
    const seen = new Map();
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i];
      const z = positions[i + 2];
      const before = positions[i + 1];
      const key = Math.round(x * 100) * 100000 + Math.round(z * 100);
      let y = seen.get(key);
      if (y === undefined) {
        y = land.height(x, z, positions[i + 1]);
        seen.set(key, y);
      }
      const cone = y > 0.12 ? land.etna(x, z) : 0;
      positions[i + 1] = y;
      // Gehobener Uferstreifen: Sand und Gras statt der Farbe des Meeresbodens
      const lifted = smooth(0.1, 0.2, y) * (1 - smooth(0.12, 0.26, before));
      if (lifted > 0) {
        ground.set('#cdb988').toArray(rgb);
        const green = smooth(0.22, 0.34, y) * (1 - dryness(x, z));
        if (green > 0) ground.lerp(color.setRGB(...this._landCover.color(x, z, rgb)), green);
        color.fromArray(colors, i).lerp(ground, lifted).toArray(colors, i);
      }
      if (cone <= 0) continue;
      // Ätna: dunkler Basalt, oben helle Asche
      color.fromArray(colors, i);
      color.lerp(basalt, smooth(0.15, 0.55, cone));
      color.lerp(ash, smooth(0.65, 0.9, cone));
      color.toArray(colors, i);
    }
  }

  /** Grobes Raster der Bodenfarben, damit Gras die Farbe seines Untergrunds annimmt. */
  _indexGroundColors(geometry) {
    const pos = geometry.attributes.position.array;
    const col = geometry.attributes.color.array;
    const map = new Map();
    for (let i = 0; i < pos.length; i += 3) {
      // Meeresboden zählt nicht, sonst wird das Gras am Ufer blau
      if (pos[i + 1] < 0.22) continue;
      map.set(`${Math.round(pos[i])},${Math.round(pos[i + 2])}`, i);
    }
    return (x, z, out) => {
      const i = map.get(`${Math.round(x)},${Math.round(z)}`);
      return i === undefined ? out.set('#6f9948') : out.setRGB(col[i], col[i + 1], col[i + 2]);
    };
  }

  /** Rundet Land und Küste, malt die weichen Farben auf und formt Flusstäler und Grate. */
  *_shapeTerrain(base, baseColors) {
    const map = this._mapGrid;
    // Am Kartenrand nicht wölben, sonst klafft ein Spalt zum Sockel
    const land = this._landRelief;
    yield [10, 'Das Land wird abgerundet …'];
    const refined = refineTerrain(base, map.waterSurfaceY, (x, z) =>
      Math.max(0, Math.min(1, map.edgeDistance(x, z) - 1)),
    (x, z) => land.coast(x, z) > -1.2);
    yield [11, 'Küsten werden gezogen …'];
    const positions = refineShoreline(refined, (x, z, y) =>
      (Math.abs(land.coast(x, z)) < 1.2 ? land.height(x, z, y) - map.waterSurfaceY : NaN));
    yield [16, 'Landschaft wird eingefärbt …'];
    const sample = createSoftColors(base, baseColors, map);
    const colors = new Float32Array(positions.length);
    const cove = map.getPoi('pirateCove');
    const rgb = [0, 0, 0];
    const color = new THREE.Color();
    const ground = new THREE.Color();
    for (let i = 0; i < positions.length; i += 3) {
      sample(positions[i], positions[i + 1], positions[i + 2], rgb);
      color.setRGB(rgb[0], rgb[1], rgb[2]);
      const [x, y, z] = [positions[i], positions[i + 1], positions[i + 2]];
      const green = smooth(0.02, 0.2, y) * (1 - dryness(x, z));
      if (green > 0) color.lerp(ground.setRGB(...this._landCover.color(x, z, rgb)), green);
      coveGroundColor(cove, positions[i], positions[i + 2], positions[i + 1], color);
      color.toArray(colors, i);
    }
    yield [25, 'Berge werden aufgetürmt …'];
    // Erst nach dem Farbtupfen heben, sonst passen die Farben nicht mehr zur Ausgangshöhe
    this._raiseLand(positions, colors);
    const rivers = this._riverTerrain;
    const alps = this._relief.shape(positions, colors, (x, z, y) => (y > 0.12 ? rivers.valley(x, z, y) : y));
    yield [36, 'Flusstäler werden gegraben …'];
    return this._carveRiverValleys(alps.positions, alps.colors);
  }

  /**
   * Unterteilt die Facetten entlang der Flüsse fein und formt darin Bett und Böschung.
   * Facetten außerhalb der Flusstäler bleiben unverändert.
   */
  _carveRiverValleys(src, srcColors) {
    const rivers = this._riverTerrain;
    const positions = [];
    const colors = [];
    const cBed = new THREE.Color('#6f9c93');
    const cWet = new THREE.Color('#a8996f');
    const cSand = new THREE.Color('#cdb988');
    const cGravel = new THREE.Color('#c6bb9b');
    const cReed = new THREE.Color('#4f6b32');
    const color = new THREE.Color();
    /** Bett, Böschung und Ufersaum an einem Punkt [x, y, z, r, g, b] */
    const carve = (p) => {
      const q = rivers.query(p[0], p[2]);
      if (!q) return p;
      // Weicher Verlauf Bett -> nasser Saum -> Sand -> Wiese
      const amount = rivers.influence(q, p[1]);
      const jitter = (seededRand(Math.round(p[0] * 20), Math.round(p[2] * 20), 83) - 0.5) * 0.08;
      const edge = q.edge + jitter;
      color.setRGB(p[3], p[4], p[5]);
      // Mal breite Sandbank, mal Wiese bis ans Wasser
      const sandy = smoothstep((shoreNoise(p[0] * 0.9 + 31, p[2] * 0.9 + 17) - 0.25) / 0.5);
      const reach = 0.12 + sandy * (q.bankW * 0.5 + 0.2);
      color.lerp(cSand, amount * 0.82 * sandy * sandy * (1 - smoothstep(edge / reach)));
      // Wo keine Sandbank liegt, wächst dunkles Ufergrün bis ans Wasser
      color.lerp(cReed, amount * 0.65 * (1 - sandy) * (1 - smoothstep((edge - 0.02) / 0.3)));
      color.lerp(cWet, amount * (0.3 + 0.5 * sandy) * (1 - smoothstep((edge + 0.02) / 0.11)));
      // Helle Kiesbank in der Innenkurve, körnig
      const bar = smoothstep(((q.bar ?? 0) - 0.1) / 0.4);
      const grain = 0.8 + shoreNoise(p[0] * 9, p[2] * 9) * 0.2;
      color.lerp(cGravel, Math.min(1, amount * bar * grain * 1.2) * (1 - smoothstep((edge - 0.2) / 0.18)));
      color.lerp(cBed, amount * smoothstep((-edge - 0.01) / 0.12));
      return [p[0], rivers.shape(p[0], p[2], p[1]), p[2], color.r, color.g, color.b];
    };

    const mid = (p, q) => p.map((v, n) => (v + q[n]) / 2);
    /**
     * Fein geteilt wird nur an der Wasserlinie, gröber in Bett und Böschung. Die Regel hängt allein
     * an der Kante, damit beide Nachbarn gleich entscheiden und keine Spalten klaffen.
     */
    const splits = (p, q) => {
      const len = Math.hypot(p[0] - q[0], p[2] - q[2]);
      if (len < SHORE_EDGE) return false;
      const hit = rivers.query((p[0] + q[0]) / 2, (p[2] + q[2]) / 2);
      if (!hit) return false;
      return Math.abs(hit.edge) < len / 2 + 0.04 || (len > (hit.lake ? BANK_EDGE / 2 : BANK_EDGE) && hit.edge < hit.bankW + 0.22);
    };
    const divide = (a, b, c) => {
      // Flache Splitter (drei Punkte auf einer Linie) würden sich beim Teilen endlos wiederholen
      const flat = Math.abs((b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2])) < 1e-4;
      const cut = flat ? [false, false, false] : [splits(a, b), splits(b, c), splits(c, a)];
      const n = cut.filter(Boolean).length;
      if (n === 0) {
        for (const p of [carve(a), carve(b), carve(c)]) {
          positions.push(p[0], p[1], p[2]);
          colors.push(p[3], p[4], p[5]);
        }
      } else if (n === 3) {
        const [ab, bc, ca] = [mid(a, b), mid(b, c), mid(c, a)];
        divide(a, ab, ca);
        divide(ab, b, bc);
        divide(ca, bc, c);
        divide(ab, bc, ca);
      } else if (cut[0] && !cut[2]) {
        // Ecken so gedreht, dass die erste geteilte Kante a-b ist
        const ab = mid(a, b);
        divide(a, ab, c);
        divide(ab, b, c);
      } else divide(b, c, a);
    };

    for (let i = 0; i < src.length; i += 9) {
      const minX = Math.min(src[i], src[i + 3], src[i + 6]);
      const maxX = Math.max(src[i], src[i + 3], src[i + 6]);
      const minZ = Math.min(src[i + 2], src[i + 5], src[i + 8]);
      const maxZ = Math.max(src[i + 2], src[i + 5], src[i + 8]);
      if (!rivers.touches(minX, minZ, maxX, maxZ)) {
        for (let k = 0; k < 9; k++) {
          positions.push(src[i + k]);
          colors.push(srcColors[i + k]);
        }
        continue;
      }

      const corner = [0, 3, 6].map((k) => [0, 1, 2].map((c) => src[i + k + c]).concat([0, 1, 2].map((c) => srcColors[i + k + c])));
      divide(corner[0], corner[1], corner[2]);
    }

    // Am Passweg bleibt der Boden, wie er ist; nur unter Brücken darf das Bett durch
    rivers.openChannels(positions, (x, z) =>
      this._relief.roadDistance(x, z) < 0.3 && !((rivers.query(x, z)?.edge ?? 1) < 0.12));

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    return geo;
  }

  /** Passwege in Weltkoordinaten (für die Marschkolonne der Truppen). */
  get passRoads() {
    return this._relief.roads;
  }

  /** Höhe der sichtbaren Oberfläche für Darsteller außerhalb der Karte (Truppen). */
  getSurfaceHeight(x, z) {
    return this._surfaceHeight(x, z);
  }

  /** Höhe der sichtbaren Oberfläche (inkl. Flusstäler), mindestens Meeresspiegel. */
  _surfaceHeight(x, z) {
    return this._surface.heightAt(x, z);
  }

  _buildDioramaSkirts() {
    const wall = createDioramaWall(this._mapGrid);
    this._skirtMaterial = /** @type {THREE.MeshStandardMaterial} */ (wall.material);
    this._fogMaterialTargets.push({ material: this._skirtMaterial, mode: 'skirt' });
    this.scene.add(wall);
  }

  _buildWaterMesh() {
    this._waterMesh = createSeaMesh(this._mapGrid);
    this._fogMaterialTargets.push({ material: this._waterMesh.material, mode: 'water' });
    this.scene.add(this._waterMesh);
  }

  /**
   * Baut das stilisierte Low-Poly-Flussnetz (Tiber, Nord-Flussdelta ab Venedig, Nebenflüsse)
   * als einzelnes zusammengefasstes Mesh (+1 Draw-Call) und koppelt es an den Kriegsnebel.
   */
  _buildRivers() {
    this._riverRenderer = new RiverRenderer({
      scene: this.scene,
      mapGrid: this._mapGrid,
      riverTerrain: this._riverTerrain,
      surface: this._surface,
    });
    if (this._riverRenderer.material) {
      this._fogMaterialTargets.push({ material: this._riverRenderer.material, mode: 'river' });
    }
  }

  /**
   * Bäume per InstancedMesh in Hainen: je Hain eine Leitart mit einzelnen Gästen.
   * Tannen (Alpen & hoher Apennin), Zypressen, Schirmpinien, Oliven und Eichen.
   */
  _buildMediterraneanTrees() {
    const grid = this._mapGrid;
    /** @type {Record<'fir' | 'cypress' | 'pine' | 'olive' | 'oak', Array<{ x: number, y: number, z: number, scale: number, rot: number, color: THREE.Color }>>} */
    const trees = { fir: [], cypress: [], pine: [], olive: [], oak: [] };
    /** @type {Map<number, Array<{ x: number, z: number, r: number }>>} je 1×1-Feld, damit nur Nachbarn geprüft werden */
    const placed = new Map();
    const spot = (x, z) => Math.floor(x) * 4096 + Math.floor(z);
    const crowded = (x, z, r) => {
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          if (placed.get(spot(x + i, z + j))?.some((o) => Math.hypot(o.x - x, o.z - z) < (o.r + r) * 0.62)) return true;
        }
      }
      return false;
    };
    const radius = { fir: 0.3, cypress: 0.17, pine: 0.4, olive: 0.26, oak: 0.34 };

    for (let gz = 1; gz < grid.rows - 1; gz++) {
      for (let gx = 1; gx < grid.cols - 1; gx++) {
        const idx = grid.index(gx, gz);
        const tid = grid.reliefTerrain[idx];
        if (tid !== TERRAIN_ID.FOREST && tid !== TERRAIN_ID.HILLS && tid !== TERRAIN_ID.PLAINS) continue;

        const { wx, wz } = grid.gridToWorld(gx, gz);
        const isPlain = tid === TERRAIN_ID.PLAINS;
        if (isPlain && grid.coastDistance[idx] <= 1.7) continue;
        // Wo Wald steht, entscheidet das Landschaftsschema; dort ist auch der Boden dunkler
        const wood = this._landCover.wood(wx, wz);
        const wooded = wood > 0.62;
        // Einzelbäume: dicht genug für eine lichte Baumweide, sonst nur vereinzelt
        const pasture = this._landCover.pasture(wx, wz);
        if (!wooded && (seededRand(gx, gz, 1201) > 0.022 + pasture * 0.2
          || this._landCover.farm(wx, wz) > 0.5 || this._landCover.orchard(wx, wz) > 0.3)) continue;
        // Feuchtes Klima: Eichen und Tannen; trockenes: Oliven, Pinien und Zypressen
        const isNorth = this._landCover.dryness(wx, wz) < 0.26;

        const lead = seededRand(Math.floor(gx / 5), Math.floor(gz / 5), 1319);
        // Waldrand lichter als das Innere
        const count = !wooded ? 1 : wood > 0.92 ? 5 : 3;

        for (let t = 0; t < count; t++) {
          const tx = wx + (seededRand(gx, gz, 1213 + t * 17) - 0.5) * 1.1;
          const tz = wz + (seededRand(gx, gz, 1229 + t * 19) - 0.5) * 1.1;
          // Kein Baum auf dem Strand
          if (!this._canPlaceFlora(tx, tz) || this._surfaceHeight(tx, tz) < 0.27) continue;

          // Meist die Leitart des Hains, gelegentlich ein Gast
          const pick = seededRand(gx, gz, 1237 + t * 23) < 0.8 ? lead : seededRand(gx, gz, 1249 + t * 29);
          let kind;
          // Höhenstufen wie im Boden-Shader: Tannen im Bergwald, darüber kahler Fels und Schnee
          const climb = this._surfaceHeight(tx, tz) - (wz < ALPINE_MAX_Z ? 0 : warmShift(tx, wz));
          if (climb > 3.1 + seededRand(gx, gz, 1381 + t) * 0.5) continue;
          if (!wooded && pasture > 0.2) kind = pick < 0.75 ? 'oak' : 'olive';
          else if (tid === TERRAIN_ID.HILLS && climb >= 1.75) kind = 'fir';
          else if (isNorth) kind = isPlain ? (pick < 0.82 ? 'oak' : 'fir') : pick < 0.8 ? 'fir' : 'oak';
          else if (isPlain) kind = pick < 0.4 ? 'olive' : pick < 0.7 ? 'pine' : pick < 0.85 ? 'cypress' : 'oak';
          else kind = pick < 0.34 ? 'oak' : pick < 0.62 ? 'pine' : pick < 0.82 ? 'cypress' : 'olive';

          // Zur Stadt hin kleiner, damit keine Krone das Miniatur-Diorama überragt
          const nearCity = Math.min(1, 0.3 + ((this._cityDistance(tx, tz) - CITY_CLEAR_RADIUS) / 1.8) * 0.7);
          const scale = (0.4 + seededRand(gx, gz, 1277 + t) * 0.36) * nearCity * (kind === 'fir' ? 0.9 : 1);
          const r = radius[kind] * scale;
          if (crowded(tx, tz, r)) continue;
          const key = spot(tx, tz);
          if (!placed.has(key)) placed.set(key, []);
          placed.get(key).push({ x: tx, z: tz, r });

          const color = new THREE.Color();
          const light = 0.86 + seededRand(gx, gz, 1267 + t) * 0.3;
          const warm = (seededRand(gx, gz, 1291 + t) - 0.5) * 0.22;
          color.setRGB(light * (1 + warm), light, light * (1 - warm));

          trees[kind].push({
            x: tx,
            y: this._surfaceHeight(tx, tz) - 0.04,
            z: tz,
            scale,
            rot: seededRand(gx, gz, 1283 + t) * Math.PI * 2,
            color,
          });
        }
      }
    }

    this._addAlpineForest(trees.fir);
    this._plantOliveGroves(trees.olive);

    const material = this._getFloraMaterial();
    for (const kind of /** @type {const} */ (['fir', 'cypress', 'pine', 'olive', 'oak'])) {
      addFlora(this.scene, kind, material, trees[kind]);
    }
  }

  /** Olivenhaine in Reihen, ausgerichtet wie die Äcker im Boden-Shader. */
  _plantOliveGroves(olives) {
    const grid = this._mapGrid;
    const GAP = 0.52;
    const [c, s] = [0.88, 0.47];
    const reach = Math.ceil(Math.hypot(grid.worldWidth, grid.worldHeight) / GAP);
    for (let i = -reach; i < reach; i++) {
      for (let j = -reach; j < reach; j++) {
        const u = i * GAP + (seededRand(i, j, 1409) - 0.5) * 0.06;
        const v = j * GAP + (seededRand(i, j, 1411) - 0.5) * 0.06;
        const x = c * u - s * v;
        const z = s * u + c * v;
        if (grid.edgeDistance(x, z) < 1 || this._landCover.orchard(x, z) < 0.5) continue;
        // Lücken, wo ein Baum fehlt
        if (seededRand(i, j, 1423) < 0.06 || !this._canPlaceFlora(x, z)) continue;
        const light = 0.9 + seededRand(i, j, 1427) * 0.25;
        olives.push({
          x,
          y: this._surfaceHeight(x, z) - 0.03,
          z,
          scale: 0.39 + seededRand(i, j, 1429) * 0.07,
          rot: seededRand(i, j, 1433) * Math.PI * 2,
          color: new THREE.Color(light, light, light * 0.96),
        });
      }
    }
  }

  /** Bergwald an den unteren Alpenhängen: Tannen nach dem Landschaftsschema, nach oben lichter. */
  _addAlpineForest(firs) {
    const grid = this._mapGrid;
    for (let gz = 1; gz < grid.rows - 1 && grid.gridToWorld(0, gz).wz < ALPINE_MAX_Z; gz++) {
      for (let gx = 1; gx < grid.cols - 1; gx++) {
        if (grid.reliefTerrain[grid.index(gx, gz)] !== TERRAIN_ID.MOUNTAIN) continue;
        const { wx, wz } = grid.gridToWorld(gx, gz);
        if (this._landCover.wood(wx, wz) < 0.62) continue;
        for (let t = 0; t < 2; t++) {
          const x = wx + (seededRand(gx, gz, 1367 + t * 7) - 0.5) * 1.1;
          const z = wz + (seededRand(gx, gz, 1373 + t * 11) - 0.5) * 1.1;
          const y = this._surfaceHeight(x, z);
          // Baumgrenze unregelmäßig; keine Bäume in Wänden und auf dem Weg
          if (y < 0.3 || y > 2.7 + seededRand(gx, gz, 1381 + t) * 0.9) continue;
          if (Math.abs(this._surfaceHeight(x + 0.25, z) - y) > 0.45 || Math.abs(this._surfaceHeight(x, z + 0.25) - y) > 0.45) continue;
          if (this._relief.roadDistance(x, z) < 0.5) continue;
          const light = 0.78 + seededRand(gx, gz, 1399 + t) * 0.26;
          firs.push({
            x,
            y: y - 0.05,
            z,
            scale: 0.34 + seededRand(gx, gz, 1409 + t) * 0.24,
            rot: seededRand(gx, gz, 1423 + t) * Math.PI * 2,
            color: new THREE.Color(light, light, light),
          });
        }
      }
    }
  }

  /** Gemeinsames Pflanzen-Material (Farben liegen in den Vertices bzw. Instanzen). */
  _getFloraMaterial() {
    if (!this._floraMaterial) {
      this._floraMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.0 });
      // Gedämpftes, dunkleres Laubgrün (wirkt auf alle Pflanzen)
      this._floraMaterial.color.setRGB(0.82, 0.76, 0.76);
      useFoliage(this._floraMaterial);
      this._fogMaterialTargets.push({ material: this._floraMaterial, mode: 'prop' });
    }
    return this._floraMaterial;
  }

  _isNearCity(x, z, radius) {
    return this._cityDistance(x, z) < radius;
  }

  _cityDistance(x, z) {
    const cities = this._mapGrid.getAllCities();
    let best = Infinity;
    for (let i = 0; i < cities.length; i++) {
      best = Math.min(best, Math.hypot(x - cities[i].x, z - cities[i].z));
    }
    return best;
  }

  /** Nahzoom-Details (Gras, Uferfelsen, Fische): erst sichtbar, wenn die Kamera nah ist. */
  _buildDetailLod() {
    this._details = new DetailLod({
      scene: this.scene,
      grid: this._mapGrid,
      surfaceHeight: (x, z) => this._surfaceHeight(x, z),
      groundColor: this._groundColors,
      rivers: this._riverTerrain,
      cities: this._cityEnsembles,
      time: this._seaTime,
      tide: this._seaTide,
      landUniforms: this._landUniforms,
      landCover: this._landCover,
      isKnown: (x0, z0, x1, z1) => !this._fog || this._fog.isAreaKnown(x0, z0, x1, z1),
    });
    const grassMaterial = this._details.adoptDistantGrass(this._getFloraMaterial());
    for (const child of this.scene.children) {
      if (child.name.startsWith('Flora_grass')) /** @type {THREE.Mesh} */ (child).material = grassMaterial;
    }
    this._fogMaterialTargets.push(...this._details.fogTargets);
    this._floraLod = new FloraLod(this.scene, this._getFloraMaterial());
    this._fogMaterialTargets.push(...this._floraLod.fogTargets);
  }

  /**
   * Echtzeit (auch in Pause): blendet die Details passend zum Kameraabstand ein.
   * @param {{ x: number, z: number, distance: number, yaw: number }} view
   */
  updateDetail(view, realDeltaTime = 0) {
    this.camera.updateMatrixWorld();
    this._frustum.setFromProjectionMatrix(
      this._viewProjection.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse)
    );
    this._details.update(view.distance, view.x, view.z, view.yaw, this._frustum);
    this._floraLod.update(view.distance, view.x, view.z, realDeltaTime, this._frustum);
    this._cityEnsembles.updateDetail(view.distance, view.x, view.z, realDeltaTime);
  }

  _isCityExclusionZone(x, z) {
    return this._isNearCity(x, z, CITY_CLEAR_RADIUS) || this._nearHarbor(x, z);
  }

  /** Verbindliche Prüfung für jede Vegetations-Instanz an ihrer endgültigen Position. */
  _canPlaceFlora(x, z) {
    const grid = this._mapGrid;
    const col = Math.floor((x + grid.originX) / grid.cellSize);
    const row = Math.floor((z + grid.originZ) / grid.cellSize);
    return (
      TERRAIN_META[grid.reliefTerrain[grid.index(col, row)]]?.landPassable &&
      this._relief.roadDistance(x, z) > 0.4 &&
      !((this._riverTerrain.query(x, z)?.edge ?? 1) < 0.4) &&
      !this._cityEnsembles.isOccupied(x, z) &&
      !nearEgyptMonument(x, z) &&
      !nearGreekMonument(x, z) &&
      this._cityEnsembles.roadDistance(x, z) > 0.3 &&
      !this._isCityExclusionZone(x, z) &&
      !isInCove(grid.getPoi('pirateCove'), x, z) &&
      this._surfaceHeight(x, z) > grid.waterSurfaceY + 0.06
    );
  }

  _nearHarbor(x, z) {
    return this._cityEnsembles.harbors.some((h) => Math.hypot(x - h.x, z - h.z) < (h.cothon ? 2.4 : 0.9));
  }

  /**
   * Standortabhängige Flora-Cluster als 1 InstancedMesh (+1 Draw-Call):
   * Pappelreihen an Flussufern, Macchia an der Küste, dunkles Buschwerk am Gebirgsfuß.
   */
  _buildRegionalFlora() {
    const grid = this._mapGrid;
    const plants = [];
    const cMacchia = new THREE.Color('#748a4c');
    const cBloom = new THREE.Color('#8b9450');
    const cFoothill = new THREE.Color('#3c6436');
    const cDryScrub = new THREE.Color('#7d7a45');
    const cGarrigue = new THREE.Color('#8b9a68');
    // Buschgruppen: in manchen 7×7-Feldern ein Kern mit wenigen Ausläufern, dazwischen freies Land
    const thicket = (gx, gz) => {
      const [bx, bz] = [Math.floor(gx / 7), Math.floor(gz / 7)];
      if (seededRand(bx, bz, 2473) > 0.62) return 0;
      const cx = bx * 7 + 2 + seededRand(bx, bz, 2477) * 3;
      const cz = bz * 7 + 2 + seededRand(bx, bz, 2503) * 3;
      return Math.max(0, 1 - Math.hypot(gx - cx, gz - cz) / 3.2);
    };

    // Kleine Insel: ringsum nirgends Binnenland, die Küstenregeln griffen dort nie
    const onIslet = (gx, gz) => {
      for (let j = Math.max(0, gz - 3); j <= Math.min(grid.rows - 1, gz + 3); j++) {
        for (let i = Math.max(0, gx - 3); i <= Math.min(grid.cols - 1, gx + 3); i++) {
          if (grid.coastDistance[grid.index(i, j)] > 1.3) return false;
        }
      }
      return true;
    };

    for (let gz = 1; gz < grid.rows - 1; gz++) {
      for (let gx = 1; gx < grid.cols - 1; gx++) {
        const idx = grid.index(gx, gz);
        const tid = grid.reliefTerrain[idx];
        const isDesert = tid === TERRAIN_ID.DESERT_PLAINS || tid === TERRAIN_ID.DUNES;
        if (tid !== TERRAIN_ID.PLAINS && tid !== TERRAIN_ID.HILLS && !isDesert) continue;
        const { wx, wz } = grid.gridToWorld(gx, gz);

        const coast = grid.coastDistance[idx];
        const riverside = (this._riverTerrain.query(wx, wz)?.edge ?? 9) < 1.1;
        const foothill =
          grid.reliefTerrain[grid.index(gx - 1, gz)] === TERRAIN_ID.MOUNTAIN ||
          grid.reliefTerrain[grid.index(gx + 1, gz)] === TERRAIN_ID.MOUNTAIN ||
          grid.reliefTerrain[grid.index(gx, gz - 1)] === TERRAIN_ID.MOUNTAIN ||
          grid.reliefTerrain[grid.index(gx, gz + 1)] === TERRAIN_ID.MOUNTAIN;
        const patch = seededRand(Math.floor(gx / 3), Math.floor(gz / 3), 2401);

        let kind = null;
        if (isDesert) {
          // Trockene Macchia im nordafrikanischen Hinterland
          if (coast >= 1.6 && patch > 0.45 && seededRand(gx, gz, 2427) < (tid === TERRAIN_ID.DUNES ? 0.1 : 0.3)) {
            kind = 'scrub';
          }
        } else if (riverside && seededRand(gx, gz, 2411) < (seededRand(Math.floor(gx / 4), Math.floor(gz / 4), 2413) > 0.56 ? 0.72 : 0.07)) {
          // Auwald in Gruppen, dazwischen freies Ufer
          kind = 'poplar';
        }
        else if (coast >= 0.55 && coast < 2.4 && this._landCover.orchard(wx, wz) < 0.15 && seededRand(gx, gz, 2417) < Math.max(thicket(gx, gz) * 1.7, patch > 0.74 ? 0.7 : 0)) kind = 'macchia';
        else if (coast > 0.1 && coast < 1.3 && seededRand(gx, gz, 2521) < 0.6 && onIslet(gx, gz)) kind = 'islet';
        else if (foothill && seededRand(gx, gz, 2423) < 0.32) kind = 'foothill';
        else if (this._landCover.dryness(wx, wz) > 0.4 && seededRand(gx, gz, 2437) < thicket(gx, gz) * 1.2 - 0.25
          && Math.max(this._landCover.farm(wx, wz), this._landCover.orchard(wx, wz)) < 0.1) kind = 'garrigue';
        if (!kind) continue;

        const count = kind === 'poplar' ? 2 : 3;
        for (let k = 0; k < count; k++) {
          const x = wx + (seededRand(gx, gz, 2431 + k * 7) - 0.5) * 0.85;
          const z = wz + (seededRand(gx, gz, 2441 + k * 11) - 0.5) * 0.85;
          if (!this._canPlaceFlora(x, z)) continue;
          // Pappeln säumen Flüsse, nicht den Meeresstrand
          if (kind === 'poplar' && grid.coastDistance[idx] < 1.2) continue;
          // Auf Inseln nur oben auf dem Grün, nicht am Strand
          if (kind === 'islet' && this._surfaceHeight(x, z) < grid.waterSurfaceY + 0.17) continue;
          const spread = seededRand(gx, gz, 2447 + k * 13);
          const size = kind === 'garrigue' || kind === 'islet' ? 0.45 + spread * spread * 0.75 : 0.75 + spread * 0.5;
          const tall = kind === 'poplar';
          const light = 0.86 + seededRand(gx, gz, 2459 + k) * 0.3;
          plants.push({
            kind: tall ? 'poplar' : 'bush',
            x,
            z,
            y: this._surfaceHeight(x, z) - 0.02,
            scale: tall ? size * 0.82 : size * 0.85,
            rot: seededRand(gx, gz, 2467 + k) * Math.PI * 2,
            color: tall
              ? new THREE.Color(light, light, light)
              : (kind === 'scrub' ? cDryScrub : kind === 'garrigue' || kind === 'islet' ? cGarrigue : kind === 'foothill' ? cFoothill : k === 1 ? cBloom : cMacchia)
                  .clone()
                  .multiplyScalar(light),
          });
        }
      }
    }

    const material = this._getFloraMaterial();
    for (const type of /** @type {const} */ (['poplar', 'bush'])) {
      addFlora(this.scene, type, material, plants.filter((p) => p.kind === type));
    }
  }

  /**
   * Feine Low-Poly-Grasbüschel & mediterrane Macchia als 1 einziges InstancedMesh (+1 Draw-Call).
   * Verteilt frische Wiesengräser in den Tiefländern (Po, Latium, Kampanien, Apulien) sowie
   * gold-olive Hügelgräser entlang des Apennin-Rückgrats und Siziliens.
   */
  _buildMediterraneanGrasses() {
    const grid = this._mapGrid;
    /** @type {Array<{ x: number, y: number, z: number, scale: number, rot: number, color: THREE.Color }>} */
    const tufts = [];

    for (let gz = 1; gz < grid.rows - 1; gz++) {
      for (let gx = 1; gx < grid.cols - 1; gx++) {
        const idx = grid.index(gx, gz);
        const tid = grid.reliefTerrain[idx];
        if (tid !== TERRAIN_ID.PLAINS && tid !== TERRAIN_ID.HILLS && tid !== TERRAIN_ID.FOREST) continue;
        if (grid.coastDistance[idx] < 1.05) continue;

        const { wx, wz } = grid.gridToWorld(gx, gz);
        // Wenige zusammenhängende Wiesenflecken statt gleichmäßig gestreuter Einzelbüschel
        if (seededRand(Math.floor(gx / 3), Math.floor(gz / 3), 1601) < 0.62) continue;
        if (seededRand(gx, gz, 1619) > 0.5) continue;

        for (let k = 0; k < 4; k++) {
          const tx = wx + (seededRand(gx, gz, 1627 + k * 13) - 0.5) * 0.9;
          const tz = wz + (seededRand(gx, gz, 1637 + k * 17) - 0.5) * 0.9;
          if (!this._canPlaceFlora(tx, tz) || this._cityDistance(tx, tz) < 4.6) continue;
          tufts.push({
            x: tx,
            y: this._surfaceHeight(tx, tz) - 0.015,
            z: tz,
            scale: 0.7 + seededRand(gx, gz, 1663 + k) * 0.5,
            rot: seededRand(gx, gz, 1693 + k) * Math.PI * 2,
            // Reine Bodenfarbe (der Shader malt sie wie den Boden); im Feldergürtel der Städte wächst kein Büschel
            color: this._groundColors(tx, tz, new THREE.Color()),
          });
        }
      }
    }

    addFlora(this.scene, 'grass', this._getFloraMaterial(), tufts, { castShadow: false });
  }

  /**
   * Erzeugt eine gestochen scharfe Canvas-Label-Sprite-Textur (z. B. "Roma" oder POI-Labels).
   * @param {string} text
   * @param {object} [opts]
   * @param {string} [opts.borderColor='#e5a93c']
   * @param {string} [opts.textColor='#fff8e7']
   * @param {number} [opts.fontSize=30]
   */
  /**
   * Oasenpalmen für Nordafrika (OASIS & fruchtbare Küstenstreifen) per InstancedMesh.
   * Registriert am Fog-Shader (mode: 'prop'), damit im unerkundeten Pergament nichts heraussticht.
   */
  _buildNorthAfricaPalms() {
    const grid = this._mapGrid;
    /** @type {Array<{ x: number, y: number, z: number, scale: number, rot: number, color: THREE.Color }>} */
    const palms = [];

    for (let gz = 1; gz < grid.rows - 1; gz++) {
      for (let gx = 1; gx < grid.cols - 1; gx++) {
        const idx = grid.index(gx, gz);
        const tid = grid.reliefTerrain[idx];
        if (tid !== TERRAIN_ID.OASIS && tid !== TERRAIN_ID.DESERT_PLAINS) continue;

        const { wx, wz } = grid.gridToWorld(gx, gz);

        const coastDist = grid.coastDistance[idx];
        // Am Nil stehen Felder: dort nur vereinzelt Palmen statt des dichten Oasenhains
        const chance = tid === TERRAIN_ID.OASIS ? (nileGreen(wx, wz) > 0.5 ? 0.14 : 0.56) : coastDist > 0.9 && coastDist < 2.2 ? 0.08 : 0.015;
        if (seededRand(gx, gz, 2111) > chance) continue;

        const count = tid === TERRAIN_ID.OASIS ? 2 : 1;
        for (let t = 0; t < count; t++) {
          const ox = (seededRand(gx, gz, 2131 + t * 17) - 0.5) * 0.68;
          const oz = (seededRand(gx, gz, 2143 + t * 19) - 0.5) * 0.68;
          const px = wx + ox;
          const pz = wz + oz;
          if (!this._canPlaceFlora(px, pz)) continue;
          const py = this._surfaceHeight(px, pz);

          const light = 0.88 + seededRand(gx, gz, 2161 + t * 11) * 0.26;
          const col = new THREE.Color(light, light, light);

          palms.push({
            x: px,
            y: py,
            z: pz,
            scale: 0.78 + seededRand(gx, gz, 2179 + t * 13) * 0.45,
            rot: seededRand(gx, gz, 2203 + t * 7) * Math.PI * 2,
            color: col,
          });
        }
      }
    }

    if (palms.length === 0) return;

    addFlora(this.scene, 'palm', this._getFloraMaterial(), palms);
  }

  /** Pyramiden, Sphinx und Sakkara als ein Mesh; liegt wie die Flora unter dem Kriegsnebel. */
  _buildEgyptMonuments() {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true });
    const mesh = new THREE.Mesh(createEgyptMonumentGeometry((x, z) => this._surfaceHeight(x, z)), material);
    // Der Nebel-Shader ('prop') misst am Ursprung des Meshes, also muss der in Gizeh liegen
    mesh.geometry.translate(-GIZA[0], 0, -GIZA[1]);
    mesh.position.set(GIZA[0], 0, GIZA[1]);
    mesh.name = 'egypt-monuments';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this._fogMaterialTargets.push({ material, mode: 'prop' });
  }

  /** Akropolis, Delphi, Olympia und Koloss: je Ort ein Mesh, dessen Ursprung der Nebel prüft. */
  _buildGreekMonuments() {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true });
    for (const [site, [x, z]] of Object.entries(GREEK_SITES)) {
      const mesh = new THREE.Mesh(createGreekMonumentGeometry(site), material);
      mesh.name = `greek-${site}`;
      mesh.position.set(x, this._surfaceHeight(x, z), z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }
    this._fogMaterialTargets.push({ material, mode: 'prop' });
  }

  /** Dunkle Geröllfelder und einzelne Felsgruppen in der nordafrikanischen Wüste. */
  _buildDesertStones() {
    const grid = this._mapGrid;
    const stones = [];
    const rocks = [];
    const cStone = new THREE.Color('#94806c');
    const cRock = new THREE.Color('#c29a72');
    for (let gz = 1; gz < grid.rows - 1; gz++) {
      for (let gx = 1; gx < grid.cols - 1; gx++) {
        const tid = grid.reliefTerrain[grid.index(gx, gz)];
        if (tid !== TERRAIN_ID.DESERT_PLAINS && tid !== TERRAIN_ID.DUNES) continue;
        const { wx, wz } = grid.gridToWorld(gx, gz);
        const add = (list, seed, color, min, range) => {
          const x = wx + (seededRand(gx, gz, seed) - 0.5) * 0.95;
          const z = wz + (seededRand(gx, gz, seed + 1) - 0.5) * 0.95;
          if (!this._canPlaceFlora(x, z)) return;
          list.push({
            x,
            z,
            y: this._surfaceHeight(x, z) - 0.015,
            scale: min + seededRand(gx, gz, seed + 2) * range,
            rot: seededRand(gx, gz, seed + 3) * Math.PI * 2,
            color: color.clone().multiplyScalar(0.8 + seededRand(gx, gz, seed + 4) * 0.45),
          });
        };
        const gravel = seededRand(Math.floor(gx / 3), Math.floor(gz / 3), 3101) > 0.6;
        if (gravel) for (let k = 0; k < 6; k++) add(stones, 3111 + k * 11, cStone, 0.3, 0.65);
        if (seededRand(gx, gz, 3201) < 0.045) add(rocks, 3211, cRock, 0.6, 0.9);
      }
    }
    const material = this._getFloraMaterial();
    addFlora(this.scene, 'stone', material, stones, { castShadow: false });
    addFlora(this.scene, 'rock', material, rocks);
  }

  /** Sparsame Felsnasen an steilen Hügelflanken (reine Optik, kleine Steine mit 80 Dreiecken). */
  _buildOutcrops() {
    const grid = this._mapGrid;
    const tone = new THREE.Color('#beb094');
    const list = [];
    for (let gz = 1; gz < grid.rows - 1; gz++) {
      for (let gx = 1; gx < grid.cols - 1; gx++) {
        if (grid.reliefTerrain[grid.index(gx, gz)] !== TERRAIN_ID.HILLS || seededRand(gx, gz, 4101) > 0.2) continue;
        const { wx, wz } = grid.gridToWorld(gx, gz);
        const cx = wx + (seededRand(gx, gz, 4102) - 0.5) * 0.6;
        const cz = wz + (seededRand(gx, gz, 4103) - 0.5) * 0.6;
        // Nur an Hängen: in der Ebene wirken Felsen wie hingestreut
        const dx = this._surfaceHeight(cx + 0.3, cz) - this._surfaceHeight(cx - 0.3, cz);
        const dz = this._surfaceHeight(cx, cz + 0.3) - this._surfaceHeight(cx, cz - 0.3);
        if (Math.hypot(dx, dz) < 0.16) continue;
        for (let k = 0; k < 3; k++) {
          const x = cx + (seededRand(gx, gz, 4110 + k) - 0.5) * 0.45;
          const z = cz + (seededRand(gx, gz, 4120 + k) - 0.5) * 0.45;
          if (!this._canPlaceFlora(x, z)) continue;
          const scale = (k ? 0.7 : 1.5) + seededRand(gx, gz, 4130 + k) * 0.9;
          list.push({
            x,
            z,
            y: this._surfaceHeight(x, z) - 0.02 * scale,
            scale,
            rot: seededRand(gx, gz, 4140 + k) * Math.PI * 2,
            color: tone.clone().multiplyScalar(0.8 + seededRand(gx, gz, 4150 + k) * 0.35),
          });
        }
      }
    }
    addFlora(this.scene, 'stone', this._getFloraMaterial(), list, { castShadow: false });
  }

  /** Gewundene Passwege durch die Alpentäler samt Passstationen (2 Draw-Calls). */
  _buildPassRoads() {
    const wet = (x, z) => (this._riverTerrain.query(x, z)?.edge ?? 1) < 0.12;
    for (const mesh of createPassRoads(this._relief.roads, (x, z) => this._surfaceHeight(x, z), wet)) {
      // 'river': legt sich im Unerkundeten mit ins flache Pergament ('prop' ginge nur je Instanz)
      this._fogMaterialTargets.push({ material: mesh.material, mode: 'river' });
      this.scene.add(mesh);
    }
  }

  /** Ortsschild ohne Stadt-Visual (Roma, Kothon): merkt sich Ankerpunkt & Grundmaß. */
  _addMapLabel(sprite, anchor, width, height) {
    sprite.position.set(0, 0.62, 0);
    sprite.center.set(0.5, 0);
    this._mapLabels.push({ sprite, anchor, width, height });
  }

  /** Sichtbare Ortsnamen für die Truppenschilder, die ihnen Platz machen lassen. */
  collectLabelSprites(out) {
    for (const v of this._cityVisuals.values()) {
      if (v.labelSprite?.visible && v.group.visible) out.push(v.labelSprite);
    }
    for (let i = 0; i < this._mapLabels.length; i++) {
      const sprite = this._mapLabels[i].sprite;
      if (sprite.visible && sprite.parent?.visible) out.push(sprite);
    }
  }

  /** Schilder wachsen mit der Kameradistanz: nah klein, fern lesbar (keine Allokationen). */
  _scaleMapLabels() {
    const cam = this.camera.position;
    for (const v of this._cityVisuals.values()) {
      const k = Math.min(0.85, cam.distanceTo(v.group.position) / 58);
      v.labelSprite?.scale.set(v.labelScale[0] * k, v.labelScale[1] * k, 1);
    }
    for (let i = 0; i < this._mapLabels.length; i++) {
      const l = this._mapLabels[i];
      const k = Math.min(0.85, cam.distanceTo(l.anchor) / 58);
      l.sprite.scale.set(l.width * k, l.height * k, 1);
    }
  }

  _createLabelSprite(text, { borderColor = '#e5a93c', textColor = '#fff8e7', fontSize = 30 } = {}) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 152;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.scale(2, 2);
      ctx.clearRect(0, 0, 256, 76);

      // Abgerundete Obsidian-Plakette mit Goldrahmen
      const pad = 10;
      const w = 256 - pad * 2;
      const h = 76 - pad * 2;
      const r = 16;

      ctx.beginPath();
      ctx.moveTo(pad + r, pad);
      ctx.lineTo(pad + w - r, pad);
      ctx.quadraticCurveTo(pad + w, pad, pad + w, pad + r);
      ctx.lineTo(pad + w, pad + h - r);
      ctx.quadraticCurveTo(pad + w, pad + h, pad + w - r, pad + h);
      ctx.lineTo(pad + r, pad + h);
      ctx.quadraticCurveTo(pad, pad + h, pad, pad + h - r);
      ctx.lineTo(pad, pad + r);
      ctx.quadraticCurveTo(pad, pad, pad + r, pad);
      ctx.closePath();

      ctx.fillStyle = 'rgba(15, 21, 32, 0.88)';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = borderColor;
      ctx.stroke();

      ctx.font = `700 ${fontSize}px "Palatino Linotype", Palatino, Georgia, serif`;
      ctx.fillStyle = textColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 128, 39, w - 16);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    const mat = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.renderOrder = 12;
    return sprite;
  }

  /** Ortsname "Roma" (das Stadtbild selbst stammt aus dem CityEnsembleRenderer). */
  _buildRomaMarker() {
    const rome = this._mapGrid.getPoi('rome');
    if (!rome) return;

    const group = new THREE.Group();
    group.name = 'PoiMarkerRoma';
    group.position.set(rome.x, this._surfaceHeight(rome.x, rome.z), rome.z);

    // Label "Roma"
    const label = this._createLabelSprite('Roma', {
      borderColor: '#f5c76b',
      textColor: '#fff9eb',
      fontSize: 34,
    });
    this._addMapLabel(label, group.position, 4.4, 1.3);
    group.add(label);

    this.scene.add(group);
  }

  /**
   * Baut alle Städte/Feldlager aus mapGrid.getAllCities() (außer Roma & Barbarenlager,
   * die eigene Marker besitzen) sowie alle gesonderten animierten Seehäfen aus mapGrid.getAllPorts().
   * Sämtliche Bauwerke respektieren strikt den zweistufigen Kriegsnebel (erst ab FOG_EXPLORED sichtbar).
   */
  _buildCitiesAndPorts() {
    const grid = this._mapGrid;
    if (typeof grid.getAllCities !== 'function' || typeof grid.getAllPorts !== 'function') return;

    const woodMat = new THREE.MeshStandardMaterial({ color: '#7a5230', flatShading: true, roughness: 0.84 });

    // 1) Städte & Feldlager (domain: 'land')
    const cities = grid.getAllCities();
    for (let i = 0; i < cities.length; i++) {
      const city = cities[i];
      if (city.id === 'rome' || city.id === 'barbarianCamp') continue;

      const g = new THREE.Group();
      g.name = `CityLandmark_${city.id}`;
      const baseY = this._surfaceHeight(city.x, city.z);
      g.position.set(city.x, baseY, city.z);

      if (city.type === 'capital' || city.type === 'city') {
        const isCapital = city.type === 'capital';
        const style = this._getCityFactionPalette(city.faction);

        // Kleines Fraktions-Banner neben dem Forum
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.009, 0.46, 5), woodMat);
        pole.position.set(0.13, 0.26, 0.04);
        const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.09, 8, 3), this._getCityBannerMaterial(city.faction));
        flag.position.set(0.21, 0.44, 0.04);
        g.add(pole, flag);

        const labelY = 0.62;
        const labelScale = /** @type {[number, number]} */ (isCapital ? [3.8, 1.09] : [3.4, 1.0]);
        const fontSize = isCapital ? 30 : 28;
        const label = this._createLabelSprite(city.name, {
          borderColor: style.border,
          textColor: '#fff8eb',
          fontSize,
        });
        label.position.set(0, labelY, 0);
        label.center.set(0.5, 0);
        label.scale.set(labelScale[0], labelScale[1], 1);
        g.add(label);

        this._cityVisuals.set(city.id, {
          group: g,
          bannerMesh: flag,
          labelSprite: label,
          labelY,
          labelScale,
          fontSize,
          renderedFaction: city.faction,
        });
      }

      g.visible = false;
      this.scene.add(g);
      this._poiLandmarks.push({ id: city.id, group: g, col: city.col, row: city.row, baseY, isSea: false });
    }

    // 2) Gesonderte animierte Seehäfen (domain: 'sea')
    const ports = grid.getAllPorts();
    for (let i = 0; i < ports.length; i++) {
      const port = ports[i];
      const g = new THREE.Group();
      g.name = `PortLandmark_${port.id}`;
      const baseY = grid.waterSurfaceY + 0.04;
      g.position.set(port.x, baseY, port.z);

      if (port.harborStyle === 'cothon') {
        const label = this._createLabelSprite('Kothon', {
          borderColor: '#e5a93c',
          textColor: '#fff6e4',
          fontSize: 25,
        });
        const harbor = this._cityEnsembles.harbors.find((h) => h.cothon);
        const anchor = harbor
          ? { x: harbor.x + harbor.sx * 0.94, y: baseY, z: harbor.z + harbor.sz * 0.94 }
          : g.position;
        this._addMapLabel(label, anchor, 3.2, 0.95);
        label.position.set(anchor.x - port.x, 0.25, anchor.z - port.z);
        g.add(label);
      }

      g.visible = false;
      this.scene.add(g);
      this._poiLandmarks.push({ id: port.id, group: g, col: port.col, row: port.row, baseY, isSea: true });
    }
  }

  /**
   * POI-Marker für Piratenbucht (Küstenversteck) und Barbarenlager.
   * Bleiben im unerkundeten Pergament (Status 0) verborgen!
   */
  _buildSecondaryPoiMarkers() {
    const grid = this._mapGrid;
    // 1) Piratenbucht: Küstenversteck (siehe pirateCove.js)
    const cove = grid.getPoi('pirateCove');
    if (cove) {
      this._pirateCove = createPirateCove(
        this._seaTime,
        (x, z) => {
          const [wx, wz] = coveLocalToWorld(cove, x, z);
          return this._surfaceHeight(wx, wz) - grid.waterSurfaceY;
        },
        this._getFloraMaterial()
      );
      const g = this._pirateCove.group;
      const baseY = grid.waterSurfaceY;
      g.position.set(cove.x, baseY, cove.z);
      g.rotation.y = typeof cove.rotY === 'number' ? cove.rotY : 0;
      g.visible = false;
      this.scene.add(g);
      for (const material of this._pirateCove.fogMaterials) this._fogMaterialTargets.push({ material, mode: 'prop' });
      // isSea: false – das Lager steht fest an Land
      this._poiLandmarks.push({ id: 'pirateCove', group: g, col: cove.col, row: cove.row, baseY, isSea: false });
    }

    // 2) Barbarenlager: Anker für den Kriegsnebel (Geometrie im CityEnsembleRenderer)
    const camp = grid.getPoi('barbarianCamp');
    if (camp) {
      const g = new THREE.Group();
      const baseY = this._surfaceHeight(camp.x, camp.z);
      g.position.set(camp.x, baseY, camp.z);

      g.visible = false;
      this.scene.add(g);
      this._poiLandmarks.push({ id: 'barbarianCamp', group: g, col: camp.col, row: camp.row, baseY, isSea: false });
    }
  }

  /**
   * Synchronisiert 3D-Anker, Status-Marker und Ensemble-Geometrie nach einer dynamischen
   * Verlegung des Barbaren-Lagers (`campaign:campRespawned` mit `relocated: true`).
   */
  syncBarbarianCampPosition() {
    const camp = this._mapGrid.getPoi('barbarianCamp');
    if (!camp) return;
    const baseY = this._surfaceHeight(camp.x, camp.z);

    for (let i = 0; i < this._poiLandmarks.length; i++) {
      const poi = this._poiLandmarks[i];
      if (poi.id === 'barbarianCamp') {
        poi.col = camp.col;
        poi.row = camp.row;
        poi.baseY = baseY;
        poi.group.position.set(camp.x, baseY, camp.z);
        break;
      }
    }

    const marker = this._cityStatusMarkers.get('barbarianCamp');
    if (marker) {
      if (marker.romanBannerGroup) marker.romanBannerGroup.position.set(camp.x, baseY, camp.z);
      if (marker.razedGroup) marker.razedGroup.position.set(camp.x, baseY, camp.z);
    }

    this._cityEnsembles.rebuild();
  }

  /**
   * Baut leichtgewichtige 3D-Status-Marker für alle einnehmbaren/zerstörbaren Städte & Lager:
   * - Besetzt durch Rom (`occupied === true && faction === 'rome'`): Römisch-Rot/Gold-Vexillum-Banner
   * - Zerstört / geräumt (`razed === true`): dunkle Brand-/Asche-Stelle mit Trümmerblöcken & Rauch
   * Alle Geometrien & Materialien werden geteilt (geringe Draw-Calls, initial unsichtbar).
   */
  _buildCityConquestStatusMarkers() {
    const grid = this._mapGrid;
    const cities = grid.getAllCities();

    const poleGeo = new THREE.CylinderGeometry(0.055, 0.065, 2.35, 6);
    const crossGeo = new THREE.BoxGeometry(0.95, 0.08, 0.08);
    const finialGeo = new THREE.OctahedronGeometry(0.16, 0);
    // Bereits an ihren Platz verschoben, damit beide Tücher dieselbe Windwelle tragen
    const bannerGeo = new THREE.PlaneGeometry(0.86, 0.96, 6, 10).translate(0, 1.58, 0);
    const goldBandGeo = new THREE.PlaneGeometry(0.88, 0.14, 6, 2).translate(0, 1.15, 0);
    // Tuch hängt vor dem Mast (Radius 0,065) und unten weiter davor, weil der Wind es dort bis 0,12 bewegt
    for (const [geo, lift] of [[bannerGeo, 0], [goldBandGeo, 0.008]]) {
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const hang = Math.min(1, Math.max(0, (2.06 - pos.getY(i)) / 0.96));
        pos.setZ(i, 0.075 + 0.13 * hang + lift);
      }
      geo.computeVertexNormals();
    }

    const scorchGeo = createScorchGeometry();
    const rubbleGeo = createRubbleGeometry();

    const goldMat = new THREE.MeshStandardMaterial({
      color: '#eab308',
      emissive: '#78350f',
      emissiveIntensity: 0.28,
      metalness: 0.55,
      roughness: 0.32,
      flatShading: true,
    });
    const romanRedMat = new THREE.MeshStandardMaterial({
      color: '#b91c1c',
      emissive: '#450a0a',
      emissiveIntensity: 0.24,
      roughness: 0.65,
      side: THREE.DoubleSide,
    });
    const goldTrimMat = new THREE.MeshStandardMaterial({
      color: '#facc15',
      emissive: '#854d0e',
      emissiveIntensity: 0.3,
      roughness: 0.35,
      metalness: 0.5,
      side: THREE.DoubleSide,
    });
    const scorchMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
    const rubbleMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    const hanging = /** @type {const} */ ({ anchor: 'top', start: 2.06, size: 0.96, amplitude: 0.09 });
    applyWind(romanRedMat, this._seaTime, hanging);
    const bandMat = applyWind(goldTrimMat.clone(), this._seaTime, hanging);

    for (let i = 0; i < cities.length; i++) {
      const city = cities[i];
      if (!city || city.id === 'rome') continue;
      const baseY = this._surfaceHeight(city.x, city.z);

      // 1) Römisch-Rot/Gold-Banner für besetzte Städte/Lager
      const romanBannerGroup = new THREE.Group();
      romanBannerGroup.name = `RomanOccupationBanner_${city.id}`;
      romanBannerGroup.position.set(city.x + 0.25, baseY + 0.11, city.z + 0.2);
      romanBannerGroup.scale.setScalar(0.45);

      const pole = new THREE.Mesh(poleGeo, goldMat);
      pole.position.y = 1.18;
      const crossbar = new THREE.Mesh(crossGeo, goldMat);
      crossbar.position.set(0, 2.08, 0.035);
      const finial = new THREE.Mesh(finialGeo, goldMat);
      finial.position.y = 2.44;
      const cloth = new THREE.Mesh(bannerGeo, romanRedMat);
      const goldTrim = new THREE.Mesh(goldBandGeo, bandMat);
      const romanRing = new THREE.Mesh(
        new THREE.RingGeometry(1.18, 1.42, 20),
        goldTrimMat
      );
      romanRing.rotation.x = -Math.PI / 2;
      romanRing.position.set(-0.55, -0.13, -0.45);

      romanBannerGroup.add(pole, crossbar, finial, cloth, goldTrim, romanRing);
      romanBannerGroup.visible = false;
      this.scene.add(romanBannerGroup);

      // 2) Zerstörter Zustand (Brandstelle + Trümmer + Rauch-Silhouette)
      const razedGroup = new THREE.Group();
      razedGroup.name = `RazedMarker_${city.id}`;
      razedGroup.position.set(city.x, baseY, city.z);
      // Rom ist größer, also auch sein Trümmerfeld
      razedGroup.scale.setScalar(city.id === 'rome' ? 0.78 : 0.6);

      // Der Boden steigt und fällt: Brandfleck und Schutt an jedem Punkt aufs Gelände setzen
      const scorch = new THREE.Mesh(this._drapeOnGround(scorchGeo, city.x, city.z, 0.55, baseY, 0.02), scorchMat);
      const rubble = new THREE.Mesh(this._drapeOnGround(rubbleGeo, city.x, city.z, 0.55, baseY, -0.008), rubbleMat);
      rubble.castShadow = true;
      rubble.receiveShadow = true;
      razedGroup.add(scorch, rubble);

      razedGroup.visible = false;
      this.scene.add(razedGroup);

      this._cityStatusMarkers.set(city.id, { romanBannerGroup, razedGroup });
    }
    // Nur die angepassten Kopien bleiben in Gebrauch
    scorchGeo.dispose();
    rubbleGeo.dispose();
  }

  /** Kopie einer Geometrie, deren Höhen dem Gelände um (cx, cz) folgen (Gruppe mit Maßstab `scale`). */
  _drapeOnGround(source, cx, cz, scale, baseY, lift) {
    const geo = source.clone();
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const ground = this._surfaceHeight(cx + pos.getX(i) * scale, cz + pos.getZ(i) * scale);
      pos.setY(i, pos.getY(i) + (ground - baseY + lift) / scale);
    }
    geo.computeBoundingSphere();
    return geo;
  }

  /**
   * @param {string} factionId
   */
  _getCityFactionPalette(factionId) {
    return /** @type {any} */ (CITY_FACTION_PALETTE)[factionId] || CITY_FACTION_PALETTE.neutral;
  }

  /**
   * Liefert ein wiederverwendetes Banner-Material je Fraktion (geringe Draw-Calls).
   * @param {string} factionId
   * @returns {THREE.MeshStandardMaterial}
   */
  _getCityBannerMaterial(factionId) {
    const key = factionId || 'neutral';
    let mat = this._cityBannerMaterials.get(key);
    if (!mat) {
      const style = this._getCityFactionPalette(key);
      mat = new THREE.MeshStandardMaterial({
        color: style.banner,
        flatShading: true,
        roughness: 0.62,
        side: THREE.DoubleSide,
      });
      applyWind(mat, this._seaTime, { anchor: 'left', start: -0.075, size: 0.15, amplitude: 0.014 });
      this._cityBannerMaterials.set(key, mat);
    }
    return mat;
  }

  /**
   * Aktualisiert Stadt-Banner und Label-Farbe sofort nach einer Stadteroberung.
   * @param {any} city
   */
  _syncCityFactionVisual(city) {
    const visual = this._cityVisuals.get(city.id);
    if (!visual || visual.renderedFaction === city.faction) return;

    if (visual.bannerMesh) {
      visual.bannerMesh.material = this._getCityBannerMaterial(city.faction);
    }

    if (visual.labelSprite) {
      visual.group.remove(visual.labelSprite);
      if (visual.labelSprite.material?.map) {
        visual.labelSprite.material.map.dispose();
      }
      if (visual.labelSprite.material) {
        visual.labelSprite.material.dispose();
      }
      const style = this._getCityFactionPalette(city.faction);
      const nextLabel = this._createLabelSprite(city.name, {
        borderColor: style.border,
        textColor: '#fff8eb',
        fontSize: visual.fontSize,
      });
      nextLabel.position.set(0, visual.labelY, 0);
      nextLabel.center.set(0.5, 0);
      nextLabel.scale.set(visual.labelScale[0], visual.labelScale[1], 1);
      visual.group.add(nextLabel);
      visual.labelSprite = nextLabel;
    }

    visual.renderedFaction = city.faction;
  }

  /**
   * Steuert Sichtbarkeit, Eroberungs-/Zerstörungs-Zustand, 3D-Reichsgrenzen & Wasserstand
   * der POI-Marker (erst ab FOG_EXPLORED sichtbar oder bei DEV · Nebel: AUS).
   *
   * @param {import('../fog/fogOfWar.js').FogOfWarModule | null} fogOfWar
   * @param {boolean} devFogDisabled
   */
  updatePoiLandmarks(fogOfWar, devFogDisabled) {
    this._cityEnsembles.sync(isAqueductResearched(this._gameState, 'rome'));
    if (this._territoryBorderRenderer) {
      this._territoryBorderRenderer.update(this._gameState, fogOfWar, devFogDisabled);
    }

    for (let i = 0; i < this._poiLandmarks.length; i++) {
      const poi = this._poiLandmarks[i];
      const revealed = devFogDisabled || !fogOfWar || fogOfWar.isTileExplored('rome', poi.col, poi.row);
      const city = this._mapGrid.getCity(poi.id);
      const marker = this._cityStatusMarkers.get(poi.id);

      if (city && marker) {
        this._syncCityFactionVisual(city);
        const isRazed = Boolean(city.razed);
        const isRomanOccupied = !isRazed && city.faction === 'rome' && Boolean(city.occupied || city.italianCore);
        poi.group.visible = revealed && !isRazed;
        marker.razedGroup.visible = revealed && isRazed;
        marker.romanBannerGroup.visible = revealed && isRomanOccupied;
      } else {
        poi.group.visible = revealed;
      }
      this._cityEnsembles.setVisible(poi.id, poi.group.visible);

      if (poi.group.visible && poi.isSea) {
        poi.group.position.y = poi.baseY + this._waterOffset;
      }
    }
    this._fogView = fogOfWar;
    this._fogOff = devFogDisabled;
    this._cityEffects.update(this._seaTime.value, this._isCityRevealed);
  }

  /** @returns {boolean} */
  get isTerritoryBordersVisible() {
    return this._territoryBorderRenderer ? this._territoryBorderRenderer.isVisible : false;
  }

  /**
   * Schaltet die Sichtbarkeit der 3D-Reichsgrenzen um (auch im Pause-Modus).
   * @param {boolean} visible
   */
  setTerritoryBordersVisible(visible) {
    if (this._territoryBorderRenderer) {
      this._territoryBorderRenderer.setVisible(visible);
    }
  }

  /**
   * Zuschaltbares 2D-Logik-Overlay direkt aus MapGrid:
   * - Rot-Amber-Markierungen auf unpassierbaren Gebirgs-Blockaden
   * - Leuchtend grüne Markierungen auf strategischen Gebirgspässen (Engpässen)
   * - Dezente POI-Ankerpunkte für alle 5 geprüften Spawns
   */
  _buildLogicOverlay() {
    const grid = this._mapGrid;
    const group = new THREE.Group();
    group.visible = this._logicOverlayVisible;

    /** @type {Array<{ x: number, y: number, z: number }>} */
    const blockades = [];
    /** @type {Array<{ x: number, y: number, z: number }>} */
    const passes = [];

    for (let gz = 0; gz < grid.rows; gz++) {
      for (let gx = 0; gx < grid.cols; gx++) {
        const idx = grid.index(gx, gz);
        const tid = grid.terrain[idx];
        const { wx, wz } = grid.gridToWorld(gx, gz);
        const y = this._surfaceHeight(wx, wz) + 0.18;

        if (tid === TERRAIN_ID.MOUNTAIN || tid === TERRAIN_ID.STEEP_DUNES) {
          blockades.push({ x: wx, y: y + 0.65, z: wz });
        } else if (tid === TERRAIN_ID.MOUNTAIN_PASS) {
          passes.push({ x: wx, y: y + 0.22, z: wz });
        }
      }
    }

    const dummy = new THREE.Object3D();

    if (blockades.length > 0) {
      const geo = new THREE.PlaneGeometry(0.84, 0.84);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: '#ef4444',
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      });
      const mesh = new THREE.InstancedMesh(geo, mat, blockades.length);
      for (let i = 0; i < blockades.length; i++) {
        dummy.position.set(blockades[i].x, blockades[i].y, blockades[i].z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      group.add(mesh);
    }

    if (passes.length > 0) {
      const geo = new THREE.RingGeometry(0.22, 0.44, 6);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: '#34d399',
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.InstancedMesh(geo, mat, passes.length);
      for (let i = 0; i < passes.length; i++) {
        dummy.position.set(passes[i].x, passes[i].y, passes[i].z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      group.add(mesh);
    }

    // Alle 5 validierten POIs dezent im 2D-Logik-Overlay sichtbar machen
    const pois = grid.getAllPois();
    if (pois.length > 0) {
      const pinGeo = new THREE.OctahedronGeometry(0.65, 0);
      const pinMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
      const pinMesh = new THREE.InstancedMesh(pinGeo, pinMat, pois.length);
      const cLand = new THREE.Color('#f5c76b');
      const cSea = new THREE.Color('#38bdf8');

      for (let i = 0; i < pois.length; i++) {
        const poi = pois[i];
        const y = this._surfaceHeight(poi.x, poi.z);
        dummy.position.set(poi.x, y + 1.15, poi.z);
        dummy.rotation.set(0, Math.PI / 4, 0);
        dummy.scale.set(1, 1.35, 1);
        dummy.updateMatrix();
        pinMesh.setMatrixAt(i, dummy.matrix);
        pinMesh.setColorAt(i, poi.domain === 'land' ? cLand : cSea);

        if (poi.id !== 'rome') {
          const sprite = this._createLabelSprite(poi.name, {
            borderColor: poi.domain === 'land' ? '#f5c76b' : '#38bdf8',
            textColor: '#f8fafc',
            fontSize: 22,
          });
          sprite.position.set(poi.x, y + 2.8, poi.z);
          sprite.scale.set(5.2, 1.45, 1);
          group.add(sprite);
        }
      }
      pinMesh.instanceMatrix.needsUpdate = true;
      if (pinMesh.instanceColor) pinMesh.instanceColor.needsUpdate = true;
      group.add(pinMesh);
    }

    this._logicOverlayGroup = group;
    this.scene.add(group);
  }

  _buildHoverCursor() {
    const geo = new THREE.RingGeometry(0.54, 0.61, 6);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: '#f5c76b',
      transparent: true,
      opacity: 0.6,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const ring = new THREE.Mesh(geo, mat);
    ring.visible = false;
    ring.renderOrder = 10;
    this._hoverCursor = ring;
    this.scene.add(ring);
  }

  /**
   * Schaltet das 2D-Logik-Overlay (Gebirgs-Blockaden & Engpässe) um.
   * @param {boolean} visible
   */
  setLogicOverlayVisible(visible) {
    this._logicOverlayVisible = Boolean(visible);
    if (this._logicOverlayGroup) {
      this._logicOverlayGroup.visible = this._logicOverlayVisible;
    }
  }

  /** @returns {boolean} */
  get isLogicOverlayVisible() {
    return this._logicOverlayVisible;
  }

  /**
   * Projiziert eine 3D-Weltposition (z. B. Stadt/Lager) auf Client-Screen-Koordinaten.
   * Nutzt ein optionales Zielobjekt `out` für Zero-GC-Updates im Render-Loop.
   *
   * @param {number} wx
   * @param {number} wy
   * @param {number} wz
   * @param {{ x: number, y: number, inView: boolean }} [out]
   * @returns {{ x: number, y: number, inView: boolean }}
   */
  projectWorldToScreen(wx, wy, wz, out = { x: 0, y: 0, inView: false }) {
    const rect = this._canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      out.x = 0;
      out.y = 0;
      out.inView = false;
      return out;
    }

    this._scratchProj.set(wx, wy, wz);
    this._scratchProj.project(this.camera);

    out.inView = this._scratchProj.z >= -1 && this._scratchProj.z <= 1;
    out.x = rect.left + (this._scratchProj.x * 0.5 + 0.5) * rect.width;
    out.y = rect.top + (-this._scratchProj.y * 0.5 + 0.5) * rect.height;
    return out;
  }

  /**
   * Ermittelt per Raycast die 2D-Logikzelle unter dem Mauszeiger.
   * @param {number} clientX
   * @param {number} clientY
   */
  pickCellAtScreen(clientX, clientY) {
    const rect = this._canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    this._pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this._pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this._raycaster.setFromCamera(this._pointerNdc, this.camera);

    const pt = this._pickSurfacePoint();
    if (!pt) {
      this.hideHoverCursor();
      return null;
    }

    const cell = this._mapGrid.getCellAtWorld(pt.x, pt.z);
    if (!cell) {
      this.hideHoverCursor();
      return null;
    }

    if (this._hoverCursor && !TEST_AUS.sechseck) {
      this._hoverCursor.visible = true;
      const seaShift = cell.meta.category === 'sea' ? this._waterOffset : 0;
      const cursorY = this._surfaceHeight(cell.wx, cell.wz) + seaShift + 0.14;
      this._hoverCursor.position.set(cell.wx, cursorY, cell.wz);
      const cursorMat = /** @type {THREE.MeshBasicMaterial} */ (this._hoverCursor.material);
      if (cell.meta.isMountainBlockade) {
        cursorMat.color.set('#f87171');
      } else if (cell.meta.isBottleneck) {
        cursorMat.color.set('#34d399');
      } else if (cell.meta.category === 'sea') {
        cursorMat.color.set('#5eb4eb');
      } else {
        cursorMat.color.set('#f5c76b');
      }
    }

    return cell;
  }

  /**
   * Nächster Treffer des Zeiger-Strahls auf Gelände oder Meeresfläche. Bewusst ohne
   * Mesh-Raycast: der prüfte je Mausbewegung alle gut 230.000 Gelände-Dreiecke.
   * @returns {THREE.Vector3 | null}
   */
  _pickSurfacePoint() {
    const { origin, direction } = this._raycaster.ray;
    let distance = this._surface ? this._surface.raycast(origin, direction) : Infinity;

    if (this._waterMesh && direction.y < 0) {
      const t = (this._waterMesh.position.y - origin.y) / direction.y;
      if (
        t >= 0 &&
        t < distance &&
        this._mapGrid.edgeDistance(origin.x + direction.x * t, origin.z + direction.z * t) >= 0.02
      ) {
        distance = t;
      }
    }

    return distance === Infinity ? null : this._raycaster.ray.at(distance, this._pickPoint);
  }

  hideHoverCursor() {
    if (this._hoverCursor) {
      this._hoverCursor.visible = false;
    }
  }

  /**
   * Aktuelle vertikale Gezeiten-/Küsten-Abweichung der ebenen Wasseroberfläche gegenüber waterSurfaceY.
   * @returns {number}
   */
  getWaterOffset() {
    return this._waterOffset;
  }

  /**
   * Aktuelle absolute 3D-Y-Höhe der Wasseroberfläche.
   * @returns {number}
   */
  getCurrentWaterLevel() {
    return this._mapGrid.waterSurfaceY + this._waterOffset;
  }

  /**
   * Sanftes, globales Heben & Senken der ebenen Wasseroberfläche an allen Küsten
   * (erhält Küsten-Dynamik & Ufernässe ohne lokale Vertex-Wellen / wandernde Sechsecke).
   * Strikt an gameDeltaTime gekoppelt — friert bei Pause sauber ein.
   *
   * @param {number} gameDeltaTime
   */
  updateWater(gameDeltaTime) {
    if (!this._waterMesh || gameDeltaTime <= 0) return;
    this._waterSimTime += gameDeltaTime;
    this._waterOffset = Math.sin(this._waterSimTime * 1.45) * 0.055;
    this._waterMesh.position.y = this._mapGrid.waterSurfaceY + this._waterOffset;
    this._seaTime.value = this._waterSimTime;
    this._seaTide.value = this._waterOffset;
    this._clouds.uCloudOffset.value.set((this._waterSimTime * 0.0065) % 1, (this._waterSimTime * -0.0028) % 1);

    // Hafenschiffe wippen strikt über gameDeltaTime -> frieren bei Pause sofort ein
    this._cityEnsembles.updateBoats(this._waterSimTime, this._waterOffset);
    this._pirateCove?.update(this._waterSimTime);
  }

  resize() {
    const rect = this._canvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    this._renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Verknüpft den 3D-Kriegsnebel-Renderer (Shader-Injection) mit Terrain, Wasser, Bergen & Bäumen.
   * @param {import('../fog/fogRenderer.js').FogRenderer} fogRenderer
   */
  attachFogRenderer(fogRenderer) {
    this._fog = fogRenderer;
    for (let i = 0; i < this._fogMaterialTargets.length; i++) {
      const target = this._fogMaterialTargets[i];
      fogRenderer.applyToMaterial(target.material, target.mode);
    }
    this._riverRenderer?.injectFlow(this._seaTime);
    injectSeaShader(this._waterMesh.material, {
      depth: this._seaDepth,
      grid: this._mapGrid,
      time: this._seaTime,
      tide: this._seaTide,
    });
    this._shadeLandscape();
  }

  /**
   * Gemalter Boden und Wolkenschatten für Gelände, Meer, Flüsse und Gebirge.
   * Muss nach Kriegsnebel- und Strömungs-Injektion laufen (verkettet deren Shader).
   */
  _shadeLandscape() {
    const clouds = this._clouds;
    const detail = this._details.detailUniform;
    applySurfaceShading(this._terrainMaterial, { clouds });
    applyPaintedGround(this._terrainMaterial, this._landUniforms);
    applyRockDetail(this._terrainMaterial, detail);
    const ground = new GroundTextures();
    ground.apply(this._terrainMaterial);
    this._cityEnsembles.groundPaint.apply(this._terrainMaterial);
    this._details.finishShaders(clouds);
    this._floraLod.finishShaders(this._seaTime);
    applySurfaceShading(this._skirtMaterial, { clouds });
    applySurfaceShading(this._waterMesh.material, { clouds });
    if (this._riverRenderer?.material) applySurfaceShading(this._riverRenderer.material, { clouds });
    this._patchAtmosphere();
    this._patchBounceLight();
  }

  /** Gegenlicht in den Kronen und Talnebel (in dieser Reihenfolge: der Dunst liegt darüber). */
  _patchAtmosphere() {
    const plants = [this._getFloraMaterial(), ...this._floraLod.fogTargets.map((t) => t.material)];
    for (const material of plants) this._leafGlow.patch(material);
    for (const material of [this._terrainMaterial, this._riverRenderer?.material, ...plants]) this._haze.patch(material);
    for (const { material, mode } of this._details.fogTargets) if (mode === 'prop') this._haze.patch(material);
  }

  /** Umgebungslicht zuletzt anhängen (verkettet alle übrigen Shader-Injektionen). */
  _patchBounceLight() {
    const bounce = this._bounce;
    bounce.patch(this._terrainMaterial, 'ground');
    const city = this._cityEnsembles.materials;
    for (const material of [city.stone, city.marble, city.roof, city.model]) bounce.patch(material, 'prop');
    bounce.patch(this._getFloraMaterial(), 'prop');
    for (const { material } of this._floraLod.fogTargets) bounce.patch(material, 'prop');
  }

  /**
   * @param {0 | 1 | 2} level Sonnenschatten: 0 aus, 1 sparsam (nur Unbewegtes), 2 voll.
   * Die Einheiten selbst schaltet der UnitRenderer.
   */
  setShadowLevel(level) {
    this._sun.castShadow = level > 0;
    this._cityEnsembles.setFloatingShadows(level === 2);
    this._shadows.invalidate();
  }

  /** @param {boolean} enabled Farbiges Bodenlicht samt Abdunklung unter Bäumen und an Mauern. */
  setBounceLight(enabled) {
    this._bounce.setEnabled(enabled);
  }

  /** @param {boolean} enabled Dunst in den Alpen- und Apennin-Tälern. */
  setValleyHaze(enabled) {
    this._haze.setEnabled(enabled);
  }

  /** @param {boolean} enabled Warmes Durchscheinen der Baumkronen. */
  setLeafGlow(enabled) {
    this._leafGlow.setEnabled(enabled);
  }

  /** @param {boolean} enabled */
  setGodRays(enabled) {
    this._post.setRays(enabled);
  }

  /** Angaben für die Leistungsanzeige: Grafikkarte und Auflösung. */
  displayInfo() {
    const gl = this._renderer.getContext();
    if (!this._gpuName) {
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      this._gpuName = String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    }
    return {
      gpu: this._gpuName,
      width: gl.drawingBufferWidth,
      height: gl.drawingBufferHeight,
      cssWidth: this._canvas.clientWidth,
      cssHeight: this._canvas.clientHeight,
      devicePixelRatio: window.devicePixelRatio || 1,
      pixelRatio: this._renderer.getPixelRatio(),
      quality: 'Standard',
    };
  }

  /** Zähler des letzten Bildes ohne Kopie (nur lesen). */
  get renderStats() {
    return this._lastRenderStats;
  }

  /**
   * Liefert die zuletzt gemessenen WebGL-Draw-Calls & Dreiecke für den Inspector.
   */
  getRenderStats() {
    return Object.freeze({ ...this._lastRenderStats });
  }

  /**
   * Einmal vor dem ersten Bild: alle Shader übersetzen und Geometrien zur Grafikkarte laden,
   * auch für Dinge, die erst später auftauchen (Nah-Modelle, verborgene Städte).
   */
  warmUp() {
    this._floraLod.warmUp();
    this._cityEnsembles.warmUp();
    const hidden = [];
    const culled = [];
    this.scene.traverse((o) => {
      if (!o.visible) hidden.push(o);
      o.visible = true;
      if (o.frustumCulled) culled.push(o);
      o.frustumCulled = false;
    });
    this.scene.updateMatrixWorld();
    this._shadows.bypass = true;
    this._renderer.compile(this.scene, this.camera);
    this._renderer.render(this.scene, this.camera);
    this._post.render(this.camera, this._sunDirection);
    this._shadows.bypass = false;
    this._warmer.markAll();
    for (const o of hidden) o.visible = false;
    for (const o of culled) o.frustumCulled = true;
    this._shadows.invalidate();
  }

  render() {
    this._scaleMapLabels();
    // Pflanzen unter dem Pergament sind unsichtbar: gar nicht erst zeichnen
    if (this._fog && this._fog.revision !== this._fogRevision) {
      this._fogRevision = this._fog.revision;
      this._knownTiles.clear();
      this._culler.refresh();
      this._ground.update((x0, z0, x1, z1) => /** @type {any} */ (this._fog).isAreaKnown(x0, z0, x1, z1));
      this._details.forgetKnown();
    }
    this._culler.update(this.camera, this._isKeyShown);
    this._shadows.update(this.camera, this._details.shadowKey);
    this._warmer.update(this.camera);
    this._renderer.info.reset();
    this._renderer.render(this.scene, this.camera);
    this._post.render(this.camera, this._sunDirection);
    this._lastRenderStats.drawCalls = this._renderer.info.render.calls;
    this._lastRenderStats.triangles = this._renderer.info.render.triangles;
  }
}
