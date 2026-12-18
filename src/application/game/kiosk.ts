import { branches, working } from '@shared/network'
import { legacyLevels } from '@domain/development/levels'
import { kopecks } from '@shared/money'
import type { CommandResult, PlayerAction, SimulationAction, SimulationRequest, SimulationState, Visit } from '@shared/economy'
import { simulationReport } from '../simulation/report'
import type { ProductId } from '@shared/product'
import { CATALOG } from '@domain/catalog'
import { INITIAL_CAPITAL } from '@domain/finance/kiosk'
import { Refusal } from '@domain/inventory/stock'
import { firstDayOffers } from '@domain/purchasing/purchase'
import type { MorningPlan } from '../ports/save'
import { checkout, execute } from '../commands/execute'
import { checkKey, checkPending, queueRuleChecks } from '../commands/automation'
import { snapshot, Transaction, type Entry } from '../journal/ledger'
import type { JournalRequest } from '@shared/journal'
import { journalPage, journalTotals } from '../journal/search'
import { salesStatistics } from '../journal/statistics'
import { journalCard } from '../journal/card'
import { compareDays, dailySummaries } from '../reconciliation/daily'
import { audit } from '../reconciliation/audit'
import { periodReport } from '../reconciliation/period'
import { reconcile, replay } from '../reconciliation/replay'
import type { Archive, CommandRecord, Delta, Progress } from '../ports/save'

type Catalog = ReadonlyArray<typeof CATALOG[number]>

function start(gameId: string, catalog: Catalog) {
  const stock = catalog.filter(row => row.availableFromStage === 'kiosk').map(item => ({
    ...item, quantity: 0, retailPrice: item.initialRetailPrice, ownedTotalCost: kopecks(0),
    confirmedLossBounds: null,
  }))
  const tx = new Transaction({
    gameId, storeId: 'store_001', day: 1, revision: 0, phase: 'morning', gameTimeMs: 0,
    speed: 1, isPaused: false, priorProfit: kopecks(0), recovery: null, regularDays: 3, purchasedToday: false,
    cashBalance: kopecks(0), personalBalance: kopecks(0), maintenanceDebt: kopecks(0),
    stock, cart: [], offers: firstDayOffers(stock), achievements: [], earnedOn: [1],
    paidReceiptCount: 0, revenue: kopecks(0), costOfGoodsSold: kopecks(0), accrued: kopecks(0),
    lastEventSequence: 0, lastOperationSequence: 0, supplyCount: 0,
  }, 'initial_capital:' + gameId)
  tx.post({ type: 'initial_capital', amount: INITIAL_CAPITAL }, 'system', INITIAL_CAPITAL)
  return tx
}

function signature(action: PlayerAction | SimulationAction) {
  // Порядок свойств объекта не меняет смысл повторно доставленной команды.
  return JSON.stringify(action, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value)
}

export class JournalError extends Error {
  constructor(readonly issues: string[]) {
    super('Расхождение при сверке журнала')
  }
}

export function createKiosk(gameId: string, plan: Visit[], catalog: Catalog = CATALOG) {
  const initial = start(gameId, catalog)
  return restoreKiosk({ day: initial.day, plan, nextVisit: 0, closed: null },
    { history: initial.entries, commands: [] })
}

