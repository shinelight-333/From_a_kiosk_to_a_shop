import type { SimulationState } from '@shared/economy'
import type { RunCheck, RunReport } from '@shared/simulation-report'
import { batchFor } from '@shared/recovery'
import { names } from '@shared/hall'
import type { Day, Entry } from '../journal/ledger'
import { compareStores } from '../reconciliation/comparison'
import { reconcile, replay } from '../reconciliation/replay'

function balances({ closing }: ReturnType<typeof replay>) {
  return { cash: closing.cash, debt: closing.debt, inventory: closing.stock.reduce((sum, i) => sum + i.cost, 0) }
}

// Состояние до первого события включает все ручные действия в тот же день.
// Факт берём из снимка именно на границе отчёта, независимо от расчёта по журналу.
export function simulationReport(day: Day, history: Entry[], run: SimulationState): RunReport {
  if (day.gameId !== run.gameId || day.revision !== run.revision || day.lastEventSequence !== run.lastConfirmedSequence ||
    run.firstSequence < 1 || run.firstSequence > run.lastConfirmedSequence + 1 || run.status === 'running') {
    throw new RangeError('Граница отчёта не совпадает с сохранением')
  }
  const start = run.firstSequence - 1
  const entries = history.slice(start, run.lastConfirmedSequence)
  const earlier = history.slice(0, start)
  const prior = replay(earlier)
  const priorVisits = earlier.filter(e => e.day === run.startDay && 'visit' in e).length
  const { report: current, issues } = reconcile(day, history)
  const opening = balances(prior)
  const closing = balances(current)
  const totals = compareStores(entries, run.startDay, run.day, day.second?.activationDay ?? Infinity,
    prior.points, current.points)
  const rules: RunReport['rules'] = { order: 0, threshold: 0, cash: 0, minimum: 0, loss: 0, range: 0 }
  const changes: RunReport['changes'] = []
  let calculations = 0, supplies = 0, operations = 0, completed = 0, firstDayVisits = 0, lastDayVisits = 0
  for (const e of entries) {
    if ('sequence' in e) operations++
    if (e.type === 'purchase') supplies++
    if (e.type === 'day_closed') completed++
    if ('visit' in e && e.day === run.startDay) firstDayVisits++
    if ('visit' in e && e.day === run.day) lastDayVisits++
    if (e.type === 'rule_checked') rules[e.evaluation.result]++
    if (e.type === 'adaptation_calculated') {
      calculations++
      const { previousTarget: from, newTarget: to } = e.details
      if (from === undefined || to === undefined || from === to) continue
      const row = changes.find(i => i.productId === e.productId && i.storeId === e.storeId)
      if (row) {
        row.count++
        row.to = to
      } else changes.push({ storeId: e.storeId, productId: e.productId, from, to, count: 1 })
    }
  }
  const visits = totals[0].visitors + totals[1].visitors
  const receipts = current.receipts - prior.receipts
  if (run.processedVisits !== visits || run.receipts !== receipts || run.supplies !== supplies ||
    run.processedOperations !== operations || run.completedDays !== completed ||
    entries.some(e => e.executionMode !== 'simulation' || e.day < run.startDay || e.day > run.day)) {
    issues.push('simulation_position')
  }

  const check = (label: string, units = false): RunCheck => ({ label, units, difference: 0, rows: [] })
  const cash = check('Касса')
  const quantity = check('Количество по товарам', true)
  const inventory = check('Стоимость своего запаса')
  const debt = check('Долг за содержание')
  const balance = check('Общий баланс')
  function compare(group: RunCheck, label: string, expected: number, actual: number) {
    group.rows.push({ label, expected, actual })
    // Недостача в одной точке не компенсируется избытком в другой.
    group.difference += Math.abs(expected - actual)
  }
  const stores: RunReport['stores'] = []
  for (const [index, point] of [day, day.second].entries()) {
    if (!point) continue
    const title = day.second ? 'Магазин № ' + (index + 1) : 'Точка'
    const before = prior.points[index]!
    const after = current.points[index]!
    const row = totals[index]!
    const batch = batchFor(day.recovery, point.storeId)
    const cost = point.stock.reduce((sum, i) => sum + i.ownedTotalCost, 0)
    const assets = before.cash - before.debt + before.stock.reduce((sum, i) => sum + i.cost, 0)
    compare(cash, title, after.cash, point.cashBalance)
    compare(debt, title, after.debt, point.maintenanceDebt)
    compare(balance, title, assets + row.operatingProfit, point.cashBalance + cost - point.maintenanceDebt)
    for (const item of point.stock) {
      const owned = after.stock.find(i => i.productId === item.id)
      const consigned = current.batchStore === point.storeId ?
        current.consigned.find(i => i.productId === item.id)?.quantity ?? 0 : 0
      const label = title + ' · ' + names[item.id]
      compare(quantity, label + ' · свой', owned?.quantity ?? 0, item.quantity)
      compare(quantity, label + ' · под реализацию', consigned, batch?.items.find(i => i.productId === item.id)?.quantity ?? 0)
      compare(inventory, label, owned?.cost ?? 0, item.ownedTotalCost)
    }
    stores.push({ storeId: point.storeId, visits: row.visitors, receipts: row.receipts,
      profit: row.operatingProfit, cash: after.cash })
  }
  const checks = [cash, quantity, inventory, debt, balance]
  if (day.second) for (const group of checks) {
    const expected = group.rows.reduce((sum, r) => sum + r.expected, 0)
    const actual = group.rows.reduce((sum, r) => sum + r.actual, 0)
    group.rows.unshift({ label: 'Вся сеть', expected, actual })
  }
  return { visits, receipts, refused: visits - receipts, supplies, operations, entries: entries.length, priorVisits,
    firstDayVisits, lastDayVisits, opening, closing, stores, rules, calculations, changes, checks, issues, differentDays: [],
    revenue: current.revenue - prior.revenue, purchases: current.purchases - prior.purchases,
    supplierPayments: current.supplierPayments - prior.supplierPayments,
    costOfGoodsSold: current.costOfGoodsSold - prior.costOfGoodsSold,
    grossProfit: current.grossProfit - prior.grossProfit, operatingProfit: current.operatingProfit - prior.operatingProfit,
    accrued: current.accrued - prior.accrued, paid: current.paid - prior.paid }
}
