// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Deterministischer Pseudo-Zufallswert [0..1] (rein optisch, unabhängig von der Simulation).
 */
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

/** Stadtgrößen: Mauerradius, Häuser-Ring und Häuseranzahl. */
const LAYOUTS = Object.freeze({
  rome: { wall: 2.05, inner: 1.42, outer: 1.82, houses: 18, core: false },
  carthage: { wall: 2.1, inner: 1.52, outer: 1.86, houses: 16, core: false },
  capital: { wall: 1.62, inner: 0.55, outer: 1.36, houses: 15, core: true },
  city: { wall: 1.45, inner: 0.5, outer: 1.2, houses: 12, core: true },
});

/**
 * Zusammenhängende Low-Poly-Stadt-Ensembles (Stadtkern, Terrakotta-Dächer, Mauerring,
 * Felder, Olivenhaine, Hafenmolen). Alle Städte teilen sich 4 InstancedMeshes (= 4 Draw-Calls);
 * die Sichtbarkeit je Stadt wird über Null-Skalierung ihrer Instanzen geschaltet.
 */
export class CityEnsembleRenderer {
  /**
   * @param {object} params
   * @param {THREE.Scene} params.scene
   * @param {import('./mapGrid.js').MapGrid} params.mapGrid
   */
  constructor({ scene, mapGrid }) {
    this._grid = mapGrid;
    this._parts = { box: [], gable: [], cone: [], crown: [] };
    /** @type {Map<string, { visible: boolean, items: Array<{ mesh: THREE.InstancedMesh, index: number, matrix: THREE.Matrix4 }> }>} */
    this._owners = new Map();
    this._dummy = new THREE.Object3D();
    this._zero = new THREE.Matrix4().makeScale(0, 0, 0);

    const cities = mapGrid.getAllCities();
    for (let i = 0; i < cities.length; i++) this._layoutCity(cities[i]);
    const ports = mapGrid.getAllPorts();
    for (let i = 0; i < ports.length; i++) {
      if (ports[i].harborStyle !== 'cothon') this._layoutMole(ports[i]);
    }
    this._buildMeshes(scene);
    this.setVisible('rome', true);
  }

