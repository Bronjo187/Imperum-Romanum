// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';
import { SeededPRNG } from '../core/prng.js';

function smoothstep(t) {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/**
 * Deterministischer 32-Bit-Hash aus einer Fluss-ID für SeededPRNG.
 * @param {string} id
 */
function hashRiverId(id) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 2027;
}

/**
 * Stilisiertes Low-Poly-3D-Flusssystem für Italien (baumartiges Po-Einzugsgebiet ->
 * ein gemeinsamer Hauptstrom -> enger Küstendelta-Fächer, Tiber & Nebenflüsse).
 *
 * Zweiteilige gemergte Geometrie (+2 WebGL Draw-Calls gesamt):
 * 1. ItalianRiversInland (opak, depthWrite: true, Fog-Modus 'river'):
 *    - Alle Binnen-Flussläufe mit spitzen Quellen, streng monotonem Gefälle,
 *      nahtlosen Zusammenflüssen und integrierten Sand-/Erdufern (5-Punkt-Profil).
 * 2. ItalianRiverEstuaries (transparent, depthWrite: false, flatShading: true, Fog-Modus 'water'):
 *    - Facettierte, unregelmäßig triangulierte Mündungstrichter (PRNG-Jitter passend zur
 *      Dreiecksgröße des Mittelmeers), die Farbton (Fluss-Türkis -> Mittelmeer-Blau) und
 *      Vertex-Alpha über ~1,5–2 Tiles weich auf 0.0 ausblenden — kein harter Streifen im Meer!
 */
export class RiverRenderer {
  /**
   * @param {object} params
   * @param {THREE.Scene} params.scene
   * @param {import('./mapGrid.js').MapGrid} params.mapGrid
   */
  constructor({ scene, mapGrid }) {
    this._scene = scene;
    this._mapGrid = mapGrid;

    /** @type {THREE.Mesh | null} */
    this._mesh = null;
    /** @type {THREE.MeshStandardMaterial | null} */
    this._material = null;

    /** @type {THREE.Mesh | null} */
    this._estuaryMesh = null;
    /** @type {THREE.MeshStandardMaterial | null} */
    this._estuaryMaterial = null;

    this._buildMergedRiverMeshes();
  }

  /** @returns {THREE.MeshStandardMaterial | null} */
  get material() {
    return this._material;
  }

  /** @returns {THREE.MeshStandardMaterial | null} */
  get estuaryMaterial() {
    return this._estuaryMaterial;
  }

  /** @returns {THREE.Mesh | null} */
  get mesh() {
    return this._mesh;
  }

  /** @returns {THREE.Mesh | null} */
  get estuaryMesh() {
    return this._estuaryMesh;
  }

