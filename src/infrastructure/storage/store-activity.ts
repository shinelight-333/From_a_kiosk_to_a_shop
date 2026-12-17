import type { Delta } from '@application/ports/save'
import { SECOND, type StoreActivity } from '@shared/network'

// Сводка восстанавливается из документов текущего дня и обновляется по новым операциям.
export function storeActivity(entries: Delta['entries'], prior?: [StoreActivity, StoreActivity]) {
  const empty = (): StoreActivity => ({ revenue: 0, gross: 0, supplies: 0, purchased: 0 })
  const result: [StoreActivity, StoreActivity] = prior ? [{ ...prior[0] }, { ...prior[1] }] : [empty(), empty()]
  for (const entry of entries) {
    const row = result[entry.storeId === SECOND ? 1 : 0]
    if (entry.type === 'sale') {
      row.revenue += entry.revenue
      row.gross += entry.grossProfit
    } else if (entry.type === 'purchase') {
      row.supplies++
      row.purchased += entry.totalPayment
    }
  }
  return result
}
