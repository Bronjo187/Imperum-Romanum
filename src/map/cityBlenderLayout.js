// @ts-check

/**
 * Stellt die Blender-Bausteine auf die Plätze, die der CityEnsembleRenderer auch für die alte
 * Darstellung nutzt: gleiche Grundflächen und Höhen, damit Wege, Brücke, Truppen und Schiffe passen.
 * Reine Darstellung. `r` ist der CityEnsembleRenderer.
 */

import * as THREE from '../../vendor/three/three.module.min.js';
import { jitter } from './harborGeometry.js';
import { rand } from './cityDetail.js';
import { dirtPath, fieldBed, pavedRoad, townFloor } from './cityGroundParts.js';
import { radiusAt } from './cityShape.js';
import { plotCount } from './cityCountryside.js';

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

/** Flaches Geländeteil (fein und einfach); seine Ecken liegen schon in Weltkoordinaten. */
function flat(r, make) {
  put(r, { hi: make(false), lo: make(true) }, 0, 0, 0);
}

export function paved(r, points, width, height = (x, z) => r._height(x, z)) {
  flat(r, (simple) => pavedRoad(points, width, height, simple));
}

export function dirt(r, points, width) {
  flat(r, (simple) => dirtPath(points, width, (x, z) => r._height(x, z), simple));
}

// ------------------------------------------------------------------ Stadt

const FLOORS = { rome: '#c3a975', greek: '#d0c29c', punic: '#d1b278', etruscan: '#b9a06b', samnite: '#a39a76' };

/** Lehm- und Kiesboden zwischen den Häusern; Stellen im Wasser werden knapp darüber gehalten. */
export function floor(r, culture, cx, cz, shape) {
  const water = r._grid.waterSurfaceY + 0.02;
  const height = (x, z) => Math.max(water, r._height(x, z));
  flat(r, (simple) => townFloor(cx, cz, shape, height, FLOORS[culture] || FLOORS.etruscan, simple));
}

/** Mauerzug von (px, pz) nach (qx, qz), in Stücken dem Gelände folgend; Wehrgang nach außen. */
export function wall(r, culture, px, pz, qx, qz) {
  const rot = -Math.atan2(qz - pz, qx - px) + Math.PI;
  const len = Math.hypot(qx - px, qz - pz);
  const count = Math.max(1, Math.round(len / 0.2));
  for (let i = 0; i < count; i++) {
    const at = (t) => [px + (qx - px) * t, pz + (qz - pz) * t];
    const [ax, az] = at(i / count);
    const [bx, bz] = at((i + 1) / count);
    const h0 = r._height(ax, az);
    const h1 = r._height(bx, bz);
    const low = Math.min(h0, h1) - 0.25;
    const top = Math.max(h0, h1) + 0.085;
    put(r, `${culture}.wall`, (ax + bx) / 2, low, (az + bz) / 2, rot, len / count + 0.008, top - low, 1);
    put(r, `${culture}.crest`, (ax + bx) / 2, top, (az + bz) / 2, rot, len / count + 0.008);
  }
}

export function tower(r, culture, x, z, rot, scale = 1) {
  const y = r._height(x, z);
  const top = y + 0.145 * scale;
  put(r, `${culture}.tower`, x, y - 0.25, z, rot, scale, top - y + 0.25, scale);
  put(r, `${culture}.towercap`, x, top, z, rot, scale, scale, scale);
}

export function center(r, culture, cx, cz, low, top, rot) {
  put(r, `${culture}.terrace`, cx, low, cz, rot, 0.95, top - low, 0.95);
  put(r, `${culture}.terracetop`, cx, top, cz, rot, 0.95, 1, 0.95);
  put(r, `${culture}.temple`, cx, top, cz, rot);
  put(r, `${culture}.forum`, cx, top, cz, rot);
}

/** Roms offener Forumsplatz mit zwei Säulentempeln; die Fronten zeigen nach Süden. */
export function forum(r, city) {
  const cx = city.x;
  const cz = city.z + 0.02;
  let top = -Infinity;
  for (const dx of [-0.25, 0, 0.25]) for (const dz of [-0.17, 0, 0.17]) top = Math.max(top, r._height(cx + dx, cz + dz));
  top += 0.012;
  put(r, 'rome.plaza', cx, top, cz, 0, 1.12);
  put(r, 'rome.temple', cx - 0.115, top + 0.004, cz - 0.085, 0, 1.05, 1.05, 1.05);
  put(r, 'rome.shrine', cx + 0.135, top + 0.004, cz - 0.075, 0);
  return top;
}

const SIZES = [[0.064, 0.046], [0.056, 0.048], [0.096, 0.04], [0.086, 0.07], [0.094, 0.09], [0.05, 0.048]];
/** Häufigkeit der Haustypen. */
const MIX = [0, 0, 1, 2, 3, 5, 0, 1, 2, 5, 4, 3];

