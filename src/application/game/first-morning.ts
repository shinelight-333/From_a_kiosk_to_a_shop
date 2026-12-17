import { CATALOG } from '@domain/catalog'
import { kopecks } from '@shared/money'

export function firstMorning() {
  const stock = CATALOG
    .filter(product => product.availableFromStage === 'kiosk')
    .map(({ id, name, unit, basePurchasePrice, initialRetailPrice }) => ({
      id, name, unit, basePurchasePrice, retailPrice: initialRetailPrice, quantity: 0,
    }))

  return {
    day: 1,
    phase: 'morning',
    cashBalance: kopecks(1_000_000),
    dailyMaintenance: kopecks(25_000),
    stock,
  } as const
}