export function restoreKiosk(progress: Progress, archive: Archive) {
  const { day, plan, nextVisit: cursor, closed: settlement } = structuredClone(progress)
  let visits = plan
  if (new Set(visits.map(visit => visit.id)).size !== visits.length) {
    throw new RangeError('Повтор идентификатора визита')
  }
  const commands = new Map<string, CommandRecord>(archive.commands)
  const history: Entry[] = structuredClone(archive.history)
  if (day.earnedOn === undefined) Object.assign(day, legacyLevels(history, day.day))
  else if (day.earnedOn.length === 8) day.earnedOn = legacyLevels(history, day.day).earnedOn
  const checked = new Set(history.filter(e => e.type === 'rule_checked').map(e => e.commandId))
  // В сохранениях 19.2 доступная сумма при пропуске есть только в записи включения.
  for (const rule of day.automationRules ?? []) {
    if (!rule.enabled || rule.retryAvailableCash !== undefined) continue
    const last = history.findLast(e => (e.type === 'rule_saved' || e.type === 'rule_checked') && e.rule.id === rule.id)
    if (last?.type === 'rule_saved' && last.evaluation?.result === 'cash') {
      rule.retryAvailableCash = last.evaluation.availableCash
    }
  }
  for (const task of day.pendingRuleChecks ?? []) {
    const parent = history.find(e => e.id === task.parentEventId)
    if (!parent || parent.day !== day.day || parent.phase !== day.phase ||
      (parent.type !== 'morning_opened' && (parent.storeId !== task.storeId ||
        !['sale', 'purchase', 'transfer_in', 'transfer_out'].includes(parent.type)))) {
      throw new JournalError(['rule_trigger'])
    }
  }
  let current = day
  let nextVisit = cursor
  let failure: JournalError | undefined
  let closed = settlement

  function commit(tx: Transaction) {
    queueRuleChecks(tx)
    const journal = [...history, ...tx.entries]
    const check = reconcile(tx.day, journal)
    if (!check.ok) {
      failure = new JournalError(check.issues)
      throw failure
    }
    history.push(...tx.entries)
    current = tx.day
  }

  function checkNextRule() {
    if (failure) throw failure
    const task = current.pendingRuleChecks?.[0]
    if (!task) return false
    const key = checkKey(task)
    // После загрузки решение сохраняет режим вызвавшего его чека или поставки.
    const parent = history.findLast(entry => entry.id === task.parentEventId)
    if (!parent) throw new JournalError(['rule_trigger'])
    const tx = new Transaction(current, key, parent.executionMode)
    checkPending(tx, task, checked.has(key))
    commit(tx)
    checked.add(key)
    return true
  }

  function completeChecks() {
    while (checkNextRule()) { /* В режиме без IndexedDB проводим очередь синхронно. */ }
  }

  function serveNext(saveBeforeChecks = false, mode: Entry['executionMode'] = 'normal') {
    if (failure) throw failure
    completeChecks()
    const visit = visits[nextVisit]
    if (!visit || current.phase !== 'trading') return false
    const tx = new Transaction(current, 'sale:' + visit.id, mode)
    checkout(tx, visit)
    commit(tx)
    nextVisit++
    if (!saveBeforeChecks) completeChecks()
    return true
  }

  function previousResult(commandId: string, input: PlayerAction | SimulationAction): CommandResult | undefined {
    const previous = commands.get(commandId)
    if (!previous) return
    if (previous.signature === signature(input)) return structuredClone(previous.result)
    return { status: 'conflict', commandId, processedRevision: current.revision,
      operationIds: [], reason: 'command_conflict' }
  }

  async function saveSimulationResult(request: SimulationRequest, result: CommandResult, delta: Delta,
    save: (delta: Delta) => Promise<void>, stopId?: string) {
    const record = { signature: signature(request), result }
    if (stopId) {
      const simulationId = request.name === 'resume_simulation' ? request.simulationId : result.commandId
      delta.stopResult = { signature: signature({ name: 'stop_simulation', simulationId }),
        result: { ...result, commandId: stopId } }
    }
    await save({ ...delta, simulationResult: record })
    commands.set(result.commandId, structuredClone(record))
    if (delta.stopResult) commands.set(delta.stopResult.result.commandId, structuredClone(delta.stopResult))
    return result
  }

  function command(commandId: string, input: PlayerAction, morning?: MorningPlan, saveBeforeChecks = false,
    mode: Entry['executionMode'] = 'normal'): CommandResult {
    const previous = previousResult(commandId, input)
    if (previous) return previous
    const key = signature(input)
    if (failure) throw failure
    completeChecks()
    const action = structuredClone(input)
    if (action.name === 'finish_trading') {
      if (closed) {
        const result = { ...closed, commandId }
        commands.set(commandId, { signature: key, result })
        return structuredClone(result)
      }
      // Касса обслуживает очередь последовательно. Закрытие дня — отдельное действие.
      while (serveNext(false, mode)) { /* очередной визит уже проведён */ }
    }
    let tx = new Transaction(current, commandId, mode)
    let refusal: Refusal | undefined
    try {
      execute(tx, action, morning, visits)
    } catch (error) {
      if (!(error instanceof Refusal || error instanceof RangeError)) throw error
      refusal = error instanceof Refusal ? error : new Refusal('number_out_of_range')
      tx = new Transaction(current, commandId, mode)
      const target = action.name === 'transfer_money' ? action.fromStoreId : 'storeId' in action ? action.storeId : undefined
      tx.point = working(tx.day).find(p => p.storeId === target) ?? tx.day
      if (current.phase === 'morning' && action.name === 'purchase_products' &&
        !['unavailable_product', 'duplicate_product', 'invalid_quantity', 'empty_cart'].includes(refusal.code)) {
        if (!['wrong_store', 'wrong_phase'].includes(refusal.code)) tx.point.cart = action.items
      }
      tx.event({ type: 'command_refused', reason: refusal.code, details: refusal.details })
    }
    const changedDay = tx.day.day !== current.day
    commit(tx)
    if (changedDay && morning) {
      visits = morning.plan
      nextVisit = 0
      closed = null
    }
    const result: CommandResult = {
      commandId, processedRevision: current.revision, operationIds: tx.operationIds,
      ...(refusal ? { status: 'refused', reason: refusal.code, details: refusal.details }
        : { status: 'accepted' }),
    }
    commands.set(commandId, { signature: key, result })
    if (action.name === 'finish_trading' && !refusal) closed = result
    if (!saveBeforeChecks) completeChecks()
    return structuredClone(result)
  }

  function page(after = 0, limit = 50, productId?: ProductId, through = current.lastEventSequence) {
    const end = Math.min(through, current.lastEventSequence)
    const found = history.slice(after, end).filter(row => !productId ||
      ('items' in row && row.items.some(item => item.productId === productId)) ||
      ('productId' in row && row.productId === productId) ||
      (row.type === 'visit_refused' && row.visit.requests.some(item => item.productId === productId)))
    const entries = found.slice(0, limit)
    return structuredClone({ entries, through: end,
      next: found.length > limit ? entries.at(-1)?.eventSequence : null })
  }

  function details(type: 'operation' | 'receipt' | 'supply' | 'visit', id: string) {
    const row = history.find(entry => {
      switch (type) {
        case 'operation': return 'sequence' in entry && entry.id === id
        case 'receipt': return entry.type === 'sale' && entry.receiptId === id
        case 'supply': return entry.type === 'purchase' ? entry.supplyId === id :
          entry.type === 'consignment_received' && entry.batchId === id
        case 'visit': return 'visit' in entry && entry.visit.id === id
      }
    })
    return structuredClone(row ?? null)
  }

  function journal(query: JournalRequest, run?: SimulationState) {
    switch (query.name) {
      case 'simulation_report':
        return { report: run && run.id === query.simulationId && run.lastConfirmedSequence === query.through &&
          run.status !== 'running' ? simulationReport(current, history, run) : null }
      case 'sales_statistics': return salesStatistics(current, query, history.flatMap(entry =>
        entry.day >= (query.start ?? query.day) && entry.day <= query.day && entry.storeId === query.storeId && 'visit' in entry ? [entry.visit] : []))
      case 'journal_page': return journalPage(history, query.filter, query.before, query.limit)
      case 'journal_totals': return journalTotals(history, query.filter, query.before)
      case 'journal_card': return { card: journalCard(history, query.id, query.through) }
      case 'audit_period': {
        const report = audit(current, history, query)
        if (report.status === 'mismatch' && query.through === current.lastEventSequence && query.end === current.day) {
          failure = new JournalError(report.issues)
        }
        return report
      }
    }
  }

  return {
    command, previousResult, saveSimulationResult, page, details, serveNext, checkNextRule, journal,
    nextServiceTime: () => visits[nextVisit]?.serviceTimeMs,
    lastEventSequence: () => current.lastEventSequence,
    compareDays: (stored: Parameters<typeof compareDays>[1], storeId?: string) =>
      compareDays(storeId ? history.filter(e => e.storeId === storeId) : history, stored),
    dayEntries: (number: number) => structuredClone(history.filter(row => row.day === number)),
    setTime(ms: number) {
      if (current.phase !== 'trading' || !Number.isSafeInteger(ms) || ms < current.gameTimeMs
        || ms > 120000 || ms >= (visits[nextVisit]?.serviceTimeMs ?? Infinity)) {
        throw new RangeError('Отметка не соответствует очереди')
      }
      current.gameTimeMs = ms
    },
    progress: (): Progress => structuredClone({ day: current, plan: visits, nextVisit, closed }),
    delta: (after: number, id?: string): Delta => structuredClone({
      day: current, nextVisit, closed, entries: history.slice(after),
      ...(current.phase === 'evening' ? {
        summary: dailySummaries(history).get(current.day),
        ...(current.second ? { stores: [current, ...branches(current)].map(point =>
          dailySummaries(history.filter(e => e.storeId === point.storeId)).get(current.day)) } : {}),
      } : {}),
      command: id ? commands.get(id) ?? null : null,
    }),
    snapshot: () => structuredClone(snapshot(current)),
    result: (id: string) => structuredClone(commands.get(id)?.result ?? null),
    period: (start: number, end: number) => periodReport(current, history, start, end),
    report: (fromSequence?: number) => replay(history, fromSequence),
    reconciliation: () => reconcile(current, history),
    changes: (after: number) => history.slice(after).map(row => ({
      id: row.id, type: row.type, eventSequence: row.eventSequence,
      operationId: 'sequence' in row ? row.id : null,
    })),
  }
}

export type Kiosk = ReturnType<typeof createKiosk>
