import { expect, it } from 'vitest'
import { createKiosk, restoreKiosk } from '@application/game/kiosk'
import { journalCard } from '@application/journal/card'
import { CATALOG } from '@domain/catalog'
import { firstDayOffers } from '@domain/purchasing/purchase'
import { startingRule, inherited, validEdit, type RuleEdit, type AutomationRule } from '@shared/automation'
import { PRODUCT_IDS } from '@shared/product'
import { planRules } from '@shared/rule-plan'
import { kopecks } from '@shared/money'
import { FIRST, SECOND } from '@shared/network'

const all: RuleEdit = { stores: [FIRST], products: PRODUCT_IDS.slice(0, 6), patch: { ...startingRule },
  scope: 'common', action: 'enable' }
const edit = (revision: number, patch: Partial<RuleEdit> = {}) => ({
  name: 'edit_automation_rules' as const, expectedRevision: revision, edit: { ...all, ...patch },
})

it('Р5. Расчёт, сохранение без закупки, повторная команда, связи и восстановление ларька', () => {
  const game = createKiosk('new', [])
  const before = game.snapshot()
  const plan = planRules(before, all)!
  expect(plan.totals).toEqual([{ storeId: FIRST, before: 1000000, after: 400000 }])
  expect(game.snapshot()).toEqual(before)
  expect(game.command('save', edit(before.revision, { action: 'save' })).operationIds).toEqual([])
  expect(game.snapshot().cashBalance).toBe(1000000)
  expect(game.snapshot().automationRules?.every(r => !r.enabled)).toBe(true)
  expect(game.command('stale', edit(before.revision)).reason).toBe('stale_rule')
  const buy = edit(game.snapshot().revision, { products: [...all.products].reverse(), patch: {} })
  const result = game.command('commit', buy)
  expect(result.operationIds).toHaveLength(6)
  expect(game.command('commit', buy)).toEqual(result)
  const rows = game.delta(0).entries
  const checks = rows.filter(r => r.type === 'rule_saved' && r.evaluation)
  expect(checks.map(r => 'evaluation' in r && r.evaluation)).toEqual(plan.rows.map(r => r.check))
  for (const [i, row] of checks.entries()) {
    expect(journalCard(rows, row.id, rows.length)?.group.map(g => g.id)).toEqual([row.id, result.operationIds[i]])
  }
  const copy = restoreKiosk(game.progress(), { history: rows, commands: [] })
  expect(copy.snapshot()).toEqual(game.snapshot())
  expect(copy.snapshot()).toMatchObject({ cashBalance: 400000, supplyCount: 6 })
  expect(copy.reconciliation().ok).toBe(true)
  expect(copy.command('off', edit(copy.snapshot().revision, { action: 'disable', patch: {} })).status).toBe('accepted')
  expect(copy.snapshot().automationRules?.every(r => !r.enabled && r.initialTarget === 20)).toBe(true)
  expect(copy.command('on', edit(copy.snapshot().revision, { patch: {} })).operationIds).toEqual([])
  expect(copy.snapshot().cashBalance).toBe(400000)
})

it('Р5. Исключения по полям, новые значения, отмена исключения и контроль фазы', () => {
  const game = createKiosk('fields', [])
  const run = (id: string, patch: Partial<RuleEdit>) =>
    game.command(id, edit(game.snapshot().revision, { action: 'save', ...patch }))
  run('initial', {})
  run('protect', { scope: 'exception', products: ['milk'], patch: { threshold: 9 } })
  run('update', { patch: { threshold: 7, initialTarget: 24 } })
  const milk = () => game.snapshot().automationRules?.find(r => r.productId === 'milk')
  expect(milk()).toMatchObject({ threshold: 9, initialTarget: 24, exceptions: ['threshold'] })
  expect(inherited(game.snapshot().ruleDefaults, FIRST)).toMatchObject({ threshold: 7, initialTarget: 24 })
  expect(inherited(game.snapshot().ruleDefaults, SECOND)).toEqual(startingRule)
  run('reset', { scope: 'reset', products: ['milk'], patch: { threshold: 5 } })
  expect(milk()).toMatchObject({ threshold: 7, exceptions: [] })
  const rules = game.snapshot().automationRules
  for (const [i, patch] of [{ products: ['tea'] }, { patch: { initialTarget: 6 } }, { stores: [SECOND] },
    { products: ['milk', 'milk'] }].entries()) {
    expect(run('bad' + i, patch as Partial<RuleEdit>).reason).toBe('invalid_rule')
    expect(game.snapshot().automationRules).toEqual(rules)
  }
  expect(validEdit({ ...all, patch: { mode: 'adaptive' } })).toBe(false)
  game.command('open', { name: 'start_trading' })
  expect(run('trade', {}).reason).toBe('wrong_phase')
  game.command('end', { name: 'finish_trading' })
  expect(run('evening', { action: 'enable' }).reason).toBe('wrong_phase')
  expect(game.snapshot().supplyCount).toBe(0)
})

