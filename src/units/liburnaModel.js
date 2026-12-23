// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Liburne (schneller Küstenaufklärer): schlanker Plankenrumpf mit Rammsporn, lange Riemen,
 * hohe Gitterreling auf ausladendem Ruderkasten, großes Rahsegel, Artemon, Tabernaculum auf erhöhtem Heck und eingerollter Achtersteven.
 * Bug zeigt nach +Z, Wasserlinie bei y = 0.
 *
 * Geometrien und Material werden je Segelfarbe einmal gebaut und von allen Liburnen geteilt
 * (6 Meshes pro Schiff). Freigabe über `disposeLiburnaKits()`.
 */

const HALF_BEAM = 0.23;
const DECK_Y = 0.29;
const RAIL_X = 0.35;
const OARS_PER_SIDE = 22;
const UP = new THREE.Vector3(0, 1, 0);

/** @type {Map<string, any>} */
const kits = new Map();

/** Halbe Rumpfbreite, Deckskante und Kiel an der Längsposition z. */
function section(z) {
  const t = z > 0 ? z / 1.24 : z / 1.18;
  const a = Math.min(1, Math.abs(t));
  return {
    w: Math.max(0.018, HALF_BEAM * Math.pow(1 - Math.pow(a, 2.4), 0.75)),
    top: DECK_Y + 0.08 * a ** 4,
    keel: -0.1 + 0.11 * a ** 5,
  };
}

/** Färbt eine Geometrie einheitlich und bringt sie in das gemeinsame Attribut-Format. */
function paint(geo, color) {
  const flat = geo.index ? geo.toNonIndexed() : geo;
  if (flat !== geo) geo.dispose();
  flat.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const colors = new Float32Array(flat.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i);
  flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return flat;
}

function merge(parts) {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color']) {
    const data = new Float32Array(parts.reduce((n, p) => n + p.attributes[name].array.length, 0));
    let offset = 0;
    for (const part of parts) {
      data.set(part.attributes[name].array, offset);
      offset += part.attributes[name].array.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(data, 3));
  }
  for (const part of parts) part.dispose();
  out.computeBoundingSphere();
  return out;
}

/** Runder Stab zwischen zwei Punkten. */
function rod(a, b, r, color, sides = 5, rEnd = r) {
  const from = new THREE.Vector3(...a);
  const dir = new THREE.Vector3(...b).sub(from);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(rEnd, r, len, sides, 1);
  geo.translate(0, len / 2, 0);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()));
  geo.translate(from.x, from.y, from.z);
  return paint(geo, color);
}

/** Glatte Fläche aus Punktreihen (rows × cols). */
function sheet(rows, cols, point, color) {
  const pos = [];
  const index = [];
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= cols; c++) pos.push(...point(r / rows, c / cols));
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * (cols + 1) + c;
      index.push(i, i + cols + 1, i + 1, i + 1, i + cols + 1, i + cols + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return paint(geo, color);
}

/** Geschwungener, sich verjüngender Balken entlang einer Kurve. */
function stem(points, r0, r1, color) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const at = new THREE.Vector3();
  const geo = new THREE.TubeGeometry(curve, 20, 1, 7, false);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i <= 20; i++) {
    curve.getPointAt(i / 20, at);
    const r = r0 + (r1 - r0) * (i / 20);
    for (let k = 0; k <= 7; k++) {
      const n = i * 8 + k;
      v.fromBufferAttribute(pos, n).sub(at).multiplyScalar(r).add(at);
      pos.setXYZ(n, v.x, v.y, v.z);
    }
  }
  return paint(geo, color);
}

/** Gitterreling entlang einer Linie: Pfosten, Ober- und Untergurt, gekreuzte Streben. */
function lattice(parts, bays, at, height) {
  for (let i = 0; i <= bays; i++) {
    const [x, y, z] = at(i / bays);
    parts.push(rod([x, y, z], [x, y + height + 0.012, z], 0.012, '#d9d0bc', 4));
    if (i === bays) break;
    const [x2, y2, z2] = at((i + 1) / bays);
    parts.push(rod([x, y + height, z], [x2, y2 + height, z2], 0.015, '#e6ddc8', 5));
    parts.push(rod([x, y + 0.016, z], [x2, y2 + 0.016, z2], 0.009, '#d9d0bc', 4));
    parts.push(rod([x, y + 0.016, z], [x2, y2 + height, z2], 0.008, '#d9d0bc', 3));
    parts.push(rod([x, y + height, z], [x2, y2 + 0.016, z2], 0.008, '#d9d0bc', 3));
  }
}

