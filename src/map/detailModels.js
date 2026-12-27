// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Kleine, runde Modelle für den Nahzoom (Grasbüschel, Fisch, Möwe, Gischtsaum).
 * Deterministisch, ohne externe Assets.
 */

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function toGeometry(positions, normals, colors) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

/**
 * Weiches Grasbüschel: viele sehr feine, unterschiedlich weit übergeneigte Halme, die als
 * flaches Polster auslaufen. Die Halmwurzel hat genau die Bodenfarbe, damit nichts "gesteckt" wirkt.
 * Normalen nach oben (leuchtet wie der Boden); einseitige Dreiecke, Material beidseitig.
 */
export function createGrassBladeTuft(seed = 7) {
  const random = rng(seed);
  const p = [];
  const n = [];
  const c = [];
  const push = (v, t) => {
    p.push(v[0], v[1], v[2]);
    n.push(0, 1, 0);
    // Wurzel in Bodenfarbe, Spitzen etwas heller; kein dunkler Halbschatten, sonst wirken die Halme hart
    const shade = 1 + 0.34 * t * t;
    c.push(shade, shade, shade * (1 - 0.08 * t));
  };
  const BLADES = 24;
  for (let i = 0; i < BLADES; i++) {
    // Goldener Winkel: gleichmäßig verteilt, ohne erkennbaren Stern
    const a = i * 2.4 + random() * 0.8;
    const spread = Math.sqrt((i + 0.5) / BLADES);
    const d = spread * 0.085;
    const turn = a + (random() - 0.5) * 1.6;
    const dx = Math.cos(turn);
    const dz = Math.sin(turn);
    const base = [Math.cos(a) * d, 0, Math.sin(a) * d];
    const h = (0.075 - spread * 0.035) * (0.7 + random() * 0.6);
    const lean = 0.026 + random() * 0.038 + spread * 0.02;
    const w = 0.0042;
    // Bogen: erst steil hoch, dann weit nach außen und wieder leicht hinab
    const at = (t) => [base[0] + dx * lean * t * t, h * (1.9 * t - 0.98 * t * t), base[2] + dz * lean * t * t];
    const side = (v, k) => [v[0] - dz * w * k, v[1], v[2] + dx * w * k];
    // Drei Abschnitte, damit der Halm rund gebogen wirkt statt geknickt
    const t1 = 0.36;
    const t2 = 0.7;
    const a1 = side(at(t1), 0.85);
    const b1 = side(at(t1), -0.85);
    const a2 = side(at(t2), 0.55);
    const b2 = side(at(t2), -0.55);
    push(side(base, 1), 0), push(side(base, -1), 0), push(a1, t1);
    push(a1, t1), push(side(base, -1), 0), push(b1, t1);
    push(a1, t1), push(b1, t1), push(a2, t2);
    push(a2, t2), push(b1, t1), push(b2, t2);
    push(a2, t2), push(b2, t2), push(at(1), 1);
  }
  return toGeometry(p, n, c);
}

/** Kleiner Blütentuff: flache Vierblatt-Blüten auf verschiedener Höhe, die Farbe kommt je Instanz. */
export function createBlossoms(seed = 11) {
  const random = rng(seed);
  const p = [];
  const n = [];
  const c = [];
  for (let i = 0; i < 11; i++) {
    const a = i * 2.4 + random();
    const d = Math.sqrt((i + 0.5) / 11) * 0.1;
    const [x, y, z] = [Math.cos(a) * d, 0.03 + random() * 0.03, Math.sin(a) * d];
    const r = 0.006 + random() * 0.004;
    const turn = random() * Math.PI;
    // Zwei gekreuzte, leicht geneigte Rauten
    for (const k of [0, 1]) {
      const b = turn + (k * Math.PI) / 2;
      const [ux, uz] = [Math.cos(b) * r, Math.sin(b) * r];
      const [vx, vz] = [-uz * 0.55, ux * 0.55];
      const shade = 0.9 + random() * 0.2;
      p.push(x - ux, y, z - uz, x + vx, y + r * 0.3, z + vz, x + ux, y, z + uz);
      p.push(x - ux, y, z - uz, x + ux, y, z + uz, x - vx, y + r * 0.3, z - vz);
      for (let v = 0; v < 6; v++) {
        n.push(0, 1, 0);
        c.push(shade, shade, shade);
      }
    }
  }
  return toGeometry(p, n, c);
}

/** Hängt eine (nicht-indizierte Kopie einer) Geometrie mit Farbverlauf an die Listen an. */
function append(lists, geometry, colorAt) {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const color = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    lists.p.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    lists.n.push(nor.getX(i), nor.getY(i), nor.getZ(i));
    colorAt(pos.getX(i), pos.getY(i), pos.getZ(i), color);
    lists.c.push(color.r, color.g, color.b);
  }
  if (geo !== geometry) geo.dispose();
  geometry.dispose();
}

/** Flache Flosse bzw. Flügelfläche aus einem Fächer, von beiden Seiten sichtbar. */
function fan(lists, points, normal, colorAt) {
  const color = new THREE.Color();
  const push = (v) => {
    lists.p.push(...v);
    lists.n.push(...normal);
    colorAt(v[0], v[1], v[2], color);
    lists.c.push(color.r, color.g, color.b);
  };
  for (let i = 1; i < points.length - 1; i++) {
    push(points[0]), push(points[i]), push(points[i + 1]);
    push(points[0]), push(points[i + 1]), push(points[i]);
  }
}

