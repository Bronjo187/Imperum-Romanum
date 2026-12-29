// @ts-check

import { TIME_CONFIG } from '../time/timeConfig.js';
import {
  BUILDINGS_CATALOG,
  getRomeResearchDurationMultiplier,
} from '../gameplay/buildingsModule.js';
import {
  RESEARCH_BRANCH_IDS,
  RESEARCH_CATALOG,
  RESEARCH_SPECIAL_NODES,
  ensureResearchState,
  getAllResearchNodeStatuses,
  getResearchLevel,
  isArmyUnlocked,
} from '../gameplay/researchModule.js';

/** Historische Kurzbeschreibungen der Reformen (reine UI-Texte). */
const NODE_HISTORY = Object.freeze({
  economy_1: 'Rom lebt von den Bauernhöfen des Latium: Kleine Güter und der Markt am Forum tragen die junge Republik.',
  economy_2: 'Die Neuordnung von Pacht und Fruchtfolge steigert die Ernten – Vorbild sind die Reformen der frühen Republik.',
  economy_3: 'Steuerpächter und Statthalter ziehen Abgaben aus den Provinzen ein und füllen die Staatskasse.',
  economy_4: 'Die Annona sichert die Getreideversorgung der Hauptstadt – Brot und Ruhe für das Volk.',
  economy_aqueduct: 'Die Aqua Appia leitet frisches Quellwasser über steinerne Bögen nach Rom – für gesunde Bürger, blühende Gärten und lebendige Märkte.',
  economy_roads: 'Die Via Appia verbindet Rom mit Capua – gepflasterte Straßen tragen Händler und Legionen schneller ans Ziel.',
  economy_coinage: 'Mit eigenen Münzen wird der Handel berechenbar und die Staatskasse voller.',
  economy_latifundia: 'Große Landgüter bewirtschaften weite Flächen und liefern verlässlich Getreide nach Rom.',
  army_pilum: 'Der Wurfspeer verbiegt sich beim Aufprall und macht feindliche Schilde unbrauchbar.',
  army_supply: 'Ein geordneter Tross mit Handmühlen und Feldöfen spart Korn auf jedem Feldzug.',
  army_marches: 'Schweres Marschgepäck und tägliche Übung: Die Legionäre legen weite Strecken im Eilschritt zurück.',
  navy_corvus: 'Die Enterbrücke mit dem Eisendorn verwandelt Seeschlachten in Enterkämpfe – Roms Antwort auf Karthagos Seeleute.',
  navy_lighthouses: 'Signalfeuer an den Küsten lassen die Patrouillen weiter ausgreifen.',
  navy_drydocks: 'In überdachten Docks wird auch bei schlechtem Wetter gebaut.',
  navy_pitch: 'Die Wälder Bruttiums liefern Holz und Pech für den Schiffbau.',
  army_1: 'Der Bürger-Soldat: Landbesitzende Männer werden im Kriegsfall aufgeboten und stellen sich selbst.',
  army_2: 'Die Manipel- und Kohortengliederung macht das Heer beweglicher und im Kampf flexibler.',
  army_3: 'Mit der Legionsreform entsteht der große, einheitlich ausgerüstete Verband.',
  army_4: 'Berufssoldaten und feste Versorgungslinien machen das Heer dauerhaft einsatzbereit.',
  navy_1: 'Küstenwachen und leichte Liburnen schützen Häfen und Handelswege vor Piraten.',
  navy_2: 'Die Trireme bringt Rom erstmals eine echte Kriegsflotte für das Tyrrhenische Meer.',
  navy_3: 'Die Quinquereme mit fünf Ruderreihen trägt ganze Kampftrupps in die Seeschlacht.',
  navy_4: 'Serienbau in staatlichen Werften sichert die Seeherrschaft im westlichen Mittelmeer.',
});

const ROMAN_LEVELS = Object.freeze(['', 'I', 'II', 'III', 'IV']);

/** Antike Zweig-Embleme (SVG) für Bahn-Banner & Seitenfenster */
export const RESEARCH_BRANCH_SVGS = Object.freeze({
  economy:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v17"/><path d="M8 21h8"/><path d="M5 6h14"/><path d="M5 6l-3 7h6L5 6z"/><path d="M19 6l-3 7h6l-3-7z"/></svg>',
  army:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 3l6 2.5V11c0 4.5-2.5 8-6 9.5C7.500 19 5 15.500 5 11V5.500L11 3z"/><path d="M20 3v13"/><path d="M18 16h4"/><path d="M20 16v5"/></svg>',
  navy:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="5" r="2"/><path d="M12 7v14"/><path d="M8 11h8"/><path d="M4 14c0 4 3.5 7 8 7s8-3 8-7"/><path d="M4 14l-2 2.500"/><path d="M20 14l2 2.500"/></svg>',
});

