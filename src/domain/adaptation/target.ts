import type { ProductId } from '@shared/product'
import type { AutomationRule } from '@shared/automation'
import { adaptiveTarget, WEIGHT_SUM, WINDOW_DAYS, type DemandDay, type DemandTarget } from '@shared/target'

export { adaptiveTarget, WINDOW_DAYS } from '@shared/target'

export const ALGORITHM_VERSION = '1.0.0'

export interface DemandObservation extends DemandDay {
  gameId: string
  storeId: string
  productId: ProductId
  isRecoveryDay: boolean
  eligible: boolean
}

export interface AdaptationState {
  gameId: string
  storeId: string
  productId: ProductId
  algorithmVersion: typeof ALGORITHM_VERSION
  observations: DemandObservation[]
  weightedSum: number
  lastProcessedDay: number
  resetAtDay?: number
  resetAtSequence?: number
  resetThroughDay?: number
  previousTarget?: number
  lastCalculatedDay?: number
  calculatedTarget?: number
}

// Окно принадлежит товару магазина, даже если правила закупки ещё нет.
export function calculateWindow(observations: readonly DemandObservation[]):
  Pick<AdaptationState, 'weightedSum' | 'calculatedTarget' | 'lastCalculatedDay'> {
  const weightedSum = observations.reduce((sum, row, i) => sum + (i + 1) * row.demandQuantity, 0)
  if (!Number.isSafeInteger(2 * weightedSum)) throw new RangeError('Спрос вне диапазона расчёта')
  if (observations.length < WINDOW_DAYS) return { weightedSum }
  if (observations.length > WINDOW_DAYS) throw new RangeError('Слишком много дней в расчёте спроса')
  return { weightedSum, calculatedTarget: Math.ceil(2 * weightedSum / WEIGHT_SUM),
    lastCalculatedDay: observations[WINDOW_DAYS - 1]!.day }
}

// Строки идут по возрастанию дня внутри каждой пары магазина и товара.
export function updateAdaptation(previous: readonly AdaptationState[], rows: readonly DemandObservation[],
  rules: readonly AutomationRule[] = []) {
  const states = [...previous]
  for (const row of rows) {
    const { gameId, storeId, productId, day } = row
    const index = states.findIndex(s => s.gameId === gameId && s.storeId === storeId && s.productId === productId)
    const prior = states[index]
    if (prior && day <= prior.lastProcessedDay) continue
    const state: AdaptationState = prior ? { ...prior, lastProcessedDay: day } : {
      gameId, storeId, productId, algorithmVersion: ALGORITHM_VERSION,
      observations: [], weightedSum: 0, lastProcessedDay: day,
    }
    if (row.eligible && !row.isRecoveryDay && day > (state.resetThroughDay ?? 0)) {
      state.observations = [...state.observations, row].slice(-WINDOW_DAYS)
      Object.assign(state, calculateWindow(state.observations))
      delete state.previousTarget
      const rule = rules.find(r => r.storeId === storeId && r.productId === productId)
      if (rule?.mode === 'adaptive' && state.calculatedTarget !== undefined) {
        state.previousTarget = adaptiveTarget(prior, rule).currentTarget
      }
    }
    if (prior) states[index] = state
    else states.push(state)
  }
  return states
}

// Для карточки достаточно пяти дневных итогов без отдельных запросов покупателей.
export function demandTarget(state: AdaptationState): DemandTarget {
  const { storeId, productId, observations, weightedSum, calculatedTarget, lastCalculatedDay,
    lastProcessedDay, previousTarget } = state
  return { storeId, productId, days: observations.length, weightedSum,
    ...(state.resetAtDay !== undefined ? { resetAtDay: state.resetAtDay,
      resetAtSequence: state.resetAtSequence!, resetThroughDay: state.resetThroughDay! } : {}),
    observations: observations.map(({ day, soldQuantity, shortageQuantity, demandQuantity }) =>
      ({ day, soldQuantity, shortageQuantity, demandQuantity })), lastProcessedDay,
    ...(previousTarget !== undefined ? { previousTarget } : {}),
    ...(calculatedTarget !== undefined ? { calculatedTarget } : {}),
    ...(lastCalculatedDay !== undefined ? { lastCalculatedDay } : {}) }
}
