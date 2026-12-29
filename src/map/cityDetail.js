// @ts-check

/**
 * Nahzoom-Details der Städte: Ziegelreihen, Fenster und Türen, zusätzliche Häuser, Gassen,
 * Forum, Säulenschmuck, Zinnen und Torbögen. Alles ist reine Geometrie (keine Körnung),
 * wird nur im Umkreis des Blickpunkts gefüllt und blendet gerastert ein.
 */
import * as THREE from '../../vendor/three/three.module.min.js';
import { injectSwap } from './lodSwap.js';

const NEAR_ON = 8;
const NEAR_OFF = 9.5;
const RADIUS = 7;
const FADE_SECONDS = 0.35;

const DARK = '#3b2a20';
const WOOD = '#6b4a2f';
const PAVE = ['#bcae90', '#ad9f83'];

export function rand(a, b, seed) {
  let n = Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

// ---------------------------------------------------------------- Geometrien

/** Dreiecke mit Vertexfarbe (Helligkeit), Vorderseite immer nach oben. */
function shadedGeometry(tris) {
  const position = [];
  const color = [];
  const u = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (const [a, b, c, shade] of tris) {
    u.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    v.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    const order = u.cross(v).y < 0 ? [a, c, b] : [a, b, c];
    for (const p of order) {
      position.push(...p);
      color.push(shade, shade, shade);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Halbrunde Ziegelbahn von der Traufe (a, b) zum First (c). */
function rib(tris, a, b, top, shade) {
  const mid = (p, q, lift) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2 + lift, (p[2] + q[2]) / 2];
  const low = mid(a, b, 0.13);
  const high = [top[0], top[1] + 0.09, top[2]];
  tris.push([a, low, high, shade], [a, high, top, shade], [low, b, top, shade * 0.82], [low, top, high, shade * 0.82]);
}

/** Ziegel für das Einheits-Satteldach (First entlang X): Bahnen, Traufschatten und Firstziegel. */
function gableTiles() {
  const tris = [];
  const count = 9;
  for (const side of [-1, 1]) {
    for (let i = 0; i < count; i++) {
      const x = (i + 0.5) / count - 0.5;
      const w = 0.3 / count;
      rib(tris, [x - w, 0.02, side * 0.52], [x + w, 0.02, side * 0.52], [x, 1, 0], 1.22 - (i % 3) * 0.09);
    }
    for (const t of [0.04, 0.36, 0.68]) {
      const z = (u) => side * 0.5 * (1 - u);
      const a = [-0.5, t + 0.05, z(t)];
      const b = [0.5, t + 0.05, z(t)];
      const c = [0.5, t + 0.12, z(t + 0.07)];
      const d = [-0.5, t + 0.12, z(t + 0.07)];
      tris.push([a, b, c, 0.66], [a, c, d, 0.66]);
    }
  }
  const ridge = (x, z, y) => [x, y, z];
  for (const side of [-1, 1]) {
    const a = ridge(-0.52, side * 0.07, 0.95);
    const b = ridge(0.52, side * 0.07, 0.95);
    const c = ridge(0.52, 0, 1.17);
    const d = ridge(-0.52, 0, 1.17);
    tris.push([a, b, c, 0.8], [a, c, d, 0.8]);
  }
  return shadedGeometry(tris);
}

/** Ziegelbahnen für das Einheits-Pyramidendach. */
function hipTiles() {
  const tris = [];
  const turn = (p, k) => {
    let [x, y, z] = p;
    for (let i = 0; i < k; i++) [x, z] = [z, -x];
    return [x, y, z];
  };
  for (let k = 0; k < 4; k++) {
    for (let i = 0; i < 5; i++) {
      const x = (i + 0.5) / 5 - 0.5;
      const end = [x * 0.12, 0.88, 0.06];
      rib(tris, turn([x - 0.06, 0.02, 0.52], k), turn([x + 0.06, 0.02, 0.52], k), turn(end, k), 1.2 - (i % 2) * 0.12);
    }
  }
  return shadedGeometry(tris);
}

/** Torwand mit Rundbogen: Breite 1, Höhe 1, Tiefe 1. */
function archGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, 0);
  shape.lineTo(-0.34, 0);
  shape.lineTo(-0.34, 0.5);
  for (let i = 1; i <= 10; i++) {
    const a = Math.PI - (i / 10) * Math.PI;
    shape.lineTo(Math.cos(a) * 0.34, 0.5 + Math.sin(a) * 0.34);
  }
  shape.lineTo(0.34, 0);
  shape.lineTo(0.5, 0);
  shape.lineTo(0.5, 1);
  shape.lineTo(-0.5, 1);
  return new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5);
}

