// @ts-check

/**
 * Felder, Feldwege und Landstraßen werden in den Boden gemalt: Sie folgen damit jeder Welle des
 * Geländes, laufen weich aus und kosten weder Dreiecke noch Draw-Calls. Je Stadt liegt eine Kachel
 * auf einer gemeinsamen Zeichenfläche; verborgene oder zerstörte Städte blenden ihre Kachel aus.
 */

import * as THREE from '../../vendor/three/three.module.min.js';
import { EAST_X, NORTH_Z, WEST_X } from './italyGeography.js';

/** Halbe Kantenlänge einer Kachel in Welteinheiten. */
export const PAINT_HALF = 3.2;
const isCore = (s) => s.z >= NORTH_Z && s.x > WEST_X && s.x <= EAST_X;
/** Zwei Blätter: Kernraum fein, Osten und Westen gröber. Jeder Bildpunkt prüft nur die Städte seines Kartenteils. */
const SHEETS = Object.freeze([
  { tile: 1024, columns: 4, rows: 2, core: true },
  { tile: 400, columns: 10, rows: 8, core: false },
]);

/** Verteilt die Städte auf die beiden Blätter. */
export class GroundPaint {
  /** @param {Array<{ x: number, z: number }>} sites höchstens 8 im Kernraum und 80 außerhalb: Osten, Westen, Nordeuropa */
  constructor(sites) {
    const halves = [sites.filter(isCore), sites.filter((s) => !isCore(s))];
    this._sheets = halves.map((list, i) => new PaintSheet(list, SHEETS[i], i)).filter((s) => s.count > 0);
    this._places = sites.map((site) => {
      const sheet = this._sheets.find((s) => s.indexOf(site) >= 0);
      return sheet ? { sheet, index: sheet.indexOf(site) } : null;
    });
  }

  draw(index, key, paint) {
    const place = this._places[index];
    place?.sheet.draw(place.index, key, paint);
  }

  show(index, visible) {
    const place = this._places[index];
    place?.sheet.show(place.index, visible);
  }

  /** @param {THREE.Material} material */
  apply(material) {
    for (const sheet of this._sheets) sheet.apply(material);
  }
}

class PaintSheet {
  constructor(sites, { tile, columns, rows, core }, id) {
    Object.assign(this, { _tile: tile, _columns: columns, _rows: rows, _id: id });
    const south = sites.filter((s) => s.z >= NORTH_Z);
    const east = south.filter((s) => s.x > EAST_X).length;
    /** Shader: Bereich [x, y) der Liste, der am Bildpunkt in Frage kommt */
    this._range = core
      ? `vSurfPos.z >= ${NORTH_Z}.0 && vSurfPos.x > ${WEST_X}.0 && vSurfPos.x <= ${EAST_X}.0 ? ivec2(0, ${sites.length}) : ivec2(0)`
      : `vSurfPos.z < ${NORTH_Z}.0 ? ivec2(${south.length}, ${sites.length})`
        + ` : vSurfPos.x > ${EAST_X}.0 ? ivec2(0, ${east}) : vSurfPos.x < ${WEST_X}.0 ? ivec2(${east}, ${south.length}) : ivec2(0)`;
    this._scale = tile / (PAINT_HALF * 2);
    this._sites = sites.slice(0, columns * rows);
    this.count = this._sites.length;
    this._keys = this._sites.map(() => '');
    const canvas = globalThis.document?.createElement('canvas');
    if (canvas) {
      canvas.width = tile * columns;
      canvas.height = tile * rows;
    }
    this._ctx = canvas?.getContext('2d') ?? null;
    this._texture = canvas ? new THREE.CanvasTexture(canvas) : new THREE.Texture();
    this._texture.colorSpace = THREE.SRGBColorSpace;
    this._texture.flipY = false;
    this._texture.anisotropy = 8;
    this._uniforms = {
      [`uCityPaint${id}`]: { value: this._texture },
      [`uCityTiles${id}`]: { value: this._sites.map((s) => new THREE.Vector3(s.x, s.z, 0)) },
    };
  }

