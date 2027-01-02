// @ts-check

import { decreeAfricaCampaign } from '../gameplay/punicPeace.js';
import { getEffectiveCombatDomain } from '../units/unitTypes.js';
import {
  acknowledgeHeroCard,
  assignHeroToUnit,
  unassignHeroFromUnit,
  unlockHero,
} from '../gameplay/heroesModule.js';
import { BUILDINGS_CATALOG, enqueueBuildingConstruction, getCityById } from '../gameplay/buildingsModule.js';
import {
  checkBuildingResearchUnlock,
  checkLandUnitResearchUnlock,
  checkMergeResearchUnlock,
  checkShipResearchUnlock,
  ensureResearchState,
  isArmyUnlocked,
  startResearch,
} from '../gameplay/researchModule.js';
import {
  CURIA_CONFIG,
  addCorruption,
  ensureCuriaPolitics,
  proclaimDilectus,
  syncSenateFromCuria,
} from '../gameplay/politicsModule.js';
import {
  canAttackFaction,
  declareWar,
  fabricateCasusBelli,
  inciteNumidians,
  offerPeace,
  provokeBorderIncident,
  sendDiplomaticGift,
} from '../gameplay/diplomacyModule.js';
import { LAND_CLASSES, SHIP_CLASSES, landArmyTypeOf } from '../units/unitTypes.js';

/**
 * Zentrales Command-Pattern (Multiplayer-Vorbereitung).
 *
 * Alle Spieler-Aktionen (Input, UI, künftige Netzwerk-Events) werden als
 * schlichte, JSON-fähige Befehlsobjekte über dispatchCommand(cmd) geleitet:
 * - { type: 'MOVE_UNIT', faction: 'rome', unitId, targetCol, targetRow }
 * - { type: 'CANCEL_ORDER', faction: 'rome', unitId }
 * - { type: 'SET_PATROL_ZONE', faction: 'rome', unitId, centerCol, centerRow }
 * - { type: 'ATTACK_UNIT', faction: 'rome', unitId, targetUnitId }
 * - { type: 'ATTACK_TARGET', faction: 'rome', unitId, targetId, mode: 'raze' | 'occupy' }
 * - { type: 'RESOLVE_DILEMMA', faction: 'rome', dilemmaId, choiceId }
 * - { type: 'BIND_UNIT_PERSONAL', faction: 'rome', unitId }
 * - { type: 'SUBVERT_SENATE', faction: 'rome' }
 * - { type: 'ABOLISH_SENATE_AUTHORITY', faction: 'rome' }
 * - { type: 'SET_POLITICAL_STANCE', faction: 'rome', stance: 'optimates' | 'populares' | 'militarists' }
 * - { type: 'GIVE_SENATE_SPEECH', faction: 'rome', tone: 'optimates' | 'populares' | 'militarists' }
 * - { type: 'CALL_BUDGET_VOTE', faction: 'rome', increment?: number }
 * - { type: 'EXPAND_SENATE_ADLECTIO', faction: 'rome' }
 * - { type: 'SEND_DIPLOMATIC_GIFT', faction: 'rome', targetFaction, gold, grain }
 * - { type: 'RESOLVE_VETERAN_DEMAND', faction: 'rome', choice: 'gold' | 'grain' }
 * - { type: 'PROCLAIM_DILECTUS', faction: 'rome', spawnMilitia?: boolean }
 * - { type: 'RESOLVE_CRISIS_STATEMENT', faction: 'rome', eventId, choiceIndex }
 * - { type: 'RECRUIT_UNIT', faction: 'rome', itemId, cityId?, portId? }
 * - { type: 'CANCEL_RECRUITMENT', faction: 'rome', orderId }
 * - { type: 'BUILD_SHIP', faction: 'rome', portId?, shipClass: 'liburna' | 'trireme' | 'quinquereme' }
 * - { type: 'RECRUIT_LAND_UNIT', faction: 'rome', cityId?, landClass: 'centuria' | 'cohors' | 'legio', allegiance?: 'senate' | 'personal' }
 * - { type: 'INCITE_NUMIDIANS', faction: 'rome' }
 * - { type: 'HIRE_MERCENARIES', faction: string } (nur KI-Staaten)
 * - { type: 'REBUILD_CITY', faction: 'rome', cityId: string }
 * - { type: 'RAZE_CITY', faction: 'rome', cityId: string }
 * - { type: 'TAKE_HOSTAGES' | 'FOUND_COLONIA', faction: 'rome', cityId: string }
 * - { type: 'CONSTRUCT_BUILDING', faction: 'rome', cityId: string, buildingId: 'villa_rustica' | 'horreum' | 'macellum' | 'castra' | 'akademie' }
 * - { type: 'START_RESEARCH', faction: 'rome', branch: 'economy' | 'army' | 'navy' }
 * - { type: 'MERGE_UNITS', faction: 'rome', targetUnitId, sourceUnitIds: [id1, ...], allegiance?: 'senate' | 'personal' }
 * - { type: 'DISBAND_UNIT', faction: 'rome', unitId }
 * - { type: 'ASSIGN_HERO', faction: 'rome', heroId, unitId }
 * - { type: 'UNASSIGN_HERO', faction: 'rome', heroId, unitId }
 * - { type: 'ACK_HERO_CARD', faction: 'rome', heroId }
 * - { type: 'DEV_UNLOCK_HERO', faction: 'rome', heroId }
 * - { type: 'DEV_SPAWN_UNIT', faction: 'rome', unitClass: 'centuria' | 'cohors' | 'legio' | 'liburna' | 'trireme' | 'quinquereme', targetFaction?: string }
 */

/** @type {CommandDispatcher | null} */
let activeDispatcher = null;