/** Verschiebt Kugelpunkte leicht (gleiche Richtung = gleicher Versatz, also keine Risse). */
function bumpy(geo, amount) {
  const pos = geo.attributes.position;
  const normal = geo.attributes.normal;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const k = 1 + amount * Math.sin(v.x * 19 + 1) * Math.sin(v.y * 23 + 2) * Math.sin(v.z * 17 + 3);
    pos.setXYZ(i, v.x * k, v.y * k, v.z * k);
    v.normalize();
    normal.setXYZ(i, v.x, v.y, v.z);
  }
  return geo;
}

/** Laubbüschel (Durchmesser 1, Unterkante y = 0). */
function leafGeometry() {
  return bumpy(new THREE.IcosahedronGeometry(0.5, 2), 0.16).translate(0, 0.5, 0);
}

/** Weiche Zypressen-Spindel (Durchmesser 1, Höhe 1). */
function spindleGeometry() {
  const points = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const r = i === 14 ? 0 : 0.5 * Math.pow(Math.sin(Math.PI * (0.1 + t * 0.9)), 0.8) * (1 - t * 0.2);
    points.push(new THREE.Vector2(r, t));
  }
  const geo = new THREE.LatheGeometry(points, 16);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const a = Math.atan2(pos.getZ(i), pos.getX(i));
    const k = 1 + 0.14 * Math.sin(a * 5 + pos.getY(i) * 31) * Math.sin(pos.getY(i) * 47);
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i), pos.getZ(i) * k);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Weiches, unregelmäßiges Ährenpolster (Grundfläche 1×1, Höhe 1) mit Saatfurchen. */
export function cropGeometry() {
  const n = 4;
  const position = [];
  const color = [];
  const index = [];
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= n; j++) {
      const u = i / n - 0.5;
      const v = j / n - 0.5;
      // Lange Flanken in Reihenrichtung (v), damit benachbarte Polster eine Saatreihe bilden
      const edge = Math.max(0, 1 - Math.max(Math.pow(Math.abs(u) * 2, 4), Math.pow(Math.abs(v) * 2, 10)));
      const bump = rand(i, j, 7);
      const y = edge > 0 ? Math.sqrt(edge) * (0.8 + bump * 0.3) : j === 0 || j === n ? 0.45 : -0.25;
      position.push(u * 1.2 + (rand(i, j, 9) - 0.5) * 0.09, y, v * 1.2 + (rand(i, j, 11) - 0.5) * 0.09);
      const shade = (0.72 + Math.max(edge, 0.3) * 0.34) * (0.92 + bump * 0.16);
      color.push(shade, shade, shade * 0.95);
      if (i < n && j < n) {
        const a = i * (n + 1) + j;
        index.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** Halmbüschel mit hängenden Ähren; Normalen nach oben, beide Seiten als eigene Dreiecke. */
function wheatGeometry() {
  const position = [];
  const normal = [];
  const color = [];
  const tri = (a, b, c, sa, sb, sc) => {
    for (const [p, s] of [[a, sa], [b, sb], [c, sc], [a, sa], [c, sc], [b, sb]]) {
      position.push(...p);
      normal.push(0, 1, 0);
      color.push(s, s, s * 0.92);
    }
  };
  for (let i = 0; i < 18; i++) {
    const a = i * 2.4;
    const r = 0.58 * Math.sqrt((i + 0.5) / 18);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const h = 0.72 + rand(i, 2, 13) * 0.28;
    const dx = (rand(i, 3, 17) - 0.5) * 0.3;
    const dz = (rand(i, 4, 19) - 0.5) * 0.3;
    const sx = -Math.sin(a * 1.7);
    const sz = Math.cos(a * 1.7);
    const neck = [x + dx * 0.6, h * 0.76, z + dz * 0.6];
    const tip = [x + dx * 1.2, h * 1.06, z + dz * 1.2];
    tri([x - sx * 0.022, 0, z - sz * 0.022], [x + sx * 0.022, 0, z + sz * 0.022], neck, 0.62, 0.62, 0.95);
    const mid = [x + dx * 0.9, h * 0.91, z + dz * 0.9];
    const left = [mid[0] - sx * 0.075, mid[1], mid[2] - sz * 0.055];
    const right = [mid[0] + sx * 0.075, mid[1], mid[2] + sz * 0.075];
    tri(neck, right, tip, 1.05, 1.3, 1.45);
    tri(neck, tip, left, 1.05, 1.45, 1.3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  return geo;
}

/** Gebundene Garbe: unten ausgestellt, in der Mitte geschnürt, oben ein Ährenschopf. */
function sheafGeometry() {
  const profile = [[0.46, 0], [0.34, 0.3], [0.25, 0.52], [0.27, 0.6], [0.36, 0.82], [0.3, 0.94], [0, 1]];
  const geo = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 14);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const a = Math.atan2(pos.getZ(i), pos.getX(i));
    const k = 1 + 0.16 * Math.sin(a * 9 + pos.getY(i) * 6) * Math.abs(pos.getY(i) - 0.49) * 2;
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i), pos.getZ(i) * k);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Wind streicht in Wellen durchs Korn (Simulationszeit: steht bei Pause). */
function addWind(material, time) {
  const compile = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${baseKey}|wheat-wind`;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uWindTime = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWindTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float wave = sin(uWindTime * 1.6 + instanceMatrix[3].x * 14.0 + instanceMatrix[3].z * 9.0);
        transformed.xz += vec2(0.2, 0.12) * wave * position.y * position.y;`
      );
  };
}

