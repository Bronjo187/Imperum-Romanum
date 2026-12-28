// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { getFactionBorderSegments } from './territoryModule.js';

/**
 * Visuelle Stil-Palette für 3D-Reichsgrenzen (gebatchtes Band-Mesh pro Fraktion = 1 Draw-Call/Fraktion).
 * Rom in klar erkennbarem Römisch-Rot/Gold (~0.55), italische & externe Reiche dezent gedämpft (~0.35).
 */
export const FACTION_BORDER_STYLES = Object.freeze({
  rome: Object.freeze({ color: '#d94b38', opacity: 0.56, width: 0.24, yOffset: 0.11 }),
  etruscans: Object.freeze({ color: '#c98a2e', opacity: 0.38, width: 0.18, yOffset: 0.09 }),
  samnites: Object.freeze({ color: '#5f8f63', opacity: 0.38, width: 0.18, yOffset: 0.09 }),
  magna_graecia: Object.freeze({ color: '#4c88b8', opacity: 0.38, width: 0.18, yOffset: 0.09 }),
  carthage: Object.freeze({ color: '#a85597', opacity: 0.36, width: 0.18, yOffset: 0.09 }),
  macedon: Object.freeze({ color: '#8468cf', opacity: 0.38, width: 0.18, yOffset: 0.09 }),
  hellas: Object.freeze({ color: '#3fa9a3', opacity: 0.38, width: 0.18, yOffset: 0.09 }),
  egypt: Object.freeze({ color: '#dcb53a', opacity: 0.38, width: 0.18, yOffset: 0.09 }),
  seleucids: Object.freeze({ color: '#cf6a48', opacity: 0.38, width: 0.18, yOffset: 0.09 }),
  gauls: Object.freeze({ color: '#93b03a', opacity: 0.38, width: 0.18, yOffset: 0.09 }),
  celtiberians: Object.freeze({ color: '#b5804a', opacity: 0.38, width: 0.18, yOffset: 0.09 }),
  iberians: Object.freeze({ color: '#6b7bcb', opacity: 0.38, width: 0.18, yOffset: 0.09 }),
  lusitanians: Object.freeze({ color: '#d0688f', opacity: 0.38, width: 0.18, yOffset: 0.09 }),
  britons: Object.freeze({ color: '#7fb0dd', opacity: 0.38, width: 0.18, yOffset: 0.09 }),
  belgae: Object.freeze({ color: '#a8c46c', opacity: 0.38, width: 0.18, yOffset: 0.09 }),
  germans: Object.freeze({ color: '#b4967b', opacity: 0.38, width: 0.18, yOffset: 0.09 }),
  suiones: Object.freeze({ color: '#a9bddc', opacity: 0.38, width: 0.18, yOffset: 0.09 }),
  barbarians: Object.freeze({ color: '#7a7267', opacity: 0.34, width: 0.16, yOffset: 0.085 }),
  default: Object.freeze({ color: '#94a3b8', opacity: 0.35, width: 0.16, yOffset: 0.085 }),
});

/**
 * Rendert feine, halbtransparente 3D-Reichsgrenzen direkt aus `getFactionBorderSegments(state)`.
 *
 * Architektur- & Performance-Garantien:
 * - Reine 3D-Darstellung (keine 2D-Spiellogik).
 * - Maximal 1 Draw-Call pro sichtbarer Fraktion (zusammengefasste BufferGeometry).
 * - Kriegsnebel-Filter: zeichnet nur Kanten, an denen mindestens eines der beiden
 *   angrenzenden Tiles für `'rome'` erkundet ist (`fog >= 1` oder `devFogDisabled`).
 * - Dirty-Prüfung über `territory.version`, `fog.version` & `devFogDisabled` (Zero-GC bei Stillstand).
 * - Sauberes `dispose()` alter Geometrien bei jeder Aktualisierung (z. B. nach Stadteroberung).
 */
/** Teilbänder je Kachelkante. */
const STEPS = 4;

export class TerritoryBorderRenderer {
  /**
   * @param {object} params
   * @param {import('./mapGrid.js').MapGrid} params.mapGrid
   * @param {THREE.Scene} params.scene
   * @param {(x: number, z: number) => number} [params.surfaceHeight] Höhe der sichtbaren Oberfläche
   */
  constructor({ mapGrid, scene, surfaceHeight }) {
    this._mapGrid = mapGrid;
    this._height = surfaceHeight || ((x, z) => mapGrid.getTerrainHeight(x, z));
    this._scene = scene;

    this._group = new THREE.Group();
    this._group.name = 'TerritoryBorders3D';
    this._scene.add(this._group);

    /** @type {Map<string, THREE.MeshBasicMaterial>} */
    this._materials = new Map();
    /** @type {Map<string, THREE.Mesh>} */
    this._meshes = new Map();

    this._lastTerritoryVersion = -1;
    this._lastFogVersion = -1;
    this._lastDevFogDisabled = null;
  }

