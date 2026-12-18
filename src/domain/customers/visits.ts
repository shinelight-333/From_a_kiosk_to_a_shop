import type { Visit } from '@shared/economy'
import type { ProductId } from '@shared/product'
import { CATALOG } from '../catalog'
import { withRoutes } from './store-routes'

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

const STORE_MAIN = { water: 14, bread: 17, cookies: 8, juice: 8, milk: 14, eggs: 9,
  yogurt: 10, chocolate: 8, tea: 6, cheese: 6 }
const STORE_EXTRAS: Record<ProductId, Weights> = {
  water: { cookies: 35, juice: 25, bread: 20, chocolate: 20 },
  bread: { milk: 35, cheese: 30, eggs: 25, cookies: 10 },
  cookies: { tea: 35, milk: 30, juice: 20, yogurt: 15 },
  juice: { cookies: 35, chocolate: 25, water: 20, yogurt: 20 },
  milk: { bread: 35, cookies: 30, yogurt: 20, eggs: 15 },
  eggs: { bread: 40, cheese: 25, milk: 20, water: 15 },
  yogurt: { cookies: 35, juice: 25, milk: 25, chocolate: 15 },
  chocolate: { tea: 40, juice: 25, milk: 20, water: 15 },
  tea: { cookies: 40, chocolate: 30, milk: 20, cheese: 10 },
  cheese: { bread: 45, eggs: 25, milk: 20, tea: 10 },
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

export function planVisits(attendance: Draw, draw: Draw, store = false, past?: import('@shared/waiting').WaitStats): Visit[] {
  const count = store ? 100 + attendance(41) : 50 + attendance(21)
  const first = store ? 6000 : 3000
  const interval = (118_000 - first) / (count - 1)
  const plan: Visit[] = Array.from({ length: count }, (_, index) => {
    const shift = index === 0 || index === count - 1 ? 0 : (attendance(301) - 150) / 1000
    const serviceTimeMs = Math.round(first + (index + shift) * interval)
    const type = draw(100)
    const customerType = type < 30 ? 'budget' : type < 80 ? 'regular' : 'premium'
    const lower = type < 30 ? 85 : type < 80 ? 95 : 105
    const main = store ? pick(STORE_MAIN, draw) : pick(MAIN, draw)
    const size = draw(100)
    const products: ProductId[] = [main]
    const extras: Partial<Record<ProductId, Weights>> = store ? STORE_EXTRAS : EXTRAS
    const options = { ...extras[main] }
    while (products.length < (size < (store ? 50 : 60) ? 1 : size < (store ? 85 : 90) ? 2 : 3)) {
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
  return store ? withRoutes(plan, past) : plan
}
