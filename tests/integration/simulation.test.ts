import { expect, it, vi } from 'vitest'
import { isSimulationRequest, isStopRequest } from '@contracts/economy'
import { SimulationRun } from '@worker/simulation'
import type { CommandResult, SimulationProgress, SimulationState } from '@shared/economy'
import { validateSave } from '@application/persistence/validate'
import { PROTOCOL_VERSION } from '@contracts/worker-messages'
import { firstMorning } from '@application/game/first-morning'
import { restoreKiosk, type Kiosk } from '@application/game/kiosk'
import type { Delta } from '@application/ports/save'
import { recoverSimulation, simulatePeriod } from '@application/simulation/day'
import { prepareMorning } from '@infrastructure/random/morning'
import { randomStream } from '@infrastructure/random/xoshiro'
import { duration, period, storageForecast } from '@ui/features/simulation/period'
import { simulationReport } from '@application/simulation/report'
import { journalPage, journalTotals } from '@application/journal/search'
import type { Selection } from '@shared/journal'

it('21.5. Срок учитывает остаток дня и границу вечера. Дробные сроки и ввод вне диапазона отклоняются', () => {
  expect(period('7', { day: 24, phase: 'trading' })).toEqual({ days: 7, start: 24, end: 30 })
  expect(period('30', { day: 24, phase: 'evening' })).toEqual({ days: 30, start: 25, end: 54 })
  expect(period('365', { day: 1, phase: 'morning' })?.end).toBe(365)
  for (const value of ['', '0', '-1', '1.5', '2,5', '1e2', '366']) {
    expect(period(value, { day: 1, phase: 'morning' })).toBeUndefined()
  }
  expect([1, 2, 11, 21, 365].map(duration)).toEqual(['1 день', '2 дня', '11 дней', '21 день', '365 дней'])
})

it('21.5. Учтены пороги 75% и 90%, рост журнала и отсутствие оценки браузера', () => {
  const estimate = (usage: number, visits = 0) => storageForecast({ usage: usage * 1_000_000, quota: 100_000_000 }, visits)
  expect(estimate(74)).toMatchObject({ info: false, warn: false })
  expect(estimate(75)).toMatchObject({ info: true, warn: false })
  expect(estimate(90)).toMatchObject({ info: true, warn: true })
  expect(estimate(80, 9000)).toMatchObject({ projected: 112, warn: true })
  expect(storageForecast(undefined, 9000)).toBeUndefined()
})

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

it('21.6. П60, П314. Промежуточный отчёт и журнал исключают семь визитов до запуска и сохраняют границу после продолжения', async () => {
  const game = morning()
  game.command('cmd_play', { name: 'start_trading' })
  for (let i = 0; i < 7; i++) game.serveNext()
  game.command('cmd_pause', { name: 'pause_trading' })
  const opening = game.snapshot()
  const writes: Delta[] = []
  const save = async (delta: Delta) => { writes.push(delta) }
  const control = { stopId: '', confirmed(state: SimulationState) {
    if (state.processedVisits === 6) control.stopId = 'cmd_stop'
  } }
  await simulatePeriod(game, 'cmd_period', request(game), save, unexpectedMorning, control)
  const run = writes.at(-1)!.simulation!
  const filter: Selection = { view: 'all', text: '', products: [], sources: [], types: [], kind: 'any',
    start: 1, end: 1, firstSequence: run.firstSequence, through: run.lastConfirmedSequence }
  const report = simulationReport(game.progress().day, game.delta(0).entries, run)
  expect(report).toMatchObject({ visits: 6, priorVisits: 7, firstDayVisits: 6, receipts: 6, refused: 0, entries: 6, operations: 6,
    opening: { cash: opening.cashBalance }, revenue: 17400, purchases: 0, costOfGoodsSold: 12000,
    operatingProfit: 5400, accrued: 0, paid: 0, issues: [] })
  expect(report).not.toHaveProperty('calculations')
  expect(report).not.toHaveProperty('changes')
  expect(report.checks.map(c => c.difference)).toEqual([0, 0, 0, 0, 0])
  const before = game.progress()
  const query = { name: 'simulation_report', simulationId: run.id, through: run.lastConfirmedSequence } as const
  expect(game.journal(query, run)).toEqual({ report })
  expect(game.journal({ ...query, simulationId: 'cmd_other' }, run)).toEqual({ report: null })
  expect(game.progress()).toEqual(before)
  await simulatePeriod(game, 'cmd_continue', resume(run), save, unexpectedMorning, undefined, run)
  const entries = game.delta(0).entries
  expect(journalPage(entries, filter, entries.length + 1, 25).rows.map(e => e.number))
    .toEqual(Array.from({ length: 6 }, (_, i) => run.lastConfirmedSequence - i))
  expect(journalTotals(entries, filter, entries.length + 1).totals).toMatchObject({ count: 6, receipts: 6,
    revenue: 17400, periodRevenue: 17400, bought: 0 })
  const final = simulationReport(game.progress().day, entries, writes.at(-1)!.simulation!)
  expect(final).toMatchObject({ visits: 43, receipts: 11, refused: 32, revenue: 31900, purchases: 0,
    accrued: 25000, paid: 25000, closing: { cash: game.snapshot().cashBalance }, issues: [] })
  expect(final.checks.map(c => c.difference)).toEqual([0, 0, 0, 0, 0])
  expect(() => simulationReport(game.progress().day, entries, run)).toThrow(/Граница/)
})