/**
 * @typedef {{ type: 'MOVE_UNIT', faction: string, unitId: number, targetCol: number, targetRow: number }} MoveUnitCommand
 * @typedef {{ type: 'CANCEL_ORDER', faction: string, unitId: number }} CancelOrderCommand
 * @typedef {{ type: 'SET_PATROL_ZONE', faction: string, unitId: number, centerCol: number, centerRow: number }} SetPatrolZoneCommand
 * @typedef {{ type: 'ATTACK_UNIT', faction: string, unitId: number, targetUnitId: number }} AttackUnitCommand
 * @typedef {{ type: 'ATTACK_TARGET', faction: string, unitId: number, targetId: string, mode: 'raze' | 'occupy' }} AttackTargetCommand
 * @typedef {{ type: 'RESOLVE_DILEMMA', faction: string, dilemmaId: string, choiceId: string }} ResolveDilemmaCommand
 * @typedef {{ type: 'BIND_UNIT_PERSONAL', faction: string, unitId: number }} BindUnitPersonalCommand
 * @typedef {{ type: 'SUBVERT_SENATE', faction: string }} SubvertSenateCommand
 * @typedef {{ type: 'ABOLISH_SENATE_AUTHORITY', faction: string }} AbolishSenateAuthorityCommand
 * @typedef {{ type: 'SET_POLITICAL_STANCE', faction: string, stance: 'optimates' | 'populares' | 'militarists' }} SetPoliticalStanceCommand
 * @typedef {{ type: 'GIVE_SENATE_SPEECH', faction: string, tone: 'optimates' | 'populares' | 'militarists' }} GiveSenateSpeechCommand
 * @typedef {{ type: 'CALL_BUDGET_VOTE', faction: string, increment?: number }} CallBudgetVoteCommand
 * @typedef {{ type: 'EXPAND_SENATE_ADLECTIO', faction: string }} ExpandSenateAdlectioCommand
 * @typedef {{ type: 'PROCLAIM_DILECTUS', faction: string, spawnMilitia?: boolean }} ProclaimDilectusCommand
 * @typedef {{ type: 'RESOLVE_CRISIS_STATEMENT', faction: string, eventId: string, choiceIndex: number }} ResolveCrisisStatementCommand
 * @typedef {{ type: 'RECRUIT_UNIT', faction: string, itemId: string, cityId?: string | null, portId?: string | null }} RecruitUnitCommand
 * @typedef {{ type: 'CANCEL_RECRUITMENT', faction: string, orderId: number }} CancelRecruitmentCommand
 * @typedef {{ type: 'BUILD_SHIP', faction: string, portId?: string, shipClass: 'liburna' | 'trireme' | 'quinquereme' }} BuildShipCommand
 * @typedef {{ type: 'RECRUIT_LAND_UNIT', faction: string, cityId?: string, landClass: 'centuria' | 'cohors' | 'legio', allegiance?: 'senate' | 'personal' }} RecruitLandUnitCommand
 * @typedef {{ type: 'CONSTRUCT_BUILDING', faction: string, cityId?: string, buildingId: 'villa_rustica' | 'horreum' | 'macellum' | 'castra' | 'akademie' }} ConstructBuildingCommand
 * @typedef {{ type: 'START_RESEARCH', faction: string, branch: 'economy' | 'army' | 'navy' }} StartResearchCommand
 * @typedef {{ type: 'MERGE_UNITS', faction: string, targetUnitId: number, sourceUnitIds: number[], allegiance?: 'senate' | 'personal' }} MergeUnitsCommand
 * @typedef {{ type: 'DISBAND_UNIT', faction: string, unitId: number }} DisbandUnitCommand
 * @typedef {{ type: 'ASSIGN_HERO', faction: string, heroId: string, unitId: number }} AssignHeroCommand
 * @typedef {{ type: 'UNASSIGN_HERO', faction: string, heroId: string, unitId: number }} UnassignHeroCommand
 * @typedef {{ type: 'ACK_HERO_CARD', faction: string, heroId: string }} AckHeroCardCommand
 * @typedef {{ type: 'DEV_UNLOCK_HERO', faction: string, heroId: string }} DevUnlockHeroCommand
 * @typedef {{ type: 'DEV_SPAWN_UNIT', faction: string, unitClass: 'centuria' | 'cohors' | 'legio' | 'liburna' | 'trireme' | 'quinquereme', targetFaction?: string }} DevSpawnUnitCommand
 * @typedef {MoveUnitCommand | CancelOrderCommand | SetPatrolZoneCommand | AttackUnitCommand | AttackTargetCommand | ResolveDilemmaCommand | BindUnitPersonalCommand | SubvertSenateCommand | AbolishSenateAuthorityCommand | SetPoliticalStanceCommand | GiveSenateSpeechCommand | CallBudgetVoteCommand | ExpandSenateAdlectioCommand | ProclaimDilectusCommand | ResolveCrisisStatementCommand | RecruitUnitCommand | CancelRecruitmentCommand | BuildShipCommand | RecruitLandUnitCommand | ConstructBuildingCommand | StartResearchCommand | MergeUnitsCommand | DisbandUnitCommand | AssignHeroCommand | UnassignHeroCommand | AckHeroCardCommand | DevUnlockHeroCommand | DevSpawnUnitCommand} GameCommand
 */

export class CommandDispatcher {
  /**
   * @param {object} params
   * @param {import('../units/unitsModule.js').UnitsModule} params.unitsModule
   * @param {import('../gameplay/politicsModule.js').PoliticsModule | null} [params.politicsModule]
   * @param {import('../gameplay/recruitmentModule.js').RecruitmentModule | null} [params.recruitmentModule]
   * @param {import('../gameplay/campaignModule.js').CampaignModule | null} [params.campaignModule]
   * @param {import('../gameplay/researchModule.js').ResearchModule | null} [params.researchModule]
   * @param {import('./eventBus.js').EventBus} [params.eventBus]
   */
  constructor({
    unitsModule,
    politicsModule = null,
    recruitmentModule = null,
    campaignModule = null,
    researchModule = null,
    eventBus = null,
  }) {
    this._unitsModule = unitsModule;
    this._politicsModule = politicsModule;
    this._recruitmentModule = recruitmentModule;
    this._campaignModule = campaignModule;
    this._researchModule = researchModule;
    this._eventBus = eventBus;
    activeDispatcher = this;
    if (this._campaignModule && typeof this._campaignModule.setCommandDispatcher === 'function') {
      this._campaignModule.setCommandDispatcher(this);
    }
  }

  /**
   * @param {import('../gameplay/politicsModule.js').PoliticsModule | null} politicsModule
   */
  setPoliticsModule(politicsModule) {
    this._politicsModule = politicsModule;
  }

  /**
   * @param {import('../gameplay/recruitmentModule.js').RecruitmentModule | null} recruitmentModule
   */
  setRecruitmentModule(recruitmentModule) {
    this._recruitmentModule = recruitmentModule;
  }

  /**
   * @param {import('../gameplay/campaignModule.js').CampaignModule | null} campaignModule
   */
  setCampaignModule(campaignModule) {
    this._campaignModule = campaignModule;
    if (this._campaignModule && typeof this._campaignModule.setCommandDispatcher === 'function') {
      this._campaignModule.setCommandDispatcher(this);
    }
  }

  /**
   * @param {import('../gameplay/researchModule.js').ResearchModule | null} researchModule
   */
  setResearchModule(researchModule) {
    this._researchModule = researchModule;
  }

