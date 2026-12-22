// @ts-check

import { TIME_CONFIG } from '../time/timeConfig.js';
import {
  BUILDINGS_CATALOG,
  getRomeResearchDurationMultiplier,
} from '../gameplay/buildingsModule.js';
import {
  RESEARCH_BRANCH_IDS,
  RESEARCH_CATALOG,
  ensureResearchState,
  getAllResearchNodeStatuses,
  getResearchLevel,
  isArmyUnlocked,
} from '../gameplay/researchModule.js';

/** Historische Kurzbeschreibungen der 12 Reformen (reine UI-Texte). */
const NODE_HISTORY = Object.freeze({
  economy_1: 'Rom lebt von den Bauernhöfen des Latium: Kleine Güter und der Markt am Forum tragen die junge Republik.',
  economy_2: 'Die Neuordnung von Pacht und Fruchtfolge steigert die Ernten – Vorbild sind die Reformen der frühen Republik.',
  economy_3: 'Steuerpächter und Statthalter ziehen Abgaben aus den Provinzen ein und füllen die Staatskasse.',
  economy_4: 'Die Annona sichert die Getreideversorgung der Hauptstadt – Brot und Ruhe für das Volk.',
  army_1: 'Der Bürger-Soldat: Landbesitzende Männer werden im Kriegsfall aufgeboten und stellen sich selbst.',
  army_2: 'Die Manipel- und Kohortengliederung macht das Heer beweglicher und im Kampf flexibler.',
  army_3: 'Mit der Legionsreform entsteht der große, einheitlich ausgerüstete Verband.',
  army_4: 'Berufssoldaten und feste Versorgungslinien machen das Heer dauerhaft einsatzbereit.',
  navy_1: 'Küstenwachen und leichte Liburnen schützen Häfen und Handelswege vor Piraten.',
  navy_2: 'Die Trireme bringt Rom erstmals eine echte Kriegsflotte für das Tyrrhenische Meer.',
  navy_3: 'Der Corvus verwandelt Seeschlachten in Enterkämpfe – ideal für Roms Fußtruppen.',
  navy_4: 'Serienbau in staatlichen Werften sichert die Seeherrschaft im westlichen Mittelmeer.',
});

const ROMAN_LEVELS = Object.freeze(['', 'I', 'II', 'III', 'IV']);

/** Antike Zweig-Embleme (SVG) für Reiter & Baum-Karten */
export const RESEARCH_BRANCH_SVGS = Object.freeze({
  economy:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18"/><path d="M6 7h12"/><path d="M4 13l2-6 2 6a2.2 2.2 0 0 1-4 0z"/><path d="M16 13l2-6 2 6a2.2 2.2 0 0 1-4 0z"/><path d="M8 21h8"/></svg>',
  army:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 4.8-3 8.4-7 10-4-1.6-7-5.2-7-10V6l7-3z"/><path d="M12 7v9"/><path d="M9 11h6"/></svg>',
  navy:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 16l2.5 4h13L21 16H3z"/><path d="M12 4v12"/><path d="M12 5l6 7h-6"/><path d="M12 7L7 12h5"/></svg>',
});

/** Genau eine kurze Effekt-Vorschau je Stufen-Zeile */
const NODE_PREVIEW = Object.freeze({
  economy_1: 'Wirtschaftsgeb. I',
  economy_2: 'Wirtschaftsgeb. II',
  economy_3: 'Wirtschaftsgeb. III',
  economy_4: 'Wirtschaftsgeb. IV',
  army_1: 'Kaserne I & Zenturie',
  army_2: 'Kaserne II & Kohorte',
  army_3: 'Kaserne III & Legion',
  army_4: 'Kaserne IV',
  navy_1: 'Fähre & Liburne',
  navy_2: 'Trireme',
  navy_3: 'Quinquereme',
  navy_4: 'Serienwerften',
});

