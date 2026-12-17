import { isStore } from '@domain/development/store-upgrade'
import type { DemandObservation } from '@domain/adaptation/target'
import type { ProductId } from '@shared/product'
import type { Day, Entry } from '../journal/ledger'

export type { DemandObservation } from '@domain/adaptation/target'

// Визиты уже могли сохраниться по одному до команды закрытия. Читаем весь
// текущий день из сверенного журнала, но выдаём наблюдения только с новым закрытием.
export function demandAtClose(state: Day, history: readonly Entry[], after: number): DemandObservation[] {
  if (!isStore(state) || state.phase !== 'evening') return []
  const closing = history.findLast(entry => entry.type === 'day_closed')
  if (!closing || closing.day !== state.day || closing.eventSequence <= after) return []

  // Восстановление могло завершиться при самом закрытии дня.
  return dailyDemand(state, history, !!closing.recoveryDay)
}

export function dailyDemand(state: Day, history: readonly Entry[], isRecoveryDay: boolean): DemandObservation[] {
  const points = state.second && state.day >= state.second.activationDay ? [state, state.second] : [state]
  const rows: DemandObservation[] = []
  const byStore = new Map<string, Map<ProductId, DemandObservation>>()
  for (const point of points) {
    const products = new Map<ProductId, DemandObservation>()
    byStore.set(point.storeId, products)
    for (const { id } of point.stock) {
      const row = { gameId: state.gameId, storeId: point.storeId, productId: id, day: state.day,
        soldQuantity: 0, shortageQuantity: 0, demandQuantity: 0, isRecoveryDay, eligible: !isRecoveryDay }
      products.set(id, row)
      rows.push(row)
    }
  }

  const seen = new Set<string>()
  for (let i = history.length - 1; i >= 0; i--) {
    const entry = history[i]!
    if (entry.day !== state.day) break
    if (!('visit' in entry) || seen.has(entry.visit.id)) continue
    seen.add(entry.visit.id)
    const products = byStore.get(entry.storeId)
    // У отказа без чека тоже есть итог запроса. Для отказа по цене и
    // отменённого дополнения касса уже исключила непроданные единицы из дефицита.
    for (const request of entry.visit.requests) {
      const row = products?.get(request.productId)
      if (!row) throw new RangeError('Товар визита отсутствует в ассортименте магазина')
      row.soldQuantity += request.purchasedQuantity
      row.shortageQuantity += request.shortageQuantity
      row.demandQuantity = row.soldQuantity + row.shortageQuantity
    }
  }
  return rows
}
