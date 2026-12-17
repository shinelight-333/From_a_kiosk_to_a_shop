import { isMoney, type MoneyKopecks } from '@shared/money'
import { PRODUCT_IDS, type ProductId } from '@shared/product'

export interface ShelfItem {
  id: ProductId
  name: string
  unit: string
  basePurchasePrice: MoneyKopecks
  retailPrice: MoneyKopecks
  quantity: number
}

export interface MorningSnapshot {
  day: number
  phase: 'morning'
  cashBalance: MoneyKopecks
  dailyMaintenance: MoneyKopecks
  stock: readonly ShelfItem[]
}

export const PROTOCOL_VERSION = 1

interface Message {
  protocolVersion: typeof PROTOCOL_VERSION
  messageId: string
  requestId: string
}

export interface SnapshotQuery extends Message {
  type: 'query'
  payload: { name: 'get_game_snapshot' }
}

export interface SnapshotResult extends Message {
  type: 'query_result'
  payload: MorningSnapshot
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isMessage(value: unknown): value is Message & Record<string, unknown> {
  return record(value) && value.protocolVersion === PROTOCOL_VERSION
    && typeof value.messageId === 'string' && value.messageId.length > 0
    && typeof value.requestId === 'string' && value.requestId.length > 0
}

export function isSnapshotQuery(value: unknown): value is SnapshotQuery {
  return isMessage(value) && value.type === 'query' && record(value.payload)
    && value.payload.name === 'get_game_snapshot'
}

function isShelfItem(item: unknown): item is ShelfItem {
  return record(item) && PRODUCT_IDS.some(id => id === item.id)
    && typeof item.name === 'string' && typeof item.unit === 'string'
    && isMoney(item.basePurchasePrice) && isMoney(item.retailPrice)
    && typeof item.quantity === 'number' && Number.isSafeInteger(item.quantity) && item.quantity >= 0
}

export function isSnapshotResult(value: unknown): value is SnapshotResult {
  if (!isMessage(value) || value.type !== 'query_result' || !record(value.payload)) return false
  const { day, phase, stock, cashBalance, dailyMaintenance } = value.payload
  return typeof day === 'number' && Number.isSafeInteger(day) && day > 0 && phase === 'morning'
    && isMoney(cashBalance) && isMoney(dailyMaintenance)
    && Array.isArray(stock) && stock.length > 0 && stock.every(isShelfItem)
    && new Set(stock.map(item => item.id)).size === stock.length
}
