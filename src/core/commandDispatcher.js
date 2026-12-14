// @ts-check

/**
 * Zentrales Command-Pattern (Multiplayer-Vorbereitung).
 *
 * Alle Spieler-Aktionen (Input, UI, künftige Netzwerk-Events) werden als
 * schlichte, JSON-fähige Befehlsobjekte über dispatchCommand(cmd) geleitet:
 * - { type: 'MOVE_UNIT', faction: 'rome', unitId, targetCol, targetRow }
 * - { type: 'CANCEL_ORDER', faction: 'rome', unitId }
 * - { type: 'SET_PATROL_ZONE', faction: 'rome', unitId, centerCol, centerRow }
 * - { type: 'ATTACK_UNIT', faction: 'rome', unitId, targetUnitId }
 * - { type: 'RESOLVE_DILEMMA', faction: 'rome', dilemmaId, choiceId }
 * - { type: 'BIND_UNIT_PERSONAL', faction: 'rome', unitId }
 * - { type: 'SUBVERT_SENATE', faction: 'rome' }
 * - { type: 'ABOLISH_SENATE_AUTHORITY', faction: 'rome' }
 */

/** @type {CommandDispatcher | null} */
let activeDispatcher = null;

/**
 * @typedef {{ type: 'MOVE_UNIT', faction: string, unitId: number, targetCol: number, targetRow: number }} MoveUnitCommand
 * @typedef {{ type: 'CANCEL_ORDER', faction: string, unitId: number }} CancelOrderCommand
 * @typedef {{ type: 'SET_PATROL_ZONE', faction: string, unitId: number, centerCol: number, centerRow: number }} SetPatrolZoneCommand
 * @typedef {{ type: 'ATTACK_UNIT', faction: string, unitId: number, targetUnitId: number }} AttackUnitCommand
 * @typedef {{ type: 'RESOLVE_DILEMMA', faction: string, dilemmaId: string, choiceId: string }} ResolveDilemmaCommand
 * @typedef {{ type: 'BIND_UNIT_PERSONAL', faction: string, unitId: number }} BindUnitPersonalCommand
 * @typedef {{ type: 'SUBVERT_SENATE', faction: string }} SubvertSenateCommand
 * @typedef {{ type: 'ABOLISH_SENATE_AUTHORITY', faction: string }} AbolishSenateAuthorityCommand
 * @typedef {MoveUnitCommand | CancelOrderCommand | SetPatrolZoneCommand | AttackUnitCommand | ResolveDilemmaCommand | BindUnitPersonalCommand | SubvertSenateCommand | AbolishSenateAuthorityCommand} GameCommand
 */

export class CommandDispatcher {
  /**
   * @param {object} params
   * @param {import('../units/unitsModule.js').UnitsModule} params.unitsModule
   * @param {import('../gameplay/politicsModule.js').PoliticsModule | null} [params.politicsModule]
   * @param {import('./eventBus.js').EventBus} [params.eventBus]
   */
  constructor({ unitsModule, politicsModule = null, eventBus = null }) {
    this._unitsModule = unitsModule;
    this._politicsModule = politicsModule;
    this._eventBus = eventBus;
    activeDispatcher = this;
  }

  /**
   * @param {import('../gameplay/politicsModule.js').PoliticsModule | null} politicsModule
   */
  setPoliticsModule(politicsModule) {
    this._politicsModule = politicsModule;
  }

  /**
   * Validiert und führt einen JSON-fähigen Spielbefehl lokal aus.
   * @param {GameCommand} cmd
   * @returns {{ ok: boolean, reason?: string, unitId?: number, pathLength?: number, etaDays?: number }}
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
      return this._reject(cmd, result.reason || 'rejected');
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

    if (target.domain !== unit.domain) {
      return this._reject(cmd, 'domain_mismatch');
    }

    const result = this._unitsModule.issueAttackUnitOrder(unit.id, target.id);
    if (!result.ok) {
      return this._reject(cmd, result.reason || 'rejected');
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
   * @param {any} cmd
   * @param {string} reason
   */
  _reject(cmd, reason) {
    const result = { ok: false, reason };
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
