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

const ROMAN_LEVELS = Object.freeze(['', 'I', 'II', 'III', 'IV']);

const LOCK_SVG =
  '<svg class="rt-icon-sm" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

const CHECK_SVG =
  '<svg class="rt-icon-sm" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';

const CIRCLE_SVG =
  '<svg class="rt-icon-sm" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="8"/></svg>';

/** Antike Zweig-Embleme (SVG) für Reiter & Baum-Karten */
export const RESEARCH_BRANCH_SVGS = Object.freeze({
  economy:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18"/><path d="M6 7h12"/><path d="M4 13l2-6 2 6a2.2 2.2 0 0 1-4 0z"/><path d="M16 13l2-6 2 6a2.2 2.2 0 0 1-4 0z"/><path d="M8 21h8"/></svg>',
  army:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 4.8-3 8.4-7 10-4-1.6-7-5.2-7-10V6l7-3z"/><path d="M12 7v9"/><path d="M9 11h6"/></svg>',
  navy:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 16l2.5 4h13L21 16H3z"/><path d="M12 4v12"/><path d="M12 5l6 7h-6"/><path d="M12 7L7 12h5"/></svg>',
});

/** Antike Knoten-Icons (12 eindeutige Symbole für Wirtschaft, Heer & Flotte Stufe I–IV) */
const NODE_ICONS = Object.freeze({
  economy_1:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20V5"/><path d="M12 9c-2.5 0-4.5-1.5-5-4 2.5 0 4.5 1.5 5 4z"/><path d="M12 13c2.5 0 4.5-1.5 5-4-2.5 0-4.5 1.5-5 4z"/><path d="M8 20h8"/></svg>',
  economy_2:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 18h18"/><path d="M5 18v-6l7-5 7 5v6"/><path d="M9 18v-5h6v5"/></svg>',
  economy_3:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="12" r="5"/><path d="M14.5 7.5a5 5 0 1 1 0 9"/><path d="M9 9.5v5"/></svg>',
  economy_4:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 20h18"/><path d="M5 20V9h14v11"/><path d="M3 9l9-5 9 5"/><path d="M9 9v11M15 9v11"/></svg>',
  army_1:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l6 2.5V11c0 4-2.5 7.2-6 9-3.5-1.8-6-5-6-9V5.5L12 3z"/><circle cx="12" cy="11" r="2"/></svg>',
  army_2:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3v18"/><path d="M6 5h11l-2.5 3.5L17 12H6"/><path d="M4 21h4"/></svg>',
  army_3:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v16"/><path d="M5 9c2-2 4.5-2.5 7-1 2.5-1.5 5-1 7 1-1.5 2-4 3-7 2-3 1-5.5 0-7-2z"/><path d="M9 20h6"/></svg>',
  army_4:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 19c-3.5-2.5-4.5-7.5-2-12"/><path d="M16 19c3.5-2.5 4.5-7.5 2-12"/><path d="M12 6l4 2v4c0 2.6-1.6 4.6-4 5.8-2.4-1.2-4-3.2-4-5.8V8l4-2z"/></svg>',
  navy_1:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 16l2 3h14l2-3H3z"/><path d="M12 6v10"/><path d="M12 7l5 6h-5"/></svg>',
  navy_2:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 15l3 4h14l3-4H2z"/><path d="M8 15V6l6 4.5L8 15z"/><path d="M15 15V8l4 3.5L15 15z"/></svg>',
  navy_3:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 16l3 4h13l4-4H2z"/><path d="M10 16V4h3v12"/><path d="M13 6l6 4-2 2-4-2"/></svg>',
  navy_4:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="5" r="2"/><path d="M12 7v13"/><path d="M6 12h12"/><path d="M5 15c1.2 3 4 5 7 5s5.8-2 7-5"/></svg>',
});

