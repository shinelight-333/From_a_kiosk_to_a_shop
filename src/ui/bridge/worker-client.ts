import { isNetworkMode } from '@shared/network'
import type { JournalReplies, JournalRequest } from '@shared/journal'
import type { PeriodReport } from '@shared/finance'
import type { AccountRow } from '@contracts/world'
import type { SaveAction, SaveFailure, SaveView } from '@contracts/save'
import { PROTOCOL_VERSION } from '@contracts/worker-messages'
import { record } from '@contracts/economy'
import type { CommandResult, PlayerAction, SimulationAction, SimulationProgress } from '@shared/economy'

export function connect(worker: Worker, update: (view: SaveView) => void,
  status: (text: string) => void, fail: (error: SaveFailure) => void) {
  let view: SaveView | null = null
  const queries = new Map<string, (payload: unknown) => void>()
  const callbacks = new Map<string, (result: CommandResult) => void>()
  let pending = true
  const unavailable = () => fail({ code: 'worker',
    message: 'Не удалось получить ответ от игры. После загрузки проверьте последнюю запись.' })
  let timer = window.setTimeout(unavailable, 15_000)
  worker.onerror = worker.onmessageerror = unavailable
  worker.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (record(data) && data.type === 'simulation_progress') {
      if (!view?.snapshot || data.protocolVersion !== PROTOCOL_VERSION || data.sessionId !== view.sessionId ||
        data.gameId !== view.snapshot.gameId || !record(data.payload) || data.payload.gameId !== data.gameId ||
        typeof data.payload.id !== 'string' || typeof data.payload.revision !== 'number' ||
        data.payload.revision < (view.simulation?.revision ?? view.snapshot.revision)) return
      // Конечная позиция приходит вместе с новым снимком в storage_result.
      if (data.payload.status !== 'running') return
      view = { ...view, simulation: data.payload as unknown as SimulationProgress }
      delete view.feedback
      update(view)
      return
    }
    if (record(data) && data.protocolVersion === PROTOCOL_VERSION && typeof data.requestId === 'string') {
      const receive = queries.get(data.requestId)
      if (receive) {
        queries.delete(data.requestId)
        if (data.type === 'query_result' &&
          data.gameId === view?.snapshot?.gameId && data.sessionId === view?.sessionId) receive(data.payload)
        else unavailable()
        return
      }
      const callback = callbacks.get(data.requestId)
      if (callback) {
        callbacks.delete(data.requestId)
        const result = data.type === 'commit_batch' && record(data.payload)
          ? data.payload.commandResult : data.payload
        if (record(result) && result.commandId === data.commandId &&
          data.sessionId === view?.sessionId && data.gameId === view?.snapshot?.gameId) {
          callback(result as unknown as CommandResult)
        } else unavailable()
      }
      return
    }
    if (!record(data) || typeof data.type !== 'string' || !data.type.startsWith('storage_')) return
    if (data.type === 'storage_status' && typeof data.payload === 'string') {
      status(data.payload)
      return
    }
    window.clearTimeout(timer)
    pending = false
    const payload = data.payload
    if (data.type === 'storage_error' && record(payload) && typeof payload.message === 'string') {
      fail({ code: String(payload.code), message: payload.message })
    } else if (data.type === 'storage_result' && record(payload) && typeof payload.sessionId === 'string'
      && typeof payload.owner === 'boolean' && (payload.snapshot === null || (record(payload.snapshot)
        && Array.isArray(payload.snapshot.stock) && typeof payload.snapshot.gameId === 'string'
        && ['morning', 'trading', 'evening'].includes(String(payload.snapshot.phase))))) {
      view = payload as unknown as SaveView
      update(view)
      visibility()
    } else unavailable()
  }

  let tabId = crypto.randomUUID() as string
  try {
    tabId = sessionStorage.getItem('kiosk.tab') || tabId
    sessionStorage.setItem('kiosk.tab', tabId)
  } catch { /* При недоступной sessionStorage права проверяет база. */ }

  function post(name: SaveAction) {
    worker.postMessage({ type: 'storage', name, tabId, protocolVersion: PROTOCOL_VERSION,
      messageId: crypto.randomUUID(), requestId: crypto.randomUUID(),
      sessionId: view?.sessionId, gameId: view?.snapshot?.gameId ?? null, confirmed: name === 'restart' })
  }
  post('open')
  function command(payload: PlayerAction | SimulationAction, done?: (result: CommandResult) => void) {
    if (!view?.owner || !view.snapshot) return
    const requestId = crypto.randomUUID()
    if (done) callbacks.set(requestId, done)
    worker.postMessage({ type: 'command', protocolVersion: PROTOCOL_VERSION, requestId,
      gameId: view.snapshot.gameId, sessionId: view.sessionId, messageId: crypto.randomUUID(),
      commandId: 'cmd_' + crypto.randomUUID(), payload })
  }
  let stopping = false
  function visibility() {
    if (!stopping && document.hidden && view?.owner && view.simulation?.status !== 'running' &&
      view.snapshot?.phase === 'trading' && !view.snapshot.isPaused) {
      stopping = true
      command({ name: 'pause_trading' }, () => { stopping = false })
    }
  }
  document.addEventListener('visibilitychange', visibility)
  function query(payload: JournalRequest | { name: 'get_day_history', day: number } |
    { name: 'get_period_report', start: number, end: number }, receive: (data: unknown) => void) {
    if (!view?.snapshot) return
    const requestId = crypto.randomUUID()
    queries.set(requestId, receive)
    worker.postMessage({ type: 'query', protocolVersion: PROTOCOL_VERSION, requestId,
      gameId: view.snapshot.gameId, sessionId: view.sessionId, messageId: crypto.randomUUID(),
      payload })
    return () => { queries.delete(requestId) }
  }
  return {
    command,
    journal<Q extends JournalRequest>(request: Q, receive: (result: JournalReplies[Q['name']]) => void) {
      return query(request, result => {
        if (record(result)) receive(result as unknown as JournalReplies[Q['name']])
        else unavailable()
      })
    },
    history(day: number, receive: (rows: AccountRow[]) => void) {
      return query({ name: 'get_day_history', day }, rows => Array.isArray(rows) ? receive(rows) : unavailable())
    },
    report(start: number, end: number, receive: (report: PeriodReport) => void) {
      return query({ name: 'get_period_report', start, end }, report => {
        if (record(report) && report.start === start && report.end === end && Array.isArray(report.goods)) {
          receive(report as unknown as PeriodReport)
        } else unavailable()
      })
    },
    send(name: SaveAction) {
      if (isNetworkMode(name)) {
        if (view?.owner && view.network) post(name)
        return
      }
      if (pending) return
      pending = true
      status(name === 'transfer' ? 'Запрашиваем управление…' : 'Ожидается сохранение')
      timer = window.setTimeout(unavailable, 15_000)
      post(name)
    },
    close() {
      document.removeEventListener('visibilitychange', visibility)
      callbacks.clear()
      queries.clear()
      window.clearTimeout(timer)
      worker.onmessage = worker.onerror = worker.onmessageerror = null
      worker.terminate()
    },
  }
}