  /**
   * Validiert und führt einen JSON-fähigen Spielbefehl lokal aus.
   * @param {GameCommand} cmd
   * @returns {any}
   */
  dispatch(cmd) {
    if (!cmd || typeof cmd !== 'object' || typeof cmd.type !== 'string') {
      return this._reject(cmd, 'invalid_command');
    }

    if (cmd.type === 'MOVE_UNIT') {
      return this._handleMoveUnit(cmd);
    }

    if (cmd.type === 'CANCEL_ORDER') {
      return this._handleCancelOrder(cmd);
    }

    if (cmd.type === 'SET_PATROL_ZONE') {
      return this._handleSetPatrolZone(cmd);
    }

    if (cmd.type === 'ATTACK_UNIT') {
      return this._handleAttackUnit(cmd);
    }

    if (cmd.type === 'ATTACK_TARGET') {
      return this._handleAttackTarget(cmd);
    }

    if (cmd.type === 'RESOLVE_DILEMMA') {
      return this._handleResolveDilemma(cmd);
    }

    if (cmd.type === 'BIND_UNIT_PERSONAL') {
      return this._handleBindUnitPersonal(cmd);
    }

    if (cmd.type === 'SUBVERT_SENATE') {
      return this._handleSubvertSenate(cmd);
    }

    if (cmd.type === 'ABOLISH_SENATE_AUTHORITY') {
      return this._handleAbolishSenateAuthority(cmd);
    }

    if (cmd.type === 'SET_POLITICAL_STANCE') {
      return this._handleSetPoliticalStance(cmd);
    }

    if (cmd.type === 'GIVE_SENATE_SPEECH') {
      return this._handleGiveSenateSpeech(cmd);
    }

    if (cmd.type === 'CALL_BUDGET_VOTE') {
      return this._handleCallBudgetVote(cmd);
    }

    if (cmd.type === 'EXPAND_SENATE_ADLECTIO') {
      return this._handleExpandSenateAdlectio(cmd);
    }

    if (cmd.type === 'RESOLVE_VETERAN_DEMAND') {
      return this._handleResolveVeteranDemand(cmd);
    }

    if (cmd.type === 'PROCLAIM_DILECTUS') {
      return this._handleProclaimDilectus(cmd);
    }

    if (cmd.type === 'DECLARE_WAR') {
      return this._handleDeclareWar(cmd);
    }

    if (cmd.type === 'PROVOKE_BORDER_INCIDENT') {
      return this._handleProvokeBorderIncident(cmd);
    }

    if (cmd.type === 'SEND_DIPLOMATIC_GIFT') {
      return this._handleSendDiplomaticGift(cmd);
    }

    if (cmd.type === 'AFRICA_DECREE') {
      const state = this._getGameState();
      if (!state) return this._reject(cmd, 'no_state');
      const result = decreeAfricaCampaign(state, { eventBus: this._eventBus });
      if (!result.ok) return this._reject(cmd, result.reason, result);
      this._eventBus?.emit('command:executed', { command: cmd, result });
      return result;
    }

    if (cmd.type === 'INCITE_NUMIDIANS') {
      const state = this._getGameState();
      if (!state) return this._reject(cmd, 'no_state');
      const result = inciteNumidians(state, { faction: cmd.faction, eventBus: this._eventBus });
      if (!result.ok) return this._reject(cmd, result.reason, result);
      this._eventBus?.emit('command:executed', { command: cmd, result });
      return result;
    }

    if (cmd.type === 'FABRICATE_CASUS_BELLI') {
      return this._handleFabricateCasusBelli(cmd);
    }

    if (cmd.type === 'OFFER_PEACE') {
      return this._handleOfferPeace(cmd);
    }

    if (cmd.type === 'RESOLVE_CRISIS_STATEMENT') {
      return this._handleResolveCrisisStatement(cmd);
    }

    if (cmd.type === 'RECRUIT_UNIT') {
      return this._handleRecruitUnit(cmd);
    }

    if (cmd.type === 'CANCEL_RECRUITMENT') {
      return this._handleCancelRecruitment(cmd);
    }

    if (cmd.type === 'BUILD_SHIP') {
      return this._handleBuildShip(cmd);
    }

    if (cmd.type === 'RECRUIT_LAND_UNIT') {
      return this._handleRecruitLandUnit(cmd);
    }

    if (cmd.type === 'HIRE_MERCENARIES') {
      if (!this._campaignModule) return this._reject(cmd, 'no_campaign_module');
      const result = this._campaignModule.hireMercenaries(cmd.faction);
      return result.ok ? result : this._reject(cmd, result.reason, result);
    }

    if (cmd.type === 'REBUILD_CITY') {
      if (cmd.faction !== 'rome' || typeof cmd.cityId !== 'string' || !this._campaignModule) {
        return this._reject(cmd, 'invalid_payload');
      }
      const result = this._campaignModule.rebuildCity(cmd.cityId);
      return result.ok ? result : this._reject(cmd, result.reason, result);
    }

    if (cmd.type === 'TAKE_HOSTAGES' || cmd.type === 'FOUND_COLONIA') {
      if (cmd.faction !== 'rome' || typeof cmd.cityId !== 'string' || !this._campaignModule) {
        return this._reject(cmd, 'invalid_payload');
      }
      const result =
        cmd.type === 'TAKE_HOSTAGES'
          ? this._campaignModule.takeHostages(cmd.cityId)
          : this._campaignModule.rebuildCity(cmd.cityId, { colonia: true });
      return result.ok ? result : this._reject(cmd, result.reason, result);
    }

    if (cmd.type === 'RAZE_CITY') {
      if (cmd.faction !== 'rome' || typeof cmd.cityId !== 'string' || !this._campaignModule) {
        return this._reject(cmd, 'invalid_payload');
      }
      const result = this._campaignModule.razeCity(cmd.cityId);
      return result.ok ? result : this._reject(cmd, result.reason, result);
    }

    if (cmd.type === 'CONSTRUCT_BUILDING') {
      return this._handleConstructBuilding(cmd);
    }

    if (cmd.type === 'START_RESEARCH') {
      return this._handleStartResearch(cmd);
    }

    if (cmd.type === 'MERGE_UNITS') {
      return this._handleMergeUnits(cmd);
    }

    if (cmd.type === 'DISBAND_UNIT') {
      return this._handleDisbandUnit(cmd);
    }

    if (cmd.type === 'ASSIGN_HERO') {
      return this._handleAssignHero(cmd);
    }

    if (cmd.type === 'UNASSIGN_HERO') {
      return this._handleUnassignHero(cmd);
    }

    if (cmd.type === 'ACK_HERO_CARD') {
      return this._handleAckHeroCard(cmd);
    }

    if (cmd.type === 'DEV_UNLOCK_HERO') {
      return this._handleDevUnlockHero(cmd);
    }

    if (cmd.type === 'DEV_SPAWN_UNIT') {
      return this._handleDevSpawnUnit(cmd);
    }

    if (cmd.type === 'DEV_SET_VALUE') {
      return this._handleDevSetValue(cmd);
    }

    return this._reject(cmd, 'unknown_command');
  }

