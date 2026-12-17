import { UPGRADE_COST, isStore, type Stage } from '../development/store-upgrade'
import { goals } from '@shared/finance'
import { kopecks, type MoneyKopecks } from '@shared/money'
import { Refusal } from '../inventory/stock'

export const INITIAL_CAPITAL = kopecks(1_000_000)
export const TARIFF = { rent: kopecks(15_000), utilities: kopecks(5_000), service: kopecks(5_000) }
export const MAINTENANCE = kopecks(Object.values(TARIFF).reduce<number>((sum, n) => sum + n, 0))

const STORE_TARIFF = { rent: kopecks(40_000), utilities: kopecks(15_000), service: kopecks(15_000) }
const STORE_MAINTENANCE = kopecks(Object.values(STORE_TARIFF).reduce<number>((sum, n) => sum + n, 0))
export const tariff = (stage: Stage) => isStore(stage) ? STORE_TARIFF : TARIFF
export const maintenance = (stage: Stage) => isStore(stage) ? STORE_MAINTENANCE : MAINTENANCE

export interface Accounts {
  storeOpeningDay?: number
  cashBalance: MoneyKopecks
  personalBalance: MoneyKopecks
  maintenanceDebt: MoneyKopecks
  priorProfit: MoneyKopecks
  revenue: MoneyKopecks
  costOfGoodsSold: MoneyKopecks
  accrued: MoneyKopecks
  paidReceiptCount: number
}

export function financials(accounts: Accounts) {
  const { revenue, costOfGoodsSold, accrued, personalBalance, maintenanceDebt, cashBalance } = accounts
  const grossProfit = kopecks(revenue - costOfGoodsSold)
  const operatingProfit = kopecks(grossProfit - accrued)
  const invested = accounts.storeOpeningDay ? UPGRADE_COST : kopecks(0)
  const withdrawalLimit = kopecks(maintenanceDebt ? 0 :
    Math.max(0, Math.min(cashBalance, accounts.priorProfit + operatingProfit - invested - personalBalance)))
  return { grossProfit, operatingProfit, withdrawalLimit, invested }
}

export function withdraw(accounts: Accounts, amount: number, confirmed: boolean, minimumPurchase: number,
  emptyShelves: boolean) {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Refusal('invalid_amount')
  if (accounts.maintenanceDebt) throw new Refusal('outstanding_debt', { debt: accounts.maintenanceDebt })
  const { withdrawalLimit } = financials(accounts)
  if (amount > withdrawalLimit) throw new Refusal('limit_exceeded', { withdrawalLimit })
  const cashAfter = kopecks(accounts.cashBalance - amount)
  const dailyMaintenance = accounts.storeOpeningDay ? STORE_MAINTENANCE : MAINTENANCE
  if (!confirmed && (cashAfter < dailyMaintenance || cashAfter < minimumPurchase)) {
    throw new Refusal('risk_confirmation_required', { cashAfter, dailyMaintenance,
      minimumPurchase, bankruptcyRisk: emptyShelves && cashAfter < minimumPurchase })
  }
  const personalAfter = kopecks(accounts.personalBalance + amount)
  const achievements = goals.filter(goal => accounts.personalBalance < goal.threshold && personalAfter >= goal.threshold)
  return { amount: kopecks(amount), personalBefore: accounts.personalBalance, personalAfter,
    limitBefore: withdrawalLimit, limitAfter: kopecks(withdrawalLimit - amount),
    achievements: achievements.map(goal => goal.code) }
}
