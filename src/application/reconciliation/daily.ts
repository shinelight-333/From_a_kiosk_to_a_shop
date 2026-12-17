import type { ProductId } from '@shared/product'
import type { Entry } from '../journal/ledger'

// Дневной итог можно пересчитать. Он никогда не служит подтверждением
// кассы, долга или остатков при независимой сверке.
export function dailySummaries(entries: readonly Entry[]) {
  const stock = new Map<ProductId, { quantity: number, cost: number, batch: number }>()
  const inventory = () => Array.from(stock, ([productId, item]) => ({ productId, ...item }))
  let cash = 0, debt = 0
  function begin(e: Entry) {
    return {
      summaryVersion: 3, day: e.day, storeId: e.storeId, throughEventSequence: e.eventSequence,
      openingCash: cash, closingCash: cash, openingDebt: debt, closingDebt: debt,
      revenue: 0, purchasePayments: 0, costOfGoodsSold: 0, grossProfit: 0, operatingProfit: 0,
      maintenanceAccrued: 0, maintenancePaid: 0, supplierPayments: 0, withdrawals: 0, investments: 0,
      incomingTransfer: 0, outgoingTransfer: 0,
      visitors: 0, paidReceipts: 0, soldQuantity: 0, openingStock: inventory(), closingStock: inventory(),
      productTotals: {} as Partial<Record<ProductId, { sold: number, bought: number, revenue: number, cost: number }>>,
    }
  }
  const summaries = new Map<number, ReturnType<typeof begin>>()
  let row: ReturnType<typeof begin> | undefined
  function finish() {
    if (!row) return
    row.closingStock = inventory()
    row.closingCash = cash
    row.closingDebt = debt
    row.grossProfit = row.revenue - row.costOfGoodsSold
    row.operatingProfit = row.grossProfit - row.maintenanceAccrued
    summaries.set(row.day, row)
  }
  for (const e of entries) {
    if (!row || row.day !== e.day) {
      finish()
      row = begin(e)
    }
    row.throughEventSequence = e.eventSequence
    if ('visit' in e) row.visitors++
    if (!('sequence' in e)) continue
    cash += e.cashDelta
    debt += e.debtDelta
    switch (e.type) {
      case 'transfer_in':
      case 'opening_transfer_in': row.incomingTransfer += e.amount; break
      case 'transfer_out':
      case 'opening_transfer_out': row.outgoingTransfer += e.amount; break
      case 'initial_capital': row.openingCash = cash; break
      case 'development_investment': row.investments += e.amount; break
      case 'withdrawal': row.withdrawals += e.amount; break
      case 'maintenance_accrual': row.maintenanceAccrued += e.amount; break
      case 'maintenance_payment': row.maintenancePaid += e.amount; break
      case 'supplier_payment': row.supplierPayments += e.amount; break
      case 'purchase': row.purchasePayments += e.totalPayment; break
      case 'sale':
        row.paidReceipts++
        row.revenue += e.revenue
        row.costOfGoodsSold += e.costOfGoodsSold
        break
    }
    if (!('items' in e)) continue
    for (const i of e.items) {
      const item = stock.get(i.productId) ?? { quantity: 0, cost: 0, batch: 0 }
      stock.set(i.productId, item)
      if (!('quantityAfter' in i)) {
        item.batch = e.type === 'consignment_received' ? i.quantity : 0
        continue
      }
      const totals = row.productTotals[i.productId] ??= { sold: 0, bought: 0, revenue: 0, cost: 0 }
      if ('allocations' in i) {
        row.soldQuantity += i.quantity
        totals.sold += i.quantity
        totals.revenue += i.revenue
        totals.cost += i.costOfGoodsSold
        if (i.allocations[0]?.source === 'consignment') {
          item.batch = i.quantityAfter
          continue
        }
      } else totals.bought += i.quantity
      item.quantity += i.quantityAfter - i.quantityBefore
      item.cost += i.costAfter - i.costBefore
    }
  }
  finish()
  return summaries
}

export type DailySummary = ReturnType<typeof dailySummaries> extends Map<number, infer T> ? T : never

export function compareDays(entries: readonly Entry[], stored: { day: number, summary?: DailySummary }[]) {
  if (!stored.length) return []
  const expected = dailySummaries(entries)
  return stored.flatMap(({ day, summary }) => {
    const actual = expected.get(day)
    if (!actual || !summary || summary.summaryVersion !== actual.summaryVersion ||
      summary.throughEventSequence !== actual.throughEventSequence) return []
    return JSON.stringify(actual) === JSON.stringify(summary) ? [] : [day]
  })
}
