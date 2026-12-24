// @ts-check

/** Schalter für Grafikstufe und Licht-Effekte im Einstellungsmenü; der Stand bleibt gespeichert. */

const OPTIONS = [
  { key: 'quality', label: 'Grafik', values: ['SCHÖN', 'SPARSAM'], title: 'Sparsam läuft flüssiger: geringere Auflösung, gröbere Schatten, kein Glühen und keine Lichtstrahlen' },
  { key: 'bounce', label: 'Umgebungslicht', title: 'Farbiges Bodenlicht und weiche Schatten unter Bäumen, Mauern, Truppen und Schiffen' },
  { key: 'rays', label: 'Lichtstrahlen', title: 'Dezente Sonnenstrahlen beim Blick Richtung Sonne' },
];

const storageKey = (key) => `chronicle.gfx.${key}`;

/** @returns {boolean} Standard ist AN. */
function read(key) {
  try {
    return localStorage.getItem(storageKey(key)) !== '0';
  } catch {
    return true;
  }
}

export class GfxSettings {
  /**
   * @param {object} params
   * @param {HTMLElement | null} params.host Einstellungsmenü
   * @param {Record<'quality' | 'bounce' | 'rays', (enabled: boolean) => void>} params.apply
   */
  constructor({ host, apply }) {
    for (const { key, label, title, values = ['AN', 'AUS'] } of OPTIONS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'dev-chip';
      button.id = `btn-gfx-${key}`;
      button.title = title;
      let enabled = read(key);
      const show = () => {
        button.textContent = `${label}: ${values[enabled ? 0 : 1]}`;
        button.setAttribute('aria-pressed', String(enabled));
        button.classList.toggle('is-active', enabled);
        apply[key](enabled);
      };
      button.addEventListener('click', () => {
        enabled = !enabled;
        try {
          localStorage.setItem(storageKey(key), enabled ? '1' : '0');
        } catch {
          // Speicher gesperrt (privater Modus): Einstellung gilt nur für diese Sitzung.
        }
        show();
        button.blur();
      });
      show();
      host?.appendChild(button);
    }
  }
}
