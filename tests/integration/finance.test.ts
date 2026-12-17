import { expect, it } from 'vitest'
import { createKiosk, type Kiosk } from '@application/game/kiosk'
import { firstDayOffers } from '@domain/purchasing/purchase'
import { financials, withdraw, type Accounts } from '@domain/finance/kiosk'
import { goals, quarterShare, readAmount } from '@shared/finance'
import { kopecks } from '@shared/money'
import type { Visit } from '@shared/economy'

function visitors(id: string, count: number): Visit[] {
  return Array.from({ length: count }, (_, n) => ({
    id: id + n, customerType: 'regular', serviceTimeMs: 3000 + n * 1000,
    requests: [{ productId: 'water', maxUnitPrice: 4000, requestedQuantity: 1 }],
  }))
}

function close(game: Kiosk) {
  const d = game.snapshot().day
  expect(game.command('open' + d, { name: 'start_trading' }).status).toBe('accepted')
  expect(game.command('close' + d, { name: 'finish_trading' }).status).toBe('accepted')
}

function next(game: Kiosk, plan: Visit[]) {
  const { day } = game.progress()
  game.command('next' + day.day, { name: 'next_morning' },
    { plan, offers: firstDayOffers(day.stock), random: [] })
}

it('П06, П55. Диапазон включает оба дня, прошлые цены и остатки не меняются', () => {
  const game = createKiosk('demo', visitors('a', 30))
  game.command('order', { name: 'purchase_products', items: [{ productId: 'water', quantity: 50,
    supplierId: 'city_warehouse', expectedUnitPrice: 2000 }] })
  close(game)
  game.command('draw', { name: 'withdraw_money', amount: 10000 })
  const first = game.period(1, 1)
  expect(first).toMatchObject({ purchases: 100000, revenue: 105000, costOfGoodsSold: 60000,
    operatingProfit: 20000, withdrawn: 10000, opening: { cash: 1000000 }, closing: { cash: 970000 } })
  next(game, visitors('b', 20))
  game.command('price', { name: 'set_retail_price', productId: 'water', price: 4000 })
  close(game)
  const before = game.snapshot()
  const second = game.period(2, 2)
  expect(second).toMatchObject({ purchases: 0, revenue: 80000, operatingProfit: 15000,
    opening: first.closing, withdrawn: 0, visitors: 20, receipts: 20, verified: true })
  expect(second.goods[0]).toMatchObject({ opening: 20, openingCost: 40000, closing: 0, retail: 4000 })
  expect(game.period(1, 1).goods[0]).toMatchObject({ closing: 20, retail: 3500 })
  expect(game.period(1, 1).verified).toBeNull()
  expect(game.period(1, 2)).toMatchObject({ purchases: 100000, revenue: 185000, withdrawn: 10000,
    operatingProfit: 35000, closing: second.closing })
  expect(game.snapshot()).toEqual(before)
  expect(before.withdrawalLimit).toBe(25000)
  expect(() => game.period(2, 1)).toThrow()
  expect(() => game.period(1, 3)).toThrow()
})

it('П54. Продажи по шести товарам, остатки и вывод 500 ₽ сходятся с вечерним отчётом', () => {
  const sales = [
    ['water', 15, 2000], ['bread', 14, 3000], ['cookies', 10, 4500],
    ['juice', 9, 5500], ['milk', 12, 6000], ['eggs', 10, 9000],
  ] as const
  const plan: Visit[] = []
  for (const [productId, count] of sales) {
    for (let i = 0; i < count; i++) {
      plan.push({ id: 'v' + plan.length, customerType: 'regular', serviceTimeMs: 3000 + plan.length * 1000,
        requests: [{ productId, requestedQuantity: 1, maxUnitPrice: 12500 }] })
    }
  }
  const game = createKiosk('demo', plan)
  game.command('order', { name: 'purchase_products',
    items: sales.map(([productId, , expectedUnitPrice]) => ({
      productId, quantity: 20, supplierId: 'city_warehouse', expectedUnitPrice,
    })) })
  close(game)
  expect(game.snapshot()).toMatchObject({ cashBalance: 863000, withdrawalLimit: 134500 })
  game.command('draw', { name: 'withdraw_money', amount: 50000 })
  expect(game.snapshot()).toMatchObject({ cashBalance: 813000, withdrawalLimit: 84500 })
  const r = game.period(1, 1)
  expect(r).toMatchObject({ purchases: 600000, revenue: 488000, costOfGoodsSold: 328500,
    operatingProfit: 134500, withdrawn: 50000, closing: { cash: 813000, debt: 0, personal: 50000 }, verified: true })
  expect(r.goods.reduce((sum, i) => sum + i.closing, 0)).toBe(50)
  const stockCost = r.goods.reduce((sum, i) => sum + i.cost, 0)
  expect(stockCost).toBe(271500)
  expect(r.goods.reduce((sum, i) => sum + i.closing * i.retail, 0) - stockCost).toBe(130500)
  expect(r.closing.cash + stockCost + r.closing.personal).toBe(1134500)
})

