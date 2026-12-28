// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { getEffectiveAttack } from '../gameplay/campaignModule.js';
import { getUnitHeroBonuses } from '../gameplay/heroesModule.js';

/**
 * Stapel: Stehen mehrere Verbände desselben Volks am selben Ort, wird nur einer gezeichnet,
 * darüber ein Schild „Stärke 32 · 2 Verbände“. Rein optisch — jede Einheit bleibt einzeln.
 */

/** Abstand (Tiles), ab dem zusammengefasst wird; erst ab `SPLIT` trennt sich ein Stapel wieder. */
const JOIN = 1.1;
const SPLIT = 1.4;
const BADGE_HEIGHT_PX = 20;
/** Abstände auf dem Bildschirm: Figuren -> Schild, Schild -> ausweichender Ortsname. */
const BADGE_GAP_PX = 3;
const LABEL_GAP_PX = 2;
/** Ungefähre Schildbreite: Überdecken sich Schilder eines Volks, werden sie zu einem. */
const MERGE_WIDTH_PX = 140;
/** Sichtbarer Anteil eines Ortsschilds (siehe Canvas in mapRenderer3D: 256×76 mit 10 px Rand). */
const LABEL_INK_X = 236 / 256;
const LABEL_INK_BOTTOM = 10 / 76;
const LABEL_INK_TOP = 66 / 76;
/** Höchstzahl geprüfter Eckpunkte je Einzelteil. */
const MAX_SAMPLES = 600;
const FONT = '500 30px system-ui, -apple-system, sans-serif';

/** Volk, Land/See/Fähre — nur Gleiches kommt zusammen. */
function stackKind(unit) {
  return `${unit.faction}|${unit.domain}|${unit.isEmbarked ? 1 : 0}`;
}

export class UnitStacks {
  /**
   * @param {THREE.Object3D} parent
   * @param {import('./unitsModule.js').UnitsModule} unitsModule
   * @param {((out: THREE.Sprite[]) => void) | null} [collectLabels] Ortsschilder der Karte
   */
  constructor(parent, unitsModule, collectLabels = null) {
    this._collectLabels = collectLabels;
    /** @type {THREE.Sprite[]} */
    this._labels = [];
    this._v = new THREE.Vector3();
    this._w = new THREE.Vector3();
    /** Umriss der gezeichneten Figuren auf dem Bildschirm (px, y nach unten). */
    this._bounds = { minX: 0, maxX: 0, minY: 0 };
    this._viewWidth = 1;
    this._viewHeight = 1;
    this._used = 0;
    /** @type {{ faction: string, x: number, y: number, depth: number, strength: number, count: number, lead: number, visual: any }[]} */
    this._entries = [];
    this._parent = parent;
    this._unitsModule = unitsModule;
    /** @type {{ members: any[], leader: any, anchor: any, kind: string, x: number, y: number }[]} */
    this.stacks = [];
    /** @type {Map<number, { members: any[], leader: any }>} nur Einheiten in Stapeln ab 2 */
    this._byId = new Map();
    /** @type {Map<number, number>} Einheit -> Anker des letzten Bildes (gegen Flackern) */
    this._previous = new Map();
    /** @type {{ sprite: THREE.Sprite, canvas: HTMLCanvasElement, text: string, left: number, right: number, top: number, bottom: number, strength: number, count: number }[]} */
    this._badges = [];
  }

  /** @param {number} unitId Wird diese Einheit von einer anderen vertreten? */
  isHidden(unitId) {
    const stack = this._byId.get(unitId);
    return Boolean(stack && stack.leader.id !== unitId);
  }

  /**
   * @param {number} unitId
   * @returns {number[]} IDs aller Verbände im selben Stapel (mindestens die Einheit selbst)
   */
  idsOf(unitId) {
    const stack = this._byId.get(unitId);
    return stack ? stack.members.map((u) => u.id) : [unitId];
  }

  /** @param {number} unitId */
  leaderIdOf(unitId) {
    return this._byId.get(unitId)?.leader.id ?? unitId;
  }

  /** @returns {[number, number]} HP und maximale HP des ganzen Stapels */
  healthOf(unit) {
    const stack = this._byId.get(unit.id);
    if (!stack) return [unit.hp, unit.maxHp];
    let hp = 0;
    let max = 0;
    for (const u of stack.members) {
      hp += u.hp;
      max += u.maxHp;
    }
    return [hp, max];
  }

