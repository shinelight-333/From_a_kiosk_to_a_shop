import { firstMorning } from '@application/game/first-morning'
import { isSnapshotQuery, PROTOCOL_VERSION, type SnapshotResult } from '@contracts/worker-messages'

self.onmessage = ({ data }: MessageEvent<unknown>) => {
  if (!isSnapshotQuery(data)) {
    self.postMessage({ protocolVersion: PROTOCOL_VERSION, messageId: crypto.randomUUID(),
      type: 'error', payload: { code: 'invalid_query' } })
    return
  }

  self.postMessage({
    protocolVersion: PROTOCOL_VERSION,
    messageId: crypto.randomUUID(),
    requestId: data.requestId,
    type: 'query_result',
    payload: firstMorning(),
  } satisfies SnapshotResult)
}
