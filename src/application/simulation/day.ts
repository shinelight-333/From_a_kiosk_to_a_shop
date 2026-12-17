import { validSimulationDays, type CommandResult, type SimulationStart } from '@shared/economy'
import { purchaseFunding } from '@shared/recovery'
import { DAY_MS } from '../clock/trading'
import type { Kiosk } from '../game/kiosk'
import { minimumPurchase, type Entry } from '../journal/ledger'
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

export async function simulatePeriod(game: Kiosk, commandId: string, request: SimulationStart,
  save: Save, prepareMorning: () => MorningPlan): Promise<CommandResult> {
  // При потере ответа возвращаем итог всего запуска, в том числе досрочного.
  const previous = game.previousResult(commandId, request)
  if (previous) return previous
  const before = game.snapshot()
  const refuse = (reason: string): CommandResult => ({
    commandId, status: 'refused', reason, processedRevision: before.revision, operationIds: [],
  })
  if (!validSimulationDays(request.days) || request.confirmed !== true) return refuse('invalid_request')
  if (request.expectedRevision !== before.revision) return refuse('stale_revision')
  if (before.bankrupt) return refuse('bankrupt')
  const firstDay = before.day + (before.phase === 'evening' ? 1 : 0)

  async function step(id: string, action: { name: 'next_morning' } | { name: 'start_trading' }, morning?: MorningPlan) {
    const after = game.lastEventSequence()
    const result = game.command(id, action, morning, true, 'simulation')
    const delta = game.delta(after, id)
    if (morning && result.status === 'accepted') delta.morning = morning
    if (result.status !== 'accepted') return game.saveSimulationResult(request, { ...result, commandId }, delta, save)
    await save(delta)
    await completeChecks(game, save)
  }

  await completeChecks(game, save)
  for (let completed = 0; ; completed++) {
    const day = firstDay + completed
    const suffix = day + ':' + commandId
    // Утро готовим только после подтверждения предыдущего вечера.
    if (completed > 0 || before.phase === 'evening') {
      const error = await step('morning:' + suffix, { name: 'next_morning' }, prepareMorning())
      if (error) return error
    }
    if (completed > 0 || before.phase !== 'trading') {
      const error = await step('open:' + suffix, { name: 'start_trading' })
      if (error) return error
    }
    await serveUntil(game, DAY_MS, save, 'simulation')
    const after = game.lastEventSequence()
    const id = 'close:' + suffix
    const close = game.command(id, { name: 'finish_trading' }, undefined, true, 'simulation')
    const delta = game.delta(after, id)
    const evening = game.snapshot()
    if (close.status !== 'accepted' || evening.phase !== 'evening' || evening.day !== day) {
      throw new Error('Не удалось завершить день симуляции')
    }
    if (evening.bankrupt || completed + 1 === request.days) {
      const minimum = minimumPurchase(evening)
      return game.saveSimulationResult(request, {
        commandId, status: 'accepted', processedRevision: evening.revision, operationIds: [],
        simulation: {
          firstDay, lastDay: day, requestedDays: request.days, completedDays: completed + 1,
          stopReason: evening.bankrupt ? 'bankrupt' : 'completed',
          missingCash: evening.bankrupt ? minimum - purchaseFunding(evening, minimum).available : 0,
        },
      }, delta, save)
    }
    await save(delta)
  }
}
