// @ts-check

import { ParticleField } from '../map/particleFx.js';
import { WakeRibbon } from './wakeRibbon.js';

/**
 * Kielwasser (durchgehendes Band, siehe `wakeRibbon.js`), Marschstaub und am liegenden Schiff
 * etwas Bugschaum. In der Pause (keine Bewegung) entsteht nichts, alles steht mit der Spielzeit still.
 */

/** Maße der Schiffsmodelle bei Maßstab 1: Bug, halbe Breite am Bug, Heck. */
const HULLS = {
  pirate: { bow: 1.2, beam: 0.2, stern: -1.3 },
  liburna: { bow: 1.2, beam: 0.2, stern: -1.3 },
  trireme: { bow: 1.4, beam: 0.24, stern: -1.5 },
  quinquereme: { bow: 1.75, beam: 0.36, stern: -1.8 },
  ferry: { bow: 1.75, beam: 0.3, stern: -1.8 },
  merchant: { bow: 0.95, beam: 0.24, stern: -1.05 },
};

/** Abstand der Staubfahne hinter der Truppenmitte und halbe Breite. */
const COLUMNS = {
  centuria: { back: 0.45, width: 0.35 },
  cohors: { back: 0.55, width: 0.7 },
  legio: { back: 0.75, width: 1.0 },
  warband: { back: 0.9, width: 0.7 },
};

const DUST_STEP = 0.18;
const FAR_DUST = 45;

export class UnitEffects {
  /**
   * @param {import('../../vendor/three/three.module.min.js').Object3D} parent
   * @param {(x: number, z: number) => number} surfaceHeight Bodenhöhe der Staubwolken
   * @param {Record<string, { value: any }> | null} [fog] Nebel-Uniforms des FogRenderer
   */
  constructor(parent, surfaceHeight, fog = null) {
    this._surfaceHeight = surfaceHeight;
    this._field = new ParticleField(parent, { capacity: 4000, looping: false, name: 'UnitEffects', fog });
    this._ribbon = new WakeRibbon(parent, fog);
    this._time = 0;
    this._seed = 0;
    this._dirty = false;
  }

  /** @param {number} time Spielzeit */
  begin(time) {
    this._time = time;
    this._field.time.value = time;
    this._ribbon.begin(time);
  }

  _random() {
    this._seed = (this._seed + 1) % 4096;
    const v = Math.sin(this._seed * 91.7 + 17.3) * 43758.5453;
    return v - Math.floor(v);
  }

  /**
   * @param {any} visual Einheiten-Visual (trägt `fx*`-Merker)
   * @param {any} unit
   * @param {boolean} moving
   * @param {boolean} onWater
   */
  track(visual, unit, moving, onWater) {
    const x = visual.worldX;
    const z = visual.worldZ;
    const step = visual.fxX === undefined ? 0 : Math.hypot(x - visual.fxX, z - visual.fxZ);
    visual.fxX = x;
    visual.fxZ = z;
    // Liegende Schiffe: am Bug plätschert leise Schaum
    if (onWater && !moving && visual.shipSubModel && !unit.isEmbarked) {
      const hull = HULLS[visual.shipSubModel.userData.shipClass] || HULLS.merchant;
      this._ribbon.rest(x, visual.worldY, z, visual.yaw, visual.bodyGroup.scale.x, hull);
    }
    if (onWater) {
      // Die Spur wird nie gekappt, außer das Schiff springt (Spawn, Laden)
      if (step > 1.5) this._ribbon.detach(unit.id);
      else if (moving && step > 1e-5) {
        const key = unit.isEmbarked ? 'ferry' : visual.shipSubModel?.userData.shipClass || 'merchant';
        const scale = visual.bodyGroup.scale.x;
        this._ribbon.move(unit.id, x, visual.worldY, z, step, scale, HULLS[key] || HULLS.merchant, visual.yaw);
      } else this._ribbon.touch(unit.id, visual.worldY, visual.yaw);
      return;
    }
    // Halt (Abbruch oder Ankunft) und Sprünge beenden die Staubfahne
    if (unit.state === 'idle' || !moving || step > 1.5) {
      visual.fxTravel = 0;
      return;
    }
    // Echte Fahrtrichtung statt Modelldrehung: Beim Wenden läge die Spur sonst vor dem Schiff
    const dx = unit.currPos.x - unit.prevPos.x;
    const dz = unit.currPos.y - unit.prevPos.y;
    const length = Math.hypot(dx, dz) || 1;
    const sin = dx / length;
    const cos = dz / length;
    const scale = visual.bodyGroup.scale.x;
    const spacing = DUST_STEP * Math.max(0.4, scale);
    visual.fxTravel = (visual.fxTravel || 0) + step;
    if (visual.fxTravel < spacing) return;
    visual.fxTravel %= spacing;
    this._dust(visual, sin, cos, scale);
    this._dirty = true;
  }

  _dust(visual, sin, cos, scale) {
    const land = visual.landSubModel?.userData.landClass;
    const column = COLUMNS[land] || COLUMNS.warband;
    for (let i = 0; i < 2; i++) {
      const out = (i ? 1 : -1) * column.width * scale * (0.2 + this._random() * 0.7);
      const back = -column.back * scale * (0.7 + this._random() * 0.4);
      const x = visual.worldX + sin * back + cos * out;
      const z = visual.worldZ + cos * back - sin * out;
      this._field.add(
        x, this._surfaceHeight(x, z) + 0.15 * scale, z, -sin * 0.08, 0.14 * scale, -cos * 0.08, 0.9 + this._random() * 0.4, this._time,
        0.12 * scale, 0.3 * scale, '#d9c399', 0.46, FAR_DUST
      );
    }
  }

  end() {
    if (this._dirty) {
      this._dirty = false;
      this._field.commit();
    }
    this._field.settle();
    this._ribbon.end();
  }

  dispose() {
    this._field.dispose();
    this._ribbon.dispose();
  }
}
