import type { SupplierId } from './economy'
import { isMoney } from './money'
import { PRODUCT_IDS, type ProductId } from './product'
import { DEFAULT_MAXIMUM } from './target'

export const fallbacks = {
  skip: 'Пропустить заказ',
  city: 'Городской склад',
  minimum: 'Заказать минимум',
}

export interface RuleSettings {
  mode?: 'fixed' | 'adaptive'
  maximumTarget?: number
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
  mode: 'fixed' | 'adaptive'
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
    row.initialTarget > row.threshold && isMoney(row.cashReserve) && row.cashReserve >= 0 &&
    (row.mode === undefined || row.mode === 'fixed' || row.mode === 'adaptive') &&
    (row.maximumTarget === undefined || (Number.isSafeInteger(row.maximumTarget) && row.maximumTarget > 0)) &&
    (row.mode !== 'adaptive' || row.initialTarget <= (row.maximumTarget ?? DEFAULT_MAXIMUM))
}

// Команда содержит только ввод игрока. Цель по спросу Worker получает из своей истории.
export function validRuleInput(value: unknown): value is RuleSettings {
  return validSettings(value) && Object.keys(value).every(key => [
    'productId', 'supplierId', 'threshold', 'initialTarget', 'cashReserve', 'wholesaleFallback', 'mode', 'maximumTarget',
  ].includes(key))
}
