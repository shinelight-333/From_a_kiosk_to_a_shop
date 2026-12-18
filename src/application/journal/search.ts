import { numberOf } from '@shared/network'
import { names } from '@shared/hall'
import { decisions, type JournalRow, type Selection, type Totals } from '@shared/journal'
import { PRODUCT_IDS, type ProductId } from '@shared/product'
import type { Entry } from './ledger'

export const adaptationReasons = {
  recovery: 'День восстановления исключён', partial: 'День сброса во время торговли исключён',
  collecting: 'Накопление спроса', initial: 'Действует начальная цель', demand: 'По спросу',
  minimum: 'На единицу выше порога', maximum: 'Максимум игрока',
  fixed: 'Фиксированная цель', unconfigured: 'Без правила',
}

export const normalize = (value: string) => value.trim().toLowerCase().replaceAll('ё', 'е')

export function documentMatches(e: Entry, id: string) {
  return e.id === id || ('transferId' in e && e.transferId === id) || (e.type === 'purchase' && e.supplyId === id) ||
    (e.type === 'sale' && e.receiptId === id) || ('visit' in e && e.visit.id === id)
}

function level(e: Entry): JournalRow['level'] {
  if (e.type === 'maintenance_accrual' && e.amount > 0 && e.debtAfter > e.cashAfter) return 'critical'
  if (e.type === 'command_refused' || e.type === 'visit_refused' ||
    (e.type === 'sale' && e.visit.outcome === 'partial_purchase')) return 'warning'
  if ('evaluation' in e && e.evaluation && !['order', 'threshold'].includes(e.evaluation.result)) return 'warning'
  return 'info'
}

export function summary(e: Entry, view?: Selection['view']): JournalRow {
  let label = ''
  if (e.type === 'transfer_out' || e.type === 'transfer_in') {
    label = e.transferId + ' · ' + '№ ' + numberOf(e.fromStoreId) + ' → № ' + numberOf(e.toStoreId)
  }
  else if (e.type === 'purchase') label = (e.supplierId === 'city_warehouse' ? 'Городской склад' : 'Оптовый рынок') +
    ' · ' + e.supplyId
  else if (e.type === 'sale') label = e.receiptId + ' · ' + e.items.map(i => names[i.productId]).join(', ')
  else if (e.type === 'development_investment') label = 'Открытие утром дня ' + e.activationDay
  else if (e.type === 'network_created' && e.copiedRules?.length) label = 'Скопировано выключенных правил · ' + e.copiedRules.length
  else if (e.type === 'store_upgraded') label = 'Вложение в день ' + e.investmentDay
  else if (e.type === 'day_closed' && e.recoveryDay) label = 'День восстановления'
  else if (e.type === 'adaptation_calculated') {
    const { previousTarget, newTarget, observations, reasonCode } = e.details
    label = names[e.productId] + ' · ' + adaptationReasons[reasonCode]
    if (e.details.recovery) label += e.details.recovery.maintenanceWaived ? ' · С льготой' : ' · Без льготы'
    if (previousTarget !== undefined && newTarget !== undefined) {
      label += ' · ' + previousTarget + ' → ' + newTarget + ' шт. (' +
        (newTarget > previousTarget ? '+' : '') + (newTarget - previousTarget) + ')'
    }
    if (observations.length) label += ' · Спрос по дням ' + observations.map(o => o.demandQuantity).join(', ')
  }
  else if (e.type === 'waiting_reset') label = 'Удалено дней из расчёта · ' + e.previous.length
  else if (e.type === 'adaptation_reset') {
    label = e.scope === 'product' ? names[e.affected[0]!.productId] :
      e.scope === 'store' ? 'Весь магазин' : 'Вся сеть'
    label += ' · Сброшено в точке ' + e.affected.length
  }
  else if (e.type === 'supplier_payment') label = e.receiptId
  else if (e.type === 'visit_refused') label = names[e.visit.requests[0]!.productId] +
    (e.visit.outcome === 'price_refusal' ? ' · Слишком дорого' : ' · Нет товара')
  else if (e.type === 'maintenance_accrual') label = {
    rent: 'Аренда', service: 'Обслуживание', utilities: 'Коммунальные платежи',
  }[e.article]
  else if ('rule' in e) {
    const result = 'evaluation' in e && (e.type === 'rule_checked' || view === 'automation' ||
      e.evaluation?.result !== 'threshold') ? e.evaluation : undefined
    label = names[e.productId] + ' · ' + (result ? decisions[result.result] :
      e.type === 'rule_deleted' ? 'Удалено' : e.rule.enabled ? 'Включено' :
        e.source === 'system' ? 'Приостановлено' : 'Выключено')
  }
  else if ('productId' in e) label = names[e.productId as ProductId]
  else if ('batchId' in e) label = e.batchId
  else if (e.type === 'command_refused') label = refusal(e.reason)
  if ('expansionId' in e || 'transferId' in e || e.storeId !== 'store_001' || e.type === 'waiting_reset' || e.type === 'adaptation_reset') {
    label = 'Магазин ' + numberOf(e.storeId) + (label ? ' · ' + label : '')
  }
  return { id: e.id, storeId: e.storeId, number: e.eventSequence, day: e.day, source: e.source, type: e.type, phase: e.phase,
    time: e.gameTimeMs, label, level: level(e), mode: e.executionMode, ...('sequence' in e ? { delta: e.cashDelta, operation: e.sequence } : {}) }
}