  _buildMergedRiverMeshes() {
    const rawRivers = this._mapGrid.getRivers();
    if (!rawRivers || rawRivers.length === 0) return;

    const orderWeight = (r) => {
      if (r.id === 'po-main' || r.id === 'tiber') return 0;
      if (r.id === 'po-delta-north' || r.id === 'po-delta-south') return 1;
      if (r.kind === 'delta') return 2;
      return 3;
    };
    const rivers = [...rawRivers].sort((a, b) => orderWeight(a) - orderWeight(b));

    // ---- Buffer für Mesh 1: Opake Binnenflüsse & Sand-/Erdufer ----
    /** @type {number[]} */
    const inlandPositions = [];
    /** @type {number[]} */
    const inlandColors = [];

    // ---- Buffer für Mesh 2: Facettierte Low-Poly-Mündungstrichter mit Vertex-RGBA ----
    /** @type {number[]} */
    const estuaryPositions = [];
    /** @type {number[]} */
    const estuaryColorsRgba = [];

    const cSourceWater = new THREE.Color('#2caac5');
    const cMainWater = new THREE.Color('#1c8db7');
    const cDeltaWater = new THREE.Color('#1f9ec0');
    const cSeaTurquoise = new THREE.Color('#2d829e');
    const cSeaMid = new THREE.Color('#206789');
    const cWaterEdge = new THREE.Color('#3db9cd');

    const cBankInnerSand = new THREE.Color('#d8c18b');
    const cBankOuterEarth = new THREE.Color('#bea871');
    const cBankNorthOlive = new THREE.Color('#aeb06e');

    const tmpCenter = new THREE.Color();
    const tmpWaterEdge = new THREE.Color();
    const tmpBankIn = new THREE.Color();
    const tmpBankOut = new THREE.Color();

    const pushInlandTriSafe = (p0, p1, p2, c0, c1, c2) => {
      const d1x = p1[0] - p0[0];
      const d1z = p1[2] - p0[2];
      const d2x = p2[0] - p0[0];
      const d2z = p2[2] - p0[2];
      if (d1z * d2x - d1x * d2z <= 1e-4) return;
      inlandPositions.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
      inlandColors.push(c0.r, c0.g, c0.b, c1.r, c1.g, c1.b, c2.r, c2.g, c2.b);
    };

    const pushInlandQuadCCW = (a1, a2, b1, b2, cA1, cA2, cB1, cB2) => {
      pushInlandTriSafe(a1, b2, b1, cA1, cB2, cB1);
      pushInlandTriSafe(a1, a2, b2, cA1, cA2, cB2);
    };

    const pushEstuaryTriSafe = (p0, p1, p2, c0, a0, c1, a1, c2, a2) => {
      const d1x = p1[0] - p0[0];
      const d1z = p1[2] - p0[2];
      const d2x = p2[0] - p0[0];
      const d2z = p2[2] - p0[2];
      if (d1z * d2x - d1x * d2z <= 1e-4) return;
      estuaryPositions.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
      estuaryColorsRgba.push(
        c0.r, c0.g, c0.b, a0,
        c1.r, c1.g, c1.b, a1,
        c2.r, c2.g, c2.b, a2
      );
    };

    /** @type {Map<string, THREE.Color>} */
    const parentColorById = new Map();

    for (let r = 0; r < rivers.length; r++) {
      const river = rivers[r];
      const samples = river.splinePoints;
      if (!samples || samples.length < 2) continue;

      const totalSamples = samples.length;
      const startJunction = river.startJunction || null;
      const endJunction = river.endJunction || null;

      // Bestimme bei Meeresmündungen den exakten Übergangspunkt (Strand -> facettierter Mündungstrichter)
      let inlandEndIdx = totalSamples - 1;
      if (!endJunction) {
        for (let i = 1; i < totalSamples; i++) {
          const cell = this._mapGrid.getCellAtWorld(samples[i].x, samples[i].z);
          if (!cell || cell.coastDistance <= 0.12) {
            inlandEndIdx = Math.max(1, i);
            break;
          }
        }
      }

      const strip = [];

      for (let i = 0; i <= inlandEndIdx; i++) {
        const cur = samples[i];
        const prev = samples[Math.max(0, i - 2)];
        const next = samples[Math.min(totalSamples - 1, i + 2)];

        let tx = next.x - prev.x;
        let tz = next.z - prev.z;
        const len = Math.hypot(tx, tz) || 1;
        tx /= len;
        tz /= len;

        const nx = -tz;
        const nz = tx;

        const p = cur.progress;
        const sourceTaper = startJunction ? 1.0 : smoothstep(p / 0.14);

        let halfW = cur.halfW;
        let junctionBlend = 0;
        let junctionRef = null;
        let junctionBankFade = 1.0;

        if (startJunction) {
          const distStart = Math.hypot(cur.x - startJunction.x, cur.z - startJunction.z);
          const parentEdge = startJunction.halfW * 1.15;
          if (distStart < parentEdge * 2.4) {
            junctionRef = startJunction;
            junctionBlend = Math.max(0, 1 - distStart / (parentEdge * 1.65));
            junctionBankFade = smoothstep((distStart - parentEdge) / (parentEdge * 1.15));
            halfW = Math.min(halfW, startJunction.halfW * (0.76 + (1 - junctionBlend) * 0.24));
          }
        }
        if (endJunction) {
          const distEnd = Math.hypot(cur.x - endJunction.x, cur.z - endJunction.z);
          const parentEdge = endJunction.halfW * 1.15;
          if (distEnd < parentEdge * 2.4) {
            junctionRef = endJunction;
            const eb = Math.max(0, 1 - distEnd / (parentEdge * 1.65));
            if (eb > junctionBlend) junctionBlend = eb;
            const eFade = smoothstep((distEnd - parentEdge) / (parentEdge * 1.15));
            if (eFade < junctionBankFade) junctionBankFade = eFade;
            halfW = Math.min(halfW, endJunction.halfW * (0.74 + (1 - eb) * 0.26));
          }
        }

        const centerCell = this._mapGrid.getCellAtWorld(cur.x, cur.z);
        const coastDist = centerCell ? centerCell.coastDistance : -5;
        const coastBankFade = smoothstep((coastDist - 0.18) / 1.05);
        const baseBankW = Math.max(0.2, Math.min(0.36, halfW * 0.62));
        const bankW = baseBankW * sourceTaper * coastBankFade * junctionBankFade;

        const lxIn = cur.x - nx * halfW;
        const lzIn = cur.z - nz * halfW;
        const rxIn = cur.x + nx * halfW;
        const rzIn = cur.z + nz * halfW;

        const lxOut = cur.x - nx * (halfW + bankW);
        const lzOut = cur.z - nz * (halfW + bankW);
        const rxOut = cur.x + nx * (halfW + bankW);
        const rzOut = cur.z + nz * (halfW + bankW);

        const junctionDrop = junctionBlend > 0 ? 0.002 * junctionBlend : 0;
        const cy = cur.y - junctionDrop;
        const lyIn = cy - 0.007;
        const ryIn = cy - 0.007;
        const lyOut = bankW > 0.008 ? cy - 0.03 : lyIn - 0.004;
        const ryOut = bankW > 0.008 ? cy - 0.03 : ryIn - 0.004;

        if (river.kind === 'delta') {
          tmpCenter.copy(cDeltaWater).lerp(cMainWater, p * 0.35);
        } else {
          tmpCenter.copy(cSourceWater).lerp(cMainWater, 0.3 + p * 0.7);
        }
        if (!endJunction && p > 0.72) {
          const seaBlend = Math.min(1, (p - 0.72) / 0.28);
          tmpCenter.lerp(cSeaTurquoise, seaBlend * 0.55);
        }
        if (junctionRef && junctionBlend > 0) {
          const parentCol = parentColorById.get(junctionRef.parentId) || cMainWater;
          tmpCenter.lerp(parentCol, junctionBlend);
        }

        const edgeMix = 0.18 * (1 - junctionBlend);
        tmpWaterEdge.copy(tmpCenter).lerp(cWaterEdge, edgeMix);

        const northFactor = river.region === 'north-delta' ? 0.35 : 0.0;
        tmpBankIn.copy(cBankInnerSand).lerp(cBankOuterEarth, 0.18 + northFactor * 0.25);
        tmpBankOut.copy(cBankOuterEarth).lerp(cBankNorthOlive, northFactor);

        strip.push({
          lOut: [lxOut, lyOut, lzOut],
          lIn: [lxIn, lyIn, lzIn],
          c: [cur.x, cy, cur.z],
          rIn: [rxIn, ryIn, rzIn],
          rOut: [rxOut, ryOut, rzOut],
          tx,
          tz,
          nx,
          nz,
          halfW,
          bankW,
          cy,
          cCol: tmpCenter.clone(),
          wEdgeCol: tmpWaterEdge.clone(),
          bInCol: tmpBankIn.clone(),
          bOutCol: tmpBankOut.clone(),
        });
      }

      if (strip.length > 0) {
        parentColorById.set(river.id, strip[Math.floor(strip.length * 0.65)].cCol.clone());
      }

      // ---- 1) Binnen-Geometrie (opak) ----
      for (let i = 0; i < strip.length - 1; i++) {
        const a = strip[i];
        const b = strip[i + 1];

        if (a.bankW > 0.012 || b.bankW > 0.012) {
          pushInlandQuadCCW(
            a.lOut,
            [a.lIn[0], a.lIn[1] - 0.003, a.lIn[2]],
            b.lOut,
            [b.lIn[0], b.lIn[1] - 0.003, b.lIn[2]],
            a.bOutCol,
            a.bInCol,
            b.bOutCol,
            b.bInCol
          );
        }

        if (a.halfW < 0.004 && b.halfW >= 0.004) {
          pushInlandTriSafe(a.c, b.c, b.lIn, a.cCol, b.cCol, b.wEdgeCol);
        } else {
          pushInlandQuadCCW(a.lIn, a.c, b.lIn, b.c, a.wEdgeCol, a.cCol, b.wEdgeCol, b.cCol);
        }

        if (a.halfW < 0.004 && b.halfW >= 0.004) {
          pushInlandTriSafe(a.c, b.rIn, b.c, a.cCol, b.wEdgeCol, b.cCol);
        } else {
          pushInlandQuadCCW(a.c, a.rIn, b.c, b.rIn, a.cCol, a.wEdgeCol, b.cCol, b.wEdgeCol);
        }

        if (a.bankW > 0.012 || b.bankW > 0.012) {
          pushInlandQuadCCW(
            [a.rIn[0], a.rIn[1] - 0.003, a.rIn[2]],
            a.rOut,
            [b.rIn[0], b.rIn[1] - 0.003, b.rIn[2]],
            b.rOut,
            a.bInCol,
            a.bOutCol,
            b.bInCol,
            b.bOutCol
          );
        }
      }

      // ---- 2) Facettierter Low-Poly-Mündungstrichter (Alpha- & Farbverlauf ins Mittelmeer) ----
      if (!endJunction && strip.length >= 2) {
        this._appendFacetedEstuary({
          river,
          anchor: strip[strip.length - 1],
          tailSamples: samples.slice(inlandEndIdx),
          cSeaTurquoise,
          cSeaMid,
          pushEstuaryTriSafe,
        });
      }
    }

    // Mesh 1: Opake Binnenflüsse + Sand-/Erdufer
    if (inlandPositions.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(inlandPositions, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(inlandColors, 3));
      geo.computeVertexNormals();

      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        flatShading: true,
        transparent: false,
        depthWrite: true,
        roughness: 0.34,
        metalness: 0.08,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = 'ItalianRiversInland';
      mesh.receiveShadow = true;
      mesh.renderOrder = 2;

      this._material = mat;
      this._mesh = mesh;
      this._scene.add(mesh);
    }

    // Mesh 2: Facettierte Low-Poly-Mündungstrichter (Vertex-RGBA Alpha-Fade ins Meer)
    if (estuaryPositions.length > 0) {
      const eGeo = new THREE.BufferGeometry();
      eGeo.setAttribute('position', new THREE.Float32BufferAttribute(estuaryPositions, 3));
      // 4-Komponenten-RGBA Vertex-Colors -> Three.js r172 USE_COLOR_ALPHA blendet Deckkraft weich auf 0.0 aus
      eGeo.setAttribute('color', new THREE.Float32BufferAttribute(estuaryColorsRgba, 4));
      eGeo.computeVertexNormals();

      const eMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        flatShading: true,
        transparent: true,
        depthWrite: false,
        roughness: 0.22,
        metalness: 0.12,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });

