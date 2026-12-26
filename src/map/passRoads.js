// @ts-check

/**
 * Passwege durch die Alpen mit kleinen Passstationen und Meilensteinen (reine Darstellung).
 * Alles zusammen sind das zwei Draw-Calls: die Wege als Band auf dem Gelände und die Bauten.
 */

import * as THREE from '../../vendor/three/three.module.min.js';
import { rockGeometry } from './rockModels.js';

const HALF_WIDTH = 0.16;
/**
 * Querschnitt [Lage, Farbe, Deckung]: ausfransende Erdränder, Schotter, zwei ausgefahrene Spuren,
 * in der Mitte etwas Bewuchs.
 */
const LANES = [
  [-1.45, '#77704a', 0], [-1, '#8d7c5a', 0.8], [-0.72, '#a59270', 1], [-0.45, '#98845f', 1],
  [-0.2, '#a5916c', 1], [0, '#9e8d67', 1],
  [0.2, '#a5916c', 1], [0.45, '#98845f', 1], [0.72, '#a59270', 1], [1, '#8d7c5a', 0.8], [1.45, '#77704a', 0],
];
/** Zwischenschritte je Wegstück, damit die Kurven rund statt eckig wirken. */
const ROUND = 3;

/** Ruhiges Auf und Ab (-1..1) entlang des Wegs, ohne sichtbare Wiederholung. */
const wobble = (s, seed) => (Math.sin(s * 2.3 + seed) + Math.sin(s * 5.1 + seed * 2.7) * 0.5) / 1.5;

/** Catmull-Rom zwischen den Wegpunkten; `f` ist die Stelle als Bruchzahl der Punktnummer. */
function roundRoad(road) {
  const out = [];
  for (let i = 0; i < road.length - 1; i++) {
    const p0 = road[Math.max(0, i - 1)];
    const p1 = road[i];
    const p2 = road[i + 1];
    const p3 = road[Math.min(road.length - 1, i + 2)];
    for (let k = 0; k < ROUND; k++) {
      const t = k / ROUND;
      const at = (a) =>
        0.5 * (2 * p1[a] + (p2[a] - p0[a]) * t + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t * t
          + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * t * t * t);
      out.push({ x: at(0), z: at(1), f: i + t });
    }
  }
  const [x, z] = road[road.length - 1];
  out.push({ x, z, f: road.length - 1 });
  return out;
}

/**
 * Stellen, an denen ein Weg über Wasser führt: je Brücke die Wegpunkte von Ufer zu Ufer und die
 * Fahrbahnhöhe (leicht gewölbt zwischen beiden Ufern).
 */
function bridgeSpans(road, height, wet) {
  const spans = [];
  for (let n = 0; n < road.length; n++) {
    if (!wet(...road[n])) continue;
    let end = n;
    while (end + 1 < road.length && wet(...road[end + 1])) end++;
    const from = Math.max(0, n - 2);
    const to = Math.min(road.length - 1, end + 2);
    const a = height(...road[from]);
    const b = height(...road[to]);
    const deck = [];
    for (let i = from; i <= to; i++) {
      const u = (i - from) / (to - from || 1);
      deck.push(a + (b - a) * u + Math.sin(Math.PI * u) * 0.09);
    }
    spans.push({ from, to, deck });
    n = to;
  }
  return spans;
}

/** Weg auf den Brückenstücken gerade ziehen (nur das Bild). */
function straighten(road, wet) {
  const line = road.map(([x, z]) => /** @type {[number, number]} */ ([x, z]));
  for (const { from, to } of bridgeSpans(road, () => 0, wet)) {
    for (let n = from + 1; n < to; n++) {
      const u = (n - from) / (to - from);
      line[n] = [
        road[from][0] + (road[to][0] - road[from][0]) * u,
        road[from][1] + (road[to][1] - road[from][1]) * u,
      ];
    }
  }
  return line;
}

