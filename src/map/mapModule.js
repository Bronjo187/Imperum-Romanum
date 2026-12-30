// @ts-check

import { TEST_AUS } from '../core/testSchalter.js';
import { MapGrid } from './mapGrid.js';
import { MapRenderer3D } from './mapRenderer3D.js';
import { CameraController3D } from './cameraController3D.js';

/**
 * Karten-Modul (Schritt 2: Vertical-Slice Italien/Sizilien/Mittelmeer).
 *
 * Erzwingt eine strikte Architektur-Trennung:
 * 1. MapGrid            -> Reine 2D-Logikdaten (Land, Meer, Gebirgs-Blockaden, Pässe)
 * 2. MapRenderer3D      -> Prozedurales 3D-Civ-6-Diorama auf Basis von MapGrid
 * 3. CameraController3D -> Flüssige 3D-Kamera (Pan, Zoom, Rotate) auf realDeltaTime
 */
export class MapModule {
  /**
   * @param {object} params
   * @param {HTMLCanvasElement} params.canvas
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   * @param {import('../core/prng.js').SeededPRNG | null} [params.prng=null]
   * @param {boolean} [params.dynamicSpawns]
   */
  constructor({ canvas, gameState, eventBus, prng = null, dynamicSpawns = Boolean(prng) }) {
    this._canvas = canvas;
    this._gameState = gameState;
    this._eventBus = eventBus;

    // 1) Reine 2D-Logikdaten erzeugen (unabhängig von 3D)
    this.grid = new MapGrid({ prng, dynamicSpawns });

    // Logik-Zusammenfassung, POIs, Städte & Seehäfen im zentralen GameState ablegen
    this._gameState.map.mode = 'step6-italy-carthage-diorama-3d';
    this._gameState.map.summary = this.grid.getLogicSummary();
    this._gameState.map.pois = this.grid.pois;
    this._gameState.map.cities = this.grid.cities;
    this._gameState.map.ports = this.grid.ports;
    this._gameState.map.hoveredCell = null;
    this._gameState.map.renderStats = { drawCalls: 0, triangles: 0 };

    // 2) 3D-Civ-6-Diorama aus den 2D-Logikdaten (Aufbau erst in build())
    this.renderer3D = new MapRenderer3D({
      canvas,
      mapGrid: this.grid,
      gameState,
    });

    // 3) 3D-Kamera (arbeitet strikt über realDeltaTime)
    this.cameraController = new CameraController3D({
      canvas,
      camera: this.renderer3D.camera,
      // Sichtbare Höhe: die Berge sind anders geformt als das 2D-Höhenfeld
      getGroundHeight: (x, z) => this.renderer3D.getSurfaceHeight(x, z),
      gameState,
      onHoverMove: (clientX, clientY) => this._handleHover(clientX, clientY),
      onHoverLeave: () => this._clearHover(),
    });

    this._onCampRespawned = (payload) => {
      if (payload?.relocated) {
        this._gameState.map.pois = this.grid.pois;
        this.renderer3D.syncBarbarianCampPosition();
      }
    };
    this._eventBus.on('campaign:campRespawned', this._onCampRespawned);

    this._onResize = () => this.renderer3D.resize();
    window.addEventListener('resize', this._onResize);
  }

  /**
   * Baut das 3D-Diorama auf; muss vor allen anderen Zugriffen auf die Karte laufen.
   * @param {(percent: number, text: string) => Promise<void>} onStep
   */
  async build(onStep) {
    for (const [percent, text] of this.renderer3D.build()) {
      await onStep(percent, text);
    }
  }

  /**
   * @param {number} clientX
   * @param {number} clientY
   */
  _handleHover(clientX, clientY) {
    if (TEST_AUS.sechseck && TEST_AUS.info) return;
    const cell = this.renderer3D.pickCellAtScreen(clientX, clientY);
    this._gameState.map.hoveredCell = cell;
  }

  _clearHover() {
    this.renderer3D.hideHoverCursor();
    this._gameState.map.hoveredCell = null;
  }

  /**
   * Zentriert die 3D-Kamera zurück auf die Italien-/Sizilien-Gesamtansicht.
   */
  resetCamera() {
    this.cameraController.reset();
  }

  /**
   * Fokussiert einen benannten Kartenbereich (overview, alps, apennines, sicily).
   * @param {'overview' | 'alps' | 'apennines' | 'sicily'} presetKey
   */
  focusPreset(presetKey) {
    this.cameraController.focusPreset(presetKey);
  }

  /**
   * Schwenkt die 3D-Kamera sanft auf eine Weltposition (z. B. ausgewählte Einheit via Taste C).
   * @param {number} wx
   * @param {number} wz
   * @param {number} [targetDistance]
   */
  focusWorldPoint(wx, wz, targetDistance) {
    this.cameraController.focusWorldPoint(wx, wz, targetDistance);
  }