function buildHull(accent) {
  const parts = [];
  const zAt = (t) => -1.18 + t * 2.42;

  // Planken: jeder Gang eine eigene Farbbahn, Bergholz dunkel, schmaler Farbstrich in Fraktionsfarbe
  const bands = [
    [0, 0.2, '#4a2416'],
    [0.2, 0.38, '#6b321d'],
    [0.38, 0.54, '#5c2a19'],
    [0.54, 0.7, '#763a21'],
    [0.7, 0.77, '#2c160c'],
    [0.77, 0.9, '#6e3c24'],
    [0.9, 0.95, accent],
    [0.95, 1, '#8a6238'],
  ];
  for (const side of [-1, 1]) {
    for (const [u0, u1, color] of bands) {
      parts.push(
        sheet(28, 1, (t, c) => {
          const z = zAt(side > 0 ? t : 1 - t);
          const s = section(z);
          const u = u0 + (u1 - u0) * c;
          return [
            side * s.w * Math.pow(Math.sin((u * Math.PI) / 2), 0.7),
            s.keel + (s.top - s.keel) * Math.pow(u, 1.35),
            z,
          ];
        }, color)
      );
    }
  }
  // Deck
  parts.push(
    sheet(28, 4, (t, c) => {
      const z = zAt(t);
      const s = section(z);
      const x = (1 - 2 * c) * s.w;
      return [x, s.top - 0.012 + 0.018 * (1 - (2 * c - 1) ** 2), z];
    }, '#9a7248')
  );

  // Weit ausladender Ruderkasten mit Stützen und hoher Gitterreling
  const boxZ0 = -0.9;
  const boxZ1 = 0.86;
  const boxX = (z) => RAIL_X - 0.1 * Math.max(0, (Math.abs(z + 0.02) - 0.5) / 0.38) ** 2;
  for (const side of [-1, 1]) {
    parts.push(
      sheet(20, 1, (t, c) => {
        const z = boxZ0 + t * (boxZ1 - boxZ0);
        const inner = section(z).w - 0.01;
        const outer = boxX(z);
        const x = side > 0 ? inner + (outer - inner) * c : -(outer + (inner - outer) * c);
        return [x, 0.295, z];
      }, '#8a6440')
    );
    parts.push(
      sheet(20, 1, (t, c) => {
        const z = boxZ0 + t * (boxZ1 - boxZ0);
        return [side * boxX(z), 0.245 + 0.055 * c, z];
      }, '#4a2a18')
    );
    for (let i = 0; i <= 8; i++) {
      const z = boxZ0 + 0.04 + i * ((boxZ1 - boxZ0 - 0.08) / 8);
      parts.push(rod([side * (section(z).w * 0.85), 0.17, z], [side * boxX(z), 0.26, z], 0.014, '#4a2a18', 4));
    }
    lattice(parts, 13, (t) => {
      const z = boxZ0 + t * (boxZ1 - boxZ0);
      return [side * boxX(z), 0.3, z];
    }, 0.15);

    // Erhöhte Heckplattform mit eigener Reling
    lattice(parts, 4, (t) => [side * 0.21, 0.45, -1.04 + t * 0.48], 0.11);
  }
  for (const z of [-1.04, -0.56]) lattice(parts, 3, (t) => [-0.21 + t * 0.42, 0.45, z], 0.11);
  parts.push(sheet(1, 1, (t, c) => [0.22 - 0.44 * c, 0.445, -1.05 + t * 0.5], '#8a6440'));
  for (const x of [-0.19, 0.19]) {
    for (const z of [-1.0, -0.58]) parts.push(rod([x, 0.28, z], [x, 0.445, z], 0.018, '#5c3018'));
  }

  // Vorsteven, eingerollter Achtersteven
  parts.push(stem([[0, 0.02, 1.13], [0, 0.3, 1.25], [0, 0.56, 1.28], [0, 0.64, 1.21]], 0.055, 0.024, '#4a2d1a'));
  parts.push(
    stem(
      [[0, 0.08, -1.08], [0, 0.4, -1.25], [0, 0.74, -1.33], [0, 0.98, -1.24], [0, 0.99, -1.08], [0, 0.87, -1.06], [0, 0.85, -1.15]],
      0.085,
      0.022,
      '#5c3a22'
    )
  );

  // Rammsporn (Bronze) mit Manschette
  parts.push(rod([0, 0.02, 1.13], [0, 0.015, 1.52], 0.07, '#b8863b', 10, 0.008));
  parts.push(rod([0, 0.022, 1.11], [0, 0.02, 1.2], 0.085, '#8f6630', 10, 0.062));

  // Tabernaculum: großes Tonnendach mit Rippen auf der Heckplattform
  const vault = (t, c, z0, z1, r) => {
    const a = Math.PI * (1.16 * c - 0.08);
    return [Math.cos(a) * r, 0.57 + Math.sin(a) * r, z0 + (z1 - z0) * t];
  };
  parts.push(sheet(1, 16, (t, c) => vault(t, c, -0.98, -0.6, 0.175), accent));
  for (let i = 0; i < 5; i++) {
    const z = -0.99 + i * 0.094;
    parts.push(sheet(1, 16, (t, c) => vault(t, c, z, z + 0.028, 0.186), '#d9d0bc'));
  }
  parts.push(sheet(1, 16, (t, c) => (t ? vault(0, c, -0.97, -0.97, 0.175) : [0, 0.55, -0.97]), '#5c3018'));
  for (const x of [-0.165, 0.165]) {
    for (const z of [-0.95, -0.63]) parts.push(rod([x, 0.445, z], [x, 0.56, z], 0.016, '#d9d0bc'));
  }

  // Rahmen um die erleuchteten Öffnungen am Bug
  for (const side of [-1, 1]) {
    for (const y of [0.13, 0.245]) parts.push(rod(windowAt(side, 0.66, y), windowAt(side, 0.9, y), 0.013, '#d9d0bc', 4));
    for (const z of [0.66, 0.78, 0.9]) parts.push(rod(windowAt(side, z, 0.13), windowAt(side, z, 0.245), 0.011, '#d9d0bc', 4));
  }

  // Mast, Tauwerk und Vormast für das Artemon
  parts.push(rod([0, 0.26, 0.04], [0, 2.02, 0.04], 0.04, '#8a6238', 8, 0.022));
  parts.push(rod([0, 1.98, 0.04], [0, 0.62, 1.26], 0.004, '#3b2b1c', 3));
  parts.push(rod([0, 1.98, 0.04], [0, 0.95, -1.2], 0.004, '#3b2b1c', 3));
  for (const x of [-RAIL_X, RAIL_X]) parts.push(rod([0, 1.9, 0.04], [x, 0.45, -0.2], 0.004, '#3b2b1c', 3));
  parts.push(rod([0, 0.3, 0.82], [0, 1.0, 1.38], 0.028, '#8a6238', 6, 0.015));

  return merge(parts);
}

