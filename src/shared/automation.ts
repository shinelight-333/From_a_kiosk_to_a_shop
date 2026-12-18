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
  exceptions?: RuleField[]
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

export const ruleFields = ['threshold', 'initialTarget', 'cashReserve', 'supplierId', 'wholesaleFallback'] as const
export type RuleField = typeof ruleFields[number]
export type RuleValues = Pick<RuleSettings, RuleField>
export type RuleDefaults = Partial<Record<string, RuleValues>>
export const startingRule: RuleValues = {
  threshold: 5, initialTarget: 20, cashReserve: 100000, supplierId: 'city_warehouse', wholesaleFallback: 'skip',
}

export function inherited(defaults: RuleDefaults | undefined, store: string): RuleValues {
  return defaults?.[store] ?? defaults?.network ?? startingRule
}

// У старых правил нет отметок отдельных полей. Сохраняем отличия от общих значений.
export function protectedFields(rule: AutomationRule): RuleField[] {
  return rule.exceptions ?? ruleFields.filter(field => rule[field] !== startingRule[field])
}

export interface RuleEdit {
  stores: string[]
  products: ProductId[]
  patch: Partial<RuleValues>
  action: 'save' | 'enable' | 'disable'
  scope: 'common' | 'exception' | 'reset'
}

function validPatch(patch: Partial<RuleValues>) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return false
  return Object.entries(patch).every(([key, value]) => {
    switch (key) {
      case 'threshold': return Number.isSafeInteger(value) && Number(value) > 0
      case 'initialTarget': return Number.isSafeInteger(value) && Number(value) > 1
      case 'cashReserve': return isMoney(value) && value >= 0
      case 'supplierId': return value === 'city_warehouse' || value === 'wholesale_market'
      case 'wholesaleFallback': return typeof value === 'string' && Object.hasOwn(fallbacks, value)
      default: return false
    }
  })
}

export function validEdit(value: unknown): value is RuleEdit {
  if (!value || typeof value !== 'object') return false
  const edit = value as RuleEdit
  const { stores, products, patch, action, scope } = edit
  return Object.keys(edit).length === 5 && Array.isArray(stores) && stores.length > 0 && stores.length <= 5 &&
    new Set(stores).size === stores.length && Array.from(stores).every(id => typeof id === 'string' && /^store_00[1-5]$/.test(id)) &&
    Array.isArray(products) && products.length > 0 && products.length <= PRODUCT_IDS.length &&
    new Set(products).size === products.length && Array.from(products).every(id => PRODUCT_IDS.includes(id)) &&
    (scope === 'common' || scope === 'exception' || scope === 'reset') &&
    (action === 'save' || action === 'enable' || action === 'disable') && validPatch(patch) &&
    (action !== 'disable' || (scope === 'common' && !Object.keys(patch).length)) &&
    (scope === 'common' || Object.keys(patch).length > 0)
}

export function validDefaults(defaults: RuleDefaults, ids: string[]) {
  return !!defaults && typeof defaults === 'object' && !Array.isArray(defaults) &&
    Object.entries(defaults).every(([id, row]) => (id === 'network' || ids.includes(id)) && !!row &&
      validPatch(row) && Object.keys(row).length === ruleFields.length && validSettings({ ...row, productId: 'water' }))
}