it('21.6. Пауза до первого события даёт пустой отчёт без начислений и прежних записей', async () => {
  const game = morning()
  const writes: Delta[] = []
  await simulatePeriod(game, 'cmd_empty', request(game), async d => { writes.push(d) }, unexpectedMorning,
    { stopId: 'cmd_stop', confirmed: () => {} })
  const run = writes.at(-1)!.simulation!
  const result = simulationReport(game.progress().day, game.delta(0).entries, run)
  expect(result).toMatchObject({ entries: 0, operations: 0, visits: 0, operatingProfit: 0, issues: [] })
  expect(result.opening).toEqual(result.closing)
})

it('21.1. П185, П206. Один день с утра совпадает с обычной торговлей, включая отказы и сверку', async () => {
  const game = morning()
  const normal = morning()
  const after = game.lastEventSequence()
  normal.command('open:1:cmd_day', { name: 'start_trading' })
  while (normal.serveNext()) { /* по одному визиту без пропусков */ }
  normal.command('close:1:cmd_day', { name: 'finish_trading' })
  const writes: Delta[] = []
  const result = await simulatePeriod(game, 'cmd_day', request(game), async delta => { writes.push(delta) }, unexpectedMorning)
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
  const result = await simulatePeriod(resumed, 'cmd_rest', action, save, unexpectedMorning)
  game.command('close:1:cmd_rest', { name: 'finish_trading' })
  expect(resumed.progress()).toEqual(game.progress())
  expect(resumed.delta(0).entries.slice(0, history.length)).toEqual(history)
  expect(writes[0]?.simulation?.nextVisit).toBe(7)
  expect(writes[1]?.nextVisit).toBe(8)
  const rows = writes.flatMap(delta => delta.entries)
  expect(rows.every(row => row.executionMode === 'simulation')).toBe(true)
  expect(rows.filter(row => 'visit' in row)).toHaveLength(game.progress().plan.length - 7)
  const loaded = restoreKiosk(resumed.progress(), { history: resumed.delta(0).entries,
    commands: [['cmd_rest', writes.at(-1)!.simulationResult!]] })
  const count = writes.length
  expect(await simulatePeriod(loaded, 'cmd_rest', action, save, unexpectedMorning)).toEqual(result)
  expect((await simulatePeriod(loaded, 'cmd_rest', request(loaded), save, unexpectedMorning)).status).toBe('conflict')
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
  const result = await simulatePeriod(game, 'cmd_next', request(game), async d => { writes.push(d) },
    () => ({ plan, offers: next.day.offers, random: [] }))
  expect(result.status).toBe('accepted')
  expect(writes.filter(d => d.morning)).toHaveLength(1)
  expect(writes[1]?.morning?.plan).toEqual(plan)
  expect(game.dayEntries(1)).toEqual(previous)
  expect(game.snapshot()).toMatchObject({ day: 2, phase: 'evening' })
  expect(game.dayEntries(2).filter(e => e.type === 'day_closed')).toHaveLength(1)
})

