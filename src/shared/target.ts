// Совместимость с прежними правилами закупок и документами журнала.
export const WINDOW_DAYS = 5
export const WEIGHT_SUM = 15
export const DEFAULT_MAXIMUM = 100

export interface DemandDay {
  day: number
  soldQuantity: number
  shortageQuantity: number
  demandQuantity: number
}

interface TargetSettings {
  threshold: number
  initialTarget: number
  maximumTarget?: number
}

// Границы принадлежат правилу. Их можно изменить без пересчёта истории спроса.
export function adaptiveTarget(state: { calculatedTarget?: number, weightedSum: number } | undefined,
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