/** Eigenes Piktogramm je Reform */
const NODE_SVGS = Object.freeze({
  economy_1:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22V8"/><path d="M12 8c-2-1.500-2-4 0-6 2 2 2 4.500 0 6z"/><path d="M12 13c-3 0-5-2-5-5 3 0 5 2 5 5z"/><path d="M12 13c3 0 5-2 5-5-3 0-5 2-5 5z"/><path d="M12 18c-3 0-5-2-5-5 3 0 5 2 5 5z"/><path d="M12 18c3 0 5-2 5-5-3 0-5 2-5 5z"/></svg>',
  economy_2:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4l5 9h11"/><path d="M8 13l-2 5h9l4-5"/><circle cx="17" cy="19" r="2.500"/><path d="M3 21h9"/></svg>',
  economy_3:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5.500"/><path d="M10 9.500h4"/><path d="M12 9.500v5"/><path d="M10 14.500h4"/></svg>',
  economy_4:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 5h20"/><path d="M2 9h20"/><path d="M3 21V9"/><path d="M9 21v-6a3 3 0 0 0-6 0"/><path d="M15 21v-6a3 3 0 0 0-6 0"/><path d="M21 21v-6a3 3 0 0 0-6 0"/><path d="M21 9v12"/></svg>',
  economy_aqueduct:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6h20"/><path d="M2 9h20"/><path d="M3 9v11"/><path d="M9 9v11"/><path d="M15 9v11"/><path d="M21 9v11"/><path d="M3 16a3 3 0 0 1 6 0"/><path d="M9 16a3 3 0 0 1 6 0"/><path d="M15 16a3 3 0 0 1 6 0"/><path d="M2 20h20"/></svg>',
  army_1:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 14a7 7 0 0 1 14 0v2H5v-2z"/><path d="M5 16l1 5 3-2v-3"/><path d="M19 16l-1 5-3-2v-3"/><path d="M12 7V4"/><path d="M7 5c3-3 7-3 10 0"/></svg>',
  army_2:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20L17 7"/><path d="M15 5l6-2-2 6-2-2-2-2z"/><path d="M11 11l2 2"/><path d="M20 20L7 7"/><path d="M9 5L3 3l2 6 2-2 2-2z"/></svg>',
  army_3:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22V11"/><path d="M12 11c-2 0-3-1.500-3-3L3 4c0 5 2 8 6 8"/><path d="M12 11c2 0 3-1.500 3-3l6-4c0 5-2 8-6 8"/><path d="M12 11V5l2 1"/><path d="M9 16h6"/></svg>',
  army_4:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21V9h3v3h3V9h6v3h3V9h3v12H3z"/><path d="M10 21v-4a2 2 0 0 1 4 0v4"/><path d="M12 9V3l4 1.500-4 1.500"/></svg>',
  navy_1:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21l1.500-12h3L15 21"/><path d="M7 21h10"/><path d="M10 9V6h4v3"/><path d="M9 6l3-3 3 3"/><path d="M6 6L2 4.500"/><path d="M18 6l4-1.500"/><path d="M10 15h4"/></svg>',
  navy_2:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v11"/><path d="M5 5h14c-1 3-1 5 0 8H5c1-3 1-5 0-8z"/><path d="M2 16h20l-3 4H6l-4-4z"/><path d="M8 20l-2 2"/><path d="M13 20l-2 2"/></svg>',
  navy_3:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7c4 0 7 2 8 7h9l2 2h-7"/><path d="M11 14l9 5h-6c-4 0-9-1-11-3V7"/><circle cx="7" cy="12" r="1.200"/><path d="M2 22c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/></svg>',
  navy_4:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4l6 6-3 1-4-4 1-3z"/><path d="M15 9l-9 9"/><path d="M3 18l3 3"/><path d="M2 8h9"/><path d="M3 8c0 4 2 6 4 6h1"/></svg>',
});

/** Sonderforschungen teilen sich die vorhandenen Piktogramme */
const SPECIAL_ICONS = Object.freeze({
  economy_roads: 'economy_2',
  economy_coinage: 'economy_3',
  economy_latifundia: 'economy_1',
  army_pilum: 'army_2',
  army_supply: 'economy_4',
  army_marches: 'army_1',
  navy_corvus: 'navy_3',
  navy_lighthouses: 'navy_1',
  navy_drydocks: 'navy_4',
  navy_pitch: 'navy_2',
});

/** Effekt-Kurz-Pill je Plakette */
const NODE_PILLS = Object.freeze({
  economy_1: 'Wirtschaftsgeb. I',
  economy_2: 'Wirtschaftsgeb. II',
  economy_3: '+25 % Steuern',
  economy_4: '+100 Getreidelager',
  economy_aqueduct: '+2 Prod. · Zufriedenheit',
  army_1: 'Kaserne I · Zenturie',
  army_2: '+15 % Marschtempo',
  army_3: 'Volle 4/4-Legion',
  army_4: '−25 % Unterhalt',
  navy_1: 'Fähre & Liburne',
  navy_2: 'Kriegsschiff Trireme',
  navy_3: 'Quinquereme',
  navy_4: '−20 % Schiffskosten',
});

