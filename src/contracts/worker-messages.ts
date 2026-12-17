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
  gameId: string
  sessionId: string
  revision: number
  payload: MorningSnapshot
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isMessage(value: unknown): value is Message & Record<string, unknown> {
  return record(value) && value.protocolVersion === PROTOCOL_VERSION
    && typeof value.messageId === 'string' && value.messageId.length > 0
    && typeof value.requestId === 'string' && value.requestId.length > 0
}

export function isSnapshotQuery(value: unknown): value is SnapshotQuery {
  return isMessage(value) && value.type === 'query' && record(value.payload)
    && value.payload.name === 'get_game_snapshot' && Object.keys(value.payload).length === 1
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
  return typeof value.gameId === 'string' && value.gameId.length > 0
    && typeof value.sessionId === 'string' && value.sessionId.length > 0
    && typeof value.revision === 'number' && Number.isSafeInteger(value.revision) && value.revision > 0
    && value.revision === value.payload.revision && value.gameId === value.payload.gameId
    && typeof day === 'number' && Number.isSafeInteger(day) && day > 0 && phase === 'morning'
    && isMoney(cashBalance) && isMoney(dailyMaintenance)
    && Array.isArray(stock) && stock.length > 0 && stock.every(isShelfItem)
    && new Set(stock.map(item => item.id)).size === stock.length
}
