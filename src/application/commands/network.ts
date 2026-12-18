import type { PlayerAction } from '@shared/economy'
import type { AutomationRule } from '@shared/automation'
import { transferWindow, allocation, canOpenNetwork, INVESTMENT, OPENING, SECOND, START_TRANSFER } from '@shared/network'
import { kopecks } from '@shared/money'
import { Refusal } from '@domain/inventory/stock'
import { serial, snapshot, type Transaction } from '../journal/ledger'

export function openSecond(tx: Transaction, action: Extract<PlayerAction, { name: 'open_second_store' }>) {
  const { day } = tx
  const { amount, copyPrices, expectedRevision } = action
  const { isStore, upgrade } = snapshot(day)
  if (!isStore || day.second || day.phase !== 'evening' || day.revision !== expectedRevision + 1 ||
    !canOpenNetwork(upgrade.profit, day.cashBalance, day.maintenanceDebt, upgrade.recovering, upgrade.batch, day.earnedOn.length >= 7) ||
    !allocation(day.cashBalance, amount).valid) throw new Refusal('network_unavailable')

  const activationDay = day.day + 1
  const pair = { expansionId: OPENING, transferId: START_TRANSFER, amount: kopecks(amount) }
  tx.post({ type: 'development_investment', amount: kopecks(INVESTMENT), expansionId: OPENING,
    activationDay }, 'player', -INVESTMENT)
  day.second = { storeId: SECOND, activationDay, copyPrices, transfer: amount,
    cashBalance: kopecks(0), maintenanceDebt: kopecks(0), purchasedToday: false, cart: [],
    stock: day.stock.map(item => ({ ...item, quantity: 0, ownedTotalCost: kopecks(0),
      confirmedLossBounds: null, retailPrice: copyPrices ? item.retailPrice : item.initialRetailPrice })) }
  tx.post({ type: 'opening_transfer_out', ...pair }, 'player', -amount)
  tx.point = day.second
  tx.post({ type: 'opening_transfer_in', ...pair }, 'player', amount)
  // Переносим только настройки. Статус, расчёты и ожидание денег относятся к первой кассе.
  const copies: AutomationRule[] = action.copyRules ? (day.automationRules ?? []).map(source => ({
    id: source.id + '_copy', copiedFrom: source.id, storeId: SECOND, enabled: false,
    productId: source.productId, supplierId: source.supplierId, mode: 'fixed', threshold: source.threshold,
    initialTarget: source.initialTarget, cashReserve: source.cashReserve, wholesaleFallback: source.wholesaleFallback,
    ...(source.exceptions ? { exceptions: [...source.exceptions] } : {}),
    createdDay: day.day, updatedDay: day.day,
  })) : []
  if (copies.length) day.automationRules = [...day.automationRules!, ...copies]
  tx.event({ type: 'network_created', expansionId: OPENING, transferId: START_TRANSFER, activationDay, copyPrices,
    ...(copies.length ? { copiedRules: copies } : {}) })
}

export function transferMoney(tx: Transaction, action: Extract<PlayerAction, { name: 'transfer_money' }>) {
  const { day } = tx
  const { fromStoreId, toStoreId, amount, expectedRevision } = action
  if (!day.second || transferWindow(day)) throw new Refusal('wrong_phase')
  const points = [day, day.second]
  const source = points.find(p => p.storeId === fromStoreId)
  const target = points.find(p => p.storeId === toStoreId)
  if (!source || !target || source === target) throw new Refusal('wrong_store')
  if (day.revision !== expectedRevision + 1) throw new Refusal('stale_transfer')
  if (source.maintenanceDebt) throw new Refusal('outstanding_debt')
  if (!Number.isSafeInteger(amount) || amount < 1) throw new Refusal('invalid_amount')
  if (amount > source.cashBalance) throw new Refusal('insufficient_cash')
  const pair = { transferId: serial('transfer', day.lastOperationSequence + 1),
    fromStoreId, toStoreId, amount: kopecks(amount) }
  tx.point = source
  tx.post({ type: 'transfer_out', ...pair }, 'player', -amount)
  tx.point = target
  tx.post({ type: 'transfer_in', ...pair }, 'player', amount)
}