const LOCK_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="1.5"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/></svg>';

/** Maße der Baumfläche in px */
const TREE = Object.freeze({ w: 256, h: 100, gapX: 56, gapY: 26 });

/** Reihe der Hauptstufen: mittig, damit eine Dreiergruppe um ihren Vorgänger zentriert steht */
const MAIN_ROW = 1;

/** Platz je Sonderforschung: [Spalte 0..3, Reihe] */
const TREE_SLOTS = Object.freeze({
  economy_coinage: [1, 0],
  economy_aqueduct: [1, 2],
  economy_roads: [2, 2],
  economy_latifundia: [3, 0],
  army_supply: [1, 0],
  army_pilum: [1, 2],
  army_marches: [2, 2],
  navy_corvus: [3, 2],
  navy_lighthouses: [1, 2],
  navy_drydocks: [2, 2],
  navy_pitch: [3, 0],
});

/** Boni & Freischaltungen je Reform; [Zahlen] werden farblich hervorgehoben */
const NODE_BONUSES = Object.freeze({
  economy_1: ['Landgüter, Marktplatz & Kornspeicher bis Stufe [I]'],
  economy_2: ['Landgüter, Marktplatz & Kornspeicher bis Stufe [II]'],
  economy_3: ['Wirtschaftsgebäude bis Stufe [III]', '[+25 %] Steuern aus besetzten Städten'],
  economy_4: ['Wirtschaftsgebäude bis Stufe [IV]', '[+100] Getreidelager', '[+0,08] Volks-Drift pro Tag'],
  economy_aqueduct: [
    '[+2] Getreide pro Tag (Produktion)',
    '[+2] Gold pro Tag (Produktion)',
    '[+0,05] Volks-Drift pro Tag (Zufriedenheit)',
    'Äquadukt erscheint auf der 3D-Karte',
  ],
  army_1: ['Kaserne (Stufe [I])', 'Einheit: Zenturie'],
  army_2: ['Kaserne Stufe [II]', 'Einheit: Kohorte', '[+15 %] Marschtempo an Land'],
  army_3: ['Kaserne Stufe [III]', 'Volle [4/4]-Legion inkl. Verschmelzen', '[+15 %] Kampfwerte'],
  army_4: ['Kaserne Stufe [IV]', '[−25 %] Getreide-Unterhalt', 'weitere [+15 %] Kampfwerte'],
  navy_1: ['Fähre (Truppentransport)', 'Kriegsschiff: Liburne'],
  navy_2: ['Kriegsschiff: Trireme', '[+20 %] Patrouillenfläche'],
  navy_3: ['Kriegsschiff: Quinquereme', '[+25 %] Kampfkraft für Trireme & Quinquereme'],
  navy_4: ['[−25 %] Schiffsbauzeit', '[−20 %] Schiffskosten', 'weitere [+15 %] Patrouillenfläche'],
});

const STATUS_LABELS = Object.freeze({ done: 'Abgeschlossen', active: 'Läuft', available: 'Bereit', locked: 'Gesperrt' });

