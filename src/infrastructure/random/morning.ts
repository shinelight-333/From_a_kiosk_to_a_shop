import { totals } from '@shared/waiting'
import { branches } from '@shared/network'
import type { MorningPlan, SavedGame } from '@application/ports/save'
import { stockForMorning } from '@domain/development/store-upgrade'
import { planVisits } from '@domain/customers/visits'
import { firstDayOffers } from '@domain/purchasing/purchase'
import { randomStream } from './xoshiro'

// Продвигаем копии потоков. Отказ и сбой записи оставляют исходные состояния прежними.
export function prepareMorning(save: SavedGame): MorningPlan {
  const random = structuredClone(save.random)
  function resume(id: string) {
    const row = random.find(item => item.streamId === id)!
    const stream = randomStream(new Uint32Array(row.currentState))
    return (count: number) => {
      const choice = stream.draw(count)
      row.currentState = stream.state.currentState
      return choice
    }
  }
  const discount = resume('supplier_offers')
  const offers = firstDayOffers(stockForMorning(save.day.stock, save.day), () => 500 * (1 + discount(3)),
    save.day.discountFrom !== undefined && save.day.day + 1 >= save.day.discountFrom)
  const plan = planVisits(resume('attendance_store_001'), resume('customers_store_001'), !!save.day.storeOpeningDay,
    totals(save.day.waiting?.[save.day.storeId]?.days))
    .map(visit => ({ ...visit, id: 'day_' + (save.day.day + 1) + '_' + visit.id }))
  for (const { storeId } of branches(save.day)) {
    // У каждой точки независимые потоки.
    for (const streamId of ['attendance_' + storeId, 'customers_' + storeId]) {
      if (!random.some(row => row.streamId === streamId)) random.push({ streamId, ...randomStream().state })
    }
    const other = planVisits(resume('attendance_' + storeId), resume('customers_' + storeId), true,
      totals(save.day.waiting?.[storeId]?.days))
    plan.push(...other.map(v => ({ ...v, storeId, id: 'day_' + (save.day.day + 1) + '_' + storeId + '_' + v.id })))
    // Стабильная сортировка сохраняет при равенстве порядок точек, затем номер визита.
    plan.sort((a, b) => a.serviceTimeMs - b.serviceTimeMs)
  }
  return { plan, offers, random }
}