  /**
   * Bildet die Stapel neu.
   * @param {import('./unitTypes.js').UnitEntity[]} units
   * @param {number} alpha
   * @param {(unit: any) => boolean} isVisible Kriegsnebel
   * @param {Set<number>} selected
   */
  layout(units, alpha, isVisible, selected, minJoin = 0) {
    // Fernansicht: Was sich als Schild überdecken würde, wird ein Stapel
    const join = Math.max(JOIN, minJoin);
    const split = Math.max(SPLIT, minJoin * 1.25);
    const stacks = this.stacks;
    stacks.length = 0;
    this._byId.clear();
    for (let i = 0; i < units.length; i++) {
      const unit = units[i];
      if (!unit.alive || unit.type === 'caravan' || !isVisible(unit)) continue;
      const x = unit.prevPos.x + (unit.currPos.x - unit.prevPos.x) * alpha;
      const y = unit.prevPos.y + (unit.currPos.y - unit.prevPos.y) * alpha;
      const kind = stackKind(unit);
      let target = null;
      for (let k = 0; k < stacks.length && !target; k++) {
        const s = stacks[k];
        if (s.kind !== kind) continue;
        const together = this._previous.get(unit.id) === s.anchor.id;
        if (Math.hypot(x - s.x, y - s.y) <= (together ? split : join)) target = s;
      }
      if (target) target.members.push(unit);
      else stacks.push({ members: [unit], leader: unit, anchor: unit, kind, x, y });
    }

    this._previous.clear();
    for (let k = 0; k < stacks.length; k++) {
      const s = stacks[k];
      for (const unit of s.members) {
        this._previous.set(unit.id, s.anchor.id);
        if (this._ranksAbove(unit, s.leader, selected)) s.leader = unit;
        if (s.members.length > 1) this._byId.set(unit.id, s);
      }
    }
  }

  /** Vertreter: ausgewählt, sonst mit Feldherr, sonst der stärkste (bei Gleichstand der erste). */
  _ranksAbove(a, b, selected) {
    const diff =
      Number(selected.has(a.id)) - Number(selected.has(b.id)) ||
      Number(Boolean(a.heroId)) - Number(Boolean(b.heroId)) ||
      this.strengthOf(a) - this.strengthOf(b);
    return diff > 0;
  }

  /** Kampfstärke wie im Gefecht: effektiver Angriff samt Feldherrn-Bonus. */
  strengthOf(unit) {
    const state = this._unitsModule._gameState;
    const faction = unit.faction === 'rome' ? state.factions.rome : null;
    return getEffectiveAttack(unit, faction) * getUnitHeroBonuses(state, unit).attackMult;
  }

  /**
   * Schilder knapp über den gezeichneten Figuren, immer gleich groß auf dem Bildschirm.
   * Gemessen wird der echte Umriss im Bild – so passt der Abstand bei jedem Zoom und Kippwinkel.
   * @param {Map<number, any>} visuals
   * @param {THREE.PerspectiveCamera} camera
   * @param {number} viewWidth
   * @param {number} viewHeight
   */
  hideBadges() {
    for (const { sprite } of this._badges) sprite.visible = false;
    this._used = 0;
  }

  updateBadges(visuals, camera, viewWidth, viewHeight) {
    this._viewWidth = Math.max(1, viewWidth);
    this._viewHeight = Math.max(1, viewHeight);
    const unitsPerPixel = (2 * Math.tan((camera.fov * Math.PI) / 360)) / this._viewHeight;
    camera.updateMatrixWorld();
    const count = this._collectEntries(visuals, camera);
    let used = 0;
    for (let k = 0; k < count; k++) {
      const e = this._entries[k];
      if (!e.count) continue; // in ein anderes Schild aufgegangen
      let y = e.y;
      if (e.visual.hpBarGroup.visible) {
        // Lebensbalken direkt über die Figuren, das Schild darüber
        this._toWorld(e.visual.hpBarGroup.position, e.x, y - 4, e.depth, camera).sub(e.visual.group.position);
        y -= 12;
      }
      const badge = this._badge(used);
      const strength = Math.round(e.strength);
      this._draw(badge, `Stärke ${strength} · ${e.count} Verbände`, e.faction === 'rome');
      const width = (BADGE_HEIGHT_PX * badge.canvas.width) / badge.canvas.height;
      badge.left = e.x - width / 2;
      badge.right = e.x + width / 2;
      // Schilder verschiedener Völker weichen einander nach oben aus
      for (let pass = 0; pass < used; pass++) {
        for (let i = 0; i < used; i++) {
          const o = this._badges[i];
          if (badge.left < o.right && badge.right > o.left && y - BADGE_HEIGHT_PX < o.bottom && y > o.top) y = o.top - 2;
        }
      }
      badge.bottom = y;
      badge.top = y - BADGE_HEIGHT_PX;
      badge.strength = strength;
      badge.count = e.count;
      this._toWorld(badge.sprite.position, e.x, y, e.depth, camera);
      const h = BADGE_HEIGHT_PX * unitsPerPixel;
      badge.sprite.scale.set((h * badge.canvas.width) / badge.canvas.height, h, 1);
      badge.sprite.visible = true;
      used++;
    }
    for (let i = used; i < this._badges.length; i++) this._badges[i].sprite.visible = false;
    this._used = used;
    this.liftLabels(camera, unitsPerPixel, this._badges, used);
  }

