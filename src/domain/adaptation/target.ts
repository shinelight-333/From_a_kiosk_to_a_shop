import type { ProductId } from '@shared/product'

export const ALGORITHM_VERSION = '1.0.0'
export const WINDOW_DAYS = 5
const WEIGHT_SUM = 15
const DEFAULT_MAXIMUM = 100

export interface DemandObservation {
  gameId: string
  storeId: string
  productId: ProductId
  day: number
  soldQuantity: number
  shortageQuantity: number
  demandQuantity: number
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
export function updateAdaptation(previous: readonly AdaptationState[], rows: readonly DemandObservation[]) {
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
    if (row.eligible && !row.isRecoveryDay) {
      state.observations = [...state.observations, row].slice(-WINDOW_DAYS)
      Object.assign(state, calculateWindow(state.observations))
    }
    if (prior) states[index] = state
    else states.push(state)
  }
  return states
}

interface TargetSettings {
  threshold: number
  initialTarget: number
  maximumTarget?: number
}

// Границы принадлежат правилу. Их можно изменить без пересчёта истории спроса.
export function adaptiveTarget(state: AdaptationState | undefined,
  { threshold, initialTarget, maximumTarget = DEFAULT_MAXIMUM }: TargetSettings) {
  if (![threshold, initialTarget, maximumTarget].every(Number.isSafeInteger) ||
    threshold <= 0 || threshold >= initialTarget || initialTarget > maximumTarget) {
    throw new RangeError('Проверьте порог, начальную цель и максимум')
  }
  if (state?.calculatedTarget === undefined) {
    return { currentTarget: initialTarget, reason: 'initial' as const }
  }
  const { calculatedTarget, weightedSum } = state
  const currentTarget = Math.min(maximumTarget, Math.max(threshold + 1, calculatedTarget))
  const reason: 'minimum' | 'maximum' | 'demand' = calculatedTarget < threshold + 1 ? 'minimum' :
    calculatedTarget > maximumTarget ? 'maximum' : 'demand'
  return { currentTarget, reason, calculatedTarget, averageDemand: weightedSum / WEIGHT_SUM,
    twoDayDemand: 2 * weightedSum / WEIGHT_SUM }
}
