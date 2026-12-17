import { once } from 'node:events'
import { MessageChannel } from 'node:worker_threads'
import { expect, it, vi } from 'vitest'
import { firstMorning } from '@application/game/first-morning'
import { isSnapshotResult, PROTOCOL_VERSION } from '@contracts/worker-messages'
import type { EconomyRequest, Query } from '@contracts/economy'
import { randomStream } from '@infrastructure/random/xoshiro'
import { createHandler } from '@worker/message-handler'
import type { PlayerAction } from '@shared/economy'

function session() {
  const attendance = randomStream(new Uint32Array([1, 2, 3, 4]))
  const customers = randomStream(new Uint32Array([5, 6, 7, 8]))
  const game = firstMorning('game_test', attendance.draw, customers.draw)
  const handle = createHandler(game, 'session')
  const base = { messageId: 'message', requestId: 'request', protocolVersion: PROTOCOL_VERSION } as const
  const address = { ...base, gameId: 'game_test', sessionId: 'session' }
  const initial = { ...base, type: 'query', payload: { name: 'get_game_snapshot' } }
  function command(id: string, payload: PlayerAction) {
    return handle({ ...address, type: 'command', commandId: 'cmd_' + id, payload } satisfies EconomyRequest)
  }
  function query(payload: Query) {
    return handle({ ...address, type: 'query', payload } satisfies EconomyRequest)
  }
  return { handle, address, initial, command, query }
}

it('08.7. Точка входа Worker принимает и отправляет сообщения через MessageChannel', async () => {
  const { port1, port2 } = new MessageChannel()
  vi.stubGlobal('self', port1)
  async function send(data: unknown) {
    const reply = once(port2, 'message')
    port2.postMessage(data)
    return (await reply)[0] as unknown
  }
  try {
    await vi.importActual('@worker/game.worker')
    const { initial } = session()
    const first = await send(initial)
    if (!isSnapshotResult(first)) throw new Error('Нет первого утра')
    const address = { gameId: first.gameId, sessionId: first.sessionId }
    const order = { ...initial, ...address, type: 'command', commandId: 'cmd_order',
      payload: { name: 'purchase_products', items: [{ productId: 'water',
        supplierId: 'city_warehouse', quantity: 1, expectedUnitPrice: 2000 }] } }
    expect(await send(order)).toMatchObject({ type: 'commit_batch', revision: 2 })
    expect(await send(order)).toMatchObject({ type: 'command_result', revision: 2 })
    expect(await send({ ...initial, ...address })).toMatchObject({
      revision: 2, payload: { cashBalance: 998000, lastOperationSequence: 2 },
    })
  } finally {
    port1.close()
    port2.close()
    vi.unstubAllGlobals()
  }
})

it('П239. Повторный запрос первого утра не зачисляет капитал повторно', () => {
  const { handle, initial, query } = session()
  const response = handle(initial)
  expect(isSnapshotResult(response)).toBe(true)
  expect(response).toMatchObject({ gameId: 'game_test', sessionId: 'session', revision: 1,
    requestId: 'request', payload: { cashBalance: 1000000, lastOperationSequence: 1 } })
  expect(handle(initial).payload).toEqual(response.payload)
  expect(query({ name: 'get_journal_page' }).payload).toMatchObject({ entries: [{ type: 'initial_capital' }] })
})

it('П171, П172. Отправляет одно подтверждение, при повторе исключает повторные эффекты', () => {
  const { command, query } = session()
  const order = { name: 'purchase_products' as const, items: [
    { productId: 'milk' as const, supplierId: 'wholesale_market' as const, quantity: 30, expectedUnitPrice: 5400 },
  ] }
  expect(command('order', order)).toMatchObject({ type: 'commit_batch', payload: {
    fromRevision: 1, toRevision: 2, statePatch: { changes: { cashBalance: 838000 } },
    operationIds: ['op_002'], events: [{ type: 'purchase' }] } })
  const repeat = command('order', order)
  expect(repeat).toMatchObject({ type: 'command_result', payload: { status: 'accepted', processedRevision: 2 } })
  expect(command('order', { name: 'start_trading' })).toMatchObject({ payload: { status: 'conflict' } })
  expect(query({ name: 'get_command_result', id: 'cmd_order' }).payload).toEqual(repeat.payload)
  expect(query({ name: 'get_supply_details', id: 'supply_001' }).payload).toMatchObject({ totalPayment: 162000 })
})

it('П34, П45. При одинаковых входных данных Worker проводит одинаковый день', () => {
  function run() {
    const { command, query } = session()
    const first = query({ name: 'get_journal_page', limit: 1 })
    command('order', { name: 'purchase_products', items: [
      { productId: 'bread', quantity: 100, supplierId: 'city_warehouse', expectedUnitPrice: 3000 },
      { productId: 'milk', quantity: 100, supplierId: 'city_warehouse', expectedUnitPrice: 6000 },
    ] })
    command('start', { name: 'start_trading' })
    expect(command('early', { name: 'withdraw_money', amount: 1 })).toMatchObject({
      payload: { commandResult: { reason: 'wrong_phase' } } })
    const finished = command('close', { name: 'finish_trading' })
    if (finished.type !== 'commit_batch') throw new Error('Нет подтверждения закрытия')
    const visits = finished.payload.events.filter(row => row.type === 'sale' || row.type === 'visit_refused')
    expect(visits.length).toBeGreaterThanOrEqual(50)
    expect(visits.length).toBeLessThanOrEqual(70)
    expect(visits.some(row => row.type === 'sale')).toBe(true)
    expect(finished.payload.statePatch.changes.phase).toBe('evening')
    expect(command('again', { name: 'finish_trading' }).type).toBe('command_result')
    expect(query({ name: 'get_reconciliation' }).payload).toMatchObject({ ok: true })
    expect(query({ name: 'get_journal_page', through: 1 }).payload).toEqual(first.payload)
    return query({ name: 'get_journal_page', limit: 100 }).payload
  }
  expect(run()).toEqual(run())
})

it('08.7. Отвергает неверного адресата, повреждённые команды и внешнюю продажу', () => {
  const { handle, initial, address, command, query } = session()
  expect(handle({ ...initial, protocolVersion: 999 })).toMatchObject({ payload: { code: 'protocol_mismatch' } })
  for (const bad of [{ gameId: 'another' }, { sessionId: 'old' }]) {
    expect(handle({ ...initial, ...address, ...bad })).toMatchObject({ payload: { code: 'wrong_session' } })
  }
  expect(command('wrong', { name: 'withdraw_money', amount: 0.1 }).type).toBe('error')
  for (const payload of [{ name: 'sale' }, { name: 'purchase_products', items: [null] },
    { name: 'start_trading', amount: 500 }]) {
    expect(handle({ ...address, type: 'command', commandId: 'cmd_bad', payload }).type).toBe('error')
  }
  expect(query({ name: 'get_game_snapshot' })).toMatchObject({ revision: 1, payload: { cashBalance: 1000000 } })
})
