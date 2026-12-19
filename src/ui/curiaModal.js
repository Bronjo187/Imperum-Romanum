// @ts-check

import {
  CURIA_CONFIG,
  computeCuriaSeats,
  computeDilectusChance,
  ensureCuriaPolitics,
} from '../gameplay/politicsModule.js';
import { isArmyUnlocked } from '../gameplay/researchModule.js';

/**
 * Berechnet deterministisch die 30 Sitzpositionen im klassischen Halbkreis (3 konzentrische Reihen:
 * innen 8, mitte 10, außen 12 = 30 Sitze), exakt aufgeteilt in 3 Sektoren à 10 Sitze:
 * - Links:  Optimaten    (3 + 3 + 4 = 10)
 * - Mitte:  Populares    (2 + 4 + 4 = 10)
 * - Rechts: Militaristen (3 + 3 + 4 = 10)
 */
const SEMICIRCLE_ROWS = Object.freeze([
  { radius: 92, count: 8, split: [3, 2, 3], dotR: 7.4 },
  { radius: 126, count: 10, split: [3, 4, 3], dotR: 7.4 },
  { radius: 160, count: 12, split: [4, 4, 4], dotR: 7.4 },
]);

const SVG_CX = 230;
const SVG_CY = 204;

const SEAT_LAYOUT = (() => {
  /** @type {Record<'optimates' | 'populares' | 'militarists', Array<{ x: number, y: number, r: number }>>} */
  const byBlock = { optimates: [], populares: [], militarists: [] };
  const keys = /** @type {const} */ (['optimates', 'populares', 'militarists']);

  for (let rIdx = 0; rIdx < SEMICIRCLE_ROWS.length; rIdx++) {
    const row = SEMICIRCLE_ROWS[rIdx];
    const startDeg = 171;
    const endDeg = 9;
    const stepDeg = (startDeg - endDeg) / (row.count - 1);

    let cursor = 0;
    for (let b = 0; b < 3; b++) {
      const n = row.split[b];
      const blockKey = keys[b];
      for (let k = 0; k < n; k++) {
        const deg = startDeg - cursor * stepDeg;
        const rad = (deg * Math.PI) / 180;
        const x = Number((SVG_CX + Math.cos(rad) * row.radius).toFixed(1));
        const y = Number((SVG_CY - Math.sin(rad) * row.radius).toFixed(1));
        byBlock[blockKey].push({ x, y, r: row.dotR });
        cursor += 1;
      }
    }
  }
  return byBlock;
})();

const FACTION_META = Object.freeze([
  {
    key: /** @type {const} */ ('optimates'),
    name: 'Optimaten',
    subtitle: 'Tradition, Senatsrechte & Sparsamkeit',
  },
  {
    key: /** @type {const} */ ('populares'),
    name: 'Populares',
    subtitle: 'Getreideversorgung, Brotspenden & Volk',
  },
  {
    key: /** @type {const} */ ('militarists'),
    name: 'Militaristen',
    subtitle: 'Siege gegen Feinde & Armeestärke',
  },
]);

/**
 * Curia-Iulia-Overlay (reines HTML/SVG über realDeltaTime — 0 zusätzliche WebGL Draw-Calls,
 * im Pause-Modus vollständig bedienbar). Alle Aktionen laufen strikt über CommandDispatcher.
 */
export class CuriaModal {
  /**
   * @param {object} params
   * @param {HTMLElement} params.modalHost
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../units/unitsModule.js').UnitsModule | null} params.unitsModule
   * @param {import('../core/commandDispatcher.js').CommandDispatcher} params.commandDispatcher
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   */
  constructor({ modalHost, gameState, unitsModule, commandDispatcher, eventBus }) {
    this._modalHost = modalHost;
    this._gameState = gameState;
    this._unitsModule = unitsModule;
    this._dispatcher = commandDispatcher;
    this._eventBus = eventBus;

    this._isOpen = false;
    /** @type {HTMLElement | null} */
    this._backdrop = null;
    this._lastRenderKey = '';

    this._onKeyDown = (e) => {
      if (this._isOpen && e.key === 'Escape') {
        e.stopPropagation();
        this.close();
      }
    };

    this._eventBus.on('politics:curiaUpdated', () => {
      if (this._isOpen) {
        this._render(true);
      }
    });

    this._eventBus.on('politics:dilectusProclaimed', () => {
      if (this._isOpen) {
        this._render(true);
      }
    });
  }

