import { recordDay, totals } from '@shared/waiting'
import { branches, working } from '@shared/network'
import { advance } from '@domain/development/levels'
import { batchFor, businessStopped } from '@shared/recovery'
import { inherited, protectedFields, ruleFields, validRuleInput, type AutomationRule } from '@shared/automation'
import { deliver, editRules, evaluateRule } from './automation'
import { expandNetwork, openSecond, transferMoney } from './network'
import { isSpeed, type PlayerAction, type Visit } from '@shared/economy'
import { kopecks } from '@shared/money'
import { changePrice, position, Refusal } from '@domain/inventory/stock'
import { purchase, validateCart } from '@domain/purchasing/purchase'
import { sale } from '@domain/sales/sale'
import { stockForMorning, UPGRADE_COST } from '@domain/development/store-upgrade'
import { tariff, withdraw } from '@domain/finance/kiosk'
import type { MorningPlan } from '../ports/save'
import { changeBatchPrice, completeRecovery, giveBack, receive } from './recovery'
import { minimumPurchase, serial, snapshot, type Transaction } from '../journal/ledger'

export function checkout(tx: Transaction, visit: Visit) {
  const day = tx.day
  if (day.phase !== 'trading' || visit.serviceTimeMs < day.gameTimeMs || visit.serviceTimeMs > 118_000) {
    throw new RangeError('Визит вне очереди')
  }
  day.gameTimeMs = visit.serviceTimeMs
  if (visit.storeId && visit.storeId !== day.storeId) {
    const point = working(day).find(p => p.storeId === visit.storeId)
    if (!point) throw new RangeError('Точка закрыта')
    tx.point = point
  }
  const result = sale(tx.point.stock, visit, batchFor(day.recovery, tx.point.storeId))
  const { receipt } = result
  if (!receipt.items.length) {
    tx.event({ type: 'visit_refused', visit: result.visit }, 'customer')
    return
  }
  const receiptId = serial('receipt', ++day.paidReceiptCount)
  advance(day, day.day, day.paidReceiptCount)
  tx.replace(result.positions)
  day.revenue = kopecks(day.revenue + receipt.revenue)
  day.costOfGoodsSold = kopecks(day.costOfGoodsSold + receipt.costOfGoodsSold)
  tx.post({ type: 'sale', receiptId, visit: result.visit, ...receipt }, 'customer', receipt.revenue)
  if (day.recovery && result.payout) {
    tx.post({ type: 'supplier_payment', batchId: day.recovery.batchId, receiptId,
      amount: result.payout }, 'system', -result.payout)
  }
}

function closeDay(tx: Transaction, visits: Visit[]) {
  const day = tx.day
  day.gameTimeMs = 120_000
  const recovery = day.recovery
  const free = !!recovery?.grace
  if (recovery) {
    if (free) recovery.grace--
    recovery.idleDays = recovery.soldToday ? 0 : recovery.idleDays + 1
    recovery.soldToday = false
  } else day.regularDays = Math.min(3, day.regularDays + 1)
  settle(tx, free)
  for (const point of working(day)) {
    tx.point = point
    settle(tx, free)
    tx.point = day
  }
  day.phase = 'evening'
  day.isPaused = false
  day.gameTimeMs = 0
  completeRecovery(tx)
  advance(day, day.day, day.paidReceiptCount, day.priorProfit + day.revenue - day.costOfGoodsSold - day.accrued,
    false, false, working(day).length + 1)
  if (day.storeOpeningDay) day.waiting = recordDay(day.waiting ?? {}, day.day, visits)
  tx.event({ type: 'day_closed', ...(recovery ? { recoveryDay: true as const } : {}) }, 'system')
}

function settle(tx: Transaction, free: boolean) {
  const { day, point } = tx
  const rates = tariff(day)
  for (const article of Object.keys(rates) as (keyof typeof rates)[]) {
    const amount = free ? kopecks(0) : rates[article]
    tx.post({ type: 'maintenance_accrual', article, amount, waived: rates[article] - amount }, 'system', 0, amount)
    day.accrued = kopecks(day.accrued + amount)
  }
  const amount = kopecks(Math.min(point.cashBalance, point.maintenanceDebt))
  if (amount > 0) tx.post({ type: 'maintenance_payment', amount }, 'system', -amount, -amount)
}

