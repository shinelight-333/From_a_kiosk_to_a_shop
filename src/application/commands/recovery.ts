import { working } from '@shared/network'
import { batchFor, batchQuantity, recoveryReady, recoveryStage } from '@shared/recovery'
import { isStore } from '@domain/development/store-upgrade'
import { position, Refusal } from '@domain/inventory/stock'
import type { ProductId } from '@shared/product'
import { serial, snapshot, type Transaction } from '../journal/ledger'

export function receive(tx: Transaction, storeId?: string) {
  const day = tx.day
  const old = day.recovery
  if (day.phase === 'trading' || !snapshot(day).bankrupt || (old && old.eligibleDay > day.day)) {
    throw new Refusal('aid_unavailable')
  }
  if (day.second && (!storeId || day.day < day.second.activationDay)) throw new Refusal('wrong_store')
  if (storeId && storeId !== day.storeId) {
    const recipient = working(day).find(p => p.storeId === storeId)
    if (!recipient) throw new Refusal('wrong_store')
    tx.point = recipient
  }
  const stage = recoveryStage(isStore(day), !!day.second)
  const items = tx.point.stock.map(i => ({ productId: i.id, quantity: batchQuantity(i.id, stage, working(day).length + 1),
    payout: i.basePurchasePrice, price: i.initialRetailPrice }))
  const batchId = serial('batch', ++day.supplyCount)
  const recoveryId = old?.id ?? serial('recovery', day.supplyCount)
  day.recovery = { storeId: tx.point.storeId, batchId, items, id: recoveryId,
    grace: old?.grace ?? (day.regularDays >= 3 ? 2 : 0), soldToday: false, idleDays: 0, eligibleDay: day.day }
  day.regularDays = 0
  // Помощь не должна запустить старые заказы ни в одной из точек.
  const recipient = tx.point
  if (day.automationRules) day.automationRules = day.automationRules.map(previous => {
    if (!previous.enabled) return previous
    const rule = { ...previous, enabled: false, updatedDay: day.day, pausedByRecovery: recoveryId }
    delete rule.retryAvailableCash
    tx.point = rule.storeId === day.storeId ? day : working(day).find(p => p.storeId === rule.storeId)!
    tx.event({ type: 'rule_saved', productId: rule.productId, rule }, 'system')
    return rule
  })
  tx.point = recipient
  tx.post({ type: 'consignment_received', stage, batchId, items: structuredClone(items) }, 'player', 0)
}

export function giveBack(tx: Transaction) {
  const day = tx.day
  const recovery = day.recovery
  if (!recovery || !recovery.items.some(i => i.quantity) || day.phase === 'trading' ||
    (day.phase === 'morning' && (day.purchasedToday || working(day).some(p => p.purchasedToday)))) throw new Refusal('return_unavailable')
  tx.point = working(day).find(p => p.storeId === recovery.storeId) ?? day
  tx.post({ type: 'consignment_returned', batchId: recovery.batchId,
    items: recovery.items.filter(i => i.quantity) }, 'player', 0)
  recovery.items = recovery.items.map(i => ({ ...i, quantity: 0 }))
  recovery.eligibleDay = day.day + 1
  completeRecovery(tx)
}

export function changeBatchPrice(tx: Transaction, productId: ProductId, price: number) {
  const item = batchFor(tx.day.recovery, tx.point.storeId)?.items.find(i => i.productId === productId && i.quantity)
  if (!item) throw new Refusal('unavailable_product')
  const original = position(tx.point.stock, productId).initialRetailPrice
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
  if (!day.recovery || day.recovery.items.some(i => i.quantity)) return
  const { netAssets, isStore: store } = snapshot(day)
  const cash = day.cashBalance + working(day).reduce((n, p) => n + p.cashBalance, 0)
  const debt = day.maintenanceDebt + working(day).reduce((n, p) => n + p.maintenanceDebt, 0)
  const own = day.stock.some(i => i.quantity) || working(day).some(p => p.stock.some(i => i.quantity))
  if (!recoveryReady(recoveryStage(store, !!day.second), netAssets, cash, debt, own, working(day).length + 1)) return
  // Обычные ценники всё время хранятся на собственных позициях.
  tx.event({ type: 'recovery_completed' }, 'system')
  day.recovery = null
  day.regularDays = 0
}
