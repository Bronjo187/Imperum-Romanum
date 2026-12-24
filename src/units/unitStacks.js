// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { getEffectiveAttack } from '../gameplay/campaignModule.js';
import { getUnitHeroBonuses } from '../gameplay/heroesModule.js';

/**
 * Stapel: Stehen mehrere Verbände desselben Volks am selben Ort, wird nur einer gezeichnet,
 * darüber ein Schild mit Kampfstärke und Anzahl. Rein optisch — jede Einheit bleibt einzeln.
 */

/** Abstand (Tiles), ab dem zusammengefasst wird; erst ab `SPLIT` trennt sich ein Stapel wieder. */
const JOIN = 1.1;
const SPLIT = 1.4;
const BADGE_HEIGHT_PX = 26;
const FONT = 'bold 30px system-ui, -apple-system, sans-serif';

/** Volk, Land/See/Fähre — nur Gleiches kommt zusammen. */
function stackKind(unit) {
  return `${unit.faction}|${unit.domain}|${unit.isEmbarked ? 1 : 0}`;
}

export class UnitStacks {
  /**
   * @param {THREE.Object3D} parent
   * @param {import('./unitsModule.js').UnitsModule} unitsModule
   */
  constructor(parent, unitsModule) {
    this._parent = parent;
    this._unitsModule = unitsModule;
    /** @type {{ members: any[], leader: any, anchor: any, kind: string, x: number, y: number }[]} */
    this.stacks = [];
    /** @type {Map<number, { members: any[], leader: any }>} nur Einheiten in Stapeln ab 2 */
    this._byId = new Map();
    /** @type {Map<number, number>} Einheit -> Anker des letzten Bildes (gegen Flackern) */
    this._previous = new Map();
    /** @type {{ sprite: THREE.Sprite, canvas: HTMLCanvasElement, text: string }[]} */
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
  layout(units, alpha, isVisible, selected) {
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
        if (Math.hypot(x - s.x, y - s.y) <= (together ? SPLIT : JOIN)) target = s;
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
   * Schilder über den Stapeln, immer gleich groß auf dem Bildschirm.
   * @param {Map<number, any>} visuals
   * @param {THREE.PerspectiveCamera} camera
   * @param {number} viewHeight
   */
  updateBadges(visuals, camera, viewHeight) {
    let used = 0;
    const unitsPerPixel = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, viewHeight);
    for (let k = 0; k < this.stacks.length; k++) {
      const s = this.stacks[k];
      if (s.members.length < 2 || typeof document === 'undefined') continue;
      const visual = visuals.get(s.leader.id);
      if (!visual) continue;
      let strength = 0;
      for (const unit of s.members) strength += this.strengthOf(unit);
      const badge = this._badge(used++);
      this._draw(badge, `⚔ ${Math.round(strength)} · ×${s.members.length}`, s.leader.faction === 'rome');
      const body = visual.bodyGroup.position;
      badge.sprite.position.set(
        visual.worldX + body.x,
        visual.worldY + (s.leader.domain === 'sea' ? 4.4 * visual.ringScale : 0.5 + 1.3 * Math.min(1, visual.bodyGroup.scale.y)),
        visual.worldZ + body.z
      );
      const h = BADGE_HEIGHT_PX * unitsPerPixel;
      badge.sprite.scale.set((h * badge.canvas.width) / badge.canvas.height, h, 1);
      badge.sprite.visible = true;
    }
    for (let i = used; i < this._badges.length; i++) this._badges[i].sprite.visible = false;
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
      sprite.renderOrder = 26;
      this._parent.add(sprite);
      badge = this._badges[index] = { sprite, canvas, text: '' };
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
    canvas.width = Math.ceil(ctx.measureText(label).width) + 34;
    canvas.height = 52;
    ctx.fillStyle = own ? 'rgba(45, 29, 19, 0.94)' : 'rgba(66, 16, 16, 0.94)';
    ctx.strokeStyle = own ? '#d9b25a' : '#ef6a5a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(2, 2, canvas.width - 4, canvas.height - 4, 12);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fff3da';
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
