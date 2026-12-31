// @ts-check

/**
 * Speichern/Laden (reine 2D-Logik, ohne DOM).
 *
 * Gespeichert werden Startwert + Simulationszustand. Geladen wird in ein frisch mit
 * demselben Startwert aufgebautes Spiel: Die vorhandenen Objekte werden in place
 * überschrieben, damit Referenzen zwischen den Modulen gültig bleiben.
 */

export const SAVE_VERSION = 2;

const TYPED = {
  Uint8Array, Int8Array, Uint8ClampedArray, Uint16Array, Int16Array,
  Uint32Array, Int32Array, Float32Array, Float64Array,
};

/** Felder, die kein Spielstand sind (Verweise auf Daten, Caches, Anzeige). */
const SKIP = {
  gameState: ['meta', 'camera', 'map', 'dev'],
  units: [],
  campaign: [],
  recruitment: [],
  research: [],
  politics: ['_dilemmas', '_crisisEvents', '_activeModalToken', '_activeCrisisModalToken'],
  time: ['_lastFrame'],
};

const isPlain = (v) => {
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

/** Daten (speicherbar) im Gegensatz zu Funktionen und Modul-/Klassen-Instanzen. */
const isData = (v) =>
  typeof v !== 'function' &&
  (v === null || typeof v !== 'object' || Array.isArray(v) || v instanceof Map ||
    v instanceof Set || ArrayBuffer.isView(v) || isPlain(v));

function toBase64(array) {
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** Objektgraph → JSON-fähig; gemeinsam genutzte Objekte bleiben gemeinsam. */
export function encodeGraph(root) {
  const nodes = [];
  const ids = new Map();
  const enc = (v, path) => {
    if (v === undefined) return { u: 1 };
    if (typeof v === 'number') return Number.isFinite(v) ? v : { n: String(v) };
    if (v === null || typeof v !== 'object') {
      if (typeof v === 'function') throw new Error(`Nicht speicherbar: ${path}`);
      return v;
    }
    let id = ids.get(v);
    if (id !== undefined) return { r: id };
    if (!isData(v)) throw new Error(`Nicht speicherbar: ${path}`);
    id = nodes.length;
    ids.set(v, id);
    const node = [];
    nodes.push(node);
    if (Array.isArray(v)) node.push('a', v.map((x, i) => enc(x, `${path}[${i}]`)));
    else if (v instanceof Map) node.push('m', [...v].map(([k, x]) => [enc(k, path), enc(x, `${path}.${k}`)]));
    else if (v instanceof Set) node.push('s', [...v].map((x) => enc(x, path)));
    else if (ArrayBuffer.isView(v)) node.push('t', v.constructor.name, toBase64(v));
    else node.push('o', Object.keys(v).map((k) => [k, enc(v[k], `${path}.${k}`)]));
    return { r: id };
  };
  return { root: enc(root, 'state'), nodes };
}

export function decodeGraph({ root, nodes }) {
  const out = new Array(nodes.length);
  const dec = (v) => {
    if (v === null || typeof v !== 'object') return v;
    if ('u' in v) return undefined;
    if ('n' in v) return Number(v.n);
    const id = v.r;
    if (out[id] !== undefined) return out[id];
    const [type, data, base64] = nodes[id];
    if (type === 't') {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return (out[id] = new TYPED[data](bytes.buffer));
    }
    const value = (out[id] = type === 'a' ? [] : type === 'm' ? new Map() : type === 's' ? new Set() : {});
    for (const entry of data) {
      if (type === 'a') value.push(dec(entry));
      else if (type === 's') value.add(dec(entry));
      else if (type === 'm') value.set(dec(entry[0]), dec(entry[1]));
      else value[entry[0]] = dec(entry[1]);
    }
    return value;
  };
  return dec(root);
}

/**
 * Überträgt `source` auf `target` und liefert, was an dessen Stelle gehört.
 * Eingefrorene Objekte werden nur bei Änderungen durch eine Kopie ersetzt.
 */
function merge(target, source, seen) {
  if (source === null || typeof source !== 'object') return source;
  const done = seen.get(source);
  if (done !== undefined) return done;
  if (target === null || typeof target !== 'object' || target.constructor !== source.constructor) {
    seen.set(source, source);
    return source;
  }
  if (ArrayBuffer.isView(target)) {
    const result = target.length === source.length ? (target.set(source), target) : source;
    seen.set(source, result);
    return result;
  }
  if (Object.isFrozen(target)) {
    let changed = Array.isArray(source) && source.length !== target.length;
    const copy = Array.isArray(source) ? [] : { ...target };
    for (const key of Object.keys(source)) {
      copy[key] = merge(target[key], source[key], seen);
      if (copy[key] !== target[key]) changed = true;
    }
    const result = changed ? Object.freeze(copy) : target;
    seen.set(source, result);
    return result;
  }
  seen.set(source, target);
  if (target instanceof Map || target instanceof Set) {
    target.clear();
    if (target instanceof Map) for (const [k, v] of source) target.set(k, merge(null, v, seen));
    else for (const v of source) target.add(v);
  } else if (Array.isArray(target)) {
    target.length = source.length;
    for (let i = 0; i < source.length; i++) target[i] = merge(null, source[i], seen);
  } else {
    // Keine Schlüssel löschen: neu hinzugekommene Felder behalten bei alten Ständen ihren Startwert
    for (const key of Object.keys(source)) target[key] = merge(target[key], source[key], seen);
  }
  return target;
}

/** Zustandsfelder eines Moduls (ohne Abhängigkeiten). */
function fieldsOf(module, skip) {
  const fields = {};
  for (const key of Object.keys(module)) {
    if (!skip.includes(key) && isData(module[key])) fields[key] = module[key];
  }
  return fields;
}

/** @param {any} game */
const partsOf = (game) => ({
  gameState: game.gameState,
  units: game.unitsModule,
  campaign: game.campaignModule,
  recruitment: game.recruitmentModule,
  research: game.researchModule,
  politics: game.politicsModule,
  time: game.timeSystem,
});

/** Warum gerade nicht gespeichert werden kann (sonst null). */
export function saveBlockedReason({ gameState, timeSystem }) {
  if (gameState.gameOver) return 'Nach der Niederlage nicht möglich';
  if (timeSystem.pauseStack.modalPauseCount > 0) return 'Erst die offene Entscheidung abschließen';
  return null;
}

/**
 * @param {any} game { seed, gameState, timeSystem, prng, mapGrid, unitsModule, campaignModule,
 *   recruitmentModule, researchModule, politicsModule }
 */
export function createSave(game) {
  const state = {
    prng: game.prng._state,
    map: { cities: game.mapGrid.cities, ports: game.mapGrid.ports, pois: game.mapGrid.pois },
  };
  for (const [name, module] of Object.entries(partsOf(game))) {
    if (module) state[name] = fieldsOf(module, ['_timeSystem', '_eventBus', ...SKIP[name]]);
  }
  const { _year, _monthIndex, _dayOfMonth } = game.timeSystem;
  return {
    version: SAVE_VERSION,
    seed: game.seed,
    date: { year: _year, month: _monthIndex, day: _dayOfMonth },
    state: encodeGraph(state),
  };
}

/**
 * @param {any} game Frisch mit `save.seed` aufgebautes Spiel
 * @param {ReturnType<typeof createSave>} save
 */
export function applySave(game, save) {
  if (save?.version !== SAVE_VERSION) throw new Error('Unbekannte Spielstand-Version');
  const state = decodeGraph(save.state);
  const seen = new Map();
  const { mapGrid, gameState } = game;

  for (const key of ['cities', 'ports', 'pois']) {
    mapGrid[key] = merge(mapGrid[key], state.map[key], seen);
    if (gameState.map) gameState.map[key] = mapGrid[key];
  }
  for (const [name, module] of Object.entries(partsOf(game))) {
    if (!module || !state[name]) continue;
    for (const [key, value] of Object.entries(state[name])) {
      module[key] = merge(module[key], value, seen);
    }
  }
  game.prng._state = state.prng;

  gameState.units.selectedUnitId = null;
  gameState.units.selectedUnitIds.length = 0;
  game.campaignModule.recomputeTerritory();
}