it('П50, П51. Начисление не дублирует погашенный долг', () => {
  const game = createKiosk('debt', [])
  game.command('order', { name: 'purchase_products', items: [{ productId: 'water', quantity: 495,
    supplierId: 'city_warehouse', expectedUnitPrice: 2000 }] })
  close(game)
  expect(game.period(1, 1)).toMatchObject({ accrued: 25000, paid: 10000, closing: { debt: 15000 } })
  next(game, visitors('b', 20))
  close(game)
  expect(game.period(2, 2)).toMatchObject({ accrued: 25000, paid: 40000, operatingProfit: 5000,
    opening: { debt: 15000 }, closing: { debt: 0 } })
  expect(game.period(1, 2)).toMatchObject({ paid: 50000, accrued: 50000, verified: true })
})

it('П64. Точный ввод копеек и округление быстрых сумм вниз', () => {
  expect(['1,03', '0.01', '0,1', '14'].map(readAmount)).toEqual([103, 1, 10, 1400])
  for (const bad of ['', '-1', '0.001', '5e2', '1,', 'Infinity', '9007199254740991']) {
    expect(readAmount(bad)).toBeNull()
  }
  expect([1, 2, 3, 4].map(q => quarterShare(103, q))).toEqual([25, 51, 77, 103])
  expect(quarterShare(1, 1)).toBe(0)
})

function accounts(cash: number, personal = 0): Accounts {
  return { cashBalance: kopecks(cash), priorProfit: kopecks(10000000), paidReceiptCount: 1,
    personalBalance: kopecks(personal), revenue: kopecks(0), accrued: kopecks(0),
    costOfGoodsSold: kopecks(0), maintenanceDebt: kopecks(0) }
}

it('П61–П63. Лимит зависит от накопленного результата, кассы и долга', () => {
  const game = accounts(800000, 200000)
  game.priorProfit = kopecks(500000)
  expect(financials(game).withdrawalLimit).toBe(300000)
  expect(() => withdraw(game, 300001, true, 2000, true)).toThrow('limit_exceeded')
  game.maintenanceDebt = kopecks(1)
  expect(financials(game).withdrawalLimit).toBe(0)
  expect(() => withdraw(game, 1, true, 2000, true)).toThrow('outstanding_debt')
  expect(withdraw(accounts(30000), 5000, false, 2000, true).amount).toBe(5000)
  expect(() => withdraw(accounts(30000), 5001, false, 2000, true)).toThrow('risk_confirmation_required')
  expect(withdraw(accounts(30000), 28001, true, 2000, true).limitAfter).toBe(1999)
})

it('П67. При одном выводе можно получить сразу три достижения, все пять выдаются один раз', () => {
  let total = 0
  const unlocked = []
  for (const amount of [1000000, 4000000, 5000000]) {
    const result = withdraw(accounts(11000000 - total, total), amount, false, 2000, false)
    total = result.personalAfter
    expect(result.achievements).toHaveLength(amount === 1000000 ? 3 : 1)
    unlocked.push(...result.achievements)
  }
  expect(unlocked).toEqual(goals.map(i => i.code))
  expect(total).toBe(10000000)
})
