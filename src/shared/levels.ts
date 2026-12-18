export const LOCAL_RECEIPTS = 50
export const STORE_RECEIPTS = 100
export const STORE_PROFIT = 500_000
export const DISCOUNT_PROFIT = 1_500_000

// Индекс — номер уровня минус один. День получения также служит отметкой выдачи награды.
export interface Levels {
  earnedOn: number[]
  discountFrom?: number
  victory?: { day: number, receipts: number, profit: number }
}
