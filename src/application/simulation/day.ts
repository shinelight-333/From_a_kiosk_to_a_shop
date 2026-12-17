import type { CommandResult, SimulationStart } from '@shared/economy'
import { DAY_MS } from '../clock/trading'
import type { Kiosk } from '../game/kiosk'
import type { Entry } from '../journal/ledger'
import type { Delta, MorningPlan } from '../ports/save'

type Save = (delta: Delta) => Promise<void>

// Сначала сохраняем чек с очередью проверок, затем каждое решение вместе с оплатой.
export async function completeChecks(game: Kiosk, save: Save) {
  for (;;) {
    const after = game.lastEventSequence()
    if (!game.checkNextRule()) return
    await save(game.delta(after))
  }
}

export async function serveUntil(game: Kiosk, until: number, save: Save, mode: Entry['executionMode'] = 'normal') {
  await completeChecks(game, save)
  while ((game.nextServiceTime() ?? Infinity) <= until) {
    const after = game.lastEventSequence()
    if (!game.serveNext(true, mode)) throw new Error('Визит вне торгового дня')
    await save(game.delta(after))
    await completeChecks(game, save)
  }
}

export async function simulateDay(game: Kiosk, commandId: string, request: SimulationStart,
  save: Save, prepareMorning: () => MorningPlan): Promise<CommandResult> {
  const finish = { name: 'finish_trading' } as const
  // При потере ответа повтор запроса не должен открыть следующее утро.
  if (game.result(commandId)) return game.command(commandId, finish, undefined, true, request)
  const before = game.snapshot()
  const refuse = (reason: string): CommandResult => ({
    commandId, status: 'refused', reason, processedRevision: before.revision, operationIds: [],
  })
  if (request.expectedRevision !== before.revision) return refuse('stale_revision')
  if (before.bankrupt && before.phase !== 'trading') return refuse('bankrupt')

  async function step(id: string, action: { name: 'next_morning' } | { name: 'start_trading' } | typeof finish,
    morning?: MorningPlan) {
    const after = game.lastEventSequence()
    const result = game.command(id, action, morning, true, request)
    const delta = game.delta(after, id)
    if (morning && result.status === 'accepted') delta.morning = morning
    await save(delta)
    await completeChecks(game, save)
    return result
  }

  await completeChecks(game, save)
  if (before.phase === 'evening') {
    const result = await step('morning:' + commandId, { name: 'next_morning' }, prepareMorning())
    if (result.status !== 'accepted') return { ...result, commandId }
  }
  if (before.phase !== 'trading') {
    const result = await step('open:' + commandId, { name: 'start_trading' })
    if (result.status !== 'accepted') return { ...result, commandId }
  }
  await serveUntil(game, DAY_MS, save, 'simulation')
  return step(commandId, finish)
}
