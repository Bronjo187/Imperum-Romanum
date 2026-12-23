// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { createGroundRing } from './groundRing.js';

/** Schmale Marschlinie mit runden Ecken, laufenden Winkeln, flacher Spitze und dünnem Zielring. */

const MAX_DENSE = 4096;
const MAX_SAMPLES = 1024;
const SAMPLE_STEP = 0.3;
const CORNER_STEPS = 6;
const CORNER_RADIUS = 1.1;
const LIFT = 0.12;
/** Halbe Linienbreite in Bildpunkten, begrenzt in Welteinheiten (nah nicht riesig, weit sichtbar). */
const HALF_WIDTH_PX = 4;
const MIN_HALF_WIDTH = 0.03;
const MAX_HALF_WIDTH = 0.45;
/** Abstand der Winkel als Vielfaches der halben Breite. */
const CHEVRON_PERIOD = 7;

/**
 * Kachelbare Linientextur: blasse Mitte, dunkler Saum (Kontrast auf Meer und Land), heller Winkel.
 * Die Farbe kommt aus dem Material.
 */
export function createPathTexture() {
  const w = 64;
  const h = 32;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const side = Math.abs((y + 0.5) / h - 0.5) * 2; // 0 Mitte, 1 Rand
    for (let x = 0; x < w; x++) {
      const tip = (x + 0.5) / w + side * 0.22;
      let tone = 215;
      let alpha = 135;
      if (side > 0.68) {
        tone = 25;
        alpha = side > 0.9 ? 60 : 130;
      } else if (tip > 0.42 && tip < 0.68) {
        tone = 255;
        alpha = 255;
      }
      const i = (y * w + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = tone;
      data[i + 3] = alpha;
    }
  }
  const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/** Flache Pfeilspitze in der XZ-Ebene, Spitze bei +Z = 0. */
export function createPathHeadGeometry() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([0, 0, 0, -0.75, 0, -1.3, 0, 0, -0.95, 0.75, 0, -1.3], 3)
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}

// Gemeinsame Zwischenpuffer (Zero-GC)
const dense = new Float32Array(MAX_DENSE * 2);
const lengths = new Float32Array(MAX_DENSE);
let denseCount = 0;
const spot = { x: 0, z: 0 };

function push(x, z) {
  if (denseCount >= MAX_DENSE) return;
  if (denseCount > 0) {
    const px = dense[denseCount * 2 - 2];
    const pz = dense[denseCount * 2 - 1];
    const d = Math.hypot(x - px, z - pz);
    if (d < 1e-4) return;
    lengths[denseCount] = lengths[denseCount - 1] + d;
  } else {
    lengths[0] = 0;
  }
  dense[denseCount * 2] = x;
  dense[denseCount * 2 + 1] = z;
  denseCount++;
}

/** Wegpunkte mit weich gerundeten Ecken in den Zwischenpuffer schreiben. */
function smooth(points, count) {
  denseCount = 0;
  push(points[0], points[1]);
  for (let i = 1; i < count - 1; i++) {
    const x = points[i * 2];
    const z = points[i * 2 + 1];
    const ax = points[i * 2 - 2] - x;
    const az = points[i * 2 - 1] - z;
    const bx = points[i * 2 + 2] - x;
    const bz = points[i * 2 + 3] - z;
    const al = Math.hypot(ax, az);
    const bl = Math.hypot(bx, bz);
    if (al < 1e-4 || bl < 1e-4) continue;
    const ra = Math.min(CORNER_RADIUS, al * 0.5) / al;
    const rb = Math.min(CORNER_RADIUS, bl * 0.5) / bl;
    for (let k = 0; k <= CORNER_STEPS; k++) {
      const t = k / CORNER_STEPS;
      const u = (1 - t) * (1 - t);
      const v = t * t;
      push(x + ax * ra * u + bx * rb * v, z + az * ra * u + bz * rb * v);
    }
  }
  push(points[count * 2 - 2], points[count * 2 - 1]);
}

/** Punkt bei Bogenlänge `s`; `from` ist ein Startindex für die Suche. */
function pointAt(s, from) {
  let i = from;
  while (i > 1 && lengths[i - 1] > s) i--;
  while (i < denseCount - 1 && lengths[i] < s) i++;
  const a = i - 1;
  const t = Math.max(0, Math.min(1, (s - lengths[a]) / (lengths[i] - lengths[a] || 1)));
  spot.x = dense[a * 2] + (dense[i * 2] - dense[a * 2]) * t;
  spot.z = dense[a * 2 + 1] + (dense[i * 2 + 1] - dense[a * 2 + 1]) * t;
  return i;
}

/**
 * @param {THREE.BufferGeometry} headGeometry geteilte Pfeilspitze
 */