  indexOf(site) {
    return this._sites.indexOf(site);
  }

  /**
   * Malt die Kachel einer Stadt neu, wenn sich `key` geändert hat. `paint` zeichnet in
   * Weltkoordinaten (x nach rechts, z nach unten).
   * @param {number} index
   * @param {string} key
   * @param {(ctx: CanvasRenderingContext2D) => void} paint
   */
  draw(index, key, paint) {
    const ctx = this._ctx;
    const site = this._sites[index];
    if (!ctx || !site || this._keys[index] === key) return;
    this._keys[index] = key;
    const [TILE, SCALE] = [this._tile, this._scale];
    const left = (index % this._columns) * TILE;
    const top = Math.floor(index / this._columns) * TILE;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(left, top, TILE, TILE);
    ctx.beginPath();
    ctx.rect(left + 4, top + 4, TILE - 8, TILE - 8);
    ctx.clip();
    ctx.setTransform(SCALE, 0, 0, SCALE, left - (site.x - PAINT_HALF) * SCALE, top - (site.z - PAINT_HALF) * SCALE);
    paint(ctx);
    ctx.restore();
    this._texture.needsUpdate = true;
  }

  show(index, visible) {
    const tile = this._uniforms[`uCityTiles${this._id}`].value[index];
    if (tile) tile.z = visible ? 1 : 0;
  }