  /**
   * Misst je Stapel den Platz über den Figuren und fasst sich überdeckende Schilder zusammen
   * (der stärkste Stapel behält seinen Platz).
   * @returns {number} Anzahl belegter Einträge
   */
  _collectEntries(visuals, camera) {
    let count = 0;
    const v = this._v;
    const bounds = this._bounds;
    for (let k = 0; k < this.stacks.length; k++) {
      const s = this.stacks[k];
      if (s.members.length < 2 || typeof document === 'undefined') continue;
      const visual = visuals.get(s.leader.id);
      // Ohne sichtbare Figuren auch kein Schild
      if (!visual || !visual.group.visible) continue;
      bounds.minX = bounds.minY = Infinity;
      bounds.maxX = -Infinity;
      visual.bodyGroup.updateWorldMatrix(true, false);
      this._measure(visual.bodyGroup, camera);
      if (bounds.minY === Infinity) continue;
      const x = (bounds.minX + bounds.maxX) / 2;
      if (x < 0 || x > this._viewWidth || bounds.minY < 0 || bounds.minY > this._viewHeight) continue;

      const e = (this._entries[count++] ??= { faction: '', x: 0, y: 0, depth: 0, strength: 0, count: 0, lead: 0, visual: null });
      e.faction = s.leader.faction;
      e.x = x;
      e.y = bounds.minY - BADGE_GAP_PX;
      // Tiefe des Schilds: Mitte der Truppe
      e.depth = v.setFromMatrixPosition(visual.bodyGroup.matrixWorld).project(camera).z;
      e.visual = visual;
      e.count = s.members.length;
      e.strength = 0;
      for (const unit of s.members) e.strength += this.strengthOf(unit);
      e.lead = e.strength;
    }
    for (let i = 0; i < count; i++) {
      const a = this._entries[i];
      for (let k = i + 1; a.count && k < count; k++) {
        const b = this._entries[k];
        if (!b.count || a.faction !== b.faction) continue;
        if (Math.abs(a.x - b.x) >= MERGE_WIDTH_PX || Math.abs(a.y - b.y) >= BADGE_HEIGHT_PX) continue;
        if (b.lead > a.lead) {
          a.x = b.x;
          a.y = b.y;
          a.depth = b.depth;
          a.visual = b.visual;
          a.lead = b.lead;
        }
        a.strength += b.strength;
        a.count += b.count;
        b.count = 0;
      }
    }
    return count;
  }

  /** Bildschirmpunkt (px) in der Tiefe `depth` zurück in die Welt. */
  _toWorld(out, x, y, depth, camera) {
    return out.set((x / this._viewWidth) * 2 - 1, 1 - (y / this._viewHeight) * 2, depth).unproject(camera);
  }

  /** Erweitert den Umriss um den Punkt in `this._w` (Weltkoordinaten). */
  _include(camera) {
    const p = this._w.project(camera);
    if (p.z > 1) return;
    const x = ((p.x + 1) / 2) * this._viewWidth;
    const y = ((1 - p.y) / 2) * this._viewHeight;
    const b = this._bounds;
    if (x < b.minX) b.minX = x;
    if (x > b.maxX) b.maxX = x;
    if (y < b.minY) b.minY = y;
  }

