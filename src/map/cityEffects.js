// @ts-check

import { ParticleField } from './particleFx.js';

/**
 * Rauch, Feuer, Fackeln und Fensterlichter der Städte sowie Brandschwaden über geplünderten und
 * frisch eroberten Orten. Reine Darstellung: liest Stadtzustände, verändert nichts.
 * Die Ankerpunkte liefert `CityEnsembleRenderer.effects`; befüllt wird nur bei Änderungen.
 */

/** Sichtweiten: Kleines nur im Nahzoom, Leuchtfeuer und Brände weiter. */
const FAR = { hearth: 13, torch: 12, window: 11, campfire: 18, beacon: 42, burning: 110, ember: 40 };

/** Spielsekunden (= Tage), in denen ein Ort nach Eroberung bzw. Plünderung stark qualmt. */
const BURN_TIME = 45;

const CALM = 0;
const SMOULDER = 1;
const BURNING = 2;

function hash(n) {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
}

export class CityEffects {
  /**
   * @param {import('../../vendor/three/three.module.min.js').Scene} scene
   * @param {import('./cityEnsembleRenderer.js').CityEnsembleRenderer} ensembles
   * @param {Array<any>} cities
   * @param {(x: number, z: number) => number} height
   */
  constructor(scene, ensembles, cities, height) {
    this._ensembles = ensembles;
    this._cities = cities;
    this._height = height;
    this._field = new ParticleField(scene, { capacity: 1600, looping: true, name: 'CityEffects' });
    this._time = 0;
    this._version = -1;
    /** Brandzustand je Stadt; -1 = noch nie gelesen (kein Brand beim Spielstart). */
    this._razed = new Int8Array(cities.length).fill(-1);
    this._held = new Int8Array(cities.length);
    this._until = new Float64Array(cities.length);
    this._state = new Int8Array(cities.length);
    this._dirty = true;
  }

  /**
   * @param {number} time Spielzeit
   * @param {(city: any) => boolean} revealed
   */
  update(time, revealed) {
    this._time = time;
    this._field.time.value = time;
    for (let i = 0; i < this._cities.length; i++) {
      const city = this._cities[i];
      const razed = city.razed ? 1 : 0;
      const held = city.occupied ? 1 : 0;
      if (this._razed[i] >= 0 && ((razed && !this._razed[i]) || (held && !this._held[i]))) {
        this._until[i] = time + BURN_TIME;
      }
      this._razed[i] = razed;
      this._held[i] = held;
      let state = CALM;
      if (revealed(city)) state = time < this._until[i] ? BURNING : razed ? SMOULDER : CALM;
      if (state !== this._state[i]) {
        this._state[i] = state;
        this._dirty = true;
      }
    }
    if (this._dirty || this._version !== this._ensembles.effectVersion) this._fill();
  }

  _fill() {
    this._dirty = false;
    this._version = this._ensembles.effectVersion;
    const field = this._field;
    field.restart();
    const anchors = this._ensembles.effects;
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      if (this._ensembles.isShown(a.owner)) this['_' + a.kind](a.x, a.y, a.z, i);
    }
    for (let i = 0; i < this._cities.length; i++) {
      if (this._state[i] === CALM) continue;
      this._fire(this._cities[i], i, this._state[i] === BURNING);
    }
    field.commit();
  }

  _hearth(x, y, z, seed) {
    const life = 3.4 + hash(seed) * 1.2;
    for (let k = 0; k < 6; k++) {
      this._field.add(x, y, z, 0.022, 0.062, -0.012, life, (k + hash(seed + k)) / 6, 0.014, 0.066, '#d6d0c6', 0.55, FAR.hearth);
    }
  }

  _flame(x, y, z, seed, size, far) {
    for (let k = 0; k < 4; k++) {
      this._field.add(x, y, z, 0, size * 3.2, 0, 0.5 + hash(seed + k) * 0.25, k / 4 + hash(seed) * 0.2, size, size * 0.25, k % 2 ? '#ff8a2a' : '#ffc45a', 0.95, far, 0.55);
    }
    this._field.add(x, y + size * 0.5, z, 0, 0, 0, 1, hash(seed), size * 3.2, size * 3.2, '#ff9b3d', 0.26, far, 1, 1);
  }

  _torch(x, y, z, seed) {
    this._flame(x, y, z, seed, 0.016, FAR.torch);
  }

  _window(x, y, z, seed) {
    this._field.add(x, y, z, 0, 0, 0, 1, hash(seed), 0.022, 0.022, '#ffbf5e', 0.6, FAR.window, 0.8, 1);
  }

  _campfire(x, y, z, seed) {
    this._flame(x, y, z, seed, 0.028, FAR.campfire);
    for (let k = 0; k < 5; k++) {
      this._field.add(x, y + 0.04, z, 0.03, 0.09, -0.015, 3, k / 5, 0.015, 0.075, '#9d948a', 0.34, FAR.campfire);
    }
  }

  _beacon(x, y, z, seed) {
    this._flame(x, y, z, seed, 0.05, FAR.beacon);
    for (let k = 0; k < 5; k++) {
      this._field.add(x, y + 0.08, z, 0.06, 0.11, -0.03, 3.2, k / 5, 0.028, 0.11, '#8d857c', 0.28, FAR.beacon);
    }
  }

  /** Brandschwaden: stark kurz nach dem Überfall, danach nur noch ein dünner Faden über Ruinen. */
  _fire(city, index, burning) {
    const sources = burning ? 4 : 2;
    for (let s = 0; s < sources; s++) {
      const angle = hash(index * 9 + s) * Math.PI * 2;
      const radius = 0.14 + hash(index * 5 + s) * 0.24;
      const x = city.x + Math.cos(angle) * radius;
      const z = city.z + Math.sin(angle) * radius;
      const y = this._height(x, z) + 0.05;
      const puffs = burning ? 11 : 6;
      for (let k = 0; k < puffs; k++) {
        const phase = (k + hash(index + s * 3 + k)) / puffs;
        this._field.add(
          x, y, z, 0.085, burning ? 0.22 : 0.11, -0.045, burning ? 6 : 5, phase,
          0.05, burning ? 0.34 : 0.15, burning && k % 3 === 0 ? '#2f2a27' : '#59524c', burning ? 0.55 : 0.34,
          burning ? FAR.burning : FAR.ember
        );
      }
      if (burning && s < 2) this._flame(x, y, z, index * 31 + s, 0.045, FAR.ember);
    }
  }

  dispose() {
    this._field.dispose();
  }
}
