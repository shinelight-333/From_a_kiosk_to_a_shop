import type { RuleSettings } from './automation'
import type { SupplierId } from './economy'
import type { ProductId } from './product'
import { ruleTarget, type DemandTarget } from './target'

interface Offer {
  productId: ProductId
  supplierId: SupplierId
  minimumQuantity: number
  unitPrice: number
}

interface Stock {
  quantity: number
  ownedTotalCost: number
  retailPrice: number
  confirmedLossBounds: { quantity: number, loss: number } | null
}

export function lossCovered(loss: number, quantity: number, bounds: Stock['confirmedLossBounds']) {
  return loss <= 0 || (!!bounds && loss <= bounds.loss &&
    BigInt(loss) * BigInt(bounds.quantity) <= BigInt(bounds.loss) * BigInt(quantity))
}

// Округление только для вывода. Границы согласия сравниваем по полным суммам.
export function roundedUnitCost(total: number, quantity: number) {
  const count = BigInt(quantity)
  return Number((2n * BigInt(total) + count) / (2n * count))
}

export type Forecast = {
  targetQuantity: number
  targetReason: ReturnType<typeof ruleTarget>['reason']
  demandDays?: number
  calculatedTarget?: number
  lastCalculatedDay?: number
  currentQuantity: number
  requiredQuantity: number
  minimumQuantity: number
  cashBefore: number
  availableCash: number
  orderQuantity: number
  orderCost: number
  missingCash: number
  projectedStockCost: number
  retailUnitPrice: number
  loss: number
} & ({
  result: 'threshold' | 'minimum' | 'range'
  actualSupplierId?: never
  unitPrice?: never
} | {
  result: 'order' | 'cash' | 'loss'
  actualSupplierId: SupplierId
  unitPrice: number
  projectedOwnedQuantity: number
  requiredCash: number
})

// Старые записи журнала не содержат количества своего товара в прогнозе.
export function riskFacts(f: Forecast, money: (amount: number) => string): [string, string][] {
  if (!f.loss || !('projectedOwnedQuantity' in f)) return []
  const owned = f.projectedOwnedQuantity
  const previous = owned - f.orderQuantity
  const consigned = f.currentQuantity - previous
  return [
    ['Свой запас до заказа', previous + ' шт. на ' + money(f.projectedStockCost - f.orderCost)],
    ...(consigned ? [['Под реализацию вне расчёта', consigned + ' шт.'] as [string, string]] : []),
    ['Свой запас с заказом', owned + ' шт. на ' + money(f.projectedStockCost)],
    ['Средняя себестоимость', money(roundedUnitCost(f.projectedStockCost, owned)) + ' за шт.'],
    ['Выручка при цене ' + money(f.retailUnitPrice), money(owned * f.retailUnitPrice)],
    ['Возможный убыток', money(f.loss)],
  ]
}

// Одинаковый расчёт для предварительного просмотра и команды в Worker.
// Товар под реализацию учитываем на полке, но не в стоимости своего запаса.
export function forecast(rule: RuleSettings, stock: Stock, consigned: number,
  cashBefore: number, offers: readonly Offer[], demand?: DemandTarget): Forecast {
  const offerFor = (id: SupplierId) => offers.find(o => o.productId === rule.productId && o.supplierId === id)!
  let offer = offerFor(rule.supplierId)
  const currentQuantity = stock.quantity + consigned
  const target = ruleTarget(rule, demand)
  const requiredQuantity = Math.max(0, target.currentTarget - currentQuantity)
  const decision: Forecast = {
    targetQuantity: target.currentTarget, targetReason: target.reason,
    ...(rule.mode === 'adaptive' ? { demandDays: demand?.days ?? 0,
      ...(demand?.calculatedTarget !== undefined ? { calculatedTarget: demand.calculatedTarget } : {}),
      ...(demand?.lastCalculatedDay !== undefined ? { lastCalculatedDay: demand.lastCalculatedDay } : {}) } : {}),
    result: 'threshold', currentQuantity, requiredQuantity, cashBefore,
    minimumQuantity: offer.minimumQuantity, availableCash: Math.max(0, cashBefore - rule.cashReserve),
    orderQuantity: 0,
    orderCost: 0, missingCash: 0, projectedStockCost: stock.ownedTotalCost, retailUnitPrice: stock.retailPrice, loss: 0,
  }
  if (currentQuantity >= rule.threshold) return decision
  let quantity = requiredQuantity
  if (quantity < offer.minimumQuantity) {
    if (rule.wholesaleFallback === 'skip') return { ...decision, result: 'minimum' }
    if (rule.wholesaleFallback === 'city') offer = offerFor('city_warehouse')
    else quantity = offer.minimumQuantity
  }
  const orderCost = quantity * offer.unitPrice
  const projectedStockCost = stock.ownedTotalCost + orderCost
  const owned = stock.quantity + quantity
  const retail = owned * stock.retailPrice
  const requiredCash = orderCost + rule.cashReserve
  if (![orderCost, projectedStockCost, retail, requiredCash, currentQuantity + quantity].every(Number.isSafeInteger)) {
    return { ...decision, result: 'range' }
  }
  const loss = Math.max(0, projectedStockCost - retail)
  return { ...decision, orderCost, projectedStockCost, loss, orderQuantity: quantity,
    projectedOwnedQuantity: owned, requiredCash, missingCash: Math.max(0, requiredCash - cashBefore),
    actualSupplierId: offer.supplierId, unitPrice: offer.unitPrice,
    result: cashBefore < requiredCash ? 'cash' : lossCovered(loss, owned, stock.confirmedLossBounds) ? 'order' : 'loss' }
}
