import type { Transaction } from 'dexie'
import { SaveError, type Archive, type SavedGame } from '@application/ports/save'
import { OPENING } from '@shared/network'
import { checkFormat, locations } from './format'
import { load, loadOwner } from './load'
import { active, readArchive, rows } from './records'

export type VerifyMigration = (save: SavedGame, archive: Archive) => void

// Проверяем ссылки небольшими порциями. Чеки, визиты и операции не перезаписываем.
async function checkReceipts(tx: Transaction, gameId: string, { history }: Archive) {
  const sales = history.filter(entry => entry.type === 'sale')
  const mismatch = () => new SaveError('corrupt', 'Не совпадают продажи, чеки и визиты.')
  if (await rows(tx.db, 'receipts', gameId).count() !== sales.length) throw mismatch()
  for (let offset = 0; offset < sales.length; offset += 256) {
    const batch = sales.slice(offset, offset + 256)
    const [receipts, visits] = await Promise.all([
      tx.table('receipts').bulkGet(batch.map(sale => [gameId, sale.receiptId])),
      tx.table('customerVisits').bulkGet(batch.map(sale => [gameId, sale.visit.id])),
    ])
    for (const [i, sale] of batch.entries()) {
      const receipt = receipts[i]
      const visit = visits[i]
      if (!receipt || !visit || receipt.operationId !== sale.id || receipt.visitId !== sale.visit.id ||
        visit.receiptId !== sale.receiptId || receipt.storeId !== sale.storeId || visit.storeId !== sale.storeId ||
        receipt.day !== sale.day || visit.day !== sale.day) throw mismatch()
    }
  }
}

// Вся работа, включая чтение обновлённой версии, идёт внутри versionchange.
// Завершённые партии могут быть уже частично очищены. Их не возобновляем.
export async function upgradeToV2(tx: Transaction, verify: VerifyMigration) {
  const gameId = await active(tx.db)
  if (!gameId) return
  const game = await tx.table('games').get(gameId)
  checkFormat(game, 1)
  await loadOwner(tx.db, gameId)
  const opening = await tx.table('expansions').get([gameId, OPENING])
  await tx.table('games').update(gameId, {
    schemaVersion: 2, 'business.locations': locations(opening),
  })
  const save = await load(tx.db, gameId)
  const archive = await readArchive(tx.db, gameId)
  verify(save, archive)
  await checkReceipts(tx, gameId, archive)
}
