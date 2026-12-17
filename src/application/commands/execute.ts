import type { PlayerAction, Visit } from '@shared/economy'
import { kopecks } from '@shared/money'
import { changePrice, position, Refusal } from '@domain/inventory/stock'
import { purchase, validateCart } from '@domain/purchasing/purchase'
import { sale } from '@domain/sales/sale'
import { TARIFF, withdraw } from '@domain/finance/kiosk'
import { minimumPurchase, serial, snapshot, type Transaction } from '../journal/ledger'

export function checkout(tx: Transaction, visit: Visit) {
  const day = tx.day
  if (day.phase !== 'trading' || visit.serviceTimeMs < day.gameTimeMs || visit.serviceTimeMs > 118_000) {
    throw new RangeError('Визит вне очереди')
  }
  day.gameTimeMs = visit.serviceTimeMs
  const result = sale(day.stock, visit)
  const { receipt } = result
  if (!receipt.items.length) {
    tx.event({ type: 'visit_refused', visit: result.visit }, 'customer')
    return
  }
  const receiptId = serial('receipt', ++day.paidReceiptCount)
  tx.replace(result.positions)
  day.revenue = kopecks(day.revenue + receipt.revenue)
  day.costOfGoodsSold = kopecks(day.costOfGoodsSold + receipt.costOfGoodsSold)
  tx.post({ type: 'sale', receiptId, visit: result.visit, ...receipt }, 'customer', receipt.revenue)
}

function closeDay(tx: Transaction) {
  const day = tx.day
  day.gameTimeMs = 120_000
  for (const article of Object.keys(TARIFF) as (keyof typeof TARIFF)[]) {
    const amount = TARIFF[article]
    tx.post({ type: 'maintenance_accrual', article, amount }, 'system', 0, amount)
    day.accrued = kopecks(day.accrued + amount)
  }
  const amount = kopecks(Math.min(day.cashBalance, day.maintenanceDebt))
  if (amount > 0) tx.post({ type: 'maintenance_payment', amount }, 'system', -amount, -amount)
  day.phase = 'evening'
  day.isPaused = false
  day.gameTimeMs = 0
  tx.event({ type: 'day_closed' }, 'system')
}

export function execute(tx: Transaction, action: PlayerAction) {
  const day = tx.day
  const required = action.name === 'withdraw_money' ? 'evening' :
    ['finish_trading', 'pause_trading', 'resume_trading', 'set_game_speed'].includes(action.name)
      ? 'trading' : 'morning'
  if (day.phase !== required) throw new Refusal('wrong_phase', { required, phase: day.phase })

  switch (action.name) {
    case 'update_purchase_cart':
      validateCart(day.stock, action.items)
      day.cart = action.items
      break
    case 'purchase_products': {
      const deliveries = purchase(day.stock, day.cashBalance, action.items, day.offers, !!action.confirmLoss)
      for (const { positions, ...delivery } of deliveries) {
        const supplyId = serial('supply', ++day.supplyCount)
        tx.replace(positions)
        tx.post({ type: 'purchase', supplyId, purchaseGroupId: tx.commandId, ...delivery },
          'player', -delivery.totalPayment)
      }
      day.cart = []
      break
    }
    case 'set_retail_price':
    case 'reset_retail_price': {
      const item = position(day.stock, action.productId)
      const price = action.name === 'reset_retail_price' ? item.initialRetailPrice : action.price
      tx.replace([changePrice(item, price, !!action.confirmLoss)])
      tx.event({ type: 'price_changed', productId: item.id, before: item.retailPrice, after: price })
      break
    }
    case 'start_trading':
      if (snapshot(day).bankrupt) throw new Refusal('bankrupt')
      day.phase = 'trading'
      tx.event({ type: 'trading_started' })
      break
    case 'pause_trading':
    case 'resume_trading':
      day.isPaused = action.name === 'pause_trading'
      break
    case 'set_game_speed':
      if (![1, 2, 5].includes(action.speed)) throw new Refusal('invalid_speed')
      day.speed = action.speed
      break
    case 'finish_trading':
      closeDay(tx)
      break
    case 'withdraw_money': {
      const result = withdraw(day, action.amount, !!action.confirmRisk,
        minimumPurchase(day), day.stock.every(row => !row.quantity))
      const operationId = tx.post({ type: 'withdrawal', ...result }, 'player', -result.amount)
      day.personalBalance = result.personalAfter
      for (const code of result.achievements) {
        day.achievements.push({ code, day: day.day, operationId, balanceAtUnlock: day.personalBalance })
      }
      break
    }
  }
}
