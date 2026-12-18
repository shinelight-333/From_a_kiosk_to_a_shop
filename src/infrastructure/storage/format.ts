import { SaveError } from '@application/ports/save'
import { FIRST, SECOND } from '@shared/network'

export const SAVE_VERSION = 3
export const RULES_VERSION = '1.0.0'

// Ларёк остаётся первой точкой и после смены формата. Оплаченные открытия
// входят в список сразу, но обслуживают покупателей только с activationDay.
export interface Location {
  storeId: string
  activationDay: number
}

export function locations(second?: { activationDay: number }): Location[] {
  const list = [{ storeId: FIRST, activationDay: 1 }]
  if (second) list.push({ storeId: SECOND, activationDay: second.activationDay })
  return list
}

export function checkFormat(game: { schemaVersion: number, rulesVersion: string } | undefined, version: number) {
  if (!game) throw new SaveError('corrupt', 'Активная игра не найдена.')
  if (game.schemaVersion !== version || game.rulesVersion !== RULES_VERSION) {
    throw new SaveError('version', 'Для этого сохранения нужна совместимая версия игры.')
  }
}