// ---------------------------------------------------------------- Zeichnen

export class CityDetail {
  /**
   * @param {THREE.Scene} scene
   * @param {Record<string, THREE.BufferGeometry>} base Geometrien der Städte
   */
  constructor(scene, base, time) {
    this._scene = scene;
    this._uniforms = { uSwap: { value: 0 } };
    const make = (params) => {
      const material = new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide, ...params });
      injectSwap(material, this._uniforms, { high: true });
      return material;
    };
    const flat = make({ flatShading: true, roughness: 0.66 });
    const smooth = make({ roughness: 0.9 });
    const tiles = make({ flatShading: true, vertexColors: true });
    const straw = make({ vertexColors: true, roughness: 0.95, side: THREE.FrontSide });
    addWind(straw, time);
    this._types = {
      wheat: [wheatGeometry(), straw],
      sheaf: [sheafGeometry(), smooth],
      box: [base.box, flat],
      cyl: [base.cyl, flat],
      gable: [base.gable, flat],
      pyramid: [base.pyramid, flat],
      tiles: [gableTiles(), tiles],
      hip: [hipTiles(), tiles],
      arch: [archGeometry(), flat],
      leaf: [leafGeometry(), smooth],
      spindle: [spindleGeometry(), smooth],
    };
    /** @type {Map<string, THREE.InstancedMesh>} */
    this._meshes = new Map();
    /** @type {Map<string, Array<{ type: string, matrix: THREE.Matrix4, color: string }>>} */
    this._parts = new Map();
    this._sites = new Map();
    this._near = false;
    this._dirty = true;
    this._focus = new THREE.Vector2(1e4, 1e4);
    this._color = new THREE.Color();
  }

  clear() {
    this._parts.clear();
    this._sites.clear();
    this._dirty = true;
  }

  site(owner, x, z) {
    this._sites.set(owner, { x, z });
  }

  add(type, owner, matrix, color) {
    let list = this._parts.get(owner);
    if (!list) this._parts.set(owner, (list = []));
    list.push({ type, matrix, color });
  }

  invalidate() {
    this._dirty = true;
  }

  /** Vor dem ersten Bild: leere Netze anlegen, damit ihre Shader schon übersetzt werden. */
  warmUp() {
    for (const type of Object.keys(this._types)) {
      if (this._meshes.has(type)) continue;
      const mesh = this._mesh(type, 0);
      mesh.count = 0;
      mesh.visible = false;
    }
  }

  _mesh(type, capacity) {
    let mesh = this._meshes.get(type);
    if (mesh && mesh.userData.capacity >= capacity) return mesh;
    if (mesh) {
      this._scene.remove(mesh);
      mesh.dispose();
    }
    const [geometry, material] = this._types[type];
    const size = Math.ceil(capacity * 1.3) + 16;
    mesh = new THREE.InstancedMesh(geometry, material, size);
    mesh.userData.capacity = size;
    mesh.name = `CityDetail_${type}`;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(size * 3), 3);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    this._meshes.set(type, mesh);
    this._scene.add(mesh);
    return mesh;
  }

  _fill(x, z, visible) {
    this._focus.set(x, z);
    this._dirty = false;
    const byType = new Map();
    for (const [owner, list] of this._parts) {
      const site = this._sites.get(owner);
      if (!site || !visible.has(owner) || Math.hypot(site.x - x, site.z - z) > RADIUS) continue;
      for (const part of list) {
        let items = byType.get(part.type);
        if (!items) byType.set(part.type, (items = []));
        items.push(part);
      }
    }
    for (const type of Object.keys(this._types)) {
      const items = byType.get(type) || [];
      if (items.length === 0 && !this._meshes.has(type)) continue;
      const mesh = this._mesh(type, items.length);
      for (let i = 0; i < items.length; i++) {
        mesh.setMatrixAt(i, items[i].matrix);
        mesh.setColorAt(i, this._color.set(items[i].color));
      }
      mesh.count = items.length;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
    }
  }

  update(distance, x, z, realDeltaTime, visible) {
    this._near = distance < (this._near ? NEAR_OFF : NEAR_ON);
    const swap = this._uniforms.uSwap;
    const step = realDeltaTime / FADE_SECONDS;
    swap.value = this._near ? Math.min(1, swap.value + step) : Math.max(0, swap.value - step);
    if (this._near && (this._dirty || Math.hypot(x - this._focus.x, z - this._focus.y) > 1)) this._fill(x, z, visible);
    for (const [type, mesh] of this._meshes) {
      mesh.visible = swap.value > 0 && mesh.count > 0;
      mesh.castShadow = swap.value > 0.5 && (type === 'box' || type === 'gable');
    }
  }
}

