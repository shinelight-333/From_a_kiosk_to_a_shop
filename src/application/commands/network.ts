import type { PlayerAction } from '@shared/economy'
import { allocation, canOpenNetwork, INVESTMENT, OPENING, SECOND, START_TRANSFER } from '@shared/network'
import { kopecks } from '@shared/money'
import { Refusal } from '@domain/inventory/stock'
import { snapshot, type Transaction } from '../journal/ledger'

export function openSecond(tx: Transaction, action: Extract<PlayerAction, { name: 'open_second_store' }>) {
  const { day } = tx
  const { amount, copyPrices, expectedRevision } = action
  const { isStore, upgrade } = snapshot(day)
  if (!isStore || day.second || day.phase !== 'evening' || day.revision !== expectedRevision + 1 ||
    !canOpenNetwork(upgrade.profit, day.cashBalance, day.maintenanceDebt, upgrade.recovering, upgrade.batch) ||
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
  tx.event({ type: 'network_created', expansionId: OPENING, transferId: START_TRANSFER, activationDay, copyPrices })
}