export function execute(tx: Transaction, action: PlayerAction, morning?: MorningPlan, visits: Visit[] = []) {
  const day = tx.day
  if (action.name === 'reset_waiting') {
    const point = [day, ...working(day)].find(p => p.storeId === action.storeId)
    const state = day.waiting?.[action.storeId]
    if (!point || !state?.days.length || day.phase === 'trading' || action.expectedRevision !== day.revision - 1) {
      throw new Refusal('waiting_unavailable')
    }
    tx.point = point
    day.waiting = { ...day.waiting, [action.storeId]: { ...state, days: [] } }
    tx.event({ type: 'waiting_reset', previous: state.days })
    return
  }
  if (action.name === 'transfer_money') return transferMoney(tx, action)
  if (action.name === 'expand_network') return expandNetwork(tx, action)
  if (action.name === 'open_second_store') return openSecond(tx, action)
  if (action.name === 'accept_consignment') return receive(tx, action.storeId)
  if (action.name === 'return_consignment') return giveBack(tx)
  if (action.name === 'next_morning' || action.name === 'wait_for_morning') {
    const { bankrupt, operatingProfit } = snapshot(day)
    const waiting = action.name === 'wait_for_morning'
    const delayed = day.recovery && day.recovery.eligibleDay > day.day
    if (!morning || day.phase === 'trading' || (waiting ? !bankrupt || !delayed :
      bankrupt || day.phase !== 'evening')) throw new Refusal('morning_unavailable')
    day.priorProfit = kopecks(day.priorProfit + operatingProfit)
    day.stock = stockForMorning(day.stock, day)
    day.day++
    day.phase = 'morning'
    day.revenue = day.costOfGoodsSold = day.accrued = kopecks(0)
    for (const point of branches(day)) {
      point.cart = []
      point.purchasedToday = false
    }
    day.cart = []
    day.purchasedToday = false
    day.offers = structuredClone(morning.offers)
    day.isPaused = false
    day.gameTimeMs = 0
    if (day.storeOpeningDay) {
      const previous = day.waiting
      day.waiting = Object.fromEntries([day, ...working(day)].map(point => {
        const days = previous?.[point.storeId]?.days ?? []
        return [point.storeId, { days, basis: totals(days) }]
      }))
    }
    if (day.storeOpeningDay === day.day || branches(day).some(p => p.activationDay === day.day)) {
      advance(day, day.day, day.paidReceiptCount, day.priorProfit, true, !!day.second, working(day).length + 1)
    }
    if (day.storeOpeningDay === day.day) {
      tx.event({ type: 'store_upgraded', investmentDay: day.day - 1 }, 'system')
    }
    tx.event({ type: waiting ? 'waiting_completed' : 'morning_opened' })
    return
  }
  const required = action.name === 'withdraw_money' || action.name === 'upgrade_to_store' ? 'evening' :
    ['finish_trading', 'pause_trading', 'resume_trading', 'set_game_speed'].includes(action.name)
      ? 'trading' : 'morning'
  if (day.phase !== required && !(action.name === 'disable_automation_rule' && day.phase === 'trading')) {
    throw new Refusal('wrong_phase', { required, phase: day.phase })
  }

  if ('storeId' in action && action.storeId && action.storeId !== day.storeId) {
    const target = branches(day).find(p => p.storeId === action.storeId)
    if (!target || (day.day < target.activationDay && action.name !== 'withdraw_money')) throw new Refusal('wrong_store')
    tx.point = target
  }
  const { point } = tx
  switch (action.name) {
    case 'edit_automation_rules':
      return editRules(tx, action.edit, action.expectedRevision)
    case 'delete_automation_rule': {
      const rule = day.automationRules?.find(r => r.id === action.ruleId && r.storeId === point.storeId)
      if (!rule) throw new Refusal('rule_unavailable')
      const remaining = day.automationRules!.filter(r => r !== rule)
      if (remaining.length) day.automationRules = remaining
      else delete day.automationRules
      tx.event({ type: 'rule_deleted', productId: rule.productId, rule })
      break
    }
    case 'disable_automation_rule': {
      const existing = day.automationRules?.find(r => r.id === action.ruleId && r.storeId === point.storeId)
      if (!existing?.enabled) throw new Refusal('rule_unavailable')
      const rule = { ...existing, enabled: false, updatedDay: day.day }
      delete rule.retryAvailableCash
      day.automationRules = day.automationRules!.map(r => r === existing ? rule : r)
      tx.event({ type: 'rule_saved', productId: rule.productId, rule })
      break
    }
    case 'enable_automation_rule':
    case 'save_automation_rule': {
      if (action.storeId !== point.storeId || snapshot(day).bankrupt) {
        throw new Refusal('rule_unavailable')
      }
      const { settings } = action
      if (!validRuleInput(settings)) throw new Refusal('invalid_rule')
      if (action.name === 'enable_automation_rule' && action.expectedRevision !== day.revision - 1) {
        throw new Refusal('stale_rule', { productId: settings.productId })
      }
      const { productId } = settings
      position(point.stock, productId)
      const rules = day.automationRules ?? []
      const previous = rules.find(r => r.storeId === point.storeId && r.productId === productId)
      const base = inherited(day.ruleDefaults, point.storeId)
      const exceptions = previous ? protectedFields(previous) : []
      const rule: AutomationRule = {
        exceptions: ruleFields.filter(key => previous && previous[key] === settings[key] ?
          exceptions.includes(key) : settings[key] !== base[key]),
        ...settings, id: previous?.id ?? serial('rule', day.lastEventSequence + 1),
        storeId: point.storeId, mode: 'fixed', enabled: action.name === 'enable_automation_rule',
        createdDay: previous?.createdDay ?? day.day, updatedDay: day.day,
        ...(action.name === 'save_automation_rule' && previous?.pausedByRecovery ?
          { pausedByRecovery: previous.pausedByRecovery } : {}),
        ...(previous?.copiedFrom ? { copiedFrom: previous.copiedFrom } : {}),
        ...(previous?.lastEvaluationId ? { lastEvaluationId: previous.lastEvaluationId } : {}),
      }
      day.automationRules = previous ? rules.map(r => r === previous ? rule : r) : [...rules, rule]
      if (!rule.enabled) {
        tx.event({ type: 'rule_saved', productId, rule })
        break
      }
      evaluateRule(tx, rule)
      break
    }
    case 'set_consignment_price':
      return changeBatchPrice(tx, action.productId, action.price)
    case 'update_purchase_cart':
      validateCart(point.stock, action.items)
      point.cart = action.items
      break
    case 'purchase_products': {
      const deliveries = purchase(point.stock, point.cashBalance, action.items, day.offers, !!action.confirmLoss)
      for (const delivery of deliveries) deliver(tx, delivery, serial('supply', ++day.supplyCount))
      point.cart = []
      break
    }
    case 'set_retail_price':
    case 'reset_retail_price': {
      const item = position(point.stock, action.productId)
      const price = action.name === 'reset_retail_price' ? item.initialRetailPrice : action.price
      tx.replace([changePrice(item, price, !!action.confirmLoss)])
      tx.event({ type: 'price_changed', productId: item.id, before: item.retailPrice, after: price })
      break
    }
    case 'start_trading':
      if (snapshot(day).bankrupt) throw new Refusal('bankrupt')
      day.phase = 'trading'
      tx.event({ type: 'trading_started' })
      break
    case 'pause_trading':
    case 'resume_trading':
      day.isPaused = action.name === 'pause_trading'
      break
    case 'set_game_speed':
      if (!isSpeed(action.speed)) throw new Refusal('invalid_speed')
      day.speed = action.speed
      break
    case 'finish_trading':
      closeDay(tx, visits)
      break
    case 'upgrade_to_store': {
      const { upgrade, bankrupt } = snapshot(day)
      // Транзакция уже получила следующую ревизию. Проверяем показанный игроку расчёт.
      if (day.storeOpeningDay || bankrupt || !upgrade.eligible || action.expectedRevision !== day.revision - 1) {
        throw new Refusal('upgrade_unavailable')
      }
      day.storeOpeningDay = day.day + 1
      tx.post({ type: 'development_investment', activationDay: day.storeOpeningDay,
        amount: UPGRADE_COST }, 'player', -UPGRADE_COST)
      break
    }
    case 'withdraw_money': {
      const minimum = minimumPurchase(day)
      const cashBalance = point.cashBalance - action.amount
      const after = point === day ? { ...day, cashBalance } : point === day.second ?
        { ...day, second: { ...day.second, cashBalance } } :
        { ...day, others: day.others!.map(p => p === point ? { ...p, cashBalance } : p) }
      const result = withdraw(day, action.amount, !!action.confirmRisk, minimum,
        businessStopped(after, minimum), point.cashBalance)
      const operationId = tx.post({ type: 'withdrawal', ...result }, 'player', -result.amount)
      day.personalBalance = result.personalAfter
      for (const code of result.achievements) {
        day.achievements.push({ code, day: day.day, operationId, balanceAtUnlock: day.personalBalance })
      }
      break
    }
  }
}
