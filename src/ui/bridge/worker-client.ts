import {
  isSnapshotResult, PROTOCOL_VERSION, type MorningSnapshot, type SnapshotQuery,
} from '@contracts/worker-messages'

export function requestMorning(worker: Worker, receive: (snapshot: MorningSnapshot | null) => void) {
  const requestId = crypto.randomUUID()
  const timeout = window.setTimeout(() => finish(null), 10_000)

  function detach() {
    window.clearTimeout(timeout)
    worker.onmessage = worker.onerror = worker.onmessageerror = null
  }

  function finish(snapshot: MorningSnapshot | null) {
    detach()
    receive(snapshot)
  }

  worker.onerror = worker.onmessageerror = () => finish(null)
  worker.onmessage = ({ data }: MessageEvent<unknown>) => {
    finish(isSnapshotResult(data) && data.requestId === requestId ? data.payload : null)
  }

  worker.postMessage({
    protocolVersion: PROTOCOL_VERSION,
    messageId: crypto.randomUUID(),
    requestId,
    type: 'query',
    payload: { name: 'get_game_snapshot' },
  } satisfies SnapshotQuery)

  return detach
}
