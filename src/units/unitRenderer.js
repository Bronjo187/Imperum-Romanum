// @ts-check

import { TEST_AUS } from '../core/testSchalter.js';
import * as THREE from '../../vendor/three/three.module.min.js';
import { getConquestArrowStyle } from '../ui/conquestUiLogic.js';
import { isResearchSpecialUnlocked } from '../gameplay/researchModule.js';
import { buildShipModel, createShipPalette, disposeShipModel } from './shipModels.js';
import { disposeLiburnaKits } from './liburnaModel.js';
import { disposeFerryKits } from './ferryModel.js';
import { buildBlenderFerry, disposeBlenderFerry } from './ferryBlenderModel.js';
import { buildPirateShip, disposePirateKit } from './pirateModel.js';
import { disposeTriremeKits } from './triremeModel.js';
import { disposeBlenderTrireme } from './triremeBlenderModel.js';
import { buildBlenderCorbita, disposeBlenderCorbita } from './corbitaBlenderModel.js';
import { disposeQuinqueremeKits } from './quinqueremeModel.js';
import { disposeCenturiaKits } from './centuriaModel.js';
import { disposeManipelKits } from './manipelModel.js';
import { disposeLegionKits } from './legionModel.js';
import { disposeTroopAssets } from './troopBlenderModel.js';
import { disposeSkirmisherKit } from './skirmisherModel.js';
import { buildBarbarians, disposeBarbarianKit } from './barbarianModel.js';
import { ParticleField } from '../map/particleFx.js';
import { disposeCarthagePhalanxKits } from './carthagePhalanxModel.js';
import { disposeSacredBandKits } from './sacredBandModel.js';
import { LAND_WEIGHT_STATS, getEffectiveCombatDomain } from './unitTypes.js';
import { createGroundRing } from './groundRing.js';
import { PassColumn } from './passColumn.js';
import { createPathHeadGeometry, createPathLine, createPathTexture } from './pathLine.js';
import { buildElephants } from './elephantModel.js';
import { buildLandModel, createLandPalette, disposeLandModel } from './landModels.js';
import { UnitEffects } from './unitEffects.js';
import { applyWind } from '../map/windCloth.js';
import { clothTime } from './clothTime.js';
import { seaSwell } from '../map/seaShading.js';
import { ContactShadows } from './contactShadows.js';
import { UnitStacks } from './unitStacks.js';
import { UnitIcons, ICON_WIDTH_PX } from './unitIcons.js';

const MAX_ARROW_POINTS = 512;
/** Farben der Marschlinien je Befehlsart. */
const PATH_COLORS = {
  arrowLand: '#ff6a55',
  arrowSea: '#6ff0dc',
  arrowIntercept: '#ff8a2a',
  arrowConquestRaze: '#f23a3a',
  arrowConquestOccupy: '#45e07c',
};

/** Schiffsgröße: im Hafen klein, ab `SHIP_OPEN_DIST` volle Seegröße – dazwischen gleitend. */
const SHIP_SCALE_HARBOR = 0.36;
const SHIP_SCALE_OPEN = 0.46;
const SHIP_HARBOR_DIST = 0.8;
const SHIP_OPEN_DIST = 3.5;
/** Herausgezoomt wachsen Schiffe mit, damit sie auf der Karte erkennbar bleiben. */
const SHIP_ZOOM_REF = 40;
const SHIP_ZOOM_MAX = 2;
/**
 * Landtruppen: in der Stadt klein und vor der Mauer, ab `TOWN_OUT` volle Größe – dazwischen gleitend.
 * Städte näher als `TOWN_MERGE` (Karthago–Utica) bilden ein gemeinsames Gebiet, sonst würde eine
 * Truppe auf dem Weg dazwischen kurz aufquellen und gleich wieder schrumpfen.
 */
const TOWN_IN = 0.75;
const TOWN_OUT = 2.8;
const TOWN_MERGE = 4;
const TOWN_GARRISON_SCALE = 0.25;
const TOWN_MAX_GROWTH = 1.5;
const TOWN_STAND_Z = 0.9;
const TOWN_STANDARD_SCALE = 0.6;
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
/**
 * Truppenklasse für die Darstellung. Karthagische Startheere haben keine `landClass` und
 * bekommen das Modell passend zu ihrer Sollstärke (`maxHp`); die Spiellogik bleibt unberührt.
 * @param {import('./unitTypes.js').UnitEntity} unit
 */
function visualLandClass(unit) {
  if (unit.landClass) return unit.landClass;
  if (unit.type !== 'carthageArmy') return 'legio';
  if (unit.maxHp <= LAND_WEIGHT_STATS[1].maxHp) return 'centuria';
  return unit.maxHp <= LAND_WEIGHT_STATS[3].maxHp ? 'cohors' : 'legio';
}

/** Schattenwurf merken und abschalten. @param {any} object */
function disableCastShadow(object) {
  if (!object.castShadow) return;
  object.userData.sunShadow = true;
  object.castShadow = false;
}

/** @param {any} object */
function restoreCastShadow(object) {
  if (object.userData.sunShadow) object.castShadow = true;
}

export class UnitRenderer {
  /**
   * @param {object} params
   * @param {THREE.Scene} params.scene
   * @param {THREE.PerspectiveCamera} params.camera
   * @param {HTMLCanvasElement} params.canvas
   * @param {import('../map/mapGrid.js').MapGrid} params.mapGrid
   * @param {((x: number, z: number) => number) | null} [params.surfaceHeight] sichtbare Geländehöhe
   * @param {Array<Array<[number, number]>> | null} [params.passRoads] Passwege in Weltkoordinaten
@param {import('./unitsModule.js').UnitsModule} params.unitsModule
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
    passRoads = null,
    unitsModule,
    timeSystem,
    eventBus = null,
    fogOfWar = null,
    fogRenderer = null,
    collectMapLabels = null,
  }) {
    this._scene = scene;
    this._camera = camera;
    this._canvas = canvas;
    this._mapGrid = mapGrid;
    this._surfaceHeight = surfaceHeight || ((x, z) => mapGrid.getTerrainHeight(x, z));
    /** Untergrund für die Figuren; `dt` wird je Bild gesetzt. */
    this._ground = { height: this._surfaceHeight, waterY: mapGrid.waterSurfaceY, dt: 0, column: null, flat: false, deck: 0 };
    this._passColumn = passRoads ? new PassColumn(passRoads) : null;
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
    this._rootGroup.userData.shadowMoves = true;
    this._sunShadows = false;
    this._scene.add(this._rootGroup);

