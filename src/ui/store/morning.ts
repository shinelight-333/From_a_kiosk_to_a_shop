import { create } from 'zustand'
import type { SaveFailure, SaveView } from '@contracts/save'
import { deliveryEnd, receiveFeedback, type Feed } from './feedback'

interface GameState {
  feed: Feed
  view: SaveView | null
  pending: string
  error: SaveFailure | null
}

export const useGame = create<GameState>(() => ({
  feed: { notices: [], deliveries: {} },
  view: null, pending: 'Загрузка игры…', error: null,
}))

export function skipDelivery(storeId: string) {
  const { feed } = useGame.getState()
  const deliveries = { ...feed.deliveries }
  delete deliveries[storeId]
  useGame.setState({ feed: { ...feed, deliveries } })
}

export function receiveView(view: SaveView) {
  const previous = useGame.getState()
  const feed = receiveFeedback(previous.feed, previous.view, view, performance.now())
  useGame.setState({ view, feed, pending: '', error: null })
  for (const [id, run] of Object.entries(feed.deliveries)) {
    if (!run || previous.feed.deliveries[id] === run) continue
    window.setTimeout(() => {
      if (useGame.getState().feed.deliveries[id] === run) skipDelivery(id)
    }, Math.max(0, deliveryEnd(run) - performance.now()))
  }
}
