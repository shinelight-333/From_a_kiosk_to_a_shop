import { recordDay, totals, type Waiting, type WaitStats } from '@shared/waiting'
import type { SimulationState } from '@shared/economy'
import { distribution, expansions, STORE_IDS, working } from '@shared/network'
import { batchQuantity, recoveryGoals } from '@shared/recovery'
import { advance } from '@domain/development/levels'
import { prepareMorning } from '@infrastructure/random/morning'
import { fixedRule, validRuleInput, type AutomationRule } from '@shared/automation'
import { salesStatistics } from '@application/journal/statistics'
import { businessStopped, purchaseFunding, recoveryReady } from '@shared/recovery'
import { checkout, execute } from '@application/commands/execute'
import { adaptiveTarget, updateAdaptation, type DemandObservation } from '@domain/adaptation/target'
import { snapshot, Transaction } from '@application/journal/ledger'
import { allocation, canOpenNetwork, FIRST, SECOND, starterOrder } from '@shared/network'
import { kopecks } from '@shared/money'
import { forecast } from '@shared/replenishment'
import { changePrice } from '@domain/inventory/stock'
import { financials, withdraw } from '@domain/finance/kiosk'
import { expect, it } from 'vitest'
import { DAY_MS, TradingClock } from '@application/clock/trading'
import { recoverSimulation, serveUntil, simulatePeriod, type SimulationControl } from '@application/simulation/day'
import { progress } from '@worker/simulation'
import type { Delta } from '@application/ports/save'
import { validateSave } from '@application/persistence/validate'
import { planVisits } from '@domain/customers/visits'
import { withRoutes } from '@domain/customers/store-routes'
import type { ProductId } from '@shared/product'
import { feedback, visibleFloor } from '@worker/street'
import { receiveFeedback } from '@ui/store/feedback'
import { supplies } from '@ui/features/simulation/period'
import { simulationReport } from '@application/simulation/report'
import type { SaveView } from '@contracts/save'
import type { Selection } from '@shared/journal'
import { createKiosk, restoreKiosk } from '@application/game/kiosk'
import { journalCard } from '@application/journal/card'
import { journalPage, journalTotals } from '@application/journal/search'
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
  expect(game.command('kiosk_water_price', { name: 'set_retail_price', productId: 'water', price: 3400 }).status).toBe('accepted')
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

function store(plan: Visit[], discount = 1500) {
  const game = evening()
  game.command('expand', { name: 'upgrade_to_store', expectedRevision: game.snapshot().revision })
  const paid = game.snapshot()
  const offers = firstDayOffers(stockForMorning(paid.stock, paid), () => discount)
  game.command('shop', { name: 'next_morning' }, { plan, offers, random: [] })
  return game
}

const milkRule = {
  name: 'save_automation_rule', storeId: FIRST,
  settings: { productId: 'milk', supplierId: 'wholesale_market', threshold: 10,
    initialTarget: 50, cashReserve: 200001, wholesaleFallback: 'city' },
} as const

it('19.1. Сохранение и правка выключенного правила не меняют деньги, запасы и корзину', () => {
  const game = store([])
  game.command('basket', { name: 'update_purchase_cart', items: [
    { productId: 'milk', supplierId: 'city_warehouse', quantity: 3, expectedUnitPrice: 6000 },
  ] })
  const before = game.snapshot()
  const first = game.command('rule', milkRule)
  expect(first).toMatchObject({ status: 'accepted', operationIds: [] })
  expect(game.command('rule', milkRule)).toEqual(first)
  const rule = game.snapshot().automationRules![0]!
  expect(rule).toMatchObject({ ...milkRule.settings, enabled: false, mode: 'fixed', storeId: FIRST })
  const edited = { ...milkRule, settings: { ...milkRule.settings, initialTarget: 60 } }
  expect(game.command('edit', edited).status).toBe('accepted')
  const history = game.delta(0).entries
  const copy = restoreKiosk(game.progress(), { history, commands: [] })
  expect(copy.snapshot()).toEqual({ ...before, revision: before.revision + 2,
    lastEventSequence: before.lastEventSequence + 2, automationRules: [{ ...rule, initialTarget: 60 }] })
  expect(history.filter(e => e.type === 'rule_saved').map(e => e.rule.initialTarget)).toEqual([50, 60])
  expect(copy.reconciliation().ok).toBe(true)
})

it('19.1. В ларьке доступны только его товары, закрытая точка и торговая фаза не допускают записи', () => {
  const kiosk = createKiosk('no_rules', [])
  expect(kiosk.command('rule', milkRule).status).toBe('accepted')
  expect(kiosk.command('late_product', { ...milkRule, settings: { ...milkRule.settings, productId: 'tea' } }).reason)
    .toBe('unavailable_product')
  const game = store([])
  expect(game.command('other', { ...milkRule, storeId: SECOND }).reason).toBe('wrong_store')
  for (const [i, patch] of [{ threshold: 0 }, { threshold: 1.5 }, { initialTarget: 10 },
    { initialTarget: 10.1 }, { cashReserve: -1 }, { cashReserve: 0.1 }].entries()) {
    expect(game.command('invalid' + i, { ...milkRule, settings: { ...milkRule.settings, ...patch } }).reason)
      .toBe('invalid_rule')
  }
  game.command('open', { name: 'start_trading' })
  expect(game.command('late', milkRule).reason).toBe('wrong_phase')
  expect(game.snapshot().automationRules).toBeUndefined()
})

it('19.1. У одного товара в двух магазинах разные правила', () => {
  const game = openNetwork(networkEvening())
  nextNetwork(game)
  expect(game.command('rule1', milkRule).status).toBe('accepted')
  expect(game.command('rule2', { ...milkRule, storeId: SECOND,
    settings: { ...milkRule.settings, cashReserve: 0 } }).status).toBe('accepted')
  const rules = game.snapshot().automationRules!
  expect(rules.map(r => [r.storeId, r.cashReserve])).toEqual([[FIRST, 200001], [SECOND, 0]])
  expect(rules[0]!.id).not.toBe(rules[1]!.id)
})

it('19.2. Прогноз молока различает точный порог, нехватку денег и равенство резерву', () => {
  const game = store([]).snapshot()
  const milk = game.stock.find(i => i.id === 'milk')!
  const offers = firstDayOffers(game.stock)
  const settings = { ...milkRule.settings, cashReserve: 200000 }
  const calculate = (cash: number, quantity = 8) => forecast(settings, { ...milk, quantity,
    ownedTotalCost: kopecks(quantity * 6000) }, 0, cash, offers)
  expect(calculate(618000)).toMatchObject({ result: 'order', orderQuantity: 42, unitPrice: 5400, orderCost: 226800 })
  expect(calculate(618000, 10)).toMatchObject({ result: 'threshold', orderCost: 0 })
  expect(calculate(350000)).toMatchObject({ result: 'cash', missingCash: 76800, availableCash: 150000 })
  expect(calculate(426799)).toMatchObject({ result: 'cash', missingCash: 1 })
  expect(calculate(426800)).toMatchObject({ result: 'order', missingCash: 0 })
})

it('19.2. Подтверждение проводит одну поставку, сохраняет корзину и связывает проверку с оплатой', () => {
  const game = store([])
  game.command('basket', { name: 'update_purchase_cart', items: [
    { productId: 'bread', quantity: 3, supplierId: 'city_warehouse', expectedUnitPrice: 3000 },
  ] })
  game.command('configure', milkRule)
  const before = game.snapshot()
  const action = { ...milkRule, name: 'enable_automation_rule', expectedRevision: before.revision } as const
  const result = game.command('enable', action)
  expect(result.status).toBe('accepted')
  expect(result.operationIds).toHaveLength(1)
  expect(game.command('enable', action)).toEqual(result)
  const after = game.snapshot()
  expect(after).toMatchObject({ cart: before.cart, purchasedToday: true,
    cashBalance: before.cashBalance - 50 * 5100, supplyCount: before.supplyCount + 1,
    automationRules: [{ ...before.automationRules![0]!, enabled: true }] })
  expect(after.stock.find(row => row.id === 'milk')?.quantity).toBe(50)
  const entries = game.delta(before.lastEventSequence).entries
  expect(entries).toMatchObject([
    { type: 'rule_saved', evaluation: { result: 'order', orderCost: 255000 } },
    { type: 'purchase', source: 'automation', ruleEventId: entries[0]!.id, totalPayment: 255000 },
  ])
  expect(journalCard(entries, result.operationIds[0]!, after.lastEventSequence)?.group).toHaveLength(2)
  expect(game.reconciliation().ok).toBe(true)
  expect(game.command('stale', action).reason).toBe('stale_rule')
  expect(game.snapshot()).toMatchObject({ supplyCount: after.supplyCount, cashBalance: after.cashBalance })
  game.command('disable', milkRule)
  expect(game.snapshot().automationRules![0]!.enabled).toBe(false)
})

it('19.2. Без доступных денег правило включается без оплаты и без новой поставки', () => {
  const game = store([])
  const before = game.snapshot()
  const result = game.command('enable', { ...milkRule, name: 'enable_automation_rule',
    settings: { ...milkRule.settings, cashReserve: before.cashBalance }, expectedRevision: before.revision })
  expect(result).toMatchObject({ status: 'accepted', operationIds: [] })
  expect(game.snapshot()).toMatchObject({ cashBalance: before.cashBalance, stock: before.stock,
    supplyCount: before.supplyCount, purchasedToday: false, automationRules: [{ enabled: true }] })
  expect(game.delta(before.lastEventSequence).entries).toMatchObject([
    { type: 'rule_saved', evaluation: { result: 'cash', missingCash: 255000 } },
  ])
})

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

function statistics(game: ReturnType<typeof evening>, day = game.snapshot().day) {
  const state = game.progress().day
  return [FIRST, SECOND].flatMap(storeId => {
    const visits = game.dayEntries(day).flatMap(e => 'visit' in e && e.storeId === storeId ? [e.visit] : [])
    const { rows } = salesStatistics(state, { storeId, day }, visits)
    expect(game.journal({ name: 'sales_statistics', storeId, day })).toEqual({ rows })
    return rows.map(row => ({ ...row, storeId, day }))
  })
}

it('Р3. П127, П258. Спрос по итогам визитов с чеком и без него, включая визиты до загрузки', () => {
  const expensive = visit('expensive', [['milk', 4]])
  expensive.requests[0]!.maxUnitPrice = 8999
  const game = openShop([
    visit('sold', [['milk', 2], ['tea', 1]]),
    visit('partial', [['milk', 3]]),
    visit('empty', [['milk', 2], ['tea', 5]]),
    expensive,
  ], { milk: 3 })
  expect(game.serveNext()).toBe(true)
  expect(game.serveNext()).toBe(true)
  const restored = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
  while (restored.serveNext()) { /* Worker сохраняет каждый визит до закрытия. */ }
  expect(restored.command('close_store', { name: 'finish_trading' }).status).toBe('accepted')
  const rows = statistics(restored)
  expect(rows).toHaveLength(10)
  expect(rows.find(r => r.productId === 'milk')).toMatchObject({ soldQuantity: 3, shortageQuantity: 4 })
  expect(rows.find(r => r.productId === 'tea')).toMatchObject({ soldQuantity: 0, shortageQuantity: 1 })
  expect(rows.find(r => r.productId === 'water')).toMatchObject({ soldQuantity: 0, shortageQuantity: 0 })
  const end = restored.snapshot().lastEventSequence
  restored.command('close_again', { name: 'finish_trading' })
  expect(statistics(restored)).toEqual(rows)
  expect(restored.snapshot().lastEventSequence).toBe(end)
})

it('Р3. П128, П131. В истории ларька шесть товаров, пустой день магазина с выключенным правилом даёт нули', () => {
  const game = store([])
  expect(game.command('rule', milkRule).status).toBe('accepted')
  tradeDay(game)
  const past = statistics(game, 1)
  expect(past).toHaveLength(6)
  expect(past.find(r => r.productId === 'milk')).toMatchObject({ soldQuantity: 100, shortageQuantity: 0 })
  expect(statistics(game).every(row => !row.soldQuantity && !row.shortageQuantity)).toBe(true)
})

it('Р6. Статистика периода объединяет дни ларька и магазина без повторного учёта', () => {
  const game = store([])
  tradeDay(game)
  const day = game.snapshot().day
  const rows = Array.from({ length: day }, (_, index) => statistics(game, index + 1)).flat()
  const combined = game.journal({ name: 'sales_statistics', storeId: FIRST, day, start: 1 })
  const expected = statistics(game).map(({ productId }) => {
    const matches = rows.filter(r => r.productId === productId)
    return { productId, soldQuantity: matches.reduce((n, r) => n + r.soldQuantity, 0),
      shortageQuantity: matches.reduce((n, r) => n + r.shortageQuantity, 0) }
  })
  expect(combined).toEqual({ rows: expected })
  expect(expected).toHaveLength(10)
})

it('20.1. Автопоставка между двумя продажами не увеличивает спрос при фиксированной цели', () => {
  const game = sameTimeShop()
  const before = game.snapshot()
  expect(game.command('close_store', { name: 'finish_trading' }).status).toBe('accepted')
  expect(game.snapshot().supplyCount).toBe(before.supplyCount + 1)
  const rows = statistics(game)
  expect(rows.find(r => r.productId === 'milk')).toMatchObject({
    soldQuantity: 2, shortageQuantity: 0,
  })
})

it('20.1. П131–П132, П181, П321. Отдельный спрос точек, восстановление с льготой и без неё, пропуск торговли', () => {
  const game = depletedNetwork()
  expect(game.command('help', { name: 'accept_consignment', storeId: SECOND }).status).toBe('accepted')
  for (const day of [21, 22, 23]) {
    nextNetwork(game, [visit('missing_' + day, [['milk', 2]]),
      { ...visit('sold_' + day, [['milk', 1]]), storeId: SECOND }])
    tradeDay(game)
    const rows = statistics(game)
    expect(rows).toHaveLength(20)
    expect(rows.filter(r => r.productId === 'milk')).toMatchObject([
      { storeId: FIRST, soldQuantity: 0, shortageQuantity: 2 },
      { storeId: SECOND, soldQuantity: 1, shortageQuantity: 0 },
    ])
  }
  nextNetwork(game)
  expect(game.command('return', { name: 'return_consignment' }).status).toBe('accepted')
  expect(game.command('wait', { name: 'wait_for_morning' }, {
    plan: [], random: [], offers: firstDayOffers(game.snapshot().stock),
  }).status).toBe('accepted')
  expect(statistics(game).every(row => !row.soldQuantity && !row.shortageQuantity)).toBe(true)
})

const targetSettings = { threshold: 10, initialTarget: 20 }

function milkDemand(values: number[], storeId: string = FIRST): DemandObservation[] {
  return values.map((demandQuantity, i) => ({ gameId: 'target', storeId, productId: 'milk',
    day: i + 1, soldQuantity: demandQuantity, shortageQuantity: 0, demandQuantity,
    isRecoveryDay: false, eligible: true }))
}

it('20.2. П129. Нижняя и верхняя границы, максимум по умолчанию и недопустимые настройки', () => {
  const target = (values: number[]) => updateAdaptation([], milkDemand(values))[0]!
  const milk = target([12, 14, 16, 22, 26])
  expect(adaptiveTarget(undefined, targetSettings).currentTarget).toBe(20)
  expect(adaptiveTarget(milk, { ...targetSettings, maximumTarget: 35 })).toMatchObject({
    calculatedTarget: 41, currentTarget: 35, reason: 'maximum',
  })
  expect(adaptiveTarget(target([51, 51, 51, 51, 51]), targetSettings).currentTarget).toBe(100)
  expect(adaptiveTarget(target([0, 0, 0, 0, 0]), targetSettings)).toMatchObject({
    calculatedTarget: 0, currentTarget: 11, reason: 'minimum',
  })
  for (const patch of [{ maximumTarget: 19 }, { maximumTarget: 20.5 }, { threshold: 20 }, { initialTarget: 11.5 }]) {
    expect(() => adaptiveTarget(milk, { ...targetSettings, ...patch })).toThrow(RangeError)
  }
})

it('20.2. П131–П132. Независимые окна, пропуск восстановления и защита от старых дней', () => {
  const first = milkDemand([12, 14, 16, 22, 26])
  const second = milkDemand([24, 22, 18, 14, 12], SECOND)
  const states = updateAdaptation([], [...first, ...second])
  expect(states.map(state => state.calculatedTarget)).toEqual([41, 32])
  const paused = updateAdaptation(states, [...first, ...second].map(row => ({
    ...row, day: row.day + 5, isRecoveryDay: true, eligible: false,
  })))
  expect(paused).toEqual(states.map(state => ({ ...state, lastProcessedDay: 10 })))
  expect(updateAdaptation(paused, [...first, ...second])).toEqual(paused)
  const next = updateAdaptation(paused, [{ ...milkDemand([10])[0]!, day: 11 }])
  expect(next[0]).toMatchObject({ calculatedTarget: 36, lastProcessedDay: 11, lastCalculatedDay: 11 })
  expect(next[1]).toEqual(paused[1])
})

it('20.2. Дробное среднее не округляется до расчёта запаса на два дня', () => {
  // 308 / 15 ≈ 20,53. Округление среднего до 20,5 дало бы запас всего 41 шт.
  const [state] = updateAdaptation([], milkDemand([23, 21, 21, 20, 20]))
  expect(state?.weightedSum).toBe(308)
  expect(adaptiveTarget(state, targetSettings).currentTarget).toBe(42)
})

it('20.2. Загрузка отклоняет подмену суммы, дня и принадлежности наблюдения', () => {
  const game = store(planVisits(() => 0, () => 0, true))
  tradeDay(game)
  const random = ['attendance_store_001', 'customers_store_001', 'supplier_offers'].map(streamId => ({
    streamId, version: 'xoshiro128ss-v1', initialSeed: [1,2,3,4], currentState: [5,6,7,8],
  }))
  const adaptationStates = updateAdaptation([], game.snapshot().stock.map(item => ({
    ...milkDemand([1])[0]!, gameId: game.snapshot().gameId, day: 3, productId: item.id,
  })))
  const save = { ...game.progress(), savedAt: new Date().toISOString(), random, adaptationStates }
  expect(() => validateSave(save)).not.toThrow()
  const state = adaptationStates[0]!
  state.weightedSum++
  expect(() => validateSave(save)).toThrow('Расчёт цели')
  state.weightedSum--
  const row = state.observations[0]!
  row.day++
  expect(() => validateSave(save)).toThrow('наблюдения спроса')
  row.day--
  row.storeId = SECOND
  expect(() => validateSave(save)).toThrow('наблюдения спроса')
})

