// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { TERRAIN_ID } from './terrainTypes.js';
import { MOUNTAIN_RANGES, MOUNTAIN_PASSES } from './italyGeography.js';
import { CityEnsembleRenderer, CITY_CLEAR_RADIUS } from './cityEnsembleRenderer.js';
import { RiverRenderer } from './riverRenderer.js';
import { RiverTerrain, TerrainSurface } from './riverTerrain.js';
import { TerritoryBorderRenderer } from './territoryBorderRenderer.js';
import { createPbrSet, createCloudTexture } from './pbrTextureFactory.js';
import { applySurfaceShading } from './surfaceShading.js';
import { createSkyEnvironment } from './skyEnvironment.js';
import { TabletopPost } from './tabletopPost.js';

/** Kompakte Fraktions-Farben für Stadt-Banner & Ortsnamen-Labels */
const CITY_FACTION_PALETTE = Object.freeze({
  rome: Object.freeze({ banner: '#b91c1c', border: '#e5a93c' }),
  etruscans: Object.freeze({ banner: '#c98a2e', border: '#e0a952' }),
  samnites: Object.freeze({ banner: '#4d7c52', border: '#7eb683' }),
  magna_graecia: Object.freeze({ banner: '#3b74a6', border: '#6ba8db' }),
  carthage: Object.freeze({ banner: '#7e2262', border: '#c062a6' }),
  barbarians: Object.freeze({ banner: '#6b645c', border: '#a8a29e' }),
  neutral: Object.freeze({ banner: '#788496', border: '#cbd5e1' }),
});

/**
 * Deterministischer Pseudo-Zufallswert [0..1] für reproduzierbare Low-Poly-Details.
 */
const FOAM_WIDTH = 0.55;
const FOAM_LIFT = 0.012;

