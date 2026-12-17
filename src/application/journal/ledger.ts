import type { BatchItem, CartItem, Phase, Recovery, Speed } from '@shared/economy'
import { kopecks, type MoneyKopecks } from '@shared/money'
import type { StockPosition } from '@domain/inventory/stock'
import type { firstDayOffers, purchase } from '@domain/purchasing/purchase'
import type { sale } from '@domain/sales/sale'
import { isStore, upgradeProgress } from '@domain/development/store-upgrade'
import { financials, maintenance, type Accounts, type withdraw, type TARIFF } from '@domain/finance/kiosk'

type Supply = Omit<ReturnType<typeof purchase>[number], 'positions'>
type Sale = ReturnType<typeof sale>
type Document =
  | { type: 'development_investment', amount: MoneyKopecks, activationDay: number }
  | { type: 'initial_capital', amount: MoneyKopecks }
  | ({ type: 'purchase', supplyId: string, purchaseGroupId: string } & Supply)
  | ({ type: 'sale', receiptId: string, visit: Sale['visit'] } & Sale['receipt'])
  | { type: 'consignment_received' | 'consignment_returned', batchId: string, items: BatchItem[] }
  | { type: 'supplier_payment', batchId: string, receiptId: string, amount: MoneyKopecks }
  | { type: 'maintenance_accrual', article: keyof typeof TARIFF, amount: MoneyKopecks, waived?: number }
  | { type: 'maintenance_payment', amount: MoneyKopecks }
  | ({ type: 'withdrawal' } & ReturnType<typeof withdraw>)

interface Header {
  id: string
  gameId: string
  storeId: string
  commandId: string
  eventSequence: number
  day: number
  phase: Phase
  gameTimeMs: number
  source: 'player' | 'customer' | 'system'
  executionMode: 'normal'
}

export type Operation = Header & Document & {
  sequence: number
  cashBefore: MoneyKopecks
  cashDelta: MoneyKopecks
  cashAfter: MoneyKopecks
  debtBefore: MoneyKopecks
  debtDelta: MoneyKopecks
  debtAfter: MoneyKopecks
}

export type EventData =
  | { type: 'visit_refused', visit: Sale['visit'] }
  | { type: 'command_refused', reason: string, details: Record<string, unknown> }
  | { type: 'price_changed' | 'consignment_price_changed', productId: string, before: number, after: number }
  | { type: 'store_upgraded', investmentDay: number }
  | { type: 'trading_started' | 'day_closed' | 'morning_opened' | 'waiting_completed' | 'recovery_completed' }

export type Entry = Operation | (Header & EventData)

export interface Day extends Accounts {
  speed: Speed
  isPaused: boolean
  gameId: string
  storeId: string
  revision: number
  day: number
  phase: Phase
  gameTimeMs: number
  stock: StockPosition[]
  offers: ReturnType<typeof firstDayOffers>
  cart: CartItem[]
  achievements: { code: string, operationId: string, balanceAtUnlock: MoneyKopecks, day: number }[]
  lastOperationSequence: number
  lastEventSequence: number
  supplyCount: number
  recovery: Recovery | null
  regularDays: number
  purchasedToday: boolean
}

export function minimumPurchase(day: Day) {
  return Math.min(...day.offers.map(row => row.unitPrice * row.minimumQuantity))
}

export function snapshot(day: Day) {
  const empty = day.stock.every(item => !item.quantity) && !day.recovery?.items.some(i => i.quantity)
  const netAssets = day.cashBalance + day.stock.reduce((sum, i) => sum + i.ownedTotalCost, 0) - day.maintenanceDebt
  const bankrupt = empty && day.cashBalance < minimumPurchase(day)
  const totals = financials(day)
  const upgrade = upgradeProgress(day, day.priorProfit + totals.operatingProfit)
  return { ...day, ...totals, isStore: isStore(day), upgrade,
    dailyMaintenance: day.recovery?.grace ? kopecks(0) : maintenance(day), bankrupt, netAssets }
}

export function serial(prefix: string, number: number) {
  return prefix + '_' + String(number).padStart(3, '0')
}

// Черновик хранит только изменяемое состояние дня и новые записи.
// Ранее проведённые документы никогда не передаются обработчикам для изменения.
export class Transaction {
  readonly day: Day
  readonly entries: Entry[] = []
  readonly operationIds: string[] = []

  constructor(current: Day, readonly commandId: string) {
    this.day = { ...current, revision: current.revision + 1, stock: [...current.stock],
      recovery: structuredClone(current.recovery),
      achievements: [...current.achievements] }
  }

  private header(source: Header['source']) {
    const { gameId, day, storeId, phase, gameTimeMs } = this.day
    return { gameId, day, storeId, phase, gameTimeMs, source, executionMode: 'normal' as const,
      commandId: this.commandId, eventSequence: ++this.day.lastEventSequence }
  }

  event(data: EventData, source: Header['source'] = 'player') {
    const header = this.header(source)
    this.entries.push({ ...header, ...data, id: serial('event', header.eventSequence) })
  }

  post(document: Document, source: Header['source'], cash: number, debt = 0) {
    const day = this.day
    const cashBefore = day.cashBalance
    const debtBefore = day.maintenanceDebt
    const cashAfter = kopecks(cashBefore + cash)
    const debtAfter = kopecks(debtBefore + debt)
    if (cashAfter < 0 || debtAfter < 0) throw new RangeError('Отрицательный остаток')
    const sequence = ++day.lastOperationSequence
    const id = serial('op', sequence)
    this.entries.push({ ...this.header(source), ...document, id, sequence,
      cashBefore, cashDelta: kopecks(cash), cashAfter,
      debtBefore, debtDelta: kopecks(debt), debtAfter })
    this.operationIds.push(id)
    day.cashBalance = cashAfter
    day.maintenanceDebt = debtAfter
    return id
  }

  replace(positions: StockPosition[]) {
    this.day.stock = this.day.stock.map(item => positions.find(next => next.id === item.id) ?? item)
  }
}
