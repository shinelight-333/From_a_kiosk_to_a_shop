import type { SavedGame } from '@application/ports/save'
import type { Customer, Outcome } from '@contracts/world'
import { arrivalTime, type VisitResult } from '@shared/economy'

export function outcome(row: VisitResult, index: number): Outcome {
  return {
    number: index + 1, time: row.serviceTimeMs, outcome: row.outcome,
    revenue: row.requests.reduce((sum, item) =>
      sum + (item.offers[0]?.retailPrice ?? 0) * item.purchasedQuantity, 0),
    items: row.requests.map(({ productId, requestedQuantity, purchasedQuantity, status, offers }) =>
      ({ productId, requestedQuantity, purchasedQuantity, status, price: offers[0]?.retailPrice ?? 0 })),
  }
}

export function visibleQueue(save: SavedGame, ms: number): Customer[] {
  if (save.day.phase !== 'trading') return []
  const { plan, nextVisit } = save
  return plan.slice(nextVisit, nextVisit + 5).flatMap((visit, offset) => {
    const index = nextVisit + offset
    const arrives = arrivalTime(plan,index)
    if (arrives > ms) return []
    return [{ number: index + 1, arrives, service: visit.serviceTimeMs,
      requests: visit.requests.map(({ productId, requestedQuantity }) => ({ productId, requestedQuantity })) }]
  })
}