  /**
   * Schaltet das 2D-Logik-Overlay (Gebirgs-Blockaden & strategische Pässe) um.
   * @param {boolean} visible
   */
  setLogicOverlayVisible(visible) {
    this.renderer3D.setLogicOverlayVisible(visible);
    this._eventBus.emit('map:logicOverlayChanged', { visible: this.renderer3D.isLogicOverlayVisible });
  }

  /** @returns {boolean} */
  get isLogicOverlayVisible() {
    return this.renderer3D.isLogicOverlayVisible;
  }

  /** Nach der Verdrahtung aller 3D-Teile, vor dem Start der Engine. */
  warmUp() {
    this.renderer3D.warmUp();
  }

  /** @returns {boolean} */
  get isTerritoryBordersVisible() {
    return this.renderer3D.isTerritoryBordersVisible;
  }

  /**
   * Schaltet die Sichtbarkeit der 3D-Reichsgrenzen um (über realDeltaTime auch in Pause).
   * @param {boolean} visible
   */
  setTerritoryBordersVisible(visible) {
    this.renderer3D.setTerritoryBordersVisible(visible);
    this._eventBus.emit('map:territoryBordersChanged', {
      visible: this.renderer3D.isTerritoryBordersVisible,
    });
  }

  /** @returns {boolean} */
  toggleTerritoryBorders() {
    const next = !this.renderer3D.isTerritoryBordersVisible;
    this.setTerritoryBordersVisible(next);
    return next;
  }

  /**
   * Aktuelle vertikale Gezeiten-Abweichung der Wasseroberfläche (für Schiffe & Patrouillenzonen).
   * @returns {number}
   */
  getWaterOffset() {
    return this.renderer3D.getWaterOffset();
  }

  /**
   * Simulations-Update (wird von Engine NUR bei gameDeltaTime > 0 aufgerufen).
   * Steuert die globale Küsten-Tide (friert bei Pause sauber ein).
   * @param {number} gameDeltaTime
   */
  updateSimulation(gameDeltaTime) {
    this.renderer3D.updateWater(gameDeltaTime);
  }

  /**
   * Kamera- & Echtzeit-Update: läuft JEDEN Frame über realDeltaTime (auch in Pause!).
   * @param {number} realDeltaTime
   */
  updateCamera(realDeltaTime) {
    this.cameraController.update(realDeltaTime);
    this.renderer3D.updateDetail(this.cameraController.view, realDeltaTime);
  }

  /**
   * Eindeutige Karten-Schnittstellen (API für Schritt 3–5):
   */

  /**
   * @param {number} col
   * @param {number} row
   * @param {'land' | 'sea'} domain
   */
  isPassable(col, row, domain) {
    return this.grid.isPassable(col, row, domain);
  }

  /**
   * @param {number} col
   * @param {number} row
   */
  gridToWorld(col, row) {
    return this.grid.gridToWorld(col, row);
  }

  /**
   * @param {number} x
   * @param {number} z
   */
  worldToGrid(x, z) {
    return this.grid.worldToGrid(x, z);
  }

  /**
   * @param {number} x
   * @param {number} z
   */
  getTerrainHeight(x, z) {
    return this.grid.getTerrainHeight(x, z);
  }

  /** @param {string} id */
  getPoi(id) {
    return this.grid.getPoi(id);
  }

  getAllPois() {
    return this.grid.getAllPois();
  }

  /** @param {string} id */
  getCity(id) {
    return this.grid.getCity(id);
  }

  getAllCities() {
    return this.grid.getAllCities();
  }

  /** @param {string} id */
  getPort(id) {
    return this.grid.getPort(id);
  }

  getAllPorts() {
    return this.grid.getAllPorts();
  }

  /**
   * Bindet den 3D-Kriegsnebel-Renderer an alle Kartenmaterialien (Terrain, Wasser, Berge, Bäume).
   * @param {import('../fog/fogRenderer.js').FogRenderer} fogRenderer
   */
  attachFogRenderer(fogRenderer) {
    this.renderer3D.attachFogRenderer(fogRenderer);
  }

  /**
   * Aktualisiert die Sichtbarkeit & Wasser-Ankopplung der sekundären 3D-POI-Marker.
   * @param {import('../fog/fogOfWar.js').FogOfWarModule | null} fogOfWar
   * @param {boolean} devFogDisabled
   */
  updatePoiLandmarks(fogOfWar, devFogDisabled) {
    this.renderer3D.updatePoiLandmarks(fogOfWar, devFogDisabled);
  }

  getRenderStats() {
    return this.renderer3D.getRenderStats();
  }

  /**
   * Rendert das 3D-Civ-6-Diorama.
   * @param {number} _realDeltaTime
   */
  render(_realDeltaTime) {
    this.renderer3D.render();
    // In place, damit je Bild nichts neu angelegt wird
    const stats = this.renderer3D.renderStats;
    this._gameState.map.renderStats.drawCalls = stats.drawCalls;
    this._gameState.map.renderStats.triangles = stats.triangles;
  }
}
