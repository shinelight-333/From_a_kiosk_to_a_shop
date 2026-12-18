import { storeActivity } from './store-activity'
import { FIRST, isNetworkMode } from '@shared/network'
import { checkFormat, SAVE_VERSION, type Location } from './format'
import type { Owner } from '../session/ownership'
import { goals } from '@shared/finance'
import { INVESTMENT, OPENING, SECOND, START_TRANSFER } from '@shared/network'
import { withRoutes } from '@domain/customers/store-routes'
import { updateAdaptation, WINDOW_DAYS, type AdaptationState } from '@domain/adaptation/target'
import { UPGRADE_COST } from '@domain/development/store-upgrade'
import type Dexie from 'dexie'
import { PRODUCT_IDS } from '@shared/product'
import { fixedRule, type AutomationRule } from '@shared/automation'
import { SaveError, type SavedGame } from '@application/ports/save'
import { readArchive, rows } from './records'
import { legacyLevels } from '@domain/development/levels'

function check(test: unknown, detail: string) {
  if (!test) throw new SaveError('corrupt', detail)
}

async function loadAdaptation(db: Dexie, gameId: string): Promise<AdaptationState[]> {
  const states: AdaptationState[] = await rows(db, 'adaptationStates', gameId).toArray()
  // Сверяем границы с последними сбросами, прежде чем разрешить восстановление старых окон.
  const resets = await db.table('gameEvents').where('[gameId+type+day+eventSequence]')
    .between([gameId, 'adaptation_reset', 0, 0], [gameId, 'adaptation_reset', Infinity, Infinity]).reverse().toArray()
  const seen = new Set<string>()
  for (const event of resets) {
    check(Array.isArray(event.affected) && event.affected.length &&
      event.resetThroughDay === event.day - Number(event.phase === 'morning'),
    'Повреждена запись о сбросе адаптации.')
    for (const item of event.affected) {
      const key = event.storeId + '/' + item.productId
      if (seen.has(key)) continue
      seen.add(key)
      const state = states.find(s => s.storeId === event.storeId && s.productId === item.productId)
      check(state && state.resetAtSequence === event.eventSequence && state.resetAtDay === event.day &&
        state.resetThroughDay === event.resetThroughDay,
      'Сброс адаптации не совпадает с сохранённым расчётом.')
    }
  }
  check(states.every(s => s.resetAtDay === undefined || seen.has(s.storeId + '/' + s.productId)),
    'В журнале отсутствует сброс адаптации.')
  if (states.length) return states

  // В 20.1 записывались только дневные наблюдения. Пригодность дня общая
  // для всей сети, поэтому достаточно дойти до пятого подходящего дня включительно.
  const days = new Set<number>()
  const recent = await db.table('demandObservations').where('[gameId+day]')
    .between([gameId, 0], [gameId, Infinity]).reverse().until(row => {
      if (days.size === WINDOW_DAYS && !days.has(row.day)) return true
      if (row.eligible && !row.isRecoveryDay) days.add(row.day)
      return false
    }).toArray()
  return updateAdaptation([], recent.reverse())
}

export async function loadOwner(db: Dexie, gameId: string): Promise<Owner> {
  const owner: Owner = await db.table('activeSessions').get(gameId)
  check(owner?.gameId === gameId && owner.sessionId && owner.tabId && Number.isSafeInteger(owner.ownershipVersion),
    'Не удалось определить право записи.')
  return owner
}