/** Boni & Freischaltungen je Reform; [Zahlen] werden farblich hervorgehoben */
const NODE_BONUSES = Object.freeze({
  economy_1: ['Landgüter, Marktplatz & Kornspeicher bis Stufe [I]'],
  economy_2: ['Landgüter, Marktplatz & Kornspeicher bis Stufe [II]'],
  economy_3: ['Wirtschaftsgebäude bis Stufe [III]', '[+25 %] Steuern aus besetzten Städten'],
  economy_4: ['Wirtschaftsgebäude bis Stufe [IV]', '[+100] Getreidelager', '[+0,08] Volks-Drift pro Tag'],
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
 * - 3 einzeln umschaltbare Bäume (Wirtschaft, Heer, Flotte) im horizontalen Civ-VI/WoT-Layout.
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
   */
  constructor({ modalHost, gameState, timeSystem, commandDispatcher, eventBus, mapGrid = null }) {
    this._modalHost = modalHost;
    this._gameState = gameState;
    this._timeSystem = timeSystem;
    this._dispatcher = commandDispatcher;
    this._eventBus = eventBus;
    this._mapGrid = mapGrid;

    this._isOpen = false;
    /** @type {symbol | null} */
    this._pauseToken = null;
    /** @type {'economy' | 'army' | 'navy'} */
    this._activeBranch = 'economy';
    /** @type {number} */
    this._selectedLevel = 2;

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
    this._selectedLevel = this._pickDefaultLevelForBranch(validBranch);

    if (!this._isOpen) {
      this._isOpen = true;
      if (this._gameState.config?.autoPauseOnModal !== false) {
        this._pauseToken = this._timeSystem.pauseStack.pushModalPause('Forschungsbaum');
      }
      this._mountOverlay();
      window.addEventListener('keydown', this._onKeyDown, true);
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

    if (this._pauseToken !== null) {
      this._timeSystem.pauseStack.popModalPause(this._pauseToken);
      this._pauseToken = null;
    }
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
   * @returns {number}
   */
  _pickDefaultLevelForBranch(branch) {
    const rome = this._gameState?.factions?.rome;
    const research = ensureResearchState(rome);
    if (research.active && research.active.branch === branch) {
      return research.active.targetLevel;
    }
    const cur = getResearchLevel(this._gameState, branch, 'rome');
    return Math.min(4, cur + 1);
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

    const tabBtn = target.closest('[data-rt-branch]');
    if (tabBtn) {
      const nextBranch = /** @type {'economy' | 'army' | 'navy'} */ (
        tabBtn.getAttribute('data-rt-branch') || 'economy'
      );
      if (nextBranch !== this._activeBranch) {
        this._activeBranch = nextBranch;
        this._selectedLevel = this._pickDefaultLevelForBranch(nextBranch);
        this._render(true);
      }
      return;
    }

    const nodeBtn = target.closest('[data-rt-select-level]');
    if (nodeBtn) {
      const lvl = Number(nodeBtn.getAttribute('data-rt-select-level'));
      if (Number.isFinite(lvl) && lvl >= 1 && lvl <= 4 && lvl !== this._selectedLevel) {
        this._selectedLevel = lvl;
        this._render(true);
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
      branchNodes.find((n) => n.level === this._selectedLevel) || branchNodes[0] || null;
    const durInfo = getRomeResearchDurationMultiplier(this._gameState, this._mapGrid);

    const armyUnlocked = isArmyUnlocked(this._gameState, 'rome');
    const reqMask = branchNodes
      .map((n) => `${n.status}:${n.requirements.map((r) => r.progressText).join('+')}`)
      .join(',');
    const structureKey = `b:${this._activeBranch}|sel:${this._selectedLevel}|armyU:${armyUnlocked ? 1 : 0}|lvls:${research.levels.economy},${research.levels.army},${research.levels.navy}|act:${
      active ? `${active.branch}:${active.targetLevel}:${active.readyAtBaseTick}` : 'none'
    }|akad:${durInfo.highestAcademyLevel}:${Math.round(durInfo.totalMultiplier * 100)}|${reqMask}`;

    if (force || structureKey !== this._lastStructureKey) {
      this._lastStructureKey = structureKey;
      this._renderStructure({ research, branchNodes, selectedNode, durInfo });
    }

    this._updateLiveValues({ research, currentTick });
  }

  /**
   * Baut die DOM-Struktur des Overlays nur bei echter Zustandsänderung neu.
   * @param {any} ctx
   */
  _renderStructure({ research, branchNodes, selectedNode, durInfo }) {
    if (!this._backdropEl) return;

    const active = research.active;
    const tierNames = /** @type {any} */ (BUILDINGS_CATALOG.akademie).tierNames;
    const akadLvl = durInfo.highestAcademyLevel || 0;
    const reductionPct = Math.round((1 - durInfo.totalMultiplier) * 100);
    const akadLabel =
      akadLvl > 0
        ? `${tierNames[akadLvl - 1]} (−${reductionPct} % Forschungszeit)`
        : reductionPct > 0
          ? `Keine Akademie (−${reductionPct} %)`
          : 'Keine Akademie (0 %)';

    let bandHtml = `
      <span class="rf-dot" aria-hidden="true"></span>
      <strong>Forschungsplatz frei · Alle Reformen kosten 0 Gold</strong>`;
    if (active) {
      const activeSpec = RESEARCH_CATALOG[active.branch]?.levels?.[active.targetLevel - 1];
      bandHtml = `
        <strong class="rf-band-name">${esc(activeSpec?.name || '')}</strong>
        <div class="rf-bar"><div class="rf-bar-fill" data-rt-progress></div></div>
        <span class="rf-band-rem" data-rt-rem></span>`;
    }

    const tabsHtml = RESEARCH_BRANCH_IDS.map((bId) => {
      const isSelected = bId === this._activeBranch;
      return `
        <button type="button" role="tab" class="rf-tab rf-accent-${bId} ${isSelected ? 'is-active' : ''}"
          data-rt-branch="${bId}" aria-selected="${isSelected}">
          <span class="rf-tab-label">${esc(RESEARCH_CATALOG[bId].label)}</span>
          <span class="rf-tab-count">${research.levels[bId] || 0}/4</span>
        </button>`;
    }).join('');

    const rowsHtml = branchNodes
      .map((node, i) => {
        const isSelected = selectedNode && selectedNode.level === node.level;
        const linked = node.status === 'done' && branchNodes[i + 1]?.status === 'done';
        return `
          <button type="button" class="rf-row is-${node.status} ${isSelected ? 'is-selected' : ''} ${linked ? 'is-linked' : ''}"
            data-rt-select-level="${node.level}" aria-pressed="${Boolean(isSelected)}">
            <span class="rf-medal">${ROMAN_LEVELS[node.level]}</span>
            <span class="rf-row-main">
              <strong>${esc(node.name)}</strong>
              <span>${esc(NODE_PREVIEW[/** @type {keyof typeof NODE_PREVIEW} */ (node.id)] || '')}</span>
            </span>
            <span class="rf-badge is-${node.status}">${STATUS_LABELS[node.status]}</span>
          </button>`;
      })
      .join('');

    this._backdropEl.innerHTML = `
      <div class="rf-modal">
        <header class="rf-header">
          <h3 class="rf-title">Reformen &amp; Forschung</h3>
          <span class="rf-medallion" data-tip="Höchste ausgebaute Akademie im Reich und aktuelle Verkürzung der Forschungszeit.">${esc(akadLabel)}</span>
          <button type="button" class="rf-close" data-rt-close aria-label="Schließen" data-tip="Schließen (Esc)">✕</button>
        </header>
        <div class="rf-band ${active ? 'is-running' : ''}">${bandHtml}</div>
        <div class="rf-body">
          <div class="rf-left">
            <div class="rf-tabs" role="tablist" aria-label="Forschungszweige">${tabsHtml}</div>
            <div class="rf-path">${rowsHtml}</div>
          </div>
          ${selectedNode ? this._detailHtml(selectedNode, research, akadLvl, reductionPct) : '<div class="rf-detail"></div>'}
        </div>
      </div>
    `;
  }

  /**
   * Rechte Detail-Tafel (Kopf, Boni, Dauer & Meilensteine, Aktionsfläche).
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

    const bonusHtml = (NODE_BONUSES[id] || []).map((line) => `<li>${highlight(line)}</li>`).join('');

    const durationText = isDilectusLocked
      ? 'per Senatsbeschluss'
      : node.level === 1
        ? 'sofort'
        : formatDays(node.effectiveDurationDays);
    const bonusNote = reductionPct > 0 ? `−${reductionPct} %` : '0 %';

    const checkHtml = node.requirements.length
      ? node.requirements
          .map((/** @type {any} */ req) => {
            const isAcademy = req.id === 'academy_level';
            const label = isAcademy
              ? `Akademie: ${tierNames[req.required - 1]} (Stufe ${req.required})${req.met ? '' : ' benötigt'}`
              : req.label;
            if (req.met) return `<li class="rf-check is-met"><span>✓</span><span>${esc(label)}</span></li>`;
            // Zähler nur bei Mengen-Meilensteinen (nicht bei Akademie & Vorstufe)
            const counter = `${req.current} / ${req.required}`;
            const text =
              isAcademy || req.id.startsWith('prev_tier')
                ? label
                : /^\d/.test(label)
                  ? `${label} · ${counter}`
                  : `${counter} ${label}`;
            const pct = Math.min(100, Math.round((req.current / Math.max(1, req.required)) * 100));
            return `<li class="rf-check is-open"><span>○</span><span>${esc(text)}</span>
              <span class="rf-mini"><span style="width:${pct}%"></span></span></li>`;
          })
          .join('')
      : '<li class="rf-check is-met"><span>✓</span><span>Von Beginn an freigeschaltet</span></li>';

    let lockReason = '';
    if (node.status === 'done') lockReason = 'Bereits erforscht';
    else if (node.status === 'active') lockReason = 'Forschung läuft…';
    else if (isDilectusLocked) lockReason = 'Benötigt den Senatsbeschluss Dilectus (Heer oder Curia)';
    else if (!node.isNext) lockReason = `Zuerst Stufe ${ROMAN_LEVELS[node.level - 1]} abschließen`;
    else if (active) lockReason = 'Forschungsplatz belegt';
    else if (!node.requirementsMet) lockReason = `Meilensteine offen: ${node.missingSummary}`;

    const actionHtml =
      node.status === 'available'
        ? `<button type="button" class="rf-start" data-rt-start="${esc(node.id)}" data-rt-start-branch="${esc(node.branch)}">Reform starten (0 Gold)</button>`
        : `<div class="rf-status is-${node.status}">${esc(lockReason)}</div>`;

    return `
      <div class="rf-detail rf-accent-${esc(node.branch)}">
        <section>
          <div class="rf-kicker">${esc(node.branchLabel)} · Stufe ${ROMAN_LEVELS[node.level]}</div>
          <h4>${esc(node.name)}</h4>
          <p class="rf-history">${esc(NODE_HISTORY[id] || '')}</p>
        </section>
        <section>
          <div class="rf-subhead">Auswirkungen &amp; Freischaltungen</div>
          <ul class="rf-bonus">${bonusHtml}</ul>
        </section>
        <section>
          <div class="rf-subhead">Dauer &amp; Meilenstein-Voraussetzungen</div>
          <div class="rf-duration">Forschungsdauer: <strong>${esc(durationText)}</strong></div>
          <div class="rf-duration-sub">Basis ${formatDays(node.baseDurationDays)} · Akademie-Bonus ${akadLvl > 0 || reductionPct > 0 ? bonusNote : '0 %'} · Kosten: 0 Gold</div>
          <ul class="rf-checks">${checkHtml}</ul>
        </section>
        <section>${actionHtml}</section>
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

    const remEl = this._backdropEl.querySelector('[data-rt-rem]');
    const remText = formatRemaining(active.readyAtBaseTick - currentTick);
    if (remEl && remEl.textContent !== remText) remEl.textContent = remText;
  }
}
