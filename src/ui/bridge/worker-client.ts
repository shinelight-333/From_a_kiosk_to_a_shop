import type { SaveAction, SaveFailure, SaveView } from '@contracts/save'
import { PROTOCOL_VERSION } from '@contracts/worker-messages'
import { record } from '@contracts/economy'

export function connect(worker: Worker, update: (view: SaveView) => void,
  status: (text: string) => void, fail: (error: SaveFailure) => void) {
  let view: SaveView | null = null
  let pending = true
  const unavailable = () => fail({ code: 'worker',
    message: 'Не удалось получить ответ от игры. После загрузки проверьте последнюю запись.' })
  let timer = window.setTimeout(unavailable, 15_000)
  worker.onerror = worker.onmessageerror = unavailable
  worker.onmessage = ({ data }: MessageEvent<unknown>) => {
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
  return {
    send(name: SaveAction) {
      if (pending) return
      pending = true
      status(name === 'transfer' ? 'Запрашиваем управление…' : 'Ожидается сохранение')
      timer = window.setTimeout(unavailable, 15_000)
      post(name)
    },
    close() {
      window.clearTimeout(timer)
      worker.onmessage = worker.onerror = worker.onmessageerror = null
      worker.terminate()
    },
  }
}