export async function load(db: Dexie, gameId: string, version: 2 | 3 = SAVE_VERSION): Promise<SavedGame> {
  const game = await db.table('games').get(gameId)
  check(game?.id === gameId && game.status === 'active', 'Активная игра не найдена.')
  checkFormat(game, version)
  check(game.player && ['kiosk', 'store', 'network'].includes(game.business?.stage), 'Нет данных игрока или точки.')
  const points: Location[] = game.business.locations
  check(Array.isArray(points) && points[0]?.storeId === FIRST && points[0].activationDay === 1,
    'Не найдена первая точка прохождения.')
  const storeId = points[0]!.storeId
  const day = game.currentDay
  const expansion = await db.table('expansions').get([gameId, 'upgrade_to_store'])
  const network = await db.table('expansions').get([gameId, OPENING])
  const branch = points.find(point => point?.storeId === SECOND)
  check(points.length === (network ? 2 : 1) && (!network || (branch &&
    Number.isSafeInteger(branch.activationDay) && branch.activationDay === network.activationDay)),
  'Список точек не совпадает с оплаченными открытиями.')
  const active = branch && day >= branch.activationDay
  let pendingCopies: AutomationRule[] = []
  const storeOpeningDay = expansion?.activationDay
  const opened = storeOpeningDay !== undefined && day >= storeOpeningDay
  check(game.business.stage === (network ? 'network' : opened ? 'store' : 'kiosk'), 'Стадия бизнеса не совпадает с датой открытия.')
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
  const store = stores.find(point => point.id === storeId)
  check(stores.length === points.length && store?.status === 'active',
    'Нарушена связь с ларьком.')
  const progress = await db.table('storeDayStates').get([gameId, storeId, day])
  const cart = await db.table('purchaseCarts').get([gameId, storeId])
  check(progress && cart?.day === day, 'Нет данных дня или корзины.')
  const pendingRuleChecks: NonNullable<SavedGame['day']['pendingRuleChecks']> = []
  function readChecks(tasks: typeof pendingRuleChecks | undefined, point: string) {
    if (tasks === undefined) return
    check(Array.isArray(tasks) && tasks.length <= PRODUCT_IDS.length && tasks.every(t => t?.storeId === point),
      'Повреждена очередь автозакупок магазина.')
    pendingRuleChecks.push(...tasks)
  }
  readChecks(progress.pendingRuleChecks, storeId)
  const inventory = await rows(db, 'stockPositions', gameId).toArray()
  const stock = inventory.filter(row => row.storeId === storeId)
  stock.sort((a, b) => PRODUCT_IDS.indexOf(a.productId) - PRODUCT_IDS.indexOf(b.productId))
  check(stock.every(item => item.storeId === storeId && item.id === item.productId), 'Ошибка привязки полок.')
  let second
  if (network && branch) {
    const other = stores.find(point => point.id === branch.storeId)
    const transfer = await db.table('transfers').get([gameId, START_TRANSFER])
    const otherDay = await db.table('storeDayStates').get([gameId, SECOND, day])
    readChecks(otherDay?.pendingRuleChecks, SECOND)
    check(otherDay?.isTradingDay === (active && game.phase !== 'morning') &&
      otherDay.purchasedToday === other?.purchasedToday, 'Неверное состояние дня второй точки.')
    const otherCart = await db.table('purchaseCarts').get([gameId, SECOND])
    const status = active ? 'active' : 'pending'
    check(opened && other?.status === status && network.status === status &&
      network.confirmationDay >= storeOpeningDay && network.activationDay === network.confirmationDay + 1 &&
      network.sourceStoreId === storeId && network.targetStoreId === SECOND && network.investmentAmount === INVESTMENT &&
      (active ? !network.pendingGameId : network.pendingGameId === gameId && game.phase === 'evening' && day === network.confirmationDay) &&
      transfer?.expansionId === OPENING && transfer.fromStoreId === storeId && transfer.toStoreId === SECOND &&
      transfer.day === network.confirmationDay && otherCart?.day === day && transfer.id === network.transferId,
    'Нарушена связь второй точки со стартовым переводом.')
    const [payment, out, incoming] = await Promise.all([network.investmentOperationId, transfer.outgoingId,
      transfer.incomingId].map(id => db.table('operations').where('[gameId+id]').equals([gameId, id]).first()))
    const event = await db.table('gameEvents').where('[gameId+id]').equals([gameId, network.eventId]).first()
    check(payment?.type === 'development_investment' && payment.amount === INVESTMENT &&
      out?.type === 'opening_transfer_out' && incoming?.type === 'opening_transfer_in' &&
      out.amount === transfer.amount && incoming.amount === transfer.amount && event?.type === 'network_created' &&
      event.copyPrices === network.copyPrices && [payment, out, incoming, event].every(row =>
        row.expansionId === OPENING && row.commandId === event.commandId && row.day === network.confirmationDay),
    'Не подтверждены вложение и обе стороны перевода.')
    if (!active && event.copiedRules !== undefined) {
      check(Array.isArray(event.copiedRules) && event.copiedRules.length <= PRODUCT_IDS.length,
        'Повреждён список правил открытия второй точки.')
      pendingCopies = event.copiedRules
    }
    const shelves = inventory.filter(i => i.storeId === SECOND)
    shelves.sort((a, b) => PRODUCT_IDS.indexOf(a.productId) - PRODUCT_IDS.indexOf(b.productId))
    second = { storeId: branch.storeId, activationDay: branch.activationDay, transfer: transfer.amount,
      copyPrices: network.copyPrices, cashBalance: other.cashBalance, maintenanceDebt: other.maintenanceDebt,
      purchasedToday: other.purchasedToday, cart: otherCart.items,
      stock: shelves.map(({ id, name, unit, availableFromStage, basePurchasePrice, initialRetailPrice, retailPrice,
        quantity, ownedTotalCost, confirmedLossBounds }) => ({ id, name, unit, availableFromStage, basePurchasePrice,
        initialRetailPrice, retailPrice, quantity, ownedTotalCost, confirmedLossBounds })) }
  }
  check(inventory.length === stock.length + (second?.stock.length ?? 0), 'Неизвестная точка хранения.')
  const offers = await db.table('supplierOffers').where('[gameId+day]').equals([gameId, day]).toArray()
  offers.sort((a, b) => PRODUCT_IDS.indexOf(a.productId) - PRODUCT_IDS.indexOf(b.productId)
    || a.supplierId.localeCompare(b.supplierId))
  const visits = await db.table('customerVisits').where('[gameId+day]').equals([gameId, day]).toArray()
  visits.sort((a, b) => a.serviceTimeMs - b.serviceTimeMs || a.storeId.localeCompare(b.storeId))
  check(offers.every(row => row.day === day) && visits.every((row, i) =>
    (row.storeId === storeId || active && row.storeId === SECOND) && row.day === day && !!row.outcome === (i < progress.nextVisit)),
  'Нарушена связь посетителя или поставщика с игровым днём.')
  // В днях магазина из 18.1 есть расписание и корзины, но ещё нет маршрутов.
  // Восстанавливаем их без генерации новых запросов или изменения времени продажи.
  const scheduled = visits.map(({ id, storeId, serviceTimeMs, customerType, requests, route }) =>
    ({ id, serviceTimeMs, customerType, requests, ...(storeId === SECOND ? { storeId } : {}), ...(route ? { route } : {}) }))
  const legacy = opened && !network && visits.every(row => row.route === undefined)
  const plan = legacy ? withRoutes(scheduled) : scheduled
  if (opened && !legacy) check(visits.every(row => row.route?.entrance === row.arrivalTimeMs),
    'Не совпадает время входа в магазин.')
  const achievements = await rows(db, 'achievements', gameId).toArray()
  const adaptationStates = version === 2 && opened ? await loadAdaptation(db, gameId) : []
  const automationRules: AutomationRule[] = (await rows(db, 'automationRules', gameId).toArray())
    .map(({ id, storeId, productId, supplierId, threshold, initialTarget, maximumTarget, cashReserve,
        wholesaleFallback, mode, enabled, createdDay, updatedDay, retryAvailableCash, lastEvaluationId,
        copiedFrom, pausedByRecovery, exceptions }) => ({
      ...(exceptions !== undefined ? { exceptions } : {}),
      id, storeId, productId, supplierId, threshold, initialTarget, cashReserve,
      wholesaleFallback, mode, enabled, createdDay, updatedDay,
      ...(maximumTarget !== undefined ? { maximumTarget } : {}),
      ...(retryAvailableCash !== undefined ? { retryAvailableCash } : {}),
      ...(lastEvaluationId ? { lastEvaluationId } : {}),
      ...(copiedFrom !== undefined ? { copiedFrom } : {}),
      ...(pausedByRecovery !== undefined ? { pausedByRecovery } : {}),
    }))
  if (version === 3) check(automationRules.every(rule => rule.mode === 'fixed'),
    'В сохранении обнаружена незавершённая конвертация правил.')
  // В день открытия копии добавляются после исходных правил. Индекс по ID перемежает их.
  automationRules.sort((a, b) => a.createdDay - b.createdDay || Number(!!a.copiedFrom) - Number(!!b.copiedFrom) ||
    String(a.id).localeCompare(String(b.id), 'en', { numeric: true }))
  if (network && !active) {
    const copies = automationRules.filter(rule => rule.storeId === SECOND)
    check(copies.length === pendingCopies.length && copies.every(rule => {
      const original = pendingCopies.find(row => row?.id === rule.id)
      // Историческое событие открытия остаётся в исходном виде.
      const saved = version === 3 && original ? fixedRule(original) : original
      return saved && Object.keys(saved).length === Object.keys(rule).length &&
        (Object.keys(rule) as (keyof AutomationRule)[]).every(key => key === 'exceptions' ?
          JSON.stringify(saved[key]) === JSON.stringify(rule[key]) : saved[key] === rule[key])
    }), 'Правила второй точки не совпадают с настройками при открытии.')
  }
  achievements.sort((a, b) => goals.findIndex(g => g.code === a.code) - goals.findIndex(g => g.code === b.code))
  const settlement = await db.table('dailySettlements').get([gameId, storeId, day])
  const extra = await db.table('dailySettlements').get([gameId, SECOND, day])
  check(!!extra === (!!active && game.phase === 'evening') && !!settlement === (game.phase === 'evening') && (!settlement || settlement.accruedAmount + (extra?.accruedAmount ?? 0) === progress.accrued),
  'Не совпадает вечерний расчёт.')
  const last = await rows(db, 'operations', gameId).last()
  const event = await db.table('gameEvents').where('[gameId+day+eventSequence]')
    .between([gameId, day, 0], [gameId, day, Infinity]).last()
  let recovery = null
  if (game.business.recoveryId) {
    const terms = await db.table('recoveries').get([gameId, game.business.recoveryId])
    check(terms?.activeGameId === gameId, 'Не удалось найти условия восстановления.')
    const batch = await db.table('recoveryBatches').get([gameId, terms.batchId])
    check(batch?.recoveryId === terms.id && batch.storeId === terms.storeId, 'Не найден остаток партии.')
    const { id, batchId, grace, idleDays, soldToday, eligibleDay } = terms
    recovery = { ...(terms.storeId !== undefined ? { storeId: terms.storeId } : {}), id, batchId, grace, idleDays, soldToday, eligibleDay, items: batch.items }
  }
  check(last?.sequence === game.lastOperationSequence &&
    Math.max(last.eventSequence, event?.eventSequence ?? 0) === game.lastEventSequence,
  'Счётчики не совпадают с последней записью.')
  // При сохранной структуре оставляем доступ к исходным документам для диагностики.
  const latest = last.storeId === SECOND ? second : store
  const needsAudit = last.cashAfter !== latest?.cashBalance || last.debtAfter !== latest?.maintenanceDebt ||
    (!!extra && extra.closingDebt !== second?.maintenanceDebt) ||
    (!!settlement && settlement.closingDebt !== store.maintenanceDebt)
  const mode = active && (await db.table('viewStates').get(gameId))?.viewMode
  const activity = active && storeActivity(await db.table('operations').where('[gameId+day+sequence]')
    .between([gameId, day, 0], [gameId, day, Infinity]).toArray())
  const levels = game.business.earnedOn === undefined ?
    legacyLevels((await readArchive(db, gameId)).history, day) :
    { earnedOn: game.business.earnedOn, discountFrom: game.business.discountFrom }
  const { phase, revision, gameTimeMs, lastOperationSequence, lastEventSequence } = game
  const { cashBalance, maintenanceDebt, paidReceiptCount, supplyCount } = store
  const { nextVisit, closed, revenue, accrued, costOfGoodsSold } = progress
  const simulation = game.simulationId === undefined ? undefined :
    await db.table('simulations').get([gameId, game.simulationId])
  check(game.simulationId === undefined || (simulation && simulation.id === game.simulationId),
    'Не найдена сохранённая позиция симуляции.')
  return {
    ...(simulation ? { simulation } : {}),
    ...(adaptationStates.length ? { adaptationStates } : {}),
    ...(isNetworkMode(mode) ? { mode } : {}),
    ...(activity ? { activity } : {}),
    ...(needsAudit ? { needsAudit } : {}),
    day: { ...levels, gameId, day, storeId, phase, revision, gameTimeMs, lastOperationSequence, lastEventSequence,
      ...(game.business.ruleDefaults !== undefined ? { ruleDefaults: game.business.ruleDefaults } : {}),
      ...(automationRules.length ? { automationRules } : {}),
      ...(pendingRuleChecks.length ? { pendingRuleChecks } : {}),
      ...(expansion ? { storeOpeningDay } : {}), ...(second ? { second } : {}),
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