export function createPathLine(headGeometry) {
  const group = new THREE.Group();
  group.visible = false;

  const position = new THREE.BufferAttribute(new Float32Array(MAX_SAMPLES * 6), 3);
  const uv = new THREE.BufferAttribute(new Float32Array(MAX_SAMPLES * 4), 2);
  position.setUsage(THREE.DynamicDrawUsage);
  uv.setUsage(THREE.DynamicDrawUsage);
  const index = new Uint16Array((MAX_SAMPLES - 1) * 6);
  for (let i = 0; i < MAX_SAMPLES - 1; i++) {
    const v = i * 2;
    index.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], i * 6);
  }
  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute('position', position);
  lineGeometry.setAttribute('uv', uv);
  lineGeometry.setIndex(new THREE.BufferAttribute(index, 1));
  lineGeometry.setDrawRange(0, 0);

  const line = new THREE.Mesh(lineGeometry);
  line.frustumCulled = false;
  line.renderOrder = 9;
  const head = new THREE.Mesh(headGeometry);
  head.renderOrder = 9;
  const ring = createGroundRing();
  ring.mesh.renderOrder = 9;
  group.add(line, head, ring.mesh);

  /**
   * @param {object} p
   * @param {ArrayLike<number>} p.points x/z-Paare, erster Punkt = Einheit
   * @param {number} p.count Anzahl Punkte (>= 2)
   * @param {number} p.startGap Freiraum rund um die Einheit
   * @param {THREE.Camera & { fov?: number }} p.camera
   * @param {number} p.viewHeight Höhe der Zeichenfläche in Bildpunkten
   * @param {(x: number, z: number) => number} p.height sichtbare Höhe inkl. Wasser
   * @param {THREE.Material} p.lineMaterial
   * @param {THREE.Material} p.solidMaterial
   */
  function show({ points, count, startGap, camera, viewHeight, height, lineMaterial, solidMaterial }) {
    smooth(points, count);
    const total = denseCount > 1 ? lengths[denseCount - 1] : 0;
    if (total <= startGap) {
      group.visible = false;
      return;
    }
    const pxScale =
      (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov || 42) / 2) * HALF_WIDTH_PX) / Math.max(1, viewHeight);
    const halfWidthAt = (x, y, z) =>
      Math.max(
        MIN_HALF_WIDTH,
        Math.min(MAX_HALF_WIDTH, Math.hypot(x - camera.position.x, y - camera.position.y, z - camera.position.z) * pxScale)
      );

    // Zielring und Spitze
    const tx = dense[denseCount * 2 - 2];
    const tz = dense[denseCount * 2 - 1];
    const endWidth = halfWidthAt(tx, height(tx, tz), tz);
    const ringRadius = endWidth * 3.2;
    line.material = lineMaterial;
    head.material = solidMaterial;
    ring.show(solidMaterial, tx, tz, ringRadius, endWidth * 0.8, height);

    const headSize = endWidth * 2.8;
    const tipAt = total - ringRadius * 1.15;
    const endAt = tipAt - headSize * 0.8;
    head.visible = tipAt > startGap;
    if (head.visible) {
      const i = pointAt(tipAt, denseCount - 1);
      const hx = spot.x;
      const hz = spot.z;
      pointAt(Math.max(0, tipAt - headSize), i);
      head.rotation.y = Math.atan2(hx - spot.x, hz - spot.z);
      head.position.set(hx, height(hx, hz) + LIFT + 0.04, hz);
      head.scale.setScalar(headSize);
    }

    // Band vom Ziel rückwärts aufbauen, damit die Winkel nicht mit der Einheit wandern
    const span = endAt - startGap;
    let samples = 0;
    if (span > 0.05) {
      samples = Math.min(MAX_SAMPLES, Math.ceil(span / SAMPLE_STEP) + 1);
      const step = span / (samples - 1);
      let cursor = denseCount - 1;
      let u = 0;
      for (let n = 0; n < samples; n++) {
        const s = endAt - n * step;
        cursor = pointAt(Math.min(total, s + 0.15), cursor);
        const fx = spot.x;
        const fz = spot.z;
        cursor = pointAt(Math.max(0, s - 0.15), cursor);
        const bx = spot.x;
        const bz = spot.z;
        cursor = pointAt(s, cursor);
        const x = spot.x;
        const z = spot.z;
        const tl = Math.hypot(fx - bx, fz - bz) || 1;
        const w = halfWidthAt(x, height(x, z), z);
        const px = (-(fz - bz) / tl) * w;
        const pz = ((fx - bx) / tl) * w;
        if (n > 0) u -= step / (w * CHEVRON_PERIOD);
        position.setXYZ(n * 2, x + px, height(x + px, z + pz) + LIFT, z + pz);
        position.setXYZ(n * 2 + 1, x - px, height(x - px, z - pz) + LIFT, z - pz);
        uv.setXY(n * 2, u, 0);
        uv.setXY(n * 2 + 1, u, 1);
      }
      position.needsUpdate = true;
      uv.needsUpdate = true;
    }
    lineGeometry.setDrawRange(0, Math.max(0, samples - 1) * 6);
    group.visible = true;
  }

  return { group, lineGeometry, ringGeometry: ring.geometry, show };
}
