import { expect, it } from 'vitest'
import { createKiosk, type Kiosk } from '@application/game/kiosk'
import { journalCard } from '@application/journal/card'
import { snapshot } from '@application/journal/ledger'
import { firstDayOffers } from '@domain/purchasing/purchase'
import { sale } from '@domain/sales/sale'
import { kopecks } from '@shared/money'
import type { Visit } from '@shared/economy'
import { dayHistory } from '@worker/street'

function morning(game: Kiosk, plan: Visit[] = [], wait = false) {
  const day = game.progress().day
  const prepared = { plan, random: [], offers: firstDayOffers(day.stock, () => 1500) }
  const action = { name: wait ? 'wait_for_morning' : 'next_morning' } as const
  const id = 'day_' + day.day
  const result = game.command(id, action, prepared)
  expect(result.status).toBe('accepted')
  expect(game.command(id, action, prepared)).toEqual(result)
  expect(game.snapshot().day).toBe(day.day + 1)
}

function close(game: Kiosk) {
  const d = game.snapshot().day
  expect(game.command('start' + d, { name: 'start_trading' }).status).toBe('accepted')
  expect(game.command('end' + d, { name: 'finish_trading' }).status).toBe('accepted')
  expect(game.reconciliation().ok).toBe(true)
}

function bankrupt() {
  const game = createKiosk('demo', [])
  for (let d = 1; d <= 40; d++) {
    if (d > 1) morning(game)
    close(game)
  }
  expect(game.snapshot()).toMatchObject({ bankrupt: true, cashBalance: 0 })
  expect(game.command('aid', { name: 'accept_consignment' }).status).toBe('accepted')
  return game
}

function milk(quantity: number, maxUnitPrice = 10000): Visit {
  return { id: 'milk', customerType: 'regular', serviceTimeMs: 3000,
    requests: [{ productId: 'milk', requestedQuantity: quantity, maxUnitPrice }] }
}

it('П18, П23. Переносит запас и старую поставку, обновляет скидку только на новый день', () => {
  const game = createKiosk('demo', [milk(1)])
  game.command('order', { name: 'purchase_products', items: [{ productId: 'milk', quantity: 30,
    supplierId: 'wholesale_market', expectedUnitPrice: 5400 }] })
  close(game)
  const before = game.snapshot()
  morning(game)
  expect(game.snapshot()).toMatchObject({ stock: before.stock, cashBalance: before.cashBalance, revenue: 0 })
  expect(game.snapshot().offers.find(i => i.productId === 'milk' && i.supplierId === 'wholesale_market')
    ?.unitPrice).toBe(5100)
  expect(game.details('supply', 'supply_001')).toMatchObject({ items: [{ unitPrice: 5400 }], totalPayment: 162000 })
  expect(game.command('skip', { name: 'wait_for_morning' }).status).toBe('refused')
  close(game)
  expect(game.report().accrued).toBe(50000)
})

it('П19. Различает 19,99 и 20 ₽ при пустых полках', () => {
  const { day } = createKiosk('demo', []).progress()
  expect(snapshot({ ...day, cashBalance: kopecks(1999) }).bankrupt).toBe(true)
  expect(snapshot({ ...day, cashBalance: kopecks(2000) }).bankrupt).toBe(false)
})

it('П20, П71, П72. Одна выплата, две льготы, после них обычный тариф', () => {
  const game = bankrupt()
  morning(game, [milk(1)])
  expect(game.command('again', { name: 'accept_consignment' }).status).toBe('refused')
  for (const price of [8099, 8100, 9900, 9901, 9000]) {
    expect(game.command('p' + price, { name: 'set_consignment_price', productId: 'milk', price }).status)
      .toBe(price < 8100 || price > 9900 ? 'refused' : 'accepted')
  }
  close(game)
  expect(game.snapshot()).toMatchObject({ cashBalance: 3000, revenue: 9000, costOfGoodsSold: 6000,
    accrued: 0, recovery: { grace: 1 } })
  expect(dayHistory(game.dayEntries(41))[0]).toMatchObject({ amount: 9000, payout: { amount: 6000, after: 3000 } })
  morning(game)
  close(game)
  expect(game.snapshot().accrued).toBe(0)
  morning(game)
  close(game)
  expect(game.snapshot()).toMatchObject({ accrued: 25000, maintenanceDebt: 22000,
    recovery: { grace: 0, idleDays: 2 } })
  expect(game.report().supplierPayments).toBe(6000)
})

it('П319–П322. Утренний возврат и ожидание не расходуют льготу и не создают торговлю', () => {
  const game = bankrupt()
  morning(game, [milk(1)])
  const action = { name: 'return_consignment' } as const
  const result = game.command('back', action)
  expect(game.command('back', action)).toEqual(result)
  expect(game.command('early', { name: 'accept_consignment' }).status).toBe('refused')
  morning(game, [], true)
  expect(game.dayEntries(41).some(row => 'visit' in row || row.type === 'maintenance_accrual')).toBe(false)
  expect(game.command('new', { name: 'accept_consignment' }).status).toBe('accepted')
  expect(game.snapshot()).toMatchObject({ cashBalance: 0, day: 42, recovery: { grace: 2 } })
})