    /** @type {Map<number, { unitType: string, domain: string, group: THREE.Group, bodyGroup: THREE.Group, hitbox: THREE.Mesh | null, hpBarGroup: THREE.Group, hpFill: THREE.Mesh, hpFillMat: THREE.MeshBasicMaterial, combatRing: THREE.Mesh, yaw: number, arrow: ReturnType<UnitRenderer['_createMarchArrowRig']> | null, worldX: number, worldY: number, worldZ: number }>} */
    this._unitVisuals = new Map();
    /** @type {THREE.Mesh[]} */
    this._hitboxes = [];
    /** @type {any[]} wiederverwendete Liste für die Schiffsgruppen */
    this._groupShips = [];
    /** @type {THREE.Mesh[]} */
    this._enemyHitboxes = [];
    /** @type {Array<[number, number, number, number]> | null} Strecken der Stadtgebiete (x1, z1, x2, z2) */
    this._townAreas = null;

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
    this._effects = new UnitEffects(this._rootGroup, this._surfaceHeight, fogRenderer?.uniforms);
    this._contactShadows = new ContactShadows(this._rootGroup, this._surfaceHeight);
    this._stacks = new UnitStacks(this._rootGroup, unitsModule, collectMapLabels);
    this._icons = new UnitIcons(this._rootGroup);
    this._initBadgeTooltip();
    // Fackeln und Lagerfeuer der Plünderer: wandern mit, daher jedes Bild neu befüllt
    this._flames = new ParticleField(this._rootGroup, { capacity: 256, looping: true, name: 'UnitFlames' });
    // Wehende Standarten der übrigen Völker (eigene Materialien, da Purpur auch Figuren färbt)
    const flagShape = /** @type {const} */ ({ anchor: 'left', start: -0.36, size: 0.72, amplitude: 0.085 });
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

    this._createPathAssets();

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

