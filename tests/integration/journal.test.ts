import { expect, it } from 'vitest'
import { createKiosk, restoreKiosk } from '@application/game/kiosk'
import { journalPage, journalTotals, normalize } from '@application/journal/search'
import { journalCard } from '@application/journal/card'
import { audit } from '@application/reconciliation/audit'
import type { Selection } from '@shared/journal'
import type { Visit } from '@shared/economy'
import { kopecks } from '@shared/money'

function sales() {
  const goods = ['bread', 'milk', 'cookies'] as const
  const customers: Visit[] = [[2, 1, 3], [0, 2, 1], [1, 0, 2], [2, 1, 0]].map((row, index) => ({
    id: 'visit_' + index, customerType: 'regular', serviceTimeMs: 3000 + 1000 * index,
    requests: row.flatMap((quantity, i) => quantity ?
      [{ productId: goods[i]!, requestedQuantity: quantity, maxUnitPrice: 10000 }] : []),
  }))
  const game = createKiosk('demo', customers)
  game.command('order', { name: 'purchase_products', items: goods.map((productId, i) => ({
    productId, quantity: 10, expectedUnitPrice: [3000, 6000, 4500][i]!, supplierId: 'city_warehouse',
  })) })
  game.command('open', { name: 'start_trading' })
  game.command('close', { name: 'finish_trading' })
  return game
}

const scope = (through: number): Selection => ({
  start: 1, end: 1, through, view: 'all', sources: [], types: [], products: [], text: '', kind: 'any',
})

it('П291–П293. Поиск документа и названия относится к текущему прохождению', () => {
  const entries = sales().dayEntries(1)
  for (const id of ['receipt_001', 'visit_0', 'op_003']) {
    expect(journalCard(entries, id, entries.length)?.row.id).toBe('op_003')
  }
  expect(journalCard(entries, 'supply_001', entries.length)?.row.id).toBe('op_002')
  expect(journalCard(entries, 'receipt_001', 2)).toBeNull()
  expect(journalCard(createKiosk('new', []).dayEntries(1), 'receipt_001', 100)).toBeNull()
  expect(normalize('  МЁД  ')).toBe('мед')
  const query = { ...scope(entries.length), text: '  ХЛЕБ ', sources: ['customer'] as Selection['sources'] }
  expect(journalPage(entries, query, entries.length + 1, 50).rows.map(i => i.label.split(' ')[0]))
    .toEqual(['receipt_004', 'receipt_003', 'receipt_001'])
})

it('П297–П298. Суммы строк, уникальных чеков и выручка периода', () => {
  const entries = sales().dayEntries(1)
  const filter: Selection = { ...scope(entries.length), view: 'sales', text: ' МоЛ ' }
  expect(journalTotals(entries, filter, entries.length + 1).totals).toMatchObject({
    count: 3, receipts: 3, units: 4, amount: 36000, revenue: 80000, periodRevenue: 98000,
  })
  expect(journalTotals(entries, { ...filter, text: '', products: ['milk', 'bread'] }, entries.length + 1).totals)
    .toMatchObject({ count: 4, receipts: 4, amount: 56000, incoming: 98000, periodRevenue: 98000 })
})

