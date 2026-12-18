import { branches } from '@shared/network'
import type { GameSnapshot } from '@contracts/economy'
import { validSimulationDays } from '@shared/economy'
import { batchFor } from '@shared/recovery'

export function period(value: string, game: Pick<GameSnapshot, 'phase' | 'day'>) {
  const days = Number(value)
  if (!/^\d+$/.test(value) || !validSimulationDays(days)) return
  const start = game.day + Number(game.phase === 'evening')
  return { days, start, end: start + days - 1 }
}

export function duration(days: number) {
  const form = new Intl.PluralRules('ru').select(days)
  return days + (form === 'one' ? ' день' : form === 'few' ? ' дня' : ' дней')
}

// Ориентир из плана для шести групп записей. Индексы браузера не учтены.
export function storageForecast(estimate: { usage?: number, quota?: number } | undefined, visits: number) {
  if (!estimate?.quota || estimate.usage === undefined) return
  const growth = visits * 31_100_000 / 9000
  const used = estimate.usage * 100 / estimate.quota
  const projected = used + growth * 100 / estimate.quota
  return { used: Math.floor(used), projected: Math.ceil(projected),
    warn: used >= 90 || projected >= 90, info: used >= 75 }
}

export function supplies(game: GameSnapshot) {
  const rules = game.automationRules?.filter(rule => rule.enabled) ?? []
  const points = [game, ...branches(game)]
  const stock = points.flatMap((point, index) => point.stock.map(item => {
    const batch = batchFor(game.recovery, point.storeId)?.items.find(row => row.productId === item.id)?.quantity ?? 0
    return {
      label: item.name + (game.second ? ' в № ' + (index + 1) : ''),
      quantity: item.quantity + batch,
      enabled: rules.some(rule => rule.storeId === point.storeId && rule.productId === item.id),
    }
  }))
  const withoutRule = stock.filter(item => !item.enabled).sort((a, b) => a.quantity - b.quantity)
  return { stock, enabled: rules.length, total: stock.length, risk: withoutRule[0],
    empty: stock.filter(item => !item.quantity).length }
}