it.each([10000, 9200, 8900])('П173–П175. Сначала партия, затем свой запас при пределе %i', limit => {
  const game = bankrupt()
  const { stock, recovery } = game.progress().day
  const own = stock.find(i => i.id === 'milk')!
  own.quantity = 2
  own.ownedTotalCost = kopecks(10800)
  own.retailPrice = kopecks(9500)
  recovery!.items.find(i => i.productId === 'milk')!.quantity = 1
  const result = sale(stock, milk(3, limit), recovery)
  expect(result.receipt.revenue).toBe(limit === 10000 ? 28000 : limit === 9200 ? 9000 : 0)
  expect(result.receipt.costOfGoodsSold).toBe(limit === 10000 ? 16800 : limit === 9200 ? 6000 : 0)
  expect(result.visit.requests[0]?.shortageQuantity).toBe(0)
  expect(result.payout).toBe(limit === 8900 ? 0 : 6000)
})

it('П70, П74. После полной продажи право на льготу возвращается через три обычных дня', () => {
  const game = bankrupt()
  const plan = game.snapshot().stock.flatMap(({ id }, index) => [3, 3, 3, 1].map((quantity, i) => ({
    ...milk(quantity), id: id + i, serviceTimeMs: 3000 + (index * 4 + i) * 1000,
    requests: [{ productId: id, requestedQuantity: quantity, maxUnitPrice: 20000 }],
  })))
  morning(game, plan)
  close(game)
  expect(game.snapshot()).toMatchObject({ cashBalance: 145000, revenue: 445000, costOfGoodsSold: 300000,
    accrued: 0, recovery: null, regularDays: 0 })
  for (let i = 1; i <= 3; i++) {
    morning(game)
    close(game)
    expect(game.snapshot().regularDays).toBe(i)
  }
})

it('П38–П43. Два чека по 150 ₽ различаются причиной отказа, уход без покупки не даёт чек', () => {
  const plan: Visit[] = [8800, 9000, 9000, 9000].map((limit, index) => {
    const visit = milk(1, limit)
    return { ...visit, id: 'visit_' + index, serviceTimeMs: 3000 + index * 1000,
      requests: index === 1 ? visit.requests : [
        { productId: 'bread', maxUnitPrice: 4000, requestedQuantity: 2 },
        ...visit.requests, { productId: 'cookies', maxUnitPrice: 7000, requestedQuantity: 1 },
      ] }
  })
  const game = createKiosk('visits', plan)
  game.command('order', { name: 'purchase_products', items: [
    { productId: 'milk', quantity: 1, supplierId: 'city_warehouse', expectedUnitPrice: 6000 },
    { productId: 'bread', quantity: 4, supplierId: 'city_warehouse', expectedUnitPrice: 3000 },
    { productId: 'cookies', quantity: 3, supplierId: 'city_warehouse', expectedUnitPrice: 4500 },
  ] })
  close(game)
  const rows = dayHistory(game.dayEntries(1)).filter(row => row.visit)
  expect(rows.map(row => row.amount)).toEqual([15000, 9000, 15000, 0])
  expect(rows[0]?.visit?.items[1]).toMatchObject({ status: 'price_refusal', shortageQuantity: 0 })
  expect(rows[2]?.visit?.items[1]).toMatchObject({ status: 'out_of_stock', shortageQuantity: 1 })
  expect(rows[2]?.receiptId).toBe('receipt_003')
  expect(rows[3]?.receiptId).toBeUndefined()
  expect(rows[3]?.visit?.items[2]).toMatchObject({ status: 'cancelled', shortageQuantity: 0 })
})

it('П176. Смешанный чек проводится один раз, выплата учитывается при сверке', () => {
  const game = bankrupt()
  const plan = Array.from({ length: 3 }, (_, i) => ({ ...milk(3), id: 'prior' + i, serviceTimeMs: 3000 + 3000 * i }))
  morning(game, plan)
  close(game)
  morning(game, [milk(3)])
  game.command('own', { name: 'purchase_products', items: [
    { productId: 'milk', quantity: 2, supplierId: 'city_warehouse', expectedUnitPrice: 6000 },
  ] })
  game.command('price', { name: 'set_retail_price', productId: 'milk', price: 9500 })
  close(game)
  const before = game.snapshot()
  game.command('repeat', { name: 'finish_trading' })
  expect(game.snapshot()).toEqual(before)
  const rows = dayHistory(game.dayEntries(42)).filter(row => row.visit)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ amount: 28000, payout: { amount: 6000 },
    lines: [{ consigned: true, quantity: 1 }, { consigned: false, quantity: 2 }] })
  expect(rows[0]?.visit?.revenue).toBe(28000)
  const documents = game.dayEntries(42)
  for (const id of [rows[0]!.id, rows[0]!.payout!.id]) {
    const card = journalCard(documents, id, before.lastEventSequence)
    expect(card?.group.map(i => i.delta)).toEqual([28000, -6000])
    expect(card?.group.reduce((sum, i) => sum + (i.delta ?? 0), 0)).toBe(22000)
  }
  expect(before).toMatchObject({ cashBalance: 37000, revenue: 28000, costOfGoodsSold: 18000 })
})
