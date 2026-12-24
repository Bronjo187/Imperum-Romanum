// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

const FILL_Y_OFFSET = 0.08;
const LINE_Y_OFFSET = 0.13;
const BUOY_Y_OFFSET = 0.16;

/**
 * 3D-Renderer für dynamische See-Patrouillenzonen (aktive Zonen + Live-Platzierungsvorschau).
 *
 * Performance- & Speicher-Garantien:
 * - Jede Patrouillenfläche besteht aus GENAU EINEM zusammengefassten BufferGeometry-Mesh (Fläche),
 *   GENAU EINEM THREE.LineSegments-Mesh (echte Außenkontur ohne Innenkanten) und optional
 *   EINEM InstancedMesh für die 3–4 goldenen Wegpunkt-Bojen.
 * - Alle ersetzten/entfernten Geometrien und Materialien werden sauber per dispose() freigegeben.
 * - Aktive Patrouillenzonen pulsieren über gameDeltaTime (frieren bei Pause sauber ein).
 * - Die Platzierungs-Vorschau pulsiert über realDeltaTime (läuft auch bei Pause flüssig).
 */
export class PatrolRenderer {
  /**
   * @param {object} params
   * @param {THREE.Scene} params.scene
   * @param {import('../map/mapGrid.js').MapGrid} params.mapGrid
   * @param {import('./unitsModule.js').UnitsModule} params.unitsModule
   * @param {import('../core/eventBus.js').EventBus | null} [params.eventBus]
   * @param {((x: number, z: number) => number) | null} [params.surfaceHeight] sichtbare Geländehöhe
   */
  constructor({ scene, mapGrid, unitsModule, eventBus = null, surfaceHeight = null }) {
    this._surfaceHeight = surfaceHeight || ((x, z) => mapGrid.getTerrainHeight(x, z));
    this._scene = scene;
    this._mapGrid = mapGrid;
    this._unitsModule = unitsModule;
    this._eventBus = eventBus;

    this._rootGroup = new THREE.Group();
    this._rootGroup.name = 'PatrolZones3DRoot';
    this._scene.add(this._rootGroup);

    // Untergruppe für alle See-Zonen & See-Vorschauen (folgt direkt dem aktuellen Wasserstand)
    this._seaZonesGroup = new THREE.Group();
    this._seaZonesGroup.name = 'PatrolSeaSurfaceGroup';
    this._rootGroup.add(this._seaZonesGroup);

    /**
     * Aktive Patrouillen-Visuals pro unitId.
     * @type {Map<number, { zoneRef: any, group: THREE.Group, fillMesh: THREE.Mesh, lineMesh: THREE.LineSegments, buoyMesh: THREE.InstancedMesh | null, fillMat: THREE.MeshBasicMaterial, lineMat: THREE.LineBasicMaterial }>}
     */
    this._activeVisuals = new Map();

    /**
     * Live-Vorschau-Visual im Platzierungs-Modus.
     * @type {{ group: THREE.Group, fillMesh: THREE.Mesh, lineMesh: THREE.LineSegments, fillMat: THREE.MeshBasicMaterial, lineMat: THREE.LineDashedMaterial } | null}
     */
    this._previewVisual = null;

    // Gemeinsame Bojen-Geometrie & -Material
    this._buoyGeo = new THREE.RingGeometry(0.2, 0.26, 24);
    this._buoyGeo.rotateX(-Math.PI / 2);
    this._buoyMat = new THREE.MeshBasicMaterial({
      color: '#f5c76b',
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    // Roter Ablehnungs-Marker für ungültige Hover-Tiles im Platzierungs-Modus (Land/Gebirge)
    this._invalidGroup = new THREE.Group();
    this._invalidGroup.visible = false;
    this._invalidGroup.renderOrder = 14;
    this._invalidRingGeo = new THREE.RingGeometry(0.45, 0.72, 18);
    this._invalidRingGeo.rotateX(-Math.PI / 2);
    this._invalidBarGeo = new THREE.PlaneGeometry(0.95, 0.16);
    this._invalidBarGeo.rotateX(-Math.PI / 2);
    this._invalidMat = new THREE.MeshBasicMaterial({
      color: '#ef4444',
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    });
    const invRing = new THREE.Mesh(this._invalidRingGeo, this._invalidMat);
    const invBar1 = new THREE.Mesh(this._invalidBarGeo, this._invalidMat);
    invBar1.rotation.y = Math.PI / 4;
    const invBar2 = new THREE.Mesh(this._invalidBarGeo, this._invalidMat);
    invBar2.rotation.y = -Math.PI / 4;
    this._invalidGroup.add(invRing, invBar1, invBar2);
    this._rootGroup.add(this._invalidGroup);

    this._simAnimTime = 0;
    this._realAnimTime = 0;

    if (this._eventBus) {
      this._eventBus.on('units:removed', ({ unitId }) => {
        const existing = this._activeVisuals.get(unitId);
        if (existing) {
          this._disposeActiveVisual(existing);
          this._activeVisuals.delete(unitId);
        }
      });
    }
  }

  /**
   * Baut EIN zusammengefasstes Flächen-BufferGeometry aus allen Tiles der Zone.
   * @param {import('./unitTypes.js').PatrolZone} zone
   */
  _buildMergedFillGeometry(zone) {
    const grid = this._mapGrid;
    const halfW = grid.halfWidth;
    const halfH = grid.halfHeight;
    const cs = grid.cellSize;
    const tiles = zone.tiles;
    const count = tiles.length;

    // 2 Dreiecke = 6 Vertices pro Tile (ein einziges Draw-Call-Mesh!)
    const positions = new Float32Array(count * 6 * 3);
    const y = grid.waterSurfaceY + FILL_Y_OFFSET;

    let offset = 0;
    for (let i = 0; i < count; i++) {
      const col = tiles[i].col;
      const row = tiles[i].row;
      const x0 = -halfW + col * cs;
      const x1 = x0 + cs;
      const z0 = -halfH + row * cs;
      const z1 = z0 + cs;

      // Dreieck 1: (x0,z0), (x0,z1), (x1,z0)
      positions[offset++] = x0;
      positions[offset++] = y;
      positions[offset++] = z0;

      positions[offset++] = x0;
      positions[offset++] = y;
      positions[offset++] = z1;

      positions[offset++] = x1;
      positions[offset++] = y;
      positions[offset++] = z0;

      // Dreieck 2: (x1,z0), (x0,z1), (x1,z1)
      positions[offset++] = x1;
      positions[offset++] = y;
      positions[offset++] = z0;

      positions[offset++] = x0;
      positions[offset++] = y;
      positions[offset++] = z1;

      positions[offset++] = x1;
      positions[offset++] = y;
      positions[offset++] = z1;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.computeBoundingSphere();
    return geo;
  }

  /**
   * Baut EIN THREE.LineSegments-BufferGeometry ausschließlich aus den echten Außenkanten:
   * Jede Kante (N/S/O/W), deren Nachbar NICHT in zone.tileKeys liegt, wird gezeichnet.
   * Dadurch entsteht eine saubere, zusammenhängende Umrandung, die sich exakt an Küsten schmiegt.
   *
   * @param {import('./unitTypes.js').PatrolZone} zone
   */
  _buildOuterContourGeometry(zone) {
    const grid = this._mapGrid;
    const halfW = grid.halfWidth;
    const halfH = grid.halfHeight;
    const cs = grid.cellSize;
    const tiles = zone.tiles;
    const keys = zone.tileKeys;
    const y = grid.waterSurfaceY + LINE_Y_OFFSET;

    // Maximal 4 Kanten pro Tile -> 2 Vertices * 3 Floats = 6 Floats pro Kante
    const scratch = new Float32Array(tiles.length * 4 * 6);
    let offset = 0;

    for (let i = 0; i < tiles.length; i++) {
      const col = tiles[i].col;
      const row = tiles[i].row;
      const x0 = -halfW + col * cs;
      const x1 = x0 + cs;
      const z0 = -halfH + row * cs;
      const z1 = z0 + cs;

      // Nordkante (col, row - 1)
      if (!keys.has(`${col},${row - 1}`)) {
        scratch[offset++] = x0;
        scratch[offset++] = y;
        scratch[offset++] = z0;
        scratch[offset++] = x1;
        scratch[offset++] = y;
        scratch[offset++] = z0;
      }
      // Südkante (col, row + 1)
      if (!keys.has(`${col},${row + 1}`)) {
        scratch[offset++] = x0;
        scratch[offset++] = y;
        scratch[offset++] = z1;
        scratch[offset++] = x1;
        scratch[offset++] = y;
        scratch[offset++] = z1;
      }
      // Westkante (col - 1, row)
      if (!keys.has(`${col - 1},${row}`)) {
        scratch[offset++] = x0;
        scratch[offset++] = y;
        scratch[offset++] = z0;
        scratch[offset++] = x0;
        scratch[offset++] = y;
        scratch[offset++] = z1;
      }
      // Ostkante (col + 1, row)
      if (!keys.has(`${col + 1},${row}`)) {
        scratch[offset++] = x1;
        scratch[offset++] = y;
        scratch[offset++] = z0;
        scratch[offset++] = x1;
        scratch[offset++] = y;
        scratch[offset++] = z1;
      }
    }

    const trimmed = scratch.slice(0, offset);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(trimmed, 3));
    geo.computeBoundingSphere();
    return geo;
  }

  /**
   * Erzeugt das 3D-Visual einer aktiven Patrouillenzone (Fläche + Außenkontur + Wegpunkt-Bojen).
   * @param {import('./unitTypes.js').PatrolZone} zone
   */
  _createActiveVisual(zone) {
    const group = new THREE.Group();
    group.renderOrder = 6;

    const fillGeo = this._buildMergedFillGeometry(zone);
    const fillMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.12,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const fillMesh = new THREE.Mesh(fillGeo, fillMat);
    group.add(fillMesh);

    const lineGeo = this._buildOuterContourGeometry(zone);
    const lineMat = new THREE.LineBasicMaterial({
      color: '#e6bd56',
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const lineMesh = new THREE.LineSegments(lineGeo, lineMat);
    lineMesh.renderOrder = 7;
    group.add(lineMesh);

    // 3–4 Wegpunkt-Bojen als 1 InstancedMesh
    /** @type {THREE.InstancedMesh | null} */
    let buoyMesh = null;
    const waypoints = zone.waypoints;
    if (waypoints.length > 0) {
      buoyMesh = new THREE.InstancedMesh(this._buoyGeo, this._buoyMat, waypoints.length);
      buoyMesh.renderOrder = 8;
      const dummy = new THREE.Object3D();
      const y = this._mapGrid.waterSurfaceY + BUOY_Y_OFFSET;

      for (let i = 0; i < waypoints.length; i++) {
        const w = this._mapGrid.gridToWorld(waypoints[i].col, waypoints[i].row);
        dummy.position.set(w.x, y, w.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        buoyMesh.setMatrixAt(i, dummy.matrix);
      }
      buoyMesh.instanceMatrix.needsUpdate = true;
      group.add(buoyMesh);
    }

    this._seaZonesGroup.add(group);
    return { zoneRef: zone, group, fillMesh, lineMesh, buoyMesh, fillMat, lineMat };
  }

  /**
   * Gibt ein einzelnes aktives Visual sauber aus Szene & GPU frei.
   * @param {{ group: THREE.Group, fillMesh: THREE.Mesh, lineMesh: THREE.LineSegments, fillMat: THREE.Material, lineMat: THREE.Material }} visual
   */
  _disposeActiveVisual(visual) {
    this._seaZonesGroup.remove(visual.group);
    visual.fillMesh.geometry.dispose();
    visual.lineMesh.geometry.dispose();
    visual.fillMat.dispose();
    visual.lineMat.dispose();
  }

  /**
   * Zeigt eine Live-Vorschau der dynamischen Patrouillenfläche beim Hovern über See.
   * Ersetzt vorherige Vorschau-Geometrien sauber mit dispose().
   * @param {import('./unitTypes.js').PatrolZone} zone
   */
  setPreviewZone(zone) {
    this._invalidGroup.visible = false;
    this.clearPreviewZoneOnly();

    const group = new THREE.Group();
    group.renderOrder = 7;

    const fillGeo = this._buildMergedFillGeometry(zone);
    const fillMat = new THREE.MeshBasicMaterial({
      color: '#f5c76b',
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const fillMesh = new THREE.Mesh(fillGeo, fillMat);
    group.add(fillMesh);

    const lineGeo = this._buildOuterContourGeometry(zone);
    const lineMat = new THREE.LineDashedMaterial({
      color: '#fde68a',
      dashSize: 0.65,
      gapSize: 0.35,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
    });
    const lineMesh = new THREE.LineSegments(lineGeo, lineMat);
    lineMesh.computeLineDistances();
    lineMesh.renderOrder = 8;
    group.add(lineMesh);

    this._seaZonesGroup.add(group);
    this._previewVisual = { group, fillMesh, lineMesh, fillMat, lineMat };
  }

  /**
   * Zeigt über Land-/Gebirgs-Tiles im Platzierungs-Modus einen dezenten roten Ablehnungs-Marker.
   * @param {number} col
   * @param {number} row
   */
  setPreviewInvalid(col, row) {
    this.clearPreviewZoneOnly();
    const world = this._mapGrid.gridToWorld(col, row);
    const y = this._surfaceHeight(world.x, world.z) + 0.25;
    this._invalidGroup.position.set(world.x, y, world.z);
    this._invalidGroup.visible = true;
  }

  clearPreviewZoneOnly() {
    if (!this._previewVisual) return;
    this._seaZonesGroup.remove(this._previewVisual.group);
    this._previewVisual.fillMesh.geometry.dispose();
    this._previewVisual.lineMesh.geometry.dispose();
    this._previewVisual.fillMat.dispose();
    this._previewVisual.lineMat.dispose();
    this._previewVisual = null;
  }

  /**
   * Entfernt Vorschau-Zone und Ablehnungs-Marker vollständig.
   */
  clearPreview() {
    this.clearPreviewZoneOnly();
    this._invalidGroup.visible = false;
  }

  /**
   * Synchronisiert aktive Patrouillenzonen, koppelt sie an den aktuellen Wasserstand
   * und steuert Animationen:
   * - Aktive Zonen pulsieren über gameDeltaTime (frieren bei Pause ein).
   * - Vorschau pulsiert über realDeltaTime (läuft auch bei Pause flüssig).
   *
   * @param {number} realDeltaTime
   * @param {number} gameDeltaTime
   * @param {number} [waterOffset=0]
   */
  update(realDeltaTime, gameDeltaTime, waterOffset = 0) {
    this._realAnimTime += realDeltaTime;
    if (gameDeltaTime > 0) {
      this._simAnimTime += gameDeltaTime;
    }

    // Fläche, goldene Außenkontur & Bojen sauber mit dem aktuellen Wasserstand mitführen
    this._seaZonesGroup.position.y = waterOffset;

    const units = this._unitsModule.getAllUnits();
    const seenIds = new Set();

    for (let i = 0; i < units.length; i++) {
      const unit = units[i];
      const zone =
        unit.state === 'patrolling' || unit.state === 'intercepting' ? unit.patrolZone : null;
      const existing = this._activeVisuals.get(unit.id);

      if (zone) {
        seenIds.add(unit.id);
        if (!existing || existing.zoneRef !== zone) {
          if (existing) {
            this._disposeActiveVisual(existing);
          }
          const created = this._createActiveVisual(zone);
          this._activeVisuals.set(unit.id, created);
        }
      } else if (existing) {
        this._disposeActiveVisual(existing);
        this._activeVisuals.delete(unit.id);
      }
    }

    // Etwaige verwaiste Visuals aufräumen
    for (const [unitId, visual] of this._activeVisuals.entries()) {
      if (!seenIds.has(unitId)) {
        this._disposeActiveVisual(visual);
        this._activeVisuals.delete(unitId);
      }
    }

    // Aktive Zonen: sanftes Pulsieren über gameDeltaTime (friert bei Pause sauber ein)
    const simPulse = 0.5 + 0.5 * Math.sin(this._simAnimTime * 2.4);
    for (const visual of this._activeVisuals.values()) {
      visual.fillMat.opacity = 0.09 + simPulse * 0.05;
      visual.lineMat.opacity = 0.6 + simPulse * 0.18;
    }
    this._buoyMat.opacity = 0.6 + simPulse * 0.2;

    // Platzierungs-Vorschau: flüssiges Pulsieren über realDeltaTime (auch bei Pause!)
    const realPulse = 0.5 + 0.5 * Math.sin(this._realAnimTime * 4.5);
    if (this._previewVisual) {
      this._previewVisual.fillMat.opacity = 0.17 + realPulse * 0.12;
      this._previewVisual.lineMat.opacity = 0.72 + realPulse * 0.28;
    }
    if (this._invalidGroup.visible) {
      const s = 0.94 + realPulse * 0.12;
      this._invalidGroup.scale.set(s, 1, s);
    }
  }

  /**
   * Gibt alle GPU-Ressourcen sauber frei.
   */
  dispose() {
    this.clearPreview();
    for (const visual of this._activeVisuals.values()) {
      this._disposeActiveVisual(visual);
    }
    this._activeVisuals.clear();

    this._buoyGeo.dispose();
    this._buoyMat.dispose();
    this._invalidRingGeo.dispose();
    this._invalidBarGeo.dispose();
    this._invalidMat.dispose();
    this._scene.remove(this._rootGroup);
  }
}
