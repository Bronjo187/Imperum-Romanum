// @ts-check

import { createSave, saveBlockedReason } from '../core/saveGame.js';

/**
 * Ein Speicherplatz im Browser (localStorage, gzip-komprimiert) samt Knöpfen im
 * Einstellungsmenü. Geladen wird über einen Neustart der Seite (siehe main.js).
 */
// Neuer Schlüssel je inkompatibler Karte: alte Stände werden gar nicht erst angeboten
const SLOT_KEY = 'imperium.save.v2';
const DATE_KEY = 'imperium.save.v2.date';
const PENDING_KEY = 'imperium.load';

async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

async function pack(save) {
  const bytes = await pipe(new TextEncoder().encode(JSON.stringify(save)), new CompressionStream('gzip'));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function unpack(text) {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(await pipe(bytes, new DecompressionStream('gzip'))));
}

/** Liefert den zum Laden vorgemerkten Spielstand (einmalig), sonst null. */
export async function takePendingSave() {
  if (sessionStorage.getItem(PENDING_KEY) !== '1') return null;
  // Vorab entfernen: ein defekter Stand darf keine Neustart-Schleife auslösen
  sessionStorage.removeItem(PENDING_KEY);
  const text = localStorage.getItem(SLOT_KEY);
  return text ? unpack(text) : null;
}

/**
 * @param {object} params
 * @param {HTMLElement | null} params.host Einstellungsmenü
 * @param {any} params.game Siehe `createSave`
 */
export function mountSaveButtons({ host, game }) {
  const button = (id, title) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'dev-chip';
    el.id = id;
    el.title = title;
    return el;
  };
  const save = button('btn-save-game', 'Aktuellen Spielstand in diesem Browser speichern (ersetzt den alten)');
  const load = button('btn-load-game', 'Gespeicherten Spielstand laden (der laufende geht verloren)');
  let confirming = false;

  const showLoad = () => {
    confirming = false;
    const date = localStorage.getItem(DATE_KEY);
    load.disabled = !localStorage.getItem(SLOT_KEY);
    load.textContent = date ? `Laden: ${date}` : 'Laden: kein Spielstand';
  };

  save.textContent = 'Spiel speichern';
  save.addEventListener('click', async () => {
    let status = saveBlockedReason(game);
    if (!status) {
      try {
        // Zustand sofort festhalten, erst danach (asynchron) komprimieren
        const data = createSave(game);
        const date = game.timeSystem.getDateSnapshot().formatted;
        localStorage.setItem(SLOT_KEY, await pack(data));
        localStorage.setItem(DATE_KEY, date);
        status = 'Gespeichert ✓';
      } catch (error) {
        console.error(error);
        status = 'Speichern fehlgeschlagen';
      }
    }
    save.textContent = status;
    showLoad();
    setTimeout(() => {
      save.textContent = 'Spiel speichern';
    }, 2500);
  });

  load.addEventListener('click', () => {
    if (!confirming) {
      confirming = true;
      load.textContent = 'Wirklich laden? Nochmal klicken';
      return;
    }
    sessionStorage.setItem(PENDING_KEY, '1');
    window.location.reload();
  });
  load.addEventListener('blur', showLoad);

  showLoad();
  host?.prepend(save, load);
}
