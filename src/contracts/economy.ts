import { isStoreId } from '@shared/network'
import type { Levels } from '@shared/levels'
import { decisions, levels, modes, sources, titles, views, type JournalRequest } from '@shared/journal'
import { validSimulationDays } from '@shared/economy'
import type { CartItem, CommandResult, Recovery, PlayerAction, Phase, SimulationRequest, SimulationStop, Speed, SupplierId } from '@shared/economy'
import { isMoney, type MoneyKopecks } from '@shared/money'
import { PRODUCT_IDS, type ProductId } from '@shared/product'
import { validEdit, validRuleInput, type AutomationRule, type RuleDefaults } from '@shared/automation'
import { PROTOCOL_VERSION, type ShelfItem } from './worker-messages'

export interface GameSnapshot extends Levels {
  waiting?: import('@shared/waiting').Waiting
  ruleDefaults?: RuleDefaults
  automationRules?: AutomationRule[]
  gameId: string
  storeId: string
  revision: number
  day: number
  phase: Phase
  gameTimeMs: number
  speed: Speed
  isPaused: boolean
  cashBalance: MoneyKopecks
  personalBalance: MoneyKopecks
  dailyMaintenance: MoneyKopecks
  maintenanceDebt: MoneyKopecks
  revenue: MoneyKopecks
  costOfGoodsSold: MoneyKopecks
  grossProfit: MoneyKopecks
  operatingProfit: MoneyKopecks
  withdrawalLimit: MoneyKopecks
  storeOpeningDay?: number
  isStore: boolean
  second?: Pick<GameSnapshot, 'storeId' | 'stock' | 'cart' | 'cashBalance' | 'maintenanceDebt' | 'purchasedToday'> &
    { activationDay: number, copyPrices: boolean, transfer: number }
  others?: (NonNullable<GameSnapshot['second']> & { sourceStoreId: string, investment: number })[]
  invested: number
  upgrade: {
    targets: { receipts: number, profit: number, cash: number }
    eligible: boolean, recovering: boolean, batch: boolean
    cost: number, reserve: number, after: number, profit: number
  }
  priorProfit: MoneyKopecks
  accrued: MoneyKopecks
  paidReceiptCount: number
  bankrupt: boolean
  recovery: Recovery | null
  regularDays: number
  purchasedToday: boolean
  netAssets: number
  lastEventSequence: number
  lastOperationSequence: number
  supplyCount: number
  stock: (ShelfItem & { ownedTotalCost: MoneyKopecks, initialRetailPrice: MoneyKopecks,
    confirmedLossBounds: { quantity: number, loss: number } | null })[]
  offers: { productId: ProductId, supplierId: SupplierId, discountBps: number,
    minimumQuantity: number, unitPrice: MoneyKopecks }[]
  cart: CartItem[]
  achievements: { code: string, operationId: string, balanceAtUnlock: MoneyKopecks, day: number }[]
}

export type Query = JournalRequest
  | { name: 'get_period_report', start: number, end: number }
  | { name: 'get_day_history', day: number }
  | { name: 'get_game_snapshot' | 'get_reconciliation' }
  | { name: 'get_financial_report', fromSequence?: number }
  | { name: 'get_journal_page', after?: number, through?: number, limit?: number, productId?: ProductId }
  | { name: 'get_command_result' | 'get_operation_details' | 'get_supply_details' |
      'get_receipt_details' | 'get_visit_details', id: string }

export interface Envelope {
  protocolVersion: typeof PROTOCOL_VERSION
  messageId: string
  requestId: string
  gameId: string
  sessionId: string
}

export type EconomyRequest = Envelope & (
  | { type: 'command', commandId: string, payload: PlayerAction }
  | { type: 'query', payload: Query }
)

interface RevisionRange {
  fromRevision: number
  toRevision: number
}

