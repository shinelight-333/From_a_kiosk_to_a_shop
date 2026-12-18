import type { Delta } from '@application/ports/save'
import { numberOf, type StoreActivity } from '@shared/network'

// Сводка восстанавливается из документов текущего дня и обновляется по новым операциям.
export function storeActivity(entries: Delta['entries'], prior?: StoreActivity[], count = 2) {
  const empty = (): StoreActivity => ({ revenue: 0, gross: 0, supplies: 0, purchased: 0 })
  const result = Array.from({ length: count }, (_, i) => prior?.[i] ? { ...prior[i] } : empty())
  for (const entry of entries) {
    const row = result[numberOf(entry.storeId) - 1]
    if (!row) continue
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
