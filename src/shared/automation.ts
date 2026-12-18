import type { SupplierId } from './economy'
import { isMoney } from './money'
import { PRODUCT_IDS, type ProductId } from './product'
import { adaptiveTarget, DEFAULT_MAXIMUM } from './target'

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

// Применяется только при чтении старых настроек. Правила без расчёта,
// включая ещё не открывшуюся точку, начинают со своей исходной цели.
export function fixedRule(rule: AutomationRule, state?: { calculatedTarget?: number, weightedSum: number }): AutomationRule {
  if (rule.mode === 'fixed') return rule
  const { currentTarget } = adaptiveTarget(state, rule)
  const fixed: AutomationRule = { ...rule, mode: 'fixed', initialTarget: currentTarget }
  delete fixed.maximumTarget
  return fixed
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

export function validRuleInput(value: unknown): value is RuleSettings {
  return validSettings(value) && (value.mode === undefined || value.mode === 'fixed') && Object.keys(value).every(key => [
    'productId', 'supplierId', 'threshold', 'initialTarget', 'cashReserve', 'wholesaleFallback', 'mode',
  ].includes(key))
}
