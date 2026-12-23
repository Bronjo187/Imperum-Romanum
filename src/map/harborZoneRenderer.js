// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { HARBOR_ZONE_RADIUS, canUsePort } from './harborZone.js';

/**
 * Dezente Fläche mit Rand auf dem Wasser rund um jeden Hafen. Ein einziger Draw-Call:
 * der Shader bildet die Vereinigung aller Kreise, dadurch verschmelzen Nachbarhäfen.
 * Land verdeckt die Fläche über den Tiefentest, unerkundete Häfen bleiben unsichtbar.
 */
export class HarborZoneRenderer {
  /**
   * @param {object} params
   * @param {THREE.Scene} params.scene
   * @param {import('./mapGrid.js').MapGrid} params.mapGrid
   * @param {any} params.gameState
   * @param {import('../fog/fogOfWar.js').FogOfWarModule} params.fogOfWar
   * @param {import('../fog/fogRenderer.js').FogRenderer} params.fogRenderer
   */
  constructor({ scene, mapGrid, gameState, fogOfWar, fogRenderer }) {
    this._grid = mapGrid;
    this._gameState = gameState;
    this._fogOfWar = fogOfWar;
    this._fogRenderer = fogRenderer;
    this._ports = mapGrid.getAllPorts();
    const count = Math.max(1, this._ports.length);
    /** xy = Welt-XZ, z = 1 sichtbar, w = 1 nutzbar für Rom */
    this._data = Array.from({ length: count }, () => new THREE.Vector4());

    const pad = HARBOR_ZONE_RADIUS + 0.5;
    const xs = this._ports.map((p) => p.x);
    const zs = this._ports.map((p) => p.z);
    const minX = Math.min(...xs) - pad;
    const maxX = Math.max(...xs) + pad;
    const minZ = Math.min(...zs) - pad;
    const maxZ = Math.max(...zs) + pad;
    const geometry = new THREE.PlaneGeometry(maxX - minX, maxZ - minZ);
    geometry.rotateX(-Math.PI / 2);
    geometry.translate((minX + maxX) / 2, 0, (minZ + maxZ) / 2);

    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uPorts: { value: this._data },
        uRadius: { value: HARBOR_ZONE_RADIUS },
      },
      vertexShader: `
        varying vec2 vWorld;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: `
        uniform vec4 uPorts[${count}];
        uniform float uRadius;
        varying vec2 vWorld;
        void main() {
          float best = 1e5;
          float usable = 0.0;
          for (int i = 0; i < ${count}; i++) {
            if (uPorts[i].z < 0.5) continue;
            float d = distance(vWorld, uPorts[i].xy);
            if (d < best) { best = d; usable = uPorts[i].w; }
          }
          float edge = best - uRadius;
          float aa = fwidth(edge) + 0.01;
          if (edge > aa) discard;
          float inside = 1.0 - smoothstep(-aa, aa, edge);
          // Saum höchstens ~2 Bildpunkte schmal, bleibt herausgezoomt dank aa sichtbar
          float rimHalf = min(0.03, fwidth(edge));
          float rim = 1.0 - smoothstep(rimHalf, rimHalf + aa, abs(edge + rimHalf + 0.02));
          vec3 color = mix(vec3(0.80, 0.83, 0.86), vec3(1.0, 0.83, 0.45), usable);
          float alpha = inside * mix(0.05, 0.11, usable) + rim * mix(0.22, 0.45, usable);
          gl_FragColor = vec4(color, alpha);
          #include <colorspace_fragment>
        }`,
    });
    this._mesh = new THREE.Mesh(geometry, material);
    this._mesh.name = 'HarborZones';
    this._mesh.renderOrder = 4;
    scene.add(this._mesh);
  }

  /** @param {number} waterOffset aktueller Wasserstand gegenüber der Ruhelage */
  update(waterOffset) {
    this._mesh.position.y = this._grid.waterSurfaceY + waterOffset + 0.035;
    const revealAll = this._fogRenderer.isDevFogDisabled;
    for (let i = 0; i < this._ports.length; i++) {
      const port = this._ports[i];
      this._data[i].set(
        port.x,
        port.z,
        revealAll || this._fogOfWar.isTileExplored('rome', port.col, port.row) ? 1 : 0,
        canUsePort(this._gameState, 'rome', port) ? 1 : 0
      );
    }
  }
}
