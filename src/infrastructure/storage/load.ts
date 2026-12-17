import type Dexie from 'dexie'
import { PRODUCT_IDS } from '@shared/product'
import { SaveError, type SavedGame } from '@application/ports/save'
import { rows } from './records'

function check(test: unknown, detail: string) {
  if (!test) throw new SaveError('corrupt', detail)
}

export async function load(db: Dexie, gameId: string): Promise<SavedGame> {
  const game = await db.table('games').get(gameId)
  check(game?.id === gameId && game.status === 'active', 'Активная игра не найдена.')
  if (game.schemaVersion !== 1 || game.rulesVersion !== '1.0.0') {
    throw new SaveError('version', 'Для этого сохранения нужна совместимая версия игры.')
  }
  check(game.player && game.business?.stage === 'kiosk', 'Нет данных игрока или ларька.')
  const storeId = 'store_001'
  const day = game.currentDay
  const stores = await rows(db, 'stores', gameId).toArray()
  const store = stores[0]
  check(stores.length === 1 && store.id === storeId && store.status === 'active', 'Нарушена связь с ларьком.')
  const progress = await db.table('storeDayStates').get([gameId, storeId, day])
  const cart = await db.table('purchaseCarts').get([gameId, storeId])
  check(progress && cart?.day === day, 'Нет данных дня или корзины.')
  const stock = await rows(db, 'stockPositions', gameId).toArray()
  stock.sort((a, b) => PRODUCT_IDS.indexOf(a.productId) - PRODUCT_IDS.indexOf(b.productId))
  check(stock.every(item => item.storeId === storeId && item.id === item.productId), 'Ошибка привязки полок.')
  const offers = await rows(db, 'supplierOffers', gameId).toArray()
  offers.sort((a, b) => PRODUCT_IDS.indexOf(a.productId) - PRODUCT_IDS.indexOf(b.productId)
    || a.supplierId.localeCompare(b.supplierId))
  const visits = await rows(db, 'customerVisits', gameId).toArray()
  check(offers.every(row => row.day === day) && visits.every((row, i) =>
    row.storeId === storeId && row.day === day && !!row.outcome === (i < progress.nextVisit)),
  'Нарушена связь посетителя или поставщика с игровым днём.')
  const achievements = await rows(db, 'achievements', gameId).toArray()
  const settlement = await db.table('dailySettlements').get([gameId, storeId, day])
  check(!!settlement === (game.phase === 'evening') && (!settlement ||
    (settlement.closingDebt === store.maintenanceDebt && settlement.accruedAmount === progress.accrued)),
  'Не совпадает вечерний расчёт.')
  const last = await rows(db, 'operations', gameId).last()
  const event = await rows(db, 'gameEvents', gameId).last()
  check(last?.sequence === game.lastOperationSequence && last.cashAfter === store.cashBalance &&
    last.debtAfter === store.maintenanceDebt &&
    Math.max(last.eventSequence, event?.eventSequence ?? 0) === game.lastEventSequence,
  'Касса, долг или счётчики не совпадают с последней записью.')
  const { phase, revision, gameTimeMs, lastOperationSequence, lastEventSequence } = game
  const { cashBalance, maintenanceDebt, paidReceiptCount, supplyCount } = store
  const { nextVisit, closed, revenue, accrued, costOfGoodsSold } = progress
  return {
    day: { gameId, day, storeId, phase, revision, gameTimeMs, lastOperationSequence, lastEventSequence,
      speed: game.speed, isPaused: phase === 'trading',
      personalBalance: game.player.personalBalance, cashBalance, maintenanceDebt, paidReceiptCount,
      supplyCount, revenue, accrued, costOfGoodsSold, cart: cart.items,
      stock: stock.map(({ id, name, unit, availableFromStage, basePurchasePrice, initialRetailPrice, retailPrice, quantity,
        ownedTotalCost, confirmedLossBounds }) => ({ id, name, unit, availableFromStage, basePurchasePrice, initialRetailPrice,
        retailPrice, quantity, ownedTotalCost, confirmedLossBounds })),
      offers: offers.map(({ productId, supplierId, unitPrice, minimumQuantity, discountBps }) =>
        ({ productId, supplierId, unitPrice, minimumQuantity, discountBps })),
      achievements: achievements.map(({ code, day, operationId, balanceAtUnlock }) =>
        ({ code, day, operationId, balanceAtUnlock })),
    },
    nextVisit, closed, savedAt: game.savedAt,
    results: visits.slice(0, nextVisit).map(row => row.result),
    plan: visits.map(({ id, serviceTimeMs, customerType, requests }) => ({ id, serviceTimeMs, customerType, requests })),
    random: await rows(db, 'randomStates', gameId).toArray(),
  }
}
