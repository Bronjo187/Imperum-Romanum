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

const fract = (v) => v - Math.floor(v);
/** Fester Zufallswert 0..1 je Stelle. */
const chance = (n, k) => fract(Math.sin(n * 12.9898 + k * 78.233) * 43758.5453);
const ROCK_TONES = ['#746d63', '#625c54', '#857b6c'];

/** Einzelne Felsen und kleine Gruppen neben den Wegen, weit genug weg für Truppen auf dem Weg. */
function scatterRocks(roads, height, add) {
  const clear = (x, z) => roads.every((road) => road.every(([px, pz]) => (px - x) ** 2 + (pz - z) ** 2 > 0.25));
  roads.forEach((road, r) => {
    for (let n = 4; n < road.length - 4; n += 3) {
      const seed = r * 1000 + n;
      if (chance(seed, 1) > 0.7) continue;
      const [x, z] = road[n];
      const [bx, bz] = road[n + 1];
      const len = Math.hypot(bx - x, bz - z) || 1;
      const offset = (chance(seed, 2) < 0.5 ? -1 : 1) * (0.6 + chance(seed, 3) ** 1.5 * 1.8);
      const cx = x - ((bz - z) / len) * offset;
      const cz = z + ((bx - x) / len) * offset;
      // Die flachen Enden außerhalb des Gebirges bleiben frei
      if (height(cx, cz) < 1.7) continue;
      const count = chance(seed, 4) < 0.3 ? 3 : 1;
      for (let i = 0; i < count; i++) {
        const size = (i === 0 ? 0.1 + chance(seed, 5) ** 2 * 0.16 : 0.05 + chance(seed, 6 + i) * 0.05);
        const px = cx + (i === 0 ? 0 : (chance(seed, 8 + i) - 0.5) * 0.55);
        const pz = cz + (i === 0 ? 0 : (chance(seed, 11 + i) - 0.5) * 0.55);
        if (!clear(px, pz)) continue;
        const rock = new THREE.DodecahedronGeometry(size)
          .scale(1.25, 0.55 + chance(seed, 14 + i) * 0.55, 0.9)
          .rotateX((chance(seed, 17 + i) - 0.5) * 0.6)
          .rotateZ((chance(seed, 20 + i) - 0.5) * 0.6);
        // Tief eingesunken, damit am Hang nichts schwebt
        add(rock, ROCK_TONES[(seed + i) % 3], px, height(px, pz) + size * 0.1, pz, chance(seed, 23 + i) * Math.PI);
      }
    }
  });
}

/** Weiter draußen: Felsnasen auf den Kuppen, damit die Flanken nicht wie Wiese wirken. */
function scatterOutcrops(roads, height, add) {
  const clear = (x, z) => roads.every((road) => road.every(([px, pz]) => (px - x) ** 2 + (pz - z) ** 2 > 2.2));
  roads.forEach((road, r) => {
    for (let n = 14; n < road.length - 14; n += 3) {
      const seed = r * 1000 + n + 500;
      const [x, z] = road[n];
      const [bx, bz] = road[n + 1];
      const len = Math.hypot(bx - x, bz - z) || 1;
      const offset = (chance(seed, 2) < 0.5 ? -1 : 1) * (1.8 + chance(seed, 3) * 5.4);
      const cx = x - ((bz - z) / len) * offset;
      const cz = z + ((bx - x) / len) * offset;
      const y = height(cx, cz);
      // Nur im Gebirge und unter dem Schnee, bevorzugt auf Buckeln
      const around = (height(cx + 0.6, cz) + height(cx - 0.6, cz) + height(cx, cz + 0.6) + height(cx, cz - 0.6)) / 4;
      if (y < 1.8 || y > 4.2 || y < around + 0.03 || !clear(cx, cz)) continue;
      for (let i = 0; i < 3; i++) {
        const size = i === 0 ? 0.09 + chance(seed, 5) * 0.11 : 0.04 + chance(seed, 6 + i) * 0.05;
        const px = cx + (i === 0 ? 0 : (chance(seed, 8 + i) - 0.5) * 0.9);
        const pz = cz + (i === 0 ? 0 : (chance(seed, 11 + i) - 0.5) * 0.9);
        const rock = new THREE.DodecahedronGeometry(size)
          .scale(1.4, 0.6 + chance(seed, 14 + i) * 0.7, 0.85)
          .rotateZ((chance(seed, 20 + i) - 0.5) * 0.7);
        add(rock, ROCK_TONES[(seed + i) % 3], px, height(px, pz) - size * 0.15, pz, chance(seed, 23 + i) * Math.PI);
      }
    }
  });
}

/** Steinhaus mit flachem Ziegeldach je Passhöhe, Meilensteine am Wegrand, Felsen an den Hängen. */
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
    // Auf der höchsten Ecke aufsetzen, damit die Böschung das Haus nicht schluckt; Sockel nach unten
    let hy = height(hx, hz);
    for (const [u, v] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
      const dx = u * 0.18 * Math.cos(angle) + v * 0.12 * Math.sin(angle);
      const dz = v * 0.12 * Math.cos(angle) - u * 0.18 * Math.sin(angle);
      hy = Math.max(hy, height(hx + dx, hz + dz));
    }
    hy -= 0.04;
    add(new THREE.BoxGeometry(0.36, 0.7, 0.24).translate(0, -0.15, 0), '#8f877a', hx, hy, hz, angle);
    add(roof(0.4, 0.13, 0.3), '#8a5540', hx, hy + 0.2, hz, angle);
    add(new THREE.BoxGeometry(0.07, 0.12, 0.02).translate(0, 0.06, 0.125), '#3d3228', hx, hy, hz, angle);
    for (let n = 6; n < road.length - 3; n += 14) {
      const [x, z] = beside(n, HALF_WIDTH + 0.07);
      add(new THREE.CylinderGeometry(0.03, 0.038, 0.13, 7).translate(0, 0.065, 0), '#b3ab9a', x, height(x, z) - 0.015, z, 0);
    }
  }
  scatterRocks(roads, height, add);
  scatterOutcrops(roads, height, add);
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