    const combatRingGeo = this._trackGeo(new THREE.RingGeometry(1.3, 1.46, 36));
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
      pirateHitbox,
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
      this._selectionInnerGeo = this._trackGeo(new THREE.RingGeometry(1.36, 1.48, 48));
      this._selectionInnerGeo.rotateX(-Math.PI / 2);
    }
    group.add(new THREE.Mesh(this._selectionInnerGeo, this._materials.selectionInner));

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
  _showGroundRing(material, x, z, radius, width, visual = null, grow = 0) {
    let ring = this._groundRings[this._groundRingCount];
    if (!ring) {
      ring = createGroundRing();
      this._trackGeo(ring.geometry);
      ring.mesh.renderOrder = 8;
      this._rootGroup.add(ring.mesh);
      this._groundRings.push(ring);
    }
    this._groundRingCount++;
    const column = visual?.column?.weight > 0 ? visual.column : null;
    const size = column ? this._columnSize(visual) : 0;
    ring.show(
      material, x, z, radius, width, this._surfaceHeight, column,
      column ? column.halfLength * size + grow : 0,
      column ? column.halfWidth * size + grow : 0
    );
  }

  /** Maßstab, mit dem die Kolonne einer Truppe gezeichnet wird. */
  _columnSize(visual) {
    return visual.bodyGroup.scale.x * (visual.landSubModel?.scale.x || 1);
  }

  /** Legionen marschieren durch die Pässe als lange Kolonne und gehen weich in den Block zurück. */
  _updateColumn(visual, x, z, blend, onWater) {
    const model = visual.landSubModel;
    const shape = model?.userData.column;
    if (!shape || !this._passColumn) {
      visual.column = null;
      return null;
    }
    const column = (visual.column ??= { path: this._passColumn, road: 0, s: 0, dir: 1, weight: -1, halfLength: 0, halfWidth: 0 });
    column.halfLength = shape.halfLength;
    column.halfWidth = shape.halfWidth;
    const inPass = !onWater && this._passColumn.locate(x, z, column);
    const target = inPass ? 1 : 0;
    // Beim ersten Bild steht die Formation sofort richtig
    if (column.weight < 0) column.weight = target;
    column.weight += (target - column.weight) * blend;
    if (Math.abs(target - column.weight) < 0.01) column.weight = target;
    if (inPass) {
      const spot = this._passColumn.point(column.road, column.s, 0);
      const along = Math.sin(visual.yaw) * spot.tx + Math.cos(visual.yaw) * spot.tz;
      if (Math.abs(along) > 0.2) column.dir = Math.sign(along);
    }
    return column.weight > 0 ? column : null;
  }

  /** Außenradius des Auswahlrings einer Landtruppe in ihrer aktuellen Größe. */
  _landRadius(visual) {
    const model = visual.landSubModel || visual.warband;
    const radius = (model?.userData.ringRadius || 1) * visual.bodyGroup.scale.x * (model?.scale.x || 1);
    return Math.max(0.6, radius + 0.14);
  }

  _createEnemyHoverRing() {
    const geo = this._trackGeo(new THREE.RingGeometry(1.4, 1.52, 40));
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

    // Ausklappbare Transportfähre (Navis Actuaria, nur sichtbar wenn Land-Einheit auf See eingeschifft ist)
    const shipPalette = createShipPalette(this._materials, faction);
    const accentMat = /** @type {THREE.MeshStandardMaterial} */ (shipPalette.accent);
    const ferryAccent = shipPalette.factionColor || `#${accentMat.color.getHexString()}`;
    const embarkBoat = buildBlenderFerry(ferryAccent);
    // Wasserlinie (y = 0 der Fähre) auf Meereshöhe ausrichten, während deckLift (+0.22) die Truppe aufs Deck hebt
    embarkBoat.position.set(0, -0.22, 0);
    embarkBoat.visible = false;
    body.add(embarkBoat);

    // Großzügige unsichtbare Hitbox (geteiltes Geometry-Objekt -> kein GPU-Leck bei Spawns)
    const hitbox = new THREE.Mesh(this._sharedGeos.barbHitbox, this._materials.hitbox);
    hitbox.position.y = 1.45;
    hitbox.userData.unitId = unitId;
    root.add(hitbox);

    return { root, body, hitbox, embarkBoat, landSubModel, ferrySail: null };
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
    palette.corvus = this._hasCorvus();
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
   * 1) Getreide-Karawane (Navis Oneraria Corbita): Blender-Modell mit gedrungenem Rumpf,
   *    Artemon-Bugsegel, Holzkajüte, Ladeluke, Getreidesäcken & Steuerrudern (Fallback bis GLB geladen).
   */
  _createCaravanVisual() {
    const g = this._sharedGeos;
    const m = this._materials;
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const fallback = new THREE.Group();
    const hull = new THREE.Mesh(g.caravanHull, m.caravanWood);
    hull.position.set(0, 0.19, 0);
    hull.castShadow = true;
    hull.receiveShadow = true;
    fallback.add(hull);

    const bow = new THREE.Mesh(g.caravanBow, m.caravanWood);
    bow.position.set(0, 0.2, 1.15);
    bow.castShadow = true;
    fallback.add(bow);

    const c1 = new THREE.Mesh(g.caravanCrate, m.grainCrate);
    c1.position.set(-0.24, 0.48, -0.38);
    const c2 = new THREE.Mesh(g.caravanCrate, m.grainCrate);
    c2.position.set(0.24, 0.48, -0.34);
    const c3 = new THREE.Mesh(g.caravanCrate, m.romanGold);
    c3.position.set(0, 0.72, -0.36);
    c1.castShadow = true;
    c2.castShadow = true;
    c3.castShadow = true;
    fallback.add(c1, c2, c3);

    const mast = new THREE.Mesh(g.caravanMast, m.woodWarm);
    mast.position.set(0, 1.28, 0.2);
    mast.castShadow = true;
    fallback.add(mast);

    const yard = new THREE.Mesh(g.caravanYard, m.woodWarm);
    yard.position.set(0, 2.02, 0.24);
    fallback.add(yard);

    const sail = new THREE.Mesh(g.caravanSail, m.caravanSail);
    sail.position.set(0, 1.44, 0.3);
    sail.castShadow = true;
    fallback.add(sail);

    const shipSubModel = buildBlenderCorbita(fallback);
    body.add(shipSubModel);

    return { root, body, hitbox: null, shipSubModel, sail };
  }

  /**
   * 2) Piraten-Korsaren: flacher Einreiher mit dunklen Segeln (siehe pirateModel.js).
   * @param {number} unitId
   */
  _createPirateVisual(unitId) {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const shipSubModel = buildPirateShip();
    body.add(shipSubModel);

    const hitbox = new THREE.Mesh(this._sharedGeos.pirateHitbox, this._materials.hitbox);
    hitbox.position.set(0, 1.35, 0.1);
    hitbox.userData.unitId = unitId;
    hitbox.userData.isEnemy = true;
    root.add(hitbox);

    return { root, body, hitbox, shipSubModel };
  }

  /**
   * 3) Barbaren-Plünderer: fünf Männer mit eigenem Werkzeug samt Feuer und Beute (siehe barbarianModel.js).
   * @param {number} unitId
   */
  _createBarbarianVisual(unitId) {
    const g = this._sharedGeos;
    const m = this._materials;
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const band = buildBarbarians();
    body.add(band);

    const hitbox = new THREE.Mesh(g.barbHitbox, m.hitbox);
    hitbox.position.set(0, 1.45, 0);
    hitbox.userData.unitId = unitId;
    hitbox.userData.isEnemy = true;
    root.add(hitbox);

    return { root, body, hitbox, warband: band };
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

  /** Gemeinsame Textur, Materialien (Band + Vollfarbe) und Spitze aller Marschlinien. */
  _createPathAssets() {
    this._pathTexture = createPathTexture();
    this._pathHeadGeo = this._trackGeo(createPathHeadGeometry());
    this._pathPoints = new Float32Array(MAX_ARROW_POINTS * 2);
    /** Wiederverwendet für die Verschiebung auf den Passweg */
    this._roadPos = { col: 0, row: 0 };
    for (const [key, color] of Object.entries(PATH_COLORS)) {
      const options = { color, transparent: true, side: THREE.DoubleSide, depthWrite: false };
      this._materials[key] = new THREE.MeshBasicMaterial({ ...options, opacity: 0.9, map: this._pathTexture });
      this._materials[`${key}Solid`] = new THREE.MeshBasicMaterial({ ...options, opacity: 0.92 });
    }
    this._pathHeight = (x, z) =>
      Math.max(this._surfaceHeight(x, z), this._mapGrid.waterSurfaceY + this._pathWaterOffset);
    this._pathWaterOffset = 0;
  }

  /** Vorallokierte Marschlinie einer Einheit. */
  _createMarchArrowRig() {
    const rig = createPathLine(this._pathHeadGeo);
    this._trackGeo(rig.lineGeometry);
    this._trackGeo(rig.ringGeometry);
    this._rootGroup.add(rig.group);
    return rig;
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
      this._disposeTrackedGeo(visual.arrow.lineGeometry);
      this._disposeTrackedGeo(visual.arrow.ringGeometry);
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

    if (visual.shipSubModel) {
      visual.bodyGroup.remove(visual.shipSubModel);
      disposeShipModel(visual.shipSubModel);
    }

    const palette = createShipPalette(this._materials, unit.faction);
    palette.corvus = this._hasCorvus();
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
    const targetClass = visualLandClass(unit);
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

  /** Hat Rom den Corvus erforscht? */
  _hasCorvus() {
    return isResearchSpecialUnlocked(this._unitsModule._gameState, 'navy_corvus');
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
        // Nur Kriegsflotten haben eine Schiffsklasse; Getreidefrachter und Piraten behalten ihr Modell
        if (existingVisual.shipSubModel && (unit.type === 'fleet' || unit.type === 'carthageFleet')) {
          const fallbackClass = unit.type === 'carthageFleet' ? 'quinquereme' : 'trireme';
          const targetClass = unit.shipClass || fallbackClass;
          const wantsCorvus = targetClass === 'quinquereme' && unit.faction === 'rome' && this._hasCorvus();
          const model = existingVisual.shipSubModel.userData;
          if (model.shipClass !== targetClass || Boolean(model.corvus) !== wantsCorvus) {
            this._swapShipSubModel(existingVisual, unit);
          }
        }
        if (existingVisual.landSubModel) {
          const targetLandClass = visualLandClass(unit);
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
      } else if (unit.type === 'legion' || unit.type === 'italianArmy' || unit.type === 'hellenicArmy' || unit.type === 'tribalArmy') {
        built = this._createLegionVisual(unit.id, unit.landClass || 'legio', unit.allegiance, unit.faction);
      } else if (unit.type === 'caravan') {
        built = this._createCaravanVisual();
      } else if (unit.type === 'pirate') {
        built = this._createPirateVisual(unit.id);
      } else if (unit.type === 'barbarian') {
        built = this._createBarbarianVisual(unit.id);
      } else if (unit.type === 'carthageArmy') {
        built = this._createLegionVisual(unit.id, visualLandClass(unit), unit.allegiance, unit.faction);
        built.hitbox.userData.isEnemy = true;
        if (unit.hannibal) {
          // Am Truppenmodell, damit Elefanten beim Herauszoomen wie die Soldaten mitwachsen
          const purple = `#${this._materials.carthagePurple.color.getHexString()}`;
          built.landSubModel.add(buildElephants((x, z) => this._surfaceHeight(x, z), purple));
        }
      } else if (unit.type === 'carthageFleet') {
        built = this._createCarthageFleetVisual(unit.id, unit.shipClass || 'quinquereme');
      } else {
        continue;
      }

      const attachments = this._createCombatUiAttachments(unit.faction);
      built.root.add(attachments.hpBarGroup);
      built.root.add(attachments.combatRing);

      const start = this._mapGrid.toPassRoad(unit.currPos.x, unit.currPos.y, this._roadPos);
      const world = this._mapGrid.gridToWorld(start.col, start.row);
      const y = (unit.domain === 'sea' ? this._mapGrid.getTerrainHeight(world.x, world.z) : this._surfaceHeight(world.x, world.z));
      built.root.position.set(world.x, y, world.z);

      this._rootGroup.add(built.root);
      if (built.hitbox) {
        // Fremde Heere und Flotten dürfen den Linksklick auf ihre Stadt nicht abfangen
        if (unit.faction !== 'rome') built.hitbox.userData.isEnemy = true;
        if (built.hitbox.userData.isEnemy) {
          this._enemyHitboxes.push(built.hitbox);
        } else {
          this._hitboxes.push(built.hitbox);
        }
      }

      // Marsch-/Abfangpfeile nur für steuerbare römische Einheiten (Legion & Flottille)
      const arrow =
        unit.type === 'legion' || unit.type === 'fleet'
          ? this._createMarchArrowRig()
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
        ferrySail: built.ferrySail || null,
        hitbox: built.hitbox,
        hpBarGroup: attachments.hpBarGroup,
        hpFill: attachments.hpFill,
        hpFillMat: attachments.hpFillMat,
        combatRing: attachments.combatRing,
        // Piraten liegen mit dem Bug aus der Bucht heraus
        yaw: unit.type === 'pirate' ? Math.PI / 2 : unit.domain === 'sea' ? -0.45 : 0.25,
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

  /** @param {number} unitId @returns {number[]} alle Verbände im selben Stapel */
  getStackUnitIds(unitId) {
    return this._stacks.idsOf(unitId);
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
      // Im Stapel verdeckte Einheiten zählen mit (sie sitzen beim Vertreter)
      if (!visual || (!visual.group.visible && !this._stacks.isHidden(unit.id))) continue;

      proj.set(visual.worldX, visual.worldY + 0.85 * (visual.ringScale || 1), visual.worldZ);
      proj.project(this._camera);
      const icon = this._icons.active ? this._icons.boxOf(this._stacks.leaderIdOf(unit.id)) : null;

      const inView = proj.z >= -1 && proj.z <= 1;
      const sx = rect.left + (proj.x * 0.5 + 0.5) * rect.width;
      const sy = rect.top + (-proj.y * 0.5 + 0.5) * rect.height;
      // Fernansicht: gewählt wird, wessen Schild im Rahmen liegt
      out.push({
        unitId: unit.id,
        x: icon ? rect.left + (icon.left + icon.right) / 2 : sx,
        y: icon ? rect.top + (icon.top + icon.bottom) / 2 : sy,
        inView,
      });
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
    const y = this._surfaceHeight(world.x, world.z) + 0.26;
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
    const icon = this._iconAt(clientX, clientY);
    if (icon && !icon.own) {
      const target = this._unitsModule.getUnitById(icon.id);
      if (target?.alive && getEffectiveCombatDomain(target) === requiredDomain) return icon.id;
    }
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
      if (getEffectiveCombatDomain(unit) !== requiredDomain) continue;
      const visible =
        devRevealAll ||
        !this._fogOfWar ||
        this._fogOfWar.isUnitVisibleToFaction(unit, 'rome');
      if (visible) return this._stacks.leaderIdOf(unit.id);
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
    const icon = this._iconAt(clientX, clientY);
    if (icon?.own) {
      const type = this._unitsModule.getUnitById(icon.id)?.type;
      if (type === 'legion' || type === 'fleet') return icon.id;
    }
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

  _buildTownAreas() {
    const cities = this._mapGrid.getAllCities();
    /** @type {Array<[number, number, number, number]>} */
    const areas = [];
    for (let i = 0; i < cities.length; i++) {
      const a = cities[i];
      areas.push([a.x, a.z, a.x, a.z]);
      for (let k = i + 1; k < cities.length; k++) {
        const b = cities[k];
        if (Math.hypot(a.x - b.x, a.z - b.z) < TOWN_MERGE) areas.push([a.x, a.z, b.x, b.z]);
      }
    }
    return areas;
  }

  /** Anteil „in der Stadt“: 1 im Stadtgebiet, 0 draußen, dazwischen stetig (ohne Sprung). */
  _townWeight(x, z) {
    const areas = (this._townAreas ??= this._buildTownAreas());
    let nearest = TOWN_OUT;
    for (let i = 0; i < areas.length; i++) {
      const [x1, z1, x2, z2] = areas[i];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = dx * dx + dz * dz;
      const t = len ? Math.max(0, Math.min(1, ((x - x1) * dx + (z - z1) * dz) / len)) : 0;
      nearest = Math.min(nearest, Math.hypot(x - x1 - dx * t, z - z1 - dz * t));
    }
    return 1 - THREE.MathUtils.smoothstep(nearest, TOWN_IN, TOWN_OUT);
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
      if (!visual || unit.domain !== 'sea' || this._stacks.isHidden(unit.id)) continue;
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
      const cx = head === visual ? wx : -grid.originX + (head.col + 0.5) * grid.cellSize;
      const cz = head === visual ? wz : -grid.originZ + (head.row + 0.5) * grid.cellSize;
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
    const halfW = grid.originX;
    const halfH = grid.originZ;
    const cellSize = grid.cellSize;
    const cove = grid.getPoi('pirateCove');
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
    // Winkel laufen zum Ziel (Spielzeit -> stehen bei Pause, Linie bleibt sichtbar)
    this._pathTexture.offset.x = -((this._simAnimTime * 0.8) % 1);
    this._pathWaterOffset = waterOffset;
    this._effects.begin(this._simAnimTime);
    this._flames.restart();
    this._flames.time.value = this._simAnimTime;
    const groupBlend = 1 - Math.exp(-6 * Math.max(0, realDeltaTime));
    const contact = this._contactShadows;
    contact.begin();
    const distance = this._unitsModule._gameState?.camera?.distance ?? 0;
    const iconView = this._icons.update(distance);
    // Schildbreite in Kacheln beim aktuellen Abstand
    const iconJoin = iconView
      ? (ICON_WIDTH_PX * distance * 2 * Math.tan((this._camera.fov * Math.PI) / 360)) /
        Math.max(1, this._canvas.clientHeight) / cellSize
      : 0;
    this._stacks.layout(
      units,
      alpha,
      (unit) => devRevealAll || !this._fogOfWar || this._fogOfWar.isUnitVisibleToFaction(unit, 'rome'),
      activeSelectionSet,
      iconJoin
    );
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
      if (this._stacks.isHidden(unit.id)) {
        visual.group.visible = false;
        visual.fxX = undefined;
        continue;
      }

      if (visual.bodyGroup) visual.bodyGroup.visible = !iconView;

      // 1) Weiche 2D-Alpha-Interpolation: lerp(prevPos, currPos, alpha)
      let interpCol = unit.prevPos.x + (unit.currPos.x - unit.prevPos.x) * alpha;
      let interpRow = unit.prevPos.y + (unit.currPos.y - unit.prevPos.y) * alpha;
      if (unit.domain !== 'sea') {
        // Auf Passfeldern läuft die Figur sichtbar auf dem gezeichneten Weg
        ({ col: interpCol, row: interpRow } = grid.toPassRoad(interpCol, interpRow, this._roadPos));
      }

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
      } else if (isEmbarked) {
        // Fähre im selben Maßstab wie die Kriegsschiffe (knapp Quinqueremen-Länge)
        shipScale = this._shipScale(wx, wy, wz);
      }

      visual.worldX = px;
      visual.worldY = wy;
      visual.worldZ = pz;
      visual.group.position.set(px, wy, pz);
      const marker = onWater ? Math.max(0.55, shipScale) : 1;
      visual.ringScale = unit.domain === 'sea' ? marker * 0.8 : isEmbarked ? marker * 0.95 : 1;
      if (unit.domain === 'sea') {
        if (visual.hitbox) {
          // flach, damit die Klickflächen einer Gruppe einander nicht verdecken
          visual.hitbox.scale.set(marker * 0.55, marker * 0.4, marker * 0.55);
          visual.hitbox.position.y = 0.75 * marker;
        }
        visual.hpBarGroup.position.set(0, 3.25 * marker, 0);
        visual.hpBarGroup.scale.setScalar(marker);
      } else {
        // Jedes Bild zurücksetzen: Stapelschilder rücken den Balken an die Figuren
        visual.hpBarGroup.position.set(0, isEmbarked ? 2.4 * marker : 3.25, 0);
      }

      // Miniatur-Maßstab: In Städten stehende Truppen verkleinern; Garnisonen treten
      // zusätzlich vor die Mauer (Logik bleibt). Alles gleitet mit dem Abstand zur Stadt.
      let standZ = 0;
      let appliedScale = shipScale;
      if (visual.bodyGroup) {
        // Ein- und Ausschiffen blendet kurz über, statt die Größe umzuschalten
        const target = isEmbarked ? 1 : 0;
        visual.boarded ??= target;
        visual.boarded += (target - visual.boarded) * groupBlend;
        if (Math.abs(target - visual.boarded) < 0.005) visual.boarded = target;
        const boarded = visual.boarded;

        let scale = shipScale;
        let town = 0;
        if (unit.domain !== 'sea') {
          town = this._townWeight(wx, wz);
          const landData = (visual.landSubModel || visual.warband)?.userData;
          // Kleine Landtrupps: gleiche Mindestgröße; in Städten weniger stark verkleinert als große Verbände
          const landGrowth = landData?.maxGrowth;
          const garrisonScale = landGrowth ? landData.garrisonScale ?? 0.42 : TOWN_GARRISON_SCALE;
          let landScale = THREE.MathUtils.lerp(1, garrisonScale, town);
          if (landGrowth) {
            const far = this._camera.position.distanceTo(visual.group.position) / 30;
            const maxGrowth = THREE.MathUtils.lerp(landGrowth, TOWN_MAX_GROWTH, town);
            landScale *= Math.min(maxGrowth, Math.max(1, far));
          }
          scale = THREE.MathUtils.lerp(landScale, shipScale, boarded);
          town *= 1 - boarded;
        }
        appliedScale = scale;
        visual.bodyGroup.scale.setScalar(scale);
        standZ = TOWN_STAND_Z * town;
        // Geprüft wird auch das Modell selbst, da Klassenwechsel es austauschen
        const standards = THREE.MathUtils.lerp(1, TOWN_STANDARD_SCALE, town);
        if (visual.standardScale !== standards || visual.standardsModel !== visual.landSubModel) {
          visual.standardScale = standards;
          visual.standardsModel = visual.landSubModel;
          this._scaleStandards(visual.bodyGroup, standards);
        }
      }

      // 3) Weiche Drehung in Bewegungsrichtung (ohne Zittern in Pause)
      const moveDx = unit.currPos.x - unit.prevPos.x;
      const moveDz = unit.currPos.y - unit.prevPos.y;
      if (Math.hypot(moveDx, moveDz) > 1e-4) {
        const targetYaw = Math.atan2(moveDx, moveDz);
        visual.yaw += shortestAngleDelta(visual.yaw, targetYaw) * rotAlpha;
      } else if (unit.type === 'pirate' && unit.state === 'idle' && cove && Math.hypot(wx - cove.x, wz - cove.z) < 0.5) {
        const coveYaw = typeof cove.seaYaw === 'number' ? cove.seaYaw : Math.PI / 2;
        visual.yaw += shortestAngleDelta(visual.yaw, coveYaw) * rotAlpha * 0.2;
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
        const deckLift = isEmbarked ? 0.22 * appliedScale : 0;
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
      const isRowing = Math.hypot(moveDx, moveDz) > 1e-4;
      visual.shipSubModel?.userData.animate?.(this._simAnimTime + unit.id, isRowing);
      if (isEmbarked) {
        visual.embarkBoat?.userData.animate?.(this._simAnimTime + unit.id, isRowing);
      }

      // Segel der einfachen Boote atmen im Wind
      const breath = Math.sin(this._simAnimTime * 1.7 + unit.id);
      if (visual.sail) {
        visual.sail.scale.z = 1 + breath * 0.14;
      }
      if (visual.ferrySail) visual.ferrySail.rotation.y = breath * 0.07;

      if (iconView) {
        // Nur das Schild (siehe _updateIcons) und die Marschlinie
        visual.fxX = undefined;
        visual.hpBarGroup.visible = false;
        visual.combatRing.visible = false;
        if (visual.arrow) this._updateMarchArrow(unit, visual, 1.5);
        continue;
      }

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
      const column = this._updateColumn(visual, wx, wz, groupBlend, onWater);
      this._ground.column = column;
      // An Bord stellt sich die Truppe in vier Rotten aufs Deck, statt als Block zu schrumpfen
      this._ground.flat = onWater;
      this._ground.deck = visual.boarded || 0;
      model?.userData.animate?.(
        this._simAnimTime + unit.id,
        !isEmbarked && Math.hypot(moveDx, moveDz) > 1e-4,
        this._ground
      );
      model?.userData.emit?.(this._flames);
      // Landtruppen: alle Bodenringe folgen dem Gelände
      const ringX = wx + visual.bodyGroup.position.x;
      const ringZ = wz + visual.bodyGroup.position.z;
      const landRadius = onWater ? 0 : this._landRadius(visual);
      if (isFighting && !onWater) {
        this._showGroundRing(this._materials.combatRing, ringX, ringZ, landRadius + 0.18, 0.09, visual, 0.18);
      }

      {
        if (onWater) {
          const size = shipScale;
          contact.add(px, pz, 1.9 * size, 4.4 * size, visual.yaw, grid.waterSurfaceY + waterOffset);
        } else if (column) {
          const size = this._columnSize(visual);
          const spot = this._passColumn.point(column.road, column.s, 0);
          contact.add(
            ringX, ringZ,
            THREE.MathUtils.lerp(landRadius * 2.3, column.halfWidth * size * 2.3, column.weight),
            THREE.MathUtils.lerp(landRadius * 2.3, column.halfLength * size * 2.3, column.weight),
            Math.atan2(spot.tx, spot.tz), null
          );
        } else {
          contact.add(ringX, ringZ, landRadius * 2.3, landRadius * 2.3, visual.yaw, null);
        }
      }

      // 3c) Schwebender kompakter HP-Balken (nur bei HP < maxHp oder aktivem Kampf)
      const [hp, maxHp] = this._stacks.healthOf(unit);
      const showHp = hp < maxHp || isFighting;
      visual.hpBarGroup.visible = showHp;
      if (showHp) {
        const ratio = maxHp > 0 ? Math.max(0.02, Math.min(1, hp / maxHp)) : 0;
        visual.hpFill.scale.x = ratio;
        if (unit.faction === 'rome') {
          visual.hpFillMat.color.set(ratio < 0.45 ? '#f5c76b' : '#4ade80');
        }
        visual.hpBarGroup.quaternion.copy(this._camera.quaternion);
      }

      // 4) 3D-Marsch-/Abfangpfeil entlang gecachtem A*-Pfad aktualisieren (sofort sichtbar, auch in Pause!)
      if (visual.arrow) {
        // Die Linie setzt erst außerhalb von Schiff bzw. Truppe an
        let gap = onWater ? (isEmbarked ? 1.5 : 1.9 * visual.ringScale) : landRadius + 0.15;
        if (column) gap = THREE.MathUtils.lerp(gap, column.halfLength * this._columnSize(visual) + 0.15, column.weight);
        this._updateMarchArrow(unit, visual, gap);
      }

      if (activeSelectionSet.has(unit.id) && !onWater) {
        this._showGroundRing(this._materials.selectionInner, ringX, ringZ, landRadius, 0.06, visual);
      } else if (activeSelectionSet.has(unit.id)) {
        const ring = this._getOrCreateSelectionRing(selectionRingIdx++);
        ring.visible = true;
        ring.position.set(visual.worldX, visual.worldY + 0.16, visual.worldZ);
        ring.scale.set(pulse * visual.ringScale, 1, pulse * visual.ringScale);
        ring.rotation.y = ringYaw;
      }

      // 4b) Dezenter ruhender goldener Feldherrn-Innenring für Land-Einheiten mit unit.heroId
      if (!onWater && unit.domain === 'land' && unit.heroId) {
        this._showGroundRing(this._materials.heroCommanderRing, ringX, ringZ, Math.max(0.45, landRadius - 0.14), 0.045, visual, -0.1);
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
        if (!onWater) this._showGroundRing(this._materials.formingRing, ringX, ringZ, landRadius + 0.1, 0.07, visual, 0.1);
        this._updateFormingBadgeText(overlay, `Formierung · ${remDays} T`);
      }
    }

    this._placeStacked();
    if (iconView) {
      this._stacks.hideBadges();
      this._updateIcons(units, activeSelectionSet);
    } else {
      this._icons.begin(1, 1);
      this._icons.end();
      this._stacks.updateBadges(this._unitVisuals, this._camera, this._canvas.clientWidth, this._canvas.clientHeight);
    }
    this._updateBadgeTooltip();

    this._effects.end();
    contact.end();
    this._flames.commit();
    // Nur bei Schattenstufe „Voll“ werfen Einheiten Sonnenschatten: sonst würde bei jeder
    // Bewegung die ganze Schattenkarte samt Gelände neu gezeichnet. Den Kontaktschatten haben sie immer.
    this._rootGroup.traverse(this._sunShadows ? restoreCastShadow : disableCastShadow);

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
    if (!iconView && hoveredOnLand && hoveredEnemyVisual.group.visible) {
      this._showGroundRing(
        this._materials.combatRing,
        hoveredEnemyVisual.worldX,
        hoveredEnemyVisual.worldZ,
        this._landRadius(hoveredEnemyVisual) + 0.1,
        0.1
      );
    }
    for (let g = this._groundRingCount; g < this._groundRings.length; g++) {
      this._groundRings[g].mesh.visible = false;
    }
    if (!iconView && hoveredEnemyVisual && !hoveredOnLand && hoveredEnemyVisual.group.visible) {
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

  /** Fernansicht: ein Piktogramm-Schild je sichtbarem Verband bzw. Stapel. */
  _updateIcons(units, selected) {
    const icons = this._icons;
    const width = this._canvas.clientWidth;
    const height = this._canvas.clientHeight;
    this._camera.updateMatrixWorld();
    icons.begin(width, height);
    // Eigene und ausgewählte zuletzt: sie liegen dann obenauf
    const rank = (u) => Number(u.faction === 'rome') + Number(selected.has(u.id)) * 2;
    const shown = units
      .filter((u) => u.alive && this._unitVisuals.get(u.id)?.group.visible)
      .sort((a, b) => rank(a) - rank(b));
    for (const unit of shown) {
      const visual = this._unitVisuals.get(unit.id);
      const ids = this._stacks.idsOf(unit.id);
      const [hp, maxHp] = this._stacks.healthOf(unit);
      let strength = 0;
      for (const id of ids) {
        const member = this._unitsModule.getUnitById(id);
        if (member) strength += this._stacks.strengthOf(member);
      }
      icons.add(this._camera, { x: visual.worldX, y: visual.worldY, z: visual.worldZ }, {
        id: unit.id,
        faction: unit.faction,
        sign: unit.type === 'caravan' ? 'cargo' : unit.domain === 'sea' ? 'sea' : 'land',
        embarked: Boolean(unit.isEmbarked),
        strength: Math.round(strength),
        count: ids.length,
        health: maxHp > 0 ? hp / maxHp : 0,
        selected: ids.some((id) => selected.has(id)),
        fighting: unit.combatState === 'fighting',
      });
    }
    icons.end();
    const unitsPerPixel = (2 * Math.tan((this._camera.fov * Math.PI) / 360)) / Math.max(1, height);
    this._stacks.liftLabels(this._camera, unitsPerPixel, icons.boxes, icons.used);
  }

  /** Piktogramm-Schild unter dem Mauszeiger (nur in der Fernansicht). */
  _iconAt(clientX, clientY) {
    if (!this._icons.active) return null;
    const rect = this._canvas.getBoundingClientRect();
    return this._icons.boxAt(clientX - rect.left, clientY - rect.top);
  }

  /** Erklärung zum Stapelschild beim Überfahren (Optik wie die übrigen Tooltips). */
  _initBadgeTooltip() {
    this._pointer = null;
    this._badgeTip = null;
    if (typeof document === 'undefined') return;
    const tip = document.createElement('div');
    tip.className = 'instant-tooltip stack-badge-tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    document.body.appendChild(tip);
    this._badgeTip = tip;
    this._onPointerMove = (e) => {
      this._pointer = e.buttons || TEST_AUS.info ? null : { x: e.clientX, y: e.clientY };
    };
    this._onPointerLeave = () => {
      this._pointer = null;
    };
    this._canvas.addEventListener('pointermove', this._onPointerMove);
    this._canvas.addEventListener('pointerleave', this._onPointerLeave);
  }

  _updateBadgeTooltip() {
    const tip = this._badgeTip;
    if (!tip) return;
    let badge = null;
    if (this._pointer) {
      const rect = this._canvas.getBoundingClientRect();
      badge = this._stacks.badgeAt(this._pointer.x - rect.left, this._pointer.y - rect.top);
      badge ??= this._iconAt(this._pointer.x, this._pointer.y);
      if (badge && !badge.strength) badge = null;
    }
    tip.hidden = !badge;
    if (!badge) return;
    const text = `Stärke ${badge.strength}: Kampfkraft (Angriff) aller Verbände zusammen\n${badge.count} Verbände: so viele Truppen oder Flotten stehen hier`;
    if (tip.textContent !== text) tip.textContent = text;
    tip.style.left = `${Math.max(8, Math.min(window.innerWidth - tip.offsetWidth - 8, this._pointer.x + 14))}px`;
    tip.style.top = `${Math.min(window.innerHeight - tip.offsetHeight - 8, this._pointer.y + 18)}px`;
  }

  /**
   * Verdeckte Stapel-Mitglieder sitzen beim Vertreter (Auswahl, Klickfläche, Auseinanderlaufen);
   * Marschlinien bleiben nur für ausgewählte sichtbar.
   */
  _placeStacked() {
    const selection = this._previewSelectedUnitIds || this._selectedUnitIds;
    for (const stack of this._stacks.stacks) {
      const head = this._unitVisuals.get(stack.leader.id);
      if (!head) continue;
      for (const unit of stack.members) {
        const visual = this._unitVisuals.get(unit.id);
        if (!visual || visual === head) continue;
        visual.worldX = head.worldX;
        visual.worldY = head.worldY;
        visual.worldZ = head.worldZ;
        visual.ringScale = head.ringScale;
        visual.group.position.copy(head.group.position);
        visual.offX = visual.offZ = undefined;
        if (!visual.arrow) continue;
        if (selection.has(unit.id)) this._updateMarchArrow(unit, visual, 1.5);
        else visual.arrow.group.visible = false;
      }
    }
  }

  /**
   * Aktualisiert die Marschlinie einer Einheit entlang des gecachten A*-Pfads (zero-GC).
   * @param {import('./unitTypes.js').UnitEntity} unit
   * @param {{ arrow: ReturnType<typeof createPathLine>, worldX: number, worldZ: number }} visual
   * @param {number} startGap
   */
  _updateMarchArrow(unit, visual, startGap) {
    const arrow = visual.arrow;
    const path = unit.path;
    const startIdx = unit.pathIndex;

    if (
      (unit.state !== 'moving' && unit.state !== 'patrolling' && unit.state !== 'intercepting') ||
      startIdx >= path.length
    ) {
      arrow.group.visible = false;
      return;
    }

    const grid = this._mapGrid;
    const halfW = grid.originX;
    const halfH = grid.originZ;
    const cellSize = grid.cellSize;

    // Punktliste: Start = interpolierte Einheitenposition, dann verbleibende Wegpunkte
    const points = this._pathPoints;
    points[0] = visual.worldX;
    points[1] = visual.worldZ;
    let count = 1;
    let fromCol = visual.worldX / cellSize + halfW / cellSize - 0.5;
    let fromRow = visual.worldZ / cellSize + halfH / cellSize - 0.5;
    for (let p = startIdx; p < path.length && count < MAX_ARROW_POINTS; p++) {
      const wp = path[p];
      // Zwischenpunkte, damit die Linie auch den Kurven der Passwege folgt
      const steps = unit.domain === 'sea' ? 1 : 4;
      for (let k = 1; k <= steps && count < MAX_ARROW_POINTS; k++) {
        let col = fromCol + ((wp.col - fromCol) * k) / steps;
        let row = fromRow + ((wp.row - fromRow) * k) / steps;
        if (unit.domain !== 'sea') ({ col, row } = grid.toPassRoad(col, row, this._roadPos));
        points[count * 2] = -halfW + (col + 0.5) * cellSize;
        points[count * 2 + 1] = -halfH + (row + 0.5) * cellSize;
        count += 1;
      }
      fromCol = wp.col;
      fromRow = wp.row;
    }

    // Farbe nach Befehlsart: Rot bei 'raze', Grün bei 'occupy', Orange bei Abfangkurs
    const arrowStyle = getConquestArrowStyle(unit);
    const key =
      arrowStyle === 'raze'
        ? 'arrowConquestRaze'
        : arrowStyle === 'occupy'
          ? 'arrowConquestOccupy'
          : arrowStyle === 'intercept'
            ? 'arrowIntercept'
            : unit.domain === 'sea'
              ? 'arrowSea'
              : 'arrowLand';

    arrow.show({
      points,
      count,
      startGap,
      camera: this._camera,
      viewHeight: this._canvas.clientHeight,
      height: this._pathHeight,
      lineMaterial: this._materials[key],
      solidMaterial: this._materials[`${key}Solid`],
    });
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
      const ringGeo = new THREE.RingGeometry(1.34, 1.45, 40);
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
  /** @param {boolean} enabled Sonnenschatten auch für Truppen und Schiffe. */
  setSunShadows(enabled) {
    this._sunShadows = enabled;
  }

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
    this._flames.dispose();
    this._contactShadows.dispose();
    this._stacks.dispose();
    this._icons.dispose();
    if (this._badgeTip) {
      this._canvas.removeEventListener('pointermove', this._onPointerMove);
      this._canvas.removeEventListener('pointerleave', this._onPointerLeave);
      this._badgeTip.remove();
    }
    this._scene.remove(this._rootGroup);
    for (let i = 0; i < this._ownedGeometries.length; i++) {
      this._ownedGeometries[i].dispose();
    }
    this._ownedGeometries.length = 0;
    disposeLiburnaKits();
    disposeFerryKits();
    disposeBlenderFerry();
    disposePirateKit();
    disposeTriremeKits();
    disposeBlenderTrireme();
    disposeBlenderCorbita();
    disposeQuinqueremeKits();
    disposeCenturiaKits();
    disposeManipelKits();
    disposeLegionKits();
    disposeSkirmisherKit();
    disposeBarbarianKit();
    disposeCarthagePhalanxKits();
    disposeSacredBandKits();
    disposeTroopAssets();

    for (const mat of Object.values(this._materials)) {
      mat.dispose();
    }
    this._pathTexture.dispose();
    this._unitVisuals.clear();
  }
}
