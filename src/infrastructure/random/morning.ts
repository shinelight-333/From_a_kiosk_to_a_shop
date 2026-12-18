import { SECOND } from '@shared/network'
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
  const plan = planVisits(resume('attendance_store_001'), resume('customers_store_001'), !!save.day.storeOpeningDay)
    .map(visit => ({ ...visit, id: 'day_' + (save.day.day + 1) + '_' + visit.id }))
  if (save.day.second) {
    // Собственные потоки второй точки не меняют будущие корзины первой.
    for (const streamId of ['attendance_' + SECOND, 'customers_' + SECOND]) {
      if (!random.some(row => row.streamId === streamId)) random.push({ streamId, ...randomStream().state })
    }
    const other = planVisits(resume('attendance_' + SECOND), resume('customers_' + SECOND), true)
    plan.push(...other.map(v => ({ ...v, storeId: SECOND, id: 'day_' + (save.day.day + 1) + '_' + SECOND + '_' + v.id })))
    // Стабильная сортировка сохраняет при равенстве порядок точек, затем номер визита.
    plan.sort((a, b) => a.serviceTimeMs - b.serviceTimeMs)
  }
  return { plan, offers, random }
}
