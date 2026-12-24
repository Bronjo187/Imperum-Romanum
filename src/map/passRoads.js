// @ts-check

/**
 * Passwege durch die Alpen mit kleinen Passstationen und Meilensteinen (reine Darstellung).
 * Alles zusammen sind das zwei Draw-Calls: die Wege als Band auf dem Gelände und die Bauten.
 */

import * as THREE from '../../vendor/three/three.module.min.js';

const HALF_WIDTH = 0.17;
/** Querschnitt: dunkler Rand, helle Fahrspur, Mitte etwas bewachsen. */
const LANES = [[-1, '#6b5a40'], [-0.66, '#a98f66'], [0, '#96825c'], [0.66, '#a98f66'], [1, '#6b5a40']];

/** @param {Array<Array<[number, number]>>} roads @param {(x: number, z: number) => number} height */
function roadGeometry(roads, height) {
  const positions = [];
  const colors = [];
  const index = [];
  const color = new THREE.Color();
  for (const road of roads) {
    const first = positions.length / 3;
    road.forEach(([x, z], n) => {
      const [ax, az] = road[Math.max(0, n - 1)];
      const [bx, bz] = road[Math.min(road.length - 1, n + 1)];
      const len = Math.hypot(bx - ax, bz - az) || 1;
      const nx = -(bz - az) / len;
      const nz = (bx - ax) / len;
      // An den Enden schmal auslaufen
      const width = HALF_WIDTH * Math.min(1, 0.25 + Math.min(n, road.length - 1 - n) / 8);
      for (const [side, tone] of LANES) {
        const px = x + nx * side * width;
        const pz = z + nz * side * width;
        positions.push(px, height(px, pz) + 0.035, pz);
        color.set(tone).offsetHSL(0, 0, ((n * 7 + Math.round(side * 3)) % 5) * 0.006);
        colors.push(color.r, color.g, color.b);
      }
    });
    for (let n = 0; n < road.length - 1; n++) {
      for (let k = 0; k < LANES.length - 1; k++) {
        const a = first + n * LANES.length + k;
        const b = a + LANES.length;
        index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Steinhaus mit flachem Ziegeldach je Passhöhe, Meilensteine am Wegrand. */
function stationGeometry(roads, height) {
  const positions = [];
  const colors = [];
  const color = new THREE.Color();
  const matrix = new THREE.Matrix4();
  const add = (geometry, tone, x, y, z, angle) => {
    const part = geometry.toNonIndexed();
    part.applyMatrix4(matrix.makeRotationY(angle).setPosition(x, y, z));
    color.set(tone);
    const p = part.attributes.position.array;
    for (let i = 0; i < p.length; i += 3) {
      positions.push(p[i], p[i + 1], p[i + 2]);
      colors.push(color.r, color.g, color.b);
    }
    geometry.dispose();
    part.dispose();
  };
  // Satteldach als dreiseitiges Prisma, First entlang x
  const roof = (w, h, d) =>
    new THREE.CylinderGeometry(1, 1, 1, 3).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2)
      .scale(w, h / 1.5, d / 1.732).translate(0, h / 3, 0);

  for (const road of roads) {
    // Höchster Wegpunkt = Passhöhe
    let top = 1;
    for (let n = 1; n < road.length - 1; n++) {
      if (height(...road[n]) > height(...road[top])) top = n;
    }
    const beside = (n, offset) => {
      const [x, z] = road[n];
      const [bx, bz] = road[n + 1];
      const len = Math.hypot(bx - x, bz - z) || 1;
      return [x - ((bz - z) / len) * offset, z + ((bx - x) / len) * offset, Math.atan2(-(bz - z), bx - x)];
    };
    const [hx, hz, angle] = beside(top, 0.5);
    const hy = height(hx, hz) - 0.04;
    add(new THREE.BoxGeometry(0.36, 0.2, 0.24).translate(0, 0.1, 0), '#8f877a', hx, hy, hz, angle);
    add(roof(0.4, 0.13, 0.3), '#8a5540', hx, hy + 0.2, hz, angle);
    add(new THREE.BoxGeometry(0.07, 0.12, 0.02).translate(0, 0.06, 0.125), '#3d3228', hx, hy, hz, angle);
    for (let n = 6; n < road.length - 3; n += 14) {
      const [x, z] = beside(n, HALF_WIDTH + 0.07);
      add(new THREE.CylinderGeometry(0.03, 0.038, 0.13, 7).translate(0, 0.065, 0), '#b3ab9a', x, height(x, z) - 0.015, z, 0);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * @param {Array<Array<[number, number]>>} roads Wege in Weltkoordinaten
 * @param {(x: number, z: number) => number} height sichtbare Geländehöhe
 * @returns {THREE.Mesh[]}
 */
export function createPassRoads(roads, height) {
  const road = new THREE.Mesh(
    roadGeometry(roads, height),
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  road.name = 'PassRoads';
  road.receiveShadow = true;
  const stations = new THREE.Mesh(
    stationGeometry(roads, height),
    new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.88 })
  );
  stations.name = 'PassStations';
  stations.castShadow = true;
  stations.receiveShadow = true;
  return [road, stations];
}
