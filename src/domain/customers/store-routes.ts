import { emptyStats, type Pair, type WaitStats } from '@shared/waiting'
import type { StoreRoute, Visit } from '@shared/economy'
import { departments, shorterLane } from '@shared/hall'

// Расписание фиксирует движение, но не наличие и не исход покупки.
// До первого расчёта к кассам подходят пять человек. Затем каждое
// освобождение места даёт следующему покупателю закончить обход.
export function storeRoutes(plan: readonly Visit[], past: WaitStats = emptyStats()): StoreRoute[] {
  const lanes: [number[], number[]] = [[], []]
  const first = plan[0]?.serviceTimeMs ?? 0
  return plan.map(({ requests, serviceTimeMs }, index) => {
    const joined = index < 5 ? Math.round(first * (0.55 + index * 0.09)) : plan[index - 5]!.serviceTimeMs
    for (const lane of lanes) {
      while (lane.length && lane[0]! <= joined) lane.shift()
    }
    const queues: Pair = [lanes[0].length, lanes[1].length]
    const lane = shorterLane(queues, past)
    if (lane === null || joined > serviceTimeMs) throw new RangeError('Нарушена очередь магазина')
    const checkout = Math.max(joined, lanes[lane].at(-1) ?? 0)
    lanes[lane].push(serviceTimeMs)
    const stops = requests.map(row => departments.findIndex(d => d.ids.some(id => id === row.productId)))
    return { entrance: Math.max(0, joined - Math.round(first * 0.55)), joined, lane, checkout, choice: { queues, past },
      departments: [...new Set(stops)] }
  })
}

export function withRoutes(plan: Visit[], past?: WaitStats): Visit[] {
  const routes = storeRoutes(plan, past)
  return plan.map((visit, index) => ({ ...visit, route: routes[index]! }))
}