// ---------------------------------------------------------------- Anordnung

/** Schmuck, der zu jedem passenden Bauteil automatisch dazukommt. */
export function deriveDetail(add, type, x, y, z, sx, sy, sz, color, rotY) {
  if (type === 'gable' && sx >= 0.03) add('tiles', x, y, z, sx, sy, sz, color, rotY);
  else if (type === 'pyramid' && sy < 0.06 && sx <= 0.12) add('hip', x, y, z, sx, sy, sz, color, rotY);
  else if (type === 'cyl' && sx <= 0.019 && sy >= 0.05 && sy <= 0.1) {
    add('box', x, y, z, sx * 1.55, 0.006, sz * 1.55, color, rotY);
    add('box', x, y + sy - 0.008, z, sx * 1.7, 0.009, sz * 1.7, color, rotY);
  } else if (type === 'crown') {
    add('leaf', x, y - sy * 0.04, z, sx * 1.06, sy * 1.1, sz * 1.06, color, rotY);
    for (let i = 0; i < 4; i++) {
      const a = i * 1.7 + rotY;
      add('leaf', x + Math.cos(a) * sx * 0.34, y + sy * (0.12 + (i % 2) * 0.32), z + Math.sin(a) * sz * 0.34,
        sx * 0.56, sy * 0.66, sz * 0.56, color, i);
    }
  } else if (type === 'cone' && sy > 0.15) {
    add('spindle', x, y - 0.004, z, sx * 1.3, sy * 1.07, sz * 1.3, color, rotY);
  }
}

