import type { Feedback, SaveView } from '@contracts/save'
import type { SupplierId } from '@shared/economy'
import type { ProductId } from '@shared/product'

type Message = Extract<Feedback, { type: 'decision' }> & { count: number }
export interface Delivery {
  delivery: number
  suppliers: SupplierId[]
  deliveredProducts: ProductId[][]
}
export interface Feed {
  notices: Message[]
  deliveries: Partial<Record<string, Delivery>>
}

export const deliveryEnd = (run: Delivery) => run.delivery + run.suppliers.length * 4200

// Время показа общее для всех экранов точки. Пропуск убирает только её машины.
export function receiveFeedback(feed: Feed, previous: SaveView | null, view: SaveView, now: number): Feed {
  const game = view.snapshot
  const old = previous?.snapshot
  const same = game && old && old.gameId === game.gameId && game.day === old.day && view.sessionId === previous?.sessionId
  const next: Feed = same ? feed : { notices: [], deliveries: {} }
  if (!game || !view.owner) return { notices: [], deliveries: {} }
  if (!view.feedback?.length && game.phase !== 'evening') return next
  const deliveries: Feed['deliveries'] = game.phase === 'evening' ? {} : { ...next.deliveries }
  let notices = next.notices
  let through = same && old ? old.lastEventSequence : 0
  for (const row of view.feedback ?? []) {
    if (row.sequence <= through || row.sequence > game.lastEventSequence) continue
    through = row.sequence
    if (row.type === 'delivery') {
      if (game.phase === 'evening') continue
      const active = deliveries[row.storeId]
      deliveries[row.storeId] = active && deliveryEnd(active) > now
        ? { delivery: active.delivery, suppliers: [...active.suppliers, row.supplier],
          deliveredProducts: [...active.deliveredProducts, row.products] }
        : { delivery: now, suppliers: [row.supplier], deliveredProducts: [row.products] }
    } else {
      const prior = notices.find(item => item.storeId === row.storeId && item.product === row.product &&
        item.evaluation.result === row.evaluation.result && item.evaluation.actualSupplierId === row.evaluation.actualSupplierId)
      notices = [{ ...row, count: (prior?.count ?? 0) + 1 }, ...notices.filter(item => item !== prior)]
    }
  }
  return { notices, deliveries }
}
