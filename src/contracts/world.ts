import type { ProductId } from '@shared/product'

export interface Wish {
  productId: ProductId
  requestedQuantity: number
}

export interface Customer {
  number: number
  arrives: number
  service: number
  requests: Wish[]
}

export interface Outcome {
  number: number
  time: number
  revenue: number
  outcome: string
  items: (Wish & { purchasedQuantity: number, status: string, price: number })[]
}

export interface Street {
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
  last?: Outcome | undefined
  hall?: boolean
  secondLane?: Customer[]
  browsing?: Customer[]
  delivery?: number
  onVisitor: (number: number) => void
  onShelf: (index: number) => void
}
