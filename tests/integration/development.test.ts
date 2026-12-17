import { allocation, canOpenNetwork, FIRST, SECOND, starterOrder } from '@shared/network'
import { expect, it } from 'vitest'
import { TradingClock } from '@application/clock/trading'
import { validateSave } from '@application/persistence/validate'
import { planVisits } from '@domain/customers/visits'
import { withRoutes } from '@domain/customers/store-routes'
import type { ProductId } from '@shared/product'
import { visibleFloor } from '@worker/street'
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

function store(plan: Visit[]) {
  const game = evening()
  game.command('expand', { name: 'upgrade_to_store', expectedRevision: game.snapshot().revision })
  const paid = game.snapshot()
  const offers = firstDayOffers(stockForMorning(paid.stock, paid), () => 1500)
  game.command('shop', { name: 'next_morning' }, { plan, offers, random: [] })
  return game
}

function openShop(plan: Visit[], quantities: Partial<Record<ProductId, number>>) {
  const game = store(plan)
  const items = game.snapshot().stock.flatMap(({ id, basePurchasePrice }) => quantities[id] ? [{
    productId: id, quantity: quantities[id]!, expectedUnitPrice: basePurchasePrice, supplierId: 'city_warehouse' as const,
  }] : [])
  expect(game.command('delivery', { name: 'purchase_products', items }).status).toBe('accepted')
  game.command('start', { name: 'start_trading' })
  return game
}

function visit(id: string, lines: [ProductId, number][]): Visit {
  return { id, customerType: 'regular', serviceTimeMs: 6000,
    requests: lines.map(([productId, requestedQuantity]) => ({ productId, requestedQuantity, maxUnitPrice: 30000 })) }
}

it('П84, П195. При одновременной оплате последний товар получает первый по номеру визита', () => {
  const plan = withRoutes(['one', 'two'].map(id => visit(id, [['milk', 1]])))
  const game = openShop(plan, { milk: 1 })
  game.setTime(5900)
  const floor = visibleFloor({ ...game.progress(), savedAt: '', random: [] })
  expect([floor.queue[0]?.number, floor.secondLane[0]?.number]).toEqual([1, 2])
  const before = game.snapshot()
  expect(before.stock.find(row => row.id === 'milk')?.quantity).toBe(1)
  game.serveNext()
  const copy = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
  copy.command('finish', { name: 'finish_trading' })
  expect(copy.dayEntries(3).filter(e => 'visit' in e)).toMatchObject([
    { type: 'sale', visit: { id: 'one', route: { lane: 0 } } },
    { type: 'visit_refused', visit: { id: 'two', route: { lane: 1 }, requests: [{ shortageQuantity: 1 }] } },
  ])
  expect(copy.snapshot().stock.find(row => row.id === 'milk')?.quantity).toBe(0)
  expect(copy.snapshot()).toMatchObject({ revenue: 9000, cashBalance: before.cashBalance + 9000 - 70000,
    paidReceiptCount: before.paidReceiptCount + 1 })
})

it('П92. Сыр со скидкой 15%, минимум заказа и границы розничной цены', () => {
  const game = store([])
  const buy = (quantity: number) => game.command('buy_' + quantity, { name: 'purchase_products',
    items: [{ productId: 'cheese', quantity, supplierId: 'wholesale_market', expectedUnitPrice: 10200 }] })
  expect(buy(29).reason).toBe('below_minimum')
  expect(buy(30).status).toBe('accepted')
  expect(game.snapshot().stock.find(i => i.id === 'cheese')).toMatchObject({
    quantity: 30, ownedTotalCost: 306000, retailPrice: 17000,
  })
  const price = (price: number) => game.command('price_' + price, { name: 'set_retail_price', productId: 'cheese', price })
  expect(price(9599).reason).toBe('price_out_of_range')
  expect(price(9600).reason).toBe('loss_confirmation_required')
  expect(price(24000).status).toBe('accepted')
  expect(price(24001).reason).toBe('price_out_of_range')
})

