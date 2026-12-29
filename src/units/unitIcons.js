// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { FACTION_BORDER_STYLES } from '../map/territoryBorderRenderer.js';

/**
 * Fernansicht: Weit herausgezoomt ersetzen Piktogramm-Schilder (wie in Hearts of Iron)
 * die Figuren und Schiffe. Feld in Volksfarbe mit Zeichen, daneben die Kampfstärke.
 */

/** Kamera-Abstand: darüber Schilder, erst unter `HIDE` wieder Modelle (gegen Flackern). */
const SHOW_DISTANCE = 110;
const HIDE_DISTANCE = 100;
export const ICON_WIDTH_PX = 58;
const ICON_HEIGHT_PX = 26;
/** Zeichnung in doppelter Auflösung. */
const RES = 2;

export class UnitIcons {
  /** @param {THREE.Object3D} parent */
  constructor(parent) {
    this._parent = parent;
    this.active = false;
    this.used = 0;
    this._v = new THREE.Vector3();
    /** @type {{ sprite: THREE.Sprite, canvas: HTMLCanvasElement, key: string, left: number, right: number, top: number, bottom: number, id: number, own: boolean, strength: number, count: number }[]} */
    this.boxes = [];
    this._width = 1;
    this._height = 1;
  }

  /** @param {number} distance Kamera-Abstand */
  update(distance) {
    this.active = typeof document !== 'undefined' && distance > (this.active ? HIDE_DISTANCE : SHOW_DISTANCE);
    return this.active;
  }

  begin(viewWidth, viewHeight) {
    this.used = 0;
    this._width = Math.max(1, viewWidth);
    this._height = Math.max(1, viewHeight);
  }

  /**
   * @param {THREE.PerspectiveCamera} camera
   * @param {{ x: number, y: number, z: number }} world Standort der Einheit
   * @param {{ id: number, faction: string, sign: 'land' | 'sea' | 'cargo', embarked: boolean,
   *           strength: number, count: number, health: number, selected: boolean, fighting: boolean }} info
   */
  add(camera, world, info) {
    const p = this._v.set(world.x, world.y + 0.3, world.z).project(camera);
    if (p.z > 1) return;
    const x = ((p.x + 1) / 2) * this._width;
    let y = ((1 - p.y) / 2) * this._height;
    if (x < -ICON_WIDTH_PX || x > this._width + ICON_WIDTH_PX || y < -ICON_HEIGHT_PX || y > this._height + ICON_HEIGHT_PX) return;

    const box = this._box(this.used);
    box.left = x - ICON_WIDTH_PX / 2;
    box.right = x + ICON_WIDTH_PX / 2;
    // Schilder weichen einander nach oben aus
    for (let pass = 0; pass < this.used; pass++) {
      let moved = false;
      for (let i = 0; i < this.used; i++) {
        const o = this.boxes[i];
        if (box.left < o.right && box.right > o.left && y - ICON_HEIGHT_PX / 2 < o.bottom && y + ICON_HEIGHT_PX / 2 > o.top) {
          y = o.top - 1 - ICON_HEIGHT_PX / 2;
          moved = true;
        }
      }
      if (!moved) break;
    }
    box.top = y - ICON_HEIGHT_PX / 2;
    box.bottom = y + ICON_HEIGHT_PX / 2;
    box.id = info.id;
    box.own = info.faction === 'rome';
    box.strength = info.strength;
    box.count = info.count;
    this._draw(box, info);

    box.sprite.position.set((x / this._width) * 2 - 1, 1 - (y / this._height) * 2, p.z).unproject(camera);
    const unitsPerPixel = (2 * Math.tan((camera.fov * Math.PI) / 360)) / this._height;
    box.sprite.scale.set(ICON_WIDTH_PX * unitsPerPixel, ICON_HEIGHT_PX * unitsPerPixel, 1);
    box.sprite.visible = true;
    this.used++;
  }

  end() {
    for (let i = this.used; i < this.boxes.length; i++) this.boxes[i].sprite.visible = false;
  }

  /** Oberstes Schild unter dem Bildschirmpunkt (px im Canvas). */
  boxAt(x, y) {
    for (let i = this.used - 1; i >= 0; i--) {
      const b = this.boxes[i];
      if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return b;
    }
    return null;
  }

  /** @param {number} unitId */
  boxOf(unitId) {
    for (let i = 0; i < this.used; i++) if (this.boxes[i].id === unitId) return this.boxes[i];
    return null;
  }

