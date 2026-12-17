import type { ProductId } from '@shared/product'
import { kopecks } from '@shared/money'
import { costOfSale } from '@domain/inventory/stock'
import { INITIAL_CAPITAL, TARIFF } from '@domain/finance/kiosk'
import type { Day, Entry } from '../journal/ledger'

export function replay(entries: readonly Entry[], fromSequence = 1) {
  const stock = new Map<ProductId, { quantity: number, cost: number }>()
  const issues = new Set<string>()
  let cash = 0, debt = 0, personal = 0, capital = 0, receipts = 0, sequence = 0
  let purchases = 0, revenue = 0, costOfGoodsSold = 0, accrued = 0, paid = 0, withdrawn = 0
  const visits = new Set<string>()
  const documents = new Set<string>()
  const articles = new Set<string>()
  const balances = () => ({ cash, debt, personal,
    stock: Array.from(stock, ([productId, item]) => ({ productId, ...item })) })
  let opening = balances()

  for (const entry of entries) {
    if ('visit' in entry) {
      if (visits.has(entry.visit.id)) issues.add('duplicate_visit')
      visits.add(entry.visit.id)
    }
    if (!('sequence' in entry)) continue
    const inPeriod = entry.sequence >= fromSequence
    if (entry.sequence !== ++sequence || entry.cashBefore !== cash || entry.debtBefore !== debt) {
      issues.add('continuity')
    }
    const before = cash, debtBefore = debt
    switch (entry.type) {
      case 'initial_capital':
        if (sequence !== 1 || entry.amount !== INITIAL_CAPITAL) issues.add('capital')
        cash += entry.amount
        capital += entry.amount
        break
      case 'purchase':
      case 'sale': {
        const documentId = entry.type === 'purchase' ? entry.supplyId : entry.receiptId
        if (documents.has(documentId) || !entry.items.length) issues.add('document')
        documents.add(documentId)
        let payment = 0, cost = 0
        for (const row of entry.items) {
          const item = stock.get(row.productId) ?? { quantity: 0, cost: 0 }
          if (item.quantity !== row.quantityBefore || item.cost !== row.costBefore) issues.add('stock_before')
          if ('unitPrice' in row) {
            const amount = row.quantity * row.unitPrice
            if (entry.type !== 'purchase' || amount !== row.totalCost) issues.add('supply')
            item.quantity += row.quantity
            item.cost += amount
            payment += amount
          } else {
            const amount = row.quantity * row.retailUnitPrice
            if (entry.type !== 'sale' || amount !== row.revenue ||
              row.grossProfit !== amount - row.costOfGoodsSold) issues.add('receipt')
            if (row.quantity > item.quantity || row.quantity <= 0 || item.cost < 0 ||
              costOfSale(kopecks(item.cost), item.quantity, row.quantity) !== row.costOfGoodsSold) {
              issues.add('sale_cost')
            }
            item.quantity -= row.quantity
            item.cost -= row.costOfGoodsSold
            payment += amount
            cost += row.costOfGoodsSold
          }
          if (item.quantity !== row.quantityAfter || item.quantity < 0) issues.add('quantity')
          if (item.cost !== row.costAfter || item.cost < 0 || (!item.quantity && item.cost)) issues.add('cost')
          stock.set(row.productId, item)
        }
        if (entry.type === 'purchase') {
          if (payment !== entry.totalPayment) issues.add('supply')
          cash -= payment
          if (inPeriod) purchases += payment
        } else {
          if (payment !== entry.revenue || cost !== entry.costOfGoodsSold ||
            payment - cost !== entry.grossProfit) issues.add('receipt')
          cash += payment
          if (inPeriod) {
            receipts++
            revenue += payment
            costOfGoodsSold += cost
          }
        }
        break
      }
      case 'maintenance_accrual':
        if (articles.has(entry.article) || entry.amount !== TARIFF[entry.article]) issues.add('tariff')
        articles.add(entry.article)
        debt += entry.amount
        if (inPeriod) accrued += entry.amount
        break
      case 'maintenance_payment':
        if (entry.amount !== Math.min(cash, debt) || entry.amount <= 0) issues.add('payment')
        cash -= entry.amount
        debt -= entry.amount
        if (inPeriod) paid += entry.amount
        break
      case 'withdrawal':
        if (debt || entry.phase !== 'evening' || entry.amount <= 0 || entry.amount > entry.limitBefore ||
          entry.limitBefore - entry.amount !== entry.limitAfter) issues.add('withdrawal')
        if (personal !== entry.personalBefore) issues.add('personal')
        cash -= entry.amount
        personal += entry.amount
        if (personal !== entry.personalAfter) issues.add('personal')
        if (inPeriod) withdrawn += entry.amount
        break
    }
    if (entry.cashAfter !== cash || cash < 0 || entry.cashDelta !== cash - before) issues.add('cash')
    if (entry.debtAfter !== debt || debt < 0 || entry.debtDelta !== debt - debtBefore) issues.add('debt')
    if (!inPeriod) opening = balances()
  }
  const grossProfit = revenue - costOfGoodsSold
  return { opening, closing: balances(), revenue, purchases, costOfGoodsSold, grossProfit,
    accrued, paid, withdrawn, operatingProfit: grossProfit - accrued,
    sequence, capital, receipts, issues: [...issues] }
}

export function reconcile(day: Day, entries: readonly Entry[]) {
  const result = replay(entries)
  const { closing } = result
  const issues = [...result.issues]
  if (day.phase === 'evening' && entries.filter(row => row.type === 'maintenance_accrual').length !==
    Object.keys(TARIFF).length) issues.push('settlement')
  if (result.sequence !== day.lastOperationSequence || result.capital !== INITIAL_CAPITAL ||
    entries.length !== day.lastEventSequence || entries.some((row, i) =>
      row.gameId !== day.gameId || row.storeId !== day.storeId || row.eventSequence !== i + 1)) {
    issues.push('journal')
  }
  if (day.cashBalance !== closing.cash) issues.push('cash')
  if (day.personalBalance !== closing.personal) issues.push('personal')
  if (day.maintenanceDebt !== closing.debt) issues.push('debt')
  if (day.paidReceiptCount !== result.receipts || day.revenue !== result.revenue ||
    day.accrued !== result.accrued || day.costOfGoodsSold !== result.costOfGoodsSold) issues.push('profit')
  let value = 0
  for (const item of day.stock) {
    const recovered = closing.stock.find(row => row.productId === item.id)
    if (item.quantity !== (recovered?.quantity ?? 0)) issues.push('quantity:' + item.id)
    if (item.ownedTotalCost !== (recovered?.cost ?? 0)) issues.push('cost:' + item.id)
    value += item.ownedTotalCost
  }
  if (closing.stock.some(row => !day.stock.some(item => item.id === row.productId))) issues.push('product')
  if (day.cashBalance + value + day.personalBalance - day.maintenanceDebt !==
    INITIAL_CAPITAL + result.operatingProfit) issues.push('balance')
  return { ok: !issues.length, issues: [...new Set(issues)], report: result }
}
