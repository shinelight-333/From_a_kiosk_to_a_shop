import { ALGORITHM_VERSION, demandTarget, updateAdaptation, type AdaptationState } from '@domain/adaptation/target'
import { isStore } from '@domain/development/store-upgrade'
import { Refusal } from '@domain/inventory/stock'
import type { ResetAdaptation } from '@shared/economy'
import type { ProductId } from '@shared/product'
import { adaptiveTarget, DEFAULT_MAXIMUM, WINDOW_DAYS, type DemandDay } from '@shared/target'
import type { Entry, Transaction } from '../journal/ledger'
import { dailyDemand } from './demand'

interface RecoveryDay {
  storeId: string
  maintenanceWaived: boolean
}

interface Calculation {
  algorithmVersion: string
  observations: DemandDay[]
  weightedSum: number
  calculatedTarget?: number
  replacedDay?: number
  reasonCode: 'recovery' | 'partial' | 'collecting' | 'fixed' | 'unconfigured' |
    ReturnType<typeof adaptiveTarget>['reason']
  excluded?: DemandDay
  recovery?: RecoveryDay
  previousTarget?: number
  newTarget?: number
  threshold?: number
  maximumTarget?: number
  initialTarget?: number
}

interface ResetItem {
  productId: ProductId
  days: number
  previousTarget?: number
  newTarget?: number
}

export type AdaptationEvent =
  | { type: 'adaptation_calculated', productId: ProductId, details: Calculation, recoveryDay?: true }
  | { type: 'adaptation_reset', scope: ResetAdaptation['scope'], resetThroughDay: number, affected: ResetItem[] }

// Подготавливаем итоги вместе с закрытием. Они попадут в игру только после сверки всей транзакции.
export function prepareDemand(tx: Transaction, history: readonly Entry[], recovery?: RecoveryDay) {
  const { day, adaptation } = tx
  if (!isStore(day)) return
  const rows = dailyDemand(day, history, !!recovery)
  for (const row of rows) {
    const state = adaptation.find(s => s.storeId === row.storeId && s.productId === row.productId)
    if (row.day <= (state?.resetThroughDay ?? 0)) row.eligible = false
  }
  const next = updateAdaptation(adaptation, rows, day.automationRules)
  tx.demandObservations = rows
  tx.nextAdaptation = next
  for (const row of rows) {
    const { storeId, productId, soldQuantity, shortageQuantity, demandQuantity } = row
    const pair = (r: { storeId: string, productId: ProductId }) => r.storeId === storeId && r.productId === productId
    const before = adaptation.find(pair)
    if (before && before.lastProcessedDay >= row.day) continue
    const state = next.find(pair)!
    const rule = day.automationRules?.find(pair)
    const details: Calculation = {
      algorithmVersion: state.algorithmVersion, observations: demandTarget(state).observations,
      weightedSum: state.weightedSum, reasonCode: 'collecting',
      ...(state.calculatedTarget !== undefined ? { calculatedTarget: state.calculatedTarget } : {}),
    }
    if (!row.eligible) {
      details.reasonCode = recovery ? 'recovery' : 'partial'
      if (recovery) details.recovery = recovery
      details.excluded = { day: row.day, soldQuantity, shortageQuantity, demandQuantity }
    } else {
      if (before?.observations.length === WINDOW_DAYS) details.replacedDay = before.observations[0]!.day
      if (state.calculatedTarget !== undefined) details.reasonCode = rule ? 'fixed' : 'unconfigured'
    }
    if (rule?.mode === 'adaptive') {
      const target = adaptiveTarget(state, rule)
      details.initialTarget = rule.initialTarget
      details.threshold = rule.threshold
      details.maximumTarget = rule.maximumTarget ?? DEFAULT_MAXIMUM
      details.previousTarget = adaptiveTarget(before, rule).currentTarget
      details.newTarget = target.currentTarget
      if (row.eligible) details.reasonCode = target.reason
    }
    tx.point = storeId === day.storeId ? day : day.second!
    tx.event({ type: 'adaptation_calculated', productId, details, ...(recovery ? { recoveryDay: true } : {}) }, 'system')
  }
  tx.point = day
}

export function resetAdaptation(tx: Transaction, action: ResetAdaptation) {
  const { day } = tx
  if (!isStore(day) || action.confirmed !== true || action.expectedRevision !== day.revision - 1) {
    throw new Refusal('stale_adaptation')
  }
  const active = day.second && day.second.activationDay <= day.day ? [day, day.second] : [day]
  const points = action.scope === 'network' ? active : active.filter(p => p.storeId === action.storeId)
  if (!points.length || (action.scope === 'network' && points.length !== 2)) throw new Refusal('wrong_store')
  if (!['product', 'store', 'network'].includes(action.scope)) throw new Refusal('invalid_scope')
  const resetThroughDay = day.phase === 'morning' ? day.day - 1 : day.day
  const next = [...tx.adaptation]
  for (const point of points) {
    const { storeId } = point
    const products = point.stock.filter(item => action.scope !== 'product' || item.id === action.productId)
    if (!products.length) throw new Refusal('unavailable_product')
    tx.point = point
    const affected: ResetItem[] = []
    const resetAtSequence = day.lastEventSequence + 1
    for (const { id: productId } of products) {
      const index = next.findIndex(s => s.storeId === storeId && s.productId === productId)
      const prior = next[index]
      const rule = day.automationRules?.find(r => r.storeId === storeId && r.productId === productId)
      affected.push({ productId, days: prior?.observations.length ?? 0,
        ...(rule?.mode === 'adaptive' ? { previousTarget: adaptiveTarget(prior, rule).currentTarget,
          newTarget: rule.initialTarget } : {}) })
      const cleared: AdaptationState = { gameId: day.gameId, storeId, productId, algorithmVersion: ALGORITHM_VERSION,
        observations: [], weightedSum: 0, lastProcessedDay: prior?.lastProcessedDay ?? 0,
        resetAtDay: day.day, resetAtSequence, resetThroughDay }
      next[index < 0 ? next.length : index] = cleared
    }
    tx.event({ type: 'adaptation_reset', scope: action.scope, resetThroughDay, affected })
  }
  tx.nextAdaptation = next
}