      const eMesh = new THREE.Mesh(eGeo, eMat);
      eMesh.name = 'ItalianRiverEstuaries';
      eMesh.receiveShadow = true;
      eMesh.renderOrder = 3;

      this._estuaryMaterial = eMat;
      this._estuaryMesh = eMesh;
      this._scene.add(eMesh);
    }
  }

  /**
   * Erzeugt für eine Flussmündung einen unregelmäßig triangulierten Low-Poly-Trichter
   * mit deterministischem PRNG-Jitter (passend zur Dreiecksgröße des Mittelmeers),
   * streng monotonem Gefälle bis waterLevel + 0.008 und weichem Farb-/Alpha-Auslauf auf 0.0.
   *
   * @param {object} params
   * @param {any} params.river
   * @param {any} params.anchor
   * @param {ReadonlyArray<any>} params.tailSamples
   * @param {THREE.Color} params.cSeaTurquoise
   * @param {THREE.Color} params.cSeaMid
   * @param {Function} params.pushEstuaryTriSafe
   */
  _appendFacetedEstuary({ river, anchor, tailSamples, cSeaTurquoise, cSeaMid, pushEstuaryTriSafe }) {
    const prng = new SeededPRNG(hashRiverId(`${river.id}-estuary`));
    const waterLevel = this._mapGrid.waterSurfaceY;
    const targetSeaY = waterLevel + 0.008;

    const numRows = 6; // 5 facettierte Dreiecksreihen über ~2.0 Tiles ins Flachwasser
    const numCols = 5; // u = [-1, -0.5, 0, +0.5, +1]
    const estuaryLen = river.kind === 'main' || river.kind === 'delta' ? 2.25 : 1.75;
    const flareMax = river.kind === 'delta' ? 2.35 : river.kind === 'main' ? 2.2 : 1.85;

    // Mittellinie der Mündung aus tailSamples bzw. Anker-Tangente (leicht in Meeresrichtung)
    const dirX = anchor.tx;
    const dirZ = anchor.tz;
    const perpX = anchor.nx;
    const perpZ = anchor.nz;

    /** @type {Array<Array<{ pos: [number, number, number], col: THREE.Color, alpha: number }>>} */
    const rows = [];
    let prevRowY = anchor.cy;

    for (let r = 0; r < numRows; r++) {
      const rowT = r / (numRows - 1); // 0 an der Küstenkante -> 1 draußen im Meer
      const dist = rowT * estuaryLen;

      // Sanftes, streng monotones Gefälle von anchor.cy auf waterLevel + 0.008
      let rawY;
      if (tailSamples.length > 1) {
        const sIdx = Math.min(tailSamples.length - 1, Math.round(rowT * (tailSamples.length - 1)));
        rawY = Math.min(anchor.cy, tailSamples[sIdx].y);
      } else {
        rawY = anchor.cy + (targetSeaY - anchor.cy) * smoothstep(rowT);
      }
      // Im äußeren Bereich glatt auf waterLevel + 0.008 auslaufen (streng monoton abfallend!)
      const blendToSea = smoothstep(Math.min(1, rowT * 1.35));
      const rowY = Math.min(prevRowY, Math.max(targetSeaY, rawY * (1 - blendToSea) + targetSeaY * blendToSea));
      prevRowY = rowY;

      const rowHalfW = anchor.halfW * (1 + Math.pow(rowT, 1.15) * (flareMax - 1));
      const rowNodes = [];

      for (let c = 0; c < numCols; c++) {
        const u = (c / (numCols - 1)) * 2 - 1; // -1 .. +1
        let wx = anchor.c[0] + dirX * dist + perpX * (u * rowHalfW);
        let wz = anchor.c[2] + dirZ * dist + perpZ * (u * rowHalfW);
        let wy = rowY;

        // Reihe 0 bleibt exakt deckungsgleich mit der Binnenfluss-Endkante (0 Naht!)
        if (r === 0) {
          if (c === 0) {
            wx = anchor.lIn[0];
            wy = anchor.lIn[1];
            wz = anchor.lIn[2];
          } else if (c === numCols - 1) {
            wx = anchor.rIn[0];
            wy = anchor.rIn[1];
            wz = anchor.rIn[2];
          } else if (c === 2) {
            wx = anchor.c[0];
            wy = anchor.c[1];
            wz = anchor.c[2];
          } else {
            const frac = Math.abs(u);
            wy = anchor.cy - 0.007 * frac;
          }
        } else {
          // Deterministischer Low-Poly-Jitter passend zur Dreiecksstruktur des Mittelmeers
          const jitterAmp = 0.16 + rowT * 0.24;
          wx += (prng.nextFloat() - 0.5) * jitterAmp;
          wz += (prng.nextFloat() - 0.5) * jitterAmp;
          // Minimales Facetten-Relief (±0.003) für identische Low-Poly-Lichtbrechung wie im Mittelmeer
          wy = Math.max(waterLevel + 0.004, wy + (prng.nextFloat() - 0.5) * 0.006);
        }

        // Weicher Farbverlauf: Fluss-Türkis -> Küsten-Türkis (#24c2c4) -> Mittelmeer-Blau (#177eb3)
        const col = anchor.cCol.clone();
        if (rowT < 0.55) {
          col.lerp(cSeaTurquoise, smoothstep(rowT / 0.55) * 0.85);
        } else {
          col.copy(cSeaTurquoise).lerp(cSeaMid, smoothstep((rowT - 0.55) / 0.45) * 0.65);
        }

        // Weiches Ausblenden der Deckkraft auf 0.0 an äußerer Spitze & Außenflanken
        const longitudinalAlpha = 1 - smoothstep(rowT);
        const edgeDist = Math.abs(u);
        const lateralFade =
          r === 0 ? 1.0 : 1 - smoothstep((edgeDist - 0.45) / 0.55) * smoothstep(rowT * 1.45) * 0.85;
        const alpha = r === numRows - 1 ? 0.0 : Math.max(0, Math.min(1, longitudinalAlpha * lateralFade));

        rowNodes.push({ pos: [wx, wy, wz], col, alpha });
      }
      rows.push(rowNodes);
    }

    // Unregelmäßig alternierende Triangulierung mit leichter Facetten-Lichtvariation (wie MediterraneanWater)
    for (let r = 0; r < numRows - 1; r++) {
      for (let c = 0; c < numCols - 1; c++) {
        const a1 = rows[r][c];
        const a2 = rows[r][c + 1];
        const b1 = rows[r + 1][c];
        const b2 = rows[r + 1][c + 1];

        const glint1 = (prng.nextFloat() - 0.5) * 0.045;
        const glint2 = (prng.nextFloat() - 0.5) * 0.045;

        const tint = (col, g) => {
          const out = col.clone();
          out.offsetHSL(0, 0.015, g);
          return out;
        };

        if ((r + c) % 2 === 0) {
          pushEstuaryTriSafe(
            a1.pos, b2.pos, b1.pos,
            tint(a1.col, glint1), a1.alpha,
            tint(b2.col, glint1), b2.alpha,
            tint(b1.col, glint1), b1.alpha
          );
          pushEstuaryTriSafe(
            a1.pos, a2.pos, b2.pos,
            tint(a1.col, glint2), a1.alpha,
            tint(a2.col, glint2), a2.alpha,
            tint(b2.col, glint2), b2.alpha
          );
        } else {
          pushEstuaryTriSafe(
            a1.pos, a2.pos, b1.pos,
            tint(a1.col, glint1), a1.alpha,
            tint(a2.col, glint1), a2.alpha,
            tint(b1.col, glint1), b1.alpha
          );
          pushEstuaryTriSafe(
            a2.pos, b2.pos, b1.pos,
            tint(a2.col, glint2), a2.alpha,
            tint(b2.col, glint2), b2.alpha,
            tint(b1.col, glint2), b1.alpha
          );
        }
      }
    }
  }

  dispose() {
    if (this._mesh) {
      this._scene.remove(this._mesh);
      this._mesh.geometry.dispose();
      this._mesh = null;
    }
    if (this._material) {
      this._material.dispose();
      this._material = null;
    }
    if (this._estuaryMesh) {
      this._scene.remove(this._estuaryMesh);
      this._estuaryMesh.geometry.dispose();
      this._estuaryMesh = null;
    }
    if (this._estuaryMaterial) {
      this._estuaryMaterial.dispose();
      this._estuaryMaterial = null;
    }
  }
}
