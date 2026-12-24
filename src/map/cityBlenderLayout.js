// @ts-check

/**
 * Stellt die Blender-Bausteine auf die Plätze, die der CityEnsembleRenderer auch für die alte
 * Darstellung nutzt: gleiche Grundflächen und Höhen, damit Wege, Brücke, Truppen und Schiffe passen.
 * Reine Darstellung. `r` ist der CityEnsembleRenderer.
 */

import * as THREE from '../../vendor/three/three.module.min.js';
import { jitter } from './harborGeometry.js';
import { rand } from './cityDetail.js';

const PAVE = ['#bcae90', '#ad9f83'];

/** Leichte Helligkeitswechsel, damit kein Haus dem anderen gleicht. */
const TONES = [1, 0.93, 1.06, 0.97].map((k) => new THREE.Color(k, k, k));

function put(r, name, x, y, z, rot = 0, sx = 1, sy = 1, sz = 1, tint = null) {
  r._items.push([name, x, y, z, rot, sx, sy, sz, tint]);
}

/** Baustein auf dem Gelände. */
function ground(r, name, x, z, rot = 0, sx = 1, sy = 1, sz = 1, tint = null) {
  const y = r._height(x, z);
  put(r, name, x, y, z, rot, sx, sy, sz, tint);
  return y;
}

export function house(r, culture, x, z, w, body, d, rot, variant, tone) {
  return ground(r, `${culture}.house${variant & 3}`, x, z, rot, w / 0.083, body / 0.082, d / 0.058, TONES[tone & 3]) + body;
}

// ------------------------------------------------------------------ Stadt

/** Mauerstück zwischen (px, pz) und (qx, qz); Wehrgang nach außen. */
export function wall(r, culture, px, pz, qx, qz, low, top) {
  const rot = -Math.atan2(qz - pz, qx - px) + Math.PI;
  const len = Math.hypot(qx - px, qz - pz);
  const x = (px + qx) / 2;
  const z = (pz + qz) / 2;
  put(r, `${culture}.wall`, x, low, z, rot, len + 0.008, top - low, 1);
  put(r, `${culture}.crest`, x, top, z, rot, len + 0.008);
}

export function tower(r, culture, x, z, rot) {
  const y = r._height(x, z);
  const top = y + 0.125;
  put(r, `${culture}.tower`, x, y - 0.25, z, rot, 1, top - y + 0.25, 1);
  put(r, `${culture}.towercap`, x, top, z, rot);
}

export function center(r, culture, cx, cz, low, top, rot) {
  put(r, `${culture}.terrace`, cx, low, cz, rot, 0.95, top - low, 0.95);
  put(r, `${culture}.terracetop`, cx, top, cz, rot, 0.95, 1, 0.95);
  put(r, `${culture}.temple`, cx, top, cz, rot);
  put(r, `${culture}.forum`, cx, top, cz, rot);
}

export function monument(r, kind, cx, cz, angle) {
  if (kind === 'theatre') ground(r, 'greek.theatre', cx + Math.cos(angle) * 0.3, cz + Math.sin(angle) * 0.3, -angle);
  else ground(r, 'rome.arena', cx + Math.cos(angle) * 0.33, cz + Math.sin(angle) * 0.33);
}

export function aqueduct(r, cx, cz, angle) {
  let top = -Infinity;
  for (let i = 0; i < 4; i++) {
    const d = 0.56 + i * 0.09;
    top = Math.max(top, r._height(cx + Math.cos(angle) * d, cz + Math.sin(angle) * d) + 0.12);
  }
  put(r, 'rome.aqueduct', cx, top, cz, -angle);
}