export interface CommitBatch extends RevisionRange {
  batchId: string
  commandResult: CommandResult
  statePatch: RevisionRange & { changes: Partial<GameSnapshot> }
  events: { id: string, type: string, eventSequence: number, operationId: string | null }[]
  operationIds: string[]
}

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function id(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function product(value: unknown): value is ProductId {
  return PRODUCT_IDS.some(item => item === value)
}

function fields(data: Record<string, unknown>, ...allowed: string[]) {
  return Object.keys(data).every(key => key === 'name' || allowed.includes(key))
}

function cartItem(value: unknown): value is CartItem {
  return record(value) && Object.keys(value).length === 4 && product(value.productId)
    && (value.supplierId === 'city_warehouse' || value.supplierId === 'wholesale_market')
    && Number.isSafeInteger(value.quantity) && isMoney(value.expectedUnitPrice)
}

function action(value: unknown): value is PlayerAction {
  if (!record(value)) return false
  if ('storeId' in value && !isStoreId(value.storeId)) return false
  if ('confirmLoss' in value && typeof value.confirmLoss !== 'boolean') return false
  switch (value.name) {
    case 'reset_waiting':
      return fields(value, 'storeId', 'expectedRevision') && isStoreId(value.storeId) && positive(value.expectedRevision)
    case 'edit_automation_rules':
      return fields(value, 'edit', 'expectedRevision') && validEdit(value.edit) && positive(value.expectedRevision)
    case 'delete_automation_rule':
    case 'disable_automation_rule':
      return fields(value, 'storeId', 'ruleId') && id(value.storeId) && id(value.ruleId)
    case 'enable_automation_rule':
      return fields(value, 'storeId', 'settings', 'expectedRevision') && id(value.storeId) &&
        positive(value.expectedRevision) && validRuleInput(value.settings)
    case 'save_automation_rule':
      return fields(value, 'storeId', 'settings') && id(value.storeId) &&
        validRuleInput(value.settings)
    case 'purchase_products':
    case 'update_purchase_cart':
      return fields(value, 'storeId', 'items', ...(value.name === 'purchase_products' ? ['confirmLoss'] : []))
        && Array.isArray(value.items) && value.items.length <= PRODUCT_IDS.length
        && Array.from(value.items).every(cartItem)
    case 'set_retail_price':
      return fields(value, 'storeId', 'productId', 'price', 'confirmLoss') && product(value.productId)
        && isMoney(value.price)
    case 'reset_retail_price':
      return fields(value, 'storeId', 'productId', 'confirmLoss') && product(value.productId)
    case 'transfer_money':
      return fields(value, 'fromStoreId', 'toStoreId', 'expectedRevision', 'amount') &&
        positive(value.expectedRevision) && isMoney(value.amount) &&
        isStoreId(value.fromStoreId) &&
        isStoreId(value.toStoreId)
    case 'expand_network':
      return fields(value, 'expectedRevision', 'balances', 'sourceStoreId', 'copyPrices', 'copyRules') &&
        positive(value.expectedRevision) && isStoreId(value.sourceStoreId) && Array.isArray(value.balances) &&
        value.balances.length >= 3 && value.balances.length <= 5 && Array.from(value.balances).every(isMoney) &&
        typeof value.copyPrices === 'boolean' && typeof value.copyRules === 'boolean'
    case 'open_second_store':
      return fields(value, 'expectedRevision', 'amount', 'copyPrices', 'copyRules') && positive(value.expectedRevision) &&
        isMoney(value.amount) && typeof value.copyPrices === 'boolean' &&
        (!('copyRules' in value) || typeof value.copyRules === 'boolean')
    case 'upgrade_to_store':
      return fields(value, 'expectedRevision') && positive(value.expectedRevision)
    case 'withdraw_money':
      return fields(value, 'storeId', 'amount', 'confirmRisk') && isMoney(value.amount)
        && (!('confirmRisk' in value) || typeof value.confirmRisk === 'boolean')
    case 'set_game_speed':
      return fields(value, 'speed') && (value.speed === 1 || value.speed === 2 || value.speed === 5)
    case 'set_consignment_price':
      return fields(value, 'storeId', 'productId', 'price') && product(value.productId) && isMoney(value.price)
    case 'accept_consignment': return fields(value, 'storeId')
    case 'return_consignment':
    case 'wait_for_morning':
    case 'next_morning':
    case 'pause_trading':
    case 'resume_trading':
    case 'start_trading':
    case 'finish_trading': return fields(value)
    default: return false
  }
}

function optionalInteger(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER) {
  return value === undefined || (typeof value === 'number' && Number.isSafeInteger(value)
    && value >= min && value <= max)
}

function positive(value: unknown) {
  return typeof value === 'number' && optionalInteger(value, 1)
}

function period(value: Record<string, unknown>) {
  return positive(value.start) && positive(value.end) && Number(value.start) <= Number(value.end) && positive(value.through)
}

function selection(value: unknown) {
  if (!record(value) || !period(value)) return false
  if ('storeId' in value && !isStoreId(value.storeId)) return false
  const optional = ['storeId', 'results', 'levels', 'modes', 'checksOnly', 'firstSequence'].filter(k => k in value)
  if ('firstSequence' in value && (!positive(value.firstSequence) || Number(value.firstSequence) > Number(value.through) + 1)) return false
  if ('checksOnly' in value && (typeof value.checksOnly !== 'boolean' || (value.checksOnly && value.view !== 'automation'))) return false
  if (Object.keys(value).length !== 9 + optional.length) return false
  const keys = (items: unknown, dictionary: object) => Array.isArray(items) &&
    items.length <= Object.keys(dictionary).length && Array.from(items).every(i => typeof i === 'string' && Object.hasOwn(dictionary, i))
  return typeof value.view === 'string' && Object.hasOwn(views, value.view) &&
    typeof value.text === 'string' && value.text.length <= 160 &&
    Array.isArray(value.products) && value.products.length <= PRODUCT_IDS.length && Array.from(value.products).every(product) &&
    keys(value.sources, sources) && keys(value.types, titles) &&
    (!('levels' in value) || keys(value.levels, levels)) && (!('modes' in value) || keys(value.modes, modes)) &&
    (!('results' in value) || (keys(value.results, decisions) &&
      (value.view === 'automation' || (Array.isArray(value.results) && !value.results.length)))) &&
    (value.kind === 'any' || value.kind === 'event' || value.kind === 'operation')
}

function query(value: unknown): value is Query {
  if (!record(value)) return false
  switch (value.name) {
    case 'sales_statistics':
      return fields(value, 'storeId', 'day', 'start') && positive(value.day) &&
        (value.start === undefined || (positive(value.start) && Number(value.start) <= Number(value.day))) &&
        isStoreId(value.storeId)
    case 'simulation_report':
      return fields(value, 'simulationId', 'through') && commandId(value.simulationId) && positive(value.through)
    case 'journal_page':
      return fields(value, 'filter', 'before', 'limit') && selection(value.filter) && positive(value.before) &&
        (value.limit === 25 || value.limit === 50 || value.limit === 100)
    case 'journal_totals':
      return fields(value, 'filter', 'before') && selection(value.filter) && positive(value.before)
    case 'journal_card':
      return fields(value, 'id', 'through') && id(value.id) && positive(value.through)
    case 'audit_period':
      return fields(value, 'start', 'end', 'through') && period(value)
    case 'get_period_report':
      return fields(value, 'start', 'end') && typeof value.start === 'number' && typeof value.end === 'number' &&
        optionalInteger(value.start, 1) && optionalInteger(value.end, value.start)
    case 'get_day_history':
      return fields(value, 'day') && value.day !== undefined && optionalInteger(value.day, 1)
    case 'get_game_snapshot':
    case 'get_reconciliation': return fields(value)
    case 'get_journal_page':
      return fields(value, 'after', 'through', 'limit', 'productId') &&
        optionalInteger(value.after, 0) && optionalInteger(value.through, 0) &&
        optionalInteger(value.limit, 1, 100) &&
        (value.productId === undefined || product(value.productId))
    case 'get_financial_report':
      return fields(value, 'fromSequence') && optionalInteger(value.fromSequence, 1)
    case 'get_command_result':
    case 'get_operation_details':
    case 'get_receipt_details':
    case 'get_supply_details':
    case 'get_visit_details': return fields(value, 'id') && id(value.id)
    default: return false
  }
}

function envelope(value: unknown): value is Envelope & Record<string, unknown> {
  return record(value) && value.protocolVersion === PROTOCOL_VERSION &&
    id(value.messageId) && id(value.requestId) && id(value.gameId) && id(value.sessionId)
}

function commandId(value: unknown) {
  return id(value) && value.startsWith('cmd_') && value.length > 4
}

type SimulationCommand = Envelope & { type: 'command', commandId: string, payload: SimulationRequest }
export type StopRequest = Envelope & { type: 'command', commandId: string, payload: SimulationStop }

export function isStopRequest(value: unknown): value is StopRequest {
  if (!envelope(value) || value.type !== 'command' || !commandId(value.commandId)) return false
  const action = value.payload
  return record(action) && action.name === 'stop_simulation' && fields(action, 'simulationId') &&
    commandId(action.simulationId) && action.simulationId !== value.commandId
}

export function isSimulationRequest(value: unknown): value is SimulationCommand {
  if (!envelope(value) || value.type !== 'command' || !commandId(value.commandId)) return false
  const action = value.payload
  if (!record(action) || !positive(action.expectedRevision)) return false
  if (action.name === 'resume_simulation') {
    return fields(action, 'simulationId', 'mode', 'expectedRevision') && commandId(action.simulationId) &&
      action.simulationId !== value.commandId && (action.mode === 'simulation' || action.mode === 'normal')
  }
  return action.name === 'start_simulation' && fields(action, 'days', 'confirmed', 'expectedRevision')
    && validSimulationDays(action.days) && action.confirmed === true
}

export function isEconomyRequest(value: unknown): value is EconomyRequest {
  if (!envelope(value)) return false
  if (value.type === 'query') return query(value.payload)
  return value.type === 'command' && commandId(value.commandId) && action(value.payload)
}
