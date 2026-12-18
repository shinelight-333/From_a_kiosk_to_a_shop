export const FIRST = 'store_001'
export const SECOND = 'store_002'
export const STORE_IDS = [FIRST, SECOND, 'store_003', 'store_004', 'store_005'] as const
export type NetworkMode = 'network' | typeof STORE_IDS[number]
export function isStoreId(value: unknown): value is typeof STORE_IDS[number] {
  return typeof value === 'string' && STORE_IDS.some(id => id === value)
}
export const numberOf = (id: string) => Number(id.slice(-1))
export const labelOf = (id: string) => 'Магазин № ' + numberOf(id)

export function branches<T>(day: { second?: T, others?: T[] }): T[] {
  return day.second ? [day.second, ...(day.others ?? [])] : []
}
export function working<T extends { activationDay: number }>(day: { day: number, second?: T, others?: T[] }) {
  return branches(day).filter(point => point.activationDay <= day.day)
}

export function isNetworkMode(value: unknown): value is NetworkMode {
  return value === 'network' || isStoreId(value)
}

export interface StoreActivity {
  revenue: number
  gross: number
  supplies: number
  purchased: number
}

export function transferWindow(game: { day: number, phase: string, purchasedToday: boolean,
  second?: { activationDay: number, purchasedToday: boolean }, others?: { activationDay: number, purchasedToday: boolean }[] }) {
  if (!game.second || game.day < game.second.activationDay) return 'Дождитесь открытия второго магазина.'
  if (branches(game).some(p => p.activationDay > game.day)) return 'Дождитесь открытия нового магазина.'
  if (game.phase === 'trading') return 'Переводы доступны после вечернего расчёта.'
  if (game.phase === 'morning' && (game.purchasedToday || working(game).some(p => p.purchasedToday))) {
    return 'Сегодня уже была закупка. Перевод будет доступен вечером.'
  }
  return ''
}

export const OPENING = 'open_second_store'
export const START_TRANSFER = 'opening_transfer'
export const INVESTMENT = 1_500_000
export const MINIMUM = 500_000
export const PROFIT_TARGET = 3_000_000
export const CASH_TARGET = INVESTMENT + 2 * MINIMUM

export function canOpenNetwork(profit: number, cash: number, debt: number, recovering: boolean, batch: boolean,
  earned = profit >= PROFIT_TARGET) {
  return earned && cash >= CASH_TARGET && debt === 0 && !recovering && !batch
}

export function allocation(cash: number, transfer: number) {
  const available = cash - INVESTMENT
  const maximum = available - MINIMUM
  return { available, maximum, half: Math.floor(available / 2), first: available - transfer,
    valid: Number.isSafeInteger(transfer) && transfer >= MINIMUM && transfer <= maximum }
}

export const starterOrder = [
  ['water', 10], ['bread', 15], ['cookies', 10], ['juice', 6], ['milk', 12],
  ['eggs', 5], ['yogurt', 7], ['chocolate', 5], ['tea', 4], ['cheese', 4],
] as const

export const expansions = [
  { count: 3, cost: 5_000_000, profit: 10_000_000, level: 9 },
  { count: 4, cost: 10_000_000, profit: 25_000_000, level: 10 },
  { count: 5, cost: 20_000_000, profit: 50_000_000, level: 11 },
]
export const VICTORY = 100_000_000
export const expansionId = (count: number) => 'open_' + STORE_IDS[count - 1]

export function distribution(cash: number[], requested?: number[]) {
  const step = expansions.find(e => e.count === cash.length + 1)
  if (!step || !cash.every(n => Number.isSafeInteger(n) && n >= 0)) return
  const total = cash.reduce((n, v) => n + v, 0) - step.cost
  if (total < MINIMUM * step.count || !Number.isSafeInteger(total)) return
  const order = cash.map((_, i) => i).sort((a, b) => cash[b]! - cash[a]!)
  const balances = [...cash, 0]
  const payments: { index: number, amount: number }[] = []
  const transfers: { from: number, to: number, amount: number }[] = []
  let due = step.cost
  for (const index of order) {
    const amount = Math.min(due, cash[index]! - MINIMUM)
    if (amount <= 0) continue
    payments.push({ index, amount })
    balances[index]! -= amount
    due -= amount
  }
  if (requested && (requested.length !== step.count ||
    !Array.from(requested).every(n => Number.isSafeInteger(n) && n >= MINIMUM && n <= total) ||
    requested.reduce((n, v) => n + v, 0) !== total)) return
  const targets = requested ?? balances.map(() => MINIMUM)
  for (const [to, target] of targets.entries()) {
    for (const from of order) {
      const amount = Math.min(target - balances[to]!, balances[from]! - targets[from]!)
      if (amount <= 0) continue
      transfers.push({ from, to, amount })
      balances[from]! -= amount
      balances[to]! += amount
    }
  }
  return { payments, transfers, balances, total, step }
}