/** Kleine Häuser in den Lücken (auch in der Ferne) und, nur nah, Gassen zu Toren und Ringgasse. */
export function quarter(r, city, { seed, culture, front, gateAngles, monumentAngle, houses }) {
  const cx = city.x;
  const cz = city.z;
  const apart = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

  const paving = (x, z, len, width, rot, color) => {
    if (r._onWater(x, z) || r._nearRiver(x, z, 0.02)) return;
    const y = r._height(x, z);
    r._nearOnly(() => r._add('box', city.id, x, y - 0.03, z, len, 0.036, width, color, rot));
  };
  for (const a of gateAngles) {
    for (let s = 0; s < 7; s++) {
      const rad = 0.235 + s * 0.043;
      paving(cx + Math.cos(a) * rad, cz + Math.sin(a) * rad, 0.047, 0.046, -a, PAVE[s % 2]);
    }
  }
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    if (monumentAngle !== null && apart(a, monumentAngle) < 0.52) continue;
    paving(cx + Math.cos(a) * 0.345, cz + Math.sin(a) * 0.345, 0.058, 0.026, -a - Math.PI / 2, PAVE[i % 2]);
  }

  const taken = houses.map((h) => ({ x: h.x, z: h.z, r: Math.max(h.w, h.d) * 0.5 }));
  let placed = 0;
  for (let i = 0; i < 260 && placed < 22; i++) {
    const a = rand(seed, i, 31) * Math.PI * 2;
    const rad = 0.255 + rand(seed, i, 37) * 0.2;
    const x = cx + Math.cos(a) * rad;
    const z = cz + Math.sin(a) * rad;
    const w = 0.04 + rand(seed, i, 41) * 0.022;
    const d = 0.032 + rand(seed, i, 43) * 0.012;
    if (gateAngles.some((g) => apart(a, g) * rad < 0.045) || apart(a, front) * rad < 0.05) continue;
    if (monumentAngle !== null && apart(a, monumentAngle) < 0.55) continue;
    if (Math.abs(rad - 0.345) < 0.033) continue;
    if (taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + w * 0.48)) continue;
    if (r._onWater(x, z) || r._nearRiver(x, z, 0.03)) continue;
    taken.push({ x, z, r: w * 0.5 });
    placed++;
    const body = rand(seed, i, 47) < 0.25 ? 0.068 : 0.038 + rand(seed, i, 53) * 0.018;
    const rot = -a - Math.PI / 2 + (rand(seed, i, 59) - 0.5) * 0.7;
    ground(r, `${culture}.hut${i & 1}`, x, z, rot, w / 0.05, body / 0.046, d / 0.038, TONES[(i >> 1) & 3]);
  }
}

// ------------------------------------------------------------------ Lager

export function camp(r, site, style, seed) {
  const cx = site.x;
  const cz = site.z;
  const tone = (hex) => new THREE.Color(hex);
  const stake = tone(style.stake);
  for (let i = 0; i < 46; i++) {
    const a = (i / 46) * Math.PI * 2;
    // Tor nach Süden
    if (a > 1.23 && a < 1.9) continue;
    const x = cx + Math.cos(a) * 0.42;
    const z = cz + Math.sin(a) * 0.42;
    if (!r._onWater(x, z)) ground(r, 'camp.stake', x, z, i, 1, 0.9 + rand(seed, i, 71) * 0.2, 1, stake);
  }
  const tents = style.tents.map(tone);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.25;
    const x = cx + Math.cos(a) * 0.26;
    const z = cz + Math.sin(a) * 0.26;
    if (r._onWater(x, z)) continue;
    const size = 0.12 + rand(seed, i, 3) * 0.03;
    ground(r, 'camp.tent', x, z, Math.atan2(-Math.cos(a), -Math.sin(a)), size, size, size, tents[i % 3]);
  }
  const y = ground(r, 'camp.chief', cx, cz - 0.07, 0, 1, 1, 1, tents[0]);
  put(r, 'camp.chiefroof', cx, y, cz - 0.07, 0, 1, 1, 1, tone(style.chief));
  const fy = ground(r, 'camp.fire', cx, cz + 0.11);
  r._effect('campfire', site.id, cx, fy + 0.045, cz + 0.11);
  const py = ground(r, 'camp.pole', cx + 0.11, cz + 0.05);
  put(r, 'camp.banner', cx + 0.11, py, cz + 0.05, 0, 1, 1, 1, tone(style.banner));
}

// ------------------------------------------------------------------ Häfen

/**
 * Kai, Molen, Speicher, Steg, Kran und Leuchtfeuer entlang der Uferlinie.
 * `q` kommt aus `_layoutQuay`: die schon gesweepte Böschung `g` samt Verlaufsfunktionen.
 */
