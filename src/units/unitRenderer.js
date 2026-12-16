// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { getConquestArrowStyle } from '../ui/conquestUiLogic.js';

const MAX_ARROW_POINTS = 512;
const ARROW_HALF_WIDTH = 0.25;
const ARROW_HEIGHT_OFFSET = 0.36;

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

    // Gemeinsame Materialien & wiederverwendbare Geometrien (0 Lecks bei Respawns!)
    this._materials = this._createSharedMaterials();
    /** @type {THREE.BufferGeometry[]} */
    this._ownedGeometries = [];
    this._sharedGeos = this._createSharedGeometries();

    // Wiederverwendbarer Pool goldener Auswahlringe für Einzel- & Mehrfachauswahl (0 GC pro Frame)
    /** @type {THREE.Mesh[]} */
    this._selectionRings = [];
    this._selectionRing = this._getOrCreateSelectionRing(0);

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
      }),
      romanGold: new THREE.MeshStandardMaterial({
        color: '#d4af37',
        flatShading: true,
        roughness: 0.34,
        metalness: 0.58,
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

    // Barbaren-Kriegstrupp (Formationssockel + Rundschilde + Speere + Banner)
    const barbBase = this._trackGeo(new THREE.CylinderGeometry(0.95, 1.08, 0.24, 7));
    const barbBody = this._trackGeo(new THREE.CylinderGeometry(0.24, 0.3, 0.72, 6));
    const barbShield = this._trackGeo(new THREE.CylinderGeometry(0.34, 0.34, 0.08, 8));
    barbShield.rotateX(Math.PI / 2);
    const barbSpear = this._trackGeo(new THREE.CylinderGeometry(0.03, 0.035, 1.95, 5));
    const barbFlag = this._trackGeo(new THREE.PlaneGeometry(0.72, 0.46));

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
      barbBase,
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
  _createLegionVisual(unitId) {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    // 1) Römischer Formations-Sockel (Rot mit Goldrand)
    const baseGeo = this._trackGeo(new THREE.CylinderGeometry(0.92, 1.05, 0.24, 8));
    const base = new THREE.Mesh(baseGeo, this._materials.romanRed);
    base.position.y = 0.12;
    base.castShadow = true;
    base.receiveShadow = true;
    body.add(base);

    const rimGeo = this._trackGeo(new THREE.CylinderGeometry(1.0, 1.08, 0.08, 8));
    const rim = new THREE.Mesh(rimGeo, this._materials.romanGold);
    rim.position.y = 0.04;
    body.add(rim);

    // 2) Stilisierte Kohorte (gepanzerter Körper + Helm + roter Helmbusch)
    const torsoGeo = this._trackGeo(new THREE.BoxGeometry(0.68, 0.78, 0.44));
    const torso = new THREE.Mesh(torsoGeo, this._materials.steel);
    torso.position.set(0, 0.62, -0.05);
    torso.castShadow = true;
    body.add(torso);

    const tunicGeo = this._trackGeo(new THREE.BoxGeometry(0.72, 0.28, 0.48));
    const tunic = new THREE.Mesh(tunicGeo, this._materials.romanRed);
    tunic.position.set(0, 0.38, -0.05);
    body.add(tunic);

    const helmGeo = this._trackGeo(new THREE.SphereGeometry(0.24, 7, 5));
    const helm = new THREE.Mesh(helmGeo, this._materials.romanGold);
    helm.position.set(0, 1.18, -0.04);
    helm.castShadow = true;
    body.add(helm);

    const crestGeo = this._trackGeo(new THREE.BoxGeometry(0.12, 0.22, 0.48));
    const crest = new THREE.Mesh(crestGeo, this._materials.romanRed);
    crest.position.set(0, 1.42, -0.04);
    crest.castShadow = true;
    body.add(crest);

    // 3) Erkennbarer römischer Scutum-Schild vorn (+Z) mit goldenem Buckel
    const shieldGeo = this._trackGeo(new THREE.BoxGeometry(0.76, 0.92, 0.1));
    const shield = new THREE.Mesh(shieldGeo, this._materials.romanRed);
    shield.position.set(0, 0.72, 0.36);
    shield.castShadow = true;
    body.add(shield);

    const shieldRimGeo = this._trackGeo(new THREE.BoxGeometry(0.82, 0.98, 0.05));
    const shieldRim = new THREE.Mesh(shieldRimGeo, this._materials.romanGold);
    shieldRim.position.set(0, 0.72, 0.34);
    body.add(shieldRim);

    const bossGeo = this._trackGeo(new THREE.OctahedronGeometry(0.14, 0));
    const boss = new THREE.Mesh(bossGeo, this._materials.romanGold);
    boss.position.set(0, 0.72, 0.44);
    body.add(boss);

    // 4) Erhobene goldene Adler-Standarte (Aquila) — markante Silhouette auch beim Herauszoomen
    const poleGeo = this._trackGeo(new THREE.CylinderGeometry(0.045, 0.055, 2.35, 6));
    const pole = new THREE.Mesh(poleGeo, this._materials.romanGold);
    pole.position.set(0.46, 1.38, -0.18);
    pole.castShadow = true;
    body.add(pole);

    const crossGeo = this._trackGeo(new THREE.BoxGeometry(0.55, 0.08, 0.08));
    const cross = new THREE.Mesh(crossGeo, this._materials.romanGold);
    cross.position.set(0.46, 2.28, -0.18);
    body.add(cross);

    const eagleBodyGeo = this._trackGeo(new THREE.OctahedronGeometry(0.16, 0));
    const eagleBody = new THREE.Mesh(eagleBodyGeo, this._materials.romanGold);
    eagleBody.position.set(0.46, 2.6, -0.18);
    body.add(eagleBody);

    const wingGeo = this._trackGeo(new THREE.BoxGeometry(0.76, 0.14, 0.08));
    const wings = new THREE.Mesh(wingGeo, this._materials.romanGold);
    wings.position.set(0.46, 2.66, -0.18);
    wings.castShadow = true;
    body.add(wings);

    // 5) Ausklappbare Transportfähre (nur sichtbar, wenn Legion auf See eingeschifft ist)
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

    // Großzügige unsichtbare Hitbox für zuverlässiges Linksklick-Raycasting
    const hitGeo = this._trackGeo(new THREE.CylinderGeometry(1.35, 1.35, 2.9, 8));
    const hitbox = new THREE.Mesh(hitGeo, this._materials.hitbox);
    hitbox.position.y = 1.45;
    hitbox.userData.unitId = unitId;
    root.add(hitbox);

    return { root, body, hitbox, embarkBoat };
  }

  /**
   * Stilisierte antike Trireme (Holzrumpf, weiß-rotes geblähtes Segel, goldener Rammsporn).
   * Vorwärtsrichtung ist +Z.
   * @param {number} unitId
   */
  _createFleetVisual(unitId) {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    // 1) Holzrumpf (Mittelteil + Bug + Heck)
    const hullMainGeo = this._trackGeo(new THREE.BoxGeometry(0.86, 0.34, 1.75));
    const hullMain = new THREE.Mesh(hullMainGeo, this._materials.woodDark);
    hullMain.position.set(0, 0.17, 0);
    hullMain.castShadow = true;
    hullMain.receiveShadow = true;
    body.add(hullMain);

    const deckGeo = this._trackGeo(new THREE.BoxGeometry(0.74, 0.08, 1.55));
    const deck = new THREE.Mesh(deckGeo, this._materials.woodWarm);
    deck.position.set(0, 0.36, -0.02);
    body.add(deck);

    // Römisch-rote Bordwand-Akzentstreifen
    const trimGeo = this._trackGeo(new THREE.BoxGeometry(0.92, 0.1, 1.65));
    const trim = new THREE.Mesh(trimGeo, this._materials.romanRed);
    trim.position.set(0, 0.32, 0);
    body.add(trim);

    // Spitz zulaufender Bug (+Z)
    const bowGeo = this._trackGeo(new THREE.ConeGeometry(0.48, 0.85, 4));
    bowGeo.rotateX(Math.PI / 2);
    bowGeo.rotateZ(Math.PI / 4);
    const bow = new THREE.Mesh(bowGeo, this._materials.woodDark);
    bow.position.set(0, 0.18, 1.24);
    bow.castShadow = true;
    body.add(bow);

    // Goldener Rammsporn (Rostrum) vorn an der Wasserlinie (+Z)
    const ramGeo = this._trackGeo(new THREE.ConeGeometry(0.16, 0.72, 5));
    ramGeo.rotateX(Math.PI / 2);
    const ram = new THREE.Mesh(ramGeo, this._materials.romanGold);
    ram.position.set(0, 0.14, 1.78);
    ram.castShadow = true;
    body.add(ram);

    // Hochgezogenes Heck (-Z)
    const sternGeo = this._trackGeo(new THREE.BoxGeometry(0.46, 0.52, 0.42));
    const stern = new THREE.Mesh(sternGeo, this._materials.woodWarm);
    stern.position.set(0, 0.44, -0.92);
    stern.rotation.x = -0.35;
    stern.castShadow = true;
    body.add(stern);

    // 2) Mast & Rah
    const mastGeo = this._trackGeo(new THREE.CylinderGeometry(0.055, 0.075, 2.25, 6));
    const mast = new THREE.Mesh(mastGeo, this._materials.woodWarm);
    mast.position.set(0, 1.38, 0.08);
    mast.castShadow = true;
    body.add(mast);

    const yardGeo = this._trackGeo(new THREE.CylinderGeometry(0.04, 0.04, 1.72, 6));
    yardGeo.rotateZ(Math.PI / 2);
    const yard = new THREE.Mesh(yardGeo, this._materials.woodWarm);
    yard.position.set(0, 2.22, 0.14);
    body.add(yard);

    // 3) Geblähtes weiß-rotes Segel (leicht nach vorn gewölbt)
    const sailGeo = this._trackGeo(new THREE.PlaneGeometry(1.56, 1.32, 4, 4));
    const sPos = sailGeo.attributes.position;
    for (let i = 0; i < sPos.count; i++) {
      const sy = sPos.getY(i);
      const sx = sPos.getX(i);
      // Geblähte Bauch-Wölbung in +Z
      const bulge = Math.cos((sy / 0.66) * (Math.PI * 0.48)) * Math.cos((sx / 0.78) * (Math.PI * 0.25)) * 0.34;
      sPos.setZ(i, bulge);
    }
    sailGeo.computeVertexNormals();
    const sail = new THREE.Mesh(sailGeo, this._materials.sailWhite);
    sail.position.set(0, 1.54, 0.2);
    sail.castShadow = true;
    body.add(sail);

    // Kräftiger römisch-roter Mittelstreifen auf dem Segel
    const stripeGeo = this._trackGeo(new THREE.PlaneGeometry(0.42, 1.28, 1, 4));
    const stPos = stripeGeo.attributes.position;
    for (let i = 0; i < stPos.count; i++) {
      const sy = stPos.getY(i);
      const bulge = Math.cos((sy / 0.64) * (Math.PI * 0.48)) * 0.365;
      stPos.setZ(i, bulge);
    }
    stripeGeo.computeVertexNormals();
    const stripe = new THREE.Mesh(stripeGeo, this._materials.romanRed);
    stripe.position.set(0, 1.54, 0.21);
    body.add(stripe);

    // Goldener Wimpel an der Mastspitze
    const finialGeo = this._trackGeo(new THREE.ConeGeometry(0.12, 0.36, 4));
    const finial = new THREE.Mesh(finialGeo, this._materials.romanGold);
    finial.position.set(0, 2.62, 0.08);
    body.add(finial);

    // Großzügige unsichtbare Hitbox für zuverlässiges Linksklick-Raycasting
    const hitGeo = this._trackGeo(new THREE.BoxGeometry(2.1, 2.9, 3.1));
    const hitbox = new THREE.Mesh(hitGeo, this._materials.hitbox);
    hitbox.position.set(0, 1.35, 0.1);
    hitbox.userData.unitId = unitId;
    root.add(hitbox);

    return { root, body, hitbox };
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

    return { root, body, hitbox: null };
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

    return { root, body, hitbox };
  }

  /**
   * 3) Barbaren-Kriegstrupp: waldgrün-brauner Formations-Sockel mit Rundschilden,
   *    Speeren und Stammes-Standarte (klarer Farbkontrast zur römischen Legion).
   * @param {number} unitId
   */
  _createBarbarianVisual(unitId) {
    const g = this._sharedGeos;
    const m = this._materials;
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const base = new THREE.Mesh(g.barbBase, m.barbGreen);
    base.position.y = 0.12;
    base.castShadow = true;
    base.receiveShadow = true;
    body.add(base);

    // 2 stilisierte Kriegerkörper
    const w1 = new THREE.Mesh(g.barbBody, m.woodDark);
    w1.position.set(-0.28, 0.56, -0.08);
    w1.castShadow = true;
    const w2 = new THREE.Mesh(g.barbBody, m.barbGreen);
    w2.position.set(0.28, 0.56, -0.02);
    w2.castShadow = true;
    body.add(w1, w2);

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
    body.add(s1, s2, s3);

    // 2 schräge Speere + Stammes-Standarte
    const sp1 = new THREE.Mesh(g.barbSpear, m.woodWarm);
    sp1.position.set(-0.48, 1.15, -0.14);
    sp1.rotation.z = 0.14;
    sp1.castShadow = true;
    const sp2 = new THREE.Mesh(g.barbSpear, m.woodWarm);
    sp2.position.set(0.46, 1.22, -0.18);
    sp2.rotation.z = -0.08;
    sp2.castShadow = true;
    body.add(sp1, sp2);

    const flag = new THREE.Mesh(g.barbFlag, m.barbBanner);
    flag.position.set(0.84, 1.92, -0.18);
    flag.castShadow = true;
    body.add(flag);

    const hitbox = new THREE.Mesh(g.barbHitbox, m.hitbox);
    hitbox.position.set(0, 1.45, 0);
    hitbox.userData.unitId = unitId;
    hitbox.userData.isEnemy = true;
    root.add(hitbox);

    return { root, body, hitbox };
  }

  /**
   * 4) Karthagisches Heer: punischer Formations-Sockel in Tyrischem Purpur,
   *    weißen Leinen-Tuniken, Bronze-Rundschilden & Purpur-Standarte.
   * @param {number} unitId
   */
  _createCarthageArmyVisual(unitId) {
    const g = this._sharedGeos;
    const m = this._materials;
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const base = new THREE.Mesh(g.barbBase, m.carthagePurple);
    base.position.y = 0.12;
    base.castShadow = true;
    base.receiveShadow = true;
    body.add(base);

    const w1 = new THREE.Mesh(g.barbBody, m.carthageCloth);
    w1.position.set(-0.28, 0.56, -0.06);
    w1.castShadow = true;
    const w2 = new THREE.Mesh(g.barbBody, m.carthagePurple);
    w2.position.set(0.28, 0.56, -0.02);
    w2.castShadow = true;
    body.add(w1, w2);

    const s1 = new THREE.Mesh(g.barbShield, m.carthageBronze);
    s1.position.set(-0.42, 0.58, 0.36);
    const s2 = new THREE.Mesh(g.barbShield, m.carthageCloth);
    s2.position.set(0, 0.62, 0.44);
    const s3 = new THREE.Mesh(g.barbShield, m.carthageBronze);
    s3.position.set(0.42, 0.58, 0.36);
    s1.castShadow = true;
    s2.castShadow = true;
    s3.castShadow = true;
    body.add(s1, s2, s3);

    const sp1 = new THREE.Mesh(g.barbSpear, m.woodWarm);
    sp1.position.set(-0.48, 1.15, -0.14);
    sp1.rotation.z = 0.12;
    sp1.castShadow = true;
    const sp2 = new THREE.Mesh(g.barbSpear, m.carthageBronze);
    sp2.position.set(0.46, 1.24, -0.18);
    sp2.rotation.z = -0.06;
    sp2.castShadow = true;
    body.add(sp1, sp2);

    const flag = new THREE.Mesh(g.barbFlag, m.carthagePurple);
    flag.position.set(0.84, 1.94, -0.18);
    flag.castShadow = true;
    body.add(flag);

    const hitbox = new THREE.Mesh(g.barbHitbox, m.hitbox);
    hitbox.position.set(0, 1.45, 0);
    hitbox.userData.unitId = unitId;
    hitbox.userData.isEnemy = true;
    root.add(hitbox);

    return { root, body, hitbox };
  }

  /**
   * 5) Punische Kriegsflotte (Quinquereme): warmes Zedernholz, Bronze-Rammsporn,
   *    helles Segel mit markantem Purpur-Band.
   * @param {number} unitId
   */
  _createCarthageFleetVisual(unitId) {
    const g = this._sharedGeos;
    const m = this._materials;
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const hull = new THREE.Mesh(g.pirateHull, m.woodWarm);
    hull.position.set(0, 0.15, 0);
    hull.scale.set(1.12, 1.05, 1.08);
    hull.castShadow = true;
    body.add(hull);

    const bow = new THREE.Mesh(g.pirateBow, m.woodWarm);
    bow.position.set(0, 0.16, 1.36);
    bow.castShadow = true;
    body.add(bow);

    const ram = new THREE.Mesh(g.pirateRam, m.carthageBronze);
    ram.position.set(0, 0.13, 1.9);
    ram.castShadow = true;
    body.add(ram);

    const mast = new THREE.Mesh(g.pirateMast, m.woodDark);
    mast.position.set(0, 1.34, 0.05);
    mast.castShadow = true;
    body.add(mast);

    const yard = new THREE.Mesh(g.pirateYard, m.woodDark);
    yard.position.set(0, 2.15, 0.1);
    body.add(yard);

    const sail = new THREE.Mesh(g.pirateSail, m.carthageCloth);
    sail.position.set(0, 1.5, 0.16);
    sail.castShadow = true;
    body.add(sail);

    const band = new THREE.Mesh(g.pirateBand, m.carthagePurple);
    band.position.set(0, 1.52, 0.48);
    body.add(band);

    const hitbox = new THREE.Mesh(g.pirateHitbox, m.hitbox);
    hitbox.position.set(0, 1.35, 0.1);
    hitbox.userData.unitId = unitId;
    hitbox.userData.isEnemy = true;
    root.add(hitbox);

    return { root, body, hitbox };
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
   * Entfernt das 3D-Visual einer besiegten/despawnten Einheit sauber aus Szene & GPU.
   * @param {number} unitId
   */
  _removeUnitVisual(unitId) {
    const visual = this._unitVisuals.get(unitId);
    if (!visual) return;

    this._rootGroup.remove(visual.group);
    visual.hpFillMat.dispose();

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
      visual.arrow.ribbonGeo.dispose();
    }

    this._unitVisuals.delete(unitId);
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

    // 2) Neue Einheiten mit passenden Low-Poly-Modellen erzeugen
    for (let i = 0; i < units.length; i++) {
      const unit = units[i];
      if (!unit.alive || this._unitVisuals.has(unit.id)) continue;

      let built;
      if (unit.type === 'fleet') {
        built = this._createFleetVisual(unit.id);
      } else if (unit.type === 'legion') {
        built = this._createLegionVisual(unit.id);
      } else if (unit.type === 'caravan') {
        built = this._createCaravanVisual();
      } else if (unit.type === 'pirate') {
        built = this._createPirateVisual(unit.id);
      } else if (unit.type === 'barbarian') {
        built = this._createBarbarianVisual(unit.id);
      } else if (unit.type === 'carthageArmy') {
        built = this._createCarthageArmyVisual(unit.id);
      } else if (unit.type === 'carthageFleet') {
        built = this._createCarthageFleetVisual(unit.id);
      } else {
        continue;
      }

      const attachments = this._createCombatUiAttachments(unit.faction);
      built.root.add(attachments.hpBarGroup);
      built.root.add(attachments.combatRing);

      const world = this._mapGrid.gridToWorld(unit.currPos.x, unit.currPos.y);
      const y = this._mapGrid.getTerrainHeight(world.x, world.z);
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
        embarkBoat: built.embarkBoat || null,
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

      proj.set(visual.worldX, visual.worldY + 0.85, visual.worldZ);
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
    const devRevealAll = Boolean(this._fogRenderer && this._fogRenderer.isDevFogDisabled);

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
      const wy = grid.getTerrainHeight(wx, wz) + seaShift;

      if (visual.embarkBoat) {
        visual.embarkBoat.visible = isEmbarked;
      }

      visual.worldX = wx;
      visual.worldY = wy;
      visual.worldZ = wz;
      visual.group.position.set(wx, wy, wz);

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
        visual.bodyGroup.position.y =
          deckLift + Math.sin(this._simAnimTime * 2.6 + unit.id) * 0.055;
        visual.bodyGroup.rotation.z = Math.cos(this._simAnimTime * 2.1 + unit.id) * 0.06;
        visual.bodyGroup.rotation.x = Math.sin(this._simAnimTime * 1.7 + unit.id * 1.3) * 0.038;
      } else {
        visual.bodyGroup.position.y = 0;
        visual.bodyGroup.rotation.z = 0;
        visual.bodyGroup.rotation.x = 0;
      }

      // 3b) Kampf-Animation & pulsierender Gefechtsring (strikt über gameDeltaTime -> friert bei Pause ein!)
      const isFighting = unit.combatState === 'fighting';
      if (isFighting) {
        const clash = Math.sin(this._simAnimTime * 16.0 + unit.id * 2.1);
        visual.bodyGroup.position.x = clash * 0.1;
        visual.bodyGroup.position.z = Math.cos(this._simAnimTime * 14.0 + unit.id) * 0.08;
        visual.combatRing.visible = true;
        const ringPulse = 1 + Math.sin(this._simAnimTime * 7.5 + unit.id) * 0.12;
        visual.combatRing.scale.set(ringPulse, 1, ringPulse);
      } else {
        visual.bodyGroup.position.x = 0;
        visual.bodyGroup.position.z = 0;
        visual.combatRing.visible = false;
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

      if (activeSelectionSet.has(unit.id)) {
        const ring = this._getOrCreateSelectionRing(selectionRingIdx++);
        ring.visible = true;
        ring.position.set(visual.worldX, visual.worldY + 0.16, visual.worldZ);
        ring.scale.set(pulse, 1, pulse);
        ring.rotation.y = ringYaw;
      }
    }

    // 5) Alle nicht benötigten Auswahlringe im Pool ausblenden
    for (let r = selectionRingIdx; r < this._selectionRings.length; r++) {
      this._selectionRings[r].visible = false;
    }

    // 5b) Rotes Ziel-Highlight unter einem angepeilten sichtbaren Gegner (Hover-Feedback)
    const hoveredEnemyVisual =
      this._hoveredEnemyId !== null ? this._unitVisuals.get(this._hoveredEnemyId) : null;
    if (hoveredEnemyVisual && hoveredEnemyVisual.group.visible) {
      this._enemyHoverRing.visible = true;
      this._enemyHoverRing.position.set(
        hoveredEnemyVisual.worldX,
        hoveredEnemyVisual.worldY + 0.18,
        hoveredEnemyVisual.worldZ
      );
      const ePulse = 1 + Math.sin(this._animTime * 6.0) * 0.08;
      this._enemyHoverRing.scale.set(ePulse, 1, ePulse);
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
   * Gibt alle GPU-Geometrien, Texturen und Materialien sauber frei.
   */
  dispose() {
    for (const unitId of [...this._unitVisuals.keys()]) {
      this._removeUnitVisual(unitId);
    }
    this._scene.remove(this._rootGroup);
    for (let i = 0; i < this._ownedGeometries.length; i++) {
      this._ownedGeometries[i].dispose();
    }
    this._ownedGeometries.length = 0;

    for (const mat of Object.values(this._materials)) {
      mat.dispose();
    }
    this._unitVisuals.clear();
  }
}
