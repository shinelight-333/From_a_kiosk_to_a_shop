import { LevelHistory } from '@domain/development/levels'
import { batchQuantity, recoveryReady, recoveryStage, type RecoveryStage } from '@shared/recovery'
import { CATALOG } from '@domain/catalog'
import { branches, distribution, expansionId, working, STORE_IDS, FIRST, INVESTMENT, MINIMUM, OPENING, START_TRANSFER } from '@shared/network'
import type { ProductId } from '@shared/product'
import { kopecks } from '@shared/money'
import { costOfSale } from '@domain/inventory/stock'
import { requirements, UPGRADE_COST } from '@domain/development/store-upgrade'
import { INITIAL_CAPITAL, TARIFF, tariff } from '@domain/finance/kiosk'
import type { Day, Entry } from '../journal/ledger'

export function replay(entries: readonly Entry[], fromSequence = 1) {
  type Stock = Map<ProductId, { quantity: number, cost: number }>
  const first = { cash: 0, debt: 0, stock: new Map() as Stock }
  const second = { cash: 0, debt: 0, stock: new Map() as Stock }
  const points = [first, second, ...STORE_IDS.slice(2).map(() => ({ cash: 0, debt: 0, stock: new Map() as Stock }))]
  const activations = [1]
  let expansionEnd = 0
  let networkDay = 0, transfer = 0, copyPrices = false
  let pending: Extract<Entry, { fromStoreId: string }> | undefined
  let purchasedDay = 0, startedDay = 0
  let openingCommand = '', nextOpeningEvent = 0
  const issues = new Set<string>()
  let personal = 0, capital = 0, receipts = 0, sequence = 0
  let purchases = 0, revenue = 0, costOfGoodsSold = 0, accrued = 0, paid = 0, withdrawn = 0
  const consigned = new Map<ProductId, { quantity: number, payout: number, price: number }>()
  let batchId = '', batchStore = ''
  let batchStage: RecoveryStage | undefined
  let eligibleDay = 0, idleDays = 0, soldToday = false
  let due: { id: string, amount: number } | null = null
  let totalInvested = 0
  let supplierPayments = 0, invested = 0
  let storeOpeningDay: number | undefined
  let opened = false, closedDay = 0, totalReceipts = 0, profit = 0
  let grace = 0, regularDays = 3, recovering = false
  let recoveryDay = 0, waivedDay = 0
  const visits = new Set<string>()
  const documents = new Set<string>()
  const articles = new Set<string>()
  const balances = () => {
    const stock: Stock = new Map(first.stock)
    for (const other of points.slice(1)) for (const [id, item] of other.stock) {
      const current = stock.get(id)
      stock.set(id, { quantity: (current?.quantity ?? 0) + item.quantity, cost: (current?.cost ?? 0) + item.cost })
    }
    return { cash: points.reduce((n, p) => n + p.cash, 0), debt: points.reduce((n, p) => n + p.debt, 0), personal,
      stock: Array.from(stock, ([productId, item]) => ({ productId, ...item })) }
  }
  let opening = balances()

  const levels = new LevelHistory()
  let candidateSequence = 0
  for (const [offset, entry] of entries.entries()) {
    levels.record(entry)
    if (!issues.size) candidateSequence = entry.eventSequence
    const index = STORE_IDS.findIndex(id => id === entry.storeId)
    const branch = index > 0
    const point = points[index] ?? first
    const expanding = 'expansionId' in entry && !!entry.expansionId && entry.expansionId !== OPENING
    if (expanding && offset >= expansionEnd) {
      // Сверяем каждое списание и обе стороны переводов с расчётом до начала вложения.
      const end = entries.findIndex((e, i) => i >= offset && e.type === 'network_created')
      const event = entries[end]
      const count = activations.length + 1
      const plan = event?.type === 'network_created' && event.balances &&
        distribution(points.slice(0, count - 1).map(p => p.cash), event.balances)
      if (!plan || event?.type !== 'network_created' || event.activationDay !== entry.day + 1 ||
        event.storeId !== STORE_IDS[count - 1] || !STORE_IDS.slice(0, count - 1).some(id => id === event.sourceStoreId) ||
        entry.day < activations.at(-1)! || closedDay !== entry.day || recovering || points.some(p => p.debt) ||
        levels.earnedOn.length < plan.step.level) issues.add('expansion')
      else {
        const expected = [
          ...plan.payments.map(p => ({ type: 'development_investment', index: p.index, amount: p.amount })),
          ...plan.transfers.flatMap(t => [{ type: 'transfer_out', index: t.from, amount: t.amount },
            { type: 'transfer_in', index: t.to, amount: t.amount }]),
        ]
        if (end - offset !== expected.length || entries.slice(offset, end + 1).some((row, i) => {
          const line = expected[i]
          return !('expansionId' in row) || row.expansionId !== expansionId(count) ||
            row.day !== entry.day || row.phase !== 'evening' || row.commandId !== event.commandId ||
            (line && (row.storeId !== STORE_IDS[line.index] || row.type !== line.type ||
              !('amount' in row) || row.amount !== line.amount)) ||
            (row.type === 'development_investment' && row.activationDay !== event.activationDay)
        })) issues.add('expansion')
        expansionEnd = end + 1
        activations.push(event.activationDay)
      }
    }
    if (index < 0 || (index > 1 && (!activations[index] || (entry.day < activations[index]! &&
      !expanding && entry.type !== 'withdrawal')))) issues.add('store')
    let { cash, debt } = point
    const { stock } = point
    if (branch && (!networkDay || (entry.day < networkDay &&
      entry.type !== 'opening_transfer_in' && entry.type !== 'network_created' && entry.type !== 'withdrawal'))) issues.add('store')
    if (nextOpeningEvent) {
      const expected = ['opening_transfer_out', 'opening_transfer_in', 'network_created'][nextOpeningEvent - 1]
      if (entry.type !== expected || entry.commandId !== openingCommand || entry.day !== networkDay - 1 ||
        entry.phase !== 'evening' || !('expansionId' in entry) || entry.expansionId !== OPENING ||
        !('transferId' in entry) || entry.transferId !== START_TRANSFER ||
        branch !== (nextOpeningEvent !== 1)) issues.add('opening_pair')
      nextOpeningEvent = (nextOpeningEvent + 1) % 4
    } else if (!expanding && 'expansionId' in entry && 'transferId' in entry) issues.add('opening_pair')
    if (pending && entry.type !== 'transfer_in') issues.add('transfer_pair')
    if (entry.type === 'purchase') purchasedDay = entry.day
    if (entry.type === 'trading_started') startedDay = entry.day
    if (entry.type === 'network_created' && !expanding) {
      if (entry.activationDay !== networkDay) issues.add('activation')
      copyPrices = entry.copyPrices
    }
    if ('visit' in entry) {
      if (visits.has(entry.visit.id)) issues.add('duplicate_visit')
      visits.add(entry.visit.id)
    }
    if (due && entry.type !== 'supplier_payment') issues.add('missing_payment')
    if (entry.type === 'day_closed') {
      closedDay = entry.day
      if (recovering) {
        idleDays = soldToday ? 0 : idleDays + 1
        soldToday = false
      }
    }
    if (entry.type === 'store_upgraded') {
      if (opened || entry.day !== storeOpeningDay || entry.phase !== 'morning' ||
        entry.investmentDay !== entry.day - 1) issues.add('activation')
      opened = true
    }
    if (entry.type === 'consignment_price_changed') {
      const product = CATALOG.find(i => i.id === entry.productId)
      const item = product && consigned.get(product.id)
      if (!product || !item?.quantity || entry.storeId !== batchStore || entry.phase !== 'morning' ||
        item.price !== entry.before || !Number.isSafeInteger(entry.after) || entry.after < item.payout ||
        entry.after * 10 < product.initialRetailPrice * 9 || entry.after * 10 > product.initialRetailPrice * 11) {
        issues.add('batch_price')
      } else item.price = entry.after
    }
    if (entry.type === 'recovery_completed') {
      const total = balances()
      const net = total.cash - total.debt + total.stock.reduce((sum, i) => sum + i.cost, 0)
      if (!recovering || Array.from(consigned.values()).some(i => i.quantity) ||
        (batchStage && !recoveryReady(batchStage, net, total.cash, total.debt, total.stock.some(i => i.quantity), activations.length))) {
        issues.add('recovery')
      }
      recovering = false
      regularDays = 0
      grace = 0
    }
    if (entry.type === 'day_closed' && !recovering && recoveryDay !== entry.day) {
      regularDays = Math.min(3, regularDays + 1)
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
      case 'consignment_received': {
        const stage = recoveryStage(opened, !!networkDay && entry.day >= networkDay)
        const catalog = CATALOG.filter(p => opened || p.availableFromStage === 'kiosk')
        if ((entry.stage !== undefined && entry.stage !== stage) || catalog.length !== entry.items.length ||
          (entry.stage === undefined && branch)) issues.add('batch')
        if (entry.phase === 'trading' || entry.day < eligibleDay) issues.add('batch')
        batchStage = entry.stage
        batchStore = entry.storeId
        eligibleDay = entry.day
        idleDays = 0
        soldToday = false
        if (Array.from(consigned.values()).some(i => i.quantity) || documents.has(entry.batchId)) issues.add('batch')
        batchId = entry.batchId
        documents.add(batchId)
        if (!recovering) {
          grace = regularDays >= 3 ? 2 : 0
          regularDays = 0
          recovering = true
        }
        consigned.clear()
        for (const i of entry.items) {
          const product = catalog.find(p => p.id === i.productId)
          // У старых поставок без отметки стадии было по десять единиц каждого товара.
          if (!product || consigned.has(i.productId) || i.quantity !== (entry.stage ? batchQuantity(i.productId, stage, activations.length) : 10) ||
            i.payout !== product.basePurchasePrice || i.price !== product.initialRetailPrice) issues.add('batch')
          consigned.set(i.productId, { quantity: i.quantity, payout: i.payout, price: i.price })
        }
        break
      }
      case 'consignment_returned':
        if (entry.batchId !== batchId || entry.storeId !== batchStore || !entry.items.length ||
          entry.phase === 'trading' || (batchStage && entry.phase === 'morning' && purchasedDay === entry.day)) issues.add('batch')
        eligibleDay = entry.day + 1
        for (const i of entry.items) {
          const item = consigned.get(i.productId)
          if (!item || item.quantity !== i.quantity || item.payout !== i.payout || item.price !== i.price || i.quantity <= 0) issues.add('return')
          else item.quantity = 0
        }
        if (Array.from(consigned.values()).some(i => i.quantity)) issues.add('return')
        break
      case 'supplier_payment':
        if (entry.storeId !== batchStore || !due || due.id !== entry.receiptId || entry.amount !== due.amount ||
          entry.batchId !== batchId) issues.add('supplier_payment')
        cash -= entry.amount
        if (inPeriod) supplierPayments += entry.amount
        due = null
        break
      case 'purchase':
      case 'sale': {
        const documentId = entry.type === 'purchase' ? entry.supplyId : entry.receiptId
        if (documents.has(documentId) || !entry.items.length) issues.add('document')
        documents.add(documentId)
        let payment = 0, cost = 0, payout = 0
        for (const row of entry.items) {
          if ('allocations' in row && row.allocations[0]?.source === 'consignment') {
            const batch = consigned.get(row.productId)
            if (!batch || entry.storeId !== batchStore || row.retailUnitPrice !== batch.price ||
              row.allocations[0].batchId !== batchId || batch.quantity !== row.quantityBefore ||
              row.quantity < 1 || row.quantity > batch.quantity || row.costOfGoodsSold !== batch.payout * row.quantity ||
              row.revenue !== row.retailUnitPrice * row.quantity || row.revenue < row.costOfGoodsSold ||
              batch.quantity - row.quantity !== row.quantityAfter) issues.add('batch_sale')
            soldToday = true
            if (batch) batch.quantity -= row.quantity
            payment += row.revenue
            payout += row.costOfGoodsSold
            cost += row.costOfGoodsSold
            continue
          }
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
          if (payout) due = { id: entry.receiptId, amount: payout }
          totalReceipts++
          profit += payment - cost
          cash += payment
          if (inPeriod) {
            receipts++
            revenue += payment
            costOfGoodsSold += cost
          }
        }
        break
      }
      case 'maintenance_accrual': {
        const key = entry.storeId + ':' + entry.day + ':' + entry.article
        if (recovering && recoveryDay !== entry.day) {
          recoveryDay = entry.day
          if (grace) {
            waivedDay = entry.day
            grace--
          }
        }
        const rate = tariff({ day: entry.day, ...(storeOpeningDay ? { storeOpeningDay } : {}) })[entry.article]
        const waived = waivedDay === entry.day ? rate : 0
        profit -= entry.amount
        if (articles.has(key) || entry.amount !== rate - waived ||
          (entry.waived ?? 0) !== waived) issues.add('tariff')
        articles.add(key)
        debt += entry.amount
        if (inPeriod) accrued += entry.amount
        break
      }
      case 'maintenance_payment':
        if (entry.amount !== Math.min(cash, debt) || entry.amount <= 0) issues.add('payment')
        cash -= entry.amount
        debt -= entry.amount
        if (inPeriod) paid += entry.amount
        break
      case 'transfer_out':
        if (!networkDay || entry.day < networkDay || debt || entry.source !== 'player' ||
          (entry.phase === 'evening' ? closedDay !== entry.day :
            entry.phase !== 'morning' || purchasedDay === entry.day || startedDay === entry.day || closedDay >= entry.day) ||
          entry.fromStoreId !== entry.storeId || entry.toStoreId === entry.storeId || (!expanding && (entry.day < activations.at(-1)! ||
            !STORE_IDS.slice(0, activations.length).some(id => id === entry.toStoreId))) ||
          entry.transferId !== 'transfer_' + String(entry.sequence).padStart(3, '0') ||
          !Number.isSafeInteger(entry.amount) || entry.amount <= 0) issues.add('transfer')
        pending = entry
        cash -= entry.amount
        break
      case 'transfer_in':
        if (!pending || entry.transferId !== pending.transferId || entry.day !== pending.day ||
          entry.commandId !== pending.commandId || entry.phase !== pending.phase || entry.source !== 'player' ||
          entry.fromStoreId !== pending.fromStoreId || entry.toStoreId !== pending.toStoreId ||
          entry.storeId !== pending.toStoreId || entry.amount !== pending.amount ||
          entry.eventSequence !== pending.eventSequence + 1) issues.add('transfer_pair')
        pending = undefined
        cash += entry.amount
        break
      case 'opening_transfer_out':
        transfer = entry.amount
        if (!Number.isSafeInteger(transfer) || transfer < MINIMUM || cash - transfer < MINIMUM) issues.add('transfer')
        cash -= transfer
        break
      case 'opening_transfer_in':
        if (entry.amount !== transfer || cash !== 0) issues.add('transfer')
        cash += entry.amount
        break
      case 'development_investment': {
        if (entry.expansionId) totalInvested += entry.amount
        if (expanding) {
          cash -= entry.amount
          if (inPeriod) invested += entry.amount
          break
        }
        if (entry.expansionId) {
          if (!opened || networkDay || branch || entry.expansionId !== OPENING || entry.amount !== INVESTMENT ||
            entry.phase !== 'evening' || entry.day !== closedDay || entry.activationDay !== entry.day + 1 ||
            debt || recovering || levels.earnedOn.length < 7) issues.add('network')
          networkDay = entry.activationDay
          activations.push(networkDay)
          openingCommand = entry.commandId
          nextOpeningEvent = 1
          cash -= entry.amount
          if (inPeriod) invested += entry.amount
          break
        }
        const { eligible } = requirements({ receipts: totalReceipts, profit, cash, debt, recovering,
          batch: Array.from(consigned.values()).some(i => i.quantity > 0) }, levels.earnedOn.length >= 4)
        if (!eligible || entry.phase !== 'evening' || closedDay !== entry.day || storeOpeningDay ||
          entry.activationDay !== entry.day + 1 || entry.amount !== UPGRADE_COST) issues.add('investment')
        storeOpeningDay = entry.activationDay
        cash -= entry.amount
        if (inPeriod) invested += entry.amount
        break
      }
      case 'withdrawal':
        if (points.some(p => p.debt) || entry.phase !== 'evening' || entry.amount <= 0 || entry.amount > entry.limitBefore ||
          entry.limitBefore !== Math.min(networkDay ? Infinity : first.cash, profit - personal - (storeOpeningDay ? UPGRADE_COST : 0) - totalInvested) ||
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
    point.cash = cash
    point.debt = debt
    if (!inPeriod) opening = balances()
  }
  if (pending) issues.add('transfer_pair')
  if (nextOpeningEvent) issues.add('opening_pair')
  if (due) issues.add('missing_payment')
  const grossProfit = revenue - costOfGoodsSold
  return { earnedOn: levels.earnedOn, opening, closing: balances(), networkDay, transfer, copyPrices,
    activations, victory: levels.victory, points: points.map(point => ({ cash: point.cash, debt: point.debt,
      stock: Array.from(point.stock, ([productId, item]) => ({ productId, ...item })) })), revenue, purchases, costOfGoodsSold, grossProfit,
    accrued, paid, withdrawn, invested, storeOpeningDay, opened, operatingProfit: grossProfit - accrued,
    firstIssue: issues.size ? candidateSequence : null,
    sequence, capital, receipts, supplierPayments, batchStore, batchId, recovering, eligibleDay, idleDays, soldToday,
    consigned: Array.from(consigned, ([productId, i]) =>
      ({ productId, ...i })), grace, regularDays, issues: [...issues] }
}

export function reconcile(day: Day, entries: readonly Entry[]) {
  const result = replay(entries)
  const { closing } = result
  const issues = [...result.issues]
  if (day.earnedOn.length !== result.earnedOn.length ||
    day.earnedOn.some((date, index) => date !== result.earnedOn[index])) issues.push('levels')
  if (day.phase === 'evening' && entries.filter(row => row.day === day.day && row.type === 'maintenance_accrual').length !==
    Object.keys(TARIFF).length * (working(day).length + 1)) issues.push('settlement')
  if (result.sequence !== day.lastOperationSequence || result.capital !== INITIAL_CAPITAL ||
    entries.length !== day.lastEventSequence || entries.some((row, i) =>
      row.gameId !== day.gameId || !STORE_IDS.slice(0, result.activations.length).some(id => id === row.storeId) || row.eventSequence !== i + 1)) {
    issues.push('journal')
  }
  if (day.storeOpeningDay !== result.storeOpeningDay ||
    !!(day.storeOpeningDay && day.day >= day.storeOpeningDay) !== result.opened) issues.push('stage')
  if (day.victory?.day !== result.victory?.day || day.victory?.profit !== result.victory?.profit ||
    day.victory?.receipts !== result.victory?.receipts || branches(day).length + 1 !== result.activations.length ||
    branches(day).some((p, i) => p.activationDay !== result.activations[i + 1])) issues.push('progress')
  if ((day.second?.activationDay ?? 0) !== result.networkDay || (day.second &&
    (day.second.transfer !== result.transfer || day.second.copyPrices !== result.copyPrices))) issues.push('network')
  if (day.personalBalance !== closing.personal) issues.push('personal')

  let revenue = 0, cost = 0, accrued = 0
  for (const entry of entries) {
    if (entry.day !== day.day) continue
    if (entry.type === 'sale') {
      revenue += entry.revenue
      cost += entry.costOfGoodsSold
    }
    if (entry.type === 'maintenance_accrual') accrued += entry.amount
  }
  if (day.paidReceiptCount !== result.receipts || day.revenue !== revenue || day.accrued !== accrued ||
    day.costOfGoodsSold !== cost || day.priorProfit + revenue - cost - accrued !== result.operatingProfit) {
    issues.push('profit')
  }
  const batch = day.recovery
  if (result.recovering !== !!batch || (batch && (batch.batchId !== result.batchId ||
    batch.eligibleDay !== result.eligibleDay || batch.idleDays !== result.idleDays ||
    batch.soldToday !== result.soldToday || (batch.storeId ?? FIRST) !== result.batchStore || batch.items.some(i => {
      const row = result.consigned.find(item => item.productId === i.productId)
      return !row || i.quantity !== row.quantity || i.payout !== row.payout || i.price !== row.price
    })))) issues.push('recovery')
  if (result.grace !== (day.recovery?.grace ?? 0) || result.regularDays !== day.regularDays ||
    result.consigned.some(i => (day.recovery?.items.find(s => s.productId === i.productId)?.quantity ?? 0)
      !== i.quantity)) issues.push('recovery')
  let value = 0
  for (const [index, point] of [day, ...branches(day)].entries()) {
    if (!point) continue
    const expected = result.points[index]!
    if (point.cashBalance !== expected.cash) issues.push('cash')
    if (point.maintenanceDebt !== expected.debt) issues.push('debt')
    for (const item of point.stock) {
      const recovered = expected.stock.find(row => row.productId === item.id)
      if (item.quantity !== (recovered?.quantity ?? 0)) issues.push('quantity:' + item.id)
      if (item.ownedTotalCost !== (recovered?.cost ?? 0)) issues.push('cost:' + item.id)
      value += item.ownedTotalCost
    }
    if (expected.stock.some(row => !point.stock.some(item => item.id === row.productId))) issues.push('product')
  }
  if (closing.cash + value + day.personalBalance + result.invested - closing.debt !==
    INITIAL_CAPITAL + result.operatingProfit) issues.push('balance')
  return { ok: !issues.length, issues: [...new Set(issues)], report: result }
}
