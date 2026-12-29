// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import {
  FOG_EXPLORED,
  FOG_VISIBLE,
  ITALY_COAST_FADE_WIDTH,
  ITALY_COAST_SEA_RADIUS,
  getItalyCoastSeaDistance,
} from './fogOfWar.js';

/**
 * Höhe der Pergament-Ebene: knapp unter dem Meeresspiegel (das Wasser ist dort durchsichtig).
 * Läge sie darüber, verdeckte ihre Kante das Meer dahinter als harte, eckige Linie.
 */
const PARCHMENT_Y = 0.04;
const SEA_FLOOR_Y = '-0.35';

/**
 * 3D-Renderer für den zweistufigen Kriegsnebel im Antike-Pergament-Look.
 *
 * Architektur & Performance:
 * - Eine einzige THREE.DataTexture (cols × rows, LinearFilter) mit 2 geglätteten Kanälen:
 *     R = Erkundet-Maske (0 = Unerkundet/Pergament, 1 = Erkundet/Sichtbar)
 *     G = Aktiv-Sichtbar-Maske (0 = Nebel/Abgedunkelt, 1 = Voll beleuchtet)
 *     B = Küstenzone vor Italien (dort kein Tusche-Saum, damit das Meer weich ausläuft)
 * - GPU-Upload erfolgt NUR, wenn fogOfWar.renderDirty === true (niemals blind pro Frame).
 * - Welt-XZ-Shader-Injection (onBeforeCompile) auf bestehenden Materialien (Terrain, Wasser,
 *   Berge, Schneegipfel, Bäume) -> 0 zusätzliche Draw-Calls & 0 Parallax-Versatz beim Drehen/Kippen.
 * - Im Bereich FOG_UNEXPLORED (R ≈ 0) werden Terrain auf eine sanfte Pergament-Ebene abgeflacht
 *   und 3D-Gebirge/Bäume komplett eingezogen, sodass nichts aus dem Pergament heraussticht.
 */
