import { batchQuantity, recoveryStage } from '@shared/recovery'
import { validSimulationDays, type SimulationState } from '@shared/economy'
import { ruleFields, validDefaults, validSettings } from '@shared/automation'
import { branches, expansions, numberOf, working, STORE_IDS, MINIMUM, SECOND } from '@shared/network'
import { sameStats, validStats, WAIT_DAYS } from '@shared/waiting'
import { storeRoutes } from '@domain/customers/store-routes'
import { ALGORITHM_VERSION, calculateWindow, WINDOW_DAYS } from '@domain/adaptation/target'
import { INITIAL_CAPITAL } from '@domain/finance/kiosk'
import { snapshot } from '../journal/ledger'
import { CATALOG } from '@domain/catalog'
import { firstDayOffers, supplierDiscount, validateCart } from '@domain/purchasing/purchase'
import { SaveError, type Progress, type SavedGame } from '../ports/save'

export function intact(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new SaveError('corrupt', reason)
}

function natural(n: number) {
  return Number.isSafeInteger(n) && n >= 0
}

export function balanced(save: SavedGame) {
  const state = snapshot(save.day)
  return state.netAssets + state.personalBalance + state.invested === INITIAL_CAPITAL + state.priorProfit + state.operatingProfit
}

function validateAdaptation({ day, adaptationStates = [] }: SavedGame) {
  const pairs = new Set<string>()
  const latest = day.phase === 'evening' ? day.day : day.day - 1
  const processed = adaptationStates.find(state => state.lastProcessedDay !== 0)?.lastProcessedDay
  if (processed !== undefined) {
    const activeSecond = day.second && day.second.activationDay <= processed
    intact(adaptationStates.filter(s => s.lastProcessedDay === processed).length ===
      day.stock.length + (activeSecond ? day.second!.stock.length : 0),
      'Сохранены расчёты спроса не для всех товаров.')
  }
  for (const state of adaptationStates) {
    if (state.algorithmVersion !== ALGORITHM_VERSION) {
      throw new SaveError('version', 'Для расчёта спроса нужна совместимая версия игры.')
    }
    const { storeId, productId, observations, lastProcessedDay } = state
    const point = storeId === day.storeId ? day : day.second
    const opening = storeId === day.storeId ? day.storeOpeningDay : day.second?.activationDay
    const key = storeId + '/' + productId
    intact(state.gameId === day.gameId && point && point.storeId === storeId &&
      point.stock.some(item => item.id === productId) && !pairs.has(key) &&
      opening !== undefined && opening <= day.day && natural(lastProcessedDay) &&
      ((lastProcessedDay === processed && lastProcessedDay >= opening) ||
        (lastProcessedDay === 0 && state.resetAtDay !== undefined && opening > (processed ?? 0))) &&
      lastProcessedDay <= latest && Array.isArray(observations) && observations.length <= WINDOW_DAYS,
    'Нарушена связь расчёта спроса с магазином, товаром или днём.')
    pairs.add(key)
    const { resetAtDay, resetAtSequence, resetThroughDay } = state
    if (resetAtDay !== undefined || resetAtSequence !== undefined || resetThroughDay !== undefined) {
      intact(resetAtDay !== undefined && resetAtSequence !== undefined && resetThroughDay !== undefined &&
        natural(resetAtDay) && resetAtDay >= opening && resetAtDay <= day.day &&
        natural(resetAtSequence) && resetAtSequence > 0 && resetAtSequence <= day.lastEventSequence &&
        (resetThroughDay === resetAtDay || resetThroughDay === resetAtDay - 1),
      'Повреждена граница сброса адаптации.')
    }
    let previousDay = Math.max(opening - 1, resetThroughDay ?? 0)
    for (const row of observations) {
      intact(row && row.gameId === day.gameId && row.storeId === storeId && row.productId === productId &&
        row.eligible === true && row.isRecoveryDay === false && natural(row.day) &&
        row.day > previousDay && row.day <= lastProcessedDay && natural(row.soldQuantity) &&
        natural(row.shortageQuantity) && natural(row.demandQuantity) &&
        row.demandQuantity === row.soldQuantity + row.shortageQuantity,
      'Повреждены дневные наблюдения спроса.')
      previousDay = row.day
    }
    const expected = calculateWindow(observations)
    intact(state.previousTarget === undefined || (expected.calculatedTarget !== undefined &&
      natural(state.previousTarget) && state.previousTarget > 0), 'Повреждена прежняя цель запаса.')
    intact(state.weightedSum === expected.weightedSum && state.calculatedTarget === expected.calculatedTarget &&
      state.lastCalculatedDay === expected.lastCalculatedDay, 'Расчёт цели не совпадает с историей спроса.')
  }
}

