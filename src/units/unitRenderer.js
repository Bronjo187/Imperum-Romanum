// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { getConquestArrowStyle } from '../ui/conquestUiLogic.js';
import { buildShipModel, createShipPalette, disposeShipModel } from './shipModels.js';
import { disposeLiburnaKits } from './liburnaModel.js';
import { disposeTriremeKits } from './triremeModel.js';
import { disposeQuinqueremeKits } from './quinqueremeModel.js';
import { disposeCenturiaKits } from './centuriaModel.js';
import { disposeManipelKits } from './manipelModel.js';
import { disposeLegionKits } from './legionModel.js';
import { disposeSkirmisherKit } from './skirmisherModel.js';
import { groundParts } from './groundFigures.js';
import { createGroundRing } from './groundRing.js';
import { buildLandModel, createLandPalette, disposeLandModel } from './landModels.js';
import { UnitEffects } from './unitEffects.js';
import { applyWind } from '../map/windCloth.js';
import { clothTime } from './clothTime.js';
import { seaSwell } from '../map/seaShading.js';

const MAX_ARROW_POINTS = 512;
const ARROW_HALF_WIDTH = 0.25;
const ARROW_HEIGHT_OFFSET = 0.36;

/** Schiffsgröße: im Hafen klein, ab `SHIP_OPEN_DIST` volle Seegröße – dazwischen gleitend. */
const SHIP_SCALE_HARBOR = 0.36;
const SHIP_SCALE_OPEN = 0.46;
const SHIP_HARBOR_DIST = 0.8;
const SHIP_OPEN_DIST = 3.5;
/** Herausgezoomt wachsen Schiffe mit, damit sie auf der Karte erkennbar bleiben. */
const SHIP_ZOOM_REF = 40;
const SHIP_ZOOM_MAX = 2;
/** Schiffe näher als dieser Abstand (Tiles) bilden eine Gruppe und fächern sich auf. */
const GROUP_RADIUS = 0.9;
/** Liegeplätze einer Gruppe: Mitte, dann zwei Sechseck-Ringe (Abstand = 1). */
const GROUP_SLOTS = [[0, 0]];
for (let ring = 1; ring <= 2; ring++) {
  for (let i = 0; i < ring * 6; i++) {
    const a = (i / (ring * 6)) * Math.PI * 2;
    GROUP_SLOTS.push([Math.cos(a) * ring, Math.sin(a) * ring]);
  }
}

/**
 * Kürzeste Winkeldifferenz in [-PI, +PI] für weiches Drehen ohne 360°-Sprung.
 * @param {number} from
 * @param {number} to
 */