export class FogRenderer {
  /**
   * @param {object} params
   * @param {import('../map/mapGrid.js').MapGrid} params.mapGrid
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   * @param {string} [params.viewerFactionId='rome']
   */
  constructor({ mapGrid, gameState, eventBus, viewerFactionId = 'rome' }) {
    this._mapGrid = mapGrid;
    this._gameState = gameState;
    this._eventBus = eventBus;
    this._viewerFactionId = viewerFactionId;

    this._cols = mapGrid.cols;
    this._rows = mapGrid.rows;
    const total = this._cols * this._rows;

    // Vorallokierte Scratch-Buffer für 1-Pass-Weichzeichnung (0 Allokationen bei Updates)
    this._rawExplored = new Uint8Array(total);
    this._rawVisible = new Uint8Array(total);
    this._tmpExplored = new Uint8Array(total);
    this._tmpVisible = new Uint8Array(total);
    this._texData = new Uint8Array(total * 4);

    // Feste Küstenmasken: weicher Auslauf des bekannten Meeres ins Pergament (nur Optik)
    this._coastFade = new Uint8Array(total);
    this._coastZone = new Uint8Array(total);
    if (viewerFactionId === 'rome') {
      const seaDistance = getItalyCoastSeaDistance(mapGrid);
      for (let i = 0; i < total; i++) {
        if (seaDistance[i] === Infinity) continue;
        const t = 1 - (seaDistance[i] - ITALY_COAST_SEA_RADIUS) / ITALY_COAST_FADE_WIDTH;
        this._coastFade[i] = Math.round(Math.max(0, Math.min(1, t)) * 255);
        this._coastZone[i] = 255;
      }
    }

    this.fogTexture = new THREE.DataTexture(
      this._texData,
      this._cols,
      this._rows,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.fogTexture.magFilter = THREE.LinearFilter;
    this.fogTexture.minFilter = THREE.LinearFilter;
    this.fogTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.fogTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.fogTexture.flipY = false;
    this.fogTexture.generateMipmaps = false;

    this._devFogDisabled = false;
    this._lastUploadedVersion = -1;
    /** Steigt bei jeder sichtbaren Änderung des Nebels. */
    this.revision = 0;

    // Gemeinsame Shader-Uniforms für alle gepatchten Materialien
    this._sharedUniforms = {
      uFogTex: { value: this.fogTexture },
      uFogOrigin: { value: new THREE.Vector2(mapGrid.originX, mapGrid.originZ) },
      uFogWorldSize: { value: new THREE.Vector2(mapGrid.worldWidth, mapGrid.worldHeight) },
      uFogEnabled: { value: 1.0 },
    };

    // Initiale Textur sofort füllen
    this.syncTexture(true);
  }

  /** Gemeinsame Nebel-Uniforms für eigene Shader (z. B. Kielwasser und Marschstaub). */
  get uniforms() {
    return this._sharedUniforms;
  }

  /** @returns {boolean} */
  get isDevFogDisabled() {
    return this._devFogDisabled;
  }

  /**
   * Nicht-destruktiver Entwickler-Override (läuft sofort via realDeltaTime, auch in Pause).
   * Die 2D-Logik läuft im Hintergrund unverändert weiter.
   * @param {boolean} disabled
   */
  setDevFogDisabled(disabled) {
    const next = Boolean(disabled);
    if (this._devFogDisabled === next) return;
    this._devFogDisabled = next;
    this._sharedUniforms.uFogEnabled.value = next ? 0.0 : 1.0;
    this._gameState.dev.fogDisabled = next;
    this.revision++;
    this._eventBus.emit('fog:devOverrideChanged', { disabled: next });
  }

  toggleDevFogDisabled() {
    this.setDevFogDisabled(!this._devFogDisabled);
    return this._devFogDisabled;
  }

  /**
   * Synchronisiert die GPU-DataTexture NUR bei echten Änderungen (renderDirty / version-Check).
   * @param {boolean} [force=false]
   */
  syncTexture(force = false) {
    const faction = this._gameState.factions[this._viewerFactionId];
    const fog = faction && faction.fogOfWar;
    if (!fog) return;

    if (!force && !fog.renderDirty && fog.version === this._lastUploadedVersion) {
      return;
    }

    const cols = this._cols;
    const rows = this._rows;
    const grid = fog.grid;
    const total = cols * rows;

    const rawE = this._rawExplored;
    const rawV = this._rawVisible;
    const tmpE = this._tmpExplored;
    const tmpV = this._tmpVisible;

    // 1) Roh-Masken extrahieren: R = Explored (>=1), G = Visible (===2)
    for (let i = 0; i < total; i++) {
      const state = grid[i];
      rawE[i] = state >= FOG_EXPLORED ? 255 : this._coastFade[i];
      rawV[i] = state === FOG_VISIBLE ? 255 : 0;
    }

    // 2) Schneller separabler 3x3-Zeltfilter [1, 2, 1] / 4 für organische, weiche Nebelkanten
    //    Horizontaler Pass
    for (let r = 0; r < rows; r++) {
      const rowOff = r * cols;
      for (let c = 0; c < cols; c++) {
        const cL = c > 0 ? c - 1 : 0;
        const cR = c < cols - 1 ? c + 1 : cols - 1;
        tmpE[rowOff + c] = (rawE[rowOff + cL] + (rawE[rowOff + c] << 1) + rawE[rowOff + cR] + 2) >> 2;
        tmpV[rowOff + c] = (rawV[rowOff + cL] + (rawV[rowOff + c] << 1) + rawV[rowOff + cR] + 2) >> 2;
      }
    }

    //    Vertikaler Pass direkt in die RGBA-DataTexture
    const out = this._texData;
    for (let r = 0; r < rows; r++) {
      const rU = (r > 0 ? r - 1 : 0) * cols;
      const rC = r * cols;
      const rD = (r < rows - 1 ? r + 1 : rows - 1) * cols;

      for (let c = 0; c < cols; c++) {
        const idx = rC + c;
        const smoothE = (tmpE[rU + c] + (tmpE[rC + c] << 1) + tmpE[rD + c] + 2) >> 2;
        const smoothV = (tmpV[rU + c] + (tmpV[rC + c] << 1) + tmpV[rD + c] + 2) >> 2;
        const p = idx << 2;
        out[p] = smoothE;
        out[p + 1] = smoothV;
        out[p + 2] = this._coastZone[idx];
        out[p + 3] = 255;
      }
    }

    this.fogTexture.needsUpdate = true;
    this.revision++;
    fog.renderDirty = false;
    this._lastUploadedVersion = fog.version;
  }

  /** Ist in diesem Weltausschnitt (samt einem Feld Rand) irgendetwas entdeckt? */
  isAreaKnown(x0, z0, x1, z1) {
    if (this._devFogDisabled) return true;
    const { originX, originZ } = this._mapGrid;
    const c1 = Math.min(this._cols - 1, Math.ceil(x1 + originX) + 1);
    const r1 = Math.min(this._rows - 1, Math.ceil(z1 + originZ) + 1);
    for (let r = Math.max(0, Math.floor(z0 + originZ) - 1); r <= r1; r++) {
      for (let c = Math.max(0, Math.floor(x0 + originX) - 1); c <= c1; c++) {
        if (this._texData[(r * this._cols + c) * 4] > 0) return true;
      }
    }
    return false;
  }

  /**
   * Injiziert den 1:1 Welt-XZ Kriegsnebel-Shader in bestehende Three.js-Materialien.
   *
   * @param {THREE.Material} material
   * @param {'terrain' | 'water' | 'river' | 'prop' | 'skirt'} mode
   */
  applyToMaterial(material, mode) {
    const uniforms = this._sharedUniforms;

    material.customProgramCacheKey = () => `chronicle-fog-v2-${mode}`;

    material.onBeforeCompile = (shader) => {
      shader.uniforms.uFogTex = uniforms.uFogTex;
      shader.uniforms.uFogOrigin = uniforms.uFogOrigin;
      shader.uniforms.uFogWorldSize = uniforms.uFogWorldSize;
      shader.uniforms.uFogEnabled = uniforms.uFogEnabled;

      // ---- Vertex Shader Injection ----
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uFogTex;
        uniform vec2 uFogOrigin;
        uniform vec2 uFogWorldSize;
        uniform float uFogEnabled;
        varying vec2 vFogUv;
        varying vec2 vFogWorldXZ;`
      );

      if (mode === 'terrain' || mode === 'river') {
        const riverExtra = mode === 'river' ? ' + 0.01' : '';
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 fogWPos = modelMatrix * vec4(transformed, 1.0);
          vFogWorldXZ = fogWPos.xz;
          vFogUv = clamp((fogWPos.xz + uFogOrigin) / uFogWorldSize, 0.002, 0.998);
          float fogExploredV = texture2D(uFogTex, vFogUv).r;
          float fogRevealV = mix(1.0, smoothstep(0.06, 0.68, fogExploredV), uFogEnabled);
          float parchmentY = ${PARCHMENT_Y} + sin(fogWPos.x * 0.11) * cos(fogWPos.z * 0.11) * 0.02${riverExtra};
          // Meeresboden flach halten (unter Wasser unsichtbar), sonst verdeckt der Abhang zum
          // Pergament das Meer als harte Kante; am Kartenrand bleibt er passend zur Schnittwand
          vec2 fogRim = min(fogWPos.xz + uFogOrigin, uFogWorldSize - uFogOrigin - fogWPos.xz);
          float floorY = uFogEnabled > 0.5 && min(fogRim.x, fogRim.y) > 0.6 ? max(transformed.y, ${SEA_FLOOR_Y}) : transformed.y;
          transformed.y = mix(parchmentY, floorY, fogRevealV);`
        );
      } else if (mode === 'skirt') {
        // Querschnittswand: nur die Oberkante folgt der Pergament-Ebene, der Fuß bleibt stehen
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 fogWPos = modelMatrix * vec4(transformed, 1.0);
          vFogWorldXZ = fogWPos.xz;
          vFogUv = clamp((fogWPos.xz + uFogOrigin) / uFogWorldSize, 0.002, 0.998);
          float fogRevealV = mix(1.0, smoothstep(0.06, 0.68, texture2D(uFogTex, vFogUv).r), uFogEnabled);
          float parchmentY = ${PARCHMENT_Y} + sin(fogWPos.x * 0.11) * cos(fogWPos.z * 0.11) * 0.02;
          // Oberkanten (ab Meeresspiegel) schließen bündig an das Pergament an
          float hiddenY = transformed.y > 0.11 ? parchmentY : transformed.y;
          transformed.y = mix(hiddenY, transformed.y, fogRevealV);`
        );
      } else if (mode === 'water') {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 fogWPos = modelMatrix * vec4(transformed, 1.0);
          vFogWorldXZ = fogWPos.xz;
          vFogUv = clamp((fogWPos.xz + uFogOrigin) / uFogWorldSize, 0.002, 0.998);`
        );
      } else {
        // mode === 'prop' (InstancedMesh Gebirge, Schneegipfel, Zypressen, Pinien)
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 fogAnchorLocal = vec4(0.0, 0.0, 0.0, 1.0);
          #ifdef USE_INSTANCING
            fogAnchorLocal = instanceMatrix * fogAnchorLocal;
          #endif
          vec4 fogAnchorWorld = modelMatrix * fogAnchorLocal;
          vFogWorldXZ = fogAnchorWorld.xz;
          vFogUv = clamp((fogAnchorWorld.xz + uFogOrigin) / uFogWorldSize, 0.002, 0.998);
          float fogExploredV = texture2D(uFogTex, vFogUv).r;
          float fogPropReveal = mix(1.0, smoothstep(0.18, 0.72, fogExploredV), uFogEnabled);
          transformed *= fogPropReveal;
          transformed.y -= (1.0 - fogPropReveal) * 0.65;`
        );
      }

      // ---- Fragment Shader Injection ----
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uFogTex;
        uniform float uFogEnabled;
        varying vec2 vFogUv;
        varying vec2 vFogWorldXZ;

        float fogHash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float fogValueNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = fogHash21(i);
          float b = fogHash21(i + vec2(1.0, 0.0));
          float c = fogHash21(i + vec2(0.0, 1.0));
          float d = fogHash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        vec3 computeAntiqueParchment(vec2 wxz) {
          // Prozedurale Papier-/Steinkarten-Körnung
          float nLarge = fogValueNoise(wxz * 0.085);
          float nMid = fogValueNoise(wxz * 0.34);
          float nFine = fogValueNoise(wxz * 1.45);
          float paperTone = nLarge * 0.55 + nMid * 0.30 + nFine * 0.15;

          vec3 colLight = vec3(0.847, 0.784, 0.658); // #d8c8a8
          vec3 colDark  = vec3(0.745, 0.663, 0.525); // #bea986
          vec3 base = mix(colDark, colLight, paperTone);

          // Subtile antike Kartografie-Koordinatenlinien (alle 12 Welteinheiten)
          vec2 gCoord = abs(fract(wxz / 12.0 + 0.5) - 0.5) * 12.0;
          float gridLine = 1.0 - smoothstep(0.04, 0.14, min(gCoord.x, gCoord.y));

          // Feine Kompass-Kompassrosen-/Rhumb-Linien vom Kartenmittelpunkt
          float distC = length(wxz);
          float ang = atan(wxz.y, wxz.x);
          float radial = abs(sin(ang * 8.0)) * max(distC, 1.0);
          float rhumbLine = (1.0 - smoothstep(0.05, 0.16, radial)) * smoothstep(2.0, 14.0, distC);
          float ringDist = abs(fract(distC / 24.0 + 0.5) - 0.5) * 24.0;
          float compassRing = (1.0 - smoothstep(0.05, 0.15, ringDist)) * smoothstep(10.0, 18.0, distC);

          vec3 inkSepia = vec3(0.49, 0.39, 0.27);
          float inkMask = clamp(gridLine * 0.15 + rhumbLine * 0.12 + compassRing * 0.13, 0.0, 0.32);
          base = mix(base, inkSepia, inkMask);

          // Sanfte Rand-Vignette passend zum dunklen Holz-/Gold-Dioramarahmen
          float edgeFade = smoothstep(42.0, 74.0, max(abs(wxz.x), abs(wxz.y * 0.92)));
          base *= mix(1.0, 0.87, edgeFade);
          return base;
        }

        vec3 applyExploredShroud(vec3 litColor) {
          float luma = dot(litColor, vec3(0.299, 0.587, 0.114));
          vec3 desaturated = mix(litColor, vec3(luma), 0.36);
          // Gedämpfter, leicht kühler Dunst: klar erkennbar, aber nicht düster
          vec3 shroudTint = vec3(0.68, 0.72, 0.78);
          return desaturated * shroudTint + vec3(0.02, 0.028, 0.04);
        }`
      );

