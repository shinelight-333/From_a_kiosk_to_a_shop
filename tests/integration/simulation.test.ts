import { expect, it } from 'vitest'
import { isSimulationRequest } from '@contracts/economy'
import { PROTOCOL_VERSION } from '@contracts/worker-messages'
import { firstMorning } from '@application/game/first-morning'
import { restoreKiosk, type Kiosk } from '@application/game/kiosk'
import type { Delta } from '@application/ports/save'
import { simulateDay } from '@application/simulation/day'

function morning() {
  const game = firstMorning('simulation', () => 0, () => 0)
  game.command('cmd_buy', { name: 'purchase_products', items: [
    { productId: 'water', supplierId: 'city_warehouse', quantity: 18, expectedUnitPrice: 2000 },
  ] })
  game.command('cmd_price', { name: 'set_retail_price', productId: 'water', price: 2900 })
  return game
}

function request(game: Kiosk) {
  return { name: 'start_simulation', days: 1, confirmed: true, expectedRevision: game.snapshot().revision } as const
}

function unexpectedMorning(): never {
  throw new Error('План текущего дня уже создан')
}

it('21.1. П185, П206. Один день с утра совпадает с обычной торговлей, включая отказы и сверку', async () => {
  const game = morning()
  const normal = morning()
  const after = game.lastEventSequence()
  normal.command('open:cmd_day', { name: 'start_trading' })
  while (normal.serveNext()) { /* по одному визиту без пропусков */ }
  normal.command('cmd_day', { name: 'finish_trading' })
  const writes: Delta[] = []
  const result = await simulateDay(game, 'cmd_day', request(game), async delta => { writes.push(delta) }, unexpectedMorning)
  expect(result.status).toBe('accepted')
  expect(game.progress()).toEqual(normal.progress())
  expect(game.reconciliation().ok).toBe(true)
  const entries = writes.flatMap(delta => delta.entries)
  expect(entries.every(row => row.executionMode === 'simulation')).toBe(true)
  expect(entries.map(row => ({ ...row, executionMode: 'normal' }))).toEqual(normal.delta(after).entries)
  expect(entries.filter(row => row.type === 'sale')).toHaveLength(18)
  expect(entries.filter(row => row.type === 'visit_refused')).toHaveLength(32)
  expect(game.snapshot()).toMatchObject({ cashBalance: 991200, phase: 'evening', day: 1 })
  expect(writes.filter(d => d.entries.some(row => 'visit' in row))).toHaveLength(game.progress().plan.length)
  expect(writes.at(-1)?.summary).toEqual(normal.delta(after).summary)
})

it('21.1. П15. После паузы и загрузки обрабатывается только остаток дня, повтор команды безопасен', async () => {
  const game = morning()
  game.command('cmd_start', { name: 'start_trading' })
  for (let i = 0; i < 7; i++) game.serveNext()
  game.command('cmd_pause', { name: 'pause_trading' })
  const history = game.delta(0).entries
  const resumed = restoreKiosk(game.progress(), { history, commands: [] })
  const action = request(resumed)
  const writes: Delta[] = []
  const save = async (delta: Delta) => { writes.push(delta) }
  const result = await simulateDay(resumed, 'cmd_rest', action, save, unexpectedMorning)
  game.command('cmd_rest', { name: 'finish_trading' })
  expect(resumed.progress()).toEqual(game.progress())
  expect(resumed.delta(0).entries.slice(0, history.length)).toEqual(history)
  expect(writes[0]?.nextVisit).toBe(8)
  const rows = writes.flatMap(delta => delta.entries)
  expect(rows.every(row => row.executionMode === 'simulation')).toBe(true)
  expect(rows.filter(row => 'visit' in row)).toHaveLength(game.progress().plan.length - 7)
  const loaded = restoreKiosk(resumed.progress(), { history: resumed.delta(0).entries,
    commands: [['cmd_rest', writes.at(-1)!.command!]] })
  const count = writes.length
  expect(await simulateDay(loaded, 'cmd_rest', action, save, unexpectedMorning)).toEqual(result)
  expect((await simulateDay(loaded, 'cmd_rest', request(loaded), save, unexpectedMorning)).status).toBe('conflict')
  expect(writes).toHaveLength(count)
  expect(loaded.progress()).toEqual(resumed.progress())
})

it('21.1. После закрытого вечера открывается одно новое утро, старый день не пересчитывается', async () => {
  const game = morning()
  game.command('cmd_start', { name: 'start_trading' })
  game.command('cmd_end', { name: 'finish_trading' })
  const previous = game.dayEntries(1)
  const next = morning().progress()
  const plan = next.plan.map(v => ({ ...v, id: 'next_' + v.id }))
  const writes: Delta[] = []
  const result = await simulateDay(game, 'cmd_next', request(game), async d => { writes.push(d) },
    () => ({ plan, offers: next.day.offers, random: [] }))
  expect(result.status).toBe('accepted')
  expect(writes.filter(d => d.morning)).toHaveLength(1)
  expect(writes[0]?.morning?.plan).toEqual(plan)
  expect(game.dayEntries(1)).toEqual(previous)
  expect(game.snapshot()).toMatchObject({ day: 2, phase: 'evening' })
  expect(game.dayEntries(2).filter(e => e.type === 'day_closed')).toHaveLength(1)
})

it('21.1. Запуск требует подтверждения, одного дня и актуальной версии состояния', async () => {
  const game = morning()
  const payload = request(game)
  const envelope = { type: 'command', commandId: 'cmd_day', protocolVersion: PROTOCOL_VERSION,
    sessionId: 'session', gameId: 'simulation', requestId: 'request', messageId: 'message', payload }
  expect(isSimulationRequest(envelope)).toBe(true)
  for (const change of [{ days: 2 }, { confirmed: false }, { expectedRevision: 0 }, { cash: 1 }]) {
    expect(isSimulationRequest({ ...envelope, payload: { ...payload, ...change } })).toBe(false)
  }
  game.command('cmd_start', { name: 'start_trading' })
  game.command('cmd_pause', { name: 'pause_trading' })
  const before = game.progress()
  const result = await simulateDay(game, 'cmd_day', payload, async () => { throw new Error('Лишняя запись') }, unexpectedMorning)
  expect(result).toMatchObject({ status: 'refused', reason: 'stale_revision' })
  expect(game.progress()).toEqual(before)
})