  get isOpen() {
    return this._isOpen;
  }

  toggle() {
    if (this._isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  open() {
    if (this._isOpen) {
      this._render(true);
      return;
    }
    this._isOpen = true;
    this._lastRenderKey = '';
    this._mount();
    this._render(true);
    window.addEventListener('keydown', this._onKeyDown, true);
  }

  close() {
    if (!this._isOpen) return;
    this._isOpen = false;
    window.removeEventListener('keydown', this._onKeyDown, true);
    if (this._backdrop) {
      this._backdrop.remove();
      this._backdrop = null;
    }
  }

  /**
   * Wird im realDeltaTime-UI-Zyklus aufgerufen (rendert nur bei Zustandsänderung).
   */
  update() {
    if (!this._isOpen) return;
    this._render(false);
  }

  _mount() {
    if (!this._modalHost) return;
    const backdrop = document.createElement('div');
    backdrop.id = 'curia-modal-backdrop';
    backdrop.className = 'modal-layer curia-layer';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'curia-modal-title');
    backdrop.style.zIndex = '230';

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        this.close();
      }
    });

    const card = document.createElement('div');
    card.className = 'curia-card';
    card.innerHTML = `
      <div class="dilemma-crest-bar"></div>
      <div class="curia-content">
        <div class="curia-header">
          <div class="curia-header-left">
            <span class="dilemma-category">SENATVS POPVLVSQVE ROMANVS</span>
            <h3 id="curia-modal-title" class="curia-title" data-curia-title>CURIA IULIA · 21 / 30 Loyale Senatoren</h3>
            <div class="curia-meta-row">
              <span class="curia-status-badge" data-curia-status data-tone="ok">Senatsmehrheit aktiv</span>
              <span class="curia-treasury-pill" data-curia-treasury>Kriegskasse: 150 Gold</span>
              <span class="curia-armies-pill" data-curia-armies>Senat: 2 · Klientel: 0</span>
            </div>
          </div>
          <button type="button" class="btn btn-ghost btn-xs curia-close-btn" data-curia-close aria-label="Curia Iulia schließen">✕</button>
        </div>

        <div class="curia-chamber">
          <div class="curia-svg-host" data-curia-svg-host></div>
          <div class="curia-legend">
            <span><i class="legend-dot is-loyal"></i> Loyal (<strong data-leg-loyal>21</strong>)</span>
            <span><i class="legend-dot is-undecided"></i> Unentschlossen (<strong data-leg-undecided>6</strong>)</span>
            <span><i class="legend-dot is-opposition"></i> Opposition (<strong data-leg-opposition>3</strong>)</span>
            <span class="curia-bonus-tag" data-curia-bonus>Patronage: +0 / 15</span>
          </div>
        </div>

        <div class="curia-factions-grid" data-curia-factions></div>

        <div class="curia-actions">
          <button type="button" class="curia-action-btn is-dilectus" data-curia-dilectus>
            <div class="curia-action-head">
              <strong>Erste Heeresaushebung (Dilectus) ausrufen</strong>
              <span class="curia-cost-tag" data-curia-dilectus-req>Benötigt ≥ 16 Sitze</span>
            </div>
            <span class="curia-action-desc">Ermächtigt das Bürgeraufgebot (Zenturien &amp; Kaserne Stufe I) und stellt eine erste Miliz-Zenturie bei Rom auf.</span>
          </button>
          <button type="button" class="curia-action-btn" data-curia-subvert>
            <div class="curia-action-head">
              <strong>Senatssitz unterwandern</strong>
              <span class="curia-cost-tag">${CURIA_CONFIG.SUBVERT_SENATE_COST} Gold</span>
            </div>
            <span class="curia-action-desc">Besetzt dauerhaft +1 Sitz mit einem Gefolgsmann (Optimaten −8).</span>
          </button>
          <button type="button" class="curia-action-btn is-autocracy" data-curia-abolish>
            <div class="curia-action-head">
              <strong>Senat entmachten / Prinzipat ausrufen</strong>
              <span class="curia-cost-tag" data-curia-abolish-req>Benötigt Klientel-Armee</span>
            </div>
            <span class="curia-action-desc">Beendet Senatsblockaden dauerhaft — Optimaten fallen auf 10 &amp; republikanische Krise bricht aus!</span>
          </button>
        </div>
      </div>
    `;

    const closeBtn = /** @type {HTMLButtonElement} */ (card.querySelector('[data-curia-close]'));
    closeBtn.addEventListener('click', () => this.close());

    const dilectusBtn = /** @type {HTMLButtonElement} */ (card.querySelector('[data-curia-dilectus]'));
    dilectusBtn.addEventListener('click', () => {
      const res = this._dispatcher.dispatch({ type: 'PROCLAIM_DILECTUS', faction: 'rome' });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          message: this._reasonToGerman(res.reason, res),
          tone: 'error',
        });
      }
      this._render(true);
    });

    const subvertBtn = /** @type {HTMLButtonElement} */ (card.querySelector('[data-curia-subvert]'));
    subvertBtn.addEventListener('click', () => {
      const res = this._dispatcher.dispatch({ type: 'SUBVERT_SENATE', faction: 'rome' });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          message: this._reasonToGerman(res.reason, res),
          tone: 'error',
        });
      }
      this._render(true);
    });

    const abolishBtn = /** @type {HTMLButtonElement} */ (card.querySelector('[data-curia-abolish]'));
    abolishBtn.addEventListener('click', () => {
      const res = this._dispatcher.dispatch({ type: 'ABOLISH_SENATE_AUTHORITY', faction: 'rome' });
      if (!res.ok) {
        this._eventBus.emit('ui:feedback', {
          message: this._reasonToGerman(res.reason, res),
          tone: 'error',
        });
      }
      this._render(true);
    });

    backdrop.appendChild(card);
    this._modalHost.appendChild(backdrop);
    this._backdrop = backdrop;
  }

  /**
   * @param {string | undefined} reason
   * @param {any} [res]
   */
  _reasonToGerman(reason, res = null) {
    if (reason === 'senate_majority_required') {
      const seats = res?.loyalSeats ?? 0;
      return `Senatsmehrheit erforderlich (${seats} / 16 loyale Senatoren)`;
    }
    if (reason === 'army_already_unlocked') return 'Die Heeresaushebung (Dilectus) wurde bereits beschlossen';
    if (reason === 'insufficient_treasury') return 'Nicht genug Gold in der Kriegskasse';
    if (reason === 'max_seat_bonus') return 'Maximale Patronage-Sitze (15) erreicht';
    if (reason === 'no_personal_unit') return 'Mindestens 1 eigene Klientel-Armee erforderlich';
    if (reason === 'requirements_not_met') return 'Benötigt ≥ 120 Gold oder ≥ 80 % Militaristen';
    if (reason === 'already_autocracy') return 'Das Prinzipat ist bereits ausgerufen';
    return 'Aktion derzeit nicht möglich';
  }

  /** @param {boolean} force */
  _render(force) {
    if (!this._backdrop) return;
    const rome = this._gameState.factions.rome;
    const politics = ensureCuriaPolitics(rome);
    if (!politics) return;

    const armyUnlocked = isArmyUnlocked(this._gameState, 'rome');

    let senateUnits = 0;
    let personalUnits = 0;
    if (this._unitsModule) {
      const units = this._unitsModule.getAllUnits();
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (!u.alive || u.faction !== 'rome') continue;
        if (u.type !== 'legion' && u.type !== 'fleet') continue;
        if (u.allegiance === 'personal') personalUnits += 1;
        else senateUnits += 1;
      }
    }

    const key = [
      politics.factions.optimates,
      politics.factions.populares,
      politics.factions.militarists,
      politics.treasury,
      politics.senateMode,
      politics.seatBonus,
      senateUnits,
      personalUnits,
      armyUnlocked ? 1 : 0,
    ].join('|');

    if (!force && key === this._lastRenderKey) return;
    this._lastRenderKey = key;

    const curia = computeCuriaSeats(politics);

    const titleEl = this._backdrop.querySelector('[data-curia-title]');
    if (titleEl) {
      titleEl.textContent = `CURIA IULIA · ${curia.loyalSeats} / ${curia.totalSeats} Loyale Senatoren`;
    }

    const statusEl = /** @type {HTMLElement | null} */ (this._backdrop.querySelector('[data-curia-status]'));
    if (statusEl) {
      if (curia.senateMode === 'autocracy') {
        statusEl.textContent = 'Prinzipat aktiv · Senat entmachtet';
        statusEl.dataset.tone = 'imperial';
      } else if (curia.hasMajority) {
        statusEl.textContent = 'Senatsmehrheit aktiv (≥ 16 Sitze)';
        statusEl.dataset.tone = 'ok';
      } else {
        statusEl.textContent = 'Senat blockiert Nachschub! (−25 % Angriff, keine Heilung)';
        statusEl.dataset.tone = 'danger';
      }
    }

    const treasuryEl = this._backdrop.querySelector('[data-curia-treasury]');
    if (treasuryEl) {
      const upkeep = personalUnits * CURIA_CONFIG.PERSONAL_UNIT_DAILY_UPKEEP;
      treasuryEl.textContent =
        upkeep > 0
          ? `Kriegskasse: ${politics.treasury} Gold (−${upkeep}/Tag)`
          : `Kriegskasse: ${politics.treasury} Gold`;
    }

    const armiesEl = this._backdrop.querySelector('[data-curia-armies]');
    if (armiesEl) {
      armiesEl.textContent = `Senat: ${senateUnits} · Klientel: ${personalUnits}`;
    }

    const legLoyal = this._backdrop.querySelector('[data-leg-loyal]');
    const legUndec = this._backdrop.querySelector('[data-leg-undecided]');
    const legOpp = this._backdrop.querySelector('[data-leg-opposition]');
    const bonusEl = this._backdrop.querySelector('[data-curia-bonus]');
    if (legLoyal) legLoyal.textContent = String(curia.loyalSeats);
    if (legUndec) legUndec.textContent = String(curia.undecidedSeats);
    if (legOpp) legOpp.textContent = String(curia.oppositionSeats);
    if (bonusEl) {
      bonusEl.textContent = `Patronage: +${curia.seatBonus} / ${CURIA_CONFIG.MAX_SEAT_BONUS}`;
    }

    const svgHost = this._backdrop.querySelector('[data-curia-svg-host]');
    if (svgHost) {
      svgHost.innerHTML = this._buildSemicircleSvg(curia);
    }

    const factionsHost = this._backdrop.querySelector('[data-curia-factions]');
    if (factionsHost) {
      let html = '';
      for (let i = 0; i < FACTION_META.length; i++) {
        const meta = FACTION_META[i];
        const blk = curia.blocks[meta.key];
        html += `
          <div class="curia-faction-card" data-block="${meta.key}">
            <div class="curia-faction-head">
              <strong>${meta.name}</strong>
              <span class="mono">${blk.pct}%</span>
            </div>
            <div class="curia-faction-bar">
              <div class="curia-faction-fill" style="width:${blk.pct}%"></div>
            </div>
            <div class="curia-faction-seats">
              <span class="seat-loyal">${blk.loyal} Loyal</span>
              <span>·</span>
              <span class="seat-undec">${blk.undecided} Unent.</span>
              <span>·</span>
              <span class="seat-opp">${blk.opposition} Opp.</span>
            </div>
            <p class="curia-faction-sub">${meta.subtitle}</p>
          </div>
        `;
      }
      factionsHost.innerHTML = html;
    }

    const dilectusBtn = /** @type {HTMLButtonElement | null} */ (
      this._backdrop.querySelector('[data-curia-dilectus]')
    );
    const dilectusReq = this._backdrop.querySelector('[data-curia-dilectus-req]');
    if (dilectusBtn) {
      dilectusBtn.hidden = armyUnlocked;
      const dEval = computeDilectusChance(this._gameState, 'rome');
      const hasBacking =
        politics.senateMode !== 'republic' || curia.loyalSeats >= CURIA_CONFIG.MAJORITY_SEATS;
      dilectusBtn.disabled = armyUnlocked || !dEval.eligible || !hasBacking;
      if (dilectusReq) {
        if (!dEval.eligible) {
          dilectusReq.textContent = `Gesperrt: Krieg od. Spannung ≥ ${dEval.requiredTension} %`;
        } else if (!hasBacking) {
          dilectusReq.textContent = `Benötigt ≥ ${CURIA_CONFIG.MAJORITY_SEATS} Sitze (${curia.loyalSeats})`;
        } else {
          dilectusReq.textContent = `Zustimmung ${dEval.chance} %`;
        }
      }
    }

    const subvertBtn = /** @type {HTMLButtonElement | null} */ (
      this._backdrop.querySelector('[data-curia-subvert]')
    );
    if (subvertBtn) {
      subvertBtn.disabled =
        politics.senateMode === 'autocracy' ||
        politics.seatBonus >= CURIA_CONFIG.MAX_SEAT_BONUS ||
        politics.treasury < CURIA_CONFIG.SUBVERT_SENATE_COST;
    }

    const abolishBtn = /** @type {HTMLButtonElement | null} */ (
      this._backdrop.querySelector('[data-curia-abolish]')
    );
    const abolishReq = this._backdrop.querySelector('[data-curia-abolish-req]');
    if (abolishBtn) {
      const hasPersonal = personalUnits >= 1;
      const meetsPower =
        politics.treasury >= CURIA_CONFIG.ABOLISH_MIN_TREASURY ||
        politics.factions.militarists >= CURIA_CONFIG.ABOLISH_MIN_MILITARISTS;
      const canAbolish = politics.senateMode !== 'autocracy' && hasPersonal && meetsPower;
      abolishBtn.disabled = !canAbolish;
      if (abolishReq) {
        if (politics.senateMode === 'autocracy') {
          abolishReq.textContent = 'Bereits aktiv';
        } else if (!hasPersonal) {
          abolishReq.textContent = 'Benötigt ≥ 1 Klientel-Armee';
        } else if (!meetsPower) {
          abolishReq.textContent = '120 Gold od. 80 % Milit.';
        } else {
          abolishReq.textContent = 'Bereit!';
        }
      }
    }
  }

  /**
   * Erzeugt das Halbkreis-SVG mit exakt 30 runden Sitz-Markern (3 Reihen: 8 + 10 + 12)
   * und zentralem römischem Adler-Emblem.
   * @param {ReturnType<typeof computeCuriaSeats>} curia
   */
  _buildSemicircleSvg(curia) {
    const keys = /** @type {const} */ (['optimates', 'populares', 'militarists']);
    let circles = '';

    for (let b = 0; b < keys.length; b++) {
      const key = keys[b];
      const positions = SEAT_LAYOUT[key];
      const statuses = curia.blocks[key].seats;

      for (let i = 0; i < positions.length; i++) {
        const pos = positions[i];
        const st = statuses[i] || 'undecided';
        const fill = st === 'loyal' ? '#eab308' : st === 'opposition' ? '#dc2626' : '#64748b';
        const stroke = st === 'loyal' ? '#fef08a' : st === 'opposition' ? '#fca5a5' : '#cbd5e1';
        const glow = st === 'loyal' ? ' filter="url(#curiaGoldGlow)"' : '';
        circles += `<circle cx="${pos.x}" cy="${pos.y}" r="${pos.r}" fill="${fill}" stroke="${stroke}" stroke-width="1.35"${glow}><title>${FACTION_META[b].name}: ${st === 'loyal' ? 'Loyal' : st === 'opposition' ? 'Opposition' : 'Unentschlossen'}</title></circle>`;
      }
    }

    // Dezente Trennlinien zwischen den 3 Fraktions-Sektoren (120° und 60°)
    const div1X1 = (SVG_CX + Math.cos((118 * Math.PI) / 180) * 76).toFixed(1);
    const div1Y1 = (SVG_CY - Math.sin((118 * Math.PI) / 180) * 76).toFixed(1);
    const div1X2 = (SVG_CX + Math.cos((118 * Math.PI) / 180) * 176).toFixed(1);
    const div1Y2 = (SVG_CY - Math.sin((118 * Math.PI) / 180) * 176).toFixed(1);

    const div2X1 = (SVG_CX + Math.cos((62 * Math.PI) / 180) * 76).toFixed(1);
    const div2Y1 = (SVG_CY - Math.sin((62 * Math.PI) / 180) * 76).toFixed(1);
    const div2X2 = (SVG_CX + Math.cos((62 * Math.PI) / 180) * 176).toFixed(1);
    const div2Y2 = (SVG_CY - Math.sin((62 * Math.PI) / 180) * 176).toFixed(1);

    return `
      <svg class="curia-svg" viewBox="0 0 460 232" role="img" aria-label="Curia Iulia Halbkreis mit 30 Senatssitzen">
        <defs>
          <filter id="curiaGoldGlow" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="1.8" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <radialGradient id="curiaFloorGrad" cx="50%" cy="95%" r="85%">
            <stop offset="0%" stop-color="rgba(168,32,32,0.28)" />
            <stop offset="65%" stop-color="rgba(34,24,22,0.35)" />
            <stop offset="100%" stop-color="rgba(15,18,26,0.05)" />
          </radialGradient>
        </defs>

        <!-- Halbkreis-Bühne & Ränge -->
        <path d="M 48 204 A 182 182 0 0 1 412 204 Z" fill="url(#curiaFloorGrad)" stroke="rgba(212,175,55,0.28)" stroke-width="1.2" />
        <path d="M 138 204 A 92 92 0 0 1 322 204" fill="none" stroke="rgba(212,175,55,0.16)" stroke-width="1" />
        <path d="M 104 204 A 126 126 0 0 1 356 204" fill="none" stroke="rgba(212,175,55,0.16)" stroke-width="1" />
        <path d="M 70 204 A 160 160 0 0 1 390 204" fill="none" stroke="rgba(212,175,55,0.16)" stroke-width="1" />

        <!-- Sektor-Trennlinien -->
        <line x1="${div1X1}" y1="${div1Y1}" x2="${div1X2}" y2="${div1Y2}" stroke="rgba(212,175,55,0.25)" stroke-dasharray="3 3" stroke-width="1" />
        <line x1="${div2X1}" y1="${div2Y1}" x2="${div2X2}" y2="${div2Y2}" stroke="rgba(212,175,55,0.25)" stroke-dasharray="3 3" stroke-width="1" />

        <!-- Sektor-Labels -->
        <text x="64" y="42" fill="#e2c792" font-size="10" font-weight="700" letter-spacing="1.4" text-anchor="middle">OPTIMATEN</text>
        <text x="230" y="18" fill="#e2c792" font-size="10" font-weight="700" letter-spacing="1.4" text-anchor="middle">POPULARES</text>
        <text x="396" y="42" fill="#e2c792" font-size="10" font-weight="700" letter-spacing="1.4" text-anchor="middle">MILITARISTEN</text>

        <!-- 30 Senatssitze -->
        <g data-curia-seats-group>${circles}</g>

        <!-- Zentrales römisches Adler-Emblem (Aquila + SPQR) -->
        <g transform="translate(230, 178)">
          <circle cx="0" cy="4" r="32" fill="rgba(24,18,17,0.9)" stroke="rgba(212,175,55,0.65)" stroke-width="1.4" />
          <path d="M -21 -2 C -14 -12 -6 -10 -2 -4 L 0 -13 L 2 -4 C 6 -10 14 -12 21 -2 C 14 -1 9 2 4 6 L 7 12 L 0 9 L -7 12 L -4 6 C -9 2 -14 -1 -21 -2 Z" fill="#eab308" stroke="#fef08a" stroke-width="0.7" />
          <text x="0" y="25" fill="#f5d07a" font-size="8.5" font-weight="800" letter-spacing="1.6" text-anchor="middle">SPQR</text>
        </g>

        <!-- Mehrheits-Schwelle Hinweis -->
        <text x="230" y="224" fill="#94a3b8" font-size="9.5" text-anchor="middle">Mehrheit ab 16 / 30 Sitzen · Klick auf Curia jederzeit im Pause-Modus möglich</text>
      </svg>
    `;
  }
}
