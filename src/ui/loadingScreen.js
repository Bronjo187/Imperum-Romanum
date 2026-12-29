// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Ladebildschirm: blaue Fläche mit Fortschrittsleiste (Markup steht in index.html,
 * damit er vor dem ersten Modul sichtbar ist).
 */
export function createLoadingScreen() {
  const root = document.getElementById('loading-screen');
  const track = root?.querySelector('.loading-track');
  const fill = /** @type {HTMLElement | null} */ (root?.querySelector('.loading-fill') ?? null);
  const label = root?.querySelector('.loading-label');
  const images = [...(root?.querySelectorAll('img') ?? [])];

  // Laufende Modell- und Textur-Downloads mitverfolgen
  let busy = false;
  const manager = THREE.DefaultLoadingManager;
  manager.onStart = () => {
    busy = true;
  };
  manager.onLoad = () => {
    busy = false;
  };

  // Solange der Schirm steht, darf keine Taste ins Spiel durchrutschen (F5, F12 usw. bleiben)
  const blockKeys = (/** @type {KeyboardEvent} */ event) => {
    if (!event.ctrlKey && !event.metaKey && !/^F\d+$/.test(event.key)) {
      event.stopImmediatePropagation();
      event.preventDefault();
    }
  };
  window.addEventListener('keydown', blockKeys, true);

  /** Wartet, bis der Browser gezeichnet hat; im Hintergrund-Tab greift der Timer. */
  const nextPaint = () =>
    new Promise((resolve) => {
      requestAnimationFrame(() => setTimeout(resolve, 0));
      setTimeout(resolve, 100);
    });

  return {
    nextPaint,

    /** Wartet kurz auf die Hintergrundbilder, bevor die Rechenarbeit den Browser blockiert. */
    async waitForImage(maxMs = 3000) {
      await Promise.race([
        Promise.all(images.map((image) => image.decode().catch(() => {}))),
        new Promise((resolve) => setTimeout(resolve, maxMs)),
      ]);
    },

    /**
     * Zeigt Stand und Text an und gibt dem Browser Zeit zum Zeichnen.
     * @param {number} percent
     * @param {string} text
     */
    async step(percent, text) {
      if (fill) fill.style.width = `${percent}%`;
      const current = Math.min(images.length - 1, Math.floor((percent / 100) * images.length));
      images.forEach((image, index) => image.classList.toggle('is-active', index === current));
      if (label) label.textContent = text;
      track?.setAttribute('aria-valuenow', String(percent));
      await nextPaint();
    },

    /** Wartet, bis eine Weile nichts mehr geladen wird (höchstens 30 s). */
    async waitForAssets(quietMs = 600, maxMs = 30000) {
      const start = performance.now();
      let quietSince = start;
      while (performance.now() - start < maxMs) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        if (busy) quietSince = performance.now();
        else if (performance.now() - quietSince >= quietMs) return;
      }
    },

    /** @param {string} text */
    fail(text) {
      root?.classList.add('is-error');
      if (label) label.textContent = text;
    },

    done() {
      window.removeEventListener('keydown', blockKeys, true);
      root?.remove();
    },
  };
}
