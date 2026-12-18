import { STORE_PROFIT, STORE_RECEIPTS } from '@shared/levels'
import type { Recovery } from '@shared/economy'
import { kopecks } from '@shared/money'
import { CATALOG } from '../catalog'
import type { StockPosition } from '../inventory/stock'

export const UPGRADE_COST = kopecks(1_000_000)
const RESERVE = kopecks(500_000)

export interface Stage {
  day: number
  storeOpeningDay?: number
}

export function isStore({ day, storeOpeningDay }: Stage) {
  return storeOpeningDay !== undefined && day >= storeOpeningDay
}

export function stockForMorning(stock: StockPosition[], stage: Stage) {
  if (stage.storeOpeningDay !== stage.day + 1) return stock
  return [...stock, ...CATALOG.filter(item => item.availableFromStage === 'store').map(item => ({
    ...item, retailPrice: item.initialRetailPrice, quantity: 0, ownedTotalCost: kopecks(0), confirmedLossBounds: null,
  }))]
}

interface Progress {
  receipts: number
  profit: number
  cash: number
  debt: number
  recovering: boolean
  batch: boolean
}

export function requirements({ receipts, profit, cash, debt, recovering, batch }: Progress,
  earned = receipts >= STORE_RECEIPTS && profit >= STORE_PROFIT) {
  const targets = { receipts: STORE_RECEIPTS, profit: kopecks(STORE_PROFIT), cash: kopecks(UPGRADE_COST + RESERVE) }
  const eligible = earned && cash >= targets.cash &&
    !debt && !recovering && !batch
  return { targets, eligible, recovering, batch, cost: UPGRADE_COST, reserve: RESERVE,
    after: kopecks(cash - UPGRADE_COST), profit }
}

export function upgradeProgress(state: { earnedOn: number[], paidReceiptCount: number, cashBalance: number,
  maintenanceDebt: number, recovery: Recovery | null }, profit: number) {
  return requirements({ receipts: state.paidReceiptCount, profit, cash: state.cashBalance,
    debt: state.maintenanceDebt, recovering: !!state.recovery,
    batch: !!state.recovery?.items.some(i => i.quantity > 0) }, state.earnedOn.length >= 4)
}
