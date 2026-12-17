import { validSimulationDays, type CommandResult, type SimulationRequest, type SimulationState } from '@shared/economy'
import { purchaseFunding } from '@shared/recovery'
import { DAY_MS } from '../clock/trading'
import type { Kiosk } from '../game/kiosk'
import { minimumPurchase, type Entry } from '../journal/ledger'
import { intact, validPosition } from '../persistence/validate'
import type { Delta, MorningPlan } from '../ports/save'
import { nextPosition, startPosition } from './progress'

type Save = (delta: Delta) => Promise<void>
export interface SimulationControl {
  stopId?: string
  confirmed: (position: SimulationState) => void
}

// Сначала сохраняем чек с очередью проверок, затем каждое решение вместе с оплатой.
export async function completeChecks(game: Kiosk, save: Save) {
  for (;;) {
    const after = game.lastEventSequence()
    if (!game.checkNextRule()) return
    await save(game.delta(after))
  }
}

export async function serveUntil(game: Kiosk, until: number, save: Save, mode: Entry['executionMode'] = 'normal',
  control?: SimulationControl) {
  await completeChecks(game, save)
  while ((game.nextServiceTime() ?? Infinity) <= until) {
    if (control?.stopId) return
    const after = game.lastEventSequence()
    if (!game.serveNext(true, mode)) throw new Error('Визит вне торгового дня')
    await save(game.delta(after))
    await completeChecks(game, save)
  }
}

// После сбоя завершаем только уже назначенные проверки. Следующий визит ждёт решения игрока.
export async function recoverSimulation(game: Kiosk, saved: SimulationState, persist: Save) {
  if (saved.status !== 'running') return
  intact(validPosition(saved, game.progress()), 'Невозможно восстановить позицию симуляции.')
  let position = saved
  await completeChecks(game, async delta => {
    const simulation = nextPosition(position, delta)
    await persist({ ...delta, simulation })
    position = simulation
  })
  const after = game.lastEventSequence()
  const pauseId = position.phase === 'trading' && !game.snapshot().isPaused
    ? 'recover:' + position.id + ':' + position.revision : undefined
  if (pauseId) game.command(pauseId, { name: 'pause_trading' }, undefined, true, 'simulation')
  const delta = game.delta(after, pauseId)
  await persist({ ...delta, simulation: { ...nextPosition(position, delta), status: 'paused' } })
}

export async function simulatePeriod(game: Kiosk, commandId: string, request: SimulationRequest,
  persist: Save, prepareMorning: () => MorningPlan, control?: SimulationControl,
  saved?: SimulationState): Promise<CommandResult> {
  // При потере ответа возвращаем итог всего запуска, в том числе досрочного.
  const previous = game.previousResult(commandId, request)
  if (previous) return previous
  const before = game.snapshot()
  const refuse = (reason: string): CommandResult => ({
    commandId, status: 'refused', reason, processedRevision: before.revision, operationIds: [],
  })
  if (request.expectedRevision !== before.revision) return refuse('stale_revision')
  if (before.bankrupt) return refuse('bankrupt')
  let position: SimulationState
  if (request.name === 'start_simulation') {
    if (!validSimulationDays(request.days) || request.confirmed !== true) return refuse('invalid_request')
    if (saved?.status === 'paused' || saved?.status === 'running') return refuse('simulation_choice_required')
    position = startPosition(commandId, request.days, game.progress())
  } else {
    if (request.mode !== 'normal' && request.mode !== 'simulation') return refuse('invalid_request')
    if (saved?.status !== 'paused' || saved.id !== request.simulationId || commandId === saved.id ||
      !validPosition(saved, game.progress())) return refuse('invalid_simulation_position')
    position = { ...saved, status: 'running' }
    delete position.stopCommandId
  }
  const { startDay: firstDay, requestedDays } = position

  async function save(delta: Delta) {
    const simulation = nextPosition(position, delta)
    if (simulation.status === 'paused' && control?.stopId) simulation.stopCommandId = control.stopId
    await persist({ ...delta, simulation })
    position = simulation
    control?.confirmed(position)
  }

  function pause(reason: 'normal' | 'user' = 'user') {
    const after = game.lastEventSequence()
    const id = 'pause:' + commandId
    const trading = reason === 'user' && position.phase === 'trading'
    if (trading) game.command(id, { name: 'pause_trading' }, undefined, true, 'simulation')
    const delta = game.delta(after, trading ? id : undefined)
    return game.saveSimulationResult(request, {
      commandId, status: 'accepted', processedRevision: delta.day.revision, operationIds: [],
      simulation: { firstDay, lastDay: position.day, requestedDays,
        completedDays: position.completedDays, stopReason: reason, missingCash: 0 },
    }, delta, save, control?.stopId)
  }

  async function step(id: string, action: { name: 'next_morning' } | { name: 'start_trading' }, morning?: MorningPlan) {
    const after = game.lastEventSequence()
    const result = game.command(id, action, morning, true, 'simulation')
    const delta = game.delta(after, id)
    if (morning && result.status === 'accepted') delta.morning = morning
    if (result.status !== 'accepted') return game.saveSimulationResult(request, { ...result, commandId }, delta, save)
    await save(delta)
    await completeChecks(game, save)
  }

  if (request.name === 'resume_simulation' && request.mode === 'normal') return pause('normal')
  await save(game.delta(game.lastEventSequence()))
  await completeChecks(game, save)
  for (;;) {
    if (control?.stopId) return pause()
    const { completedDays: completed, phase } = position
    const day = firstDay + completed
    const suffix = day + ':' + position.id
    // Утро готовим только после подтверждения предыдущего вечера.
    if (phase === 'evening') {
      const error = await step('morning:' + suffix, { name: 'next_morning' }, prepareMorning())
      if (error) return error
      if (control?.stopId) return pause()
    }
    if (phase !== 'trading') {
      const error = await step('open:' + suffix, { name: 'start_trading' })
      if (error) return error
    }
    await serveUntil(game, DAY_MS, save, 'simulation', control)
    if (control?.stopId) return pause()
    const after = game.lastEventSequence()
    const id = 'close:' + suffix
    const close = game.command(id, { name: 'finish_trading' }, undefined, true, 'simulation')
    const delta = game.delta(after, id)
    const evening = game.snapshot()
    if (close.status !== 'accepted' || evening.phase !== 'evening' || evening.day !== day) {
      throw new Error('Не удалось завершить день симуляции')
    }
    if (evening.bankrupt || completed + 1 === requestedDays) {
      const minimum = minimumPurchase(evening)
      return game.saveSimulationResult(request, {
        commandId, status: 'accepted', processedRevision: evening.revision, operationIds: [],
        simulation: {
          firstDay, lastDay: day, requestedDays, completedDays: completed + 1,
          stopReason: evening.bankrupt ? 'bankrupt' : 'completed',
          missingCash: evening.bankrupt ? minimum - purchaseFunding(evening, minimum).available : 0,
        },
      }, delta, save)
    }
    await save(delta)
  }
}