it('П83, П93–П94. Повторный отдел пропускается, дефицит зависит от основного товара', () => {
  function run(lines: [ProductId, number][], omit?: ProductId) {
    const plan = withRoutes([visit('basket', lines)])
    const game = openShop(plan, Object.fromEntries(lines.filter(([id]) => id !== omit)))
    game.command('finish', { name: 'finish_trading' })
    const visits = game.dayEntries(3).flatMap(e => 'visit' in e ? [e.visit] : [])
    expect(visits).toHaveLength(1)
    const result = visits[0]!
    expect(result.requests).toMatchObject(plan[0]!.requests)
    return { ...game.snapshot(), stops: result.route?.departments,
      deficit: result.requests.filter(i => i.shortageQuantity).map(i => i.productId) }
  }
  expect(run([['tea', 1], ['cookies', 2], ['chocolate', 1]])).toMatchObject({
    revenue: 35500, costOfGoodsSold: 23000, stops: [4, 1],
  })
  const cheese: [ProductId, number][] = [['cheese', 1], ['bread', 2], ['eggs', 1]]
  expect(run(cheese)).toMatchObject({ revenue: 37500, stops: [3, 1] })
  expect(run(cheese, 'eggs')).toMatchObject({ revenue: 25000, deficit: ['eggs'] })
  expect(run(cheese, 'cheese')).toMatchObject({ revenue: 0, deficit: ['cheese'] })
  const bread: [ProductId, number][] = [['bread', 2], ['milk', 1], ['cookies', 1]]
  expect(run(bread)).toMatchObject({ revenue: 24000, stops: [1, 2] })
  expect(run(bread, 'milk').revenue).toBe(15000)
  expect(run(bread, 'bread').revenue).toBe(0)
})

it('П96, П192, П194. Очереди, все визиты и суммы совпадают при ×1, ×2, ×5 и закрытии', () => {
  for (const count of [100, 140]) {
    const plan = planVisits(n => count === 100 ? 0 : n - 1, n => n - 1, true)
    expect(plan).toHaveLength(count)
    expect([plan[0]?.serviceTimeMs, plan.at(-1)?.serviceTimeMs]).toEqual([6000, 118000])
    expect(plan.slice(0, 5).map(v => v.route?.lane)).toEqual([0, 1, 0, 1, 0])
    for (const { route, serviceTimeMs } of plan) {
      expect(route!.departments).toEqual([...new Set(route!.departments)])
      expect(route!.checkout).toBeLessThan(serviceTimeMs)
    }
    function run(speed: 0 | 1 | 2 | 5) {
      const game = openShop(plan, { cheese: 15, tea: 6, milk: 3 })
      if (speed) {
        const clock = new TradingClock()
        clock.begin(0, speed, 0)
        let next = 0
        for (let t = 0; t <= 120000 / speed; t += 1000) {
          const time = clock.at(t)
          while (plan[next] && plan[next]!.serviceTimeMs <= time) {
            game.serveNext()
            next++
          }
          game.setTime(time)
        }
        expect(next).toBe(count)
      }
      game.command('close', { name: 'finish_trading' })
      const entries = game.dayEntries(3)
      expect(entries.filter(e => 'visit' in e)).toHaveLength(count)
      return { entries, state: game.snapshot() }
    }
    const expected = run(0)
    for (const speed of [1, 2, 5] as const) expect(run(speed)).toEqual(expected)
  }
})

it('П93, П95, П97. Границы спроса, дополнения без повторов и прежняя корзина ларька', () => {
  function basket(rolls: number[], shop = true) {
    return planVisits(() => 0, n => {
      const roll = rolls.shift() ?? 0
      if (roll >= n) throw new RangeError('Контрольное значение вне интервала')
      return roll
    }, shop)[0]!.requests
  }
  const weights = { water: 14, bread: 17, cookies: 8, juice: 8, milk: 14, eggs: 9,
    yogurt: 10, chocolate: 8, tea: 6, cheese: 6 }
  let start = 0
  for (const [productId, weight] of Object.entries(weights)) {
    for (const roll of [start, start + weight - 1]) expect(basket([30, roll])[0]?.productId).toBe(productId)
    start += weight
  }
  for (const [roll, length] of [[49, 1], [50, 2], [84, 2], [85, 3]] as const) {
    expect(basket([30, 0, roll])).toHaveLength(length)
  }
  for (const [roll, quantity] of [[74, 1], [75, 2], [94, 2], [95, 3]] as const) {
    expect(basket([30, 0, 0, roll])[0]?.requestedQuantity).toBe(quantity)
  }
  expect(basket([30, 20, 70, 45], false)[1]?.productId).toBe('eggs')
  expect(basket([30, 20, 70, 45])[1]?.productId).toBe('cheese')
  for (const roll of [0, 29, 30, 49, 50, 59]) {
    const requests = basket([30, 88, 85, 0, roll, 95, 0, 95, 0, 95])
    expect(requests.map(r => r.productId)).toEqual(['tea', 'cookies', roll < 30 ? 'chocolate' : roll < 50 ? 'milk' : 'cheese'])
    expect(requests.map(r => r.requestedQuantity)).toEqual([3, 3, 3])
  }
})