function distanceTo(x, z, [ax, az], [bx, bz]) {
  const dx = bx - ax;
  const dz = bz - az;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
}

/**
 * Dicht gedrängte Häuser im Mauerring. Griechen und Punier bauen im rechtwinkligen Raster,
 * die Italiker gewachsen; `blocked(x, z, r)` hält Plätze, Straßen und Monumente frei.
 */
export function houses(r, { seed, culture, cx, cz, shape, count, blocked }) {
  const gridded = culture === 'greek' || culture === 'punic';
  const theta = rand(seed, 3, 241) * 1.2 - 0.6;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const taken = [];
  for (let i = 0; i < count * 30 && taken.length < count; i++) {
    let variant = MIX[Math.floor(rand(seed, i, 251) * MIX.length) % MIX.length];
    // Spät nur noch kleine Häuser: sie füllen die Lücken
    if (i > count * 12) variant = i & 1 ? 5 : 0;
    const a = rand(seed, i, 257) * Math.PI * 2;
    let rad = Math.sqrt(rand(seed, i, 263)) * radiusAt(shape, cx, cz, a);
    let x = cx + Math.cos(a) * rad;
    let z = cz + Math.sin(a) * rad;
    let rot;
    if (gridded) {
      const u = Math.round(((x - cx) * cos + (z - cz) * sin) / 0.082) * 0.082;
      const v = Math.round(((z - cz) * cos - (x - cx) * sin) / 0.066) * 0.066;
      x = cx + cos * u - sin * v;
      z = cz + sin * u + cos * v;
      rot = -theta + (rand(seed, i, 269) < 0.5 ? 0 : Math.PI);
    } else {
      rot = -a - Math.PI / 2 + (rand(seed, i, 269) - 0.5) * 0.8 + (rand(seed, i, 271) < 0.25 ? Math.PI / 2 : 0);
    }
    rad = Math.hypot(x - cx, z - cz);
    const [w, d] = SIZES[variant];
    const size = (w + d) * 0.245;
    if (rad > radiusAt(shape, cx, cz, Math.atan2(z - cz, x - cx)) - 0.035 - size) continue;
    if (blocked(x, z, size)) continue;
    if (taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + size)) continue;
    if (r._onWater(x, z) || r._nearRiver(x, z, 0.02)) continue;
    const tall = 0.9 + rand(seed, i, 277) * 0.3;
    const y = ground(r, `${culture}.dense${variant}`, x, z, rot, 1, tall, 1, TONES[i & 3]);
    taken.push({ x, z, r: size, y });
  }
  return taken;
}

export function monument(r, kind, x, z, rot) {
  let top = -Infinity;
  for (const dx of [-0.15, 0, 0.15]) for (const dz of [-0.08, 0.08]) top = Math.max(top, r._height(x + dx, z + dz));
  if (kind === 'theatre') ground(r, 'greek.theatre', x, z, rot);
  else put(r, 'rome.circus', x, top, z, rot, 0.9, 0.9, 0.9);
}

/** Bogenreihe von (ax, az) aus dem Umland bis an die Mauer; `line` kommt aus `aqueductLine`. */
export function aqueduct(r, line) {
  const { x, z, angle, count, top } = line;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  for (let i = 0; i <= count; i++) {
    const px = x + cos * i * 0.12;
    const pz = z + sin * i * 0.12;
    const low = r._height(px, pz) - 0.12;
    put(r, 'rome.aqpier', px, low, pz, -angle, 1, Math.max(0.02, top - 0.066 - low), 1);
    if (i < count) put(r, 'rome.aqspan', px + cos * 0.06, top, pz + sin * 0.06, -angle);
  }
}

/** Verlauf einer Wasserleitung: endet vor Wasser, Flüssen und steilem Gelände. */
export function aqueductLine(r, cx, cz, shape, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const from = radiusAt(shape, cx, cz, angle) + 0.01;
  const x = cx + cos * from;
  const z = cz + sin * from;
  const base = r._height(x, z);
  let top = base + 0.14;
  let count = 0;
  while (count < 19) {
    const d = (count + 1) * 0.12;
    const px = x + cos * d;
    const pz = z + sin * d;
    const h = r._height(px, pz);
    if (r._onWater(px, pz) || r._nearRiver(px, pz, 0.08) || h > base + 0.3) break;
    top = Math.max(top, h + 0.09);
    count++;
  }
  return { x, z, angle, count, top, end: [x + cos * count * 0.12, z + sin * count * 0.12] };
}

// ------------------------------------------------------------------ Umland

const LOOKS = {
  grain: { crest: ['#e3b64a', '#d4a23a', '#edc55c'], furrow: '#a57c2e', pitch: 0.033, rise: 0.012 },
  plowed: { crest: ['#97693c', '#8a5e35'], furrow: '#5f3f24', pitch: 0.035, rise: 0.008 },
  vine: { crest: ['#bd9a62', '#b39059'], furrow: '#8f7444', pitch: 0.055, rise: 0 },
  olive: { crest: ['#a9a557', '#a19f52'], furrow: '#8d8c48', pitch: 0.09, rise: 0 },
};

