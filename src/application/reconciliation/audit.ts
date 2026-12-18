import { branches } from '@shared/network'
import { batchFor } from '@shared/recovery'
import { names } from '@shared/hall'
import type { Audit, Check, Period } from '@shared/journal'
import type { Day, Entry } from '../journal/ledger'
import { summary } from '../journal/search'
import { reconcile, replay } from './replay'

// Срезы включают обе даты. Только текущий снимок на той же границе
// может служить независимым подтверждением восстановленного результата.
export function audit(day: Day, history: Entry[], period: Period): Audit {
  const { start, end, through } = period
  if (start < 1 || start > end || end > day.day || through < 1 || through > day.lastEventSequence) {
    throw new RangeError('Недопустимые границы сверки')
  }
  const entries = history.filter(e => e.day <= end && e.eventSequence <= through)
  const live = end === day.day && through === day.lastEventSequence
  const prior = replay(entries.filter(e => e.day < start || e.type === 'initial_capital'))
  const check = live ? reconcile(day, entries) : null
  const result = check?.report ?? replay(entries)
  const { closing } = result
  const issues = check?.issues ?? result.issues
  const itemized: Check[] = []
  let expectedQty = 0, actualQty = 0, expectedCost = 0, actualCost = 0
  function compare(name: string, expected: number, actual: number, units = false): Check {
    return { name, expected, actual: live ? actual : null, units }
  }
  for (const item of day.stock) {
    const owned = closing.stock.find(i => i.productId === item.id)
    const batch = result.consigned.find(i => i.productId === item.id)?.quantity ?? 0
    const inStore = day.recovery?.items.find(i => i.productId === item.id)?.quantity ?? 0
    const all = [day, ...branches(day)].flatMap(p => p.stock.filter(i => i.id === item.id))
    const quantity = all.reduce((n, i) => n + i.quantity, 0)
    const cost = all.reduce((n, i) => n + i.ownedTotalCost, 0)
    const title = names[item.id]
    itemized.push(compare(title + ' · свой товар', owned?.quantity ?? 0, quantity, true),
      compare(title + ' · под реализацию', batch, inStore, true),
      compare(title + ' · стоимость своего запаса', owned?.cost ?? 0, cost))
    expectedQty += (owned?.quantity ?? 0) + batch
    actualQty += quantity + inStore
    expectedCost += owned?.cost ?? 0
    actualCost += cost
  }
  const openingAssets = prior.closing.cash - prior.closing.debt +
    prior.closing.stock.reduce((sum, item) => sum + item.cost, 0)
  const cash = day.cashBalance + branches(day).reduce((n, p) => n + p.cashBalance, 0)
  const debt = day.maintenanceDebt + branches(day).reduce((n, p) => n + p.maintenanceDebt, 0)
  const checks = [
    ...(day.second && result.networkDay ? [day, ...branches(day)].slice(0, result.activations.length).flatMap((point, index) => {
      const expected = result.points[index]!
      const title = 'Магазин ' + (index + 1)
      return [compare(title + ' · касса', expected.cash, point.cashBalance),
        compare(title + ' · долг', expected.debt, point.maintenanceDebt),
        compare(title + ' · под реализацию',
          result.batchStore === point.storeId ? result.consigned.reduce((n, i) => n + i.quantity, 0) : 0,
          batchFor(day.recovery, point.storeId)?.items.reduce((n, i) => n + i.quantity, 0) ?? 0, true),
        compare(title + ' · запасы', expected.stock.reduce((sum, i) => sum + i.cost, 0),
          point.stock.reduce((sum, i) => sum + i.ownedTotalCost, 0))]
    }) : []),
    compare('Касса', closing.cash, cash),
    compare('Количество товаров', expectedQty, actualQty, true),
    compare('Стоимость своего запаса', expectedCost, actualCost),
    compare('Долг за содержание', closing.debt, debt),
    compare('Общий баланс', openingAssets + result.operatingProfit - prior.operatingProfit,
      cash + actualCost - debt + (day.personalBalance - prior.closing.personal)
        + (result.invested - prior.invested)),
  ]
  const mismatch = issues.length > 0 || [...checks, ...itemized].some(i => i.actual !== null && i.actual !== i.expected)
  const first = entries.find(e => e.eventSequence === result.firstIssue)
  return { start, end, through, checks, inventory: itemized, issues,
    first: first ? summary(first) : null, status: mismatch ? 'mismatch' : live ? 'verified' : 'restored',
    openingCash: prior.closing.cash, change: closing.cash - prior.closing.cash }
}