it('П247. Между двумя расчётами одной отметки сохранение допустимо, подмена маршрута отклоняется', () => {
  const plan = planVisits(() => 0, () => 0, true)
  plan[1]!.serviceTimeMs = plan[0]!.serviceTimeMs
  const game = openShop(withRoutes(plan), { water: 1 })
  game.serveNext()
  const random = ['attendance_store_001', 'customers_store_001', 'supplier_offers'].map(streamId => ({
    streamId, version: 'xoshiro128ss-v1', initialSeed: [1,2,3,4], currentState: [5,6,7,8],
  }))
  const save = { ...game.progress(), savedAt: new Date().toISOString(), random }
  expect(() => validateSave(save)).not.toThrow()
  save.plan[1]!.route!.lane = 0
  expect(() => validateSave(save)).toThrow('Нарушена последовательность отделов или касс')
})

// Доводим прибыль до 30 000 ₽ только проведёнными продажами и содержанием.
function networkEvening(reserve = false) {
  const water = (day: number) => withRoutes(Array.from({ length: 100 }, (_, i) => ({
    ...visit('water_' + day + '_' + i, [['water', 2]]), serviceTimeMs: 6000 + i * 1000,
  })))
  const game = store(water(3))
  for (let d = 3; d <= 10; d++) {
    if (d > 3) game.command('next_' + d, { name: 'next_morning' }, {
      plan: water(d), random: [], offers: firstDayOffers(game.snapshot().stock),
    })
    if (d === 3) {
      game.command('high', { name: 'set_retail_price', productId: 'water', price: 4000 })
      game.command('low', { name: 'set_retail_price', productId: 'cheese', price: 9600 })
    }
    game.command('supply_' + d, { name: 'purchase_products', items: [{ productId: 'water',
      quantity: d === 10 ? 105 : 200, expectedUnitPrice: 2000, supplierId: 'city_warehouse' }] })
    if (reserve && d === 10) game.command('reserve', { name: 'purchase_products', items: [{ productId: 'tea',
      quantity: 50, expectedUnitPrice: 8000, supplierId: 'city_warehouse' }] })
    game.command('start_' + d, { name: 'start_trading' })
    game.command('finish_' + d, { name: 'finish_trading' })
  }
  expect(game.snapshot()).toMatchObject({ cashBalance: reserve ? 2600000 : 3000000, upgrade: { profit: 3000000 } })
  return game
}

function openNetwork(game: ReturnType<typeof evening>, copyPrices = false) {
  const expectedRevision = game.snapshot().revision
  const action = { name: 'open_second_store', expectedRevision, amount: 500000, copyPrices } as const
  const result = game.command('network', action)
  expect(result.status).toBe('accepted')
  expect(result.operationIds).toHaveLength(3)
  expect(game.command('network', action)).toEqual(result)
  return game
}

it('П102–П104. Проверяются точные границы перевода, остаточная копейка и повторная проверка условий', () => {
  expect(canOpenNetwork(3000000, 2500000, 0, false, false)).toBe(true)
  expect(canOpenNetwork(2999999, 2500000, 0, false, false)).toBe(false)
  expect(canOpenNetwork(3000000, 2499999, 0, false, false)).toBe(false)
  expect(canOpenNetwork(3000000, 2500000, 1, false, false)).toBe(false)
  expect(canOpenNetwork(3000000, 2500000, 0, true, false)).toBe(false)
  expect(canOpenNetwork(3000000, 2500000, 0, false, true)).toBe(false)
  expect(allocation(3500001, 1000000)).toMatchObject({ half: 1000000, first: 1000001, maximum: 1500001 })
  expect(allocation(3500000, 800000)).toMatchObject({ valid: true, first: 1200000 })
  for (const n of [499999, 1500001]) expect(allocation(3500000, n).valid).toBe(false)
  const game = networkEvening()
  const before = game.snapshot()
  const action = { name: 'open_second_store', expectedRevision: before.revision, amount: 500000, copyPrices: false } as const
  game.command('one_cent', { name: 'withdraw_money', amount: 1 })
  expect(game.command('stale', action).status).toBe('refused')
  game.command('less', { name: 'withdraw_money', amount: 500000 })
  expect(game.snapshot().cashBalance).toBe(2499999)
  expect(game.command('short', { ...action, expectedRevision: game.snapshot().revision }).status).toBe('refused')
  expect(game.snapshot().second).toBeUndefined()
  expect(game.snapshot().invested).toBe(1000000)
})

