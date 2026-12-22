// @ts-check

/**
 * Verzögerungsfreie Hover-/Fokus-Tooltips für alle Elemente mit `data-tip`
 * (eine einzige delegierte Instanz; reine UI, aktiv auch in der Pause).
 */
export function initInstantTooltips() {
  const tip = document.createElement('div');
  tip.className = 'instant-tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.appendChild(tip);

  /** @type {Element | null} */
  let anchor = null;

  const hide = () => {
    anchor = null;
    tip.hidden = true;
  };

  /** @param {Event} e */
  const show = (e) => {
    const el = e.target instanceof Element ? e.target.closest('[data-tip]') : null;
    if (!el) {
      hide();
      return;
    }
    anchor = el;
    tip.textContent = el.getAttribute('data-tip');
    tip.hidden = false;
    const a = el.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const x = Math.max(8, Math.min(window.innerWidth - t.width - 8, a.left + a.width / 2 - t.width / 2));
    const above = a.top - t.height - 6;
    tip.style.left = `${x}px`;
    tip.style.top = `${above >= 8 ? above : a.bottom + 6}px`;
  };

  document.addEventListener('pointerover', show);
  document.addEventListener('focusin', show);
  document.addEventListener('focusout', hide);
  document.addEventListener('pointerdown', hide);
  document.addEventListener('keydown', hide);
  document.addEventListener('scroll', hide, true);
  // Neu gerenderte Panels entfernen den Anker ohne pointerout
  document.addEventListener('pointermove', () => {
    if (anchor && !anchor.isConnected) hide();
  });
}
