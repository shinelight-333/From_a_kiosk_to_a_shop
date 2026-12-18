import { branches, expansionId, working, OPENING, SECOND, START_TRANSFER } from '@shared/network'
import { isStore } from '@domain/development/store-upgrade'
import Dexie from 'dexie'
import { arrivalTime } from '@shared/economy'
import type { Archive, Delta, SavedGame } from '@application/ports/save'
import { SaveError } from '@application/ports/save'
import { locations, RULES_VERSION, SAVE_VERSION } from './format'

// Все функции записи вызываются только внутри транзакции активной игры.
export function rows(db: Dexie, table: string, id: string) {
  return db.table(table).where(':id').between([id], [id, Dexie.maxKey])
}

export async function active(db: Dexie): Promise<string | null> {
  const pointer = await db.table('appMeta').get('activeGame')
  if (!pointer && !(await db.table('games').count())) {
    for (const table of db.tables) {
      if (await table.count()) throw new SaveError('corrupt', 'Обнаружены данные без активной игры.')
    }
    return null
  }
  if (!pointer?.gameId) throw new SaveError('corrupt', 'Не найдена ссылка на активное прохождение.')
  return pointer.gameId
}

export async function writeDelta(db: Dexie, delta: Delta, savedAt: string, previous?: SavedGame) {
  const { day: state, entries, nextVisit, closed, command } = delta
  const { gameId, storeId, day, stock, cart, personalBalance, achievements, phase, gameTimeMs,
    revision, lastOperationSequence, lastEventSequence, cashBalance, maintenanceDebt,
    paidReceiptCount, supplyCount, revenue, accrued, costOfGoodsSold } = state
  const scope = { gameId, storeId, day }
  const reason = !previous ? 'game_created' : entries.some(row => row.type === 'day_closed')
    ? 'day_closed' : entries.some(row => 'sequence' in row) ? 'economic_action' : 'command_completed'
  if (delta.simulation) {
    await db.table('simulations').put(delta.simulation)
    await db.table('activeSessions').update(gameId, { lastActivityAt: Date.now() })
  }
  if (delta.morning) await writePlan(db, { day: state, ...delta.morning })
  if (state.recovery) {
    const { id, batchId, items, ...terms } = state.recovery
    await db.table('recoveries').put({ gameId, id, ...terms, batchId, activeGameId: gameId })
    await db.table('recoveryBatches').put({ gameId, id: batchId, items, recoveryId: id, storeId: terms.storeId,
      ...(items.some(i => i.quantity) ? { activeGameId: gameId } : {}) })
  } else if (previous?.day.recovery) {
    const { id, batchId } = previous.day.recovery
    await db.table('recoveries').update([gameId, id], { activeGameId: undefined, endDay: day })
    await db.table('recoveryBatches').update([gameId, batchId], { activeGameId: undefined,
      items: previous.day.recovery.items.map(i => ({ ...i, quantity: 0 })) })
  }
  await db.table('games').put({
    id: gameId, schemaVersion: SAVE_VERSION, rulesVersion: RULES_VERSION, status: 'active', savedAt,
    ...(delta.simulation && delta.simulation.status !== 'returned' ? { simulationId: delta.simulation.id } : {}),
    currentDay: day, phase, gameTimeMs, revision, lastOperationSequence, lastEventSequence,
    checkpointReason: reason, speed: state.speed, isPaused: state.isPaused,
    player: { personalBalance }, business: { locations: [...locations(state.second),
      ...(state.others ?? []).map(({ storeId, activationDay }) => ({ storeId, activationDay }))], victory: state.victory,
      waiting: state.waiting, levelsVersion: 2, earnedOn: state.earnedOn, discountFrom: state.discountFrom,
      ...(state.ruleDefaults ? { ruleDefaults: state.ruleDefaults } : {}),
      stage: state.second ? 'network' : isStore(state) ? 'store' : 'kiosk',
      recoveryId: state.recovery?.id, regularDays: state.regularDays },
  })
  await db.table('stores').put({ gameId, id: storeId, status: 'active', cashBalance,
    maintenanceDebt, paidReceiptCount, supplyCount })
  await db.table('storeDayStates').put({ ...scope, isTradingDay: phase !== 'morning',
    pendingRuleChecks: state.pendingRuleChecks?.filter(task => task.storeId === storeId) ?? [],
    ...(delta.summary ? { summary: delta.stores?.[0] ?? delta.summary } : {}),
    ...(delta.stores ? { networkSummary: delta.summary } : {}),
    revenue, accrued, costOfGoodsSold, nextVisit, closed,
    purchasedToday: state.purchasedToday, priorProfit: state.priorProfit })
  if (!previous || delta.morning || JSON.stringify(previous.day.cart) !== JSON.stringify(cart)) {
    await db.table('purchaseCarts').put({ ...scope, items: cart })
  }
  for (const item of stock) {
    const old = previous?.day.stock.find(row => row.id === item.id)
    if (old && JSON.stringify(old) === JSON.stringify(item)) continue
    await db.table('stockPositions').put({ gameId, storeId, productId: item.id, ...item })
  }
  for (const [index, other] of branches(state).entries()) {
    const prior = previous && branches(previous.day)[index]
    const id = other.storeId
    const active = day >= other.activationDay
    await db.table('storeDayStates').put({ gameId, day, storeId: id, isTradingDay: active && phase !== 'morning',
      pendingRuleChecks: state.pendingRuleChecks?.filter(task => task.storeId === id) ?? [],
      purchasedToday: other.purchasedToday, ...(delta.stores ? { summary: delta.stores[index + 1] } : {}) })
    await db.table('stores').put({ gameId, id: id, status: active ? 'active' : 'pending',
      cashBalance: other.cashBalance, maintenanceDebt: other.maintenanceDebt, purchasedToday: other.purchasedToday })
    if (!prior || delta.morning || JSON.stringify(prior.cart) !== JSON.stringify(other.cart)) {
      await db.table('purchaseCarts').put({ gameId, day, storeId: id, items: other.cart })
    }
    for (const item of other.stock) {
      const old = prior?.stock.find(i => i.id === item.id)
      if (!old || JSON.stringify(item) !== JSON.stringify(old)) {
        await db.table('stockPositions').put({ gameId, storeId: id, productId: item.id, ...item })
      }
    }
    if (delta.morning && day === other.activationDay) {
      const count = await db.table('expansions').update([gameId, index === 0 ? OPENING : expansionId(index + 2)], { status: 'active', pendingGameId: undefined })
      if (!count) throw new SaveError('corrupt', 'Не найдено открытие сети.')
    }
  }
  for (const goal of achievements.slice(previous?.day.achievements.length ?? 0)) {
    await db.table('achievements').add({ gameId, achievementCode: goal.code, ...goal })
  }
  if (command) {
    await db.table('commands').add({ gameId, id: command.result.commandId, ...command,
      ...(reason === 'day_closed' ? { systemKey: 'close_day:day_' + day } : {}) })
  }
  // Результат всего запуска и последнее закрытие подтверждаются одной транзакцией.
  for (const record of [delta.simulationResult, delta.stopResult]) {
    if (record) await db.table('commands').add({ gameId, id: record.result.commandId, ...record })
  }
  for (const entry of entries) {
    if ('sequence' in entry) {
      await db.table('operations').add(entry)
      if ('items' in entry) {
        await db.table('operationProducts').bulkAdd([...new Set(entry.items.map(item => item.productId))].map(productId => ({
          ...scope, storeId: entry.storeId, productId, sequence: entry.sequence,
        })))
      }
    } else await db.table('gameEvents').add(entry)
    if (entry.type === 'rule_deleted') await db.table('automationRules').delete([gameId, entry.rule.id])
    if (entry.type === 'rule_saved' || entry.type === 'rule_checked') {
      await db.table('automationRules').put({ gameId, ...entry.rule })
      if (entry.type === 'rule_checked') {
        await db.table('commands').add({ gameId, id: entry.commandId, systemKey: entry.commandId,
          processedRevision: revision, eventId: entry.id })
      }
      if (entry.evaluation) {
        await db.table('ruleEvaluations').add({
          ...entry.rule, ...entry.evaluation, gameId, id: entry.id, ruleId: entry.rule.id,
          triggerEventId: entry.type === 'rule_checked' ? entry.parentEventId : entry.id,
          ...(entry.recoveryDay ? { recoveryDay: true } : {}),
          commandId: entry.commandId, day: entry.day, phase: entry.phase,
          gameTimeMs: entry.gameTimeMs, executionMode: entry.executionMode, supplyId: entry.supplyId,
        })
      }
    }
    if (entry.type === 'transfer_in') {
      const out = entries[entries.indexOf(entry) - 1]
      if (out?.type !== 'transfer_out' || out.transferId !== entry.transferId) {
        throw new SaveError('corrupt', 'Не найдено списание по переводу.')
      }
      await db.table('transfers').add({ gameId, id: entry.transferId, day, fromStoreId: entry.fromStoreId,
        toStoreId: entry.toStoreId, amount: entry.amount, ...(entry.expansionId ? { expansionId: entry.expansionId } : {}), outgoingId: out.id, incomingId: entry.id })
    }
    if (entry.type === 'network_created') {
      if (entry.copiedRules?.length) {
        await db.table('automationRules').bulkAdd(entry.copiedRules.map(rule => ({ gameId, ...rule })))
      }
      if (entry.balances) {
        const payments = entries.filter(e => e.type === 'development_investment')
        const transfers = entries.filter(e => e.type === 'transfer_out')
        await db.table('expansions').add({ gameId, id: entry.expansionId, type: 'expand_network',
          sourceStoreId: entry.sourceStoreId, targetStoreId: entry.storeId, confirmationDay: day,
          activationDay: entry.activationDay, investmentAmount: payments.reduce((n, e) => n + e.amount, 0),
          investmentOperationIds: payments.map(e => e.id),
          transferIds: transfers.map(e => 'transferId' in e ? e.transferId : ''),
          copyPrices: entry.copyPrices, eventId: entry.id, status: 'pending', pendingGameId: gameId })
        continue
      }
      const [investment, outgoing, incoming] = entries
      if (investment?.type !== 'development_investment' || outgoing?.type !== 'opening_transfer_out' ||
        incoming?.type !== 'opening_transfer_in') throw new SaveError('corrupt', 'Неполная оплата открытия сети.')
      await db.table('expansions').add({ gameId, id: entry.expansionId, type: OPENING,
        sourceStoreId: storeId, targetStoreId: SECOND, confirmationDay: day, activationDay: entry.activationDay,
        investmentAmount: investment.amount, investmentOperationId: investment.id, transferId: entry.transferId,
        copyPrices: entry.copyPrices, eventId: entry.id, status: 'pending', pendingGameId: gameId })
      await db.table('transfers').add({ gameId, id: entry.transferId, day, fromStoreId: storeId, toStoreId: SECOND,
        expansionId: entry.expansionId, amount: incoming.amount, outgoingId: outgoing.id, incomingId: incoming.id })
    }
    if (entry.type === 'development_investment' && !entry.expansionId) {
      await db.table('expansions').add({ gameId, id: 'upgrade_to_store', type: 'upgrade_to_store',
        sourceStoreId: storeId, targetStoreId: storeId, confirmationDay: day, activationDay: entry.activationDay,
        investmentAmount: entry.amount, investmentOperationId: entry.id, status: 'pending', pendingGameId: gameId })
    }
    if (entry.type === 'store_upgraded') {
      const updated = await db.table('expansions').update([gameId, 'upgrade_to_store'],
        { status: 'active', pendingGameId: undefined })
      if (!updated) throw new SaveError('corrupt', 'Не найдена оплата магазина.')
    }
    if (entry.type === 'consignment_received') {
      await db.table('supplies').add({ ...entry, operationId: entry.id, id: entry.batchId })
    }
    if (entry.type === 'purchase') {
      await db.table('supplies').add({ ...entry, operationId: entry.id, id: entry.supplyId })
    }
    if ('visit' in entry) {
      const updated = await db.table('customerVisits').update([gameId, entry.visit.id], {
        outcome: entry.visit.outcome, result: entry.visit,
        receiptId: entry.type === 'sale' ? entry.receiptId : null,
      })
      if (!updated) throw new SaveError('corrupt', 'Визит отсутствует в плане.')
      await db.table('commands').add({ gameId, id: entry.commandId, systemKey: entry.commandId,
        processedRevision: revision, eventId: entry.id })
    }
    if (entry.type === 'sale') {
      await db.table('receipts').add({ ...entry, id: entry.receiptId, operationId: entry.id, visitId: entry.visit.id })
    }
    if (entry.type === 'day_closed') {
      for (const point of [state, ...working(state)]) {
        const operations = entries.filter(row => row.storeId === point.storeId && 'sequence' in row)
        await db.table('dailySettlements').add({ ...scope, storeId: point.storeId,
          accruedAmount: operations.reduce((n, row) => n + (row.type === 'maintenance_accrual' ? row.amount : 0), 0),
          closingDebt: point.maintenanceDebt, paidAmount: operations.find(row => row.type === 'maintenance_payment')?.amount ?? 0,
          operationIds: operations.map(row => row.id) })
      }
    }
  }
}