export function validPosition(run: SimulationState, { day, nextVisit, closed, plan }: Progress) {
  const finished = run.status === 'completed' || run.status === 'bankrupt'
  return run.gameId === day.gameId && typeof run.id === 'string' && run.id.length > 0 &&
    validSimulationDays(run.requestedDays) && run.revision === day.revision && run.phase === day.phase &&
    run.day === day.day && run.gameTimeMs === day.gameTimeMs && run.nextVisit === nextVisit &&
    run.totalVisits === plan.length && run.lastConfirmedSequence === day.lastEventSequence &&
    [run.startDay, run.firstSequence, run.completedDays, run.processedVisits, run.processedOperations,
      run.receipts, run.supplies].every(natural) && run.startDay > 0 && run.firstSequence > 0 &&
    run.completedDays === day.day - run.startDay + Number(day.phase === 'evening') &&
    run.completedDays <= run.requestedDays && run.receipts <= run.processedVisits &&
    run.receipts + run.supplies <= run.processedOperations &&
    run.processedOperations + run.processedVisits - run.receipts <= run.lastConfirmedSequence - run.firstSequence + 1 &&
    ['running', 'paused', 'completed', 'bankrupt', 'refused'].includes(run.status) &&
    (finished ? !!closed : run.completedDays < run.requestedDays) &&
    (run.status !== 'paused' || (!day.pendingRuleChecks?.length && (day.phase !== 'trading' || day.isPaused))) &&
    (run.status !== 'completed' || run.requestedDays === run.completedDays)
}

