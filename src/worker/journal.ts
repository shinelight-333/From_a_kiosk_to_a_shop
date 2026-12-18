import { journalPage, journalTotals, normalize } from '@application/journal/search'
import { salesStatistics } from '@application/journal/statistics'
import { journalCard } from '@application/journal/card'
import type { Day } from '@application/journal/ledger'
import { readBlock, readVisits, readGroup } from '@infrastructure/storage/journal'
import type { JournalRequest, JournalRow } from '@shared/journal'

export async function readJournal(db: Parameters<typeof readBlock>[0], day: Day,
  query: Exclude<JournalRequest, { name: 'audit_period' | 'simulation_report' }>) {
  if (query.name === 'sales_statistics') {
    const visits = await readVisits(db, day.gameId, query.storeId, query.day)
    return salesStatistics(day, query, visits)
  }
  if (query.name === 'journal_card') {
    const group = await readGroup(db, day.gameId, normalize(query.id))
    return { card: journalCard(group, query.id, query.through) }
  }
  const { filter } = query
  const block = (before: number) => readBlock(db, day.gameId, day.lastOperationSequence, filter, before)
  if (query.name === 'journal_totals') {
    const { rows, next } = await block(query.before)
    return { totals: journalTotals(rows, filter, query.before).totals,
      next: next && next > (filter.firstSequence ?? 1) ? next : null }
  }
  const rows: JournalRow[] = []
  let before: number | null = query.before
  while (before !== null) {
    const portion = await block(before)
    const page = journalPage(portion.rows, filter, before, query.limit)
    rows.push(...page.rows)
    if (rows.length > query.limit || page.next) {
      return { rows: rows.slice(0, query.limit), next: rows[query.limit - 1]!.number }
    }
    before = portion.next && portion.next > (filter.firstSequence ?? 1) ? portion.next : null
  }
  return { rows, next: null }
}