/** @param {Array<Array<[number, number]>>} roads @param {(x: number, z: number) => number} height */
function roadGeometry(roads, height, wet) {
  const positions = [];
  const colors = [];
  const index = [];
  const color = new THREE.Color();
  roads.forEach((road, r) => {
    const first = positions.length / 3;
    const spans = bridgeSpans(road, height, wet);
    const line = roundRoad(road);
    let along = 0;
    line.forEach(({ x, z, f }, n) => {
      const prev = line[Math.max(0, n - 1)];
      const next = line[Math.min(line.length - 1, n + 1)];
      along += Math.hypot(x - prev.x, z - prev.z);
      const len = Math.hypot(next.x - prev.x, next.z - prev.z) || 1;
      const nx = -(next.z - prev.z) / len;
      const nz = (next.x - prev.x) / len;
      const span = spans.find((s) => f >= s.from && f <= s.to);
      let deck = 0;
      if (span) {
        const i = Math.min(span.deck.length - 2, Math.floor(f - span.from));
        deck = span.deck[i] + (span.deck[i + 1] - span.deck[i]) * (f - span.from - i);
      }
      // An den Enden schmal auslaufen, unterwegs ungleich breit
      const taper = Math.min(1, 0.25 + Math.min(n, line.length - 1 - n) / (8 * ROUND));
      const width = HALF_WIDTH * taper * (span ? 1 : 1 + wobble(along, r * 3) * 0.16);
      const shade = wobble(along * 0.55, r * 5 + 1) * 0.035;
      for (const [side, tone, cover] of LANES) {
        // Auf der Brücke endet der Weg an der Brüstung
        const offset = span ? Math.max(-1, Math.min(1, side)) : side;
        const px = x + nx * offset * width;
        const pz = z + nz * offset * width;
        positions.push(px, (span ? deck + 0.01 : height(px, pz)) + 0.035, pz);
        color.set(tone).offsetHSL(0, 0, shade);
        colors.push(color.r, color.g, color.b, span ? 1 : cover);
      }
    });
    for (let n = 0; n < line.length - 1; n++) {
      for (let k = 0; k < LANES.length - 1; k++) {
        const a = first + n * LANES.length + k;
        const b = a + LANES.length;
        index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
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
        // Blender-Fels, sobald geladen (Radius auf die gewünschte Größe gebracht)
        let rock = rockGeometry(`block${(seed + i) % 4}~lo`);
        if (rock) {
          rock.computeBoundingSphere();
          const fit = size / rock.boundingSphere.radius;
          rock.scale(fit, fit, fit);
        } else {
          rock = new THREE.IcosahedronGeometry(size, 1);
        }
        rock
          .scale(1.25, 0.55 + chance(seed, 14 + i) * 0.55, 0.9)
          .rotateX((chance(seed, 17 + i) - 0.5) * 0.6)
          .rotateZ((chance(seed, 20 + i) - 0.5) * 0.6);
        // Tief eingesunken, damit am Hang nichts schwebt
        add(rock, ROCK_TONES[(seed + i) % 3], px, height(px, pz) + size * 0.1, pz, chance(seed, 23 + i) * Math.PI);
      }
    }
  });
}