  /** Umriss aller sichtbaren Teile: Figuren einzeln (Instanzen), Schiffe über ihre Hüllquader. */
  _measure(object, camera) {
    if (!object.visible) return;
    if (object.isMesh) {
      const geo = object.geometry;
      const m = object.matrixWorld;
      if (object.isInstancedMesh) {
        if (!geo.boundingBox) geo.computeBoundingBox();
        const top = geo.boundingBox.max.y;
        const a = object.instanceMatrix.array;
        for (let i = 0; i < object.count; i++) {
          const o = i * 16;
          if (!a[o] && !a[o + 1] && !a[o + 2]) continue; // ausgeblendete Instanz
          this._w.set(a[o + 12], a[o + 13] + top * Math.hypot(a[o + 4], a[o + 5], a[o + 6]), a[o + 14]).applyMatrix4(m);
          this._include(camera);
        }
      } else {
        // Echte Eckpunkte: ein Hüllquader säße bei Rümpfen und Segeln sichtbar zu hoch
        const pos = geo.attributes.position;
        const step = Math.max(1, Math.floor(pos.count / MAX_SAMPLES));
        for (let i = 0; i < pos.count; i += step) {
          this._w.fromBufferAttribute(pos, i).applyMatrix4(m);
          this._include(camera);
        }
      }
    }
    const children = object.children;
    for (let i = 0; i < children.length; i++) {
      children[i].updateWorldMatrix(false, false);
      this._measure(children[i], camera);
    }
  }

  /** Ortsnamen, die ein Schild verdecken würden, rücken darüber. */
  liftLabels(camera, unitsPerPixel, boxes, used) {
    const labels = this._labels;
    labels.length = 0;
    this._collectLabels?.(labels);
    for (let i = 0; i < labels.length; i++) {
      const label = labels[i];
      label.center.y = 0;
      if (!used) continue;
      label.updateWorldMatrix(true, false);
      const v = this._v.setFromMatrixPosition(label.matrixWorld);
      const depth = -this._w.copy(v).applyMatrix4(camera.matrixWorldInverse).z;
      if (depth <= 0) continue;
      v.project(camera);
      const x = ((v.x + 1) / 2) * this._viewWidth;
      const base = ((1 - v.y) / 2) * this._viewHeight;
      const h = label.scale.y / (depth * unitsPerPixel);
      const half = (label.scale.x / (depth * unitsPerPixel)) * LABEL_INK_X * 0.5;
      let lift = 0;
      for (let pass = 0; pass < 2; pass++) {
        for (let k = 0; k < used; k++) {
          const b = boxes[k];
          const bottom = base - lift - h * LABEL_INK_BOTTOM;
          const top = base - lift - h * LABEL_INK_TOP;
          if (x - half < b.right && x + half > b.left && top < b.bottom && bottom > b.top) {
            lift += bottom - (b.top - LABEL_GAP_PX);
          }
        }
      }
      label.center.y = -lift / h;
    }
  }

  /**
   * @returns {{ strength: number, count: number } | null} Schild unter dem Bildschirmpunkt (px im Canvas)
   */
  badgeAt(x, y) {
    for (let i = this._used - 1; i >= 0; i--) {
      const b = this._badges[i];
      if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return b;
    }
    return null;
  }

  _badge(index) {
    let badge = this._badges[index];
    if (!badge) {
      const canvas = document.createElement('canvas');
      const material = new THREE.SpriteMaterial({
        depthTest: false,
        depthWrite: false,
        transparent: true,
        sizeAttenuation: false,
        toneMapped: false,
        fog: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.name = 'UnitStackBadge';
      sprite.center.set(0.5, 0);
      sprite.frustumCulled = false;
      sprite.renderOrder = 26;
      this._parent.add(sprite);
      badge = this._badges[index] = { sprite, canvas, text: '', left: 0, right: 0, top: 0, bottom: 0, strength: 0, count: 0 };
    }
    return badge;
  }

  _draw(badge, label, own) {
    const key = `${label}|${own}`;
    if (badge.text === key) return;
    badge.text = key;
    const { canvas, sprite } = badge;
    const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
    ctx.font = FONT;
    canvas.width = Math.ceil(ctx.measureText(label).width) + 28;
    canvas.height = 52;
    ctx.fillStyle = own ? 'rgba(38, 26, 18, 0.68)' : 'rgba(58, 18, 18, 0.68)';
    ctx.strokeStyle = own ? 'rgba(217, 178, 90, 0.65)' : 'rgba(239, 106, 90, 0.7)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(2, 2, canvas.width - 4, canvas.height - 4, 12);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 243, 218, 0.95)';
    ctx.font = FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, canvas.width / 2, canvas.height / 2 + 2);
    const material = sprite.material;
    material.map?.dispose();
    material.map = new THREE.CanvasTexture(canvas);
    material.map.colorSpace = THREE.SRGBColorSpace;
    material.map.minFilter = THREE.LinearFilter;
    material.map.generateMipmaps = false;
    material.needsUpdate = true;
  }

  dispose() {
    for (const { sprite } of this._badges) {
      sprite.removeFromParent();
      sprite.material.map?.dispose();
      sprite.material.dispose();
    }
    this._badges.length = 0;
  }
}