function seededRand(a, b, seed = 1) {
  let n = Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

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
      powerPreference: 'high-performance',
    });
    this._renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this._renderer.shadowMap.enabled = true;
    this._renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this._renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this._renderer.toneMappingExposure = 1.06;
    this._renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Zähler umfassen den ganzen Frame (Schatten, Szene, Post-Processing)
    this._renderer.info.autoReset = false;
    this._post = new TabletopPost(this._renderer);
    this._pbr = {
      soil: createPbrSet('soil', this._renderer),
      rock: createPbrSet('rock', this._renderer),
      travertine: createPbrSet('travertine', this._renderer),
      terracotta: createPbrSet('terracotta', this._renderer),
      walnut: createPbrSet('walnut', this._renderer),
      brass: createPbrSet('brass', this._renderer),
    };
    /** Wolkenschatten; der Versatz wächst ausschließlich über gameDeltaTime. */
    this._clouds = {
      uCloudMap: { value: createCloudTexture() },
      uCloudOffset: { value: new THREE.Vector2() },
    };

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#7ec2e4');
    this.scene.fog = new THREE.FogExp2('#8ccae8', 0.0032);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.5, 420);

    this._raycaster = new THREE.Raycaster();
    this._pointerNdc = new THREE.Vector2();
    this._waterSimTime = 0;
    this._waterOffset = 0;
    this._foamTime = { value: 0 };
    /** @type {THREE.Mesh | null} */
    this._foamMesh = null;

    /** @type {THREE.Mesh | null} */
    this._terrainMesh = null;
    /** @type {THREE.Mesh | null} */
    this._waterMesh = null;
    /** @type {THREE.Group | null} */
    this._logicOverlayGroup = null;
    /** @type {THREE.Mesh | null} */
    this._hoverCursor = null;

    this._logicOverlayVisible = false;
    this._lastRenderStats = { drawCalls: 0, triangles: 0 };
    /** @type {Array<{ material: THREE.Material, mode: 'terrain' | 'water' | 'river' | 'prop' }>} */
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

    this._setupLighting();
    this._buildDioramaPlinth();
    this._buildTerrainMesh();
    this._buildDioramaSkirts();
    this._buildWaterMesh();
    this._buildRivers();
    this._buildMountainPeaks();
    this._cityEnsembles = new CityEnsembleRenderer({
      scene: this.scene,
      mapGrid: this._mapGrid,
      surface: this._surface,
      riverTerrain: this._riverTerrain,
    });
    this._buildMediterraneanTrees();
    this._buildMediterraneanGrasses();
    this._buildNorthAfricaPalms();
    this._buildAlpinePassMarkers();
    this._buildRomaMarker();
    this._buildCitiesAndPorts();
    this._buildRegionalFlora();
    this._buildSecondaryPoiMarkers();
    this._buildCityConquestStatusMarkers();
    this._territoryBorderRenderer = new TerritoryBorderRenderer({
      mapGrid: this._mapGrid,
      scene: this.scene,
    });
    this._buildLogicOverlay();
    this._buildHoverCursor();
    this._shadeCities();

    this.resize();
  }

  _setupLighting() {
    // IBL: Schattenseiten erhalten Himmelsblau von oben und warmen Bounce von unten
    this.scene.environment = createSkyEnvironment(this._renderer);
    this.scene.environmentIntensity = 0.3;

    const hemi = new THREE.HemisphereLight('#a6ccf0', '#7d6648', 0.55);
    hemi.position.set(0, 80, 0);
    this.scene.add(hemi);

    // Warme Mittelmeer-Nachmittagssonne aus Südwesten (-X, +Z), 36° Elevation
    const sun = new THREE.DirectionalLight('#fff0d4', 1.65);
    const elevation = THREE.MathUtils.degToRad(36);
    const horizontal = (Math.cos(elevation) * 110) / Math.SQRT2;
    sun.position.set(-horizontal, Math.sin(elevation) * 110, horizontal);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 2048;
    sun.shadow.mapSize.height = 2048;
    sun.shadow.bias = -0.00035;
    sun.shadow.normalBias = 0.022;
    this._fitShadowFrustum(sun);
    this.scene.add(sun);

    // Kühles Nordost-Streiflicht für plastische Gebirgskanten
    const rim = new THREE.DirectionalLight('#9cccf2', 0.3);
    rim.position.set(-58, 45, -52);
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
      corner.set(i & 1 ? halfX : -halfX, i & 2 ? 8 : -3.1, i & 4 ? halfZ : -halfZ);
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
    const w = this._mapGrid.worldWidth;
    const h = this._mapGrid.worldHeight;
    const group = new THREE.Group();

    // Innerer dunkler Tischsockel unter dem Meeresboden
    const baseGeo = new THREE.BoxGeometry(w + 3.6, 4.2, h + 3.6);
    const baseMat = new THREE.MeshStandardMaterial({
      color: '#2c221b',
      roughness: 0.48,
      metalness: 0.0,
    });
    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    baseMesh.position.set(0, -4.6, 0);
    baseMesh.receiveShadow = true;
    group.add(baseMesh);

    // Gestufter Kalkstein- & Bronze-Dioramarahmen an den 4 Außenkanten
    const rimMat = new THREE.MeshStandardMaterial({
      color: '#46372b',
      roughness: 0.48,
      metalness: 0.0,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: '#c79b4b',
      roughness: 0.32,
      metalness: 0.85,
    });
    const wood = { set: this._pbr.walnut, scale: 0.22, normalStrength: 0.5 };
    applySurfaceShading(baseMat, wood);
    applySurfaceShading(rimMat, wood);
    applySurfaceShading(trimMat, { set: this._pbr.brass, scale: 0.5, normalStrength: 0.35 });

    const thickness = 1.8;
    const rimHeight = 3.2;
    const rimY = -1.35;
    const halfRimX = w * 0.5 + thickness * 0.5;
    const halfRimZ = h * 0.5 + thickness * 0.5;
    const dummy = new THREE.Object3D();

    // 4 Rahmen-Seiten als 1 InstancedMesh (spart 3 Draw-Calls)
    const rimInstanced = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), rimMat, 4);
    const rimSpecs = [
      { pos: [0, rimY, -halfRimZ], scale: [w + thickness * 2, rimHeight, thickness] },
      { pos: [0, rimY, halfRimZ], scale: [w + thickness * 2, rimHeight, thickness] },
      { pos: [-halfRimX, rimY, 0], scale: [thickness, rimHeight, h] },
      { pos: [halfRimX, rimY, 0], scale: [thickness, rimHeight, h] },
    ];
    for (let i = 0; i < rimSpecs.length; i++) {
      dummy.position.set(rimSpecs[i].pos[0], rimSpecs[i].pos[1], rimSpecs[i].pos[2]);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(rimSpecs[i].scale[0], rimSpecs[i].scale[1], rimSpecs[i].scale[2]);
      dummy.updateMatrix();
      rimInstanced.setMatrixAt(i, dummy.matrix);
    }
    rimInstanced.instanceMatrix.needsUpdate = true;
    group.add(rimInstanced);

    // 4 Messing-Zierkanten als 1 InstancedMesh — exakt bündig auf Stoß an allen 4 Ecken (kein Überstand)
    const trimW = 0.45;
    const trimH = 0.24;
    const trimY = 0.28;
    const trimInstanced = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), trimMat, 4);
    const trimSpecs = [
      { pos: [0, trimY, -halfRimZ], scale: [2 * halfRimX + trimW, trimH, trimW] },
      { pos: [0, trimY, halfRimZ], scale: [2 * halfRimX + trimW, trimH, trimW] },
      { pos: [-halfRimX, trimY, 0], scale: [trimW, trimH, 2 * halfRimZ - trimW] },
      { pos: [halfRimX, trimY, 0], scale: [trimW, trimH, 2 * halfRimZ - trimW] },
    ];
    for (let i = 0; i < trimSpecs.length; i++) {
      dummy.position.set(trimSpecs[i].pos[0], trimSpecs[i].pos[1], trimSpecs[i].pos[2]);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(trimSpecs[i].scale[0], trimSpecs[i].scale[1], trimSpecs[i].scale[2]);
      dummy.updateMatrix();
      trimInstanced.setMatrixAt(i, dummy.matrix);
    }
    trimInstanced.instanceMatrix.needsUpdate = true;
    group.add(trimInstanced);

    this.scene.add(group);
  }

  _buildTerrainMesh() {
    const grid = this._mapGrid;
    this._riverTerrain = new RiverTerrain(grid);
    const cols = grid.cols;
    const rows = grid.rows;

    const segX = cols;
    const segZ = rows;
    const plane = new THREE.PlaneGeometry(grid.worldWidth, grid.worldHeight, segX, segZ);
    plane.rotateX(-Math.PI / 2);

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

      // Exakt dieselbe Vertex-Höhe wie MapGrid.getTerrainHeight(x, z)
      const finalY = grid.getVertexElevation(ix, iz);
      pos.setXYZ(i, vx, finalY, vz);
    }

    // 2) Nicht-indiziertes Mesh für gestochen scharfe Civ-6-Low-Poly-Facetten
    const faceted = plane.toNonIndexed();
    plane.dispose();
    faceted.computeVertexNormals();

    const fPos = faceted.attributes.position;
    const fNorm = faceted.attributes.normal;
    const colors = new Float32Array(fPos.count * 3);
    const color = new THREE.Color();
    // Kräftige mediterrane Civ-6-Farbpalette nach Reliefkarte (grüne Tiefländer -> gold-ocker Apennin-Hügel)
    const cDeepSeaBed = new THREE.Color('#174c6e');
    const cShallowSand = new THREE.Color('#2d829e');
    const cBeach = new THREE.Color('#d9c496');
    const cCoastGrass = new THREE.Color('#6f9948');
    const cWetSand = new THREE.Color('#d9c496');
    const cPlainsFertile = new THREE.Color('#5ca63b');
    const cPlainsLush = new THREE.Color('#70b543');
    const cPlainsSun = new THREE.Color('#9bc555');
    const cHillsFoothill = new THREE.Color('#8db84d');
    const cHillsOlive = new THREE.Color('#c2b557');
    const cHillsCrest = new THREE.Color('#b59b5c');
    const cHillsLimestone = new THREE.Color('#bc9f68');
    const cForest = new THREE.Color('#437f3b');
    const cPassRoad = new THREE.Color('#dbb56b');
    const cAlpValley = new THREE.Color('#4f7e3d');
    const cRockWarm = new THREE.Color('#7c7a76');
    const cRockSlate = new THREE.Color('#5b6472');
    const cEtnaBasalt = new THREE.Color('#4f4846');
    const cEtnaAsh = new THREE.Color('#6c6460');
    const cSardiniaRock = new THREE.Color('#86816f');
    const cSnow = new THREE.Color('#f4f6f8');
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
      } else if (tid === TERRAIN_ID.MOUNTAIN_PASS) {
        // Klar erkennbarer, heller Gebirgspass-Sattel
        color.copy(cPassRoad);
      } else if (tid === TERRAIN_ID.MOUNTAIN || cy > 2.95) {
        const isEtnaZone = cz > 28 && cx > 12;
        const isSardiniaZone = cx < -20 && cz > 4;

        if (isEtnaZone) {
          // Geschlossenes, proportionales Ätna-Vulkanrelief direkt im DEM-Terrain (dunkler Basalt -> Asche/Schnee)
          // Schnee bleibt der Alpen-Hochlage vorbehalten: Ätna-Gipfel aus heller Asche
          if (cy > 3.85 && ny > 0.52) {
            color.copy(cEtnaAsh);
          } else {
            const slopeT = Math.max(0, Math.min(1, (cy - 1.7) / 2.2));
            color.copy(cHillsOlive).lerp(cEtnaBasalt, 0.45 + slopeT * 0.55);
          }
        } else if (isSardiniaZone) {
          // Kompaktes mediterranes Mittelgebirge auf Sardinien (keine Alpen-Schneespitzen)
          const sardT = Math.max(0, Math.min(1, (cy - 1.6) / 1.5));
          color.copy(cHillsFoothill).lerp(cSardiniaRock, 0.35 + sardT * 0.55);
        } else if (cy < 2.65 && ny > 0.68) {
          // Grüne Alpentäler & bewaldete Vorberge zwischen den Hauptkämmen
          const vT = Math.max(0, Math.min(1, (cy - 1.6) / 1.05));
          color.copy(cAlpValley).lerp(cRockWarm, vT * 0.62);
        } else if (cz < -28 && cy > 4.75 && ny > 0.54) {
          // Schneebedeckte Hochalpen-Kämme (steile Felswände bleiben felsig!)
          const snowT = Math.min(1, (cy - 4.75) / 1.15);
          color.copy(cRockSlate).lerp(cSnow, 0.42 + snowT * 0.58);
        } else if (cy > 3.7) {
          // Übergangszone: kühler Alpenschiefer mit ersten Schneerinnen
          const highT = Math.min(1, (cy - 3.7) / 1.15);
          color.copy(cRockWarm).lerp(cRockSlate, 0.5 + highT * 0.45);
          if (cz < -28 && ny > 0.72) {
            color.lerp(cSnow, highT * 0.38);
          }
        } else {
          // Untere Felsflanken: warmer Kalkstein/Granit ins grüne Tal übergehend
          const midT = Math.max(0, Math.min(1, (cy - 2.2) / 1.6));
          color.copy(cAlpValley).lerp(cRockWarm, 0.45 + midT * 0.55);
        }
      } else if (coastDist < 1.15 && cy < 0.62) {
        // Sonnige mediterrane Sand- und Kalksteinküste
        color.copy(cBeach).lerp(cCoastGrass, Math.max(0, Math.min(1, (cy - 0.2) / 0.16)));
      } else if (tid === TERRAIN_ID.FOREST) {
        color.copy(cForest).lerp(cPlainsLush, 0.18 + moisture * 0.28);
      } else if (tid === TERRAIN_ID.HILLS) {
        // Organisches mediterranes Hügelland: von grünen Ausläufern über Oliv bis zu warmen gold-ocker Kuppen
        const hillT = Math.min(1, Math.max(0, (cy - 1.15) / 1.35));
        if (hillT < 0.48) {
          color.copy(cHillsFoothill).lerp(cHillsOlive, hillT / 0.48);
        } else {
          color.copy(cHillsOlive).lerp(cHillsCrest, (hillT - 0.48) / 0.52);
        }
        // Feuchtere Nord-/Westhänge bleiben etwas grüner, sonnige Südhänge wärmer
        if (moisture > 0.54) {
          color.lerp(cPlainsLush, (moisture - 0.54) * 0.3);
        }
      } else {
        // Fruchtbare grüne Tiefländer (Po-Ebene, Latium/Rom, Kampanien, Apulien)
        const northFertility = Math.max(0, Math.min(1, (-cz - 14) / 26));
        const southWarmth = Math.max(0, Math.min(1, (cz + 22) / 76));
        color.copy(cPlainsLush).lerp(cPlainsSun, 0.22 + southWarmth * 0.42);
        if (northFertility > 0) {
          color.lerp(cPlainsFertile, northFertility * 0.48);
        }
        // Küstengras-Saum zwischen Sandstrand und Binnenland
        if (coastDist < 2.6) {
          color.lerp(cCoastGrass, Math.min(0.85, (2.6 - coastDist) / 1.4));
        }
        if (cy > 1.05) {
          const apronBlend = Math.min(0.45, (cy - 1.05) * 0.72);
          color.lerp(cHillsFoothill, apronBlend);
        }
      }

      // Steile Flanken leicht abtönen: bei Hügeln warmer Kalkstein, bei Nordafrika warmer Sandstein
      const isNorthAfricaTile =
        tid === TERRAIN_ID.DESERT_PLAINS ||
        tid === TERRAIN_ID.DUNES ||
        tid === TERRAIN_ID.OASIS ||
        tid === TERRAIN_ID.STEEP_DUNES;
      if (tid === TERRAIN_ID.HILLS) {
        if (ny < 0.8) {
          const softSlopeT = Math.min(0.28, (0.8 - ny) * 1.15);
          color.lerp(cHillsLimestone, softSlopeT);
        }
      } else if (!isNorthAfricaTile && ny < 0.74 && cy > 0.65 && tid !== TERRAIN_ID.MOUNTAIN_PASS) {
        const cliffT = Math.min(0.65, (0.74 - ny) * 1.9);
        color.lerp(cRockWarm, cliffT);
      }

      // Feuchter Sandsaum: jede Facette, die das Band Wasserlinie ±0.04 schneidet
      const y0 = fPos.getY(i);
      const y1 = fPos.getY(i + 1);
      const y2 = fPos.getY(i + 2);
      const minY = Math.min(y0, y1, y2);
      const maxY = Math.max(y0, y1, y2);
      if (minY <= grid.waterSurfaceY + 0.04 && maxY >= grid.waterSurfaceY - 0.04) {
        color.copy(cWetSand);
      }
      color.offsetHSL(0, 0.03, shadeJitter);

      for (let k = 0; k < 3; k++) {
        colors[(i + k) * 3] = color.r;
        colors[(i + k) * 3 + 1] = color.g;
        colors[(i + k) * 3 + 2] = color.b;
      }
    }

    const geometry = this._carveRiverValleys(fPos.array, colors);
    faceted.dispose();
    this._surface = new TerrainSurface(geometry.attributes.position.array, grid);

    // Schaum dort, wo eine Facette die Wasserlinie kreuzt (nicht im höher liegenden Flussbett)
    const foamVerts = [];
    const foamEdge = [];
    const gPos = geometry.attributes.position;
    const level = grid.waterSurfaceY;
    for (let i = 0; i < gPos.count; i += 3) {
      const a = gPos.getY(i);
      const b = gPos.getY(i + 1);
      const c = gPos.getY(i + 2);
      if (Math.min(a, b, c) >= level || Math.max(a, b, c) <= level) continue;
      const q = this._riverTerrain.query(gPos.getX(i), gPos.getZ(i));
      if (q && q.edge < q.bankW && q.strength > 0.5) continue;
      this._appendShoreSegment(gPos, geometry.attributes.normal, i, foamVerts, foamEdge);
    }

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.88,
      metalness: 0.0,
    });
    this._fogMaterialTargets.push({ material: terrainMat, mode: 'terrain' });

    const mesh = new THREE.Mesh(geometry, terrainMat);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    mesh.name = 'MediterraneanTerrain';
    this._terrainMesh = mesh;
    this.scene.add(mesh);
    this._buildShoreFoam(foamVerts, foamEdge);
  }

  /**
   * Unterteilt die Facetten entlang der Flüsse fein und formt darin Bett und Böschung.
   * Facetten außerhalb der Flusstäler bleiben unverändert.
   */
  _carveRiverValleys(src, srcColors) {
    const N = 5;
    const rivers = this._riverTerrain;
    const positions = [];
    const colors = [];
    const cBed = new THREE.Color('#6f9c93');
    const cWet = new THREE.Color('#a8996f');
    const cSand = new THREE.Color('#cdb988');
    const base = new THREE.Color();
    const color = new THREE.Color();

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

      base.setRGB(srcColors[i], srcColors[i + 1], srcColors[i + 2]);
      // Stützpunkte liegen auf gemeinsamen Kanten identisch -> keine Risse zu Nachbarfacetten
      let affected = false;
      const grid = [];
      for (let u = 0; u <= N; u++) {
        grid.push([]);
        for (let v = 0; v <= N - u; v++) {
          const w = N - u - v;
          const p = [0, 1, 2].map((k) => (src[i + k] * w + src[i + 3 + k] * u + src[i + 6 + k] * v) / N);
          const q = rivers.query(p[0], p[2]);
          color.copy(base);
          if (q) {
            affected = true;
            // Weicher Verlauf Bett -> nasser Saum -> Sand -> Wiese
            const amount = rivers.influence(q, p[1]);
            const jitter = (seededRand(Math.round(p[0] * 20), Math.round(p[2] * 20), 83) - 0.5) * 0.08;
            const edge = q.edge + jitter;
            color.lerp(cSand, amount * Math.max(0, Math.min(0.85, 1 - (edge - q.bankW * 0.5) / 0.3)));
            color.lerp(cWet, amount * Math.max(0, Math.min(1, 1 - (edge - 0.02) / 0.1)));
            color.lerp(cBed, amount * Math.max(0, Math.min(1, (-edge - 0.02) / 0.1)));
            p[1] = rivers.shape(p[0], p[2], p[1]);
          }
          grid[u].push([...p, color.r, color.g, color.b]);
        }
      }
      if (!affected) {
        for (let k = 0; k < 9; k++) {
          positions.push(src[i + k]);
          colors.push(srcColors[i + k]);
        }
        continue;
      }
      const emit = (...tri) => {
        for (const p of tri) {
          positions.push(p[0], p[1], p[2]);
          colors.push(p[3], p[4], p[5]);
        }
      };
      for (let u = 0; u < N; u++) {
        for (let v = 0; v < N - u; v++) {
          emit(grid[u][v], grid[u + 1][v], grid[u][v + 1]);
          if (u + v < N - 1) emit(grid[u + 1][v], grid[u + 1][v + 1], grid[u][v + 1]);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    return geo;
  }

  /** Höhe der sichtbaren Oberfläche (inkl. Flusstäler), mindestens Meeresspiegel. */
  _surfaceHeight(x, z) {
    return this._surface.heightAt(x, z);
  }

  /**
   * Schneidet eine Terrain-Facette mit der Wasserlinie und legt seewärts einen schmalen Streifen an.
   * Die horizontale Facettennormale zeigt bei einem Höhenfeld bergab, also aufs Wasser hinaus.
   */
  _appendShoreSegment(fPos, fNorm, i, verts, edge) {
    const level = this._mapGrid.waterSurfaceY;
    const pts = [];
    for (let k = 0; k < 3; k++) {
      const a = i + k;
      const b = i + ((k + 1) % 3);
      const ya = fPos.getY(a) - level;
      const yb = fPos.getY(b) - level;
      if (ya < 0 === yb < 0) continue;
      const t = ya / (ya - yb);
      pts.push([
        fPos.getX(a) + (fPos.getX(b) - fPos.getX(a)) * t,
        fPos.getZ(a) + (fPos.getZ(b) - fPos.getZ(a)) * t,
      ]);
    }
    const len = Math.hypot(fNorm.getX(i), fNorm.getZ(i));
    if (pts.length !== 2 || len < 1e-4) return;
    const ox = (fNorm.getX(i) / len) * FOAM_WIDTH;
    const oz = (fNorm.getZ(i) / len) * FOAM_WIDTH;
    const [p, q] = pts;
    const quad = [
      [p[0], p[1], 0], [q[0], q[1], 0], [q[0] + ox, q[1] + oz, 1],
      [p[0], p[1], 0], [q[0] + ox, q[1] + oz, 1], [p[0] + ox, p[1] + oz, 1],
    ];
    for (const [x, z, e] of quad) {
      verts.push(x, 0, z);
      edge.push(e);
    }
  }

  /** Animierte Uferschaum-Linie (1 Draw-Call); uTime läuft ausschließlich über updateWater. */
  _buildShoreFoam(verts, edge) {
    if (verts.length === 0) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('aEdge', new THREE.Float32BufferAttribute(edge, 1));
    const mat = new THREE.MeshBasicMaterial({
      color: '#e4f3f0',
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'ShoreFoam';
    mesh.position.y = this._mapGrid.waterSurfaceY + FOAM_LIFT;
    mesh.renderOrder = 4;
    this._foamMesh = mesh;
    this.scene.add(mesh);
  }

  /** Ergänzt den Schaum-Shader, ohne die zuvor injizierte Kriegsnebel-Logik zu ersetzen. */
  _injectFoamShader(material) {
    const fogCompile = material.onBeforeCompile;
    material.customProgramCacheKey = () => 'chronicle-foam-v1';
    material.onBeforeCompile = (shader, renderer) => {
      fogCompile.call(material, shader, renderer);
      shader.uniforms.uTime = this._foamTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
        attribute float aEdge;
        varying float vEdge;
        varying vec2 vFoamXZ;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        vEdge = aEdge;
        vFoamXZ = position.xz;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
        uniform float uTime;
        varying float vEdge;
        varying vec2 vFoamXZ;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
        float wobble = sin(vFoamXZ.x * 2.3 + uTime * 1.1) * sin(vFoamXZ.y * 2.9 - uTime * 0.8);
        float line = 1.0 - smoothstep(0.08, 0.34, vEdge + wobble * 0.1);
        float wave = fract(vEdge * 1.1 - uTime * 0.32 + wobble * 0.18);
        float surf = smoothstep(0.0, 0.14, wave) * (1.0 - smoothstep(0.14, 0.34, wave)) * (1.0 - vEdge);
        diffuseColor.a *= clamp(line * (0.6 + 0.2 * wobble) + surf * 0.55, 0.0, 0.85);`);
    };
    material.needsUpdate = true;
  }

  /**
   * Schließt alle 4 Außenkanten des Dioramas lückenlos mit einer geologischen
   * Querschnittswand (Sandstein-/Erdschichten unter Land, Tiefseeschicht unter Wasser)
   * bis tief in den dunklen Holzsockel — als 1 zusammengeführtes Mesh (1 Draw-Call).
   */
  _buildDioramaSkirts() {
    const grid = this._mapGrid;
    const cols = grid.cols;
    const rows = grid.rows;
    const halfW = grid.halfWidth;
    const halfH = grid.halfHeight;
    const waterY = grid.waterSurfaceY;
    const bottomY = -3.1;

    const totalSegments = cols * 2 + rows * 2;
    const vertsPerSegment = 3 * 6; // 3 geologische Bänder × 2 Dreiecke × 3 Vertices
    const positions = new Float32Array(totalSegments * vertsPerSegment * 3);
    const colors = new Float32Array(totalSegments * vertsPerSegment * 3);

    const cNaTopSand = new THREE.Color('#d4a86a');
    const cNaTopOchre = new THREE.Color('#bc7f48');
    const cNaMidRock = new THREE.Color('#8e5633');
    const cEuTopSoil = new THREE.Color('#7a6248');
    const cEuTopStone = new THREE.Color('#847b6e');
    const cEuMidRock = new THREE.Color('#5a4b3d');
    const cDeepBaseRock = new THREE.Color('#37271c');

    const cSeaEdgeShallow = new THREE.Color('#2d829e');
    const cSeaEdgeDeep = new THREE.Color('#174c6e');
    const cSeaBedRock = new THREE.Color('#2a3a45');
    const cSeaBaseDark = new THREE.Color('#292019');

    const tmpTop = new THREE.Color();
    const tmpMid = new THREE.Color();
    const tmpBot = new THREE.Color();

    let vCursor = 0;

    /**
     * Schreibt ein vertikal orientiertes Quad (CCW von außen betrachtet) mit Vertex-Farbe.
     * (x0, z0) liegt von außen gesehen links, (x1, z1) rechts.
     */
    const pushQuad = (x0, z0, x1, z1, yTop0, yTop1, yBot0, yBot1, col) => {
      // Dreieck 1: TopLeft -> BotLeft -> BotRight
      positions[vCursor * 3] = x0;
      positions[vCursor * 3 + 1] = yTop0;
      positions[vCursor * 3 + 2] = z0;
      colors[vCursor * 3] = col.r;
      colors[vCursor * 3 + 1] = col.g;
      colors[vCursor * 3 + 2] = col.b;
      vCursor += 1;

      positions[vCursor * 3] = x0;
      positions[vCursor * 3 + 1] = yBot0;
      positions[vCursor * 3 + 2] = z0;
      colors[vCursor * 3] = col.r;
      colors[vCursor * 3 + 1] = col.g;
      colors[vCursor * 3 + 2] = col.b;
      vCursor += 1;

      positions[vCursor * 3] = x1;
      positions[vCursor * 3 + 1] = yBot1;
      positions[vCursor * 3 + 2] = z1;
      colors[vCursor * 3] = col.r;
      colors[vCursor * 3 + 1] = col.g;
      colors[vCursor * 3 + 2] = col.b;
      vCursor += 1;

      // Dreieck 2: TopLeft -> BotRight -> TopRight
      positions[vCursor * 3] = x0;
      positions[vCursor * 3 + 1] = yTop0;
      positions[vCursor * 3 + 2] = z0;
      colors[vCursor * 3] = col.r;
      colors[vCursor * 3 + 1] = col.g;
      colors[vCursor * 3 + 2] = col.b;
      vCursor += 1;

      positions[vCursor * 3] = x1;
      positions[vCursor * 3 + 1] = yBot1;
      positions[vCursor * 3 + 2] = z1;
      colors[vCursor * 3] = col.r;
      colors[vCursor * 3 + 1] = col.g;
      colors[vCursor * 3 + 2] = col.b;
      vCursor += 1;

      positions[vCursor * 3] = x1;
      positions[vCursor * 3 + 1] = yTop1;
      positions[vCursor * 3 + 2] = z1;
      colors[vCursor * 3] = col.r;
      colors[vCursor * 3 + 1] = col.g;
      colors[vCursor * 3 + 2] = col.b;
      vCursor += 1;
    };

    /**
     * Erzeugt 3 geologische Querschnittsbänder für ein Außenkanten-Segment.
     */
    const pushEdgeSegment = (vx0, vz0, vx1, vz1, cellCol, cellRow) => {
      const x0 = -halfW + vx0 * grid.cellSize;
      const z0 = -halfH + vz0 * grid.cellSize;
      const x1 = -halfW + vx1 * grid.cellSize;
      const z1 = -halfH + vz1 * grid.cellSize;

      const raw0 = grid.getVertexElevation(vx0, vz0);
      const raw1 = grid.getVertexElevation(vx1, vz1);
      const cIdx = grid.index(cellCol, cellRow);
      const tid = grid.terrain[cIdx];
      const isNA = grid.isNorthAfrica[cIdx] === 1;
      const isLandSeg = raw0 > waterY || raw1 > waterY || (tid !== TERRAIN_ID.DEEP_SEA && tid !== TERRAIN_ID.COASTAL_SEA);
      const jitter = (seededRand(cellCol, cellRow, 913) - 0.5) * 0.04;

      if (isLandSeg) {
        const y0 = Math.max(waterY, raw0);
        const y1 = Math.max(waterY, raw1);
        const m10 = Math.max(-0.35, y0 - 0.52);
        const m11 = Math.max(-0.35, y1 - 0.52);
        const m20 = -0.95;
        const m21 = -0.95;

        if (isNA) {
          tmpTop.copy(tid === TERRAIN_ID.DUNES ? cNaTopSand : cNaTopOchre);
          tmpMid.copy(cNaMidRock);
        } else {
          tmpTop.copy(tid === TERRAIN_ID.MOUNTAIN ? cEuTopStone : cEuTopSoil);
          tmpMid.copy(cEuMidRock);
        }
        tmpBot.copy(cDeepBaseRock);
        tmpTop.offsetHSL(0, 0.01, jitter);
        tmpMid.offsetHSL(0, 0, jitter * 0.7);

        pushQuad(x0, z0, x1, z1, y0, y1, m10, m11, tmpTop);
        pushQuad(x0, z0, x1, z1, m10, m11, m20, m21, tmpMid);
        pushQuad(x0, z0, x1, z1, m20, m21, bottomY, bottomY, tmpBot);
      } else {
        const bed0 = Math.max(-2.35, Math.min(waterY - 0.16, raw0));
        const bed1 = Math.max(-2.35, Math.min(waterY - 0.16, raw1));
        const sub0 = Math.max(bottomY + 0.3, bed0 - 0.48);
        const sub1 = Math.max(bottomY + 0.3, bed1 - 0.48);

        const shallowT = tid === TERRAIN_ID.COASTAL_SEA ? 0.65 : 0.15;
        tmpTop.copy(cSeaEdgeDeep).lerp(cSeaEdgeShallow, shallowT);
        tmpMid.copy(cSeaBedRock);
        tmpBot.copy(cSeaBaseDark);
        tmpTop.offsetHSL(0, 0.01, jitter * 0.5);

        pushQuad(x0, z0, x1, z1, waterY, waterY, bed0, bed1, tmpTop);
        pushQuad(x0, z0, x1, z1, bed0, bed1, sub0, sub1, tmpMid);
        pushQuad(x0, z0, x1, z1, sub0, sub1, bottomY, bottomY, tmpBot);
      }
    };

    // 1) Südwand (z = +halfH, Normal +Z): West -> Ost
    for (let ix = 0; ix < cols; ix++) {
      pushEdgeSegment(ix, rows, ix + 1, rows, ix, rows - 1);
    }
    // 2) Nordwand (z = -halfH, Normal -Z): Ost -> West
    for (let ix = cols - 1; ix >= 0; ix--) {
      pushEdgeSegment(ix + 1, 0, ix, 0, ix, 0);
    }
    // 3) Westwand (x = -halfW, Normal -X): Nord -> Süd
    for (let iz = 0; iz < rows; iz++) {
      pushEdgeSegment(0, iz, 0, iz + 1, 0, iz);
    }
    // 4) Ostwand (x = +halfW, Normal +X): Süd -> Nord
    for (let iz = rows - 1; iz >= 0; iz--) {
      pushEdgeSegment(cols, iz + 1, cols, iz, cols - 1, iz);
    }

    const skirtGeo = new THREE.BufferGeometry();
    skirtGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    skirtGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    skirtGeo.computeVertexNormals();

    const skirtMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.88,
      metalness: 0.04,
    });
    this._fogMaterialTargets.push({ material: skirtMat, mode: 'terrain' });
    this._skirtMaterial = skirtMat;

    const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
    skirtMesh.receiveShadow = true;
    skirtMesh.castShadow = true;
    skirtMesh.name = 'DioramaGeologicalSkirts';
    this.scene.add(skirtMesh);
  }

  _buildWaterMesh() {
    const grid = this._mapGrid;
    const segX = 64;
    const segZ = 70;
    // Minimal eingerückt, damit das Wasser-Mesh niemals durch die Querschnittswände flimmert
    const geo = new THREE.PlaneGeometry(grid.worldWidth - 0.06, grid.worldHeight - 0.06, segX, segZ);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const ix = i % (segX + 1);
      const iz = Math.floor(i / (segX + 1));
      if (ix > 0 && ix < segX && iz > 0 && iz < segZ) {
        pos.setX(i, pos.getX(i) + (seededRand(ix, iz, 301) - 0.5) * 0.65);
        pos.setZ(i, pos.getZ(i) + (seededRand(ix, iz, 307) - 0.5) * 0.65);
      }
    }

    const faceted = geo.toNonIndexed();
    geo.dispose();

    const fPos = faceted.attributes.position;
    const colors = new Float32Array(fPos.count * 4);

    const cDeep = new THREE.Color('#174c6e');
    const cMid = new THREE.Color('#206789');
    const cTurquoise = new THREE.Color('#2d829e');
    const cShallow = new THREE.Color('#4a9fae');
    const tmp = new THREE.Color();

    const coastAt = (col, row) => {
      const c = Math.max(0, Math.min(grid.cols - 1, col));
      const r = Math.max(0, Math.min(grid.rows - 1, row));
      return grid.coastDistance[grid.index(c, r)];
    };
    const sampleCoast = (x, z) => {
      const u = (x + grid.halfWidth) / grid.cellSize - 0.5;
      const v = (z + grid.halfHeight) / grid.cellSize - 0.5;
      const c = Math.floor(u);
      const r = Math.floor(v);
      const fx = u - c;
      const fz = v - r;
      const top = coastAt(c, r) * (1 - fx) + coastAt(c + 1, r) * fx;
      const bottom = coastAt(c, r + 1) * (1 - fx) + coastAt(c + 1, r + 1) * fx;
      return top * (1 - fz) + bottom * fz;
    };

    for (let i = 0; i < fPos.count; i++) {
      const x = fPos.getX(i);
      const z = fPos.getZ(i);
      const coast = sampleCoast(x, z);

      // Flachwasser transluzent, Tiefsee nahezu deckend
      let alpha = 0.92;
      if (coast > -1.6) {
        const shallow = Math.max(0, Math.min(1, (coast + 1.6) / 1.4));
        tmp.copy(cTurquoise).lerp(cShallow, shallow);
        alpha = 0.78 - shallow * 0.22;
      } else if (coast > -5.5) {
        const t = (-coast - 1.6) / 3.9;
        tmp.copy(cTurquoise).lerp(cMid, t);
        alpha = 0.78 + t * 0.14;
      } else {
        tmp.copy(cMid).lerp(cDeep, Math.min(1, (-coast - 5.5) / 14));
      }
      const glint = (seededRand(Math.round(x), Math.round(z), 503) - 0.5) * 0.03;
      tmp.offsetHSL(0, 0.02, glint);

      // Alle Vertices bleiben zueinander perfekt eben (y = 0 im lokalen Mesh-Raum) -> keine wandernden Sechsecke!
      fPos.setY(i, 0);
      colors[i * 4] = tmp.r;
      colors[i * 4 + 1] = tmp.g;
      colors[i * 4 + 2] = tmp.b;
      colors[i * 4 + 3] = alpha;
    }

    faceted.setAttribute('color', new THREE.BufferAttribute(colors, 4));
    faceted.computeVertexNormals();

    const waterMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      transparent: true,
      roughness: 0.22,
      metalness: 0.12,
    });
    this._fogMaterialTargets.push({ material: waterMat, mode: 'water' });

    const mesh = new THREE.Mesh(faceted, waterMat);
    mesh.position.y = grid.waterSurfaceY;
    mesh.receiveShadow = true;
    mesh.name = 'MediterraneanWater';
    this._waterMesh = mesh;
    this.scene.add(mesh);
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
    });
    if (this._riverRenderer.material) {
      this._fogMaterialTargets.push({ material: this._riverRenderer.material, mode: 'river' });
    }
  }

  /**
   * Erzeugt eine prozedurale, längliche Civ-6-/Alpen-Gebirgsmassiv-Geometrie mit
   * mehrgipfligem Grat (statt enger Kegelspitzen), facettierten Felsrippen und
   * eingebrannten Höhen-/Neigungs-Farben (Talgrün -> Fels -> Schneegrat).
   * @param {{ withSnow: boolean, volcanic?: boolean }} opts
   */
  _createSculptedRidgeGeometry({ withSnow, volcanic = false }) {
    const N = 12;
    /** @type {Array<[number, number, number]>} */
    const baseRing = [];
    /** @type {Array<[number, number, number]>} */
    const midRing = [];
    /** @type {Array<[number, number, number]>} */
    const crestRing = [];

    for (let i = 0; i < N; i++) {
      const theta = (i / N) * Math.PI * 2;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);

      // Organische Felsrippen & Ausläufer (asymmetrisch für plastische Diorama-Schatten)
      const buttress =
        1.0 +
        0.2 * Math.cos(3 * theta + 0.55) +
        0.13 * Math.sin(5 * theta - 0.7) +
        0.07 * Math.cos(2 * theta + 1.1);

      const xStretch = volcanic ? 1.18 : 1.62;
      const zStretch = volcanic ? 1.05 : 0.78;

      // Unterer breiter Fuß (leicht unter 0 verankert, damit nichts an Hängen schwebt)
      baseRing.push([cos * xStretch * buttress, -0.22, -sin * zStretch * buttress]);

      // Mittlere Schulter-Rippen mit charakteristischen Erosions-Kerben
      const midRib = 0.62 + 0.14 * Math.sin(4 * theta + 0.35) + 0.08 * Math.cos(3 * theta);
      const midY = 0.34 + 0.13 * Math.cos(3 * theta - 0.4) + 0.06 * Math.sin(5 * theta);
      midRing.push([cos * xStretch * midRib, midY, -sin * zStretch * midRib * 0.92]);

      // Länglicher 3-Gipfel-Kamm (Hauptgipfel + West-/Ost-Schultergrate statt einzelner Kegelspitze)
      const ux = cos * (volcanic ? 0.32 : 0.9);
      const uz = -sin * (volcanic ? 0.28 : 0.085);
      let uy;
      if (volcanic) {
        uy = 0.88 + 0.12 * Math.cos(2 * theta + 0.4);
      } else {
        // Zentraler Hauptgipfel (~1.0), Nebengipfel links/rechts (~0.76–0.84), Sättel dazwischen (~0.66)
        const centerPeak = Math.exp(-Math.pow((ux - 0.04) / 0.34, 2)) * 0.36;
        const leftPeak = Math.exp(-Math.pow((ux + 0.66) / 0.26, 2)) * 0.2;
        const rightPeak = Math.exp(-Math.pow((ux - 0.68) / 0.28, 2)) * 0.23;
        uy = 0.64 + centerPeak + leftPeak + rightPeak;
      }
      crestRing.push([ux, uy, uz]);
    }

    /** @type {number[]} */
    const positions = [];
    const pushTri = (a, b, c) => {
      positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    };

    // 1) Unterer Flanken-Gürtel (Base -> Mid) & oberer Grat-Gürtel (Mid -> Crest)
    for (let i = 0; i < N; i++) {
      const next = (i + 1) % N;
      pushTri(baseRing[i], baseRing[next], midRing[next]);
      pushTri(baseRing[i], midRing[next], midRing[i]);
      pushTri(midRing[i], midRing[next], crestRing[next]);
      pushTri(midRing[i], crestRing[next], crestRing[i]);
    }

    // 2) Schmaler Grat-Abschluss oben (wasserdicht von Ost- über Mittel- bis Westspitze, Normale +Y)
    const half = N / 2;
    pushTri(crestRing[0], crestRing[1], crestRing[N - 1]);
    for (let i = 1; i < half - 1; i++) {
      const northE = crestRing[i];
      const northW = crestRing[i + 1];
      const southE = crestRing[N - i];
      const southW = crestRing[N - i - 1];
      pushTri(northE, northW, southW);
      pushTri(northE, southW, southE);
    }
    pushTri(crestRing[half - 1], crestRing[half], crestRing[half + 1]);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.computeVertexNormals();

    // Facettenfarben nach Höhe & Neigung (Civ-6-Plastizität: Talgrün -> Fels -> Schneegrat)
    const posAttr = geo.attributes.position;
    const normAttr = geo.attributes.normal;
    const colors = new Float32Array(posAttr.count * 3);

    const cBase = new THREE.Color(volcanic ? '#4c4643' : withSnow ? '#5c6b53' : '#617a4d');
    const cRockLight = new THREE.Color(volcanic ? '#615853' : withSnow ? '#8a857d' : '#8c8678');
    const cRockDark = new THREE.Color(volcanic ? '#423c3a' : withSnow ? '#5c6574' : '#6c6a63');
    const cCrestStone = new THREE.Color(volcanic ? '#746c67' : '#a39c8e');
    const cSnow = new THREE.Color('#f4f6f8');
    const cSnowShadow = new THREE.Color('#cddbf0');
    const tmp = new THREE.Color();

    for (let i = 0; i < posAttr.count; i += 3) {
      const cy = (posAttr.getY(i) + posAttr.getY(i + 1) + posAttr.getY(i + 2)) / 3;
      const nx = (normAttr.getX(i) + normAttr.getX(i + 1) + normAttr.getX(i + 2)) / 3;
      const ny = (normAttr.getY(i) + normAttr.getY(i + 1) + normAttr.getY(i + 2)) / 3;
      const nz = (normAttr.getZ(i) + normAttr.getZ(i + 1) + normAttr.getZ(i + 2)) / 3;

      // Warme Sonnenseite (SO) vs. kühle Schattenseite (NW) für starke Civ-6-Reliefwirkung
      const sunFactor = Math.max(0, Math.min(1, 0.5 + (nx * 0.45 + nz * 0.45)));

      if (withSnow && cy > 0.6 && ny > 0.42) {
        const snowMix = Math.min(1, (cy - 0.58) / 0.28);
        tmp.copy(cSnowShadow).lerp(cSnow, 0.35 + sunFactor * 0.65);
        if (snowMix < 0.95) {
          const rockCol = cRockDark.clone().lerp(cRockLight, sunFactor);
          tmp.lerp(rockCol, (1 - snowMix) * 0.6);
        }
      } else if (cy < 0.24) {
        const t = Math.max(0, Math.min(1, (cy + 0.1) / 0.34));
        const rockCol = cRockDark.clone().lerp(cRockLight, sunFactor);
        tmp.copy(cBase).lerp(rockCol, t * 0.78);
      } else {
        tmp.copy(cRockDark).lerp(cRockLight, sunFactor);
        if (!withSnow && cy > 0.62) {
          tmp.lerp(cCrestStone, Math.min(0.65, (cy - 0.62) * 1.8));
        }
      }

      for (let k = 0; k < 3; k++) {
        colors[(i + k) * 3] = tmp.r;
        colors[(i + k) * 3 + 1] = tmp.g;
        colors[(i + k) * 3 + 2] = tmp.b;
      }
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  }

  /**
   * Ermittelt den Tangenten-Winkel (in Radianten für rotation.y) entlang des nächsten
   * Gebirgszugs, damit längliche Massive natürlich dem Alpenbogen folgen.
   * @param {number} wx
   * @param {number} wz
   */
  _getNearestMountainTangentAngle(wx, wz) {
    let bestDist = Infinity;
    let bestAngle = 0;

    for (let r = 0; r < MOUNTAIN_RANGES.length; r++) {
      const pts = MOUNTAIN_RANGES[r].points;
      for (let i = 0; i < pts.length - 1; i++) {
        const ax = pts[i][0];
        const az = pts[i][1];
        const bx = pts[i + 1][0];
        const bz = pts[i + 1][1];
        const vx = bx - ax;
        const vz = bz - az;
        const lenSq = vx * vx + vz * vz;
        const t = lenSq > 1e-9 ? Math.max(0, Math.min(1, ((wx - ax) * vx + (wz - az) * vz) / lenSq)) : 0;
        const cx = ax + t * vx;
        const cz = az + t * vz;
        const d = Math.hypot(wx - cx, wz - cz);
        if (d < bestDist) {
          bestDist = d;
          // Three.js rotation.y dreht +X auf (cos(a), 0, -sin(a)) => Winkel = atan2(-vz, vx)
          bestAngle = Math.atan2(-vz, vx);
        }
      }
    }
    return bestAngle;
  }

  /**
   * Erzeugt plastische, tief im DEM-Gelände verankerte Alpen-Hauptgrat-Akzente.
   * Sizilien (Ätna), Sardinien und Korsika werden zu 100 % geschlossen und rissfrei
   * direkt über das einheitliche 2D-Höhenfeld (_terrainMesh) modelliert — keinerlei
   * aufgesetzte Einzel-Bergkegel mehr auf den Inseln!
   */
  _buildMountainPeaks() {
    const grid = this._mapGrid;
    /** @type {Array<{ gx: number, gz: number, wx: number, wz: number, elev: number }>} */
    const candidates = [];

    for (let gz = 2; gz < grid.rows - 2; gz++) {
      for (let gx = 2; gx < grid.cols - 2; gx++) {
        const idx = grid.index(gx, gz);
        if (grid.terrain[idx] !== TERRAIN_ID.MOUNTAIN) continue;

        const { wx, wz } = grid.gridToWorld(gx, gz);
        // Ausschließlich für die hohen Alpen-Hauptkämme im Norden (keine aufgesetzten Kegel auf Inseln!)
        if (wz >= -34) continue;

        const elev = grid.elevation[idx];
        if (elev < 4.75) continue;

        let nearPass = false;
        for (let dz = -2; dz <= 2 && !nearPass; dz++) {
          for (let dx = -2; dx <= 2; dx++) {
            const nIdx = grid.index(gx + dx, gz + dz);
            if (grid.terrain[nIdx] === TERRAIN_ID.MOUNTAIN_PASS) {
              nearPass = true;
              break;
            }
          }
        }
        if (nearPass) continue;

        candidates.push({ gx, gz, wx, wz, elev });
      }
    }

    candidates.sort((a, b) => {
      if (b.elev !== a.elev) return b.elev - a.elev;
      return a.gz !== b.gz ? a.gz - b.gz : a.gx - b.gx;
    });

    /** @type {Array<{ x: number, y: number, z: number, sx: number, sy: number, sz: number, rot: number, tint: THREE.Color }>} */
    const snowRidges = [];
    /** @type {Array<{ x: number, z: number }>} */
    const placed = [];

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      let tooClose = false;
      for (let p = 0; p < placed.length; p++) {
        if (Math.hypot(c.wx - placed[p].x, c.wz - placed[p].z) < 4.6) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const tangentAngle = this._getNearestMountainTangentAngle(c.wx, c.wz);
      const angleJitter = (seededRand(c.gx, c.gz, 967) - 0.5) * 0.36;
      const rot = tangentAngle + angleJitter;
      const groundY = grid.getTerrainHeight(c.wx, c.wz);

      const tint = new THREE.Color('#ffffff');
      tint.offsetHSL(0, 0, (seededRand(c.gx, c.gz, 947) - 0.5) * 0.06);

      const lengthScale = 2.0 + seededRand(c.gx, c.gz, 937) * 0.85;
      const depthScale = 1.65 + seededRand(c.gx, c.gz, 953) * 0.55;
      const heightScale = 2.15 + Math.min(1.65, (c.elev - 4.7) * 0.42) + seededRand(c.gx, c.gz, 929) * 0.65;

      // Tief in den DEM-Sockel eingelassen (groundY - 1.15), sodass niemals Spalten/Löcher entstehen
      snowRidges.push({
        x: c.wx,
        y: groundY - 1.15,
        z: c.wz,
        sx: lengthScale,
        sy: heightScale,
        sz: depthScale,
        rot,
        tint,
      });
      placed.push({ x: c.wx, z: c.wz });
    }

    if (snowRidges.length === 0) return;

    const geo = this._createSculptedRidgeGeometry({ withSnow: true });
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.78,
      metalness: 0.0,
    });
    this._peakMaterial = mat;
    this._fogMaterialTargets.push({ material: mat, mode: 'prop' });

    const mesh = new THREE.InstancedMesh(geo, mat, snowRidges.length);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < snowRidges.length; i++) {
      const p = snowRidges[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.rot, 0);
      dummy.scale.set(p.sx, p.sy, p.sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, p.tint);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.scene.add(mesh);
  }

  /**
   * Standortabhängige Bäume per InstancedMesh: Fichten (Alpen & hoher Apennin), Zypressen (Hügel),
   * Schirmpinien und silbrig-grüne Olivenhaine (Ebenen Mittel- & Süditaliens).
   */
  _buildMediterraneanTrees() {
    const grid = this._mapGrid;
    /** @type {Record<'fir' | 'cypress' | 'pine' | 'olive', Array<{ x: number, y: number, z: number, scale: number, rot: number, color: THREE.Color }>>} */
    const trees = { fir: [], cypress: [], pine: [], olive: [] };
    const baseColors = {
      fir: new THREE.Color('#2d5233'),
      cypress: new THREE.Color('#2f5f34'),
      pine: new THREE.Color('#4a7f38'),
      olive: new THREE.Color('#93a982'),
    };

    for (let gz = 1; gz < grid.rows - 1; gz++) {
      for (let gx = 1; gx < grid.cols - 1; gx++) {
        const idx = grid.index(gx, gz);
        const tid = grid.terrain[idx];
        if (tid !== TERRAIN_ID.FOREST && tid !== TERRAIN_ID.HILLS && tid !== TERRAIN_ID.PLAINS) continue;

        const { wx, wz } = grid.gridToWorld(gx, gz);
        const elev = grid.elevation[idx];

        // Natürliche Hain-Cluster statt gleichmäßiger Rasterpunkte
        const cluster =
          (seededRand(Math.floor(gx / 3), Math.floor(gz / 3), 1301) +
            seededRand(Math.floor((gx + 1) / 3), Math.floor((gz + 1) / 3), 1307)) *
          0.5;
        const isNorth = wz < -28;
        const isPlain = tid === TERRAIN_ID.PLAINS;
        // Olivenhaine: zusammenhängende Flecken in den Ebenen südlich der Po-Ebene
        const isGrove = isPlain && !isNorth && seededRand(Math.floor(gx / 4), Math.floor(gz / 4), 1319) > 0.8;

        let chance = 0;
        if (tid === TERRAIN_ID.FOREST) {
          chance = 0.42 + cluster * 0.34;
        } else if (tid === TERRAIN_ID.HILLS) {
          if (isNorth) chance = cluster > 0.36 ? 0.4 : 0.12;
          else if (elev < 2.08) chance = cluster > 0.42 ? 0.22 + (cluster - 0.42) * 0.25 : 0.05;
          else chance = cluster > 0.5 ? 0.18 : 0.04;
        } else if (grid.coastDistance[idx] > 1.7) {
          chance = isGrove ? 0.5 : cluster > 0.72 ? 0.09 : 0;
        }
        if (chance <= 0 || seededRand(gx, gz, 1201) > chance) continue;

        const count = isGrove || (tid === TERRAIN_ID.FOREST && cluster > 0.58) ? 2 : 1;

        for (let t = 0; t < count; t++) {
          const tx = wx + (seededRand(gx, gz, 1213 + t * 17) - 0.5) * 0.82;
          const tz = wz + (seededRand(gx, gz, 1229 + t * 19) - 0.5) * 0.82;
          if (!this._canPlaceFlora(tx, tz)) continue;

          const pick = seededRand(gx, gz, 1237 + t * 23);
          let kind;
          if (isGrove) kind = 'olive';
          else if (isNorth) kind = tid === TERRAIN_ID.PLAINS ? (pick < 0.5 ? 'cypress' : 'pine') : 'fir';
          else if (tid === TERRAIN_ID.HILLS && elev >= 2.08) kind = 'fir';
          else if (tid === TERRAIN_ID.PLAINS) kind = pick < 0.6 ? 'pine' : 'olive';
          else kind = pick < 0.6 ? 'cypress' : 'pine';

          const color = baseColors[kind].clone();
          color.offsetHSL(0, 0, (seededRand(gx, gz, 1267 + t) - 0.5) * 0.06);
          // Zur Stadt hin kleiner, damit keine Krone das Miniatur-Diorama überragt
          const nearCity = Math.min(1, 0.3 + ((this._cityDistance(tx, tz) - CITY_CLEAR_RADIUS) / 1.8) * 0.7);

          trees[kind].push({
            x: tx,
            y: this._surfaceHeight(tx, tz) - 0.05,
            z: tz,
            scale: (0.68 + seededRand(gx, gz, 1277 + t) * 0.54) * nearCity * (kind === 'fir' ? 0.82 : 1),
            rot: seededRand(gx, gz, 1283 + t) * Math.PI * 2,
            color,
          });
        }
      }
    }

    const material = (params) => {
      const mat = new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.85, ...params });
      this._fogMaterialTargets.push({ material: mat, mode: 'prop' });
      return mat;
    };

    // Fichte: zwei gestufte Nadelkegel
    const firLow = new THREE.ConeGeometry(0.42, 0.7, 6).translate(0, 0.55, 0).toNonIndexed();
    const firTop = new THREE.ConeGeometry(0.3, 0.68, 6).translate(0, 0.98, 0).toNonIndexed();
    const firGeo = new THREE.BufferGeometry();
    for (const name of ['position', 'normal']) {
      const merged = [...firLow.attributes[name].array, ...firTop.attributes[name].array];
      firGeo.setAttribute(name, new THREE.Float32BufferAttribute(merged, 3));
    }
    firLow.dispose();
    firTop.dispose();

    this._addTreeInstances('AlpineFirs', firGeo, material(), trees.fir);
    this._addTreeInstances(
      'Cypresses',
      new THREE.ConeGeometry(0.19, 1.5, 6).translate(0, 0.8, 0),
      material(),
      trees.cypress
    );
    this._addTreeInstances(
      'UmbrellaPines',
      new THREE.DodecahedronGeometry(0.5, 0).scale(1.3, 0.42, 1.3).translate(0, 1.02, 0),
      material(),
      trees.pine
    );
    this._addTreeInstances(
      'OliveTrees',
      new THREE.IcosahedronGeometry(0.32, 0).scale(1.15, 0.8, 1.15).translate(0, 0.48, 0),
      material(),
      trees.olive
    );
    const trunkMat = material({ color: '#6b4d36', roughness: 0.9 });
    this._addTreeInstances(
      'PineTrunks',
      new THREE.CylinderGeometry(0.05, 0.08, 1.0, 5).translate(0, 0.5, 0),
      trunkMat,
      trees.pine,
      false
    );
    this._addTreeInstances(
      'OliveTrunks',
      new THREE.CylinderGeometry(0.06, 0.1, 0.36, 5).translate(0, 0.18, 0),
      trunkMat,
      trees.olive,
      false
    );
  }

  _addTreeInstances(name, geo, mat, list, tinted = true) {
    if (list.length === 0) {
      geo.dispose();
      return;
    }
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    mesh.name = name;
    mesh.castShadow = true;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (tinted) mesh.setColorAt(i, t.color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.scene.add(mesh);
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

  _isCityExclusionZone(x, z) {
    return this._isNearCity(x, z, CITY_CLEAR_RADIUS) || this._nearHarbor(x, z);
  }

  /** Flüsse und Passwege; die Straße Roma–Hafen prüft _canPlaceFlora punktgenau. */
  _isRiverOrRoad(col, row) {
    const grid = this._mapGrid;
    return grid.hasRiverAtTile(col, row) || grid.terrain[grid.index(col, row)] === TERRAIN_ID.MOUNTAIN_PASS;
  }

  /** Verbindliche Prüfung für jede Vegetations-Instanz an ihrer endgültigen Position. */
  _canPlaceFlora(x, z) {
    const grid = this._mapGrid;
    const col = Math.floor((x + grid.halfWidth) / grid.cellSize);
    const row = Math.floor((z + grid.halfHeight) / grid.cellSize);
    return (
      grid.isPassable(col, row, 'land') &&
      !this._isRiverOrRoad(col, row) &&
      !((this._riverTerrain.query(x, z)?.edge ?? 1) < 0.4) &&
      !this._cityEnsembles.isOccupied(x, z) &&
      this._cityEnsembles.roadDistance(x, z) > 0.3 &&
      !this._isCityExclusionZone(x, z) &&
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
    const cPoplar = new THREE.Color('#5f9440');
    const cMacchia = new THREE.Color('#586f33');
    const cBloom = new THREE.Color('#9a8f3c');
    const cFoothill = new THREE.Color('#3c6436');
    const cDryScrub = new THREE.Color('#7d7a45');

    for (let gz = 1; gz < grid.rows - 1; gz++) {
      for (let gx = 1; gx < grid.cols - 1; gx++) {
        const idx = grid.index(gx, gz);
        const tid = grid.terrain[idx];
        const isDesert = tid === TERRAIN_ID.DESERT_PLAINS || tid === TERRAIN_ID.DUNES;
        if (tid !== TERRAIN_ID.PLAINS && tid !== TERRAIN_ID.HILLS && !isDesert) continue;
        const { wx, wz } = grid.gridToWorld(gx, gz);

        const coast = grid.coastDistance[idx];
        const riverside =
          grid.hasRiverAtTile(gx - 1, gz) ||
          grid.hasRiverAtTile(gx + 1, gz) ||
          grid.hasRiverAtTile(gx, gz - 1) ||
          grid.hasRiverAtTile(gx, gz + 1);
        const foothill =
          grid.terrain[grid.index(gx - 1, gz)] === TERRAIN_ID.MOUNTAIN ||
          grid.terrain[grid.index(gx + 1, gz)] === TERRAIN_ID.MOUNTAIN ||
          grid.terrain[grid.index(gx, gz - 1)] === TERRAIN_ID.MOUNTAIN ||
          grid.terrain[grid.index(gx, gz + 1)] === TERRAIN_ID.MOUNTAIN;
        const patch = seededRand(Math.floor(gx / 3), Math.floor(gz / 3), 2401);

        let kind = null;
        if (isDesert) {
          // Trockene Macchia im nordafrikanischen Hinterland
          if (coast >= 1.6 && patch > 0.45 && seededRand(gx, gz, 2427) < (tid === TERRAIN_ID.DUNES ? 0.1 : 0.3)) {
            kind = 'scrub';
          }
        } else if (riverside && seededRand(gx, gz, 2411) < 0.38) kind = 'poplar';
        else if (coast >= 0.8 && coast < 2.4 && patch > 0.55 && seededRand(gx, gz, 2417) < 0.5) kind = 'macchia';
        else if (foothill && seededRand(gx, gz, 2423) < 0.32) kind = 'foothill';
        if (!kind) continue;

        const count = kind === 'poplar' ? 2 : 3;
        for (let k = 0; k < count; k++) {
          const x = wx + (seededRand(gx, gz, 2431 + k * 7) - 0.5) * 0.85;
          const z = wz + (seededRand(gx, gz, 2441 + k * 11) - 0.5) * 0.85;
          if (!this._canPlaceFlora(x, z)) continue;
          const y = this._surfaceHeight(x, z);
          const size = 0.75 + seededRand(gx, gz, 2447 + k * 13) * 0.5;
          const tall = kind === 'poplar';
          plants.push({
            x,
            z,
            y: y + (tall ? 0.34 : 0.07) * size,
            sx: (tall ? 0.13 : 0.19) * size,
            sy: (tall ? 0.42 : 0.12) * size,
            rot: seededRand(gx, gz, 2459 + k) * Math.PI * 2,
            color: tall ? cPoplar : kind === 'scrub' ? cDryScrub : kind === 'foothill' ? cFoothill : k === 1 ? cBloom : cMacchia,
          });
        }
      }
    }

    if (plants.length === 0) return;

    const mat = new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.86 });
    this._fogMaterialTargets.push({ material: mat, mode: 'prop' });
    const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), mat, plants.length);
    mesh.name = 'RegionalFlora';
    mesh.castShadow = true;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < plants.length; i++) {
      const p = plants[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.rot, 0);
      dummy.scale.set(p.sx, p.sy, p.sx);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, p.color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.scene.add(mesh);
  }

  /**
   * Feine Low-Poly-Grasbüschel & mediterrane Macchia als 1 einziges InstancedMesh (+1 Draw-Call).
   * Verteilt frische Wiesengräser in den Tiefländern (Po, Latium, Kampanien, Apulien) sowie
   * gold-olive Hügelgräser entlang des Apennin-Rückgrats und Siziliens.
   */
  _buildMediterraneanGrasses() {
    const grid = this._mapGrid;
    /** @type {Array<{ x: number, y: number, z: number, sx: number, sy: number, rot: number, color: THREE.Color }>} */
    const tufts = [];

    const cMeadowLush = new THREE.Color('#64b542');
    const cMeadowBright = new THREE.Color('#83c850');
    const cHillOlive = new THREE.Color('#9eb54d');
    const cHillGold = new THREE.Color('#c8b056');
    const cWoodland = new THREE.Color('#47823c');

    for (let gz = 1; gz < grid.rows - 1; gz++) {
      for (let gx = 1; gx < grid.cols - 1; gx++) {
        const idx = grid.index(gx, gz);
        const tid = grid.terrain[idx];
        if (tid !== TERRAIN_ID.PLAINS && tid !== TERRAIN_ID.HILLS && tid !== TERRAIN_ID.FOREST) continue;

        const coastDist = grid.coastDistance[idx];
        if (coastDist < 1.05) continue;

        const { wx, wz } = grid.gridToWorld(gx, gz);

        // Sanfte Wiesen-/Macchia-Cluster (organische Grasfelder statt Rauschen)
        const patch =
          (seededRand(Math.floor(gx / 2), Math.floor(gz / 2), 1601) +
            seededRand(Math.floor((gx + 1) / 3), Math.floor((gz + 1) / 3), 1609)) *
          0.5;

        let chance = 0;
        if (tid === TERRAIN_ID.PLAINS) {
          chance = patch > 0.36 ? 0.34 : 0.08;
        } else if (tid === TERRAIN_ID.HILLS) {
          chance = patch > 0.34 ? 0.36 : 0.1;
        } else {
          chance = patch > 0.5 ? 0.18 : 0.04;
        }

        if (seededRand(gx, gz, 1619) > chance) continue;

        const elev = grid.elevation[idx];
        const count = patch > 0.68 ? 2 : 1;

        for (let k = 0; k < count; k++) {
          const jx = (seededRand(gx, gz, 1627 + k * 13) - 0.5) * 0.85;
          const jz = (seededRand(gx, gz, 1637 + k * 17) - 0.5) * 0.85;
          const tx = wx + jx;
          const tz = wz + jz;
          if (!this._canPlaceFlora(tx, tz)) continue;

          const c = new THREE.Color();
          if (tid === TERRAIN_ID.HILLS) {
            const ht = Math.min(1, Math.max(0, (elev - 1.25) / 1.2));
            c.copy(cHillOlive).lerp(cHillGold, ht * 0.78);
          } else if (tid === TERRAIN_ID.FOREST) {
            c.copy(cWoodland).lerp(cMeadowLush, 0.35);
          } else {
            const southT = Math.max(0, Math.min(1, (wz + 26) / 74));
            c.copy(cMeadowLush).lerp(cMeadowBright, 0.25 + southT * 0.45);
          }
          c.offsetHSL(0, 0.02, (seededRand(gx, gz, 1657 + k) - 0.5) * 0.06);

          const scaleBase = 0.42 + seededRand(gx, gz, 1663 + k) * 0.34;
          tufts.push({
            x: tx,
            y: this._surfaceHeight(tx, tz) - 0.02,
            z: tz,
            sx: scaleBase * (0.9 + seededRand(gx, gz, 1669 + k) * 0.35),
            sy: scaleBase * (tid === TERRAIN_ID.HILLS ? 0.78 : 0.95),
            rot: seededRand(gx, gz, 1693 + k) * Math.PI * 2,
            color: c,
          });
        }
      }
    }

    if (tufts.length === 0) return;

    // Kompakter Low-Poly-Grasbüschel aus 3 geneigten Halm-Dreiecken (nur 3 Dreiecke pro Büschel!)
    const bladeVerts = [];
    const angles = [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3];
    for (let b = 0; b < 3; b++) {
      const a = angles[b];
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const px = -sin * 0.2;
      const pz = cos * 0.2;
      const tipX = cos * 0.16;
      const tipZ = sin * 0.16;
      const h = b === 0 ? 0.46 : b === 1 ? 0.38 : 0.42;

      bladeVerts.push(
        cos * 0.06 - px, 0, sin * 0.06 - pz,
        cos * 0.06 + px, 0, sin * 0.06 + pz,
        tipX, h, tipZ
      );
    }

    const tuftGeo = new THREE.BufferGeometry();
    tuftGeo.setAttribute('position', new THREE.Float32BufferAttribute(bladeVerts, 3));
    tuftGeo.computeVertexNormals();

    const tuftMat = new THREE.MeshStandardMaterial({
      flatShading: true,
      roughness: 0.88,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    this._fogMaterialTargets.push({ material: tuftMat, mode: 'prop' });

    const instanced = new THREE.InstancedMesh(tuftGeo, tuftMat, tufts.length);
    instanced.receiveShadow = true;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < tufts.length; i++) {
      const t = tufts[i];
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.set(t.sx, t.sy, t.sx);
      dummy.updateMatrix();
      instanced.setMatrixAt(i, dummy.matrix);
      instanced.setColorAt(i, t.color);
    }
    instanced.instanceMatrix.needsUpdate = true;
    if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
    this.scene.add(instanced);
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
   * Low-Poly-Oasenpalmen für Nordafrika (OASIS & fruchtbare Küstenstreifen) per InstancedMesh (2 Draw-Calls).
   * Registriert am Fog-Shader (mode: 'prop'), damit im unerkundeten Pergament nichts heraussticht.
   */
  _buildNorthAfricaPalms() {
    const grid = this._mapGrid;
    /** @type {Array<{ x: number, y: number, z: number, scale: number, rot: number, tilt: number, color: THREE.Color }>} */
    const palms = [];

    const cPalm1 = new THREE.Color('#4d853a');
    const cPalm2 = new THREE.Color('#6ba147');
    const cPalm3 = new THREE.Color('#3f7031');

    for (let gz = 1; gz < grid.rows - 1; gz++) {
      for (let gx = 1; gx < grid.cols - 1; gx++) {
        const idx = grid.index(gx, gz);
        const tid = grid.terrain[idx];
        if (tid !== TERRAIN_ID.OASIS && tid !== TERRAIN_ID.DESERT_PLAINS) continue;

        const { wx, wz } = grid.gridToWorld(gx, gz);

        const coastDist = grid.coastDistance[idx];
        const chance = tid === TERRAIN_ID.OASIS ? 0.56 : coastDist > 0.9 && coastDist < 2.2 ? 0.08 : 0.015;
        if (seededRand(gx, gz, 2111) > chance) continue;

        const count = tid === TERRAIN_ID.OASIS ? 2 : 1;
        for (let t = 0; t < count; t++) {
          const ox = (seededRand(gx, gz, 2131 + t * 17) - 0.5) * 0.68;
          const oz = (seededRand(gx, gz, 2143 + t * 19) - 0.5) * 0.68;
          const px = wx + ox;
          const pz = wz + oz;
          if (!this._canPlaceFlora(px, pz)) continue;
          const py = this._surfaceHeight(px, pz);

          const pick = seededRand(gx, gz, 2153 + t * 23);
          const col = new THREE.Color(pick < 0.33 ? cPalm1 : pick < 0.7 ? cPalm2 : cPalm3);
          col.offsetHSL(0, 0, (seededRand(gx, gz, 2161 + t * 11) - 0.5) * 0.06);

          palms.push({
            x: px,
            y: py,
            z: pz,
            scale: 0.78 + seededRand(gx, gz, 2179 + t * 13) * 0.45,
            rot: seededRand(gx, gz, 2203 + t * 7) * Math.PI * 2,
            tilt: (seededRand(gx, gz, 2213 + t * 5) - 0.5) * 0.24,
            color: col,
          });
        }
      }
    }

    if (palms.length === 0) return;

    const trunkGeo = new THREE.CylinderGeometry(0.055, 0.1, 1.05, 5);
    trunkGeo.translate(0, 0.52, 0);
    const trunkMat = new THREE.MeshStandardMaterial({
      color: '#8c6239',
      flatShading: true,
      roughness: 0.92,
    });
    this._fogMaterialTargets.push({ material: trunkMat, mode: 'prop' });

    const crownGeo = new THREE.ConeGeometry(0.58, 0.36, 5);
    crownGeo.scale(1.15, 0.85, 1.15);
    crownGeo.translate(0, 1.08, 0);
    const crownMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      flatShading: true,
      roughness: 0.82,
    });
    this._fogMaterialTargets.push({ material: crownMat, mode: 'prop' });

    const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, palms.length);
    const crownMesh = new THREE.InstancedMesh(crownGeo, crownMat, palms.length);
    trunkMesh.castShadow = true;
    crownMesh.castShadow = true;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < palms.length; i++) {
      const p = palms[i];
      dummy.position.set(p.x, p.y - 0.04, p.z);
      dummy.rotation.set(p.tilt, p.rot, p.tilt * 0.6);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      trunkMesh.setMatrixAt(i, dummy.matrix);
      crownMesh.setMatrixAt(i, dummy.matrix);
      crownMesh.setColorAt(i, p.color);
    }
    trunkMesh.instanceMatrix.needsUpdate = true;
    crownMesh.instanceMatrix.needsUpdate = true;
    if (crownMesh.instanceColor) crownMesh.instanceColor.needsUpdate = true;

    this.scene.add(trunkMesh, crownMesh);
  }

  /**
   * Grenzsteine entlang der Alpenpass-Ränder plus je ein hoher Wegweiser pro Pass (2 Draw-Calls).
   */
  _buildAlpinePassMarkers() {
    const grid = this._mapGrid;
    const stones = [];
    const caps = [];
    const addStone = (x, z, width, height) => {
      const y = this._surfaceHeight(x, z) - 0.08;
      stones.push({ x, y, z, width, height });
      caps.push({ x, y: y + height, z, width, height: width });
    };

    // Kleine Steine an den Facetten, an denen der Passweg an die Felswand stößt
    for (let gz = 1; gz < grid.rows - 1; gz++) {
      for (let gx = 1; gx < grid.cols - 1; gx++) {
        if (grid.terrain[grid.index(gx, gz)] !== TERRAIN_ID.MOUNTAIN_PASS || (gx + gz) % 2 !== 0) continue;
        const { wx, wz } = grid.gridToWorld(gx, gz);
        for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          if (grid.terrain[grid.index(gx + dx, gz + dz)] !== TERRAIN_ID.MOUNTAIN) continue;
          addStone(wx + dx * 0.36, wz + dz * 0.36, 0.34, 0.85);
          break;
        }
      }
    }

    // Hoher Wegweiser neben der Mitte jedes benannten Passes
    for (const pass of MOUNTAIN_PASSES) {
      let best = null;
      let bestDist = Infinity;
      for (let gz = 0; gz < grid.rows; gz++) {
        for (let gx = 0; gx < grid.cols; gx++) {
          if (grid.terrain[grid.index(gx, gz)] !== TERRAIN_ID.MOUNTAIN_PASS) continue;
          const { wx, wz } = grid.gridToWorld(gx, gz);
          const dist = Math.hypot(wx - pass.center[0], wz - pass.center[1]);
          if (dist < bestDist) {
            bestDist = dist;
            best = { wx, wz };
          }
        }
      }
      if (best) addStone(best.wx + 0.34, best.wz + 0.34, 0.72, 3);
    }

    const add = (name, geo, color, list) => {
      if (list.length === 0) return;
      const mat = new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.82 });
      this._fogMaterialTargets.push({ material: mat, mode: 'prop' });
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      mesh.name = name;
      mesh.castShadow = true;
      const dummy = new THREE.Object3D();
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        dummy.position.set(p.x, p.y, p.z);
        dummy.scale.set(p.width, p.height, p.width);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      this.scene.add(mesh);
    };

    add('PassStones', new THREE.CylinderGeometry(0.34, 0.5, 1, 6).translate(0, 0.5, 0), '#e6dfcf', stones);
    add('PassStoneCaps', new THREE.ConeGeometry(0.62, 0.8, 4).translate(0, 0.4, 0), '#a8432f', caps);
  }

  /** Ortsschild ohne Stadt-Visual (Roma, Kothon): merkt sich Ankerpunkt & Grundmaß. */
  _addMapLabel(sprite, anchor, width, height) {
    sprite.position.set(0, 0.62, 0);
    sprite.center.set(0.5, 0);
    this._mapLabels.push({ sprite, anchor, width, height });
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
        const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.09), this._getCityBannerMaterial(city.faction));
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
   * Dezente Low-Poly-POI-Marker für Piratenbucht (Fels + Flagge) und Barbarenlager (Palisade + Zelt).
   * Bleiben im unerkundeten Pergament (Status 0) verborgen!
   */
  _buildSecondaryPoiMarkers() {
    const grid = this._mapGrid;
    const woodMat = new THREE.MeshStandardMaterial({ color: '#7a5230', flatShading: true, roughness: 0.84 });
    const darkRockMat = new THREE.MeshStandardMaterial({ color: '#3b373b', flatShading: true, roughness: 0.9 });
    const darkFlagMat = new THREE.MeshStandardMaterial({
      color: '#7f1d1d',
      flatShading: true,
      roughness: 0.72,
      side: THREE.DoubleSide,
    });

    // 1) Piratenbucht: dunkler Fels + kleine Piratenflagge
    const cove = grid.getPoi('pirateCove');
    if (cove) {
      const g = new THREE.Group();
      const baseY = grid.waterSurfaceY + 0.02;
      g.position.set(cove.x, baseY, cove.z);

      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.68, 0), darkRockMat);
      rock.scale.set(1.2, 0.65, 1.0);
      rock.position.y = 0.16;
      rock.castShadow = true;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 1.45, 5), woodMat);
      pole.position.set(0.15, 0.92, 0);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.38), darkFlagMat);
      flag.position.set(0.5, 1.4, 0);
      g.add(rock, pole, flag);
      g.visible = false;
      this.scene.add(g);
      this._poiLandmarks.push({ id: 'pirateCove', group: g, col: cove.col, row: cove.row, baseY, isSea: true });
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
    const bannerGeo = new THREE.PlaneGeometry(0.86, 0.96);
    const goldBandGeo = new THREE.PlaneGeometry(0.88, 0.14);

    const scorchGeo = new THREE.CircleGeometry(1.18, 12);
    const rubbleGeo = new THREE.BoxGeometry(0.36, 0.24, 0.32);
    const smokeGeo = new THREE.ConeGeometry(0.45, 1.35, 7);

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
    const scorchMat = new THREE.MeshBasicMaterial({
      color: '#1c1917',
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    const rubbleMat = new THREE.MeshStandardMaterial({
      color: '#57534e',
      roughness: 0.95,
      flatShading: true,
    });
    const smokeMat = new THREE.MeshBasicMaterial({
      color: '#44403c',
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });

    const dummy = new THREE.Object3D();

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
      crossbar.position.y = 2.08;
      const finial = new THREE.Mesh(finialGeo, goldMat);
      finial.position.y = 2.44;
      const cloth = new THREE.Mesh(bannerGeo, romanRedMat);
      cloth.position.set(0, 1.58, 0.04);
      const goldTrim = new THREE.Mesh(goldBandGeo, goldTrimMat);
      goldTrim.position.set(0, 1.15, 0.05);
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
      razedGroup.scale.setScalar(0.55);

      const scorch = new THREE.Mesh(scorchGeo, scorchMat);
      scorch.rotation.x = -Math.PI / 2;
      scorch.position.y = 0.07;
      razedGroup.add(scorch);

      const rubble = new THREE.InstancedMesh(rubbleGeo, rubbleMat, 4);
      const offsets = [
        [-0.45, 0.12, -0.32, 0.3, 1.0],
        [0.42, 0.11, -0.18, 1.1, 0.85],
        [-0.18, 0.1, 0.44, 2.2, 0.9],
        [0.28, 0.13, 0.36, 0.8, 0.75],
      ];
      for (let k = 0; k < offsets.length; k++) {
        const [ox, oy, oz, rotY, sc] = offsets[k];
        dummy.position.set(ox, oy, oz);
        dummy.rotation.set(0.15 * k, rotY, 0.1 * (k - 1));
        dummy.scale.set(sc, sc * 0.85, sc);
        dummy.updateMatrix();
        rubble.setMatrixAt(k, dummy.matrix);
      }
      rubble.instanceMatrix.needsUpdate = true;
      razedGroup.add(rubble);

      const smoke = new THREE.Mesh(smokeGeo, smokeMat);
      smoke.position.set(0.08, 0.78, -0.05);
      razedGroup.add(smoke);

      razedGroup.visible = false;
      this.scene.add(razedGroup);

      this._cityStatusMarkers.set(city.id, { romanBannerGroup, razedGroup });
    }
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
    this._cityEnsembles.sync();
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
        const isRomanOccupied = !isRazed && city.faction === 'rome' && Boolean(city.occupied);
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
        const y = grid.elevation[idx] + 0.18;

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
        const y = grid.getTerrainHeight(poi.x, poi.z);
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
    const geo = new THREE.RingGeometry(0.42, 0.62, 6);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: '#f5c76b',
      transparent: true,
      opacity: 0.92,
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

    const targets = [];
    if (this._terrainMesh) targets.push(this._terrainMesh);
    if (this._waterMesh) targets.push(this._waterMesh);

    const hits = this._raycaster.intersectObjects(targets, false);
    if (hits.length === 0) {
      this.hideHoverCursor();
      return null;
    }

    const pt = hits[0].point;
    const cell = this._mapGrid.getCellAtWorld(pt.x, pt.z);
    if (!cell) {
      this.hideHoverCursor();
      return null;
    }

    if (this._hoverCursor) {
      this._hoverCursor.visible = true;
      const seaShift = cell.meta.category === 'sea' ? this._waterOffset : 0;
      const cursorY = this._mapGrid.getTerrainHeight(cell.wx, cell.wz) + seaShift + 0.14;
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
    this._foamTime.value = this._waterSimTime;
    this._clouds.uCloudOffset.value.set((this._waterSimTime * 0.0065) % 1, (this._waterSimTime * -0.0028) % 1);
    if (this._foamMesh) this._foamMesh.position.y = this._waterMesh.position.y + FOAM_LIFT;

    // Hafenschiffe wippen strikt über gameDeltaTime -> frieren bei Pause sofort ein
    this._cityEnsembles.updateBoats(this._waterSimTime, this._waterOffset);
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
    for (let i = 0; i < this._fogMaterialTargets.length; i++) {
      const target = this._fogMaterialTargets[i];
      fogRenderer.applyToMaterial(target.material, target.mode);
    }
    this._riverRenderer?.injectFlow(this._foamTime);
    this._shadeLandscape();
    if (this._foamMesh) {
      fogRenderer.applyToMaterial(this._foamMesh.material, 'water');
      this._injectFoamShader(this._foamMesh.material);
    }
  }

  /**
   * PBR-Detail und Wolkenschatten für Gelände, Meer, Flüsse und Gebirge.
   * Muss nach Kriegsnebel- und Strömungs-Injektion laufen (verkettet deren Shader).
   */
  _shadeLandscape() {
    const clouds = this._clouds;
    const { soil, rock } = this._pbr;
    applySurfaceShading(this._terrainMesh.material, { set: soil, rock, scale: 0.32, normalStrength: 0.55, clouds });
    applySurfaceShading(this._skirtMaterial, { set: rock, scale: 0.4, clouds });
    applySurfaceShading(this._waterMesh.material, { clouds });
    if (this._riverRenderer?.material) applySurfaceShading(this._riverRenderer.material, { clouds });
    if (this._peakMaterial) applySurfaceShading(this._peakMaterial, { set: rock, scale: 0.4, clouds });
  }

  /** Travertin für Mauern, Marmor für Säulen, Terrakotta für Dächer. */
  _shadeCities() {
    const { stone, marble, roof } = this._cityEnsembles.materials;
    const { travertine, terracotta } = this._pbr;
    applySurfaceShading(stone, { set: travertine, scale: 2.2, normalStrength: 0.5 });
    applySurfaceShading(marble, { set: travertine, scale: 1.4, normalStrength: 0.2, albedoStrength: 0.5 });
    applySurfaceShading(roof, { set: terracotta, scale: 5.0, normalStrength: 0.6 });
  }

  /**
   * Liefert die zuletzt gemessenen WebGL-Draw-Calls & Dreiecke für den Inspector.
   */
  getRenderStats() {
    return Object.freeze({ ...this._lastRenderStats });
  }

  render() {
    this._scaleMapLabels();
    this._renderer.info.reset();
    this._renderer.render(this.scene, this.camera);
    this._post.render();
    this._lastRenderStats.drawCalls = this._renderer.info.render.calls;
    this._lastRenderStats.triangles = this._renderer.info.render.triangles;
  }
}
