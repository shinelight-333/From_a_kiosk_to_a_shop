import { preference, type WaitStats } from './waiting'
import type { ProductId } from './product'

export const departments = [
  { title: 'Напитки', ids: ['water', 'juice'] },
  { title: 'Выпечка', ids: ['bread', 'cookies'] },
  { title: 'Молочные', ids: ['milk', 'yogurt'] },
  { title: 'Сыр и яйца', ids: ['cheese', 'eggs'] },
  { title: 'Чай и сладости', ids: ['tea', 'chocolate'] },
] as const

export const names: Record<ProductId, string> = {
  water: 'Вода', bread: 'Хлеб', cookies: 'Печенье', juice: 'Сок', milk: 'Молоко',
  eggs: 'Яйца', cheese: 'Сыр', yogurt: 'Йогурт', tea: 'Чай', chocolate: 'Шоколад',
}
export const level = (n: number) => n >= 21 ? 4 : n >= 10 ? 3 : n >= 5 ? 2 : n > 0 ? 1 : 0
export const labels = ['Нет товара', 'Мало', 'Немного', 'Средний запас', 'Много']

export function shorterLane(lengths: [number, number], past?: WaitStats) {
  if (Math.min(...lengths) >= 4) return null
  if (lengths[0] === lengths[1] && past && preference(past) === 'second') return 1
  return lengths[0] <= lengths[1] ? 0 : 1
}
