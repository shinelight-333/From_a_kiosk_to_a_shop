import type { Recovery, Visit } from '@shared/economy'
import { kopecks } from '@shared/money'
import { costOfSale, movement, position, type StockPosition } from '../inventory/stock'

function sell(item: StockPosition, quantity: number, batchId?: string) {
  const costOfGoodsSold = costOfSale(item.ownedTotalCost, item.quantity, quantity)
  const revenue = kopecks(item.retailPrice * quantity)
  const after = { ...item, quantity: item.quantity - quantity,
    ownedTotalCost: kopecks(item.ownedTotalCost - costOfGoodsSold) }
  const allocation = batchId ? { source: 'consignment' as const, batchId } : { source: 'owned' as const }
  const line = {
    ...movement(item, after), quantity, retailUnitPrice: item.retailPrice, revenue,
    costOfGoodsSold, grossProfit: kopecks(revenue - costOfGoodsSold),
    allocations: [{ ...allocation, quantity, costAmount: costOfGoodsSold }],
  }
  return { after, line }
}

export function sale(stock: StockPosition[], visit: Visit, recovery: Recovery | null = null) {
  const items: ReturnType<typeof sell>['line'][] = []
  const positions: StockPosition[] = []
  let payout = 0
  const seen = new Set()
  const requests = visit.requests.map((request, index) => {
    const { productId, requestedQuantity, maxUnitPrice } = request
    if (seen.has(productId) || !Number.isSafeInteger(requestedQuantity) || requestedQuantity <= 0
      || !Number.isSafeInteger(maxUnitPrice) || maxUnitPrice < 0) throw new RangeError('Ошибка визита')
    seen.add(productId)
    const item = position(stock, productId)
    const cancelled = index > 0 && !items.length
    const offers = []
    let remaining = requestedQuantity
    let expensive = false
    const batch = recovery?.items.find(i => i.productId === productId && i.quantity)
    // До исчерпания партии более дешёвый собственный товар не предлагается.
    const sources = batch ? [{ ...item, retailPrice: kopecks(batch.price), quantity: batch.quantity,
      ownedTotalCost: kopecks(batch.quantity * batch.payout) }, item] : [item]
    for (const source of sources) {
      if (cancelled || expensive || !remaining) break
      const consigned = source !== item
      expensive = source.retailPrice > maxUnitPrice
      const quantity = expensive ? 0 : Math.min(source.quantity, remaining)
      offers.push({ source: consigned ? 'consignment' : 'owned', retailPrice: source.retailPrice,
        available: source.quantity, acceptedPrice: !expensive, purchasedQuantity: quantity })
      if (!quantity) continue
      const { after, line } = sell(source, quantity, consigned ? recovery?.batchId : undefined)
      if (consigned && batch && recovery) {
        batch.quantity = after.quantity
        recovery.soldToday = true
        payout += line.costOfGoodsSold
      } else positions.push(after)
      items.push(line)
      remaining -= quantity
    }
    const purchasedQuantity = requestedQuantity - remaining
    const shortageQuantity = cancelled || expensive ? 0 : remaining
    const status = cancelled ? 'cancelled' : expensive ? 'price_refusal' :
      !purchasedQuantity ? 'out_of_stock' : shortageQuantity ? 'partial' : 'sold'
    return { ...request, role: index ? 'extra' : 'main', status, purchasedQuantity, shortageQuantity, offers }
  })
  if (!requests[0]) throw new RangeError('Визит без основного товара')
  const outcome = !items.length ? requests[0].status :
    requests.every(row => row.status === 'sold') ? 'full_purchase' : 'partial_purchase'
  const revenue = kopecks(items.reduce((sum, row) => sum + row.revenue, 0))
  const costOfGoodsSold = kopecks(items.reduce((sum, row) => sum + row.costOfGoodsSold, 0))
  return {
    visit: { ...visit, requests, outcome }, positions, payout: kopecks(payout),
    receipt: { items, revenue, costOfGoodsSold, grossProfit: kopecks(revenue - costOfGoodsSold) },
  }
}