  /**
   * Nach den übrigen Boden-Shadern aufrufen (nutzt `vSurfPos`).
   * @param {THREE.Material} material
   */
  apply(material) {
    const count = this.count;
    const [paint, tiles] = [`uCityPaint${this._id}`, `uCityTiles${this._id}`];
    const [TILE, SCALE, COLUMNS, ROWS] = [this._tile, this._scale, this._columns, this._rows];
    const compile = material.onBeforeCompile;
    const baseKey = material.customProgramCacheKey();
    material.customProgramCacheKey = () => `${baseKey}|city-paint-v3-${this._id}-${count}`;
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      Object.assign(shader.uniforms, this._uniforms);
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', `uniform sampler2D ${paint};\nuniform vec3 ${tiles}[${count}];\nvoid main() {`)
        .replace(
          '#include <lights_physical_fragment>',
          `{
          // Ableitungen außerhalb der Verzweigung, sonst flackern die Mip-Stufen an Kachelrändern
          vec2 perUnit = vec2(${(SCALE / (TILE * COLUMNS)).toFixed(8)}, ${(SCALE / (TILE * ROWS)).toFixed(8)});
          vec2 dx = dFdx(vSurfPos.xz) * perUnit;
          vec2 dy = dFdy(vSurfPos.xz) * perUnit;
          ivec2 part = ${this._range};
          for (int i = part.x; i < part.y; i++) {
            vec2 local = (vSurfPos.xz - ${tiles}[i].xy) / ${(PAINT_HALF * 2).toFixed(2)} + 0.5;
            if (${tiles}[i].z < 0.5 || any(lessThan(local, vec2(0.0))) || any(greaterThan(local, vec2(1.0)))) continue;
            vec2 cell = vec2(mod(float(i), ${COLUMNS}.0), floor(float(i) / ${COLUMNS}.0));
            vec4 paint = textureGrad(${paint}, (cell + local) / vec2(${COLUMNS}.0, ${ROWS}.0), dx, dy);
            diffuseColor.rgb = mix(diffuseColor.rgb, paint.rgb, paint.a * smoothstep(0.16, 0.24, vSurfPos.y));
          }
        }
        #include <lights_physical_fragment>`
        );
    };
    material.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- Pinsel (Weltkoordinaten)

function trace(ctx, points, close = false) {
  ctx.beginPath();
  points.forEach(([x, z], i) => (i ? ctx.lineTo(x, z) : ctx.moveTo(x, z)));
  if (close) ctx.closePath();
}

/** Feld in Reihen, mit weich verlaufendem Rand. */
export function paintField(ctx, polygon, look, angle) {
  ctx.save();
  // Weicher Saum
  ctx.globalAlpha = 0.45;
  ctx.strokeStyle = look.ground;
  ctx.lineJoin = 'round';
  for (const width of [0.05, 0.03, 0.012]) {
    ctx.lineWidth = width;
    trace(ctx, polygon, true);
    ctx.stroke();
  }
  ctx.globalAlpha = 0.93;
  ctx.fillStyle = look.ground;
  trace(ctx, polygon, true);
  ctx.fill();
  ctx.clip();
  const cx = polygon.reduce((sum, p) => sum + p[0], 0) / polygon.length;
  const cz = polygon.reduce((sum, p) => sum + p[1], 0) / polygon.length;
  ctx.translate(cx, cz);
  ctx.rotate(angle);
  ctx.globalAlpha = 0.85;
  for (let row = -12, v = row * look.pitch; v < 0.55; row++, v = row * look.pitch) {
    ctx.fillStyle = look.rows[((row % look.rows.length) + look.rows.length) % look.rows.length];
    ctx.fillRect(-0.7, v, 1.4, look.pitch * look.share);
  }
  ctx.restore();
}

/** Schmaler Erdweg. */
export function paintPath(ctx, points, width = 0.04, alpha = 0.85) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [w, color, a] of [[width * 1.8, '#8f8248', 0.45], [width * 1.1, '#cdb37a', 1]]) {
    ctx.globalAlpha = a * alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    trace(ctx, points);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Landstraße entlang eines Linienzugs; die letzten `fade` Einheiten laufen ins Gelände aus.
 * @param {Array<[number, number]>} points
 */
export function paintRoad(ctx, points, { width = 0.07, paved = false, fade = 0 } = {}) {
  const steps = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, az] = points[i];
    const [bx, bz] = points[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.05));
    for (let s = 0; s < n; s++) {
      const a = s / n;
      const b = (s + 1) / n;
      steps.push([ax + (bx - ax) * a, az + (bz - az) * a, ax + (bx - ax) * b, az + (bz - az) * b]);
    }
  }
  const lengths = steps.map(([ax, az, bx, bz]) => Math.hypot(bx - ax, bz - az));
  let left = lengths.reduce((sum, l) => sum + l, 0);
  ctx.save();
  // Überlappende runde Enden würden sich im Auslauf aufaddieren, darum stumpf
  ctx.lineCap = 'butt';
  let along = 0;
  steps.forEach(([ax, az, bx, bz], i) => {
    const t = fade ? Math.max(0, Math.min(1, left / fade)) : 1;
    left -= lengths[i];
    along += lengths[i];
    const dx = (bx - ax) / (lengths[i] || 1);
    const dz = (bz - az) / (lengths[i] || 1);
    const stroke = (w, color, alpha) => {
      ctx.globalAlpha = alpha * t;
      ctx.strokeStyle = color;
      ctx.lineWidth = w * (0.55 + 0.45 * t);
      trace(ctx, [[ax - dx * 0.006, az - dz * 0.006], [bx + dx * 0.006, bz + dz * 0.006]]);
      ctx.stroke();
    };
    stroke(width * 1.35, '#8f8450', 0.45);
    stroke(width, paved ? '#beb193' : '#c0a670', 0.9);
    if (paved) {
      // Dezente Plattenfugen
      ctx.globalAlpha = 0.5 * t;
      ctx.strokeStyle = '#998b6d';
      ctx.lineWidth = 0.006;
      const nx = -dz * width * 0.46;
      const nz = dx * width * 0.46;
      trace(ctx, [[ax + nx, az + nz], [ax - nx, az - nz]]);
      ctx.stroke();
      if (Math.floor(along / 0.05) % 2) {
        trace(ctx, [[ax, az], [bx, bz]]);
        ctx.stroke();
      }
    }
  });
  ctx.restore();
}
