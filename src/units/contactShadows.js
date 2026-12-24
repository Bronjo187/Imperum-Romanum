// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Weiche Kontaktschatten unter Truppen und Schiffen: ein einziges InstancedMesh
 * (1 Draw-Call, 2 Dreiecke je Einheit; Überlappungen werden nicht dunkler). Rein optisch; ausgeblendet kostet es nichts.
 */

const CAPACITY = 96;

const OPACITY = 0.42;

/**
 * Überlappende Schatten dürfen sich nicht aufaddieren: Jeder Bildpunkt kennt alle Scheiben
 * und zeichnet nur, wenn seine eigene dort die stärkste ist (Maximum statt Summe).
 */
function useStrongestOnly(material, uniforms) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec2 vShadowPos;
varying float vShadowId;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vShadowPos = (instanceMatrix * vec4(transformed, 1.0)).xz;
vShadowId = float(gl_InstanceID);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec4 uBlobA[${CAPACITY}];
uniform vec2 uBlobB[${CAPACITY}];
uniform int uBlobCount;
varying vec2 vShadowPos;
varying float vShadowId;
float blobStrength(int i) {
  vec2 d = vShadowPos - uBlobA[i].xy;
  float r = 2.0 * length(vec2(dot(d, uBlobA[i].zw), dot(d, uBlobB[i])));
  float t = clamp((1.0 - r) / 0.65, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}`)
      .replace('#include <alphamap_fragment>', `int self = int(vShadowId + 0.5);
float strength = blobStrength(self);
for (int i = 0; i < ${CAPACITY}; i++) {
  if (i >= uBlobCount) break;
  if (i == self) continue;
  float other = blobStrength(i);
  if (other > strength || (other == strength && i < self)) discard;
}
diffuseColor.a *= strength;`);
  };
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
      transparent: true,
      opacity: OPACITY,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this._blobs = {
      uBlobA: { value: Array.from({ length: CAPACITY }, () => new THREE.Vector4()) },
      uBlobB: { value: Array.from({ length: CAPACITY }, () => new THREE.Vector2()) },
      uBlobCount: { value: 0 },
    };
    useStrongestOnly(material, this._blobs);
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
    // Mitte und Kehrwert-Achsen, damit der Shader die Stärke an jedem Ort kennt
    this._blobs.uBlobA.value[this._count].set(x, z, ax / (width * width), az / (width * width));
    this._blobs.uBlobB.value[this._count].set(bx / (length * length), bz / (length * length));
    this.mesh.setMatrixAt(this._count++, this._matrix);
  }

  end() {
    this.mesh.count = this._count;
    this._blobs.uBlobCount.value = this._count;
    this.mesh.visible = this._count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    const material = /** @type {THREE.MeshBasicMaterial} */ (this.mesh.material);
    material.dispose();
    this.mesh.dispose();
  }
}
