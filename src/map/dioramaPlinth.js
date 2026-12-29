// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { TERRAIN_ID } from './terrainTypes.js';
import { applySurfaceShading } from './surfaceShading.js';

/**
 * Römischer Kartentisch: profilierter Walnussrahmen mit Marmor-Einlage, Messingbeschlägen und
 * Himmelsrichtungs-Plaketten. Der Rahmen fasst das Meer wie eine Wanne; nur höher liegendes Land
 * zeigt darüber seine Erdkante.
 */

/** Unterkante der Erdwand (im Rahmen verborgen). */
const WALL_BOTTOM = -3.1;

/** Oberseite des Rahmens: über Flut (0.175) und Pergament-Ebene (0.39), so bleibt das Wasser seitlich unsichtbar. */
const LEDGE_Y = 0.4;

/** Rahmenprofil [Abstand nach außen, Höhe]; Punkte doppelt nutzen weiche Übergänge. */
const WOOD_PROFILE = [
  [-0.05, -0.2], [-0.05, 0.36], [0.02, 0.4], [2.95, 0.4], [3.18, 0.36], [3.34, 0.24], [3.4, 0.06], [3.36, -0.12],
  [3.12, -0.22], [2.98, -0.36], [2.98, -1.9], [3.0, -2.08], [3.2, -2.18], [3.52, -2.3], [3.72, -2.5],
  [3.78, -2.76], [3.78, -3.16], [3.66, -3.34], [3.4, -3.4],
];

/**
 * Zieht ein Profil als Band um das Kartenrechteck (Gehrung an den Ecken).
 * `reach` > 0 begrenzt auf Winkelstücke dieser Schenkellänge an den vier Ecken.
 */
