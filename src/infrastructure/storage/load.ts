import { withRoutes } from '@domain/customers/store-routes'
import { UPGRADE_COST } from '@domain/development/store-upgrade'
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
  check(game.player && ['kiosk', 'store'].includes(game.business?.stage), 'Нет данных игрока или точки.')
  const storeId = 'store_001'
  const day = game.currentDay
  const expansion = await db.table('expansions').get([gameId, 'upgrade_to_store'])
  const storeOpeningDay = expansion?.activationDay
  const opened = storeOpeningDay !== undefined && day >= storeOpeningDay
  check(game.business.stage === (opened ? 'store' : 'kiosk'), 'Стадия бизнеса не совпадает с датой открытия.')
  if (expansion) {
    const payment = await db.table('operations').where('[gameId+id]').equals([gameId, expansion.investmentOperationId]).first()
    check(Number.isSafeInteger(storeOpeningDay) && expansion.confirmationDay === storeOpeningDay - 1 &&
      expansion.sourceStoreId === storeId && expansion.targetStoreId === storeId &&
      expansion.investmentAmount === UPGRADE_COST && payment?.type === 'development_investment' &&
      payment.amount === UPGRADE_COST && payment.activationDay === storeOpeningDay && payment.day === expansion.confirmationDay &&
      (opened ? expansion.status === 'active' && !expansion.pendingGameId :
        expansion.status === 'pending' && expansion.pendingGameId === gameId && game.phase === 'evening' &&
        expansion.confirmationDay === day), 'Не удалось подтвердить вложение в магазин.')
  }
  const stores = await rows(db, 'stores', gameId).toArray()
  const store = stores[0]
  check(stores.length === 1 && store.id === storeId && store.status === 'active', 'Нарушена связь с ларьком.')
  const progress = await db.table('storeDayStates').get([gameId, storeId, day])
  const cart = await db.table('purchaseCarts').get([gameId, storeId])
  check(progress && cart?.day === day, 'Нет данных дня или корзины.')
  const stock = await rows(db, 'stockPositions', gameId).toArray()
  stock.sort((a, b) => PRODUCT_IDS.indexOf(a.productId) - PRODUCT_IDS.indexOf(b.productId))
  check(stock.every(item => item.storeId === storeId && item.id === item.productId), 'Ошибка привязки полок.')
  const offers = await db.table('supplierOffers').where('[gameId+day]').equals([gameId, day]).toArray()
  offers.sort((a, b) => PRODUCT_IDS.indexOf(a.productId) - PRODUCT_IDS.indexOf(b.productId)
    || a.supplierId.localeCompare(b.supplierId))
  const visits = await db.table('customerVisits').where('[gameId+day]').equals([gameId, day]).sortBy('serviceTimeMs')
  check(offers.every(row => row.day === day) && visits.every((row, i) =>
    row.storeId === storeId && row.day === day && !!row.outcome === (i < progress.nextVisit)),
  'Нарушена связь посетителя или поставщика с игровым днём.')
  // В днях магазина из 18.1 есть расписание и корзины, но ещё нет маршрутов.
  // Восстанавливаем их без генерации новых запросов или изменения времени продажи.
  const scheduled = visits.map(({ id, serviceTimeMs, customerType, requests, route }) =>
    ({ id, serviceTimeMs, customerType, requests, ...(route ? { route } : {}) }))
  const legacy = opened && visits.every(row => row.route === undefined)
  const plan = legacy ? withRoutes(scheduled) : scheduled
  if (opened && !legacy) check(visits.every(row => row.route?.entrance === row.arrivalTimeMs),
    'Не совпадает время входа в магазин.')
  const achievements = await rows(db, 'achievements', gameId).toArray()
  const settlement = await db.table('dailySettlements').get([gameId, storeId, day])
  check(!!settlement === (game.phase === 'evening') && (!settlement || settlement.accruedAmount === progress.accrued),
  'Не совпадает вечерний расчёт.')
  const last = await rows(db, 'operations', gameId).last()
  const event = await db.table('gameEvents').where('[gameId+day+eventSequence]')
    .between([gameId, day, 0], [gameId, day, Infinity]).last()
  let recovery = null
  if (game.business.recoveryId) {
    const terms = await db.table('recoveries').get([gameId, game.business.recoveryId])
    check(terms?.activeGameId === gameId, 'Не удалось найти условия восстановления.')
    const batch = await db.table('recoveryBatches').get([gameId, terms.batchId])
    check(batch?.recoveryId === terms.id, 'Не найден остаток партии.')
    const { id, batchId, grace, idleDays, soldToday, eligibleDay } = terms
    recovery = { id, batchId, grace, idleDays, soldToday, eligibleDay, items: batch.items }
  }
  check(last?.sequence === game.lastOperationSequence &&
    Math.max(last.eventSequence, event?.eventSequence ?? 0) === game.lastEventSequence,
  'Счётчики не совпадают с последней записью.')
  // При сохранной структуре оставляем доступ к исходным документам для диагностики.
  const needsAudit = last.cashAfter !== store.cashBalance || last.debtAfter !== store.maintenanceDebt ||
    (!!settlement && settlement.closingDebt !== store.maintenanceDebt)
  const { phase, revision, gameTimeMs, lastOperationSequence, lastEventSequence } = game
  const { cashBalance, maintenanceDebt, paidReceiptCount, supplyCount } = store
  const { nextVisit, closed, revenue, accrued, costOfGoodsSold } = progress
  return {
    ...(needsAudit ? { needsAudit } : {}),
    day: { gameId, day, storeId, phase, revision, gameTimeMs, lastOperationSequence, lastEventSequence,
      ...(expansion ? { storeOpeningDay } : {}),
      recovery, regularDays: game.business.regularDays ?? 3, priorProfit: progress.priorProfit ?? 0,
      purchasedToday: progress.purchasedToday ?? (day === 1 && supplyCount > 0),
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
    results: visits.slice(0, nextVisit).map((row, i) => legacy ? { ...row.result, route: plan[i]!.route } : row.result),
    plan,
    random: await rows(db, 'randomStates', gameId).toArray(),
  }
}
