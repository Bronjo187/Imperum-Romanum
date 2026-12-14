// @ts-check

import { isTileInPatrolZone } from '../units/patrolZone.js';
import {
  CURIA_CONFIG,
  ensureCuriaPolitics,
  isSenateSupplyBlockaded,
  syncSenateFromCuria,
} from './politicsModule.js';

/**
 * Zentrale Konfiguration des Vertical-Slice-Spielkreislaufs (Schritt 5A).
 * Alle Cooldowns und Intervalle sind strikt Integer-Basis-Ticks (0.1s Spielzeit; 10 = 1 Tag).
 */
export const CAMPAIGN_CONFIG = Object.freeze({
  // Fraktions-Grenzen
  GRAIN_MIN: 0,
  GRAIN_MAX: 200,
  POLITICAL_MIN: 0,
  POLITICAL_MAX: 100,

  // Tages-Tick-Verbrauch & Heilung
  DAILY_GRAIN_CONSUMPTION: 2,
  STARVATION_PEOPLE_PENALTY: 2,
  DAILY_ROME_HEAL_HP: 5,

  // Getreide-Karawane (Syrakus -> Ostia)
  CARAVAN_DELIVER_GRAIN: 35,
  CARAVAN_DELIVER_PEOPLE: 3,
  CARAVAN_LOST_PEOPLE_PENALTY: 10,
  CARAVAN_RESPAWN_TICKS: 120,
  CARAVAN_LOST_RESPAWN_TICKS: 150,
  CARAVAN_ARRIVAL_DIST_SQ: 1.5 * 1.5,

  // Piraten-Korsaren (Piratenbucht)
  PIRATE_REPATH_TICKS: 20,
  PIRATE_DEFEAT_PEOPLE: 4,
  PIRATE_DEFEAT_SENATE: 3,
  PIRATE_RESPAWN_TICKS: 250,

  // Barbaren-Kriegstrupp (Norditalien / Alpen-Pässe)
  BARBARIAN_ADVANCE_START_TICK: 150, // Tag 15
  BARBARIAN_REPATH_TICKS: 30,
  BARBARIAN_DEFEAT_SENATE: 10,
  BARBARIAN_RESPAWN_TICKS: 350,

  // Römische Einheiten-Verluste & konfigurierbare Respawn-Zeit (vorerst 0 Ticks zum Testen)
  ROMAN_FLEET_RESPAWN_TICKS: 0,
  ROMAN_LEGION_RESPAWN_TICKS: 0,
  ROMAN_UNIT_LOST_SENATE_PENALTY: 8,
  ROMAN_UNIT_LOST_PEOPLE_PENALTY: 6,

  // Karthago-Patrouillen & Belohnungen
  CARTHAGE_REPATH_TICKS: 35,
  CARTHAGE_DEFEAT_TREASURY: 45,

  // Flottillen-Abfang, manuelle Verfolgung & Kampf
  INTERCEPT_REPATH_TICKS: 15,
  PURSUIT_REPATH_TICKS: 10,
  INTERCEPT_PURSUIT_BUFFER: 3,
  COMBAT_RANGE: 1.6,
  COMBAT_RANGE_SQ: 1.6 * 1.6,
  COMBAT_INTERVAL_TICKS: 5,
});

export const ROMAN_FLEET_RESPAWN_TICKS = CAMPAIGN_CONFIG.ROMAN_FLEET_RESPAWN_TICKS;
export const ROMAN_LEGION_RESPAWN_TICKS = CAMPAIGN_CONFIG.ROMAN_LEGION_RESPAWN_TICKS;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Prüft Feindseligkeit zwischen zwei Fraktionen.
 * @param {string} fa
 * @param {string} fb
 */
function areHostile(fa, fb) {
  if (fa === fb) return false;
  return (
    (fa === 'rome' && (fb === 'pirates' || fb === 'barbarians' || fb === 'carthage')) ||
    (fb === 'rome' && (fa === 'pirates' || fa === 'barbarians' || fa === 'carthage'))
  );
}

/**
 * Berechnet den effektiven Basis-Angriff (Flottillen skalieren dezent mit shipCount;
 * römische Einheiten berücksichtigen Senatsblockade vs. Klientel-Armee & Kasse).
 * @param {import('../units/unitTypes.js').UnitEntity} unit
 * @param {any} [faction]
 */
export function getEffectiveAttack(unit, faction = null) {
  if (unit.attack <= 0) return 0;
  let atk = unit.attack;
  if (unit.type === 'fleet') {
    const count = unit.shipCount > 1 ? unit.shipCount : 1;
    atk = unit.attack * (1 + 0.25 * (count - 1));
  }

  if (unit.faction === 'rome' && faction) {
    const politics = ensureCuriaPolitics(faction);
    if (unit.allegiance === 'personal') {
      if (politics && politics.treasury <= 0) {
        atk *= CURIA_CONFIG.TREASURY_EMPTY_ATTACK_MULT;
      }
    } else if (isSenateSupplyBlockaded(faction)) {
      atk *= CURIA_CONFIG.SENATE_BLOCKADE_ATTACK_MULT;
    }
  }

  return atk;
}

/**
 * Prüft O(1) per kleinem Integer-Quadrat, ob (col, row) innerhalb der Patrouillenzone
 * oder des Verfolgungspuffers (buffer Tiles) liegt.
 * @param {import('../units/unitTypes.js').UnitEntity} fleet
 * @param {number} col
 * @param {number} row
 * @param {number} buffer
 */