it('П105–П106, П109, П331–П334. Вечер, копия цен и независимая первая закупка', () => {
  const game = networkEvening(true)
  game.command('prior', { name: 'withdraw_money', amount: 100000 })
  expect(game.snapshot().withdrawalLimit).toBe(1900000)
  const before = game.snapshot()
  openNetwork(game, true)
  const paid = game.snapshot()
  expect(game.delta(0).stores).toMatchObject([
    { outgoingTransfer: 500000, closingCash: 500000, investments: 1500000, maintenanceAccrued: 70000 },
    { incomingTransfer: 500000, closingCash: 500000, visitors: 0, maintenanceAccrued: 0 },
  ])
  expect(paid).toMatchObject({ invested: 2500000, withdrawalLimit: 400000, cashBalance: 500000, accrued: 70000,
    second: { cashBalance: 500000, activationDay: 11, storeId: SECOND } })
  expect(paid.stock).toEqual(before.stock)
  expect(paid.second!.stock.map(i => i.retailPrice)).toEqual(before.stock.map(i => i.retailPrice))
  expect(paid.second!.stock.every(i => !i.quantity && !i.ownedTotalCost && !i.confirmedLossBounds)).toBe(true)
  expect(paid.netAssets + paid.invested + paid.personalBalance).toBe(4000000)
  expect(game.command('third', { name: 'open_second_store', amount: 500000, copyPrices: false,
    expectedRevision: paid.revision }).status).toBe('refused')
  const history = game.delta(0).entries
  expect(history.filter(e => 'expansionId' in e).map(e => e.type)).toEqual([
    'development_investment', 'opening_transfer_out', 'opening_transfer_in', 'network_created',
  ])
  const copy = restoreKiosk(game.progress(), { history, commands: [] })
  expect(copy.reconciliation().ok).toBe(true)
  expect(audit(copy.progress().day, history, { start: 10, end: 10, through: history.length }).status).toBe('verified')
  copy.command('first', { name: 'next_morning' }, { plan: [], random: [], offers: firstDayOffers(paid.stock) })
  copy.command('edit', { name: 'reset_retail_price', productId: 'cheese' })
  expect(copy.snapshot().second!.stock.find(i => i.id === 'cheese')?.retailPrice).toBe(9600)
  const buy = { name: 'purchase_products', storeId: SECOND, items: [{ productId: 'cheese', quantity: 1,
    supplierId: 'city_warehouse', expectedUnitPrice: 12000 }] } as const
  expect(copy.command('loss', { ...buy, items: [...buy.items] }).reason).toBe('loss_confirmation_required')
  expect(copy.snapshot().cart).toEqual([])
  expect(copy.snapshot().second!.cart).toEqual(buy.items)
  copy.command('start', { name: 'start_trading' })
  copy.command('close', { name: 'finish_trading' })
  expect(copy.snapshot()).toMatchObject({ accrued: 140000, cashBalance: 430000, second: { cashBalance: 430000 } })
  expect(copy.command('second_out', { name: 'withdraw_money', storeId: SECOND, amount: 100000 }).status).toBe('accepted')
  expect(copy.snapshot()).toMatchObject({ withdrawalLimit: 160000, cashBalance: 430000, second: { cashBalance: 330000 } })
  expect(copy.reconciliation().ok).toBe(true)
})

it('П108. Рекомендация даёт 78 единиц за 3 980 ₽ и 6 240 ₽ после продажи и содержания', () => {
  const game = openNetwork(networkEvening())
  const paid = game.snapshot()
  const items = starterOrder.map(([productId, quantity]) => ({ productId, quantity, supplierId: 'city_warehouse' as const,
    expectedUnitPrice: paid.stock.find(i => i.id === productId)!.basePurchasePrice }))
  const plan = withRoutes(starterOrder.flatMap(([id, n]) => Array.from({ length: n }, (_, j) =>
    visit(id + '_' + j, [[id, 1]]))).map((v, i) => ({ ...v, storeId: SECOND, serviceTimeMs: 6000 + i * 1000 })))
  game.command('morning_2', { name: 'next_morning' }, { plan, random: [], offers: firstDayOffers(paid.stock) })
  const cart = { name: 'update_purchase_cart', storeId: SECOND, items } as const
  game.command('draft', cart)
  expect(game.snapshot().second!.cashBalance).toBe(500000)
  game.command('clear', { ...cart, items: [] })
  expect(game.snapshot().second!.cart).toEqual([])
  game.command('order', { name: 'purchase_products', storeId: SECOND, items })
  expect(game.snapshot().second!.cashBalance).toBe(102000)
  game.command('start_net', { name: 'start_trading' })
  game.command('finish_net', { name: 'finish_trading' })
  expect(game.snapshot()).toMatchObject({ revenue: 592000, grossProfit: 194000, second: { cashBalance: 624000 } })
  expect(game.snapshot().stock).toEqual(paid.stock)
  expect(game.period(11, 11)).toMatchObject({ verified: true, accrued: 140000, operatingProfit: 54000 })
})

