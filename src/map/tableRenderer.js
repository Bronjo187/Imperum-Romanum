// @ts-check
/**
 * Holztisch, auf dem die gerahmte Kartenplatte steht.
 * 2 Draw-Calls (Tischplatte + Schatten), kein Eingriff in das Schatten-Frustum der Sonne.
 */
import * as THREE from '../../vendor/three/three.module.min.js';

/** Unterkante des Kartenrahmens (dioramaPlinth.js, WOOD_PROFILE). */
const TABLE_Y = -3.42;
/** Überstand des Rahmens über das Kartenrechteck. */
const FRAME_OVERHANG = 3.8;

/** @param {{ worldWidth: number, worldHeight: number, centerX: number, centerZ: number }} grid */
export function createTable(grid) {
  const group = new THREE.Group();
  group.name = 'Kartentisch';
  const holz = new THREE.TextureLoader().load(new URL('../../assets/ui/holz.webp', import.meta.url).href);
  holz.colorSpace = THREE.SRGBColorSpace;
  holz.wrapS = holz.wrapT = THREE.MirroredRepeatWrapping;
  holz.anisotropy = 16;
  holz.repeat.set(4.3, 5.9);
  const platte = new THREE.Mesh(
    new THREE.PlaneGeometry(1200, 1000).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: holz, color: '#ffe9d4', roughness: 0.7, envMapIntensity: 0.4, fog: false })
  );
  platte.position.y = TABLE_Y;

  // Weicher Schlagschatten: analytisch im Shader, Sonne steht links oben
  const halb = new THREE.Vector2(grid.worldWidth / 2 + FRAME_OVERHANG, grid.worldHeight / 2 + FRAME_OVERHANG);
  const schatten = new THREE.Mesh(
    new THREE.PlaneGeometry(halb.x * 2 + 80, halb.y * 2 + 80).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uHalb: { value: halb } },
      vertexShader: 'varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec2 vP; uniform vec2 uHalb;
        float d(vec2 p){ vec2 q = abs(p) - uHalb; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0); }
        void main(){
          float wurf = 1.0 - smoothstep(-3.0, 9.0, d(vP - vec2(5.0, 3.0)));
          float kontakt = 1.0 - smoothstep(-0.5, 4.0, d(vP));
          gl_FragColor = vec4(0.03, 0.015, 0.008, max(wurf * 0.62, kontakt * 0.72));
        }`,
    })
  );
  schatten.position.y = TABLE_Y + 0.03;
  schatten.renderOrder = 1;
  group.position.set(grid.centerX, 0, grid.centerZ);
  group.add(platte, schatten);
  return group;
}