  /**
   * @param {MoveUnitCommand} cmd
   */
  _handleMoveUnit(cmd) {
    const unit = this._unitsModule.getUnitById(cmd.unitId);
    if (!unit) {
      return this._reject(cmd, 'not_found');
    }

    if (cmd.faction && unit.faction !== cmd.faction) {
      return this._reject(cmd, 'unauthorized_faction');
    }

    if (!Number.isFinite(cmd.targetCol) || !Number.isFinite(cmd.targetRow)) {
      return this._reject(cmd, 'invalid_target');
    }

    const result = this._unitsModule.issueMoveOrder(
      cmd.unitId,
      Math.round(cmd.targetCol),
      Math.round(cmd.targetRow)
    );

    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {CancelOrderCommand} cmd
   */
  _handleCancelOrder(cmd) {
    const unit = this._unitsModule.getUnitById(cmd.unitId);
    if (!unit) {
      return this._reject(cmd, 'not_found');
    }

    if (cmd.faction && unit.faction !== cmd.faction) {
      return this._reject(cmd, 'unauthorized_faction');
    }

    const ok = this._unitsModule.cancelOrder(cmd.unitId);
    const result = ok
      ? { ok: true, unitId: unit.id }
      : { ok: false, reason: 'cancel_failed', unitId: unit.id };

    if (this._eventBus) {
      this._eventBus.emit(ok ? 'command:executed' : 'command:rejected', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {SetPatrolZoneCommand} cmd
   */
  _handleSetPatrolZone(cmd) {
    const unit = this._unitsModule.getUnitById(cmd.unitId);
    if (!unit) {
      return this._reject(cmd, 'not_found');
    }

    if (cmd.faction && unit.faction !== cmd.faction) {
      return this._reject(cmd, 'unauthorized_faction');
    }

    if (unit.domain !== 'sea') {
      return this._reject(cmd, 'invalid_domain');
    }

    if (!Number.isFinite(cmd.centerCol) || !Number.isFinite(cmd.centerRow)) {
      return this._reject(cmd, 'invalid_target');
    }

    const result = this._unitsModule.issuePatrolZoneOrder(
      cmd.unitId,
      Math.round(cmd.centerCol),
      Math.round(cmd.centerRow)
    );

    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected');
    }

    if (Array.isArray(cmd.followerIds) && cmd.followerIds.length > 0) {
      this._unitsModule.joinPatrol(cmd.unitId, cmd.followerIds);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {AttackUnitCommand} cmd
   */
  _handleAttackUnit(cmd) {
    const unit = this._unitsModule.getUnitById(cmd.unitId);
    if (!unit || !unit.alive) {
      return this._reject(cmd, 'not_found');
    }

    if (cmd.faction && unit.faction !== cmd.faction) {
      return this._reject(cmd, 'unauthorized_faction');
    }

    const target = this._unitsModule.getUnitById(cmd.targetUnitId);
    if (!target || !target.alive) {
      return this._reject(cmd, 'target_not_found');
    }

    if (target.faction === unit.faction) {
      return this._reject(cmd, 'not_hostile');
    }

    const attackState = this._getGameState();
    if (attackState && !canAttackFaction(attackState, unit.faction, target.faction)) {
      return this._reject(cmd, 'diplomacy_peace_protected');
    }

    if (unit.isEmbarked) {
      return this._reject(cmd, 'domain_mismatch');
    }
    if (getEffectiveCombatDomain(target) !== getEffectiveCombatDomain(unit)) {
      return this._reject(cmd, 'domain_mismatch');
    }

    const result = this._unitsModule.issueAttackUnitOrder(unit.id, target.id);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {AttackTargetCommand} cmd
   */
  _handleAttackTarget(cmd) {
    const unit = this._unitsModule.getUnitById(cmd.unitId);
    if (!unit || !unit.alive) {
      return this._reject(cmd, 'not_found');
    }

    if (cmd.faction && unit.faction !== cmd.faction) {
      return this._reject(cmd, 'unauthorized_faction');
    }

    if (unit.domain !== 'land') {
      return this._reject(cmd, 'invalid_domain');
    }

    if (typeof cmd.targetId !== 'string' || !cmd.targetId) {
      return this._reject(cmd, 'invalid_target');
    }

    if (cmd.mode !== 'raze' && cmd.mode !== 'occupy') {
      return this._reject(cmd, 'invalid_mode');
    }

    const attackState = this._getGameState();
    const mapGrid = this._unitsModule?._mapGrid || this._campaignModule?._mapGrid || null;
    const targetCity = mapGrid && typeof mapGrid.getCity === 'function' ? mapGrid.getCity(cmd.targetId) : null;
    if (
      attackState &&
      targetCity &&
      targetCity.faction &&
      targetCity.faction !== unit.faction &&
      !canAttackFaction(attackState, unit.faction, targetCity.faction)
    ) {
      return this._reject(cmd, 'diplomacy_peace_protected');
    }

    const result = this._unitsModule.issueAttackTargetOrder(unit.id, cmd.targetId, cmd.mode);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {ResolveDilemmaCommand} cmd
   */
  _handleResolveDilemma(cmd) {
    if (!this._politicsModule) {
      return this._reject(cmd, 'no_politics_module');
    }

    if (typeof cmd.dilemmaId !== 'string' || typeof cmd.choiceId !== 'string') {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const result = this._politicsModule.resolveDilemma(factionId, cmd.dilemmaId, cmd.choiceId);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected');
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {BindUnitPersonalCommand} cmd
   */
  _handleBindUnitPersonal(cmd) {
    if (!this._politicsModule) {
      return this._reject(cmd, 'no_politics_module');
    }
    if (!Number.isFinite(cmd.unitId)) {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const result = this._politicsModule.bindUnitPersonal(factionId, cmd.unitId, this._unitsModule);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected');
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {SubvertSenateCommand} cmd
   */
  _handleSubvertSenate(cmd) {
    if (!this._politicsModule) {
      return this._reject(cmd, 'no_politics_module');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const result = this._politicsModule.subvertSenate(factionId);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected');
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {AbolishSenateAuthorityCommand} cmd
   */
  _handleAbolishSenateAuthority(cmd) {
    if (!this._politicsModule) {
      return this._reject(cmd, 'no_politics_module');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const result = this._politicsModule.abolishSenateAuthority(factionId, this._unitsModule);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected');
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {SetPoliticalStanceCommand} cmd
   */
  _handleSetPoliticalStance(cmd) {
    if (!this._politicsModule) {
      return this._reject(cmd, 'no_politics_module');
    }
    if (typeof cmd.stance !== 'string' || !cmd.stance) {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const result = this._politicsModule.setPoliticalStance(factionId, cmd.stance);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {GiveSenateSpeechCommand} cmd
   */
  _handleGiveSenateSpeech(cmd) {
    if (!this._politicsModule) {
      return this._reject(cmd, 'no_politics_module');
    }
    if (typeof cmd.tone !== 'string' || !cmd.tone) {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const result = this._politicsModule.giveSenateSpeech(factionId, cmd.tone);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {CallBudgetVoteCommand} cmd
   */
  _handleCallBudgetVote(cmd) {
    if (!this._politicsModule) {
      return this._reject(cmd, 'no_politics_module');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const increment = typeof cmd.increment === 'number' && Number.isFinite(cmd.increment) ? cmd.increment : undefined;
    const result = this._politicsModule.callBudgetVote(factionId, increment);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {ExpandSenateAdlectioCommand} cmd
   */
  _handleExpandSenateAdlectio(cmd) {
    if (!this._politicsModule) {
      return this._reject(cmd, 'no_politics_module');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const result = this._politicsModule.expandSenateAdlectio(factionId);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {{ type: 'RESOLVE_VETERAN_DEMAND', faction?: string, choice?: string }} cmd
   */
  _handleResolveVeteranDemand(cmd) {
    if (!this._politicsModule) {
      return this._reject(cmd, 'no_politics_module');
    }
    if (cmd.choice !== 'gold' && cmd.choice !== 'grain') {
      return this._reject(cmd, 'invalid_payload');
    }
    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const result = this._politicsModule.resolveVeteranDemand(factionId, cmd.choice);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }
    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {ProclaimDilectusCommand} cmd
   */
  _handleProclaimDilectus(cmd) {
    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const mapGrid = this._unitsModule?._mapGrid || this._campaignModule?._mapGrid || null;
    const spawnMilitia = cmd.spawnMilitia !== false;

    let result;
    if (this._politicsModule && typeof this._politicsModule.proclaimDilectus === 'function') {
      result = this._politicsModule.proclaimDilectus(factionId, {
        unitsModule: this._unitsModule,
        mapGrid,
        spawnMilitia,
      });
    } else {
      const state = this._getGameState();
      if (!state) {
        return this._reject(cmd, 'no_state');
      }
      result = proclaimDilectus(state, {
        factionId,
        unitsModule: this._unitsModule,
        mapGrid,
        eventBus: this._eventBus,
        spawnMilitia,
      });
    }

    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {any} cmd
   */
  _handleDeclareWar(cmd) {
    const state = this._getGameState();
    if (!state) {
      return this._reject(cmd, 'no_state');
    }
    if (typeof cmd.targetFaction !== 'string' || !cmd.targetFaction) {
      return this._reject(cmd, 'invalid_payload');
    }
    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const result = declareWar(state, {
      faction: factionId,
      targetFaction: cmd.targetFaction,
      casusBelli: typeof cmd.casusBelli === 'string' ? cmd.casusBelli : null,
      eventBus: this._eventBus,
    });
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }
    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {any} cmd
   */
  _handleProvokeBorderIncident(cmd) {
    const state = this._getGameState();
    if (!state) {
      return this._reject(cmd, 'no_state');
    }
    if (typeof cmd.targetFaction !== 'string' || !cmd.targetFaction) {
      return this._reject(cmd, 'invalid_payload');
    }
    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const result = provokeBorderIncident(state, {
      faction: factionId,
      targetFaction: cmd.targetFaction,
      eventBus: this._eventBus,
    });
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }
    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {any} cmd
   */
  _handleSendDiplomaticGift(cmd) {
    const state = this._getGameState();
    if (!state) {
      return this._reject(cmd, 'no_state');
    }
    if (typeof cmd.targetFaction !== 'string' || !cmd.targetFaction) {
      return this._reject(cmd, 'invalid_payload');
    }
    const result = sendDiplomaticGift(state, {
      faction: typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome',
      targetFaction: cmd.targetFaction,
      gold: cmd.gold ?? 0,
      grain: cmd.grain ?? 0,
      eventBus: this._eventBus,
    });
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }
    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {any} cmd
   */
  _handleFabricateCasusBelli(cmd) {
    const state = this._getGameState();
    if (!state) {
      return this._reject(cmd, 'no_state');
    }
    if (typeof cmd.targetFaction !== 'string' || !cmd.targetFaction) {
      return this._reject(cmd, 'invalid_payload');
    }
    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const result = fabricateCasusBelli(state, {
      faction: factionId,
      targetFaction: cmd.targetFaction,
      eventBus: this._eventBus,
    });
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }
    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {any} cmd
   */
  _handleOfferPeace(cmd) {
    const state = this._getGameState();
    if (!state) {
      return this._reject(cmd, 'no_state');
    }
    if (typeof cmd.targetFaction !== 'string' || !cmd.targetFaction) {
      return this._reject(cmd, 'invalid_payload');
    }
    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const terms = typeof cmd.terms === 'string' && cmd.terms ? cmd.terms : 'white_peace';
    const result = offerPeace(state, {
      faction: factionId,
      targetFaction: cmd.targetFaction,
      terms,
      eventBus: this._eventBus,
    });
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }
    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {ResolveCrisisStatementCommand} cmd
   */
  _handleResolveCrisisStatement(cmd) {
    if (!this._politicsModule) {
      return this._reject(cmd, 'no_politics_module');
    }
    if (typeof cmd.eventId !== 'string' || !cmd.eventId || !Number.isFinite(cmd.choiceIndex)) {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const mapGrid = this._unitsModule?._mapGrid || this._campaignModule?._mapGrid || null;
    const result = this._politicsModule.resolveCrisisStatement(
      factionId,
      cmd.eventId,
      Math.floor(cmd.choiceIndex),
      {
        unitsModule: this._unitsModule,
        mapGrid,
      }
    );
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {RecruitUnitCommand} cmd
   */
  _handleRecruitUnit(cmd) {
    if (!this._recruitmentModule) {
      return this._reject(cmd, 'no_recruitment_module');
    }
    if (typeof cmd.itemId !== 'string' || !cmd.itemId) {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const state = this._getGameState();
    if (state) {
      let unlock = { ok: true };
      if (cmd.itemId === 'legion') {
        unlock = checkLandUnitResearchUnlock(state, 'legio', factionId);
      } else if (
        cmd.itemId === 'transport' ||
        cmd.itemId === 'liburna' ||
        cmd.itemId === 'trireme' ||
        cmd.itemId === 'quinquereme'
      ) {
        unlock = checkShipResearchUnlock(state, cmd.itemId, factionId);
      }
      if (!unlock.ok) {
        return this._reject(cmd, unlock.reason || 'research_locked', unlock);
      }
    }

    const result = this._recruitmentModule.enqueueRecruitment({
      faction: factionId,
      itemId: cmd.itemId,
      cityId: typeof cmd.cityId === 'string' ? cmd.cityId : null,
      portId: typeof cmd.portId === 'string' ? cmd.portId : null,
    });
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {CancelRecruitmentCommand} cmd
   */
  _handleCancelRecruitment(cmd) {
    if (!this._recruitmentModule) {
      return this._reject(cmd, 'no_recruitment_module');
    }
    if (!Number.isFinite(cmd.orderId)) {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const result = this._recruitmentModule.cancelRecruitment({
      faction: factionId,
      orderId: Math.round(cmd.orderId),
    });
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {BuildShipCommand} cmd
   */
  _handleBuildShip(cmd) {
    if (!this._campaignModule) {
      return this._reject(cmd, 'no_campaign_module');
    }
    if (typeof cmd.shipClass !== 'string' || !cmd.shipClass) {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const state = this._getGameState();
    if (state) {
      const unlock = checkShipResearchUnlock(state, cmd.shipClass, factionId);
      if (!unlock.ok) {
        return this._reject(cmd, unlock.reason || 'research_locked', unlock);
      }
    }

    const portId = typeof cmd.portId === 'string' && cmd.portId ? cmd.portId : 'ostiaPort';
    const result = this._campaignModule.enqueueShipBuild({
      faction: factionId,
      portId,
      shipClass: cmd.shipClass,
    });
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {RecruitLandUnitCommand} cmd
   */
  _handleRecruitLandUnit(cmd) {
    if (!this._campaignModule) {
      return this._reject(cmd, 'no_campaign_module');
    }
    if (typeof cmd.landClass !== 'string' || !cmd.landClass) {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const state = this._getGameState();
    if (state) {
      const unlock = checkLandUnitResearchUnlock(state, cmd.landClass, factionId);
      if (!unlock.ok) {
        return this._reject(cmd, unlock.reason || 'research_locked', unlock);
      }
    }

    const cityId = typeof cmd.cityId === 'string' && cmd.cityId ? cmd.cityId : 'rome';
    const allegiance = cmd.allegiance === 'personal' ? 'personal' : 'senate';
    const result = this._campaignModule.enqueueLandUnitBuild({
      faction: factionId,
      cityId,
      landClass: cmd.landClass,
      allegiance,
    });
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {ConstructBuildingCommand} cmd
   */
  _handleConstructBuilding(cmd) {
    if (typeof cmd.buildingId !== 'string' || !cmd.buildingId) {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const cityId = typeof cmd.cityId === 'string' && cmd.cityId ? cmd.cityId : 'rome';

    const state = this._getGameState();
    if (state) {
      const mapGrid = this._unitsModule?._mapGrid || this._campaignModule?._mapGrid || null;
      const city = getCityById(state, cityId, mapGrid);
      if (city && city.faction === factionId && city.razed !== true) {
        const currentLevel = city.buildings?.[cmd.buildingId] || 0;
        const queue = state.factions?.[factionId]?.constructionQueue;
        let queued = 0;
        if (Array.isArray(queue)) {
          for (let i = 0; i < queue.length; i++) {
            const q = queue[i];
            if (q && q.cityId === city.id && q.buildingId === cmd.buildingId) {
              queued += 1;
            }
          }
        }
        const nextLevel = currentLevel + queued + 1;
        const spec = BUILDINGS_CATALOG[/** @type {keyof typeof BUILDINGS_CATALOG} */ (cmd.buildingId)];
        if (spec && nextLevel >= 1 && nextLevel <= spec.maxLevel) {
          const unlock = checkBuildingResearchUnlock(state, cmd.buildingId, nextLevel, factionId);
          if (!unlock.ok) {
            return this._reject(cmd, unlock.reason || 'research_locked', unlock);
          }
        }
      }
    }

    let result;
    if (this._campaignModule && typeof this._campaignModule.enqueueBuildingConstruction === 'function') {
      result = this._campaignModule.enqueueBuildingConstruction({
        faction: factionId,
        cityId,
        buildingId: cmd.buildingId,
      });
    } else {
      if (!state) {
        return this._reject(cmd, 'no_state');
      }
      result = enqueueBuildingConstruction(state, {
        faction: factionId,
        cityId,
        buildingId: cmd.buildingId,
        currentBaseTick: state?.units?.baseTicksProcessed || 0,
        mapGrid: this._unitsModule?._mapGrid || null,
        eventBus: this._eventBus,
      });
    }

    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {StartResearchCommand} cmd
   */
  _handleStartResearch(cmd) {
    const researchId = typeof cmd.researchId === 'string' && cmd.researchId ? cmd.researchId : undefined;
    const rawBranch =
      typeof cmd.branch === 'string' && cmd.branch
        ? cmd.branch
        : researchId
          ? researchId.split('_')[0]
          : '';
    if (!rawBranch) {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    let result;
    if (this._researchModule && typeof this._researchModule.startResearch === 'function') {
      result = this._researchModule.startResearch({
        faction: factionId,
        branch: rawBranch,
        researchId,
      });
    } else {
      const state = this._getGameState();
      if (!state) {
        return this._reject(cmd, 'no_state');
      }
      result = startResearch(state, {
        faction: factionId,
        branch: rawBranch,
        researchId,
        currentBaseTick: state?.units?.baseTicksProcessed || 0,
        eventBus: this._eventBus,
        mapGrid: this._unitsModule?._mapGrid || this._campaignModule?._mapGrid || null,
      });
    }

    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {MergeUnitsCommand} cmd
   */
  _handleMergeUnits(cmd) {
    if (!this._campaignModule) {
      return this._reject(cmd, 'no_campaign_module');
    }
    if (!Number.isFinite(cmd.targetUnitId) || !Array.isArray(cmd.sourceUnitIds)) {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const state = this._getGameState();
    if (state && !isArmyUnlocked(state, factionId)) {
      const unlock = checkMergeResearchUnlock(state, 2, factionId);
      return this._reject(cmd, unlock.reason || 'army_locked', unlock);
    }
    if (state && this._unitsModule) {
      const target = this._unitsModule.getUnitById(cmd.targetUnitId);
      if (target && target.alive && target.faction === factionId && target.domain === 'land') {
        let totalWeight = typeof target.cohortWeight === 'number' ? target.cohortWeight : 1;
        const seen = new Set([cmd.targetUnitId]);
        for (let i = 0; i < cmd.sourceUnitIds.length; i++) {
          const srcId = cmd.sourceUnitIds[i];
          if (seen.has(srcId)) continue;
          seen.add(srcId);
          const src = this._unitsModule.getUnitById(srcId);
          if (src && src.alive && src.faction === factionId && src.domain === 'land') {
            totalWeight += typeof src.cohortWeight === 'number' ? src.cohortWeight : 1;
          }
        }
        const unlock = checkMergeResearchUnlock(state, totalWeight, factionId);
        if (!unlock.ok) {
          return this._reject(cmd, unlock.reason || 'research_locked', unlock);
        }
      }
    }

    const allegiance =
      cmd.allegiance === 'personal' ? 'personal' : cmd.allegiance === 'senate' ? 'senate' : undefined;
    const result = this._campaignModule.mergeUnits({
      faction: factionId,
      targetUnitId: cmd.targetUnitId,
      sourceUnitIds: cmd.sourceUnitIds,
      allegiance,
    });
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    // Klientel-Legion per Merge (allegiance 'personal') zählt als Machtmissbrauch -> Unmut/Korruption
    if (state && result.allegiance === 'personal') {
      addCorruption(state, CURIA_CONFIG.CORRUPTION_MERGE_PERSONAL, factionId);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {DisbandUnitCommand} cmd
   */
  _handleDisbandUnit(cmd) {
    if (!Number.isFinite(cmd.unitId)) {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    if (factionId !== 'rome') {
      return this._reject(cmd, 'unauthorized_faction');
    }

    const result = this._unitsModule.disbandUnit(Math.round(cmd.unitId), factionId);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * Liefert den zentralen GameState aus den verdrahteten Modulen.
   */
  _getGameState() {
    return this._unitsModule?._gameState || this._campaignModule?._gameState || null;
  }

  /**
   * @param {AssignHeroCommand} cmd
   */
  _handleAssignHero(cmd) {
    const state = this._getGameState();
    if (!state) {
      return this._reject(cmd, 'no_state');
    }
    if (typeof cmd.heroId !== 'string' || !cmd.heroId || !Number.isFinite(cmd.unitId)) {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const result = assignHeroToUnit(state, cmd.heroId, cmd.unitId, factionId, this._eventBus);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {UnassignHeroCommand} cmd
   */
  _handleUnassignHero(cmd) {
    const state = this._getGameState();
    if (!state) {
      return this._reject(cmd, 'no_state');
    }
    if (typeof cmd.heroId !== 'string' || !cmd.heroId || !Number.isFinite(cmd.unitId)) {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const result = unassignHeroFromUnit(state, cmd.heroId, cmd.unitId, factionId, this._eventBus);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {AckHeroCardCommand} cmd
   */
  _handleAckHeroCard(cmd) {
    const state = this._getGameState();
    if (!state) {
      return this._reject(cmd, 'no_state');
    }
    if (typeof cmd.heroId !== 'string' || !cmd.heroId) {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const result = acknowledgeHeroCard(state, cmd.heroId, factionId, this._eventBus);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {DevUnlockHeroCommand} cmd
   */
  _handleDevUnlockHero(cmd) {
    const state = this._getGameState();
    if (!state) {
      return this._reject(cmd, 'no_state');
    }
    if (typeof cmd.heroId !== 'string' || !cmd.heroId) {
      return this._reject(cmd, 'invalid_payload');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const currentTick = state?.units?.baseTicksProcessed || 0;
    const result = unlockHero(state, cmd.heroId, currentTick, factionId, this._eventBus);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected', result);
    }

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * Entwickler-Sofortspawn: umgeht armyUnlocked/Dilectus, Forschung, Goldkosten und Bauzeiten
   * und spawnt die gewünschte Land- oder See-Einheit sofort nahe der Hauptstadt der Zielfraktion.
   *
   * @param {DevSpawnUnitCommand} cmd
   */
  _handleDevSpawnUnit(cmd) {
    const state = this._getGameState();
    if (!state || !this._unitsModule) {
      return this._reject(cmd, 'no_state');
    }

    const unitClass = typeof cmd.unitClass === 'string' ? cmd.unitClass : '';
    const landSpec = LAND_CLASSES[/** @type {import('../units/unitTypes.js').LandClassKey} */ (unitClass)] || null;
    const rawShipSpec = SHIP_CLASSES[/** @type {import('../units/unitTypes.js').ShipClassKey} */ (unitClass)] || null;
    const shipSpec = rawShipSpec && !rawShipSpec.isPoolOnly ? rawShipSpec : null;

    if (!landSpec && !shipSpec) {
      return this._reject(cmd, 'invalid_unit_class');
    }

    const spawnFaction =
      typeof cmd.targetFaction === 'string' && cmd.targetFaction
        ? cmd.targetFaction
        : typeof cmd.faction === 'string' && cmd.faction
          ? cmd.faction
          : 'rome';

    const factionObj = state.factions?.[spawnFaction];
    if (!factionObj) {
      return this._reject(cmd, 'invalid_faction');
    }
    if (factionObj.dissolved) {
      return this._reject(cmd, 'faction_dissolved');
    }

    const mapGrid = this._unitsModule._mapGrid || this._campaignModule?._mapGrid || null;
    if (!mapGrid) {
      return this._reject(cmd, 'no_map_grid');
    }

    const domain = landSpec ? 'land' : 'sea';
    const spawnTile = this._findDevSpawnTile(state, mapGrid, spawnFaction, domain);
    if (!spawnTile) {
      return this._reject(cmd, 'no_valid_spawn_tile');
    }

    let unit;
    if (landSpec) {
      const unitType = landArmyTypeOf(spawnFaction);
      const unitName =
        this._campaignModule && typeof this._campaignModule._allocateNextLandUnitName === 'function'
          ? this._campaignModule._allocateNextLandUnitName(landSpec.key)
          : `DEV ${landSpec.label}`;

      unit = this._unitsModule.spawnUnit({
        name: unitName,
        faction: spawnFaction,
        allegiance: 'senate',
        type: unitType,
        landClass: landSpec.key,
        heroId: null,
        col: spawnTile.col,
        row: spawnTile.row,
      });
    } else if (shipSpec) {
      const unitType = spawnFaction === 'carthage' ? 'carthageFleet' : 'fleet';
      unit = this._unitsModule.spawnUnit({
        name: `Classis ${shipSpec.label}`,
        faction: spawnFaction,
        allegiance: 'senate',
        type: unitType,
        shipClass: shipSpec.key,
        shipCount: 1,
        heroId: null,
        col: spawnTile.col,
        row: spawnTile.row,
      });
    } else {
      return this._reject(cmd, 'invalid_unit_class');
    }

    unit.prevPos = { ...unit.currPos };
    unit.state = 'idle';
    unit.fogDirty = true;
    if (factionObj.fogOfWar) {
      factionObj.fogOfWar.fogDirty = true;
    }

    const result = {
      ok: true,
      unit,
      faction: spawnFaction,
      unitClass,
      domain,
    };

    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * Sucht deterministisch ein gültiges passierbares Land- oder See-Tile nahe der Hauptstadt einer Fraktion.
   * @param {any} state
   * @param {any} mapGrid
   * @param {string} factionId
   * @param {'land' | 'sea'} domain
   * @returns {{ col: number, row: number } | null}
   */
  _findDevSpawnTile(state, mapGrid, factionId, domain) {
    const factionObj = state?.factions?.[factionId];

    // 1) Bei See-Einheiten zuerst eigenen Hafen / Ostia-Hafen prüfen
    if (domain === 'sea') {
      if (Array.isArray(factionObj?.ports) && typeof mapGrid.getPort === 'function') {
        for (let i = 0; i < factionObj.ports.length; i++) {
          const port = mapGrid.getPort(factionObj.ports[i]);
          if (port && mapGrid.isPassable(port.col, port.row, 'sea')) {
            return { col: Math.round(port.col), row: Math.round(port.row) };
          }
        }
      }
      if (factionId === 'rome' && typeof mapGrid.getPoi === 'function') {
        const ostia = mapGrid.getPoi('ostiaPort');
        if (ostia && mapGrid.isPassable(ostia.col, ostia.row, 'sea')) {
          return { col: Math.round(ostia.col), row: Math.round(ostia.row) };
        }
      }
    }

    // 2) Hauptstadt der Zielfraktion auflösen
    let anchor = null;
    if (Array.isArray(factionObj?.cities) && typeof mapGrid.getCity === 'function') {
      for (let i = 0; i < factionObj.cities.length; i++) {
        const city = mapGrid.getCity(factionObj.cities[i]);
        if (city && city.razed !== true && city.type !== 'camp') {
          anchor = city;
          break;
        }
      }
    }
    if (!anchor && typeof mapGrid.getAllCities === 'function') {
      const allCities = mapGrid.getAllCities();
      for (let i = 0; i < allCities.length; i++) {
        const city = allCities[i];
        if (city && city.faction === factionId && city.razed !== true && city.type !== 'camp') {
          anchor = city;
          break;
        }
      }
    }
    if (!anchor && factionId === 'rome' && typeof mapGrid.getPoi === 'function') {
      anchor = mapGrid.getPoi('rome');
    }
    if (!anchor) return null;

    const baseCol = Math.round(anchor.col);
    const baseRow = Math.round(anchor.row);
    if (mapGrid.isPassable(baseCol, baseRow, domain)) {
      return { col: baseCol, row: baseRow };
    }

    const maxRadius = domain === 'sea' ? 24 : 10;
    for (let radius = 1; radius <= maxRadius; radius++) {
      for (let dr = -radius; dr <= radius; dr++) {
        for (let dc = -radius; dc <= radius; dc++) {
          if (Math.abs(dc) !== radius && Math.abs(dr) !== radius) continue;
          const c = baseCol + dc;
          const r = baseRow + dr;
          if (mapGrid.isPassable(c, r, domain)) {
            return { col: c, row: r };
          }
        }
      }
    }

    return null;
  }

  /**
   * Leichtgewichtiger Entwickler-Live-Hook für Ressourcen, Politik, Forschung & ausgewählte Einheit.
   * Funktioniert jederzeit (auch in der Pause).
   *
   * @param {any} cmd
   */
  _handleDevSetValue(cmd) {
    const state = this._getGameState();
    if (!state) {
      return this._reject(cmd, 'no_state');
    }

    const factionId = typeof cmd.faction === 'string' && cmd.faction ? cmd.faction : 'rome';
    const factionObj = state.factions?.[factionId];
    if (!factionObj) {
      return this._reject(cmd, 'invalid_faction');
    }

    const action = typeof cmd.action === 'string' ? cmd.action : '';
    const politics = ensureCuriaPolitics(factionObj);
    let message = '';

    if (action === 'add_gold') {
      const delta = Number.isFinite(cmd.amount) ? Math.round(cmd.amount) : 0;
      if (politics) {
        politics.treasury = Math.max(0, Math.round(politics.treasury + delta));
      }
      message = delta >= 0 ? `DEV: +${delta} Gold` : `DEV: ${delta} Gold`;
      if (this._eventBus) {
        this._eventBus.emit('politics:curiaUpdated', { factionId, treasury: politics?.treasury ?? 0 });
      }
    } else if (action === 'add_grain') {
      const delta = Number.isFinite(cmd.amount) ? Math.round(cmd.amount) : 200;
      const maxGrain = typeof factionObj.maxGrain === 'number' && factionObj.maxGrain > 0 ? factionObj.maxGrain : 200;
      factionObj.grain = Math.max(0, Math.min(maxGrain, Math.round((factionObj.grain || 0) + delta)));
      message = `DEV: +${delta} Getreide (${factionObj.grain}/${maxGrain})`;
    } else if (action === 'senate_loyal_30') {
      if (politics) {
        politics.factions.optimates = 100;
        politics.factions.populares = 100;
        politics.factions.militarists = 100;
        politics.speechBonus = 0;
        syncSenateFromCuria(factionObj);
      }
      message = 'DEV: Senat auf 30/30 loyale Sitze gesetzt';
      if (this._eventBus) {
        this._eventBus.emit('politics:curiaUpdated', { factionId });
      }
    } else if (action === 'unlock_all_research') {
      factionObj.armyUnlocked = true;
      const research = ensureResearchState(factionObj);
      const hadEco4 = research.levels.economy >= 4;
      research.levels.economy = 4;
      research.levels.army = 4;
      research.levels.navy = 4;
      research.active = null;
      if (!hadEco4 && typeof factionObj.maxGrain === 'number') {
        factionObj.maxGrain += 100;
      }
      message = 'DEV: Alle Forschungen (Stufe IV) & Heer freigeschaltet';
      if (this._eventBus) {
        this._eventBus.emit('research:completed', {
          faction: factionId,
          branch: 'army',
          level: 4,
          completedAtBaseTick: state?.units?.baseTicksProcessed || 0,
          toastText: message,
        });
      }
    } else if (action === 'heal_unit') {
      if (!this._unitsModule || !Number.isFinite(cmd.unitId)) {
        return this._reject(cmd, 'invalid_unit');
      }
      const unit = this._unitsModule.getUnitById(cmd.unitId);
      if (!unit || !unit.alive) {
        return this._reject(cmd, 'not_found');
      }
      unit.hp = unit.maxHp;
      message = `DEV: ${unit.name} voll geheilt (${unit.hp}/${unit.maxHp} HP)`;
    } else if (action === 'finish_forming') {
      if (!this._unitsModule || !Number.isFinite(cmd.unitId)) {
        return this._reject(cmd, 'invalid_unit');
      }
      const unit = this._unitsModule.getUnitById(cmd.unitId);
      if (!unit || !unit.alive) {
        return this._reject(cmd, 'not_found');
      }
      unit.formingUntilBaseTick = 0;
      if (unit.state === 'forming') {
        unit.state = 'idle';
      }
      message = `DEV: Formierung von ${unit.name} sofort abgeschlossen`;
    } else {
      return this._reject(cmd, 'unknown_dev_action');
    }

    const result = { ok: true, action, faction: factionId, message };
    if (this._eventBus) {
      this._eventBus.emit('command:executed', { command: cmd, result });
    }
    return result;
  }

  /**
   * @param {any} cmd
   * @param {string} reason
   * @param {any} [extra]
   */
  _reject(cmd, reason, extra = null) {
    const result =
      extra && typeof extra === 'object'
        ? { ...extra, ok: false, reason }
        : { ok: false, reason };
    if (this._eventBus) {
      this._eventBus.emit('command:rejected', { command: cmd, result });
    }
    return result;
  }
}

/**
 * Zentrale exportierte Dispatch-Funktion (delegiert an den aktiven CommandDispatcher).
 * @param {GameCommand} cmd
 */
export function dispatchCommand(cmd) {
  if (!activeDispatcher) {
    return { ok: false, reason: 'no_dispatcher' };
  }
  return activeDispatcher.dispatch(cmd);
}
