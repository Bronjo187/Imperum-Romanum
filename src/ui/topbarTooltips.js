// @ts-check

import { SHIP_CLASSES } from '../units/unitTypes.js';
import { CURIA_CONFIG, computeCuriaSeats, ensureCuriaPolitics } from '../gameplay/politicsModule.js';
import { TIME_CONFIG } from '../time/timeConfig.js';

/**
 * @param {string} s
 */
function esc(s) {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * @param {import('../units/unitTypes.js').UnitEntity} u
 */
function formatUnitState(u) {
  if (u.combatState === 'fighting') return 'Im Gefecht';
  if (u.embarkReadyAtTick > 0) return u.embarkingAtPort ? 'Einschiffen (Hafen)' : 'Einschiffen (Küste)';
  if (u.isEmbarked) return 'Auf Fähre (See)';
  if (u.state === 'moving') return 'Marsch';
  if (u.state === 'patrolling') return 'Patrouille';
  if (u.state === 'intercepting') return 'Abfang';
  return 'Bereit';
}

/**
 * Reiche Live-Hover-Tooltips für die 5 Top-Left-HUD-Kacheln (Armeen, Schiffe, Fähren, Gold, Getreide).
 * Arbeitet rein über DOM + realDeltaTime (0 WebGL Draw-Calls, auch bei Pause sofort aktiv).
 */
export class TopbarTooltips {
  /**
   * @param {object} params
   * @param {HTMLElement} params.tooltipEl
   * @param {HTMLElement} params.triggersRoot
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../units/unitsModule.js').UnitsModule | null} params.unitsModule
   * @param {import('../gameplay/recruitmentModule.js').RecruitmentModule | null} params.recruitmentModule
   */
  constructor({ tooltipEl, triggersRoot, gameState, unitsModule, recruitmentModule }) {
    this._tooltipEl = tooltipEl;
    this._triggersRoot = triggersRoot;
    this._gameState = gameState;
    this._unitsModule = unitsModule;
    this._recruitmentModule = recruitmentModule;

    /** @type {string | null} */
    this._activeKey = null;
    /** @type {HTMLElement | null} */
    this._activeAnchor = null;
    this._lastRenderKey = '';

    this._bindTriggers();
  }

  _bindTriggers() {
    const triggers = this._triggersRoot.querySelectorAll('[data-hover-metric]');
    triggers.forEach((el) => {
      if (!(el instanceof HTMLElement)) return;
      const key = el.getAttribute('data-hover-metric');
      if (!key) return;

      el.addEventListener('pointerenter', () => {
        this._activeKey = key;
        this._activeAnchor = el;
        this._lastRenderKey = '';
        this._renderAndPosition(true);
      });

      el.addEventListener('pointerleave', () => {
        if (this._activeAnchor === el) {
          this.hide();
        }
      });

      el.addEventListener('focus', () => {
        this._activeKey = key;
        this._activeAnchor = el;
        this._lastRenderKey = '';
        this._renderAndPosition(true);
      });

      el.addEventListener('blur', () => {
        if (this._activeAnchor === el) {
          this.hide();
        }
      });
    });
  }

  hide() {
    this._activeKey = null;
    this._activeAnchor = null;
    this._lastRenderKey = '';
    this._tooltipEl.hidden = true;
    this._tooltipEl.classList.remove('is-visible');
  }

  update() {
    if (!this._activeKey || !this._activeAnchor) return;
    this._renderAndPosition(false);
  }

  /**
   * @param {boolean} reposition
   */
  _renderAndPosition(reposition) {
    if (!this._activeKey || !this._activeAnchor) return;

    const { sig, html } = this._buildContent(this._activeKey);
    if (sig !== this._lastRenderKey) {
      this._lastRenderKey = sig;
      this._tooltipEl.innerHTML = html;
    }

    this._tooltipEl.hidden = false;
    this._tooltipEl.classList.add('is-visible');

    if (reposition) {
      const rect = this._activeAnchor.getBoundingClientRect();
      const tipW = Math.min(340, window.innerWidth - 28);
      const left = Math.max(16, Math.min(rect.left, window.innerWidth - tipW - 16));
      const top = Math.round(rect.bottom + 10);
      this._tooltipEl.style.left = `${Math.round(left)}px`;
      this._tooltipEl.style.top = `${top}px`;
    }
  }

  /**
   * @param {string} key
   * @returns {{ sig: string, html: string }}
   */
  _buildContent(key) {
    const rome = this._gameState.factions.rome;
    const units = this._unitsModule ? this._unitsModule.getAllUnits() : [];
    const politics = ensureCuriaPolitics(rome);
    const queue = Array.isArray(rome?.recruitmentQueue) ? rome.recruitmentQueue : [];

    if (key === 'armies') {
      const legions = units.filter((u) => u.alive && u.faction === 'rome' && u.type === 'legion');
      const senateCount = legions.filter((u) => u.allegiance !== 'personal').length;
      const personalCount = legions.length - senateCount;
      const sig =
        'armies|' +
        legions.map((u) => `${u.id}:${u.hp}:${u.state}:${u.isEmbarked}:${u.embarkReadyAtTick}:${u.allegiance}`).join(',');

      const rows =
        legions.length === 0
          ? `<div class="rt-empty">Keine aktiven Legionen im Feld.</div>`
          : legions
              .map(
                (u) => `
              <div class="rt-list-row">
                <span class="rt-list-name">${esc(u.name)}</span>
                <span class="rt-list-meta">${u.hp}/${u.maxHp} LP · ${esc(formatUnitState(u))}</span>
              </div>
            `
              )
              .join('');

      return {
        sig,
        html: `
          <div class="rt-head">
            <span class="rt-kicker">STREITKRÄFTE · HEER</span>
            <strong>${legions.length} Aktive ${legions.length === 1 ? 'Legion' : 'Legionen'}</strong>
          </div>
          <div class="rt-kv-row"><span>Senatsmandat</span><strong>${senateCount}</strong></div>
          <div class="rt-kv-row"><span>Klientel-Armeen</span><strong>${personalCount}</strong></div>
          <div class="rt-divider"></div>
          <div class="rt-list">${rows}</div>
          <div class="rt-foot">Neue Legionen über das Soldaten-Piktogramm rechts ausheben.</div>
        `,
      };
    }

    if (key === 'ships') {
      const fleets = units.filter((u) => u.alive && u.faction === 'rome' && u.type === 'fleet');
      const byClass = { liburna: 0, trireme: 0, quinquereme: 0 };
      let totalShips = 0;
      for (let i = 0; i < fleets.length; i++) {
        const f = fleets[i];
        const cnt = f.shipCount || 1;
        totalShips += cnt;
        if (f.shipClass && f.shipClass in byClass) {
          byClass[/** @type {'liburna' | 'trireme' | 'quinquereme'} */ (f.shipClass)] += cnt;
        }
      }
      const sig =
        'ships|' +
        fleets.map((f) => `${f.id}:${f.shipClass}:${f.shipCount}:${f.hp}:${f.state}`).join(',');

      const rows =
        fleets.length === 0
          ? `<div class="rt-empty">Keine Kriegsschiffe im Einsatz.</div>`
          : fleets
              .map((f) => {
                const clsLabel = SHIP_CLASSES[f.shipClass || 'trireme']?.label || 'Schiff';
                return `
                  <div class="rt-list-row">
                    <span class="rt-list-name">${esc(f.name)}</span>
                    <span class="rt-list-meta">${esc(clsLabel)} · ${f.hp}/${f.maxHp} LP · ${esc(formatUnitState(f))}</span>
                  </div>
                `;
              })
              .join('');

      return {
        sig,
        html: `
          <div class="rt-head">
            <span class="rt-kicker">CLASSIS ROMANA · FLOTTE</span>
            <strong>${totalShips} ${totalShips === 1 ? 'Kriegsschiff' : 'Kriegsschiffe'} (${fleets.length} ${fleets.length === 1 ? 'Verband' : 'Verbände'})</strong>
          </div>
          <div class="rt-kv-row"><span>Liburnen (schnell)</span><strong>${byClass.liburna}</strong></div>
          <div class="rt-kv-row"><span>Triremen (ausgewogen)</span><strong>${byClass.trireme}</strong></div>
          <div class="rt-kv-row"><span>Quinqueremen (schwer)</span><strong>${byClass.quinquereme}</strong></div>
          <div class="rt-divider"></div>
          <div class="rt-list">${rows}</div>
        `,
      };
    }

    if (key === 'ferries') {
      const pool = this._unitsModule
        ? this._unitsModule.getTransportPool('rome')
        : { total: 0, inUse: 0, available: 0 };
      const embarked = units.filter(
        (u) => u.alive && u.faction === 'rome' && (u.isEmbarked || u.embarkReadyAtTick > 0)
      );
      const buildingFerries = queue.filter((o) => o.kind === 'transport');
      const curTick = this._recruitmentModule ? this._recruitmentModule.getCurrentBaseTick() : 0;

      const sig = `ferries|${pool.total}:${pool.inUse}|${embarked.map((u) => u.id).join(',')}|${buildingFerries.length}`;

      const activeRows =
        embarked.length === 0
          ? `<div class="rt-empty">Derzeit keine Legion auf See eingeschifft.</div>`
          : embarked
              .map(
                (u) => `
              <div class="rt-list-row">
                <span class="rt-list-name">${esc(u.name)}</span>
                <span class="rt-list-meta">${esc(formatUnitState(u))}</span>
              </div>
            `
              )
              .join('');

      const buildLine =
        buildingFerries.length > 0
          ? `<div class="rt-kv-row"><span>In Werft (Bau)</span><strong>${buildingFerries.length} (nächste in ${(Math.max(0, buildingFerries[0].readyAtBaseTick - curTick) / TIME_CONFIG.BASE_TICKS_PER_DAY).toFixed(1).replace('.', ',')} T)</strong></div>`
          : '';

      return {
        sig,
        html: `
          <div class="rt-head">
            <span class="rt-kicker">TRANSPORTSCHIFFE · FÄHREN-POOL</span>
            <strong>${pool.available} Frei · ${pool.inUse} Im Einsatz (${pool.total} Gesamt)</strong>
          </div>
          <div class="rt-kv-row"><span>Bedarf je Legion</span><strong>1 Fähre</strong></div>
          <div class="rt-kv-row"><span>Einschiffung Hafen / Küste</span><strong>0,2 T / 1,2 T</strong></div>
          ${buildLine}
          <div class="rt-divider"></div>
          <div class="rt-list">${activeRows}</div>
          <div class="rt-foot">Klick öffnet Aushebung &amp; Werft am rechten Rand.</div>
        `,
      };
    }

    if (key === 'gold') {
      const treasury = politics ? Math.round(politics.treasury) : 0;
      const personalUnits = units.filter(
        (u) =>
          u.alive &&
          u.faction === 'rome' &&
          (u.type === 'legion' || u.type === 'fleet') &&
          u.allegiance === 'personal'
      );
      const dailyUpkeep = personalUnits.length * CURIA_CONFIG.PERSONAL_UNIT_DAILY_UPKEEP;
      const queuedGold = queue.reduce((sum, o) => sum + (o.costGold || 0), 0);
      const stats = rome?.stats;
      const sig = `gold|${treasury}|${dailyUpkeep}|${queuedGold}|${stats?.caravansDelivered ?? 0}:${stats?.piratesDefeated ?? 0}:${stats?.barbariansDefeated ?? 0}`;

      return {
        sig,
        html: `
          <div class="rt-head">
            <span class="rt-kicker">AERARIUM · KRIEGSKASSE</span>
            <strong>${treasury} Gold</strong>
          </div>
          <div class="rt-kv-row">
            <span>Täglicher Klientel-Unterhalt</span>
            <strong class="${dailyUpkeep > 0 ? 'rt-neg' : ''}">${dailyUpkeep > 0 ? `-${dailyUpkeep} / Tag` : '0 / Tag'}</strong>
          </div>
          <div class="rt-kv-row"><span>Gebunden in Bau-Aufträgen</span><strong>${queuedGold} Gold</strong></div>
          <div class="rt-divider"></div>
          <div class="rt-subhead">Einnahmequellen</div>
          <div class="rt-kv-row"><span>Getreide-Karawane in Ostia</span><strong class="rt-pos">+${CURIA_CONFIG.CARAVAN_TREASURY_REWARD} Gold</strong></div>
          <div class="rt-kv-row"><span>Piraten versenkt</span><strong class="rt-pos">+${CURIA_CONFIG.PIRATE_DEFEAT_TREASURY} Gold</strong></div>
          <div class="rt-kv-row"><span>Barbaren geschlagen</span><strong class="rt-pos">+${CURIA_CONFIG.BARBARIAN_DEFEAT_TREASURY} Gold</strong></div>
          <div class="rt-foot">Klick öffnet die Curia Iulia am rechten Rand.</div>
        `,
      };
    }

    // grain (+ Volksstimmung & Senat-Übersicht)
    const grain = rome ? Math.round(rome.grain) : 0;
    const people = rome ? Math.round(rome.people) : 0;
    const senate = rome ? Math.round(rome.senate) : 0;
    const seats = politics ? computeCuriaSeats(politics) : null;
    const daysLeft = Math.floor(grain / 2);
    const sig = `grain|${grain}|${people}|${senate}|${seats?.totalLoyal ?? 0}`;

    return {
      sig,
      html: `
        <div class="rt-head">
          <span class="rt-kicker">ANNONA · VERSORGUNG ROMS</span>
          <strong>${grain} / 200 Getreide</strong>
        </div>
        <div class="rt-kv-row"><span>Täglicher Verbrauch</span><strong class="rt-neg">-2 / Tag</strong></div>
        <div class="rt-kv-row"><span>Karawanen-Lieferung (Syrakus)</span><strong class="rt-pos">+35 Getreide</strong></div>
        <div class="rt-kv-row"><span>Vorrat reicht ca.</span><strong>${daysLeft} Spieltage</strong></div>
        <div class="rt-divider"></div>
        <div class="rt-kv-row"><span>Volkszufriedenheit (Plebs)</span><strong>${people} / 100</strong></div>
        <div class="rt-kv-row"><span>Senat (Curia Iulia)</span><strong>${seats ? `${seats.totalLoyal}/30 Sitze` : `${senate}/100`}</strong></div>
      `,
    };
  }
}