      // Ganz unter dem Pergament zählt nur dessen Farbe: Licht, Wellen und Bemalung gar nicht erst rechnen.
      // Nur mit Abstand zum Rand abbrechen: Die GPU rechnet Ableitungen je 2×2 Pixel, neben einem
      // abgebrochenen Pixel sind sie ungültig. Solche Nachbarn sind dann sicher selbst verborgen und
      // verwerfen unten ihr Licht (exploredF <= 0.0).
      const hidden = {
        terrain: 'if (fogEdge <= 0.08) { gl_FragColor = vec4(computeAntiqueParchment(vFogWorldXZ), 1.0); return; }',
        water: 'if (fogEdge <= 0.12) { gl_FragColor = vec4(0.0); return; }',
        // Auch undurchsichtige Passhütten nutzen diesen Modus: Pergamentfarbe statt Durchsicht
        river: 'if (fogEdge <= 0.08) { gl_FragColor = vec4(computeAntiqueParchment(vFogWorldXZ), 1.0); return; }',
      }[mode];
      if (hidden) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <clipping_planes_fragment>',
          `float fogEdge = texture2D(uFogTex, vFogUv).r;
          fogEdge += 2.0 * fwidth(fogEdge);
          if (uFogEnabled > 0.5) { ${hidden} }\n#include <clipping_planes_fragment>`
        );
      }

      if (mode === 'water') {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <dithering_fragment>',
          `#include <dithering_fragment>
          if (uFogEnabled > 0.5) {
            vec2 fogVal = texture2D(uFogTex, vFogUv).rg;
            float exploredF = smoothstep(0.12, 0.65, fogVal.r);
            float visibleF  = smoothstep(0.18, 0.82, fogVal.g);
            vec3 shroudedCol = applyExploredShroud(gl_FragColor.rgb);
            gl_FragColor.rgb = mix(shroudedCol, gl_FragColor.rgb, visibleF);
            // Im unerkundeten Bereich verschwindet das Meer sauber unter der Pergament-Ebene
            gl_FragColor.a *= exploredF;
            if (exploredF <= 0.0) gl_FragColor = vec4(0.0);
          }`
        );
      } else if (mode === 'terrain' || mode === 'river') {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <dithering_fragment>',
          `#include <dithering_fragment>
          if (uFogEnabled > 0.5) {
            vec3 fogVal = texture2D(uFogTex, vFogUv).rgb;
            float exploredF = smoothstep(0.08, 0.68, fogVal.r);
            float visibleF  = smoothstep(0.18, 0.82, fogVal.g);

            vec3 shroudedCol = applyExploredShroud(gl_FragColor.rgb);
            vec3 worldCol = mix(shroudedCol, gl_FragColor.rgb, visibleF);

            vec3 parchmentCol = computeAntiqueParchment(vFogWorldXZ);
            // Dezenter antiker Tusche-Saum an der Grenze zwischen Pergament und erkundeter Welt
            float borderInk = smoothstep(0.06, 0.36, exploredF) * (1.0 - smoothstep(0.42, 0.84, exploredF));
            vec3 blended = mix(parchmentCol, worldCol, exploredF);
            blended = mix(blended, vec3(0.42, 0.33, 0.22), borderInk * 0.28 * (1.0 - fogVal.b));

            gl_FragColor.rgb = blended;
            if (exploredF <= 0.0) gl_FragColor = vec4(parchmentCol, 1.0);
          }`
        );
      } else if (mode === 'prop') {
        // mode === 'prop' (Gebirge, Schneegipfel, Bäume)
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <dithering_fragment>',
          `#include <dithering_fragment>
          if (uFogEnabled > 0.5) {
            vec2 fogVal = texture2D(uFogTex, vFogUv).rg;
            float exploredF = smoothstep(0.14, 0.66, fogVal.r);
            float visibleF  = smoothstep(0.18, 0.82, fogVal.g);

            vec3 shroudedCol = applyExploredShroud(gl_FragColor.rgb);
            vec3 worldCol = mix(shroudedCol, gl_FragColor.rgb, visibleF);
            vec3 parchmentCol = computeAntiqueParchment(vFogWorldXZ);

            gl_FragColor.rgb = mix(parchmentCol, worldCol, exploredF);
          }`
        );
      }
    };

    material.needsUpdate = true;
  }

  /**
   * Wird im Echtzeit-Loop aufgerufen (lädt Textur nur hoch, wenn renderDirty === true).
   */
  update() {
    this.syncTexture(false);
  }

  dispose() {
    this.fogTexture.dispose();
  }
}
