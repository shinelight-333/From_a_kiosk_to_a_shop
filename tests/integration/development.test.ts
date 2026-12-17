import { expect, it } from 'vitest'
import { createKiosk, restoreKiosk } from '@application/game/kiosk'
import { journalPage } from '@application/journal/search'
import { audit } from '@application/reconciliation/audit'
import { requirements, stockForMorning } from '@domain/development/store-upgrade'
import { firstDayOffers } from '@domain/purchasing/purchase'
import type { Visit } from '@shared/economy'

function evening() {
  const visits = (day: number): Visit[] => Array.from({ length: 50 }, (_, i) => ({
    id: 'day_' + day + '_visit_' + i, customerType: 'regular', serviceTimeMs: 2000 * (i + 1),
    requests: [{ productId: 'milk', requestedQuantity: 2, maxUnitPrice: 9000 }],
  }))
  const game = createKiosk('development', visits(1))
  game.command('price', { name: 'set_retail_price', productId: 'water', price: 3400 })
  for (const day of [1, 2]) {
    if (day > 1) game.command('morning', { name: 'next_morning' }, {
      plan: visits(day), offers: firstDayOffers(game.snapshot().stock), random: [],
    })
    game.command('buy' + day, { name: 'purchase_products', items: [{ productId: 'milk',
      quantity: 100, supplierId: 'city_warehouse', expectedUnitPrice: 6000 }] })
    game.command('open' + day, { name: 'start_trading' })
    game.command('close' + day, { name: 'finish_trading' })
  }
  return game
}

it('П76. Учитываются границы каждого условия и все блокировки', () => {
  const values = { receipts: 100, profit: 500000, cash: 1500000, debt: 0, recovering: false, batch: false }
  expect(requirements(values)).toMatchObject({ eligible: true, after: 500000 })
  for (const change of [{ receipts: 99 }, { profit: 499999 }, { cash: 1499999 }, { debt: 1 },
    { recovering: true }, { batch: true }]) {
    expect(requirements({ ...values, ...change }).eligible).toBe(false)
  }
})

it('П77–П78. Устаревший расчёт и нехватка одной копейки исключают оплату', () => {
  const game = evening()
  const before = game.snapshot()
  expect(before).toMatchObject({ paidReceiptCount: 100, cashBalance: 1550000, upgrade: { profit: 550000 } })
  game.command('out', { name: 'withdraw_money', amount: 50000 })
  expect(game.snapshot().upgrade.eligible).toBe(true)
  expect(game.command('old', { name: 'upgrade_to_store', expectedRevision: before.revision }).status).toBe('refused')
  game.command('cent', { name: 'withdraw_money', amount: 1 })
  expect(game.snapshot().upgrade.eligible).toBe(false)
  expect(game.command('late', { name: 'upgrade_to_store', expectedRevision: game.snapshot().revision }).status).toBe('refused')
  expect(game.snapshot()).toMatchObject({ invested: 0, cashBalance: 1499999 })
})

it('П79–П80. Вложение проводится один раз, меняет лимит, сохраняет историю и сверяется с журналом', () => {
  const game = evening()
  game.command('out', { name: 'withdraw_money', amount: 50000 })
  const before = game.snapshot()
  const action = { name: 'upgrade_to_store', expectedRevision: before.revision } as const
  const result = game.command('pay', action)
  expect(result.status).toBe('accepted')
  expect(result.operationIds).toHaveLength(1)
  expect(game.command('pay', action)).toEqual(result)
  expect(game.command('again', { ...action, expectedRevision: game.snapshot().revision }).status).toBe('refused')
  expect(game.snapshot()).toMatchObject({ isStore: false, invested: 1000000, cashBalance: 500000,
    dailyMaintenance: 25000, withdrawalLimit: 0, operatingProfit: before.operatingProfit, storeOpeningDay: 3 })
  const history = game.delta(0).entries
  const copy = restoreKiosk(game.progress(), { history, commands: [] })
  const state = copy.snapshot()
  expect(copy.delta(0).summary).toMatchObject({ investments: 1000000, closingCash: 500000 })
  expect(copy.period(1, 2)).toMatchObject({ invested: 1000000, operatingProfit: 550000, verified: true })
  expect(audit(copy.progress().day, history, { start: 2, end: 2, through: history.length }).status).toBe('verified')
  const offers = firstDayOffers(stockForMorning(state.stock, state))
  copy.command('next', { name: 'next_morning' }, { plan: [], offers, random: [] })
  expect(copy.snapshot()).toMatchObject({ isStore: true, storeId: before.storeId, day: 3, dailyMaintenance: 70000,
    priorProfit: 550000, achievements: before.achievements, personalBalance: before.personalBalance, cashBalance: 500000 })
  expect(copy.snapshot().stock.slice(0, 6)).toEqual(before.stock)
  expect(copy.snapshot().stock.slice(6).map(i => i.quantity)).toEqual([0, 0, 0, 0])
  expect(copy.period(1, 2).goods).toHaveLength(6)
  expect(copy.snapshot().offers).toHaveLength(20)
  const entries = copy.delta(0).entries
  const page = journalPage(entries, { start: 1, end: 3, through: entries.length, view: 'development',
    sources: [], types: [], products: [], kind: 'any', text: '' }, entries.length + 1, 25)
  expect(page.rows.map(i => i.type)).toEqual(['store_upgraded', 'development_investment'])
  copy.command('trade', { name: 'start_trading' })
  copy.command('finish', { name: 'finish_trading' })
  expect(copy.period(3, 3)).toMatchObject({ accrued: 70000, invested: 0, verified: true })
})