/** Kompakte Freischalt-Badges je Forschungsknoten (Civ VI / WoT-Stil) */
const NODE_UNLOCK_BADGES = Object.freeze({
  economy_1: Object.freeze(['Landgüter I', 'Markt I', 'Speicher I']),
  economy_2: Object.freeze(['Wirtschaftsgeb. II']),
  economy_3: Object.freeze(['Wirtschaftsgeb. III', '+25 % Steuern']),
  economy_4: Object.freeze(['Wirtschaftsgeb. IV', '+100 Lager', '+Volks-Drift']),
  army_1: Object.freeze(['Kaserne I', 'Zenturie']),
  army_2: Object.freeze(['Kaserne II', 'Kohorte', '+15 % Tempo']),
  army_3: Object.freeze(['Kaserne III', 'Legion 4/4', '+15 % Kampf']),
  army_4: Object.freeze(['Kaserne IV', '−25 % Getreide', '+15 % Kampf']),
  navy_1: Object.freeze(['Fähre', 'Liburne']),
  navy_2: Object.freeze(['Trireme', '+20 % Patrouille']),
  navy_3: Object.freeze(['Quinquereme', '+25 % Schiffe']),
  navy_4: Object.freeze(['−25 % Bauzeit', '−20 % Kosten', '+15 % Patrouille']),
});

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
    backdrop.className = 'modal-layer rt-backdrop';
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
      .map((n) => `${n.level}:${n.status}:${n.requirementsMet ? 1 : 0}`)
      .join(',');
    const structureKey = `rt-v2|b:${this._activeBranch}|sel:${this._selectedLevel}|armyU:${armyUnlocked ? 1 : 0}|lvls:${research.levels.economy},${research.levels.army},${research.levels.navy}|act:${
      active ? `${active.branch}:${active.targetLevel}:${active.readyAtBaseTick}` : 'none'
    }|akad:${durInfo.highestAcademyLevel}:${Math.round(durInfo.totalMultiplier * 100)}|${reqMask}`;

    if (force || structureKey !== this._lastStructureKey) {
      this._lastStructureKey = structureKey;
      this._renderStructure({ research, statuses, branchNodes, selectedNode, durInfo, currentTick });
    }

    this._updateLiveValues({ research, branchNodes, selectedNode, currentTick });
  }

  /**
   * Baut die DOM-Struktur des Overlays nur bei echter Zustandsänderung neu.
   * @param {any} ctx
   */
  _renderStructure({ research, statuses, branchNodes, selectedNode, durInfo, currentTick }) {
    if (!this._backdropEl) return;

    const active = research.active;
    const academyTierNames =
      /** @type {any} */ (BUILDINGS_CATALOG.akademie)?.tierNames || [
        'Schola',
        'Bibliotheca',
        'Athenaeum',
        'Magna Bibliotheca',
      ];
    const akadLvl = durInfo.highestAcademyLevel || 0;
    const reductionPct = Math.round((1 - durInfo.totalMultiplier) * 100);
    const akadBadgeLabel =
      akadLvl > 0
        ? `${academyTierNames[akadLvl - 1] || 'Akademie'} ${ROMAN_LEVELS[akadLvl]} · −${reductionPct} %`
        : 'Keine Akademie · ±0 %';

    const tabsHtml = RESEARCH_BRANCH_IDS.map((bId) => {
      const spec = RESEARCH_CATALOG[bId];
      const curLvl = research.levels[bId] || 1;
      const isSelected = bId === this._activeBranch;
      const isRunningHere = Boolean(active && active.branch === bId);
      return `
        <button
          type="button"
          role="tab"
          class="rt-branch-tab ${isSelected ? 'is-active' : ''} ${isRunningHere ? 'is-running' : ''}"
          data-rt-branch="${esc(bId)}"
          aria-selected="${isSelected}"
        >
          <span class="rt-branch-emblem">${RESEARCH_BRANCH_SVGS[bId]}</span>
          <span class="rt-branch-label">${esc(spec.label)}</span>
          <span class="rt-branch-lvl mono">${ROMAN_LEVELS[curLvl]} / IV</span>
        </button>
      `;
    }).join('');

    // SVG-Verbindungslinien zwischen den 4 Spalten (I -> II -> III -> IV)
    const curBranchLvl = research.levels[this._activeBranch] || 1;
    const connectorsHtml = [1, 2, 3]
      .map((fromLvl) => {
        const toLvl = fromLvl + 1;
        const x1 = (fromLvl - 0.5) * 25;
        const x2 = (toLvl - 0.5) * 25;
        const isDoneEdge = toLvl <= curBranchLvl;
        const isActiveEdge = Boolean(
          active && active.branch === this._activeBranch && active.targetLevel === toLvl
        );
        const isReadyEdge = !isDoneEdge && !isActiveEdge && toLvl === curBranchLvl + 1;
        const edgeClass = isDoneEdge
          ? 'is-done'
          : isActiveEdge
            ? 'is-active'
            : isReadyEdge
              ? 'is-ready'
              : 'is-locked';
        return `<line class="rt-edge ${edgeClass}" x1="${x1}%" y1="50%" x2="${x2}%" y2="50%" />`;
      })
      .join('');

    const nodesHtml = branchNodes
      .map((node) => {
        const roman = ROMAN_LEVELS[node.level] || String(node.level);
        const isSelected = selectedNode && selectedNode.level === node.level;
        const iconSvg = NODE_ICONS[/** @type {keyof typeof NODE_ICONS} */ (node.id)] || RESEARCH_BRANCH_SVGS[node.branch];
        const badges = NODE_UNLOCK_BADGES[/** @type {keyof typeof NODE_UNLOCK_BADGES} */ (node.id)] || [];

        let statePillHtml = '';
        let progressHtml = '';

        if (node.status === 'done') {
          statePillHtml = `<span class="rt-node-pill is-done">${CHECK_SVG}<span>Erledigt</span></span>`;
        } else if (node.status === 'active' && active) {
          const totalTicks = Math.max(1, active.durationTicks || 10);
          const elapsed = Math.max(0, currentTick - active.startedAtBaseTick);
          const pct = Math.min(100, Math.max(0, Math.round((elapsed / totalTicks) * 100)));
          const remDays = Math.max(
            0,
            Math.ceil(Math.max(0, active.readyAtBaseTick - currentTick) / TIME_CONFIG.BASE_TICKS_PER_DAY)
          );
          statePillHtml = `<span class="rt-node-pill is-active mono" data-rt-node-rem="${esc(node.id)}">${remDays} T</span>`;
          progressHtml = `
            <div class="rt-node-progress-track">
              <div class="rt-node-progress-fill" data-rt-node-progress="${esc(node.id)}" style="width:${pct}%"></div>
            </div>
          `;
        } else if (node.status === 'available') {
          statePillHtml = `<span class="rt-node-pill is-available">Bereit</span>`;
        } else {
          statePillHtml = `<span class="rt-node-pill is-locked">${LOCK_SVG}<span>Gesperrt</span></span>`;
        }

        const badgesHtml = badges
          .map((b) => `<span class="rt-unlock-chip">${esc(b)}</span>`)
          .join('');
        const isDilectusLockedNode =
          node.branch === 'army' && node.level === 1 && !isArmyUnlocked(this._gameState, 'rome');
        const dilectusHintHtml = isDilectusLockedNode
          ? '<div class="rt-node-dilectus-hint">Voraussetzung: Senatsbeschluss Dilectus</div>'
          : '';

        return `
          <button
            type="button"
            class="rt-node is-${node.status} ${isSelected ? 'is-selected' : ''}"
            data-rt-select-level="${node.level}"
            aria-pressed="${Boolean(isSelected)}"
          >
            <div class="rt-node-top">
              <span class="rt-node-icon">${iconSvg}</span>
              ${statePillHtml}
            </div>
            <div class="rt-node-title-row">
              <span class="rt-node-roman mono">${roman}</span>
              <strong class="rt-node-name">${esc(node.name)}</strong>
            </div>
            <div class="rt-node-chips">${badgesHtml}</div>
            ${dilectusHintHtml}
            ${progressHtml}
          </button>
        `;
      })
      .join('');

    // Detail- & Checklisten-Leiste unten
    let detailHtml = '';
    if (selectedNode) {
      const roman = ROMAN_LEVELS[selectedNode.level] || String(selectedNode.level);
      const isActiveSelected = selectedNode.status === 'active';
      const isDoneSelected = selectedNode.status === 'done';
      const isDilectusLockedSelected =
        selectedNode.branch === 'army' &&
        selectedNode.level === 1 &&
        !isArmyUnlocked(this._gameState, 'rome');
      const busyElsewhere = Boolean(active && !isActiveSelected);
      const needsPrevTier = !isDoneSelected && !isActiveSelected && !selectedNode.isNext;
      const canStart = selectedNode.status === 'available';

      let actionLabel = 'Erforschen';
      let actionTitle = `${selectedNode.branchLabel} ${roman} (${selectedNode.name}) erforschen`;
      if (isDoneSelected) {
        actionLabel = 'Erforscht';
        actionTitle = 'Diese Forschungsstufe ist bereits abgeschlossen';
      } else if (isDilectusLockedSelected) {
        actionLabel = 'Dilectus erforderlich';
        actionTitle = 'Voraussetzung: Senatsbeschluss Dilectus (Heer-Tab oder Curia Iulia)';
      } else if (isActiveSelected) {
        actionLabel = 'In Arbeit';
        actionTitle = 'Diese Forschung läuft aktuell';
      } else if (needsPrevTier) {
        actionLabel = `Benötigt Stufe ${ROMAN_LEVELS[selectedNode.level - 1]}`;
        actionTitle = `Zuerst ${selectedNode.branchLabel} Stufe ${ROMAN_LEVELS[selectedNode.level - 1]} abschließen`;
      } else if (busyElsewhere) {
        actionLabel = 'Läuft bereits';
        actionTitle = 'Es läuft bereits ein anderer Forschungsauftrag';
      } else if (!selectedNode.requirementsMet) {
        actionLabel = 'Voraussetzungen offen';
        actionTitle = selectedNode.missingSummary || 'Voraussetzungen noch nicht erfüllt';
      }

      const durationText = isDilectusLockedSelected
        ? 'Voraussetzung: Senatsbeschluss Dilectus'
        : selectedNode.level === 1
          ? 'Sofort freigeschaltet'
          : akadLvl > 0
            ? `${formatDays(selectedNode.effectiveDurationDays)} (Basis ${formatDays(selectedNode.baseDurationDays)} · −${reductionPct} %)`
            : `${formatDays(selectedNode.effectiveDurationDays)}`;

      const checklistHtml =
        selectedNode.level === 1 && selectedNode.branch !== 'army'
          ? `<li class="rt-check-item is-met">${CHECK_SVG}<span>Von Beginn an freigeschaltet</span></li>`
          : selectedNode.requirements
              .map(
                (req) => `
                  <li class="rt-check-item ${req.met ? 'is-met' : 'is-open'}" data-rt-req-id="${esc(req.id)}">
                    ${req.met ? CHECK_SVG : CIRCLE_SVG}
                    <span class="rt-check-label">${esc(req.label)}</span>
                    <span class="rt-check-count mono" data-rt-req-progress="${esc(req.id)}">${esc(req.progressText)}</span>
                  </li>
                `
              )
              .join('');

      detailHtml = `
        <div class="rt-detail-bar">
          <div class="rt-detail-summary">
            <div class="rt-detail-head">
              <span class="rt-detail-tag mono">${esc(selectedNode.branchLabel)} ${roman}</span>
              <h4>${esc(selectedNode.name)}</h4>
            </div>
            <p class="rt-detail-effect">${esc(selectedNode.effectText)}</p>
            <div class="rt-detail-meta mono">
              <span>Dauer: <strong>${esc(durationText)}</strong></span>
              <span class="rt-detail-free">0 Gold</span>
            </div>
          </div>

          <div class="rt-detail-checklist">
            <div class="rt-detail-subhead">Voraussetzungen</div>
            <ul class="rt-check-list">${checklistHtml}</ul>
          </div>

          <div class="rt-detail-action">
            <button
              type="button"
              class="btn ${canStart ? 'btn-primary' : 'btn-secondary'} rt-start-btn"
              data-rt-start="${esc(selectedNode.id)}"
              data-rt-start-branch="${esc(selectedNode.branch)}"
              ${canStart ? '' : 'disabled'}
              title="${esc(actionTitle)}"
            >
              ${esc(actionLabel)}
            </button>
          </div>
        </div>
      `;
    }

    this._backdropEl.innerHTML = `
      <div class="rt-modal">
        <header class="rt-header">
          <div class="rt-header-tabs" role="tablist" aria-label="Forschungsbäume">
            ${tabsHtml}
          </div>
          <div class="rt-header-right">
            <span class="rt-academy-badge mono" title="Höchste ausgebaute Akademie im Reich und aktuelle Forschungszeit-Reduktion">
              ${esc(akadBadgeLabel)}
            </span>
            <button type="button" class="rt-close-btn" data-rt-close aria-label="Schließen" title="Schließen (Esc)">×</button>
          </div>
        </header>

        <div class="rt-canvas">
          <div class="rt-tier-ruler" aria-hidden="true">
            <span class="mono">I</span>
            <span class="mono">II</span>
            <span class="mono">III</span>
            <span class="mono">IV</span>
          </div>

          <div class="rt-tree-stage">
            <svg class="rt-connectors" preserveAspectRatio="none" aria-hidden="true">
              ${connectorsHtml}
            </svg>
            <div class="rt-nodes-grid">
              ${nodesHtml}
            </div>
          </div>
        </div>

        ${detailHtml}
      </div>
    `;
  }

  /**
   * Flackerfreie In-Place-Updates für Fortschrittsbalken, Resttage & Checklisten-Zähler.
   * @param {any} ctx
   */
  _updateLiveValues({ research, selectedNode, currentTick }) {
    if (!this._backdropEl) return;

    const active = research.active;
    if (active) {
      const totalTicks = Math.max(1, active.durationTicks || 10);
      const elapsed = Math.max(0, currentTick - active.startedAtBaseTick);
      const pct = Math.min(100, Math.max(0, Math.round((elapsed / totalTicks) * 100)));
      const remDays = Math.max(
        0,
        Math.ceil(Math.max(0, active.readyAtBaseTick - currentTick) / TIME_CONFIG.BASE_TICKS_PER_DAY)
      );

      const remEl = this._backdropEl.querySelector(`[data-rt-node-rem="${active.id}"]`);
      const remText = `${remDays} T`;
      if (remEl && remEl.textContent !== remText) {
        remEl.textContent = remText;
      }

      const barEl = /** @type {HTMLElement | null} */ (
        this._backdropEl.querySelector(`[data-rt-node-progress="${active.id}"]`)
      );
      if (barEl) {
        const widthStr = `${pct}%`;
        if (barEl.style.width !== widthStr) {
          barEl.style.width = widthStr;
        }
      }
    }

    if (selectedNode && Array.isArray(selectedNode.requirements)) {
      for (let i = 0; i < selectedNode.requirements.length; i++) {
        const req = selectedNode.requirements[i];
        const countEl = this._backdropEl.querySelector(`[data-rt-req-progress="${req.id}"]`);
        if (countEl && countEl.textContent !== req.progressText) {
          countEl.textContent = req.progressText;
        }
      }
    }
  }
}
