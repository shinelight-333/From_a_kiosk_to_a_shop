// Только для чтения ранее проведённых событий.
import type { ProductId } from '@shared/product'
import type { adaptiveTarget, DemandDay } from '@shared/target'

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
  | { type: 'adaptation_reset', scope: 'product' | 'store' | 'network', resetThroughDay: number, affected: ResetItem[] }

