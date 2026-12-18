import type { StoreRoute } from './economy'
import { FIRST } from './network'

export const WAIT_DAYS = 3
export type Pair = [number, number]
export interface WaitStats { ms: Pair, visits: Pair }
export interface WaitDay extends WaitStats { day: number }
export type Waiting = Record<string, { days: WaitDay[], basis?: WaitStats }>
export interface Choice { queues: Pair, past: WaitStats }

export const emptyStats = (): WaitStats => ({ ms: [0, 0], visits: [0, 0] })

export function totals(days: readonly WaitDay[] = []) {
  const result = emptyStats()
  for (const row of days) for (const i of [0, 1] as const) {
    result.ms[i] += row.ms[i]
    result.visits[i] += row.visits[i]
  }
  return result
}

// Сравнение средних без округления. Длительность и количество наблюдений ограничены тремя днями.
export function preference({ ms, visits }: WaitStats) {
  if (!visits[0] || !visits[1]) return 'missing'
  const difference = ms[0] * visits[1] - ms[1] * visits[0]
  return difference > 0 ? 'second' : difference < 0 ? 'first' : 'equal'
}

export function average(stats: WaitStats, lane: 0 | 1) {
  const count = stats.visits[lane]
  return count ? (stats.ms[lane] / count).toLocaleString('ru-RU', { maximumFractionDigits: 3 }) + ' мс' : 'Нет данных'
}

export function tieReason(past: WaitStats) {
  switch (preference(past)) {
    case 'missing': return 'Для сравнения не хватает данных. При равной очереди выбирают кассу № 1.'
    case 'equal': return 'Средние совпали. При равной очереди выбирают кассу № 1.'
    case 'first': return 'У кассы № 1 в среднем ждали меньше.'
    case 'second': return 'У кассы № 2 в среднем ждали меньше.'
  }
}

export function explainChoice({ queues, past }: Choice) {
  return queues[0] === queues[1] ? 'Очереди равны. ' + tieReason(past) :
    'Здесь очередь короче. Прошлое ожидание не влияет на выбор.'
}

export function validStats(stats: WaitStats, days = WAIT_DAYS) {
  return !!stats && Array.isArray(stats.ms) && Array.isArray(stats.visits) &&
    stats.ms.length === 2 && stats.visits.length === 2 && stats.visits[0] + stats.visits[1] <= 140 * days &&
    ([0, 1] as const).every(i => Number.isSafeInteger(stats.ms[i]) && Number.isSafeInteger(stats.visits[i]) &&
      stats.visits[i] >= 0 && stats.ms[i] >= 0 && stats.ms[i] <= 120000 * stats.visits[i])
}

export function sameStats(a: WaitStats, b: WaitStats) {
  return validStats(a) && a.ms[0] === b.ms[0] && a.ms[1] === b.ms[1] &&
    a.visits[0] === b.visits[0] && a.visits[1] === b.visits[1]
}

export function recordDay(waiting: Waiting, day: number, visits: readonly { storeId?: string, route?: StoreRoute }[]) {
  const rows = new Map<string, WaitDay>()
  for (const { route, storeId = FIRST } of visits) {
    if (!route) continue
    const row = rows.get(storeId) ?? { day, ...emptyStats() }
    row.ms[route.lane] += route.checkout - route.joined
    row.visits[route.lane]++
    rows.set(storeId, row)
  }
  const next = { ...waiting }
  for (const [id, row] of rows) {
    const current = waiting[id]
    next[id] = { ...current, days: [...(current?.days ?? []), row].slice(-WAIT_DAYS) }
  }
  return next
}
