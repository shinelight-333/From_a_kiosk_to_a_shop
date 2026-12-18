import { compareStores } from './comparison'
import { numberOf, FIRST, SECOND } from '@shared/network'
import { CATALOG } from '@domain/catalog'
import type { PeriodReport } from '@shared/finance'
import type { Day, Entry } from '../journal/ledger'
import { reconcile, replay } from './replay'

// Открытие периода — состояние до первой операции первого дня.
// Стартовый капитал уже в кассе, это не поступление от торговли.
export function periodReport(day: Day, history: Entry[], start: number, end: number): PeriodReport {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || start > end || end > day.day) {
    throw new RangeError('Проверьте границы периода')
  }
  const prior = replay(history.filter(e => e.day < start || e.type === 'initial_capital'))
  const current = end === day.day ? reconcile(day, history) : null
  const through = current?.report ?? replay(history.filter(e => e.day <= end))
  const goods = day.stock.filter(item => through.opened ||
    CATALOG.some(product => product.id === item.id && product.availableFromStage === 'kiosk')).map(item => {
    const before = prior.closing.stock.find(i => i.productId === item.id)
    const after = through.closing.stock.find(i => i.productId === item.id)
    return {
      id: item.id, retail: Number(item.initialRetailPrice),
      ...(through.networkDay ? { shelves: through.activations.map((_, i) => ({
        quantity: through.points[i]!.stock.find(row => row.productId === item.id)?.quantity ?? 0,
        price: Number(item.initialRetailPrice),
      })), secondRetail: Number(item.initialRetailPrice),
        secondClosing: through.points[1]!.stock.find(i => i.productId === item.id)?.quantity ?? 0 } : {}),
      opening: before?.quantity ?? 0,
      openingCost: before?.cost ?? 0, closing: after?.quantity ?? 0, cost: after?.cost ?? 0,
      sold: 0, purchased: 0, revenue: 0, costOfGoodsSold: 0, batchPrice: 0, payout: 0,
      batchOpening: prior.consigned.find(i => i.productId === item.id)?.quantity ?? 0,
      batch: through.consigned.find(i => i.productId === item.id)?.quantity ?? 0,
    }
  })
  const expenses = { rent: 0, service: 0, utilities: 0 }
  const withdrawals: PeriodReport['withdrawals'] = []
  let visitors = 0, refused = 0, shortage = 0
  for (const e of history) {
    if (e.type === 'withdrawal') withdrawals.push({ day: e.day, storeId: e.storeId, sequence: e.sequence,
      amount: e.amount, cashAfter: e.cashAfter, personalAfter: e.personalAfter })
    if (e.day > end) continue
    if (e.type === 'network_created' && e.copyPrices) for (const row of goods) {
      if (e.storeId === SECOND) row.secondRetail = row.retail
      if (row.shelves) row.shelves[numberOf(e.storeId) - 1]!.price = row.shelves[numberOf(e.sourceStoreId ?? FIRST) - 1]!.price
    }
    if (e.type === 'price_changed' || e.type === 'consignment_price_changed') {
      const row = goods.find(i => i.id === e.productId)!
      if (e.type === 'price_changed') {
        if (row.shelves) row.shelves[numberOf(e.storeId) - 1]!.price = e.after
        if (e.storeId === SECOND) row.secondRetail = e.after
        if (e.storeId === FIRST) row.retail = e.after
      } else row.batchPrice = e.after
    }
    if (e.type === 'consignment_received') for (const i of e.items) {
      const row = goods.find(r => r.id === i.productId)!
      row.batchPrice = i.price
      row.payout = i.payout
    }
    if (e.day < start) continue
    if ('visit' in e) {
      visitors++
      for (const item of e.visit.requests) {
        shortage += item.shortageQuantity
        if (item.status === 'price_refusal') refused += item.requestedQuantity - item.purchasedQuantity
      }
    }
    if (e.type === 'maintenance_accrual') expenses[e.article] += e.amount
    if (e.type === 'purchase' || e.type === 'sale') for (const line of e.items) {
      const row = goods.find(i => i.id === line.productId)!
      if ('unitPrice' in line) row.purchased += line.quantity
      else {
        row.sold += line.quantity
        row.revenue += line.revenue
        row.costOfGoodsSold += line.costOfGoodsSold
      }
    }
  }
  const balances = ({ cash, debt, personal }: typeof prior.closing) => ({ cash, debt, personal })
  return { start, end,
    ...(through.networkDay && through.consigned.some(i => i.quantity) ? { batchStore: through.batchStore } : {}),
    ...(day.second ? { stores: compareStores(history, start, end, day.second.activationDay, prior.points, through.points,
      (day.others ?? []).filter(p => p.activationDay <= end).map(p => p.activationDay)) } : {}),
    opening: balances(prior.closing), closing: balances(through.closing),
    revenue: through.revenue - prior.revenue, purchases: through.purchases - prior.purchases,
    costOfGoodsSold: through.costOfGoodsSold - prior.costOfGoodsSold,
    grossProfit: through.grossProfit - prior.grossProfit,
    operatingProfit: through.operatingProfit - prior.operatingProfit, cumulative: through.operatingProfit,
    paid: through.paid - prior.paid, accrued: through.accrued - prior.accrued,
    invested: through.invested - prior.invested, cumulativeInvested: through.invested,
    withdrawn: through.withdrawn - prior.withdrawn, supplierPayments: through.supplierPayments - prior.supplierPayments,
    receipts: through.receipts - prior.receipts, visitors, shortage, refused, expenses, goods, withdrawals,
    verified: current?.ok ?? (through.issues.length ? false : null) }
}