export async function createRecords(db: Dexie, save: SavedGame, delta: Delta) {
  await db.table('appMeta').put({ key: 'activeGame', gameId: save.day.gameId })
  await writePlan(db, save)
  await writeDelta(db, delta, save.savedAt)
}

async function writePlan(db: Dexie, { day, plan, random }: Pick<SavedGame, 'day' | 'plan' | 'random'>) {
  const { gameId, storeId } = day
  await db.table('randomStates').bulkPut(random.map(row => ({ gameId, ...row })))
  await db.table('supplierOffers').bulkAdd(day.offers.map(row => ({ gameId, day: day.day, ...row })))
  await db.table('customerVisits').bulkAdd(plan.map((row,index) => ({
    ...row, gameId, storeId: row.storeId ?? storeId, day: day.day, arrivalTimeMs: arrivalTime(plan,index),
  })))
}

export async function readArchive(db: Dexie, id: string): Promise<Archive> {
  const operations = await rows(db, 'operations', id).toArray()
  const transfers = new Map((await rows(db, 'transfers', id).toArray()).map(row => [row.id, row]))
  transfers.delete(START_TRANSFER)
  for (const [index, out] of operations.entries()) {
    if (out.type !== 'transfer_out') continue
    const doc = transfers.get(out.transferId)
    const incoming = operations[index + 1]
    if (!doc || doc.day !== out.day || doc.amount !== out.amount || doc.fromStoreId !== out.storeId ||
      doc.outgoingId !== out.id || incoming?.type !== 'transfer_in' || doc.toStoreId !== incoming.storeId ||
      doc.incomingId !== incoming.id || doc.id !== incoming.transferId) {
      throw new SaveError('corrupt', 'Не подтверждены обе стороны перевода между магазинами.')
    }
    transfers.delete(out.transferId)
  }
  if (transfers.size) throw new SaveError('corrupt', 'У перевода нет связанных операций.')
  const events = await rows(db, 'gameEvents', id).toArray()
  const commands = await rows(db, 'commands', id).toArray()
  return {
    history: [...operations, ...events].sort((a, b) => a.eventSequence - b.eventSequence),
    commands: commands.filter(row => row.result).map(row =>
      [row.id, { signature: row.signature, result: row.result }]),
  }
}
