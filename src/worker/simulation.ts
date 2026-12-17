import type { SimulationControl } from '@application/simulation/day'
import type { CommandResult, SimulationProgress, SimulationState } from '@shared/economy'

export function progress(state: SimulationState, stopping = false): SimulationProgress {
  return { ...state, stopping, percent: Math.floor(100 * state.completedDays / state.requestedDays),
    remainingVisits: state.totalVisits - state.nextVisit,
    remainingFullDays: state.requestedDays - state.completedDays - Number(state.phase !== 'evening') }
}

// Пока Worker ждёт IndexedDB, таймер сообщает только последнюю подтверждённую позицию.
export class SimulationRun implements SimulationControl {
  stopId?: string
  private last?: SimulationState
  private timer?: ReturnType<typeof setInterval>
  private reply?: (result: CommandResult) => void

  constructor(readonly id: string, private readonly publish: (state: SimulationProgress) => void,
    private readonly commandId = id) {}

  private report() {
    if (this.last) this.publish(progress(this.last, !!this.stopId && this.last.status === 'running'))
  }

  confirmed(state: SimulationState) {
    const first = !this.last
    this.last = state
    if (first) this.timer = setInterval(() => this.report(), 250)
    if (first || state.status !== 'running') this.report()
  }

  requestStop(simulationId: string, commandId: string, reply: (result: CommandResult) => void) {
    if (simulationId !== this.id) return 'wrong_simulation'
    if (commandId === this.commandId) return 'command_conflict'
    if (this.stopId) return 'stop_pending'
    this.stopId = commandId
    this.reply = reply
    this.report()
  }

  finish(revision: number, result?: CommandResult) {
    clearInterval(this.timer)
    if (!this.stopId || !this.reply) return
    const base = { commandId: this.stopId, operationIds: [], processedRevision: revision }
    if (result?.simulation?.stopReason === 'user' && this.last?.status === 'paused') {
      this.reply({ ...base, status: 'accepted', simulation: result.simulation })
    } else {
      this.reply({ ...base, status: 'refused', reason: result ? 'simulation_finished' : 'save_failed' })
    }
  }
}
