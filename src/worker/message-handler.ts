import type { MorningPlan } from '@application/ports/save'
import { dayHistory } from './street'
import { JournalError, type Kiosk } from '@application/game/kiosk'
import { isSnapshotQuery, PROTOCOL_VERSION } from '@contracts/worker-messages'
import { isEconomyRequest, record, type CommitBatch, type GameSnapshot, type Query } from '@contracts/economy'

function read(game: Kiosk, query: Query) {
  switch (query.name) {
    case 'simulation_report':
    case 'get_adaptation_history':
    case 'journal_page':
    case 'journal_totals':
    case 'journal_card':
    case 'audit_period': return game.journal(query)
    case 'get_period_report': return game.period(query.start, query.end)
    case 'get_day_history': return dayHistory(game.dayEntries(query.day))
    case 'get_game_snapshot': return game.snapshot()
    case 'get_command_result': return game.result(query.id)
    case 'get_journal_page': return game.page(query.after, query.limit, query.productId, query.through)
    case 'get_operation_details': return game.details('operation', query.id)
    case 'get_receipt_details': return game.details('receipt', query.id)
    case 'get_supply_details': return game.details('supply', query.id)
    case 'get_visit_details': return game.details('visit', query.id)
    case 'get_financial_report': return game.report(query.fromSequence)
    case 'get_reconciliation': return game.reconciliation()
  }
}

function changes(before: GameSnapshot, after: GameSnapshot) {
  const values: Partial<GameSnapshot> = {}
  if (before.automationRules && !after.automationRules) values.automationRules = []
  for (const key of Object.keys(after) as (keyof GameSnapshot)[]) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      Object.assign(values, { [key]: after[key] })
    }
  }
  return values
}

export function commitBatch(game: Kiosk, before: GameSnapshot, after: GameSnapshot,
  result: CommitBatch['commandResult']): CommitBatch {
  const events = game.changes(before.lastEventSequence)
  const range = { fromRevision: before.revision, toRevision: after.revision }
  return {
    ...range, batchId: after.gameId + ':' + after.revision, commandResult: result,
    statePatch: { ...range, changes: changes(before, after) },
    events, operationIds: events.flatMap(row => row.operationId ? [row.operationId] : []),
  }
}

export function createHandler(game: Kiosk, sessionId: string, saveBeforeChecks = false) {
  return (data: unknown, before = game.snapshot(), morning?: MorningPlan) => {
    const { gameId, revision } = before
    const base = { protocolVersion: PROTOCOL_VERSION, messageId: crypto.randomUUID(),
      requestId: record(data) && typeof data.requestId === 'string' ? data.requestId : null }
    function error(code: string, issues?: string[]) {
      return { ...base, type: 'error' as const, payload: { code, issues } }
    }
    if (!record(data) || data.protocolVersion !== PROTOCOL_VERSION) return error('protocol_mismatch')
    // Первый запрос клиента ещё не знает идентификаторы игры и сеанса.
    const response = { ...base, gameId, sessionId }
    if (isSnapshotQuery(data) && !('gameId' in data) && !('sessionId' in data)) {
      return { ...response, type: 'query_result' as const, revision, payload: before }
    }
    if (!isEconomyRequest(data)) return error('invalid_request')
    if (data.gameId !== gameId || data.sessionId !== sessionId) return error('wrong_session')
    try {
      if (data.type === 'query') {
        const range = 'filter' in data.payload ? data.payload.filter : data.payload
        if (('through' in range && (range.through ?? 0) > before.lastEventSequence) ||
          ('end' in range && range.end > before.day)) return error('invalid_period')
        return { ...response, type: 'query_result' as const, revision, payload: read(game, data.payload) }
      }
      const result = game.command(data.commandId, data.payload, morning, saveBeforeChecks)
      const after = game.snapshot()
      const message = { ...response, commandId: data.commandId, revision: after.revision }
      if (revision === after.revision) {
        return { ...message, type: 'command_result' as const, payload: result }
      }
      return { ...message, type: 'commit_batch' as const, payload: commitBatch(game, before, after, result) }
    } catch (reason) {
      return reason instanceof JournalError ? error('journal_mismatch', reason.issues) : error('internal_error')
    }
  }
}
