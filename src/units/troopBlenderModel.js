// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Landtruppen aus Blender (`tools/blender/build_troops.py`), Standard; `?blender=0` zeigt die alten
 * Code-Figuren. Jedes Truppenmodell baut wie bisher seine Code-Geometrien; sobald die Datei geladen
 * ist, werden nur die Figurenteile ausgetauscht (gleiche Namen, gleiche Koordinaten). Aufstellung,
 * Bewegung, Instancing, Standarten und Lagerfeuer bleiben. Scheitert das Laden, bleiben die alten
 * Figuren stehen.
 */

export const useBlenderTroops =
  new URLSearchParams(globalThis.location?.search ?? '').get('blender') !== '0';

const asset = (name) => new URL(`../../assets/models/${name}`, import.meta.url).href;

/** Teile, die im Blender-Modell in einem anderen Teil stecken. */
const MERGED = new Set(['legion.armor']);

/** @type {Promise<{ parts: Map<string, THREE.BufferGeometry>, material: THREE.Material }> | null} */
let loading = null;
/** @type {Map<string, THREE.BufferGeometry>} Teil + Farben → eingefärbte Geometrie */
const tinted = new Map();

// Lader erst bei Bedarf holen: mit ?blender=0 wird nichts zusätzlich heruntergeladen
function load() {
  return (loading ??= (async () => {
    const { GLTFLoader } = await import('../../vendor/three/addons/GLTFLoader.js');
    const textures = new THREE.TextureLoader();
    const [gltf, map, orm] = await Promise.all([
      new GLTFLoader().loadAsync(asset('troops.glb')),
      textures.loadAsync(asset('troops.png')),
      textures.loadAsync(asset('troops-orm.png')),
    ]);
    for (const texture of [map, orm]) {
      texture.flipY = false; // Koordinaten wie im glTF
      texture.anisotropy = 4;
    }
    // Der Atlas enthält nur Helligkeiten, die Farben stehen in den Vertexfarben
    const material = new THREE.MeshStandardMaterial({
      map,
      roughnessMap: orm,
      metalnessMap: orm,
      roughness: 1,
      metalness: 1,
      vertexColors: true,
      side: THREE.DoubleSide,
    });
    const parts = new Map();
    // Der Lader entfernt Punkte aus Namen, der ursprüngliche steht in userData.name
    for (const node of gltf.scene.children) parts.set(node.userData.name ?? node.name, /** @type {any} */ (node).geometry);
    return { parts, material };
  })());
}

/**
 * Kopie mit eigenen Vertexfarben; alle übrigen Puffer werden geteilt. Der Alphawert der Vorlage
 * markiert die einzufärbenden Punkte: 0.75 Fraktion, 0.5 Akzent, 0.25 zweiter Akzent.
 */
function tint(source, name, { main, accent = main, alt = accent }) {
  const key = `${name}|${main}|${accent}|${alt}`;
  let geo = tinted.get(key);
  if (geo) return geo;
  const from = source.attributes.color;
  const colors = new Float32Array(from.count * 3);
  const tones = [alt, accent, main].map((c) => (c ? new THREE.Color(c) : null));
  for (let i = 0; i < from.count; i++) {
    const flag = Math.round(from.getW(i) * 4); // 1 = zweiter Akzent, 2 = Akzent, 3 = Fraktion, 4 = fest
    const tone = flag < 4 ? tones[flag - 1] : null;
    colors[i * 3] = from.getX(i) * (tone ? tone.r : 1);
    colors[i * 3 + 1] = from.getY(i) * (tone ? tone.g : 1);
    colors[i * 3 + 2] = from.getZ(i) * (tone ? tone.b : 1);
  }
  geo = new THREE.BufferGeometry();
  geo.setIndex(source.index);
  for (const attribute of ['position', 'normal', 'uv']) geo.setAttribute(attribute, source.attributes[attribute]);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  tinted.set(key, geo);
  return geo;
}

/**
 * Tauscht in einem fertig gebauten Trupp die Figurenteile gegen die Blender-Netze.
 *
 * @param {THREE.Group} group Trupp mit Code-Geometrien aus `kit`
 * @param {string} model Präfix der Netznamen in `troops.glb`
 * @param {Record<string, any>} kit Bausatz des Modells (Schlüssel = Teilname)
 * @param {{ main?: string, accent?: string, alt?: string }} [colors]
 */
export function applyBlenderTroops(group, model, kit, colors = {}) {
  if (!useBlenderTroops || !globalThis.document) return;
  const names = new Map(Object.entries(kit).map(([key, value]) => [value, `${model}.${key}`]));
  /** @type {Array<[any, string]>} */
  const meshes = [];
  group.traverse((node) => {
    const mesh = /** @type {any} */ (node);
    if (mesh.isMesh && names.has(mesh.geometry)) meshes.push([mesh, /** @type {string} */ (names.get(mesh.geometry))]);
  });
  load().then(({ parts, material }) => {
    for (const [mesh, name] of meshes) {
      const source = parts.get(name);
      if (source) {
        mesh.geometry = tint(source, name, colors);
        mesh.material = material;
      } else if (MERGED.has(name)) {
        mesh.visible = false;
      }
    }
  }).catch((error) => console.error('Blender-Truppen nicht ladbar, alte Figuren bleiben:', error));
}

/**
 * Einzelne Figurenteile für Aufbauten außerhalb der Trupps (Besatzung der Kriegselefanten).
 * @param {string[]} names Netznamen in `troops.glb`
 * @param {{ main?: string, accent?: string, alt?: string }} colors
 */
export async function loadTroopParts(names, colors) {
  const { parts, material } = await load();
  return { material, geometries: names.map((name) => tint(parts.get(name), name, colors)) };
}

/** Gibt Geometrien, Texturen und das Material frei. */
export function disposeTroopAssets() {
  for (const geo of tinted.values()) geo.dispose();
  tinted.clear();
  loading?.then(({ parts, material }) => {
    for (const geo of parts.values()) geo.dispose();
    const standard = /** @type {THREE.MeshStandardMaterial} */ (material);
    standard.map?.dispose();
    standard.roughnessMap?.dispose();
    standard.dispose();
  }).catch(() => {});
  loading = null;
}
