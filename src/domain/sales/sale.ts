import type { Visit } from '@shared/economy'
import { kopecks } from '@shared/money'
import { costOfSale, movement, position, type StockPosition } from '../inventory/stock'

function sell(item: StockPosition, quantity: number) {
  const costOfGoodsSold = costOfSale(item.ownedTotalCost, item.quantity, quantity)
  const revenue = kopecks(item.retailPrice * quantity)
  const after = { ...item, quantity: item.quantity - quantity,
    ownedTotalCost: kopecks(item.ownedTotalCost - costOfGoodsSold) }
  const line = {
    ...movement(item, after), quantity, retailUnitPrice: item.retailPrice, revenue,
    costOfGoodsSold, grossProfit: kopecks(revenue - costOfGoodsSold),
    allocations: [{ source: 'owned' as const, quantity, costAmount: costOfGoodsSold }],
  }
  return { after, line }
}

export function sale(stock: StockPosition[], visit: Visit) {
  const rows: ReturnType<typeof sell>[] = []
  const seen = new Set()
  const requests = visit.requests.map((request, index) => {
    const { productId, requestedQuantity, maxUnitPrice } = request
    if (seen.has(productId) || !Number.isSafeInteger(requestedQuantity) || requestedQuantity <= 0
      || !Number.isSafeInteger(maxUnitPrice) || maxUnitPrice < 0) throw new RangeError('Ошибка визита')
    seen.add(productId)
    const item = position(stock, productId)
    const cancelled = index > 0 && !rows.length
    const expensive = item.retailPrice > maxUnitPrice
    const purchasedQuantity = cancelled || expensive ? 0 : Math.min(requestedQuantity, item.quantity)
    const shortageQuantity = cancelled || expensive ? 0 : requestedQuantity - purchasedQuantity
    if (purchasedQuantity) rows.push(sell(item, purchasedQuantity))
    const status = cancelled ? 'cancelled' : expensive ? 'price_refusal' :
      !purchasedQuantity ? 'out_of_stock' : shortageQuantity ? 'partial' : 'sold'
    return { ...request, role: index ? 'extra' : 'main', status, purchasedQuantity, shortageQuantity,
      offers: cancelled ? [] : [{ source: 'owned', retailPrice: item.retailPrice,
        available: item.quantity, acceptedPrice: !expensive }] }
  })
  if (!requests[0]) throw new RangeError('Визит без основного товара')
  const outcome = !rows.length ? requests[0].status :
    requests.every(row => row.status === 'sold') ? 'full_purchase' : 'partial_purchase'
  const items = rows.map(row => row.line)
  const revenue = kopecks(items.reduce((sum, row) => sum + row.revenue, 0))
  const costOfGoodsSold = kopecks(items.reduce((sum, row) => sum + row.costOfGoodsSold, 0))
  return {
    visit: { ...visit, requests, outcome }, positions: rows.map(row => row.after),
    receipt: { items, revenue, costOfGoodsSold, grossProfit: kopecks(revenue - costOfGoodsSold) },
  }
}