it('21.1. Запуск требует подтверждения и актуальной версии состояния', async () => {
  const game = morning()
  const payload = request(game)
  const envelope = { type: 'command', commandId: 'cmd_day', protocolVersion: PROTOCOL_VERSION,
    sessionId: 'session', gameId: 'simulation', requestId: 'request', messageId: 'message', payload }
  expect(isSimulationRequest(envelope)).toBe(true)
  for (const change of [{ confirmed: false }, { expectedRevision: 0 }, { cash: 1 }]) {
    expect(isSimulationRequest({ ...envelope, payload: { ...payload, ...change } })).toBe(false)
  }
  game.command('cmd_start', { name: 'start_trading' })
  game.command('cmd_pause', { name: 'pause_trading' })
  const before = game.progress()
  const result = await simulatePeriod(game, 'cmd_day', payload, async () => { throw new Error('Лишняя запись') }, unexpectedMorning)
  expect(result).toMatchObject({ status: 'refused', reason: 'stale_revision' })
  expect(game.progress()).toEqual(before)
})

it('21.2. Допустимы только целые периоды от 1 до 365 дней', async () => {
  const game = morning()
  const envelope = { type: 'command', commandId: 'cmd_period', protocolVersion: PROTOCOL_VERSION,
    sessionId: 'session', gameId: 'simulation', requestId: 'request', messageId: 'message' }
  const payload = request(game)
  for (const days of [1, 2, 7, 30, 90, 365]) {
    expect(isSimulationRequest({ ...envelope, payload: { ...payload, days } })).toBe(true)
  }
  const before = game.progress()
  for (const days of [-1, 0, 1.5, 366, NaN, Infinity]) {
    const invalid = { ...payload, days }
    expect(isSimulationRequest({ ...envelope, payload: invalid })).toBe(false)
    expect(await simulatePeriod(game, 'cmd_period', invalid, unexpectedMorning, unexpectedMorning))
      .toMatchObject({ status: 'refused', reason: 'invalid_request' })
  }
  expect(game.progress()).toEqual(before)
})

it('21.2. П207. Семь дней с паузы совпадают с обычной игрой по визитам, предложениям и генераторам', async () => {
  const game = morning()
  game.command('cmd_start', { name: 'start_trading' })
  for (let i = 0; i < 7; i++) game.serveNext()
  game.command('cmd_pause', { name: 'pause_trading' })
  const normal = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
  const random = ['attendance_store_001', 'customers_store_001', 'supplier_offers']
    .map((streamId, i) => ({ streamId, ...randomStream(new Uint32Array([1, 2, 3, i + 4])).state }))
  const savedAt = '2026-01-01T00:00:00.000Z'
  let actualRandom = structuredClone(random)
  let normalRandom = structuredClone(random)
  const mornings = []
  for (let day = 1; day <= 7; day++) {
    if (day > 1) {
      const prepared = prepareMorning({ ...normal.progress(), savedAt, random: normalRandom })
      normalRandom = prepared.random
      mornings.push(prepared)
      normal.command('morning:' + day + ':cmd_week', { name: 'next_morning' }, prepared)
      normal.command('open:' + day + ':cmd_week', { name: 'start_trading' })
    }
    normal.command('close:' + day + ':cmd_week', { name: 'finish_trading' })
  }
  const writes: Delta[] = []
  const action = { ...request(game), days: 7 }
  const result = await simulatePeriod(game, 'cmd_week', action, async delta => {
    writes.push(delta)
    if (delta.morning) actualRandom = delta.morning.random
  }, () => prepareMorning({ ...game.progress(), savedAt, random: actualRandom }))
  expect(result.simulation).toEqual({ firstDay: 1, lastDay: 7, requestedDays: 7, completedDays: 7,
    stopReason: 'completed', missingCash: 0 })
  expect(writes[1]?.nextVisit).toBe(8)
  expect(writes.flatMap(d => d.morning ? [d.morning] : [])).toEqual(mornings)
  expect(actualRandom).toEqual(normalRandom)
  expect(game.progress()).toEqual(normal.progress())
  expect(game.delta(0).entries.map(e => ({ ...e, executionMode: 'normal' }))).toEqual(normal.delta(0).entries)
  expect(game.reconciliation().ok).toBe(true)
  expect(await simulatePeriod(game, 'cmd_week', action, unexpectedMorning, unexpectedMorning)).toEqual(result)
  expect(await simulatePeriod(game, 'cmd_week', { ...action, days: 8 }, unexpectedMorning, unexpectedMorning))
    .toMatchObject({ status: 'conflict' })
})

