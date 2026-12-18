import type { ProductId } from './product'
import type { RuleEdit, RuleSettings } from './automation'

export type Phase = 'morning' | 'trading' | 'evening'
export const speeds = [1, 2, 5, 10] as const
export type Speed = typeof speeds[number]
export function isSpeed(value: unknown): value is Speed {
  return speeds.some(speed => speed === value)
}

export function validSimulationDays(days: unknown): days is number {
  return typeof days === 'number' && Number.isSafeInteger(days) && days >= 1 && days <= 365
}

export interface SimulationStart {
  name: 'start_simulation'
  days: number
  confirmed: true
  expectedRevision: number
}

export interface SimulationStop {
  name: 'stop_simulation'
  simulationId: string
}

export interface SimulationResume {
  name: 'resume_simulation'
  simulationId: string
  expectedRevision: number
  mode: 'simulation' | 'normal'
}

export type SimulationRequest = SimulationStart | SimulationResume
export type SimulationAction = SimulationRequest | SimulationStop

export interface SimulationState {
  id: string
  gameId: string
  startDay: number
  requestedDays: number
  completedDays: number
  day: number
  phase: Phase
  gameTimeMs: number
  nextVisit: number
  totalVisits: number
  firstSequence: number
  lastConfirmedSequence: number
  revision: number
  processedVisits: number
  receipts: number
  supplies: number
  processedOperations: number
  status: 'running' | 'paused' | 'completed' | 'bankrupt' | 'refused' | 'returned'
  stopCommandId?: string
}

export interface SimulationProgress extends SimulationState {
  stopping: boolean
  percent: number
  remainingVisits: number
  remainingFullDays: number
}

export interface SimulationSummary {
  firstDay: number
  lastDay: number
  requestedDays: number
  completedDays: number
  stopReason: 'completed' | 'bankrupt' | 'user' | 'normal'
  missingCash: number
}

export type SupplierId = 'city_warehouse' | 'wholesale_market'

export interface CartItem {
  productId: ProductId
  supplierId: SupplierId
  quantity: number
  expectedUnitPrice: number
}

// Суммы на входе проверяются до проведения команды. Все цены в копейках.
export type PlayerAction =
  | { name: 'reset_waiting', storeId: string, expectedRevision: number }
  | { name: 'edit_automation_rules', edit: RuleEdit, expectedRevision: number }
  | { name: 'disable_automation_rule', storeId: string, ruleId: string }
  | { name: 'delete_automation_rule', storeId: string, ruleId: string }
  | { name: 'enable_automation_rule', storeId: string, settings: RuleSettings, expectedRevision: number }
  | { name: 'save_automation_rule', storeId: string, settings: RuleSettings }
  | { name: 'update_purchase_cart', storeId?: string, items: CartItem[] }
  | { name: 'purchase_products', storeId?: string, items: CartItem[], confirmLoss?: boolean }
  | { name: 'set_retail_price', storeId?: string, productId: ProductId, price: number, confirmLoss?: boolean }
  | { name: 'reset_retail_price', storeId?: string, productId: ProductId, confirmLoss?: boolean }
  | { name: 'next_morning' | 'wait_for_morning' | 'return_consignment' }
  | { name: 'accept_consignment', storeId?: string }
  | { name: 'set_consignment_price', storeId?: string, productId: ProductId, price: number }
  | { name: 'start_trading' }
  | { name: 'pause_trading' }
  | { name: 'resume_trading' }
  | { name: 'set_game_speed', speed: Speed }
  | { name: 'finish_trading' }
  | { name: 'expand_network', expectedRevision: number, balances: number[], sourceStoreId: string,
      copyPrices: boolean, copyRules: boolean }
  | { name: 'open_second_store', expectedRevision: number, amount: number, copyPrices: boolean, copyRules?: boolean }
  | { name: 'transfer_money', fromStoreId: string, toStoreId: string, amount: number, expectedRevision: number }
  | { name: 'upgrade_to_store', expectedRevision: number }
  | { name: 'withdraw_money', storeId?: string, amount: number, confirmRisk?: boolean }

export interface CommandResult {
  simulation?: SimulationSummary
  commandId: string
  processedRevision: number
  operationIds: string[]
  status: 'accepted' | 'refused' | 'conflict'
  reason?: string
  details?: Record<string, unknown>
}

export interface CustomerRequest {
  productId: ProductId
  requestedQuantity: number
  maxUnitPrice: number
}

export interface StoreRoute {
  choice?: import('./waiting').Choice
  entrance: number
  departments: number[]
  joined: number
  lane: 0 | 1
  checkout: number
}

export interface Visit {
  storeId?: string
  route?: StoreRoute
  id: string
  customerType: 'budget' | 'regular' | 'premium'
  serviceTimeMs: number
  requests: CustomerRequest[]
}

// Четыре места ожидания и одно у прилавка. Время определяется тем же
// расписанием при создании базы и при восстановлении старых сохранений.
export function arrivalTime(plan: Visit[], index: number) {
  return plan[index]!.route?.entrance ?? (index < 5 ? index * 700 : plan[index - 5]!.serviceTimeMs)
}

export interface BatchItem {
  productId: ProductId
  quantity: number
  payout: number
  price: number
}

export interface Recovery {
  storeId?: string
  id: string
  batchId: string
  items: BatchItem[]
  grace: number
  idleDays: number
  soldToday: boolean
  eligibleDay: number
}

export interface VisitResult {
  storeId?: string
  route?: StoreRoute
  serviceTimeMs: number
  outcome: string
  requests: (CustomerRequest & {
    shortageQuantity: number
    purchasedQuantity: number
    status: string
    offers: { retailPrice: number, purchasedQuantity?: number }[]
  })[]
}