/** @param {string} str */
function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** @param {number} days */
function formatDays(days) {
  if (!Number.isFinite(days) || days <= 0) return '0 Tage';
  const rounded = Math.round(days * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : String(rounded).replace('.', ',')} Tage`;
}

/** @param {number} ticks Resttage mit einer Nachkommastelle */
function formatRemaining(ticks) {
  const days = Math.max(0, ticks) / TIME_CONFIG.BASE_TICKS_PER_DAY;
  return `Noch ${days.toFixed(1).replace('.', ',')} Tage`;
}

/** @param {string} text */
function highlight(text) {
  return esc(text).replace(/\[([^\]]+)\]/g, '<b>$1</b>');
}

/**
 * Großes Forschungsbaum-Overlay (zentriert über der Karte, Pause-Stack-kompatibel).
 *
 * Architektur:
 * - Horizontaler Civ-IV-Schirm: 3 parallele Bahnen (Wirtschaft, Heer, Flotte) × 4 Stufen, darunter Detail-Konsole.
 * - Einmalige Event-Delegation am Overlay-Root; Struktur-Rebuild nur bei echter Zustandsänderung.
 * - Flackerfreie In-Place-Updates für Fortschrittsbalken, Resttage, Checklisten-Zähler & Button-Status.
 */
export class ResearchTreeModal {
  /**
   * @param {object} params
   * @param {HTMLElement} params.modalHost
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../time/timeSystem.js').TimeSystem} params.timeSystem
   * @param {import('../core/commandDispatcher.js').CommandDispatcher} params.commandDispatcher
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   * @param {any} [params.mapGrid=null]
   * @param {((open: boolean) => void) | null} [params.onToggle=null]
   */
  constructor({ modalHost, gameState, timeSystem, commandDispatcher, eventBus, mapGrid = null, onToggle = null }) {
    this._onToggle = onToggle;
    this._modalHost = modalHost;
    this._gameState = gameState;
    this._timeSystem = timeSystem;
    this._dispatcher = commandDispatcher;
    this._eventBus = eventBus;
    this._mapGrid = mapGrid;

    this._isOpen = false;
    /** true, solange die Pause nur vom Öffnen dieses Fensters stammt */
    this._autoPaused = false;
    this._modalCountAtOpen = 0;
    /** @type {'economy' | 'army' | 'navy'} */
    this._activeBranch = 'economy';
    /** @type {string} */
    this._selectedNodeId = 'economy_2';

    /** @type {HTMLElement | null} */
    this._backdropEl = null;
    this._lastStructureKey = '';
    this._dirty = false;
    this._liveUpdateAccum = 0;
    this._liveUpdateInterval = 0.1;

    this._onKeyDown = (e) => {
      if (!this._isOpen) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.close();
      }
    };

    const markDirty = () => {
      this._dirty = true;
      if (this._isOpen) {
        this._render(false);
      }
    };

    this._eventBus.on('time:pauseChanged', (pause) => {
      if (!this._isOpen) return;
      // Selbst weiterlaufen lassen (Leertaste / Play) -> beim Schließen nichts mehr ändern
      if (!pause.isManualPaused) this._autoPaused = false;
      // Ein Ereignis-Dialog braucht die Bühne: Forschungsfenster freigeben
      if (pause.modalPauseCount > this._modalCountAtOpen) this.close();
    });
    this._eventBus.on('research:started', markDirty);
    this._eventBus.on('research:completed', markDirty);
    this._eventBus.on('buildings:completed', markDirty);
    this._eventBus.on('politics:curiaUpdated', markDirty);
    this._eventBus.on('politics:dilectusProclaimed', markDirty);
  }

  get isOpen() {
    return this._isOpen;
  }

  /**
   * Öffnet das Forschungsbaum-Overlay auf dem gewünschten Zweig.
   * @param {'economy' | 'army' | 'navy'} [branch='economy']
   */
  open(branch = 'economy') {
    const validBranch =
      branch === 'economy' || branch === 'army' || branch === 'navy' ? branch : 'economy';
    this._activeBranch = validBranch;
    this._selectedNodeId = this._pickDefaultNodeIdForBranch(validBranch);

    if (!this._isOpen) {
      this._isOpen = true;
      const pauseStack = this._timeSystem.pauseStack;
      this._modalCountAtOpen = pauseStack.modalPauseCount;
      // Pausiert beim Öffnen, bleibt aber mit Leertaste / Play jederzeit umschaltbar
      if (this._gameState.config?.autoPauseOnModal !== false && !pauseStack.isManualPaused) {
        this._autoPaused = true;
        pauseStack.setManualPaused(true);
      }
      this._mountOverlay();
      window.addEventListener('keydown', this._onKeyDown, true);
      this._onToggle?.(true);
    }

    this._render(true);
  }

  /**
   * Öffnet das Forschungsfenster (Top-Icon): bevorzugt den Zweig mit laufender Reform, sonst den zuletzt gewählten.
   */
  toggle() {
    if (this._isOpen) {
      this.close();
      return;
    }
    const research = ensureResearchState(this._gameState?.factions?.rome);
    this.open(research.active ? research.active.branch : this._activeBranch);
  }

  close() {
    if (!this._isOpen) return;
    this._isOpen = false;
    this._lastStructureKey = '';
    this._dirty = false;
    window.removeEventListener('keydown', this._onKeyDown, true);

    if (this._backdropEl && this._backdropEl.parentNode) {
      this._backdropEl.parentNode.removeChild(this._backdropEl);
    }
    this._backdropEl = null;

    if (this._autoPaused) {
      this._autoPaused = false;
      this._timeSystem.pauseStack.setManualPaused(false);
    }
    this._onToggle?.(false);
  }

  /**
   * Gedrosseltes Live-Update über realDeltaTime (flackerfrei bei 1x–4x & Pause).
   * @param {number} [realDeltaTime=0]
   */
  update(realDeltaTime = 0) {
    if (!this._isOpen) return;
    this._liveUpdateAccum += Math.max(0, realDeltaTime);
    if (this._dirty || this._liveUpdateAccum >= this._liveUpdateInterval) {
      this._dirty = false;
      this._liveUpdateAccum = 0;
      this._render(false);
    }
  }

  /**
   * Wählt beim Öffnen oder Baumwechsel automatisch den sinnvollsten Knoten
   * (aktiv im Baum -> sonst nächste Stufe -> sonst Stufe IV).
   * @param {'economy' | 'army' | 'navy'} branch
   * @returns {string}
   */
  _pickDefaultNodeIdForBranch(branch) {
    const rome = this._gameState?.factions?.rome;
    const research = ensureResearchState(rome);
    if (research.active && research.active.branch === branch && research.active.id) {
      return research.active.id;
    }
    const cur = getResearchLevel(this._gameState, branch, 'rome');
    const nextLvl = Math.min(4, cur + 1);
    return `${branch}_${nextLvl}`;
  }

  _mountOverlay() {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-layer rf-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', 'Forschungsbaum');

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        this.close();
        return;
      }
      this._onOverlayClick(e);
    });

    this._backdropEl = backdrop;
    this._modalHost.appendChild(backdrop);
  }

  /**
   * Einmalige Event-Delegation am Overlay-Container.
   * @param {MouseEvent} e
   */
  _onOverlayClick(e) {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;

    if (target.closest('[data-rt-close]')) {
      this.close();
      return;
    }

    const tabBtn = target.closest('[data-rt-switch-branch]');
    if (tabBtn) {
      const nextBranch = /** @type {'economy' | 'army' | 'navy'} */ (
        tabBtn.getAttribute('data-rt-switch-branch')
      );
      if (
        (nextBranch === 'economy' || nextBranch === 'army' || nextBranch === 'navy') &&
        nextBranch !== this._activeBranch
      ) {
        this._activeBranch = nextBranch;
        this._selectedNodeId = this._pickDefaultNodeIdForBranch(nextBranch);
        this._render(true);
      }
      return;
    }

    const nodeBtn = target.closest('[data-rt-select-id]');
    if (nodeBtn) {
      const nodeId = nodeBtn.getAttribute('data-rt-select-id') || '';
      const branch = /** @type {'economy' | 'army' | 'navy'} */ (nodeBtn.getAttribute('data-rt-branch'));
      if (!nodeId) return;
      if (nodeId !== this._selectedNodeId || branch !== this._activeBranch) {
        this._activeBranch = branch;
        this._selectedNodeId = nodeId;
        this._render(true);
        // Fokus nach dem Neuaufbau auf der gewählten Karte halten (Tastaturbedienung)
        const card = /** @type {HTMLElement | null} */ (
          this._backdropEl?.querySelector('.rt-card.is-selected')
        );
        card?.focus({ preventScroll: true });
      }
      return;
    }

    const startBtn = /** @type {HTMLButtonElement | null} */ (target.closest('[data-rt-start]'));
    if (startBtn) {
      if (startBtn.disabled || !this._dispatcher) return;
      const researchId = startBtn.getAttribute('data-rt-start') || '';
      const branch = /** @type {'economy' | 'army' | 'navy'} */ (
        startBtn.getAttribute('data-rt-start-branch') || this._activeBranch
      );
      const res = this._dispatcher.dispatch({
        type: 'START_RESEARCH',
        faction: 'rome',
        researchId,
        branch,
      });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          tone: 'error',
          message: res.reason || 'Forschung konnte nicht gestartet werden',
        });
      }
      this._render(true);
    }
  }

  /**
   * @param {boolean} force
   */
  _render(force) {
    if (!this._isOpen || !this._backdropEl) return;

    const rome = this._gameState?.factions?.rome;
    if (!rome) return;

    const research = ensureResearchState(rome);
    const active = research.active;
    const currentTick = this._gameState.getTimeSnapshot().ticks.base;
    const statuses = getAllResearchNodeStatuses(this._gameState, {
      factionId: 'rome',
      mapGrid: this._mapGrid,
    });
    const branchNodes = statuses[this._activeBranch] || [];
    const selectedNode =
      branchNodes.find((n) => n.id === this._selectedNodeId) || branchNodes[0] || null;
    const durInfo = getRomeResearchDurationMultiplier(this._gameState, this._mapGrid);

    const armyUnlocked = isArmyUnlocked(this._gameState, 'rome');
    const reqMask = RESEARCH_BRANCH_IDS.flatMap((bId) => statuses[bId] || [])
      .map((n) => `${n.id}:${n.status}:${n.requirements.map((r) => r.progressText).join('+')}`)
      .join(',');
    const specialsMask = Object.entries(research.specials || {})
      .map(([k, v]) => `${k}:${v ? 1 : 0}`)
      .join(',');
    const structureKey = `b:${this._activeBranch}|sel:${this._selectedNodeId}|armyU:${armyUnlocked ? 1 : 0}|lvls:${research.levels.economy},${research.levels.army},${research.levels.navy}|sp:${specialsMask}|act:${
      active ? `${active.id}:${active.branch}:${active.targetLevel}:${active.readyAtBaseTick}` : 'none'
    }|akad:${durInfo.highestAcademyLevel}:${Math.round(durInfo.totalMultiplier * 100)}|${reqMask}`;

    if (force || structureKey !== this._lastStructureKey) {
      this._lastStructureKey = structureKey;
      this._renderStructure({ research, statuses, selectedNode, durInfo });
    }

    this._updateLiveValues({ research, currentTick });
  }

  /**
   * Baut die DOM-Struktur des Overlays nur bei echter Zustandsänderung neu.
   * @param {any} ctx
   */
  _renderStructure({ research, statuses, selectedNode, durInfo }) {
    if (!this._backdropEl) return;

    const active = research.active;
    const tierNames = /** @type {any} */ (BUILDINGS_CATALOG.akademie).tierNames;
    const akadLvl = durInfo.highestAcademyLevel || 0;
    const reductionPct = Math.round((1 - durInfo.totalMultiplier) * 100);
    const akadLabel =
      akadLvl > 0
        ? `${tierNames[akadLvl - 1]} (−${reductionPct} %)`
        : reductionPct > 0
          ? `Keine Akademie (−${reductionPct} %)`
          : 'Keine Akademie (0 %)';

    let bandHtml = '';
    if (active) {
      const activeSpec = active.isSpecial
        ? RESEARCH_SPECIAL_NODES[/** @type {keyof typeof RESEARCH_SPECIAL_NODES} */ (active.id)]
        : RESEARCH_CATALOG[active.branch]?.levels?.[active.targetLevel - 1];
      bandHtml = `
        <div class="rf-band">
        <strong class="rf-band-name">${esc(activeSpec?.name || active.levelName || '')}</strong>
        <div class="rf-bar"><div class="rf-bar-fill" data-rt-progress></div></div>
        <span class="rf-band-rem" data-rt-rem></span>
        </div>`;
    }

    // Zweig-Auswahlleiste: immer nur ein Forschungszweig sichtbar (Wirtschaft, Heer, Flotte)
    const tabsHtml = RESEARCH_BRANCH_IDS.map((bId) => {
      const nodes = statuses[bId] || [];
      const doneCount = nodes.filter((n) => n.status === 'done').length;
      const totalCount = nodes.length;
      const isActiveTab = bId === this._activeBranch;
      const isRunningBranch = Boolean(active && active.branch === bId);
      const hasAvailable = !active && nodes.some((n) => n.status === 'available');
      return `
        <button
          type="button"
          class="rt-tab rf-accent-${bId} ${isActiveTab ? 'is-active' : ''} ${isRunningBranch ? 'is-running' : ''}"
          role="tab"
          aria-selected="${isActiveTab}"
          data-rt-switch-branch="${bId}"
        >
          <span class="rt-tab-ico">${RESEARCH_BRANCH_SVGS[bId]}</span>
          <span class="rt-tab-label">${esc(RESEARCH_CATALOG[bId].label)}</span>
          <span class="rt-tab-count">${doneCount}/${totalCount}</span>
          ${isRunningBranch ? '<span class="rt-tab-dot is-running" title="Forschung läuft"></span>' : hasAvailable ? '<span class="rt-tab-dot is-ready" title="Forschung bereit"></span>' : ''}
        </button>`;
    }).join('');

    // Nur den aktuell gewählten Forschungszweig darstellen
    const bId = this._activeBranch;
    const allBranchNodes = statuses[bId] || [];
    const mainNodes = allBranchNodes.filter((n) => !n.isSpecial);
    const specialNodes = allBranchNodes.filter((n) => n.isSpecial);

    const laneHtml = `
      <div class="rt-single-tree rf-accent-${bId}" role="tabpanel" aria-label="${esc(RESEARCH_CATALOG[bId].label)}">
        ${this._treeHtml(mainNodes, specialNodes, selectedNode)}
      </div>`;

    this._backdropEl.innerHTML = `
      <div class="rf-modal">
        <header class="rf-header">
          <h3 class="rf-title">Reformen &amp; Forschung</h3>
          <nav class="rt-tabs" role="tablist" aria-label="Forschungszweige">${tabsHtml}</nav>
          ${akadLvl > 0 || reductionPct > 0 ? `<span class="rf-medallion" data-tip="Höchste ausgebaute Akademie im Reich und aktuelle Verkürzung der Forschungszeit.">${esc(akadLabel)}</span>` : ''}
          <button type="button" class="rf-close" data-rt-close aria-label="Schließen" data-tip="Schließen (Esc)">✕</button>
        </header>
        ${bandHtml}
        <div class="rf-body">
          <div class="rt-board">${laneHtml}</div>
          <div class="rt-divider" aria-hidden="true"></div>
          ${selectedNode ? this._detailHtml(selectedNode, research, akadLvl, reductionPct) : '<div class="rf-detail"></div>'}
        </div>
      </div>
    `;
  }

  /**
   * Baum: Stufen in der obersten Reihe, Sonderforschungen darunter, Linien = Voraussetzungen.
   * Jeder Knoten hat genau einen Vorgänger, eine Spalte links von ihm.
   * @param {any[]} mainNodes
   * @param {any[]} specialNodes
   * @param {any} selectedNode
   */
  _treeHtml(mainNodes, specialNodes, selectedNode) {
    const { w, h, gapX, gapY } = TREE;
    /** @type {Map<string, { node: any, col: number, row: number }>} */
    const slots = new Map(mainNodes.map((node, i) => [node.id, { node, col: i, row: MAIN_ROW }]));
    for (const node of specialNodes) {
      const [col, row] = /** @type {Record<string, number[]>} */ (TREE_SLOTS)[node.id];
      slots.set(node.id, { node, col, row });
    }

    let edges = '';
    let cards = '';
    let rows = 1;
    for (const { node, col, row } of slots.values()) {
      const x = col * (w + gapX);
      const y = row * (h + gapY);
      rows = Math.max(rows, row + 1);
      const parentId = node.isSpecial ? node.parentId : `${node.branch}_${node.level - 1}`;
      const from = slots.get(parentId);
      if (from) {
        const x1 = from.col * (w + gapX) + w;
        const y1 = from.row * (h + gapY) + h / 2;
        const lit = from.node.status === 'done' ? 'is-lit' : '';
        const y2 = y + h / 2;
        const mid = x - gapX / 2;
        edges += `<path class="rt-edge ${lit}" data-rt-edge="${esc(`${parentId}>${node.id}`)}" d="M${x1} ${y1}H${mid}V${y2}H${x - 2}m-7 -5l7 5l-7 5"/>`;
      }
      cards += `<div class="rt-node" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">${this._cardHtml(node, selectedNode)}</div>`;
    }
    // Leuchtende Linien zuletzt zeichnen, damit sie auf gemeinsamen Strecken oben liegen
    edges = (edges.match(/<path [^>]*\/>/g) || []).sort((a, b) => Number(a.includes('is-lit')) - Number(b.includes('is-lit'))).join('');
    const width = 4 * w + 3 * gapX;
    const height = rows * h + (rows - 1) * gapY;
    return `
      <div class="rt-tree" style="width:${width}px;height:${height}px">
        <svg class="rt-edges" width="${width}" height="${height}" aria-hidden="true">${edges}</svg>
        ${cards}
      </div>`;
  }

  /**
   * Eine Tech-Plakette im Baum.
   * @param {any} node
   * @param {any} selectedNode
   */
  _cardHtml(node, selectedNode) {
    const isSelected = Boolean(selectedNode && selectedNode.id === node.id);
    const status = /** @type {keyof typeof STATUS_LABELS} */ (node.status);
    const levelLabel = node.id === 'economy_aqueduct' ? 'Bauwerk' : node.isSpecial ? 'Sonderforschung' : ROMAN_LEVELS[node.level];
    const ariaLevel = node.isSpecial ? 'Sonderforschung' : `Stufe ${ROMAN_LEVELS[node.level]}`;
    const mark =
      status === 'done'
        ? '✓'
        : status === 'active'
          ? '<span class="rt-ring"></span>'
          : status === 'locked'
            ? LOCK_SVG
            : '<span class="rt-ready-dot"></span>';
    return `
      <button type="button" class="rt-card is-${status} ${node.isSpecial ? 'is-special' : ''} ${isSelected ? 'is-selected' : ''}"
        data-rt-branch="${esc(node.branch)}" data-rt-select-id="${esc(node.id)}" aria-pressed="${isSelected}"
        aria-label="${esc(`${node.name}, ${ariaLevel}, ${STATUS_LABELS[status]}`)}">
        <span class="rt-plate">
          <span class="rt-face">
            <span class="rt-medal">${/** @type {Record<string, string>} */ (NODE_SVGS)[/** @type {Record<string, string>} */ (SPECIAL_ICONS)[node.id] || node.id] || ''}</span>
            <span class="rt-text">
              <span class="rt-level">${esc(levelLabel)}</span>
              <strong>${esc(node.name)}</strong>
              <span class="rt-pill">${esc(NODE_PILLS[/** @type {keyof typeof NODE_PILLS} */ (node.id)] || node.effectText)}</span>
            </span>
            <span class="rt-mark" aria-hidden="true">${mark}</span>
            ${status === 'active' ? '<span class="rt-card-progress" aria-hidden="true"><span data-rt-card-progress></span></span>' : ''}
          </span>
        </span>
      </button>`;
  }

  /**
   * Untere Detail-Konsole: Titel & Geschichte | Effekte & Dauer | Meilensteine & Aktion.
   * @param {any} node
   * @param {any} research
   * @param {number} akadLvl
   * @param {number} reductionPct
   */
  _detailHtml(node, research, akadLvl, reductionPct) {
    const active = research.active;
    const id = /** @type {keyof typeof NODE_HISTORY} */ (node.id);
    const tierNames = /** @type {any} */ (BUILDINGS_CATALOG.akademie).tierNames;
    const isDilectusLocked =
      node.branch === 'army' && node.level === 1 && !isArmyUnlocked(this._gameState, 'rome');

    const bonusHtml = (/** @type {Record<string, readonly string[]>} */ (NODE_BONUSES)[id] || [node.effectText]).map((line) => `<li>${highlight(line)}</li>`).join('');

    const durationText = isDilectusLocked
      ? 'per Senatsbeschluss'
      : !node.isSpecial && node.level === 1
        ? 'sofort'
        : formatDays(node.effectiveDurationDays);

    const checkHtml = node.requirements.length
      ? node.requirements
          .map((/** @type {any} */ req) => {
            const isAcademy = req.id === 'academy_level';
            const label = isAcademy
              ? `Akademie: ${tierNames[req.required - 1]} (Stufe ${req.required})`
              : req.label;
            const pct = Math.min(100, Math.round((req.current / Math.max(1, req.required)) * 100));
            const current = Math.min(req.current, req.required);
            return `<li class="rf-check ${req.met ? 'is-met' : 'is-open'}">
              <span>${req.met ? '✓' : '○'}</span><span>${esc(label)}</span>
              <span class="rf-mini"><span style="width:${pct}%"></span></span>
              <span class="rf-count">${current} / ${req.required}</span></li>`;
          })
          .join('')
      : '<li class="rf-check is-met"><span>✓</span><span>Von Beginn an freigeschaltet</span></li>';

    let lockReason = '';
    if (node.status === 'done') lockReason = 'Bereits erforscht';
    else if (node.status === 'active') lockReason = 'Forschung läuft…';
    else if (isDilectusLocked) lockReason = 'Senatsbeschluss Dilectus nötig';
    else if (!node.isSpecial && !node.isNext) lockReason = `Zuerst Stufe ${ROMAN_LEVELS[node.level - 1]} abschließen`;
    else if (!node.requirementsMet) {
      // Ein Meilenstein: sein Zähler; mehrere: Anzahl der erfüllten
      const reqs = node.requirements;
      const [done, total] =
        reqs.length === 1
          ? [reqs[0].current, reqs[0].required]
          : [reqs.filter((/** @type {any} */ r) => r.met).length, reqs.length];
      lockReason = `Meilensteine offen (${done}/${total})`;
    } else if (active) lockReason = 'Forschungsplatz belegt';

    const actionHtml =
      node.status === 'available'
        ? `<button type="button" class="rf-start" data-rt-start="${esc(node.id)}" data-rt-start-branch="${esc(node.branch)}">Reform starten (0 Gold)</button>`
        : `<div class="rf-status is-${node.status}">${esc(lockReason)}</div>`;

    const kickerText = node.isSpecial
      ? `${node.branchLabel} · Sonderforschung`
      : `${node.branchLabel} · Stufe ${ROMAN_LEVELS[node.level]}`;

    return `
      <div class="rf-detail rf-accent-${esc(node.branch)}">
        <section class="rf-col-story">
          <div class="rf-kicker">${esc(kickerText)}</div>
          <h4>${esc(node.name)}</h4>
          <p class="rf-history">${esc(NODE_HISTORY[id] || '')}</p>
        </section>
        <section class="rf-col-effects">
          <div>
            <div class="rf-subhead">Effekte &amp; Freischaltungen</div>
            <ul class="rf-bonus">${bonusHtml}</ul>
          </div>
          <div class="rf-duration">Forschungsdauer: <strong>${esc(durationText)}</strong>${reductionPct > 0 ? ` · Basis ${formatDays(node.baseDurationDays)} · Akademie −${reductionPct} %` : ''} · 0 Gold</div>
        </section>
        <section class="rf-col-action">
          <div>
            <div class="rf-subhead">Meilensteine</div>
            <ul class="rf-checks">${checkHtml}</ul>
          </div>
          ${actionHtml}
        </section>
      </div>`;
  }

  /**
   * Flackerfreie In-Place-Updates für Fortschrittsbalken & Resttage.
   * @param {any} ctx
   */
  _updateLiveValues({ research, currentTick }) {
    const active = research.active;
    if (!this._backdropEl || !active) return;

    const total = Math.max(1, active.durationTicks || 10);
    const elapsed = Math.max(0, currentTick - active.startedAtBaseTick);
    const width = `${Math.min(100, (elapsed / total) * 100).toFixed(1)}%`;
    const bar = /** @type {HTMLElement | null} */ (this._backdropEl.querySelector('[data-rt-progress]'));
    if (bar && bar.style.width !== width) bar.style.width = width;
    const cardBar = /** @type {HTMLElement | null} */ (this._backdropEl.querySelector('[data-rt-card-progress]'));
    if (cardBar && cardBar.style.width !== width) cardBar.style.width = width;

    const remEl = this._backdropEl.querySelector('[data-rt-rem]');
    const remText = formatRemaining(active.readyAtBaseTick - currentTick);
    if (remEl && remEl.textContent !== remText) remEl.textContent = remText;
  }
}