it('21.2. При ошибке записи вечера нет подтверждения запуска и перехода к следующему утру', async () => {
  for (const days of [1, 3]) {
    const game = morning()
    await expect(simulatePeriod(game, 'cmd_error', { ...request(game), days }, async delta => {
      if (delta.closed) throw new Error('Сбой записи')
    }, unexpectedMorning)).rejects.toThrow('Сбой записи')
    expect(game.result('cmd_error')).toBeNull()
  }
})

it('21.3. П139. Во время записи таймер передаёт только подтверждённый прогресс, остановка подтверждается один раз', async () => {
  vi.useFakeTimers()
  const game = morning()
  const updates: SimulationProgress[] = []
  const replies: CommandResult[] = []
  const run = new SimulationRun('cmd_run', state => updates.push(state))
  const reply = (result: CommandResult) => { replies.push(result) }
  try {
    const result = await simulatePeriod(game, run.id, request(game), async delta => {
      expect(replies).toHaveLength(0)
      if (delta.simulation?.status === 'paused') {
        expect(updates.at(-1)?.stopping).toBe(true)
        expect(game.result(run.id)).toBeNull()
      } else if (delta.nextVisit === 1) {
        vi.advanceTimersByTime(1000)
        expect(updates).toHaveLength(5)
        expect(updates.every(row => row.processedVisits === 0)).toBe(true)
        expect(run.requestStop('cmd_old', 'cmd_wrong', reply)).toBe('wrong_simulation')
        expect(run.requestStop(run.id, 'cmd_stop', reply)).toBeUndefined()
        expect(run.requestStop(run.id, 'cmd_again', reply)).toBe('stop_pending')
      }
    }, unexpectedMorning, run)
    run.finish(game.snapshot().revision, result)
    expect(replies).toMatchObject([{ commandId: 'cmd_stop', status: 'accepted', simulation: { stopReason: 'user' } }])
    expect(updates.at(-1)).toMatchObject({ status: 'paused', stopping: false, processedVisits: 1, percent: 0 })
    const count = updates.length
    vi.advanceTimersByTime(1000)
    expect(updates).toHaveLength(count)
  } finally {
    vi.clearAllTimers()
    vi.useRealTimers()
  }
})

it('21.3. П232. Сохранение после паузы различает визиты до запуска и в периоде, повреждение позиции выявляется', async () => {
  const game = morning()
  game.command('cmd_open', { name: 'start_trading' })
  for (let i = 0; i < 7; i++) game.serveNext()
  game.command('cmd_pause', { name: 'pause_trading' })
  const writes: Delta[] = []
  const control = { stopId: '', confirmed(state: SimulationState) {
    if (state.processedVisits === 13) control.stopId = 'cmd_stop'
  } }
  const result = await simulatePeriod(game, 'cmd_partial', { ...request(game), days: 7 }, async delta => {
    writes.push(delta)
  }, unexpectedMorning, control)
  expect(result.simulation).toMatchObject({ stopReason: 'user', completedDays: 0 })
  const simulation = writes.at(-1)!.simulation!
  expect(simulation).toMatchObject({ nextVisit: 20, totalVisits: 50, processedVisits: 13,
    processedOperations: 11, receipts: 11, status: 'paused', phase: 'trading' })
  const random = ['attendance_store_001', 'customers_store_001', 'supplier_offers']
    .map((streamId, i) => ({ streamId, ...randomStream(new Uint32Array([1, 2, 3, i + 4])).state }))
  const saved = { ...game.progress(), savedAt: '2026-01-01T00:00:00.000Z', random, simulation }
  validateSave(saved)
  const restored = restoreKiosk(saved, { history: game.delta(0).entries,
    commands: [['cmd_partial', writes.at(-1)!.simulationResult!], ['cmd_stop', writes.at(-1)!.stopResult!]] })
  expect(restored.previousResult('cmd_stop', { name: 'stop_simulation', simulationId: 'cmd_partial' }))
    .toEqual({ ...result, commandId: 'cmd_stop' })
  expect(restored.previousResult('cmd_stop', { name: 'stop_simulation', simulationId: 'cmd_other' })?.status)
    .toBe('conflict')
  for (const change of [{ nextVisit: 19 }, { completedDays: 1 }, { lastConfirmedSequence: 0 }, { receipts: 14 }]) {
    expect(() => validateSave({ ...saved, simulation: { ...simulation, ...change } })).toThrow(/Позиция симуляции/)
  }
})

