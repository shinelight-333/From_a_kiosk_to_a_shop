import type { StoreRoute } from '@shared/economy'
import type { ProductId } from '@shared/product'

export interface Wish {
  productId: ProductId
  requestedQuantity: number
}

export interface Customer {
  route?: StoreRoute
  number: number
  arrives: number
  service: number
  requests: Wish[]
}

export interface Outcome {
  storeId?: string
  route?: StoreRoute
  number: number
  time: number
  revenue: number
  outcome: string
  items: (Wish & { purchasedQuantity: number, shortageQuantity: number, status: string, price: number })[]
}

export interface AccountLine {
  productId: ProductId
  quantity: number
  price: number
  consigned: boolean
  before: number
  after: number
}

export interface AccountRow {
  storeId: string
  id: string
  title: string
  amount: number
  before: number
  after: number
  lines: AccountLine[]
  receiptId?: string
  visit?: Outcome
  payout?: { id: string, amount: number, after: number }
}

export interface Street {
  secondLane: Customer[]
  browsing: Customer[]
  queue: Customer[]
  history: Outcome[]
  restored: boolean
}

export interface SceneProps {
  time: number
  speed: number
  paused: boolean
  stock: number[]
  queue: Customer[]
  departures?: Outcome[]
  last?: Outcome | undefined
  hall?: boolean
  evening?: boolean
  preview?: boolean
  secondLane?: Customer[]
  browsing?: Customer[]
  delivery?: number
  deliveredProducts?: ProductId[][]
  suppliers?: ('city_warehouse' | 'wholesale_market')[]
  onVisitor: (number: number) => void
  onShelf: (index: number) => void
}
