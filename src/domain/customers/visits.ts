import type { Visit } from '@shared/economy'
import type { ProductId } from '@shared/product'
import { CATALOG } from '../catalog'

type Draw = (count: number) => number
type Weights = Partial<Record<ProductId, number>>
const MAIN = { water: 20, bread: 25, cookies: 10, juice: 10, milk: 20, eggs: 15 }
const EXTRAS: Record<keyof typeof MAIN, Weights> = {
  water: { cookies: 45, juice: 30, bread: 25 },
  bread: { milk: 45, eggs: 35, cookies: 20 },
  cookies: { milk: 45, juice: 35, water: 20 },
  juice: { cookies: 50, water: 30, bread: 20 },
  milk: { bread: 45, cookies: 35, eggs: 20 },
  eggs: { bread: 50, milk: 35, water: 15 },
}

function pick<T extends Weights>(weights: T, draw: Draw) {
  const ids = Object.keys(weights) as (keyof T & ProductId)[]
  let choice = draw(ids.reduce((sum, id) => sum + weights[id]!, 0))
  for (const id of ids) {
    choice -= weights[id]!
    if (choice < 0) return id
  }
  throw new RangeError('Недопустимые веса')
}

export function planVisits(attendance: Draw, draw: Draw): Visit[] {
  const count = 50 + attendance(21)
  const interval = 115_000 / (count - 1)
  return Array.from({ length: count }, (_, index) => {
    const shift = index === 0 || index === count - 1 ? 0 : (attendance(301) - 150) / 1000
    const serviceTimeMs = Math.round(3000 + (index + shift) * interval)
    const type = draw(100)
    const customerType = type < 30 ? 'budget' : type < 80 ? 'regular' : 'premium'
    const lower = type < 30 ? 85 : type < 80 ? 95 : 105
    const main = pick(MAIN, draw)
    const size = draw(100)
    const products: ProductId[] = [main]
    const options = { ...EXTRAS[main] }
    while (products.length < (size < 60 ? 1 : size < 90 ? 2 : 3)) {
      const extra = pick(options, draw)
      products.push(extra)
      delete options[extra]
    }
    const requests = products.map(productId => {
      const roll = draw(100)
      const requestedQuantity = roll < 75 ? 1 : roll < 95 ? 2 : 3
      const base = CATALOG.find(item => item.id === productId)!.initialRetailPrice
      const maxUnitPrice = base * lower / 100 + draw(base / 5 + 1)
      return { productId, requestedQuantity, maxUnitPrice }
    })
    return { id: 'visit_' + String(index + 1).padStart(3, '0'), customerType, serviceTimeMs, requests }
  })
}
