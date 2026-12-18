export const FIRST = 'store_001'
export const SECOND = 'store_002'
export type NetworkMode = 'network' | typeof FIRST | typeof SECOND

export function isNetworkMode(value: unknown): value is NetworkMode {
  return value === 'network' || value === FIRST || value === SECOND
}

export interface StoreActivity {
  revenue: number
  gross: number
  supplies: number
  purchased: number
}

export function transferWindow(game: { day: number, phase: string, purchasedToday: boolean,
  second?: { activationDay: number, purchasedToday: boolean } }) {
  if (!game.second || game.day < game.second.activationDay) return 'Дождитесь открытия второго магазина.'
  if (game.phase === 'trading') return 'Переводы доступны после вечернего расчёта.'
  if (game.phase === 'morning' && (game.purchasedToday || game.second.purchasedToday)) {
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
