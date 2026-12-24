// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

const VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

/**
 * Schlankes Tabletop-Post-Processing auf dem fertig gerenderten Bild: Bloom + Vignette + Lichtstrahlen.
 *
 * Bewusst kein EffectComposer: Die Szene wird weiter direkt auf den Canvas gezeichnet
 * (MSAA, ACES und sRGB je Material). So bleiben die Farben von Kriegsnebel-Pergament,
 * Grenzen und Labels unverändert, die nach dem Tone Mapping geschrieben werden.
 */
export class TabletopPost {
  /** @param {THREE.WebGLRenderer} renderer */
  constructor(renderer) {
    this._renderer = renderer;
    this._size = new THREE.Vector2();
    this._camera = new THREE.Camera();
    this._scene = new THREE.Scene();

    // Ein bildschirmfüllendes Dreieck für alle Durchgänge
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this._quad = new THREE.Mesh(geometry);
    this._quad.frustumCulled = false;
    this._scene.add(this._quad);

    /** @type {THREE.FramebufferTexture | null} */
    this._frame = null;
    const target = () => new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this._half = [target(), target()];
    this._quarter = [target(), target()];

    const material = (fragmentShader, uniforms) =>
      new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader,
        uniforms,
        depthTest: false,
        depthWrite: false,
      });

    this._bright = material(
      `uniform sampler2D uMap; uniform vec2 uTexel; varying vec2 vUv;
      vec3 pick(vec2 o) {
        vec3 c = texture2D(uMap, vUv + o * uTexel).rgb;
        return c * smoothstep(0.92, 0.98, dot(c, vec3(0.2126, 0.7152, 0.0722)));
      }
      void main() {
        gl_FragColor = vec4(0.25 * (pick(vec2(-1.0)) + pick(vec2(1.0, -1.0)) + pick(vec2(-1.0, 1.0)) + pick(vec2(1.0))), 1.0);
      }`,
      { uMap: { value: null }, uTexel: { value: new THREE.Vector2() } }
    );
    this._blur = material(
      `uniform sampler2D uMap; uniform vec2 uStep; varying vec2 vUv;
      void main() {
        vec3 c = texture2D(uMap, vUv).rgb * 0.2270;
        c += (texture2D(uMap, vUv + uStep * 1.3846).rgb + texture2D(uMap, vUv - uStep * 1.3846).rgb) * 0.3162;
        c += (texture2D(uMap, vUv + uStep * 3.2308).rgb + texture2D(uMap, vUv - uStep * 3.2308).rgb) * 0.0703;
        gl_FragColor = vec4(c, 1.0);
      }`,
      { uMap: { value: null }, uStep: { value: new THREE.Vector2() } }
    );

    // Ergebnis = Bloom + Bild * Vignette (ein einziger Blend-Durchgang)
    this._composite = material(
      `uniform sampler2D uNear; uniform sampler2D uWide; varying vec2 vUv;
      #ifdef GOD_RAYS
      uniform vec2 uSun; uniform float uAspect; uniform float uRays;
      #endif
      void main() {
        // strength 0.22, radius 0.45 = Anteil des breiten Halos
        vec3 bloom = mix(texture2D(uNear, vUv).rgb, texture2D(uWide, vUv).rgb, 0.45) * 0.22;
        float vignette = 1.0 - 0.24 * smoothstep(0.55, 1.0, length(vUv - 0.5) * 1.4142);
        #ifdef GOD_RAYS
        // Strahlenfächer von der Sonne über dem oberen Bildrand; zur Bildmitte hin ausgeblendet
        vec2 d = vUv - uSun;
        d.x *= uAspect;
        float fall = uRays * (1.0 - smoothstep(0.28, 0.95, length(d)));
        // Ohne Blick zur Sonne und unterhalb der Strahlen wird nichts gerechnet
        if (fall > 0.0) {
          float a = atan(d.x, -d.y);
          float streak = sin(a * 17.0 + 0.6) * 0.5 + sin(a * 31.0 + 1.7) * 0.3 + sin(a * 7.0 + 4.0) * 0.2;
          bloom += vec3(1.0, 0.82, 0.5) * smoothstep(0.05, 0.85, streak) * fall * 0.055;
        }
        #endif
        gl_FragColor = vec4(bloom, vignette);
      }`,
      {
        uNear: { value: this._half[0].texture },
        uWide: { value: this._quarter[0].texture },
        uSun: { value: new THREE.Vector2(0.5, 1.25) },
        uAspect: { value: 1 },
        uRays: { value: 0 },
      }
    );
    this._toSun = new THREE.Vector3();
    this._forward = new THREE.Vector3();
    this._inverse = new THREE.Quaternion();
    this._composite.transparent = true;
    this._composite.blending = THREE.CustomBlending;
    this._composite.blendSrc = THREE.OneFactor;
    this._composite.blendDst = THREE.SrcAlphaFactor;
    this._composite.blendSrcAlpha = THREE.ZeroFactor;
    this._composite.blendDstAlpha = THREE.OneFactor;
  }

  /** @param {boolean} enabled Aus = der Shader enthält die Strahlen gar nicht. */
  setRays(enabled) {
    if (Boolean(this._composite.defines.GOD_RAYS !== undefined) === enabled) return;
    if (enabled) this._composite.defines.GOD_RAYS = '';
    else delete this._composite.defines.GOD_RAYS;
    this._composite.needsUpdate = true;
  }

  /** Stärke und Ursprung nach dem Blick zur Sonne. */
  _aimRays(camera, sunDirection) {
    const forward = camera.getWorldDirection(this._forward);
    const flat = Math.hypot(forward.x, forward.z) || 1;
    const sunFlat = Math.hypot(sunDirection.x, sunDirection.z) || 1;
    const facing = (forward.x * sunDirection.x + forward.z * sunDirection.z) / (flat * sunFlat);
    // Flacher Blick zeigt mehr Strahlen als die Draufsicht
    const low = 1 - 0.65 * THREE.MathUtils.smoothstep(-forward.y, 0.45, 0.95);
    const uniforms = this._composite.uniforms;
    uniforms.uRays.value = THREE.MathUtils.smoothstep(facing, -0.1, 0.95) * low;
    const local = this._toSun.copy(sunDirection).applyQuaternion(this._inverse.copy(camera.quaternion).invert());
    uniforms.uSun.value.x = 0.5 + local.x * 0.8;
  }

  _resize(width, height) {
    this._frame?.dispose();
    this._frame = new THREE.FramebufferTexture(width, height);
    this._frame.minFilter = THREE.LinearFilter;
    this._frame.magFilter = THREE.LinearFilter;
    const set = (targets, div) => {
      for (const t of targets) t.setSize(Math.max(1, width >> div), Math.max(1, height >> div));
    };
    set(this._half, 1);
    set(this._quarter, 2);
  }

  _pass(material, target) {
    this._quad.material = material;
    this._renderer.setRenderTarget(target);
    this._renderer.render(this._scene, this._camera);
  }

  _blurPair(source, pair) {
    const { width, height } = pair[0];
    this._blur.uniforms.uMap.value = source;
    this._blur.uniforms.uStep.value.set(1 / width, 0);
    this._pass(this._blur, pair[1]);
    this._blur.uniforms.uMap.value = pair[1].texture;
    this._blur.uniforms.uStep.value.set(0, 1 / height);
    this._pass(this._blur, pair[0]);
  }

  /**
   * Nach dem Szenen-Render aufrufen.
   * @param {THREE.Camera} camera
   * @param {THREE.Vector3} sunDirection Richtung zur Sonne (normiert)
   */
  render(camera, sunDirection) {
    const renderer = this._renderer;
    const size = renderer.getDrawingBufferSize(this._size);
    if (!this._frame || this._frame.image.width !== size.x || this._frame.image.height !== size.y) {
      this._resize(size.x, size.y);
    }
    renderer.copyFramebufferToTexture(this._frame);

    this._bright.uniforms.uMap.value = this._frame;
    this._bright.uniforms.uTexel.value.set(0.5 / size.x, 0.5 / size.y);
    this._pass(this._bright, this._half[0]);
    this._blurPair(this._half[0].texture, this._half);
    this._blurPair(this._half[0].texture, this._quarter);

    if (this._composite.defines.GOD_RAYS !== undefined) {
      this._composite.uniforms.uAspect.value = size.x / size.y;
      this._aimRays(camera, sunDirection);
    }

    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    this._pass(this._composite, null);
    renderer.autoClear = autoClear;
  }
}