/** Fenster, Tür und Schornstein an einem Haus (Grundriss w × d, Drehung rot). */
export function houseFront(r, id, x, y0, z, w, h, d, rot, seed) {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const box = (lx, ly, lz, sx, sy, sz, color) =>
    r._add('box', id, x + cos * lx + sin * lz, y0 + ly, z - sin * lx + cos * lz, sx, sy, sz, color, rot);
  const door = rand(seed, 1, 61) < 0.5 ? -1 : 1;
  const storeys = h > 0.066 ? 2 : 1;
  for (const face of [-1, 1]) {
    const lz = face * (d / 2 + 0.001);
    for (let s = 0; s < storeys; s++) {
      for (const k of [-1, 0, 1]) {
        if (s === 0 && face === door && k === 0) continue;
        if (s === 0 && k !== 0 && rand(seed, k + 3, face + 67) < 0.4) continue;
        if (w < 0.06 && k === 0 && s === 1) continue;
        const ly = h - 0.026 - (storeys - 1 - s) * 0.03;
        box(k * w * 0.3, ly, lz, 0.009, 0.014, 0.003, DARK);
        box(k * w * 0.3, ly - 0.003, lz + face * 0.001, 0.013, 0.003, 0.004, '#f4ecd8');
      }
    }
    if (face === door) {
      box(0, 0, lz, 0.015, 0.027, 0.004, WOOD);
      box(0, 0.027, lz + face * 0.001, 0.021, 0.004, 0.006, '#cdbd9a');
      box(0, 0, lz + face * 0.005, 0.021, 0.003, 0.008, '#b9ab8d');
    }
  }
  for (const end of [-1, 1]) box(end * (w / 2 + 0.001), h - 0.028, 0, 0.003, 0.012, 0.009, DARK);
  if (rand(seed, 4, 71) < 0.45) box(w * 0.26, h, d * 0.18, 0.01, 0.038, 0.01, '#a9785c');
}

/** Flaches Pflasterstück, das dem Gelände folgt. */
function paving(r, id, x, z, len, width, rot, color) {
  if (r._onWater(x, z) || r._nearRiver(x, z, 0.02)) return;
  let low = Infinity;
  let high = -Infinity;
  for (const k of [-0.5, 0, 0.5]) {
    const h = r._height(x + Math.cos(rot) * len * k, z - Math.sin(rot) * len * k);
    low = Math.min(low, h);
    high = Math.max(high, h);
  }
  r._add('box', id, x, low - 0.03, z, len, high - low + 0.036, width, color, rot);
}

