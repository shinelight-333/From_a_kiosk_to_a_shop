import type { SupplierId } from './economy'
import { isMoney } from './money'
import { PRODUCT_IDS, type ProductId } from './product'

export const fallbacks = {
  skip: 'Пропустить заказ',
  city: 'Городской склад',
  minimum: 'Заказать минимум',
}

export interface RuleSettings {
  productId: ProductId
  supplierId: SupplierId
  threshold: number
  initialTarget: number
  cashReserve: number
  wholesaleFallback: keyof typeof fallbacks
}

export interface AutomationRule extends RuleSettings {
  id: string
  storeId: string
  enabled: boolean
  copiedFrom?: string
  pausedByRecovery?: string
  lastEvaluationId?: string
  retryAvailableCash?: number
  mode: 'fixed'
  createdDay: number
  updatedDay: number
}

export function validSettings(value: unknown): value is RuleSettings {
  if (!value || typeof value !== 'object') return false
  const row = value as Partial<RuleSettings>
  return PRODUCT_IDS.some(id => id === row.productId) &&
    (row.supplierId === 'city_warehouse' || row.supplierId === 'wholesale_market') &&
    typeof row.wholesaleFallback === 'string' && Object.hasOwn(fallbacks, row.wholesaleFallback) &&
    typeof row.threshold === 'number' && Number.isSafeInteger(row.threshold) && row.threshold > 0 &&
    typeof row.initialTarget === 'number' && Number.isSafeInteger(row.initialTarget) &&
    row.initialTarget > row.threshold && isMoney(row.cashReserve) && row.cashReserve >= 0
}