function sweep(out, halfW, halfH, profile, reach = 0) {
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let side = 0; side < 4; side++) {
    const a = corners[side];
    const b = corners[(side + 1) % 4];
    const alongX = a[1] === b[1];
    const length = 2 * (alongX ? halfW : halfH);
    const spans = reach > 0 ? [[0, reach], [1, reach]] : [[-1, 0]];
    for (const [end] of spans) {
      const base = out.positions.length / 3;
      for (const [o, y] of profile) {
        const pa = [a[0] * (halfW + o), y, a[1] * (halfH + o)];
        const pb = [b[0] * (halfW + o), y, b[1] * (halfH + o)];
        let p0 = pa;
        let p1 = pb;
        if (end === 0) p1 = pa.map((v, k) => v + (pb[k] - v) * (reach / length));
        if (end === 1) p0 = pb.map((v, k) => v + (pa[k] - v) * (reach / length));
        out.positions.push(...p0, ...p1);
        // Texturkoordinaten: längs der Kante, quer über das Profil
        const u0 = alongX ? p0[0] : p0[2];
        const u1 = alongX ? p1[0] : p1[2];
        out.uvs.push(u0 / 12, o / 3, u1 / 12, o / 3);
      }
      for (let i = 0; i < profile.length - 1; i++) {
        const k = base + i * 2;
        out.indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
  }
}

function toGeometry({ positions, uvs, indices }) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const emptyMesh = () => ({ positions: [], uvs: [], indices: [] });

/** Cremefarbener Marmor mit weichen, deterministischen Adern. */
function createMarbleTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#9d917d';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  let seed = 4127;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  ctx.lineCap = 'round';
  for (let i = 0; i < 46; i++) {
    let x = rand() * 1024;
    let y = rand() * 256;
    ctx.strokeStyle = i % 3 ? 'rgba(86,74,60,0.32)' : 'rgba(214,206,188,0.34)';
    ctx.lineWidth = 0.8 + rand() * rand() * 7;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 4; k++) {
      const cx = x + 30 + rand() * 60;
      const cy = y + (rand() - 0.5) * 80;
      x = cx + 30 + rand() * 60;
      y = cy + (rand() - 0.5) * 50;
      ctx.quadraticCurveTo(cx, cy, x, y);
    }
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

const PLAQUES = ['SEPTENTRIO', 'MERIDIES', 'ORIENS', 'OCCIDENS'];

/** Alle vier gravierten Messingschilder in einer Textur. */
function createPlaqueTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 160 * PLAQUES.length;
  const ctx = canvas.getContext('2d');
  PLAQUES.forEach((text, i) => {
    const y = i * 160;
    const gradient = ctx.createLinearGradient(0, y, 0, y + 160);
    gradient.addColorStop(0, '#c7a35c');
    gradient.addColorStop(0.5, '#a88443');
    gradient.addColorStop(1, '#8d6b33');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.roundRect(6, y + 8, 1012, 144, 36);
    ctx.fill();
    ctx.strokeStyle = '#4c3716';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.roundRect(22, y + 24, 980, 112, 24);
    ctx.stroke();
    ctx.font = '700 80px "Cinzel", "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.letterSpacing = '12px';
    // Lichtkante unter der Gravur
    ctx.fillStyle = 'rgba(255,234,180,0.55)';
    ctx.fillText(text, 512, y + 86);
    ctx.fillStyle = '#35250e';
    ctx.fillText(text, 512, y + 83);
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Vier Plaketten als eine Geometrie; Nord/Süd nordrichtig, Ost/West entlang der Kante lesbar. */
function createPlaqueGeometry(halfW, halfH) {
  const out = emptyMesh();
  // Seitenverhältnis der Textur; bleibt zwischen den Messingleisten (0.66 bis 2.34)
  const w = 5.12;
  const d = 0.8;
  const offset = 1.5;
  const places = [
    [0, -(halfH + offset), 0],
    [0, halfH + offset, 0],
    [halfW + offset, 0, -Math.PI / 2],
    [-(halfW + offset), 0, Math.PI / 2],
  ];
  places.forEach(([x, z, rot], i) => {
    const base = out.positions.length / 3;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const v1 = 1 - i / PLAQUES.length;
    const v0 = v1 - 1 / PLAQUES.length;
    for (const [lx, lz, u, v] of [[-w, -d, 0, v1], [w, -d, 1, v1], [-w, d, 0, v0], [w, d, 1, v0]]) {
      out.positions.push(x + lx * cos + lz * sin, LEDGE_Y + 0.05, z - lx * sin + lz * cos);
      out.uvs.push(u, v);
    }
    out.indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  });
  return toGeometry(out);
}

/**
 * @param {object} params
 * @param {import('./mapGrid.js').MapGrid} params.grid
 * @param {import('./pbrTextureFactory.js').PbrSet} params.walnut
 * @param {import('./pbrTextureFactory.js').PbrSet} params.brass
 * @returns {THREE.Group} Rahmen (4 Draw-Calls)
 */
export function createDioramaFrame({ grid, walnut, brass }) {
  const halfW = grid.worldWidth / 2;
  const halfH = grid.worldHeight / 2;
  const group = new THREE.Group();
  group.position.set(grid.centerX, 0, grid.centerZ);
  group.name = 'DioramaFrame';
  const add = (geometry, material) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  const wood = emptyMesh();
  sweep(wood, halfW, halfH, WOOD_PROFILE);
  const woodMat = new THREE.MeshStandardMaterial({ color: '#523725', roughness: 0.46, side: THREE.DoubleSide });
  applySurfaceShading(woodMat, { set: walnut, scale: 0.16, normalStrength: 0.35 });
  add(toGeometry(wood), woodMat);

  const marble = emptyMesh();
  sweep(marble, halfW, halfH, [[0.62, LEDGE_Y + 0.015], [2.38, LEDGE_Y + 0.015]]);
  add(
    toGeometry(marble),
    new THREE.MeshStandardMaterial({ map: createMarbleTexture(), roughness: 0.34, side: THREE.DoubleSide })
  );

  const metal = emptyMesh();
  // Zierleisten beiderseits des Marmors und am unteren Wulst
  const fillet = (o) => [[o, LEDGE_Y + 0.01], [o + 0.08, LEDGE_Y + 0.05], [o + 0.16, LEDGE_Y + 0.05], [o + 0.24, LEDGE_Y + 0.01]];
  sweep(metal, halfW, halfH, fillet(0.42));
  sweep(metal, halfW, halfH, fillet(2.34));
  sweep(metal, halfW, halfH, [[3.79, -2.84], [3.84, -2.9], [3.84, -3.02], [3.79, -3.08]]);
  // Eckbeschläge: deckende Winkel auf dem Sims und um das Profil
  const corner = WOOD_PROFILE.slice(3).map(([o, y]) => [o + 0.06, y + 0.03]);
  sweep(metal, halfW, halfH, [[0.2, LEDGE_Y + 0.02], [0.3, LEDGE_Y + 0.08], ...corner], 4.2);
  const metalMat = new THREE.MeshStandardMaterial({
    color: '#b08a48',
    roughness: 0.36,
    metalness: 0.8,
    side: THREE.DoubleSide,
  });
  applySurfaceShading(metalMat, { set: brass, scale: 0.4, normalStrength: 0.25 });
  add(toGeometry(metal), metalMat);

  add(
    createPlaqueGeometry(halfW, halfH),
    new THREE.MeshStandardMaterial({
      map: createPlaqueTexture(),
      transparent: true,
      alphaTest: 0.5,
      roughness: 0.4,
      metalness: 0.35,
    })
  );
  return group;
}

const seeded = (a, b) => {
  const n = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return n - Math.floor(n);
};

/**
 * Schließt die Kartenkanten dort, wo Land liegt, mit Erd-, Kalkstein- und Basaltschichten.
 * Reine Meeresabschnitte bleiben offen, sie liegen vollständig hinter dem Rahmen.
 *
 * @param {import('./mapGrid.js').MapGrid} grid
 * @returns {THREE.Mesh}
 */
export function createDioramaWall(grid) {
  const { cols, rows, originX, originZ, waterSurfaceY: waterY } = grid;
  const positions = [];
  const colors = [];

  const palette = (hex) => new THREE.Color(hex);
  const cSoil = palette('#6e5238');
  const cSoilDesert = palette('#b98a55');
  const cStone = palette('#857a68');
  const cLime = palette('#b3a488');
  const cLimeLow = palette('#8f8069');
  const cBasalt = palette('#47413d');
  const cBasaltLow = palette('#2b2624');
  const tmp = new THREE.Color();

  /** Spalte aus 3 Bändern an einem Kantenvertex: [oben, …, unten] mit zugehörigen Farben. */
  const column = (vx, vz, along) => {
    const x = -originX + vx * grid.cellSize;
    const z = -originZ + vz * grid.cellSize;
    const raw = grid.getVertexElevation(vx, vz);
    const cell = grid.index(Math.min(cols - 1, vx), Math.min(rows - 1, vz));
    const sea = raw <= waterY;
    const top = sea ? waterY : raw;
    const soil = Math.max(-1.6, Math.min(top - 0.55, -0.15 + Math.sin(along * 0.19) * 0.12));
    const lime = -2.2 + Math.sin(along * 0.11) * 0.2 + Math.sin(along * 0.37 + 2) * 0.08;
    const shade = 0.94 + seeded(vx, vz) * 0.12;
    const earth = grid.isNorthAfrica[cell] ? cSoilDesert : grid.reliefTerrain[cell] === TERRAIN_ID.MOUNTAIN ? cStone : cSoil;
    return {
      x,
      z,
      sea,
      bands: [
        [top, soil, earth, earth],
        [soil, lime, cLime, cLimeLow],
        [lime, WALL_BOTTOM, cBasalt, cBasaltLow],
      ],
      shade,
    };
  };

  const vertex = (col, y, color, shade) => {
    positions.push(col.x, y, col.z);
    tmp.copy(color).multiplyScalar(shade);
    colors.push(tmp.r, tmp.g, tmp.b);
  };

  let along = 0;
  const segment = (ax, az, bx, bz) => {
    const a = column(ax, az, along);
    along += grid.cellSize;
    const b = column(bx, bz, along);
    if (a.sea && b.sea) return;
    for (let i = 0; i < a.bands.length; i++) {
      const [aTop, aBot, aHi, aLo] = a.bands[i];
      const [bTop, bBot, bHi, bLo] = b.bands[i];
      // Dreiecke CCW von außen (a links, b rechts)
      vertex(a, aTop, aHi, a.shade);
      vertex(a, aBot, aLo, a.shade);
      vertex(b, bBot, bLo, b.shade);
      vertex(a, aTop, aHi, a.shade);
      vertex(b, bBot, bLo, b.shade);
      vertex(b, bTop, bHi, b.shade);
    }
  };

  for (let ix = 0; ix < cols; ix++) segment(ix, rows, ix + 1, rows); // Süd
  for (let iz = rows; iz > 0; iz--) segment(cols, iz, cols, iz - 1); // Ost
  for (let ix = cols; ix > 0; ix--) segment(ix, 0, ix - 1, 0); // Nord
  for (let iz = 0; iz < rows; iz++) segment(0, iz, 0, iz + 1); // West

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  mesh.name = 'DioramaGeologicalSkirts';
  return mesh;
}
