import { describe, expect, it } from 'vitest'
import { createKiosk, type Kiosk } from '@application/game/kiosk'
import { reconcile } from '@application/reconciliation/replay'
import { CATALOG } from '@domain/catalog'
import { kopecks } from '@shared/money'
import type { CartItem, CustomerRequest, Visit } from '@shared/economy'
import type { ProductId } from '@shared/product'

function item(productId: ProductId, quantity: number, price: number, wholesale = false): CartItem {
  return { productId, quantity, expectedUnitPrice: price,
    supplierId: wholesale ? 'wholesale_market' : 'city_warehouse' }
}

function request(productId: ProductId, requestedQuantity = 1, maxUnitPrice = 20000): CustomerRequest {
  return { productId, requestedQuantity, maxUnitPrice }
}

function create(baskets: CustomerRequest[][] = [], catalog: ReadonlyArray<typeof CATALOG[number]> = CATALOG) {
  const visits = baskets.map((requests, index): Visit => ({
    id: 'visit_' + index, customerType: 'regular', serviceTimeMs: 3000 + index * 1000, requests,
  }))
  return createKiosk('game_test', visits, catalog)
}

function buy(game: Kiosk, id: string, ...items: CartItem[]) {
  return game.command(id, { name: 'purchase_products', items })
}

function finish(game: Kiosk) {
  expect(game.command('open', { name: 'start_trading' }).status).toBe('accepted')
  expect(game.command('close', { name: 'finish_trading' }).status).toBe('accepted')
  expect(game.reconciliation().ok).toBe(true)
}

function controlDay() {
  // Условный товар П01 за 50 ₽ встречается только в этом сценарии.
  const catalog = CATALOG.map(row => row.id !== 'cookies' ? row :
    { ...row, basePurchasePrice: kopecks(5000), initialRetailPrice: kopecks(8000) })
  const game = create(Array.from({ length: 10 }, () => [request('cookies', 3)]), catalog)
  buy(game, 'order', item('cookies', 100, 5000))
  finish(game)
  return game
}

