import { branches } from '@shared/network'
import { CATALOG } from '@domain/catalog'
import type { VisitResult } from '@shared/economy'
import type { JournalReplies } from '@shared/journal'
import type { Day } from './ledger'

// Касса уже отделила нехватку от отказа по цене и отменённых дополнений.
// Вход — только обработанные визиты выбранной точки за период. Ассортимент определяет последний день.
export function salesStatistics(state: Day, { day, storeId }: { day: number, storeId: string },
  visits: readonly Pick<VisitResult, 'requests'>[]): JournalReplies['sales_statistics'] {
  const first = storeId === state.storeId
  if (day < 1 || day > state.day || (!first &&
    !branches(state).some(p => p.storeId === storeId && day >= p.activationDay))) return { rows: [] }
  const kiosk = first && day < (state.storeOpeningDay ?? Infinity)
  const rows = CATALOG.filter(item => !kiosk || item.availableFromStage === 'kiosk')
    .map(item => ({ productId: item.id, soldQuantity: 0, shortageQuantity: 0 }))
  const products = new Map(rows.map(row => [row.productId, row]))
  for (const visit of visits) {
    for (const request of visit.requests) {
      const row = products.get(request.productId)
      if (!row) throw new RangeError('Товар визита отсутствует в ассортименте точки')
      row.soldQuantity += request.purchasedQuantity
      row.shortageQuantity += request.shortageQuantity
    }
  }
  return { rows }
}