it('П279–П280, П299–П302. Порядок, страницы и фиксированная граница', () => {
  const game = createKiosk('pages', [])
  const buy = (n: number) => game.command('cmd_' + n, { name: 'purchase_products',
    items: [{ productId: 'water', supplierId: 'city_warehouse', quantity: 1, expectedUnitPrice: 2000 }] })
  for (let n = 0; n < 125; n++) buy(n)
  const f: Selection = { ...scope(game.snapshot().lastEventSequence), view: 'purchases' }
  buy(126)
  const entries = game.dayEntries(1)
  for (const limit of [25, 50, 100]) {
    const ids: number[] = []
    let before: number | null = f.through + 1
    while (before !== null) {
      const page = journalPage(entries, f, before, limit)
      ids.push(...page.rows.map(i => i.number))
      before = page.next
    }
    expect(ids).toEqual(Array.from({ length: 125 }, (_, i) => 126 - i))
    expect(journalTotals(entries, f, entries.length + 1).totals).toMatchObject({ count: 125, outgoing: 250000 })
  }
  expect(journalTotals(entries, { ...f, through: entries.length }, entries.length + 1).totals.count).toBe(126)
  for (let n = 0; n < 130; n++) game.command('price' + n, { name: 'set_retail_price', productId: 'water', price: 3500 })
  const all = game.dayEntries(1)
  const chunk = journalTotals(all, scope(all.length), all.length + 1)
  const rest = journalTotals(all, scope(all.length), chunk.next!)
  expect(chunk.totals.count + rest.totals.count).toBe(257)
  expect(chunk.totals.outgoing + rest.totals.outgoing).toBe(252000)
  expect(rest.next).toBeNull()
})

it('П310. Лишняя копейка видна при сверке, исходные операции доступны после остановки', () => {
  const game = createKiosk('audit', [])
  game.command('buy', { name: 'purchase_products', items: [
    { productId: 'water', supplierId: 'city_warehouse', quantity: 166, expectedUnitPrice: 2000 },
    { productId: 'bread', supplierId: 'city_warehouse', quantity: 1, expectedUnitPrice: 3000 },
  ] })
  const progress = game.progress()
  progress.day.cashBalance = kopecks(665001)
  const copy = restoreKiosk(progress, { history: game.dayEntries(1), commands: [] })
  const report = copy.journal({ name: 'audit_period', start: 1, end: 1, through: 2 })
  expect(report).toMatchObject({ status: 'mismatch', first: null })
  if (!('checks' in report)) throw new Error('Нет проверок')
  expect(report.checks[0]).toMatchObject({ expected: 665000, actual: 665001 })
  expect(() => copy.command('open', { name: 'start_trading' })).toThrow()
  expect(copy.dayEntries(1)).toEqual(game.dayEntries(1))
})

it('П311. Взаимная компенсация двух ошибок на полке не скрывает расхождения', () => {
  const game = sales()
  const day = game.progress().day
  day.stock.find(i => i.id === 'bread')!.quantity++
  day.stock.find(i => i.id === 'milk')!.quantity--
  const report = audit(day, game.dayEntries(1), scope(day.lastEventSequence))
  expect(report.status).toBe('mismatch')
  expect(report.checks[1]!.actual).toBe(report.checks[1]!.expected)
  expect(report.inventory.filter(i => i.expected !== i.actual).map(i => i.name)).toEqual([
    'Хлеб · свой товар', 'Молоко · свой товар',
  ])
})

it('Первая ошибка в документах локализуется даже при верном конечном балансе', () => {
  const game = sales()
  const rows = game.dayEntries(1)
  const entry = rows.find(e => e.type === 'sale')!
  entry.cashAfter = kopecks(entry.cashAfter + 1)
  const report = audit(game.progress().day, rows, scope(rows.length))
  expect(report.first?.id).toBe(entry.id)
  expect(report.status).toBe('mismatch')
})
it('П308–П309. Итог другой версии или более поздней границы не подтверждает отчёт', () => {
  const game = sales()
  const summary = game.delta(0).summary!
  expect(summary).toMatchObject({ revenue: 98000, visitors: 4, paidReceipts: 4, soldQuantity: 15,
    throughEventSequence: game.snapshot().lastEventSequence, closingCash: game.snapshot().cashBalance })
  summary.revenue++
  expect(game.compareDays([{ day: 1, summary }])).toEqual([1])
  expect(game.compareDays([{ day: 1 }, { day: 1, summary: { ...summary, summaryVersion: 999 } },
    { day: 1, summary: { ...summary, throughEventSequence: 999 } }])).toEqual([])
  expect(game.period(1, 1).revenue).toBe(98000)
})