function isNearPatrolZone(fleet, col, row, buffer) {
  if (!fleet.patrolZone || !fleet.patrolZone.tileKeys) return false;
  const keys = fleet.patrolZone.tileKeys;
  if (keys.has(`${col},${row}`)) return true;

  for (let dr = -buffer; dr <= buffer; dr++) {
    for (let dc = -buffer; dc <= buffer; dc++) {
      if (dc * dc + dr * dr <= buffer * buffer) {
        if (keys.has(`${col + dc},${row + dr}`)) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Vertical-Slice-Spielkreislauf (Schritt 5A: reine 2D-Logik, 100% deterministisch):
 * - Getreide-Karawane (Syrakus -> Ostia) + Grundverbrauch & Hunger-Strafe
 * - Piraten-Korsaren (jagen Karawanen) + Flottillen-Abfang aus Patrouillenzone
 * - Barbaren-Kriegstrupp (Nordgrenze, rückt ab Tag 15 vor) + Landkampf
 * - Simultane Kampfticks alle 5 Basis-Ticks per Mulberry32-PRNG
 * - Alle Cooldowns & Respawns strikt als Integer-Ziel-Ticks (readyAtBaseTick)
 */
export class CampaignModule {
  /**
   * @param {object} params
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {import('../map/mapGrid.js').MapGrid} params.mapGrid
   * @param {import('../units/unitsModule.js').UnitsModule} params.unitsModule
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   * @param {import('../core/prng.js').SeededPRNG} params.prng
   * @param {boolean} [params.spawnCaravan=true]
   * @param {boolean} [params.spawnPirate=true]
   * @param {boolean} [params.spawnBarbarian=true]
   * @param {boolean} [params.spawnCarthage=true]
   */
  constructor({
    gameState,
    mapGrid,
    unitsModule,
    eventBus,
    prng,
    spawnCaravan = true,
    spawnPirate = true,
    spawnBarbarian = true,
    spawnCarthage = true,
  }) {
    this._gameState = gameState;
    this._mapGrid = mapGrid;
    this._unitsModule = unitsModule;
    this._eventBus = eventBus;
    this._prng = prng;
    /** @type {import('../fog/fogOfWar.js').FogOfWarModule | null} */
    this._fogOfWar = null;

    this._currentBaseTick = 0;

    // Integer-Ziel-Ticks für Respawns (-1 = kein Respawn geplant)
    this.respawns = {
      caravanReadyAtTick: -1,
      pirateReadyAtTick: -1,
      barbarianReadyAtTick: -1,
      /** @type {Array<{ readyAtTick: number, spec: { id: number, name: string, faction: string, allegiance: 'senate' | 'personal', type: 'legion' | 'fleet', shipClass: any, shipCount: number } }>} */
      romanQueue: [],
    };

    // Aktive Akteurs-IDs (O(1) Zugriff ohne Array-Suchen)
    /** @type {number | null} */
    this._activeCaravanId = null;
    /** @type {number | null} */
    this._activePirateId = null;
    /** @type {number | null} */
    this._activeBarbarianId = null;
    /**
     * Patrouillen-Definitionen karthagischer Land- & See-Einheiten (Zero-GC im Basis-Tick).
     * @type {Array<{ unitId: number, pointA: { col: number, row: number }, pointB: { col: number, row: number }, headingToB: boolean }>}
     */
    this._carthagePatrols = [];

    // Vorallokierte Scratch-Arrays für Kampf-Auswertung (zero-GC im Basis-Tick!)
    /** @type {number[]} */
    this._defeatedIds = [];

    this._bindEvents();

    // Initiale Vertical-Slice- & Karthago-Akteure spawnen
    if (spawnCaravan) this.spawnCaravan();
    if (spawnPirate) this.spawnPirate();
    if (spawnBarbarian) this.spawnBarbarian();
    if (spawnCarthage) this.spawnCarthageForces();
  }

  /**
   * Verknüpft das FogOfWar-Modul für Sichtbarkeitsprüfung bei manueller Verfolgung.
   * @param {import('../fog/fogOfWar.js').FogOfWarModule | null} fogOfWar
   */
  setFogOfWar(fogOfWar) {
    this._fogOfWar = fogOfWar;
  }

  _bindEvents() {
    this._eventBus.on('time:baseTick', (payload) => {
      const tick = payload && typeof payload.tick === 'number' ? payload.tick : this._currentBaseTick + 1;
      this._onBaseTick(tick);
    });

    this._eventBus.on('time:dayTick', () => {
      this._onDayTick();
    });

    this._eventBus.on('politics:autocracyProclaimed', () => {
      this.spawnAutocracyCounterattack();
    });
  }

  /**
   * Löst nach Ausrufung des Prinzipats (ABOLISH_SENATE_AUTHORITY) sofort einen
   * starken republikanischen Gegenangriff aus dem Norden Richtung Rom aus.
   */
  spawnAutocracyCounterattack() {
    const camp = this._mapGrid.getPoi('barbarianCamp');
    const romePoi = this._mapGrid.getPoi('rome');
    if (!camp) return null;

    const rebel = this._unitsModule.spawnUnit({
      name: 'Republikanische Gegenarmee',
      faction: 'barbarians',
      type: 'barbarian',
      col: camp.col,
      row: camp.row,
    });
    rebel.maxHp = 150;
    rebel.hp = 150;
    rebel.attack = 18;
    rebel.nextRepathAtTick = this._currentBaseTick;

    if (this._activeBarbarianId === null) {
      this._activeBarbarianId = rebel.id;
    }

    if (romePoi) {
      this._unitsModule.issueMoveOrder(rebel.id, romePoi.col, romePoi.row);
    }

    this._gameState.pushLog(
      'system',
      'Republikanischer Gegenangriff!',
      'Senatstreue Rebellen marschieren aus dem Norden auf Rom!'
    );
    this._eventBus.emit('campaign:autocracyCounterattack', { unitId: rebel.id, name: rebel.name });
    return rebel;
  }

  /** @returns {import('../units/unitTypes.js').UnitEntity | null} */
  getActiveCaravan() {
    return this._activeCaravanId !== null ? this._unitsModule.getUnitById(this._activeCaravanId) : null;
  }

  /** @returns {import('../units/unitTypes.js').UnitEntity | null} */
  getActivePirate() {
    return this._activePirateId !== null ? this._unitsModule.getUnitById(this._activePirateId) : null;
  }

  /** @returns {import('../units/unitTypes.js').UnitEntity | null} */
  getActiveBarbarian() {
    return this._activeBarbarianId !== null ? this._unitsModule.getUnitById(this._activeBarbarianId) : null;
  }

  /**
   * Spawnt eine römische Getreide-Karawane in Syrakus und plant automatisch die A*-Route nach Ostia.
   */
  spawnCaravan() {
    const syracuse = this._mapGrid.getPoi('syracusePort');
    const ostia = this._mapGrid.getPoi('ostiaPort');
    if (!syracuse || !ostia) return null;

    const unit = this._unitsModule.spawnUnit({
      name: 'Getreide-Karawane',
      faction: 'rome',
      type: 'caravan',
      col: syracuse.col,
      row: syracuse.row,
    });
    this._activeCaravanId = unit.id;
    this.respawns.caravanReadyAtTick = -1;

    this._unitsModule.issueMoveOrder(unit.id, ostia.col, ostia.row);
    return unit;
  }

  /**
   * Spawnt Piraten-Korsaren an der Piratenbucht.
   */
  spawnPirate() {
    const cove = this._mapGrid.getPoi('pirateCove');
    if (!cove) return null;

    const unit = this._unitsModule.spawnUnit({
      name: 'Piraten-Korsaren',
      faction: 'pirates',
      type: 'pirate',
      col: cove.col,
      row: cove.row,
    });
    this._activePirateId = unit.id;
    this.respawns.pirateReadyAtTick = -1;
    unit.nextRepathAtTick = this._currentBaseTick;
    return unit;
  }

  /**
   * Spawnt den Barbaren-Kriegstrupp am Norditalien-Lager nahe der Alpen-Pässe.
   */
  spawnBarbarian() {
    const camp = this._mapGrid.getPoi('barbarianCamp');
    if (!camp) return null;

    const unit = this._unitsModule.spawnUnit({
      name: 'Barbaren-Kriegstrupp',
      faction: 'barbarians',
      type: 'barbarian',
      col: camp.col,
      row: camp.row,
    });
    this._activeBarbarianId = unit.id;
    this.respawns.barbarianReadyAtTick = -1;
    unit.nextRepathAtTick = Math.max(
      this._currentBaseTick,
      CAMPAIGN_CONFIG.BARBARIAN_ADVANCE_START_TICK
    );
    return unit;
  }

  /**
   * Spawnt stationierte & patrouillierende karthagische Streitkräfte auf geprüften
   * nordafrikanischen Stadt-, Lager- und Seehafen-Koordinaten (Karthago, Kap Bon, Kothon).
   */
  spawnCarthageForces() {
    if (typeof this._mapGrid.getCity !== 'function' || typeof this._mapGrid.getPort !== 'function') {
      return [];
    }

    const carthage = this._mapGrid.getCity('carthage');
    const utica = this._mapGrid.getCity('utica');
    const capBonCamp = this._mapGrid.getCity('capBonCamp');
    const numidianCamp = this._mapGrid.getCity('numidianCamp');
    const kothon = this._mapGrid.getPort('kothon');
    const uticaPort = this._mapGrid.getPort('uticaPort');

    /** @type {import('../units/unitTypes.js').UnitEntity[]} */
    const spawned = [];

    if (carthage) {
      const garrison = this._unitsModule.spawnUnit({
        name: 'Punische Hauptarmee',
        faction: 'carthage',
        type: 'carthageArmy',
        col: carthage.col,
        row: carthage.row,
      });
      garrison.nextRepathAtTick = this._currentBaseTick + 20;
      spawned.push(garrison);
      if (utica) {
        this._carthagePatrols.push({
          unitId: garrison.id,
          pointA: { col: carthage.col, row: carthage.row },
          pointB: { col: utica.col, row: utica.row },
          headingToB: true,
        });
      }
    }

    if (capBonCamp) {
      const campForce = this._unitsModule.spawnUnit({
        name: 'Feldheer Kap Bon',
        faction: 'carthage',
        type: 'carthageArmy',
        col: capBonCamp.col,
        row: capBonCamp.row,
      });
      campForce.nextRepathAtTick = this._currentBaseTick + 35;
      spawned.push(campForce);
      if (numidianCamp) {
        this._carthagePatrols.push({
          unitId: campForce.id,
          pointA: { col: capBonCamp.col, row: capBonCamp.row },
          pointB: { col: numidianCamp.col, row: numidianCamp.row },
          headingToB: true,
        });
      }
    }

    if (kothon) {
      const punicFleet = this._unitsModule.spawnUnit({
        name: 'Kothon-Kriegsflotte',
        faction: 'carthage',
        type: 'carthageFleet',
        shipClass: 'quinquereme',
        shipCount: 2,
        col: kothon.col,
        row: kothon.row,
      });
      punicFleet.nextRepathAtTick = this._currentBaseTick + 15;
      spawned.push(punicFleet);
      if (uticaPort) {
        this._carthagePatrols.push({
          unitId: punicFleet.id,
          pointA: { col: kothon.col, row: kothon.row },
          pointB: { col: uticaPort.col, row: uticaPort.row },
          headingToB: true,
        });
      }
    }

    return spawned;
  }

  /**
   * Liefert alle lebenden Einheiten der Fraktion 'carthage'.
   */
  getCarthageUnits() {
    const all = this._unitsModule.getAllUnits();
    /** @type {import('../units/unitTypes.js').UnitEntity[]} */
    const result = [];
    for (let i = 0; i < all.length; i++) {
      const u = all[i];
      if (u.alive && u.faction === 'carthage') result.push(u);
    }
    return result;
  }

  /**
   * Deterministische Patrouillen-KI für karthagische Land- & See-Einheiten im Golf von Tunis & Hinterland.
   * Nutzt strikt Integer-Ziel-Ticks (nextRepathAtTick) und vermeidet Allokationen im Basis-Tick.
   * @param {number} tick
   */
  _updateCarthageAI(tick) {
    for (let i = 0; i < this._carthagePatrols.length; i++) {
      const entry = this._carthagePatrols[i];
      const unit = this._unitsModule.getUnitById(entry.unitId);
      if (!unit || !unit.alive) continue;
      if (unit.combatState === 'fighting') continue;
      if (tick < unit.nextRepathAtTick) continue;

      if (unit.state === 'idle') {
        const target = entry.headingToB ? entry.pointB : entry.pointA;
        if (unit.currentTile.col === target.col && unit.currentTile.row === target.row) {
          entry.headingToB = !entry.headingToB;
        }
        const nextTarget = entry.headingToB ? entry.pointB : entry.pointA;
        this._unitsModule.issueMoveOrder(unit.id, nextTarget.col, nextTarget.row);
        entry.headingToB = !entry.headingToB;
        unit.nextRepathAtTick = tick + CAMPAIGN_CONFIG.CARTHAGE_REPATH_TICKS;
      } else {
        unit.nextRepathAtTick = tick + CAMPAIGN_CONFIG.CARTHAGE_REPATH_TICKS;
      }
    }
  }

  /**
   * Basis-Tick des Spielkreislaufs (läuft NACH UnitsModule, VOR FogOfWarModule).
   * Strikt zero-GC in stabiler ID-Reihenfolge.
   * @param {number} tick
   */
  _onBaseTick(tick) {
    this._currentBaseTick = tick;

    // 1) Geplante Respawns über Integer-Ziel-Ticks ausführen
    this._processRespawns(tick);

    // 2) Karawanen-Ankunft an Ostia prüfen
    this._checkCaravanDelivery(tick);

    // 3) Flottillen-Abfang aus Patrouillenzonen (nutzt isTileInPatrolZone)
    this._updateFleetInterceptions(tick);

    // 4) Piraten-, Barbaren- & Karthago-KI (gestaffelt per Integer-Repath-Cooldown)
    this._updatePirateAI(tick);
    this._updateBarbarianAI(tick);
    this._updateCarthageAI(tick);

    // 5) Land- & Seekampf (simultan alle 5 Basis-Ticks, deterministisch via Mulberry32)
    this._updateCombat(tick);
  }

  /**
   * Tages-Tick: Grundverbrauch Getreide, Hunger-Malus bei grain === 0,
   * Klientel-Unterhalt aus Treasury, Populares-Kopplung & Senatsblockade bei HP-Regeneration.
   */
  _onDayTick() {
    const rome = this._gameState.factions.rome;
    if (!rome) return;
    const politics = ensureCuriaPolitics(rome);

    rome.grain = clamp(
      rome.grain - CAMPAIGN_CONFIG.DAILY_GRAIN_CONSUMPTION,
      CAMPAIGN_CONFIG.GRAIN_MIN,
      CAMPAIGN_CONFIG.GRAIN_MAX
    );

    let curiaChanged = false;

    if (rome.grain === 0) {
      rome.people = clamp(
        rome.people - CAMPAIGN_CONFIG.STARVATION_PEOPLE_PENALTY,
        CAMPAIGN_CONFIG.POLITICAL_MIN,
        CAMPAIGN_CONFIG.POLITICAL_MAX
      );
      if (politics) {
        politics.factions.populares = clamp(politics.factions.populares - 5, 0, 100);
        curiaChanged = true;
      }
    } else if (rome.grain > 80 && politics) {
      const nextPop = clamp(politics.factions.populares + 1, 0, 100);
      if (nextPop !== politics.factions.populares) {
        politics.factions.populares = nextPop;
        curiaChanged = true;
      }
    }

    const units = this._unitsModule.getAllUnits();
    let personalCount = 0;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (u.faction === 'rome' && u.alive && u.allegiance === 'personal') {
        personalCount += 1;
      }
    }

    if (politics && personalCount > 0) {
      const upkeep = personalCount * CURIA_CONFIG.PERSONAL_UNIT_DAILY_UPKEEP;
      politics.treasury = Math.max(0, politics.treasury - upkeep);
      curiaChanged = true;
    }

    if (curiaChanged) {
      syncSenateFromCuria(rome);
    }

    const blockaded = isSenateSupplyBlockaded(rome);

    // Überlebende römische Einheiten regenerieren außerhalb von Gefechten +5 HP/Tag:
    // Bei Senatsblockade (loyalSeats < 16 & republic) regenerieren 'senate'-Truppen NICHT;
    // 'personal'-Klientel-Truppen regenerieren unabhängig vom Senat weiter.
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (u.faction === 'rome' && u.alive && u.combatState === 'none' && u.hp < u.maxHp) {
        if (u.allegiance === 'personal' || !blockaded) {
          u.hp = Math.min(u.maxHp, u.hp + CAMPAIGN_CONFIG.DAILY_ROME_HEAL_HP);
        }
      }
    }
  }

  /** @param {number} tick */
  _processRespawns(tick) {
    if (this.respawns.caravanReadyAtTick >= 0 && tick >= this.respawns.caravanReadyAtTick) {
      this.spawnCaravan();
    }
    if (this.respawns.pirateReadyAtTick >= 0 && tick >= this.respawns.pirateReadyAtTick) {
      this.spawnPirate();
    }
    if (this.respawns.barbarianReadyAtTick >= 0 && tick >= this.respawns.barbarianReadyAtTick) {
      this.spawnBarbarian();
    }

    const romanQueue = this.respawns.romanQueue;
    for (let i = romanQueue.length - 1; i >= 0; i--) {
      const entry = romanQueue[i];
      if (tick >= entry.readyAtTick) {
        romanQueue.splice(i, 1);
        this._spawnRomanReplacement(entry.spec);
      }
    }
  }

  /**
   * Stellt eine versenkte/besiegte römische Einheit (Flottille oder Legion) mit vollen HP,
   * identischem Schiffstyp/shipCount/allegiance und prevPos === currPos an ihrem Start-POI bei Rom wieder her.
   * @param {{ id: number, name: string, faction: string, allegiance?: 'senate' | 'personal', type: 'legion' | 'fleet', shipClass: any, shipCount: number }} spec
   */
  _spawnRomanReplacement(spec) {
    const poiId = spec.type === 'fleet' ? 'ostiaPort' : 'rome';
    const poi = this._mapGrid.getPoi(poiId);
    if (!poi) return null;

    return this._unitsModule.spawnUnit({
      id: spec.id,
      name: spec.name,
      faction: spec.faction,
      allegiance: spec.allegiance || 'senate',
      type: spec.type,
      shipClass: spec.type === 'fleet' ? spec.shipClass : undefined,
      shipCount: spec.type === 'fleet' ? spec.shipCount : undefined,
      col: poi.col,
      row: poi.row,
    });
  }

  /** @param {number} tick */
  _checkCaravanDelivery(tick) {
    const caravan = this.getActiveCaravan();
    if (!caravan || !caravan.alive) return;

    const ostia = this._mapGrid.getPoi('ostiaPort');
    if (!ostia) return;

    const dx = caravan.currPos.x - ostia.col;
    const dy = caravan.currPos.y - ostia.row;
    const arrived =
      (caravan.currentTile.col === ostia.col && caravan.currentTile.row === ostia.row) ||
      dx * dx + dy * dy <= CAMPAIGN_CONFIG.CARAVAN_ARRIVAL_DIST_SQ;

    if (!arrived) return;

    const rome = this._gameState.factions.rome;
    rome.grain = clamp(
      rome.grain + CAMPAIGN_CONFIG.CARAVAN_DELIVER_GRAIN,
      CAMPAIGN_CONFIG.GRAIN_MIN,
      CAMPAIGN_CONFIG.GRAIN_MAX
    );
    rome.people = clamp(
      rome.people + CAMPAIGN_CONFIG.CARAVAN_DELIVER_PEOPLE,
      CAMPAIGN_CONFIG.POLITICAL_MIN,
      CAMPAIGN_CONFIG.POLITICAL_MAX
    );
    rome.stats.caravansDelivered += 1;

    const politics = ensureCuriaPolitics(rome);
    if (politics) {
      politics.treasury += CURIA_CONFIG.CARAVAN_TREASURY_REWARD;
      politics.factions.populares = clamp(politics.factions.populares + 4, 0, 100);
      syncSenateFromCuria(rome);
    }

    this._activeCaravanId = null;
    this._unitsModule.removeUnit(caravan.id);
    this.respawns.caravanReadyAtTick = tick + CAMPAIGN_CONFIG.CARAVAN_RESPAWN_TICKS;

    this._gameState.pushLog('system', 'Getreide geliefert', `+${CAMPAIGN_CONFIG.CARAVAN_DELIVER_GRAIN} Getreide in Ostia`);
    this._eventBus.emit('campaign:caravanDelivered', { tick, grain: rome.grain });
  }

  /**
   * Behandelt sowohl automatisches Flottillen-Abfangen aus Patrouillenzonen als auch
   * manuelle Verfolgung per ATTACK_UNIT (Land & See, 10-Tick-Repath, Abbruch bei Nebelverlust).
   * @param {number} tick
   */
  _updateFleetInterceptions(tick) {
    const units = this._unitsModule.getAllUnits();
    const count = units.length;
    const devFogDisabled = Boolean(this._gameState.dev && this._gameState.dev.fogDisabled);

    for (let i = 0; i < count; i++) {
      const unit = units[i];
      if (unit.faction !== 'rome' || !unit.alive) continue;

      // 1) Manuelle Verfolgung (ATTACK_UNIT -> state === 'intercepting' ohne patrolZone, Land & See)
      if (unit.state === 'intercepting' && !unit.patrolZone) {
        const target =
          unit.interceptTargetId !== null
            ? this._unitsModule.getUnitById(unit.interceptTargetId)
            : null;

        // Ziel besiegt oder verschwunden -> sauber auf 'idle'
        if (!target || !target.alive) {
          unit.interceptTargetId = null;
          unit.path.length = 0;
          unit.pathIndex = 0;
          unit.state = 'idle';
          continue;
        }

        // Ziel im Kriegsnebel verschwunden (bei aktivem Nebel) -> Verfolgung abbrechen, letzte bekannte Position anlaufen
        if (
          !devFogDisabled &&
          this._fogOfWar &&
          !this._fogOfWar.isUnitVisibleToFaction(target, unit.faction)
        ) {
          unit.interceptTargetId = null;
          unit.state = unit.pathIndex < unit.path.length ? 'moving' : 'idle';
          continue;
        }

        // Im Kampf pausiert Repathing
        if (unit.combatState === 'fighting') continue;

        if (unit.nextRepathAtTick === 0) {
          unit.nextRepathAtTick = tick + CAMPAIGN_CONFIG.PURSUIT_REPATH_TICKS;
        } else if (tick >= unit.nextRepathAtTick) {
          const targetMoved =
            target.currentTile.col !== unit.lastTargetCol ||
            target.currentTile.row !== unit.lastTargetRow;
          if (targetMoved || unit.path.length === 0) {
            this._unitsModule.issueInterceptOrder(
              unit.id,
              target.currentTile.col,
              target.currentTile.row,
              target.id
            );
          }
          unit.nextRepathAtTick = tick + CAMPAIGN_CONFIG.PURSUIT_REPATH_TICKS;
        }
        continue;
      }

      // 2) Automatisches Patrouillen-Abfangen (nur römische Flottillen mit aktiver patrolZone)
      if (unit.domain !== 'sea' || unit.type !== 'fleet') continue;

      if (unit.state === 'patrolling' && unit.patrolZone) {
        let targetEnemy = null;
        for (let j = 0; j < count; j++) {
          const other = units[j];
          if (!areHostile('rome', other.faction) || other.domain !== 'sea' || !other.alive) continue;
          if (isTileInPatrolZone(unit, other.currentTile.col, other.currentTile.row)) {
            targetEnemy = other;
            break;
          }
        }

        if (targetEnemy) {
          this._unitsModule.issueInterceptOrder(
            unit.id,
            targetEnemy.currentTile.col,
            targetEnemy.currentTile.row,
            targetEnemy.id
          );
          unit.nextRepathAtTick = tick + CAMPAIGN_CONFIG.INTERCEPT_REPATH_TICKS;
        }
      } else if (unit.state === 'intercepting' && unit.patrolZone) {
        const target =
          unit.interceptTargetId !== null
            ? this._unitsModule.getUnitById(unit.interceptTargetId)
            : null;

        const targetLost =
          !target ||
          !target.alive ||
          !isNearPatrolZone(
            unit,
            target.currentTile.col,
            target.currentTile.row,
            CAMPAIGN_CONFIG.INTERCEPT_PURSUIT_BUFFER
          );

        if (targetLost) {
          this._unitsModule.resumePatrol(unit.id);
        } else if (unit.combatState !== 'fighting' && tick >= unit.nextRepathAtTick) {
          this._unitsModule.issueInterceptOrder(
            unit.id,
            target.currentTile.col,
            target.currentTile.row,
            target.id
          );
          unit.nextRepathAtTick = tick + CAMPAIGN_CONFIG.INTERCEPT_REPATH_TICKS;
        }
      }
    }
  }

  /** @param {number} tick */
  _updatePirateAI(tick) {
    const pirate = this.getActivePirate();
    if (!pirate || !pirate.alive || pirate.combatState === 'fighting') return;
    if (tick < pirate.nextRepathAtTick) return;

    const caravan = this.getActiveCaravan();
    if (caravan && caravan.alive) {
      this._unitsModule.issueMoveOrder(pirate.id, caravan.currentTile.col, caravan.currentTile.row);
      pirate.nextRepathAtTick = tick + CAMPAIGN_CONFIG.PIRATE_REPATH_TICKS;
      return;
    }

    const cove = this._mapGrid.getPoi('pirateCove');
    if (cove && (pirate.currentTile.col !== cove.col || pirate.currentTile.row !== cove.row)) {
      this._unitsModule.issueMoveOrder(pirate.id, cove.col, cove.row);
    }
    pirate.nextRepathAtTick = tick + CAMPAIGN_CONFIG.PIRATE_REPATH_TICKS;
  }

  /** @param {number} tick */
  _updateBarbarianAI(tick) {
    const barb = this.getActiveBarbarian();
    if (!barb || !barb.alive || barb.combatState === 'fighting') return;

    // Nähert sich eine römische Legion dem Trupp/Lager (<= 12 Tiles), stellt sich der Kriegstrupp dem Gefecht
    const units = this._unitsModule.getAllUnits();
    let nearestRomanLand = null;
    let nearestDistSq = 12 * 12;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (u.faction !== 'rome' || u.domain !== 'land' || !u.alive) continue;
      const dx = u.currPos.x - barb.currPos.x;
      const dy = u.currPos.y - barb.currPos.y;
      const dSq = dx * dx + dy * dy;
      if (dSq <= nearestDistSq) {
        nearestDistSq = dSq;
        nearestRomanLand = u;
      }
    }

    if (nearestRomanLand) {
      if (tick >= barb.nextRepathAtTick || barb.state === 'idle') {
        this._unitsModule.issueMoveOrder(
          barb.id,
          nearestRomanLand.currentTile.col,
          nearestRomanLand.currentTile.row
        );
        barb.nextRepathAtTick = tick + CAMPAIGN_CONFIG.INTERCEPT_REPATH_TICKS;
      }
      return;
    }

    if (tick < CAMPAIGN_CONFIG.BARBARIAN_ADVANCE_START_TICK) return;
    if (tick < barb.nextRepathAtTick) return;

    const rome = this._mapGrid.getPoi('rome');
    if (rome && (barb.currentTile.col !== rome.col || barb.currentTile.row !== rome.row)) {
      this._unitsModule.issueMoveOrder(barb.id, rome.col, rome.row);
    }
    barb.nextRepathAtTick = tick + CAMPAIGN_CONFIG.BARBARIAN_REPATH_TICKS;
  }

  /**
   * Deterministisches Gefechtssystem (Land & See, gleiche Domain, Distanz <= 1.6 Tiles).
   * Simultane Schadensverrechnung alle 5 Basis-Ticks via Mulberry32-PRNG.
   * @param {number} tick
   */
  _updateCombat(tick) {
    const units = this._unitsModule.getAllUnits();
    const count = units.length;

    // 1) Kampf-Status frisch bestimmen (zero-GC)
    for (let i = 0; i < count; i++) {
      units[i].combatState = 'none';
    }

    const rangeSq = CAMPAIGN_CONFIG.COMBAT_RANGE_SQ;
    const defeated = this._defeatedIds;
    defeated.length = 0;

    for (let i = 0; i < count; i++) {
      const a = units[i];
      if (!a.alive) continue;

      for (let j = i + 1; j < count; j++) {
        const b = units[j];
        if (!b.alive) continue;
        if (a.domain !== b.domain) continue;
        if (!areHostile(a.faction, b.faction)) continue;

        const dx = a.currPos.x - b.currPos.x;
        const dy = a.currPos.y - b.currPos.y;
        if (dx * dx + dy * dy > rangeSq) continue;

        // Beide sind im Gefecht
        a.combatState = 'fighting';
        b.combatState = 'fighting';

        // Gemeinsamer 5-Tick-Kampfrhythmus (Integer-Ziel-Tick)
        if (a.nextCombatAtTick === 0) {
          a.nextCombatAtTick = tick + CAMPAIGN_CONFIG.COMBAT_INTERVAL_TICKS;
        }
        if (b.nextCombatAtTick === 0) {
          b.nextCombatAtTick = tick + CAMPAIGN_CONFIG.COMBAT_INTERVAL_TICKS;
        }

        if (tick >= a.nextCombatAtTick || tick >= b.nextCombatAtTick) {
          // Simultane Schadensberechnung (kein First-Strike-Bias durch Einheiten-ID!)
          const romeFaction = this._gameState.factions.rome;
          const atkA = getEffectiveAttack(a, a.faction === 'rome' ? romeFaction : null);
          const atkB = getEffectiveAttack(b, b.faction === 'rome' ? romeFaction : null);
          const dmgAtoB = atkA > 0 ? Math.round(atkA * (0.85 + 0.3 * this._prng.nextFloat())) : 0;
          const dmgBtoA = atkB > 0 ? Math.round(atkB * (0.85 + 0.3 * this._prng.nextFloat())) : 0;

          b.hp = Math.max(0, b.hp - dmgAtoB);
          a.hp = Math.max(0, a.hp - dmgBtoA);

          const nextTick = tick + CAMPAIGN_CONFIG.COMBAT_INTERVAL_TICKS;
          a.nextCombatAtTick = nextTick;
          b.nextCombatAtTick = nextTick;

          if (a.hp <= 0) {
            a.alive = false;
            defeated.push(a.id);
          }
          if (b.hp <= 0) {
            b.alive = false;
            defeated.push(b.id);
          }
        }
      }
    }

    // Einheiten außerhalb von Gefechten setzen ihren Kampf-Ziel-Tick zurück
    for (let i = 0; i < count; i++) {
      if (units[i].combatState === 'none') {
        units[i].nextCombatAtTick = 0;
      }
    }

    // 2) Besiegte Einheiten verbuchen, entfernen & Respawns planen
    for (let d = 0; d < defeated.length; d++) {
      const deadId = defeated[d];
      const dead = this._unitsModule.getUnitById(deadId);
      if (!dead) continue;
      this._handleUnitDefeated(dead, tick);
    }

    // 3) Falls durch Tod ein Gegner frei wurde, combatState sofort bereinigen
    if (defeated.length > 0) {
      const remaining = this._unitsModule.getAllUnits();
      for (let i = 0; i < remaining.length; i++) {
        const u = remaining[i];
        if (u.combatState !== 'fighting') continue;
        let stillEngaged = false;
        for (let j = 0; j < remaining.length; j++) {
          if (i === j) continue;
          const other = remaining[j];
          if (!other.alive || other.domain !== u.domain || !areHostile(u.faction, other.faction)) {
            continue;
          }
          const dx = u.currPos.x - other.currPos.x;
          const dy = u.currPos.y - other.currPos.y;
          if (dx * dx + dy * dy <= rangeSq) {
            stillEngaged = true;
            break;
          }
        }
        if (!stillEngaged) {
          u.combatState = 'none';
          u.nextCombatAtTick = 0;
          // Falls Abfangziel gerade besiegt wurde -> zurück in Patrouille oder sauber auf 'idle'
          if (
            u.state === 'intercepting' &&
            (u.interceptTargetId === null || !this._unitsModule.getUnitById(u.interceptTargetId))
          ) {
            if (u.patrolZone) {
              this._unitsModule.resumePatrol(u.id);
            } else {
              u.interceptTargetId = null;
              u.path.length = 0;
              u.pathIndex = 0;
              u.state = 'idle';
            }
          }
        }
      }
    }
  }

  /**
   * @param {import('../units/unitTypes.js').UnitEntity} unit
   * @param {number} tick
   */
  _handleUnitDefeated(unit, tick) {
    const rome = this._gameState.factions.rome;
    let respawnedImmediately = false;

    if (unit.type === 'fleet' || unit.type === 'legion') {
      // Verlust einer römischen Haupt-Einheit verbuchen
      rome.stats.romanUnitsLost += 1;
      rome.senate = clamp(
        rome.senate - CAMPAIGN_CONFIG.ROMAN_UNIT_LOST_SENATE_PENALTY,
        CAMPAIGN_CONFIG.POLITICAL_MIN,
        CAMPAIGN_CONFIG.POLITICAL_MAX
      );
      rome.people = clamp(
        rome.people - CAMPAIGN_CONFIG.ROMAN_UNIT_LOST_PEOPLE_PENALTY,
        CAMPAIGN_CONFIG.POLITICAL_MIN,
        CAMPAIGN_CONFIG.POLITICAL_MAX
      );

      // Identität, Loyalität, Schiffsklasse & Flottillengröße sichern bevor alle Befehle geleert werden
      const savedSpec = {
        id: unit.id,
        name: unit.name,
        faction: unit.faction,
        allegiance: unit.allegiance || 'senate',
        type: /** @type {'legion' | 'fleet'} */ (unit.type),
        shipClass: unit.shipClass,
        shipCount: unit.shipCount,
      };

      // Alle aktiven Befehle & Zonen sofort löschen
      unit.combatState = 'none';
      unit.path.length = 0;
      unit.pathIndex = 0;
      unit.patrolZone = null;
      unit.patrolRoute = null;
      unit.interceptTargetId = null;
      unit.state = 'idle';

      // Sauber aus der Einheitenliste entfernen (löst 'units:removed' aus -> 3D-Dispose, Fog-Dirty & Platzierungs-Reset)
      this._unitsModule.removeUnit(unit.id);

      const respawnDelay =
        savedSpec.type === 'fleet'
          ? CAMPAIGN_CONFIG.ROMAN_FLEET_RESPAWN_TICKS
          : CAMPAIGN_CONFIG.ROMAN_LEGION_RESPAWN_TICKS;

      if (respawnDelay <= 0) {
        this._spawnRomanReplacement(savedSpec);
        respawnedImmediately = true;
      } else {
        this.respawns.romanQueue.push({
          readyAtTick: tick + respawnDelay,
          spec: savedSpec,
        });
      }

      this._gameState.pushLog(
        'system',
        savedSpec.type === 'fleet' ? `${savedSpec.name} versenkt` : `${savedSpec.name} besiegt`,
        `Senat -${CAMPAIGN_CONFIG.ROMAN_UNIT_LOST_SENATE_PENALTY}, Volk -${CAMPAIGN_CONFIG.ROMAN_UNIT_LOST_PEOPLE_PENALTY}`
      );

      this._eventBus.emit('campaign:unitDefeated', {
        unitId: savedSpec.id,
        name: savedSpec.name,
        type: savedSpec.type,
        faction: savedSpec.faction,
        shipClass: savedSpec.shipClass,
        shipCount: savedSpec.shipCount,
        respawnedImmediately,
        tick,
      });
      return;
    }

    if (unit.type === 'pirate') {
      rome.stats.piratesDefeated += 1;
      rome.people = clamp(
        rome.people + CAMPAIGN_CONFIG.PIRATE_DEFEAT_PEOPLE,
        CAMPAIGN_CONFIG.POLITICAL_MIN,
        CAMPAIGN_CONFIG.POLITICAL_MAX
      );
      const politics = ensureCuriaPolitics(rome);
      if (politics) {
        politics.treasury += CURIA_CONFIG.PIRATE_DEFEAT_TREASURY;
        politics.factions.militarists = clamp(politics.factions.militarists + 6, 0, 100);
        syncSenateFromCuria(rome);
      } else {
        rome.senate = clamp(
          rome.senate + CAMPAIGN_CONFIG.PIRATE_DEFEAT_SENATE,
          CAMPAIGN_CONFIG.POLITICAL_MIN,
          CAMPAIGN_CONFIG.POLITICAL_MAX
        );
      }
      this._activePirateId = null;
      this.respawns.pirateReadyAtTick = tick + CAMPAIGN_CONFIG.PIRATE_RESPAWN_TICKS;
      this._gameState.pushLog('system', 'Piraten versenkt', `Volk +${CAMPAIGN_CONFIG.PIRATE_DEFEAT_PEOPLE}, Kasse +${CURIA_CONFIG.PIRATE_DEFEAT_TREASURY} Gold`);
    } else if (unit.type === 'caravan') {
      rome.stats.caravansLost += 1;
      rome.people = clamp(
        rome.people - CAMPAIGN_CONFIG.CARAVAN_LOST_PEOPLE_PENALTY,
        CAMPAIGN_CONFIG.POLITICAL_MIN,
        CAMPAIGN_CONFIG.POLITICAL_MAX
      );
      const politics = ensureCuriaPolitics(rome);
      if (politics) {
        politics.factions.populares = clamp(politics.factions.populares - 6, 0, 100);
        syncSenateFromCuria(rome);
      }
      this._activeCaravanId = null;
      this.respawns.caravanReadyAtTick = tick + CAMPAIGN_CONFIG.CARAVAN_LOST_RESPAWN_TICKS;
      this._gameState.pushLog('system', 'Karawane versenkt', `Volk -${CAMPAIGN_CONFIG.CARAVAN_LOST_PEOPLE_PENALTY}`);
    } else if (unit.type === 'barbarian') {
      rome.stats.barbariansDefeated += 1;
      const politics = ensureCuriaPolitics(rome);
      if (politics) {
        politics.treasury += CURIA_CONFIG.BARBARIAN_DEFEAT_TREASURY;
        politics.factions.militarists = clamp(politics.factions.militarists + 10, 0, 100);
        syncSenateFromCuria(rome);
      } else {
        rome.senate = clamp(
          rome.senate + CAMPAIGN_CONFIG.BARBARIAN_DEFEAT_SENATE,
          CAMPAIGN_CONFIG.POLITICAL_MIN,
          CAMPAIGN_CONFIG.POLITICAL_MAX
        );
      }
      if (this._activeBarbarianId === unit.id) {
        this._activeBarbarianId = null;
        this.respawns.barbarianReadyAtTick = tick + CAMPAIGN_CONFIG.BARBARIAN_RESPAWN_TICKS;
      }
      this._gameState.pushLog('system', 'Barbaren besiegt', `Militaristen +10, Kasse +${CURIA_CONFIG.BARBARIAN_DEFEAT_TREASURY} Gold`);
    } else if (unit.faction === 'carthage') {
      const carthageFaction = this._gameState.factions.carthage;
      if (carthageFaction && carthageFaction.stats) {
        if (unit.domain === 'sea') carthageFaction.stats.shipsLost += 1;
        else carthageFaction.stats.unitsLost += 1;
      }
      if (rome.stats && typeof rome.stats.carthageUnitsDefeated === 'number') {
        rome.stats.carthageUnitsDefeated += 1;
      }
      const politics = ensureCuriaPolitics(rome);
      if (politics) {
        politics.treasury += CAMPAIGN_CONFIG.CARTHAGE_DEFEAT_TREASURY;
        politics.factions.militarists = clamp(politics.factions.militarists + 8, 0, 100);
        syncSenateFromCuria(rome);
      }
      this._gameState.pushLog(
        'system',
        `${unit.name} besiegt`,
        `Militaristen +8, Kasse +${CAMPAIGN_CONFIG.CARTHAGE_DEFEAT_TREASURY} Gold`
      );
    }

    this._unitsModule.removeUnit(unit.id);
    this._eventBus.emit('campaign:unitDefeated', {
      unitId: unit.id,
      name: unit.name,
      type: unit.type,
      faction: unit.faction,
      tick,
    });
  }
}