/** Punkt knapp außerhalb der Bordwand (für die Öffnungen am Bug). */
function windowAt(side, z, y) {
  const s = section(z);
  const u = Math.max(0, Math.min(1, (y - s.keel) / (s.top - s.keel))) ** (1 / 1.35);
  return [side * (s.w * Math.pow(Math.sin((u * Math.PI) / 2), 0.7) + 0.006), y, z];
}

/** Warm leuchtende Öffnungen beidseits am Bug. */
function buildWindows() {
  return merge(
    [-1, 1].map((side) =>
      sheet(3, 1, (t, c) => windowAt(side, 0.66 + 0.24 * t, 0.13 + 0.115 * c), '#ffc45e')
    )
  );
}

/** Gewölbtes helles Rahsegel mit Nahtbahnen und Fraktionsstreifen samt Rah; Ursprung an der Rah. */
function buildSail(width, height, belly, accent, yardRadius) {
  const rows = 12;
  const point = (from) => (r, c) => {
    const v = (from + r) / rows;
    const x = (c - 0.5) * width * (1 - 0.12 * v);
    const z = belly * Math.sin(Math.PI * Math.min(1, v * 0.88 + 0.04)) * (0.35 + 0.65 * Math.sin(Math.PI * c));
    const lift = v ** 3 * Math.sin(Math.PI * c) * height * 0.1;
    return [x, -v * height + lift, z + yardRadius];
  };
  const parts = [];
  for (let i = 0; i < rows; i++) {
    const stripe = i === 1 || i === rows - 2;
    const color = stripe ? accent : i % 2 ? '#e4e0d3' : '#d8d3c4';
    parts.push(sheet(1, 14, point(i), color));
  }
  const half = width / 2 + 0.06;
  parts.push(rod([-half, 0, 0], [0, 0.012, 0], yardRadius * 0.6, '#7a5230', 6, yardRadius));
  parts.push(rod([0, 0.012, 0], [half, 0, 0], yardRadius, '#7a5230', 6, yardRadius * 0.6));
  return merge(parts);
}

