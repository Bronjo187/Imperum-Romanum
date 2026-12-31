// @ts-check

import { northern } from '../data/northernRealms.js';
import { DEFAULT_PRNG_SEED } from '../core/prng.js';
import { createDefaultDiplomacyState } from '../gameplay/diplomacyModule.js';

/** Städte und Häfen der Völker Nordeuropas zu Spielbeginn. */
const NORTHERN_HOLDINGS = Object.freeze({
  britons: { cities: ['camulodunum', 'venta'], ports: ['camulodunumPort', 'ventaPort'] },
  brigantes: { cities: ['isurium'], ports: [] },
  silures: { cities: ['isca'], ports: [] },
  caledonians: { cities: ['devana'], ports: ['devanaPort'] },
  iverni: { cities: ['iernis'], ports: [] },
  belgae: { cities: ['durocortorum', 'atuatuca'], ports: [] },
  veneti: { cities: ['darioritum'], ports: ['darioritumPort'] },
  frisii: { cities: ['flevum'], ports: ['flevumPort'] },
  chauci: { cities: ['treva'], ports: ['trevaPort'] },
  germans: { cities: ['mattium'], ports: [] },
  cherusci: { cities: ['cheruskia'], ports: [] },
  suebi: { cities: ['semnonia'], ports: [] },
  cimbri: { cities: ['borremose'], ports: [] },
  suiones: { cities: ['skara', 'visby'], ports: ['visbyPort'] },
  gutones: { cities: ['gothiscandza'], ports: [] },
  lugii: { cities: ['calisia'], ports: [] },
  boii: { cities: ['boiohaemum'], ports: [] },
  aestii: { cities: ['sambia'], ports: ['sambiaPort'] },
  venedi: { cities: ['venedia'], ports: [] },
  bastarnae: { cities: ['clepidava'], ports: [] },
  sarmatians: { cities: ['gelonus'], ports: [] },
});

/**
 * Zentraler Spielzustand (Single Source of Truth).
 *
 * In Schritt 1 hält der GameState den synchronisierten Zeit-Snapshot,
 * Kamera-Koordinaten, ein kurzes Ereignis-Protokoll für Ticks/Pausen
 * sowie klar getrennte Platzhalter-Slices für Karte und Einheiten.
 */
