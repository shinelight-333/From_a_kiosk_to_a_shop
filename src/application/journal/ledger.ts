import { branches } from '@shared/network'
import type { Levels } from '@shared/levels'
import { businessStopped, type RecoveryStage } from '@shared/recovery'
import type { AutomationRule, RuleDefaults } from '@shared/automation'
import type { modes } from '@shared/journal'
import type { Forecast } from '@shared/replenishment'
import type { BatchItem, CartItem, Phase, Recovery, Speed } from '@shared/economy'
import type { AdaptationEvent } from '../adaptation/history'
import { kopecks, type MoneyKopecks } from '@shared/money'
import type { StockPosition } from '@domain/inventory/stock'
import type { firstDayOffers, purchase } from '@domain/purchasing/purchase'
import type { sale } from '@domain/sales/sale'
import { isStore, upgradeProgress } from '@domain/development/store-upgrade'
import { financials, maintenance, type Accounts, type withdraw, type TARIFF } from '@domain/finance/kiosk'

type Supply = Omit<ReturnType<typeof purchase>[number], 'positions'>
type Sale = ReturnType<typeof sale>
type Document =
  | { type: 'transfer_out' | 'transfer_in', expansionId?: string, transferId: string, amount: MoneyKopecks, fromStoreId: string, toStoreId: string }
  | { type: 'opening_transfer_out' | 'opening_transfer_in', amount: MoneyKopecks, expansionId: string, transferId: string }
  | { type: 'development_investment', expansionId?: string, amount: MoneyKopecks, activationDay: number }
  | { type: 'initial_capital', amount: MoneyKopecks }
  | ({ type: 'purchase', supplyId: string, purchaseGroupId: string, ruleEventId?: string } & Supply)
  | ({ type: 'sale', receiptId: string, visit: Sale['visit'] } & Sale['receipt'])
  | { type: 'consignment_received' | 'consignment_returned', batchId: string, items: BatchItem[], stage?: RecoveryStage }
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
  source: 'player' | 'customer' | 'system' | 'automation'
  executionMode: keyof typeof modes
  recoveryDay?: true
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
  | AdaptationEvent
  | { type: 'waiting_reset', previous: import('@shared/waiting').WaitDay[] }
  | { type: 'rule_deleted', productId: AutomationRule['productId'], rule: AutomationRule }
  | { type: 'rule_checked', productId: AutomationRule['productId'], rule: AutomationRule,
      parentEventId: string, evaluation: Forecast, supplyId?: string }
  | { type: 'rule_saved', productId: AutomationRule['productId'], rule: AutomationRule,
      evaluation?: Forecast, supplyId?: string }
  | { type: 'visit_refused', visit: Sale['visit'] }
  | { type: 'command_refused', reason: string, details: Record<string, unknown> }
  | { type: 'price_changed' | 'consignment_price_changed', productId: string, before: number, after: number }
  | { type: 'network_created', expansionId: string, transferId: string, activationDay: number, copyPrices: boolean,
      balances?: number[], sourceStoreId?: string, copiedRules?: AutomationRule[] }
  | { type: 'store_upgraded', investmentDay: number }
  | { type: 'day_closed', recoveryDay?: true }
  | { type: 'trading_started' | 'morning_opened' | 'waiting_completed' | 'recovery_completed' }

export type Entry = Operation | (Header & EventData)

export interface PendingRuleCheck {
  storeId: string
  ruleId: string
  parentEventId: string
}

export interface Branch {
  storeId: string
  activationDay: number
  transfer: number
  copyPrices: boolean
  cashBalance: MoneyKopecks
  maintenanceDebt: MoneyKopecks
  cart: CartItem[]
  stock: StockPosition[]
  purchasedToday: boolean
}

export interface Day extends Accounts, Levels {
  waiting?: import('@shared/waiting').Waiting
  ruleDefaults?: RuleDefaults
  automationRules?: AutomationRule[]
  pendingRuleChecks?: PendingRuleCheck[]
  others?: (Branch & { investment: number, sourceStoreId: string })[]
  second?: Branch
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
  const all = [day, ...branches(day)]
  const netAssets = all.reduce((n, point) => n + point.cashBalance - point.maintenanceDebt +
    point.stock.reduce((sum, i) => sum + i.ownedTotalCost, 0), 0)
  // Подтверждённая закупка попадает в запас в той же транзакции. Корзины поставками не считаются.
  const bankrupt = businessStopped(day, minimumPurchase(day))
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

  point: Day | Branch

  constructor(current: Day, readonly commandId: string,
    readonly executionMode: Header['executionMode'] = 'normal') {
    this.day = { ...current, earnedOn: [...current.earnedOn], revision: current.revision + 1, stock: [...current.stock],
      ...(current.others ? { others: current.others.map(p => ({ ...p, stock: [...p.stock] })) } : {}),
      ...(current.second ? { second: { ...current.second, stock: [...current.second.stock] } } : {}),
      recovery: structuredClone(current.recovery),
      achievements: [...current.achievements] }
    this.point = this.day
  }

  private header(source: Header['source']) {
    const { gameId, day, phase, gameTimeMs } = this.day
    const { storeId } = this.point
    return { gameId, day, storeId, phase, gameTimeMs, source, executionMode: this.executionMode,
      ...(this.day.recovery ? { recoveryDay: true as const } : {}),
      commandId: this.commandId, eventSequence: ++this.day.lastEventSequence }
  }

  event(data: EventData, source: Header['source'] = 'player') {
    const header = this.header(source)
    const id = serial('event', header.eventSequence)
    this.entries.push({ ...header, ...data, id })
    return id
  }

  post(document: Document, source: Header['source'], cash: number, debt = 0) {
    const day = this.point
    const cashBefore = day.cashBalance
    const debtBefore = day.maintenanceDebt
    const cashAfter = kopecks(cashBefore + cash)
    const debtAfter = kopecks(debtBefore + debt)
    if (cashAfter < 0 || debtAfter < 0) throw new RangeError('Отрицательный остаток')
    const sequence = ++this.day.lastOperationSequence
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
    this.point.stock = this.point.stock.map(item => positions.find(next => next.id === item.id) ?? item)
  }
}
