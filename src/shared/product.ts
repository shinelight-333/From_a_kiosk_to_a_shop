export const PRODUCT_IDS = [
  'water', 'bread', 'cookies', 'juice', 'milk', 'eggs',
  'yogurt', 'chocolate', 'tea', 'cheese',
] as const

export type ProductId = typeof PRODUCT_IDS[number]
