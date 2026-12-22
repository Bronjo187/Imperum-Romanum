// @ts-check

/**
 * Prozedurale Canvas-Illustrationen der Chronik (ohne Asset-Dateien, deterministisch ohne Zufall).
 * @typedef {'italy' | 'war' | 'carthageFall' | 'scipio'} ChronicleScene
 */

export const CHRONICLE_WIDTH = 420;
export const CHRONICLE_HEIGHT = 180;

const INK = '#2a1a11';
const GOLD = '#c9a24b';
const PARCHMENT = '#eadcc3';

/** @param {CanvasRenderingContext2D} g */
function sky(g, top, bottom) {
  const grad = g.createLinearGradient(0, 0, 0, CHRONICLE_HEIGHT);
  grad.addColorStop(0, top);
  grad.addColorStop(1, bottom);
  g.fillStyle = grad;
  g.fillRect(0, 0, CHRONICLE_WIDTH, CHRONICLE_HEIGHT);
}

/** @param {CanvasRenderingContext2D} g @param {number[][]} points */
function poly(g, color, points) {
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) g.lineTo(points[i][0], points[i][1]);
  g.closePath();
  g.fill();
}

/** @param {CanvasRenderingContext2D} g */
function disc(g, x, y, r, color) {
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}

/** Lorbeerzweig entlang eines Kreisbogens. */
function laurel(g, x, y, r) {
  for (let side = -1; side <= 1; side += 2) {
    for (let i = 0; i < 8; i++) {
      const a = Math.PI / 2 + side * (0.35 + i * 0.28);
      g.save();
      g.translate(x + Math.cos(a) * r, y + Math.sin(a) * r);
      g.rotate(a + side * 1.1);
      g.fillStyle = GOLD;
      g.beginPath();
      g.ellipse(0, 0, 8, 3, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  }
}

/** @type {Record<ChronicleScene, (g: CanvasRenderingContext2D) => void>} */
const SCENES = {
  italy(g) {
    sky(g, '#6d4a5c', '#e8b46a');
    disc(g, 210, 78, 44, '#f6d58a');
    laurel(g, 210, 78, 58);
    poly(g, '#6f6a3f', [[0, 140], [90, 104], [190, 138], [300, 100], [420, 134], [420, 180], [0, 180]]);
    poly(g, '#4a5a32', [[0, 160], [130, 130], [260, 164], [350, 140], [420, 156], [420, 180], [0, 180]]);
    g.fillStyle = PARCHMENT;
    for (let i = 0; i < 6; i++) g.fillRect(171 + i * 15, 102, 6, 38);
    g.fillRect(164, 138, 92, 7);
    g.fillRect(166, 96, 88, 7);
    poly(g, PARCHMENT, [[164, 96], [210, 74], [256, 96]]);
  },
  war(g) {
    sky(g, '#3a1712', '#c4632e');
    disc(g, 325, 62, 24, '#f0b25a');
    g.fillStyle = '#1f3640';
    g.fillRect(0, 122, CHRONICLE_WIDTH, 58);
    for (let s = 0; s < 3; s++) {
      const x = 46 + s * 128;
      const y = 120 + (s % 2) * 18;
      poly(g, INK, [[x, y], [x + 92, y], [x + 76, y + 20], [x + 14, y + 20], [x - 12, y - 10]]);
      g.fillStyle = INK;
      g.fillRect(x + 42, y - 62, 4, 62);
      poly(g, s === 1 ? '#8e2f22' : PARCHMENT, [[x + 16, y - 56], [x + 72, y - 56], [x + 66, y - 18], [x + 22, y - 18]]);
      g.strokeStyle = INK;
      g.lineWidth = 2;
      for (let o = 0; o < 6; o++) {
        g.beginPath();
        g.moveTo(x + 18 + o * 11, y + 12);
        g.lineTo(x + 8 + o * 11, y + 34);
        g.stroke();
      }
    }
  },
  carthageFall(g) {
    sky(g, '#1d1011', '#a8421f');
    for (let i = 0; i < 9; i++) {
      disc(g, 90 + i * 31, 74 - (i % 3) * 20, 22 + (i % 4) * 5, 'rgba(30, 20, 18, 0.55)');
    }
    for (let i = 0; i < 7; i++) {
      const x = 62 + i * 50;
      const h = 34 + (i % 3) * 14;
      poly(g, '#e2702c', [[x - 14, 122], [x - 4, 122 - h * 0.6], [x, 122 - h], [x + 7, 122 - h * 0.5], [x + 15, 122]]);
      poly(g, '#f6c552', [[x - 6, 122], [x, 122 - h * 0.55], [x + 7, 122]]);
    }
    g.fillStyle = INK;
    g.fillRect(0, 122, CHRONICLE_WIDTH, 58);
    for (let x = 0; x < CHRONICLE_WIDTH; x += 24) {
      if (x < 180 || x > 232) g.fillRect(x, 112, 13, 12);
    }
    g.fillRect(52, 74, 34, 60);
    poly(g, INK, [[318, 134], [318, 82], [330, 96], [338, 78], [354, 104], [354, 134]]);
  },
  scipio(g) {
    sky(g, '#2c2036', '#b98a4a');
    for (let i = 0; i < 24; i++) {
      const x = 8 + i * 18;
      g.fillStyle = INK;
      g.fillRect(x, 112 + (i % 4) * 6, 2, 70);
      disc(g, x + 1, 150 + (i % 3) * 5, 8, INK);
    }
    g.fillStyle = INK;
    g.fillRect(208, 46, 5, 134);
    poly(g, '#8e2f22', [[180, 76], [241, 76], [241, 122], [210, 112], [180, 122]]);
    g.fillStyle = GOLD;
    g.fillRect(176, 72, 69, 5);
    poly(g, GOLD, [[210, 50], [172, 24], [188, 44], [168, 42], [196, 58], [224, 58], [252, 42], [232, 44], [248, 24]]);
    disc(g, 210, 38, 8, GOLD);
    laurel(g, 210, 92, 62);
  },
};

/**
 * Erzeugt ein fertig bemaltes Canvas-Element für die gewünschte Szene.
 * @param {ChronicleScene} scene
 * @returns {HTMLCanvasElement}
 */
export function createChronicleCanvas(scene) {
  const canvas = document.createElement('canvas');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = CHRONICLE_WIDTH * dpr;
  canvas.height = CHRONICLE_HEIGHT * dpr;
  canvas.className = 'chronicle-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const g = canvas.getContext('2d');
  if (g) {
    g.scale(dpr, dpr);
    SCENES[scene](g);
  }
  return canvas;
}
