// @ts-check

import { ParticleField } from '../map/particleFx.js';

/**
 * Bugwelle, Kielwasser und Marschstaub. Ausgestoßen wird je zurückgelegter Strecke (am liegenden
 * Schiff etwas Schaum je Spielzeit), in der Pause
 * (keine Bewegung) entsteht also nichts, und vorhandene Teilchen stehen mit der Spielzeit still.
 */

/** Maße der Schiffsmodelle bei Maßstab 1: Bug, halbe Breite am Bug, Heck. */
const HULLS = {
  pirate: { bow: 1.2, beam: 0.2, stern: -1.3 },
  liburna: { bow: 1.2, beam: 0.2, stern: -1.3 },
  trireme: { bow: 1.4, beam: 0.24, stern: -1.5 },
  quinquereme: { bow: 1.75, beam: 0.36, stern: -1.8 },
  ferry: { bow: 1.9, beam: 0.7, stern: -1.4 },
  merchant: { bow: 1.35, beam: 0.45, stern: -0.9 },
};

/** Abstand der Staubfahne hinter der Truppenmitte und halbe Breite. */
const COLUMNS = {
  centuria: { back: 0.45, width: 0.35 },
  cohors: { back: 0.55, width: 0.7 },
  legio: { back: 0.75, width: 1.0 },
  warband: { back: 0.9, width: 0.7 },
};

const WAKE_STEP = 0.07;
const MAX_WAKE_PER_FRAME = 8;
const DUST_STEP = 0.18;
const FAR_WAKE = 75;
const FAR_DUST = 45;
/** Abstand der Schaumstöße am Bug eines liegenden Schiffs (Spielsekunden). */
const LAP_EVERY = 0.3;

export class UnitEffects {
  /**
   * @param {import('../../vendor/three/three.module.min.js').Object3D} parent
   * @param {import('../map/mapGrid.js').MapGrid} grid für die Bodenhöhe der Staubwolken
   * @param {Record<string, { value: any }> | null} [fog] Nebel-Uniforms des FogRenderer
   */
  constructor(parent, grid, fog = null) {
    this._grid = grid;
    this._field = new ParticleField(parent, { capacity: 4000, looping: false, name: 'UnitEffects', fog });
    this._time = 0;
    this._seed = 0;
    this._dirty = false;
  }

  /** @param {number} time Spielzeit */
  begin(time) {
    this._time = time;
    this._field.time.value = time;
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
    this._field.owner = unit.id;
    // Halt (Abbruch oder Ankunft): Die alte Spur verblasst kurz, statt liegen zu bleiben
    const halted = unit.state === 'idle';
    if (halted && visual.fxDirX !== undefined) this._retire(visual, unit);
    // Liegende Schiffe: am Bug plätschert leise Schaum
    if (onWater && !moving && visual.shipSubModel) this._lap(visual, unit);
    // Sprünge (Spawn, Laden) hinterlassen keine Spur
    if (halted || !moving || step > 1.5) {
      visual.fxTravel = 0;
      return;
    }
    // Echte Fahrtrichtung statt Modelldrehung: Beim Wenden läge der Schaum sonst vor dem Schiff
    const dx = unit.currPos.x - unit.prevPos.x;
    const dz = unit.currPos.y - unit.prevPos.y;
    const length = Math.hypot(dx, dz) || 1;
    const sin = dx / length;
    const cos = dz / length;
    if (step > 1e-5) {
      // Kehrtwende durch neuen Befehl: alte Spur weg, sonst entsteht eine Schleife
      if (visual.fxDirX !== undefined && sin * visual.fxDirX + cos * visual.fxDirZ < 0.5) this._retire(visual, unit);
      visual.fxDirX = sin;
      visual.fxDirZ = cos;
    }
    const scale = visual.bodyGroup.scale.x;
    const spacing = (onWater ? WAKE_STEP : DUST_STEP) * Math.max(0.4, scale);
    visual.fxTravel = (visual.fxTravel || 0) + step;
    if (visual.fxTravel < spacing) return;
    const count = Math.min(MAX_WAKE_PER_FRAME, Math.floor(visual.fxTravel / spacing));
    visual.fxTravel %= spacing;
    if (onWater) {
      // Auch die seit dem letzten Bild übersprungene Strecke füllen, sonst wird die Spur getupft
      for (let i = 0; i < count; i++) this._wake(visual, unit, sin, cos, scale, visual.fxTravel + i * spacing, i === 0);
    } else this._dust(visual, sin, cos, scale);
    this._dirty = true;
  }

