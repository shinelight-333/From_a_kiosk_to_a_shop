export const goals = [
  { code: 'first_withdrawal', threshold: 1, title: 'Первый заработок' },
  { code: 'first_thousand', threshold: 100_000, title: 'Первая тысяча' },
  { code: 'capital_returned', threshold: 1_000_000, title: 'Вернул стартовый капитал' },
  { code: 'entrepreneur', threshold: 5_000_000, title: 'Успешный предприниматель' },
  { code: 'independent', threshold: 10_000_000, title: 'Финансовая независимость' },
] as const

export function readAmount(value: string) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(value.trim())
  if (!match) return null
  const cents = Number(match[1] + (match[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) ? cents : null
}

export function quarterShare(limit: number, quarters: number) {
  return Math.floor(limit / 4) * quarters + Math.floor((limit % 4) * quarters / 4)
}

export interface StoreReport {
  recentVisitors?: number
  opened: number
  days: number
  visitors: number
  receipts: number
  revenue: number
  costOfGoodsSold: number
  grossProfit: number
  expenses: { rent: number, service: number, utilities: number }
  accrued: number
  operatingProfit: number
  openingCash: number
  closingCash: number
  debt: number
  inventory: number
  purchases: number
  paid: number
  withdrawn: number
  invested: number
  supplierPayments: number
  incoming: number
  outgoing: number
}

export interface PeriodReport {
  batchStore?: string
  stores?: [StoreReport, StoreReport, ...StoreReport[]]
  start: number
  end: number
  opening: { cash: number, debt: number, personal: number }
  closing: { cash: number, debt: number, personal: number }
  revenue: number
  purchases: number
  costOfGoodsSold: number
  grossProfit: number
  operatingProfit: number
  cumulative: number
  paid: number
  accrued: number
  invested: number
  cumulativeInvested: number
  withdrawn: number
  supplierPayments: number
  receipts: number
  visitors: number
  shortage: number
  refused: number
  expenses: { rent: number, service: number, utilities: number }
  goods: {
    id: import('./product').ProductId
    opening: number, openingCost: number, closing: number, cost: number, retail: number
    secondRetail?: number, secondClosing?: number, shelves?: { quantity: number, price: number }[]
    sold: number, purchased: number, revenue: number, costOfGoodsSold: number
    batchOpening: number, batch: number, batchPrice: number, payout: number
  }[]
  withdrawals: { day: number, storeId?: string, sequence: number, amount: number, cashAfter: number, personalAfter: number }[]
  verified: boolean | null
}