/**
 * Fisch-Fläche (Kopf in +x, Länge ca. 1): nur ein flaches Rechteck. Die weiche, verschwommene
 * Silhouette zeichnet der Shader, damit nichts wie auf dem Wasser liegend wirkt.
 */
export function createFish() {
  return new THREE.PlaneGeometry(1.3, 0.7).rotateX(-Math.PI / 2);
}

/**
 * Silbermöwe (Kopf in +x, Spannweite 1): runder Rumpf, gelber Schnabel, Fächerschwanz und
 * gewölbte, spitz auslaufende Schwingen mit grauem Rücken, weißer Unterseite und dunklen Spitzen.
 */
export function createGull() {
  const lists = { p: [], n: [], c: [] };
  const white = new THREE.Color('#e9e7e0');
  const grey = new THREE.Color('#8d979e');
  const dark = new THREE.Color('#2b2e31');
  const beak = new THREE.Color('#d6a13c');

  const body = new THREE.SphereGeometry(0.5, 12, 8);
  const pos = body.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    // Tropfenform: vorne rund, nach hinten schlank
    const t = pos.getX(i) + 0.5;
    const taper = 0.45 + 0.55 * Math.min(1, t * 1.5);
    pos.setXYZ(i, pos.getX(i) * 0.4, pos.getY(i) * 0.1 * taper, pos.getZ(i) * 0.105 * taper);
  }
  body.computeVertexNormals();
  append(lists, body, (x, y, z, out) => out.copy(white).lerp(grey, y > 0.02 && x < 0.08 ? 0.75 : 0));

  const head = new THREE.SphereGeometry(0.043, 10, 7);
  head.translate(0.19, 0.022, 0);
  append(lists, head, (x, y, z, out) => (x > 0.205 && y > 0.028 && Math.abs(z) > 0.028 ? out.copy(dark) : out.copy(white)));
  const bill = new THREE.ConeGeometry(0.014, 0.07, 6);
  bill.rotateZ(-Math.PI / 2);
  bill.translate(0.26, 0.016, 0);
  append(lists, bill, (x, y, z, out) => out.copy(beak));

  // Schwinge: Querschnitte von der Schulter zur Spitze [z, Vorderkante, Hinterkante]
  const stations = [
    [0.03, 0.09, -0.08], [0.11, 0.105, -0.085], [0.2, 0.115, -0.07], [0.27, 0.105, -0.06],
    [0.35, 0.065, -0.07], [0.43, 0.01, -0.09], [0.5, -0.085, -0.11],
  ];
  const tone = (z, chord, under) => {
    if (z > 0.4) return dark;
    if (chord === 2 && z < 0.34) return white;
    return under ? white : grey;
  };
  const tri = (points, normal) => {
    for (const [v, c] of points) {
      lists.p.push(...v);
      lists.n.push(...normal);
      lists.c.push(c.r, c.g, c.b);
    }
  };
  for (const side of [1, -1]) {
    for (let k = 0; k < stations.length - 1; k++) {
      for (const under of [false, true]) {
        const row = ([z, lead, trail]) => {
          const lift = under ? -0.006 : 0;
          return [
            [[lead, lift, z * side], tone(z, 0, under)],
            [[(lead + trail) / 2 + 0.012, 0.014 * (1 - z * 2) + lift, z * side], tone(z, 1, under)],
            [[trail, lift, z * side], tone(z, 2, under)],
          ];
        };
        const a = row(stations[k]);
        const b = row(stations[k + 1]);
        const flip = (side > 0) !== under;
        const normal = [0, under ? -1 : 1, 0];
        for (let c = 0; c < 2; c++) {
          const quad = [[a[c], b[c], b[c + 1]], [a[c], b[c + 1], a[c + 1]]];
          for (const t of quad) tri(flip ? [t[0], t[2], t[1]] : t, normal);
        }
      }
    }
  }
  fan(lists, [[-0.17, 0.004, 0], [-0.29, 0.004, 0.065], [-0.315, 0.004, 0.022], [-0.32, 0.004, -0.022], [-0.29, 0.004, -0.065]], [0, 1, 0],
    (x, y, z, out) => out.copy(white));
  return toGeometry(lists.p, lists.n, lists.c);
}

/** Unregelmäßige, weich auslaufende Gischtsichel (Radius ca. 1) auf einer Seite eines Felsens. */
export function createFoamRing(seed = 11) {
  const random = rng(seed);
  const segments = 18;
  const radii = [0.55, 0.85, 1.3];
  const alphas = [0.55, 0.4, 0];
  const wobble = Array.from({ length: segments }, () => 0.82 + random() * 0.36);
  const p = [];
  const c = [];
  const push = (ring, k) => {
    const a = (k / segments) * Math.PI * 2;
    const r = radii[ring] * wobble[k % segments];
    p.push(Math.cos(a) * r, 0, Math.sin(a) * r);
    // Nur eine Seite schäumt, zu den Enden hin auslaufend (kein Ring)
    c.push(1, 1, 1, alphas[ring] * Math.max(0, Math.cos(a) + 0.15) ** 1.5);
  };
  for (let ring = 0; ring < 2; ring++) {
    for (let k = 0; k < segments; k++) {
      push(ring, k), push(ring + 1, k + 1), push(ring + 1, k);
      push(ring, k), push(ring, k + 1), push(ring + 1, k + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(c, 4));
  return geo;
}