export class GameState {
  /**
   * @param {object} params
   * @param {import('../time/timeSystem.js').TimeSystem} params.timeSystem
   * @param {import('../core/eventBus.js').EventBus} params.eventBus
   */
  constructor({ timeSystem, eventBus }) {
    this._timeSystem = timeSystem;
    this._eventBus = eventBus;

    this.meta = Object.freeze({
      name: 'Grand Strategy Engine',
      stage: 'Schritt 2 — Italien-Diorama (2D-Logik / 3D)',
      version: '0.2.0',
    });

    /** 3D-Kamera-Zustand (wird über realDeltaTime aktualisiert) */
    this.camera = {
      x: 0,
      y: 0,
      z: 0,
      distance: 102,
      yawDeg: 0,
      pitchDeg: 49,
      zoom: 1,
    };

    /** Karten-Slice: 2D-Logik-Metadaten, POIs, Städte, Seehäfen, Render-Stats & Hover-Zelle */
    this.map = {
      initialized: true,
      mode: 'step6-italy-carthage-diorama-3d',
      summary: null,
      pois: null,
      cities: null,
      ports: null,
      renderStats: { drawCalls: 0, triangles: 0 },
      hoveredCell: null,
      provinces: [],
      territory: null,
    };

    /** Kampagnen-Fortschritt (Frühe Republik · 500 v. Chr. -> Akt II Sizilien) */
    this.campaign = {
      scenario: 'early_republic_500bc',
      italyUnified: false,
      italyIntegrated: false,
      sicilyCaravanUnlocked: false,
      rivalMobilized: false,
    };

    /** Diplomatie-Beziehungen je Fraktionspaar (500 v. Chr.) */
    this.diplomacy = createDefaultDiplomacyState();

    /** Engine- & Multiplayer-Konfiguration */
    this.config = {
      autoPauseOnModal: true,
    };

    /** Entwickler-Flags (nicht-destruktive Render-Overrides) */
    this.dev = {
      fogDisabled: false,
    };

    /** Deterministischer Integer-Zustand für Mulberry32-PRNG */
    this.prngState = DEFAULT_PRNG_SEED;

    /** Einmalige Pop-up-ID für neu freigeschaltete Kriegshelden (Schritt 2 UI) */
    /** @type {string | null} */
    this.pendingHeroUnlockId = null;

    /**
     * Erzeugt einen vollständigen, symmetrischen Fraktions-State (Multiplayer-ready).
     * @param {object} cfg
     * @param {string} cfg.id
     * @param {string} cfg.name
     * @param {boolean} cfg.isAI
     * @param {boolean} cfg.armyUnlocked
     * @param {string[]} cfg.cities
     * @param {string[]} cfg.ports
     * @param {{ total: number, inUse: number }} cfg.transports
     * @param {number} cfg.treasury
     * @param {number} cfg.grain
     * @param {number} [cfg.baseGoldPerDay=2]
     * @param {'republic' | 'autocracy'} [cfg.senateMode='autocracy']
     */
    const createFactionState = ({
      id,
      name,
      isAI,
      armyUnlocked,
      cities,
      ports,
      transports,
      treasury,
      grain,
      baseGoldPerDay = 2,
      senateMode = 'autocracy',
    }) => {
      const faction = {
        id,
        name,
        isAI,
        fogOfWar: null,
        armyUnlocked,
        cities,
        ports,
        transports,
        recruitmentQueue: [],
        shipyardQueue: [],
        barracksQueue: [],
        constructionQueue: [],
        research: {
          levels: {
            economy: 1,
            army: armyUnlocked ? 1 : 0,
            navy: 1,
          },
          active: null,
        },
        heroes: {},
        grain,
        maxGrain: 200,
        baseGoldPerDay,
        senate: 70,
        people: 65,
        peopleDailyDrift: 0,
        peopleDriftBreakdown: {
          base: 0.05,
          grain: 0,
          stance: 0,
          taxesAndOccupation: 0,
          warWeariness: 0,
          victoryMomentum: 0,
          research: 0,
        },
        lowGrainDays: 0,
        ai: {
          lastRecruitDay: -100,
        },
        stats: {
          caravansDelivered: 0,
          caravansLost: 0,
          piratesDefeated: 0,
          barbariansDefeated: 0,
          carthageUnitsDefeated: 0,
          carthageShipsDefeated: 0,
          landVictories: 0,
          seaVictories: 0,
          romanUnitsLost: 0,
          unitsLost: 0,
          shipsLost: 0,
          citiesOccupied: 0,
          citiesRazed: 0,
          campsCleared: 0,
          citiesLost: 0,
        },
        politics: {
          activeDilemma: null,
          nextDilemmaAllowedAtBaseTick: 0,
          resolvedDilemmaIds: [],
          factions: {
            optimates: 65,
            populares: 65,
            militarists: 70,
          },
          treasury,
          senateMode,
          seatBonus: 0,
          militaryBudgetCap: 24,
          stance: 'optimates',
          stanceCooldownUntilTick: 0,
          speechBonus: 0,
          speechTone: null,
          speechExpiresAtTick: 0,
          speechCooldownUntilTick: 0,
          voteCooldownUntilTick: 0,
          adlectioCount: 0,
          adlectioSeats: 0,
          adlectioCooldownUntilTick: 0,
          budgetExceeded: false,
          lastDailyMilitaryUpkeep: 0,
          lastDailyPenaltyUpkeep: 0,
          lastDailyBaseGoldIncome: 0,
          lastDailyBuildingGoldIncome: 0,
          lastDailyBuildingGoldUpkeep: 0,
          victoryMomentumUntilTick: 0,
          activeCrisis: null,
          nextCrisisAllowedAtBaseTick: 0,
          nextUnrestCrisisAllowedAtBaseTick: 0,
          nextGrainCrisisAllowedAtBaseTick: 0,
          nextDilectusEventAllowedAtBaseTick: 0,
          casusBelliTargets: [],
          lastCrisisId: null,
        },
      };

      // Komfort-Accessor für direkten Zugriff `faction.treasury` <-> `faction.politics.treasury`
      Object.defineProperty(faction, 'treasury', {
        enumerable: true,
        configurable: true,
        get() {
          return this.politics.treasury;
        },
        set(val) {
          this.politics.treasury = val;
        },
      });

      return faction;
    };

    /**
     * Fraktions-Struktur (Multiplayer- & Kampagnen-Grundlage):
     * Kriegsnebel, Städte/Häfen sowie Ressourcen- und Statistikwerte liegen strikt pro Fraktion.
     */
    this.factions = {
      rome: createFactionState({
        id: 'rome',
        name: 'Rom',
        isAI: false,
        armyUnlocked: false,
        cities: ['rome'],
        ports: ['portusOstiae'],
        transports: { total: 0, inUse: 0 },
        treasury: 200,
        grain: 120,
        baseGoldPerDay: 2,
        senateMode: 'republic',
      }),
      etruscans: createFactionState({
        id: 'etruscans',
        name: 'Etrusker',
        isAI: true,
        armyUnlocked: true,
        cities: ['veii'],
        ports: [],
        transports: { total: 0, inUse: 0 },
        treasury: 90,
        grain: 100,
        baseGoldPerDay: 4,
        senateMode: 'autocracy',
      }),
      samnites: createFactionState({
        id: 'samnites',
        name: 'Samniten',
        isAI: true,
        armyUnlocked: true,
        cities: ['bovianum'],
        ports: [],
        transports: { total: 0, inUse: 0 },
        treasury: 90,
        grain: 100,
        baseGoldPerDay: 4,
        senateMode: 'autocracy',
      }),
      magna_graecia: createFactionState({
        id: 'magna_graecia',
        name: 'Magna Graecia',
        isAI: true,
        armyUnlocked: true,
        cities: ['tarentum'],
        ports: [],
        transports: { total: 0, inUse: 0 },
        treasury: 90,
        grain: 100,
        baseGoldPerDay: 4,
        senateMode: 'autocracy',
      }),
      carthage: createFactionState({
        id: 'carthage',
        name: 'Karthago',
        isAI: true,
        armyUnlocked: true,
        cities: ['carthage', 'utica', 'capBonCamp', 'numidianCamp'],
        ports: ['kothon', 'uticaPort'],
        transports: { total: 2, inUse: 0 },
        treasury: 95,
        grain: 110,
        baseGoldPerDay: 28,
        senateMode: 'autocracy',
      }),
      macedon: createFactionState({
        id: 'macedon',
        name: 'Makedonien',
        isAI: true,
        armyUnlocked: true,
        cities: ['pella', 'amphipolis', 'larissa'],
        ports: ['pellaPort'],
        transports: { total: 0, inUse: 0 },
        treasury: 120,
        grain: 110,
        baseGoldPerDay: 8,
        senateMode: 'autocracy',
      }),
      hellas: createFactionState({
        id: 'hellas',
        name: 'Griechische Poleis',
        isAI: true,
        armyUnlocked: true,
        cities: ['athens', 'sparta', 'korinth', 'thebai', 'ambrakia'],
        ports: ['piraeus', 'lechaion'],
        transports: { total: 0, inUse: 0 },
        treasury: 110,
        grain: 110,
        baseGoldPerDay: 14,
        senateMode: 'autocracy',
      }),
      egypt: createFactionState({
        id: 'egypt',
        name: 'Ptolemäer',
        isAI: true,
        armyUnlocked: true,
        cities: ['alexandria', 'pelusion', 'cyrene', 'memphis', 'sais', 'arsinoe'],
        ports: ['pharosPort', 'pelusionPort', 'apollonia'],
        transports: { total: 0, inUse: 0 },
        treasury: 150,
        grain: 110,
        baseGoldPerDay: 8,
        senateMode: 'autocracy',
      }),
      seleucids: createFactionState({
        id: 'seleucids',
        name: 'Seleukiden',
        isAI: true,
        armyUnlocked: true,
        cities: ['antioch', 'ephesus', 'ancyra', 'tyros'],
        ports: ['seleukeia', 'ephesusPort', 'tyrosPort'],
        transports: { total: 0, inUse: 0 },
        treasury: 150,
        grain: 110,
        baseGoldPerDay: 8,
        senateMode: 'autocracy',
      }),
      gauls: createFactionState({
        id: 'gauls',
        name: 'Gallier',
        isAI: true,
        armyUnlocked: true,
        cities: ['gergovia', 'tolosa', 'vienna', 'narbo', 'lutetia'],
        ports: ['narboPort'],
        transports: { total: 0, inUse: 0 },
        treasury: 150,
        grain: 110,
        baseGoldPerDay: 8,
        senateMode: 'autocracy',
      }),
      celtiberians: createFactionState({
        id: 'celtiberians',
        name: 'Keltiberer',
        isAI: true,
        armyUnlocked: true,
        cities: ['numantia', 'toletum'],
        ports: [],
        transports: { total: 0, inUse: 0 },
        treasury: 110,
        grain: 110,
        baseGoldPerDay: 8,
        senateMode: 'autocracy',
      }),
      iberians: createFactionState({
        id: 'iberians',
        name: 'Iberer',
        isAI: true,
        armyUnlocked: true,
        cities: ['tarraco', 'saguntum', 'corduba'],
        ports: ['tarracoPort', 'saguntumPort'],
        transports: { total: 0, inUse: 0 },
        treasury: 120,
        grain: 110,
        baseGoldPerDay: 8,
        senateMode: 'autocracy',
      }),
      lusitanians: createFactionState({
        id: 'lusitanians',
        name: 'Lusitaner',
        isAI: true,
        armyUnlocked: true,
        cities: ['olisipo', 'bracara'],
        ports: ['olisipoPort'],
        transports: { total: 0, inUse: 0 },
        treasury: 110,
        grain: 110,
        baseGoldPerDay: 8,
        senateMode: 'autocracy',
      }),
      ...northern((r) => createFactionState({
        id: r.id,
        name: r.name,
        isAI: true,
        armyUnlocked: true,
        ...NORTHERN_HOLDINGS[r.id],
        transports: { total: 0, inUse: 0 },
        treasury: 120,
        grain: 110,
        baseGoldPerDay: 4,
        senateMode: 'autocracy',
      })),
    };

    /** Einheiten-Slice (arbeitet rein auf gameDeltaTime & Ticks; Auswahl-ID für UI/Renderer) */
    this.units = {
      initialized: true,
      entities: [],
      selectedUnitId: null,
      /** @type {number[]} */
      selectedUnitIds: [],
      accumulatedSimTime: 0,
      lastSimDelta: 0,
      baseTicksProcessed: 0,
      dayTicksProcessed: 0,
      politicalTicksProcessed: 0,
    };

    /** @type {Array<{ id: number, type: 'political' | 'day' | 'pause' | 'speed' | 'system', label: string, detail: string }>} */
    this.eventLog = [];
    this._nextLogId = 1;
    this._maxLogEntries = 10;

    /** Ringpuffer (max. 40 Einträge) für KI-Bau-/Forschungs-/Rekrutierungs-Ereignisse im Entwickler-UI */
    /** @type {Array<{ id: number, day: number, faction: string, kind: string, text: string }>} */
    this.devEventLog = [];
    this._nextDevLogId = 1;
    this._maxDevLogEntries = 40;

    /** Niederlage-Zustand (null = Kampagne aktiv, sonst { reason, conquerorFaction, dayCount }) */
    /** @type {{ reason: 'ROME_LOST', conquerorFaction: string, dayCount: number } | null} */
    this.gameOver = null;

    this._bindTimeEvents();
  }

