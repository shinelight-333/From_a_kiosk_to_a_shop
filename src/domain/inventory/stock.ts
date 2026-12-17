import { kopecks, type MoneyKopecks } from '@shared/money'
import type { ProductId } from '@shared/product'

export interface StockPosition {
  id: ProductId
  name: string
  unit: string
  basePurchasePrice: MoneyKopecks
  initialRetailPrice: MoneyKopecks
  retailPrice: MoneyKopecks
  quantity: number
  ownedTotalCost: MoneyKopecks
  confirmedLossBounds: { quantity: number, loss: MoneyKopecks } | null
}

export class Refusal extends Error {
  constructor(readonly code: string, readonly details: Record<string, unknown> = {}) {
    super(code)
  }
}

export function position(stock: StockPosition[], id: ProductId) {
  const item = stock.find(row => row.id === id)
  if (!item) throw new Refusal('unavailable_product', { productId: id })
  return item
}

export function costOfSale(total: MoneyKopecks, quantity: number, sold: number) {
  if (!Number.isSafeInteger(quantity) || !Number.isSafeInteger(sold)
    || sold < 1 || sold > quantity || total < 0) throw new RangeError('Недопустимое списание')
  if (quantity === sold) return total

  // Доля округляется один раз на строку. Произведение может выйти за пределы Number.
  const numerator = BigInt(total) * BigInt(sold)
  const divisor = BigInt(quantity)
  return kopecks(Number((2n * numerator + divisor) / (2n * divisor)))
}

export function checkLoss(item: StockPosition, confirmed: boolean) {
  const loss = kopecks(item.ownedTotalCost - kopecks(item.quantity * item.retailPrice))
  if (loss <= 0) return
  const bounds = item.confirmedLossBounds
  if (bounds && loss <= bounds.loss &&
    BigInt(loss) * BigInt(bounds.quantity) <= BigInt(bounds.loss) * BigInt(item.quantity)) return
  if (!confirmed) throw new Refusal('loss_confirmation_required', {
    productId: item.id, quantity: item.quantity, totalCost: item.ownedTotalCost,
    retailPrice: item.retailPrice, loss,
  })
  item.confirmedLossBounds = { loss, quantity: item.quantity }
}

export function changePrice(current: StockPosition, price: number, confirmed: boolean) {
  const minimum = current.basePurchasePrice * 0.8
  const maximum = current.basePurchasePrice * 2
  if (!Number.isSafeInteger(price) || price < minimum || price > maximum) {
    throw new Refusal('price_out_of_range', { minimum, maximum })
  }
  const next = { ...current, retailPrice: kopecks(price) }
  if (price !== current.retailPrice) next.confirmedLossBounds = null
  checkLoss(next, confirmed)
  return next
}

export function movement(before: StockPosition, after: StockPosition) {
  return {
    productId: before.id, quantityBefore: before.quantity, quantityAfter: after.quantity,
    costBefore: before.ownedTotalCost, costAfter: after.ownedTotalCost,
  }
}
