// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { TERRAIN_ID } from './terrainTypes.js';

/** Unterkante der Erdwand. */
const WALL_BOTTOM = -3.1;

const seeded = (a, b) => {
  const n = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return n - Math.floor(n);
};

/**
 * Schließt die Kartenkanten dort, wo Land liegt, mit Erd-, Kalkstein- und Basaltschichten.
 * Reine Meeresabschnitte bleiben offen.
 *
 * @param {import('./mapGrid.js').MapGrid} grid
 * @returns {THREE.Mesh}
 */
export function createDioramaWall(grid) {
  const { cols, rows, halfWidth: halfW, halfHeight: halfH, waterSurfaceY: waterY } = grid;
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
    const x = -halfW + vx * grid.cellSize;
    const z = -halfH + vz * grid.cellSize;
    const raw = grid.getVertexElevation(vx, vz);
    const cell = grid.index(Math.min(cols - 1, vx), Math.min(rows - 1, vz));
    const sea = raw <= waterY;
    const top = sea ? waterY : raw;
    const soil = Math.max(-1.6, Math.min(top - 0.55, -0.15 + Math.sin(along * 0.19) * 0.12));
    const lime = -2.2 + Math.sin(along * 0.11) * 0.2 + Math.sin(along * 0.37 + 2) * 0.08;
    const shade = 0.94 + seeded(vx, vz) * 0.12;
    const earth = grid.isNorthAfrica[cell] ? cSoilDesert : grid.terrain[cell] === TERRAIN_ID.MOUNTAIN ? cStone : cSoil;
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
