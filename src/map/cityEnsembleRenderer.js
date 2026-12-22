// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/** Keine wilde Vegetation innerhalb dieses Radius (Tiles) um eine Stadt. */
export const CITY_CLEAR_RADIUS = 1.15;

const WALL_RADIUS = 0.52;
const WALL_SIDES = 10;
/** Tiefe des Steinsockels unter jedem Mauer-, Turm- und Gebäudeteil. */
const SOCKET = 0.25;
const ROOFS = ['#b84a32', '#c85a3a', '#9e3b26'];
const CROPS = ['#e0bc4f', '#d4a63c', '#c99a3e'];

/** Deterministischer Pseudo-Zufallswert [0..1] (rein optisch, unabhängig von der Simulation). */
function rand(a, b, seed) {
  let n = Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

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

/** Alle Einheits-Geometrien: Grundfläche 1×1, Unterkante bei y = 0, Höhe 1. */
function createGeometries() {
  return {
    box: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
    gable: createGableGeometry(),
    pyramid: new THREE.ConeGeometry(Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4).translate(0, 0.5, 0),
    cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10).translate(0, 0.5, 0),
    cone: new THREE.ConeGeometry(0.5, 1, 7).translate(0, 0.5, 0),
    crown: new THREE.IcosahedronGeometry(0.5, 0).translate(0, 0.5, 0),
    dome: new THREE.SphereGeometry(0.5, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 2, 1),
  };
}

/** Rom-besetzte Städte erhalten die römische Architektur. */
function cultureOf(city) {
  if (city.id === 'rome' || (city.occupied && city.faction === 'rome')) return 'rome';
  if (city.id === 'veii') return 'etruscan';
  if (city.id === 'tarentum' || city.id === 'syracuse') return 'greek';
  if (city.id === 'carthage' || city.id === 'utica') return 'punic';
  // Samniten & sonstige: italische Hangstadt aus Tuffstein
  return 'etruscan';
}

const CULTURES = Object.freeze({
  rome: { wall: '#e3d6b6', tower: '#d3c29c', house: ['#f3ead6', '#e8d6b4'] },
  etruscan: { wall: '#cbb799', tower: '#b8a27f', house: ['#e6d3ae', '#d9c196'] },
  greek: { wall: '#e9e2cf', tower: '#ddd3bb', house: ['#f7f3e8', '#ece3cc'] },
  punic: { wall: '#d2ac74', tower: '#c59a62', house: ['#d8be8e', '#e4ce9f'] },
});

function densityOf(city) {
  const b = city.buildings;
  return b ? (b.macellum || 0) + (b.horreum || 0) + (b.castra || 0) + (b.akademie || 0) : 0;
}