const fixedMilk = { ...milkRule.settings, initialTarget: 20,
  supplierId: 'city_warehouse', cashReserve: 200000 } as const

it('Р3. Старое правило сохраняет действующую цель, границы и паузу независимо от других точек', () => {
  const rule: AutomationRule = { ...fixedMilk, mode: 'adaptive', maximumTarget: 40, storeId: FIRST,
    enabled: false, pausedByRecovery: 'recovery_1', id: 'rule_1', createdDay: 3, updatedDay: 4 }
  const expected = { ...rule, mode: 'fixed', maximumTarget: undefined }
  expect(fixedRule(rule)).toEqual(expected)
  for (const [calculatedTarget, initialTarget] of [[32, 32], [90, 40], [0, 11]] as const) {
    const fixed = fixedRule(rule, { calculatedTarget, weightedSum: 0 })
    expect(fixed).toEqual({ ...expected, initialTarget })
    expect(fixed).not.toHaveProperty('maximumTarget')
    expect(fixedRule(fixed)).toBe(fixed)
  }
  expect(rule.initialTarget).toBe(20)
  expect(validRuleInput({ ...fixedMilk, mode: 'adaptive' })).toBe(false)
  expect(validRuleInput({ ...fixedMilk, maximumTarget: 50 })).toBe(false)
  expect(validRuleInput(fixedMilk)).toBe(true)
})

function sameTimeShop() {
  const plan = withRoutes(['one', 'two'].map(id => ({ ...visit(id, [['milk', 1]]), serviceTimeMs: 45000 })))
  const game = store(plan, 1000)
  game.command('stock', { name: 'purchase_products', items: [
    { productId: 'milk', quantity: 1, supplierId: 'city_warehouse', expectedUnitPrice: 6000 },
    { productId: 'water', quantity: 22, supplierId: 'city_warehouse', expectedUnitPrice: 2000 },
  ] })
  expect(game.snapshot().cashBalance).toBe(500000)
  const settings = { ...milkRule.settings, threshold: 1, initialTarget: 30, cashReserve: 200000 }
  game.command('on', { name: 'enable_automation_rule', storeId: FIRST, settings, expectedRevision: game.snapshot().revision })
  game.command('start', { name: 'start_trading' })
  return game
}

it('Р3. В архиве проверки доступны ограничение старой цели, сумма и исходная поставка', () => {
  const game = sameTimeShop()
  game.serveNext()
  const entries = game.delta(0).entries
  const check = entries.find(e => e.type === 'rule_checked')
  if (!check || !check.supplyId) throw new Error('В примере нужна оплаченная автопоставка')
  check.rule = { ...check.rule, mode: 'adaptive', initialTarget: 20, maximumTarget: 30 }
  check.evaluation = { ...check.evaluation, targetReason: 'maximum', calculatedTarget: 32, demandDays: 5 }
  const original = structuredClone(entries)
  const card = journalCard(entries, check.id, entries.length)!
  expect(card.facts).toContainEqual(['Ограничение цели', 'Максимум игрока'])
  expect(card.facts).toContainEqual(['Цель при проверке', '30 шт.'])
  expect(card.facts).toContainEqual(['Поставка', check.supplyId])
  const paid = card.facts.find(([label]) => label === 'Списано')![1]
  expect(paid.replace(/\s/g, '')).toBe('1620₽')
  expect(journalCard(entries, check.supplyId, entries.length)?.facts).toContainEqual(['Оплачено', paid])
  expect(entries).toEqual(original)
})

it('19.3. П196, П205, П250. Между двумя кассами на 45 000 мс одна поставка даже после двух загрузок', () => {
  const game = sameTimeShop()
  const before = game.snapshot()
  game.serveNext(true)
  const pending = game.progress()
  const sale = game.delta(before.lastEventSequence).entries[0]!
  expect(pending.day).toMatchObject({ cashBalance: 509000, gameTimeMs: 45000,
    pendingRuleChecks: [{ storeId: FIRST, parentEventId: sale.id, ruleId: before.automationRules![0]!.id }] })
  const loaded = restoreKiosk(pending, { history: game.delta(0).entries, commands: [] })
  expect(loaded.checkNextRule()).toBe(true)
  expect(loaded.snapshot().cashBalance).toBe(347000)
  expect(loaded.progress().day.pendingRuleChecks).toBeUndefined()
  const repeated = loaded.progress()
  repeated.day.pendingRuleChecks = pending.day.pendingRuleChecks!
  const duplicate = restoreKiosk(repeated, { history: loaded.delta(0).entries, commands: [] })
  duplicate.checkNextRule()
  expect(duplicate.snapshot()).toMatchObject({ cashBalance: 347000, supplyCount: before.supplyCount + 1,
    lastEventSequence: loaded.snapshot().lastEventSequence })
  const paid = restoreKiosk(loaded.progress(), { history: loaded.delta(0).entries, commands: [] })
  expect(paid.checkNextRule()).toBe(false)
  paid.serveNext()
  const after = paid.snapshot()
  expect(after).toMatchObject({ cashBalance: 356000, paidReceiptCount: before.paidReceiptCount + 2,
    supplyCount: before.supplyCount + 1, lastOperationSequence: before.lastOperationSequence + 3 })
  expect(after.stock.find(row => row.id === 'milk')?.quantity).toBe(29)
  expect(paid.delta(before.lastEventSequence).entries).toMatchObject([
    { type: 'sale' }, { type: 'rule_checked', parentEventId: sale.id, evaluation: { result: 'order' } },
    { type: 'purchase', source: 'automation', totalPayment: 162000 }, { type: 'sale' },
    { type: 'rule_checked', evaluation: { result: 'threshold' } },
  ])
  expect(paid.reconciliation().ok).toBe(true)
})

it('19.3. П87, П198. После нехватки одной копейки продажа другого товара запускает одну проверку', () => {
  const game = store(withRoutes([visit('bread', [['bread', 1]])]), 1000)
  game.command('stock', { name: 'purchase_products', items: [
    { productId: 'bread', quantity: 1, supplierId: 'city_warehouse', expectedUnitPrice: 3000 },
  ] })
  const before = game.snapshot()
  const settings = { ...milkRule.settings, cashReserve: before.cashBalance - 270000 + 1 }
  game.command('on', { name: 'enable_automation_rule', storeId: FIRST, settings, expectedRevision: before.revision })
  expect(game.snapshot().automationRules![0]!.retryAvailableCash).toBe(269999)
  const copy = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
  copy.command('start', { name: 'start_trading' })
  copy.command('speed', { name: 'set_game_speed', speed: 5 })
  expect(copy.snapshot().supplyCount).toBe(before.supplyCount)
  copy.serveNext()
  expect(copy.snapshot()).toMatchObject({ cashBalance: before.cashBalance + 4000 - 270000,
    supplyCount: before.supplyCount + 1 })
  expect(copy.snapshot().automationRules![0]!.retryAvailableCash).toBeUndefined()
  expect(copy.checkNextRule()).toBe(false)
})

it('19.3. П88. На паузе правило можно отключить без изменения настроек', () => {
  const game = sameTimeShop()
  const before = game.snapshot()
  const rule = before.automationRules![0]!
  game.command('pause', { name: 'pause_trading' })
  expect(game.command('edit', milkRule).reason).toBe('wrong_phase')
  expect(game.command('off', { name: 'disable_automation_rule', storeId: FIRST, ruleId: rule.id }).status).toBe('accepted')
  game.command('finish', { name: 'finish_trading' })
  expect(game.snapshot()).toMatchObject({ phase: 'evening', automationRules: [{ ...rule, enabled: false }],
    paidReceiptCount: before.paidReceiptCount + 1, supplyCount: before.supplyCount })
  expect(game.command('late', { name: 'disable_automation_rule', storeId: FIRST, ruleId: rule.id }).reason).toBe('wrong_phase')
  expect(game.command('next', { name: 'next_morning' }, {
    plan: [], offers: firstDayOffers(game.snapshot().stock), random: [],
  }).status).toBe('accepted')
  const morning = game.snapshot()
  expect(morning.supplyCount).toBe(before.supplyCount)
  expect(game.command('restart_milk', { name: 'enable_automation_rule', storeId: FIRST,
    expectedRevision: morning.revision, settings: { ...milkRule.settings, threshold: 1,
      initialTarget: 30, cashReserve: 200000 } }).status).toBe('accepted')
  expect(game.snapshot()).toMatchObject({ cashBalance: morning.cashBalance - 162000,
    supplyCount: morning.supplyCount + 1, automationRules: [{ id: rule.id, enabled: true }] })
})

it('19.3. П209. При досрочном завершении оплата поставки предшествует закрытию дня', () => {
  const game = sameTimeShop()
  const before = game.snapshot()
  game.command('finish', { name: 'finish_trading' })
  const entries = game.delta(before.lastEventSequence).entries
  expect(entries.filter(e => e.type === 'purchase')).toMatchObject([{ phase: 'trading', totalPayment: 162000 }])
  expect(entries.at(-1)?.type).toBe('day_closed')
  expect(game.snapshot()).toMatchObject({ phase: 'evening', cashBalance: 286000, supplyCount: before.supplyCount + 1 })
  expect(game.reconciliation().ok).toBe(true)
})

it('19.3. Приёмка вручную и новое утро дают по одной проверке, без заказа при точном пороге', () => {
  const game = store([])
  const settings = { ...milkRule.settings, cashReserve: 600000 }
  game.command('on', { name: 'enable_automation_rule', storeId: FIRST, settings, expectedRevision: game.snapshot().revision })
  const before = game.snapshot()
  game.command('stock', { name: 'purchase_products', items: [
    { productId: 'milk', quantity: 10, supplierId: 'city_warehouse', expectedUnitPrice: 6000 },
  ] })
  game.command('start', { name: 'start_trading' })
  game.command('finish', { name: 'finish_trading' })
  game.command('new_day', { name: 'next_morning' }, { plan: [], offers: firstDayOffers(game.snapshot().stock), random: [] })
  const checks = game.delta(before.lastEventSequence).entries.filter(e => e.type === 'rule_checked')
  expect(checks).toMatchObject([before.day, before.day + 1].map(day => ({
    day, phase: 'morning', evaluation: { result: 'threshold', currentQuantity: 10 },
  })))
  expect(game.snapshot().supplyCount).toBe(before.supplyCount + 1)
})

it('19.4. П26, П330. Решение при недоборе минимума сохраняет исходные условия и фактическую поставку', () => {
  for (const [wholesaleFallback, quantity, cost] of [['skip', 0, 0], ['city', 22, 132000], ['minimum', 30, 162000]] as const) {
    const game = store([], 1000)
    game.command('stock', { name: 'purchase_products', items: [
      { productId: 'milk', quantity: 8, supplierId: 'city_warehouse', expectedUnitPrice: 6000 },
    ] })
    const before = game.snapshot()
    const settings = { ...milkRule.settings, initialTarget: 30, wholesaleFallback }
    game.command('enable', { name: 'enable_automation_rule', storeId: FIRST, settings, expectedRevision: before.revision })
    const after = game.snapshot()
    expect(after.cashBalance).toBe(before.cashBalance - cost)
    expect(after.stock.find(i => i.id === 'milk')?.quantity).toBe(8 + quantity)
    expect(after.supplyCount).toBe(before.supplyCount + (quantity ? 1 : 0))
    game.command('disable', milkRule)
    game.command('start', { name: 'start_trading' })
    game.command('finish', { name: 'finish_trading' })
    game.command('next', { name: 'next_morning' }, { plan: [], offers: firstDayOffers(after.stock, () => 1500), random: [] })
    const entries = game.delta(before.lastEventSequence).entries
    const check = entries[0]!
    expect(check).toMatchObject({ type: 'rule_saved', rule: settings, evaluation: {
      minimumQuantity: 30, requiredQuantity: 22, orderQuantity: quantity, orderCost: cost,
      result: quantity ? 'order' : 'minimum',
    } })
    if (wholesaleFallback === 'skip') {
      expect(check).not.toHaveProperty('evaluation.actualSupplierId')
      expect(check).not.toHaveProperty('evaluation.unitPrice')
    } else {
      expect(check).toMatchObject({ evaluation: wholesaleFallback === 'city' ?
        { actualSupplierId: 'city_warehouse', unitPrice: 6000 } : { actualSupplierId: 'wholesale_market', unitPrice: 5400 } })
    }
    expect(journalCard(entries, check.id, after.lastEventSequence)?.facts).toContainEqual(['Итоговый запас', 8 + quantity + ' шт.'])
  }
})

it('19.4. П27. Резерв применяется к фактической партии, включая лишние восемь упаковок', () => {
  const game = store([], 1000).snapshot()
  const settings = { ...milkRule.settings, initialTarget: 30, wholesaleFallback: 'minimum' as const, cashReserve: 200000 }
  const stock = { quantity: 8, ownedTotalCost: 48000, retailPrice: 9000, confirmedLossBounds: null }
  const calculate = (cash: number) => forecast(settings, stock, 0, cash, game.offers)
  expect(calculate(361900)).toMatchObject({ result: 'cash', requiredCash: 362000, missingCash: 100 })
  expect(calculate(361999)).toMatchObject({ result: 'cash', missingCash: 1 })
  expect(calculate(362000)).toMatchObject({ result: 'order', orderCost: 162000, availableCash: 162000 })
  expect(forecast({ ...settings, wholesaleFallback: 'city' }, stock, 0, 361900, game.offers))
    .toMatchObject({ result: 'order', orderCost: 132000 })
  expect(forecast({ ...settings, initialTarget: 38, wholesaleFallback: 'skip' }, stock, 0, 362000, game.offers))
    .toMatchObject({ result: 'order', orderQuantity: 30, actualSupplierId: 'wholesale_market' })
  expect(forecast({ ...settings, cashReserve: Number.MAX_SAFE_INTEGER }, stock, 0, 362000, game.offers).result).toBe('range')
})

it('19.4. П197. После одного чека хлеб оплачен первым при обоих порядках создания правил', () => {
  for (const reverse of [false, true]) {
    const game = store(withRoutes([visit('pair', [['milk', 1], ['bread', 1]])]), 1000)
    game.command('stock', { name: 'purchase_products', items: [
      { productId: 'milk', quantity: 1, supplierId: 'city_warehouse', expectedUnitPrice: 6000 },
      { productId: 'bread', quantity: 1, supplierId: 'city_warehouse', expectedUnitPrice: 3000 },
      { productId: 'water', quantity: 127, supplierId: 'city_warehouse', expectedUnitPrice: 2000 },
    ] })
    const milk = { ...milkRule.settings, threshold: 1, initialTarget: 30, cashReserve: 100000 }
    const bread = { ...milk, productId: 'bread' as const, supplierId: 'city_warehouse' as const, initialTarget: 40 }
    for (const settings of reverse ? [bread, milk] : [milk, bread]) {
      game.command('on_' + settings.productId, { name: 'enable_automation_rule', storeId: FIRST, settings,
        expectedRevision: game.snapshot().revision })
    }
    game.command('start', { name: 'start_trading' })
    const before = game.snapshot()
    game.serveNext(true)
    game.checkNextRule()
    const copy = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
    expect(copy.checkNextRule()).toBe(true)
    const after = copy.snapshot()
    expect(after).toMatchObject({ cashBalance: 180000, supplyCount: before.supplyCount + 1 })
    const entries = copy.delta(before.lastEventSequence).entries
    expect(entries).toMatchObject([
      { type: 'sale', cashAfter: 300000 },
      { type: 'rule_checked', productId: 'bread', evaluation: { result: 'order', orderCost: 120000 } },
      { type: 'purchase', totalPayment: 120000 },
      { type: 'rule_checked', productId: 'milk', evaluation: { result: 'cash', availableCash: 80000, missingCash: 82000 } },
    ])
    const last = after.automationRules!.find(r => r.productId === 'milk')!.lastEvaluationId!
    expect(journalCard(entries, entries[0]!.id, after.lastEventSequence)?.checks?.map(c => c.id))
      .toEqual([entries[1]!.id, last])
    expect(journalCard(entries, last, after.lastEventSequence)).toMatchObject({
      trigger: { id: entries[0]!.id, type: 'sale' },
      checks: [{ product: 'bread', before: 300000, paid: 120000 }, { product: 'milk', before: 180000, paid: 0, missing: 82000 }],
    })
    expect(journalCard(entries, entries[1]!.id, entries[1]!.eventSequence)?.checks).toBeUndefined()
    expect(copy.reconciliation().ok).toBe(true)
  }
})

it('19.4. П323–П325. Риск останавливает заказ после чека и сохраняет торговлю на скоростях ×1 и ×5', () => {
  const plan = Array.from({ length: 26 }, (_, i) => ({
    ...visit('risk_' + i, [['milk', 1]]), serviceTimeMs: 6000 + i * 2000,
  }))
  const game = store(withRoutes(plan))
  game.command('stock', { name: 'purchase_products', items: [
    { productId: 'milk', quantity: 30, supplierId: 'wholesale_market', expectedUnitPrice: 5100 },
  ] })
  expect(game.command('milk_risk_price', { name: 'set_retail_price', productId: 'milk', price: 5500 }).status).toBe('accepted')
  const settings = { ...milkRule.settings, supplierId: 'city_warehouse' as const, threshold: 6, initialTarget: 40, cashReserve: 0 }
  game.command('on', { name: 'enable_automation_rule', storeId: FIRST, settings, expectedRevision: game.snapshot().revision })
  game.command('start', { name: 'start_trading' })
  for (let i = 0; i < 24; i++) game.serveNext()
  const before = game.snapshot()
  for (const speed of [1, 5] as const) {
    const copy = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
    copy.command('speed', { name: 'set_game_speed', speed })
    const through = copy.snapshot().lastEventSequence
    copy.serveNext()
    const after = copy.snapshot()
    expect(after).toMatchObject({ cashBalance: before.cashBalance + 5500, paidReceiptCount: before.paidReceiptCount + 1,
      supplyCount: before.supplyCount, phase: 'trading' })
    expect(after.stock.find(i => i.id === 'milk')).toMatchObject({ quantity: 5, retailPrice: 5500, ownedTotalCost: 25500 })
    const entries = copy.delta(through).entries
    expect(entries).toMatchObject([{ type: 'sale' }, { type: 'rule_checked', evaluation: {
      result: 'loss', orderQuantity: 35, projectedOwnedQuantity: 40, projectedStockCost: 235500, loss: 15500,
    } }])
    const card = journalCard(entries, entries[1]!.id, after.lastEventSequence)
    expect(card?.facts).toContainEqual(['Средняя себестоимость', '58,88 ₽ за шт.'])
    expect(card?.facts).toContainEqual(['Возможный убыток', '155 ₽'])
    expect(copy.serveNext()).toBe(true)
    expect(copy.snapshot().paidReceiptCount).toBe(after.paidReceiptCount + 1)
  }
})

