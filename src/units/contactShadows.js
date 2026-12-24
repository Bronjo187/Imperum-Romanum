// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Weiche Kontaktschatten unter Truppen und Schiffen: ein einziges InstancedMesh
 * (1 Draw-Call, 2 Dreiecke je Einheit). Rein optisch; ausgeblendet kostet es nichts.
 */

const CAPACITY = 96;

function createBlobTexture() {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
      const t = Math.min(1, Math.max(0, (1 - d) / 0.65));
      // alphaMap liest den Grünkanal
      data.fill(Math.round(t * t * (3 - 2 * t) * 255), (y * size + x) * 4, (y * size + x) * 4 + 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export class ContactShadows {
  /**
   * @param {THREE.Object3D} parent
   * @param {(x: number, z: number) => number} height sichtbare Geländehöhe
   */
  constructor(parent, height) {
    this._height = height;
    this.enabled = false;
    this._count = 0;
    this._matrix = new THREE.Matrix4();
    const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const material = new THREE.MeshBasicMaterial({
      color: '#0c100a',
      alphaMap: createBlobTexture(),
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.InstancedMesh(geometry, material, CAPACITY);
    this.mesh.name = 'ContactShadows';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.visible = false;
    parent.add(this.mesh);
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (!enabled) this.mesh.visible = false;
  }

  begin() {
    this._count = 0;
  }

  /**
   * @param {number} x
   * @param {number} z
   * @param {number} width quer zur Blickrichtung
   * @param {number} length in Blickrichtung
   * @param {number} yaw
   * @param {number | null} level ebene Wasserhöhe; `null` folgt dem Gelände
   */
  add(x, z, width, length, yaw, level) {
    if (this._count >= CAPACITY) return;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const ax = cos * width;
    const az = -sin * width;
    const bx = sin * length;
    const bz = cos * length;
    let y;
    let ay = 0;
    let by = 0;
    if (level === null) {
      // An den Hang kippen, damit die Scheibe nicht im Boden verschwindet
      const h = this._height;
      y = h(x, z) + 0.035;
      ay = h(x + ax * 0.35, z + az * 0.35) - h(x - ax * 0.35, z - az * 0.35);
      by = h(x + bx * 0.35, z + bz * 0.35) - h(x - bx * 0.35, z - bz * 0.35);
      ay /= 0.7;
      by /= 0.7;
    } else {
      y = level + 0.03;
    }
    this._matrix.set(ax, 0, bx, x, ay, 1, by, y, az, 0, bz, z, 0, 0, 0, 1);
    this.mesh.setMatrixAt(this._count++, this._matrix);
  }

  end() {
    this.mesh.count = this._count;
    this.mesh.visible = this._count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    const material = /** @type {THREE.MeshBasicMaterial} */ (this.mesh.material);
    material.alphaMap?.dispose();
    material.dispose();
    this.mesh.dispose();
  }
}
