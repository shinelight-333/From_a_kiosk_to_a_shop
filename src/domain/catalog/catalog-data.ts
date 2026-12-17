import { kopecks } from '@shared/money'
import type { ProductId } from '@shared/product'

function product(
  id: ProductId, name: string, unit: string, purchase: number, retail: number,
  availableFromStage: 'kiosk' | 'store' = 'kiosk',
) {
  return {
    id, name, unit, availableFromStage,
    basePurchasePrice: kopecks(purchase),
    initialRetailPrice: kopecks(retail),
  } as const
}

export const CATALOG = [
  product('water', 'Вода', 'Бутылка 0,5 л', 2_000, 3_500),
  product('bread', 'Хлеб', 'Буханка', 3_000, 4_000),
  product('cookies', 'Печенье', 'Пачка 200 г', 4_500, 7_000),
  product('juice', 'Сок', 'Упаковка 0,5 л', 5_500, 8_500),
  product('milk', 'Молоко', 'Упаковка 1 л', 6_000, 9_000),
  product('eggs', 'Яйца', 'Упаковка 10 шт.', 9_000, 12_500),
  product('yogurt', 'Йогурт', 'Стаканчик 150 г', 4_000, 6_000, 'store'),
  product('chocolate', 'Шоколад', 'Плитка 90 г', 6_000, 9_500, 'store'),
  product('tea', 'Чай', 'Упаковка 25 пакетиков', 8_000, 12_000, 'store'),
  product('cheese', 'Сыр', 'Упаковка 200 г', 12_000, 17_000, 'store'),
] as const
