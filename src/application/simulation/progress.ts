import type { SimulationState } from '@shared/economy'
import type { Delta, Progress } from '../ports/save'

export function startPosition(id: string, requestedDays: number, current: Progress): SimulationState {
  const { day, plan, nextVisit } = current
  return {
    id, gameId: day.gameId, startDay: day.day + Number(day.phase === 'evening'), requestedDays,
    completedDays: 0, day: day.day, phase: day.phase, gameTimeMs: day.gameTimeMs,
    nextVisit, totalVisits: plan.length, revision: day.revision,
    firstSequence: day.lastEventSequence + 1, lastConfirmedSequence: day.lastEventSequence,
    processedVisits: 0, receipts: 0, supplies: 0, processedOperations: 0, status: 'running',
  }
}

// Счётчики запуска начинаются с нуля даже при старте посреди дня.
// Позиция в очереди при этом учитывает и визиты до запуска.
export function nextPosition(previous: SimulationState, delta: Delta): SimulationState {
  const { day, entries, nextVisit, morning } = delta
  const next = { ...previous, day: day.day, phase: day.phase, gameTimeMs: day.gameTimeMs,
    nextVisit, totalVisits: morning?.plan.length ?? previous.totalVisits, revision: day.revision,
    lastConfirmedSequence: day.lastEventSequence }
  for (const entry of entries) {
    if ('visit' in entry) next.processedVisits++
    if ('sequence' in entry) next.processedOperations++
    if (entry.type === 'sale') next.receipts++
    if (entry.type === 'purchase') next.supplies++
    if (entry.type === 'day_closed') next.completedDays++
  }
  const result = delta.simulationResult?.result
  if (result) {
    const reason = result.simulation?.stopReason
    next.status = reason === 'user' ? 'paused' : reason === 'normal' ? 'returned' : reason ?? 'refused'
  }
  return next
}
