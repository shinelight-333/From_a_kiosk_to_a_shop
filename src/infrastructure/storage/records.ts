import Dexie from 'dexie'
import { arrivalTime } from '@shared/economy'
import type { Archive, Delta, SavedGame } from '@application/ports/save'
import { SaveError } from '@application/ports/save'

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
  await db.table('games').put({
    id: gameId, schemaVersion: 1, rulesVersion: '1.0.0', status: 'active', savedAt,
    currentDay: day, phase, gameTimeMs, revision, lastOperationSequence, lastEventSequence,
    checkpointReason: reason, speed: state.speed, isPaused: state.isPaused,
    player: { personalBalance }, business: { stage: 'kiosk' },
  })
  await db.table('stores').put({ gameId, id: storeId, status: 'active', cashBalance,
    maintenanceDebt, paidReceiptCount, supplyCount })
  await db.table('storeDayStates').put({ ...scope, revenue, accrued, costOfGoodsSold, nextVisit, closed })
  if (!previous || JSON.stringify(previous.day.cart) !== JSON.stringify(cart)) {
    await db.table('purchaseCarts').put({ ...scope, items: cart })
  }
  for (const item of stock) {
    const old = previous?.day.stock.find(row => row.id === item.id)
    if (old && JSON.stringify(old) === JSON.stringify(item)) continue
    await db.table('stockPositions').put({ gameId, storeId, productId: item.id, ...item })
  }
  for (const goal of achievements.slice(previous?.day.achievements.length ?? 0)) {
    await db.table('achievements').add({ gameId, achievementCode: goal.code, ...goal })
  }
  if (command) {
    await db.table('commands').add({ gameId, id: command.result.commandId, ...command,
      ...(reason === 'day_closed' ? { systemKey: 'close_day:day_' + day } : {}) })
  }
  for (const entry of entries) {
    if ('sequence' in entry) {
      await db.table('operations').add(entry)
      if ('items' in entry) {
        await db.table('operationProducts').bulkAdd(entry.items.map(item => ({
          ...scope, productId: item.productId, sequence: entry.sequence,
        })))
      }
    } else await db.table('gameEvents').add(entry)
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
      await db.table('dailySettlements').add({ ...scope, accruedAmount: accrued, closingDebt: maintenanceDebt,
        paidAmount: entries.find(row => row.type === 'maintenance_payment')?.amount ?? 0,
        operationIds: command?.result.operationIds })
    }
  }
}

export async function createRecords(db: Dexie, save: SavedGame, delta: Delta) {
  const { day, plan, random, savedAt } = save
  const { gameId, storeId } = day
  await db.table('appMeta').put({ key: 'activeGame', gameId })
  await db.table('randomStates').bulkAdd(random.map(row => ({ gameId, ...row })))
  await db.table('supplierOffers').bulkAdd(day.offers.map(row => ({ gameId, day: day.day, ...row })))
  await db.table('customerVisits').bulkAdd(plan.map((row,index) => ({
    ...row, gameId, storeId, day: day.day, arrivalTimeMs: arrivalTime(plan,index),
  })))
  await writeDelta(db, delta, savedAt)
}

export async function readArchive(db: Dexie, id: string): Promise<Archive> {
  const operations = await rows(db, 'operations', id).toArray()
  const events = await rows(db, 'gameEvents', id).toArray()
  const commands = await rows(db, 'commands', id).toArray()
  return {
    history: [...operations, ...events].sort((a, b) => a.eventSequence - b.eventSequence),
    commands: commands.filter(row => row.result).map(row =>
      [row.id, { signature: row.signature, result: row.result }]),
  }
}
