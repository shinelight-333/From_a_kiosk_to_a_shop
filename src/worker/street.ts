import { numberOf } from '@shared/network'
import type { Entry } from '@application/journal/ledger'
import type { SavedGame } from '@application/ports/save'
import type { AccountRow, Customer, Outcome } from '@contracts/world'
import type { Feedback } from '@contracts/save'
import { arrivalTime, type VisitResult } from '@shared/economy'

export function outcome(row: VisitResult, index: number): Outcome {
  return {
    ...(row.storeId ? { storeId: row.storeId } : {}),
    ...(row.route ? { route: row.route } : {}),
    number: index + 1, time: row.serviceTimeMs, outcome: row.outcome,
    revenue: row.requests.reduce((sum, item) =>
      sum + item.offers.reduce((amount, offer) => amount + offer.retailPrice *
        (offer.purchasedQuantity ?? item.purchasedQuantity), 0), 0),
    items: row.requests.map(({ productId, requestedQuantity, purchasedQuantity, status, offers, shortageQuantity }) =>
      ({ productId, requestedQuantity, purchasedQuantity, status, shortageQuantity, price: offers[0]?.retailPrice ?? 0 })),
  }
}

export function feedback(entries: Entry[]): Feedback[] {
  const rows: Feedback[] = []
  for (const e of entries) {
    const identity = { sequence: e.eventSequence, storeId: e.storeId }
    if (e.type === 'purchase') rows.push({ ...identity, type: 'delivery', supplier: e.supplierId,
      products: e.items.map(i => i.productId) })
    if ('evaluation' in e && e.evaluation && e.evaluation.result !== 'threshold') {
      rows.push({ ...identity, type: 'decision', id: e.id, phase: e.phase, time: e.gameTimeMs, product: e.productId,
        reserve: e.rule.cashReserve, evaluation: e.evaluation, ...(e.supplyId ? { supplyId: e.supplyId } : {}) })
    }
  }
  return rows
}

export function dayHistory(entries: Entry[]): AccountRow[] {
  const rows: AccountRow[] = []
  let index = 0
  for (const entry of entries) {
    if (entry.type === 'visit_refused') {
      rows.push({ id: entry.id, storeId: entry.storeId, title: 'Без покупки', visit: outcome(entry.visit, index++),
        amount: 0, before: 0, after: 0, lines: [] })
      continue
    }
    if (!('sequence' in entry)) continue
    const base = { id: entry.id, storeId: entry.storeId, amount: entry.cashDelta, before: entry.cashBefore, after: entry.cashAfter }
    if (entry.type === 'purchase') {
      const supplier = entry.supplierId === 'city_warehouse' ? 'Городской склад' : 'Оптовый рынок'
      rows.push({ ...base, title: supplier + ' · Поставка № ' + Number(entry.supplyId.split('_').at(-1)),
        lines: entry.items.map(i => ({ productId: i.productId, price: i.unitPrice, quantity: i.quantity,
          before: i.quantityBefore, after: i.quantityAfter, consigned: false })) })
    } else if (entry.type === 'sale') {
      rows.push({ ...base, title: 'Чек № ' + Number(entry.receiptId.split('_').at(-1)),
        receiptId: entry.receiptId, visit: outcome(entry.visit, index++),
        lines: entry.items.map(i => ({ productId: i.productId, price: i.retailUnitPrice, quantity: i.quantity,
          before: i.quantityBefore, after: i.quantityAfter, consigned: i.allocations[0]?.source === 'consignment' })) })
    } else if (entry.type === 'supplier_payment') {
      const sale = rows.at(-1)
      if (sale?.receiptId === entry.receiptId) sale.payout = { id: entry.id, amount: entry.amount, after: entry.cashAfter }
    } else if (entry.type === 'consignment_received' || entry.type === 'consignment_returned') {
      const received = entry.type === 'consignment_received'
      rows.push({ ...base, title: (received ? 'Под реализацию · № ' : 'Возврат · № ') + Number(entry.batchId.split('_').at(-1)),
        lines: entry.items.map(i => ({ productId: i.productId, price: i.payout, quantity: i.quantity,
          consigned: true, before: received ? 0 : i.quantity, after: received ? i.quantity : 0 })) })
    } else {
      const title = entry.type === 'maintenance_accrual'
        ? ({ rent: 'Аренда', utilities: 'Коммунальные', service: 'Обслуживание' })[entry.article] +
          ' · начислено ' + entry.amount / 100 + ' ₽' + (entry.waived ? ' · льгота ' + entry.waived / 100 + ' ₽' : '')
        : entry.type === 'maintenance_payment' ? 'Оплата содержания'
        : entry.type === 'transfer_in' ? 'Перевод в магазин № ' + numberOf(entry.toStoreId)
        : entry.type === 'transfer_out' ? 'Перевод из магазина № ' + numberOf(entry.fromStoreId)
        : entry.type === 'opening_transfer_in' ? 'Зачисление в магазин 2'
        : entry.type === 'opening_transfer_out' ? 'Перевод из магазина 1'
        : entry.type === 'development_investment' ? 'Вложение в магазин'
        : entry.type === 'withdrawal' ? 'Личные деньги' : 'Стартовый капитал'
      rows.push({ ...base, title, lines: [] })
    }
  }
  return rows
}

// Срез зала строится из того же плана и курсора, что и проведение чеков.
// Движение и пауза не меняют очередь, товары или поток случайных чисел.
export function visibleFloor(save?: SavedGame, storeId = save?.day.storeId) {
  const lanes: [Customer[], Customer[]] = [[], []]
  const browsing: Customer[] = []
  if (save?.day.phase === 'trading') {
    const ms = save.day.gameTimeMs
    if (!save.day.storeOpeningDay) lanes[0] = visibleQueue(save, ms)
    else for (let index = save.nextVisit; index < save.plan.length; index++) {
      const { route, serviceTimeMs, requests } = save.plan[index]!
      if ((save.plan[index]!.storeId ?? save.day.storeId) !== storeId) continue
      if (!route || route.entrance > ms) break
      const guest: Customer = { route, number: index + 1, arrives: route.joined, service: serviceTimeMs,
        requests: requests.map(({ productId, requestedQuantity }) => ({ productId, requestedQuantity })) }
      if (ms < route.joined) browsing.push(guest)
      else lanes[route.lane].push(guest)
    }
  }
  return { queue: lanes[0], secondLane: lanes[1], browsing }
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
