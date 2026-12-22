// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { TERRAIN_ID } from './terrainTypes.js';
import { MOUNTAIN_RANGES } from './italyGeography.js';
import { CityEnsembleRenderer } from './cityEnsembleRenderer.js';
import { RiverRenderer } from './riverRenderer.js';
import { TerritoryBorderRenderer } from './territoryBorderRenderer.js';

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
    this._renderer.toneMappingExposure = 1.08;
    this._renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#7ec2e4');
    this.scene.fog = new THREE.FogExp2('#8ccae8', 0.0032);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.5, 420);

    this._raycaster = new THREE.Raycaster();
    this._pointerNdc = new THREE.Vector2();
    this._waterSimTime = 0;
    this._waterOffset = 0;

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
    /** @type {Map<string, THREE.MeshStandardMaterial>} */
    this._cityBannerMaterials = new Map();
    /** Wiederverwendbarer Projektionsvektor (Zero-GC) */
    this._scratchProj = new THREE.Vector3();
    /**
     * Animierte Hafenschiffe (strikt über gameDeltaTime animiert -> frieren bei Pause sofort ein).
     * @type {Array<{ mesh: THREE.Object3D, orbitRadius: number, baseAngle: number, speed: number, baseY: number, phase: number, mode: 'orbit' | 'bob' }>}
     */
    this._animatedHarborBoats = [];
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
    this._buildMediterraneanTrees();
    this._buildMediterraneanGrasses();
    this._buildNorthAfricaPalms();
    this._buildRomaMarker();
    this._buildCitiesAndPorts();
    this._cityEnsembles = new CityEnsembleRenderer({ scene: this.scene, mapGrid: this._mapGrid });
    this._buildRegionalFlora();
    this._buildSecondaryPoiMarkers();
    this._buildCityConquestStatusMarkers();
    this._territoryBorderRenderer = new TerritoryBorderRenderer({
      mapGrid: this._mapGrid,
      scene: this.scene,
    });
    this._buildLogicOverlay();
    this._buildHoverCursor();

    this.resize();
  }

  _setupLighting() {
    // Mediterraner Himmel + warmer Terrakotta-Boden-Bounce (Civ-6-Look)
    const hemi = new THREE.HemisphereLight('#bfe4ff', '#a0744a', 0.9);
    hemi.position.set(0, 80, 0);
    this.scene.add(hemi);

    // Kräftige warme Mittelmeer-Nachmittagssonne mit weichen Diorama-Schatten
    const sun = new THREE.DirectionalLight('#ffe7bd', 2.55);
    sun.position.set(68, 72, 46);
    sun.castShadow = true;
    // 3072 statt 2048: scharfe Schatten der kleinen Häuser, ohne Draw-Call-Kosten
    sun.shadow.mapSize.width = 3072;
    sun.shadow.mapSize.height = 3072;
    sun.shadow.camera.near = 15;
    sun.shadow.camera.far = 260;
    const d = 88;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.00045;
    sun.shadow.normalBias = 0.04;
    this.scene.add(sun);

    // Kühles Nordost-Streiflicht für plastische Gebirgskanten
    const rim = new THREE.DirectionalLight('#9cccf2', 0.42);
    rim.position.set(-58, 45, -52);
    this.scene.add(rim);
  }

  _buildDioramaPlinth() {
    const w = this._mapGrid.worldWidth;
    const h = this._mapGrid.worldHeight;
    const group = new THREE.Group();

    // Innerer dunkler Tischsockel unter dem Meeresboden
    const baseGeo = new THREE.BoxGeometry(w + 3.6, 4.2, h + 3.6);
    const baseMat = new THREE.MeshStandardMaterial({
      color: '#2c221b',
      roughness: 0.78,
      metalness: 0.08,
    });
    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    baseMesh.position.set(0, -4.6, 0);
    baseMesh.receiveShadow = true;
    group.add(baseMesh);

    // Gestufter Kalkstein- & Bronze-Dioramarahmen an den 4 Außenkanten
    const rimMat = new THREE.MeshStandardMaterial({
      color: '#46372b',
      roughness: 0.65,
      metalness: 0.14,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: '#c79b4b',
      roughness: 0.38,
      metalness: 0.52,
    });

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
    const cDeepSeaBed = new THREE.Color('#0c456e');
    const cShallowSand = new THREE.Color('#34b7b0');
    const cBeach = new THREE.Color('#e8d193');
    const cWetSand = new THREE.Color('#d9c690');
    const cPlainsFertile = new THREE.Color('#5ca63b');
    const cPlainsLush = new THREE.Color('#70b543');
    const cPlainsSun = new THREE.Color('#9bc555');
    const cHillsFoothill = new THREE.Color('#8db84d');
    const cHillsOlive = new THREE.Color('#c2b557');
    const cHillsCrest = new THREE.Color('#d3a250');
    const cHillsLimestone = new THREE.Color('#bc9f68');
    const cForest = new THREE.Color('#437f3b');
    const cPassRoad = new THREE.Color('#dbb56b');
    const cAlpValley = new THREE.Color('#4f7e3d');
    const cRockWarm = new THREE.Color('#837b70');
    const cRockSlate = new THREE.Color('#5b6472');
    const cEtnaBasalt = new THREE.Color('#4f4846');
    const cEtnaAsh = new THREE.Color('#6c6460');
    const cSardiniaRock = new THREE.Color('#86816f');
    const cSnow = new THREE.Color('#f4f7fb');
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
          if (cy > 3.85 && ny > 0.52) {
            const capT = Math.min(1, (cy - 3.85) / 0.85);
            color.copy(cEtnaAsh).lerp(cSnow, 0.35 + capT * 0.55);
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
        } else if (cy > 4.75 && ny > 0.54) {
          // Schneebedeckte Hochalpen-Kämme (steile Felswände bleiben felsig!)
          const snowT = Math.min(1, (cy - 4.75) / 1.15);
          color.copy(cRockSlate).lerp(cSnow, 0.42 + snowT * 0.58);
        } else if (cy > 3.7) {
          // Übergangszone: kühler Alpenschiefer mit ersten Schneerinnen
          const highT = Math.min(1, (cy - 3.7) / 1.15);
          color.copy(cRockWarm).lerp(cRockSlate, 0.5 + highT * 0.45);
          if (ny > 0.72) {
            color.lerp(cSnow, highT * 0.38);
          }
        } else {
          // Untere Felsflanken: warmer Kalkstein/Granit ins grüne Tal übergehend
          const midT = Math.max(0, Math.min(1, (cy - 2.2) / 1.6));
          color.copy(cAlpValley).lerp(cRockWarm, 0.45 + midT * 0.55);
        }
      } else if (coastDist < 1.15 && cy < 0.62) {
        // Sonnige mediterrane Sand- und Kalksteinküste
        color.copy(cBeach).lerp(cPlainsSun, Math.max(0, (cy - 0.28) / 0.4));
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

      // Weicher Uferübergang: heller, feuchter Sandsaum knapp über der Wasserlinie
      if (cy >= 0.08 && cy < 0.42 && coastDist < 1.15) {
        color.lerp(cWetSand, Math.min(0.6, (0.42 - cy) * 2.2));
      }

      color.offsetHSL(0, 0.03, shadeJitter);

      for (let k = 0; k < 3; k++) {
        colors[(i + k) * 3] = color.r;
        colors[(i + k) * 3 + 1] = color.g;
        colors[(i + k) * 3 + 2] = color.b;
      }
    }

    faceted.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.86,
      metalness: 0.02,
    });
    this._fogMaterialTargets.push({ material: terrainMat, mode: 'terrain' });

    const mesh = new THREE.Mesh(faceted, terrainMat);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    mesh.name = 'MediterraneanTerrain';
    this._terrainMesh = mesh;
    this.scene.add(mesh);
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

    const cSeaEdgeShallow = new THREE.Color('#1c8ab5');
    const cSeaEdgeDeep = new THREE.Color('#0c4870');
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
    const colors = new Float32Array(fPos.count * 3);

    const cDeep = new THREE.Color('#0e578c');
    const cMid = new THREE.Color('#177eb3');
    const cTurquoise = new THREE.Color('#24c2c4');
    const cFoam = new THREE.Color('#7ee8e2');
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

      if (coast > -1.6) {
        const foam = Math.max(0, Math.min(1, (coast + 1.6) / 1.4));
        tmp.copy(cTurquoise).lerp(cFoam, foam * 0.75);
      } else if (coast > -5.5) {
        tmp.copy(cTurquoise).lerp(cMid, (-coast - 1.6) / 3.9);
      } else {
        tmp.copy(cMid).lerp(cDeep, Math.min(1, (-coast - 5.5) / 14));
      }
      const glint = (seededRand(Math.round(x), Math.round(z), 503) - 0.5) * 0.03;
      tmp.offsetHSL(0, 0.02, glint);

      // Alle Vertices bleiben zueinander perfekt eben (y = 0 im lokalen Mesh-Raum) -> keine wandernden Sechsecke!
      fPos.setY(i, 0);
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    faceted.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    faceted.computeVertexNormals();

    const waterMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      transparent: true,
      opacity: 0.84,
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
    });
    if (this._riverRenderer.material) {
      this._fogMaterialTargets.push({
        material: this._riverRenderer.material,
        mode: 'river',
      });
    }
    if (this._riverRenderer.estuaryMaterial) {
      this._fogMaterialTargets.push({
        material: this._riverRenderer.estuaryMaterial,
        mode: 'water',
      });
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
    const cSnow = new THREE.Color('#f4f8fd');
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
      roughness: 0.88,
      metalness: 0.03,
    });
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
   * Stilisiertes mediterranes Grün (regionale Haine aus Alpen-Koniferen, toskanischen
   * Zypressen sowie südlichen Schirmpinien & Olivenbäumen) per InstancedMesh.
   */
  _buildMediterraneanTrees() {
    const grid = this._mapGrid;
    const romePoi = grid.getPoi('rome');
    const campPoi = grid.getPoi('barbarianCamp');
    /** @type {Array<{ x: number, y: number, z: number, scale: number, rot: number, isCypress: boolean, color: THREE.Color }>} */
    const trees = [];

    const cAlpConifer = new THREE.Color('#224d2b');
    const cCypress1 = new THREE.Color('#285c32');
    const cCypress2 = new THREE.Color('#35703c');
    const cPine1 = new THREE.Color('#47873c');
    const cPine2 = new THREE.Color('#5f9c44');
    const cOlive1 = new THREE.Color('#649446');
    const cOlive2 = new THREE.Color('#7ca352');

    for (let gz = 1; gz < grid.rows - 1; gz++) {
      for (let gx = 1; gx < grid.cols - 1; gx++) {
        const idx = grid.index(gx, gz);
        const tid = grid.terrain[idx];
        const elev = grid.elevation[idx];
        const isAlpineValley = tid === TERRAIN_ID.MOUNTAIN && elev < 2.85;
        if (
          tid !== TERRAIN_ID.FOREST &&
          tid !== TERRAIN_ID.HILLS &&
          tid !== TERRAIN_ID.PLAINS &&
          !isAlpineValley
        ) {
          continue;
        }

        const { wx, wz } = grid.gridToWorld(gx, gz);

        // POI-Wahrzeichen (Rom-Tempel & Barbarenlager) sowie Flussläufe frei von Bäumen halten
        if (grid.hasRiverAtTile(gx, gz)) continue;
        if (romePoi && Math.hypot(wx - romePoi.x, wz - romePoi.z) < 2.5) continue;
        if (campPoi && Math.hypot(wx - campPoi.x, wz - campPoi.z) < 2.0) continue;
        if (this._isNearCity(wx, wz, 3.1)) continue;

        // Natürliche Hain-Cluster statt gleichmäßiger Rasterpunkte
        const cluster =
          (seededRand(Math.floor(gx / 3), Math.floor(gz / 3), 1301) +
            seededRand(Math.floor((gx + 1) / 3), Math.floor((gz + 1) / 3), 1307)) *
          0.5;
        const coastDist = grid.coastDistance[idx];

        let chance = 0;
        if (isAlpineValley) {
          // Dunkle Nadelwälder in den grünen Alpentälern zwischen den Hauptmassiven
          chance = cluster > 0.32 ? 0.34 : 0.12;
        } else if (tid === TERRAIN_ID.FOREST) {
          chance = 0.42 + cluster * 0.34;
        } else if (tid === TERRAIN_ID.HILLS) {
          // Hänge gut begrünt in Clustern, sonnige höchste Kuppen luftiger/offener
          if (elev < 2.08) {
            chance = cluster > 0.42 ? 0.22 + (cluster - 0.42) * 0.25 : 0.05;
          } else {
            chance = cluster > 0.62 ? 0.09 : 0.02;
          }
        } else {
          // Vereinzelte kleine Oliven-/Zypressenhaine in fruchtbaren Ebenen (Po, Latium, Apulien)
          if (coastDist > 1.7 && cluster > 0.72) {
            chance = 0.09;
          }
        }

        if (chance <= 0 || seededRand(gx, gz, 1201) > chance) continue;

        const count = tid === TERRAIN_ID.FOREST ? (cluster > 0.58 ? 2 : 1) : 1;

        // Regionale Baumarten-Verteilung: Norden (Koniferen/Zypressen), Mitte (Toskana-Mix), Süden (Pinien/Oliven)
        const cypressChance = wz < -28 ? 0.76 : wz < 12 ? 0.52 : 0.28;

        for (let t = 0; t < count; t++) {
          const jx = (seededRand(gx, gz, 1213 + t * 17) - 0.5) * 0.82;
          const jz = (seededRand(gx, gz, 1229 + t * 19) - 0.5) * 0.82;
          const isCypress = seededRand(gx, gz, 1237 + t * 23) < cypressChance;

          let baseColor;
          if (isCypress) {
            if (wz < -28) {
              baseColor = (seededRand(gx, gz, 1249 + t) > 0.4 ? cAlpConifer : cCypress1).clone();
            } else {
              baseColor = (seededRand(gx, gz, 1249 + t) > 0.5 ? cCypress1 : cCypress2).clone();
            }
          } else if (wz > 10 || tid === TERRAIN_ID.HILLS) {
            // Süditalien, Apulien, Sizilien & Hügelhänge: sonnige Oliven- & Schirmpinien-Töne
            baseColor = (seededRand(gx, gz, 1259 + t) > 0.48 ? cOlive1 : cOlive2).clone();
          } else {
            baseColor = (seededRand(gx, gz, 1259 + t) > 0.5 ? cPine1 : cPine2).clone();
          }
          baseColor.offsetHSL(0, 0, (seededRand(gx, gz, 1267 + t) - 0.5) * 0.05);

          const tx = wx + jx;
          const tz = wz + jz;

          trees.push({
            x: tx,
            y: grid.getTerrainHeight(tx, tz) - 0.05,
            z: tz,
            scale: 0.68 + seededRand(gx, gz, 1277 + t) * 0.54,
            rot: seededRand(gx, gz, 1283 + t) * Math.PI * 2,
            isCypress,
            color: baseColor,
          });
        }
      }
    }

    if (trees.length === 0) return;

    const cypressList = trees.filter((t) => t.isCypress);
    const pineList = trees.filter((t) => !t.isCypress);

    const dummy = new THREE.Object3D();

    // 1) Schlanke toskanische Zypressen
    if (cypressList.length > 0) {
      const geo = new THREE.ConeGeometry(0.24, 1.35, 5);
      geo.translate(0, 0.72, 0);
      const mat = new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.85 });
      this._fogMaterialTargets.push({ material: mat, mode: 'prop' });
      const mesh = new THREE.InstancedMesh(geo, mat, cypressList.length);
      mesh.castShadow = true;

      for (let i = 0; i < cypressList.length; i++) {
        const t = cypressList[i];
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.rot, 0);
        dummy.scale.setScalar(t.scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, t.color);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.scene.add(mesh);
    }

    // 2) Mediterrane Schirmpinien / Olivenbäume (Krone + Stamm)
    if (pineList.length > 0) {
      const crownGeo = new THREE.DodecahedronGeometry(0.46, 0);
      crownGeo.scale(1.15, 0.55, 1.15);
      crownGeo.translate(0, 0.82, 0);
      const crownMat = new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.82 });
      this._fogMaterialTargets.push({ material: crownMat, mode: 'prop' });
      const crownMesh = new THREE.InstancedMesh(crownGeo, crownMat, pineList.length);
      crownMesh.castShadow = true;

      const trunkGeo = new THREE.CylinderGeometry(0.06, 0.09, 0.7, 5);
      trunkGeo.translate(0, 0.35, 0);
      const trunkMat = new THREE.MeshStandardMaterial({ color: '#6b4d36', flatShading: true, roughness: 0.9 });
      this._fogMaterialTargets.push({ material: trunkMat, mode: 'prop' });
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, pineList.length);

      for (let i = 0; i < pineList.length; i++) {
        const t = pineList[i];
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.rot, 0);
        dummy.scale.setScalar(t.scale);
        dummy.updateMatrix();
        crownMesh.setMatrixAt(i, dummy.matrix);
        crownMesh.setColorAt(i, t.color);
        trunkMesh.setMatrixAt(i, dummy.matrix);
      }
      crownMesh.instanceMatrix.needsUpdate = true;
      if (crownMesh.instanceColor) crownMesh.instanceColor.needsUpdate = true;
      trunkMesh.instanceMatrix.needsUpdate = true;

      this.scene.add(trunkMesh, crownMesh);
    }
  }

  _isNearCity(x, z, radius) {
    const cities = this._mapGrid.getAllCities();
    for (let i = 0; i < cities.length; i++) {
      if (Math.hypot(x - cities[i].x, z - cities[i].z) < radius) return true;
    }
    return false;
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

    for (let gz = 1; gz < grid.rows - 1; gz++) {
      for (let gx = 1; gx < grid.cols - 1; gx++) {
        const idx = grid.index(gx, gz);
        const tid = grid.terrain[idx];
        if (tid !== TERRAIN_ID.PLAINS && tid !== TERRAIN_ID.HILLS) continue;
        if (grid.hasRiverAtTile(gx, gz)) continue;
        const { wx, wz } = grid.gridToWorld(gx, gz);
        if (this._isNearCity(wx, wz, 3.0)) continue;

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
        if (riverside && seededRand(gx, gz, 2411) < 0.38) kind = 'poplar';
        else if (coast >= 0.8 && coast < 2.4 && patch > 0.55 && seededRand(gx, gz, 2417) < 0.5) kind = 'macchia';
        else if (foothill && seededRand(gx, gz, 2423) < 0.32) kind = 'foothill';
        if (!kind) continue;

        const count = kind === 'poplar' ? 2 : 3;
        for (let k = 0; k < count; k++) {
          const x = wx + (seededRand(gx, gz, 2431 + k * 7) - 0.5) * 0.85;
          const z = wz + (seededRand(gx, gz, 2441 + k * 11) - 0.5) * 0.85;
          const y = grid.getTerrainHeight(x, z);
          if (y <= grid.waterSurfaceY + 0.14) continue;
          const size = 0.75 + seededRand(gx, gz, 2447 + k * 13) * 0.5;
          const tall = kind === 'poplar';
          plants.push({
            x,
            z,
            y: y + (tall ? 0.34 : 0.07) * size,
            sx: (tall ? 0.13 : 0.19) * size,
            sy: (tall ? 0.42 : 0.12) * size,
            rot: seededRand(gx, gz, 2459 + k) * Math.PI * 2,
            color: tall ? cPoplar : kind === 'foothill' ? cFoothill : k === 1 ? cBloom : cMacchia,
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
    const romePoi = grid.getPoi('rome');
    const campPoi = grid.getPoi('barbarianCamp');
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
        if (grid.hasRiverAtTile(gx, gz)) continue;
        if (romePoi && Math.hypot(wx - romePoi.x, wz - romePoi.z) < 2.2) continue;
        if (campPoi && Math.hypot(wx - campPoi.x, wz - campPoi.z) < 1.8) continue;
        if (this._isNearCity(wx, wz, 2.3)) continue;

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
            y: grid.getTerrainHeight(tx, tz) - 0.02,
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
    const cities = typeof grid.getAllCities === 'function' ? grid.getAllCities() : [];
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
        let nearSettlement = false;
        for (let c = 0; c < cities.length; c++) {
          if (Math.hypot(wx - cities[c].x, wz - cities[c].z) < 2.9) {
            nearSettlement = true;
            break;
          }
        }
        if (nearSettlement) continue;

        const coastDist = grid.coastDistance[idx];
        const chance = tid === TERRAIN_ID.OASIS ? 0.56 : coastDist > 0.9 && coastDist < 2.2 ? 0.08 : 0.015;
        if (seededRand(gx, gz, 2111) > chance) continue;

        const count = tid === TERRAIN_ID.OASIS ? 2 : 1;
        for (let t = 0; t < count; t++) {
          const ox = (seededRand(gx, gz, 2131 + t * 17) - 0.5) * 0.68;
          const oz = (seededRand(gx, gz, 2143 + t * 19) - 0.5) * 0.68;
          const px = wx + ox;
          const pz = wz + oz;
          const py = grid.getTerrainHeight(px, pz);
          if (py <= grid.waterSurfaceY + 0.14) continue;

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

  /**
   * Schlichter, gut lesbarer Low-Poly-Marker für Rom (weiß-goldener Tempel-Säulensockel
   * + Label "Roma"), exakt auf getTerrainHeight(x, z) platziert.
   */
  _buildRomaMarker() {
    const rome = this._mapGrid.getPoi('rome');
    if (!rome) return;

    const surfaceY = this._mapGrid.getTerrainHeight(rome.x, rome.z);
    const group = new THREE.Group();
    group.name = 'PoiMarkerRoma';
    group.position.set(rome.x, surfaceY, rome.z);

    const marbleMat = new THREE.MeshStandardMaterial({
      color: '#f3ede0',
      flatShading: true,
      roughness: 0.55,
      metalness: 0.05,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: '#e0ad48',
      flatShading: true,
      roughness: 0.35,
      metalness: 0.45,
    });
    const roofMat = new THREE.MeshStandardMaterial({
      color: '#b84a32',
      flatShading: true,
      roughness: 0.72,
      metalness: 0.04,
    });

    // Stufensockel mit leichtem Fundament-Ansatz nach unten (-0.2), damit bei Hanglage kein Spalt entsteht
    const podium = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.62, 1.85), marbleMat);
    podium.position.y = 0.11;
    podium.castShadow = true;
    podium.receiveShadow = true;
    group.add(podium);

    // 4 schlanke Tempelsäulen als 1 InstancedMesh
    const colGeo = new THREE.CylinderGeometry(0.14, 0.17, 1.05, 6);
    const columns = new THREE.InstancedMesh(colGeo, marbleMat, 4);
    columns.castShadow = true;
    const colOffsets = [
      [-0.65, 0.92, -0.55],
      [0.65, 0.92, -0.55],
      [-0.65, 0.92, 0.55],
      [0.65, 0.92, 0.55],
    ];
    const dummy = new THREE.Object3D();
    for (let i = 0; i < colOffsets.length; i++) {
      dummy.position.set(colOffsets[i][0], colOffsets[i][1], colOffsets[i][2]);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      columns.setMatrixAt(i, dummy.matrix);
    }
    columns.instanceMatrix.needsUpdate = true;
    group.add(columns);

    // Goldener Architrav + flaches römisches Giebeldach
    const frieze = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.22, 1.65), goldMat);
    frieze.position.y = 1.54;
    frieze.castShadow = true;
    group.add(frieze);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(1.42, 0.68, 4), roofMat);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 1.98;
    roof.castShadow = true;
    group.add(roof);

    // Label "Roma"
    const label = this._createLabelSprite('Roma', {
      borderColor: '#f5c76b',
      textColor: '#fff9eb',
      fontSize: 34,
    });
    label.position.set(0, 3.6, 0);
    label.scale.set(5.4, 1.6, 1);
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

    // Gemeinsame Materialien (niedrige Draw-Calls, warmer mediterraner & punischer Stil)
    const sandstoneMat = new THREE.MeshStandardMaterial({ color: '#e6d3ad', flatShading: true, roughness: 0.74 });
    const sandstoneDarkMat = new THREE.MeshStandardMaterial({ color: '#c5a574', flatShading: true, roughness: 0.8 });
    const marbleMat = new THREE.MeshStandardMaterial({ color: '#f2ece0', flatShading: true, roughness: 0.6 });
    const punicPurpleMat = new THREE.MeshStandardMaterial({
      color: '#73265d',
      flatShading: true,
      roughness: 0.62,
      side: THREE.DoubleSide,
    });
    const goldMat = new THREE.MeshStandardMaterial({ color: '#e2b24a', flatShading: true, roughness: 0.36, metalness: 0.45 });
    const woodMat = new THREE.MeshStandardMaterial({ color: '#7a5230', flatShading: true, roughness: 0.84 });
    const stonePierMat = new THREE.MeshStandardMaterial({ color: '#b7aa94', flatShading: true, roughness: 0.85 });
    const sailCreamMat = new THREE.MeshStandardMaterial({
      color: '#f7efd9',
      flatShading: true,
      roughness: 0.78,
      side: THREE.DoubleSide,
    });
    const beaconMat = new THREE.MeshBasicMaterial({ color: '#ffd166' });

    // Gemeinsame Hafenboot-Geometrien (Zero-Overhead für alle Seehäfen)
    const boatHullGeo = new THREE.BoxGeometry(0.18, 0.1, 0.44);
    const boatSailGeo = new THREE.PlaneGeometry(0.24, 0.24);
    const stakeGeo = new THREE.CylinderGeometry(0.055, 0.075, 0.58, 5);
    const colGeo = new THREE.CylinderGeometry(0.11, 0.14, 0.92, 6);

    const makeHarborBoat = (sailMat) => {
      const boat = new THREE.Group();
      const hull = new THREE.Mesh(boatHullGeo, woodMat);
      hull.position.y = 0.05;
      hull.castShadow = true;
      const sail = new THREE.Mesh(boatSailGeo, sailMat);
      sail.position.set(0, 0.23, 0.03);
      boat.add(hull, sail);
      return boat;
    };

    // 1) Städte & Feldlager (domain: 'land')
    const cities = grid.getAllCities();
    for (let i = 0; i < cities.length; i++) {
      const city = cities[i];
      if (city.id === 'rome' || city.id === 'barbarianCamp') continue;

      const g = new THREE.Group();
      g.name = `CityLandmark_${city.id}`;
      const baseY = grid.getTerrainHeight(city.x, city.z);
      g.position.set(city.x, baseY, city.z);

      if (city.id === 'carthage') {
        // Karthago: mächtige punische Byrsa-Zitadelle mit Säulenhalle, Baal-Tempel & Purpur-Banner
        const terrace = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.62, 2.15), sandstoneDarkMat);
        terrace.position.y = 0.12;
        terrace.castShadow = true;
        terrace.receiveShadow = true;
        g.add(terrace);

        const citadel = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.85, 1.35), sandstoneMat);
        citadel.position.set(-0.15, 0.78, -0.08);
        citadel.castShadow = true;
        g.add(citadel);

        const templeRoof = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.2, 1.48), goldMat);
        templeRoof.position.set(-0.15, 1.28, -0.08);
        templeRoof.castShadow = true;
        g.add(templeRoof);

        // 4 punische Ecksäulen als 1 InstancedMesh
        const cols = new THREE.InstancedMesh(colGeo, sandstoneMat, 4);
        const dummy = new THREE.Object3D();
        const offsets = [
          [-0.95, 0.72, -0.82],
          [0.95, 0.72, -0.82],
          [-0.95, 0.72, 0.82],
          [0.95, 0.72, 0.82],
        ];
        for (let k = 0; k < offsets.length; k++) {
          dummy.position.set(offsets[k][0], offsets[k][1], offsets[k][2]);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(1);
          dummy.updateMatrix();
          cols.setMatrixAt(k, dummy.matrix);
        }
        cols.instanceMatrix.needsUpdate = true;
        cols.castShadow = true;
        g.add(cols);

        // Wachturm + Fraktions-Banner
        const tower = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.42, 0.55), sandstoneMat);
        tower.position.set(0.76, 0.88, 0.52);
        tower.castShadow = true;
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 1.15, 5), woodMat);
        pole.position.set(0.76, 2.02, 0.52);
        const banner = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.36), this._getCityBannerMaterial(city.faction));
        banner.position.set(1.08, 2.34, 0.52);
        g.add(tower, pole, banner);

        const carthageStyle = this._getCityFactionPalette(city.faction);
        const label = this._createLabelSprite('Karthago', {
          borderColor: carthageStyle.border,
          textColor: '#fff6ea',
          fontSize: 33,
        });
        label.position.set(0, 3.65, 0);
        label.scale.set(5.4, 1.55, 1);
        g.add(label);

        this._cityVisuals.set(city.id, {
          group: g,
          bannerMesh: banner,
          labelSprite: label,
          labelY: 3.65,
          labelScale: [5.4, 1.55],
          fontSize: 33,
          renderedFaction: city.faction,
        });
      } else if (city.type === 'capital' || city.type === 'city') {
        const isCapital = city.type === 'capital';
        const style = this._getCityFactionPalette(city.faction);

        // Fraktions-Banner auf dem Wachturm (auch im abgedunkelten Italien FOG_EXPLORED=1 klar erkennbar)
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.034, 0.96, 5), woodMat);
        pole.position.set(0.48, isCapital ? 1.76 : 1.58, 0.32);
        const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.32), this._getCityBannerMaterial(city.faction));
        flag.position.set(0.76, isCapital ? 2.04 : 1.84, 0.32);
        g.add(pole, flag);

        const labelY = isCapital ? 3.05 : 2.75;
        const labelScale = /** @type {[number, number]} */ (isCapital ? [4.6, 1.32] : [4.2, 1.25]);
        const fontSize = isCapital ? 30 : 28;
        const label = this._createLabelSprite(city.name, {
          borderColor: style.border,
          textColor: '#fff8eb',
          fontSize,
        });
        label.position.set(0, labelY, 0);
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
      } else {
        // Punisches Feldlager (Kap Bon & Hinterland)
        const tent = new THREE.Mesh(new THREE.ConeGeometry(0.82, 1.12, 6), punicPurpleMat);
        tent.position.y = 0.5;
        tent.castShadow = true;
        const cap = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.38, 6), goldMat);
        cap.position.y = 0.96;
        g.add(tent, cap);

        const stakes = new THREE.InstancedMesh(stakeGeo, woodMat, 6);
        const dummy = new THREE.Object3D();
        for (let s = 0; s < 6; s++) {
          const ang = (s / 6) * Math.PI * 2;
          dummy.position.set(Math.cos(ang) * 1.04, 0.24, Math.sin(ang) * 1.04);
          dummy.rotation.set(0, ang, 0);
          dummy.scale.setScalar(1);
          dummy.updateMatrix();
          stakes.setMatrixAt(s, dummy.matrix);
        }
        stakes.instanceMatrix.needsUpdate = true;
        stakes.castShadow = true;
        g.add(stakes);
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

      const isCarthage = port.faction === 'carthage';
      const boatSailMat = isCarthage ? punicPurpleMat : sailCreamMat;

      if (port.harborStyle === 'cothon') {
        // Kothon von Karthago: ikonischer ringförmiger punischer Kriegshafen mit zentraler Admiralsinsel
        const outerRingGeo = new THREE.TorusGeometry(0.92, 0.17, 6, 14, Math.PI * 1.72);
        outerRingGeo.rotateX(Math.PI / 2);
        outerRingGeo.rotateY(0.45);
        const outerRing = new THREE.Mesh(outerRingGeo, sandstoneMat);
        outerRing.position.y = 0.14;
        outerRing.castShadow = true;
        outerRing.receiveShadow = true;
        g.add(outerRing);

        // Zentrale Admiralsinsel im Kothon-Becken
        const island = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.24, 8), sandstoneDarkMat);
        island.position.y = 0.12;
        island.castShadow = true;
        const pavilion = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.32, 6), sandstoneMat);
        pavilion.position.y = 0.36;
        const dome = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.24, 6), goldMat);
        dome.position.y = 0.62;
        const flame = new THREE.Mesh(new THREE.OctahedronGeometry(0.08, 0), beaconMat);
        flame.position.y = 0.82;
        g.add(island, pavilion, dome, flame);

        // 2 animierte punische Hafen-Trieren im Kothon-Ringbecken (laufen strikt auf gameDeltaTime)
        for (let b = 0; b < 2; b++) {
          const boat = makeHarborBoat(boatSailMat);
          const baseAngle = b * Math.PI + 0.5;
          boat.position.set(Math.cos(baseAngle) * 0.58, 0.04, Math.sin(baseAngle) * 0.58);
          g.add(boat);
          this._animatedHarborBoats.push({
            mesh: boat,
            orbitRadius: 0.58,
            baseAngle,
            speed: 0.55,
            baseY: 0.04,
            phase: i * 1.7 + b * 2.4,
            mode: 'orbit',
          });
        }

        const label = this._createLabelSprite('Kothon', {
          borderColor: '#e5a93c',
          textColor: '#fff6e4',
          fontSize: 25,
        });
        label.position.set(0, 1.85, 0);
        label.scale.set(3.4, 1.0, 1);
        g.add(label);
      } else {
        // Standard-Seehafen (Portus Ostiae, Portus Syracusae, Hafen von Utica): Mole, Holzsteg, Leuchtturm & Boot
        const mole = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.2, 0.42), stonePierMat);
        mole.position.set(0, 0.09, -0.22);
        mole.castShadow = true;
        mole.receiveShadow = true;

        const pier = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.92), woodMat);
        pier.position.set(-0.34, 0.08, 0.26);
        pier.castShadow = true;

        const lighthouse = new THREE.Mesh(
          new THREE.CylinderGeometry(0.11, 0.17, 0.72, 6),
          isCarthage ? sandstoneMat : marbleMat
        );
        lighthouse.position.set(0.56, 0.44, -0.22);
        lighthouse.castShadow = true;

        const fire = new THREE.Mesh(new THREE.OctahedronGeometry(0.08, 0), beaconMat);
        fire.position.set(0.56, 0.88, -0.22);
        g.add(mole, pier, lighthouse, fire);

        const boat = makeHarborBoat(boatSailMat);
        boat.position.set(0.18, 0.04, 0.34);
        boat.rotation.y = 0.55;
        g.add(boat);
        this._animatedHarborBoats.push({
          mesh: boat,
          orbitRadius: 0.14,
          baseAngle: 0.55,
          speed: 1.4,
          baseY: 0.04,
          phase: i * 1.9,
          mode: 'bob',
        });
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
    const tentMat = new THREE.MeshStandardMaterial({ color: '#395936', flatShading: true, roughness: 0.85 });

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

    // 2) Barbarenlager: kleines Stammeszelt + Palisadenpfähle
    const camp = grid.getPoi('barbarianCamp');
    if (camp) {
      const g = new THREE.Group();
      const baseY = grid.getTerrainHeight(camp.x, camp.z);
      g.position.set(camp.x, baseY, camp.z);

      const tent = new THREE.Mesh(new THREE.ConeGeometry(0.85, 1.15, 6), tentMat);
      tent.position.y = 0.52;
      tent.castShadow = true;
      g.add(tent);

      const stakeGeo = new THREE.CylinderGeometry(0.06, 0.08, 0.62, 5);
      const stakes = new THREE.InstancedMesh(stakeGeo, woodMat, 6);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        dummy.position.set(Math.cos(ang) * 1.1, 0.25, Math.sin(ang) * 1.1);
        dummy.rotation.set(0, ang, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        stakes.setMatrixAt(i, dummy.matrix);
      }
      stakes.instanceMatrix.needsUpdate = true;
      stakes.castShadow = true;
      g.add(stakes);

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
      const baseY = grid.getTerrainHeight(city.x, city.z);

      // 1) Römisch-Rot/Gold-Banner für besetzte Städte/Lager
      const romanBannerGroup = new THREE.Group();
      romanBannerGroup.name = `RomanOccupationBanner_${city.id}`;
      romanBannerGroup.position.set(city.x + 0.55, baseY + 0.25, city.z + 0.45);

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

    // Animierte Hafenschiffe (strikt über gameDeltaTime -> frieren bei Pause sofort ein)
    const t = this._waterSimTime;
    for (let i = 0; i < this._animatedHarborBoats.length; i++) {
      const b = this._animatedHarborBoats[i];
      if (b.mode === 'orbit') {
        const ang = b.baseAngle + t * b.speed;
        b.mesh.position.x = Math.cos(ang) * b.orbitRadius;
        b.mesh.position.z = Math.sin(ang) * b.orbitRadius;
        b.mesh.position.y = b.baseY + Math.sin(t * 2.5 + b.phase) * 0.03;
        b.mesh.rotation.y = -ang;
        b.mesh.rotation.z = Math.cos(t * 2.1 + b.phase) * 0.06;
      } else {
        b.mesh.position.y = b.baseY + Math.sin(t * 2.4 + b.phase) * 0.035;
        b.mesh.rotation.y = b.baseAngle + Math.sin(t * 0.8 + b.phase) * 0.14;
        b.mesh.rotation.z = Math.cos(t * 2.0 + b.phase) * 0.065;
      }
    }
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
  }

  /**
   * Liefert die zuletzt gemessenen WebGL-Draw-Calls & Dreiecke für den Inspector.
   */
  getRenderStats() {
    return Object.freeze({ ...this._lastRenderStats });
  }

  render() {
    this._renderer.render(this.scene, this.camera);
    this._lastRenderStats.drawCalls = this._renderer.info.render.calls;
    this._lastRenderStats.triangles = this._renderer.info.render.triangles;
  }
}
