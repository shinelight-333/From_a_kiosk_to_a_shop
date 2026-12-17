import type { Recovery } from './economy'
import { FIRST, transferWindow } from './network'
import type { ProductId } from './product'

export function recoveryStage(store: boolean, network: boolean) {
  return network ? 'network' : store ? 'store' : 'kiosk'
}

export type RecoveryStage = ReturnType<typeof recoveryStage>

export const goals = {
  kiosk: { target: 50_000, charge: 25_000 },
  store: { target: 150_000, charge: 70_000 },
  network: { target: 300_000, charge: 140_000 },
}

const quantities: Record<ProductId, [number, number]> = {
  water: [11, 19], bread: [16, 29], cookies: [12, 21], juice: [9, 15], milk: [15, 27],
  eggs: [9, 16], yogurt: [8, 15], chocolate: [8, 15], tea: [6, 11], cheese: [6, 12],
}

export function batchQuantity(id: ProductId, stage: RecoveryStage) {
  return stage === 'kiosk' ? 10 : quantities[id][stage === 'network' ? 1 : 0]
}

export function batchFor(recovery: Recovery | null, storeId: string) {
  return recovery && (recovery.storeId ?? FIRST) === storeId ? recovery : null
}

type Point = { cashBalance: number, maintenanceDebt: number, purchasedToday: boolean }
type Business = Point & { phase: string, day: number, second?: Point & { activationDay: number } }

export function purchaseFunding(game: Business, minimum: number) {
  const other = game.second
  const best = Math.max(game.cashBalance, other?.cashBalance ?? 0)
  if (!other || transferWindow(game) || (game.maintenanceDebt && other.maintenanceDebt)) {
    return { available: best, transfer: null }
  }
  const available = game.cashBalance + other.cashBalance
  const reverse = !!game.maintenanceDebt || (!other.maintenanceDebt && game.cashBalance > other.cashBalance)
  const amount = minimum - (reverse ? game.cashBalance : other.cashBalance)
  return { available, transfer: best < minimum && available >= minimum ? { reverse, amount } : null }
}

type Inventory = { stock: readonly { quantity: number }[] }

export function businessStopped(game: Business & Inventory & { second?: Inventory & Point & { activationDay: number },
  recovery: Recovery | null }, minimum: number, confirmedDelivery = false) {
  return game.phase !== 'trading' && !confirmedDelivery && !game.stock.some(i => i.quantity) &&
    !game.second?.stock.some(i => i.quantity) && !game.recovery?.items.some(i => i.quantity) &&
    purchaseFunding(game, minimum).available < minimum
}

export function recoveryReady(stage: RecoveryStage, net: number, cash: number, debt: number, own: boolean) {
  const { target, charge } = goals[stage]
  return debt === 0 && net >= target && (own || cash >= charge)
}