it('П111–П112. 100 отказов и 140 покупок, четыре очереди, равные отметки времени и все скорости', () => {
  const paid = openNetwork(networkEvening())
  const history = paid.delta(0).entries
  function line(count: number, second: boolean) {
    return withRoutes(Array.from({ length: count }, (_, i) => ({
      ...visit((second ? 'b_' : 'a_') + i, [['water', 1]]),
      ...(second ? { storeId: SECOND } : {}),
      serviceTimeMs: 6000 + Math.round(112000 * i / (count - 1)),
    })))
  }
  const plan = [...line(100, false), ...line(140, true)].sort((a, b) => a.serviceTimeMs - b.serviceTimeMs)
  function simulate(speed: 0 | 1 | 2 | 5) {
    const game = restoreKiosk(paid.progress(), { history: [...history], commands: [] })
    game.command('next', { name: 'next_morning' }, { plan, random: [], offers: firstDayOffers(paid.snapshot().stock) })
    game.command('water', { name: 'purchase_products', storeId: SECOND, items: [{ productId: 'water',
      quantity: 140, supplierId: 'city_warehouse', expectedUnitPrice: 2000 }] })
    game.command('start', { name: 'start_trading' })
    game.setTime(5900)
    const save = { ...game.progress(), savedAt: '', random: [] }
    const a = visibleFloor(save)
    const b = visibleFloor(save, SECOND)
    expect([a.queue, b.queue, a.secondLane, b.secondLane].map(q => q[0]?.number)).toEqual([1, 2, 4, 3])
    if (speed) {
      const clock = new TradingClock()
      clock.begin(0, speed, 0)
      let next = 0
      for (let t = Math.ceil(6 / speed) * 1000; t <= 120000 / speed; t += 1000) {
        const time = clock.at(t)
        while (plan[next] && plan[next]!.serviceTimeMs <= time) {
          game.serveNext()
          next++
        }
        game.setTime(time)
      }
      expect(next).toBe(240)
    }
    game.command('finish', { name: 'finish_trading' })
    const entries = game.dayEntries(11)
    const visits = entries.filter(e => 'visit' in e)
    expect(visits.map(v => v.storeId)).toEqual(plan.map(v => v.storeId ?? FIRST))
    expect(visits.filter(v => v.storeId === FIRST && v.type === 'visit_refused')).toHaveLength(100)
    expect(visits.filter(v => v.storeId === SECOND && v.type === 'sale')).toHaveLength(140)
    expect(game.reconciliation().ok).toBe(true)
    return { entries, state: game.snapshot() }
  }
  const expected = simulate(0)
  for (const speed of [1, 2, 5] as const) expect(simulate(speed)).toEqual(expected)
})

it('П113. Общая скидка, раздельные минимумы, ценники, журнал и остатки', () => {
  const game = openNetwork(networkEvening())
  game.command('morning_11', { name: 'next_morning' }, { plan: [], random: [], offers: firstDayOffers(game.snapshot().stock) })
  const buy = (storeId: typeof FIRST | typeof SECOND, quantity: number) => game.command(storeId + quantity,
    { name: 'purchase_products', storeId, items: [{ productId: 'milk', quantity,
      supplierId: 'wholesale_market', expectedUnitPrice: 5400 }] })
  for (const id of [FIRST, SECOND] as const) expect(buy(id, 15).reason).toBe('below_minimum')
  const before = game.snapshot()
  expect(buy(FIRST, 30).status).toBe('accepted')
  expect(game.command('milk', { name: 'set_retail_price', productId: 'milk', price: 8600, storeId: FIRST }).status).toBe('accepted')
  const after = game.snapshot()
  expect(after.cashBalance).toBe(before.cashBalance - 162000)
  expect(after.stock.find(row => row.id === 'milk')).toMatchObject({ quantity: 30, ownedTotalCost: 162000, retailPrice: 8600 })
  expect(after.second).toEqual(before.second)
  const entries = game.delta(0).entries
  const page = journalPage(entries, { start: 11, end: 11, through: entries.length, view: 'all', storeId: SECOND,
    sources: [], types: [], products: [], kind: 'any', text: '' }, entries.length + 1, 25)
  expect(page.rows.map(row => row.type)).toEqual(['command_refused'])
})



