// @ts-check

import { SHIP_CLASSES } from '../units/unitTypes.js';
import { TIME_CONFIG } from '../time/timeConfig.js';
import {
  CURIA_CONFIG,
  computeMilitaryUpkeep,
  computePeopleDailyDrift,
  ensureCuriaPolitics,
} from '../gameplay/politicsModule.js';
import {
  getRomeBuildingGoldIncome,
  getRomeGrainEconomy,
} from '../gameplay/buildingsModule.js';

/**
 * Escapet Text sicher für HTML-Ausgabe.
 * @param {string} str
 */
function esc(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Formatiert den Einheiten-Status lesbar auf Deutsch.
 * @param {import('../units/unitTypes.js').UnitEntity} unit
 */
function formatUnitStatus(unit) {
  if (unit.combatState === 'fighting') return 'Im Gefecht';
  if (unit.embarkReadyAtTick > 0) {
    return unit.embarkingAtPort ? 'Einschiffen (Hafen)' : 'Einschiffen (Küste)';
  }
  if (unit.isEmbarked) return 'Auf Fähre (See)';
  if (unit.state === 'intercepting') return 'Fängt ab';
  if (unit.state === 'patrolling') return 'Patrouilliert';
  if (unit.state === 'moving') return 'Marschiert';
  return 'Bereit';
}

/**
 * Detaillierte Hover-Tooltips für die 5 Badges oben links (Armeen, Schiffe, Fähren, Gold, Getreide).
 * Läuft strikt über DOM-Events & realDeltaTime (0 WebGL Draw-Calls, aktiv auch in Pause).
 */
export class TopbarTooltips {
  /**
   * @param {object} params
   * @param {HTMLElement} params.tooltipEl
   * @param {HTMLElement} params.badgesHost
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../units/unitsModule.js').UnitsModule | null} params.unitsModule
   * @param {import('../gameplay/campaignModule.js').CampaignModule | null} params.campaignModule
   */
  constructor({ tooltipEl, badgesHost, gameState, unitsModule, campaignModule }) {
    this._el = tooltipEl;
    this._badgesHost = badgesHost;
    this._gameState = gameState;
    this._unitsModule = unitsModule;
    this._campaignModule = campaignModule;

    /** @type {string | null} */
    this._activeKey = null;
    /** @type {HTMLElement | null} */
    this._anchorEl = null;
    this._lastRenderKey = '';

    this._bindEvents();
  }

  _bindEvents() {
    const badges = this._badgesHost.querySelectorAll('[data-tooltip-key]');
    badges.forEach((node) => {
      const btn = /** @type {HTMLElement} */ (node);
      const key = btn.getAttribute('data-tooltip-key');
      if (!key) return;

      btn.addEventListener('mouseenter', () => this.show(key, btn));
      btn.addEventListener('mouseleave', () => this.hide(key));
      btn.addEventListener('focus', () => this.show(key, btn));
      btn.addEventListener('blur', () => this.hide(key));
    });
  }

  /**
   * @param {string} key
   * @param {HTMLElement} anchorEl
   */
  show(key, anchorEl) {
    this._activeKey = key;
    this._anchorEl = anchorEl;
    this._lastRenderKey = '';
    this._el.hidden = false;
    this._render(true);
    this._position();
  }

  /**
   * @param {string} [key]
   */
  hide(key) {
    if (key && this._activeKey !== key) return;
    this._activeKey = null;
    this._anchorEl = null;
    this._lastRenderKey = '';
    this._el.hidden = true;
  }

  /**
   * Live-Update im realDeltaTime-Loop (aktualisiert nur bei geänderten Werten).
   */
  update() {
    if (!this._activeKey || this._el.hidden) return;
    this._render(false);
  }

  _position() {
    if (!this._anchorEl) return;
    const rect = this._anchorEl.getBoundingClientRect();
    const tipWidth = this._el.offsetWidth || 300;
    const viewportW = window.innerWidth;
    const left = Math.max(18, Math.min(rect.left, viewportW - tipWidth - 18));
    const top = Math.round(rect.bottom + 8);
    this._el.style.left = `${left}px`;
    this._el.style.top = `${top}px`;
  }

  /**
   * @param {boolean} force
   */
  _render(force) {
    if (!this._activeKey) return;
    const rome = this._gameState.factions.rome;
    if (!rome) return;

    const units = this._unitsModule ? this._unitsModule.getAllUnits() : [];
    const politics = ensureCuriaPolitics(rome);
    const pool = this._unitsModule
      ? this._unitsModule.getTransportPool('rome')
      : { total: 0, inUse: 0, available: 0 };
    const caravan = this._campaignModule ? this._campaignModule.getActiveCaravan() : null;

    const grainEco = getRomeGrainEconomy(this._gameState);
    const buildingGoldIncome = getRomeBuildingGoldIncome(this._gameState);
    const currentTick = this._gameState.getTimeSnapshot().ticks.base;
    let renderKey = `${this._activeKey}|${rome.grain}/${grainEco.maxGrain}|${grainEco.buildingProduction}/${grainEco.armyConsumption}/${grainEco.cityConsumption}|${buildingGoldIncome}|${rome.people}|${politics?.treasury ?? 0}|${politics?.stance ?? ''}|${politics?.victoryMomentumUntilTick ?? 0}|${this._activeKey === 'people' ? Math.floor(currentTick / TIME_CONFIG.BASE_TICKS_PER_DAY) : 0}|${pool.available}/${pool.inUse}/${pool.total}|${caravan ? caravan.state : 'none'}|`;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.alive || u.faction !== 'rome') continue;
      renderKey += `${u.id}:${u.hp}:${u.state}:${u.combatState}:${u.allegiance}:${u.shipClass}:${u.shipCount}:${u.isEmbarked ? 1 : 0}:${u.embarkReadyAtTick}|`;
    }

    if (!force && renderKey === this._lastRenderKey) return;
    this._lastRenderKey = renderKey;

    let html = '';
    if (this._activeKey === 'armies') {
      html = this._buildArmiesHtml(units);
    } else if (this._activeKey === 'ships') {
      html = this._buildShipsHtml(units);
    } else if (this._activeKey === 'ferries') {
      html = this._buildFerriesHtml(pool, rome);
    } else if (this._activeKey === 'gold') {
      html = this._buildGoldHtml(units, politics, rome, buildingGoldIncome);
    } else if (this._activeKey === 'grain') {
      html = this._buildGrainHtml(rome, caravan, grainEco);
    } else if (this._activeKey === 'people') {
      html = this._buildPeopleHtml(rome, politics);
    }

    this._el.innerHTML = html;
    this._position();
  }

  /**
   * @param {import('../units/unitTypes.js').UnitEntity[]} units
   */
  _buildArmiesHtml(units) {
    const armies = units.filter((u) => u.alive && u.faction === 'rome' && u.type === 'legion');
    const rows =
      armies.length === 0
        ? `<div class="tip-empty">Keine aktiven römischen Legionen im Feld.</div>`
        : armies
            .map((u) => {
              const mandate = u.allegiance === 'personal' ? 'Klientel-Armee' : 'Mandat: Senat';
              const mandateCls = u.allegiance === 'personal' ? 'is-personal' : 'is-senate';
              return `
                <div class="tip-unit-row">
                  <div class="tip-unit-head">
                    <strong>${esc(u.name)}</strong>
                    <span class="tip-pill ${mandateCls}">${mandate}</span>
                  </div>
                  <div class="tip-unit-meta">
                    <span>Status: <b>${esc(formatUnitStatus(u))}</b></span>
                    <span class="mono">${u.hp}/${u.maxHp} HP</span>
                  </div>
                </div>
              `;
            })
            .join('');

    return `
      <div class="tip-header">
        <strong>Aktive Armeen (${armies.length})</strong>
      </div>
      <div class="tip-list">${rows}</div>
      <div class="tip-footer">Klick öffnet Armee &amp; Rekrutierung</div>
    `;
  }

  /**
   * @param {import('../units/unitTypes.js').UnitEntity[]} units
   */
  _buildShipsHtml(units) {
    const fleets = units.filter((u) => u.alive && u.faction === 'rome' && u.type === 'fleet');
    let totalShips = 0;
    for (let i = 0; i < fleets.length; i++) {
      totalShips += fleets[i].shipCount || 1;
    }

    const rows =
      fleets.length === 0
        ? `<div class="tip-empty">Keine aktiven römischen Flottillen auf See.</div>`
        : fleets
            .map((u) => {
              const spec = SHIP_CLASSES[u.shipClass || 'trireme'];
              const count = u.shipCount || 1;
              const shipWord = count === 1 ? 'Schiff' : 'Schiffe';
              return `
                <div class="tip-unit-row">
                  <div class="tip-unit-head">
                    <strong>${esc(u.name)}</strong>
                    <span class="tip-pill is-sea">${esc(spec.label)} · ${count} ${shipWord}</span>
                  </div>
                  <div class="tip-unit-meta">
                    <span>Status: <b>${esc(formatUnitStatus(u))}</b></span>
                    <span class="mono">${u.hp}/${u.maxHp} HP</span>
                  </div>
                </div>
              `;
            })
            .join('');

    return `
      <div class="tip-header">
        <strong>Flottillen (${fleets.length}) · ${totalShips} ${totalShips === 1 ? 'Schiff' : 'Schiffe'}</strong>
      </div>
      <div class="tip-list">${rows}</div>
      <div class="tip-footer">Klick öffnet Armee &amp; Rekrutierung</div>
    `;
  }

  /**
   * @param {{ total: number, inUse: number, available: number }} pool
   * @param {any} rome
   */
  _buildFerriesHtml(pool, rome) {
    const queuedFerries = Array.isArray(rome.recruitmentQueue)
      ? rome.recruitmentQueue.filter((o) => o.kind === 'transport').length
      : 0;

    return `
      <div class="tip-header">
        <strong>Fähren-Pool: ${pool.available} / ${pool.total} frei</strong>
      </div>
      <div class="tip-kv-list">
        <div class="tip-kv"><span>Freie Fähren</span><strong class="mono is-good">${pool.available}</strong></div>
        <div class="tip-kv"><span>Aktuell im Einsatz</span><strong class="mono">${pool.inUse}</strong></div>
        <div class="tip-kv"><span>Gesamtbestand</span><strong class="mono">${pool.total}</strong></div>
        ${queuedFerries > 0 ? `<div class="tip-kv"><span>Im Bau (Werft)</span><strong class="mono is-gold">+${queuedFerries}</strong></div>` : ''}
      </div>
      <p class="tip-note">
        Jede Legion benötigt für Seeüberquerungen <strong>1 freie Fähre</strong>. Das Einschiffen an einem Seehafen erfolgt 6× schneller als an einer offenen Küste.
      </p>
      <div class="tip-footer">Klick öffnet Werft &amp; Fährenbau</div>
    `;
  }

  /**
   * @param {import('../units/unitTypes.js').UnitEntity[]} units
   * @param {any} politics
   * @param {any} rome
   * @param {number} buildingGoldIncome
   */
  _buildGoldHtml(units, politics, rome, buildingGoldIncome) {
    const treasury = politics ? Math.round(politics.treasury) : 0;
    const militaryUpkeep = computeMilitaryUpkeep(this._gameState, 'rome', units);
    const senateActive = !politics || politics.senateMode !== 'autocracy';
    const budgetCap = politics ? politics.militaryBudgetCap : CURIA_CONFIG.DEFAULT_MILITARY_BUDGET_CAP;
    const excessPenalty = senateActive ? Math.max(0, militaryUpkeep - budgetCap) : 0;
    const totalMilitaryCost = militaryUpkeep + excessPenalty;

    let occupiedNetGold = 0;
    let occupiedCount = 0;
    const citiesObj = this._gameState?.map?.cities;
    if (citiesObj && typeof citiesObj === 'object') {
      const cities = Array.isArray(citiesObj) ? citiesObj : Object.values(citiesObj);
      for (let i = 0; i < cities.length; i++) {
        const city = cities[i];
        if (!city || city.faction !== 'rome' || !city.occupied || city.razed) continue;
        occupiedCount += 1;
        const rawTax = city.taxIncomePerDay || 0;
        const effectiveTax =
          politics?.stance === 'optimates'
            ? Math.round(rawTax * CURIA_CONFIG.OPTIMATES_TAX_BONUS_MULT)
            : rawTax;
        occupiedNetGold += effectiveTax - (city.upkeepGoldPerDay || 0);
      }
    }

    const netDaily = buildingGoldIncome + occupiedNetGold - totalMilitaryCost;
    const netLabel =
      netDaily > 0 ? `+${netDaily} Gold/Tag` : netDaily < 0 ? `${netDaily} Gold/Tag` : '±0 Gold/Tag';
    const netCls = netDaily > 0 ? 'is-good' : netDaily < 0 ? 'is-danger' : 'is-neutral';

    return `
      <div class="tip-header">
        <strong>Kriegskasse · ${treasury} Gold</strong>
      </div>
      <div class="tip-kv-list">
        <div class="tip-kv">
          <span>Marktplätze (Macellum)</span>
          <strong class="mono ${buildingGoldIncome > 0 ? 'is-good' : 'is-neutral'}">+${buildingGoldIncome} / Tag</strong>
        </div>
        ${
          occupiedCount > 0
            ? `<div class="tip-kv">
                <span>Besetzte Provinzen (${occupiedCount})</span>
                <strong class="mono ${occupiedNetGold >= 0 ? 'is-good' : 'is-danger'}">${occupiedNetGold >= 0 ? `+${occupiedNetGold}` : occupiedNetGold} / Tag</strong>
              </div>`
            : ''
        }
        <div class="tip-kv">
          <span>Truppen- &amp; Klientel-Sold${excessPenalty > 0 ? ' (inkl. Straf-Sold)' : ''}</span>
          <strong class="mono ${totalMilitaryCost > 0 ? 'is-danger' : 'is-neutral'}">${totalMilitaryCost > 0 ? `-${totalMilitaryCost} / Tag` : '0 / Tag'}</strong>
        </div>
        <div class="tip-kv">
          <span>Gelegentliche Einnahmen</span>
          <strong class="mono is-gold">+${CURIA_CONFIG.CARAVAN_TREASURY_REWARD} Karawane · +${CURIA_CONFIG.PIRATE_DEFEAT_TREASURY}/${CURIA_CONFIG.BARBARIAN_DEFEAT_TREASURY} Siege</strong>
        </div>
        <div class="tip-kv tip-kv-total">
          <span>Tagesbilanz (Netto)</span>
          <strong class="mono ${netCls}">${netLabel}</strong>
        </div>
      </div>
      <p class="tip-note">
        Bisherige Lieferungen: ${rome.stats?.caravansDelivered ?? 0} · Siege: ${(rome.stats?.piratesDefeated ?? 0) + (rome.stats?.barbariansDefeated ?? 0)}.${buildingGoldIncome === 0 ? ' Marktplätze im Tab Bauen sichern laufende Goldeinnahmen.' : ''}
      </p>
      <div class="tip-footer">Klick öffnet Senat (Curia Iulia)</div>
    `;
  }

  /**
   * @param {any} rome
   * @param {import('../units/unitTypes.js').UnitEntity | null} caravan
   * @param {ReturnType<typeof getRomeGrainEconomy>} eco
   */
  _buildGrainHtml(rome, caravan, eco) {
    const grain = Math.round(rome.grain ?? 0);
    const people = Math.round(rome.people ?? 0);
    const netDaily = eco.netPerDay;
    const netText = netDaily > 0 ? `+${netDaily} / Tag` : `${netDaily} / Tag`;
    const netCls = netDaily >= 0 ? 'is-good' : 'is-danger';
    const caravanStatus = caravan && caravan.alive
      ? `Unterwegs nach Ostia (+35 bei Ankunft)`
      : `Wartet auf Abfahrt in Syrakus (+35)`;
    const moodEffect =
      grain === 0
        ? 'Hungersnot in Rom! Starke Unruhe beim Volk.'
        : netDaily < 0
          ? 'Truppen verbrauchen mehr als Rom produziert — Landgüter im Tab Bauen erhöhen den Ertrag.'
          : grain < 35
            ? 'Knappe Vorräte — Unzufriedenheit droht.'
            : 'Stabile Versorgung — das Volk bleibt ruhig.';

    return `
      <div class="tip-header">
        <strong>Kornspeicher · ${grain} / ${eco.maxGrain}</strong>
      </div>
      <div class="tip-kv-list">
        <div class="tip-kv"><span>Eigenproduktion (Rom)</span><strong class="mono is-good">+${eco.baseProduction} / Tag</strong></div>
        <div class="tip-kv"><span>Landgüter (Villa Rustica)</span><strong class="mono ${eco.buildingProduction > 0 ? 'is-good' : 'is-neutral'}">+${eco.buildingProduction} / Tag</strong></div>
        <div class="tip-kv"><span>Grundverbrauch (Rom)</span><strong class="mono is-danger">-${eco.baseConsumption} / Tag</strong></div>
        <div class="tip-kv"><span>Truppen-Versorgung</span><strong class="mono ${eco.armyConsumption > 0 ? 'is-danger' : 'is-neutral'}">${eco.armyConsumption > 0 ? `-${eco.armyConsumption} / Tag` : '0 / Tag'}</strong></div>
        ${eco.cityConsumption > 0 ? `<div class="tip-kv"><span>Besetzte Provinzen</span><strong class="mono is-danger">-${eco.cityConsumption} / Tag</strong></div>` : ''}
        <div class="tip-kv tip-kv-total"><span>Tagesbilanz (ohne Karawane)</span><strong class="mono ${netCls}">${netText}</strong></div>
        <div class="tip-kv"><span>See-Karawane (Syrakus–Ostia)</span><strong class="is-good">+35</strong></div>
        <div class="tip-kv"><span>Volkszufriedenheit</span><strong class="mono">${people} / 100</strong></div>
      </div>
      <p class="tip-note">${esc(caravanStatus)}. ${esc(moodEffect)}</p>
    `;
  }

  /**
   * HOI4-Stil Hover-Tooltip für Volkszufriedenheit inkl. Live-Tagesrate und Faktoren-Aufschlüsselung.
   * @param {any} rome
   * @param {any} politics
   */
  _buildPeopleHtml(rome, politics) {
    const peopleVal = Number.isFinite(rome.people) ? rome.people : 0;
    const driftInfo = computePeopleDailyDrift(this._gameState, 'rome');
    const total = driftInfo.totalDrift;
    const bd = driftInfo.breakdown;

    const fmtComma = (num, digits) => num.toFixed(digits).replace('.', ',');
    const fmtSignedPct = (num) => {
      if (num > 0) return `+${fmtComma(num, 2)} %`;
      if (num < 0) return `−${fmtComma(Math.abs(num), 2)} %`;
      return '0,00 %';
    };
    const toneClass = (num) => (num > 0.005 ? 'is-good' : num < -0.005 ? 'is-danger' : 'is-neutral');

    const totalRateText = `${fmtSignedPct(total)} / Tag`;
    const totalCls = total > 0.02 ? 'is-good' : total < -0.02 ? 'is-danger' : 'is-neutral';

    const stanceLabel =
      politics?.stance === 'populares'
        ? 'Politische Ausrichtung (Populares)'
        : 'Politische Ausrichtung';

    const currentTick = this._gameState.getTimeSnapshot().ticks.base;
    const momentumTicksLeft = Math.max(0, (politics?.victoryMomentumUntilTick || 0) - currentTick);
    const momentumDaysLeft =
      momentumTicksLeft > 0 ? Math.ceil(momentumTicksLeft / TIME_CONFIG.BASE_TICKS_PER_DAY) : 0;
    const momentumLabel =
      momentumDaysLeft > 0
        ? `Sieges-Momentum (${momentumDaysLeft} ${momentumDaysLeft === 1 ? 'Tag' : 'Tage'})`
        : 'Sieges-Momentum';

    let statusNote =
      'Stabile Stimmung in Rom. Volle Kornspeicher, Siege und die Populares-Ausrichtung stärken den Tages-Trend.';
    let noteCls = '';
    if (peopleVal < 25) {
      statusNote =
        'Warnung: Unter 25 % droht die Schwellenwert-Krise „Unruhe im Volk“!';
      noteCls = 'is-danger';
    } else if (peopleVal >= 75) {
      statusNote = 'Hohe Zufriedenheit — das Volk steht geschlossen hinter der Republik.';
    }

    return `
      <div class="tip-header">
        <strong>Volkszufriedenheit: ${fmtComma(peopleVal, 1)} %</strong>
        <span class="mono tip-drift-rate ${totalCls}">${totalRateText}</span>
      </div>
      <div class="tip-kv-list">
        <div class="tip-kv">
          <span>Verwaltung (Basis)</span>
          <strong class="mono ${toneClass(bd.base)}">${fmtSignedPct(bd.base)}</strong>
        </div>
        <div class="tip-kv">
          <span>Getreideversorgung</span>
          <strong class="mono ${toneClass(bd.grain)}">${fmtSignedPct(bd.grain)}</strong>
        </div>
        <div class="tip-kv ${bd.stance > 0 ? 'is-highlight' : ''}">
          <span>${esc(stanceLabel)}</span>
          <strong class="mono ${toneClass(bd.stance)}">${fmtSignedPct(bd.stance)}</strong>
        </div>
        <div class="tip-kv">
          <span>Steuern &amp; Besatzung</span>
          <strong class="mono ${toneClass(bd.taxesAndOccupation)}">${fmtSignedPct(bd.taxesAndOccupation)}</strong>
        </div>
        <div class="tip-kv">
          <span>Kriegsmüdigkeit</span>
          <strong class="mono ${toneClass(bd.warWeariness)}">${fmtSignedPct(bd.warWeariness)}</strong>
        </div>
        <div class="tip-kv ${bd.victoryMomentum > 0 ? 'is-highlight' : ''}">
          <span>${esc(momentumLabel)}</span>
          <strong class="mono ${toneClass(bd.victoryMomentum)}">${fmtSignedPct(bd.victoryMomentum)}</strong>
        </div>
      </div>
      <p class="tip-note ${noteCls}">${esc(statusNote)}</p>
      <div class="tip-footer">Klick öffnet Senat (Curia Iulia)</div>
    `;
  }
}