  _bindTimeEvents() {
    this._eventBus.on('time:pauseChanged', (pause) => {
      const detail = pause.isPaused
        ? pause.pauseSource === 'BOTH'
          ? `Manuell + Modal (${pause.modalPauseCount})`
          : pause.pauseSource === 'MODAL'
            ? `Modal-Stack (${pause.modalPauseCount})`
            : 'Manuell (Leertaste)'
        : 'Simulation läuft';
      this.pushLog('pause', pause.isPaused ? 'Pausiert' : 'Fortgesetzt', detail);
    });

    this._eventBus.on('time:speedChanged', (preset) => {
      this.pushLog('speed', `Tempo ${preset.shortLabel}`, `Stufe ${preset.level} (${preset.label})`);
    });

    this._eventBus.on('time:dayTick', ({ dayTick, date }) => {
      this.pushLog('day', `Tages-Tick #${dayTick}`, date.formatted);
    });

    this._eventBus.on('time:politicalTick', ({ politicalTick, date }) => {
      this.pushLog('political', `Politischer Tick #${politicalTick}`, `${date.formatted} (Woche ${date.week})`);
    });

    this._eventBus.on('time:reset', () => {
      this.units.accumulatedSimTime = 0;
      this.units.lastSimDelta = 0;
      this.units.baseTicksProcessed = 0;
      this.units.dayTicksProcessed = 0;
      this.units.politicalTicksProcessed = 0;
      this.eventLog = [];
      this.pushLog('system', 'Uhr zurückgesetzt', 'Tag 1, Jahr 1');
    });
  }