export function validateSave(save: SavedGame) {
  const { day, nextVisit, closed, plan, random, savedAt } = save
  if (save.simulation) intact(validPosition(save.simulation, save), 'Позиция симуляции не совпадает с сохранённым днём.')
  intact(Number.isFinite(Date.parse(savedAt)) && natural(day.day) && day.day > 0 && day.storeId === 'store_001'
    && ['morning', 'trading', 'evening'].includes(day.phase), 'Не удалось определить сохранённую фазу.')
  intact([day.cashBalance, day.personalBalance, day.maintenanceDebt, day.revenue, day.accrued,
    day.costOfGoodsSold, day.paidReceiptCount, day.supplyCount, day.gameTimeMs, day.revision,
    day.lastOperationSequence, day.lastEventSequence].every(natural) && day.revision > 0 &&
    day.lastOperationSequence >= 1 && day.lastEventSequence >= day.lastOperationSequence,
  'Нарушены денежные суммы или счётчики операций.')
  intact(Array.isArray(day.earnedOn), 'Не найдена история уровней.')
  const store = snapshot(day).isStore
  const catalog = store ? CATALOG : CATALOG.filter(row => row.availableFromStage === 'kiosk')
  const all = [day, ...branches(day)]
  const active = working(day)
  const network = active.length > 0
  intact(all.length <= 5 && all.every((p, i) => p.storeId === STORE_IDS[i]) &&
    (day.others ?? []).every((p, i) => p.investment === expansions[i]?.cost &&
      p.activationDay > branches(day)[i]!.activationDay && all.slice(0, i + 2).some(s => s.storeId === p.sourceStoreId)),
  'Неверный список магазинов.')
  intact(day.ruleDefaults === undefined || validDefaults(day.ruleDefaults, all.map(p => p.storeId)),
    'Повреждены общие настройки автозакупок.')
  if (save.adaptationStates) validateAdaptation(save)
  const pairs = new Set<string>()
  const ids = new Set<string>()
  for (const rule of day.automationRules ?? []) {
    const other = branches(day).find(p => p.storeId === rule.storeId)
    const copied = rule.copiedFrom !== undefined
    const kioskProduct = CATALOG.some(p => p.id === rule.productId && p.availableFromStage === 'kiosk')
    const opening = rule.storeId === day.storeId ? (kioskProduct && rule.mode === 'fixed' ? 1 : day.storeOpeningDay) :
      other ? other.activationDay - (copied ? 1 : 0) : undefined
    const key = rule.storeId + '/' + rule.productId
    intact((store || kioskProduct) && opening !== undefined && validSettings(rule) && typeof rule.enabled === 'boolean' &&
      (rule.exceptions === undefined || (Array.isArray(rule.exceptions) &&
        new Set(rule.exceptions).size === rule.exceptions.length && Array.from(rule.exceptions).every(f => ruleFields.includes(f)))) &&
      (!copied || (other && typeof rule.copiedFrom === 'string' &&
        !!rule.copiedFrom && rule.id === rule.copiedFrom + '_copy' + (rule.storeId === SECOND ? '' : numberOf(rule.storeId)) && rule.createdDay === opening)) &&
      (!other || other.activationDay <= day.day || (copied && !rule.enabled && !rule.lastEvaluationId && !rule.pausedByRecovery)) &&
      (rule.pausedByRecovery === undefined || (!rule.enabled && typeof rule.pausedByRecovery === 'string' &&
        /^recovery_\d+$/.test(rule.pausedByRecovery))) &&
      (rule.retryAvailableCash === undefined || (rule.enabled && natural(rule.retryAvailableCash))) &&
      (rule.lastEvaluationId === undefined || (typeof rule.lastEvaluationId === 'string' &&
        /^event_\d+$/.test(rule.lastEvaluationId) && Number(rule.lastEvaluationId.slice(6)) <= day.lastEventSequence)) &&
      (rule.mode === 'fixed' || (rule.mode === 'adaptive' && rule.maximumTarget !== undefined)) &&
      typeof rule.id === 'string' && !!rule.id && !ids.has(rule.id) &&
      !pairs.has(key) && natural(rule.createdDay) && natural(rule.updatedDay) &&
      opening <= rule.createdDay && rule.createdDay <= rule.updatedDay && rule.updatedDay <= day.day,
    'Повреждены настройки автозакупки.')
    pairs.add(key)
    ids.add(rule.id)
  }
  const queued = new Set<string>()
  for (const task of day.pendingRuleChecks ?? []) {
    const rule = day.automationRules?.find(r => r.id === task.ruleId && r.storeId === task.storeId)
    intact(day.phase !== 'evening' && rule?.enabled && !queued.has(task.ruleId) &&
      typeof task.parentEventId === 'string' && /^(op|event)_\d+$/.test(task.parentEventId),
    'Нарушена связь ожидающей проверки с правилом.')
    queued.add(task.ruleId)
  }
  for (const other of branches(day)) {
    const origin = day.others?.find(p => p.storeId === other.storeId)?.sourceStoreId ?? day.storeId
    const source = all.find(p => p.storeId === origin)!
    intact(store && natural(other.activationDay) && natural(other.cashBalance) &&
      natural(other.maintenanceDebt) && natural(other.transfer) && other.transfer >= MINIMUM &&
      typeof other.copyPrices === 'boolean' && (other.activationDay <= day.day || (day.phase === 'evening' &&
        day.day + 1 === other.activationDay && other.cashBalance <= other.transfer && !other.maintenanceDebt &&
        !other.purchasedToday && !other.cart.length && other.stock.every(i => !i.quantity &&
          i.retailPrice === (other.copyPrices ? source.stock.find(p => p.id === i.id)?.retailPrice : i.initialRetailPrice)))),
    'Не удалось восстановить магазин № ' + numberOf(other.storeId) + '.')
  }
  for (const point of all) {
    try { validateCart(point.stock, point.cart) } catch { throw new SaveError('corrupt', 'Повреждена корзина.') }
    intact(point.stock.length === catalog.length, 'Не удалось восстановить все полки.')
    for (const product of catalog) {
      const row = point.stock.find(item => item.id === product.id)
      intact(row && row.basePurchasePrice === product.basePurchasePrice && row.name === product.name &&
        row.unit === product.unit && row.initialRetailPrice === product.initialRetailPrice && natural(row.quantity)
        && natural(row.ownedTotalCost) && (row.quantity || row.ownedTotalCost === 0)
        && natural(row.retailPrice) && row.retailPrice >= product.basePurchasePrice * 0.8
        && row.retailPrice <= product.basePurchasePrice * 2, 'Проверьте остаток и цену товара «' + product.name + '».')
    }
  }
  intact(Number.isSafeInteger(day.priorProfit) && natural(day.regularDays) && day.regularDays <= 3,
    'Ошибка накопленного результата или срока льготы.')
  const recovery = day.recovery
  if (recovery) {
    const stage = recoveryStage(store, !!network)
    intact((recovery.storeId === undefined || recovery.storeId === day.storeId ||
      active.some(p => recovery.storeId === p.storeId)) && recovery.id && recovery.batchId && natural(recovery.grace) && recovery.grace <= 2 &&
      natural(recovery.eligibleDay) && natural(recovery.idleDays) && typeof recovery.soldToday === 'boolean' &&
      recovery.items.length === catalog.length && catalog.every(product => recovery.items.some(i =>
        i.productId === product.id && natural(i.quantity) && i.quantity <= (recovery.storeId ? batchQuantity(product.id, stage, active.length + 1) : 10) &&
        i.payout === product.basePurchasePrice && natural(i.price) && i.price >= i.payout &&
        i.price * 10 >= product.initialRetailPrice * 9 && i.price * 10 <= product.initialRetailPrice * 11)),
    'Нарушена целостность партии под реализацию.')
  }
  const { earnedOn, discountFrom } = day
  intact(earnedOn[0] === 1 && earnedOn.length <= 12 && (earnedOn.length === 12) === !!day.victory &&
    (earnedOn.length < 12 || (active.length === 4 && day.victory?.day === earnedOn[11])) &&
    Array.from(earnedOn).every((date, i) => natural(date) && date >= (earnedOn[i - 1] ?? 1) && date <= day.day) &&
    (earnedOn.length >= 5) === !!(day.storeOpeningDay && day.storeOpeningDay <= day.day) &&
    (earnedOn.length >= 8) === !!(day.second && day.second.activationDay <= day.day) &&
    (earnedOn.length < 6 ? discountFrom === undefined :
      discountFrom !== undefined && natural(discountFrom) && discountFrom > earnedOn[5]! && discountFrom <= day.day + 1),
  'Неверная история уровней.')
  const bonus = discountFrom !== undefined && day.day >= discountFrom
  const offers = firstDayOffers(day.stock, item => {
    const bps = day.offers.find(row => row.productId === item.id && row.supplierId === 'wholesale_market')?.discountBps
    const base = (day.day === 1 ? [1000] : [500, 1000, 1500]).find(rate => supplierDiscount(rate, bonus) === bps)
    intact(base !== undefined, 'Неверная скидка дня.')
    return base
  }, bonus)
  intact(day.offers.length === offers.length && offers.every(item => day.offers.some(row =>
    item.productId === row.productId && item.supplierId === row.supplierId && item.unitPrice === row.unitPrice &&
    item.minimumQuantity === row.minimumQuantity && item.discountBps === row.discountBps)),
  'Предложения поставщиков не совпадают с правилами дня.')
  intact(natural(nextVisit) && nextVisit <= plan.length && (day.day > 1 || day.paidReceiptCount <= nextVisit) &&
    (day.phase !== 'morning' || !nextVisit) && (day.phase === 'evening') === !!closed &&
    (!closed || nextVisit === plan.length) && [1, 2, 5].includes(day.speed) &&
    (day.phase === 'trading' ? day.gameTimeMs >= (plan[nextVisit - 1]?.serviceTimeMs ?? 0)
      && (day.gameTimeMs < (plan[nextVisit]?.serviceTimeMs ?? 120001) ||
        (store && day.gameTimeMs === plan[nextVisit - 1]?.serviceTimeMs &&
          day.gameTimeMs === plan[nextVisit]?.serviceTimeMs))
      : day.gameTimeMs === 0), 'Нарушена позиция в очереди покупателей.')
  intact(plan.length >= (store ? 100 : 50) && plan.length <= (store ? (1 + active.length) * 140 : 70) && new Set(plan.map(row => row.id)).size === plan.length &&
    plan.every((visit, index) => visit.id && natural(visit.serviceTimeMs) &&
      (!visit.storeId || active.some(p => p.storeId === visit.storeId)) &&
      !((plan[index - 1]?.storeId ?? '') > (visit.storeId ?? '') && plan[index - 1]?.serviceTimeMs === visit.serviceTimeMs) &&
      visit.serviceTimeMs > 0 && (store ? visit.serviceTimeMs >= (plan[index - 1]?.serviceTimeMs ?? 0)
        : visit.serviceTimeMs > (plan[index - 1]?.serviceTimeMs ?? 0)) && visit.serviceTimeMs <= 118000 &&
      visit.requests.length > 0 && visit.requests.length <= 3 &&
      new Set(visit.requests.map(item => item.productId)).size === visit.requests.length &&
      visit.requests.every(item => catalog.some(row => row.id === item.productId) &&
        natural(item.requestedQuantity) && item.requestedQuantity > 0 && item.requestedQuantity <= 3 && natural(item.maxUnitPrice))),
  'Повреждён план визитов.')
  if (day.waiting !== undefined) {
    intact(store && day.waiting && typeof day.waiting === 'object' && !Array.isArray(day.waiting),
      'История ожидания доступна только в магазине.')
    for (const [id, state] of Object.entries(day.waiting)) {
      const opening = id === day.storeId ? day.storeOpeningDay : active.find(p => p.storeId === id)?.activationDay
      intact(opening && state && Array.isArray(state.days) && state.days.length <= WAIT_DAYS &&
        (state.basis === undefined || validStats(state.basis)) &&
        Array.from(state.days).every((row, i) => validStats(row, 1) && natural(row.day) &&
          row.day >= opening && row.day <= day.day - Number(!closed) && (!i || row.day > state.days[i - 1]!.day)),
      'Повреждена история ожидания в магазине.')
    }
  }
  if (store) {
    const groups = [day, ...active].map(p => plan.filter(v => (v.storeId ?? day.storeId) === p.storeId))
    for (const group of groups) {
      intact(group.length >= 100 && group.length <= 140, 'Неверное количество покупателей магазина.')
      const basis = day.waiting?.[group[0]!.storeId ?? day.storeId]?.basis
      const routes = storeRoutes(group, basis)
      intact(group.every(({ route }, i) => {
        const expected = routes[i]!
        const info = route?.choice
        const choice = expected.choice!
        return (info ? Array.isArray(info.queues) && info.queues.length === 2 &&
          info.queues.every((v, j) => v === choice.queues[j]) && sameStats(info.past, choice.past) :
          info === undefined && !basis) && route && route.entrance === expected.entrance && route.joined === expected.joined &&
          route.lane === expected.lane && route.checkout === expected.checkout &&
          Array.isArray(route.departments) && route.departments.length === expected.departments.length &&
          route.departments.every((stop, index) => stop === expected.departments[index])
      }), 'Нарушена последовательность отделов или касс.')
    }
  } else intact(plan.every(visit => !visit.route), 'В ларьке обнаружен маршрут магазина.')
  for (const id of ['attendance_store_001', 'customers_store_001', 'supplier_offers',
    ...active.flatMap(p => ['attendance_' + p.storeId, 'customers_' + p.storeId])]) {
    const state = random.find(row => row.streamId === id)
    if (state && state.version !== 'xoshiro128ss-v1') {
      throw new SaveError('version', 'Для генератора покупателей нужна совместимая версия игры.')
    }
    intact(state && [state.initialSeed, state.currentState].every(values => values.length === 4 &&
      values.some(Boolean) && values.every(value => natural(value) && value <= 0xffffffff)),
    'Не удалось восстановить последовательность случайных значений.')
  }
}
