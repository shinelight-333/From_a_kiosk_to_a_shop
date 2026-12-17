import type Dexie from 'dexie'
import type { Archive } from '@application/ports/save'
import type { Period } from '@shared/journal'

type Entry = Archive['history'][number]

// Храним и дни до внедрения событий пересчёта. Для них доступен фактический спрос.
export async function readDemandDays(db: Dexie, gameId: string, storeId: string, productId: string, before: number) {
  const key = [gameId, storeId, productId]
  const rows = await db.table('demandObservations').where(':id').between([...key, 0], [...key, before])
    .reverse().limit(26).toArray()
  return { rows: rows.slice(0, 25).map(({ day, soldQuantity, shortageQuantity, demandQuantity, eligible, isRecoveryDay }) =>
    ({ day, soldQuantity, shortageQuantity, demandQuantity, eligible, isRecoveryDay })),
    next: rows.length > 25 ? rows[24].day : null }
}

// Финансовый номер плотный, общий номер учитывает и события. Определяем
// последнюю доступную операцию под общей границей без чтения всего архива.
async function lastOperation(db: Dexie, gameId: string, last: number, before: number) {
  const ops = db.table('operations')
  let left = 0, right = Math.min(last, before - 1)
  if (right && (await ops.get([gameId, right]))?.eventSequence < before) return right
  while (left < right) {
    const n = Math.ceil((left + right) / 2)
    const row = await ops.get([gameId, n])
    if (row && row.eventSequence < before) left = n
    else right = n - 1
  }
  return left
}

export function readBlock(db: Dexie, gameId: string, last: number, period: Period, cursor: number) {
  const before = Math.min(cursor, period.through + 1)
  const { start, end } = period
  return db.transaction('r', db.table('operations'), db.table('gameEvents'), async () => {
    const operations = db.table('operations')
    const events = db.table('gameEvents')
    const sequence = await lastOperation(db, gameId, last, before)
    const op = sequence ? await operations.get([gameId, sequence]) : null
    const marker = op?.eventSequence === before - 1 ? op :
      await events.get([gameId, 'event_' + String(before - 1).padStart(3, '0')])
    const day = Math.min(end, marker?.day ?? end)
    if (day < start || before < 2) return { rows: [] as Entry[], next: null }
    const size = 125
    const [financial, other] = await Promise.all([
      operations.where('[gameId+day+sequence]').between([gameId, start, 0], [gameId, day, sequence], true, true)
        .reverse().limit(size).toArray(),
      events.where('[gameId+day+eventSequence]').between([gameId, start, 0], [gameId, day, before])
        .reverse().limit(size).toArray(),
    ])
    // Не выдаём более старые записи из одного источника, если второй
    // мог закончиться в середине страницы. Они попадут в следующую порцию.
    const floor = Math.max(financial.length === size ? financial.at(-1).eventSequence : 0,
      other.length === size ? other.at(-1).eventSequence : 0)
    const rows: Entry[] = [...financial, ...other].filter(i => i.eventSequence >= floor && i.eventSequence < before)
      .sort((a, b) => a.eventSequence - b.eventSequence)
    return { rows, next: floor || null }
  })
}

export function readGroup(db: Dexie, gameId: string, id: string): Promise<Entry[]> {
  const ops = db.table('operations')
  const events = db.table('gameEvents')
  const evaluations = db.table('ruleEvaluations')
  async function checksFor(cause: string, storeId: string, except?: string): Promise<Entry[]> {
    const peers = await evaluations.where('[gameId+triggerEventId]').equals([gameId, cause]).toArray()
    const keys = peers.filter(p => p.storeId === storeId && p.id !== except).map(p => [gameId, p.id])
    return keys.length ? (await events.bulkGet(keys)).filter(Boolean) : []
  }
  return db.transaction('r', [ops, events, evaluations, db.table('receipts'), db.table('supplies'), db.table('commands'), db.table('transfers')], async () => {
    let key = id
    if (key.startsWith('transfer_')) {
      key = (await db.table('transfers').get([gameId, key]))?.outgoingId
    } else if (key.startsWith('receipt_') || key.startsWith('supply_')) {
      const table = key.startsWith('receipt_') ? 'receipts' : 'supplies'
      key = (await db.table(table).get([gameId, key]))?.operationId
    } else if (key.startsWith('visit_') || key.startsWith('day_')) {
      key = (await db.table('commands').get([gameId, 'sale:' + key]))?.eventId
    }
    if (!key) return []
    if (key.startsWith('event_')) {
      const event = await events.get([gameId, key])
      if (!event) return []
      const group: Entry[] = [event]
      if (event.type === 'network_created' ||
        ((event.type === 'rule_saved' || event.type === 'rule_checked') && event.supplyId)) {
        group.unshift(...await ops.where('[gameId+commandId]').equals([gameId, event.commandId]).toArray())
      }
      if (event.type === 'rule_checked') {
        const cause = event.parentEventId
        const trigger = cause.startsWith('event_') ? await events.get([gameId, cause]) :
          await ops.where('[gameId+id]').equals([gameId, cause]).first()
        if (trigger) group.push(trigger)
        group.push(...await checksFor(cause, event.storeId, key))
      }
      return group
    }
    const op = await ops.where('[gameId+id]').equals([gameId, key]).first()
    if (!op) return []
    const group = await ops.where('[gameId+commandId]').equals([gameId, op.commandId]).toArray()
    if (op.type === 'sale') group.push(...await checksFor(op.id, op.storeId))
    if (op.ruleEventId) {
      const event = await events.get([gameId, op.ruleEventId])
      if (event?.supplyId === op.supplyId && event.commandId === op.commandId) group.unshift(event)
    }
    if (op.expansionId) {
      const sequence = group.at(-1).eventSequence + 1
      const event = await events.get([gameId, 'event_' + String(sequence).padStart(3, '0')])
      if (event?.expansionId === op.expansionId) group.push(event)
    }
    return group
  })
}