it('19.4. П326. Согласие ограничено суммой и убытком на единицу своего товара, смена цены сбрасывает его', () => {
  const game = store([]).snapshot()
  const stock = { ...game.stock.find(i => i.id === 'milk')!, quantity: 5, ownedTotalCost: kopecks(25500),
    retailPrice: kopecks(5500), confirmedLossBounds: { quantity: 40, loss: kopecks(15500) } }
  const settings = { ...milkRule.settings, supplierId: 'city_warehouse' as const, initialTarget: 42, cashReserve: 0 }
  const calculate = (item: typeof game.stock[number]) => forecast(settings, item, 2, game.cashBalance, game.offers)
  expect(calculate(stock)).toMatchObject({ result: 'order', currentQuantity: 7, projectedOwnedQuantity: 40, loss: 15500 })
  expect(calculate({ ...stock, confirmedLossBounds: { quantity: 39, loss: kopecks(15499) } }).result).toBe('loss')
  expect(calculate({ ...stock, confirmedLossBounds: { quantity: 41, loss: kopecks(15500) } }).result).toBe('loss')
  const raised = changePrice(stock, 6000, false)
  expect(calculate(raised)).toMatchObject({ result: 'order', loss: 0 })
  expect(calculate(changePrice(raised, 5500, false))).toMatchObject({ result: 'loss', loss: 15500 })
})

function prepareMilkSale(funded: boolean, later: Visit[] = []) {
  const plan = Array.from({ length: funded ? 55 : 0 }, (_, i) => ({
    ...visit('water_' + i, [['water', 1]]), serviceTimeMs: 6000 + i * 1500,
  }))
  plan.push({ ...visit('milk_sale', [['milk', 2]]), serviceTimeMs: 90000 })
  const game = store(withRoutes([...plan, ...later]), 1000)
  game.command('stock', { name: 'purchase_products', items: [
    { productId: 'milk', quantity: 10, supplierId: 'city_warehouse', expectedUnitPrice: 6000 },
    { productId: 'water', quantity: funded ? 55 : 79, supplierId: 'city_warehouse', expectedUnitPrice: 2000 },
  ] })
  expect(game.command('store_water_price', { name: 'set_retail_price', productId: 'water',
    price: funded ? 4000 : 3200 }).status).toBe('accepted')
  game.command('on', { name: 'enable_automation_rule', storeId: FIRST, expectedRevision: game.snapshot().revision,
    settings: { ...milkRule.settings, cashReserve: 200000 } })
  game.command('start', { name: 'start_trading' })
  for (let i = 1; i < plan.length; i++) game.serveNext()
  return game
}

function milkSale(funded: boolean) {
  const game = prepareMilkSale(funded)
  const before = game.snapshot()
  game.serveNext()
  return { game, before, entries: game.delta(before.lastEventSequence).entries }
}

it.each([9000, 8950])('19.7. П10–П11. Городской склад при цене продажи %i коп., отключение после пропуска', price => {
  const game = store(withRoutes([visit('milk_city', [['milk', 2]]),
    { ...visit('water_city', [['water', 1]]), serviceTimeMs: 12000 }]))
  game.command('stock', { name: 'purchase_products', items: [
    { productId: 'milk', quantity: 10, supplierId: 'city_warehouse', expectedUnitPrice: 6000 },
    { productId: 'water', quantity: 28, supplierId: 'city_warehouse', expectedUnitPrice: 2000 },
  ] })
  expect(game.command('price', { name: 'set_retail_price', productId: 'milk', price }).status).toBe('accepted')
  const before = game.snapshot()
  expect(before.cashBalance).toBe(434000)
  expect(game.command('on', { name: 'enable_automation_rule', storeId: FIRST, expectedRevision: before.revision,
    settings: { ...milkRule.settings, supplierId: 'city_warehouse', cashReserve: 200000 } }).status).toBe('accepted')
  expect(game.snapshot().supplyCount).toBe(before.supplyCount)
  game.command('start', { name: 'start_trading' })
  const from = game.snapshot().lastEventSequence
  expect(game.serveNext()).toBe(true)
  const after = game.snapshot()
  const entries = game.delta(from).entries
  if (price === 9000) {
    expect(entries).toMatchObject([{ type: 'sale', cashAfter: 452000 },
      { type: 'rule_checked', evaluation: { result: 'order', orderQuantity: 42, unitPrice: 6000 } },
      { type: 'purchase', totalPayment: 252000, cashAfter: 200000 }])
    expect(after.stock.find(row => row.id === 'milk')?.quantity).toBe(50)
    expect(after.supplyCount).toBe(before.supplyCount + 1)
  } else {
    expect(entries).toMatchObject([{ type: 'sale', cashAfter: 451900 },
      { type: 'rule_checked', evaluation: { result: 'cash', missingCash: 100 } }])
    expect(game.command('off', { name: 'disable_automation_rule', storeId: FIRST,
      ruleId: after.automationRules![0]!.id }).status).toBe('accepted')
    expect(game.serveNext()).toBe(true)
    expect(game.snapshot().cashBalance).toBeGreaterThan(452000)
    expect(game.snapshot().supplyCount).toBe(before.supplyCount)
    expect(game.snapshot().stock.find(row => row.id === 'milk')?.quantity).toBe(8)
  }
  expect(game.checkNextRule()).toBe(false)
  expect(game.reconciliation().ok).toBe(true)
})

it('19.7. П178, П250. Загрузка между чеком на 180 ₽ и поставкой на 2 268 ₽, затем после оплаты', () => {
  const game = prepareMilkSale(true)
  const before = game.snapshot()
  expect(game.serveNext(true)).toBe(true)
  const pending = game.progress()
  const history = game.delta(0).entries
  expect(pending.day.cashBalance).toBe(618000)
  expect(pending.day.stock.find(row => row.id === 'milk')?.quantity).toBe(8)
  expect(pending.day.pendingRuleChecks).toMatchObject([{ storeId: FIRST, parentEventId: history.at(-1)!.id }])
  const loaded = restoreKiosk(pending, { history, commands: [] })
  expect(loaded.checkNextRule()).toBe(true)
  const paid = restoreKiosk(loaded.progress(), { history: loaded.delta(0).entries, commands: [] })
  expect(paid.checkNextRule()).toBe(false)
  expect(paid.serveNext()).toBe(false)
  expect(paid.snapshot()).toMatchObject({ cashBalance: 391200, paidReceiptCount: before.paidReceiptCount + 1,
    supplyCount: before.supplyCount + 1 })
  expect(paid.snapshot().stock.find(row => row.id === 'milk')?.quantity).toBe(50)
  expect(paid.progress().day.pendingRuleChecks).toBeUndefined()
  expect(paid.delta(before.lastEventSequence).entries).toMatchObject([
    { type: 'sale', revenue: 18000 }, { type: 'rule_checked', evaluation: { orderQuantity: 42 } },
    { type: 'purchase', source: 'automation', totalPayment: 226800 },
  ])
  expect(paid.reconciliation().ok).toBe(true)
})

it('19.7. П87, П198. После пропуска на 768 ₽ продажи воды доводят кассу ровно до 4 268 ₽', () => {
  const water = Array.from({ length: 12 }, (_, i) => ({
    ...visit('refill_' + i, [['water', 2]]), serviceTimeMs: 92000 + i * 2000,
  }))
  const game = prepareMilkSale(false, water)
  const before = game.snapshot()
  game.serveNext()
  expect(game.snapshot().cashBalance).toBe(350000)
  expect(game.delta(before.lastEventSequence).entries).toMatchObject([
    { type: 'sale' }, { type: 'rule_checked', evaluation: { result: 'cash', missingCash: 76800 } },
  ])
  for (let i = 1; i < water.length; i++) {
    expect(game.serveNext()).toBe(true)
    expect(game.snapshot()).toMatchObject({ cashBalance: 350000 + 6400 * i, supplyCount: before.supplyCount })
  }
  const sequence = game.snapshot().lastEventSequence
  expect(game.serveNext()).toBe(true)
  expect(game.delta(sequence).entries).toMatchObject([
    { type: 'sale', cashAfter: 426800 },
    { type: 'rule_checked', evaluation: { result: 'order', missingCash: 0, orderQuantity: 42 } },
    { type: 'purchase', totalPayment: 226800, cashAfter: 200000 },
  ])
  expect(game.checkNextRule()).toBe(false)
  expect(game.snapshot().supplyCount).toBe(before.supplyCount + 1)
  expect(game.snapshot().stock.find(row => row.id === 'milk')?.quantity).toBe(50)
  expect(game.reconciliation().ok).toBe(true)
})

it('19.5. П86, П286. Продажа ведёт к расчёту и поставке, повтор пакета не возвращает пропущенную машину', () => {
  const { game, before, entries } = milkSale(true)
  const after = game.snapshot()
  expect(entries).toMatchObject([
    { type: 'sale', cashBefore: 600000, cashAfter: 618000 },
    { type: 'rule_checked', evaluation: { currentQuantity: 8, orderQuantity: 42, unitPrice: 5400 } },
    { type: 'purchase', totalPayment: 226800, cashAfter: 391200 },
  ])
  expect(after.stock.find(row => row.id === 'milk')?.quantity).toBe(50)
  const through = after.lastEventSequence
  const check = journalCard(entries, entries[0]!.id, through)!.checks![0]!
  const calculation = journalCard(entries, check.id, through)!
  expect(calculation.trigger?.id).toBe(entries[0]!.id)
  expect(calculation.facts).toContainEqual(['Запас при продаже', '10 → 8 шт.'])
  expect(calculation.group.map(r => r.id)).toContain(entries[2]!.id)
  const view: SaveView = { sessionId: 'demo', owner: true, pending: false, snapshot: after, savedAt: '',
    processed: 56, total: 56, usage: null, feedback: feedback(entries),
    street: { restored: false, queue: [], secondLane: [], browsing: [], history: [] } }
  const feed = receiveFeedback({ notices: [], deliveries: {} }, null, view, 100)
  expect(feed.notices).toMatchObject([{ id: check.id, count: 1, reserve: 200000, supplyId: expect.any(String) }])
  expect(feed.deliveries[FIRST]).toEqual({ delivery: 100, suppliers: ['wholesale_market'], deliveredProducts: [['milk']] })
  const skipped = { ...feed, deliveries: {} }
  expect(receiveFeedback(skipped, view, view, 500)).toEqual(skipped)
  expect(game.snapshot()).toMatchObject({ cashBalance: 391200, supplyCount: before.supplyCount + 1 })
})

it('19.5. П287–П288. Нехватка создаёт сообщение без машины, точный порог остаётся в истории проверок', () => {
  const { game, before, entries } = milkSale(false)
  const after = game.snapshot()
  expect(after).toMatchObject({ cashBalance: 350000, supplyCount: before.supplyCount })
  expect(feedback(entries)).toMatchObject([{ type: 'decision', reserve: 200000, evaluation: {
    result: 'cash', orderCost: 226800, availableCash: 150000, missingCash: 76800,
  } }])
  const history = game.delta(0).entries
  const f: Selection = { view: 'automation', start: before.day, end: before.day, through: after.lastEventSequence,
    types: [], products: ['milk'], sources: [], text: '', kind: 'event', checksOnly: true }
  expect(journalTotals(history, f, history.length + 1).totals).toMatchObject({ checks: 2, skipped: 1, orders: 0 })
  const checks = journalPage(history, f, history.length + 1, 25).rows
  expect(checks[1]!.label).toContain('Условие не выполнено')
  expect(feedback(history.filter(e => e.id === checks[1]!.id))).toEqual([])
  // Включение — изменение настроек. Отдельная проверка точного порога не засоряет общий журнал.
  const paid = sameTimeShop()
  paid.serveNext()
  paid.serveNext()
  const rows = paid.delta(0).entries
  const silent = rows.at(-1)!
  const all: Selection = { ...f, view: 'all', checksOnly: false, through: rows.length }
  expect(journalPage(rows, all, rows.length + 1, 25).rows.map(r => r.id)).not.toContain(silent.id)
  expect(journalPage(rows, { ...all, view: 'automation', results: ['threshold'] }, rows.length + 1, 25)
    .rows[0]!.id).toBe(silent.id)
})

it('19.5. П229. Сообщение, расчёт и машина второй точки не меняют первую', () => {
  const game = openNetwork(networkEvening())
  nextNetwork(game)
  const before = game.snapshot()
  game.command('order_second', { name: 'enable_automation_rule', storeId: SECOND, expectedRevision: before.revision,
    settings: { ...milkRule.settings, cashReserve: 0 } })
  const after = game.snapshot()
  expect(after).toMatchObject({ cashBalance: before.cashBalance, stock: before.stock })
  const entries = game.delta(before.lastEventSequence).entries
  const events = feedback(entries)
  expect(events).toMatchObject([{ type: 'decision', storeId: SECOND, id: entries[0]!.id },
    { type: 'delivery', storeId: SECOND, supplier: 'wholesale_market' }])
  const card = journalCard(entries, entries[0]!.id, after.lastEventSequence)
  expect(card?.row.storeId).toBe(SECOND)
  expect(card?.group.map(row => row.storeId)).toEqual([SECOND, SECOND])
})

it('19.5. П327–П328. Правка, удаление и повторное создание не подменяют сохранённые условия', () => {
  const game = store([], 1000)
  const settings = { ...milkRule.settings, cashReserve: 400000 }
  game.command('on', { name: 'enable_automation_rule', storeId: FIRST, settings, expectedRevision: game.snapshot().revision })
  const before = game.snapshot()
  const rule = before.automationRules![0]!
  const id = rule.lastEvaluationId!
  const original = journalCard(game.delta(0).entries, id, before.lastEventSequence)
  expect(original?.facts).toContainEqual(['Результат', 'Недостаточно денег с учётом резерва'])
  game.command('edit', { ...milkRule, settings: { ...settings, threshold: 1, initialTarget: 2, cashReserve: 0,
    supplierId: 'city_warehouse' } })
  const action = { name: 'delete_automation_rule', storeId: FIRST, ruleId: rule.id } as const
  expect(game.command('wrong', { ...action, storeId: SECOND }).status).toBe('refused')
  const removed = game.command('remove', action)
  expect(removed).toMatchObject({ status: 'accepted', operationIds: [] })
  expect(game.command('remove', action)).toEqual(removed)
  expect(game.snapshot().automationRules).toBeUndefined()
  const copy = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
  copy.command('new', milkRule)
  expect(copy.snapshot().automationRules![0]!.id).not.toBe(rule.id)
  expect(copy.snapshot()).toMatchObject({ cashBalance: before.cashBalance, stock: before.stock })
  const history = copy.delta(0).entries
  expect(history.filter(e => e.type === 'rule_deleted')).toHaveLength(1)
  expect(journalCard(history, id, history.length)).toEqual(original)
  copy.command('start', { name: 'start_trading' })
  expect(copy.command('late', { ...action, ruleId: copy.snapshot().automationRules![0]!.id }).reason).toBe('wrong_phase')
})

it('19.5. П329. Фильтры и итоги на двух страницах отделяют сгруппированные сообщения от записей', () => {
  const game = store([], 1000)
  const before = game.snapshot()
  for (let i = 0; i < 28; i++) {
    game.command('on_' + i, { name: 'enable_automation_rule', storeId: FIRST, expectedRevision: game.snapshot().revision,
      settings: { ...milkRule.settings, cashReserve: 400000 + i } })
  }
  const entries = game.delta(0).entries
  const filter: Selection = { start: before.day, end: before.day, through: entries.length, view: 'automation',
    kind: 'event', sources: ['player'], products: ['milk'], text: '', types: [], levels: ['warning'],
    modes: ['normal'], results: ['cash'] }
  const first = journalPage(entries, filter, entries.length + 1, 25)
  expect(first.rows).toHaveLength(25)
  const second = journalPage(entries, filter, first.next!, 25)
  expect(second.rows).toHaveLength(3)
  expect(new Set([...first.rows, ...second.rows].map(r => r.id)).size).toBe(28)
  expect(journalTotals(entries, filter, entries.length + 1).totals).toMatchObject({ count: 28, skipped: 28, orders: 0 })
  expect(journalPage(entries, { ...filter, levels: ['info'] }, entries.length + 1, 25).rows).toEqual([])
  expect(journalPage(entries, { ...filter, modes: ['simulation'] }, entries.length + 1, 25).rows).toEqual([])
  const view: SaveView = { sessionId: 'demo', owner: true, pending: false, snapshot: game.snapshot(), savedAt: '',
    processed: 0, total: 0, usage: null, feedback: feedback(game.delta(before.lastEventSequence).entries),
    street: { restored: false, queue: [], secondLane: [], browsing: [], history: [] } }
  const feed = receiveFeedback({ notices: [], deliveries: {} }, null, view, 100)
  expect(feed.notices).toMatchObject([{ count: 28, id: first.rows[0]!.id }])
  expect(feed.deliveries).toEqual({})
})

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

