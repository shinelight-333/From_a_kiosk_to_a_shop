import { average, explainChoice, totals } from '@shared/waiting'
import { decisions, type JournalCard } from '@shared/journal'
import { fallbacks } from '@shared/automation'
import { DEFAULT_MAXIMUM, WEIGHT_SUM, WINDOW_DAYS } from '@shared/target'
import { names } from '@shared/hall'
import { labelOf, numberOf } from '@shared/network'
import { riskFacts } from '@shared/replenishment'
import type { Entry } from './ledger'
import { adaptationReasons, documentMatches, normalize, summary } from './search'

const formatted = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
const rub = (value: number) => formatted.format(value / 100) + ' ₽'
const reasons: Record<string, string> = {
  sold: 'Продано', cancelled: 'Без основного товара', partial: 'Не хватило запаса',
  price_refusal: 'Отказ по цене', out_of_stock: 'Нет товара',
}

export function journalCard(entries: Entry[], lookup: string, through: number): JournalCard | null {
  const id = normalize(lookup)
  const e = entries.find(row => row.eventSequence <= through && documentMatches(row, id))
  if (!e) return null
  const group = entries.filter(row => row.eventSequence <= through && row.commandId === e.commandId &&
    // У массовой команды несколько расчётов. Каждому соответствует своя поставка.
    (!('evaluation' in e) || row.id === e.id || (row.type === 'purchase' && row.ruleEventId === e.id)) &&
    (!(e.type === 'purchase' && e.ruleEventId) || row.id === e.id || row.id === e.ruleEventId) &&
    (('sequence' in row && 'sequence' in e) || ('expansionId' in row && 'expansionId' in e) ||
      ('evaluation' in row && row.supplyId) || ('evaluation' in e && e.supplyId))).map(row => summary(row))
  const facts: JournalCard['facts'] = []
  if (e.recoveryDay) facts.push(['Период', 'Восстановление бизнеса'])
  const lines: JournalCard['lines'] = []
  const requests: JournalCard['requests'] = []
  const related: Pick<JournalCard, 'trigger' | 'checks'> = {}
  if (e.type === 'rule_checked') {
    const trigger = entries.find(row => row.id === e.parentEventId && row.eventSequence <= through)
    if (trigger) related.trigger = summary(trigger)
    if (trigger?.type === 'sale') {
      const sold = trigger.items.filter(i => i.productId === e.productId).reduce((sum, i) => sum + i.quantity, 0)
      const after = e.evaluation.currentQuantity
      facts.push(['Запас при продаже', (after + sold) + ' → ' + after + ' шт.'],
        ['Касса при продаже', rub(trigger.cashBefore) + ' → ' + rub(trigger.cashAfter)])
    }
  }
  if (e.type === 'rule_checked' || e.type === 'sale') {
    const cause = e.type === 'sale' ? e.id : e.parentEventId
    // Учитываем только проведённые проверки одной точки в пределах открытого журнала.
    const peers = entries.filter((row): row is Extract<Entry, { type: 'rule_checked' }> =>
      row.type === 'rule_checked' && row.parentEventId === cause && (e.type !== 'sale' || row.evaluation.result !== 'threshold') &&
      row.storeId === e.storeId && row.eventSequence <= through).sort((a, b) => a.eventSequence - b.eventSequence)
    if (peers.length > (e.type === 'sale' ? 0 : 1)) related.checks = peers.map(row => {
      const f = row.evaluation
      return { id: row.id, product: row.productId, before: f.cashBefore, paid: row.supplyId ? f.orderCost : 0,
        reserve: row.rule.cashReserve, missing: f.missingCash, result: decisions[f.result] }
    })
  }
  if ('expansionId' in e && e.expansionId) {
    facts.push(['Расширение', e.expansionId], ['Точка', 'Магазин ' + numberOf(e.storeId)])
    if ('transferId' in e && e.type !== 'transfer_out' && e.type !== 'transfer_in') facts.push(['Перевод', e.transferId])
    if (e.type === 'network_created') {
      facts.push(['Открытие', 'День ' + e.activationDay], ['Цены', e.copyPrices ? 'Скопированы' : 'Начальные'],
        ['Автозакупки', e.copiedRules?.length ? 'Скопировано и выключено · ' + e.copiedRules.length : 'Без правил'])
      e.balances?.forEach((cash, i) => facts.push(['Касса № ' + (i + 1), rub(cash)]))
      for (const rule of e.copiedRules ?? []) facts.push([names[rule.productId],
        'Порог ' + rule.threshold + ' шт. · ' + (rule.mode === 'adaptive' ? 'Начальная цель ' : 'Цель ') +
        rule.initialTarget + ' шт. · Резерв ' + rub(rule.cashReserve)])
    }
  }
  if (e.type === 'transfer_out' || e.type === 'transfer_in') {
    facts.push(['Перевод', e.transferId], ['Сумма', rub(e.amount)], ['Комиссия', rub(0)])
    for (const row of entries) {
      if ((row.type === 'transfer_out' || row.type === 'transfer_in') && row.transferId === e.transferId &&
        row.eventSequence <= through) {
        const label = row.type === 'transfer_out' ? 'Отправитель' : 'Получатель'
        facts.push([label + ' № ' + numberOf(row.storeId), rub(row.cashBefore) + ' → ' + rub(row.cashAfter)])
      }
    }
  }
  if ('visit' in e) {
    facts.push(['Визит', e.visit.id], ['Результат', e.type === 'visit_refused' ? 'Без покупки' :
      e.visit.outcome === 'full_purchase' ? 'Полная покупка' : 'Частичная покупка'])
    const route = e.visit.route
    if (route) {
      facts.push(['Касса', '№ ' + (route.lane + 1)], ['Ожидание', (route.checkout - route.joined) + ' мс'])
      if (route.choice) {
        const { queues, past } = route.choice
        facts.push(['Очереди № 1 / № 2', queues.join(' / ')],
          ['Среднее до визита', [average(past, 0), average(past, 1)].join(' / ')],
          ['Почему эта касса', explainChoice(route.choice)])
      }
    }
    for (const i of e.visit.requests) requests.push({
      product: i.productId, requested: i.requestedQuantity, sold: i.purchasedQuantity, limit: i.maxUnitPrice,
      reason: reasons[i.status] ?? i.status, offers: i.offers.map(o => ({
        batch: o.source === 'consignment', available: o.available, price: o.retailPrice })),
    })
  }
  switch (e.type) {
    case 'waiting_reset': {
      const past = totals(e.previous)
      facts.push(['Магазин', labelOf(e.storeId)], ['Дни до сброса', e.previous.map(row => row.day).join(', ')],
        ['Среднее у кассы № 1', average(past, 0)], ['Среднее у кассы № 2', average(past, 1)],
        ['После сброса', 'Накопление начнётся со следующего закрытия дня. Маршруты текущего дня сохранены.'])
      break
    }
    case 'adaptation_reset':
      facts.push(['Область', e.scope === 'network' ? 'Вся сеть' : e.scope === 'store' ? 'Весь магазин' : 'Один товар'],
        ['Новые наблюдения', 'С первого полного обычного дня после дня ' + e.resetThroughDay],
        ['Результат', 'История и правила сохранены. Заказ не оформлен.'])
      for (const item of e.affected) facts.push([names[item.productId], 'Дней ' + item.days + ' → 0' +
        (item.previousTarget !== undefined ? ' · Цель ' + item.previousTarget + ' → ' + item.newTarget + ' шт.' : '')])
      break
    case 'adaptation_calculated': {
      const d = e.details
      facts.push(['Основание', adaptationReasons[d.reasonCode]], ['Версия алгоритма', d.algorithmVersion],
        ['Подходящие дни', d.observations.length + ' из ' + WINDOW_DAYS])
      if (d.recovery) facts.push(['Получатель помощи', labelOf(d.recovery.storeId ?? 'store_001')],
        ['Содержание', d.recovery.maintenanceWaived ? 'Льготный день' : 'Обычный тариф'],
        ['Адаптация', 'Сохранены прежние наблюдения. Спрос этого дня не повлиял на цель.'])
      if (d.excluded) facts.push(['Вне расчёта', 'Продано ' + d.excluded.soldQuantity + ', не хватило ' +
        d.excluded.shortageQuantity + ' шт.'])
      if (d.replacedDay !== undefined) facts.push(['Сдвиг окна', 'День ' + e.day + ' заменил день ' + d.replacedDay])
      d.observations.forEach((row, i) => facts.push(['День ' + row.day,
        'Продано ' + row.soldQuantity + ' + не хватило ' + row.shortageQuantity + ' = ' + row.demandQuantity +
        (d.calculatedTarget !== undefined ? ' · Вес ' + (i + 1) + ' → ' + (i + 1) * row.demandQuantity : '')]))
      if (d.calculatedTarget !== undefined) facts.push(['Сумма с весами', String(d.weightedSum)],
        ['Средний спрос', formatted.format(d.weightedSum / WEIGHT_SUM) + ' шт. в день'],
        ['На два дня', (2 * d.weightedSum) + ' ÷ ' + WEIGHT_SUM + ' → ' + d.calculatedTarget + ' шт.'])
      if (d.threshold !== undefined) facts.push(['Начальная цель', d.initialTarget + ' шт.'],
        ['Границы', (d.threshold + 1) + '–' + d.maximumTarget + ' шт.'],
        ['Цель', d.previousTarget + ' → ' + d.newTarget + ' шт.'])
      break
    }
    case 'rule_deleted':
    case 'rule_checked':
    case 'rule_saved': {
      if (e.type === 'rule_checked' && !related.trigger) facts.push(['Повод проверки', e.parentEventId])
      const r = e.rule
      const wholesale = r.supplierId === 'wholesale_market'
      const adaptive = r.mode === 'adaptive'
      facts.push(['Правило', r.id], ['Режим правила', adaptive ? 'Адаптивная цель' : 'Фиксированная цель'],
        ['Состояние', e.type === 'rule_deleted' ? 'Удалено' : r.enabled ? 'Включено' :
          r.pausedByRecovery ? 'Приостановлено при получении помощи' : 'Выключено'], ['Если осталось меньше', r.threshold + ' шт.'],
        [adaptive ? 'Начальная цель' : 'Пополнить до', r.initialTarget + ' шт.'], ['Оставить в кассе', rub(r.cashReserve)],
        ['Поставщик', wholesale ? 'Оптовая база' : 'Городской склад'])
      if (adaptive) facts.push(['Максимум', (r.maximumTarget ?? DEFAULT_MAXIMUM) + ' шт.'])
      if (wholesale) facts.push(['При недоборе минимума', fallbacks[r.wholesaleFallback]])
      if (r.copiedFrom) facts.push(['Исходное правило магазина № 1', r.copiedFrom])
      if (r.pausedByRecovery) facts.push(['Восстановление', r.pausedByRecovery])
      if (e.type === 'rule_deleted') break
      const f = e.evaluation
      if (e.type === 'rule_saved' && f) facts.push(['Повод проверки', 'Применение настроек'])
      if (f) {
        if (adaptive) {
          facts.push(['Подходящие дни', (f.demandDays ?? 0) + ' из ' + WINDOW_DAYS],
            ['Цель при проверке', f.targetQuantity + ' шт.'])
          if (f.lastCalculatedDay !== undefined) facts.push(['День расчёта', String(f.lastCalculatedDay)])
          if (f.calculatedTarget !== undefined) facts.push(['Запас по спросу до ограничений', f.calculatedTarget + ' шт.'])
          if (f.targetReason === 'maximum') facts.push(['Ограничение цели', 'Максимум игрока'])
          if (f.targetReason === 'minimum') facts.push(['Ограничение цели', 'На единицу выше порога'])
        }
        facts.push(['На полке', f.currentQuantity + ' шт.'], ['Касса до проверки', rub(f.cashBefore)],
          ['Доступно сверх резерва', rub(f.availableCash)], ['Результат', decisions[f.result]])
        if (wholesale) facts.push(['Оптовый минимум', f.minimumQuantity + ' шт.'])
        if (f.result !== 'threshold') facts.push(['До цели', f.requiredQuantity + ' шт.'])
        if (f.orderQuantity && f.unitPrice !== undefined) {
          facts.push(['Поставщик в расчёте', f.actualSupplierId === 'city_warehouse' ? 'Городской склад' : 'Оптовая база'],
            ['Расчёт', f.orderQuantity + ' × ' + rub(f.unitPrice) + ' = ' + rub(f.orderCost)],
            ['Заказ с резервом', rub(f.orderCost + r.cashReserve)])
          if (f.orderQuantity > f.requiredQuantity) facts.push(['Сверх цели при заказе', f.orderQuantity - f.requiredQuantity + ' шт.'])
        }
        if (f.missingCash) facts.push(['Не хватает', rub(f.missingCash)])
        if (f.loss) {
          const risk = riskFacts(f, rub)
          if (risk.length) facts.push(...risk)
          else facts.push(['Возможный убыток', rub(f.loss)])
          if (f.result === 'loss') facts.push(['Как изменить условия', 'Утром проверьте цену и поставщика. Ценник сохранён.'])
          if (f.result === 'order') facts.push(['Риск', 'В пределах подтверждённого убытка'])
        }
        const paid = e.supplyId ? f.orderCost : 0
        facts.push(['Списано', rub(paid)], ['Касса после проверки', rub(f.cashBefore - paid)],
          ['Итоговый запас', (f.currentQuantity + (e.supplyId ? f.orderQuantity : 0)) + ' шт.'])
        if (e.supplyId) facts.push(['Поставка', e.supplyId])
        if (f.orderQuantity && !f.loss) facts.push(['Стоимость своего запаса с заказом', rub(f.projectedStockCost)])
      }
      break
    }
    case 'purchase':
      facts.push(['Поставка', e.supplyId], ['Оплачено', rub(e.totalPayment)])
      for (const i of e.items) lines.push({ product: i.productId, quantity: i.quantity, price: i.unitPrice,
        before: i.quantityBefore, after: i.quantityAfter, batch: false,
        facts: [['Базовая цена', rub(i.baseUnitPrice)], ['Скидка', i.discountBps / 100 + '%'],
          ['Минимум', i.minimumQuantity + ' шт.'], ['Стоимость запаса', rub(i.costBefore) + ' → ' + rub(i.costAfter)]] })
      break
    case 'sale':
      facts.push(['Чек', e.receiptId], ['Выручка', rub(e.revenue)], ['Себестоимость', rub(e.costOfGoodsSold)],
        ['Валовая прибыль', rub(e.grossProfit)])
      for (const i of e.items) {
        const batch = i.allocations[0]?.source === 'consignment'
        lines.push({ product: i.productId, quantity: i.quantity, price: i.retailUnitPrice,
          before: i.quantityBefore, after: i.quantityAfter, batch,
          facts: [[batch ? 'Выплата в себестоимости' : 'Себестоимость', rub(i.costOfGoodsSold)],
            ['Валовая прибыль', rub(i.grossProfit)]] })
      }
      break
    case 'supplier_payment':
      facts.push(['Чек', e.receiptId], ['Партия', e.batchId], ['Выплачено', rub(e.amount)])
      break
    case 'consignment_received':
    case 'consignment_returned':
      for (const i of e.items) lines.push({ product: i.productId, quantity: i.quantity, price: i.price,
        before: e.type === 'consignment_received' ? 0 : i.quantity,
        after: e.type === 'consignment_received' ? i.quantity : 0, batch: true,
        facts: [['Поставщику при продаже', rub(i.payout) + ' за шт.']] })
      break
    case 'maintenance_accrual':
      facts.push(['Тариф', rub(e.amount + (e.waived ?? 0))], ['Льгота', rub(e.waived ?? 0)], ['Начислено', rub(e.amount)])
      break
    case 'development_investment':
      facts.push(['Вложено', rub(e.amount)], ['Открытие', 'День ' + e.activationDay + ' · Утро'],
        ['Операционная прибыль', 'Без изменений'])
      break
    case 'withdrawal':
      facts.push(['Личный баланс', rub(e.personalBefore) + ' → ' + rub(e.personalAfter)],
        ['Лимит', rub(e.limitBefore) + ' → ' + rub(e.limitAfter)])
      break
    case 'price_changed':
    case 'consignment_price_changed':
      facts.push(['Цена', rub(e.before) + ' → ' + rub(e.after)])
      break
    case 'command_refused':
      for (const [key, title] of Object.entries({ total: 'Стоимость', cash: 'В кассе', deficit: 'Не хватает',
        withdrawalLimit: 'Лимит', debt: 'Долг', cashAfter: 'Осталось бы в кассе' })) {
        const value = e.details[key]
        if (typeof value === 'number') facts.push([title, rub(value)])
      }
      facts.push(['Результат', 'Деньги и запасы не изменились'])
      break
  }
  facts.push(['Команда', e.commandId])
  if (e.type === 'purchase') facts.push(['Группа закупки', e.purchaseGroupId])
  return { row: summary(e, e.type === 'adaptation_calculated' ? 'adaptation' : 'automation'),
    group, facts, lines, requests, ...related, ...('sequence' in e ? {
    cash: [e.cashBefore, e.cashAfter] as [number, number], debt: [e.debtBefore, e.debtAfter] as [number, number],
  } : {}) }
}