  /**
   * Fügt einen Eintrag ins kompakte Engine-Protokoll ein.
   * @param {'political' | 'day' | 'pause' | 'speed' | 'system'} type
   * @param {string} label
   * @param {string} detail
   */
  pushLog(type, label, detail) {
    this.eventLog.unshift({
      id: this._nextLogId++,
      type,
      label,
      detail,
    });
    if (this.eventLog.length > this._maxLogEntries) {
      this.eventLog.length = this._maxLogEntries;
    }
  }

  /**
   * Schreibt ein KI-/Entwickler-Ereignis in den Ringpuffer `state.devEventLog` (max. 40 Einträge).
   * @param {{ faction: string, kind: string, text: string, day?: number }} entry
   */
  pushDevEventLog({ faction, kind, text, day }) {
    const resolvedDay =
      typeof day === 'number' && Number.isFinite(day)
        ? Math.floor(day)
        : Math.floor(this.units?.dayTicksProcessed || 0);
    this.devEventLog.unshift({
      id: this._nextDevLogId++,
      day: resolvedDay,
      faction: faction || 'unknown',
      kind: kind || 'ai',
      text: String(text || ''),
    });
    if (this.devEventLog.length > this._maxDevLogEntries) {
      this.devEventLog.length = this._maxDevLogEntries;
    }
    if (this._eventBus) {
      this._eventBus.emit('dev:eventLogUpdated', { count: this.devEventLog.length });
    }
  }

  /**
   * Leert das Entwickler-KI-Protokoll.
   */
  clearDevEventLog() {
    this.devEventLog.length = 0;
    if (this._eventBus) {
      this._eventBus.emit('dev:eventLogUpdated', { count: 0 });
    }
  }

  /**
   * Liefert den aktuellen Zeit-Snapshot.
   */
  getTimeSnapshot() {
    return this._timeSystem.getSnapshot();
  }
}
