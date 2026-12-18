import type { StoreReport } from '@shared/finance'
import { numberOf } from '@shared/network'
import type { Entry } from '../journal/ledger'
import type { replay } from './replay'

type Point = ReturnType<typeof replay>['points'][number]

export function compareStores(history: Entry[], start: number, end: number, activationDay: number,
  before: Point[], after: Point[], extra: number[] = []): [StoreReport, StoreReport, ...StoreReport[]] {
  const opening = [1, activationDay, ...extra]
  const firstShopDay = history.find(e => e.type === 'store_upgraded')?.day ?? activationDay
  const recent = history.filter(e => e.type === 'day_closed' && e.day <= end).slice(-3)
  const since = [firstShopDay, activationDay, ...extra]
  const visits = opening.map(() => 0)
  function point(index: number): StoreReport {
    const prior = before[index]!
    const now = after[index]!
    return { opened: opening[index]!, days: 0, visitors: 0, receipts: 0, revenue: 0, costOfGoodsSold: 0,
      grossProfit: 0, accrued: 0, operatingProfit: 0, expenses: { rent: 0, utilities: 0, service: 0 },
      openingCash: prior.cash, closingCash: now.cash, debt: now.debt, purchases: 0, paid: 0, invested: 0,
      withdrawn: 0, supplierPayments: 0, incoming: 0, outgoing: 0,
      inventory: now.stock.reduce((sum, item) => sum + item.cost, 0) }
  }
  const stores: [StoreReport, StoreReport, ...StoreReport[]] = [point(0), point(1), ...extra.map((_, i) => point(i + 2))]
  for (const e of history) {
    const index = numberOf(e.storeId) - 1
    if (!stores[index]) continue
    if ('visit' in e && e.day >= since[index]! && recent.some(d => d.day === e.day)) {
      visits[index] = visits[index]! + 1
    }
    if (e.day < start || e.day > end) continue
    const row = stores[index]!
    if ('visit' in e) row.visitors++
    switch (e.type) {
      // Одно общее начало торговли, включая дни без чеков. Вечер открытия не считается.
      case 'trading_started':
        for (const store of stores) if (e.day >= store.opened) store.days++
        break
      case 'sale':
        row.receipts++
        row.revenue += e.revenue
        row.costOfGoodsSold += e.costOfGoodsSold
        break
      case 'maintenance_accrual': row.expenses[e.article] += e.amount; row.accrued += e.amount; break
      case 'maintenance_payment': row.paid += e.amount; break
      case 'purchase': row.purchases += e.totalPayment; break
      case 'withdrawal': row.withdrawn += e.amount; break
      case 'supplier_payment': row.supplierPayments += e.amount; break
      case 'development_investment': row.invested += e.amount; break
      case 'opening_transfer_in':
      case 'transfer_in': row.incoming += e.amount; break
      case 'opening_transfer_out':
      case 'transfer_out': row.outgoing += e.amount; break
    }
  }
  for (const [index, row] of stores.entries()) {
    const days = recent.filter(d => d.day >= since[index]!).length
    if (days) row.recentVisitors = visits[index]! / days
    row.grossProfit = row.revenue - row.costOfGoodsSold
    row.operatingProfit = row.grossProfit - row.accrued
  }
  return stores
}