export function harbor(r, h, q) {
  const { culture, g, front, topAt, along, world, quayTop, half, city } = q;
  const id = h.owner;
  const waterY = r._grid.waterSurfaceY;
  const seaward = Math.atan2(h.sx, h.sz);
  const port = r._grid.getPort(id);
  const at = (name, a, o, y, rot = seaward, sx = 1, sy = 1, sz = 1, tint = null) => {
    const [x, z] = world(a, o);
    put(r, name, x, y, z, rot, sx, sy, sz, tint);
  };
  const foam = (x, z, w, d, rot, phase) => {
    r._add('foam', id, x, waterY + 0.013, z, w, 1, d, '#ffffff', rot, true);
    r._parts.foam[r._parts.foam.length - 1].phase = phase;
  };

  // Quaderfront
  for (let i = 0; i < 12; i++) {
    const a = -0.51 + i * 0.093;
    const top = topAt(a);
    at(`${culture}.quayblock`, a, front(a) + 0.002, top, along(a) + Math.PI, 0.1, Math.min(1, (top - waterY) / 0.09));
    if (i % 2 === 0) at(`${culture}.bollard`, a, front(a) - 0.022, top);
  }
  // Uferfelsen: dicht an den auslaufenden Enden, vereinzelt am Mauerfuß
  // Weniger, aber sehr unterschiedlich große Blöcke, etwas eingesunken
  for (let i = 0; i < 22; i++) {
    const end = i < 16;
    const a = end ? (i % 2 ? 1 : -1) * (half - 0.11 + jitter(i, 11) * 0.22) : (jitter(i, 13) - 0.5) * 1.1;
    const o = front(Math.max(-half, Math.min(half, a))) + (end ? 0.09 - jitter(i, 17) * 0.19 : 0.085 + jitter(i, 17) * 0.035);
    const [x, z] = world(a, o);
    const size = 0.016 + jitter(i, 19) ** 2 * (end ? 0.062 : 0.03);
    const y = Math.max(waterY - 0.006, Math.min(r._height(x, z), waterY + 0.1)) - size * 0.2;
    put(r, `rock${i % 3}`, x, y, z, jitter(i, 23) * 6.28, size, size * (0.75 + jitter(i, 29) * 0.5), size);
    if (i % 3 === 0 && r._onWater(x, z)) foam(x, z, size * 2 + 0.12, size * 2 + 0.12, i, i);
  }

  const o0 = front(0) - 0.01;
  at(`${culture}.pier`, 0, o0, waterY);
  at(`${culture}.cargo`, -0.27, front(-0.27) - 0.085, topAt(-0.27), along(-0.27) + Math.PI);
  at(`${culture}.cargo`, 0.15, front(0.15) - 0.09, topAt(0.15), along(0.15) + Math.PI);
  at(`${culture}.crane`, 0.27, front(0.27) - 0.045, topAt(0.27));
  const lightA = 0.43;
  at(`${culture}.lighthouse`, lightA, front(lightA) - 0.035, quayTop);
  if (q.beacon) {
    const [x, z] = world(lightA, front(lightA) - 0.035);
    r._effect('beacon', id, x, quayTop + 0.2, z);
  }

  // Speicherhäuser hinter dem Kai, nur auf festem Land und außerhalb der Stadtmauer
  const sheds = [[-0.36, 0.19], [-0.18, 0.2], [0.21, 0.2]];
  if (q.big) sheds.push([-0.27, 0.34], [0.33, 0.33]);
  for (const [a, back] of sheds) {
    const [x, z] = world(a, front(a) - back);
    const y = r._height(x, z);
    if (r._onWater(x, z) || r._nearRiver(x, z, 0.06) || (city && Math.hypot(x - city.x, z - city.z) < 0.66)) continue;
    put(r, `${culture}.warehouse`, x, Math.min(y, quayTop + 0.05), z, seaward, 0.9, 1, 0.9);
    r._occupied.push({ x, z, r: 0.12 });
  }

  // Geschwungene Molen, nur ins offene Wasser und mit Abstand zum Liegeplatz der Flotte
  for (const side of [-1, 1]) {
    // Weicher Bogen (kubische Kurve) vom Kaiende hinaus und zur Hafenmitte
    const ctrl = [[0.6, front(side * 0.6) - 0.03], [0.68, 0.24], [0.6, 0.48], [0.38, 0.52]];
    const line = [];
    for (let i = 0; i <= 7; i++) {
      const t = i / 7;
      const w = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
      const mix = (k) => ctrl.reduce((sum, p, n) => sum + p[k] * w[n], 0);
      line.push(world(side * mix(0), mix(1)));
    }
    const clear = line.every(([x, z], i) => (i < 2 || r._onWater(x, z)) && (!port || Math.hypot(x - port.x, z - port.z) > 0.45));
    if (!clear) continue;
    for (let i = 1; i < line.length; i++) {
      const [ax, az] = line[i - 1];
      const [bx, bz] = line[i];
      const len = Math.hypot(bx - ax, bz - az);
      const rot = -Math.atan2(bz - az, bx - ax);
      put(r, `${culture}.mole`, (ax + bx) / 2, waterY, (az + bz) / 2, rot, len + 0.028);
      foam((ax + bx) / 2, (az + bz) / 2, len + 0.11, 0.2, rot, i);
    }
    const [x, z] = line[line.length - 1];
    put(r, `${culture}.molehead`, x, waterY, z);
    foam(x, z, 0.23, 0.23, 0, 4);
  }

  // Weg zur Stadt (Rom hat bereits die Straße mit Brücke)
  if (city && !(h.cityId === 'rome' && r.road)) r._harborPath(g, h, city, world(0, front(0) - 0.15), quayTop);
  // Die Böschung liegt relativ zum Hafenpunkt
  const earth = g.build().translate(h.x, 0, h.z);
  r._items.push([r._kit.adopt(earth), 0, 0, 0, 0, 1, 1, 1, null]);
}

/** Karthagos Kothon ist ein einziges Modell; y = 0 an der Wasserlinie. */
export function cothon(r, h) {
  put(r, 'punic.cothon', h.x, r._grid.waterSurfaceY, h.z, Math.atan2(h.sx, h.sz));
}