it('П96, П192, П194. Очереди, все визиты и суммы совпадают при ×1, ×2, ×5, ×10 и закрытии', () => {
  for (const count of [100, 140]) {
    const plan = planVisits(n => count === 100 ? 0 : n - 1, n => n - 1, true)
    expect(plan).toHaveLength(count)
    expect([plan[0]?.serviceTimeMs, plan.at(-1)?.serviceTimeMs]).toEqual([6000, 118000])
    expect(plan.slice(0, 5).map(v => v.route?.lane)).toEqual([0, 1, 0, 1, 0])
    for (const { route, serviceTimeMs } of plan) {
      expect(route!.departments).toEqual([...new Set(route!.departments)])
      expect(route!.checkout).toBeLessThan(serviceTimeMs)
    }
    function run(speed: 0 | 1 | 2 | 5 | 10) {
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
    for (const speed of [1, 2, 5, 10] as const) expect(run(speed)).toEqual(expected)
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
function networkEvening(reserve = false, configure?: (game: ReturnType<typeof evening>) => void) {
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
    if (d === 10) configure?.(game)
    game.command('start_' + d, { name: 'start_trading' })
    game.command('finish_' + d, { name: 'finish_trading' })
  }
  expect(game.snapshot()).toMatchObject({ cashBalance: reserve ? 2600000 : 3000000, upgrade: { profit: 3000000 } })
  return game
}

function openNetwork(game: ReturnType<typeof evening>, copyPrices = false, copyRules = false) {
  const expectedRevision = game.snapshot().revision
  const action = { name: 'open_second_store', expectedRevision, amount: 500000, copyPrices, copyRules } as const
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
  function simulate(speed: 0 | 1 | 2 | 5 | 10) {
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
  for (const speed of [1, 2, 5, 10] as const) expect(simulate(speed)).toEqual(expected)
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

function nextNetwork(game: ReturnType<typeof evening>, plan: Visit[] = []) {
  expect(game.command('network_morning_' + game.snapshot().day, { name: 'next_morning' },
    { plan, random: [], offers: firstDayOffers(game.snapshot().stock) }).status).toBe('accepted')
}
function transfer(game: ReturnType<typeof evening>, amount: number, reverse = false) {
  return { name: 'transfer_money', expectedRevision: game.snapshot().revision, amount,
    fromStoreId: reverse ? SECOND : FIRST, toStoreId: reverse ? FIRST : SECOND } as const
}

function tradeDay(game: ReturnType<typeof evening>) {
  const d = game.snapshot().day
  expect(game.command('open_recovery_' + d, { name: 'start_trading' }).status).toBe('accepted')
  expect(game.command('close_recovery_' + d, { name: 'finish_trading' }).status).toBe('accepted')
}

function depletedNetwork(configure?: (game: ReturnType<typeof evening>) => void,
  plan: (day: number) => Visit[] = () => []) {
  const game = openNetwork(networkEvening())
  game.command('personal', { name: 'withdraw_money', amount: 100000 })
  for (let d = 11; d <= 20; d++) {
    nextNetwork(game, plan(d))
    if (d === 11) expect(game.command('even', transfer(game, 200000)).status).toBe('accepted')
    if (d === 11) configure?.(game)
    tradeDay(game)
  }
  expect(game.snapshot()).toMatchObject({ bankrupt: true, personalBalance: 100000,
    cashBalance: 0, second: { cashBalance: 0 } })
  return game
}

const networkDemand = [[12, 14, 16, 22, 26], [24, 22, 18, 14, 12]]

function networkMilkVisits(index: number) {
  return [FIRST, SECOND].map((storeId, i) => ({
    ...visit('pair_' + storeId + '_' + index, [['milk', networkDemand[i]![index]!]]), storeId,
  }))
}

it('20.6. П125, П132, П181. Обе цели сохраняются до полного восстановления, включая день без льготы', () => {
  const settings = { ...fixedMilk, initialTarget: 32, cashReserve: 5000000 }
  const stopped = depletedNetwork(g => {
    for (const storeId of [FIRST, SECOND]) {
      expect(g.command('active_' + storeId, { name: 'enable_automation_rule', storeId,
        settings, expectedRevision: g.snapshot().revision }).status).toBe('accepted')
    }
  }, day => day < 16 ? [] : networkMilkVisits(day - 16))
  expect(stopped.command('aid', { name: 'accept_consignment', storeId: SECOND }).status).toBe('accepted')
  const game = restoreKiosk(stopped.progress(), { history: stopped.delta(0).entries, commands: [] })
  const aid = game.snapshot()
  expect(aid.automationRules!.every(rule => !rule.enabled && rule.pausedByRecovery === aid.recovery!.id)).toBe(true)
  const otherGoods = aid.recovery!.items.filter(item => item.productId !== 'milk').map(item =>
    ({ ...visit('batch_' + item.productId, [[item.productId, item.quantity]]), storeId: SECOND }))
  for (const day of [21, 22, 23]) {
    const sales = day === 21 ? otherGoods : [
      { ...visit('batch_milk_' + day, [['milk', day === 22 ? 19 : 8]]), storeId: SECOND },
    ]
    nextNetwork(game, [visit('missing_milk_' + day, [['milk', 1]]), ...sales])
    const morning = game.snapshot()
    if (day === 21) {
      expect(game.command('resume_second', { name: 'enable_automation_rule', storeId: SECOND,
        settings: { ...settings, cashReserve: 0 }, expectedRevision: morning.revision }).status).toBe('accepted')
      expect(game.delta(morning.lastEventSequence).entries).toMatchObject([
        { type: 'rule_saved', evaluation: { targetQuantity: 32, currentQuantity: 27, result: 'threshold' } },
      ])
    }
    tradeDay(game)
    const closed = game.snapshot()
    expect(closed.accrued).toBe(day === 23 ? 140000 : 0)
    const delta = game.delta(morning.lastEventSequence)
    const purchases = delta.entries.filter(e => e.type === 'purchase')
    if (day === 22) {
      expect(purchases).toMatchObject([{ storeId: SECOND, totalPayment: 144000, items: [{ quantity: 24 }] }])
    } else expect(purchases).toHaveLength(0)
    expect(game.command('close_recovery_' + day, { name: 'finish_trading' }).status).toBe('accepted')
    expect(game.delta(closed.lastEventSequence).entries).toHaveLength(0)
    expect(game.snapshot()).toEqual(closed)
    if (day === 21) expect(game.command('fund_first', transfer(game, 70000, true)).status).toBe('accepted')
  }
  expect(game.snapshot()).toMatchObject({ recovery: null, regularDays: 0, netAssets: 338500 })
  expect(game.snapshot().automationRules!.filter(r => r.pausedByRecovery)).toMatchObject([{ storeId: FIRST }])
  const resumed = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
  nextNetwork(resumed, [FIRST, SECOND].map(storeId => ({ ...visit('ordinary_' + storeId, [['milk', 10]]), storeId })))
  tradeDay(resumed)
  expect(resumed.snapshot().automationRules!.map(r => r.initialTarget)).toEqual([32, 32])
  expect(resumed.reconciliation().ok).toBe(true)
})

function lastSales() {
  const game = openNetwork(networkEvening())
  const stores = [FIRST, SECOND]
  nextNetwork(game, Array.from({ length: 6 }, (_, i) => stores.map(storeId => ({
    ...visit('last_' + i + '_' + storeId, [['milk', 2]]), storeId, serviceTimeMs: 18000 + i * 20000,
  }))).flat())
  for (const storeId of stores) {
    expect(game.command('enable_' + storeId, { name: 'enable_automation_rule', storeId,
      settings: { ...fixedMilk, cashReserve: 0 }, expectedRevision: game.snapshot().revision }).status).toBe('accepted')
  }
  const morning = game.snapshot()
  for (const point of [morning, morning.second!]) {
    expect(point.stock.find(item => item.id === 'milk')?.quantity).toBe(20)
  }
  return game
}

it('21.1. П209. Обе последние продажи в 118 000 мс и автопоставки предшествуют общему закрытию', async () => {
  const game = lastSales()
  const normal = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
  normal.command('open:11:cmd_sim', { name: 'start_trading' })
  normal.command('close:11:cmd_sim', { name: 'finish_trading' })
  const writes: Delta[] = []
  const result = await simulatePeriod(game, 'cmd_sim', { name: 'start_simulation', days: 1, confirmed: true,
    expectedRevision: game.snapshot().revision }, async d => { writes.push(d) }, () => { throw new Error('Лишнее утро') })
  expect(result.status).toBe('accepted')
  expect(game.progress()).toEqual(normal.progress())
  const events = writes.flatMap(d => d.entries)
  expect(events.every(e => e.executionMode === 'simulation')).toBe(true)
  expect(events.filter(e => e.gameTimeMs === 118000).map(e => [e.storeId, e.type])).toEqual(
    [FIRST, SECOND].flatMap(id => [[id, 'sale'], [id, 'rule_checked'], [id, 'purchase']]))
  expect(writes.filter(d => d.entries.some(e => e.type === 'purchase')).map(d => d.entries.map(e => e.type)))
    .toEqual([['rule_checked', 'purchase'], ['rule_checked', 'purchase']])
  expect(events.filter(e => e.type === 'day_closed')).toHaveLength(1)
  expect(writes.at(-1)?.stores).toEqual(normal.delta(0).stores)
  expect(game.reconciliation().ok).toBe(true)
})

it('21.3. П208. Остановка во время чека дожидается автопоставки и оставляет следующий визит с тем же временем', async () => {
  const game = lastSales()
  const writes: Delta[] = []
  const control: SimulationControl = { confirmed: () => {} }
  const result = await simulatePeriod(game, 'cmd_last', { name: 'start_simulation', days: 7, confirmed: true,
    expectedRevision: game.snapshot().revision }, async delta => {
    writes.push(delta)
    if (delta.nextVisit === 11 && delta.entries.some(e => e.type === 'sale')) {
      expect(delta.day.pendingRuleChecks).toHaveLength(1)
      control.stopId = 'cmd_stop'
    }
  }, () => { throw new Error('Лишнее утро') }, control)
  expect(result.simulation).toMatchObject({ stopReason: 'user', completedDays: 0 })
  expect(writes.slice(-3).map(d => d.entries.map(e => e.type))).toEqual([
    ['sale'], ['rule_checked', 'purchase'], [],
  ])
  expect(writes.at(-1)?.simulation).toMatchObject({ status: 'paused', stopCommandId: 'cmd_stop',
    processedVisits: 11, nextVisit: 11, totalVisits: 12, receipts: 11, supplies: 1, processedOperations: 12,
    gameTimeMs: 118000, lastConfirmedSequence: game.lastEventSequence() })
  expect(game.snapshot()).toMatchObject({ phase: 'trading', isPaused: true, accrued: 0 })
  expect(game.snapshot().pendingRuleChecks).toBeUndefined()
  expect(game.nextServiceTime()).toBe(118000)
  expect(game.reconciliation().ok).toBe(true)
})

it('21.3. П232, П259. Отказы сохраняют позицию 96 из 240 отдельно от 12 закрытых дней из 30', async () => {
  const game = openNetwork(networkEvening())
  const control: SimulationControl = { confirmed: state => {
    if (state.completedDays === 12 && state.nextVisit === 96) control.stopId = 'cmd_stop'
  } }
  const writes: Delta[] = []
  let mornings = 0
  await simulatePeriod(game, 'cmd_month', { name: 'start_simulation', days: 30, confirmed: true,
    expectedRevision: game.snapshot().revision }, async d => { writes.push(d) }, () => ({
    plan: ++mornings === 13 ? Array.from({ length: 240 }, (_, i) => ({
      ...visit('refused_' + i, [['milk', 1]]), serviceTimeMs: 6000 + Math.floor(i / 2) * 900,
      storeId: i % 2 ? SECOND : FIRST,
    })) : [], offers: firstDayOffers(game.snapshot().stock), random: [],
  }), control)
  expect(mornings).toBe(13)
  const last = writes.at(-1)!.simulation!
  expect(progress(last)).toMatchObject({ startDay: 11, day: 23, completedDays: 12, requestedDays: 30,
    percent: 40, nextVisit: 96, totalVisits: 240, processedVisits: 96, receipts: 0, status: 'paused' })
  expect(last.totalVisits - last.nextVisit).toBe(144)
  expect(game.dayEntries(23).filter(e => e.type === 'visit_refused')).toHaveLength(96)
  expect(game.dayEntries(23).some(e => e.type === 'maintenance_accrual' || e.type === 'day_closed')).toBe(false)
  expect(last.processedOperations).toBe(writes.flatMap(d => d.entries).filter(e => 'sequence' in e).length)
  expect(game.reconciliation().ok).toBe(true)
})

it('21.4. П259–П261. Из 96/240 можно закончить исходные 30 дней или остаться в обычной игре на паузе', async () => {
  const game = lastSales()
  const initial = game.progress()
  const continuous = restoreKiosk(initial, { history: game.delta(0).entries, commands: [] })
  const start = { name: 'start_simulation', days: 30, confirmed: true, expectedRevision: initial.day.revision } as const
  const morning = (point: typeof game) => () => ({
    plan: point.snapshot().day === 22 ? Array.from({ length: 240 }, (_, i) => ({
      ...visit('month_' + i, [['water', 1]]), serviceTimeMs: 6000 + Math.floor(i / 2) * 900,
      storeId: i % 2 ? SECOND : FIRST,
    })) : [], offers: firstDayOffers(point.snapshot().stock), random: [],
  })
  const control: SimulationControl = { confirmed: state => {
    if (state.completedDays === 12 && state.nextVisit === 96) control.stopId = 'cmd_stop'
  } }
  const writes: Delta[] = []
  await simulatePeriod(game, 'cmd_month', start, async d => { writes.push(d) }, morning(game), control)
  const last = writes.at(-1)!
  const paused = last.simulation!
  const load = () => restoreKiosk(game.progress(), { history: game.delta(0).entries,
    commands: [['cmd_month', last.simulationResult!], ['cmd_stop', last.stopResult!]] })
  const resume = { name: 'resume_simulation', simulationId: 'cmd_month', expectedRevision: paused.revision,
    mode: 'simulation' } as const
  expect(progress(paused)).toMatchObject({ status: 'paused', day: 23, completedDays: 12, requestedDays: 30,
    percent: 40, nextVisit: 96, totalVisits: 240, remainingVisits: 144, remainingFullDays: 17 })
  const normal = load()
  const unexpected = (): never => { throw new Error('Лишняя запись или новое утро') }
  await recoverSimulation(normal, paused, unexpected)
  const normalWrites: Delta[] = []
  const choice = { ...resume, mode: 'normal' } as const
  const returned = await simulatePeriod(normal, 'cmd_normal', choice, async d => { normalWrites.push(d) },
    unexpected, undefined, paused)
  expect(returned.simulation).toMatchObject({ stopReason: 'normal', completedDays: 12, requestedDays: 30 })
  expect(normalWrites).toMatchObject([{ entries: [], simulation: { status: 'returned', nextVisit: 96 } }])
  expect(normal.progress()).toEqual(game.progress())
  expect(normal.snapshot()).toMatchObject({ day: 23, isPaused: true, phase: 'trading' })
  expect(await simulatePeriod(normal, 'cmd_normal', choice, unexpected, unexpected)).toEqual(returned)
  expect(normal.command('cmd_play', { name: 'resume_trading' }).status).toBe('accepted')
  expect(normal.serveNext()).toBe(true)
  expect(normal.progress().nextVisit).toBe(97)
  expect(normal.dayEntries(23).at(-1)?.executionMode).toBe('normal')

  const loaded = load()
  const rest: Delta[] = []
  const result = await simulatePeriod(loaded, 'cmd_continue', resume, async d => { rest.push(d) },
    morning(loaded), undefined, paused)
  expect(result.simulation).toMatchObject({ firstDay: 11, lastDay: 40, requestedDays: 30,
    completedDays: 30, stopReason: 'completed' })
  expect(rest[1]?.nextVisit).toBe(97)
  expect(rest.filter(d => d.morning)).toHaveLength(17)
  const uninterrupted: Delta[] = []
  await simulatePeriod(continuous, 'cmd_month', start, async d => { uninterrupted.push(d) }, morning(continuous))
  const final = rest.at(-1)!
  // Дополнительная команда паузы меняет версию, но не журнал и счётчики.
  expect(final.simulation).toEqual({ ...uninterrupted.at(-1)!.simulation, revision: continuous.snapshot().revision + 1 })
  expect(loaded.delta(initial.day.lastEventSequence).entries).toEqual(continuous.delta(initial.day.lastEventSequence).entries)
  expect(loaded.snapshot()).toEqual({ ...continuous.snapshot(), revision: final.day.revision })
  expect(loaded.reconciliation().ok).toBe(true)
  const finished = restoreKiosk(loaded.progress(), { history: loaded.delta(0).entries,
    commands: [['cmd_continue', final.simulationResult!]] })
  expect(await simulatePeriod(finished, 'cmd_continue', resume, unexpected, unexpected)).toEqual(result)
}, 15000)

it('21.4. После сбоя между чеком и закупкой завершается только ожидающая проверка', async () => {
  const game = lastSales()
  const start = { name: 'start_simulation', days: 1, confirmed: true, expectedRevision: game.snapshot().revision } as const
  const unexpected = (): never => { throw new Error('Лишняя запись или новое утро') }
  const committed: Delta[] = []
  await expect(simulatePeriod(game, 'cmd_last', start, async d => {
    if (d.nextVisit === 11 && d.entries.some(e => e.type === 'purchase')) throw new Error('Сбой закупки')
    committed.push(d)
  }, unexpected)).rejects.toThrow('Сбой закупки')
  const last = committed.at(-1)!
  expect(last.day.pendingRuleChecks).toHaveLength(1)
  const history = game.delta(0).entries.slice(0, last.day.lastEventSequence)
  const loaded = restoreKiosk({ ...game.progress(), day: { ...last.day, isPaused: true }, nextVisit: 11 },
    { history, commands: [] })
  const recovery: Delta[] = []
  await recoverSimulation(loaded, last.simulation!, async d => { recovery.push(d) })
  expect(recovery.map(d => d.entries.map(e => e.type))).toEqual([['rule_checked', 'purchase'], []])
  const paused = recovery.at(-1)!.simulation!
  expect(paused).toMatchObject({ status: 'paused', processedVisits: 11, receipts: 11, supplies: 1, nextVisit: 11 })
  expect(loaded.nextServiceTime()).toBe(118000)
  await recoverSimulation(loaded, paused, unexpected)
  const rest: Delta[] = []
  await simulatePeriod(loaded, 'cmd_rest', { name: 'resume_simulation', simulationId: paused.id,
    mode: 'simulation', expectedRevision: paused.revision }, async d => { rest.push(d) }, unexpected, undefined, paused)
  expect(rest.at(-1)?.simulation).toMatchObject({ status: 'completed', processedVisits: 12, receipts: 12, supplies: 2 })
  expect(loaded.dayEntries(11).filter(e => e.gameTimeMs === 118000).map(e => e.type)).toEqual([
    'sale', 'rule_checked', 'purchase', 'sale', 'rule_checked', 'purchase',
  ])
  expect(loaded.reconciliation().ok).toBe(true)
})

it('21.5. В предупреждении учтены запасы и включённые правила обеих точек', () => {
  const game = lastSales().snapshot()
  expect(supplies(game)).toMatchObject({ enabled: 2, total: 20, empty: 18 })
  for (const item of game.stock) item.quantity = 1
  expect(supplies(game).risk).toMatchObject({ quantity: 0, label: expect.stringContaining('№ 2') })
})

function sixDaysOfDemand() {
  const opened = openNetwork(networkEvening())
  const stores = [FIRST, SECOND]
  // В каждой точке за пять дней продаётся 90 упаковок. На шестой день
  // продажа ещё шести снижает запас с 14 до 8 и запускает заказ по прежней цели.
  function visits(i: number) {
    return stores.flatMap((storeId, j) => {
      const quantity = i === 5 ? 6 : networkDemand[j]![i]!
      return Array.from({ length: quantity / 2 }, (_, n) => ({
        ...visit('speed_' + i + '_' + j + '_' + n, [['milk', 2]]), storeId, serviceTimeMs: 6000 + n * 8700,
      }))
    }).sort((a, b) => a.serviceTimeMs - b.serviceTimeMs)
  }
  nextNetwork(opened, visits(0))
  for (const storeId of stores) {
    expect(opened.command('enable_' + storeId, { name: 'enable_automation_rule', storeId,
      settings: { ...fixedMilk, cashReserve: 0 }, expectedRevision: opened.snapshot().revision }).status).toBe('accepted')
  }
  const morning = opened.snapshot()
  for (const point of [morning, morning.second!]) {
    expect(point.stock.find(item => item.id === 'milk')?.quantity).toBe(20)
  }
  const initial = opened.progress()
  const history = opened.delta(0).entries
  function dailyResult(game: ReturnType<typeof evening>, rows: ReturnType<typeof statistics>) {
    const state = game.snapshot()
    const transactions = game.dayEntries(state.day)
      .filter(e => e.type === 'purchase' || e.type === 'sale' || e.type === 'visit_refused' || e.type === 'rule_checked')
      .map(e => ({ ...e, executionMode: 'normal' }))
    return { rows, targets: state.automationRules, transactions, profit: state.operatingProfit, cash: [state.cashBalance, state.second!.cashBalance],
      stocks: [state.stock, state.second!.stock], debts: [state.maintenanceDebt, state.second!.maintenanceDebt] }
  }
  function simulate(speed: 1 | 2 | 5) {
    let game = restoreKiosk(initial, { history, commands: [] })
    const days = []
    for (let i = 0; i <= 5; i++) {
      const plan = visits(i)
      if (i > 0) nextNetwork(game, plan)
      const day = game.snapshot().day
      expect(game.command('start_' + day, { name: 'start_trading' }).status).toBe('accepted')
      expect(game.command('speed_' + day, { name: 'set_game_speed', speed }).status).toBe('accepted')
      const clock = new TradingClock()
      clock.begin(0, game.snapshot().speed, 0)
      let next = 0
      for (let t = 1000; t <= DAY_MS / speed; t += 1000) {
        const time = clock.at(t)
        while (plan[next] && plan[next]!.serviceTimeMs <= time) {
          expect(game.serveNext()).toBe(true)
          next++
        }
        game.setTime(time)
      }
      expect(next).toBe(plan.length)
      const before = game.snapshot()
      expect(game.command('close_' + day, { name: 'finish_trading' }).status).toBe('accepted')
      const closed = game.snapshot()
      expect(closed.supplyCount).toBe(before.supplyCount)
      const rows = statistics(game)
      expect(rows).toHaveLength(20)
      expect(new Set(rows.map(r => r.storeId + '/' + r.productId)).size).toBe(20)
      expect(closed.automationRules!.map(rule => rule.initialTarget)).toEqual([20, 20])
      for (const [j, storeId] of stores.entries()) {
        expect(rows.find(r => r.storeId === storeId && r.productId === 'milk')).toMatchObject({
          soldQuantity: i === 5 ? 6 : networkDemand[j]![i], shortageQuantity: 0,
        })
      }
      expect(game.dayEntries(day).some(e => e.type === 'adaptation_calculated')).toBe(false)
      const orders = game.dayEntries(day).filter(e => e.type === 'purchase')
      if (i === 4) {
        for (const point of [closed, closed.second!]) {
          expect(point.stock.find(item => item.id === 'milk')?.quantity).toBe(14)
        }
      }
      if (i === 5) expect(orders).toMatchObject([
        { storeId: FIRST, items: [{ quantity: 12 }], totalPayment: 72000 },
        { storeId: SECOND, items: [{ quantity: 12 }], totalPayment: 72000 },
      ])
      const report = game.period(day, day)
      expect(report.verified).toBe(true)
      game = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
      expect(game.period(day, day)).toEqual(report)
      expect(game.command('again_' + day, { name: 'finish_trading' }).status).toBe('accepted')
      expect(game.snapshot()).toEqual(closed)
      days.push(dailyResult(game, rows))
    }
    expect(days.at(-1)!.cash).toEqual([748000, 248000])
    expect(game.reconciliation().ok).toBe(true)
    return days
  }
  return { game: opened, simulate, visits, dailyResult }
}

it('20.7. П134. Спрос, цели, закупки и кассы двух точек совпадают на ×1 и ×5 после загрузки', () => {
  const { simulate } = sixDaysOfDemand()
  expect(simulate(5)).toEqual(simulate(1))
})

it('21.7. П134, П185, П207. Шесть дней одним запуском совпадают с ×1, ×2, ×5 и ×10 по каждому магазину и дню', async () => {
  const { game, simulate, visits, dailyResult } = sixDaysOfDemand()
  const days: ReturnType<typeof simulate> = []
  const result = await simulatePeriod(game, 'cmd_six', { name: 'start_simulation', days: 6, confirmed: true,
    expectedRevision: game.snapshot().revision }, async delta => {
    expect(delta.entries.every(e => e.executionMode === 'simulation')).toBe(true)
    if (!delta.closed) return
    expect(game.period(delta.day.day, delta.day.day).verified).toBe(true)
    days.push(dailyResult(game, statistics(game)))
  }, () => ({ plan: visits(days.length), offers: firstDayOffers(game.snapshot().stock), random: [] }))
  expect(result.simulation).toEqual({ firstDay: 11, lastDay: 16, requestedDays: 6, completedDays: 6,
    stopReason: 'completed', missingCash: 0 })
  expect(days).toEqual(simulate(1))
  expect(days).toEqual(simulate(2))
  expect(days).toEqual(simulate(5))
  expect(game.reconciliation().ok).toBe(true)
})

it('21.6. П60. Шесть дней двух магазинов, фиксированные цели, полный журнал и независимые проверки по точкам', async () => {
  const { game, visits } = sixDaysOfDemand()
  const writes: Delta[] = []
  let next = 1
  await simulatePeriod(game, 'cmd_report', { name: 'start_simulation', days: 6, confirmed: true,
    expectedRevision: game.snapshot().revision }, async d => { writes.push(d) },
  () => ({ plan: visits(next++), offers: firstDayOffers(game.snapshot().stock), random: [] }))
  const run = writes.at(-1)!.simulation!
  const history = game.delta(0).entries
  const day = game.progress().day
  const report = simulationReport(day, history, run)
  expect(report).toMatchObject({ visits: 96, receipts: 96, issues: [],
    closing: { cash: 996000 }, stores: [{ cash: 748000 }, { cash: 248000 }] })
  expect(report).not.toHaveProperty('changes')
  const entries = writes.flatMap(d => d.entries)
  expect(report.entries).toBe(entries.length)
  expect(report.operations).toBe(entries.filter(e => 'sequence' in e).length)
  expect(report.rules.order).toBe(report.supplies)
  expect(report.rules.threshold).toBeGreaterThan(0)
  expect(report.checks.map(c => c.difference)).toEqual([0, 0, 0, 0, 0])
  const filter: Selection = { start: 11, end: 16, through: run.lastConfirmedSequence,
    firstSequence: run.firstSequence, view: 'all', text: '', products: [], sources: [], types: [], kind: 'any' }
  let before: number | null = filter.through + 1
  let total = 0
  while (before) {
    const portion = journalTotals(history, filter, before)
    total += portion.totals.count
    before = portion.next
  }
  expect(total).toBe(report.entries)
  day.stock.find(i => i.id === 'milk')!.quantity++
  day.second!.stock.find(i => i.id === 'milk')!.quantity--
  expect(simulationReport(day, history, run).checks[1]!.difference).toBe(2)
})

it('21.2. П75. Банкротство сети после 12 из 30 дней не запускает 13-й день или автоматическую помощь', async () => {
  const game = openNetwork(networkEvening())
  nextNetwork(game)
  expect(game.command('balance', transfer(game, 200000)).status).toBe('accepted')
  const request = { name: 'start_simulation', days: 30, confirmed: true, expectedRevision: game.snapshot().revision } as const
  const writes: Delta[] = []
  const result = await simulatePeriod(game, 'cmd_thirty', request, async delta => { writes.push(delta) },
    () => ({ plan: [], offers: firstDayOffers(game.snapshot().stock), random: [] }))
  const evenings = writes.filter(d => d.closed)
  expect(evenings).toHaveLength(12)
  expect(evenings[9]?.day).toMatchObject({ cashBalance: 100000, second: { cashBalance: 0 } })
  expect(writes.filter(d => d.morning)).toHaveLength(11)
  expect(result.simulation).toEqual({ requestedDays: 30, completedDays: 12, firstDay: 11, lastDay: 22,
    stopReason: 'bankrupt', missingCash: 2000 })
  expect(game.snapshot()).toMatchObject({ day: 22, phase: 'evening', bankrupt: true, recovery: null,
    cashBalance: 0, maintenanceDebt: 40000, second: { cashBalance: 0, maintenanceDebt: 140000 } })
  expect(game.dayEntries(23)).toEqual([])
  const report = simulationReport(game.progress().day, game.delta(0).entries, evenings.at(-1)!.simulation!)
  expect(report).toMatchObject({ visits: 0, receipts: 0, opening: { cash: 1500000 }, closing: { cash: 0, debt: 180000 },
    accrued: 1680000, paid: 1500000, operatingProfit: -1680000, issues: [] })
  expect(report.checks.map(c => c.difference)).toEqual([0, 0, 0, 0, 0])
  expect(writes.flatMap(d => d.entries).some(e => e.type === 'transfer_out' || e.type === 'consignment_received')).toBe(false)
  expect(writes.filter(d => d.simulationResult)).toHaveLength(1)
  const loaded = restoreKiosk(game.progress(), { history: game.delta(0).entries,
    commands: [['cmd_thirty', evenings.at(-1)!.simulationResult!]] })
  const unexpected = () => { throw new Error('Лишняя запись или новый день после банкротства') }
  expect(await simulatePeriod(loaded, 'cmd_thirty', request, unexpected, unexpected)).toEqual(result)
  expect(await simulatePeriod(loaded, 'cmd_new', { ...request, expectedRevision: loaded.snapshot().revision },
    unexpected, unexpected)).toMatchObject({ status: 'refused', reason: 'bankrupt' })
  expect(loaded.progress()).toEqual(game.progress())
  expect(loaded.reconciliation().ok).toBe(true)
})

it('21.2. П319. Возврат партии утром не даёт симуляции автоматически дождаться новой помощи', async () => {
  const game = depletedNetwork()
  expect(game.command('aid', { name: 'accept_consignment', storeId: SECOND }).status).toBe('accepted')
  nextNetwork(game)
  expect(game.command('return', { name: 'return_consignment' }).status).toBe('accepted')
  const before = game.progress()
  expect(game.snapshot()).toMatchObject({ day: 21, phase: 'morning', bankrupt: true, recovery: { eligibleDay: 22 } })
  const unexpected = () => { throw new Error('Для ожидания нужно решение игрока') }
  const result = await simulatePeriod(game, 'cmd_wait', { name: 'start_simulation', days: 7, confirmed: true,
    expectedRevision: before.day.revision }, unexpected, unexpected)
  expect(result).toMatchObject({ status: 'refused', reason: 'bankrupt' })
  expect(game.progress()).toEqual(before)
})

it('21.2. П104. Достижение условий развития в периоде не открывает вторую точку без решения игрока', async () => {
  const game = networkEvening()
  nextNetwork(game, Array.from({ length: 100 }, (_, i) => ({
    ...visit('expansion_' + i, [['water', 2]]), serviceTimeMs: 6000 + i * 1000,
  })))
  expect(game.command('before_period', { name: 'purchase_products', items: [{ productId: 'water',
    quantity: 300, expectedUnitPrice: 2000, supplierId: 'city_warehouse' }] }).status).toBe('accepted')
  expect(game.snapshot().cashBalance).toBe(2400000)
  const from = game.lastEventSequence()
  const result = await simulatePeriod(game, 'cmd_growth', { name: 'start_simulation', days: 2, confirmed: true,
    expectedRevision: game.snapshot().revision }, async () => {}, () => ({
    plan: [], offers: firstDayOffers(game.snapshot().stock), random: [],
  }))
  const state = game.snapshot()
  expect(result.simulation).toMatchObject({ completedDays: 2, stopReason: 'completed' })
  expect(canOpenNetwork(state.upgrade.profit, state.cashBalance, state.maintenanceDebt, false, false)).toBe(true)
  expect(state.second).toBeUndefined()
  expect(game.delta(from).entries.some(e => e.type === 'development_investment' || e.type === 'opening_transfer_out' ||
    e.type === 'network_created' || e.type === 'withdrawal')).toBe(false)
})

it('19.6. П107. Копирование правил независимо от цен, повтор открытия и правка копии', () => {
  const settings = { ...milkRule.settings, cashReserve: 5000000 }
  const game = networkEvening(false, g => {
    expect(g.command('original', { name: 'enable_automation_rule', storeId: FIRST, settings,
      expectedRevision: g.snapshot().revision }).status).toBe('accepted')
  })
  const source = game.snapshot().automationRules![0]!
  expect(source).toMatchObject({ enabled: true, retryAvailableCash: 0 })
  const prices = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
  openNetwork(prices, true)
  expect(prices.snapshot().automationRules).toEqual([source])
  openNetwork(game, false, true)
  const pending = game.snapshot()
  expect(pending.automationRules).toMatchObject([source, { ...settings, storeId: SECOND,
    enabled: false, copiedFrom: source.id }])
  const copy = pending.automationRules![1]!
  expect(copy.id).not.toBe(source.id)
  expect(copy.lastEvaluationId).toBeUndefined()
  expect(copy.retryAvailableCash).toBeUndefined()
  const loaded = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
  nextNetwork(loaded)
  const first = loaded.snapshot().automationRules![0]!
  expect(loaded.snapshot()).toMatchObject({ supplyCount: pending.supplyCount, second: { cashBalance: 500000 } })
  expect(loaded.command('edit_copy', { ...milkRule, storeId: SECOND }).status).toBe('accepted')
  expect(loaded.snapshot().automationRules).toMatchObject([first, { ...milkRule.settings, id: copy.id,
    copiedFrom: source.id, enabled: false }])
})

it('19.6. П114–П115, П229. Двадцать правил, нехватка 550 ₽ и повтор только во второй кассе', () => {
  const game = networkEvening(false, g => {
    for (const { id } of g.snapshot().stock) {
      expect(g.command('rule_' + id, { ...milkRule, settings: { ...milkRule.settings, productId: id } }).status).toBe('accepted')
    }
  })
  openNetwork(game, false, true)
  nextNetwork(game)
  const before = game.snapshot()
  for (const id of [FIRST, SECOND]) expect(before.automationRules!.filter(r => r.storeId === id)).toHaveLength(10)
  expect(new Set(before.automationRules!.map(r => r.id)).size).toBe(20)
  expect(game.command('enable_second', { name: 'enable_automation_rule', storeId: SECOND,
    expectedRevision: before.revision, settings: { ...milkRule.settings, supplierId: 'city_warehouse',
      initialTarget: 30, cashReserve: 375000 } }).status).toBe('accepted')
  expect(feedback(game.delta(before.lastEventSequence).entries)).toMatchObject([{ type: 'decision',
    storeId: SECOND, evaluation: { result: 'cash', orderCost: 180000, availableCash: 125000, missingCash: 55000 } }])
  expect(game.snapshot()).toMatchObject({ cashBalance: before.cashBalance, second: { cashBalance: 500000 } })
  const sequence = game.snapshot().lastEventSequence
  expect(game.command('fund', transfer(game, 55000)).status).toBe('accepted')
  const after = game.snapshot()
  expect(after).toMatchObject({ cashBalance: before.cashBalance - 55000, stock: before.stock, second: { cashBalance: 375000 } })
  expect(after.second!.stock.find(item => item.id === 'milk')!.quantity).toBe(30)
  expect(after.automationRules!.filter(r => r.storeId === FIRST)).toEqual(before.automationRules!.filter(r => r.storeId === FIRST))
  expect(feedback(game.delta(sequence).entries)).toMatchObject([
    { type: 'decision', storeId: SECOND, evaluation: { result: 'order' } }, { type: 'delivery', storeId: SECOND },
  ])
})

it('19.6. П125, П254. Помощь приостанавливает только включённые правила, возврат к ним требует решения игрока', () => {
  const settings = { ...milkRule.settings, cashReserve: 5000000 }
  const game = depletedNetwork(g => {
    for (const storeId of [FIRST, SECOND]) {
      expect(g.command('milk_' + storeId, { name: 'enable_automation_rule', storeId, settings,
        expectedRevision: g.snapshot().revision }).status).toBe('accepted')
      expect(g.command('tea_' + storeId, { ...milkRule, storeId,
        settings: { ...settings, productId: 'tea' } }).status).toBe('accepted')
    }
  })
  const sequence = game.snapshot().lastEventSequence
  expect(game.command('aid', { name: 'accept_consignment', storeId: FIRST }).status).toBe('accepted')
  expect(game.delta(sequence).entries.slice(0, 3)).toMatchObject([
    { type: 'rule_saved', storeId: FIRST }, { type: 'rule_saved', storeId: SECOND }, { type: 'consignment_received' },
  ])
  const recovering = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
  const aid = recovering.snapshot()
  for (const rule of aid.automationRules!) {
    expect(rule.enabled).toBe(false)
    expect(rule.pausedByRecovery).toBe(rule.productId === 'milk' ? aid.recovery!.id : undefined)
    expect(rule.retryAvailableCash).toBeUndefined()
  }
  const sold: [ProductId, number][] = [
    ['cheese', 12], ['tea', 11], ['eggs', 16], ['milk', 27], ['juice', 15], ['chocolate', 4],
  ]
  nextNetwork(recovering, sold.map(([id, n]) => visit('aid_' + id, [[id, n]])))
  expect(recovering.command('resume_second', { name: 'enable_automation_rule', storeId: SECOND,
    settings, expectedRevision: recovering.snapshot().revision }).status).toBe('accepted')
  tradeDay(recovering)
  const partial = recovering.snapshot()
  expect(partial.recovery!.items.reduce((sum, item) => sum + item.quantity, 0)).toBe(95)
  const loaded = restoreKiosk(recovering.progress(), { history: recovering.delta(0).entries, commands: [] })
  expect(loaded.snapshot()).toEqual(partial)
  expect(loaded.reconciliation().ok).toBe(true)
  expect(loaded.delta(sequence).entries.filter(e => e.type === 'supplier_payment')).toHaveLength(sold.length)
  expect(loaded.delta(sequence).entries.find(e => e.type === 'day_closed')).toMatchObject({ recoveryDay: true })
  expect(loaded.command('return', { name: 'return_consignment' }).status).toBe('accepted')
  expect(loaded.snapshot()).toMatchObject({ recovery: null, cashBalance: 300000, second: { cashBalance: 0 } })
  nextNetwork(loaded)
  const before = loaded.snapshot()
  expect(before.automationRules!.filter(r => r.enabled)).toMatchObject([{ storeId: SECOND, productId: 'milk' }])
  expect(before.automationRules!.filter(r => r.pausedByRecovery)).toMatchObject([{ storeId: FIRST, productId: 'milk' }])
  expect(loaded.command('resume_first', { name: 'enable_automation_rule', storeId: FIRST,
    settings: { ...settings, cashReserve: 0 }, expectedRevision: before.revision }).status).toBe('accepted')
  expect(loaded.snapshot().cashBalance).toBe(30000)
  expect(loaded.snapshot().automationRules!.some(r => r.pausedByRecovery)).toBe(false)
})

it('П68. На воду нужны доступные в одной кассе 20 ₽ с учётом долгов и поставок', () => {
  const point = { cashBalance: 1000, maintenanceDebt: 0, purchasedToday: false, stock: [] }
  const both = { ...point, second: { ...point, activationDay: 2 }, day: 2, phase: 'morning', recovery: null }
  expect(purchaseFunding(both, 2000).transfer).toEqual({ reverse: false, amount: 1000 })
  expect(businessStopped(both, 2000)).toBe(false)
  both.maintenanceDebt = 1
  expect(purchaseFunding(both, 2000).transfer).toEqual({ reverse: true, amount: 1000 })
  both.second.maintenanceDebt = 1
  expect(purchaseFunding(both, 2000)).toEqual({ transfer: null, available: 1000 })
  expect(businessStopped(both, 2000)).toBe(true)
  expect(businessStopped(both, 2000, true)).toBe(false)
  expect(businessStopped({ ...both, cashBalance: 2000 }, 2000)).toBe(false)
})

it('П119. Восстановление магазина с долгом и продажей 100 единиц', () => {
  const game = store([])
  // После перехода 5 500 ₽. На восьмой вечер останется долг 100 ₽.
  for (let d = 3; d <= 10; d++) {
    if (d !== 3) nextNetwork(game)
    tradeDay(game)
  }
  expect(game.snapshot()).toMatchObject({ bankrupt: true, maintenanceDebt: 10000 })
  game.command('aid', { name: 'accept_consignment' })
  const items = game.snapshot().recovery!.items
  expect(items.map(i => i.quantity)).toEqual([11, 16, 12, 9, 15, 9, 8, 8, 6, 6])
  nextNetwork(game, items.map(i => visit('aid_' + i.productId, [[i.productId, i.quantity]])))
  tradeDay(game)
  expect(game.period(11, 11)).toMatchObject({ revenue: 808500, supplierPayments: 544500,
    costOfGoodsSold: 544500, grossProfit: 264000, paid: 10000, accrued: 0, verified: true })
  expect(game.snapshot()).toMatchObject({ cashBalance: 254000, recovery: null, dailyMaintenance: 70000 })
  expect(game.snapshot().stock.find(i => i.id === 'water')?.retailPrice).toBe(3400)
  for (let days = 1; days <= 3; days++) {
    nextNetwork(game)
    tradeDay(game)
    expect(game.snapshot().regularDays).toBe(days)
  }
})

it('П69, П71–П73. Получатель второй, цена и выплата только в его кассе, возврат после перезапуска', () => {
  const game = depletedNetwork()
  expect(game.command('missing', { name: 'accept_consignment' }).status).toBe('refused')
  const take = { name: 'accept_consignment', storeId: SECOND } as const
  const received = game.command('help', take)
  expect(received.status).toBe('accepted')
  expect(game.command('help', take)).toEqual(received)
  expect(game.command('repeat', { ...take, storeId: FIRST }).status).toBe('refused')
  expect(game.snapshot().recovery!.items.map(i => i.quantity)).toEqual([19, 29, 21, 15, 27, 16, 15, 15, 11, 12])
  nextNetwork(game)
  function price(storeId: string, price: number) {
    return game.command('milk_' + storeId + price, { name: 'set_consignment_price', storeId, productId: 'milk', price })
  }
  expect(price(FIRST, 8100).status).toBe('refused')
  expect(price(SECOND, 8099).status).toBe('refused')
  expect(price(SECOND, 8100).status).toBe('accepted')
  expect(price(SECOND, 9900).status).toBe('accepted')
  expect(price(SECOND, 9901).status).toBe('refused')
  tradeDay(game)
  const copy = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
  expect(copy.snapshot()).toMatchObject({ accrued: 0, recovery: { grace: 1, storeId: SECOND } })
  nextNetwork(copy)
  tradeDay(copy)
  expect(copy.snapshot()).toMatchObject({ accrued: 0, recovery: { grace: 0, idleDays: 2 } })
  nextNetwork(copy, [visit('none', [['milk', 1]]), { ...visit('sold', [['milk', 1]]), storeId: SECOND }])
  tradeDay(copy)
  expect(copy.period(23, 23)).toMatchObject({ verified: true, accrued: 140000, stores: [
    { revenue: 0, supplierPayments: 0, debt: 70000 }, { revenue: 9900, supplierPayments: 6000, debt: 66100 },
  ] })
  expect(copy.command('back', { name: 'return_consignment' }).status).toBe('accepted')
  const returned = copy.dayEntries(23).find(e => e.type === 'consignment_returned')
  if (returned?.type !== 'consignment_returned') throw new Error('Нет документа возврата')
  expect(returned.storeId).toBe(SECOND)
  expect(returned.items.reduce((sum, i) => sum + i.quantity, 0)).toBe(179)
  expect(copy.command('too_soon', take).status).toBe('refused')
  expect(copy.command('wait', { name: 'wait_for_morning' }, {
    plan: [], random: [], offers: firstDayOffers(copy.snapshot().stock),
  }).status).toBe('accepted')
  expect(copy.command('help_again', { ...take, storeId: FIRST }).status).toBe('accepted')
  expect(copy.snapshot()).toMatchObject({ day: 24, recovery: { storeId: FIRST, grace: 0 }, personalBalance: 100000 })
  expect(copy.reconciliation().ok).toBe(true)
})

it('П123. Граница до копейки, общий капитал без требования равных касс и отдельное условие долга', () => {
  for (const [stage, target] of [['store', 150000], ['network', 300000]] as const) {
    expect(recoveryReady(stage, target - 1, target - 1, 0, false)).toBe(false)
    expect(recoveryReady(stage, target, target, 0, false)).toBe(true)
    expect(recoveryReady(stage, target, target + 1, 1, false)).toBe(false)
  }
})

it.each([2, 3])('П123–П124. Повторное банкротство сети через %i самостоятельных дня', days => {
  const game = depletedNetwork()
  expect(game.command('aid', { name: 'accept_consignment', storeId: FIRST }).status).toBe('accepted')
  // Прибыль от части партии ровно 3 000 ₽. Во второй точке нет ни товара, ни денег.
  const sold: [ProductId, number][] = [
    ['cheese', 12], ['tea', 11], ['eggs', 16], ['milk', 27], ['juice', 15], ['chocolate', 4],
  ]
  nextNetwork(game, sold.map(([id, n]) => visit('aid_' + id, [[id, n]])))
  tradeDay(game)
  expect(game.command('return', { name: 'return_consignment' }).status).toBe('accepted')
  expect(game.snapshot()).toMatchObject({ cashBalance: 300000, recovery: null, regularDays: 0,
    second: { cashBalance: 0, maintenanceDebt: 0 }, netAssets: 300000 })
  expect(game.command('share', transfer(game, 150000)).status).toBe('accepted')

  // Для раннего банкротства обе точки продают воду с подтверждённым убытком 200 ₽ каждая.
  const stores = [FIRST, SECOND]
  nextNetwork(game, days === 2 ? stores.map(storeId => ({
    ...visit('loss_' + storeId, [['water', 50]]), storeId,
  })) : [])
  if (days === 2) for (const storeId of stores) {
    expect(game.command('buy_' + storeId, { name: 'purchase_products', storeId, items: [
      { productId: 'water', supplierId: 'city_warehouse', quantity: 50, expectedUnitPrice: 2000 },
    ] }).status).toBe('accepted')
    expect(game.command('price_' + storeId, { name: 'set_retail_price', storeId, productId: 'water',
      price: 1600, confirmLoss: true }).status).toBe('accepted')
  }
  tradeDay(game)
  nextNetwork(game)
  tradeDay(game)
  const copy = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
  const day = copy.snapshot().day
  expect(copy.period(day, day)).toMatchObject({ verified: true, accrued: 140000 })
  expect(copy.period(day, day).verified).toBe(true)
  expect(copy.snapshot()).toMatchObject({ regularDays: 2, bankrupt: days === 2 })
  if (days === 3) {
    nextNetwork(copy)
    tradeDay(copy)
  }
  expect(copy.snapshot()).toMatchObject({ regularDays: days, bankrupt: true })
  expect(copy.command('again', { name: 'accept_consignment', storeId: SECOND }).status).toBe('accepted')
  expect(copy.snapshot().recovery).toMatchObject({ storeId: SECOND, grace: days === 3 ? 2 : 0 })
  expect(copy.reconciliation().ok).toBe(true)
})

it('П121–П122. При одинаковых продажах третий день меняет долг и результат восстановления', () => {
  const initial = depletedNetwork().progress().day
  // Контрольное начальное состояние для сравнения двух сроков погашения долга.
  initial.maintenanceDebt = kopecks(70000)
  initial.second!.maintenanceDebt = kopecks(70000)
  function scenario(days: number) {
    let tx = new Transaction(initial, 'help')
    execute(tx, { name: 'accept_consignment', storeId: FIRST })
    const reserve: Partial<Record<ProductId, number>> = { water: 19, yogurt: 15, cheese: 12, tea: 1, milk: 2 }
    for (let d = 1; d <= days; d++) {
      tx = new Transaction(tx.day, 'morning_' + d)
      execute(tx, { name: 'next_morning' }, { plan: [], random: [], offers: firstDayOffers(tx.day.stock) })
      execute(tx, { name: 'start_trading' })
      if (d === 1 || d === days) {
        for (const i of tx.day.recovery!.items) {
          const n = i.quantity - (d === 1 ? reserve[i.productId] ?? 0 : 0)
          if (n) checkout(tx, visit('sale_' + d + i.productId, [[i.productId, n]]))
        }
      }
      execute(tx, { name: 'finish_trading' })
      if (d === 1) {
        tx = new Transaction(tx.day, 'share')
        execute(tx, { name: 'transfer_money', fromStoreId: FIRST, toStoreId: SECOND,
          amount: 100000, expectedRevision: tx.day.revision - 1 })
        expect(snapshot(tx.day)).toMatchObject({ cashBalance: 180000, netAssets: 210000,
          second: { cashBalance: 100000, maintenanceDebt: 70000 } })
      }
    }
    return snapshot(tx.day)
  }
  expect(scenario(2)).toMatchObject({ recovery: null, cashBalance: 308500, netAssets: 338500,
    second: { cashBalance: 30000, maintenanceDebt: 0 } })
  expect(scenario(3)).toMatchObject({ recovery: { grace: 0 }, accrued: 140000, cashBalance: 238500,
    netAssets: 198500, second: { cashBalance: 0, maintenanceDebt: 40000 } })
})

it('П65–П66, П117–П118. Границы, долг, повторное подтверждение и вечер без продаж', () => {
  const game = openNetwork(networkEvening())
  expect(game.command('early', transfer(game, 1)).reason).toBe('wrong_phase')
  nextNetwork(game)
  const first = transfer(game, 1)
  const paid = game.command('cent', first)
  expect(paid.operationIds).toHaveLength(2)
  expect(game.command('cent', first)).toEqual(paid)
  expect(game.command('stale_transfer', first).reason).toBe('stale_transfer')
  expect(game.command('same', { ...transfer(game, 1), toStoreId: FIRST }).reason).toBe('wrong_store')
  expect(game.command('zero', transfer(game, 0)).reason).toBe('invalid_amount')
  expect(game.command('extra', transfer(game, 1000000)).reason).toBe('insufficient_cash')
  expect(game.snapshot()).toMatchObject({ cashBalance: 999999, second: { cashBalance: 500001 } })
  expect(game.command('all', transfer(game, 500001, true)).status).toBe('accepted')
  game.command('start_both', { name: 'start_trading' })
  expect(game.command('daytime', transfer(game, 1)).reason).toBe('wrong_phase')
  game.command('close_both', { name: 'finish_trading' })
  expect(game.snapshot()).toMatchObject({ bankrupt: false, withdrawalLimit: 0, cashBalance: 1430000,
    second: { cashBalance: 0, maintenanceDebt: 70000 } })
  expect(game.command('help', transfer(game, 200000)).status).toBe('accepted')
  expect(game.command('blocked', transfer(game, 1, true)).reason).toBe('outstanding_debt')
  for (const storeId of [FIRST, SECOND]) {
    expect(game.command('out_' + storeId, { name: 'withdraw_money', amount: 1, storeId }).reason).toBe('outstanding_debt')
  }
  expect(game.period(1, 9).stores![1]).toMatchObject({ days: 0, closingCash: 0 })
  expect(game.period(10, 10).stores![1]).toMatchObject({ days: 0, incoming: 500000, closingCash: 500000 })
  expect(game.period(1, 11).stores!.map(r => r.days)).toEqual([11, 1])
  const report = game.period(11, 11)
  expect(report.stores![1]).toMatchObject({ days: 1, opened: 11, receipts: 0, operatingProfit: -70000,
    closingCash: 200000, debt: 70000 })
  expect(game.period(11, 11)).toEqual(report)
  nextNetwork(game)
  game.command('buy_second', { name: 'purchase_products', storeId: SECOND,
    items: [{ productId: 'water', supplierId: 'city_warehouse', quantity: 1, expectedUnitPrice: 2000 }] })
  expect(game.command('after_buy', transfer(game, 1)).reason).toBe('wrong_phase')
  game.command('again', { name: 'start_trading' })
  game.command('repay', { name: 'finish_trading' })
  expect(game.snapshot().second).toMatchObject({ maintenanceDebt: 0, cashBalance: 58000 })
  const balance = game.snapshot().second!.cashBalance
  expect(game.command('evening_all', transfer(game, balance, true)).status).toBe('accepted')
  expect(game.snapshot().second!.cashBalance).toBe(0)
  expect(game.reconciliation().ok).toBe(true)
})

function fundedNetwork() {
  const game = networkEvening()
  for (const day of [11, 12, 13]) {
    nextNetwork(game, withRoutes(Array.from({ length: 100 }, (_, i) => ({
      ...visit('gain_' + day + '_' + i, [['water', 2]]), serviceTimeMs: 6000 + i * 1000,
    }))))
    game.command('gain_buy_' + day, { name: 'purchase_products', items: [{ productId: 'water',
      quantity: day === 13 ? 105 : 200, expectedUnitPrice: 2000, supplierId: 'city_warehouse' }] })
    game.command('gain_open_' + day, { name: 'start_trading' })
    game.command('gain_close_' + day, { name: 'finish_trading' })
  }
  game.command('expand_day13', { name: 'open_second_store', expectedRevision: game.snapshot().revision,
    amount: 800000, copyPrices: false })
  expect(game.snapshot()).toMatchObject({ cashBalance: 1500000, second: { cashBalance: 800000 } })
  return game
}

it('П57. Кассы 15 000 и 8 000, выручка 20 000, прибыль 5 600 и рентабельность 28%', () => {
  const game = fundedNetwork()
  const line = (second: boolean) => withRoutes(Array.from({ length: 100 }, (_, i) => ({
    ...visit((second ? 'b_' : 'a_') + i, second ? [['juice', 1]] : [['bread', 1], ['cookies', 1]]),
    ...(second ? { storeId: SECOND } : {}), serviceTimeMs: 6000 + i * 1000,
  })))
  nextNetwork(game, [...line(false), ...line(true)].sort((a, b) => a.serviceTimeMs - b.serviceTimeMs))
  game.command('transfer3000', transfer(game, 300000))
  expect(game.snapshot()).toMatchObject({ cashBalance: 1200000, second: { cashBalance: 1100000 } })
  for (const [productId, storeId] of [['cookies', FIRST], ['juice', SECOND]] as const) {
    game.command('price_' + storeId, { name: 'set_retail_price', productId, storeId, price: 8000 })
  }
  game.command('stock1', { name: 'purchase_products', items: [
    { productId: 'bread', quantity: 100, supplierId: 'city_warehouse', expectedUnitPrice: 3000 },
    { productId: 'cookies', quantity: 100, supplierId: 'city_warehouse', expectedUnitPrice: 4500 }] })
  game.command('stock2', { name: 'purchase_products', storeId: SECOND, items: [
    { productId: 'juice', quantity: 100, supplierId: 'city_warehouse', expectedUnitPrice: 5500 }] })
  game.command('open14', { name: 'start_trading' })
  game.command('close14', { name: 'finish_trading' })
  const r = game.period(14, 14)
  expect(r).toMatchObject({ revenue: 2000000, operatingProfit: 560000, verified: true,
    stores: [{ revenue: 1200000, operatingProfit: 380000 }, { revenue: 800000, operatingProfit: 180000 }] })
  expect(r.operatingProfit * 100 / r.revenue).toBe(28)
})

it('П65. После подтверждённого вывода из первой кассы лимит второй падает до 3 000 ₽', () => {
  const state = { ...networkEvening().snapshot(), second: { cashBalance: 400000, maintenanceDebt: 0 },
    priorProfit: kopecks(4000000), personalBalance: kopecks(500000), cashBalance: kopecks(700000),
    revenue: kopecks(0), costOfGoodsSold: kopecks(0), accrued: kopecks(0) }
  expect(financials(state).withdrawalLimit).toBe(1000000)
  expect(() => withdraw(state, 700000, false, 2000, true)).toThrow()
  const out = withdraw(state, 700000, true, 2000, true)
  expect(financials({ ...state, cashBalance: kopecks(0), personalBalance: out.personalAfter }).withdrawalLimit).toBe(300000)
  expect(state.second.cashBalance).toBe(400000)
})

it('П116, П283, П306. Сравнение за день, двусторонняя связь перевода и вечерний вывод', () => {
  const game = fundedNetwork()
  const line = (second: boolean) => withRoutes(Array.from({ length: second ? 140 : 100 }, (_, i) => ({
    ...visit((second ? 'b_' : 'a_') + i, second ? [['cheese', 1]] : [['milk', 1], ['yogurt', 1]]),
    ...(second ? { storeId: SECOND } : {}), serviceTimeMs: 6000 + i * 800,
  })))
  nextNetwork(game, [...line(false), ...line(true)].sort((a, b) => a.serviceTimeMs - b.serviceTimeMs))
  const before = game.snapshot()
  game.command('move', transfer(game, 300000))
  expect(game.snapshot()).toMatchObject({ cashBalance: 1200000, second: { cashBalance: 1100000 },
    withdrawalLimit: before.withdrawalLimit, personalBalance: before.personalBalance, netAssets: before.netAssets })
  game.command('stock1', { name: 'purchase_products', items: [
    { productId: 'milk', quantity: 70, supplierId: 'city_warehouse', expectedUnitPrice: 6000 },
    { productId: 'yogurt', quantity: 70, supplierId: 'city_warehouse', expectedUnitPrice: 4000 }] })
  game.command('cheese2', { name: 'set_retail_price', productId: 'cheese', price: 16000, storeId: SECOND })
  game.command('stock2', { name: 'purchase_products', storeId: SECOND, items: [
    { productId: 'cheese', quantity: 70, supplierId: 'city_warehouse', expectedUnitPrice: 12000 }] })
  game.command('open14', { name: 'start_trading' })
  game.command('close14', { name: 'finish_trading' })
  const report = game.period(14, 14)
  expect(report).toMatchObject({ visitors: 240, receipts: 140, revenue: 2170000, operatingProfit: 490000,
    stores: [{ visitors: 100, receipts: 70, operatingProfit: 280000 }, { visitors: 140, receipts: 70, operatingProfit: 210000 }] })
  expect(report.revenue / report.receipts).toBe(15500)
  expect(Math.round(10000 * report.receipts / report.visitors)).toBe(5833)
  const result = game.command('move2', transfer(game, 200000))
  game.command('personal', { name: 'withdraw_money', amount: 50000 })
  const entries = game.delta(0).entries
  for (const id of result.operationIds) {
    const card = journalCard(entries, id, entries.length)!
    expect(card.group.map(row => row.delta)).toEqual([-200000, 200000])
    expect(card.facts).toContainEqual(['Сумма', '2\u00a0000 ₽'])
  }
  const filter = { start: 14, end: 14, through: entries.length, view: 'transfers' as const,
    sources: [], types: [], products: [], kind: 'any' as const, text: '' }
  expect(journalTotals(entries, filter, entries.length + 1).totals).toMatchObject({ incoming: 0, outgoing: 0 })
  const second = { ...filter, storeId: SECOND }
  const last = journalTotals(entries, second, entries.length + 1)
  expect(last.totals.incoming).toBe(200000)
  expect(journalTotals(entries, second, last.next!).totals.incoming).toBe(300000)
  const end = game.period(14, 14)
  expect(end.closing.cash).toBe(report.closing.cash - 50000)
  expect(end.operatingProfit).toBe(report.operatingProfit)
  expect(end.stores![0].closingCash).toBe(report.stores![0].closingCash - 250000)
  expect(end.stores![1].closingCash).toBe(report.stores![1].closingCash + 200000)
  expect(end.withdrawn).toBe(50000)
  expect(end.verified).toBe(true)
  const broken = structuredClone(entries)
  const incoming = broken.find(e => e.id === result.operationIds[1])!
  if (incoming.type === 'transfer_in') incoming.transferId += '_wrong'
  expect(audit(game.progress().day, broken, filter).status).toBe('mismatch')
})




it('Р5. Общее правило двух магазинов проверяет обе кассы раздельно и не включает новые товары заранее', () => {
  const game = openNetwork(networkEvening())
  nextNetwork(game)
  const before = game.snapshot()
  const products = before.stock.map(i => i.id)
  const change = game.command('all_stores', { name: 'edit_automation_rules', expectedRevision: before.revision,
    edit: { action: 'save', scope: 'common', stores: [SECOND, FIRST], products,
      patch: { threshold: 4, initialTarget: 12, cashReserve: 100000 } } })
  expect(change.status).toBe('accepted')
  expect(change.operationIds).toHaveLength(0)
  const saved = game.snapshot()
  expect(saved.automationRules).toHaveLength(20)
  expect(saved.ruleDefaults?.network).toMatchObject({ threshold: 4, initialTarget: 12 })
  const enable = game.command('both', { name: 'edit_automation_rules', expectedRevision: saved.revision,
    edit: { action: 'enable', scope: 'common', stores: [SECOND, FIRST], products: ['bread'], patch: {} } })
  expect(enable.operationIds).toHaveLength(2)
  expect(game.snapshot().cashBalance).toBe(before.cashBalance - 36000)
  expect(game.snapshot().second?.cashBalance).toBe(before.second!.cashBalance - 36000)
  expect(game.reconciliation().ok).toBe(true)
})

it('Р10. Независимые проверки на единицу ниже, ровно на пороге и выше, включая повтор', () => {
  for (const delta of [-1, 0, 1]) {
    const boundaries = [
      // Уровень, число чеков, прибыль в копейках, работающие магазины.
      [2, 1 + delta, 0, 0], [3, 50 + delta, 0, 0],
      [4, 100 + delta, 500000, 0], [4, 100, 500000 + delta, 0],
      [6, 100, 1500000 + delta, 1], [7, 100, 3000000 + delta, 1],
      [9, 100, 10000000 + delta, 2], [10, 100, 25000000 + delta, 3],
      [11, 100, 50000000 + delta, 4], [12, 100, 100000000 + delta, 5],
    ] as const
    for (const [level, receipts, profit, count] of boundaries) {
      const levels = { earnedOn: Array<number>(level - 1).fill(1) }
      advance(levels, 2, receipts, profit, count >= 1, count >= 2, count)
      expect(levels.earnedOn).toHaveLength(delta < 0 ? level - 1 : level)
      const awarded = structuredClone(levels)
      advance(levels, 3, receipts, profit, count >= 1, count >= 2, count)
      expect(levels).toEqual(awarded)
    }
  }
})

it('Р7. Пороги по закрытым дням, последовательность, никаких выплат при повторе', () => {
  const levels = { earnedOn: [1] }
  advance(levels, 1, 49, 500000)
  expect(levels.earnedOn).toEqual([1, 1])
  advance(levels, 2, 99, 500000)
  advance(levels, 2, 100)
  advance(levels, 2, 100, 499999)
  expect(levels.earnedOn).toEqual([1, 1, 2])
  advance(levels, 3, 100, 500000)
  advance(levels, 4, 100, 1499999, true)
  expect(levels.earnedOn).toEqual([1, 1, 2, 3, 4])
  advance(levels, 5, 100, 1500000)
  advance(levels, 6, 100, 2999999)
  expect(levels).toEqual({ earnedOn: [1, 1, 2, 3, 4, 5], discountFrom: 6 })
  advance(levels, 7, 100, 3000000)
  advance(levels, 8, 100, -1, true, true)
  advance(levels, 9, 100, 4000000, true, true)
  expect(levels).toEqual({ earnedOn: [1, 1, 2, 3, 4, 5, 7, 8], discountFrom: 6 })
})

it('Р7. Симуляция засчитывает один частичный чек с двумя позициями и пропускает отказ', async () => {
  const game = createKiosk('bronze', [visit('partial', [['water', 2], ['milk', 1]]),
    { ...visit('none', [['water', 2]]), serviceTimeMs: 12000 }])
  game.command('stock', { name: 'purchase_products', items: [
    { productId: 'water', supplierId: 'city_warehouse', quantity: 1, expectedUnitPrice: 2000 },
    { productId: 'milk', supplierId: 'city_warehouse', quantity: 1, expectedUnitPrice: 6000 },
  ] })
  expect(game.snapshot().earnedOn).toEqual([1])
  await simulatePeriod(game, 'go', { name: 'start_simulation', days: 1, confirmed: true,
    expectedRevision: game.snapshot().revision }, async () => {}, () => { throw Error('Лишнее утро') })
  expect(game.snapshot()).toMatchObject({ paidReceiptCount: 1, earnedOn: [1, 1], achievements: [] })
  expect(game.dayEntries(1).filter(e => e.type === 'sale')).toMatchObject([{ items: [{}, {}] }])
  expect(game.reconciliation().ok).toBe(true)
})

it('Р7. Право на сеть переживает убыток, старое сохранение, оплату и повторную загрузку', () => {
  const game = networkEvening()
  expect(game.snapshot().earnedOn).toEqual([1, 1, 1, 2, 3, 5, 10])
  game.command('loss', { name: 'next_morning' }, { offers: firstDayOffers(game.snapshot().stock), plan: [], random: [] })
  tradeDay(game)
  const before = game.snapshot()
  expect(before.upgrade.profit).toBe(2930000)
  const old = game.progress()
  Reflect.deleteProperty(old.day, 'earnedOn')
  Reflect.deleteProperty(old.day, 'discountFrom')
  const restored = restoreKiosk(old, { history: game.delta(0).entries, commands: [] })
  expect(restored.snapshot()).toEqual({ ...before, discountFrom: 12 })
  openNetwork(restored)
  expect(restored.snapshot().earnedOn).toEqual(before.earnedOn)
  const copy = restoreKiosk(restored.progress(), { history: restored.delta(0).entries, commands: [] })
  nextNetwork(copy)
  expect(copy.snapshot()).toMatchObject({ earnedOn: [...before.earnedOn, 12], invested: 2500000 })
  expect(copy.reconciliation().ok).toBe(true)
})

it('Р7. Склад, опт, округление и одинаковая цена в предложении, ручной и автоматической поставках', () => {
  const game = networkEvening()
  const stock = game.snapshot().stock
  const offers = firstDayOffers(stock, () => 1500, true)
  expect(offers.slice(0, 2)).toMatchObject([{ discountBps: 300, unitPrice: 1940 }, { discountBps: 1755, unitPrice: 1649 }])
  expect(offers.find(o => o.productId === 'bread' && o.minimumQuantity === 30)?.unitPrice).toBe(2474)
  const random = ['attendance_store_001', 'customers_store_001', 'supplier_offers'].map(streamId => ({
    streamId, version: 'xoshiro128ss-v1', initialSeed: [1,2,3,4], currentState: [5,6,7,8],
  }))
  const morning = prepareMorning({ ...game.progress(), savedAt: new Date().toISOString(), random })
  expect(morning.offers.every(o => [300, 785, 1270, 1755].includes(o.discountBps))).toBe(true)
  game.command('bonus', { name: 'next_morning' }, morning)
  validateSave({ ...game.progress(), savedAt: new Date().toISOString(), random: morning.random })
  const milk = morning.offers.find(o => o.productId === 'milk' && o.minimumQuantity === 30)!
  const cash = game.snapshot().cashBalance
  game.command('water', { name: 'purchase_products', items: [
    { productId: 'water', supplierId: 'city_warehouse', quantity: 1, expectedUnitPrice: 1940 },
  ] })
  game.command('milk', { ...milkRule, name: 'enable_automation_rule', expectedRevision: game.snapshot().revision })
  expect(game.snapshot().cashBalance).toBe(cash - 1940 - 50 * milk.unitPrice)
  expect(game.reconciliation().ok).toBe(true)
})

it('Р7. Сто чеков и 5 000 ₽ до расчётов не дают уровень 4 при прибыли 4 750 ₽ после содержания', () => {
  const plan = Array.from({ length: 100 }, (_, i) => ({
    ...visit('bread_' + i, [['bread', 2]]), serviceTimeMs: 1000 * (i + 1),
  }))
  const game = createKiosk('close_threshold', plan)
  game.command('price', { name: 'set_retail_price', productId: 'bread', price: 5500 })
  game.command('stock', { name: 'purchase_products', items: [{ productId: 'bread',
    supplierId: 'city_warehouse', quantity: 200, expectedUnitPrice: 3000 }] })
  game.command('open', { name: 'start_trading' })
  for (let i = 0; i < plan.length; i++) game.serveNext()
  expect(game.snapshot()).toMatchObject({ paidReceiptCount: 100, earnedOn: [1, 1, 1],
    upgrade: { profit: 500000, eligible: false } })
  game.command('close', { name: 'finish_trading' })
  expect(game.snapshot()).toMatchObject({ earnedOn: [1, 1, 1], upgrade: { profit: 475000, eligible: false } })
})

it('Р7. У старой действующей сети утро и документы сохраняются, следующий день симуляции получает скидку', async () => {
  const game = openNetwork(networkEvening(), true)
  nextNetwork(game)
  const prior = game.snapshot()
  const old = game.progress()
  Reflect.deleteProperty(old.day, 'earnedOn')
  Reflect.deleteProperty(old.day, 'discountFrom')
  const history = game.delta(0).entries
  const restored = restoreKiosk(old, { history, commands: [] })
  expect(restored.snapshot()).toEqual({ ...prior, discountFrom: 12 })
  expect(restored.delta(0).entries).toEqual(history)
  const random = ['attendance_store_001', 'customers_store_001', 'supplier_offers',
    'attendance_store_002', 'customers_store_002'].map(streamId => ({
    streamId, version: 'xoshiro128ss-v1', initialSeed: [1,2,3,4], currentState: [5,6,7,8],
  }))
  const result = await simulatePeriod(restored, 'two_days', { name: 'start_simulation', days: 2,
    expectedRevision: prior.revision, confirmed: true }, async () => {},
  () => prepareMorning({ ...restored.progress(), savedAt: new Date().toISOString(), random }))
  expect(result.simulation?.completedDays).toBe(2)
  const state = restored.snapshot()
  expect(state.earnedOn).toEqual(prior.earnedOn)
  expect(state.offers.find(o => o.productId === 'water' && o.minimumQuantity === 1)?.unitPrice).toBe(1940)
  expect(state.invested).toBe(prior.invested)
  expect(restored.reconciliation().ok).toBe(true)
})

it('Р8. Каждая граница открытия и победа требуют нужного числа работающих магазинов', () => {
  for (const step of expansions) {
    const levels = { earnedOn: Array<number>(step.level - 1).fill(1) }
    advance(levels, 2, 1000, step.profit - 1, true, true, step.count - 1)
    advance(levels, 2, 1000, step.profit, true, true, step.count - 2)
    expect(levels.earnedOn).toHaveLength(step.level - 1)
    advance(levels, 3, 1000, step.profit, true, true, step.count - 1)
    expect(levels.earnedOn).toHaveLength(step.level)
    const minimum = [step.cost + 500000 * step.count, ...Array<number>(step.count - 2).fill(0)]
    expect(distribution(minimum)?.balances).toEqual(Array(step.count).fill(500000))
    minimum[0]!--
    expect(distribution(minimum)).toBeUndefined()
  }
  const levels = { earnedOn: Array<number>(11).fill(1) }
  advance(levels, 2, 1000, 100000000, true, true, 4)
  advance(levels, 3, 1000, 99999999, true, true, 5)
  expect(levels.earnedOn).toHaveLength(11)
  advance(levels, 4, 1000, 100000000, true, true, 5)
  advance(levels, 5, 1200, 102000000, true, true, 5)
  expect(levels).toMatchObject({ victory: { day: 4, receipts: 1000, profit: 100000000 } })
  expect(levels.earnedOn).toHaveLength(12)
})

it('Р8. Ручное распределение, вклады из нескольких касс и единая помощь', () => {
  expect(distribution([3500000, 4000000], [1000000, 500000, 1000000])).toMatchObject({
    payments: [{ index: 1, amount: 3500000 }, { index: 0, amount: 1500000 }],
    transfers: [{ from: 0, to: 2, amount: 1000000 }],
  })
  expect(distribution([3500000, 4000000], [1000001, 499999, 1000000])).toBeUndefined()
  expect(distribution([3500000, 4000000], [1000001, 500000, 1000000])).toBeUndefined()
  for (const count of [3, 4, 5]) {
    expect(starterOrder.reduce((n, [id]) => n + batchQuantity(id, 'network', count), 0)).toBe(90 * count)
    expect(recoveryGoals('network', count)).toEqual({ target: count * 150000, charge: count * 70000 })
    expect(recoveryReady('network', count * 150000, 0, 1, true, count)).toBe(false)
    expect(recoveryReady('network', count * 150000, count * 70000, 0, false, count)).toBe(true)
  }
})

// Ускоренный спрос только в тестовом плане. Все кассы, продажи и вложения проводятся командами.
function richNetwork() {
  const game = openNetwork(networkEvening())
  for (let d = 11; d < 23 && game.snapshot().upgrade.profit < 105000000; d++) {
    const quantity = Math.floor(game.snapshot().cashBalance / 1940)
    const plan = [visit('large_' + d, [['water', quantity]])]
    game.command('next_rich_' + d, { name: 'next_morning' }, { plan, random: [],
      offers: firstDayOffers(game.snapshot().stock, () => 500, true) })
    expect(game.command('bulk_' + d, { name: 'purchase_products', items: [{ productId: 'water',
      quantity, supplierId: 'city_warehouse', expectedUnitPrice: 1940 }] }).status).toBe('accepted')
    tradeDay(game)
    const state = game.snapshot()
    if (state.second!.cashBalance < 100000) game.command('feed_' + d, transfer(game, 300000))
  }
  expect(game.snapshot().earnedOn).toHaveLength(9)
  return game
}

function fiveStores() {
  let game = richNetwork()
  for (const step of expansions) {
    const state = game.snapshot()
    const cash = [state, ...working(state)].map(p => p.cashBalance)
    const plan = distribution(cash)!
    const action = { name: 'expand_network', balances: plan.balances, expectedRevision: state.revision,
      sourceStoreId: SECOND, copyRules: true, copyPrices: true } as const
    const id = 'open_' + step.count
    const result = game.command(id, action)
    expect(result.status).toBe('accepted')
    expect(game.command(id, action)).toEqual(result)
    expect(game.snapshot().earnedOn).toHaveLength(step.level)
    const history = game.delta(0).entries
    game = restoreKiosk(game.progress(), { history, commands: [] })
    expect(game.reconciliation().ok).toBe(true)
    game.command('advance_' + step.count, { name: 'next_morning' }, { plan: [], random: [],
      offers: firstDayOffers(state.stock, () => 1000, true) })
    expect(working(game.snapshot())).toHaveLength(step.count - 1)
    if (step.count < 5) tradeDay(game)
  }
  return game
}

it('Р8. Общая партия в магазин № 5 и два дня льготы на всю сеть', () => {
  const game = fiveStores()
  tradeDay(game)
  for (const storeId of STORE_IDS) {
    const state = game.snapshot()
    const cash = [state, ...working(state)].find(p => p.storeId === storeId)!.cashBalance
    const amount = Math.min(state.withdrawalLimit, cash)
    if (amount) expect(game.command('withdraw_' + storeId, { name: 'withdraw_money', storeId,
      amount, confirmRisk: true }).status).toBe('accepted')
  }
  for (let i = 0; i < 20 && !game.snapshot().bankrupt; i++) {
    nextNetwork(game)
    tradeDay(game)
  }
  expect(game.snapshot().bankrupt).toBe(true)
  expect(game.command('help5', { name: 'accept_consignment', storeId: 'store_005' }).status).toBe('accepted')
  const batch = game.snapshot().recovery!
  expect(batch).toMatchObject({ storeId: 'store_005', grace: 2 })
  expect(batch.items.reduce((sum, item) => sum + item.quantity, 0)).toBe(450)
  expect(game.command('help_again', { name: 'accept_consignment', storeId: FIRST }).status).toBe('refused')
  const copy = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
  for (const charge of [0, 0, 350000]) {
    nextNetwork(copy)
    tradeDay(copy)
    expect(copy.snapshot().accrued).toBe(charge)
  }
  expect(copy.reconciliation().ok).toBe(true)
})

it('Р8. Три открытия, восстановление из журнала, 50 правил, переводы, симуляция, сверка и кубок', async () => {
  const game = fiveStores()
  const win = game.snapshot()
  expect(win.earnedOn).toHaveLength(12)
  expect(win.invested).toBe(37500000)
  expect(win.withdrawalLimit).toBe(win.priorProfit - 37500000)
  expect(game.command('cross', { name: 'transfer_money', expectedRevision: win.revision,
    fromStoreId: 'store_004', toStoreId: 'store_005', amount: 12345 }).status).toBe('accepted')
  expect(game.command('rules', { name: 'edit_automation_rules', expectedRevision: game.snapshot().revision,
    edit: { action: 'enable', scope: 'common', stores: [...STORE_IDS], products: win.stock.map(i => i.id),
      patch: { threshold: 1, initialTarget: 2, cashReserve: 0 } } }).status).toBe('accepted')
  expect(game.snapshot().automationRules).toHaveLength(50)
  expect(working(game.snapshot()).every(p => p.stock.every(i => i.quantity === 2))).toBe(true)
  const run = await simulatePeriod(game, 'five', { name: 'start_simulation', days: 1, confirmed: true,
    expectedRevision: game.snapshot().revision }, async () => {}, () => { throw Error('Лишнее утро') })
  expect(run.status).toBe('accepted')
  expect(game.snapshot()).toMatchObject({ victory: win.victory, accrued: 350000 })
  const report = game.period(1, win.day)
  expect(report.stores).toHaveLength(5)
  expect(report.stores!.reduce((n, p) => n + p.closingCash, 0)).toBe(report.closing.cash)
  expect(report.stores!.reduce((n, p) => n + p.operatingProfit, 0)).toBe(report.operatingProfit)
  expect(report.verified).toBe(true)
  expect(game.period(1, win.day - 1).stores).toHaveLength(4)
  expect(game.reconciliation().ok).toBe(true)
})

it('Р9. ТЗ-08. Одинаковая очередь, разные средние, неполные данные и окно трёх дней', () => {
  const request = [visit('one', [['milk', 1]]), visit('two', [['milk', 1]])]
  const slowFirst = { ms: [12, 15], visits: [2, 3] } satisfies WaitStats
  const slowSecond = { ms: [8, 15], visits: [2, 3] } satisfies WaitStats
  const route = (stats: WaitStats) => withRoutes(request, stats).map(v => v.route!.lane)
  expect(route(slowFirst)).toEqual([1, 0])
  expect(route(slowSecond)).toEqual([0, 1])
  expect(route({ ms: [10, 15], visits: [2, 3] })).toEqual([0, 1])
  expect(route({ ms: [5, 0], visits: [1, 0] })).toEqual([0, 1])
  let book: Waiting = {}
  for (const day of [1, 3, 4, 5]) {
    const plan = withRoutes(request, slowFirst)
    plan[0]!.route!.checkout += day
    book = recordDay(book, day, plan)
  }
  expect(book[FIRST]!.days.map(d => d.day)).toEqual([3, 4, 5])
  expect(totals(book[FIRST]!.days)).toEqual({ visits: [3, 3], ms: [0, 12] })
})

it('Р9. История отказов и чеков, загрузка, сброс без пересмотра дня и независимость магазинов', () => {
  const game = openNetwork(networkEvening())
  const plan = [FIRST, SECOND].flatMap(storeId => withRoutes(Array.from({ length: 5 }, (_, i) =>
    ({ ...visit('queue_' + storeId + i, [['water', 1]]), serviceTimeMs: 6000 + i * 1000, storeId }))))
    .sort((a, b) => a.serviceTimeMs - b.serviceTimeMs)
  nextNetwork(game, plan)
  game.command('configured', { ...milkRule, storeId: SECOND })
  game.command('buy_once', { name: 'purchase_products', storeId: SECOND, items: [
    { productId: 'water', supplierId: 'city_warehouse', quantity: 1, expectedUnitPrice: 2000 }] })
  tradeDay(game)
  const day = game.snapshot()
  const samples = day.waiting![SECOND]!.days
  expect(samples).toEqual([{ day: day.day, visits: [3, 2], ms: [4160, 2080] }])
  const entries = game.delta(0).entries
  const row = entries.find(e => e.storeId === SECOND && e.type === 'sale')!
  expect(journalCard(entries, row.id, entries.length)?.facts).toContainEqual(['Очереди № 1 / № 2', '0 / 0'])
  const restored = restoreKiosk(game.progress(), { history: entries, commands: [] })
  const random = ['attendance_store_001','customers_store_001','attendance_store_002','customers_store_002','supplier_offers']
    .map(streamId => ({ streamId, version: 'xoshiro128ss-v1', initialSeed: [1,2,3,4], currentState: [5,6,7,8] }))
  const morning = prepareMorning({ ...restored.progress(), savedAt: new Date().toISOString(), random })
  restored.command('queue_morning', { name: 'next_morning' }, morning)
  const before = restored.snapshot()
  const reset = { name: 'reset_waiting', expectedRevision: before.revision, storeId: SECOND } as const
  const result = restored.command('reset', reset)
  expect(result.status).toBe('accepted')
  expect(restored.command('reset', reset)).toEqual(result)
  const after = restored.snapshot()
  expect(after.waiting![FIRST]).toEqual(before.waiting![FIRST])
  expect(after.waiting![SECOND]).toEqual({ days: [], basis: totals(samples) })
  expect(restored.progress().plan).toEqual(morning.plan)
  expect(after).toEqual({ ...before, waiting: after.waiting, revision: before.revision + 1,
    lastEventSequence: before.lastEventSequence + 1 })
  expect(restored.delta(before.lastEventSequence).entries).toMatchObject([{ type: 'waiting_reset', previous: samples }])
  const copy = restoreKiosk(restored.progress(), { history: restored.delta(0).entries, commands: [] })
  expect(copy.snapshot()).toEqual(after)
  expect(copy.reconciliation().ok).toBe(true)
  expect(copy.command('stale_reset', { ...reset, storeId: FIRST }).status).toBe('refused')
  const validated = { ...copy.progress(), savedAt: new Date().toISOString(), random: morning.random }
  validateSave(validated)
  validated.plan[0]!.route!.choice!.queues[0]++
  expect(() => validateSave(validated)).toThrow(/касс/)
})

it('Р9. Пять магазинов, ×1, ×2, ×5, ×10, завершение, симуляция и пауза после визита дают одинаковый итог', async () => {
  const base = fiveStores()
  tradeDay(base)
  const plan = STORE_IDS.flatMap(storeId => withRoutes(Array.from({ length: 8 }, (_, i) => ({
    ...visit('r9_' + storeId + '_' + i, [['water', 1]]), storeId, serviceTimeMs: 6000 + i * 1000,
  })))).sort((a, b) => a.serviceTimeMs - b.serviceTimeMs)
  nextNetwork(base, plan)
  expect(base.command('enable_all', { name: 'edit_automation_rules', expectedRevision: base.snapshot().revision,
    edit: { action: 'enable', scope: 'common', stores: [...STORE_IDS], products: ['water'],
      patch: { threshold: 1, initialTarget: 2, cashReserve: 0 } } }).status).toBe('accepted')
  const clone = (game = base) => restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
  const start = base.lastEventSequence()
  const result = (game: typeof base) => {
    const { day, waiting, earnedOn, victory, automationRules, supplyCount } = game.snapshot()
    return { day, waiting, earnedOn, victory, automationRules, supplyCount,
      report: game.period(day, day), operations: game.delta(start).entries.map(e => ({
        type: e.type, id: e.id, storeId: e.storeId, cash: 'sequence' in e ? e.cashDelta : 0,
        visit: 'visit' in e ? e.visit : undefined, items: 'items' in e ? e.items : undefined,
      })) }
  }
  const quick = clone()
  tradeDay(quick)
  const expected = result(quick)
  expect(expected.report.visitors).toBe(40)
  expect(expected.report.receipts).toBe(40)
  expect(expected.report.verified).toBe(true)
  for (const speed of [1, 2, 5, 10] as const) {
    const game = clone()
    game.command('go', { name: 'start_trading' })
    game.command('speed', { name: 'set_game_speed', speed })
    const clock = new TradingClock()
    clock.begin(0, speed, 0)
    for (let ms = 1000; ms <= DAY_MS / speed; ms += 1000) await serveUntil(game, clock.at(ms), async () => {})
    game.command('close', { name: 'finish_trading' })
    expect(result(game)).toEqual(expected)
  }
  const game = clone()
  const writes: Delta[] = []
  const save = async (delta: Delta) => { writes.push(delta) }
  const stop = { stopId: '', confirmed(run: SimulationState) {
    if (run.processedVisits === 10) stop.stopId = 'pause_10'
  } }
  const noMorning = () => { throw Error('Лишнее утро') }
  await simulatePeriod(game, 'r9_run', { name: 'start_simulation', days: 1,
    expectedRevision: game.snapshot().revision, confirmed: true }, save, noMorning, stop)
  const pause = writes.at(-1)!.simulation!
  expect(pause).toMatchObject({ status: 'paused', processedVisits: 10, receipts: 10, supplies: 5 })
  expect(simulationReport(game.progress().day, game.delta(0).entries, pause)).toMatchObject({ issues: [], visits: 10 })
  const copy = clone(game)
  await simulatePeriod(copy, 'resume_r9', { name: 'resume_simulation', simulationId: pause.id,
    expectedRevision: pause.revision, mode: 'simulation' }, save, noMorning, undefined, pause)
  const final = simulationReport(copy.progress().day, copy.delta(0).entries, writes.at(-1)!.simulation!)
  expect(final.checks.every(c => c.difference === 0)).toBe(true)
  expect(final.stores.reduce((n, p) => n + p.cash - p.openingCash, 0)).toBe(final.closing.cash - final.opening.cash)
  expect(result(copy)).toEqual(expected)
}, 45000)

it('Р9. Симуляция показывает три награды одного дня и оставляет оплату магазина игроку', async () => {
  const plan = Array.from({ length: 100 }, (_, i) => ({ ...visit('bonus_' + i, [['milk', 1]]),
    serviceTimeMs: 2000 + i * 1000 }))
  const game = createKiosk('levels_period', plan)
  game.command('price', { name: 'set_retail_price', productId: 'milk', price: 12000 })
  game.command('buy', { name: 'purchase_products', items: [{ productId: 'milk', quantity: 100,
    supplierId: 'city_warehouse', expectedUnitPrice: 6000 }] })
  const writes: Delta[] = []
  await simulatePeriod(game, 'several', { name: 'start_simulation', days: 2, confirmed: true,
    expectedRevision: game.snapshot().revision }, async d => { writes.push(d) }, () =>
    ({ offers: firstDayOffers(game.snapshot().stock), plan: [], random: [] }))
  const report = simulationReport(game.progress().day, game.delta(0).entries, writes.at(-1)!.simulation!)
  expect(report.rewards).toEqual([2, 3, 4].map(level => ({ day: 1, level })))
  expect(report.issues).toEqual([])
  expect(game.snapshot()).toMatchObject({ day: 2, isStore: false, invested: 0, upgrade: { eligible: true } })
})

it('Р9. Симуляция останавливается при банкротстве всей сети, сохраняет помощь и паузу правил', async () => {
  const game = fiveStores()
  expect(game.command('before_stop', { name: 'edit_automation_rules', expectedRevision: game.snapshot().revision,
    edit: { action: 'enable', scope: 'common', stores: [...STORE_IDS], products: ['water'],
      patch: { threshold: 1, initialTarget: 2, cashReserve: 1000000000 } } }).status).toBe('accepted')
  tradeDay(game)
  for (const storeId of STORE_IDS) {
    const state = game.snapshot()
    const cash = [state, ...working(state)].find(p => p.storeId === storeId)!.cashBalance
    const amount = Math.min(state.withdrawalLimit, cash)
    if (amount) expect(game.command('withdraw_' + storeId, { name: 'withdraw_money', storeId,
      amount, confirmRisk: true }).status).toBe('accepted')
  }
  expect(game.snapshot().bankrupt).toBe(false)
  const writes: Delta[] = []
  const save = async (delta: Delta) => { writes.push(delta) }
  const morning = () => ({ random: [], offers: firstDayOffers(game.snapshot().stock, () => 500, true),
    plan: STORE_IDS.flatMap(id => withRoutes([{ ...visit(id + '_help_' + game.snapshot().day, [['water', 1]]), storeId: id }])) })
  const result = await simulatePeriod(game, 'bankruptcy', { name: 'start_simulation', days: 30, confirmed: true,
    expectedRevision: game.snapshot().revision }, save, morning)
  expect(result.simulation?.stopReason).toBe('bankrupt')
  expect(result.simulation?.completedDays).toBeLessThan(30)
  expect(simulationReport(game.progress().day, game.delta(0).entries, writes.at(-1)!.simulation!).issues).toEqual([])
  expect(game.command('receive5', { name: 'accept_consignment', storeId: 'store_005' }).status).toBe('accepted')
  const snapshot = game.snapshot()
  expect(snapshot.automationRules!.every(r => !r.enabled && !!r.pausedByRecovery)).toBe(true)
  const stop = { stopId: '', confirmed(run: SimulationState) {
    if (run.processedVisits === 5) stop.stopId = 'pause_help'
  } }
  await simulatePeriod(game, 'help_period', { name: 'start_simulation', days: 2, confirmed: true,
    expectedRevision: snapshot.revision }, save, morning, stop)
  const paused = writes.at(-1)!.simulation!
  const copy = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
  await simulatePeriod(copy, 'help_continue', { name: 'resume_simulation', simulationId: paused.id,
    expectedRevision: paused.revision, mode: 'simulation' }, save, () => ({
    ...morning(), plan: withRoutes([{ ...visit('help_next', [['water', 1]]), storeId: 'store_005' }]),
  }), undefined, paused)
  const report = simulationReport(copy.progress().day, copy.delta(0).entries, writes.at(-1)!.simulation!)
  expect(report).toMatchObject({ issues: [], receipts: 2, accrued: 0, supplierPayments: 4000, supplies: 0 })
  expect(copy.snapshot().recovery?.grace).toBe(0)
  expect(copy.snapshot().automationRules).toEqual(snapshot.automationRules)
  nextNetwork(copy)
  const settings = { ...fixedMilk, productId: 'water' as const, threshold: 1, initialTarget: 2, cashReserve: 0 }
  expect(copy.command('save_paused', { name: 'save_automation_rule', storeId: FIRST, settings }).status).toBe('accepted')
  const before = copy.snapshot()
  expect(before.automationRules!.find(r => r.storeId === FIRST)?.pausedByRecovery).toBe(snapshot.recovery!.id)
  expect(copy.command('resume_first', { name: 'enable_automation_rule', storeId: FIRST, settings,
    expectedRevision: before.revision }).status).toBe('accepted')
  expect(copy.delta(before.lastEventSequence).entries).toMatchObject([{ type: 'rule_saved', evaluation: { result: 'cash' } }])
  expect(copy.snapshot().automationRules!.filter(r => r.pausedByRecovery)).toHaveLength(4)
  expect(copy.reconciliation().ok).toBe(true)
}, 30000)

it('Р9. Собрать остатки из пяти касс можно только с учётом долгов и окна переводов', () => {
  const point = (cashBalance: number, maintenanceDebt = 0) => ({ cashBalance, maintenanceDebt,
    purchasedToday: false, stock: [], activationDay: 1 })
  const day = { ...point(300), day: 9, phase: 'morning', recovery: null, second: point(600, 100),
    others: [point(500, 300), point(500), point(600)] }
  expect(purchaseFunding(day, 2000).available).toBe(2000)
  expect(businessStopped(day, 2000)).toBe(false)
  day.others[2]!.cashBalance--
  expect(businessStopped(day, 2000)).toBe(true)
  day.others[2]!.cashBalance++
  day.others[0]!.purchasedToday = true
  expect(businessStopped(day, 2000)).toBe(true)
  expect(businessStopped({ ...day, phase: 'evening' }, 2000)).toBe(false)
})