it('21.3. Ошибка записи паузы не отправляет успешный ответ или подтверждённую остановку', async () => {
  const game = morning()
  const updates: SimulationProgress[] = []
  const replies: CommandResult[] = []
  const run = new SimulationRun('cmd_run', state => updates.push(state))
  try {
    await expect(simulatePeriod(game, run.id, request(game), async delta => {
      if (delta.simulation?.status === 'paused') throw new Error('Сбой паузы')
      if (delta.nextVisit === 1) run.requestStop(run.id, 'cmd_stop', reply => replies.push(reply))
    }, unexpectedMorning, run)).rejects.toThrow('Сбой паузы')
  } finally {
    run.finish(updates.at(-1)!.revision)
  }
  expect(replies).toMatchObject([{ status: 'refused', reason: 'save_failed' }])
  expect(updates.some(state => state.status === 'paused')).toBe(false)
  expect(game.result(run.id)).toBeNull()
})

it('21.3. Остановка между днями не открывает следующее утро, а окончание срока имеет приоритет', async () => {
  for (const days of [1, 7]) {
    const game = morning()
    const control = { stopId: '', confirmed: () => {} }
    const writes: Delta[] = []
    const result = await simulatePeriod(game, 'cmd_evening', { ...request(game), days }, async delta => {
      writes.push(delta)
      if (delta.entries.some(e => e.type === 'day_closed')) control.stopId = 'cmd_stop'
    }, unexpectedMorning, control)
    expect(result.simulation).toMatchObject({ completedDays: 1, stopReason: days === 1 ? 'completed' : 'user' })
    expect(writes.at(-1)?.simulation).toMatchObject({ completedDays: 1, phase: 'evening', day: 1,
      status: days === 1 ? 'completed' : 'paused' })
    expect(game.dayEntries(1).filter(e => e.type === 'day_closed')).toHaveLength(1)
  }
})

it('21.3. Команда остановки привязана к запуску и имеет собственный идентификатор', () => {
  const payload = { name: 'stop_simulation', simulationId: 'cmd_run' }
  const envelope = { type: 'command', commandId: 'cmd_stop', protocolVersion: PROTOCOL_VERSION,
    sessionId: 'session', gameId: 'simulation', requestId: 'request', messageId: 'message', payload }
  expect(isStopRequest(envelope)).toBe(true)
  for (const change of [{ simulationId: '' }, { simulationId: 'cmd_stop' }, { days: 1 }]) {
    expect(isStopRequest({ ...envelope, payload: { ...payload, ...change } })).toBe(false)
  }
})

function resume(state: SimulationState) {
  return { name: 'resume_simulation', simulationId: state.id, mode: 'simulation', expectedRevision: state.revision } as const
}

it('21.4. Продолжение принимает только выбор режима для сохранённого запуска и актуальной версии', async () => {
  const game = morning()
  const writes: Delta[] = []
  await simulatePeriod(game, 'cmd_day', request(game), async d => { writes.push(d) }, unexpectedMorning,
    { stopId: 'cmd_stop', confirmed: () => {} })
  const saved = writes.at(-1)!.simulation!
  const payload = resume(saved)
  const run = new SimulationRun(saved.id, () => {}, 'cmd_resume')
  expect(run.requestStop(saved.id, 'cmd_resume', unexpectedMorning)).toBe('command_conflict')
  expect(run.stopId).toBeUndefined()
  const envelope = { type: 'command', commandId: 'cmd_resume', protocolVersion: PROTOCOL_VERSION,
    sessionId: 'session', gameId: 'simulation', requestId: 'request', messageId: 'message', payload }
  expect(isSimulationRequest(envelope)).toBe(true)
  expect(isSimulationRequest({ ...envelope, payload: { ...payload, mode: 'normal' } })).toBe(true)
  for (const change of [{ mode: 'restart' }, { simulationId: 'cmd_resume' }, { days: 7 }, { nextVisit: 1 }]) {
    expect(isSimulationRequest({ ...envelope, payload: { ...payload, ...change } })).toBe(false)
  }
  const before = game.progress()
  for (const state of [undefined, { ...saved, id: 'cmd_other' }, { ...saved, nextVisit: 1 },
    { ...saved, status: 'running' as const }, { ...saved, status: 'completed' as const }]) {
    expect(await simulatePeriod(game, 'cmd_resume', payload, unexpectedMorning, unexpectedMorning, undefined, state))
      .toMatchObject({ status: 'refused', reason: 'invalid_simulation_position' })
  }
  expect(await simulatePeriod(game, 'cmd_resume', { ...payload, expectedRevision: saved.revision - 1 },
    unexpectedMorning, unexpectedMorning, undefined, saved)).toMatchObject({ reason: 'stale_revision' })
  expect(await simulatePeriod(game, 'cmd_new', request(game), unexpectedMorning, unexpectedMorning, undefined, saved))
    .toMatchObject({ reason: 'simulation_choice_required' })
  expect(game.progress()).toEqual(before)
})