/** Geländeteile je Parzelle sind unveränderlich und werden nur einmal erzeugt. */
const beds = new WeakMap();

function plot(r, p, culture, seed) {
  const cos = Math.cos(p.angle);
  const sin = Math.sin(p.angle);
  const at = (u, v) => [p.x + cos * u - sin * v, p.z + sin * u + cos * v];
  const tree = (name, u, v, k, size = 1) => {
    const [x, z] = at(u, v);
    const s = size * (0.85 + rand(seed, k, 281) * 0.3);
    ground(r, `nat.${name}`, x, z, rand(seed, k, 283) * 6.28, s, s, s);
  };

  if (p.kind === 'villa') {
    put(r, `${culture}.villa`, p.x, p.high + 0.004, p.z, -p.angle);
    for (let i = 0; i < 4; i++) tree('cypress', -p.w / 2 + 0.01, -p.d / 2 + 0.02 + i * 0.06, p.n * 40 + i, 0.8);
    tree('pine', p.w / 2 - 0.02, -p.d * 0.32, p.n * 40 + 8);
    tree('pine', p.w / 2 - 0.04, p.d * 0.3, p.n * 40 + 9, 0.8);
  } else {
    let bed = beds.get(p);
    if (!bed) {
      const height = (x, z) => r._height(x, z);
      beds.set(p, (bed = { hi: fieldBed(p, LOOKS[p.kind], height, false), lo: fieldBed(p, LOOKS[p.kind], height, true) }));
    }
    put(r, bed, 0, 0, 0);
    if (p.kind === 'vine') {
      const rows = Math.round(p.d / LOOKS.vine.pitch);
      const per = Math.floor(p.w / 0.07);
      for (let row = 0; row < rows; row++) {
        for (let i = 0; i < per; i++) {
          const [x, z] = at((i - (per - 1) / 2) * 0.07, -p.d / 2 + ((row + 0.5) / rows) * p.d);
          ground(r, 'nat.vine', x, z, -p.angle);
        }
      }
    } else if (p.kind === 'olive') {
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 3; j++) tree('olive', (i - 1.5) * p.w * 0.24, (j - 1) * p.d * 0.33, p.n * 40 + i * 3 + j);
      }
    }
  }

  // Erdweg an der Längsseite, gelegentlich eine Baumreihe am Rand
  const side = p.n % 2 ? 1 : -1;
  const [ax, az] = at(-p.w / 2 - 0.04, side * (p.d / 2 + 0.03));
  const [bx, bz] = at(p.w / 2 + 0.05, side * (p.d / 2 + 0.03));
  if ([[ax, az], [(ax + bx) / 2, (az + bz) / 2], [bx, bz]].every(([x, z]) => !r._onWater(x, z) && !r._nearRiver(x, z, 0.04))) {
    dirt(r, [{ x: ax, z: az }, { x: bx, z: bz }], 0.036);
  }
  if (p.n % 5 === 3) {
    for (let i = 0; i < 3; i++) tree(p.n % 2 ? 'cypress' : 'pine', p.w / 2 + 0.035, (i - 1) * p.d * 0.32, p.n * 40 + 20 + i, 0.85);
  }
}

export function countryside(r, city, plots, culture, seed) {
  const active = Math.min(plots.length, plotCount(city));
  for (let i = 0; i < active; i++) plot(r, plots[i], culture, seed);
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
  const grand = city?.id === 'rome';
  const tall = grand ? 1.3 : 1;
  at(`${culture}.lighthouse`, lightA, front(lightA) - 0.035, quayTop, seaward, tall, tall, tall);
  if (grand) at(`${culture}.pier`, -0.4, front(-0.4) - 0.01, waterY, seaward, 0.85, 1, 0.8);
  if (q.beacon) {
    const [x, z] = world(lightA, front(lightA) - 0.035);
    r._effect('beacon', id, x, quayTop + 0.2 * tall, z);
  }

  // Speicherhäuser hinter dem Kai, nur auf festem Land und außerhalb der Stadtmauer
  const sheds = [[-0.36, 0.19], [-0.18, 0.2], [0.21, 0.2]];
  if (q.big) sheds.push([-0.27, 0.34], [0.33, 0.33]);
  if (grand) sheds.push([-0.47, 0.34], [-0.11, 0.38], [0.5, 0.2]);
  for (const [a, back] of sheds) {
    const [x, z] = world(a, front(a) - back);
    const y = r._height(x, z);
    if (r._onWater(x, z) || r._nearRiver(x, z, 0.06) || (city && Math.hypot(x - city.x, z - city.z) < 0.9)) continue;
    if (r.road && city?.id === 'rome' && r.roadDistance(x, z) < 0.11) continue;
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