  _box(index) {
    let box = this.boxes[index];
    if (!box) {
      const canvas = document.createElement('canvas');
      canvas.width = ICON_WIDTH_PX * RES;
      canvas.height = ICON_HEIGHT_PX * RES;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.minFilter = THREE.LinearFilter;
      texture.generateMipmaps = false;
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: texture,
          depthTest: false,
          depthWrite: false,
          transparent: true,
          sizeAttenuation: false,
          toneMapped: false,
          fog: false,
        })
      );
      sprite.name = 'UnitIcon';
      sprite.frustumCulled = false;
      sprite.renderOrder = 27;
      this._parent.add(sprite);
      box = this.boxes[index] = { sprite, canvas, key: '', left: 0, right: 0, top: 0, bottom: 0, id: 0, own: false, strength: 0, count: 0 };
    }
    return box;
  }

  _draw(box, info) {
    const health = Math.round(Math.max(0, Math.min(1, info.health)) * 20) / 20;
    const key = `${info.faction}|${info.sign}|${info.embarked}|${info.strength}|${info.count}|${health}|${info.selected}|${info.fighting}`;
    if (box.key === key) return;
    box.key = key;
    const ctx = /** @type {CanvasRenderingContext2D} */ (box.canvas.getContext('2d'));
    const w = box.canvas.width;
    const h = box.canvas.height;
    const color = info.faction === 'rome' ? '#a3261f' : FACTION_BORDER_STYLES[info.faction]?.color ?? '#4a4038';
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(30, 22, 16, 0.94)';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(4, 4, 48, h - 8);
    this._drawSign(ctx, info.sign, info.embarked);

    ctx.fillStyle = '#fff3da';
    ctx.font = '700 26px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Kampfstärke; Fracht hat keine
    if (info.sign !== 'cargo') ctx.fillText(String(info.strength), (52 + w) / 2, 22, w - 58);
    // Lebensbalken
    ctx.fillStyle = 'rgba(255, 243, 218, 0.22)';
    ctx.fillRect(58, h - 12, w - 64, 6);
    ctx.fillStyle = health < 0.45 ? '#f5c76b' : '#4ade80';
    ctx.fillRect(58, h - 12, (w - 64) * health, 6);

    ctx.lineWidth = info.selected ? 6 : 3;
    ctx.strokeStyle = info.selected ? '#ffd75e' : info.fighting ? '#ff5a3c' : 'rgba(255, 243, 218, 0.6)';
    ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, w - ctx.lineWidth, h - ctx.lineWidth);

    // Zahl der zusammengefassten Verbände
    if (info.count > 1) {
      ctx.fillStyle = '#fff3da';
      ctx.fillRect(34, h - 22, 20, 20);
      ctx.fillStyle = '#1e1610';
      ctx.font = '800 18px system-ui, -apple-system, sans-serif';
      ctx.fillText(String(info.count), 44, h - 11, 18);
    }
    box.sprite.material.map.needsUpdate = true;
  }

  /** Piktogramm im Farbfeld (Mitte 28 | 26). */
  _drawSign(ctx, sign, embarked) {
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = '#fff3da';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (sign === 'land') {
      // gekreuzte Schwerter
      const lift = embarked ? -4 : 0;
      for (const side of [-1, 1]) {
        ctx.moveTo(28 - side * 13, 38 + lift);
        ctx.lineTo(28 + side * 13, 12 + lift);
        ctx.moveTo(28 - side * 13 - 1, 28 + lift);
        ctx.lineTo(28 - side * 3, 38 + lift);
      }
      if (embarked) {
        ctx.moveTo(12, 43);
        ctx.quadraticCurveTo(20, 37, 28, 43);
        ctx.quadraticCurveTo(36, 49, 44, 43);
      }
      ctx.stroke();
    } else if (sign === 'sea') {
      // Segelschiff
      ctx.moveTo(9, 33);
      ctx.lineTo(47, 33);
      ctx.lineTo(40, 42);
      ctx.lineTo(16, 42);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(28, 33);
      ctx.lineTo(28, 9);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(16, 13);
      ctx.lineTo(40, 13);
      ctx.quadraticCurveTo(44, 21, 40, 28);
      ctx.lineTo(16, 28);
      ctx.quadraticCurveTo(20, 21, 16, 13);
      ctx.fill();
    } else {
      // Getreidesack
      ctx.moveTo(22, 14);
      ctx.lineTo(34, 14);
      ctx.lineTo(31, 20);
      ctx.quadraticCurveTo(46, 30, 40, 42);
      ctx.lineTo(16, 42);
      ctx.quadraticCurveTo(10, 30, 25, 20);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  dispose() {
    for (const { sprite } of this.boxes) {
      sprite.removeFromParent();
      sprite.material.map?.dispose();
      sprite.material.dispose();
    }
    this.boxes.length = 0;
    this.used = 0;
  }
}