/** Steinhaus mit flachem Ziegeldach je Passhöhe, Meilensteine am Wegrand, Felsen an den Hängen. */
function stationGeometry(roads, height, wet) {
  const positions = [];
  const colors = [];
  const color = new THREE.Color();
  const matrix = new THREE.Matrix4();
  const add = (geometry, tone, x, y, z, angle) => {
    const part = geometry.toNonIndexed();
    part.applyMatrix4(matrix.makeRotationY(angle).setPosition(x, y, z));
    color.set(tone);
    const p = part.attributes.position.array;
    // Blender-Felsen bringen eine Tönung je Ecke mit
    const tint = part.attributes.color?.array;
    for (let i = 0; i < p.length; i += 3) {
      positions.push(p[i], p[i + 1], p[i + 2]);
      colors.push(color.r * (tint?.[i] ?? 1), color.g * (tint?.[i + 1] ?? 1), color.b * (tint?.[i + 2] ?? 1));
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
  // Steinbrücken: gewölbte Fahrbahn, Brüstungen, Pfeiler an beiden Ufern
  for (const road of roads) {
    for (const { from, to, deck } of bridgeSpans(road, height, wet)) {
      const [ax, az] = road[from];
      const [bx, bz] = road[to];
      const angle = Math.atan2(-(bz - az), bx - ax);
      for (let n = from; n < to; n++) {
        const [px, pz] = road[n];
        const [qx, qz] = road[n + 1];
        const length = Math.hypot(qx - px, qz - pz);
        const rise = deck[n - from + 1] - deck[n - from];
        const x = (px + qx) / 2;
        const z = (pz + qz) / 2;
        const top = deck[n - from] + rise / 2;
        // Quader der Neigung folgen lassen (Scherung), damit keine Stufen entstehen
        const slab = (w, h, d, lift, side) =>
          new THREE.BoxGeometry(w, h, d)
            .applyMatrix4(new THREE.Matrix4().makeShear(rise / length, 0, 0, 0, 0, 0))
            .translate(0, lift, side);
        add(slab(length, 0.08, HALF_WIDTH * 2.3, -0.015, 0), '#8f877a', x, top, z, angle);
        for (const side of [-1, 1]) {
          add(slab(length, 0.08, 0.04, 0.055, side * HALF_WIDTH * 1.13), '#a9a190', x, top, z, angle);
        }
      }
      for (const n of [from + 1, to - 1]) {
        const [x, z] = road[n];
        const depth = deck[n - from] - height(x, z) + 0.12;
        add(new THREE.BoxGeometry(0.14, depth, HALF_WIDTH * 2.2).translate(0, -depth / 2, 0),
          '#827a6e', x, deck[n - from] - 0.02, z, angle);
      }
    }
  }
  // Lose Steine am Wegrand, eingesunken
  roads.forEach((road, r) => {
    for (let n = 3; n < road.length - 3; n += 2) {
      const seed = r * 977 + n;
      if (chance(seed, 31) > 0.55 || wet(...road[n])) continue;
      const [x, z] = road[n];
      const [bx, bz] = road[n + 1];
      const len = Math.hypot(bx - x, bz - z) || 1;
      const offset = (chance(seed, 32) < 0.5 ? -1 : 1) * HALF_WIDTH * (1.15 + chance(seed, 33) * 0.35);
      const px = x - ((bz - z) / len) * offset;
      const pz = z + ((bx - x) / len) * offset;
      if (wet(px, pz)) continue;
      const size = 0.022 + chance(seed, 34) * 0.022;
      add(new THREE.IcosahedronGeometry(size, 0).scale(1.3, 0.6, 1), ROCK_TONES[seed % 3],
        px, height(px, pz) + size * 0.15, pz, chance(seed, 35) * Math.PI);
    }
  });
  scatterRocks(roads, height, add);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * @param {Array<Array<[number, number]>>} input Wege in Weltkoordinaten
 * @param {(x: number, z: number) => number} height sichtbare Geländehöhe
 * @param {(x: number, z: number) => boolean} wet führt der Punkt über Wasser?
 * @returns {THREE.Mesh[]}
 */
export function createPassRoads(input, height, wet) {
  const roads = input.map((road) => straighten(road, wet));
  const road = new THREE.Mesh(
    roadGeometry(roads, height, wet),
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      // Weiche Ränder: die äußersten Streifen blenden ins Gelände
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  road.name = 'PassRoads';
  road.receiveShadow = true;
  const stations = new THREE.Mesh(
    stationGeometry(roads, height, wet),
    new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.88 })
  );
  stations.name = 'PassStations';
  stations.castShadow = true;
  stations.receiveShadow = true;
  // Nach dem Laden der Blender-Felsen neu zusammensetzen
  stations.userData.refreshStones = () => {
    stations.geometry.dispose();
    stations.geometry = stationGeometry(roads, height, wet);
  };
  return [road, stations];
}
