import { batchFor } from '@shared/recovery'
import { PRODUCT_IDS } from '@shared/product'
import type { AutomationRule } from '@shared/automation'
import { forecast } from '@shared/replenishment'
import { demandTarget } from '@domain/adaptation/target'
import { position, Refusal } from '@domain/inventory/stock'
import { purchase } from '@domain/purchasing/purchase'
import { serial, type PendingRuleCheck, type Transaction } from '../journal/ledger'

export function deliver(tx: Transaction, { positions, ...delivery }: ReturnType<typeof purchase>[number],
  supplyId: string, ruleEventId?: string) {
  tx.replace(positions)
  tx.post({ type: 'purchase', supplyId, purchaseGroupId: tx.commandId, ...delivery,
    ...(ruleEventId ? { ruleEventId } : {}) }, ruleEventId ? 'automation' : 'player', -delivery.totalPayment)
  tx.point.purchasedToday = true
}

// Ставим задания после всех строк чека, выплаты поставщику и обеих сторон перевода.
// Каждое правило использует итоговые деньги своей точки и окончательный остаток.
export function queueRuleChecks(tx: Transaction) {
  const { day, entries } = tx
  if (!day.automationRules?.length || day.phase === 'evening') return
  const pending = [...(day.pendingRuleChecks ?? [])]
  for (const point of day.second ? [day, day.second] : [day]) {
    for (const productId of PRODUCT_IDS) {
      const rule = day.automationRules.find(r => r.storeId === point.storeId && r.productId === productId)
      if (!rule?.enabled || pending.some(task => task.ruleId === rule.id)) continue
      const available = Math.max(0, point.cashBalance - rule.cashReserve)
      const retry = rule.retryAvailableCash !== undefined && available !== rule.retryAvailableCash
      const cause = entries.find(e => {
        if (e.type === 'morning_opened') return true
        if (e.storeId !== point.storeId) return false
        if (e.type === 'transfer_in' || e.type === 'transfer_out') return retry
        if (e.type !== 'sale' && e.type !== 'purchase') return false
        // Своя автопоставка уже достигла цели, повторно заказывать её не нужно.
        return retry || (e.source !== 'automation' && e.items.some(item => item.productId === productId))
      })
      if (cause) pending.push({ storeId: point.storeId, ruleId: rule.id, parentEventId: cause.id })
    }
  }
  // В базе очередь хранится по точкам. Сохраняем тот же порядок при продолжении без загрузки.
  if (pending.length) day.pendingRuleChecks = pending.sort((a, b) => a.storeId.localeCompare(b.storeId))
}

export function checkKey(task: PendingRuleCheck) {
  return 'rule_check:' + task.parentEventId + ':' + task.ruleId
}

export function checkPending(tx: Transaction, task: PendingRuleCheck, alreadyChecked: boolean) {
  const { day } = tx
  const rest = day.pendingRuleChecks!.slice(1)
  if (rest.length) day.pendingRuleChecks = rest
  else delete day.pendingRuleChecks
  if (alreadyChecked) return
  const rule = day.automationRules?.find(r => r.id === task.ruleId && r.storeId === task.storeId)
  if (!rule?.enabled || day.phase === 'evening') return
  if (task.storeId !== day.storeId) {
    if (day.second?.storeId !== task.storeId || day.day < day.second.activationDay) throw new RangeError('Точка закрыта')
    tx.point = day.second
  }
  evaluateRule(tx, rule, task.parentEventId)
}

export function evaluateRule(tx: Transaction, current: AutomationRule, parentEventId?: string) {
  const { day, point } = tx
  const rule = { ...current, lastEvaluationId: serial('event', day.lastEventSequence + 1) }
  const { productId } = rule
  const product = position(point.stock, productId)
  const batch = batchFor(day.recovery, point.storeId)
  const consigned = batch?.items.find(i => i.productId === productId)?.quantity ?? 0
  const state = tx.adaptation.find(s => s.gameId === day.gameId && s.storeId === point.storeId &&
    s.productId === productId)
  const evaluation = forecast(rule, product, consigned, point.cashBalance, day.offers,
    state && demandTarget(state))
  if (!parentEventId && evaluation.result === 'range') throw new Refusal('invalid_rule')
  if (evaluation.result === 'cash') rule.retryAvailableCash = evaluation.availableCash
  else delete rule.retryAvailableCash
  day.automationRules = day.automationRules!.map(r => r.id === rule.id ? rule : r)
  const supplyId = evaluation.result === 'order' ? serial('supply', ++day.supplyCount) : undefined
  const data = { productId, rule, evaluation, ...(supplyId ? { supplyId } : {}) }
  const ruleEventId = parentEventId
    ? tx.event({ type: 'rule_checked', parentEventId, ...data }, 'automation')
    : tx.event({ type: 'rule_saved', ...data })
  if (evaluation.result !== 'order' || !supplyId) return
  const [delivery] = purchase(point.stock, point.cashBalance, [{
    productId, supplierId: evaluation.actualSupplierId, quantity: evaluation.orderQuantity,
    expectedUnitPrice: evaluation.unitPrice,
  }], day.offers, false)
  deliver(tx, delivery!, supplyId, ruleEventId)
}
