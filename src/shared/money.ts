export type MoneyKopecks = number & { readonly __unit: 'kopecks' }

export function isMoney(value: unknown): value is MoneyKopecks {
  return typeof value === 'number' && Number.isSafeInteger(value)
}

export function kopecks(value: number): MoneyKopecks {
  if (!isMoney(value)) throw new RangeError('Сумма должна быть целым числом копеек')
  return value
}