/** Alle Riemen einer Seite als eine Geometrie (Dolle am Ruderkasten, Blatt im Wasser). */
function buildOars(side) {
  const parts = [];
  for (let i = 0; i < OARS_PER_SIDE; i++) {
    const z = 0.78 - i * (1.6 / (OARS_PER_SIDE - 1));
    const low = i % 2;
    const from = [side * (low ? 0.24 : 0.33), low ? 0.19 : 0.26, z];
    const tip = [side * (low ? 0.74 : 0.86), -0.035, z - (low ? 0.24 : 0.3)];
    const neck = from.map((v, k) => v + (tip[k] - v) * 0.84);
    parts.push(rod(from, neck, 0.011, '#59391f', 4));
    parts.push(rod(neck, tip, 0.024, '#7a5432', 4, 0.014));
  }
  return merge(parts);
}

/** @param {string} accent */
function getKit(accent) {
  let kit = kits.get(accent);
  if (!kit) {
    kit = {
      material: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.82,
        metalness: 0.04,
        side: THREE.DoubleSide,
      }),
      hull: buildHull(accent),
      sail: buildSail(1.5, 1.18, 0.34, accent, 0.026),
      artemon: buildSail(0.74, 0.46, 0.17, accent, 0.016),
      windows: buildWindows(),
      glow: new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
      oarsLeft: buildOars(-1),
      oarsRight: buildOars(1),
    };
    kits.set(accent, kit);
  }
  return kit;
}

/** Gibt alle geteilten Liburnen-Geometrien und -Materialien frei. */
export function disposeLiburnaKits() {
  for (const kit of kits.values()) {
    for (const value of Object.values(kit)) value.dispose();
  }
  kits.clear();
}

/**
 * @param {string} accent Fraktionsfarbe als Hex-Text
 * @returns {THREE.Group}
 */
export function buildLiburna(accent) {
  const kit = getKit(accent);
  const ship = new THREE.Group();
  ship.name = 'ShipModel_Liburna';
  ship.userData.shipClass = 'liburna';

  const add = (geo, shadow = true) => {
    const mesh = new THREE.Mesh(geo, kit.material);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    ship.add(mesh);
    return mesh;
  };

  add(kit.hull);
  const oarsLeft = add(kit.oarsLeft, false);
  const oarsRight = add(kit.oarsRight, false);

  // Rah leicht angebrasst, damit die Wölbung auch von der Seite sichtbar ist
  const sail = add(kit.sail);
  sail.position.set(0, 1.9, 0.06);
  sail.rotation.y = 0.72;

  const artemon = add(kit.artemon);
  artemon.position.set(0, 0.98, 1.37);
  artemon.rotation.set(-0.38, 0.6, 0, 'YXZ');

  ship.add(new THREE.Mesh(kit.windows, kit.glow));

  /**
   * Ruderschlag und Segelatmen; `time` ist Spielzeit und steht in der Pause.
   * @param {number} time
   * @param {boolean} rowing
   */
  ship.userData.animate = (time, rowing) => {
    const reach = rowing ? 1 : 0.2;
    const phase = time * 4.2;
    const sweep = Math.sin(phase) * 0.042 * reach;
    const lift = Math.max(0, Math.cos(phase)) * 0.028 * reach;
    oarsLeft.position.set(0, lift, sweep);
    oarsRight.position.set(0, lift, sweep);
    sail.scale.z = 1 + Math.sin(time * 1.6) * 0.09;
    artemon.scale.z = 1 + Math.sin(time * 2.1 + 1) * 0.11;
  };

  return ship;
}