  /**
   * @param {string} ownerId Stadt- oder Hafen-ID
   * @param {boolean} visible
   */
  setVisible(ownerId, visible) {
    const owner = this._owners.get(ownerId);
    if (!owner || owner.visible === visible) return;
    owner.visible = visible;
    for (let i = 0; i < owner.items.length; i++) {
      const it = owner.items[i];
      it.mesh.setMatrixAt(it.index, visible ? it.matrix : this._zero);
      it.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  _add(type, owner, x, y, z, sx, sy, sz, color, rotY = 0) {
    const d = this._dummy;
    d.position.set(x, y, z);
    d.rotation.set(0, rotY, 0);
    d.scale.set(sx, sy, sz);
    d.updateMatrix();
    this._parts[type].push({ owner, matrix: d.matrix.clone(), color });
  }

  /** Bodenhöhe oder null, falls dort Wasser bzw. ein Flusslauf liegt. */
  _ground(x, z) {
    const grid = this._grid;
    const y = grid.getTerrainHeight(x, z);
    if (y <= grid.waterSurfaceY + 0.1) return null;
    const { col, row } = grid.worldToGrid(x, z);
    return grid.hasRiverAtTile(col, row) ? null : y;
  }

  _layoutCity(city) {
    const isRome = city.id === 'rome';
    const isCarthageCity = city.id === 'carthage';
    if (!isRome && city.type !== 'capital' && city.type !== 'city') return;

    const layout = LAYOUTS[isRome ? 'rome' : isCarthageCity ? 'carthage' : city.type];
    const id = city.id;
    const seed = hashId(id);
    const punic = city.faction === 'carthage';
    const wallColor = punic ? '#d2ac74' : '#d9cbab';
    const towerColor = punic ? '#c59a62' : '#cbbb98';
    const roofColors = punic ? ['#b5713f', '#c4844a', '#a8603a'] : ['#c0563a', '#ad4730', '#cf6a44'];
    const houseColors = punic ? ['#ecd9ac', '#e2c690'] : ['#f3ead6', '#e8d6b4'];
    const cx = city.x;
    const cz = city.z;

    // Stadtmauer-Ring mit Toröffnung nach Süden und 5 Türmen
    const segments = 20;
    const segLen = (Math.PI * 2 * layout.wall) / segments + 0.04;
    for (let s = 0; s < segments; s++) {
      if (s === 5) continue;
      const ang = (s / segments) * Math.PI * 2;
      const x = cx + Math.cos(ang) * layout.wall;
      const z = cz + Math.sin(ang) * layout.wall;
      const y = this._ground(x, z);
      if (y === null) continue;
      this._add('box', id, x, y + 0.07, z, segLen, 0.42, 0.13, wallColor, Math.PI / 2 - ang);
      if (s % 4 === 0) {
        this._add('box', id, x, y + 0.19, z, 0.28, 0.66, 0.28, towerColor, -ang);
        this._add('cone', id, x, y + 0.52, z, 0.25, 0.24, 0.25, roofColors[0], Math.PI / 4 - ang);
      }
    }

    // Stadtkern: Tempelhalle + Hauptturm (trägt das Fraktions-Banner)
    if (layout.core) {
      const y = this._grid.getTerrainHeight(cx, cz);
      const big = city.type === 'capital' ? 1.12 : 1;
      this._add('box', id, cx - 0.22, y + 0.3, cz - 0.1, 0.78 * big, 0.62, 0.58 * big, '#f2ecdd');
      this._add('gable', id, cx - 0.22, y + 0.61, cz - 0.1, 0.9 * big, 0.3, 0.7 * big, roofColors[0]);
      for (let k = 0; k < 4; k++) {
        const px = cx - 0.22 + (k - 1.5) * 0.2 * big;
        this._add('box', id, px, y + 0.28, cz - 0.1 + 0.34 * big, 0.06, 0.56, 0.06, '#fffaf0');
      }
      const h = city.type === 'capital' ? 1.45 : 1.3;
      this._add('box', id, cx + 0.48, y + h / 2 - 0.1, cz + 0.32, 0.4, h, 0.4, towerColor);
      this._add('cone', id, cx + 0.48, y + h - 0.1, cz + 0.32, 0.36, 0.3, 0.36, roofColors[1], Math.PI / 4);
    }

    // Dicht gestaffelte Häuser (goldener Winkel -> gleichmäßig, ohne Rasteroptik)
    for (let i = 0; i < layout.houses; i++) {
      const ang = i * 2.39996 + rand(seed, i, 3) * 0.35;
      const radius = layout.inner + (layout.outer - layout.inner) * Math.sqrt((i + 0.5) / layout.houses);
      const x = cx + Math.cos(ang) * radius;
      const z = cz + Math.sin(ang) * radius;
      // Freiraum um den Hauptturm
      if (layout.core && Math.hypot(x - cx - 0.48, z - cz - 0.32) < 0.36) continue;
      const y = this._ground(x, z);
      if (y === null) continue;
      const w = 0.27 + rand(seed, i, 5) * 0.15;
      const depth = 0.2 + rand(seed, i, 7) * 0.08;
      const h = 0.22 + rand(seed, i, 11) * 0.16;
      const rot = -ang + Math.PI / 2 + (rand(seed, i, 13) - 0.5) * 0.5;
      this._add('box', id, x, y + h / 2 - 0.05, z, w, h + 0.1, depth, houseColors[i % 2], rot);
      this._add('gable', id, x, y + h - 0.01, z, w + 0.06, 0.15, depth + 0.07, roofColors[i % 3], rot);
    }

    this._layoutCountryside(id, seed, cx, cz, layout.wall);
  }

  /** Feld-Parzellen und Olivenhaine vor den Mauern. */
  _layoutCountryside(id, seed, cx, cz, wall) {
    const crops = ['#d9b650', '#c99a3e', '#8fae3f', '#a4803f'];
    const start = rand(seed, 1, 17) * Math.PI * 2;

    for (let p = 0; p < 6; p++) {
      const ang = start + (p / 6) * Math.PI * 2;
      const radius = wall + 0.62 + rand(seed, p, 19) * 0.25;
      const px = cx + Math.cos(ang) * radius;
      const pz = cz + Math.sin(ang) * radius;
      if (this._ground(px, pz) === null) continue;

      if (p % 2 === 0) {
        const rot = -ang;
        const color = crops[(p / 2 + Math.abs(seed)) % crops.length];
        for (let f = -2; f <= 2; f++) {
          const x = px + Math.cos(ang) * f * 0.14;
          const z = pz + Math.sin(ang) * f * 0.14;
          const y = this._ground(x, z);
          if (y === null) continue;
          this._add('box', id, x, y + 0.02, z, 0.09, 0.09, 0.82, color, rot);
        }
      } else {
        for (let t = 0; t < 7; t++) {
          const x = px + ((t % 3) - 1) * 0.3 + (rand(seed, p * 10 + t, 23) - 0.5) * 0.14;
          const z = pz + (Math.floor(t / 3) - 1) * 0.3 + (rand(seed, p * 10 + t, 29) - 0.5) * 0.14;
          const y = this._ground(x, z);
          if (y === null) continue;
          const s = 0.8 + rand(seed, p * 10 + t, 31) * 0.4;
          this._add('box', id, x, y + 0.07, z, 0.05, 0.18, 0.05, '#6b4d36');
          this._add('crown', id, x, y + 0.23 * s, z, 0.15 * s, 0.12 * s, 0.15 * s, t % 2 ? '#7f9a55' : '#6c8a48', t);
        }
      }
    }
  }

  /** Gebogene Steinmole auf der Seeseite eines Hafens (nur auf Wasser-Positionen). */
  _layoutMole(port) {
    const grid = this._grid;
    const waterY = grid.waterSurfaceY;
    const isWater = (x, z) => grid.getTerrainHeight(x, z) <= waterY + 0.02;

    let lx = 0;
    let lz = 0;
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2;
      if (!isWater(port.x + Math.cos(ang) * 1.3, port.z + Math.sin(ang) * 1.3)) {
        lx += Math.cos(ang);
        lz += Math.sin(ang);
      }
    }
    const sea = Math.atan2(-lz, -lx);

    for (let i = 0; i <= 14; i++) {
      const ang = sea - 1.15 + (i / 14) * 2.0;
      const x = port.x + Math.cos(ang) * 1.3;
      const z = port.z + Math.sin(ang) * 1.3;
      if (!isWater(x, z)) continue;
      this._add('box', port.id, x, waterY + 0.04, z, 0.2, 0.26, 0.26, i % 2 ? '#b7aa94' : '#a89b84', -ang);
      if (i === 14) {
        this._add('box', port.id, x, waterY + 0.33, z, 0.14, 0.4, 0.14, '#efe6d2', -ang);
        this._add('cone', port.id, x, waterY + 0.52, z, 0.13, 0.16, 0.13, '#c0563a');
      }
    }
  }

  _buildMeshes(scene) {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const cone = new THREE.ConeGeometry(1, 1, 4);
    cone.translate(0, 0.5, 0);
    const geometries = {
      box,
      gable: createGableGeometry(),
      cone,
      crown: new THREE.IcosahedronGeometry(1, 0),
    };
    const material = new THREE.MeshStandardMaterial({
      flatShading: true,
      roughness: 0.78,
      side: THREE.DoubleSide,
    });
    const color = new THREE.Color();

    for (const type of Object.keys(geometries)) {
      const list = this._parts[type];
      if (list.length === 0) continue;
      const mesh = new THREE.InstancedMesh(geometries[type], material, list.length);
      mesh.name = `CityEnsemble_${type}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // Instanzen wechseln die Sichtbarkeit -> keine veraltete Bounding-Sphere fürs Culling nutzen
      mesh.frustumCulled = false;

      for (let index = 0; index < list.length; index++) {
        const part = list[index];
        let owner = this._owners.get(part.owner);
        if (!owner) {
          owner = { visible: false, items: [] };
          this._owners.set(part.owner, owner);
        }
        owner.items.push({ mesh, index, matrix: part.matrix });
        mesh.setMatrixAt(index, this._zero);
        mesh.setColorAt(index, color.set(part.color));
      }
      scene.add(mesh);
    }
    this._parts = { box: [], gable: [], cone: [], crown: [] };
  }
}
