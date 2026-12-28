// @ts-check

/** Regler für Schwenktempo und Schatten sowie Schalter für die Licht-Effekte im Einstellungsmenü; der Stand bleibt gespeichert. */

const OPTIONS = [
  { key: 'bounce', label: 'Umgebungslicht', title: 'Farbiges Bodenlicht und weiche Schatten unter Bäumen, Mauern, Truppen und Schiffen' },
  { key: 'rays', label: 'Lichtstrahlen', title: 'Dezente Sonnenstrahlen beim Blick Richtung Sonne' },
  { key: 'haze', label: 'Talnebel', title: 'Weicher Dunst in den Tälern der Alpen und des Apennin' },
  { key: 'glow', label: 'Gegenlicht', title: 'Blätter leuchten warm, wenn die Sonne hinter ihnen steht' },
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

const SHADOW = { key: 'shadows', standard: 1, names: ['Aus', 'Sparsam', 'Voll'] };

/** @returns {0 | 1 | 2} Gespeicherte Schattenstufe. */
function readShadows() {
  try {
    const value = Number(localStorage.getItem(storageKey(SHADOW.key)) ?? SHADOW.standard);
    return value === 0 || value === 2 ? value : 1;
  } catch {
    return 1;
  }
}

/** @param {(level: 0 | 1 | 2) => void} apply */
function shadowSlider(apply) {
  const row = document.createElement('label');
  row.className = 'dev-chip settings-slider';
  row.title = 'Aus: keine Sonnenschatten (am schnellsten). Sparsam: Truppen und Schiffe nur mit weichem Bodenschatten. Voll: alles wirft Schatten, kostet bei Bewegung deutlich Leistung.';
  const text = document.createElement('span');
  const input = document.createElement('input');
  input.type = 'range';
  input.id = 'range-shadows';
  input.min = '0';
  input.max = '2';
  input.step = '1';
  input.value = String(readShadows());
  const show = () => {
    const level = /** @type {0 | 1 | 2} */ (Number(input.value));
    text.textContent = `Schatten: ${SHADOW.names[level]}`;
    apply(level);
  };
  input.addEventListener('input', () => {
    write(SHADOW.key, input.value);
    show();
  });
  input.addEventListener('pointerup', () => input.blur());
  show();
  row.append(text, input);
  return row;
}

const PAN = { key: 'pan-speed', min: 40, max: 150, step: 5, standard: 70 };

/** @returns {number} Gespeichertes Schwenktempo in Prozent. */
function readPanSpeed() {
  try {
    const value = Number(localStorage.getItem(storageKey(PAN.key)) ?? PAN.standard);
    return value >= PAN.min && value <= PAN.max ? value : PAN.standard;
  } catch {
    return PAN.standard;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(storageKey(key), value);
  } catch {
    // Speicher gesperrt (privater Modus): Einstellung gilt nur für diese Sitzung.
  }
}

/** @param {(factor: number) => void} apply */
function panSlider(apply) {
  const row = document.createElement('label');
  row.className = 'dev-chip settings-slider';
  row.title = 'Tempo beim Schwenken mit WASD, Pfeiltasten und Bildschirmrand';
  const text = document.createElement('span');
  const input = document.createElement('input');
  input.type = 'range';
  input.id = 'range-pan-speed';
  input.min = String(PAN.min);
  input.max = String(PAN.max);
  input.step = String(PAN.step);
  input.value = String(readPanSpeed());
  const show = () => {
    text.textContent = `Schwenktempo: ${input.value} %`;
    apply(Number(input.value) / 100);
  };
  input.addEventListener('input', () => {
    write(PAN.key, input.value);
    show();
  });
  // Nach der Maus gehören Pfeiltasten & WASD sofort wieder der Karte
  input.addEventListener('pointerup', () => input.blur());
  show();
  row.append(text, input);
  return row;
}

export class GfxSettings {
  /**
   * @param {object} params
   * @param {HTMLElement | null} params.host Einstellungsmenü
   * @param {Record<'bounce' | 'rays' | 'haze' | 'glow', (enabled: boolean) => void>} params.apply
   * @param {(factor: number) => void} params.applyPanSpeed
   * @param {(level: 0 | 1 | 2) => void} params.applyShadows
   */
  constructor({ host, apply, applyPanSpeed, applyShadows }) {
    host?.appendChild(panSlider(applyPanSpeed));
    host?.appendChild(shadowSlider(applyShadows));
    for (const { key, label, title } of OPTIONS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'dev-chip';
      button.id = `btn-gfx-${key}`;
      button.title = title;
      let enabled = read(key);
      const show = () => {
        button.textContent = `${label}: ${enabled ? 'AN' : 'AUS'}`;
        button.setAttribute('aria-pressed', String(enabled));
        button.classList.toggle('is-active', enabled);
        apply[key](enabled);
      };
      button.addEventListener('click', () => {
        enabled = !enabled;
        write(key, enabled ? '1' : '0');
        show();
        button.blur();
      });
      show();
      host?.appendChild(button);
    }
  }
}
