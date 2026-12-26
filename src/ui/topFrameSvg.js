// @ts-check

const SVG_HEIGHT = 64;
const WING_Y = 54;
const BAR_Y = 12;
const INNER_OFFSET = 4;
const CURVE_WIDTH = 56;

/**
 * Berechnet die 3 exakt gekoppelten SVG-Pfade für den gesamten oberen Bilderrahmen
 * (linker Flügel → S-Kurve → schmaler Mittelsteg → S-Kurve → rechter Flügel)
 * in exakten 1:1-Pixelkoordinaten — ohne Verzerrung und ohne Stufenversatz.
 *
 * @param {number} width       Viewport-Breite in px
 * @param {number} leftWingW   Breite des linken Flügels in px
 * @param {number} rightWingW  Breite des rechten Flügels in px
 */
export function buildTopFramePaths(width, leftWingW, rightWingW) {
  const w = Math.max(320, Math.round(width));
  const lW = Math.max(0, Math.round(leftWingW));
  const rW = Math.max(0, Math.round(rightWingW));

  const freeMid = Math.max(0, w - lW - rW);
  const cW = Math.min(CURVE_WIDTH, Math.floor(freeMid / 2));
  const cp = Math.round(cW * 0.48);

  const xL1 = lW;
  const xL2 = lW + cW;
  const xR1 = Math.max(xL2, w - rW - cW);
  const xR2 = Math.max(xR1, w - rW);

  // Wenn kaum Mittelraum vorhanden ist, durchgehende Flügelhöhe zeichnen
  if (cW < 6) {
    const fill = `M 0,0 L ${w},0 L ${w},${WING_Y} L 0,${WING_Y} Z`;
    const gold = `M 0,${WING_Y} L ${w},${WING_Y}`;
    const inner = `M 0,${WING_Y - INNER_OFFSET} L ${w},${WING_Y - INNER_OFFSET}`;
    return { width: w, fill, gold, inner };
  }

  const gold =
    `M 0,${WING_Y}` +
    ` L ${xL1},${WING_Y}` +
    ` C ${xL1 + cp},${WING_Y} ${xL2 - cp},${BAR_Y} ${xL2},${BAR_Y}` +
    ` L ${xR1},${BAR_Y}` +
    ` C ${xR1 + cp},${BAR_Y} ${xR2 - cp},${WING_Y} ${xR2},${WING_Y}` +
    ` L ${w},${WING_Y}`;

  const yWinIn = WING_Y - INNER_OFFSET;
  const yBarIn = BAR_Y - INNER_OFFSET;
  const inner =
    `M 0,${yWinIn}` +
    ` L ${xL1},${yWinIn}` +
    ` C ${xL1 + cp},${yWinIn} ${xL2 - cp},${yBarIn} ${xL2},${yBarIn}` +
    ` L ${xR1},${yBarIn}` +
    ` C ${xR1 + cp},${yBarIn} ${xR2 - cp},${yWinIn} ${xR2},${yWinIn}` +
    ` L ${w},${yWinIn}`;

  const fill =
    `M 0,0 L ${w},0 L ${w},${WING_Y}` +
    ` L ${xR2},${WING_Y}` +
    ` C ${xR2 - cp},${WING_Y} ${xR1 + cp},${BAR_Y} ${xR1},${BAR_Y}` +
    ` L ${xL2},${BAR_Y}` +
    ` C ${xL2 - cp},${BAR_Y} ${xL1 + cp},${WING_Y} ${xL1},${WING_Y}` +
    ` L 0,${WING_Y} Z`;

  return { width: w, fill, gold, inner };
}

/**
 * Steuert das einzelne durchgehende obere Rahmen-SVG (#top-frame-svg).
 * Passt sich über ResizeObserver & window.resize automatisch an exakte Flügelbreiten an
 * (0 WebGL Draw-Calls, aktiv über DOM/realDeltaTime auch im Pause-Modus).
 */
export class TopFrameSvg {
  /**
   * @param {object} params
   * @param {SVGSVGElement} params.svg
   * @param {HTMLElement} params.leftWing
   * @param {HTMLElement} params.rightWing
   */
  constructor({ svg, leftWing, rightWing }) {
    this._svg = svg;
    this._leftWing = leftWing;
    this._rightWing = rightWing;
    this._fillEl = /** @type {SVGPathElement} */ (svg.querySelector('#top-frame-fill'));
    this._goldEl = /** @type {SVGPathElement} */ (svg.querySelector('#top-frame-gold'));
    this._innerEl = /** @type {SVGPathElement} */ (svg.querySelector('#top-frame-inner'));
    this._lastKey = '';

    this._onResize = () => this.sync();
    window.addEventListener('resize', this._onResize);

    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(this._onResize);
      this._ro.observe(leftWing);
      this._ro.observe(rightWing);
    } else {
      this._ro = null;
    }

    this.sync();
    // Einmal nach Font-/Layout-Stabilisierung nachsynchronisieren
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => this.sync());
    }
  }

  sync() {
    const w = window.innerWidth || 1280;
    const leftRect = this._leftWing.getBoundingClientRect();
    const rightRect = this._rightWing.getBoundingClientRect();
    const leftW = Math.round(leftRect.right);
    const rightW = Math.round(w - rightRect.left);
    const key = `${w}|${leftW}|${rightW}`;
    if (key === this._lastKey) return;
    this._lastKey = key;

    const { width, fill, gold, inner } = buildTopFramePaths(w, leftW, rightW);
    this._svg.setAttribute('viewBox', `0 0 ${width} ${SVG_HEIGHT}`);
    this._fillEl.setAttribute('d', fill);
    this._goldEl.setAttribute('d', gold);
    this._innerEl.setAttribute('d', inner);
    // Mitte der Aussparung: dort sitzt die Pausen-Plakette, auch wenn die Flügel ungleich breit sind
    document.documentElement.style.setProperty('--notch-center', `${Math.round((leftW + w - rightW) / 2)}px`);
  }
}
