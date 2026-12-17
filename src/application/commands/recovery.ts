import { maintenance } from '@domain/finance/kiosk'
import { position, Refusal } from '@domain/inventory/stock'
import type { ProductId } from '@shared/product'
import { serial, snapshot, type Transaction } from '../journal/ledger'

export function receive(tx: Transaction) {
  const day = tx.day
  const old = day.recovery
  if (day.phase === 'trading' || !snapshot(day).bankrupt || (old && old.eligibleDay > day.day)) {
    throw new Refusal('aid_unavailable')
  }
  const items = day.stock.map(i => ({ productId: i.id, quantity: 10,
    payout: i.basePurchasePrice, price: i.initialRetailPrice }))
  const batchId = serial('batch', ++day.supplyCount)
  day.recovery = { batchId, items, id: old?.id ?? serial('recovery', day.supplyCount),
    grace: old?.grace ?? (day.regularDays >= 3 ? 2 : 0), soldToday: false, idleDays: 0, eligibleDay: day.day }
  day.regularDays = 0
  tx.post({ type: 'consignment_received', batchId, items: structuredClone(items) }, 'player', 0)
}

export function giveBack(tx: Transaction) {
  const day = tx.day
  const recovery = day.recovery
  if (!recovery || !recovery.items.some(i => i.quantity) || day.phase === 'trading' ||
    (day.phase === 'morning' && day.purchasedToday)) throw new Refusal('return_unavailable')
  tx.post({ type: 'consignment_returned', batchId: recovery.batchId,
    items: recovery.items.filter(i => i.quantity) }, 'player', 0)
  recovery.items = recovery.items.map(i => ({ ...i, quantity: 0 }))
  recovery.eligibleDay = day.day + 1
  completeRecovery(tx)
}

export function changeBatchPrice(tx: Transaction, productId: ProductId, price: number) {
  const item = tx.day.recovery?.items.find(i => i.productId === productId && i.quantity)
  if (!item) throw new Refusal('unavailable_product')
  const original = position(tx.day.stock, productId).initialRetailPrice
  const minimum = Math.max(item.payout, original * 9 / 10)
  const maximum = original * 11 / 10
  if (!Number.isSafeInteger(price) || price < minimum || price > maximum) {
    throw new Refusal('price_out_of_range', { minimum, maximum })
  }
  tx.event({ type: 'consignment_price_changed', productId, before: item.price, after: price })
  item.price = price
}

export function completeRecovery(tx: Transaction) {
  const day = tx.day
  if (!day.recovery || day.recovery.items.some(i => i.quantity) || day.maintenanceDebt ||
    snapshot(day).netAssets < (day.storeOpeningDay ? 150_000 : 50_000) ||
    (day.cashBalance < maintenance(day) && !day.stock.some(i => i.quantity))) return
  // Обычные ценники всё время хранятся на собственных позициях.
  day.recovery = null
  day.regularDays = 0
  tx.event({ type: 'recovery_completed' }, 'system')
}