  /**
   * @param {string} factionId
   * @returns {Readonly<{ color: string, opacity: number, width: number, yOffset: number }>}
   */
  _getStyle(factionId) {
    return /** @type {any} */ (FACTION_BORDER_STYLES)[factionId] || FACTION_BORDER_STYLES.default;
  }

  /**
   * @param {string} factionId
   * @returns {THREE.MeshBasicMaterial}
   */
  _getMaterial(factionId) {
    let mat = this._materials.get(factionId);
    if (!mat) {
      const style = this._getStyle(factionId);
      mat = new THREE.MeshBasicMaterial({
        color: style.color,
        transparent: true,
        opacity: style.opacity,
        depthWrite: false,
        // Nicht über Uferfelsen zeichnen (sie setzen den Stencil auf 1)
        stencilWrite: true,
        stencilRef: 1,
        stencilFunc: THREE.NotEqualStencilFunc,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      this._materials.set(factionId, mat);
    }
    return mat;
  }

  /**
   * Prüft, ob mindestens eines der beiden an ein Grenzsegment angrenzenden Tiles
   * für `'rome'` erkundet ist (`fog >= 1`).
   * @param {{ x1: number, y1: number, x2: number, y2: number }} seg
   * @param {import('../fog/fogOfWar.js').FogOfWarModule | null} fogOfWar
   * @param {boolean} devFogDisabled
   * @returns {boolean}
   */
  _isSegmentRevealed(seg, fogOfWar, devFogDisabled) {
    if (devFogDisabled || !fogOfWar) return true;
    if (seg.y1 === seg.y2) {
      // Horizontale Kante zwischen (x1, y1 - 1) und (x1, y1)
      return (
        fogOfWar.isTileExplored('rome', seg.x1, seg.y1 - 1) ||
        fogOfWar.isTileExplored('rome', seg.x1, seg.y1)
      );
    }
    // Vertikale Kante zwischen (x1 - 1, y1) und (x1, y1)
    return (
      fogOfWar.isTileExplored('rome', seg.x1 - 1, seg.y1) ||
      fogOfWar.isTileExplored('rome', seg.x1, seg.y1)
    );
  }

  /** Grenzt das Segment auf einer Seite ans Meer? */
  _isCoastSegment(seg) {
    const g = this._mapGrid;
    if (!g.coastDistance) return false;
    const sea = (x, y) => x >= 0 && y >= 0 && x < g.cols && y < g.rows && g.coastDistance[y * g.cols + x] < 0;
    return seg.y1 === seg.y2
      ? sea(seg.x1, seg.y1 - 1) || sea(seg.x1, seg.y1)
      : sea(seg.x1 - 1, seg.y1) || sea(seg.x1, seg.y1);
  }

  /**
   * Wandelt eine 2D-Grid-Ecke `(gx, gz)` exakt über `gridToWorld` in Weltkoordinaten um.
   * @param {number} gx
   * @param {number} gz
   * @returns {{ x: number, z: number }}
   */
  _cornerToWorld(gx, gz) {
    const halfCell = this._mapGrid.cellSize * 0.5;
    const center = this._mapGrid.gridToWorld(gx, gz);
    return {
      x: center.x - halfCell,
      z: center.z - halfCell,
    };
  }

  /**
   * Erzeugt genau eine zusammengefasste Relief-Band-Geometrie für alle sichtbaren
   * Grenzsegmente einer Fraktion (4 Untersegmente je Kante für saubere Hang-Anpassung).
   *
   * @param {Array<{ x1: number, y1: number, x2: number, y2: number }>} segments
   * @param {{ width: number, yOffset: number }} style
   * @param {import('../fog/fogOfWar.js').FogOfWarModule | null} fogOfWar
   * @param {boolean} devFogDisabled
   * @returns {THREE.BufferGeometry | null}
   */
  _buildFactionRibbonGeometry(segments, style, fogOfWar, devFogDisabled) {
    const grid = this._mapGrid;
    const halfW = style.width * 0.5;
    const cornerExtend = halfW * 0.85;
    const yOff = style.yOffset;

    /** @type {number[]} */
    const positions = [];

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (!this._isSegmentRevealed(seg, fogOfWar, devFogDisabled)) continue;

      const pA = this._cornerToWorld(seg.x1, seg.y1);
      const pB = this._cornerToWorld(seg.x2, seg.y2);

      const dx = pB.x - pA.x;
      const dz = pB.z - pA.z;
      const len = Math.hypot(dx, dz);
      if (len < 1e-5) continue;

      const tx = dx / len;
      const tz = dz / len;
      // Senkrechter Normalenvektor in der XZ-Ebene; an der Küste nur eine feine Linie, sonst wirkt der Strand milchig
      const half = this._isCoastSegment(seg) ? halfW * 0.3 : halfW;
      const nx = -tz * half;
      const nz = tx * half;

      // Leicht überlappende Enden schließen 90°-Ecken ohne Lücken
      const ax = pA.x - tx * cornerExtend;
      const az = pA.z - tz * cornerExtend;
      const bx = pB.x + tx * cornerExtend;
      const bz = pB.z + tz * cornerExtend;
      // Kurze Teilbänder, links und rechts einzeln auf die sichtbare Oberfläche gesetzt
      // Im steilen Alpenrelief feiner unterteilen, sonst schneidet das Band durch den Hang
      const steps = Math.min(az, bz) < -18 ? STEPS * 3 : STEPS;
      let prev = null;
      for (let k = 0; k <= steps; k++) {
        const x = ax + ((bx - ax) * k) / steps;
        const z = az + ((bz - az) * k) / steps;
        const left = [x + nx, this._height(x + nx, z + nz) + yOff, z + nz];
        const right = [x - nx, this._height(x - nx, z - nz) + yOff, z - nz];
        if (prev) positions.push(...prev.left, ...prev.right, ...left, ...left, ...prev.right, ...right);
        prev = { left, right };
      }
    }

    if (positions.length === 0) return null;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.computeBoundingSphere();
    return geo;
  }

  /**
   * Gibt alle bestehenden Grenz-Geometrien sauber frei und entfernt ihre Meshes aus der Szene.
   */
  _clearMeshes() {
    for (const mesh of this._meshes.values()) {
      this._group.remove(mesh);
      if (mesh.geometry) {
        mesh.geometry.dispose();
      }
    }
    this._meshes.clear();
  }

  /**
   * Prüft auf Änderungen an Territorium oder Kriegsnebel und aktualisiert bei Bedarf
   * alle 3D-Reichsgrenzen sofort (ohne unnötige Arbeit im Ruhezustand).
   *
   * @param {any} gameState
   * @param {import('../fog/fogOfWar.js').FogOfWarModule | null} fogOfWar
   * @param {boolean} devFogDisabled
   */
  update(gameState, fogOfWar, devFogDisabled) {
    const territoryVersion =
      typeof gameState?.map?.territory?.version === 'number'
        ? gameState.map.territory.version
        : typeof this._mapGrid?.territory?.version === 'number'
          ? this._mapGrid.territory.version
          : 0;
    const fogVersion =
      typeof gameState?.factions?.rome?.fogOfWar?.version === 'number'
        ? gameState.factions.rome.fogOfWar.version
        : 0;
    const devFlag = Boolean(devFogDisabled);

    if (
      territoryVersion === this._lastTerritoryVersion &&
      fogVersion === this._lastFogVersion &&
      devFlag === this._lastDevFogDisabled
    ) {
      return;
    }

    this._lastTerritoryVersion = territoryVersion;
    this._lastFogVersion = fogVersion;
    this._lastDevFogDisabled = devFlag;

    this._clearMeshes();

    const stateSource = gameState?.map?.territory ? gameState : { map: { territory: this._mapGrid?.territory } };
    const segmentsByFaction = getFactionBorderSegments(stateSource);
    const factionIds = Object.keys(segmentsByFaction);

    for (let i = 0; i < factionIds.length; i++) {
      const factionId = factionIds[i];
      const segments = segmentsByFaction[factionId];
      if (!Array.isArray(segments) || segments.length === 0) continue;

      const style = this._getStyle(factionId);
      const geo = this._buildFactionRibbonGeometry(segments, style, fogOfWar, devFlag);
      if (!geo) continue;

      const mat = this._getMaterial(factionId);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `TerritoryBorder_${factionId}`;
      mesh.renderOrder = factionId === 'rome' ? 7 : 6;
      mesh.frustumCulled = true;
      this._group.add(mesh);
      this._meshes.set(factionId, mesh);
    }
  }

  /** @returns {boolean} */
  get isVisible() {
    return this._group.visible;
  }

  /**
   * Schaltet die Sichtbarkeit der 3D-Reichsgrenzen ohne Geometrie-Neuaufbau um.
   * @param {boolean} visible
   */
  setVisible(visible) {
    this._group.visible = Boolean(visible);
  }

  /**
   * Gibt alle Geometrien & Materialien vollständig frei.
   */
  dispose() {
    this._clearMeshes();
    for (const mat of this._materials.values()) {
      mat.dispose();
    }
    this._materials.clear();
  }
}