function refusal(code: string) {
  const messages: Record<string, string> = {
    waiting_unavailable: 'Проверьте магазин и дату перед сбросом ожидания',
    stale_adaptation: 'Подтвердите сброс по актуальным данным',
    invalid_scope: 'Проверьте область сброса',
    stale_rule: 'Данные изменились. Повторите расчёт автозакупки',
    rule_unavailable: 'Настройка автозакупок недоступна', invalid_rule: 'Проверьте параметры автозакупки',
    wrong_store: 'Выберите разные магазины', stale_transfer: 'Состояние касс изменилось',
    invalid_amount: 'Укажите сумму от одной копейки',
    insufficient_cash: 'Не хватает денег', risk_confirmation_required: 'Нужно подтверждение риска',
    outstanding_debt: 'Есть долг за содержание', limit_exceeded: 'Превышен лимит',
    loss_confirmation_required: 'Нужно подтвердить убыток', below_minimum: 'Не достигнут минимум',
    offer_changed: 'Цена поставщика изменилась', invalid_price: 'Недопустимая цена',
    network_unavailable: 'Проверьте условия открытия сети и сумму перевода',
    upgrade_unavailable: 'Условия открытия магазина изменились',
    wrong_phase: 'Действие недоступно в этой фазе', empty_cart: 'Корзина пуста',
  }
  return messages[code] ?? 'Причина · ' + code
}

function visible(e: Entry, view: Selection['view']) {
  if (e.type === 'adaptation_calculated' && view !== 'adaptation' &&
    e.details.previousTarget === e.details.newTarget) return false
  if (e.type === 'rule_checked' && e.evaluation.result === 'threshold' && view !== 'automation') return false
  switch (view) {
    case 'all': return true
    case 'adaptation': return e.type === 'adaptation_calculated' || e.type === 'adaptation_reset'
    case 'automation': return 'rule' in e || e.source === 'automation' ||
      (e.type === 'network_created' && !!e.copiedRules?.length)
    case 'finance': return 'sequence' in e
    case 'sales': return e.type === 'sale'
    case 'purchases': return e.type === 'purchase'
    case 'expenses': return e.type === 'maintenance_payment' || e.type === 'maintenance_accrual'
    case 'transfers': return 'transferId' in e && 'sequence' in e
    case 'development': return 'expansionId' in e || e.type === 'development_investment' || e.type === 'store_upgraded'
    case 'withdrawals': return e.type === 'withdrawal'
    case 'warnings': return level(e) !== 'info'
    case 'recovery': return 'batchId' in e || e.type === 'recovery_completed' ||
      (e.type === 'day_closed' && !!e.recoveryDay) || (e.type === 'rule_saved' && !!e.rule.pausedByRecovery) ||
      e.type === 'consignment_price_changed' || e.type === 'waiting_completed' ||
      (e.type === 'sale' && e.items.some(i => i.allocations[0]?.source === 'consignment'))
    default: return false
  }
}

