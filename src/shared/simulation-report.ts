import type { ProductId } from './product'
import type { Forecast } from './replenishment'

export interface RunCheck {
  label: string
  units: boolean
  difference: number
  rows: { label: string, expected: number, actual: number }[]
}

export interface RunReport {
  visits: number
  receipts: number
  refused: number
  supplies: number
  operations: number
  entries: number
  firstDayVisits: number
  priorVisits: number
  lastDayVisits: number
  revenue: number
  purchases: number
  supplierPayments: number
  costOfGoodsSold: number
  grossProfit: number
  operatingProfit: number
  accrued: number
  paid: number
  opening: { cash: number, inventory: number, debt: number }
  closing: RunReport['opening']
  stores: { storeId: string, visits: number, receipts: number, profit: number, cash: number }[]
  rules: Record<Forecast['result'], number>
  calculations: number
  changes: { productId: ProductId, storeId: string, from: number, to: number, count: number }[]
  checks: RunCheck[]
  issues: string[]
  differentDays: number[]
}