function shortestAngleDelta(from, to) {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

/**
 * Stilisierter Civ-6-Diorama-3D-Renderer für Einheiten, Auswahlring,
 * Alpha-Interpolation, 3D-Marschpfeile und Ablehnungs-Feedback.
 *
 * Performance-Garantien:
 * - Wiederverwendbare Scratch-Objekte & vorallokierte Marschpfeil-Buffer (0 Allokationen pro Frame).
 * - Sauberes dispose() für alle erstellten GPU-Geometrien & Materialien.
 */
export class UnitRenderer {
  /**
   * @param {object} params
   * @param {THREE.Scene} params.scene
   * @param {THREE.PerspectiveCamera} params.camera
   * @param {HTMLCanvasElement} params.canvas
   * @param {import('../map/mapGrid.js').MapGrid} params.mapGrid
   * @param {((x: number, z: number) => number) | null} [params.surfaceHeight] sichtbare Geländehöhe
   * @param {import('./unitsModule.js').UnitsModule} params.unitsModule
   * @param {import('../time/timeSystem.js').TimeSystem} params.timeSystem
   * @param {import('../core/eventBus.js').EventBus | null} [params.eventBus]
   * @param {import('../fog/fogOfWar.js').FogOfWarModule | null} [params.fogOfWar]
   * @param {import('../fog/fogRenderer.js').FogRenderer | null} [params.fogRenderer]
   */
  constructor({
    scene,
    camera,
    canvas,
    mapGrid,
    surfaceHeight = null,
    unitsModule,
    timeSystem,
    eventBus = null,
    fogOfWar = null,
    fogRenderer = null,
  }) {
    this._scene = scene;
    this._camera = camera;
    this._canvas = canvas;
    this._mapGrid = mapGrid;
    this._surfaceHeight = surfaceHeight || ((x, z) => mapGrid.getTerrainHeight(x, z));
    /** Untergrund für die Figuren; `dt` wird je Bild gesetzt. */
    this._ground = { height: this._surfaceHeight, waterY: mapGrid.waterSurfaceY, dt: 0 };
    /** @type {ReturnType<typeof createGroundRing>[]} geländefolgende Ringe der Landtruppen */
    this._groundRings = [];
    this._groundRingCount = 0;
    this._unitsModule = unitsModule;
    this._timeSystem = timeSystem;
    this._eventBus = eventBus;
    this._fogOfWar = fogOfWar;
    this._fogRenderer = fogRenderer;

    this._rootGroup = new THREE.Group();
    this._rootGroup.name = 'Units3DRoot';
    this._scene.add(this._rootGroup);

    /** @type {Map<number, { unitType: string, domain: string, group: THREE.Group, bodyGroup: THREE.Group, hitbox: THREE.Mesh | null, hpBarGroup: THREE.Group, hpFill: THREE.Mesh, hpFillMat: THREE.MeshBasicMaterial, combatRing: THREE.Mesh, yaw: number, arrow: ReturnType<UnitRenderer['_createMarchArrowRig']> | null, worldX: number, worldY: number, worldZ: number }>} */
    this._unitVisuals = new Map();
    /** @type {THREE.Mesh[]} */
    this._hitboxes = [];
    /** @type {any[]} wiederverwendete Liste für die Schiffsgruppen */
    this._groupShips = [];
    /** @type {THREE.Mesh[]} */
    this._enemyHitboxes = [];

    /** @type {Set<number>} */
    this._selectedUnitIds = new Set();
    /** @type {Set<number> | null} */
    this._previewSelectedUnitIds = null;
    /** @type {number | null} */
    this._hoveredEnemyId = null;

    // Wiederverwendbare Scratch-Objekte (zero-GC im Render-Loop)
    this._raycaster = new THREE.Raycaster();
    this._scratchNdc = new THREE.Vector2();
    this._scratchProj = new THREE.Vector3();
    this._animTime = 0;
    this._simAnimTime = 0;
    this._swell = { h: 0, sx: 0, sz: 0 };

    // Gemeinsame Materialien & wiederverwendbare Geometrien (0 Lecks bei Respawns!)
    this._materials = this._createSharedMaterials();
    /** @type {THREE.BufferGeometry[]} */
    this._ownedGeometries = [];
    this._sharedGeos = this._createSharedGeometries();
    this._effects = new UnitEffects(this._rootGroup, mapGrid);
    // Wehende Standarten der übrigen Völker (eigene Materialien, da Purpur auch Figuren färbt)
    const flagShape = /** @type {const} */ ({ anchor: 'left', start: -0.36, size: 0.72, amplitude: 0.085 });
    this._materials.barbFlag = applyWind(this._materials.barbBanner.clone(), clothTime, flagShape);
    this._materials.carthageFlag = applyWind(this._materials.carthagePurple.clone(), clothTime, flagShape);

    // Wiederverwendbarer Pool goldener Auswahlringe für Einzel- & Mehrfachauswahl (0 GC pro Frame)
    /** @type {THREE.Group[]} */
    this._selectionRings = [];
    this._selectionRing = this._getOrCreateSelectionRing(0);

    // Wiederverwendbarer Pool goldener Formierungs-Ringe samt Resttage-Marke (state === 'forming')
    /** @type {Array<{ group: THREE.Group, ring: THREE.Mesh, badge: THREE.Sprite, canvas: HTMLCanvasElement | null, ctx: CanvasRenderingContext2D | null, texture: THREE.CanvasTexture | null, material: THREE.SpriteMaterial | null, lastText: string }>} */
    this._formingOverlays = [];
    /** @type {THREE.BufferGeometry | null} */
    this._formingRingGeo = null;

    this._enemyHoverRing = this._createEnemyHoverRing();
    this._rootGroup.add(this._enemyHoverRing);

    this._rejectMarker = this._createRejectMarker();
    this._rootGroup.add(this._rejectMarker.group);
    this._rejectTimer = 0;
    this._rejectDuration = 0.72;

    if (this._eventBus) {
      // Sofortiges Cleanup (inkl. dispose) auch bei 0-Tick-Sofort-Respawn derselben Einheiten-ID
      this._eventBus.on('units:removed', ({ unitId }) => {
        this._removeUnitVisual(unitId);
      });

      // Sofortiges 3D-Update bei Truppen-Verschmelzen: Quell-Einheiten entsorgen & Ziel-Modell tauschen (auch in Pause)
      this._eventBus.on('units:merged', ({ targetUnitId, removedUnitIds }) => {
        if (Array.isArray(removedUnitIds)) {
          for (let i = 0; i < removedUnitIds.length; i++) {
            this._removeUnitVisual(removedUnitIds[i]);
          }
        }
        const targetUnit = this._unitsModule.getUnitById(targetUnitId);
        const existingVisual = this._unitVisuals.get(targetUnitId);
        if (targetUnit && targetUnit.alive && existingVisual && existingVisual.landSubModel) {
          this._swapLandSubModel(existingVisual, targetUnit);
        }
      });
    }

    this._syncUnitModels();
  }

  _createSharedMaterials() {
    return {
      romanRed: new THREE.MeshStandardMaterial({
        color: '#a82020',
        flatShading: true,
        roughness: 0.58,
        metalness: 0.08,
        side: THREE.DoubleSide,
      }),
      romanGold: new THREE.MeshStandardMaterial({
        color: '#d4af37',
        flatShading: true,
        roughness: 0.34,
        metalness: 0.58,
        side: THREE.DoubleSide,
      }),
      imperialPurple: new THREE.MeshStandardMaterial({
        color: '#7e2a7e',
        flatShading: true,
        roughness: 0.48,
        metalness: 0.16,
        side: THREE.DoubleSide,
      }),
      steel: new THREE.MeshStandardMaterial({
        color: '#c8cdd6',
        flatShading: true,
        roughness: 0.42,
        metalness: 0.52,
      }),
      woodDark: new THREE.MeshStandardMaterial({
        color: '#6e4528',
        flatShading: true,
        roughness: 0.82,
        metalness: 0.04,
      }),
      woodWarm: new THREE.MeshStandardMaterial({
        color: '#96633a',
        flatShading: true,
        roughness: 0.78,
        metalness: 0.05,
      }),
      sailWhite: new THREE.MeshStandardMaterial({
        color: '#f7f1e3',
        flatShading: true,
        roughness: 0.72,
        metalness: 0.02,
        side: THREE.DoubleSide,
      }),
      caravanWood: new THREE.MeshStandardMaterial({
        color: '#a36e3e',
        flatShading: true,
        roughness: 0.76,
        metalness: 0.04,
      }),
      caravanSail: new THREE.MeshStandardMaterial({
        color: '#f5e4bc',
        flatShading: true,
        roughness: 0.72,
        metalness: 0.02,
        side: THREE.DoubleSide,
      }),
      grainCrate: new THREE.MeshStandardMaterial({
        color: '#dfb04b',
        flatShading: true,
        roughness: 0.65,
        metalness: 0.08,
      }),
      pirateHull: new THREE.MeshStandardMaterial({
        color: '#2b2323',
        flatShading: true,
        roughness: 0.8,
        metalness: 0.1,
      }),
      pirateSail: new THREE.MeshStandardMaterial({
        color: '#1e191f',
        flatShading: true,
        roughness: 0.75,
        metalness: 0.05,
        side: THREE.DoubleSide,
      }),
      pirateCrimson: new THREE.MeshStandardMaterial({
        color: '#991b1b',
        flatShading: true,
        roughness: 0.65,
        metalness: 0.06,
        side: THREE.DoubleSide,
      }),
      ironDark: new THREE.MeshStandardMaterial({
        color: '#525b68',
        flatShading: true,
        roughness: 0.45,
        metalness: 0.55,
      }),
      barbGreen: new THREE.MeshStandardMaterial({
        color: '#2f5732',
        flatShading: true,
        roughness: 0.82,
        metalness: 0.04,
      }),
      barbBanner: new THREE.MeshStandardMaterial({
        color: '#3f783d',
        flatShading: true,
        roughness: 0.78,
        metalness: 0.04,
        side: THREE.DoubleSide,
      }),
      hitbox: new THREE.MeshBasicMaterial({
        visible: false,
      }),
      selectionInner: new THREE.MeshBasicMaterial({
        color: '#f5c76b',
        transparent: true,
        opacity: 0.94,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      selectionOuter: new THREE.MeshBasicMaterial({
        color: '#d4af37',
        transparent: true,
        opacity: 0.38,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      arrowLand: new THREE.MeshBasicMaterial({
        color: '#d9483b',
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      arrowSea: new THREE.MeshBasicMaterial({
        color: '#2dd4bf',
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      arrowIntercept: new THREE.MeshBasicMaterial({
        color: '#f97316',
        transparent: true,
        opacity: 0.94,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      arrowConquestRaze: new THREE.MeshBasicMaterial({
        color: '#dc2626',
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      arrowConquestOccupy: new THREE.MeshBasicMaterial({
        color: '#22c55e',
        transparent: true,
        opacity: 0.94,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      arrowTipGold: new THREE.MeshStandardMaterial({
        color: '#f5c76b',
        emissive: '#8f5d12',
        emissiveIntensity: 0.35,
        flatShading: true,
        roughness: 0.35,
        metalness: 0.45,
      }),
      combatRing: new THREE.MeshBasicMaterial({
        color: '#ef4444',
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      formingRing: new THREE.MeshBasicMaterial({
        color: '#c9a24b',
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      heroCommanderRing: new THREE.MeshBasicMaterial({
        color: '#e6bd5a',
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      hpBg: new THREE.MeshBasicMaterial({
        color: '#0b1220',
        transparent: true,
        opacity: 0.92,
        depthTest: false,
        depthWrite: false,
      }),
      rejectRed: new THREE.MeshBasicMaterial({
        color: '#ef4444',
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
      }),
      carthagePurple: new THREE.MeshStandardMaterial({
        color: '#73265d',
        flatShading: true,
        roughness: 0.62,
        metalness: 0.08,
        side: THREE.DoubleSide,
      }),
      carthageCloth: new THREE.MeshStandardMaterial({
        color: '#f4ead2',
        flatShading: true,
        roughness: 0.78,
        metalness: 0.02,
        side: THREE.DoubleSide,
      }),
      carthageBronze: new THREE.MeshStandardMaterial({
        color: '#d9a441',
        flatShading: true,
        roughness: 0.36,
        metalness: 0.58,
      }),
    };
  }

  /**
   * Vorallokierte gemeinsame Geometrien für Respawn-Einheiten (Karawane, Piraten, Barbaren),
   * HP-Balken und Gefechtsringe -> 0 GPU-Geometrie-Lecks beim Despawn/Respawn.
   */
  _createSharedGeometries() {
    const hpBgGeo = this._trackGeo(new THREE.PlaneGeometry(2.15, 0.3));
    const hpFillGeo = this._trackGeo(new THREE.PlaneGeometry(1.98, 0.18));
    // Links-bündiger Anker (0..1) für sauberes scale.x = hpRatio ohne Rebuild
    hpFillGeo.translate(0.99, 0, 0);

    const combatRingGeo = this._trackGeo(new THREE.RingGeometry(1.12, 1.52, 22));
    combatRingGeo.rotateX(-Math.PI / 2);

    // Getreide-Karawane (breiteres Handelsschiff)
    const caravanHull = this._trackGeo(new THREE.BoxGeometry(1.18, 0.38, 1.65));
    const caravanBow = this._trackGeo(new THREE.ConeGeometry(0.62, 0.72, 4));
    caravanBow.rotateX(Math.PI / 2);
    caravanBow.rotateZ(Math.PI / 4);
    const caravanMast = this._trackGeo(new THREE.CylinderGeometry(0.05, 0.07, 2.05, 6));
    const caravanYard = this._trackGeo(new THREE.CylinderGeometry(0.035, 0.035, 1.52, 6));
    caravanYard.rotateZ(Math.PI / 2);
    const caravanSail = this._trackGeo(new THREE.PlaneGeometry(1.42, 1.16, 3, 3));
    const csPos = caravanSail.attributes.position;
    for (let i = 0; i < csPos.count; i++) {
      const sy = csPos.getY(i);
      const bulge = Math.cos((sy / 0.58) * (Math.PI * 0.48)) * 0.28;
      csPos.setZ(i, bulge);
    }
    caravanSail.computeVertexNormals();
    const caravanCrate = this._trackGeo(new THREE.BoxGeometry(0.32, 0.26, 0.32));

    // Piraten-Korsaren (schlankes dunkles Raubschiff)
    const pirateHull = this._trackGeo(new THREE.BoxGeometry(0.72, 0.3, 1.85));
    const pirateBow = this._trackGeo(new THREE.ConeGeometry(0.4, 0.82, 4));
    pirateBow.rotateX(Math.PI / 2);
    pirateBow.rotateZ(Math.PI / 4);
    const pirateRam = this._trackGeo(new THREE.ConeGeometry(0.14, 0.75, 4));
    pirateRam.rotateX(Math.PI / 2);
    const pirateMast = this._trackGeo(new THREE.CylinderGeometry(0.045, 0.065, 2.15, 6));
    const pirateYard = this._trackGeo(new THREE.CylinderGeometry(0.035, 0.035, 1.48, 6));
    pirateYard.rotateZ(Math.PI / 2);
    const pirateSail = this._trackGeo(new THREE.PlaneGeometry(1.38, 1.2, 3, 3));
    const psPos = pirateSail.attributes.position;
    for (let i = 0; i < psPos.count; i++) {
      const sy = psPos.getY(i);
      const bulge = Math.cos((sy / 0.6) * (Math.PI * 0.48)) * 0.3;
      psPos.setZ(i, bulge);
    }
    pirateSail.computeVertexNormals();
    const pirateBand = this._trackGeo(new THREE.PlaneGeometry(1.36, 0.32, 3, 1));

    // Barbaren-Kriegstrupp (Krieger + Rundschilde + Speere + Banner)
    const barbBody = this._trackGeo(new THREE.CylinderGeometry(0.24, 0.3, 0.72, 6));
    const barbShield = this._trackGeo(new THREE.CylinderGeometry(0.34, 0.34, 0.08, 8));
    barbShield.rotateX(Math.PI / 2);
    const barbSpear = this._trackGeo(new THREE.CylinderGeometry(0.03, 0.035, 1.95, 5));
    const barbFlag = this._trackGeo(new THREE.PlaneGeometry(0.72, 0.46, 10, 3));

    // Großzügige Klick-Hitboxen für sichtbare Feinde (Rechtsklick-Angriff)
    const pirateHitbox = this._trackGeo(new THREE.BoxGeometry(2.4, 3.0, 3.2));
    const barbHitbox = this._trackGeo(new THREE.CylinderGeometry(1.5, 1.5, 2.9, 8));

    return {
      hpBgGeo,
      hpFillGeo,
      combatRingGeo,
      caravanHull,
      caravanBow,
      caravanMast,
      caravanYard,
      caravanSail,
      caravanCrate,
      pirateHull,
      pirateBow,
      pirateRam,
      pirateMast,
      pirateYard,
      pirateSail,
      pirateBand,
      pirateHitbox,
      barbBody,
      barbShield,
      barbSpear,
      barbFlag,
      barbHitbox,
    };
  }

  /**
   * Registriert eine Geometrie für sauberes dispose().
   * @template {THREE.BufferGeometry} T
   * @param {T} geo
   * @returns {T}
   */
  _trackGeo(geo) {
    this._ownedGeometries.push(geo);
    return geo;
  }

  _createSelectionRing() {
    const group = new THREE.Group();
    group.visible = false;
    group.renderOrder = 8;

    if (!this._selectionInnerGeo) {
      this._selectionInnerGeo = this._trackGeo(new THREE.RingGeometry(1.18, 1.46, 28));
      this._selectionInnerGeo.rotateX(-Math.PI / 2);
    }
    if (!this._selectionOuterGeo) {
      this._selectionOuterGeo = this._trackGeo(new THREE.RingGeometry(1.48, 1.82, 28));
      this._selectionOuterGeo.rotateX(-Math.PI / 2);
    }

    const inner = new THREE.Mesh(this._selectionInnerGeo, this._materials.selectionInner);
    group.add(inner);

    const outer = new THREE.Mesh(this._selectionOuterGeo, this._materials.selectionOuter);
    group.add(outer);

    return group;
  }

  /**
   * Liefert den Auswahlring am Pool-Index (erzeugt ihn bei Bedarf mit geteilter Geometrie).
   * @param {number} index
   * @returns {THREE.Group}
   */
  _getOrCreateSelectionRing(index) {
    while (this._selectionRings.length <= index) {
      const ring = this._createSelectionRing();
      this._rootGroup.add(ring);
      this._selectionRings.push(ring);
    }
    return this._selectionRings[index];
  }

  /** Nächster freier geländefolgender Ring aus dem Pool. */
  _showGroundRing(material, x, z, radius, width) {
    let ring = this._groundRings[this._groundRingCount];
    if (!ring) {
      ring = createGroundRing();
      this._trackGeo(ring.geometry);
      ring.mesh.renderOrder = 8;
      this._rootGroup.add(ring.mesh);
      this._groundRings.push(ring);
    }
    this._groundRingCount++;
    ring.show(material, x, z, radius, width, this._surfaceHeight);
  }

  /** Außenradius des Auswahlrings einer Landtruppe in ihrer aktuellen Größe. */
  _landRadius(visual) {
    const model = visual.landSubModel || visual.warband;
    const radius = (model?.userData.ringRadius || 1) * visual.bodyGroup.scale.x * (model?.scale.x || 1);
    return Math.max(0.6, radius + 0.14);
  }

  _createEnemyHoverRing() {
    const geo = this._trackGeo(new THREE.RingGeometry(1.25, 1.62, 24));
    geo.rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(geo, this._materials.combatRing);
    ring.visible = false;
    ring.renderOrder = 11;
    return ring;
  }

  _createRejectMarker() {
    const group = new THREE.Group();
    group.visible = false;
    group.renderOrder = 15;

    const ringGeo = this._trackGeo(new THREE.RingGeometry(0.55, 0.85, 20));
    ringGeo.rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(ringGeo, this._materials.rejectRed);
    group.add(ring);

    const barGeo = this._trackGeo(new THREE.PlaneGeometry(1.15, 0.2));
    barGeo.rotateX(-Math.PI / 2);
    const bar1 = new THREE.Mesh(barGeo, this._materials.rejectRed);
    bar1.rotation.y = Math.PI / 4;
    const bar2 = new THREE.Mesh(barGeo, this._materials.rejectRed);
    bar2.rotation.y = -Math.PI / 4;
    group.add(bar1, bar2);

    return { group };
  }

  /**
   * Stilisierte römische Legion (Römisch-Rot #a82020 & Gold #d4af37,
   * Scutum-Schild und erhobene Adler-Standarte / Aquila).
   * Vorwärtsrichtung ist +Z.
   * @param {number} unitId
   */
  /**
   * Erzeugt das 3D-Visual einer römischen Land-Einheit mit klassenspezifischer Silhouette
   * (Zenturie, Kohorte oder Legion) aus `landModels.js` + ausklappbarer Transportfähre.
   * @param {number} unitId
   * @param {string | null} [landClass='legio']
   * @param {'senate' | 'personal' | string} [allegiance='senate']
   */
  _createLegionVisual(unitId, landClass = 'legio', allegiance = 'senate', faction = 'rome') {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const palette = createLandPalette(this._materials, allegiance, faction);
    const landSubModel = buildLandModel(landClass || 'legio', palette);
    body.add(landSubModel);

    // Ausklappbare Transportfähre (nur sichtbar, wenn Land-Einheit auf See eingeschifft ist)
    const embarkBoat = new THREE.Group();
    const boatHullGeo = this._trackGeo(new THREE.BoxGeometry(1.55, 0.36, 2.75));
    const boatHull = new THREE.Mesh(boatHullGeo, this._materials.woodDark);
    boatHull.position.set(0, -0.06, 0);
    boatHull.castShadow = true;
    boatHull.receiveShadow = true;
    embarkBoat.add(boatHull);

    const boatDeckGeo = this._trackGeo(new THREE.BoxGeometry(1.42, 0.08, 2.55));
    const boatDeck = new THREE.Mesh(boatDeckGeo, this._materials.woodWarm);
    boatDeck.position.set(0, 0.14, 0);
    embarkBoat.add(boatDeck);

    const boatProwGeo = this._trackGeo(new THREE.ConeGeometry(0.66, 0.95, 4));
    boatProwGeo.rotateX(Math.PI / 2);
    boatProwGeo.rotateZ(Math.PI / 4);
    const boatProw = new THREE.Mesh(boatProwGeo, this._materials.woodDark);
    boatProw.position.set(0, -0.02, 1.75);
    embarkBoat.add(boatProw);

    const boatMastGeo = this._trackGeo(new THREE.CylinderGeometry(0.05, 0.06, 2.05, 6));
    const boatMast = new THREE.Mesh(boatMastGeo, this._materials.woodWarm);
    boatMast.position.set(0, 1.12, -0.82);
    embarkBoat.add(boatMast);

    const boatSailGeo = this._trackGeo(new THREE.BoxGeometry(1.45, 1.05, 0.07));
    const boatSail = new THREE.Mesh(boatSailGeo, this._materials.caravanSail);
    boatSail.position.set(0, 1.48, -0.76);
    boatSail.castShadow = true;
    embarkBoat.add(boatSail);

    embarkBoat.visible = false;
    body.add(embarkBoat);

    // Großzügige unsichtbare Hitbox (geteiltes Geometry-Objekt -> kein GPU-Leck bei Spawns)
    const hitbox = new THREE.Mesh(this._sharedGeos.barbHitbox, this._materials.hitbox);
    hitbox.position.y = 1.45;
    hitbox.userData.unitId = unitId;
    root.add(hitbox);

    return { root, body, hitbox, embarkBoat, landSubModel, ferrySail: boatSail };
  }

  /**
   * Stilisierte antike Trireme (Holzrumpf, weiß-rotes geblähtes Segel, goldener Rammsporn).
   * Vorwärtsrichtung ist +Z.
   * @param {number} unitId
   */
  /**
   * Erzeugt das 3D-Visual einer Flottille mit klassenspezifischer Silhouette
   * (Liburne, Trireme oder Quinquereme) aus `shipModels.js`.
   * @param {number} unitId
   * @param {string | null} [shipClass='trireme']
   * @param {string} [faction='rome']
   */
  _createFleetVisual(unitId, shipClass = 'trireme', faction = 'rome') {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const palette = createShipPalette(this._materials, faction);
    const shipSubModel = buildShipModel(shipClass || 'trireme', palette);
    body.add(shipSubModel);

    // Großzügige unsichtbare Hitbox (geteiltes Geometry-Objekt -> kein GPU-Leck bei Spawns)
    const hitbox = new THREE.Mesh(this._sharedGeos.pirateHitbox, this._materials.hitbox);
    hitbox.position.set(0, 1.35, 0.1);
    hitbox.userData.unitId = unitId;
    root.add(hitbox);

    return { root, body, hitbox, shipSubModel };
  }

  /**
   * 1) Getreide-Karawane: etwas breiteres Handelsschiff mit warmem Holzrumpf,
   *    hellem beige-goldenem Segel und 3 stilisierten Getreide-Kisten auf Deck.
   */
  _createCaravanVisual() {
    const g = this._sharedGeos;
    const m = this._materials;
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const hull = new THREE.Mesh(g.caravanHull, m.caravanWood);
    hull.position.set(0, 0.19, 0);
    hull.castShadow = true;
    hull.receiveShadow = true;
    body.add(hull);

    const bow = new THREE.Mesh(g.caravanBow, m.caravanWood);
    bow.position.set(0, 0.2, 1.15);
    bow.castShadow = true;
    body.add(bow);

    // 3 stilisierte Getreide-/Amphoren-Kisten auf Deck
    const c1 = new THREE.Mesh(g.caravanCrate, m.grainCrate);
    c1.position.set(-0.24, 0.48, -0.38);
    const c2 = new THREE.Mesh(g.caravanCrate, m.grainCrate);
    c2.position.set(0.24, 0.48, -0.34);
    const c3 = new THREE.Mesh(g.caravanCrate, m.romanGold);
    c3.position.set(0, 0.72, -0.36);
    c1.castShadow = true;
    c2.castShadow = true;
    c3.castShadow = true;
    body.add(c1, c2, c3);

    const mast = new THREE.Mesh(g.caravanMast, m.woodWarm);
    mast.position.set(0, 1.28, 0.2);
    mast.castShadow = true;
    body.add(mast);

    const yard = new THREE.Mesh(g.caravanYard, m.woodWarm);
    yard.position.set(0, 2.02, 0.24);
    body.add(yard);

    const sail = new THREE.Mesh(g.caravanSail, m.caravanSail);
    sail.position.set(0, 1.44, 0.3);
    sail.castShadow = true;
    body.add(sail);

    return { root, body, hitbox: null, sail };
  }

  /**
   * 2) Piraten-Korsaren: schlankes dunkles Raubschiff (dunkles Holz,
   *    schwarz-dunkelrotes Segel, spitzer Eisen-Rammsporn).
   * @param {number} unitId
   */
  _createPirateVisual(unitId) {
    const g = this._sharedGeos;
    const m = this._materials;
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const hull = new THREE.Mesh(g.pirateHull, m.pirateHull);
    hull.position.set(0, 0.15, 0);
    hull.castShadow = true;
    body.add(hull);

    const bow = new THREE.Mesh(g.pirateBow, m.pirateHull);
    bow.position.set(0, 0.16, 1.28);
    bow.castShadow = true;
    body.add(bow);

    const ram = new THREE.Mesh(g.pirateRam, m.ironDark);
    ram.position.set(0, 0.13, 1.82);
    ram.castShadow = true;
    body.add(ram);

    const mast = new THREE.Mesh(g.pirateMast, m.pirateHull);
    mast.position.set(0, 1.3, 0.05);
    mast.castShadow = true;
    body.add(mast);

    const yard = new THREE.Mesh(g.pirateYard, m.pirateHull);
    yard.position.set(0, 2.1, 0.1);
    body.add(yard);

    const sail = new THREE.Mesh(g.pirateSail, m.pirateSail);
    sail.position.set(0, 1.48, 0.16);
    sail.castShadow = true;
    body.add(sail);

    const band = new THREE.Mesh(g.pirateBand, m.pirateCrimson);
    band.position.set(0, 1.5, 0.48);
    body.add(band);

    const hitbox = new THREE.Mesh(g.pirateHitbox, m.hitbox);
    hitbox.position.set(0, 1.35, 0.1);
    hitbox.userData.unitId = unitId;
    hitbox.userData.isEnemy = true;
    root.add(hitbox);

    return { root, body, hitbox, sail, sailBand: band };
  }

  /**
   * 3) Barbaren-Kriegstrupp: waldgrün-braune Krieger mit Rundschilden,
   *    Speeren und Stammes-Standarte (klarer Farbkontrast zur römischen Legion).
   * @param {number} unitId
   */
  _createBarbarianVisual(unitId) {
    const g = this._sharedGeos;
    const m = this._materials;
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const band = new THREE.Group();
    body.add(band);

    // 2 stilisierte Kriegerkörper
    const w1 = new THREE.Mesh(g.barbBody, m.woodDark);
    w1.position.set(-0.28, 0.56, -0.08);
    w1.castShadow = true;
    const w2 = new THREE.Mesh(g.barbBody, m.barbGreen);
    w2.position.set(0.28, 0.56, -0.02);
    w2.castShadow = true;
    band.add(w1, w2);

    // 3 kleine Rundschilde vorn (+Z)
    const s1 = new THREE.Mesh(g.barbShield, m.woodWarm);
    s1.position.set(-0.42, 0.58, 0.36);
    const s2 = new THREE.Mesh(g.barbShield, m.ironDark);
    s2.position.set(0, 0.62, 0.44);
    const s3 = new THREE.Mesh(g.barbShield, m.woodWarm);
    s3.position.set(0.42, 0.58, 0.36);
    s1.castShadow = true;
    s2.castShadow = true;
    s3.castShadow = true;
    band.add(s1, s2, s3);

    // 2 schräge Speere + Stammes-Standarte
    const sp1 = new THREE.Mesh(g.barbSpear, m.woodWarm);
    sp1.position.set(-0.48, 1.15, -0.14);
    sp1.rotation.z = 0.14;
    sp1.castShadow = true;
    const sp2 = new THREE.Mesh(g.barbSpear, m.woodWarm);
    sp2.position.set(0.46, 1.22, -0.18);
    sp2.rotation.z = -0.08;
    sp2.castShadow = true;
    band.add(sp1, sp2);

    const flag = new THREE.Mesh(g.barbFlag, m.barbFlag);
    flag.userData.standard = true;
    flag.position.set(0.84, 1.92, -0.18);
    flag.castShadow = true;
    band.add(flag);
    // Zwei Krieger mit ihrer Ausrüstung, jeder auf seiner eigenen Geländehöhe
    for (const part of [w1, s1, s2, sp1]) part.userData.anchor = [-0.28, 0];
    for (const part of [w2, s3, sp2, flag]) part.userData.anchor = [0.28, 0];
    groundParts(band, 0.2);
    band.userData.ringRadius = 1.05;

    const hitbox = new THREE.Mesh(g.barbHitbox, m.hitbox);
    hitbox.position.set(0, 1.45, 0);
    hitbox.userData.unitId = unitId;
    hitbox.userData.isEnemy = true;
    root.add(hitbox);

    return { root, body, hitbox, warband: band };
  }

  /**
   * 4) Karthagisches Heer in Tyrischem Purpur:
   *    weißen Leinen-Tuniken, Bronze-Rundschilden & Purpur-Standarte.
   * @param {number} unitId
   * @param {string | null} [landClass] die Zenturie erscheint als numidische Plänkler
   */
  _createCarthageArmyVisual(unitId, landClass = null) {
    const g = this._sharedGeos;
    const m = this._materials;
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const hitbox = new THREE.Mesh(g.barbHitbox, m.hitbox);
    hitbox.position.set(0, 1.45, 0);
    hitbox.userData.unitId = unitId;
    hitbox.userData.isEnemy = true;
    root.add(hitbox);

    const model = this._createCarthageArmyModel(landClass);
    body.add(model.landSubModel || model.warband);
    return { root, body, hitbox, ...model };
  }

  /**
   * @param {string | null} landClass
   * @returns {{ landSubModel: THREE.Group | null, warband: THREE.Group | null }}
   */
  _createCarthageArmyModel(landClass) {
    if (landClass === 'centuria') {
      const palette = createLandPalette(this._materials, 'senate', 'carthage');
      return { landSubModel: buildLandModel('centuria', palette), warband: null };
    }
    const g = this._sharedGeos;
    const m = this._materials;
    const band = new THREE.Group();

    const w1 = new THREE.Mesh(g.barbBody, m.carthageCloth);
    w1.position.set(-0.28, 0.56, -0.06);
    w1.castShadow = true;
    const w2 = new THREE.Mesh(g.barbBody, m.carthagePurple);
    w2.position.set(0.28, 0.56, -0.02);
    w2.castShadow = true;
    band.add(w1, w2);

    const s1 = new THREE.Mesh(g.barbShield, m.carthageBronze);
    s1.position.set(-0.42, 0.58, 0.36);
    const s2 = new THREE.Mesh(g.barbShield, m.carthageCloth);
    s2.position.set(0, 0.62, 0.44);
    const s3 = new THREE.Mesh(g.barbShield, m.carthageBronze);
    s3.position.set(0.42, 0.58, 0.36);
    s1.castShadow = true;
    s2.castShadow = true;
    s3.castShadow = true;
    band.add(s1, s2, s3);

    const sp1 = new THREE.Mesh(g.barbSpear, m.woodWarm);
    sp1.position.set(-0.48, 1.15, -0.14);
    sp1.rotation.z = 0.12;
    sp1.castShadow = true;
    const sp2 = new THREE.Mesh(g.barbSpear, m.carthageBronze);
    sp2.position.set(0.46, 1.24, -0.18);
    sp2.rotation.z = -0.06;
    sp2.castShadow = true;
    band.add(sp1, sp2);

    const flag = new THREE.Mesh(g.barbFlag, m.carthageFlag);
    flag.userData.standard = true;
    flag.position.set(0.84, 1.94, -0.18);
    flag.castShadow = true;
    band.add(flag);
    // Zwei Krieger mit ihrer Ausrüstung, jeder auf seiner eigenen Geländehöhe
    for (const part of [w1, s1, s2, sp1]) part.userData.anchor = [-0.28, 0];
    for (const part of [w2, s3, sp2, flag]) part.userData.anchor = [0.28, 0];
    groundParts(band, 0.2);
    band.userData.ringRadius = 1.05;

    return { landSubModel: null, warband: band };
  }

  /** Tauscht Plänkler und Heeresmodell, wenn die Truppenklasse wechselt (Verschmelzen). */
  _syncCarthageArmyModel(visual, unit) {
    if ((unit.landClass === 'centuria') === Boolean(visual.landSubModel)) return;
    visual.bodyGroup.remove(visual.landSubModel || visual.warband);
    disposeLandModel(visual.landSubModel);
    const model = this._createCarthageArmyModel(unit.landClass);
    visual.bodyGroup.add(model.landSubModel || model.warband);
    visual.landSubModel = model.landSubModel;
    visual.warband = model.warband;
  }

  /**
   * 5) Punische Kriegsflotte (Quinquereme): warmes Zedernholz, Bronze-Rammsporn,
   *    helles Segel mit markantem Purpur-Band.
   * @param {number} unitId
   */
  /**
   * Punische Flotte: nutzt ebenfalls die modulare 3D-Schiffssilhouette (Standard: Quinquereme)
   * mit Karthago-Akzentpalette (Purpur, Bronze & Sand-Segel).
   * @param {number} unitId
   * @param {string | null} [shipClass='quinquereme']
   */
  _createCarthageFleetVisual(unitId, shipClass = 'quinquereme') {
    const g = this._sharedGeos;
    const m = this._materials;
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const palette = createShipPalette(m, 'carthage');
    const shipSubModel = buildShipModel(shipClass || 'quinquereme', palette);
    body.add(shipSubModel);

    const hitbox = new THREE.Mesh(g.pirateHitbox, m.hitbox);
    hitbox.position.set(0, 1.35, 0.1);
    hitbox.userData.unitId = unitId;
    hitbox.userData.isEnemy = true;
    root.add(hitbox);

    return { root, body, hitbox, shipSubModel };
  }

  /**
   * Schwebender kompakter 3D-HP-Balken + pulsierender Gefechtsring.
   * @param {string} faction
   */
  _createCombatUiAttachments(faction) {
    const g = this._sharedGeos;
    const m = this._materials;

    const hpBarGroup = new THREE.Group();
    hpBarGroup.position.set(0, 3.25, 0);
    hpBarGroup.visible = false;

    const bg = new THREE.Mesh(g.hpBgGeo, m.hpBg);
    bg.renderOrder = 16;
    hpBarGroup.add(bg);

    // Beide Meshes im Transparent-Pass mit expliziter renderOrder (17 > 16),
    // damit der grüne/rote Balken garantiert VOR dem dunklen Hintergrund gerendert wird!
    const hpFillMat = new THREE.MeshBasicMaterial({
      color: faction === 'rome' ? '#4ade80' : '#ef4444',
      transparent: true,
      opacity: 1.0,
      depthTest: false,
      depthWrite: false,
    });
    const hpFill = new THREE.Mesh(g.hpFillGeo, hpFillMat);
    hpFill.position.set(-0.99, 0, 0.01);
    hpFill.renderOrder = 17;
    hpBarGroup.add(hpFill);

    const combatRing = new THREE.Mesh(g.combatRingGeo, m.combatRing);
    combatRing.position.y = 0.2;
    combatRing.visible = false;
    combatRing.renderOrder = 10;

    return { hpBarGroup, hpFill, hpFillMat, combatRing };
  }

  /**
   * Vorallokierter 3D-Marschpfeil (Ribbon-BufferGeometry + Pfeilspitze + Zielring).
   * Keine Allokationen pro Frame!
   * @param {'land' | 'sea'} domain
   */
  _createMarchArrowRig(domain) {
    const group = new THREE.Group();
    group.visible = false;
    group.renderOrder = 9;

    const maxVerts = MAX_ARROW_POINTS * 2;
    const maxIndices = (MAX_ARROW_POINTS - 1) * 6;
    const positions = new Float32Array(maxVerts * 3);
    const indices = new Uint16Array(maxIndices);

    for (let i = 0; i < MAX_ARROW_POINTS - 1; i++) {
      const v = i * 2;
      const idx = i * 6;
      indices[idx] = v;
      indices[idx + 1] = v + 1;
      indices[idx + 2] = v + 2;
      indices[idx + 3] = v + 1;
      indices[idx + 4] = v + 3;
      indices[idx + 5] = v + 2;
    }

    const ribbonGeo = this._trackGeo(new THREE.BufferGeometry());
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    ribbonGeo.setAttribute('position', posAttr);
    ribbonGeo.setIndex(new THREE.BufferAttribute(indices, 1));
    ribbonGeo.setDrawRange(0, 0);

    const ribbonMat = domain === 'sea' ? this._materials.arrowSea : this._materials.arrowLand;
    const ribbonMesh = new THREE.Mesh(ribbonGeo, ribbonMat);
    ribbonMesh.frustumCulled = false;
    group.add(ribbonMesh);

    // Pfeilspitze am Ziel
    const coneGeo = this._trackGeo(new THREE.ConeGeometry(0.54, 1.25, 5));
    coneGeo.rotateX(Math.PI / 2);
    const headMesh = new THREE.Mesh(coneGeo, this._materials.arrowTipGold);
    headMesh.castShadow = true;
    group.add(headMesh);

    // Dezenter Zielring am Endpunkt
    const targetRingGeo = this._trackGeo(new THREE.RingGeometry(0.46, 0.72, 18));
    targetRingGeo.rotateX(-Math.PI / 2);
    const targetRingMesh = new THREE.Mesh(targetRingGeo, ribbonMat);
    group.add(targetRingMesh);

    this._rootGroup.add(group);

    return {
      group,
      ribbonMesh,
      ribbonGeo,
      posAttr,
      positions,
      headMesh,
      targetRingMesh,
    };
  }

  /**
   * Entfernt eine Geometrie aus dem Tracking-Array und gibt sie per dispose() frei.
   * @param {THREE.BufferGeometry | null | undefined} geo
   */
  _disposeTrackedGeo(geo) {
    if (!geo) return;
    const idx = this._ownedGeometries.indexOf(geo);
    if (idx !== -1) {
      this._ownedGeometries.splice(idx, 1);
    }
    geo.dispose();
  }

  /**
   * Entfernt das 3D-Visual einer besiegten/aufgelösten/despawnten Einheit sauber aus Szene & GPU.
   * @param {number} unitId
   */
  _removeUnitVisual(unitId) {
    this._selectedUnitIds.delete(unitId);
    if (this._previewSelectedUnitIds) {
      this._previewSelectedUnitIds.delete(unitId);
    }

    const visual = this._unitVisuals.get(unitId);
    if (!visual) return;

    this._rootGroup.remove(visual.group);
    visual.hpFillMat.dispose();

    if (visual.shipSubModel) {
      disposeShipModel(visual.shipSubModel);
      visual.shipSubModel = null;
    }

    if (visual.landSubModel) {
      disposeLandModel(visual.landSubModel);
      visual.landSubModel = null;
    }

    if (visual.embarkBoat) {
      visual.embarkBoat.traverse((child) => {
        if (child instanceof THREE.Mesh && child.geometry) {
          this._disposeTrackedGeo(child.geometry);
        }
      });
      visual.embarkBoat = null;
    }

    if (visual.hitbox) {
      const idx = this._hitboxes.indexOf(visual.hitbox);
      if (idx !== -1) this._hitboxes.splice(idx, 1);
      const eIdx = this._enemyHitboxes.indexOf(visual.hitbox);
      if (eIdx !== -1) this._enemyHitboxes.splice(eIdx, 1);
    }

    if (this._hoveredEnemyId === unitId) {
      this._hoveredEnemyId = null;
    }

    if (visual.arrow) {
      this._rootGroup.remove(visual.arrow.group);
      this._disposeTrackedGeo(visual.arrow.ribbonGeo);
      this._disposeTrackedGeo(visual.arrow.headMesh?.geometry);
      this._disposeTrackedGeo(visual.arrow.targetRingMesh?.geometry);
    }

    this._unitVisuals.delete(unitId);
  }

  /**
   * Tauscht das 3D-Schiffs-Submodell einer bestehenden See-Einheit im laufenden Betrieb aus
   * (inkl. dispose() auf nicht-geteilten Geometrien), ohne Position, Rotation, Wippen
   * oder Auswahlring zu verlieren.
   * @param {any} visual
   * @param {import('./unitTypes.js').UnitEntity} unit
   */
  _swapShipSubModel(visual, unit) {
    const fallbackClass = unit.type === 'carthageFleet' ? 'quinquereme' : 'trireme';
    const targetClass = unit.shipClass || fallbackClass;
    if (visual.shipSubModel && visual.shipSubModel.userData.shipClass === targetClass) {
      return;
    }

    if (visual.shipSubModel) {
      visual.bodyGroup.remove(visual.shipSubModel);
      disposeShipModel(visual.shipSubModel);
    }

    const palette = createShipPalette(this._materials, unit.faction);
    const nextSubModel = buildShipModel(targetClass, palette);
    visual.bodyGroup.add(nextSubModel);
    visual.shipSubModel = nextSubModel;
  }

  /**
   * Tauscht das 3D-Landformations-Submodell einer bestehenden römischen Land-Einheit im laufenden
   * Betrieb aus (bei Typwechsel `landClass` oder Wechsel auf Klientel-Treue), inkl. sauberem
   * `dispose()`, ohne Position, Rotation, Auswahlring oder Lebensbalken zu verlieren.
   * @param {any} visual
   * @param {import('./unitTypes.js').UnitEntity} unit
   */
  _swapLandSubModel(visual, unit) {
    const targetClass = unit.landClass || 'legio';
    const targetAllegiance = unit.allegiance === 'personal' ? 'personal' : 'senate';
    if (
      visual.landSubModel &&
      visual.landSubModel.userData.landClass === targetClass &&
      visual.landSubModel.userData.allegiance === targetAllegiance
    ) {
      return;
    }

    if (visual.landSubModel) {
      visual.bodyGroup.remove(visual.landSubModel);
      disposeLandModel(visual.landSubModel);
    }

    const palette = createLandPalette(this._materials, targetAllegiance, unit.faction);
    const nextSubModel = buildLandModel(targetClass, palette);
    visual.bodyGroup.add(nextSubModel);
    visual.landSubModel = nextSubModel;
  }

  _syncUnitModels() {
    const units = this._unitsModule.getAllUnits();

    // 1) Entfernte/besiegte Einheiten sauber aus Szene & GPU bereinigen
    for (const unitId of [...this._unitVisuals.keys()]) {
      const existingUnit = this._unitsModule.getUnitById(unitId);
      if (!existingUnit || !existingUnit.alive) {
        this._removeUnitVisual(unitId);
      }
    }

    // 2) Neue Einheiten erzeugen & bestehende Einheiten auf Live-Klassen-/Treuewechsel prüfen
    for (let i = 0; i < units.length; i++) {
      const unit = units[i];
      if (!unit.alive) continue;

      const existingVisual = this._unitVisuals.get(unit.id);
      if (existingVisual) {
        if (existingVisual.shipSubModel) {
          const fallbackClass = unit.type === 'carthageFleet' ? 'quinquereme' : 'trireme';
          const targetClass = unit.shipClass || fallbackClass;
          if (existingVisual.shipSubModel.userData.shipClass !== targetClass) {
            this._swapShipSubModel(existingVisual, unit);
          }
        }
        if (unit.type === 'carthageArmy') {
          this._syncCarthageArmyModel(existingVisual, unit);
        } else if (existingVisual.landSubModel) {
          const targetLandClass = unit.landClass || 'legio';
          const targetAllegiance = unit.allegiance === 'personal' ? 'personal' : 'senate';
          if (
            existingVisual.landSubModel.userData.landClass !== targetLandClass ||
            existingVisual.landSubModel.userData.allegiance !== targetAllegiance
          ) {
            this._swapLandSubModel(existingVisual, unit);
          }
        }
        continue;
      }

      let built;
      if (unit.type === 'fleet') {
        built = this._createFleetVisual(unit.id, unit.shipClass || 'trireme', unit.faction);
      } else if (unit.type === 'legion' || unit.type === 'italianArmy') {
        built = this._createLegionVisual(unit.id, unit.landClass || 'legio', unit.allegiance, unit.faction);
      } else if (unit.type === 'caravan') {
        built = this._createCaravanVisual();
      } else if (unit.type === 'pirate') {
        built = this._createPirateVisual(unit.id);
      } else if (unit.type === 'barbarian') {
        built = this._createBarbarianVisual(unit.id);
      } else if (unit.type === 'carthageArmy') {
        built = this._createCarthageArmyVisual(unit.id, unit.landClass);
      } else if (unit.type === 'carthageFleet') {
        built = this._createCarthageFleetVisual(unit.id, unit.shipClass || 'quinquereme');
      } else {
        continue;
      }

      const attachments = this._createCombatUiAttachments(unit.faction);
      built.root.add(attachments.hpBarGroup);
      built.root.add(attachments.combatRing);

      const world = this._mapGrid.gridToWorld(unit.currPos.x, unit.currPos.y);
      const y = (unit.domain === 'sea' ? this._mapGrid.getTerrainHeight(world.x, world.z) : this._surfaceHeight(world.x, world.z));
      built.root.position.set(world.x, y, world.z);

      this._rootGroup.add(built.root);
      if (built.hitbox) {
        if (built.hitbox.userData.isEnemy) {
          this._enemyHitboxes.push(built.hitbox);
        } else {
          this._hitboxes.push(built.hitbox);
        }
      }

      // Marsch-/Abfangpfeile nur für steuerbare römische Einheiten (Legion & Flottille)
      const arrow =
        unit.type === 'legion' || unit.type === 'fleet'
          ? this._createMarchArrowRig(unit.domain)
          : null;

      this._unitVisuals.set(unit.id, {
        unitType: unit.type,
        domain: unit.domain,
        group: built.root,
        bodyGroup: built.body,
        shipSubModel: built.shipSubModel || null,
        landSubModel: built.landSubModel || null,
        warband: built.warband || null,
        embarkBoat: built.embarkBoat || null,
        sail: built.sail || null,
        sailBand: built.sailBand || null,
        ferrySail: built.ferrySail || null,
        hitbox: built.hitbox,
        hpBarGroup: attachments.hpBarGroup,
        hpFill: attachments.hpFill,
        hpFillMat: attachments.hpFillMat,
        combatRing: attachments.combatRing,
        yaw: unit.domain === 'sea' ? -0.45 : 0.25,
        arrow,
        worldX: world.x,
        worldY: y,
        worldZ: world.z,
      });
    }
  }

  /**
   * Setzt eine einzelne ausgewählte Einheiten-ID (abwärtskompatibel).
   * @param {number | null} unitId
   */
  setSelectedUnitId(unitId) {
    this._selectedUnitIds.clear();
    if (typeof unitId === 'number') {
      this._selectedUnitIds.add(unitId);
    }
  }

  /**
   * Setzt mehrere ausgewählte Einheiten-IDs für die goldenen Auswahlringe.
   * @param {number[]} unitIds
   */
  setSelectedUnitIds(unitIds) {
    this._selectedUnitIds.clear();
    if (!Array.isArray(unitIds)) return;
    for (let i = 0; i < unitIds.length; i++) {
      this._selectedUnitIds.add(unitIds[i]);
    }
  }

  /**
   * Setzt eine temporäre Vorschau-Auswahl während des Rechteck-Aufziehens (oder null zum Beenden).
   * @param {number[] | null} unitIds
   */
  setPreviewSelectedUnitIds(unitIds) {
    if (!unitIds) {
      this._previewSelectedUnitIds = null;
      return;
    }
    this._previewSelectedUnitIds = new Set(unitIds);
  }

  /** @returns {number | null} */
  getSelectedUnitId() {
    for (const id of this._selectedUnitIds) {
      return id;
    }
    return null;
  }

  /**
   * Projiziert alle auswählbaren eigenen Einheiten (Legion & Flottille) auf Client-Koordinaten
   * für die Rechteck-Auswahl (Marquee-Box).
   * @returns {Array<{ unitId: number, x: number, y: number, inView: boolean }>}
   */
  getSelectableScreenPositions() {
    const rect = this._canvas.getBoundingClientRect();
    /** @type {Array<{ unitId: number, x: number, y: number, inView: boolean }>} */
    const out = [];
    if (rect.width <= 0 || rect.height <= 0) return out;

    const units = this._unitsModule.getAllUnits();
    const proj = this._scratchProj;

    for (let i = 0; i < units.length; i++) {
      const unit = units[i];
      if (!unit.alive || unit.faction !== 'rome') continue;
      if (unit.type !== 'legion' && unit.type !== 'fleet') continue;
      const visual = this._unitVisuals.get(unit.id);
      if (!visual || !visual.group.visible) continue;

      proj.set(visual.worldX, visual.worldY + 0.85 * (visual.ringScale || 1), visual.worldZ);
      proj.project(this._camera);

      const inView = proj.z >= -1 && proj.z <= 1;
      const sx = rect.left + (proj.x * 0.5 + 0.5) * rect.width;
      const sy = rect.top + (-proj.y * 0.5 + 0.5) * rect.height;
      out.push({ unitId: unit.id, x: sx, y: sy, inView });
    }

    return out;
  }

  /**
   * Zeigt ein kurzes, klares rotes Ablehnungs-Feedback auf einem ungültigen Ziel-Tile.
   * @param {number} col
   * @param {number} row
   */
  flashRejectedTile(col, row) {
    const world = this._mapGrid.gridToWorld(col, row);
    const y = this._mapGrid.getTerrainHeight(world.x, world.z) + 0.26;
    this._rejectMarker.group.position.set(world.x, y, world.z);
    this._rejectMarker.group.scale.setScalar(1);
    this._rejectMarker.group.visible = true;
    this._rejectTimer = this._rejectDuration;
  }

  /**
   * Setzt die aktuell per Hover anvisierte feindliche Einheiten-ID für das rote Ziel-Highlight.
   * @param {number | null} enemyId
   */
  setHoveredEnemyId(enemyId) {
    this._hoveredEnemyId = enemyId;
  }

  /**
   * Raycastet einen Bildschirmklick/-hover gegen sichtbare feindliche 3D-Hitboxen
   * mit passender Domain (respektiert Kriegsnebel & devFogDisabled).
   * @param {number} clientX
   * @param {number} clientY
   * @param {'land' | 'sea'} requiredDomain
   * @returns {number | null}
   */
  pickVisibleEnemyAtScreen(clientX, clientY, requiredDomain) {
    if (this._enemyHitboxes.length === 0) return null;
    const rect = this._canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    this._scratchNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this._scratchNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this._raycaster.setFromCamera(this._scratchNdc, this._camera);
    const hits = this._raycaster.intersectObjects(this._enemyHitboxes, false);
    if (hits.length === 0) return null;

    const devRevealAll = Boolean(this._fogRenderer && this._fogRenderer.isDevFogDisabled);

    for (let i = 0; i < hits.length; i++) {
      const unitId = hits[i].object.userData.unitId;
      if (typeof unitId !== 'number') continue;
      const unit = this._unitsModule.getUnitById(unitId);
      if (!unit || !unit.alive || unit.faction === 'rome') continue;
      if (unit.domain !== requiredDomain) continue;
      const visible =
        devRevealAll ||
        !this._fogOfWar ||
        this._fogOfWar.isUnitVisibleToFaction(unit, 'rome');
      if (visible) return unit.id;
    }
    return null;
  }

  /**
   * Raycastet einen Bildschirmklick gegen die 3D-Einheiten-Hitboxen.
   * @param {number} clientX
   * @param {number} clientY
   * @returns {number | null} unitId oder null
   */
  pickUnitAtScreen(clientX, clientY) {
    const rect = this._canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    this._scratchNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this._scratchNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this._raycaster.setFromCamera(this._scratchNdc, this._camera);
    const hits = this._raycaster.intersectObjects(this._hitboxes, false);
    if (hits.length === 0) return null;

    const unitId = hits[0].object.userData.unitId;
    return typeof unitId === 'number' ? unitId : null;
  }

  /** Verkleinert Banner & Feldzeichen zum Sockel hin (in Städten sonst höher als der Tempel). */
  _scaleStandards(body, factor) {
    body.traverse((part) => {
      if (!part.userData.standard) return;
      part.userData.home ??= part.position.clone();
      part.position.copy(part.userData.home).multiplyScalar(factor);
      part.scale.setScalar(factor);
    });
  }

  _isNear(places, x, z, radius) {
    for (let i = 0; i < places.length; i++) {
      const dx = x - places[i].x;
      const dz = z - places[i].z;
      if (dx * dx + dz * dz < radius * radius) return true;
    }
    return false;
  }

  /** Größe eines Schiffs aus Hafennähe und Kameraabstand (stetig, ohne Sprung). */
  _shipScale(x, y, z) {
    const ports = this._mapGrid.getAllPorts();
    let nearest = SHIP_OPEN_DIST;
    for (let i = 0; i < ports.length; i++) {
      nearest = Math.min(nearest, Math.hypot(x - ports[i].x, z - ports[i].z));
    }
    const open = THREE.MathUtils.smoothstep(nearest, SHIP_HARBOR_DIST, SHIP_OPEN_DIST);
    const cam = this._camera.position;
    const zoom = Math.hypot(cam.x - x, cam.y - y, cam.z - z) / SHIP_ZOOM_REF;
    return (
      THREE.MathUtils.lerp(SHIP_SCALE_HARBOR, SHIP_SCALE_OPEN, open) *
      THREE.MathUtils.clamp(zoom, 1, SHIP_ZOOM_MAX)
    );
  }

  /**
   * Fasst sichtbare Schiffe am selben Ort zusammen und gibt jedem einen Platz im Kreis
   * (rein optisch, stabil nach Einheiten-Reihenfolge).
   * @param {Array<any>} units
   * @param {number} alpha
   */
  _layoutShipGroups(units, alpha) {
    const ships = this._groupShips;
    ships.length = 0;
    const revealAll = Boolean(this._fogRenderer && this._fogRenderer.isDevFogDisabled);
    for (let i = 0; i < units.length; i++) {
      const unit = units[i];
      const visual = this._unitVisuals.get(unit.id);
      if (!visual || unit.domain !== 'sea') continue;
      if (!revealAll && this._fogOfWar && !this._fogOfWar.isUnitVisibleToFaction(unit, 'rome')) continue;
      visual.col = unit.prevPos.x + (unit.currPos.x - unit.prevPos.x) * alpha;
      visual.row = unit.prevPos.y + (unit.currPos.y - unit.prevPos.y) * alpha;
      visual.leader = null;
      visual.groupSize = 1;
      visual.slot = 0;
      for (let k = 0; k < ships.length; k++) {
        const other = ships[k];
        if (other.leader || Math.hypot(visual.col - other.col, visual.row - other.row) >= GROUP_RADIUS) continue;
        visual.leader = other;
        visual.slot = other.groupSize++;
        break;
      }
      ships.push(visual);
    }
  }

  /**
   * Schiebt ein Schiff weich auf seinen Gruppenplatz; der Platz liegt immer auf dem Wasser.
   * @returns {number} Größenfaktor (in Gruppen etwas kleiner)
   */
  _placeInGroup(visual, wx, wz, scale, blend) {
    const head = visual.leader || visual;
    const size = head.groupSize || 1;
    let tx = 0;
    let tz = 0;
    let shrink = 1;
    if (size > 1) {
      shrink = 0.85;
      const spacing = 2.6 * scale;
      const grid = this._mapGrid;
      // Alle um denselben Mittelpunkt (Anführer); jedes Schiff nimmt den nächsten freien Wasserplatz
      const cx = head === visual ? wx : -grid.halfWidth + (head.col + 0.5) * grid.cellSize;
      const cz = head === visual ? wz : -grid.halfHeight + (head.row + 0.5) * grid.cellSize;
      let free = visual.slot;
      for (let i = 0; i < GROUP_SLOTS.length; i++) {
        const x = cx + GROUP_SLOTS[i][0] * spacing;
        const z = cz + GROUP_SLOTS[i][1] * spacing;
        if (grid.getTerrainHeight(x, z) > grid.waterSurfaceY) continue;
        if (free-- > 0) continue;
        tx = x - wx;
        tz = z - wz;
        break;
      }
    }
    if (visual.offX === undefined) {
      visual.offX = tx;
      visual.offZ = tz;
      visual.shrink = shrink;
    }
    visual.offX += (tx - visual.offX) * blend;
    visual.offZ += (tz - visual.offZ) * blend;
    visual.shrink += (shrink - visual.shrink) * blend;
    return visual.shrink;
  }

  /**
   * Aktualisiert alle 3D-Einheiten per Alpha-Interpolation, Auswahlring,
   * 3D-Marschpfeile und Ablehnungs-Feedback (läuft über realDeltaTime, auch bei Pause!).
   * See-Einheiten und deren Marschpfeile werden sauber am aktuellen Wasserstand mitgeführt.
   *
   * @param {number} realDeltaTime
   * @param {number} [waterOffset=0]
   */
  update(realDeltaTime, waterOffset = 0) {
    this._animTime += realDeltaTime;
    this._syncUnitModels();

    const snap = this._timeSystem.getSnapshot();
    const gameDeltaTime = snap.lastFrame.gameDeltaTime;
    if (gameDeltaTime > 0) {
      this._simAnimTime += gameDeltaTime;
    }
    // Exaktes alpha = accumulator / FIXED_DT (0..1); friert bei Pause absolut stabil ein
    const alpha = snap.ticks.baseProgress;
    const units = this._unitsModule.getAllUnits();
    const grid = this._mapGrid;
    const halfW = grid.halfWidth;
    const halfH = grid.halfHeight;
    const cellSize = grid.cellSize;
    const rotAlpha = 1 - Math.exp(-10 * Math.max(0, realDeltaTime));

    const activeSelectionSet = this._previewSelectedUnitIds || this._selectedUnitIds;
    const pulse = 1 + Math.sin(this._animTime * 4.2) * 0.06;
    const ringYaw = this._animTime * 0.5;
    let selectionRingIdx = 0;
    this._groundRingCount = 0;
    this._ground.dt = gameDeltaTime;
    let formingOverlayIdx = 0;
    const devRevealAll = Boolean(this._fogRenderer && this._fogRenderer.isDevFogDisabled);
    clothTime.value = this._simAnimTime;
    this._effects.begin(this._simAnimTime);
    const groupBlend = 1 - Math.exp(-6 * Math.max(0, realDeltaTime));
    this._layoutShipGroups(units, alpha);

    for (let i = 0; i < units.length; i++) {
      const unit = units[i];
      const visual = this._unitVisuals.get(unit.id);
      if (!visual) continue;

      // Automatische Sichtbarkeits-Kopplung an fogOfWar.isUnitVisibleToFaction(unit, 'rome')
      const isVisibleToViewer =
        devRevealAll ||
        !this._fogOfWar ||
        this._fogOfWar.isUnitVisibleToFaction(unit, 'rome');
      visual.group.visible = isVisibleToViewer;

      if (!isVisibleToViewer) {
        if (visual.arrow) visual.arrow.group.visible = false;
        visual.hpBarGroup.visible = false;
        visual.combatRing.visible = false;
        visual.fxX = undefined;
        continue;
      }

      // 1) Weiche 2D-Alpha-Interpolation: lerp(prevPos, currPos, alpha)
      const interpCol = unit.prevPos.x + (unit.currPos.x - unit.prevPos.x) * alpha;
      const interpRow = unit.prevPos.y + (unit.currPos.y - unit.prevPos.y) * alpha;

      // 2) Exakte 1:1-Umrechnung in 3D-Weltkoordinaten + exakte Höhe via getTerrainHeight()
      //    Bei See-Einheiten und eingeschifften Legionen wird der aktuelle Wasserstand (+ kleiner Offset) mitgeführt.
      const isEmbarked = Boolean(unit.isEmbarked);
      const onWater = unit.domain === 'sea' || isEmbarked;
      const wx = -halfW + (interpCol + 0.5) * cellSize;
      const wz = -halfH + (interpRow + 0.5) * cellSize;
      const seaShift = onWater ? waterOffset + 0.03 : 0;
      const wy = (onWater ? grid.getTerrainHeight(wx, wz) : this._surfaceHeight(wx, wz)) + seaShift;

      if (visual.embarkBoat) {
        visual.embarkBoat.visible = isEmbarked;
      }

      // Schiffe: gleitende Größe und Gruppenplatz; Ringe, Balken und Klickfläche gehen mit
      let shipScale = 1;
      let px = wx;
      let pz = wz;
      if (unit.domain === 'sea') {
        shipScale = this._shipScale(wx, wy, wz);
        shipScale *= this._placeInGroup(visual, wx, wz, shipScale, groupBlend);
        px += visual.offX;
        pz += visual.offZ;
      }

      visual.worldX = px;
      visual.worldY = wy;
      visual.worldZ = pz;
      visual.group.position.set(px, wy, pz);
      const marker = unit.domain === 'sea' ? Math.max(0.55, shipScale) : 1;
      visual.ringScale = unit.domain === 'sea' ? marker * 0.8 : 1;
      if (unit.domain === 'sea') {
        if (visual.hitbox) {
          // flach, damit die Klickflächen einer Gruppe einander nicht verdecken
          visual.hitbox.scale.set(marker * 0.55, marker * 0.4, marker * 0.55);
          visual.hitbox.position.y = 0.75 * marker;
        }
        visual.hpBarGroup.position.y = 3.25 * marker;
        visual.hpBarGroup.scale.setScalar(marker);
      }

      // Miniatur-Maßstab: In Städten stehende Truppen verkleinern; Garnisonen treten
      // zusätzlich vor die Mauer (Logik bleibt).
      let standZ = 0;
      if (visual.bodyGroup) {
        const garrisoned = !onWater && this._isNear(this._mapGrid.getAllCities(), wx, wz, 0.7);
        let scale = unit.domain === 'sea' ? shipScale : garrisoned ? 0.25 : 1;
        // Kleine Landtrupps: gleiche Mindestgröße; in Städten weniger stark verkleinert als große Verbände
        const landGrowth = visual.landSubModel?.userData.maxGrowth;
        if (landGrowth && !isEmbarked) {
          if (garrisoned) scale = visual.landSubModel.userData.garrisonScale ?? 0.42;
          const far = this._camera.position.distanceTo(visual.group.position) / 30;
          scale *= Math.min(garrisoned ? 1.5 : landGrowth, Math.max(1, far));
        }
        // Breite Verbände passen an Bord nur verkleinert auf das Fährdeck
        const embarkedScale = visual.landSubModel?.userData.embarkedScale;
        if (embarkedScale) visual.landSubModel.scale.setScalar(isEmbarked ? embarkedScale : 1);
        visual.bodyGroup.scale.setScalar(scale);
        standZ = garrisoned ? 0.9 : 0;
        // Geprüft wird auch das Modell selbst, da Klassenwechsel es austauschen
        if (visual.standardsSmall !== garrisoned || visual.standardsModel !== visual.landSubModel) {
          visual.standardsSmall = garrisoned;
          visual.standardsModel = visual.landSubModel;
          this._scaleStandards(visual.bodyGroup, garrisoned ? 0.6 : 1);
        }
      }

      // 3) Weiche Drehung in Bewegungsrichtung (ohne Zittern in Pause)
      const moveDx = unit.currPos.x - unit.prevPos.x;
      const moveDz = unit.currPos.y - unit.prevPos.y;
      if (Math.hypot(moveDx, moveDz) > 1e-4) {
        const targetYaw = Math.atan2(moveDx, moveDz);
        visual.yaw += shortestAngleDelta(visual.yaw, targetYaw) * rotAlpha;
      } else if (
        (unit.state === 'moving' || unit.state === 'patrolling' || unit.state === 'intercepting') &&
        unit.path.length > unit.pathIndex
      ) {
        // Auch wenn im Pause-Modus ein neuer Marsch-/Patrouillenbefehl erteilt wird: sanft ausrichten
        const wp = unit.path[unit.pathIndex];
        const pdx = wp.col - interpCol;
        const pdz = wp.row - interpRow;
        if (Math.hypot(pdx, pdz) > 1e-4) {
          const targetYaw = Math.atan2(pdx, pdz);
          visual.yaw += shortestAngleDelta(visual.yaw, targetYaw) * rotAlpha;
        }
      }
      visual.bodyGroup.rotation.y = visual.yaw;

      // Sichtbares Y-Wippen sowie sanfte Roll- & Nick-Rotation für alle See-Einheiten
      // (Trireme, Karawane, Piraten & eingeschiffte Legionen) über gameDeltaTime; friert bei Pause sauber ein
      if (onWater) {
        const deckLift = isEmbarked ? 0.22 : 0;
        // Das Schiff reitet auf derselben Dünung, die auch gezeichnet wird: Heben, Rollen, Stampfen
        const swell = seaSwell(wx, wz, this._simAnimTime, this._swell);
        const sin = Math.sin(visual.yaw);
        const cos = Math.cos(visual.yaw);
        visual.bodyGroup.position.y =
          deckLift + swell.h * 0.06 + Math.sin(this._simAnimTime * 2.6 + unit.id) * 0.018;
        visual.bodyGroup.rotation.z =
          (swell.sx * cos - swell.sz * sin) * 0.1 + Math.cos(this._simAnimTime * 2.1 + unit.id) * 0.02;
        visual.bodyGroup.rotation.x =
          -(swell.sx * sin + swell.sz * cos) * 0.07 + Math.sin(this._simAnimTime * 1.7 + unit.id * 1.3) * 0.012;
      } else {
        // Garnison vor der Mauer auf die dortige Geländehöhe setzen
        visual.bodyGroup.position.y = standZ ? this._surfaceHeight(wx, wz + standZ) - wy : 0;
        visual.bodyGroup.rotation.z = 0;
        visual.bodyGroup.rotation.x = 0;
      }

      // Ruder und Segel (Spielzeit -> friert bei Pause ein)
      visual.shipSubModel?.userData.animate?.(this._simAnimTime + unit.id, Math.hypot(moveDx, moveDz) > 1e-4);

      // Segel der einfachen Boote atmen im Wind
      const breath = Math.sin(this._simAnimTime * 1.7 + unit.id);
      if (visual.sail) {
        visual.sail.scale.z = 1 + breath * 0.14;
        if (visual.sailBand) visual.sailBand.position.z = 0.16 + 0.32 * visual.sail.scale.z;
      }
      if (visual.ferrySail) visual.ferrySail.rotation.y = breath * 0.07;

      // Bugwelle bzw. Marschstaub
      this._effects.track(visual, unit, Math.hypot(moveDx, moveDz) > 1e-4, onWater);

      // 3b) Kampf-Animation & pulsierender Gefechtsring (strikt über gameDeltaTime -> friert bei Pause ein!)
      const isFighting = unit.combatState === 'fighting';
      if (isFighting) {
        const clash = Math.sin(this._simAnimTime * 16.0 + unit.id * 2.1);
        visual.bodyGroup.position.x = clash * 0.1;
        visual.bodyGroup.position.z = standZ + Math.cos(this._simAnimTime * 14.0 + unit.id) * 0.08;
        visual.combatRing.visible = onWater;
        const ringPulse = 1 + Math.sin(this._simAnimTime * 7.5 + unit.id) * 0.12;
        visual.combatRing.scale.set(ringPulse * visual.ringScale, 1, ringPulse * visual.ringScale);
      } else {
        visual.bodyGroup.position.x = 0;
        visual.bodyGroup.position.z = standZ;
        visual.combatRing.visible = false;
      }

      // Figuren erst jetzt aufstellen: Ort, Drehung und Größe der Truppe stehen fest
      const model = visual.landSubModel || visual.warband;
      model?.userData.animate?.(
        this._simAnimTime + unit.id,
        !isEmbarked && Math.hypot(moveDx, moveDz) > 1e-4,
        onWater ? null : this._ground
      );
      // Landtruppen: alle Bodenringe folgen dem Gelände
      const ringX = wx + visual.bodyGroup.position.x;
      const ringZ = wz + visual.bodyGroup.position.z;
      const landRadius = onWater ? 0 : this._landRadius(visual);
      if (isFighting && !onWater) {
        this._showGroundRing(this._materials.combatRing, ringX, ringZ, landRadius + 0.22, 0.16);
      }

      // 3c) Schwebender kompakter HP-Balken (nur bei HP < maxHp oder aktivem Kampf)
      const showHp = unit.hp < unit.maxHp || isFighting;
      visual.hpBarGroup.visible = showHp;
      if (showHp) {
        const ratio = unit.maxHp > 0 ? Math.max(0.02, Math.min(1, unit.hp / unit.maxHp)) : 0;
        visual.hpFill.scale.x = ratio;
        if (unit.faction === 'rome') {
          visual.hpFillMat.color.set(ratio < 0.45 ? '#f5c76b' : '#4ade80');
        }
        visual.hpBarGroup.quaternion.copy(this._camera.quaternion);
      }

      // 4) 3D-Marsch-/Abfangpfeil entlang gecachtem A*-Pfad aktualisieren (sofort sichtbar, auch in Pause!)
      if (visual.arrow) {
        this._updateMarchArrow(unit, visual, onWater ? waterOffset : 0);
      }

      if (activeSelectionSet.has(unit.id) && !onWater) {
        this._showGroundRing(this._materials.selectionInner, ringX, ringZ, landRadius, 0.11);
      } else if (activeSelectionSet.has(unit.id)) {
        const ring = this._getOrCreateSelectionRing(selectionRingIdx++);
        ring.visible = true;
        ring.position.set(visual.worldX, visual.worldY + 0.16, visual.worldZ);
        ring.scale.set(pulse * visual.ringScale, 1, pulse * visual.ringScale);
        ring.rotation.y = ringYaw;
      }

      // 4b) Dezenter ruhender goldener Feldherrn-Innenring für Land-Einheiten mit unit.heroId
      if (!onWater && unit.domain === 'land' && unit.heroId) {
        this._showGroundRing(this._materials.heroCommanderRing, ringX, ringZ, Math.max(0.45, landRadius - 0.18), 0.07);
      }

      // 4c) Goldener Formierungs-Ring samt Resttage-Marke während state === 'forming'
      if (unit.state === 'forming') {
        const nowTick = this._unitsModule._gameState?.units?.baseTicksProcessed || 0;
        const remTicks = Math.max(0, (unit.formingUntilBaseTick || 0) - nowTick);
        const remDays = (remTicks / 10).toFixed(1).replace('.', ',');
        const overlay = this._getOrCreateFormingOverlay(formingOverlayIdx++);
        overlay.group.visible = true;
        overlay.group.position.set(visual.worldX, visual.worldY + 0.17, visual.worldZ);
        const fPulse = 1 + Math.sin(this._simAnimTime * 5.2 + unit.id) * 0.08;
        overlay.ring.scale.set(fPulse, 1, fPulse);
        overlay.ring.visible = onWater;
        if (!onWater) this._showGroundRing(this._materials.formingRing, ringX, ringZ, landRadius + 0.1, 0.13);
        this._updateFormingBadgeText(overlay, `Formierung · ${remDays} T`);
      }
    }

    this._effects.end();

    // 5) Alle nicht benötigten Auswahl-, Feldherrn- & Formierungs-Ringe im Pool ausblenden
    for (let r = selectionRingIdx; r < this._selectionRings.length; r++) {
      this._selectionRings[r].visible = false;
    }
    for (let f = formingOverlayIdx; f < this._formingOverlays.length; f++) {
      this._formingOverlays[f].group.visible = false;
    }

    // 5b) Rotes Ziel-Highlight unter einem angepeilten sichtbaren Gegner (Hover-Feedback)
    const hoveredEnemyVisual =
      this._hoveredEnemyId !== null ? this._unitVisuals.get(this._hoveredEnemyId) : null;
    const hoveredOnLand =
      hoveredEnemyVisual && (hoveredEnemyVisual.landSubModel || hoveredEnemyVisual.warband);
    if (hoveredOnLand && hoveredEnemyVisual.group.visible) {
      this._showGroundRing(
        this._materials.combatRing,
        hoveredEnemyVisual.worldX,
        hoveredEnemyVisual.worldZ,
        this._landRadius(hoveredEnemyVisual) + 0.1,
        0.2
      );
    }
    for (let g = this._groundRingCount; g < this._groundRings.length; g++) {
      this._groundRings[g].mesh.visible = false;
    }
    if (hoveredEnemyVisual && !hoveredOnLand && hoveredEnemyVisual.group.visible) {
      this._enemyHoverRing.visible = true;
      this._enemyHoverRing.position.set(
        hoveredEnemyVisual.worldX,
        hoveredEnemyVisual.worldY + 0.18,
        hoveredEnemyVisual.worldZ
      );
      const ePulse = 1 + Math.sin(this._animTime * 6.0) * 0.08;
      const eScale = ePulse * hoveredEnemyVisual.ringScale;
      this._enemyHoverRing.scale.set(eScale, 1, eScale);
    } else {
      this._enemyHoverRing.visible = false;
    }

    // 6) Ablehnungs-Marker abklingen lassen (realDeltaTime)
    if (this._rejectTimer > 0) {
      this._rejectTimer = Math.max(0, this._rejectTimer - realDeltaTime);
      const t = this._rejectTimer / this._rejectDuration;
      const scale = 1 + (1 - t) * 0.45;
      this._rejectMarker.group.scale.set(scale, 1, scale);
      this._materials.rejectRed.opacity = t * 0.95;
      if (this._rejectTimer <= 0) {
        this._rejectMarker.group.visible = false;
      }
    }
  }

  /**
   * Aktualisiert den vorallokierten 3D-Marschpfeil-Buffer einer Einheit in-place (zero-GC).
   * @param {import('./unitTypes.js').UnitEntity} unit
   * @param {{ arrow: ReturnType<UnitRenderer['_createMarchArrowRig']>, worldX: number, worldY: number, worldZ: number }} visual
   * @param {number} [seaShift=0]
   */
  _updateMarchArrow(unit, visual, seaShift = 0) {
    const arrow = visual.arrow;
    const path = unit.path;
    const startIdx = unit.pathIndex;
    const pathLen = path.length;

    if (
      (unit.state !== 'moving' && unit.state !== 'patrolling' && unit.state !== 'intercepting') ||
      pathLen === 0 ||
      startIdx >= pathLen
    ) {
      arrow.group.visible = false;
      return;
    }

    const grid = this._mapGrid;
    const halfW = grid.halfWidth;
    const halfH = grid.halfHeight;
    const cellSize = grid.cellSize;
    const positions = arrow.positions;

    // Punktliste: Start = interpolierte Einheitenposition, dann verbleibende Wegpunkte
    const remainingCount = pathLen - startIdx;
    const totalPoints = Math.min(MAX_ARROW_POINTS, remainingCount + 1);
    if (totalPoints < 2) {
      arrow.group.visible = false;
      return;
    }

    let lastX = visual.worldX;
    let lastY = visual.worldY + ARROW_HEIGHT_OFFSET;
    let lastZ = visual.worldZ;
    let prevX = lastX;
    let prevZ = lastZ;

    // Ribbon-Vertices paarweise (links/rechts der Tangente) füllen
    for (let p = 0; p < totalPoints; p++) {
      let cx;
      let cz;
      if (p === 0) {
        cx = visual.worldX;
        cz = visual.worldZ;
      } else {
        const wp = path[startIdx + p - 1];
        cx = -halfW + (wp.col + 0.5) * cellSize;
        cz = -halfH + (wp.row + 0.5) * cellSize;
      }

      const cy = grid.getTerrainHeight(cx, cz) + seaShift + ARROW_HEIGHT_OFFSET;

      // Nächsten Punkt für Tangente bestimmen
      let nx = cx;
      let nz = cz;
      if (p + 1 < totalPoints) {
        const nextWp = path[startIdx + p];
        nx = -halfW + (nextWp.col + 0.5) * cellSize;
        nz = -halfH + (nextWp.row + 0.5) * cellSize;
      }

      let tx;
      let tz;
      if (p === 0) {
        tx = nx - cx;
        tz = nz - cz;
      } else if (p === totalPoints - 1) {
        tx = cx - prevX;
        tz = cz - prevZ;
      } else {
        tx = nx - prevX;
        tz = nz - prevZ;
      }

      const tLen = Math.hypot(tx, tz);
      let perpX = 0;
      let perpZ = ARROW_HALF_WIDTH;
      if (tLen > 1e-5) {
        perpX = (-tz / tLen) * ARROW_HALF_WIDTH;
        perpZ = (tx / tLen) * ARROW_HALF_WIDTH;
      }

      const vBase = p * 6;
      positions[vBase] = cx + perpX;
      positions[vBase + 1] = cy;
      positions[vBase + 2] = cz + perpZ;

      positions[vBase + 3] = cx - perpX;
      positions[vBase + 4] = cy;
      positions[vBase + 5] = cz - perpZ;

      if (p === totalPoints - 1) {
        lastX = cx;
        lastY = cy;
        lastZ = cz;
      } else {
        prevX = cx;
        prevZ = cz;
      }
    }

    arrow.ribbonGeo.setDrawRange(0, (totalPoints - 1) * 6);
    arrow.posAttr.needsUpdate = true;

    // Pfeilspitze & Zielring am Endpunkt positionieren
    const endDx = lastX - prevX;
    const endDz = lastZ - prevZ;
    arrow.headMesh.position.set(lastX, lastY + 0.06, lastZ);
    if (Math.hypot(endDx, endDz) > 1e-4) {
      arrow.headMesh.rotation.y = Math.atan2(endDx, endDz);
    }

    // Pfeilfarbe nach Befehlsart: Rot-Gold bei 'raze', Gold-Grün bei 'occupy',
    // Orange-Rot bei Abfangkurs, sonst Standard Land/See
    const arrowStyle = getConquestArrowStyle(unit);
    const activeMat =
      arrowStyle === 'raze'
        ? this._materials.arrowConquestRaze
        : arrowStyle === 'occupy'
          ? this._materials.arrowConquestOccupy
          : arrowStyle === 'intercept'
            ? this._materials.arrowIntercept
            : unit.domain === 'sea'
              ? this._materials.arrowSea
              : this._materials.arrowLand;
    arrow.ribbonMesh.material = activeMat;
    arrow.targetRingMesh.material = activeMat;

    arrow.targetRingMesh.position.set(lastX, lastY - ARROW_HEIGHT_OFFSET + 0.18, lastZ);
    arrow.group.visible = true;
  }

  /**
   * Liefert oder erzeugt ein wiederverwendbares Formierungs-Overlay (goldener Ring + Resttage-Marke).
   * @param {number} index
   */
  _getOrCreateFormingOverlay(index) {
    if (index < this._formingOverlays.length) {
      return this._formingOverlays[index];
    }

    if (!this._formingRingGeo) {
      const ringGeo = new THREE.RingGeometry(1.16, 1.46, 28);
      ringGeo.rotateX(-Math.PI / 2);
      this._formingRingGeo = this._trackGeo(ringGeo);
    }

    const group = new THREE.Group();
    group.visible = false;

    const ring = new THREE.Mesh(this._formingRingGeo, this._materials.formingRing);
    group.add(ring);

    let canvas = null;
    let ctx = null;
    let texture = null;
    let material = null;
    let badge = null;

    if (typeof document !== 'undefined') {
      canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 56;
      ctx = canvas.getContext('2d');
      texture = new THREE.CanvasTexture(canvas);
      texture.minFilter = THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;
      material = new THREE.SpriteMaterial({
        map: texture,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      badge = new THREE.Sprite(material);
      badge.position.set(0, 2.85, 0);
      badge.scale.set(2.9, 0.64, 1);
      badge.renderOrder = 25;
      group.add(badge);
    }

    this._rootGroup.add(group);

    const entry = {
      group,
      ring,
      badge,
      canvas,
      ctx,
      texture,
      material,
      lastText: '',
    };
    this._formingOverlays.push(entry);
    return entry;
  }

  /**
   * Zeichnet die Resttage-Marke nur bei Textänderung neu (Zero-GC / minimales GPU-Upload).
   * @param {any} overlay
   * @param {string} text
   */
  _updateFormingBadgeText(overlay, text) {
    if (!overlay || !overlay.ctx || !overlay.canvas || !overlay.texture) return;
    if (overlay.lastText === text) return;
    overlay.lastText = text;

    const ctx = overlay.ctx;
    const w = overlay.canvas.width;
    const h = overlay.canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Warmes Umbra-Gold-Schild (#2d1d13 / #c9a24b / #eadcc3)
    ctx.fillStyle = 'rgba(45, 29, 19, 0.92)';
    ctx.strokeStyle = '#c9a24b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(6, 6, w - 12, h - 12, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#eadcc3';
    ctx.font = 'bold 22px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 1);

    overlay.texture.needsUpdate = true;
  }

  /**
   * Gibt alle GPU-Geometrien, Texturen und Materialien sauber frei.
   */
  dispose() {
    for (const unitId of [...this._unitVisuals.keys()]) {
      this._removeUnitVisual(unitId);
    }
    for (let i = 0; i < this._formingOverlays.length; i++) {
      const ov = this._formingOverlays[i];
      if (ov.texture) ov.texture.dispose();
      if (ov.material) ov.material.dispose();
    }
    this._formingOverlays.length = 0;

    this._effects.dispose();
    this._scene.remove(this._rootGroup);
    for (let i = 0; i < this._ownedGeometries.length; i++) {
      this._ownedGeometries[i].dispose();
    }
    this._ownedGeometries.length = 0;
    disposeLiburnaKits();
    disposeTriremeKits();
    disposeQuinqueremeKits();
    disposeCenturiaKits();
    disposeManipelKits();
    disposeLegionKits();
    disposeSkirmisherKit();

    for (const mat of Object.values(this._materials)) {
      mat.dispose();
    }
    this._unitVisuals.clear();
  }
}