/** Zahl, die sich nur ändert, wenn die Stadt neu gebaut werden muss (Zero-GC-Vergleich). */
function signatureOf(city) {
  const villa = city.buildings?.villa_rustica || 0;
  return (city.occupied && city.faction === 'rome' ? 1 : 0) + 2 * villa + 64 * densityOf(city);
}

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
   */
  constructor({ scene, mapGrid, terrainMesh = null }) {
    this._terrain = terrainMesh;
    this._ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
    this._scene = scene;
    this._grid = mapGrid;
    this._dummy = new THREE.Object3D();
    this._zero = new THREE.Matrix4().makeScale(0, 0, 0);
    this._tmp = new THREE.Matrix4();
    this._geometries = createGeometries();
    this._material = new THREE.MeshStandardMaterial({
      flatShading: true,
      roughness: 0.78,
      side: THREE.DoubleSide,
    });
    /** @type {Set<string>} */
    this._visible = new Set(['rome', 'portusOstiae']);
    this._cities = mapGrid.getAllCities().filter((c) => c.type !== 'camp');
    this._signatures = new Int32Array(this._cities.length);
    /** @type {THREE.InstancedMesh[]} */
    this._meshes = [];
    /** Hafenanlagen (auch für die Baum-Freihaltung). */
    this.harbors = this._findHarbors();
    /** Stützpunkte der Straße Roma–Hafen (auch für die Vegetations-Freihaltung). */
    this.road = this._planRomaRoad();
    this._build();
  }

  /**
   * @param {string} ownerId Stadt- oder Hafen-ID
   * @param {boolean} visible
   */
  setVisible(ownerId, visible) {
    if (this._visible.has(ownerId) === visible) return;
    if (visible) this._visible.add(ownerId);
    else this._visible.delete(ownerId);
    const items = this._owners.get(ownerId);
    if (!items) return;
    for (let i = 0; i < items.length; i++) this._apply(items[i], visible);
  }

  /** Baut die Dioramen neu, sobald sich Ausbaustufen oder Besitzer geändert haben. */
  sync() {
    for (let i = 0; i < this._cities.length; i++) {
      if (this._signatures[i] !== signatureOf(this._cities[i])) {
        this._build();
        return;
      }
    }
  }

  /** Sanftes Wippen der Hafenschiffe (nur Instanz-Matrizen, keine Allokationen). */
  updateBoats(simTime, waterOffset) {
    for (let i = 0; i < this._floating.length; i++) {
      const f = this._floating[i];
      if (!this._visible.has(f.owner)) continue;
      this._tmp.copy(f.item.matrix);
      this._tmp.elements[13] += waterOffset + Math.sin(simTime * 2.4 + f.phase) * 0.008;
      f.item.mesh.setMatrixAt(f.item.index, this._tmp);
      f.item.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  _apply(item, visible) {
    item.mesh.setMatrixAt(item.index, visible ? item.matrix : this._zero);
    item.mesh.instanceMatrix.needsUpdate = true;
  }

  _build() {
    for (const mesh of this._meshes) {
      this._scene.remove(mesh);
      mesh.dispose();
    }
    this._meshes = [];
    this._parts = Object.fromEntries(Object.keys(this._geometries).map((k) => [k, []]));

    for (let i = 0; i < this._cities.length; i++) {
      this._signatures[i] = signatureOf(this._cities[i]);
      this._layoutCity(this._cities[i]);
    }
    for (const harbor of this.harbors) {
      if (harbor.cothon) this._layoutCothon(harbor);
      else this._layoutQuay(harbor);
    }
    if (this.road) this._layoutRomaRoad(this.road);
    this._buildMeshes();
  }

  /** Abstand eines Punkts zur Straße Roma–Hafen. */
  roadDistance(x, z) {
    if (!this.road) return Infinity;
    const p = this.road.points;
    let best = Infinity;
    for (let i = 0; i < p.length - 1; i++) {
      const dx = p[i + 1].x - p[i].x;
      const dz = p[i + 1].z - p[i].z;
      const t = Math.max(0, Math.min(1, ((x - p[i].x) * dx + (z - p[i].z) * dz) / (dx * dx + dz * dz || 1)));
      best = Math.min(best, Math.hypot(x - p[i].x - dx * t, z - p[i].z - dz * t));
    }
    return best;
  }

  /** Sichtbare Oberfläche für die Straße: facettiertes Terrain-Mesh bzw. Uferböschung. */
  _roadHeight(x, z) {
    let h = this._height(x, z);
    if (this._terrain) {
      this._ray.ray.origin.set(x, 50, z);
      const hit = this._ray.intersectObject(this._terrain, false)[0];
      if (hit) h = Math.max(this._grid.waterSurfaceY, hit.point.y);
    }
    for (const river of this._grid.getRivers()) {
      for (const p of river.splinePoints) {
        const r = p.halfW + Math.max(0.2, Math.min(0.36, p.halfW * 0.62));
        if ((x - p.x) ** 2 + (z - p.z) ** 2 < r * r && p.y > h) h = p.y;
      }
    }
    return h;
  }

  /** Vom Stadttor über eine Tiberbrücke zum Kai: [Tor, Brückenkopf Stadt, Brückenkopf Hafen, Kai]. */
  _planRomaRoad() {
    const city = this._cities.find((c) => c.id === 'rome');
    const harbor = this.harbors.find((h) => h.cityId === 'rome');
    const river = this._grid.getRiverById('tiber');
    if (!city || !harbor || !river) return null;

    const end = { x: harbor.x - harbor.sx * 0.16, z: harbor.z - harbor.sz * 0.16 };
    const mx = (city.x + end.x) / 2;
    const mz = (city.z + end.z) / 2;
    const pts = river.splinePoints;
    let at = 1;
    for (let i = 2; i < pts.length - 1; i++) {
      if (Math.hypot(pts[i].x - mx, pts[i].z - mz) < Math.hypot(pts[at].x - mx, pts[at].z - mz)) at = i;
    }
    // Brücke quer zur Strömung; Normale zeigt zum Stadtufer
    const tx = pts[at + 1].x - pts[at - 1].x;
    const tz = pts[at + 1].z - pts[at - 1].z;
    const len = Math.hypot(tx, tz);
    let nx = -tz / len;
    let nz = tx / len;
    if ((city.x - pts[at].x) * nx + (city.z - pts[at].z) * nz < 0) {
      nx = -nx;
      nz = -nz;
    }
    const reach = pts[at].halfW + 0.3;
    const near = { x: pts[at].x + nx * reach, z: pts[at].z + nz * reach };
    const far = { x: pts[at].x - nx * reach, z: pts[at].z - nz * reach };

    const k = Math.floor((((Math.atan2(near.z - city.z, near.x - city.x) / (Math.PI * 2)) + 1) % 1) * WALL_SIDES);
    const ang = ((k + 0.5) / WALL_SIDES) * Math.PI * 2;
    const gate = { x: city.x + Math.cos(ang) * WALL_RADIUS, z: city.z + Math.sin(ang) * WALL_RADIUS };
    return { points: [gate, near, far, end], gateIndex: k, waterY: pts[at].y };
  }

  _layoutRomaRoad(road) {
    const id = 'rome';
    const [gate, near, far, end] = road.points;
    const deckY = Math.max(road.waterY, this._roadHeight(near.x, near.z), this._roadHeight(far.x, far.z)) + 0.03;

    for (const [a, b] of [[gate, near], [far, end]]) {
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const rot = -Math.atan2(b.z - a.z, b.x - a.x);
      const steps = Math.max(1, Math.ceil(len / 0.07));
      for (let i = 0; i < steps; i++) {
        const t = (i + 0.5) / steps;
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        // Oberkante knapp über dem Gelände, Unterbau gleicht die Facetten aus
        // Höchster Punkt unter der Platte, damit keine Facettenkante durchsticht
        const half = len / steps / 2;
        const ux = ((b.x - a.x) / len) * half;
        const uz = ((b.z - a.z) / len) * half;
        const y = Math.max(this._roadHeight(x, z), this._roadHeight(x - ux, z - uz), this._roadHeight(x + ux, z + uz));
        this._add('box', id, x, y - 0.16, z, len / steps + 0.03, 0.19, 0.13, i % 2 ? '#d8cbb0' : '#cdbf9f', rot);
      }
    }

    const dx = far.x - near.x;
    const dz = far.z - near.z;
    const span = Math.hypot(dx, dz);
    const rot = -Math.atan2(dz, dx);
    const side = { x: -dz / span, z: dx / span };
    const mx = (near.x + far.x) / 2;
    const mz = (near.z + far.z) / 2;
    this._add('box', id, mx, deckY, mz, span + 0.1, 0.045, 0.19, '#d9cfbb', rot);
    for (const s of [-0.09, 0.09]) {
      this._add('box', id, mx + side.x * s, deckY + 0.045, mz + side.z * s, span + 0.1, 0.045, 0.022, '#b8ac94', rot);
    }
    // Zwei Strompfeiler und je ein Widerlager an den Ufern
    for (const t of [0.04, 0.36, 0.64, 0.96]) {
      const x = near.x + dx * t;
      const z = near.z + dz * t;
      const low = this._grid.getTerrainHeight(x, z) - SOCKET;
      this._add('box', id, x, low, z, 0.09, deckY - low, 0.22, '#a89b84', rot);
    }
  }

  /** Quader/Zylinder/Dach mit Unterkante bei y. */
  _add(type, owner, x, y, z, sx, sy, sz, color, rotY = 0, float = false) {
    const d = this._dummy;
    d.position.set(x, y, z);
    d.rotation.set(0, rotY, 0);
    d.scale.set(sx, sy, sz);
    d.updateMatrix();
    this._parts[type].push({ owner, matrix: d.matrix.clone(), color, float });
  }

  /** Bodenhöhe; über Flussläufen mindestens der Flussspiegel, damit Mauern nicht untertauchen. */
  _height(x, z) {
    let h = this._grid.getTerrainHeight(x, z);
    for (const river of this._grid.getRivers()) {
      const pts = river.splinePoints;
      for (let i = 0; i < pts.length; i++) {
        const dx = x - pts[i].x;
        const dz = z - pts[i].z;
        const r = pts[i].halfW + 0.05;
        if (dx * dx + dz * dz < r * r && pts[i].y > h) h = pts[i].y;
      }
    }
    return h;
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
    for (const river of this._grid.getRivers()) {
      const pts = river.splinePoints;
      for (let i = 0; i < pts.length; i++) {
        const r = pts[i].halfW + margin;
        const dx = x - pts[i].x;
        const dz = z - pts[i].z;
        if (dx * dx + dz * dz < r * r) return true;
      }
    }
    return false;
  }

  // ------------------------------------------------------------------ Stadt

  _layoutCity(city) {
    const id = city.id;
    const seed = hashId(id);
    const culture = cultureOf(city);
    const style = CULTURES[culture];
    const cx = city.x;
    const cz = city.z;

    const gates = this._pickGates(city);
    // Zusätzliches Tor zur Straße, ohne die Ausrichtung der Stadt (gates[0]) zu ändern
    if (id === 'rome' && this.road && !gates.includes(this.road.gateIndex)) gates.push(this.road.gateIndex);
    // Winkel des Haupttors bestimmt die Ausrichtung von Tempel, Theater & Co.
    const front = ((gates[0] + 0.5) / WALL_SIDES) * Math.PI * 2;

    this._layoutWall(id, cx, cz, culture, style, gates);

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

    // Nebengebäude (Basilika / Stoa), max. 0.16 hoch
    const sides = city.type === 'capital' || densityOf(city) > 0 ? 2 : 1;
    for (let i = 0; i < sides; i++) {
      const s = i ? -0.145 : 0.145;
      put('box', s, -0.02, top, 0.065, 0.1, 0.15, style.house[0]);
      if (culture === 'punic') {
        put('box', s, -0.02, top + 0.1, 0.075, 0.015, 0.16, '#6e2c4a');
      } else {
        put('gable', s, -0.02, top + 0.1, 0.17, 0.05, 0.085, ROOFS[i + 1], Math.PI / 2);
      }
      for (let k = -1; k <= 1; k++) {
        put('cyl', s - Math.sign(s) * 0.045, -0.02 + k * 0.05, top, 0.014, 0.095, 0.014, '#fffaf0');
      }
    }

    const theatre = culture === 'greek';
    const arena = culture === 'rome' && densityOf(city) >= 4;
    const aqueduct = culture === 'rome' && densityOf(city) >= 6;
    const monumentAngle = front + Math.PI * 0.72;

    if (theatre) this._layoutTheatre(id, cx, cz, monumentAngle);
    if (arena) this._layoutArena(id, cx, cz, monumentAngle);
    if (aqueduct) this._layoutAqueduct(id, cx, cz, front - Math.PI * 0.72);

    this._layoutHouses(city, seed, culture, style, front, theatre || arena ? monumentAngle : null);
    this._layoutCountryside(city, seed, gates);
  }

  /** 2–3 Tore, bevorzugt zu passierbaren Land-Tiles und mit Abstand zueinander. */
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
    for (let i = 0; i < scored.length && gates.length < wanted; i++) {
      const k = scored[i].k;
      const tooClose = gates.some((g) => {
        const d = Math.abs(g - k);
        return Math.min(d, WALL_SIDES - d) < 3;
      });
      if (!tooClose) gates.push(k);
    }
    return gates;
  }

  /** Zone B: geschlossenes 10-Eck mit Zinnenkranz, Ecktürmen und überdachten Toren. */
  _layoutWall(id, cx, cz, culture, style, gates) {
    const corner = (k) => {
      const a = (k / WALL_SIDES) * Math.PI * 2;
      return [cx + Math.cos(a) * WALL_RADIUS, cz + Math.sin(a) * WALL_RADIUS];
    };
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
        this._add('box', id, mx, low, mz, w + 0.008, top - low, 0.036, style.wall, rot);
        for (let m = 0; m < 2; m++) {
          const [x, z] = lerp(t0 + (t1 - t0) * (0.28 + m * 0.44));
          this._add('box', id, x, top, z, w * 0.22, 0.02, 0.036, style.wall, rot);
        }
      };

      if (gates.includes(k)) {
        stretch(0, 0.3);
        stretch(0.7, 1);
        let base = 0;
        for (const t of [0.3, 0.7]) {
          const [x, z] = lerp(t);
          base = Math.max(base, this._footed('box', id, x, z, 0.05, 0.115, 0.065, style.tower, rot) - 0.115);
        }
        const [mx, mz] = lerp(0.5);
        this._add('box', id, mx, base + 0.075, mz, len * 0.4 + 0.05, 0.04, 0.065, style.tower, rot);
        if (culture === 'punic') {
          this._add('box', id, mx, base + 0.115, mz, len * 0.4 + 0.06, 0.012, 0.075, '#6e2c4a', rot);
        } else {
          this._add('gable', id, mx, base + 0.115, mz, len * 0.4 + 0.07, 0.035, 0.085, ROOFS[0], rot);
        }
      } else {
        stretch(0, 0.5);
        stretch(0.5, 1);
      }

      // Eck-Wachturm
      const top = this._footed('box', id, ax, az, 0.08, 0.125, 0.08, style.tower, rot);
      if (culture === 'punic') {
        for (let m = 0; m < 4; m++) {
          const ox = (m & 1 ? 0.028 : -0.028);
          const oz = (m & 2 ? 0.028 : -0.028);
          this._add('box', id, ax + ox, top, az + oz, 0.022, 0.022, 0.022, style.wall);
        }
      } else {
        this._add('pyramid', id, ax, top, az, 0.1, 0.045, 0.1, ROOFS[k % 3], rot);
      }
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
    for (let n = 0; n < count; n++) {
      const { i, a, x, z } = slots[n];
      const w = 0.072 + rand(seed, i, 7) * 0.022;
      const d = 0.052 + rand(seed, i, 11) * 0.012;
      const body = 0.075 + rand(seed, i, 13) * 0.015;
      const rot = -a + Math.PI / 2 + (rand(seed, i, 17) - 0.5) * 0.9;
      const y = this._footed('box', id, x, z, w, body, d, style.house[i % 2], rot);
      if (culture === 'punic') {
        this._add('box', id, x, y, z, w + 0.008, 0.012, d + 0.008, '#c59a62', rot);
        this._add('box', id, x, y + 0.012, z, w * 0.45, 0.028, d * 0.55, style.house[(i + 1) % 2], rot);
      } else {
        const roof = culture === 'greek' && i % 6 === 0 ? '#3d6b8e' : ROOFS[i % 3];
        this._add('gable', id, x, y, z, w + 0.014, 0.036 + rand(seed, i, 19) * 0.012, d + 0.018, roof, rot);
      }
    }
  }

  // ------------------------------------------------------------------ Umland

  /** Zone außerhalb der Mauer: Torzypressen, Haine, Felder, ggf. Gehöft. */
  _layoutCountryside(city, seed, gates) {
    const id = city.id;
    const cx = city.x;
    const cz = city.z;
    const angleOf = (k) => ((k + 0.5) / WALL_SIDES) * Math.PI * 2;
    const free = (x, z) => !this._onWater(x, z) && !this._nearRiver(x, z, 0.04) && this.roadDistance(x, z) > 0.14;

    // Paarweise Zypressen an den Haupttoren (2–4 Stück)
    const pairs = city.type === 'capital' ? 2 : 1;
    for (let p = 0; p < pairs; p++) {
      const a = angleOf(gates[0]);
      const r = 0.63 + p * 0.13;
      for (const side of [-0.085, 0.085]) {
        const x = cx + Math.cos(a) * r - Math.sin(a) * side;
        const z = cz + Math.sin(a) * r + Math.cos(a) * side;
        if (!free(x, z)) continue;
        const y = this._height(x, z);
        this._add('box', id, x, y - 0.02, z, 0.012, 0.05, 0.012, '#6b4d36');
        this._add('cone', id, x, y + 0.02, z, 0.062, 0.19, 0.062, p ? '#35703c' : '#285c32');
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
      const x = cx + Math.cos(a) * 0.86;
      const z = cz + Math.sin(a) * 0.86;
      if (!free(x, z)) continue;

      if (placed % 2 === 0) {
        for (let f = -2; f <= 2; f++) {
          const px = cx + Math.cos(a) * (0.86 + f * 0.043);
          const pz = cz + Math.sin(a) * (0.86 + f * 0.043);
          if (!free(px, pz)) continue;
          this._add('box', id, px, this._height(px, pz) - 0.03, pz, 0.028, 0.052, 0.21, CROPS[(f + 2) % 3], -a);
        }
      } else {
        for (let t = 0; t < 6; t++) {
          const r = 0.79 + (t % 2) * 0.14;
          const b = a + (Math.floor(t / 2) - 1) * 0.13;
          const px = cx + Math.cos(b) * r;
          const pz = cz + Math.sin(b) * r;
          if (!free(px, pz)) continue;
          const y = this._height(px, pz);
          this._add('box', id, px, y - 0.02, pz, 0.014, 0.055, 0.014, '#6b4d36');
          this._add('crown', id, px, y + 0.02, pz, 0.085, 0.065, 0.085, t % 3 ? '#8aa05c' : '#6c8a48', t);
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
      let y = this._footed('box', id, hx, hz, 0.09, 0.07, 0.12, '#dcc9a0', rot);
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
      const shore = this._march(s.x, s.z, lx, lz);
      if (!shore) continue;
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

  _march(x, z, dx, dz) {
    for (let t = 0; t < 3; t += 0.04) {
      // Erst deutlich über dem wippenden Wasserspiegel gilt der Boden als Ufer
      const h = this._grid.getTerrainHeight(x + dx * t, z + dz * t);
      if (h > this._grid.waterSurfaceY + 0.09) return { x: x + dx * t, z: z + dz * t };
    }
    return null;
  }

  /** Kaimauer entlang der Uferlinie mit Steg, Pollern, Amphoren, Leuchtfeuer und Schiffen. */
  _layoutQuay(h) {
    const id = h.owner;
    const waterY = this._grid.waterSurfaceY;
    const tx = -h.sz;
    const tz = h.sx;
    const points = [-0.45, 0, 0.45].map((o) => {
      const x = h.x + h.sx * 0.45 + tx * o;
      const z = h.z + h.sz * 0.45 + tz * o;
      const hit = this._march(x, z, -h.sx, -h.sz);
      // Seitliche Punkte höchstens leicht gegenüber der Mitte abwinkeln
      const depth = hit ? (hit.x - h.x) * h.sx + (hit.z - h.z) * h.sz : 0;
      const bend = Math.max(-0.14, Math.min(0.14, depth));
      return { x: h.x + tx * o + h.sx * (bend + 0.04), z: h.z + tz * o + h.sz * (bend + 0.04) };
    });
    const quayTop = waterY + 0.16;
    const low = waterY - SOCKET;
    for (let i = 0; i < 2; i++) {
      const a = points[i];
      const b = points[i + 1];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const rot = -Math.atan2(b.z - a.z, b.x - a.x);
      const mx = (a.x + b.x) / 2;
      const mz = (a.z + b.z) / 2;
      this._add('box', id, mx, low, mz, len + 0.03, quayTop - low, 0.19, i ? '#bfb6a4' : '#b0a794', rot);
      this._add('box', id, mx, quayTop, mz, len + 0.04, 0.012, 0.205, '#e6dfcd', rot);
      for (let k = 0; k < 3; k++) {
        const t = (k + 0.5) / 3;
        const x = a.x + (b.x - a.x) * t + h.sx * 0.06;
        const z = a.z + (b.z - a.z) * t + h.sz * 0.06;
        this._add('cyl', id, x, quayTop, z, 0.022, 0.035, 0.022, '#5d4129');
      }
    }

    // Holzsteg mit Pfählen
    const mid = points[1];
    const rot = -Math.atan2(h.sz, h.sx);
    this._add('box', id, mid.x + h.sx * 0.27, waterY + 0.08, mid.z + h.sz * 0.27, 0.42, 0.025, 0.09, '#8a5f36', rot);
    for (let k = 0; k < 3; k++) {
      for (const side of [-0.05, 0.05]) {
        const d = 0.16 + k * 0.15;
        const x = mid.x + h.sx * d + tx * side;
        const z = mid.z + h.sz * d + tz * side;
        this._add('cyl', id, x, low, z, 0.022, waterY + 0.125 - low, 0.022, '#5d4129');
      }
    }

    // Amphoren-Stapel
    for (let k = 0; k < 7; k++) {
      const o = -0.27 + (k % 4) * 0.05 + (k > 3 ? 0.025 : 0);
      const x = mid.x + tx * o - h.sx * (k > 3 ? 0.005 : 0.035);
      const z = mid.z + tz * o - h.sz * (k > 3 ? 0.005 : 0.035);
      this._add('crown', id, x, quayTop - 0.005, z, 0.042, 0.065, 0.042, '#c4703f');
      this._add('cyl', id, x, quayTop + 0.052, z, 0.016, 0.022, 0.016, '#a9542c');
    }

    // Kleiner Leuchtfeuer-Turm
    const end = points[2];
    this._add('cyl', id, end.x, low, end.z, 0.12, quayTop + 0.025 - low, 0.12, '#a89b84');
    this._add('cyl', id, end.x, quayTop, end.z, 0.075, 0.14, 0.075, h.punic ? '#e4ce9f' : '#f2ece0');
    this._add('cyl', id, end.x, quayTop + 0.14, end.z, 0.095, 0.018, 0.095, '#9e3b26');
    this._add('cone', id, end.x, quayTop + 0.158, end.z, 0.05, 0.065, 0.05, '#ffb627');

    // 1–2 vor Anker liegende Schiffe (ca. 0.35× Weltkarten-Größe), längs zum Steg
    const boats = h.cityId === 'syracuse' ? 1 : 2;
    for (let b = 0; b < boats; b++) {
      const side = b ? -0.17 : 0.17;
      const d = b ? 0.38 : 0.3;
      this._boat(id, mid.x + h.sx * d + tx * side, mid.z + h.sz * d + tz * side, h.sx, h.sz, h.punic, b * 2.1);
    }
  }

  _boat(id, x, z, dx, dz, punic, phase) {
    const y = this._grid.waterSurfaceY + 0.005;
    const rot = Math.atan2(dx, dz);
    const part = (type, along, lift, w, h, d, color, turn = 0) => {
      this._add(type, id, x + dx * along, y + lift, z + dz * along, w, h, d, color, rot + turn, true);
      this._parts[type][this._parts[type].length - 1].phase = phase;
    };
    part('box', 0, 0, 0.13, 0.065, 0.34, '#6e4526');
    part('pyramid', 0.205, 0, 0.092, 0.075, 0.092, '#6e4526', Math.PI / 4);
    part('box', -0.01, 0.065, 0.1, 0.012, 0.3, '#a9754a');
    part('box', -0.16, 0.065, 0.09, 0.045, 0.06, '#7a4e2c');
    part('cyl', 0.02, 0.065, 0.016, 0.21, 0.016, '#5d4129');
    part('box', 0.035, 0.12, 0.19, 0.13, 0.012, punic ? '#7e2262' : '#f4ead2');
    part('box', 0.038, 0.165, 0.192, 0.03, 0.014, punic ? '#e2b24a' : '#a52a22');
  }

  /** Karthagos Doppelhafen: rechteckiges Handelsbecken + runder Kriegshafen mit Admiralitätsinsel. */
  _layoutCothon(h) {
    const id = h.owner;
    const waterY = this._grid.waterSurfaceY;
    const low = waterY - SOCKET;
    const top = waterY + 0.1;
    const tx = -h.sz;
    const tz = h.sx;
    const rot = -Math.atan2(tz, tx);
    const at = (side, out) => [h.x + tx * side + h.sx * out, h.z + tz * side + h.sz * out];
    const wall = (side, out, w, d, color = '#d2ac74') => {
      const [x, z] = at(side, out);
      this._add('box', id, x, low, z, w, top - low, d, color, rot);
    };

    // Handelsbecken (0.62 × 0.46), Durchfahrt zum Kriegshafen
    wall(0, 0.03, 0.68, 0.09, '#c59a62');
    wall(-0.31, 0.26, 0.07, 0.46);
    wall(0.31, 0.26, 0.07, 0.46);
    wall(-0.2, 0.49, 0.27, 0.06);
    wall(0.2, 0.49, 0.27, 0.06);
    for (let i = -2; i <= 2; i++) {
      const [x, z] = at(i * 0.11, 0.02);
      this._add('box', id, x, top, z, 0.08, 0.065, 0.06, '#e4ce9f', rot);
      this._add('box', id, x, top + 0.065, z, 0.09, 0.012, 0.07, '#6e2c4a', rot);
    }

    // Runder Kriegshafen mit Säulenhalle
    const [ox, oz] = at(0, 0.94);
    const back = Math.atan2(-h.sz, -h.sx);
    const segments = 22;
    for (let i = 0; i < segments; i++) {
      const a = back + (i / segments) * Math.PI * 2;
      if (i === 0 || i === 1 || i === segments - 1) continue;
      const x = ox + Math.cos(a) * 0.43;
      const z = oz + Math.sin(a) * 0.43;
      this._add('box', id, x, low, z, 0.08, top - low, 0.13, '#d2ac74', -a);
      const px = ox + Math.cos(a) * 0.4;
      const pz = oz + Math.sin(a) * 0.4;
      this._add('cyl', id, px, top, pz, 0.022, 0.08, 0.022, '#f2e6c8');
      this._add('box', id, x, top + 0.08, z, 0.12, 0.018, 0.13, '#6e2c4a', -a);
    }
    this._add('cyl', id, ox, low, oz, 0.3, top - low, 0.3, '#c59a62');
    this._add('cyl', id, ox, top, oz, 0.14, 0.09, 0.14, '#e4ce9f');
    this._add('cyl', id, ox, top + 0.09, oz, 0.17, 0.015, 0.17, '#6e2c4a');
    this._add('dome', id, ox, top + 0.105, oz, 0.11, 0.055, 0.11, '#e2b24a');

    for (let b = 0; b < 2; b++) {
      const [x, z] = at(b ? -0.27 : 0.27, 0.94);
      this._boat(id, x, z, h.sx, h.sz, true, b * 2.6);
    }
    const [mx, mz] = at(0, 0.27);
    this._boat(id, mx, mz, tx, tz, true, 1.3);
  }

  // ------------------------------------------------------------------ Meshes

  _buildMeshes() {
    /** @type {Map<string, Array<{ mesh: THREE.InstancedMesh, index: number, matrix: THREE.Matrix4 }>>} */
    this._owners = new Map();
    this._floating = [];
    const color = new THREE.Color();

    for (const type of Object.keys(this._geometries)) {
      const list = this._parts[type];
      if (list.length === 0) continue;
      const mesh = new THREE.InstancedMesh(this._geometries[type], this._material, list.length);
      mesh.name = `CityEnsemble_${type}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // Instanzen wechseln die Sichtbarkeit -> keine veraltete Bounding-Sphere fürs Culling nutzen
      mesh.frustumCulled = false;

      for (let index = 0; index < list.length; index++) {
        const part = list[index];
        let items = this._owners.get(part.owner);
        if (!items) this._owners.set(part.owner, (items = []));
        const item = { mesh, index, matrix: part.matrix };
        items.push(item);
        if (part.float) this._floating.push({ owner: part.owner, item, phase: part.phase });
        mesh.setMatrixAt(index, this._visible.has(part.owner) ? part.matrix : this._zero);
        mesh.setColorAt(index, color.set(part.color));
      }
      this._scene.add(mesh);
      this._meshes.push(mesh);
    }
    this._parts = null;
  }
}
