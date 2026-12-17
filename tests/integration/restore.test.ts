import { expect, it } from 'vitest'
import { firstMorning } from '@application/game/first-morning'
import { restoreKiosk } from '@application/game/kiosk'
import { validateSave } from '@application/persistence/validate'
import { randomStream } from '@infrastructure/random/xoshiro'
import { assign, verifyOwner } from '@infrastructure/session/ownership'
import { kopecks } from '@shared/money'

function setup() {
  const attendance = randomStream(new Uint32Array([1, 2, 3, 4]))
  const customers = randomStream(new Uint32Array([4, 3, 2, 1]))
  const game = firstMorning('game_a', attendance.draw, customers.draw)
  const random = [
    { ...attendance.state, streamId: 'attendance_store_001' },
    { ...customers.state, streamId: 'customers_store_001' },
    { ...randomStream(new Uint32Array([5, 6, 7, 8])).state, streamId: 'supplier_offers' },
  ]
  return { game, save: () => ({ ...game.progress(), savedAt: new Date().toISOString(), random }) }
}

it('П240, П249. Восстанавливает позицию в очереди и однократно закрывает день', () => {
  const { game, save } = setup()
  const buy = { name: 'purchase_products' as const, items: [
    { productId: 'water' as const, supplierId: 'city_warehouse' as const, quantity: 75, expectedUnitPrice: 2000 },
  ] }
  const order = game.command('cmd_buy', buy)
  game.command('cmd_start', { name: 'start_trading' })
  for (let i = 0; i < 13; i++) expect(game.serveNext()).toBe(true)
  const checkpoint = save()
  validateSave(checkpoint)
  const delta = game.delta(0, 'cmd_buy')
  const resumed = restoreKiosk(checkpoint, { history: delta.entries, commands: [['cmd_buy', delta.command!]] })
  expect(resumed.command('cmd_buy', buy)).toEqual(order)
  expect(resumed.progress().nextVisit).toBe(13)
  for (const kiosk of [game, resumed]) kiosk.command('cmd_close', { name: 'finish_trading' })
  expect(resumed.page(0, 100)).toEqual(game.page(0, 100))
  expect(resumed.snapshot()).toEqual(game.snapshot())
  expect(resumed.reconciliation().ok).toBe(true)
})

it('П267, П269. Ошибка загрузки не исправляет исходную запись', () => {
  const { save } = setup()
  const bad = save()
  bad.day.stock[0]!.ownedTotalCost = kopecks(1)
  expect(() => validateSave(bad)).toThrow(/остаток/)
  expect(bad.day.stock[0]!.ownedTotalCost).toBe(1)
  const version = save()
  version.random[0]!.version = 'unknown'
  expect(() => validateSave(version)).toThrow(/генератор/)
})

it('П265. Прежняя версия права записи недействительна даже при возврате управления', () => {
  const tab = { tabId: 'a', sessionId: '1' }
  const initial = assign('game_a', tab)
  const next = assign('game_a', { tabId: 'b', sessionId: '2' }, initial)
  const returned = assign('game_a', tab, next)
  expect(() => verifyOwner(returned, initial)).toThrow(/управление/i)
  expect(() => verifyOwner(returned, returned)).not.toThrow()
})