it('21.4. После остановок вечером и утром сохраняется единственный план следующего дня', async () => {
  const game = morning()
  const writes: Delta[] = []
  const save = async (delta: Delta) => { writes.push(delta) }
  const evening = { stopId: '', confirmed(state: SimulationState) {
    if (state.phase === 'evening') evening.stopId = 'cmd_stop1'
  } }
  await simulatePeriod(game, 'cmd_two', { ...request(game), days: 2 }, save, unexpectedMorning, evening)
  const first = writes.at(-1)!.simulation!
  const next = { stopId: '', confirmed(state: SimulationState) {
    if (state.phase === 'morning') next.stopId = 'cmd_stop2'
  } }
  await simulatePeriod(game, 'cmd_resume', resume(first), save, () => ({
    offers: game.snapshot().offers, plan: [], random: [],
  }), next, first)
  const second = writes.at(-1)!.simulation!
  expect(second).toMatchObject({ id: 'cmd_two', day: 2, phase: 'morning', completedDays: 1, stopCommandId: 'cmd_stop2' })
  expect(game.previousResult('cmd_stop2', { name: 'stop_simulation', simulationId: first.id })?.status).toBe('accepted')
  const done = await simulatePeriod(game, 'cmd_finish', resume(second), save, unexpectedMorning, undefined, second)
  expect(done.simulation).toMatchObject({ firstDay: 1, lastDay: 2, completedDays: 2, stopReason: 'completed' })
  expect(writes.filter(d => d.morning)).toHaveLength(1)
  expect(writes.at(-1)?.simulation?.stopCommandId).toBeUndefined()
  expect(game.dayEntries(2).filter(e => e.type === 'trading_started')).toHaveLength(1)
})

it('21.4. Сбой после сохранения визита оставляет паузу, ошибка записи выбора не подтверждает возврат', async () => {
  const game = morning()
  const writes: Delta[] = []
  const save = async (delta: Delta) => { writes.push(delta) }
  await expect(simulatePeriod(game, 'cmd_run', request(game), save, unexpectedMorning, {
    confirmed(state) { if (state.nextVisit === 4) throw new Error('Прерывание') },
  })).rejects.toThrow('Прерывание')
  const last = writes.at(-1)!.simulation!
  const loaded = restoreKiosk(game.progress(), { history: game.delta(0).entries, commands: [] })
  await recoverSimulation(loaded, last, save)
  const paused = writes.at(-1)!.simulation!
  expect(loaded.snapshot().isPaused).toBe(true)
  expect(paused).toMatchObject({ status: 'paused', nextVisit: 4, lastConfirmedSequence: last.lastConfirmedSequence })
  const choice = { ...resume(paused), mode: 'normal' } as const
  await expect(simulatePeriod(loaded, 'cmd_return', choice, async () => { throw new Error('Сбой выбора') },
    unexpectedMorning, undefined, paused)).rejects.toThrow('Сбой выбора')
  expect(loaded.result('cmd_return')).toBeNull()
  expect(loaded.progress().nextVisit).toBe(4)
  expect(await simulatePeriod(loaded, 'cmd_retry', resume(paused), save, unexpectedMorning, undefined, paused))
    .toMatchObject({ status: 'accepted', simulation: { completedDays: 1, stopReason: 'completed' } })
  expect(writes.at(-1)?.simulation).toMatchObject({ processedVisits: 50, receipts: 18 })
})
