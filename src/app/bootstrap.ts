import type { ReadJournal } from '@shared/journal'
import type { PeriodReport } from '@shared/finance'
import type { AccountRow } from '@contracts/world'
import type { SaveAction } from '@contracts/save'
import type { PlayerAction, CommandResult, SimulationStart, SimulationStop } from '@shared/economy'
import { connect } from '@ui/bridge/worker-client'
import { receiveView, useGame } from '@ui/store/morning'

let client: ReturnType<typeof connect> | undefined

export function bootstrap() {
  client?.close()
  useGame.setState({ pending: 'Загрузка игры…', view: null, error: null })
  try {
    const worker = new Worker(new URL('../worker/game.worker.ts', import.meta.url), { type: 'module' })
    client = connect(worker,
      receiveView,
      pending => useGame.setState({ pending }),
      error => {
        client?.close()
        useGame.setState({ pending: '', error })
      })
  } catch {
    useGame.setState({ pending: '', error: { code: 'worker', message: 'Не удалось запустить игру.' } })
  }
}

export const journal: ReadJournal = (request, receive) => client?.journal(request, receive)

export function report(start: number, end: number, receive: (report: PeriodReport) => void) {
  return client?.report(start, end, receive)
}

export function history(day: number, receive: (rows: AccountRow[]) => void) {
  return client?.history(day, receive)
}

export function send(name: SaveAction) { client?.send(name) }
export function command(action: PlayerAction | SimulationStart | SimulationStop, done?: (result: CommandResult) => void) {
  client?.command(action, done)
}

if (import.meta.hot) import.meta.hot.dispose(() => client?.close())
