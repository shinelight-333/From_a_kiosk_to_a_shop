import { working } from './network'
import { inherited, protectedFields, ruleFields, validEdit, validSettings, type AutomationRule,
  type RuleDefaults, type RuleEdit, type RuleField, type RuleValues } from './automation'
import { PRODUCT_IDS, type ProductId } from './product'
import { forecast, type Forecast } from './replenishment'
import { batchFor } from './recovery'
import type { Recovery } from './economy'

type Point = {
  storeId: string
  cashBalance: number
  stock: (Parameters<typeof forecast>[1] & { id: ProductId })[]
}

interface Business extends Point {
  day: number
  offers: Parameters<typeof forecast>[4]
  recovery: Recovery | null
  automationRules?: AutomationRule[]
  ruleDefaults?: RuleDefaults
  others?: (Point & { activationDay: number })[]
  second?: Point & { activationDay: number }
}

export function activePoints(game: Business) {
  return [game, ...working(game)]
}

export interface PlannedRule {
  storeId: string
  productId: ProductId
  previous: AutomationRule | undefined
  values: RuleValues
  enabled: boolean
  exceptions: RuleField[]
  skipped: RuleField[]
  changed: boolean
  check?: Forecast
}

function assign<K extends RuleField>(target: RuleValues, source: Partial<RuleValues>, key: K) {
  if (source[key] !== undefined) target[key] = source[key]
}

// Предпросмотр и обработчик используют один порядок обхода, независимо от порядка отметок в форме.
export function planRules(game: Business, edit: RuleEdit, points: Point[] = activePoints(game)) {
  if (!validEdit(edit)) return null
  const stores = points.filter(point => edit.stores.includes(point.storeId))
  if (stores.length !== edit.stores.length) return null
  const defaults = { ...game.ruleDefaults }
  const rows: PlannedRule[] = []
  const totals: { storeId: string, before: number, after: number }[] = []
  const fields = ruleFields.filter(field => edit.patch[field] !== undefined)
  const common = edit.scope === 'common' && fields.length && stores.every(p => p.stock.length === edit.products.length)
  const network = common && stores.length > 1 && stores.length === points.length
  if (network) {
    const next = { ...inherited(defaults, 'network'), ...edit.patch }
    if (!validSettings({ ...next, productId: 'water' })) return null
    defaults.network = next
  }

  for (const point of stores) {
    const { storeId, stock } = point
    const base = inherited(game.ruleDefaults, storeId)
    if (common) {
      const next = { ...base, ...edit.patch }
      if (!validSettings({ ...next, productId: 'water' })) return null
      defaults[storeId] = next
    }
    const batch = batchFor(game.recovery, storeId)
    let cash: number = point.cashBalance
    for (const productId of PRODUCT_IDS) {
      if (!edit.products.includes(productId)) continue
      const item = stock.find(i => i.id === productId)
      if (!item) return null
      const previous = game.automationRules?.find(r => r.storeId === storeId && r.productId === productId)
      const values = { ...base }
      if (previous) for (const key of ruleFields) assign(values, previous, key)
      const old = previous ? protectedFields(previous) : []
      const exceptions = new Set(old)
      const skipped: RuleField[] = []
      for (const key of fields) {
        if (edit.scope === 'common' && exceptions.has(key)) {
          skipped.push(key)
          continue
        }
        if (edit.scope === 'reset') exceptions.delete(key)
        if (edit.scope === 'exception') exceptions.add(key)
        assign(values, edit.scope === 'reset' ? base : edit.patch, key)
      }
      const settings = { ...values, productId }
      if (!validSettings(settings)) return null
      const enabled = edit.action === 'enable' || (edit.action === 'save' && !!previous?.enabled)
      const changed = previous ? previous.enabled !== enabled ||
        ruleFields.some(key => previous[key] !== values[key] || exceptions.has(key) !== old.includes(key)) :
        enabled || (edit.action === 'save' && fields.length > 0 && edit.scope !== 'reset')
      const row: PlannedRule = { storeId, productId, previous, values, enabled, exceptions: [...exceptions], skipped, changed }
      if (enabled && changed && edit.action === 'enable') {
        const consigned = batch?.items.find(i => i.productId === productId)?.quantity ?? 0
        row.check = forecast(settings, item, consigned, cash, game.offers)
        if (row.check.result === 'order') cash -= row.check.orderCost
      }
      rows.push(row)
    }
    totals.push({ storeId, before: point.cashBalance, after: cash })
  }
  return { rows, totals, defaults, defaultsChanged: !!common && JSON.stringify(defaults) !== JSON.stringify(game.ruleDefaults) }
}
