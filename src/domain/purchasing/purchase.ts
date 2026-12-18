import { kopecks, type MoneyKopecks } from '@shared/money'
import type { CartItem, SupplierId } from '@shared/economy'
import { checkLoss, movement, position, Refusal, type StockPosition } from '../inventory/stock'

export function supplierDiscount(bps: number, bonus: boolean) {
  return bonus ? 10000 - (10000 - bps) * 97 / 100 : bps
}

export function firstDayOffers(stock: StockPosition[], discount: (item: StockPosition) => number = () => 1000,
  bonus = false) {
  return stock.flatMap(item => {
    const discountBps = supplierDiscount(discount(item), bonus)
    const warehouse = supplierDiscount(0, bonus)
    // Округление один раз за единицу, ровно полкопейки — вверх.
    const price = (bps: number) => kopecks(Math.floor((item.basePurchasePrice * (10000 - bps) + 5000) / 10000))
    return [
      { productId: item.id, supplierId: 'city_warehouse' as const, discountBps: warehouse,
        minimumQuantity: 1, unitPrice: price(warehouse) },
      { productId: item.id, supplierId: 'wholesale_market' as const, discountBps,
        minimumQuantity: 30, unitPrice: price(discountBps) },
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