function predicate(f: Selection) {
  const text = normalize(f.text)
  const lookup = /^(op|event|transfer|visit|day_\d+_(?:store_00[2-5]_)?visit|receipt|supply)_/.test(text)
  const products = new Set(PRODUCT_IDS.filter(id => (!f.products.length || f.products.includes(id)) &&
    (lookup || normalize(names[id]).includes(text))))
  const filtered = !!f.products.length || (!!text && !lookup)
  function matches(e: Entry) {
    if (f.storeId && e.storeId !== f.storeId) return false
    // В журнале запуска считаются и проверки без заказа, и пересчёты без смены цели.
    if (e.day < f.start || e.day > f.end || (!(f.firstSequence && f.view === 'all') && !visible(e, f.view))) return false
    if (lookup && !documentMatches(e, text)) return false
    if (f.kind !== 'any' && (f.kind === 'operation') !== ('sequence' in e)) return false
    if (f.types.length && !f.types.includes(e.type)) return false
    if (f.sources.length && !f.sources.includes(e.source)) return false
    if (f.checksOnly && !('evaluation' in e && e.evaluation)) return false
    if (f.levels?.length && !f.levels.includes(level(e))) return false
    if (f.modes?.length && !f.modes.includes(e.executionMode)) return false
    if (f.results?.length && (!('evaluation' in e) || !e.evaluation || !f.results.includes(e.evaluation.result))) return false
    if (!filtered) return true
    if (e.type === 'adaptation_reset') return e.affected.some(item => products.has(item.productId))
    if (e.type === 'network_created') return !!e.copiedRules?.some(r => products.has(r.productId))
    if ('visit' in e && (f.view === 'warnings' || f.types.includes('visit_refused'))) {
      return e.visit.requests.some(i => products.has(i.productId) && (f.view !== 'warnings' || i.status !== 'sold'))
    }
    if ('items' in e) return e.items.some(i => products.has(i.productId))
    if (e.type === 'visit_refused') return e.visit.requests.some(i => products.has(i.productId))
    if (e.type === 'command_refused') return products.has(e.details.productId as ProductId)
    return 'productId' in e && products.has(e.productId as ProductId)
  }
  return { matches, products }
}

// Курсор указывает на последнюю просмотренную запись. При новом событии
// ни позиция, ни верхняя граница текущей выборки не сдвигаются.
export function journalPage(entries: Entry[], filter: Selection, before: number, limit: number) {
  const { matches } = predicate(filter)
  const rows: JournalRow[] = []
  for (let n = Math.min(before - 1, filter.through, entries.length); n > 0; n--) {
    const e = entries[n - 1]!
    if (e.day < filter.start || e.eventSequence < (filter.firstSequence ?? 1)) break
    if (!matches(e)) continue
    if (rows.length === limit) return { rows, next: rows.at(-1)!.number }
    rows.push(summary(e, filter.view))
  }
  return { rows, next: null }
}

// Частичные итоги по непересекающимся порциям. Один документ учитывается
// один раз даже при совпадении нескольких товаров или разных источников.
export function journalTotals(entries: Entry[], filter: Selection, before: number) {
  const { matches, products } = predicate(filter)
  const totals: Totals = { count: 0, documents: 0, incoming: 0, outgoing: 0,
    checks: 0, orders: 0, skipped: 0, orderedCost: 0,
    units: 0, amount: 0, bought: 0, purchaseCost: 0, receipts: 0, revenue: 0, periodRevenue: 0 }
  let n = Math.min(before - 1, filter.through, entries.length)
  const stop = Math.max(0, n - 250)
  for (; n > stop; n--) {
    const e = entries[n - 1]!
    if (e.day < filter.start || e.eventSequence < (filter.firstSequence ?? 1)) return { totals, next: null }
    if ((!filter.storeId || filter.storeId === e.storeId) && e.day <= filter.end && e.type === 'sale') totals.periodRevenue += e.revenue
    if (!matches(e)) continue
    totals.count++
    if ('evaluation' in e && e.evaluation) {
      totals.checks++
      if (e.supplyId) {
        totals.orders++
        totals.orderedCost += e.evaluation.orderCost
      } else if (e.evaluation.result !== 'threshold') totals.skipped++
    }
    if (!('sequence' in e)) continue
    totals.documents++
    if ('transferId' in e && !filter.storeId) continue
    if (e.cashDelta > 0) totals.incoming += e.cashDelta
    else totals.outgoing -= e.cashDelta
    if (e.type === 'sale') {
      totals.receipts++
      totals.revenue += e.revenue
    }
    if (e.type === 'sale' || e.type === 'purchase') {
      for (const i of e.items) if (products.has(i.productId)) {
        if ('revenue' in i) {
          totals.units += i.quantity
          totals.amount += i.revenue
        } else {
          totals.bought += i.quantity
          totals.purchaseCost += i.totalCost
        }
      }
    }
  }
  return { totals, next: n ? n + 1 : null }
}