  _retire(visual, unit) {
    this._field.retire(unit.id);
    visual.fxDirX = undefined;
    visual.fxTravel = 0;
    this._dirty = true;
  }

  /** Weiche, flache Schaumflecken beiderseits des Rammsporns; in der Pause entsteht nichts Neues. */
  _lap(visual, unit) {
    const t = this._time;
    if (unit.isEmbarked || t < (visual.fxLap || 0)) return;
    visual.fxLap = t + LAP_EVERY;
    const hull = HULLS[visual.shipSubModel.userData.shipClass] || HULLS.merchant;
    const scale = visual.bodyGroup.scale.x;
    const sin = Math.sin(visual.yaw);
    const cos = Math.cos(visual.yaw);
    for (let side = -1; side <= 1; side += 2) {
      const along = (hull.bow + 0.1 + this._random() * 0.14) * scale;
      const out = hull.beam * scale * side * 0.55;
      const drift = 0.05 * scale * side;
      this._field.add(
        visual.worldX + sin * along + cos * out, visual.worldY + 0.03, visual.worldZ + cos * along - sin * out,
        cos * drift - sin * 0.07 * scale, 0, -sin * drift - cos * 0.07 * scale, 1.8, t,
        0.08 * scale, 0.19 * scale, '#e8f4f2', 0.55, FAR_WAKE, 0, 2
      );
    }
    this._dirty = true;
  }

  _wake(visual, unit, sin, cos, scale, lag, splash) {
    const key = unit.isEmbarked ? 'ferry' : visual.shipSubModel?.userData.shipClass || 'merchant';
    const hull = HULLS[key] || HULLS.merchant;
    const x = visual.worldX - sin * lag;
    const z = visual.worldZ - cos * lag;
    const y = visual.worldY + 0.035;
    const t = this._time;
    const field = this._field;
    for (let side = -1; side <= 1; side += 2) {
      const along = hull.bow * scale;
      const out = hull.beam * scale * side * 0.8;
      const px = x + sin * along + cos * out;
      const pz = z + cos * along - sin * out;
      // Schaum, der in V-Form nach außen läuft
      const drift = (0.2 + this._random() * 0.08) * scale * side;
      field.add(px, y, pz, cos * drift, 0, -sin * drift, 1.9, t, 0.09 * scale, 0.22 * scale, '#dcecec', 0.13, FAR_WAKE, 0, 2);
      // Gischt, die am Bug hochspritzt und zurückfällt
      if (!splash) continue;
      const up = (0.28 + this._random() * 0.2) * scale;
      field.add(
        px, y, pz, cos * drift * 1.6, up, -sin * drift * 1.6, 0.65, t,
        0.08 * scale, 0.19 * scale, '#f4fbfb', 0.78, FAR_WAKE, 0, 0, up * 1.3
      );
    }
    const back = hull.stern * scale * 0.8;
    const jitter = (this._random() - 0.5) * hull.beam * scale;
    field.add(
      x + sin * back + cos * jitter, y - 0.005, z + cos * back - sin * jitter, 0, 0, 0, 2.2, t,
      0.16 * scale, 0.42 * scale, '#cfe6e8', 0.09, FAR_WAKE, 0, 2
    );
    // Schmaler, heller Schraubenstreifen direkt hinter dem Heck
    field.add(
      x + sin * back, y, z + cos * back, 0, 0, 0, 1.5, t,
      0.17 * scale, 0.28 * scale, '#e8f4f2', 0.11, FAR_WAKE, 0, 2
    );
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
        x, this._grid.getTerrainHeight(x, z) + 0.15 * scale, z, -sin * 0.08, 0.14 * scale, -cos * 0.08, 0.9 + this._random() * 0.4, this._time,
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
  }

  dispose() {
    this._field.dispose();
  }
}
