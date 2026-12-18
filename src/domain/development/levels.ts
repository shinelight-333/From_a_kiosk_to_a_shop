import { DISCOUNT_PROFIT, LOCAL_RECEIPTS, STORE_PROFIT, STORE_RECEIPTS, type Levels } from '@shared/levels'
import { PROFIT_TARGET } from '@shared/network'

// При продаже учитываем только чеки. При открытии точки доступен итог последнего закрытого дня.
export function advance(levels: Levels, day: number, receipts: number, closedProfit?: number,
  store = false, network = false) {
  const { earnedOn } = levels
  if (earnedOn.length === 1 && receipts >= 1) earnedOn.push(day)
  if (earnedOn.length === 2 && receipts >= LOCAL_RECEIPTS) earnedOn.push(day)
  if (closedProfit === undefined) return
  if (earnedOn.length === 3 && receipts >= STORE_RECEIPTS && closedProfit >= STORE_PROFIT) earnedOn.push(day)
  if (earnedOn.length === 4 && store) earnedOn.push(day)
  if (earnedOn.length === 5 && closedProfit >= DISCOUNT_PROFIT) {
    earnedOn.push(day)
    levels.discountFrom = day + 1
  }
  if (earnedOn.length === 6 && closedProfit >= PROFIT_TARGET) earnedOn.push(day)
  if (earnedOn.length === 7 && network) earnedOn.push(day)
}

interface RecordEntry {
  type: string
  day: number
  revenue?: number
  costOfGoodsSold?: number
  amount?: number
  activationDay?: number
}

export class LevelHistory implements Levels {
  earnedOn = [1]
  private receipts = 0
  private profit = 0
  private networkDay: number | undefined

  record(entry: RecordEntry) {
    const { day } = entry
    switch (entry.type) {
      case 'sale':
        this.profit += entry.revenue! - entry.costOfGoodsSold!
        advance(this, day, ++this.receipts)
        break
      case 'maintenance_accrual': this.profit -= entry.amount!; break
      case 'day_closed': advance(this, day, this.receipts, this.profit); break
      case 'store_upgraded': advance(this, day, this.receipts, this.profit, true); break
      case 'network_created': this.networkDay = entry.activationDay; break
      case 'morning_opened':
      case 'waiting_completed':
        if (day === this.networkDay) advance(this, day, this.receipts, this.profit, true, true)
        break
    }
  }
}

export function legacyLevels(entries: readonly RecordEntry[], day: number): Levels {
  const history = new LevelHistory()
  for (const entry of entries) history.record(entry)
  // Уже предложенные цены и незавершённые заказы сохраняются до следующего утра.
  const { earnedOn } = history
  return earnedOn.length >= 6 ? { earnedOn, discountFrom: day + 1 } : { earnedOn }
}
