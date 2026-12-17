import type { RuleSettings } from './automation'
import type { SupplierId } from './economy'
import type { ProductId } from './product'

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

export interface Forecast {
  result: 'order' | 'threshold' | 'minimum' | 'cash' | 'loss' | 'range'
  currentQuantity: number
  requiredQuantity: number
  minimumQuantity: number
  cashBefore: number
  availableCash: number
  actualSupplierId: SupplierId
  unitPrice: number
  orderQuantity: number
  orderCost: number
  missingCash: number
  projectedStockCost: number
  retailUnitPrice: number
  loss: number
}

// Одинаковый расчёт для предварительного просмотра и команды в Worker.
// Товар под реализацию учитываем на полке, но не в стоимости своего запаса.
export function forecast(rule: RuleSettings, stock: Stock, consigned: number,
  cashBefore: number, offers: readonly Offer[]): Forecast {
  const offerFor = (id: SupplierId) => offers.find(o => o.productId === rule.productId && o.supplierId === id)!
  let offer = offerFor(rule.supplierId)
  const currentQuantity = stock.quantity + consigned
  const requiredQuantity = Math.max(0, rule.initialTarget - currentQuantity)
  const decision: Forecast = {
    result: 'threshold', currentQuantity, requiredQuantity, cashBefore,
    minimumQuantity: offer.minimumQuantity, availableCash: Math.max(0, cashBefore - rule.cashReserve),
    actualSupplierId: offer.supplierId, unitPrice: offer.unitPrice, orderQuantity: 0,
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
  const missingCash = Math.max(0, orderCost - cashBefore + rule.cashReserve)
  if (![orderCost, projectedStockCost, retail, missingCash, currentQuantity + quantity].every(Number.isSafeInteger)) {
    return { ...decision, result: 'range' }
  }
  const loss = Math.max(0, projectedStockCost - retail)
  return { ...decision, orderCost, projectedStockCost, missingCash, loss, orderQuantity: quantity,
    actualSupplierId: offer.supplierId, unitPrice: offer.unitPrice,
    result: missingCash ? 'cash' : lossCovered(loss, owned, stock.confirmedLossBounds) ? 'order' : 'loss' }
}
