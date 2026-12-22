// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Backt einen prozeduralen mediterranen Himmelsdom (goldener Horizont, azurblauer Zenit,
 * warmer Boden-Bounce) per PMREM in eine Environment-Map für das Image-Based Lighting.
 *
 * @param {THREE.WebGLRenderer} renderer
 * @returns {THREE.Texture}
 */
export function createSkyEnvironment(renderer) {
  const geometry = new THREE.SphereGeometry(10, 32, 16);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uZenith: { value: new THREE.Color('#5c9ad2') },
      uHorizon: { value: new THREE.Color('#f7e3ba') },
      uGround: { value: new THREE.Color('#8f7754') },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uZenith, uHorizon, uGround;
      varying vec3 vDir;
      void main() {
        float h = normalize(vDir).y;
        vec3 sky = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.55));
        gl_FragColor = vec4(mix(sky, uGround, smoothstep(0.0, -0.18, h)), 1.0);
      }`,
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(geometry, material));

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(scene, 0.02);
  pmrem.dispose();
  geometry.dispose();
  material.dispose();
  return target.texture;
}