describe('Первый день и финансовый журнал', () => {
  it('П01, П05, П06. Восстанавливает итог дня и остатки на границе периода', () => {
    const game = controlDay()
    const sales = game.page().entries.filter(row => row.type === 'sale')
    expect(sales.at(-1)).toMatchObject({ cashAfter: 740000, items: [{ quantityAfter: 70 }] })
    expect(game.snapshot()).toMatchObject({ cashBalance: 715000, withdrawalLimit: 65000,
      operatingProfit: 65000, grossProfit: 90000, personalBalance: 0 })
    const action = { name: 'withdraw_money', amount: 50000 } as const
    const result = game.command('a', action)
    expect(game.command('a', action)).toEqual(result)
    expect(game.command('b', { ...action, amount: 15100 }).reason).toBe('limit_exceeded')
    expect(game.snapshot()).toMatchObject({ cashBalance: 665000, personalBalance: 50000,
      withdrawalLimit: 15000, achievements: [{ code: 'first_withdrawal' }] })
    expect(game.reconciliation()).toMatchObject({ ok: true, report: {
      purchases: 500000, revenue: 240000, costOfGoodsSold: 150000, operatingProfit: 65000,
      closing: { cash: 665000, personal: 50000, debt: 0, stock: [{ quantity: 70, cost: 350000 }] },
    } })
    expect(game.report(3)).toMatchObject({ purchases: 0, opening: { cash: 500000,
      stock: [{ quantity: 100, cost: 500000 }] }, closing: { cash: 665000 } })
    const before = game.snapshot()
    expect(game.command('another-close', { name: 'finish_trading' }).status).toBe('accepted')
    expect(game.snapshot()).toEqual(before)
  })

  it('П02, П28. Обслуживает очередь по порядку, без продажи последней единицы дважды', () => {
    const game = create([[request('milk', 1, 8800)], [request('milk', 1, 9000)],
      [request('milk', 1, 9300), request('bread')]])
    buy(game, 'order', item('milk', 1, 6000), item('bread', 1, 3000))
    finish(game)
    expect(game.snapshot()).toMatchObject({ paidReceiptCount: 1, revenue: 9000 })
    expect(game.details('visit', 'visit_0')).toMatchObject({ type: 'visit_refused',
      visit: { outcome: 'price_refusal', requests: [{ shortageQuantity: 0 }] } })
    expect(game.details('visit', 'visit_2')).toMatchObject({ type: 'visit_refused',
      visit: { outcome: 'out_of_stock', requests: [{ shortageQuantity: 1 },
        { status: 'cancelled', shortageQuantity: 0 }] } })
    expect(game.snapshot().stock.find(row => row.id === 'bread')?.quantity).toBe(1)
  })

  it('П04, П46. Списывает среднюю стоимость двух партий и сохраняет строки чека', () => {
    const game = create([[request('milk', 2), request('bread', 3), request('water')]])
    buy(game, 'one', item('milk', 20, 6000), item('bread', 1, 3000))
    buy(game, 'two', item('milk', 30, 5400, true))
    finish(game)
    const receipt = game.details('receipt', 'receipt_001')
    expect(receipt).toMatchObject({ type: 'sale', revenue: 22000, costOfGoodsSold: 14280,
      items: [{ quantity: 2, costBefore: 282000, costOfGoodsSold: 11280, costAfter: 270720 },
        { quantity: 1, costAfter: 0 }], visit: { outcome: 'partial_purchase' } })
    if (receipt?.type === 'sale') receipt.items.length = 0
    expect(game.details('receipt', 'receipt_001')).not.toEqual(receipt)
    expect(game.page(0, 100, 'milk').entries.filter(row => row.type === 'sale')).toHaveLength(1)
  })

  it('П46. Для 25 упаковок списывает 1 410 ₽, до расчётов в кассе 9 430 ₽', () => {
    const game = create(Array.from({ length: 25 }, () => [request('milk')]))
    buy(game, 'city', item('milk', 20, 6000))
    buy(game, 'wholesale', item('milk', 30, 5400, true))
    finish(game)
    expect(game.details('receipt', 'receipt_025')).toMatchObject({
      cashAfter: 943000, items: [{ costAfter: 141000, quantityAfter: 25 }],
    })
    expect(game.report()).toMatchObject({ revenue: 225000, costOfGoodsSold: 141000, receipts: 25 })
    const first = game.page(0, 5)
    expect(first.next).toBe(5)
    expect(game.page(first.next!, 5, undefined, first.through).entries[0]?.eventSequence).toBe(6)
  })

  it('П03. Показывает дефицит 1 300 ₽ без изменений кассы и запасов', () => {
    const game = create()
    buy(game, 'first', item('water', 340, 2000))
    const stock = game.snapshot().stock
    const order = item('cookies', 100, 4500)
    expect(buy(game, 'short', order)).toMatchObject({
      reason: 'insufficient_cash', details: { total: 450000, cash: 320000, deficit: 130000 },
    })
    expect(game.snapshot()).toMatchObject({ cashBalance: 320000, stock, supplyCount: 1, cart: [order] })
  })

  it('П169–П172. Проверяет всю корзину, сохраняет отказ и защищает от дублей', () => {
    const game = create()
    buy(game, 'first', item('water', 250, 2000))
    const bread = item('bread', 10, 3000)
    const milk = item('milk', 30, 5400, true)
    const failure = buy(game, 'bad', bread, { ...milk, quantity: 29 })
    expect(failure).toMatchObject({ reason: 'below_minimum', operationIds: [] })
    expect(game.snapshot()).toMatchObject({ cashBalance: 500000, supplyCount: 1,
      cart: [bread, { quantity: 29 }] })
    const result = buy(game, 'two', bread, milk)
    expect(result.operationIds).toHaveLength(2)
    const before = game.snapshot()
    expect(before).toMatchObject({ cashBalance: 308000, supplyCount: 3, cart: [] })
    expect(game.details('supply', 'supply_002')).toMatchObject({ purchaseGroupId: 'two', totalPayment: 30000 })
    expect(game.details('supply', 'supply_003')).toMatchObject({ purchaseGroupId: 'two', totalPayment: 162000 })
    expect(buy(game, 'two', { ...bread, quantity: 11 }, milk).status).toBe('conflict')
    expect(buy(game, 'two', bread, milk)).toEqual(result)
    expect(buy(game, 'bad', bread, { ...milk, quantity: 29 })).toEqual(failure)
    expect(game.snapshot()).toEqual(before)
  })

  it('П22, П30, П31, П324. Сверяет цены и запрашивает подтверждение риска', () => {
    const game = create()
    expect(buy(game, 'old', item('milk', 30, 5100, true)).reason).toBe('offer_changed')
    expect(buy(game, 'bad', item('milk', 0, 6000)).reason).toBe('invalid_quantity')
    expect(buy(game, 'huge', item('milk', Number.MAX_SAFE_INTEGER, 6000)).reason).toBe('number_out_of_range')
    buy(game, 'good', item('milk', 30, 5400, true))
    expect(game.snapshot().cashBalance).toBe(838000)
    const price = { name: 'set_retail_price', productId: 'milk', price: 5000 } as const
    expect(game.command('min', { ...price, price: 4799 }).reason).toBe('price_out_of_range')
    expect(game.command('max', { ...price, price: 12001 }).reason).toBe('price_out_of_range')
    expect(game.command('loss', price)).toMatchObject({ reason: 'loss_confirmation_required',
      details: { loss: 12000 } })
    expect(game.command('confirm', { ...price, confirmLoss: true }).status).toBe('accepted')
    expect(buy(game, 'more', item('milk', 1, 6000)).reason).toBe('loss_confirmation_required')
    expect(game.snapshot().cashBalance).toBe(838000)
  })

  it.each([0, 10000])('П50. При кассе %i оплата ограничена остатком, вывод закрыт', cash => {
    const game = create()
    buy(game, 'order', item('water', (1000000 - cash) / 2000, 2000))
    finish(game)
    expect(game.snapshot()).toMatchObject({ cashBalance: 0, maintenanceDebt: 25000 - cash,
      operatingProfit: -25000, withdrawalLimit: 0 })
    expect(game.command('draw', { name: 'withdraw_money', amount: 1 }).reason).toBe('outstanding_debt')
    expect(game.page().entries.filter(row => row.type === 'maintenance_payment')).toHaveLength(cash ? 1 : 0)
  })

  it('П64. Проверяет фазу и сумму, проводит копейку один раз', () => {
    const game = controlDay()
    const draw = { name: 'withdraw_money', amount: 1 } as const
    expect(create().command('early', draw).reason).toBe('wrong_phase')
    for (const amount of [0, -1, 0.1]) {
      expect(game.command(String(amount), { ...draw, amount }).reason).toBe('invalid_amount')
    }
    game.command('penny', draw)
    game.command('penny', draw)
    expect(game.snapshot().personalBalance).toBe(1)
    expect(game.reconciliation().ok).toBe(true)
  })

  it('05.5.4. Вывод с низким остатком требует нового подтверждения', () => {
    const game = create(Array.from({ length: 4 }, () => [request('water', 3)]))
    buy(game, 'order', item('water', 555, 1800, true))
    game.command('price', { name: 'set_retail_price', productId: 'water', price: 4000 })
    finish(game)
    const draw = { name: 'withdraw_money', amount: 1400 } as const
    expect(game.command('warn', draw)).toMatchObject({ reason: 'risk_confirmation_required',
      details: { cashAfter: 22600, dailyMaintenance: 25000 } })
    expect(game.snapshot().personalBalance).toBe(0)
    expect(game.command('confirmed', { ...draw, confirmRisk: true }).status).toBe('accepted')
    expect(game.snapshot()).toMatchObject({ cashBalance: 22600, personalBalance: 1400, withdrawalLimit: 0 })
    expect(game.reconciliation().ok).toBe(true)
  })

  it('П06. Обнаруживает расхождение без исправления исходной истории', () => {
    const game = controlDay()
    const entries = game.page().entries
    const row = entries.find(entry => entry.type === 'purchase')
    if (!row) throw new Error('Нет поставки')
    row.cashAfter = kopecks(1)
    expect(reconcile(game.snapshot(), entries).issues).toContain('cash')
    expect(game.reconciliation().ok).toBe(true)
  })
})
