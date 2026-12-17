import { kopecks, type MoneyKopecks } from '@shared/money'
import type { CartItem, SupplierId } from '@shared/economy'
import { checkLoss, movement, position, Refusal, type StockPosition } from '../inventory/stock'

export function firstDayOffers(stock: StockPosition[], discount: (item: StockPosition) => number = () => 1000) {
  return stock.flatMap(item => {
    const discountBps = discount(item)
    return [
      { productId: item.id, supplierId: 'city_warehouse' as const, discountBps: 0,
        minimumQuantity: 1, unitPrice: item.basePurchasePrice },
      { productId: item.id, supplierId: 'wholesale_market' as const, discountBps,
        minimumQuantity: 30, unitPrice: kopecks(item.basePurchasePrice * (10000 - discountBps) / 10000) },
    ]
  })
}

export function validateCart(stock: StockPosition[], items: CartItem[]) {
  const products = new Set()
  for (const item of items) {
    position(stock, item.productId)
    if (products.has(item.productId)) throw new Refusal('duplicate_product')
    products.add(item.productId)
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1) {
      throw new Refusal('invalid_quantity', { productId: item.productId })
    }
  }
}

export function purchase(stock: StockPosition[], cash: MoneyKopecks, items: CartItem[],
  offers: ReturnType<typeof firstDayOffers>, confirmed: boolean) {
  validateCart(stock, items)
  if (!items.length) throw new Refusal('empty_cart')
  const rows = items.map(item => {
    const { supplierId, productId, quantity } = item
    const before = position(stock, productId)
    const offer = offers.find(row => row.supplierId === supplierId && row.productId === productId)
    if (!offer || offer.unitPrice !== item.expectedUnitPrice) {
      throw new Refusal('offer_changed', { productId, offer })
    }
    if (quantity < offer.minimumQuantity) {
      throw new Refusal('below_minimum', { productId, minimum: offer.minimumQuantity })
    }
    const totalCost = kopecks(quantity * offer.unitPrice)
    const after = { ...before, quantity: before.quantity + quantity,
      ownedTotalCost: kopecks(before.ownedTotalCost + totalCost) }
    const line = { ...movement(before, after), ...offer, quantity,
      baseUnitPrice: before.basePurchasePrice, totalCost }
    return { after, line }
  })

  const total = kopecks(rows.reduce((sum, row) => sum + row.line.totalCost, 0))
  if (total > cash) throw new Refusal('insufficient_cash', { total, cash, deficit: total - cash })
  for (const row of rows) checkLoss(row.after, confirmed)

  const suppliers = new Set<SupplierId>(items.map(item => item.supplierId))
  return Array.from(suppliers, supplierId => {
    const group = rows.filter(row => row.line.supplierId === supplierId)
    return {
      supplierId, items: group.map(row => row.line), positions: group.map(row => row.after),
      totalPayment: kopecks(group.reduce((sum, row) => sum + row.line.totalCost, 0)),
    }
  })
}