/** Zusätzliche kleine Häuser in den Lücken, Gassen zu den Toren und eine Ringgasse. */
export function layoutQuarter(r, city, { seed, culture, style, front, gates, gateAngles, monumentAngle, houses, roofs }) {
  const id = city.id;
  const cx = city.x;
  const cz = city.z;
  const apart = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

  for (let g = 0; g < gates.length; g++) {
    const a = gateAngles[g];
    for (let s = 0; s < 7; s++) {
      const rad = 0.235 + s * 0.043;
      paving(r, id, cx + Math.cos(a) * rad, cz + Math.sin(a) * rad, 0.047, 0.046, -a, PAVE[s % 2]);
    }
  }
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    if (monumentAngle !== null && apart(a, monumentAngle) < 0.52) continue;
    paving(r, id, cx + Math.cos(a) * 0.345, cz + Math.sin(a) * 0.345, 0.058, 0.026, -a - Math.PI / 2, PAVE[i % 2]);
  }

  const taken = houses.map((h) => ({ x: h.x, z: h.z, r: Math.max(h.w, h.d) * 0.5 }));
  let placed = 0;
  for (let i = 0; i < 260 && placed < 24; i++) {
    const a = rand(seed, i, 31) * Math.PI * 2;
    const rad = 0.255 + rand(seed, i, 37) * 0.2;
    const x = cx + Math.cos(a) * rad;
    const z = cz + Math.sin(a) * rad;
    const w = 0.038 + rand(seed, i, 41) * 0.022;
    const d = 0.03 + rand(seed, i, 43) * 0.012;
    if (gateAngles.some((g) => apart(a, g) * rad < 0.045) || apart(a, front) * rad < 0.05) continue;
    if (monumentAngle !== null && apart(a, monumentAngle) < 0.55) continue;
    if (Math.abs(rad - 0.345) < 0.033) continue;
    if (taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + w * 0.48)) continue;
    if (r._onWater(x, z) || r._nearRiver(x, z, 0.03)) continue;
    taken.push({ x, z, r: w * 0.5 });
    placed++;

    const tall = rand(seed, i, 47) < 0.25;
    const h = tall ? 0.072 : 0.036 + rand(seed, i, 53) * 0.022;
    const rot = -a + Math.PI / 2 + (rand(seed, i, 59) - 0.5) * 0.7;
    const wall = ['#efe3c8', '#dcc39a', '#e6d0ac', '#c9ac86'][i % 4];
    const color = culture === 'punic' || culture === 'greek' ? style.house[i % 2] : wall;
    const y = r._footed('box', id, x, z, w, h, d, color, rot);
    houseFront(r, id, x, y - h, z, w, h, d, rot, seed + i);
    if (culture === 'punic') {
      r._add('box', id, x, y, z, w + 0.006, 0.008, d + 0.006, '#c59a62', rot);
      if (i % 3 === 0) r._add('box', id, x, y + 0.008, z, w * 0.5, 0.006, d * 0.6, '#7e3350', rot);
    } else {
      r._add('gable', id, x, y, z, w + 0.01, 0.022 + rand(seed, i, 61) * 0.012, d + 0.012, roofs[i % 3], rot);
    }
  }
}

/** Forum vor dem Tempel: Standbild, Brunnen, Marktstände und Amphoren. */
export function layoutForum(r, id, put, top, seed) {
  // Standbild auf hohem Sockel
  put('box', 0.065, 0.165, top, 0.034, 0.008, 0.034, '#bfae8a');
  put('box', 0.065, 0.165, top + 0.008, 0.022, 0.03, 0.022, '#e6dcc8');
  put('cyl', 0.065, 0.165, top + 0.038, 0.011, 0.026, 0.011, '#5f7a68');
  put('leaf', 0.065, 0.165, top + 0.063, 0.01, 0.01, 0.01, '#5f7a68');
  // Brunnen
  put('cyl', -0.065, 0.165, top, 0.05, 0.012, 0.05, '#cfc4aa');
  put('cyl', -0.065, 0.165, top + 0.004, 0.038, 0.01, 0.038, '#4f8598');
  put('cyl', -0.065, 0.165, top, 0.009, 0.032, 0.009, '#e6dcc8');
  const cloth = ['#a8432f', '#d8c48c', '#4d6e82', '#8a9a55'];
  const stalls = [[0.14, 0.105], [-0.14, 0.105], [0.09, -0.16], [-0.09, -0.16]];
  for (let i = 0; i < stalls.length; i++) {
    const [s, f] = stalls[i];
    for (const a of [-0.018, 0.018]) for (const b of [-0.011, 0.011]) put('box', s + a, f + b, top, 0.003, 0.03, 0.003, WOOD);
    put('box', s, f, top, 0.034, 0.014, 0.018, '#8a6a45');
    put('gable', s, f, top + 0.03, 0.046, 0.012, 0.034, cloth[(i + seed) & 3]);
  }
  for (let i = 0; i < 9; i++) {
    const s = (i < 5 ? 1 : -1) * (0.092 + (i % 3) * 0.012);
    const f = 0.145 + ((i * 7) % 4) * 0.01 - (i > 6 ? 0.29 : 0);
    put('cyl', s, f, top, 0.008, 0.014, 0.008, '#a5623f');
  }
}