it('Р5. Пять независимых касс, два исключения в 50 сочетаниях и наследование сети', () => {
  const game = createKiosk('matrix', []).snapshot()
  const stock = CATALOG.map(row => ({ ...row, retailPrice: row.initialRetailPrice, quantity: 0,
    ownedTotalCost: kopecks(0), confirmedLossBounds: null }))
  const stores = Array.from({ length: 5 }, (_, i) => 'store_00' + (i + 1))
  const points = stores.map((storeId, i) => ({ storeId, stock, cashBalance: i === 1 ? 140000 : 4000000 }))
  const rules: AutomationRule[] = stores.flatMap((storeId, i) => PRODUCT_IDS.map((productId, j) => ({
    ...startingRule, storeId, id: 'r' + i + j, productId, mode: 'fixed', enabled: false,
    exceptions: i === 4 && j < 2 ? ['threshold'] : [], createdDay: 1, updatedDay: 1,
  })))
  const business = { ...game, offers: firstDayOffers(stock), automationRules: rules }
  const edit: RuleEdit = { ...all, stores, products: [...PRODUCT_IDS], action: 'save', patch: { threshold: 6 } }
  const plan = planRules(business, edit, points)!
  expect(plan.rows.filter(row => row.changed)).toHaveLength(48)
  expect(plan.rows.filter(row => row.skipped.length)).toHaveLength(2)
  expect(plan.rows.every(row => row.values.cashReserve === 100000 && row.values.supplierId === 'city_warehouse')).toBe(true)
  expect(inherited(plan.defaults, 'new')).toEqual({ ...startingRule, threshold: 6 })
  const preview = planRules(business, { ...edit, action: 'enable' }, points)!
  expect(preview.totals[1]?.after).toBe(100000)
  expect(preview.totals[0]?.after).toEqual(preview.totals[2]?.after)
  expect(preview.rows.find(r => r.storeId === SECOND && r.productId === 'bread')?.check?.result).toBe('cash')
})

it('Р5. Хлеб при пороге 5, резерв и три варианта оптового минимума', () => {
  const game = createKiosk('bread', []).snapshot()
  const check = (quantity: number, cashBalance: number, patch: RuleEdit['patch'] = {}) =>
    planRules(game, { ...all, products: ['bread'], patch }, [{ storeId: FIRST, cashBalance,
      stock: game.stock.map(item => ({ ...item, quantity, ownedTotalCost: quantity * 3000 })) }])!.rows[0]!.check
  expect(check(5, 148000)?.result).toBe('threshold')
  expect(check(4, 148000)).toMatchObject({ result: 'order', orderQuantity: 16, orderCost: 48000 })
  expect(check(4, 140000)).toMatchObject({ result: 'cash', missingCash: 8000 })
  const supplierId = 'wholesale_market'
  expect(check(4, 500000, { supplierId })?.result).toBe('minimum')
  expect(check(4, 500000, { supplierId, wholesaleFallback: 'city' })).toMatchObject({ actualSupplierId: 'city_warehouse' })
  expect(check(4, 500000, { supplierId, wholesaleFallback: 'minimum' })).toMatchObject({ orderQuantity: 30 })
})

it('Р5. После нехватки денег в ларьке поступление от продажи другого товара повторяет проверку', () => {
  const game = createKiosk('retry', [{ id: 'visit_1', customerType: 'regular', serviceTimeMs: 6000,
    requests: [{ productId: 'water', requestedQuantity: 1, maxUnitPrice: 3500 }] }])
  game.command('manual', { name: 'purchase_products', items: [{ productId: 'water', quantity: 1,
    supplierId: 'city_warehouse', expectedUnitPrice: 2000 }] })
  game.command('auto', edit(game.snapshot().revision, { products: ['bread'], patch: { cashReserve: 940000 } }))
  expect(game.snapshot().automationRules?.[0]?.retryAvailableCash).toBe(58000)
  game.command('start', { name: 'start_trading' })
  game.command('close', { name: 'finish_trading' })
  expect(game.snapshot().stock.find(i => i.id === 'bread')?.quantity).toBe(20)
  expect(game.snapshot().supplyCount).toBe(2)
  expect(game.dayEntries(1).filter(e => e.type === 'rule_checked')).toMatchObject([
    { phase: 'trading', evaluation: { result: 'order', cashBefore: 1001500, orderCost: 60000 } },
  ])
  expect(game.reconciliation().ok).toBe(true)
})