/** Tempeltür, Giebelfeld, Dachschmuck und seitliche Säulen. */
export function layoutTempleDetail(culture, put, top) {
  const spec = {
    rome: { door: [0.027, 0.04], roof: [0.145, 0.165, 0.06, 0.23], sides: [0.062, 0.04, 0.09] },
    etruscan: { door: [-0.008, 0.045], roof: [0.132, 0.19, 0.078, 0.235], sides: [0.07, 0.045, 0.075] },
    samnite: { door: [0.017, 0.064], roof: [0.15, 0.19, 0.048, 0.235], sides: [0.07, 0.064, 0.07] },
    greek: { door: [0.067, 0.036], roof: [0.148, 0.16, 0.048, 0.22], sides: null },
    punic: { door: [0.062, 0.02], roof: null, sides: null },
  }[culture];
  put('box', 0, spec.door[0], top + spec.door[1], 0.03, 0.05, 0.004, WOOD);
  put('box', 0, spec.door[0] + 0.001, top + spec.door[1] + 0.05, 0.04, 0.006, 0.006, '#d9b45a');
  if (spec.sides) {
    const [s, y, h] = spec.sides;
    for (const side of [-s, s]) {
      for (const f of [-0.08, -0.04, 0.01]) put('cyl', side, f, top + y, 0.016, h, 0.016, '#f4eee0');
    }
  }
  if (!spec.roof) return;
  const [y, width, h, depth] = spec.roof;
  for (const end of [-1, 1]) {
    put('gable', 0, end * (depth / 2 + 0.001), top + y + 0.006, 0.003, h * 0.7, width * 0.78, '#efe6d2', Math.PI / 2);
    put('pyramid', 0, end * (depth / 2 - 0.004), top + y + h - 0.004, 0.014, 0.022, 0.014, '#d9a94a');
    for (const side of [-1, 1]) put('pyramid', side * (width / 2 - 0.006), end * (depth / 2 - 0.004), top + y, 0.012, 0.018, 0.012, '#d9a94a');
  }
}

/** Mauerkrone, Zinnen und Steinlagen eines Mauerabschnitts. */
export function wallStretch(r, id, lerp, t0, t1, len, low, top, rot, color) {
  const w = len * (t1 - t0);
  const [mx, mz] = lerp((t0 + t1) / 2);
  const tone = new THREE.Color(color);
  const light = `#${tone.clone().lerp(new THREE.Color('#fff4dc'), 0.3).getHexString()}`;
  const dark = `#${tone.multiplyScalar(0.72).getHexString()}`;
  r._add('box', id, mx, top - 0.009, mz, w + 0.008, 0.007, 0.047, light, rot);
  r._add('box', id, mx, top - 0.042, mz, w + 0.006, 0.004, 0.039, dark, rot);
  for (const m of [0.07, 0.5, 0.93]) {
    const [x, z] = lerp(t0 + (t1 - t0) * m);
    r._add('box', id, x, top - 0.002, z, Math.min(0.018, w * 0.14), 0.022, 0.038, color, rot);
  }
}

/** Gesims und Fensterschlitze am Eckturm. */
export function towerDetail(r, id, x, z, top, angle, rot) {
  r._add('box', id, x, top - 0.012, z, 0.096, 0.011, 0.096, '#d9ccae', rot);
  r._add('box', id, x, top - 0.062, z, 0.086, 0.005, 0.086, '#8f836a', rot);
  const corner = (k) => rot + (k * Math.PI) / 2;
  for (let k = 0; k < 4; k++) {
    const a = corner(k);
    const sx = x + Math.cos(a) * 0.041;
    const sz = z - Math.sin(a) * 0.041;
    r._add('box', id, sx, top - 0.045, sz, 0.004, 0.024, 0.01, DARK, a);
  }
}

/** Rundbogen auf beiden Seiten des Tors und geöffnete Torflügel. */
export function gateDetail(r, id, x, z, base, width, rot, color) {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  for (const face of [-1, 1]) {
    const lz = face * 0.026;
    r._add('arch', id, x + sin * lz, base - 0.004, z + cos * lz, width, 0.084, 0.012, color, rot);
  }
  for (const side of [-1, 1]) {
    const lx = side * width * 0.31;
    r._add('box', id, x + cos * lx, base - 0.02, z - sin * lx, 0.006, 0.075, 0.042, WOOD, rot + side * 0.25);
  }
}
